// Modo telemóvel. A interface é a mesma; os pedidos à API são respondidos a partir de uma cópia dos dados guardada
// cifrada no aparelho (AES-GCM, chave derivada do PIN). O que se cria ou altera fica numa fila de operações, também
// cifrada, mostrada por cima da cópia até ser enviada para o portátil ao sincronizar.
'use strict';
const ETID = (() => {
  // o telemóvel entra por HTTPS; a janela do portátil usa http://127.0.0.1 e não é afetada
  // versão publicada na internet: não liga ao portátil, troca ficheiros cifrados pelo Dropbox
  const emNuvem = typeof ETID_NUVEM !== 'undefined';
  const movel = emNuvem || location.protocol === 'https:' || localStorage.getItem('etid-movel') === '1';
  const ITERACOES = 600000, PIN_MIN = 6, BLOQUEIO_MS = 2 * 60e3;
  // durante uma atualização, regras.js pode faltar sem rede: a consulta continua a funcionar e nada se perde
  const regras = typeof REGRAS !== 'undefined' ? REGRAS : typeof require === 'function' ? require('./regras.js') : null;
  let dados = null, nuvem = null, codigo = '', chave = null, sal = null, aoAbrir = null;
  let fila = { ops: [], ultimoId: 0 }, vista = null; // vista = dados + operações por enviar

  // ---------- armazenamento cifrado ----------
  function bd(modo, op) {
    return new Promise((resolve, reject) => {
      const abrir = indexedDB.open('etidgest', 1);
      abrir.onupgradeneeded = () => abrir.result.createObjectStore('cofre');
      abrir.onerror = () => reject(abrir.error);
      abrir.onsuccess = () => {
        const tx = abrir.result.transaction('cofre', modo);
        const r = op(tx.objectStore('cofre'));
        tx.oncomplete = () => { abrir.result.close(); resolve(r.result); };
        tx.onerror = tx.onabort = () => { abrir.result.close(); reject(tx.error); };
      };
    });
  }
  const lerCofre = () => bd('readonly', (s) => s.get('dados'));
  async function derivar(pin, s) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: s, iterations: ITERACOES, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function cifrar(obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, chave, new TextEncoder().encode(JSON.stringify(obj)));
    return { iv, ct };
  }
  const decifrar = async (k, r) => JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: r.iv }, k, r.ct)));
  // a cópia dos dados e a fila ficam em registos separados; quando mudam as duas, é numa só transação
  async function guardar({ copia = false } = {}) {
    const c = copia ? { sal, ...(await cifrar({ codigo, dados, nuvem })) } : null;
    const p = await cifrar(fila);
    await bd('readwrite', (s) => { if (c) s.put(c, 'dados'); return s.put(p, 'pendentes'); });
  }
  async function apagar() { await bd('readwrite', (s) => { s.delete('pendentes'); return s.delete('dados'); }); location.reload(); }
  const avisoPendentes = () => (fila.ops.length ? `\n\nATENÇÃO: perde ${fila.ops.length} alteração(ões) ainda não enviada(s) para o portátil.` : '');

  async function pedirServidor(url, cod, opts = {}) {
    let r;
    try { r = await fetch(url, { ...opts, headers: { ...opts.headers, Authorization: 'Bearer ' + cod }, cache: 'no-store', signal: AbortSignal.timeout(30000) }); }
    catch { throw new Error('Não foi possível ligar ao portátil. Confirme que o Equipa está aberto e que estão na mesma rede.'); }
    const j = await r.json().catch(() => ({}));
    if (r.status === 405) throw new Error('Feche e volte a abrir o Equipa no portátil (está a correr uma versão antiga).');
    if (!r.ok) throw Object.assign(new Error(j.erro || 'Erro na sincronização.'), { status: r.status });
    return j;
  }
  async function descarregar(cod) {
    const j = await pedirServidor('/api/sync/snapshot', cod);
    if (j.versao !== 1) throw new Error('Versão diferente: feche e volte a abrir a aplicação no telemóvel.');
    return j;
  }

  // ---------- alterações feitas no telemóvel ----------
  const CAMPOS = {
    eventos: ['tipo', 'inicio', 'fim', 'hora_inicio', 'hora_fim', 'local', 'processo', 'descricao', 'notas', 'membros'],
    entregas: ['data', 'processo', 'observacoes', 'membro_id'],
    projetos: ['nome', 'estado', 'inicio', 'prazo', 'descricao', 'membros'],
    lembretes: ['titulo', 'data', 'hora', 'inicio', 'descricao', 'prioridade', 'repeticao', 'concluido_em', 'membros'],
  };
  const ESTADOS = ['em_curso', 'planeado', 'suspenso', 'concluido'];
  const texto = (v) => String(v ?? '').trim();
  const idsMembros = (v) => [...new Set((Array.isArray(v) ? v : []).map(Number).filter(Boolean))];
  const falha = (msg) => { throw new Error(msg); };

  // valida e normaliza como o servidor
  function normalizar(entidade, b, anterior) {
    if (entidade === 'eventos') {
      const e = { ...b, membros: (b.membros || []).map(Number) };
      const err = regras.validarEvento(e); if (err) falha(err);
      const r = Object.fromEntries(CAMPOS.eventos.slice(0, -1).map((c) => [c, String(e[c] ?? '')]));
      return { ...r, membros: [...new Set(e.membros)] };
    }
    if (entidade === 'entregas') {
      if (!regras.validDate(b.data)) falha('Data de entrega inválida.');
      const r = { data: b.data, processo: texto(b.processo), observacoes: texto(b.observacoes), membro_id: Number(b.membro_id) || null };
      if (!r.processo && !r.observacoes) falha(dados.opcoes.nuipc ? 'Indique o processo ou as observações.' : 'Indique as observações.');
      return r;
    }
    if (entidade === 'projetos') {
      const r = { nome: texto(b.nome), estado: ESTADOS.includes(b.estado) ? b.estado : 'em_curso', inicio: String(b.inicio ?? ''), prazo: String(b.prazo ?? ''), descricao: texto(b.descricao), membros: idsMembros(b.membros) };
      if (!r.nome) falha('Indique o nome do projeto.');
      if (r.inicio && r.prazo && r.prazo < r.inicio) falha('O prazo não pode ser anterior ao início.');
      return r;
    }
    const r = { titulo: texto(b.titulo), data: b.data, hora: texto(b.hora), descricao: texto(b.descricao),
      prioridade: b.prioridade === 'alta' ? 'alta' : 'normal', repeticao: ['diaria', 'semanal', 'mensal', 'anual'].includes(b.repeticao) ? b.repeticao : 'nao',
      concluido_em: anterior?.concluido_em || '', membros: idsMembros(b.membros) };
    if (!r.titulo) falha('Indique o lembrete.');
    if (!regras.validDate(r.data)) falha('Data inválida.');
    // se a data ou a repetição mudaram, a nova data passa a ser a âncora das repetições
    r.inicio = anterior && anterior.data === r.data && anterior.repeticao === r.repeticao ? anterior.inicio : r.data;
    return r;
  }
  const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  // ordens iguais às do servidor (os registos novos, com id negativo, contam como os mais recentes)
  const ordemId = (r) => (r.id < 0 ? 1e12 - r.id : r.id);
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const minusculas = (s) => String(s).replace(/[A-Z]/g, (c) => c.toLowerCase()); // como o SQLite (NOCASE / LIKE)
  const ORDEM = {
    eventos: (a, b) => cmp(a.inicio, b.inicio) || cmp(a.hora_inicio, b.hora_inicio) || ordemId(a) - ordemId(b),
    entregas: (a, b) => cmp(b.data, a.data) || ordemId(b) - ordemId(a),
    projetos: (a, b) => ['em_curso', 'planeado', 'suspenso', 'concluido'].indexOf(a.estado) - ['em_curso', 'planeado', 'suspenso', 'concluido'].indexOf(b.estado)
      || !a.prazo - !b.prazo || cmp(a.prazo, b.prazo) || cmp(minusculas(a.nome), minusculas(b.nome)),
    lembretes: (a, b) => !!a.concluido_em - !!b.concluido_em
      || (a.concluido_em ? cmp(b.concluido_em, a.concluido_em) : cmp(a.data, b.data) || cmp(a.hora || '99', b.hora || '99'))
      || (a.prioridade !== 'alta') - (b.prioridade !== 'alta') || cmp(minusculas(a.titulo), minusculas(b.titulo)),
  };
  function completar(snap, entidade, r) {
    if (entidade === 'eventos') {
      delete r.dias_uteis;
      if (r.tipo === 'ferias') {
        let n = 0;
        for (let d = r.inicio; d <= r.fim; d = regras.addDays(d, 1)) {
          const w = regras.parse(d).getUTCDay();
          if (w !== 0 && w !== 6 && !(snap.calendario[d.slice(0, 4)]?.[d] || []).some((x) => x.nao_util)) n++;
        }
        r.dias_uteis = n;
      }
    }
    if (entidade === 'entregas') r.membro_nome = snap.membros.find((m) => m.id === r.membro_id)?.nome || '';
    return r;
  }
  // aplica as operações por cima de uma cópia (a cópia original nunca é alterada)
  function aplicar(snap, ops) {
    if (!ops.length || !regras) return snap;
    const v = { ...snap, eventos: [...snap.eventos], entregas: [...snap.entregas], projetos: [...snap.projetos], lembretes: [...snap.lembretes] };
    for (const op of ops) {
      const lista = v[op.entidade], i = lista.findIndex((x) => x.id === op.id);
      if (op.acao === 'criar') lista.push(completar(v, op.entidade, { id: op.id, ...op.dados }));
      else if (i < 0) continue; // entretanto apagado no portátil
      else if (op.acao === 'apagar') lista.splice(i, 1);
      else if (op.acao === 'editar') lista[i] = completar(v, op.entidade, { ...lista[i], ...op.dados });
      else {
        const l = { ...lista[i] };
        if (op.acao === 'reabrir') l.concluido_em = '';
        else if (l.repeticao !== 'nao') l.data = regras.proximaOcorrencia(l, op.dados.hoje) || l.data;
        else l.concluido_em = op.dados.quando;
        lista[i] = l;
      }
    }
    for (const [e, f] of Object.entries(ORDEM)) v[e].sort(f);
    return v;
  }
  const recalcular = () => { vista = aplicar(dados, fila.ops); };
  const registoBase = (entidade, r) => r && structuredClone(Object.fromEntries(CAMPOS[entidade].map((c) => [c, r[c] ?? (c === 'membros' ? [] : '')])));

  // sobreposições com o que está no telemóvel (o limite de férias em simultâneo só é verificado no portátil)
  function sobreposicoesLocais(e, ignorar) {
    const msgs = e.membros.flatMap((mid) => vista.eventos.filter((c) => c.id !== ignorar && c.membros.includes(mid) && regras.colidem(e, c))
      .map((c) => regras.mensagemConflito(vista.membros.find((x) => x.id === mid)?.nome || '?', c)));
    return [...new Set(msgs)];
  }
  async function escrever(caminho, metodo, corpo = {}) {
    if (!regras) falha('Abra a aplicação uma vez com rede para concluir a atualização.');
    const m = caminho.match(/^\/(eventos|entregas|projetos|lembretes)(?:\/(-?\d+))?(?:\/(concluir|reabrir))?$/);
    if (!m) falha('Isto só se faz no portátil.');
    const [, entidade, idTxt, extra] = m, id = idTxt ? Number(idTxt) : null;
    const acao = extra || { POST: 'criar', PUT: 'editar', DELETE: 'apagar' }[metodo];
    const atual = id ? vista[entidade].find((x) => x.id === id) : null;
    if (acao !== 'criar' && !atual) falha('Registo não encontrado.');
    const op = { op_id: crypto.randomUUID(), entidade, acao, id: id ?? fila.ultimoId - 1, base: registoBase(entidade, atual) };
    if (!dados.opcoes.nuipc) op.sem_nuipc = true;
    if (acao === 'criar' || acao === 'editar') {
      op.dados = normalizar(entidade, corpo, atual);
      if (entidade === 'eventos') {
        const c = sobreposicoesLocais(op.dados, id);
        if (c.length && !corpo.forcar) throw Object.assign(new Error('Existem sobreposições.'), { status: 409, data: { conflitos: c } });
        if (c.length) op.aceites = c;
      }
    } else if (acao === 'concluir') {
      const d = new Date();
      op.dados = { hoje: hojeISO(), quando: `${hojeISO()} ${d.toTimeString().slice(0, 8)}` };
    }
    const antes = fila;
    fila = { ops: [...fila.ops, op], ultimoId: acao === 'criar' ? op.id : fila.ultimoId };
    try { if (chave) await guardar(); } catch (e) { fila = antes; throw new Error('Não foi possível guardar no telemóvel: ' + e.message); }
    recalcular();
    barra();
    const r = vista[entidade].find((x) => x.id === op.id);
    return structuredClone(r ? { ...r, ...(acao === 'concluir' && r.repeticao !== 'nao' ? { proxima: r.data } : {}) } : { ok: true });
  }

  // ---------- consultas (espelham os filtros e a ordem do servidor) ----------
  function procurar(linha, termo, campos) {
    const re = new RegExp(minusculas(termo).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '[\\s\\S]*').replace(/_/g, '[\\s\\S]'));
    return campos.some((c) => linha[c] != null && re.test(minusculas(linha[c])));
  }
  function doAno(mapa, ano, nome) {
    if (mapa[ano]) return mapa[ano];
    const anos = Object.keys(mapa).sort();
    throw new Error(`No telemóvel, ${nome} só está disponível de ${anos[0]} a ${anos.at(-1)}.`);
  }
  function responder(snap, caminho) {
    const url = new URL(caminho, 'http://x'), p = url.pathname, q = Object.fromEntries(url.searchParams);
    const ano = Number(q.ano) || new Date().getFullYear();
    let m;
    if (p === '/membros') return snap.membros;
    if (p === '/eventos') {
      return snap.eventos.filter((e) => (!q.tipo || e.tipo === q.tipo) && (!q.de || e.fim >= q.de) && (!q.ate || e.inicio <= q.ate)
        && (!q.membro || e.membros.includes(Number(q.membro))));
    }
    if ((m = p.match(/^\/eventos\/(-?\d+)$/))) {
      const e = snap.eventos.find((x) => x.id === Number(m[1]));
      if (!e) throw new Error('Registo não encontrado.');
      return e;
    }
    if (p === '/entregas') {
      return snap.entregas.filter((e) => (!q.de || e.data >= q.de) && (!q.ate || e.data <= q.ate)
        && (!q.pesquisa || procurar(e, q.pesquisa, ['processo', 'observacoes'])));
    }
    if (p === '/projetos') {
      return snap.projetos.filter((x) => (!['planeado', 'em_curso', 'suspenso', 'concluido'].includes(q.estado) || x.estado === q.estado)
        && (!q.pesquisa || procurar(x, q.pesquisa, ['nome', 'descricao'])));
    }
    if (p === '/lembretes') {
      const estado = q.estado ?? 'pendentes';
      return snap.lembretes.filter((l) => (estado !== 'pendentes' || l.concluido_em === '') && (estado !== 'concluidos' || l.concluido_em !== '')
        && (!/^\d{4}-\d{2}-\d{2}$/.test(q.ate || '') || l.data <= q.ate) && (!q.membro || l.membros.includes(Number(q.membro)))
        && (!q.pesquisa || procurar(l, q.pesquisa, ['titulo', 'descricao'])));
    }
    if (p === '/processos') {
      let ini = '';
      if (q.membro) {
        ini = (snap.membros.find((x) => x.id === Number(q.membro))?.iniciais || '').toLowerCase();
        if (!ini) return [];
      }
      return snap.processos.filter((x) => (q.estado === 'removidos' ? x.removido_em !== '' : x.removido_em === '')
        && (q.estado !== 'abertos' || (x.fase !== 'conclusao' && x.percentagem < 100))
        && (q.estado !== 'concluidos' || x.fase === 'conclusao' || x.percentagem >= 100)
        && (!q.ano || String(x.data_ref || '').startsWith(`${Number(q.ano)}-`))
        && (!q.pesquisa || procurar(x, q.pesquisa, ['etid', 'nuipc', 'nai', 'inspetor', 'intervencao', 'notas', 'unidade', 'tipo_equipamentos']))
        && (!ini || `;${x.autores};`.includes(`;${ini};`)));
    }
    if (p === '/processos/importacoes') return [];
    if (p === '/distribuicao') return snap.distribuicao;
    if (p === '/sobreposicoes') {
      const h = hojeISO(), s = snap.sobreposicoes;
      return { sobreposicoes: s.sobreposicoes.filter((x) => x.ate >= h), limite_ferias: s.limite_ferias.filter((x) => x.data >= h), ignorados: 0 };
    }
    if (p === '/ferias/plano') return doAno(snap.plano, ano, 'o plano de férias');
    if (p === '/resumo') return doAno(snap.resumo, ano, 'o resumo');
    if (p === '/calendario') {
      const anos = q.so_ano ? [ano] : [ano - 1, ano, ano + 1];
      return { dias: Object.assign({}, ...anos.map((a) => snap.calendario[a] || {})), ultima_sync: snap.cal_sync };
    }
    throw new Error('Não disponível no telemóvel.');
  }
  async function api(caminho, opts = {}) {
    if (!dados) throw new Error('Aplicação bloqueada.');
    if (opts.method && opts.method !== 'GET') return escrever(caminho, opts.method, opts.body);
    return structuredClone(responder(vista, caminho));
  }

  // ---------- ecrãs ----------
  const el = (html) => { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; };
  function barra() {
    if (typeof document === 'undefined') return;
    let b = document.getElementById('barra-movel');
    if (!b) {
      b = el('<div id="barra-movel"><span id="bm-data"></span><span class="grow"></span><button type="button" id="bm-resolver" hidden></button><button type="button" id="bm-sync" class="primario">Sincronizar</button><button type="button" id="bm-bloquear">Bloquear</button><button type="button" id="bm-apagar" title="Apagar os dados deste telemóvel">✕</button></div>');
      document.querySelector('.topbar').append(b);
      b.querySelector('#bm-bloquear').onclick = () => location.reload();
      b.querySelector('#bm-apagar').onclick = () => { if (confirm('Apagar os dados do Equipa neste telemóvel? Terá de voltar a emparelhar.' + avisoPendentes())) apagar(); };
      b.querySelector('#bm-sync').onclick = () => sincronizar();
      b.querySelector('#bm-resolver').onclick = resolver;
    }
    const g = new Date(dados.gerado_em), velho = g.toDateString() !== new Date().toDateString();
    b.classList.toggle('velho', velho);
    b.querySelector('#bm-data').textContent = `${velho ? '⚠ ' : ''}Dados de ${g.toLocaleDateString('pt-PT', { weekday: 'short', day: '2-digit', month: '2-digit' })} ${g.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' })}`;
    const n = fila.ops.length, r = porResolver().length, botao = b.querySelector('#bm-sync');
    botao.textContent = n ? `Sincronizar (${n})` : 'Sincronizar';
    b.querySelector('#bm-resolver').hidden = !r;
    b.querySelector('#bm-resolver').textContent = `⚠ Resolver ${r}`;
  }
  let aSincronizar = false;
  // 1) envia as alterações; 2) traz os dados; só então retira da fila o que foi aplicado (reenviar não duplica)
  async function trocarDados() {
    const enviadas = [...fila.ops];
    let resultados = [];
    if (enviadas.length) {
      ({ resultados } = await pedirServidor('/api/sync/push', codigo, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operacoes: enviadas.map(({ resultado, ...op }) => op) }) }));
    }
    return integrar(enviadas, resultados, await descarregar(codigo));
  }
  async function integrar(enviadas, resultados, novos) {
    const porOp = new Map(resultados.map((r) => [r.op_id, r]));
    // registos novos passam a ter o número do portátil
    const ids = new Map();
    for (const op of enviadas) { const r = porOp.get(op.op_id); if (op.id < 0 && r?.estado === 'ok') ids.set(`${op.entidade}:${op.id}`, r.id); }
    fila = { ...fila, ops: fila.ops.filter((op) => porOp.get(op.op_id)?.estado !== 'ok').map((op) => ({
      ...op, id: ids.get(`${op.entidade}:${op.id}`) ?? op.id, resultado: porOp.get(op.op_id) ?? op.resultado })) };
    dados = novos;
    await guardar({ copia: true });
    recalcular();
    return resultados.filter((r) => r.estado === 'ok').length;
  }
  // ---------- Dropbox ----------
  const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
  const deB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  async function chaveFicheiro(cod, s) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(cod.toUpperCase().replace(/[^A-Z0-9]/g, '')), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: s, iterations: 100000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function cifrarFicheiro(obj, cod) {
    const s = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await chaveFicheiro(cod, s), new TextEncoder().encode(JSON.stringify(obj)));
    return JSON.stringify({ etidgest: 1, sal: b64(s), iv: b64(iv), ct: b64(new Uint8Array(ct)) });
  }
  async function decifrarFicheiro(texto, cod) {
    const j = JSON.parse(texto);
    try { return await decifrar(await chaveFicheiro(cod, deB64(j.sal)), { iv: deB64(j.iv), ct: deB64(j.ct) }); }
    catch { throw new Error('O código mudou no portátil ou o ficheiro está danificado. Apague os dados (✕) e emparelhe de novo.'); }
  }
  async function dropbox({ app, refresh }) {
    const pedir = async (url, opts) => {
      try { return await fetch(url, { ...opts, cache: 'no-store', signal: AbortSignal.timeout(30000) }); }
      catch { throw new Error('Sem ligação ao Dropbox. Verifique a internet.'); }
    };
    const t = await pedir('https://api.dropboxapi.com/oauth2/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh, client_id: app }) });
    if (!t.ok) throw new Error('O Dropbox recusou o acesso. Emparelhe o telemóvel de novo.');
    const Authorization = 'Bearer ' + (await t.json()).access_token;
    return {
      async ler(nome) {
        const r = await pedir('https://content.dropboxapi.com/2/files/download', { method: 'POST', headers: { Authorization, 'Dropbox-API-Arg': JSON.stringify({ path: '/' + nome }) } });
        if (r.status === 409) return null;
        if (!r.ok) throw new Error(`O Dropbox não entregou o ficheiro (${r.status}).`);
        return r.text();
      },
      async gravar(nome, texto) {
        const r = await pedir('https://content.dropboxapi.com/2/files/upload', { method: 'POST', body: texto,
          headers: { Authorization, 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': JSON.stringify({ path: '/' + nome, mode: 'overwrite', mute: true }) } });
        if (!r.ok) throw new Error(`O Dropbox não aceitou o ficheiro (${r.status}).`);
      },
    };
  }
  async function lerPortatil(d, cod) {
    const texto = await d.ler('portatil.etid');
    if (!texto) throw new Error('Ainda não há dados no Dropbox: toque em “Sincronizar” no portátil.');
    const { resultados, ...copia } = await decifrarFicheiro(texto, cod);
    if (copia.versao !== 1 || !Array.isArray(resultados)) throw new Error('Versão diferente: atualize a aplicação.');
    return { resultados, copia };
  }
  // 1) traz o que o portátil enviou; 2) deixa lá o que ainda falta aplicar
  async function trocarPeloDropbox() {
    const d = await dropbox(nuvem);
    const { resultados, copia } = await lerPortatil(d, codigo);
    const porEnviar = new Set(fila.ops.map((o) => o.op_id));
    const confirmadas = await integrar([...fila.ops], resultados.filter((r) => porEnviar.has(r.op_id)), copia);
    await d.gravar('telemovel.etid', await cifrarFicheiro({ operacoes: fila.ops.map(({ resultado, ...op }) => op) }, codigo));
    return confirmadas;
  }

  async function sincronizar() {
    if (aSincronizar) return;
    aSincronizar = true;
    const b = document.getElementById('bm-sync');
    b.disabled = true; b.textContent = 'A sincronizar…';
    try {
      let enviadas;
      try { enviadas = await (nuvem ? trocarPeloDropbox() : trocarDados()); }
      catch (e) {
        if (e.status !== 403) throw e;
        const novo = prompt('O código de emparelhamento mudou no portátil. Escreva o novo código (as alterações por enviar mantêm-se):');
        if (!novo) throw e;
        const antigo = codigo; codigo = novo.trim();
        try { enviadas = await trocarDados(); } catch (e2) { codigo = antigo; throw e2; }
        await guardar({ copia: true });
      }
      navigator.serviceWorker?.getRegistration().then((r) => r?.update()).catch(() => {});
      aoAbrir();
      const r = porResolver().length;
      const espera = nuvem ? fila.ops.filter((o) => !o.resultado).length : 0;
      alert(`Dados atualizados.${espera ? ` ${espera} alteração(ões) no Dropbox: toque em “Sincronizar” no portátil.` : ''}${enviadas ? ` ${enviadas} alteração(ões) aplicada(s) no portátil.` : ''}${r ? `\n\n${r} alteração(ões) não foram aplicadas: toque em “Resolver”.` : ''}`);
      if (r) resolver();
    } catch (e) { alert(e.message); }
    aSincronizar = false;
    b.disabled = false;
    barra();
  }

  // ---------- alterações que o portátil não aplicou ----------
  const porResolver = () => fila.ops.filter((op) => op.resultado && !['ok', 'dependente'].includes(op.resultado.estado));
  const NOMES = { eventos: 'Registo', entregas: 'Entrega para registo', projetos: 'Projeto', lembretes: 'Lembrete' };
  const ACOES = { criar: 'Criar', editar: 'Alterar', apagar: 'Apagar', concluir: 'Concluir', reabrir: 'Reabrir' };
  const ROTULOS = { tipo: 'Tipo', inicio: 'Início', fim: 'Fim', hora_inicio: 'Hora', hora_fim: 'Hora fim', local: 'Local', processo: 'Processo', descricao: 'Descrição', notas: 'Notas',
    membros: 'Elementos', membro_id: 'Entregue por', data: 'Data', observacoes: 'Observações', nome: 'Nome', estado: 'Estado', prazo: 'Prazo', titulo: 'Lembrete', hora: 'Hora', prioridade: 'Prioridade', repeticao: 'Repetição', concluido_em: 'Feito em' };
  const escapar = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function descrever(entidade, r) {
    if (!r) return '<i>(apagado)</i>';
    const nome = (id) => dados.membros.find((m) => m.id === Number(id))?.nome || '?';
    return CAMPOS[entidade].filter((c) => r[c] != null && r[c] !== '' && !(c === 'membros' && !r[c].length))
      .map((c) => `${ROTULOS[c]}: ${escapar(c === 'membros' ? r[c].map(nome).join(', ') : c === 'membro_id' ? nome(r[c]) : c === 'tipo' ? { ferias: 'Férias', saida: 'Saída em serviço', busca: 'Buscas', prevencao: 'Prevenção', reuniao: 'Reunião' }[r[c]] : r[c])}`).join('<br>');
  }
  const mesmoRegisto = (a, b) => a.entidade === b.entidade && a.id === b.id;
  async function decidir(op, escolha) {
    const i = fila.ops.indexOf(op);
    const antes = fila;
    let ops = [...fila.ops], ultimoId = fila.ultimoId;
    if (escolha === 'descartar') ops = ops.filter((o, k) => k < i || !mesmoRegisto(o, op)); // e as que dependiam desta
    else {
      const nova = { ...op, resultado: undefined };
      if (escolha === 'forcar') nova.forcar = true;
      if (escolha === 'minha') nova.base = registoBase(op.entidade, op.resultado.atual);
      if (escolha === 'recriar') {
        Object.assign(nova, { acao: 'criar', id: --ultimoId, base: undefined, op_id: crypto.randomUUID() });
        ops = ops.map((o, k) => (k > i && mesmoRegisto(o, op) ? { ...o, id: ultimoId } : o));
      }
      ops[i] = nova;
    }
    fila = { ops, ultimoId };
    try { await guardar(); } catch (e) { fila = antes; alert(e.message); }
    recalcular(); barra(); aoAbrir();
  }
  function resolver() {
    document.getElementById('resolver')?.remove();
    const lista = porResolver();
    if (!lista.length) return;
    const d = el('<dialog id="resolver"><form method="dialog"><h2>Alterações por resolver</h2><div></div><p class="info">Depois de escolher, toque em “Sincronizar”.</p><div class="dlg-actions"><span class="grow"></span><button>Fechar</button></div></form></dialog>');
    for (const op of lista) {
      const r = op.resultado;
      const porque = { sobreposicao: `Há sobreposições:<br>• ${(r.conflitos || []).map(escapar).join('<br>• ')}`, alterado: 'Entretanto foi alterado no portátil.',
        apagado: 'Entretanto foi apagado no portátil.', invalido: escapar(r.erro) }[r.estado];
      const botoes = { sobreposicao: [['forcar', 'Gravar mesmo assim'], ['descartar', 'Descartar']],
        alterado: [['minha', 'Usar a minha'], ['descartar', 'Manter a do portátil']],
        apagado: [...(op.acao === 'editar' ? [['recriar', 'Criar de novo']] : []), ['descartar', 'Manter apagado']],
        invalido: [['descartar', 'Descartar']] }[r.estado];
      const meu = op.acao === 'apagar' ? '<i>apagar</i>' : op.acao === 'concluir' ? '<i>marcar como feito</i>' : op.acao === 'reabrir' ? '<i>reabrir</i>' : descrever(op.entidade, op.dados);
      const cartao = el(`<div class="card conflito"><b>${ACOES[op.acao]} — ${NOMES[op.entidade]}</b><p class="erro">${porque}</p>
        <p><b>No telemóvel:</b><br>${meu}</p>${r.estado === 'alterado' ? `<p><b>No portátil:</b><br>${descrever(op.entidade, r.atual)}</p>` : ''}<div class="toolbar"></div></div>`);
      for (const [escolha, rotulo] of botoes) {
        const b = el(`<button type="button">${rotulo}</button>`);
        b.onclick = async () => { await decidir(op, escolha); d.close(); d.remove(); resolver(); };
        cartao.querySelector('.toolbar').append(b);
      }
      d.querySelector('form > div').append(cartao);
    }
    document.body.append(d);
    d.showModal();
  }
  // usado pela interface para assinalar o que ainda não foi enviado
  const pendentes = () => ({ total: fila.ops.length, ids: (entidade) => new Set(fila.ops.filter((o) => o.entidade === entidade).map((o) => o.id)) });
  // lê o QR de emparelhamento com a câmara (tem de ser dentro da app: o Safari não partilha dados com ela)
  async function lerQR(caixa, aoLer) {
    const video = document.createElement('video');
    video.muted = true; video.playsInline = true;
    let fluxo;
    try {
      fluxo = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    } catch { throw new Error('Não foi possível abrir a câmara. Autorize-a ou escreva o código.'); }
    const parar = () => { fluxo.getTracks().forEach((t) => t.stop()); caixa.replaceChildren(); };
    const cancelar = el('<button type="button">Cancelar leitura</button>');
    cancelar.onclick = parar;
    caixa.replaceChildren(video, cancelar);
    video.srcObject = fluxo;
    await video.play();
    const tela = document.createElement('canvas'), g = tela.getContext('2d', { willReadFrequently: true });
    const olhar = () => {
      if (!video.isConnected || !fluxo.active) return parar(); // cancelado ou ecrã fechado
      if (video.videoWidth) {
        tela.width = video.videoWidth; tela.height = video.videoHeight;
        g.drawImage(video, 0, 0);
        const r = jsQR(g.getImageData(0, 0, tela.width, tela.height).data, tela.width, tela.height);
        const cod = emNuvem ? r?.data.match(/^ETIDGEST2:.+$/)?.[0] : r?.data.match(/^ETIDGEST:([A-Z0-9-]{16,24})$/)?.[1];
        if (cod) { parar(); return aoLer(cod); }
      }
      setTimeout(olhar, 150);
    };
    olhar();
  }
  function abrir(ecra) {
    ecra.remove();
    document.body.classList.remove('bloqueado');
    barra();
    aoAbrir();
  }
  async function ecraEntrada() {
    const existe = await lerCofre();
    const ecra = el(`<div id="cofre"><form class="card">
      <h2>${existe ? 'Equipa bloqueado' : 'Emparelhar este telemóvel'}</h2>
      ${existe ? '' : `<p class="info">No portátil, abra o separador <b>Telemóvel</b> e leia o QR (“Emparelhamento” ou o do código). Escolha depois um PIN ou frase-passe (mínimo ${PIN_MIN} caracteres; quanto mais longo, mais seguro).</p>
      <button type="button" id="c-qr">📷 Ler QR code</button><div id="c-camara"></div>
      <div class="campo"><label>Código de emparelhamento</label><input id="c-codigo" autocapitalize="characters" autocorrect="off" spellcheck="false" required></div>`}
      <div class="campo"><label>${existe ? 'PIN ou frase-passe' : 'Novo PIN ou frase-passe'}</label><input id="c-pin" type="password" required autocomplete="off"></div>
      ${existe ? '' : '<div class="campo"><label>Repetir</label><input id="c-pin2" type="password" required autocomplete="off"></div>'}
      <p class="erro" id="c-erro" hidden></p>
      <button type="submit" class="primario">${existe ? 'Abrir' : 'Emparelhar e sincronizar'}</button>
      ${existe ? '<button type="button" id="c-apagar" class="ligacao">Esqueci-me do PIN — apagar dados</button>' : ''}
    </form></div>`);
    document.body.append(ecra);
    const $c = (s) => ecra.querySelector(s);
    if (existe) $c('#c-apagar').onclick = () => { if (confirm('Apagar os dados deste telemóvel? Se houver alterações por enviar, perdem-se.')) apagar(); };
    if (!existe) $c('#c-qr').onclick = async () => {
      const erro = $c('#c-erro');
      erro.hidden = true;
      try { await lerQR($c('#c-camara'), (cod) => { $c('#c-codigo').value = cod; $c('#c-pin').focus(); }); }
      catch (e) { erro.textContent = e.message; erro.hidden = false; }
    };
    $c('form').onsubmit = async (ev) => {
      ev.preventDefault();
      const erro = $c('#c-erro'), botao = $c('[type=submit]'), pin = $c('#c-pin').value;
      erro.hidden = true; botao.disabled = true;
      try {
        if (existe) {
          const k = await derivar(pin, existe.sal);
          try { ({ codigo, dados, nuvem = null } = await decifrar(k, existe)); }
          catch { throw new Error('PIN errado.'); }
          chave = k; sal = existe.sal;
          const p = await bd('readonly', (s) => s.get('pendentes'));
          fila = p ? await decifrar(k, p) : { ops: [], ultimoId: 0 };
        } else {
          if (pin.length < PIN_MIN) throw new Error(`O PIN tem de ter pelo menos ${PIN_MIN} caracteres.`);
          if (pin !== $c('#c-pin2').value) throw new Error('Os dois PIN não coincidem.');
          codigo = $c('#c-codigo').value.trim();
          if (emNuvem) {
            const m = codigo.match(/^ETIDGEST2:([^:]+):([^:]+):([A-Za-z0-9-]+)$/);
            if (!m) throw new Error('Leia o QR “Emparelhamento” no separador Telemóvel do portátil.');
            nuvem = { app: m[1], refresh: m[2] };
            codigo = m[3];
            dados = (await lerPortatil(await dropbox(nuvem), codigo)).copia;
          } else dados = await descarregar(codigo);
          sal = crypto.getRandomValues(new Uint8Array(16));
          chave = await derivar(pin, sal);
          fila = { ops: [], ultimoId: 0 };
          await guardar({ copia: true });
          navigator.storage?.persist?.();
        }
        recalcular();
        abrir(ecra);
      } catch (e) { dados = null; erro.textContent = e.message; erro.hidden = false; botao.disabled = false; }
    };
  }
  function iniciar(callback) {
    aoAbrir = callback;
    document.documentElement.classList.add('movel');
    document.body.classList.add('bloqueado');
    navigator.serviceWorker?.register('sw.js').catch((e) => console.warn('Sem modo offline:', e.message));
    // ao voltar à aplicação depois de algum tempo, pede novamente o PIN (recarregar limpa a memória)
    let saiu = 0;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) saiu = Date.now();
      else if (dados && saiu && Date.now() - saiu > BLOQUEIO_MS) location.reload();
    });
    ecraEntrada();
  }

  // para testes em Node: usar uma cópia e uma fila sem armazenamento
  const teste = { cifrarFicheiro, decifrarFicheiro, trocarPeloDropbox, ligar: (n, c) => { nuvem = n; codigo = c; }, escrever, aplicar, preparar: (snap) => { dados = snap; fila = { ops: [], ultimoId: 0 }; recalcular(); }, fila: () => fila, vista: () => vista };
  return { movel, api, iniciar, responder, pendentes, dados: () => dados, teste };
})();
if (typeof module !== 'undefined') module.exports = ETID;
