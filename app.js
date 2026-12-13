'use strict';
// ---------- utilitários ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const fmt = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return fmt(d); };
const weekday = (s) => parse(s).getUTCDay();
const horario = (e) => e.hora_inicio ? `${esc(e.hora_inicio)}${e.hora_fim ? '–' + esc(e.hora_fim) : ''}` : '';
const segunda = (s) => addDays(s, -((weekday(s) + 6) % 7));
const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const dpt = (s) => { if (!s) return ''; const [y, m, d] = s.split('-'); return `${d}/${m}/${y}`; };
const dptc = (s) => `${DIAS[weekday(s)]} ${dpt(s)}`;
const TIPOS = {
  ferias: { nome: 'Férias', letra: 'F', plural: 'Férias' },
  saida: { nome: 'Saída em serviço', letra: 'S', plural: 'Saídas em serviço' },
  busca: { nome: 'Buscas', letra: 'B', plural: 'Buscas' },
  prevencao: { nome: 'Prevenção', letra: 'P', plural: 'Prevenções' },
  reuniao: { nome: 'Reunião', letra: 'R', plural: 'Reuniões' },
};
const CATEGORIAS = ['Especialista de Polícia Científica em Chefia', 'Especialista de Polícia Científica'];
const SIGLA_CAT = { 'Especialista de Polícia Científica em Chefia': 'Chefia', 'Especialista de Polícia Científica': 'EPC' };
// agrupa elementos por categoria, mantendo a ordem definida
function porCategoria(lista) {
  const grupos = CATEGORIAS.map((cat) => ({ cat, membros: lista.filter((m) => m.categoria === cat) }));
  const outros = lista.filter((m) => !CATEGORIAS.includes(m.categoria));
  if (outros.length) grupos.push({ cat: 'Sem categoria', membros: outros });
  return grupos.filter((g) => g.membros.length);
}
const PRIORIDADE = ['ferias', 'busca', 'saida', 'reuniao', 'prevencao']; // o que se mostra na célula do mapa

async function api(path, opts = {}) {
  if (ETID.movel) return ETID.api(path, opts);
  const r = await fetch('/api' + path, { headers: { 'Content-Type': 'application/json' }, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.erro || 'Erro'), { status: r.status, data });
  return data;
}
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2500); }

const state = { view: 'hoje', membros: [], cal: {}, calAno: null, calSync: null, mes: hoje().slice(0, 7), ano: Number(hoje().slice(0, 4)), filtroMembro: '', mostrarPassados: true, anoLista: '' };
const intervaloLista = () => state.anoLista ? { de: `${state.anoLista}-01-01`, ate: `${state.anoLista}-12-31` } : {};
const nomeMembro = (id) => state.membros.find((m) => m.id === id)?.nome ?? '?';
const ativos = () => state.membros.filter((m) => m.ativo);
const tags = (ids) => ids.map((id) => `<span class="tag">${esc(nomeMembro(id))}</span>`).join('');

async function carregarMembros() { state.membros = await api('/membros'); }
async function carregarFeriados(ano) {
  if (state.calAno === ano) return;
  const r = await api('/calendario?ano=' + ano);
  state.cal = r.dias; state.calSync = r.ultima_sync; state.calAno = ano;
}
const calDia = (d) => state.cal[d] || [];
const naoUtil = (d) => calDia(d).some((e) => e.nao_util);
const nomesDia = (d) => calDia(d).map((e) => e.nome + (e.nao_util ? '' : e.tipo === 'comemorativa' ? '' : ' (dia útil)')).join(' · ');
function diasUteis(i, f) {
  let n = 0;
  for (let d = i; d <= f; d = addDays(d, 1)) { const w = weekday(d); if (w && w !== 6 && !naoUtil(d)) n++; }
  return n;
}

// ---------- navegação ----------
$('#nav').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-view]'); if (!b) return;
  state.view = b.dataset.view; location.hash = state.view; state.feriasMembro = null; state.mapaMembro = null; render();
});
async function render() {
  document.documentElement.dataset.vista = state.view;
  document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('active', b.dataset.view === state.view));
  const main = $('#main');
  try {
    await carregarMembros();
    await carregarFeriados(state.view === 'mapa' ? Number(state.mes.slice(0, 4)) : state.view === 'ferias' ? (state.anoPlano ||= Number(hoje().slice(0, 4))) : state.ano);
    const fn = { hoje: vHoje, ferias: vFerias, mapa: vMapa, equipa: vEquipa, resumo: vResumo, prevencao: vPrevencao, calendario: vCalendario, telemovel: vTelemovel, entregas: vEntregas, projetos: vProjetos, lembretes: vLembretes, processos: vProcessos }[state.view] || vLista;
    await fn(main);
    ajustarEcra(main);
    atualizarBadgeLembretes();
  } catch (e) {
    main.innerHTML = `<p class="erro">${esc(e.message)}</p>`;
    // no telemóvel só há alguns anos disponíveis: volta ao atual para o separador continuar utilizável
    if (ETID.movel) { state.anoPlano = null; state.ano = Number(hoje().slice(0, 4)); state.calAno = null; }
  }
}
// tabelas largas deslizam na horizontal; no telemóvel (só consulta) os campos que gravam ficam desativados
function ajustarEcra(main) {
  main.querySelectorAll('table.lista, table.cal-membro').forEach((t) => {
    if (t.parentElement.classList.contains('rolar')) return;
    const d = document.createElement('div'); d.className = 'rolar'; t.replaceWith(d); d.append(t);
  });
  if (!ETID.movel) return;
  main.querySelectorAll('[data-direito], [data-max], #p-omissao, [data-nu], [data-cfg], #f-data').forEach((i) => (i.disabled = true));
  // assinala o que ainda não foi enviado para o portátil
  const p = ETID.pendentes();
  if (!p.total) return;
  const eventos = p.ids('eventos'), lembretes = p.ids('lembretes');
  const marcar = (sel, chave, ids) => main.querySelectorAll(sel).forEach((x) => { if (ids.has(Number(x.dataset[chave]))) x.classList.add('pendente'); });
  const porVista = { entregas: 'entregas', projetos: 'projetos', lembretes: 'lembretes', prevencao: 'eventos', saida: 'eventos', busca: 'eventos', reuniao: 'eventos' }[state.view];
  if (porVista) marcar('tr[data-id]', 'id', p.ids(porVista));
  marcar('[data-ev]', 'ev', eventos); marcar('[data-abrir-ev]', 'abrirEv', eventos); marcar('[data-abrir-lembrete]', 'abrirLembrete', lembretes);
  if (['hoje', 'ferias', 'resumo', 'processos'].includes(state.view)) {
    main.insertAdjacentHTML('afterbegin', '<p class="info nota-pendentes">Sobreposições, plano de férias, resumo e distribuição são os do portátil: ainda não contam com as alterações por enviar.</p>');
  }
}

// ---------- Hoje ----------
const ICONES = {
  disp: '<path d="M20 6 9 17l-5-5"/>',
  prevencao: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  ferias: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
  saida: '<path d="M3 11l18-8-8 18-2-8z"/>',
  busca: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-5-5"/>',
  reuniao: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.5 2.5-6 6-6s6 2.5 6 6M16 5.5a3 3 0 010 5.5M18 14.5c2 .8 3 2.8 3 5.5"/>',
  lembrete: '<path d="M6 16v-5a6 6 0 0112 0v5l2 2H4zM10 21h4"/>',
};
const icone = (n) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICONES[n]}</svg>`;
const siglas = (nome) => { const p = String(nome).trim().split(/\s+/); return ((p[0]?.[0] || '') + (p.length > 1 ? p.at(-1)[0] : '')).toUpperCase(); };
const avatares = (ids) => `<span class="avatares">${ids.map((id) => `<span class="av" title="${esc(nomeMembro(id))}">${esc(siglas(nomeMembro(id)))}</span>`).join('')}</span>`;
// “hoje”, “amanhã”, “em 3 dias”
function daqui(d, h) {
  const n = Math.round((Date.parse(d) - Date.parse(h)) / 864e5);
  return n <= 0 ? 'hoje' : n === 1 ? 'amanhã' : `em ${n} dias`;
}

async function vHoje(main) {
  const h = hoje(), seg = segunda(h), prox = addDays(seg, 7), ate = addDays(h, 14);
  const [evs, sob, lems] = await Promise.all([api(`/eventos?de=${addDays(seg, -1)}&ate=${ate}`), api('/sobreposicoes'), api(`/lembretes?ate=${addDays(h, 7)}`)]);
  const prevAtual = evs.filter((e) => e.tipo === 'prevencao' && e.inicio <= h && e.fim > h);
  const prevProx = evs.filter((e) => e.tipo === 'prevencao' && e.inicio === (prevAtual[0]?.fim || prox));
  const ferias = evs.filter((e) => e.tipo === 'ferias' && e.inicio <= h && e.fim >= h);
  const feriasProx = evs.filter((e) => e.tipo === 'ferias' && e.inicio > h);
  const saidas = evs.filter((e) => e.tipo === 'saida' && e.inicio <= h && e.fim >= h);
  const saidasProx = evs.filter((e) => e.tipo === 'saida' && e.inicio > h);
  const buscas = evs.filter((e) => e.tipo === 'busca' && e.fim >= h);
  const reunioes = evs.filter((e) => e.tipo === 'reuniao' && e.inicio >= h);
  const equipa = ativos();
  const membrosDe = (arr) => new Set(arr.flatMap((e) => e.membros));
  const emPrev = membrosDe(prevAtual);
  const fora = { ferias: membrosDe(ferias), saida: membrosDe(saidas), busca: membrosDe(buscas.filter((e) => e.inicio <= h)) };
  const estado = (m) => (fora.ferias.has(m.id) ? 'ferias' : fora.saida.has(m.id) ? 'saida' : fora.busca.has(m.id) ? 'busca' : emPrev.has(m.id) ? 'prevencao' : 'disp');
  const ROTULO = { disp: 'Disponível', prevencao: 'Prevenção', ferias: 'Férias', saida: 'Fora', busca: 'Buscas' };
  const disponiveis = equipa.filter((m) => estado(m) === 'disp');
  const pct = equipa.length ? Math.round((disponiveis.length / equipa.length) * 100) : 0;
  const atraso = lems.filter((l) => l.data < h).length;

  // próximos 14 dias: quantos estão livres em cada dia útil (mesma regra de hoje)
  const dias = Array.from({ length: 14 }, (_, i) => {
    const d = addDays(h, i), util = weekday(d) % 6 !== 0 && !naoUtil(d);
    const ocupados = membrosDe(evs.filter((e) => (e.tipo === 'ferias' || e.tipo === 'saida' || e.tipo === 'busca') && e.inicio <= d && e.fim >= d));
    membrosDe(evs.filter((e) => e.tipo === 'prevencao' && e.inicio <= d && e.fim > d)).forEach((id) => ocupados.add(id));
    return { d, util, livres: equipa.filter((m) => !ocupados.has(m.id)).length };
  });

  const kpi = (alvo, tipo, valor, titulo, nota) => tem[tipo] && `<button type="button" class="kpi t-${tipo}" data-ir="${alvo}">
    <span class="kpi-ic">${icone(tipo)}</span><span class="kpi-n">${valor}</span><span class="kpi-t">${titulo}</span><span class="kpi-s">${nota || '&nbsp;'}</span></button>`;
  const cartao = (tipo, titulo, n, corpo, largo) => `<section class="dcard t-${tipo}${largo ? ' largo' : ''}" id="d-${tipo}">
    <header><span class="kpi-ic">${icone(tipo)}</span><h3>${titulo}</h3>${n === '' ? '' : `<span class="conta">${n}</span>`}</header>${corpo}</section>`;
  const item = (e, quando, texto, extra = '') => `<li><button type="button" class="linha-ev" data-abrir-ev="${e.id}">
    <span class="quando">${quando}</span><span class="o-que"><b>${texto}</b>${extra ? `<span class="sub">${extra}</span>` : ''}</span>${avatares(e.membros)}</button></li>`;
  const lista = (itens) => `<ul>${itens.join('')}</ul>`;
  const seccao = (titulo, itens) => (itens.length ? `<h4>${titulo}</h4>${lista(itens)}` : '');

  // só aparece o que tem alguma coisa nos próximos 3 dias (o que está a decorrer conta)
  const limite = addDays(h, 3);
  const perto = (...listas) => listas.some((l) => l.some((e) => e.inicio <= limite));
  const tem = { prevencao: perto(prevAtual, prevProx), lembrete: lems.some((l) => l.data <= limite), ferias: perto(ferias, feriasProx),
    saida: perto(saidas, saidasProx), busca: perto(buscas), reuniao: perto(reunioes) };
  const cartoes = [], vazios = [];
  const juntar = (mostrar, nome, html) => (mostrar ? cartoes.push(html()) : vazios.push(nome));
  juntar(tem.prevencao, 'prevenção', () => cartao('prevencao', 'De prevenção', '',
    `${prevAtual.length ? prevAtual.map((e) => `<div class="destaque">${avatares(e.membros)}<div><div class="grande">${e.membros.map((id) => esc(nomeMembro(id))).join(', ')}</div><div class="sub">seg ${dpt(e.inicio)} → seg ${dpt(e.fim)}</div></div></div>`).join('') : '<p class="vazio">Sem prevenção atribuída esta semana.</p>'}
    <p class="sub">Próxima semana: ${prevProx.length ? `<b>${prevProx.map((e) => e.membros.map((id) => esc(nomeMembro(id))).join(', ')).join(' / ')}</b>` : '<em>por atribuir</em>'}</p>`));
  juntar(tem.lembrete, 'lembretes', () => `<div id="d-lembrete">${cartaoLembretes(lems, h)}</div>`);
  juntar(tem.ferias, 'férias', () => cartao('ferias', 'Férias', ferias.length + feriasProx.length,
    seccao('Hoje', ferias.map((e) => item(e, `até ${dpt(e.fim).slice(0, 5)}`, e.membros.map((id) => esc(nomeMembro(id))).join(', '))))
    + seccao('Próximos 14 dias', feriasProx.map((e) => item(e, daqui(e.inicio, h), e.membros.map((id) => esc(nomeMembro(id))).join(', '), `${dpt(e.inicio)} → ${dpt(e.fim)}`)))));
  juntar(tem.saida, 'serviço fora', () => cartao('saida', 'Serviço fora', saidas.length + saidasProx.length,
    seccao('Hoje', saidas.map((e) => item(e, horario(e) || 'hoje', esc(e.local || 'Saída'), esc(e.descricao))))
    + seccao('Próximas', saidasProx.map((e) => item(e, daqui(e.inicio, h), esc(e.local || 'Saída'), `${dptc(e.inicio)}${e.descricao ? ' · ' + esc(e.descricao) : ''}`)))));
  juntar(tem.busca, 'buscas', () => cartao('busca', 'Buscas agendadas', buscas.length,
    lista(buscas.map((e) => item(e, daqui(e.inicio, h), esc(e.local || 'Busca'), `${e.inicio === e.fim ? dptc(e.inicio) : `${dpt(e.inicio)} → ${dpt(e.fim)}`}${e.hora_inicio ? ' · ' + esc(e.hora_inicio) : ''}${e.processo ? ' · ' + esc(e.processo) : ''}`)))));
  juntar(tem.reuniao, 'reuniões', () => cartao('reuniao', 'Reuniões', reunioes.length,
    lista(reunioes.map((e) => item(e, daqui(e.inicio, h), esc(e.descricao || 'Reunião'), `${dptc(e.inicio)}${e.hora_inicio ? ' · ' + horario(e) : ''}${e.local ? ' · ' + esc(e.local) : ''}`)))));

  main.innerHTML = `
    <div class="toolbar"><h1>${dptc(h)}${calDia(h).length ? ` — <span class="sub">${esc(nomesDia(h))}</span>` : ''}</h1><span class="grow"></span>
      ${Object.entries(TIPOS).map(([t, v]) => `<button data-novo="${t}">+ ${v.nome}</button>`).join('')}</div>
    ${cartaoSobreposicoes(sob)}
    <div class="heroi">
      <section class="hero-disp"><div class="anel" style="--p:${pct}"><div><b>${disponiveis.length}</b><span>de ${equipa.length}</span></div></div>
        <div><h3>Disponíveis hoje</h3><div class="hero-pct">${pct}%</div><div class="sub">da equipa livre</div></div></section>
      <section class="hero-graf"><h3>Disponíveis nos próximos 14 dias</h3><div class="dbarras">
        ${dias.map((x, i) => `<div class="dbarra${x.util ? '' : ' folga'}${i ? '' : ' agora'}" tabindex="0" aria-label="${dptc(x.d)}: ${x.util ? `${x.livres} de ${equipa.length} disponíveis` : 'dia não útil'}" data-dica="${dptc(x.d).slice(0, -5)} · ${x.util ? `${x.livres} de ${equipa.length}` : 'não útil'}">
          <div class="coluna">${x.util ? `<i style="height:${equipa.length ? (x.livres / equipa.length) * 100 : 0}%">${i ? '' : `<em>${x.livres}</em>`}</i>` : ''}</div>
          <span>${DIAS[weekday(x.d)][0].toUpperCase()}<br>${Number(x.d.slice(8))}</span></div>`).join('')}
      </div></section>
    </div>
    <div class="kpis">${[
      kpi('prevencao', 'prevencao', emPrev.size, 'De prevenção', [...emPrev].map((id) => esc(nomeMembro(id).split(' ')[0])).join(', ') || 'por atribuir'),
      kpi('ferias', 'ferias', fora.ferias.size, 'De férias', feriasProx.length ? `+${feriasProx.length} a caminho` : ''),
      kpi('saida', 'saida', fora.saida.size, 'Fora hoje', saidasProx.length ? `${saidasProx.length} próxima(s)` : ''),
      kpi('busca', 'busca', buscas.length, 'Buscas', buscas.length ? daqui(buscas[0].inicio, h) : ''),
      kpi('reuniao', 'reuniao', reunioes.length, 'Reuniões', reunioes.length ? daqui(reunioes[0].inicio, h) : ''),
      kpi('lembrete', 'lembrete', lems.length, 'Lembretes', atraso ? `<span class="atraso">⚠ ${atraso} em atraso</span>` : ''),
    ].filter(Boolean).join('')}</div>
    ${equipa.length ? `<div class="equipa-hoje">${[...equipa].sort((a, b) => emPrev.has(b.id) - emPrev.has(a.id)).map((m) => { const s = estado(m); return `<div class="pessoa t-${s}${emPrev.has(m.id) ? ' prev' : ''}"${emPrev.has(m.id) ? ' title="De prevenção"' : ''}><span class="av">${esc(siglas(m.nome))}</span><span><b>${esc(m.nome)}</b><span class="est">${emPrev.has(m.id) && s !== 'prevencao' ? 'Prevenção · ' : ''}${ROTULO[s]}</span></span>${emPrev.has(m.id) ? icone('prevencao') : ''}</div>`; }).join('')}</div>` : ''}
    <div class="dcards">${cartoes.join('')}</div>
    ${vazios.length ? `<p class="sub">Sem nada nos próximos 3 dias: ${vazios.join(', ')}.</p>` : ''}
    ${state.membros.length ? '' : '<p class="card" style="margin-top:16px">Comece por adicionar os elementos da equipa no separador <b>Equipa</b>.</p>'}`;
  // um indicador leva ao seu cartão; se não houver cartão, ao separador
  main.querySelectorAll('[data-ir]').forEach((b) => (b.onclick = () => {
    const alvo = $('#d-' + b.dataset.ir, main);
    if (alvo) return alvo.scrollIntoView({ behavior: 'smooth', block: 'center' });
    document.querySelector(`#nav button[data-view="${b.dataset.ir === 'lembrete' ? 'lembretes' : b.dataset.ir}"]`)?.click();
  }));
  main.querySelectorAll('[data-novo]').forEach((b) => (b.onclick = () => abrirEvento({ tipo: b.dataset.novo })));
  ligarLembretes(main, lems);
  main.querySelectorAll('[data-abrir-ev]').forEach((b) => (b.onclick = async () => {
    const id = Number(b.dataset.abrirEv), e = await api('/eventos/' + id).catch(() => null);
    if (e) abrirEvento(e);
  }));
  const ignorar = async (chaves) => { await api('/sobreposicoes/ignorar', { method: 'POST', body: { chaves } }); render(); };
  main.querySelectorAll('[data-ignorar]').forEach((b) => (b.onclick = () => ignorar(JSON.parse(b.dataset.ignorar))));
  const limpar = $('#sob-limpar', main);
  if (limpar) limpar.onclick = () => {
    if (confirm('Limpar todos os avisos de sobreposição?\n\nNenhum registo é alterado. Um aviso volta a aparecer se algum dos registos envolvidos for alterado.'))
      ignorar([...sob.sobreposicoes.map((s) => s.chave), ...sob.limite_ferias.map((c) => c.chave)]);
  };
  const repor = $('#sob-repor', main);
  if (repor) repor.onclick = async () => { await api('/sobreposicoes/ignorar', { method: 'DELETE' }); render(); };
}
// Quadro de sobreposições (de hoje em diante): o mesmo elemento em dois registos que colidem, e dias acima do limite de férias
function cartaoSobreposicoes(sob) {
  const n = sob.sobreposicoes.length + sob.limite_ferias.length;
  const repor = sob.ignorados ? ` <button type="button" class="ligacao" id="sob-repor">Mostrar de novo ${sob.ignorados} aviso(s) limpo(s)</button>` : '';
  if (!n) return `<p class="sem-sobrepos">✓ Sem sobreposições de hoje em diante.${repor}</p>`;
  const per = (a, b) => a === b ? dptc(a) : `${dpt(a)} → ${dpt(b)}`;
  const reg = (e) => `<button type="button" class="ligacao" data-abrir-ev="${e.id}">${TIPOS[e.tipo].nome}${e.tipo === 'prevencao' ? ` (semana de ${dpt(e.inicio)})` : ` ${per(e.inicio, e.fim)}`}${e.hora_inicio ? ' ' + horario(e) : ''}${e.local || e.descricao ? ` — ${esc(e.local || e.descricao)}` : ''}</button>`;
  // dias acima do limite de férias, agrupados em períodos seguidos por categoria
  const lim = [];
  for (const c of sob.limite_ferias) {
    const u = lim.findLast((x) => x.categoria === c.categoria);
    if (u && u.nomes.join() === c.nomes.join() && addDays(u.ate, 1) <= c.data && c.data <= addDays(u.ate, 4)) u.ate = c.data;
    else lim.push({ ...c, de: c.data, ate: c.data, chaves: [] });
    lim.at(-1).chaves.push(c.chave);
  }
  const x = (chaves) => `<button type="button" class="sob-x" title="Limpar este aviso (não altera os registos)" data-ignorar="${esc(JSON.stringify(chaves))}">✕</button>`;
  return `<div class="card sobrepos"><div class="toolbar" style="margin-bottom:6px"><h3 style="margin:0">⚠ Sobreposições (${n})</h3><span class="grow"></span>
    <button type="button" id="sob-limpar" title="Esconde estes avisos sem alterar nenhum registo. Voltam a aparecer se algum dos registos for alterado.">Limpar avisos</button></div><ul>
    ${sob.sobreposicoes.map((s) => `<li>${x([s.chave])}<b>${esc(s.membro)}</b> <span class="sub">${per(s.desde, s.ate)}</span><div>${reg(s.a)} <span class="sub">×</span> ${reg(s.b)}</div></li>`).join('')}
    ${lim.map((c) => `<li>${x(c.chaves)}<b>Limite de férias</b> <span class="sub">${per(c.de, c.ate)}</span><div>${esc(c.categoria)}: ${c.nomes.length} de férias em simultâneo (máx. ${c.max}) — ${c.nomes.map(esc).join(', ')}</div></li>`).join('')}
  </ul><p class="sub">Clique num registo para o abrir e corrigir, ou em ✕ para limpar o aviso sem alterar nada.${repor}</p></div>`;
}

// ---------- Mapa mensal ----------
const mapaUI = { filtro: new Set(), procura: '', fechados: new Set() };
async function vMapa(main) {
  if (state.mapaMembro) return vMapaMembro(main);
  const [y, m] = state.mes.split('-').map(Number);
  const ini = `${state.mes}-01`, fim = fmt(new Date(Date.UTC(y, m, 0)));
  const evs = await api(`/eventos?de=${addDays(ini, -7)}&ate=${fim}`);
  const dias = []; for (let d = ini; d <= fim; d = addDays(d, 1)) dias.push(d);
  const h = hoje();
  const util = (d) => weekday(d) % 6 !== 0 && !naoUtil(d);
  const classeDia = (d) => [weekday(d) % 6 === 0 ? 'fds' : '', naoUtil(d) ? 'fer' : calDia(d).length ? 'evt' : '', d === h ? 'hj' : ''].join(' ');
  const membros = state.membros.filter((mm) => mm.ativo || evs.some((e) => e.membros.includes(mm.id) && e.fim >= ini));
  // prevenção: seg→seg; a segunda final é passagem de turno. Férias não se mostram em fins de semana nem feriados
  const doDia = (mid, d) => evs.filter((e) => e.membros.includes(mid) && e.inicio <= d && (e.tipo === 'prevencao' ? e.fim > d : e.fim >= d) && !(e.tipo === 'ferias' && !util(d)))
    .sort((a, b) => !!mapaUI.filtro.has(b.tipo) - !!mapaUI.filtro.has(a.tipo) || PRIORIDADE.indexOf(a.tipo) - PRIORIDADE.indexOf(b.tipo));
  const prevHoje = new Set(evs.filter((e) => e.tipo === 'prevencao' && e.inicio <= h && e.fim > h).flatMap((e) => e.membros));
  const linha = (mm) => {
    const cels = dias.map((d) => doDia(mm.id, d));
    const conta = {};
    cels.forEach((l, k) => { if (util(dias[k]) || l[0]?.tipo === 'prevencao') new Set(l.map((e) => e.tipo)).forEach((t) => (conta[t] = (conta[t] || 0) + 1)); });
    const celulas = dias.map((d, k) => {
      const l = cels[k], e = l[0];
      if (!e) return `<td class="cel ${classeDia(d)}" data-m="${mm.id}" data-d="${d}"></td>`;
      // dias seguidos do mesmo registo desenham-se como uma única barra
      const antes = cels[k - 1]?.[0]?.id === e.id, depois = cels[k + 1]?.[0]?.id === e.id;
      return `<td class="cel ${classeDia(d)}" data-m="${mm.id}" data-d="${d}" data-ev="${e.id}"><span class="bloco c-${e.tipo}${antes ? ' cont-e' : ''}${depois ? ' cont-d' : ''}" data-tipo="${e.tipo}">${antes ? '' : TIPOS[e.tipo].letra}</span>${l.length > 1 ? `<i class="mais">+${l.length - 1}</i>` : ''}</td>`;
    }).join('');
    const totais = Object.keys(TIPOS).filter((t) => conta[t]).map((t) => `<span class="tot c-${t}" title="${TIPOS[t].nome}: ${conta[t]} dia(s)">${TIPOS[t].letra} ${conta[t]}</span>`).join('');
    return `<tr class="pl${mm.ativo ? '' : ' inativo'}${prevHoje.has(mm.id) ? ' de-prev' : ''}" data-nome="${esc(mm.nome.toLowerCase())}" data-cat="${esc(mm.categoria)}">
      <td class="nome"><button type="button" class="pessoa-mapa" data-membro="${mm.id}" title="Ver o calendário de ${esc(mm.nome)}"><span class="av">${esc(siglas(mm.nome))}</span>
      <span class="quem"><b>${esc(mm.nome)}</b><span class="tots">${prevHoje.has(mm.id) ? '<span class="tot prev-agora">De prevenção</span>' : ''}${totais}</span></span></button></td>${celulas}</tr>`;
  };
  // quantos estão livres em cada dia útil (mesma regra do Dashboard)
  const ativosMapa = ativos();
  const livres = dias.map((d) => (util(d) ? ativosMapa.filter((mm) => !doDia(mm.id, d).some((e) => e.tipo !== 'reuniao')) : null));
  const grupos = porCategoria(membros);
  main.innerHTML = `
    <div class="toolbar mapa-barra">
      <button id="ant" title="Mês anterior">‹</button><h1>${MESES[m - 1]} ${y}</h1><button id="seg" title="Mês seguinte">›</button>
      <button id="hj">Hoje</button>
      <input type="search" id="mapa-procura" placeholder="Procurar pessoa…" value="${esc(mapaUI.procura)}">
      <span class="grow"></span>${ETID.movel ? '' : '<button type="button" id="fichas">📄 PDF de cada elemento</button>'}<button onclick="window.print()">Imprimir</button>
    </div>
    <div class="filtros-tipo">${Object.entries(TIPOS).map(([t, v]) => `<button type="button" data-filtro="${t}" class="chip c-${t}" aria-pressed="${mapaUI.filtro.has(t)}"><b>${v.letra}</b> ${v.nome}</button>`).join('')}
      <span class="sub">Toque num tipo para o realçar · arraste sobre vários dias para criar um registo · clique num dia do topo para ver quem está</span></div>
    <div class="mapa-wrap"><table class="mapa novo${mapaUI.filtro.size ? ' filtrado' : ''}">
      <thead><tr><th class="nome">Elemento</th>${dias.map((d) => `<th class="${classeDia(d)}" data-dia="${d}" title="${esc(nomesDia(d) || 'Ver quem está neste dia')}">${DIAS[weekday(d)].slice(0, 1).toUpperCase()}<b>${Number(d.slice(8))}</b></th>`).join('')}</tr></thead>
      <tbody>${grupos.map((g) => `<tr class="grupo" data-grupo="${esc(g.cat)}"><td class="nome" colspan="${dias.length + 1}"><button type="button" aria-expanded="${!mapaUI.fechados.has(g.cat)}">${mapaUI.fechados.has(g.cat) ? '▸' : '▾'} ${esc(g.cat)} <span class="tag">${g.membros.length}</span></button></td></tr>`
        + g.membros.map(linha).join('')).join('') || `<tr><td class="nome vazio" colspan="${dias.length + 1}">Sem elementos.</td></tr>`}</tbody>
      <tfoot><tr><td class="nome">Disponíveis</td>${dias.map((d, k) => (livres[k]
        ? `<td class="livres ${classeDia(d)}" data-dia="${d}" style="--p:${ativosMapa.length ? Math.round((livres[k].length / ativosMapa.length) * 100) : 0}">${livres[k].length}</td>`
        : `<td class="${classeDia(d)}"></td>`)).join('')}</tr></tfoot>
    </table></div>
    <div class="legenda"><span><span class="c fer">&nbsp;</span>Feriado / não útil</span><span><span class="c evt">&nbsp;</span>Outro evento</span><span><span class="c fds">&nbsp;</span>Fim de semana</span><span>+1 = há mais do que um registo nesse dia</span></div>
    <div id="dica" role="tooltip" hidden></div>`;

  const tabela = $('table.mapa', main), dica = $('#dica', main);
  const mudar = (n) => { const d = new Date(Date.UTC(y, m - 1 + n, 1)); state.mes = fmt(d).slice(0, 7); render(); };
  $('#ant', main).onclick = () => mudar(-1); $('#seg', main).onclick = () => mudar(1);
  $('#hj', main).onclick = () => { state.mes = hoje().slice(0, 7); render(); };
  if ($('#fichas', main)) $('#fichas', main).onclick = () => pedirFicha(null);

  // procura e grupos recolhidos: só escondem linhas
  const mostrar = () => tabela.querySelectorAll('tr.pl').forEach((tr) => {
    tr.hidden = mapaUI.procura ? !tr.dataset.nome.includes(mapaUI.procura.toLowerCase()) : mapaUI.fechados.has(CATEGORIAS.includes(tr.dataset.cat) ? tr.dataset.cat : 'Sem categoria');
  });
  mostrar();
  $('#mapa-procura', main).oninput = (e) => { mapaUI.procura = e.target.value.trim(); mostrar(); };
  main.querySelectorAll('[data-filtro]').forEach((b) => (b.onclick = () => {
    const t = b.dataset.filtro;
    mapaUI.filtro.has(t) ? mapaUI.filtro.delete(t) : mapaUI.filtro.add(t);
    render();
  }));
  tabela.querySelectorAll('.bloco').forEach((x) => x.classList.toggle('apagado', mapaUI.filtro.size > 0 && !mapaUI.filtro.has(x.dataset.tipo)));

  // detalhe ao passar o rato, com realce da linha e da coluna
  let coluna = -1;
  const realcar = (k) => {
    if (k === coluna) return;
    for (const [n, liga] of [[coluna, false], [k, true]]) if (n > 0) for (const tr of tabela.rows) if (tr.cells.length > n) tr.cells[n].classList.toggle('col', liga);
    coluna = k;
  };
  const descrever = (e) => `<div class="dica-ev"><span class="c c-${e.tipo}">${TIPOS[e.tipo].letra}</span><div><b>${TIPOS[e.tipo].nome}${e.local ? ' — ' + esc(e.local) : ''}</b>
    <div>${e.inicio === e.fim ? dptc(e.inicio) : `${dpt(e.inicio)} → ${dpt(e.fim)}`}${e.hora_inicio ? ' · ' + horario(e) : ''}</div>${e.descricao ? `<div>${esc(e.descricao)}</div>` : ''}${e.processo ? `<div>${esc(e.processo)}</div>` : ''}</div></div>`;
  tabela.onpointerover = (ev) => {
    const td = ev.target.closest('td, th');
    if (!td || ev.pointerType === 'touch') return;
    realcar(td.matches('.cel, .livres, th[data-dia]') ? td.cellIndex : -1);
    if (!td.matches('td.cel')) { dica.hidden = true; return; }
    const l = doDia(Number(td.dataset.m), td.dataset.d);
    dica.innerHTML = `<strong>${esc(nomeMembro(Number(td.dataset.m)))}</strong><div class="sub">${dptc(td.dataset.d)}${calDia(td.dataset.d).length ? ' · ' + esc(nomesDia(td.dataset.d)) : ''}</div>
      ${l.length ? l.map(descrever).join('') : '<div class="sub">Livre — clique ou arraste para registar.</div>'}`;
    dica.hidden = false;
    const r = td.getBoundingClientRect(), b = dica.getBoundingClientRect();
    dica.style.left = Math.max(8, Math.min(r.left, innerWidth - b.width - 8)) + 'px';
    dica.style.top = (r.bottom + b.height + 8 > innerHeight ? r.top - b.height - 6 : r.bottom + 6) + 'px';
  };
  tabela.onpointerleave = () => { dica.hidden = true; realcar(-1); };

  // arrastar numa linha (rato) escolhe um intervalo de dias
  let arrasto = null;
  const selecionar = () => tabela.querySelectorAll('td.cel').forEach((td) => td.classList.toggle('sel', !!arrasto && Number(td.dataset.m) === arrasto.m
    && td.dataset.d >= (arrasto.a < arrasto.b ? arrasto.a : arrasto.b) && td.dataset.d <= (arrasto.a < arrasto.b ? arrasto.b : arrasto.a)));
  tabela.onpointerdown = (ev) => {
    const td = ev.target.closest('td.cel');
    if (!td || ev.pointerType !== 'mouse' || ev.button !== 0) return;
    ev.preventDefault();
    arrasto = { m: Number(td.dataset.m), a: td.dataset.d, b: td.dataset.d };
    addEventListener('pointerup', () => {
      const s = arrasto; arrasto = null; selecionar();
      if (!s || s.a === s.b || !tabela.isConnected) return; // um só dia é tratado pelo clique
      const [de, ate] = [s.a, s.b].sort();
      escolherTipo(s.m, de, ate);
    }, { once: true });
  };
  tabela.addEventListener('pointerover', (ev) => {
    const td = ev.target.closest('td.cel');
    if (arrasto && td && Number(td.dataset.m) === arrasto.m) { arrasto.b = td.dataset.d; dica.hidden = true; selecionar(); }
  });

  const quemEsta = (d) => {
    const l = evs.filter((e) => e.inicio <= d && (e.tipo === 'prevencao' ? e.fim > d : e.fim >= d) && !(e.tipo === 'ferias' && !util(d)));
    const livresDia = livres[dias.indexOf(d)];
    abrirDialogo({
      titulo: `${dptc(d)}${calDia(d).length ? ' — ' + nomesDia(d) : ''}`,
      html: `${Object.keys(TIPOS).map((t) => { const x = l.filter((e) => e.tipo === t); return x.length ? `<p><span class="c c-${t} marca">${TIPOS[t].letra}</span> <b>${TIPOS[t].nome}</b><br>${x.map((e) => `${e.membros.map((id) => esc(nomeMembro(id))).join(', ')}${e.local ? ` <span class="sub">(${esc(e.local)})</span>` : ''}`).join('<br>')}</p>` : ''; }).join('') || '<p class="vazio">Sem registos neste dia.</p>'}
        ${livresDia ? `<p><b>Disponíveis (${livresDia.length})</b><br>${livresDia.map((x) => `<span class="tag">${esc(x.nome)}</span>`).join('') || '<span class="vazio">Ninguém.</span>'}</p>` : ''}`,
      semGravar: true,
    });
  };
  tabela.onclick = (e) => {
    const g = e.target.closest('tr.grupo');
    if (g) { const c = g.dataset.grupo; mapaUI.fechados.has(c) ? mapaUI.fechados.delete(c) : mapaUI.fechados.add(c); render(); return; }
    const bm = e.target.closest('[data-membro]');
    if (bm) { state.mapaMembro = Number(bm.dataset.membro); render(); window.scrollTo(0, 0); return; }
    const dia = e.target.closest('[data-dia]');
    if (dia) return quemEsta(dia.dataset.dia);
    const td = e.target.closest('td.cel'); if (!td) return;
    dica.hidden = true;
    if (td.dataset.ev) return abrirEvento(evs.find((x) => x.id === Number(td.dataset.ev)));
    escolherTipo(Number(td.dataset.m), td.dataset.d);
  };
  // em ecrãs estreitos, começa junto ao dia de hoje
  const thHoje = tabela.querySelector('th.hj'), caixa = $('.mapa-wrap', main);
  if (thHoje) caixa.scrollLeft = Math.max(0, thHoje.offsetLeft - tabela.querySelector('th.nome').offsetWidth - 3 * thHoje.offsetWidth);
}
function escolherTipo(mid, d, ate = d) {
  abrirDialogo({
    titulo: `Novo registo — ${nomeMembro(mid)}, ${dptc(d)}${ate !== d ? ' → ' + dptc(ate) : ''}`,
    html: `<div class="toolbar">${Object.entries(TIPOS).map(([t, v]) => `<button type="button" data-t="${t}">${v.nome}</button>`).join('')}</div>`,
    semGravar: true,
    aoAbrir: (body) => body.querySelectorAll('[data-t]').forEach((b) => (b.onclick = () => {
      fecharDialogo();
      const t = b.dataset.t;
      abrirEvento({ tipo: t, inicio: t === 'prevencao' ? segunda(d) : d, fim: ate, membros: [mid] });
    })),
  });
}

// PDF com o que diz respeito a um elemento, para lhe enviar
function pedirFicha(mb) {
  const campo = (rotulo, html) => `<div class="campo"><label>${rotulo}</label>${html}</div>`;
  abrirDialogo({
    titulo: mb ? `PDF de ${mb.nome}` : 'PDF individual para cada elemento',
    html: `<div class="linha">${campo('De', `<input type="date" name="de" value="${hoje().slice(0, 4)}-01-01" required>`)}${campo('Até', `<input type="date" name="ate" value="${hoje().slice(0, 4)}-12-31" required>`)}</div>
      <p><label><input type="checkbox" name="processos"> Incluir processos e números de processo (NUIPC / NAI)</label><br>
      <label><input type="checkbox" name="notas"> Incluir as notas dos registos</label></p>
      <p class="info">Leva férias, prevenções, saídas, buscas, reuniões, lembretes e projetos, separando o que está para vir do que já foi feito, ${mb ? 'deste elemento. O ficheiro fica nas Transferências.' : 'de cada um, num ficheiro separado por pessoa, numa pasta das Transferências. Demora alguns segundos.'}</p>`,
    okTxt: 'Criar PDF',
    aoGravar: async (fd) => {
      if (!mb) {
        const botao = $('#dlg-ok'); botao.disabled = true; botao.textContent = 'A criar…';
        try {
          const r = await api('/fichas', { method: 'POST', body: { de: fd.de, ate: fd.ate, processos: fd.processos ? 1 : 0, notas: fd.notas ? 1 : 0 } });
          alert(`${r.total} PDF criados em:\n${r.pasta}`);
        } finally { botao.disabled = false; botao.textContent = 'Criar PDF'; }
        return;
      }
      const q = new URLSearchParams({ membro: mb.id, de: fd.de, ate: fd.ate, processos: fd.processos ? 1 : 0, notas: fd.notas ? 1 : 0 });
      const r = await fetch('/api/ficha.pdf?' + q);
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erro || 'Não foi possível criar o PDF.');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await r.blob());
      const nome = r.headers.get('content-disposition')?.match(/filename\*=UTF-8''(\S+)/)?.[1];
      a.download = nome ? decodeURIComponent(nome) : 'ficha.pdf';
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      toast('PDF criado.');
    },
  });
}

// Calendário mensal de um elemento: registos, lembretes, projetos, entregas e processos
// datas de um lembrete dentro de [de, ate]: a data pendente e, se repete, as ocorrências seguintes
function datasLembrete(l, de, ate) {
  if (l.repeticao === 'nao' || l.concluido_em) return l.data >= de && l.data <= ate ? [l.data] : [];
  const [y, m, d] = l.inicio.split('-').map(Number), r = [];
  for (let k = 0; k < 5000; k++) {
    let o;
    if (l.repeticao === 'diaria') o = addDays(l.inicio, k);
    else if (l.repeticao === 'semanal') o = addDays(l.inicio, 7 * k);
    else {
      const meses = l.repeticao === 'anual' ? 12 * k : k, ny = y + Math.floor((m - 1 + meses) / 12), nm = (m - 1 + meses) % 12;
      o = fmt(new Date(Date.UTC(ny, nm, Math.min(d, new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate()))));
    }
    if (o > ate) break;
    if (o >= l.data && o >= de && (o === l.data || o >= hoje())) r.push(o); // ocorrências já passadas são saltadas ao marcar como feito
  }
  return r;
}
async function vMapaMembro(main) {
  const mid = state.mapaMembro, mb = state.membros.find((x) => x.id === mid) || { nome: nomeMembro(mid) };
  const [y, m] = state.mes.split('-').map(Number);
  const ini = `${state.mes}-01`, fim = fmt(new Date(Date.UTC(y, m, 0)));
  const [evs, lems, projs, ents, procs] = await Promise.all([
    api(`/eventos?membro=${mid}&de=${addDays(ini, -7)}&ate=${fim}`),
    api(`/lembretes?estado=todos&membro=${mid}`),
    api('/projetos'),
    api(`/entregas?de=${ini}&ate=${fim}`),
    mb.iniciais ? api(`/processos?membro=${mid}`) : [],
  ]);
  const h = hoje();
  const itens = {}; // data -> [{ ordem, html }]
  const por = (d, ordem, html) => { if (d >= ini && d <= fim) (itens[d] ||= []).push({ ordem, html }); };
  const chip = (cls, attr, txt, tit) => `<button type="button" class="cm-item ${cls}" ${attr} title="${esc(tit || txt)}">${esc(txt)}</button>`;
  const cont = { ferias: 0, prevencao: 0, saida: 0, busca: 0, reuniao: 0 };
  const w0 = (d) => weekday(d) % 6 !== 0 && !naoUtil(d); // férias só contam em dias úteis (sem fins de semana nem feriados)
  for (const e of evs) {
    const fimEv = e.tipo === 'prevencao' ? addDays(e.fim, -1) : e.fim; // a segunda final pertence à semana seguinte
    const txt = { ferias: 'Férias', prevencao: 'Prevenção', saida: `Saída${e.local ? ': ' + e.local : ''}`, busca: `Busca${e.local ? ': ' + e.local : ''}`, reuniao: e.descricao || 'Reunião' }[e.tipo];
    const tit = [TIPOS[e.tipo].nome, e.inicio === fimEv ? dptc(e.inicio) : `${dpt(e.inicio)} → ${dpt(fimEv)}`, e.hora_inicio && `${e.hora_inicio}${e.hora_fim ? '–' + e.hora_fim : ''}`, e.local, e.descricao, e.processo, e.notas].filter(Boolean).join('\n');
    let conta = false;
    for (let d = e.inicio > ini ? e.inicio : ini; d <= fimEv && d <= fim; d = addDays(d, 1)) {
      if (e.tipo === 'ferias' && (weekday(d) % 6 === 0 || naoUtil(d))) continue; // férias não se mostram em fins de semana nem feriados
      por(d, PRIORIDADE.indexOf(e.tipo), chip(`c-${e.tipo}`, `data-ev="${e.id}"`, `${e.hora_inicio && e.inicio === d ? e.hora_inicio + ' ' : ''}${txt}`, tit));
      if (e.tipo === 'ferias') { if (w0(d)) cont.ferias++; } else if (e.tipo === 'prevencao') cont.prevencao++; else conta = true;
    }
    if (conta) cont[e.tipo]++;
  }
  let nLem = 0;
  for (const l of lems) for (const d of datasLembrete(l, ini, fim)) {
    nLem++;
    const feito = !!l.concluido_em, atraso = !feito && d < h;
    por(d, 10, chip(`c-lembrete${feito ? ' feito' : ''}${atraso ? ' atraso' : ''}`, `data-lem="${l.id}"`, `${feito ? '✓ ' : '⏰ '}${l.hora ? l.hora + ' ' : ''}${l.titulo}`,
      [`Lembrete${feito ? ' (feito)' : atraso ? ' (em atraso)' : ''}`, l.titulo, l.descricao, l.repeticao !== 'nao' && REPETICOES[l.repeticao]].filter(Boolean).join('\n')));
  }
  const meusProj = projs.filter((p) => p.membros.includes(mid));
  for (const p of meusProj) {
    if (p.inicio) por(p.inicio, 11, chip('c-projeto', `data-proj="${p.id}"`, `▶ ${p.nome}`, `Início do projeto ${p.nome}`));
    if (p.prazo) por(p.prazo, 11, chip(`c-projeto${p.estado !== 'concluido' && p.prazo < h ? ' atraso' : ''}`, `data-proj="${p.id}"`, `⚑ Prazo: ${p.nome}`, `Prazo do projeto ${p.nome} (${ESTADOS_PROJETO[p.estado]})`));
  }
  const minhasEnt = ents.filter((e) => e.membro_id === mid);
  for (const e of minhasEnt) por(e.data, 12, chip('c-registo', `data-ent="${e.id}"`, `Registo: ${e.processo || e.observacoes}`, `Entrega para registo\n${e.processo}\n${e.observacoes}`));
  let nProc = 0;
  for (const p of procs) {
    const marca = (d, txt) => { if (d && d >= ini && d <= fim) { nProc++; por(d, 13, chip('c-processo', `data-etid="${esc(p.etid)}"`, `${txt} ${p.etid}`, `Processo ${p.etid}${p.nuipc ? ' · NUIPC ' + p.nuipc : ''}\n${txt}`)); } };
    marca(p.data_entrega, 'Entrada'); marca(p.data_fim, 'Concluído');
  }
  // grelha seg→dom
  const vazios = (weekday(ini) + 6) % 7;
  let cels = '<td class="vaz"></td>'.repeat(vazios);
  for (let n = 1, d = ini; d <= fim; n++, d = addDays(d, 1)) {
    const w = weekday(d), lst = (itens[d] || []).sort((a, b) => a.ordem - b.ordem);
    const cls = [w % 6 === 0 ? 'fds' : '', naoUtil(d) ? 'fer' : '', d === h ? 'hj' : ''].join(' ');
    cels += `<td class="${cls}" data-d="${d}"><div class="cm-dia">${n}${calDia(d).length ? ` <span class="cm-fer" title="${esc(nomesDia(d))}">${esc(calDia(d)[0].nome)}</span>` : ''}</div>${lst.map((x) => x.html).join('')}</td>`;
    if ((vazios + n) % 7 === 0 && d < fim) cels += '</tr><tr>';
  }
  const resto = (7 - ((vazios + Number(fim.slice(8))) % 7)) % 7;
  cels += '<td class="vaz"></td>'.repeat(resto);
  const lista = state.membros.filter((x) => x.ativo || x.id === mid);
  const resumo = [cont.ferias && `${cont.ferias} dia(s) de férias`, cont.prevencao && `${cont.prevencao} dia(s) de prevenção`, cont.saida && `${cont.saida} saída(s)`, cont.busca && `${cont.busca} busca(s)`,
    cont.reuniao && `${cont.reuniao} reunião(ões)`, nLem && `${nLem} lembrete(s)`, minhasEnt.length && `${minhasEnt.length} entrega(s) para registo`, nProc && `${nProc} data(s) de processos`].filter(Boolean);
  main.innerHTML = `
    <div class="toolbar"><button id="voltar">‹ Mapa</button>
      <select id="p-membro">${porCategoria(lista).map((g) => `<optgroup label="${esc(g.cat)}">${g.membros.map((x) => `<option value="${x.id}" ${x.id === mid ? 'selected' : ''}>${esc(x.nome)}</option>`).join('')}</optgroup>`).join('')}</select>
      <button id="ant">‹</button><h1 style="margin:0;min-width:170px;text-align:center">${MESES[m - 1]} ${y}</h1><button id="seg">›</button><button id="hj">Hoje</button>
      <span class="grow"></span>
      <a href="/api/calendario.ics?membro=${mid}" title="Registos deste elemento, para importar no Outlook, Gmail ou telemóvel"><button>📅 Exportar .ics</button></a>
      ${ETID.movel ? '' : '<button type="button" id="ficha">📄 PDF para partilhar</button>'}
      <button onclick="window.print()">Imprimir</button>
      <button class="primario" id="novo">+ Registo</button></div>
    <h1 class="so-print">${esc(mb.nome)} — ${MESES[m - 1]} ${y}</h1>
    <p class="sub" style="margin:0 0 10px">${resumo.length ? 'Neste mês: ' + resumo.join(' · ') : 'Nada registado neste mês.'}</p>
    <table class="cal-membro"><thead><tr>${['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'].map((x) => `<th>${x}</th>`).join('')}</tr></thead>
      <tbody><tr>${cels}</tr></tbody></table>
    <div class="legenda">${Object.entries(TIPOS).map(([t, v]) => `<span><span class="c c-${t}">&nbsp;</span>${v.nome}</span>`).join('')}
      <span><span class="c c-lembrete">&nbsp;</span>Lembrete</span><span><span class="c c-projeto">&nbsp;</span>Projeto</span><span><span class="c c-registo">&nbsp;</span>Entrega para registo</span>
      ${mb.iniciais ? '<span><span class="c c-processo">&nbsp;</span>Processo</span>' : ''}
      <span>Clique num item para o abrir, ou num espaço livre do dia para criar um registo.</span></div>`;
  $('#voltar', main).onclick = () => { state.mapaMembro = null; render(); };
  if ($('#ficha', main)) $('#ficha', main).onclick = () => pedirFicha(mb);
  $('#p-membro', main).onchange = (e) => { state.mapaMembro = Number(e.target.value); render(); };
  const mudar = (n) => { const d = new Date(Date.UTC(y, m - 1 + n, 1)); state.mes = fmt(d).slice(0, 7); render(); };
  $('#ant', main).onclick = () => mudar(-1); $('#seg', main).onclick = () => mudar(1);
  $('#hj', main).onclick = () => { state.mes = hoje().slice(0, 7); render(); };
  $('#novo', main).onclick = () => escolherTipo(mid, h >= ini && h <= fim ? h : ini);
  const porIni = Object.fromEntries(state.membros.filter((x) => x.iniciais).map((x) => [x.iniciais.toLowerCase(), x.nome]));
  $('table.cal-membro tbody', main).onclick = (e) => {
    const el = e.target.closest('[data-ev], [data-lem], [data-proj], [data-ent], [data-etid], td[data-d]'); if (!el) return;
    const id = (k) => Number(el.dataset[k]);
    if (el.dataset.ev) return abrirEvento(evs.find((x) => x.id === id('ev')));
    if (el.dataset.lem) return abrirLembrete(lems.find((x) => x.id === id('lem')));
    if (el.dataset.proj) return abrirProjeto(projs.find((x) => x.id === id('proj')));
    if (el.dataset.ent) return abrirEntrega(ents.find((x) => x.id === id('ent')));
    if (el.dataset.etid) return verProcesso(procs.find((x) => x.etid === el.dataset.etid), porIni);
    escolherTipo(mid, el.dataset.d);
  };
}

// ---------- Listas (férias, saídas, buscas) ----------
async function vLista(main) {
  const tipo = state.view, T = TIPOS[tipo];
  const q = new URLSearchParams({ tipo, ...intervaloLista() });
  if (state.filtroMembro) q.set('membro', state.filtroMembro);
  let evs = await api('/eventos?' + q);
  const h = hoje();
  if (!state.mostrarPassados) evs = evs.filter((e) => e.fim >= h);
  const col = {
    ferias: { cab: ['Elemento', 'Início', 'Fim', 'Dias úteis', 'Notas'], lin: (e) => [tags(e.membros), dptc(e.inicio), dptc(e.fim), `<span class="num">${e.dias_uteis}</span>`, esc(e.notas)] },
    saida: { cab: ['Data', 'Elementos', 'Local', 'Motivo', 'Horário', 'Notas'], lin: (e) => [e.inicio === e.fim ? dptc(e.inicio) : `${dpt(e.inicio)} → ${dpt(e.fim)}`, tags(e.membros), esc(e.local), esc(e.descricao), e.hora_inicio ? `${esc(e.hora_inicio)}–${esc(e.hora_fim)}` : '', esc(e.notas)] },
    busca: { cab: ['Data', 'Hora', 'Local', 'Processo', 'Elementos', 'Observações'], lin: (e) => [e.inicio === e.fim ? dptc(e.inicio) : `${dpt(e.inicio)} → ${dpt(e.fim)}`, esc(e.hora_inicio), esc(e.local), esc(e.processo), tags(e.membros), esc(e.descricao || e.notas)] },
    reuniao: { cab: ['Data', 'Horário', 'Assunto', 'Local', 'Participantes', 'Notas'], lin: (e) => [dptc(e.inicio), horario(e), esc(e.descricao), esc(e.local), tags(e.membros), esc(e.notas)] },
  }[tipo];
  let extra = '', plano = '';
  main.innerHTML = `
    <div class="toolbar"><h1 style="margin:0">${T.plural}</h1><span class="grow"></span>
      ${filtrosHtml()}
      <a href="/api/exportar.xlsx?modulo=${tipo}&${q}"><button>⬇ Exportar Excel</button></a>
      <a href="/api/calendario.ics?${q}" title="Ficheiro para importar no Outlook, Gmail ou telemóvel"><button>📅 Exportar calendário</button></a>
      <button class="primario" id="novo">+ ${T.nome}</button></div>
    ${tipo === 'busca' ? `<section class="quadro-sug"><div class="linha-sug"><b>Quem vai a seguir</b>
      <label class="sub">Dia <input type="date" id="q-dia" value="${state.sugDia || addDays(h, 1)}"></label>
      <label class="sub">N.º de elementos <input type="number" id="q-n" min="1" max="20" value="${state.sugN || 2}"></label></div><div id="q-sug"></div></section>` : ''}
    <table class="lista"><thead><tr>${col.cab.map((c) => `<th>${c}</th>`).join('')}</tr></thead>
    <tbody>${evs.map((e) => `<tr class="clicavel ${e.fim < h ? 'passado' : e.inicio <= h ? 'atual' : ''}" data-id="${e.id}">${col.lin(e).map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')
      || `<tr><td colspan="${col.cab.length}" class="vazio">Sem registos${state.mostrarPassados ? '' : ' futuros'}${state.anoLista ? ' em ' + state.anoLista : ''}.</td></tr>`}</tbody></table>${extra}${plano}`;
  ligarFiltros(main);
  $('#novo').onclick = () => abrirEvento({ tipo });
  if (tipo === 'busca') {
    const dia = $('#q-dia', main), num = $('#q-n', main);
    const sug = sugestaoBuscas($('#q-sug', main), { numero: () => Math.max(1, Number(num.value) || 1) });
    const calcular = () => sug.calcular({ inicio: dia.value, fim: dia.value });
    dia.onchange = () => { state.sugDia = dia.value; calcular(); };
    num.oninput = () => { state.sugN = num.value; sug.mostrar(); };
    await calcular();
  }
  main.querySelector('tbody').onclick = (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) abrirEvento(evs.find((x) => x.id === Number(tr.dataset.id))); };
}
// ---------- Férias (agrupadas por elemento) ----------
const selAno = (id, ano) => `<select id="${id}">${[-1, 0, 1, 2].map((d) => { const a = Number(hoje().slice(0, 4)) + d; return `<option ${a === ano ? 'selected' : ''}>${a}</option>`; }).join('')}</select>`;
const mudarAnoFerias = (a) => { state.anoPlano = a; render(); };
async function vFerias(main) {
  if (state.feriasMembro) return vFeriasMembro(main);
  const ano = state.anoPlano;
  const [p, evs] = await Promise.all([api('/ferias/plano?ano=' + ano), api(`/eventos?tipo=ferias&de=${ano}-01-01&ate=${ano}-12-31`)]);
  const h = hoje();
  const periodos = (id) => evs.filter((e) => e.membros.includes(id));
  const grupos = porCategoria(p.membros.filter((m) => m.ativo || periodos(m.id).length));
  const cats = grupos.map((g) => g.cat).filter((c) => c !== 'Sem categoria');
  const critAgr = [];  // agrupa dias seguidos da mesma categoria
  for (const c of p.criticos) {
    const u = critAgr.find((x) => x.categoria === c.categoria && x.nomes.join() === c.nomes.join() && x.ultimo >= addDays(c.data, -4));
    if (u) u.ultimo = c.data; else critAgr.push({ ...c, primeiro: c.data, ultimo: c.data });
  }
  const chip = (e) => `<span class="tag per ${e.fim < h ? 'passado' : e.inicio <= h ? 'atual' : ''}" title="${esc(e.notas || '')}">${e.inicio === e.fim ? dpt(e.inicio).slice(0, 5) : `${dpt(e.inicio).slice(0, 5)}–${dpt(e.fim).slice(0, 5)}`} <b>${e.dias_uteis}d</b></span>`;
  main.innerHTML = `
    <div class="toolbar"><h1 style="margin:0">Férias</h1>${selAno('p-ano', ano)}<span class="grow"></span>
      <a href="/api/exportar.xlsx?modulo=ferias&de=${ano}-01-01&ate=${ano}-12-31"><button>⬇ Exportar Excel</button></a>
      <a href="/api/calendario.ics?tipo=ferias&de=${ano}-01-01&ate=${ano}-12-31" title="Ficheiro para importar no Outlook, Gmail ou telemóvel"><button>📅 Exportar calendário</button></a>
      <button class="primario" id="novo">+ Férias</button></div>
    <table class="lista plano"><thead><tr><th>Elemento</th><th>Períodos em ${ano}</th><th class="num">Direito</th><th class="num">Marcados</th><th class="num">Por marcar</th><th style="width:70px"></th></tr></thead>
    <tbody>${grupos.map((g) => `<tr class="grupo"><td colspan="6">${esc(g.cat)}</td></tr>` + g.membros.map((m) => {
      const pct = m.direito ? Math.min(100, Math.round((m.marcados / m.direito) * 100)) : 0;
      const ps = periodos(m.id);
      return `<tr class="clicavel ${m.ativo ? '' : 'inativo'}" data-membro="${m.id}" title="Ver calendário de férias de ${esc(m.nome)}"><td><b>${esc(m.nome)}</b></td>
        <td>${ps.map(chip).join('') || '<span class="vazio">sem férias marcadas</span>'}</td>
        <td class="num"><input type="number" min="0" max="100" data-direito="${m.id}" value="${m.direito}" class="${m.personalizado ? 'personalizado' : ''}" title="${m.personalizado ? 'Valor próprio (apague para usar o valor por omissão)' : 'Valor por omissão'}"></td>
        <td class="num">${m.marcados}</td>
        <td class="num ${m.restantes < 0 ? 'neg' : ''}"><b>${m.restantes}</b></td>
        <td><div class="barra"><span style="width:${pct}%" class="${m.restantes < 0 ? 'neg' : ''}"></span></div></td></tr>`;
    }).join('')).join('') || '<tr><td colspan="6" class="vazio">Sem elementos.</td></tr>'}</tbody></table>
    <p class="info">Clique num elemento para ver o calendário do ano com as suas férias. Dias úteis de férias com início ou fim em ${ano} (exclui fins de semana, feriados e dias não úteis do Calendário).</p>
    <div class="toolbar" style="margin-top:16px">
      <label class="sub">Dias por omissão <input type="number" id="p-omissao" min="0" max="100" value="${p.omissao}" style="width:70px"></label>
      ${cats.map((c) => `<label class="sub">Máx. de férias em simultâneo — ${esc(SIGLA_CAT[c] || c)} <input type="number" data-max="${esc(c)}" min="0" placeholder="sem limite" value="${p.max[c] ?? ''}" style="width:90px"></label>`).join('')}
    </div>
    ${Object.values(p.max).some((v) => v != null) ? (critAgr.length
      ? `<div class="erro"><b>⚠ Dias com demasiados elementos de férias em ${ano}:</b><ul style="margin:6px 0 0">${critAgr.map((c) => `<li>${c.primeiro === c.ultimo ? dptc(c.primeiro) : `${dpt(c.primeiro)} → ${dpt(c.ultimo)}`} — ${esc(c.categoria)} (máx. ${c.max}): ${c.nomes.map(esc).join(', ')}</li>`).join('')}</ul></div>`
      : `<p class="info">✓ Nenhum dia em ${ano} ultrapassa o máximo de férias em simultâneo.</p>`)
      : '<p class="info">Defina o máximo de férias em simultâneo por categoria para ser avisado quando ficam poucos elementos ao serviço.</p>'}`;
  $('#p-ano', main).onchange = (e) => mudarAnoFerias(Number(e.target.value));
  $('#novo', main).onclick = () => abrirEvento({ tipo: 'ferias' });
  const gravar = async (url, body) => {
    try { await api(url, { method: 'PUT', body }); toast('Gravado.'); await render(); }
    catch (e) { alert(e.message); }
  };
  $('#p-omissao', main).onchange = (e) => gravar('/ferias/config', { omissao: e.target.value });
  main.querySelectorAll('[data-max]').forEach((i) => (i.onchange = () => gravar('/ferias/config', { max: { [i.dataset.max]: i.value } })));
  main.querySelectorAll('[data-direito]').forEach((i) => (i.onchange = () => gravar('/ferias/direito', { ano, membro_id: Number(i.dataset.direito), dias: i.value })));
  main.querySelector('tbody').onclick = (e) => {
    if (e.target.closest('input')) return;
    const tr = e.target.closest('tr[data-membro]'); if (!tr) return;
    state.feriasMembro = Number(tr.dataset.membro); render(); window.scrollTo(0, 0);
  };
}

// Calendário anual das férias de um elemento
async function vFeriasMembro(main) {
  const ano = state.anoPlano, mid = state.feriasMembro;
  const [p, evs] = await Promise.all([api('/ferias/plano?ano=' + ano), api(`/eventos?tipo=ferias&membro=${mid}&de=${ano}-01-01&ate=${ano}-12-31`)]);
  const m = p.membros.find((x) => x.id === mid) || { nome: nomeMembro(mid), direito: p.omissao, marcados: 0, restantes: p.omissao };
  const h = hoje();
  const evDia = (d) => evs.find((e) => e.inicio <= d && e.fim >= d);
  const mes = (mi) => {
    const ini = `${ano}-${String(mi + 1).padStart(2, '0')}-01`;
    const nDias = new Date(Date.UTC(ano, mi + 1, 0)).getUTCDate();
    const vazios = (weekday(ini) + 6) % 7;
    let cels = '<td></td>'.repeat(vazios);
    for (let n = 1; n <= nDias; n++) {
      const d = addDays(ini, n - 1), e = evDia(d), w = weekday(d);
      const fdsD = w % 6 === 0 || naoUtil(d), cls = [e && !fdsD ? 'f-dia' : '', w % 6 === 0 ? 'fds' : '', naoUtil(d) ? 'fer' : '', d === h ? 'hj' : ''].join(' ');
      const tit = [dptc(d), nomesDia(d), e && !fdsD && `Férias ${dpt(e.inicio)} → ${dpt(e.fim)} (${e.dias_uteis} dias úteis)`].filter(Boolean).join('\n');
      cels += `<td class="${cls}" data-d="${d}" ${e && !fdsD ? `data-ev="${e.id}"` : ''} title="${esc(tit)}">${n}</td>`;
      if ((vazios + n) % 7 === 0 && n < nDias) cels += '</tr><tr>';
    }
    const uteis = evs.reduce((s, e) => { const a = e.inicio > ini ? e.inicio : ini, b = e.fim < addDays(ini, nDias - 1) ? e.fim : addDays(ini, nDias - 1); return a <= b ? s + diasUteis(a, b) : s; }, 0);
    return `<div class="mini-mes"><div class="mini-tit">${MESES[mi]}${uteis ? ` <span class="tag per">${uteis}d</span>` : ''}</div>
      <table><thead><tr>${['S', 'T', 'Q', 'Q', 'S', 'S', 'D'].map((x) => `<th>${x}</th>`).join('')}</tr></thead><tbody><tr>${cels}</tr></tbody></table></div>`;
  };
  const lista = state.membros.filter((x) => x.ativo || x.id === mid);
  main.innerHTML = `
    <div class="toolbar"><button id="voltar">‹ Todos</button>
      <select id="p-membro">${porCategoria(lista).map((g) => `<optgroup label="${esc(g.cat)}">${g.membros.map((x) => `<option value="${x.id}" ${x.id === mid ? 'selected' : ''}>${esc(x.nome)}</option>`).join('')}</optgroup>`).join('')}</select>
      <button id="ano-ant">‹</button><h1 style="margin:0">${ano}</h1><button id="ano-seg">›</button>
      <span class="grow"></span>
      <span class="resumo-f">Direito <b>${m.direito}</b> · Marcados <b>${m.marcados}</b> · Por marcar <b class="${m.restantes < 0 ? 'neg' : ''}">${m.restantes}</b></span>
      <button onclick="window.print()">Imprimir</button>
      <button class="primario" id="novo">+ Férias</button></div>
    <h1 class="so-print">Férias de ${esc(m.nome)} — ${ano}</h1>
    <div class="ano-grid">${Array.from({ length: 12 }, (_, i) => mes(i)).join('')}</div>
    <div class="legenda"><span><span class="c c-ferias">&nbsp;</span>Férias</span><span><span class="c fer">&nbsp;</span>Feriado / não útil</span><span><span class="c fds">&nbsp;</span>Fim de semana</span>
      <span>Clique num dia de férias para o editar, ou num dia livre para marcar férias a partir dele.</span></div>
    <h2 style="margin-top:24px">Períodos de ${esc(m.nome)} em ${ano}</h2>
    <table class="lista"><thead><tr><th>Início</th><th>Fim</th><th class="num">Dias úteis</th><th>Notas</th></tr></thead>
    <tbody id="per">${evs.map((e) => `<tr class="clicavel ${e.fim < h ? 'passado' : e.inicio <= h ? 'atual' : ''}" data-ev="${e.id}"><td>${dptc(e.inicio)}</td><td>${dptc(e.fim)}</td><td class="num">${e.dias_uteis}</td><td class="notas">${esc(e.notas)}</td></tr>`).join('')
      || `<tr><td colspan="4" class="vazio">Sem férias marcadas em ${ano}.</td></tr>`}</tbody></table>`;
  $('#voltar', main).onclick = () => { state.feriasMembro = null; render(); };
  $('#p-membro', main).onchange = (e) => { state.feriasMembro = Number(e.target.value); render(); };
  $('#ano-ant', main).onclick = () => mudarAnoFerias(ano - 1);
  $('#ano-seg', main).onclick = () => mudarAnoFerias(ano + 1);
  $('#novo', main).onclick = () => abrirEvento({ tipo: 'ferias', membros: [mid] });
  const abrir = (e) => {
    const el = e.target.closest('[data-ev], [data-d]'); if (!el) return;
    if (el.dataset.ev) return abrirEvento(evs.find((x) => x.id === Number(el.dataset.ev)));
    abrirEvento({ tipo: 'ferias', inicio: el.dataset.d, fim: el.dataset.d, membros: [mid] });
  };
  $('.ano-grid', main).onclick = abrir; $('#per', main).onclick = abrir;
}

function filtrosHtml() {
  return `<select id="f-ano"><option value="">Todos os anos</option>${[-2, -1, 0, 1, 2].map((d) => { const a = String(Number(hoje().slice(0, 4)) + d); return `<option ${a === state.anoLista ? 'selected' : ''}>${a}</option>`; }).join('')}</select>
    <select id="f-membro"><option value="">Todos os elementos</option>${state.membros.map((m) => `<option value="${m.id}" ${String(m.id) === String(state.filtroMembro) ? 'selected' : ''}>${esc(m.nome)}</option>`).join('')}</select>
    <label class="sub"><input type="checkbox" id="f-passados" ${state.mostrarPassados ? 'checked' : ''}> mostrar passados</label>`;
}
function ligarFiltros(main) {
  $('#f-ano', main).onchange = (e) => { state.anoLista = e.target.value; render(); };
  $('#f-membro', main).onchange = (e) => { state.filtroMembro = e.target.value; render(); };
  $('#f-passados', main).onchange = (e) => { state.mostrarPassados = e.target.checked; render(); };
}

// ---------- Prevenções ----------
async function vPrevencao(main) {
  const q = new URLSearchParams({ tipo: 'prevencao', ...intervaloLista() });
  if (state.filtroMembro) q.set('membro', state.filtroMembro);
  let evs = await api('/eventos?' + q);
  const h = hoje();
  if (!state.mostrarPassados) evs = evs.filter((e) => e.fim > h);
  const fer = await api('/eventos?tipo=ferias');
  const emFerias = (e) => e.membros.filter((id) => fer.some((f) => f.membros.includes(id) && f.inicio <= e.fim && f.fim >= e.inicio));
  main.innerHTML = `
    <div class="toolbar"><h1 style="margin:0">Prevenções <span class="sub">(segunda a segunda)</span></h1><span class="grow"></span>
      ${filtrosHtml()}
      <a href="/api/exportar.xlsx?modulo=prevencao&${q}"><button>⬇ Exportar Excel</button></a>
      <a href="/api/calendario.ics?${q}" title="Ficheiro para importar no Outlook, Gmail ou telemóvel"><button>📅 Exportar calendário</button></a>
      <button id="gerar">Gerar escala…</button>
      <button class="primario" id="novo">+ Prevenção</button></div>
    <table class="lista"><thead><tr><th>Semana</th><th>De</th><th>Até</th><th>Elemento(s)</th><th>Notas</th><th></th></tr></thead>
    <tbody>${evs.map((e) => {
      const f = emFerias(e);
      return `<tr class="clicavel ${e.fim <= h ? 'passado' : e.inicio <= h ? 'atual' : ''}" data-id="${e.id}">
        <td>S${semanaISO(e.inicio)}</td><td>seg ${dpt(e.inicio)}</td><td>seg ${dpt(e.fim)}</td><td>${tags(e.membros)}${f.length ? ` <span class="erro" style="padding:1px 6px">⚠ férias: ${f.map((id) => esc(nomeMembro(id))).join(', ')}</span>` : ''}</td><td class="notas">${esc(e.notas)}</td>
        <td>${e.fim > h ? `<button class="mini" data-trocar="${e.id}" title="Trocar esta semana com outra">⇄ Trocar</button>` : ''}</td></tr>`;
    }).join('') || '<tr><td colspan="6" class="vazio">Sem prevenções atribuídas. Use “Gerar escala…” para criar uma rotação.</td></tr>'}</tbody></table>`;
  ligarFiltros(main);
  $('#novo').onclick = () => abrirEvento({ tipo: 'prevencao' });
  $('#gerar').onclick = () => abrirGerador(evs);
  main.querySelector('tbody').onclick = (e) => {
    const t = e.target.closest('[data-trocar]'); if (t) return abrirTroca(Number(t.dataset.trocar));
    const tr = e.target.closest('tr[data-id]'); if (tr) abrirEvento(evs.find((x) => x.id === Number(tr.dataset.id)));
  };
}
async function abrirTroca(id) {
  const h = hoje();
  const todas = await api('/eventos?tipo=prevencao');
  const A = todas.find((e) => e.id === id);
  const outras = todas.filter((e) => e.id !== id && e.fim > h);
  const nomes = (e) => e.membros.map((m) => esc(nomeMembro(m))).join(', ');
  abrirDialogo({
    titulo: 'Trocar semana de prevenção',
    html: `<p><b>${nomes(A)}</b> — semana ${semanaISO(A.inicio)} (seg ${dpt(A.inicio)} → seg ${dpt(A.fim)})</p>
      <div class="campo"><label>Trocar com</label><select name="b" required><option value="">—</option>
        ${outras.map((e) => `<option value="${e.id}">S${semanaISO(e.inicio)} · seg ${dpt(e.inicio)} — ${nomes(e)}</option>`).join('')}</select></div>
      <p class="info" id="troca-info">Os elementos das duas semanas trocam de lugar. A troca fica anotada nas notas de ambas as semanas.</p>`,
    okTxt: 'Trocar',
    aoAbrir: (body) => {
      const sel = body.querySelector('[name=b]');
      sel.onchange = () => {
        const B = outras.find((e) => e.id === Number(sel.value));
        $('#troca-info', body).innerHTML = B ? `Depois da troca:<br>• seg ${dpt(A.inicio)}: <b>${nomes(B)}</b><br>• seg ${dpt(B.inicio)}: <b>${nomes(A)}</b>` : '';
      };
    },
    aoGravar: async (fd, body, forcar) => {
      if (!fd.b) throw new Error('Escolha a semana com que quer trocar.');
      await api('/prevencoes/trocar', { method: 'POST', body: { a: id, b: Number(fd.b), forcar } });
      toast('Semanas trocadas.');
    },
  });
}
function semanaISO(s) {
  const d = parse(s); d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const y0 = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d - y0) / 864e5 + 1) / 7);
}
function abrirGerador(evs) {
  const ultima = evs.length ? evs[evs.length - 1].fim : segunda(addDays(hoje(), 7));
  const lista = porCategoria(ativos()).flatMap((g) => g.membros);
  abrirDialogo({
    titulo: 'Gerar escala de prevenções',
    html: `
      <div class="linha">
        <div class="campo"><label>Primeira segunda-feira</label><input type="date" name="inicio" value="${ultima}" required></div>
        <div class="campo"><label>N.º de semanas</label><input type="number" name="semanas" value="12" min="1" max="104" required></div>
        <div class="campo"><label>Elementos por semana</label><input type="number" name="por_semana" value="1" min="1" max="10" required></div>
      </div>
      <div class="toolbar" style="margin-bottom:6px"><span class="sub">Incluir:</span>
        <button type="button" class="mini" data-sel="*">Todos</button>
        ${CATEGORIAS.map((c) => `<button type="button" class="mini" data-sel="${esc(c)}">Só ${esc(c)}</button>`).join('')}</div>
      <div class="campo"><label>Ordem da rotação (desmarque quem não entra; use ↑↓ para ordenar)</label>
        <div id="rot" class="checks" style="grid-template-columns:1fr">${lista.map((m) => `<label data-id="${m.id}" data-cat="${esc(m.categoria)}"><input type="checkbox" checked> <span class="grow">${esc(m.nome)} <span class="sub">${esc(SIGLA_CAT[m.categoria] || '')}</span></span>
          <span class="ordem"><button type="button" class="mini" data-mv="-1">↑</button><button type="button" class="mini" data-mv="1">↓</button></span></label>`).join('')}</div></div>
      <label class="sub"><input type="checkbox" name="substituir"> substituir semanas que já tenham prevenção</label>
      <p class="info">Quem estiver de férias numa semana é automaticamente saltado e a rotação continua com o seguinte.</p>`,
    okTxt: 'Gerar',
    aoAbrir: (body) => {
      const inp = body.querySelector('[name=inicio]');
      body.querySelectorAll('[data-sel]').forEach((b) => (b.onclick = () => body.querySelectorAll('#rot label').forEach((l) => {
        l.querySelector('input').checked = b.dataset.sel === '*' || l.dataset.cat === b.dataset.sel;
      })));
      inp.onchange = () => { if (inp.value) inp.value = segunda(inp.value); };
      $('#rot', body).onclick = (e) => {
        const b = e.target.closest('[data-mv]'); if (!b) return; e.preventDefault();
        const lab = b.closest('label'), dir = Number(b.dataset.mv);
        const alvo = dir < 0 ? lab.previousElementSibling : lab.nextElementSibling;
        if (alvo) dir < 0 ? alvo.before(lab) : alvo.after(lab);
      };
    },
    aoGravar: async (f, body) => {
      const membros = [...body.querySelectorAll('#rot label')].filter((l) => l.querySelector('input').checked).map((l) => Number(l.dataset.id));
      const r = await api('/prevencoes/gerar', { method: 'POST', body: { inicio: segunda(f.inicio), semanas: f.semanas, por_semana: f.por_semana, substituir: !!f.substituir, membros } });
      toast(`${r.criados} semana(s) criada(s).`);
      if (r.avisos.length) alert('Avisos:\n\n' + r.avisos.join('\n'));
    },
  });
}

// ---------- Formulário de evento ----------
function abrirEvento(ev) {
  const t = ev.tipo, T = TIPOS[t], novo = !ev.id;
  const v = { inicio: hoje(), fim: '', membros: [], ...ev };
  if (t === 'prevencao' && novo && !ev.inicio) v.inicio = segunda(addDays(hoje(), 7));
  if (!v.fim) v.fim = v.inicio;
  const lista = state.membros.filter((m) => m.ativo || v.membros.includes(m.id));
  const checks = `<div class="checks">${porCategoria(lista).map((g) => `<div class="grupo-cab">${esc(g.cat)}</div>`
    + g.membros.map((m) => `<label><input type="checkbox" name="m" value="${m.id}" ${v.membros.includes(m.id) ? 'checked' : ''}> ${esc(m.nome)}</label>`).join('')).join('') || '<span class="vazio">Adicione elementos no separador Equipa.</span>'}</div>`;
  const campo = (lbl, html) => `<div class="campo"><label>${lbl}</label>${html}</div>`;
  const inp = (name, type = 'text', extra = '') => `<input type="${type}" name="${name}" value="${esc(v[name] ?? '')}" ${extra}>`;
  let html = '';
  if (t === 'ferias') {
    html = campo('Elemento', `<select name="membro" required><option value="">—</option>${porCategoria(lista).map((g) => `<optgroup label="${esc(g.cat)}">${g.membros.map((m) => `<option value="${m.id}" ${v.membros[0] === m.id ? 'selected' : ''}>${esc(m.nome)}</option>`).join('')}</optgroup>`).join('')}</select>`)
      + `<div class="linha">${campo('Início', inp('inicio', 'date', 'required'))}${campo('Fim', inp('fim', 'date', 'required'))}</div>`
      + `<p class="info" id="du"></p>` + campo('Notas', `<textarea name="notas">${esc(v.notas)}</textarea>`);
  } else if (t === 'saida') {
    html = campo('Elementos', checks)
      + `<div class="linha">${campo('Data de início', inp('inicio', 'date', 'required'))}${campo('Data de fim', inp('fim', 'date', 'required'))}</div>`
      + `<div class="linha">${campo('Hora de saída', inp('hora_inicio', 'time'))}${campo('Hora de regresso', inp('hora_fim', 'time'))}</div>`
      + campo('Local / destino', inp('local', 'text', 'required')) + campo('Motivo', inp('descricao'))
      + campo('Notas', `<textarea name="notas">${esc(v.notas)}</textarea>`);
  } else if (t === 'busca') {
    html = `<div class="linha">${campo('Data de início', inp('inicio', 'date', 'required'))}${campo('Data de fim', inp('fim', 'date', 'required'))}</div>`
      + `<div class="linha">${campo('Hora', inp('hora_inicio', 'time'))}${campo('Hora fim', inp('hora_fim', 'time'))}</div>`
      + campo('Local', inp('local', 'text', 'required')) + campo('Processo / NUIPC', inp('processo'))
      + campo('Quem vai a seguir?', `<div class="linha-sug"><label class="sub">N.º de elementos <input type="number" id="sug-n" min="1" max="20" value="${v.membros.filter((id) => state.membros.some((m) => m.id === id && REGRAS.naRotacaoBuscas(m))).length || 2}"></label><button type="button" id="sugerir">Sugerir</button></div><div id="sug"></div>`)
      + campo('Elementos', checks) + campo('Observações', `<textarea name="descricao">${esc(v.descricao)}</textarea>`);
  } else if (t === 'reuniao') {
    html = `<div class="linha">${campo('Data', inp('inicio', 'date', 'required'))}${campo('Hora de início', inp('hora_inicio', 'time'))}${campo('Hora de fim', inp('hora_fim', 'time'))}</div>`
      + campo('Assunto', inp('descricao', 'text', 'required')) + campo('Local', inp('local', 'text', 'placeholder="ex.: Sala de reuniões, videoconferência"'))
      + campo('Participantes', checks) + campo('Notas', `<textarea name="notas">${esc(v.notas)}</textarea>`);
  } else {
    html = campo('Semana (segunda-feira de início)', inp('inicio', 'date', 'required'))
      + `<p class="info" id="sem"></p>` + campo('Elemento(s)', checks) + campo('Notas', `<textarea name="notas">${esc(v.notas)}</textarea>`);
  }
  abrirDialogo({
    titulo: novo ? { ferias: 'Novas férias', saida: 'Nova saída em serviço', busca: 'Novas buscas', prevencao: 'Nova prevenção', reuniao: 'Nova reunião' }[t] : `Editar ${T.nome.toLowerCase()}`,
    html,
    apagar: novo ? null : async () => { await api('/eventos/' + ev.id, { method: 'DELETE' }); toast('Registo apagado.'); },
    extra: novo ? null : { txt: '📅 Convite (.ics)', fn: () => descarregarConvite(ev) },
    aoAbrir: (body) => {
      const i = body.querySelector('[name=inicio]'), f = body.querySelector('[name=fim]');
      const estado = () => marcarOcupados(body, t, ev.id, i.value, f?.value);
      body.addEventListener('change', (e) => { if (e.target === i || e.target === f) estado(); });
      estado();
      if (t === 'ferias') {
        const upd = () => { $('#du', body).textContent = i.value && f.value && f.value >= i.value ? `${diasUteis(i.value, f.value)} dia(s) úteis (excluindo fins de semana, feriados e dias marcados como não úteis no Calendário)` : ''; };
        i.oninput = () => { if (!f.value || f.value < i.value) f.value = i.value; upd(); }; f.oninput = upd; upd();
      } else if (t === 'busca') {
        ligarSugestao(body, ev.id);
        i.oninput = () => { if (!f.value || f.value < i.value) f.value = i.value; };
      } else if (t === 'saida') {
        i.oninput = () => { if (!f.value || f.value < i.value) f.value = i.value; };
      } else if (t === 'prevencao') {
        const upd = () => { if (i.value) { i.value = segunda(i.value); $('#sem', body).textContent = `De segunda ${dpt(i.value)} a segunda ${dpt(addDays(i.value, 7))} (semana ${semanaISO(i.value)})`; } };
        i.onchange = upd; upd();
      }
    },
    aoGravar: async (fd, body, forcar) => {
      const membros = t === 'ferias' ? (fd.membro ? [Number(fd.membro)] : []) : [...body.querySelectorAll('[name=m]:checked')].map((c) => Number(c.value));
      const b = { ...fd, tipo: t, membros, forcar };
      delete b.m; delete b.membro;
      if (t === 'reuniao') b.fim = b.inicio;
      if (t === 'prevencao') b.inicio = segunda(b.inicio);
      await api(novo ? '/eventos' : '/eventos/' + ev.id, { method: novo ? 'POST' : 'PUT', body: b });
      toast('Gravado.');
    },
  });
}

// Sugestão de quem vai a buscas: os primeiros da rotação e os seguintes de reserva. “Não pode” tira um elemento
// e entra o primeiro reserva. Usada no formulário e no quadro da página Buscas.
function sugestaoBuscas(alvo, { numero, ignorarId, aoEscolher }) {
  const naoPode = new Set();
  let res = null;
  const detalhe = (l) => `${l.total} busca(s) no último ano${l.ultima ? `, última ${dpt(l.ultima)}` : ', nunca foi'}`;
  const motivo = { ferias: 'férias', saida: 'saída', prevencao: 'prevenção', busca: 'outras buscas' };
  const mostrar = () => {
    if (!res) return;
    const n = numero();
    const livres = res.ordem.filter((l) => !naoPode.has(l.id));
    const vao = livres.slice(0, n), reservas = livres.slice(n, n + 2);
    aoEscolher?.(vao);
    const linha = (l, rotulo) => `<li><span class="sug-r">${rotulo}</span><span class="grow"><b>${esc(l.nome)}</b> <span class="sub">${detalhe(l)}</span></span><button type="button" class="mini" data-nao="${l.id}">Não pode</button></li>`;
    alvo.innerHTML = `<ul class="sug">${vao.map((l) => linha(l, 'Vai')).join('')}${reservas.map((l, k) => linha(l, `Reserva ${k + 1}`)).join('')}</ul>`
      + (vao.length < n ? `<p class="info">⚠ Só há ${vao.length} elemento(s) disponível(eis).</p>` : '')
      + (res.fora.length ? `<p class="info">Indisponíveis: ${res.fora.map((l) => `${esc(l.nome)} (${motivo[l.motivo]})`).join(', ')}.</p>` : '')
      + (naoPode.size ? `<p class="info">Retirados: ${res.ordem.filter((l) => naoPode.has(l.id)).map((l) => esc(l.nome)).join(', ')}. <button type="button" class="mini" data-repor>Repor</button></p>` : '');
  };
  alvo.onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.nao) naoPode.add(Number(b.dataset.nao)); else naoPode.clear();
    mostrar();
  };
  return {
    mostrar,
    limpar(texto = '') { res = null; alvo.innerHTML = texto; },
    async calcular({ inicio, fim, hora_inicio = '', hora_fim = '' }) {
      if (!inicio || fim < inicio) return this.limpar('<p class="info">Indique primeiro as datas.</p>');
      res = REGRAS.proximosBuscas(state.membros, await api('/eventos'), { tipo: 'busca', inicio, fim, hora_inicio, hora_fim }, ignorarId);
      mostrar();
    },
  };
}

function ligarSugestao(body, ignorarId) {
  const val = (n) => body.querySelector(`[name=${n}]`).value;
  const sug = sugestaoBuscas($('#sug', body), {
    numero: () => Math.max(1, Number($('#sug-n', body).value) || 1), ignorarId,
    aoEscolher: (vao) => {
      // quem não está na rotação (chefia) fica como foi marcado à mão
      const rotacao = new Set(state.membros.filter(REGRAS.naRotacaoBuscas).map((m) => m.id));
      body.querySelectorAll('[name=m]').forEach((c) => { if (rotacao.has(Number(c.value))) c.checked = vao.some((l) => l.id === Number(c.value)); });
    },
  });
  $('#sugerir', body).onclick = () => sug.calcular({ inicio: val('inicio'), fim: val('fim') || val('inicio'), hora_inicio: val('hora_inicio'), hora_fim: val('hora_fim') });
  $('#sug-n', body).oninput = () => sug.mostrar();
  // ao mudar as datas ou horas a sugestão deixa de valer
  ['inicio', 'fim', 'hora_inicio', 'hora_fim'].forEach((n) => body.querySelector(`[name=${n}]`).addEventListener('change', () => sug.limpar()));
}

// Descarrega o convite de calendário (abre no Outlook/Gmail/Thunderbird ou anexa-se a um email)
function descarregarConvite(ev) {
  const a = document.createElement('a');
  a.href = `/api/eventos/${ev.id}/convite.ics`; a.download = '';
  document.body.append(a); a.click(); a.remove();
  const semEmail = ev.membros.filter((id) => !state.membros.find((m) => m.id === id)?.email);
  toast('Convite guardado nas Transferências.' + (semEmail.length ? ` (${semEmail.length} sem email registado)` : ''));
}

// Mostra, junto a cada elemento, se já está ocupado nas datas escolhidas (prevenção, férias, …)
async function marcarOcupados(body, tipo, ignorarId, ini, fim) {
  if (!ini) return;
  if (tipo === 'prevencao') { ini = segunda(ini); fim = addDays(ini, 7); }
  else if (tipo === 'reuniao' || !fim || fim < ini) fim = ini;
  // na prevenção, a segunda final (passagem de turno) só conta para férias
  const evs = (await api(`/eventos?de=${ini}&ate=${fim}`)).filter((e) => e.id !== ignorarId
    && (tipo !== 'prevencao' || e.tipo === 'ferias' || e.inicio < fim)
    && (e.tipo === 'prevencao' && tipo !== 'ferias' ? addDays(e.fim, -1) >= ini : true));
  const rotulo = { prevencao: 'PREVENÇÃO', ferias: 'férias', saida: 'saída', busca: 'buscas', reuniao: 'reunião' };
  const estadoDe = (id) => [...new Set(evs.filter((e) => e.membros.includes(id)).map((e) => e.tipo))];
  body.querySelectorAll('.checks label').forEach((l) => {
    const cb = l.querySelector('input[name=m]'); if (!cb) return;
    l.querySelector('.estado')?.remove();
    const st = estadoDe(Number(cb.value));
    l.classList.toggle('ocupado', st.length > 0);
    l.classList.toggle('em-prev', st.includes('prevencao'));
    if (st.length) l.insertAdjacentHTML('beforeend', `<span class="estado">${st.map((x) => rotulo[x]).join(', ')}</span>`);
  });
  body.querySelectorAll('select[name=membro] option[value]').forEach((o) => {
    if (!o.value) return;
    o.textContent = o.textContent.replace(/ — .*$/, '');
    const st = estadoDe(Number(o.value));
    if (st.length) o.textContent += ' — ' + st.map((x) => rotulo[x]).join(', ');
  });
}

// ---------- Diálogo genérico ----------
let dlgCfg = null;
function abrirDialogo(cfg) {
  dlgCfg = cfg;
  $('#dlg-title').textContent = cfg.titulo;
  $('#dlg-body').innerHTML = cfg.html;
  $('#dlg-erro').hidden = true;
  $('#dlg-ok').hidden = !!cfg.semGravar;
  $('#dlg-ok').textContent = cfg.okTxt || 'Gravar';
  $('#dlg-apagar').hidden = !cfg.apagar;
  $('#dlg-extra').hidden = !cfg.extra;
  if (cfg.extra) { $('#dlg-extra').textContent = cfg.extra.txt; $('#dlg-extra').onclick = cfg.extra.fn; }
  cfg.aoAbrir?.($('#dlg-body'));
  if (ETID.movel) {
    $('#dlg-extra').hidden = true; // os convites .ics são gerados no portátil
    if (!ETID.dados().opcoes.nuipc) $('#dlg-body').querySelectorAll('[name=processo]').forEach((i) => { i.disabled = true; i.placeholder = 'só no portátil'; });
  }
  $('#dlg-cancelar').textContent = cfg.semGravar ? 'Fechar' : 'Cancelar';
  $('#dlg').showModal();
}
function fecharDialogo() { $('#dlg').close(); }
$('#dlg-cancelar').onclick = fecharDialogo;
$('#dlg-apagar').onclick = async () => {
  if (!confirm('Apagar este registo?')) return;
  try { await dlgCfg.apagar(); fecharDialogo(); render(); } catch (e) { mostrarErro(e.message); }
};
function mostrarErro(msg) { const el = $('#dlg-erro'); el.textContent = msg; el.hidden = false; }
$('#dlg-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!dlgCfg?.aoGravar) return;
  const body = $('#dlg-body');
  const fd = {};
  body.querySelectorAll('input[name], select[name], textarea[name]').forEach((el) => {
    if (el.type === 'checkbox') { if (el.name !== 'm') fd[el.name] = el.checked; } else fd[el.name] = el.value;
  });
  const go = async (forcar) => {
    try { await dlgCfg.aoGravar(fd, body, forcar); fecharDialogo(); render(); }
    catch (err) {
      if (err.status === 409 && err.data?.conflitos) {
        if (confirm(`Atenção — sobreposições encontradas:\n\n• ${err.data.conflitos.join('\n• ')}\n\nGravar mesmo assim?`)) return go(true);
        mostrarErro('Não gravado: existem sobreposições.\n' + err.data.conflitos.join('\n'));
      } else mostrarErro(err.message);
    }
  };
  go(false);
});

// ---------- Entregas de processos para registo ----------
async function vEntregas(main) {
  const q = new URLSearchParams(intervaloLista());
  if (state.pesquisaEntregas) q.set('pesquisa', state.pesquisaEntregas);
  const lista = await api('/entregas?' + q);
  main.innerHTML = `
    <div class="toolbar"><h1 style="margin:0">Processos entregues para registo</h1><span class="grow"></span>
      <input type="search" id="f-pesq" placeholder="Procurar processo / observações" value="${esc(state.pesquisaEntregas || '')}" style="min-width:240px">
      <select id="f-ano"><option value="">Todos os anos</option>${[-2, -1, 0, 1].map((d) => { const a = String(Number(hoje().slice(0, 4)) + d); return `<option ${a === state.anoLista ? 'selected' : ''}>${a}</option>`; }).join('')}</select>
      <a href="/api/exportar.xlsx?modulo=entregas&${q}"><button>⬇ Exportar Excel</button></a>
      <button class="primario" id="novo">+ Entrega</button></div>
    <table class="lista"><thead><tr><th style="width:150px">Data de entrega</th><th>Processo / NUIPC</th><th>Entregue por</th><th>Observações</th></tr></thead>
    <tbody>${lista.map((e) => `<tr class="clicavel" data-id="${e.id}"><td>${dptc(e.data)}</td><td>${esc(e.processo)}</td><td>${esc(e.membro_nome)}</td>
      <td style="white-space:pre-wrap">${esc(e.observacoes)}</td></tr>`).join('')
      || `<tr><td colspan="4" class="vazio">Sem entregas registadas${state.anoLista ? ' em ' + state.anoLista : ''}${state.pesquisaEntregas ? ' para esta pesquisa' : ''}.</td></tr>`}</tbody></table>
    <p class="info">${lista.length} entrega(s) apresentada(s).</p>`;
  const pesq = $('#f-pesq', main);
  pesq.onchange = () => { state.pesquisaEntregas = pesq.value.trim(); render(); };
  $('#f-ano', main).onchange = (e) => { state.anoLista = e.target.value; render(); };
  $('#novo').onclick = () => abrirEntrega({ data: hoje() });
  main.querySelector('tbody').onclick = (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) abrirEntrega(lista.find((x) => x.id === Number(tr.dataset.id))); };
}
function abrirEntrega(e) {
  const novo = !e.id;
  const lista = state.membros.filter((m) => m.ativo || m.id === e.membro_id);
  abrirDialogo({
    titulo: novo ? 'Nova entrega para registo' : 'Editar entrega para registo',
    html: `<div class="linha"><div class="campo"><label>Data de entrega</label><input type="date" name="data" value="${esc(e.data)}" required></div>
      <div class="campo"><label>Processo / NUIPC</label><input name="processo" value="${esc(e.processo)}" autofocus></div></div>
      <div class="campo"><label>Entregue por (opcional)</label><select name="membro_id"><option value="">—</option>${porCategoria(lista).map((g) => `<optgroup label="${esc(g.cat)}">${g.membros.map((m) => `<option value="${m.id}" ${m.id === e.membro_id ? 'selected' : ''}>${esc(m.nome)}</option>`).join('')}</optgroup>`).join('')}</select></div>
      <div class="campo"><label>Observações</label><textarea name="observacoes" style="min-height:120px">${esc(e.observacoes)}</textarea></div>`,
    apagar: novo ? null : async () => { await api('/entregas/' + e.id, { method: 'DELETE' }); toast('Registo apagado.'); },
    aoGravar: async (fd) => {
      await api(novo ? '/entregas' : '/entregas/' + e.id, { method: novo ? 'POST' : 'PUT', body: fd });
      toast('Gravado.');
    },
  });
}

// ---------- Processos e distribuição ----------
const FASES = { nenhuma: 'Por iniciar', inicio: 'Início', desenvolvimento: 'Desenvolvimento', conclusao: 'Concluído' };
const n2 = (x) => Number(x).toLocaleString('pt-PT', { maximumFractionDigits: 2 });
async function vProcessos(main) {
  if (ETID.movel) {
    const s = ETID.dados();
    if (!s.opcoes.processos) { main.innerHTML = '<p class="card vazio">Os processos não são copiados para o telemóvel (definição no portátil).</p>'; return; }
    state.dataDist = s.distribuicao.data;
  }
  state.dataDist ||= hoje();
  state.estadoProc ??= 'abertos';
  const q = new URLSearchParams();
  if (state.estadoProc) q.set('estado', state.estadoProc);
  if (state.membroProc) q.set('membro', state.membroProc);
  if (state.pesquisaProc) q.set('pesquisa', state.pesquisaProc);
  if (state.anoProc) q.set('ano', state.anoProc);
  const [d, lista, imps] = await Promise.all([api('/distribuicao?data=' + state.dataDist), api('/processos?' + q), api('/processos/importacoes')]);
  const c = d.config, prox = d.ranking.find((r) => r.posicao === 1);
  const porIni = Object.fromEntries(state.membros.filter((m) => m.iniciais).map((m) => [m.iniciais.toLowerCase(), m.nome]));
  const autores = (s) => s.split(';').filter(Boolean).map((a) => `<span class="tag">${esc(porIni[a] || a)}</span>`).join('');
  const MAX = 300;
  main.innerHTML = `
    <div class="toolbar"><h1 style="margin:0">Processos</h1><span class="grow"></span>
      <span class="sub">${d.importado_em ? `${d.total_processos} processos${d.removidos ? ` (+ ${d.removidos} removidos)` : ''} · última importação: ${new Date(d.importado_em).toLocaleString('pt-PT')}` : 'Ainda não foram importados processos.'}</span>
      <label class="botao primario">⬆ Importar exportação (CSV)<input type="file" id="imp" accept=".csv,text/csv" hidden></label></div>

    <div class="card" style="margin-bottom:20px">
      <div class="toolbar" style="margin-bottom:8px"><h2 style="margin:0">Distribuição de processos novos</h2><span class="grow"></span>
        <label class="sub">Data <input type="date" id="f-data" value="${state.dataDist}"></label></div>
      ${prox ? `<p class="proximo">Próximo processo para: <strong>${esc(prox.nome)}</strong> <span class="sub">(${n2(prox.pontos)} pontos — a menor carga)</span></p>` : '<p class="vazio">Ninguém elegível nesta data.</p>'}
      <table class="lista"><thead><tr><th class="num">#</th><th>Elemento</th><th class="num" title="Número de processos em aberto">Em aberto</th>
        <th class="num" title="Soma do que falta fazer nos processos em aberto (0 % = 1, 50 % = 0,5), dividida pelos autores">Carga em aberto</th>
        <th class="num">Projetos em curso</th><th class="num">Recebidos (${c.dias_recente} dias)</th><th class="num">Pontos</th><th>Notas</th></tr></thead>
      <tbody>${d.ranking.map((r) => `<tr class="${r.excluido ? 'inativo' : r.posicao === 1 ? 'destaque' : ''}">
        <td class="num">${r.posicao || '—'}</td><td>${esc(r.nome)} <span class="sub">${esc(r.iniciais)}</span></td>
        <td class="num">${r.abertos}</td><td class="num">${n2(r.carga_abertos)}</td><td class="num">${r.projetos}</td><td class="num">${n2(r.recentes)}</td>
        <td class="num"><strong>${r.excluido ? '—' : n2(r.pontos)}</strong></td>
        <td>${[r.excluido && esc(r.excluido), r.prevencao && '<span class="tag tag-prev">de prevenção</span>',
          r.ferias_proximas && `férias a partir de ${dpt(r.ferias_proximas)}`, r.ultimo && `último recebido ${dpt(r.ultimo)}`].filter(Boolean).join(' · ')}</td></tr>`).join('')}</tbody></table>
      ${d.sem_iniciais.length ? `<p class="erro" style="margin-top:10px">⚠ Há processos recentes atribuídos a iniciais que não estão ligadas a nenhum elemento: ${d.sem_iniciais.map((x) => `<b>${esc(x.iniciais)}</b> (${n2(x.processos)})`).join(', ')}. Defina-as no separador Equipa (Editar → Iniciais) para entrarem na distribuição.</p>` : ''}
      <details style="margin-top:10px"><summary class="sub">Como se calcula / ajustar pesos</summary>
        <p class="info">Pontos = carga em aberto + (projetos em curso × <b>${n2(c.peso_projeto)}</b>) + (processos recebidos nos últimos <b>${c.dias_recente}</b> dias × <b>${n2(c.peso_recente)}</b>)${c.peso_prevencao ? ` + <b>${n2(c.peso_prevencao)}</b> se estiver de prevenção` : ''}.
          Recebe o próximo quem tiver menos pontos (em empate, quem recebeu há mais tempo). Ficam de fora quem está de férias ou em saída nessa data e quem não entra na distribuição (separador Equipa).
          Processos com vários autores contam a dividir.</p>
        <div class="linha" style="max-width:720px">
          <div class="campo"><label>Pontos por projeto em curso</label><input type="number" step="0.25" min="0" data-cfg="peso_projeto" value="${c.peso_projeto}"></div>
          <div class="campo"><label>Pontos por processo recebido</label><input type="number" step="0.05" min="0" data-cfg="peso_recente" value="${c.peso_recente}"></div>
          <div class="campo"><label>Janela (dias)</label><input type="number" step="1" min="0" data-cfg="dias_recente" value="${c.dias_recente}"></div>
          <div class="campo"><label>Pontos se de prevenção</label><input type="number" step="0.5" min="0" data-cfg="peso_prevencao" value="${c.peso_prevencao}"></div>
        </div>
        <div class="campo" style="max-width:720px"><label>Iniciais a ignorar (existem só na outra aplicação; separadas por ;)</label><input data-cfg="iniciais_ignoradas" value="${esc(d.iniciais_ignoradas)}"></div></details>
    </div>
    ${imps.length ? `<details class="card" style="margin-bottom:20px"><summary><strong>Importações</strong> <span class="sub">— última: ${resumoImp(imps[0])}</span></summary>
      <table class="lista" id="t-imp"><thead><tr><th>Data</th><th>Ficheiro</th><th class="num">Lidos</th><th class="num">Novos</th><th class="num">Alterados</th><th class="num">Sem alteração</th><th class="num">Removidos</th><th class="num">Repostos</th></tr></thead>
      <tbody>${imps.map((i) => `<tr class="clicavel" data-imp="${i.id}"><td>${new Date(i.feita_em.replace(' ', 'T') + 'Z').toLocaleString('pt-PT')}</td><td>${esc(i.ficheiro)}</td>
        <td class="num">${i.lidos}</td><td class="num">${i.novos}</td><td class="num">${i.alterados}</td><td class="num">${i.iguais}</td><td class="num">${i.removidos}</td><td class="num">${i.repostos}</td></tr>`).join('')}</tbody></table>
      <p class="info">Clique numa importação para ver o que mudou.</p></details>` : ''}

    <div class="toolbar"><h2 style="margin:0">Lista</h2><span class="grow"></span>
      <a href="/api/exportar.xlsx?modulo=processos&${q}" title="Exporta a lista com os filtros escolhidos"><button>⬇ Exportar Excel</button></a>
      <input type="search" id="f-pesq" placeholder="ETID, NUIPC, inspetor, notas…" value="${esc(state.pesquisaProc || '')}" style="min-width:220px">
      <select id="f-estado"><option value="">Todos</option><option value="abertos" ${state.estadoProc === 'abertos' ? 'selected' : ''}>Em aberto</option><option value="concluidos" ${state.estadoProc === 'concluidos' ? 'selected' : ''}>Concluídos</option><option value="removidos" ${state.estadoProc === 'removidos' ? 'selected' : ''}>Removidos da outra aplicação</option></select>
      <select id="f-membro"><option value="">Todos os elementos</option>${state.membros.filter((m) => m.iniciais).map((m) => `<option value="${m.id}" ${String(m.id) === state.membroProc ? 'selected' : ''}>${esc(m.nome)}</option>`).join('')}</select>
      <select id="f-ano"><option value="">Todos os anos</option>${[...new Set(['2023', '2024', '2025', hoje().slice(0, 4)])].map((a) => `<option ${a === state.anoProc ? 'selected' : ''}>${a}</option>`).join('')}</select></div>
    <table class="lista" id="t-proc"><thead><tr><th>ETID</th><th>Entrega</th><th>NUIPC</th><th>Intervenção</th><th>Equipamentos</th><th>Autores</th><th>Estado</th></tr></thead>
    <tbody>${lista.slice(0, MAX).map((p) => `<tr class="clicavel" data-etid="${esc(p.etid)}"><td><strong>${esc(p.etid)}</strong></td><td>${p.data_entrega ? dpt(p.data_entrega) : p.data_ref ? `<i class="sub" title="Sem data de entrega na outra aplicação — usada a data de início/criação">${dpt(p.data_ref)}*</i>` : ''}</td><td>${esc(p.nuipc)}</td>
      <td>${esc(p.intervencao)}</td><td>${p.quantidade ? p.quantidade + ' × ' : ''}${esc(p.tipo_equipamentos)}</td><td>${autores(p.autores)}</td>
      <td><span class="barra" title="${p.percentagem} %"><span style="width:${p.percentagem}%"></span></span> ${esc(FASES[p.fase] || p.fase)}</td></tr>`).join('')
      || `<tr><td colspan="7" class="vazio">Sem processos para estes filtros.</td></tr>`}</tbody></table>
    <p class="info">${lista.length > MAX ? `A mostrar ${MAX} de ${lista.length} — use os filtros para afinar.` : `${lista.length} processo(s).`}</p>`;

  $('#imp', main).onchange = (e) => importarProcessosCSV(e.target.files[0]);
  $('#f-data', main).onchange = (e) => { state.dataDist = e.target.value || hoje(); render(); };
  main.querySelectorAll('[data-cfg]').forEach((inp) => (inp.onchange = async () => {
    try { await api('/distribuicao/config', { method: 'PUT', body: { [inp.dataset.cfg]: inp.value } }); render(); } catch (err) { alert(err.message); }
  }));
  const pesq = $('#f-pesq', main);
  pesq.onchange = () => { state.pesquisaProc = pesq.value.trim(); render(); };
  $('#f-estado', main).onchange = (e) => { state.estadoProc = e.target.value; render(); };
  $('#f-membro', main).onchange = (e) => { state.membroProc = e.target.value; render(); };
  $('#f-ano', main).onchange = (e) => { state.anoProc = e.target.value; render(); };
  const ti = $('#t-imp tbody', main);
  if (ti) ti.onclick = (e) => { const tr = e.target.closest('tr[data-imp]'); if (tr) verImportacao(Number(tr.dataset.imp), porIni); };
  $('#t-proc tbody', main).onclick = (e) => {
    const tr = e.target.closest('tr[data-etid]'); if (tr) verProcesso(lista.find((x) => x.etid === tr.dataset.etid), porIni);
  };
}
const resumoImp = (d) => [`${d.novos} novos`, `${d.alterados} alterados`, `${d.iguais} sem alteração`, d.removidos && `${d.removidos} removidos`, d.repostos && `${d.repostos} repostos`].filter(Boolean).join(', ');
async function importarProcessosCSV(file) {
  if (!file) return;
  const texto = await file.text();
  const enviar = async (confirmar) => {
    const r = await fetch(`/api/processos/importar?ficheiro=${encodeURIComponent(file.name)}${confirmar ? '&confirmar=1' : ''}`,
      { method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: texto });
    return [r, await r.json()];
  };
  try {
    let [r, d] = await enviar(false);
    if (r.status === 409) { if (!confirm(d.erro)) return render(); [r, d] = await enviar(true); }
    if (!r.ok) throw new Error(d.erro || 'Erro na importação.');
    let msg = `Importação concluída: ${d.lidos} processos lidos — ${resumoImp(d)}.`;
    if (d.repetidos) msg += `\n${d.repetidos} linha(s) com ETID repetido (ficou a última).`;
    if (d.ignorados) msg += `\n${d.ignorados} linha(s) sem ETID ignorada(s).`;
    if (d.associadas.length) msg += `\n\nIniciais associadas automaticamente:\n• ${d.associadas.join('\n• ')}`;
    if (d.sem_correspondencia.length) msg += `\n\nIniciais sem elemento correspondente (defina-as no separador Equipa, em “Editar”, ou acrescente-as às iniciais a ignorar):\n• ${d.sem_correspondencia.map((x) => `${x.iniciais} (${x.processos} processos)`).join('\n• ')}`;
    if (d.alterados || d.removidos || d.repostos) msg += '\n\nO detalhe das alterações fica em “Importações”, no separador Processos.';
    alert(msg);
    render();
  } catch (e) { alert(e.message); }
}
const CAMPOS_PT = { nuipc: 'NUIPC', nai: 'NAI', data_entrega: 'Entrega', data_inicio: 'Início', data_fim: 'Fim', tipo_equipamentos: 'Equipamentos', quantidade: 'Quantidade',
  inspetor: 'Inspetor', intervencao: 'Intervenção', copia_forense: 'Cópia forense', relatorio_iniciado: 'Relatório iniciado', fase: 'Fase', percentagem: '%',
  notas: 'Notas', crimes: 'Crimes', unidade: 'Unidade', autores: 'Autores', criado_em: 'Criado em' };
async function verImportacao(id, porIni) {
  const i = await api('/processos/importacoes/' + id), det = i.detalhe;
  const val = (c, v) => {
    if (v === '' || v == null) return '<span class="sub">(vazio)</span>';
    if (c.startsWith('data_')) return dpt(v);
    if (c === 'fase') return esc(FASES[v] || v);
    if (c === 'autores') return esc(String(v).split(';').filter(Boolean).map((a) => porIni[a] || a).join(', '));
    const t = String(v); return esc(t.length > 80 ? t.slice(0, 80) + '…' : t);
  };
  const lst = (t, a) => a?.length ? `<h3>${t} (${a.length})</h3><p>${a.map(esc).join(', ')}</p>` : '';
  abrirDialogo({
    titulo: `Importação de ${new Date(i.feita_em.replace(' ', 'T') + 'Z').toLocaleString('pt-PT')}`,
    semGravar: true,
    html: `<p class="info">${esc(i.ficheiro)} — ${i.lidos} lidos: ${resumoImp(i)}.</p>
      ${det.alterados?.length ? `<h3>Alterados (${det.alterados.length})</h3><div style="max-height:45vh;overflow:auto"><table class="lista"><thead><tr><th>ETID</th><th>Campo</th><th>Antes</th><th>Depois</th></tr></thead><tbody>
        ${det.alterados.map((a) => a.campos.map((c, k) => `<tr>${k ? '<td></td>' : `<td rowspan="1"><strong>${esc(a.etid)}</strong></td>`}<td>${CAMPOS_PT[c] || c}</td><td>${val(c, a.antes[c])}</td><td>${val(c, a.depois[c])}</td></tr>`).join('')).join('')}
      </tbody></table></div>` : ''}
      ${lst('Novos', det.novos)}${lst('Removidos (deixaram de vir na exportação)', det.removidos)}${lst('Repostos (voltaram a aparecer)', det.repostos)}`,
  });
}
function verProcesso(p, porIni) {
  const linha = (lbl, v) => v ? `<div class="campo"><label>${lbl}</label><div style="white-space:pre-wrap">${v}</div></div>` : '';
  abrirDialogo({
    titulo: `Processo ${p.etid}`,
    semGravar: true,
    html: `<div class="linha">${linha('NUIPC', esc(p.nuipc))}${linha('NAI', esc(p.nai))}${linha('Estado', `${esc(FASES[p.fase] || p.fase)} — ${p.percentagem} %`)}</div>
      <div class="linha">${linha('Entrega', dpt(p.data_entrega))}${linha('Início', dpt(p.data_inicio))}${linha('Fim', dpt(p.data_fim))}</div>
      ${linha('Autores', p.autores.split(';').filter(Boolean).map((a) => esc(porIni[a] || a)).join(', '))}
      <div class="linha">${linha('Inspetor', esc(p.inspetor))}${linha('Unidade', esc(p.unidade))}</div>
      <div class="linha">${linha('Intervenção', esc(p.intervencao))}${linha('Equipamentos', `${p.quantidade ? p.quantidade + ' × ' : ''}${esc(p.tipo_equipamentos)}`)}</div>
      ${linha('Crimes', esc(p.crimes.replace(/\|\|/g, '\n')))}${linha('Notas', esc(p.notas))}
      <p class="info">Dados importados — para alterar, edite na aplicação de origem e volte a importar.</p>`,
  });
}

// ---------- Projetos ----------
const ESTADOS_PROJETO = { planeado: 'Planeado', em_curso: 'Em curso', suspenso: 'Suspenso', concluido: 'Concluído' };
async function vProjetos(main) {
  const q = new URLSearchParams();
  if (state.estadoProjetos) q.set('estado', state.estadoProjetos);
  if (state.pesquisaProjetos) q.set('pesquisa', state.pesquisaProjetos);
  const lista = await api('/projetos?' + q), h = hoje();
  const prazo = (p) => !p.prazo ? '' : `${dpt(p.prazo)}${p.estado !== 'concluido' && p.prazo < h ? ' <span class="tag tag-atraso">em atraso</span>' : ''}`;
  main.innerHTML = `
    <div class="toolbar"><h1 style="margin:0">Projetos</h1><span class="grow"></span>
      <input type="search" id="f-pesq" placeholder="Procurar projeto / descrição" value="${esc(state.pesquisaProjetos || '')}" style="min-width:240px">
      <select id="f-estado"><option value="">Todos os estados</option>${Object.entries(ESTADOS_PROJETO).map(([k, v]) => `<option value="${k}" ${k === state.estadoProjetos ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <a href="/api/exportar.xlsx?modulo=projetos&${q}"><button>⬇ Exportar Excel</button></a>
      <button class="primario" id="novo">+ Projeto</button></div>
    <table class="lista"><thead><tr><th>Projeto</th><th style="width:110px">Estado</th><th style="width:110px">Início</th><th style="width:170px">Prazo</th><th>Elementos</th><th>Descrição</th></tr></thead>
    <tbody>${lista.map((p) => `<tr class="clicavel${p.estado === 'concluido' ? ' inativo' : ''}" data-id="${p.id}"><td><strong>${esc(p.nome)}</strong></td>
      <td><span class="tag estado-${p.estado}">${ESTADOS_PROJETO[p.estado]}</span></td><td>${dpt(p.inicio)}</td><td>${prazo(p)}</td>
      <td>${tags(p.membros)}</td><td style="white-space:pre-wrap">${esc(p.descricao)}</td></tr>`).join('')
      || `<tr><td colspan="6" class="vazio">Sem projetos${state.estadoProjetos || state.pesquisaProjetos ? ' para estes filtros' : ''}.</td></tr>`}</tbody></table>
    <p class="info">${lista.length} projeto(s) apresentado(s).</p>`;
  const pesq = $('#f-pesq', main);
  pesq.onchange = () => { state.pesquisaProjetos = pesq.value.trim(); render(); };
  $('#f-estado', main).onchange = (e) => { state.estadoProjetos = e.target.value; render(); };
  $('#novo').onclick = () => abrirProjeto({ estado: 'em_curso', inicio: hoje(), membros: [] });
  main.querySelector('tbody').onclick = (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) abrirProjeto(lista.find((x) => x.id === Number(tr.dataset.id))); };
}
function abrirProjeto(p) {
  const novo = !p.id;
  const lista = state.membros.filter((m) => m.ativo || p.membros.includes(m.id));
  const checks = `<div class="checks">${porCategoria(lista).map((g) => `<div class="grupo-cab">${esc(g.cat)}</div>`
    + g.membros.map((m) => `<label><input type="checkbox" name="m" value="${m.id}" ${p.membros.includes(m.id) ? 'checked' : ''}> ${esc(m.nome)}</label>`).join('')).join('') || '<span class="vazio">Adicione elementos no separador Equipa.</span>'}</div>`;
  abrirDialogo({
    titulo: novo ? 'Novo projeto' : 'Editar projeto',
    html: `<div class="campo"><label>Nome do projeto</label><input name="nome" value="${esc(p.nome)}" required autofocus></div>
      <div class="linha"><div class="campo"><label>Estado</label><select name="estado">${Object.entries(ESTADOS_PROJETO).map(([k, v]) => `<option value="${k}" ${k === p.estado ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
        <div class="campo"><label>Início</label><input type="date" name="inicio" value="${esc(p.inicio)}"></div>
        <div class="campo"><label>Prazo (opcional)</label><input type="date" name="prazo" value="${esc(p.prazo)}"></div></div>
      <div class="campo"><label>Elementos envolvidos</label>${checks}</div>
      <div class="campo"><label>Descrição / ponto de situação</label><textarea name="descricao" style="min-height:120px">${esc(p.descricao)}</textarea></div>`,
    apagar: novo ? null : async () => { await api('/projetos/' + p.id, { method: 'DELETE' }); toast('Projeto apagado.'); },
    aoGravar: async (fd, body) => {
      const membros = [...body.querySelectorAll('[name=m]:checked')].map((c) => Number(c.value));
      await api(novo ? '/projetos' : '/projetos/' + p.id, { method: novo ? 'POST' : 'PUT', body: { ...fd, membros } });
      toast('Gravado.');
    },
  });
}

// ---------- Lembretes ----------
const REPETICOES = { nao: 'Não repete', diaria: 'Todos os dias', semanal: 'Todas as semanas', mensal: 'Todos os meses', anual: 'Todos os anos' };
const REP_CURTA = { diaria: 'diário', semanal: 'semanal', mensal: 'mensal', anual: 'anual' };
const agoraHM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
// atraso: data já passou, ou é hoje e a hora já passou
const lemAtrasado = (l, h = hoje()) => !l.concluido_em && (l.data < h || (l.data === h && l.hora && l.hora < agoraHM()));
const quandoLembrete = (l, h = hoje()) => `${l.data === h ? '<b>Hoje</b>' : l.data === addDays(h, 1) ? '<b>Amanhã</b>' : dptc(l.data)}${l.hora ? ' ' + esc(l.hora) : ''}`;
const marcasLembrete = (l) => `${l.prioridade === 'alta' ? ' <span class="tag tag-atraso">! alta</span>' : ''}${l.repeticao !== 'nao' ? ` <span class="tag" title="${REPETICOES[l.repeticao]}">↻ ${REP_CURTA[l.repeticao]}</span>` : ''}`;
const checkLembrete = (l) => `<input type="checkbox" class="lem-check" data-concluir="${l.id}" ${l.concluido_em ? 'checked' : ''} title="${l.concluido_em ? 'Reabrir' : l.repeticao !== 'nao' ? 'Feito — passa para a próxima ocorrência' : 'Marcar como feito'}">`;

function cartaoLembretes(lems, h) {
  const atraso = lems.filter((l) => l.data < h).length;
  return `<div class="card borda-lembrete"><div class="toolbar" style="margin-bottom:6px"><h3 style="margin:0">Lembretes${atraso ? ` <span class="tag tag-atraso">${atraso} em atraso</span>` : ''}</h3>
    <span class="grow"></span><button class="mini" data-novo-lembrete>+ Lembrete</button></div>
    ${lems.length ? `<ul>${lems.map((l) => `<li class="lem${lemAtrasado(l, h) ? ' lem-atraso' : ''}">${checkLembrete(l)}
      <div class="lem-txt"><button type="button" class="ligacao" data-abrir-lembrete="${l.id}">${esc(l.titulo)}</button>${marcasLembrete(l)}
      <div class="sub">${quandoLembrete(l, h)}${l.membros.length ? ' · ' + l.membros.map((id) => esc(nomeMembro(id))).join(', ') : ''}</div></div></li>`).join('')}</ul>`
      : '<p class="vazio">Nada pendente nos próximos 7 dias.</p>'}</div>`;
}
// liga as caixas "feito", as ligações para abrir e o botão de novo lembrete (Hoje e separador Lembretes)
function ligarLembretes(main, lista) {
  main.querySelectorAll('[data-concluir]').forEach((c) => {
    c.onclick = (e) => e.stopPropagation();
    c.onchange = async () => {
      const l = lista.find((x) => x.id === Number(c.dataset.concluir));
      try {
        if (l.concluido_em) { await api(`/lembretes/${l.id}/reabrir`, { method: 'POST' }); toast('Lembrete reaberto.'); }
        else {
          const r = await api(`/lembretes/${l.id}/concluir`, { method: 'POST' });
          toast(r.proxima ? `Feito. Próximo: ${dptc(r.proxima)}` : 'Lembrete concluído.');
        }
      } catch (err) { alert(err.message); }
      render();
    };
  });
  main.querySelectorAll('[data-abrir-lembrete]').forEach((b) => (b.onclick = () => abrirLembrete(lista.find((x) => x.id === Number(b.dataset.abrirLembrete)))));
  main.querySelectorAll('[data-novo-lembrete]').forEach((b) => (b.onclick = () => abrirLembrete({ data: hoje() })));
}

async function vLembretes(main) {
  const estado = state.estadoLembretes || 'pendentes';
  const q = new URLSearchParams({ estado });
  if (state.membroLembretes) q.set('membro', state.membroLembretes);
  if (state.pesquisaLembretes) q.set('pesquisa', state.pesquisaLembretes);
  const lista = await api('/lembretes?' + q), h = hoje(), sem = addDays(h, 7);
  const linha = (l) => `<tr class="clicavel${l.concluido_em ? ' inativo' : ''}${lemAtrasado(l, h) ? ' lem-atraso' : ''}" data-id="${l.id}">
    <td style="width:34px">${checkLembrete(l)}</td><td style="width:170px">${quandoLembrete(l, h)}</td>
    <td><strong>${esc(l.titulo)}</strong>${marcasLembrete(l)}${l.descricao ? `<div class="sub" style="white-space:pre-wrap">${esc(l.descricao)}</div>` : ''}</td>
    <td>${tags(l.membros)}</td>${estado !== 'pendentes' ? `<td class="sub">${l.concluido_em ? 'Feito ' + dpt(l.concluido_em.slice(0, 10)) : ''}</td>` : ''}</tr>`;
  const cols = estado !== 'pendentes' ? 5 : 4;
  let corpo;
  if (estado === 'pendentes') {
    const grupos = [['Em atraso', lista.filter((l) => l.data < h)], ['Hoje', lista.filter((l) => l.data === h)],
      ['Próximos 7 dias', lista.filter((l) => l.data > h && l.data <= sem)], ['Mais tarde', lista.filter((l) => l.data > sem)]];
    corpo = grupos.filter(([, g]) => g.length).map(([t, g]) => `<tr class="grupo"><td colspan="${cols}">${t} (${g.length})</td></tr>${g.map(linha).join('')}`).join('');
  } else corpo = lista.map(linha).join('');
  const notif = 'Notification' in window && Notification.permission === 'default'
    ? '<button id="ativar-notif" title="Mostra um aviso no ambiente de trabalho à hora marcada, enquanto a aplicação estiver aberta">🔔 Ativar notificações</button>' : '';
  main.innerHTML = `
    <div class="toolbar"><h1 style="margin:0">Lembretes</h1><span class="grow"></span>
      <input type="search" id="f-pesq" placeholder="Procurar lembrete / descrição" value="${esc(state.pesquisaLembretes || '')}" style="min-width:220px">
      <select id="f-estado">${[['pendentes', 'Pendentes'], ['concluidos', 'Concluídos'], ['todos', 'Todos']].map(([k, v]) => `<option value="${k}" ${k === estado ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <select id="f-membro"><option value="">Todos os elementos</option>${state.membros.map((m) => `<option value="${m.id}" ${String(m.id) === state.membroLembretes ? 'selected' : ''}>${esc(m.nome)}</option>`).join('')}</select>
      ${notif}
      <a href="/api/lembretes.ics?${q}" title="Todos os lembretes apresentados, para importar no Outlook, Gmail ou telemóvel"><button>📅 Exportar .ics</button></a>
      <a href="/api/exportar.xlsx?modulo=lembretes&${q}"><button>⬇ Exportar Excel</button></a>
      <button class="primario" data-novo-lembrete>+ Lembrete</button></div>
    <table class="lista lembretes"><thead><tr><th></th><th>Quando</th><th>Lembrete</th><th>Elementos</th>${estado !== 'pendentes' ? '<th>Concluído</th>' : ''}</tr></thead>
    <tbody>${corpo || `<tr><td colspan="${cols}" class="vazio">Sem lembretes${estado === 'pendentes' ? ' pendentes' : estado === 'concluidos' ? ' concluídos' : ''}${state.membroLembretes || state.pesquisaLembretes ? ' para estes filtros' : ''}.</td></tr>`}</tbody></table>
    <p class="info">${lista.length} lembrete(s). Os lembretes que repetem avançam para a próxima data quando são marcados como feitos.</p>`;
  const pesq = $('#f-pesq', main);
  pesq.onchange = () => { state.pesquisaLembretes = pesq.value.trim(); render(); };
  $('#f-estado', main).onchange = (e) => { state.estadoLembretes = e.target.value; render(); };
  $('#f-membro', main).onchange = (e) => { state.membroLembretes = e.target.value; render(); };
  const bn = $('#ativar-notif', main);
  if (bn) bn.onclick = async () => { await Notification.requestPermission(); verificarLembretes(); render(); };
  ligarLembretes(main, lista);
  main.querySelector('tbody').onclick = (e) => { const tr = e.target.closest('tr[data-id]'); if (tr) abrirLembrete(lista.find((x) => x.id === Number(tr.dataset.id))); };
}
function abrirLembrete(l) {
  const novo = !l.id, mem = l.membros || [];
  const lista = state.membros.filter((m) => m.ativo || mem.includes(m.id));
  const checks = `<div class="checks">${porCategoria(lista).map((g) => `<div class="grupo-cab">${esc(g.cat)}</div>`
    + g.membros.map((m) => `<label><input type="checkbox" name="m" value="${m.id}" ${mem.includes(m.id) ? 'checked' : ''}> ${esc(m.nome)}</label>`).join('')).join('') || '<span class="vazio">Adicione elementos no separador Equipa.</span>'}</div>`;
  abrirDialogo({
    titulo: novo ? 'Novo lembrete' : 'Editar lembrete',
    html: `<div class="campo"><label>Lembrete</label><input name="titulo" value="${esc(l.titulo)}" required autofocus placeholder="ex.: Enviar mapa de férias à direção"></div>
      <div class="linha"><div class="campo"><label>Data</label><input type="date" name="data" value="${esc(l.data)}" required></div>
        <div class="campo"><label>Hora (opcional)</label><input type="time" name="hora" value="${esc(l.hora)}"></div></div>
      <div class="linha"><div class="campo"><label>Repetição</label><select name="repeticao">${Object.entries(REPETICOES).map(([k, v]) => `<option value="${k}" ${k === (l.repeticao || 'nao') ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
        <div class="campo"><label>Prioridade</label><select name="prioridade"><option value="normal">Normal</option><option value="alta" ${l.prioridade === 'alta' ? 'selected' : ''}>Alta</option></select></div></div>
      <div class="campo"><label>Elementos (opcional)</label>${checks}</div>
      <div class="campo"><label>Descrição</label><textarea name="descricao" style="min-height:90px">${esc(l.descricao)}</textarea></div>
      ${l.concluido_em ? `<p class="info">Concluído em ${dpt(l.concluido_em.slice(0, 10))} ${esc(l.concluido_em.slice(11, 16))}.</p>` : ''}`,
    apagar: novo ? null : async () => { await api('/lembretes/' + l.id, { method: 'DELETE' }); toast('Lembrete apagado.'); },
    extra: novo ? null : { txt: '📅 Convite (.ics)', fn: () => {
      const a = document.createElement('a');
      a.href = `/api/lembretes/${l.id}/convite.ics`; a.download = '';
      document.body.append(a); a.click(); a.remove();
      const semEmail = mem.filter((id) => !state.membros.find((m) => m.id === id)?.email);
      toast('Convite guardado nas Transferências.' + (semEmail.length ? ` (${semEmail.length} sem email registado)` : ''));
    } },
    aoGravar: async (fd, body) => {
      const membros = [...body.querySelectorAll('[name=m]:checked')].map((c) => Number(c.value));
      await api(novo ? '/lembretes' : '/lembretes/' + l.id, { method: novo ? 'POST' : 'PUT', body: { ...fd, membros } });
      toast('Gravado.');
    },
  });
}
// número de lembretes para hoje ou em atraso, no separador
async function atualizarBadgeLembretes() {
  const b = $('#badge-lembretes'); if (!b) return;
  try { const n = (await api('/lembretes?ate=' + hoje())).length; b.textContent = n; b.hidden = !n; } catch { /* sem efeito */ }
}
// aviso à hora marcada (enquanto a aplicação está aberta); cada ocorrência avisa uma só vez
async function verificarLembretes() {
  let lems; try { lems = await api('/lembretes?ate=' + hoje()); } catch { return; }
  const h = hoje(), agora = agoraHM();
  const avisados = new Set(JSON.parse(localStorage.getItem('etid-lembretes-avisados') || '[]'));
  const devidos = lems.filter((l) => l.data === h && l.hora && l.hora <= agora && !avisados.has(`${l.id}:${l.data}:${l.hora}`));
  for (const l of devidos) {
    avisados.add(`${l.id}:${l.data}:${l.hora}`);
    toast(`⏰ ${l.hora} — ${l.titulo}`);
    if ('Notification' in window && Notification.permission === 'granted') {
      const n = new Notification(`Lembrete ${l.hora}`, { body: l.titulo + (l.descricao ? '\n' + l.descricao : ''), icon: '/favicon.png', tag: 'lembrete-' + l.id });
      n.onclick = () => { window.focus(); state.view = 'lembretes'; location.hash = 'lembretes'; render(); };
    }
  }
  if (devidos.length) { localStorage.setItem('etid-lembretes-avisados', JSON.stringify([...avisados].slice(-500))); atualizarBadgeLembretes(); }
}

// ---------- Equipa ----------
const optsCategoria = (sel) => CATEGORIAS.map((c) => `<option ${c === sel ? 'selected' : ''}>${esc(c)}</option>`).join('')
  + (sel && !CATEGORIAS.includes(sel) ? `<option selected>${esc(sel)}</option>` : '');
async function vEquipa(main) {
  const grupos = porCategoria(state.membros);
  main.innerHTML = `
    <div class="toolbar"><h1 style="margin:0">Equipa</h1><span class="grow"></span>
      <a href="/api/exportar.xlsx?modulo=equipa"><button>⬇ Exportar Excel</button></a>
      <button id="lista">+ Lista de elementos</button><button class="primario" id="novo">+ Elemento</button></div>
    ${grupos.map((g) => `
      <h2 style="margin-top:20px">${esc(g.cat)} <span class="sub">(${g.membros.filter((m) => m.ativo).length} ativos)</span></h2>
      <table class="lista"><thead><tr><th style="width:90px">Ordem</th><th>Nome</th><th>LT</th><th>Iniciais</th><th>Contacto</th><th>Email</th><th>Estado</th><th></th></tr></thead>
      <tbody data-cat="${esc(g.cat)}">${g.membros.map((m, i) => `<tr class="${m.ativo ? '' : 'inativo'}" data-id="${m.id}">
        <td class="ordem"><button class="mini" data-mv="-1" ${i ? '' : 'disabled'}>↑</button><button class="mini" data-mv="1" ${i < g.membros.length - 1 ? '' : 'disabled'}>↓</button></td>
        <td>${esc(m.nome)}</td><td>${esc(m.lt)}</td><td>${esc(m.iniciais)}${m.distribui ? '' : ' <span class="sub">(fora da distribuição)</span>'}</td><td>${esc(m.contacto)}</td><td>${esc(m.email)}</td><td>${m.ativo ? 'Ativo' : 'Inativo'}</td>
        <td><button class="mini" data-ed>Editar</button></td></tr>`).join('')}</tbody></table>`).join('')
      || '<p class="card vazio">Sem elementos. Use “+ Lista de elementos” para inserir vários de uma vez.</p>'}
    <p class="info">A ordem dentro de cada categoria define a sequência por omissão na escala de prevenções.</p>`;
  $('#novo').onclick = () => abrirMembro({ ativo: 1, categoria: CATEGORIAS[1] });
  $('#lista').onclick = abrirListaMembros;
  main.onclick = async (e) => {
    const tr = e.target.closest('tr[data-id]'); if (!tr) return;
    const id = Number(tr.dataset.id), m = state.membros.find((x) => x.id === id);
    if (e.target.closest('[data-ed]')) return abrirMembro(m);
    const mv = e.target.closest('[data-mv]'); if (!mv) return;
    const g = grupos.find((x) => x.membros.includes(m)), i = g.membros.indexOf(m), j = i + Number(mv.dataset.mv);
    if (j < 0 || j >= g.membros.length) return;
    [g.membros[i], g.membros[j]] = [g.membros[j], g.membros[i]];
    const ordem = grupos.flatMap((x) => x.membros);
    await Promise.all(ordem.map((x, k) => (x.ordem === k + 1 ? null : api('/membros/' + x.id, { method: 'PUT', body: { ...x, ordem: k + 1 } }))));
    render();
  };
}
function abrirListaMembros() {
  abrirDialogo({
    titulo: 'Adicionar lista de elementos',
    html: `<div class="campo"><label>Categoria</label><select name="categoria">${optsCategoria(CATEGORIAS[1])}</select></div>
      <div class="campo"><label>Nomes (um por linha)</label><textarea name="nomes" style="min-height:200px" required placeholder="Ana Silva&#10;Bruno Costa&#10;…"></textarea></div>
      <p class="info">Nomes já existentes são ignorados.</p>`,
    okTxt: 'Adicionar',
    aoGravar: async (fd) => {
      const existentes = new Set(state.membros.map((m) => m.nome.toLowerCase()));
      const nomes = [...new Set(fd.nomes.split('\n').map((n) => n.trim()).filter(Boolean))].filter((n) => !existentes.has(n.toLowerCase()));
      for (const nome of nomes) await api('/membros', { method: 'POST', body: { nome, categoria: fd.categoria } });
      toast(`${nomes.length} elemento(s) adicionado(s).`);
    },
  });
}
function abrirMembro(m) {
  const novo = !m.id;
  abrirDialogo({
    titulo: novo ? 'Novo elemento' : 'Editar elemento',
    html: `<div class="campo"><label>Nome</label><input name="nome" value="${esc(m.nome)}" required autofocus></div>
      <div class="campo"><label>LT (n.º de polícia)</label><input name="lt" value="${esc(m.lt)}" placeholder="LT"></div>
      <div class="linha"><div class="campo"><label>Categoria</label><select name="categoria">${optsCategoria(m.categoria)}</select></div>
      <div class="campo"><label>Contacto</label><input name="contacto" value="${esc(m.contacto)}"></div></div>
      <div class="campo"><label>Email (para os convites)</label><input type="email" name="email" value="${esc(m.email)}" placeholder="nome@exemplo.pt"></div>
      <div class="campo"><label>Iniciais nos processos (como aparecem em “autores” na exportação, ex.: jlb)</label><input name="iniciais" value="${esc(m.iniciais)}" maxlength="10"></div>
      <label class="sub"><input type="checkbox" name="ativo" ${m.ativo ? 'checked' : ''}> Ativo (aparece nos formulários e escalas)</label><br>
      <label class="sub"><input type="checkbox" name="distribui" ${m.distribui ?? 1 ? 'checked' : ''}> Entra na distribuição de processos novos</label>`,
    apagar: novo ? null : async () => {
      try { await api('/membros/' + m.id, { method: 'DELETE' }); }
      catch (e) {
        if (e.status !== 409) throw e;
        if (!confirm(e.message + '\n\nApagar o elemento E todos os seus registos?')) throw new Error('Cancelado. Sugestão: desmarque “Ativo”.');
        await api('/membros/' + m.id + '?forcar=1', { method: 'DELETE' });
      }
      toast('Elemento apagado.');
    },
    aoGravar: async (fd) => {
      await api(novo ? '/membros' : '/membros/' + m.id, { method: novo ? 'POST' : 'PUT', body: { ...fd, ordem: m.ordem } });
      toast('Gravado.');
    },
  });
}

// ---------- Calendário (feriados e outros eventos) ----------
const TIPOS_CAL = { feriado: 'Feriado nacional', facultativo: 'Facultativo / tolerância', local: 'Feriado municipal / local', comemorativa: 'Data comemorativa' };
async function vCalendario(main) {
  const r = await api(`/calendario?ano=${state.ano}&so_ano=1`);
  const linhas = Object.values(r.dias).flat().sort((a, b) => a.data.localeCompare(b.data));
  main.innerHTML = `
    <div class="toolbar"><h1 style="margin:0">Calendário ${state.ano}</h1>
      <select id="f-ano">${[-1, 0, 1, 2].map((d) => { const a = Number(hoje().slice(0, 4)) + d; return `<option ${a === state.ano ? 'selected' : ''}>${a}</option>`; }).join('')}</select>
      <span class="grow"></span>
      <span class="sub">${r.ultima_sync ? 'Calendário PT (Google) atualizado em ' + new Date(r.ultima_sync).toLocaleString('pt-PT') : 'Ainda não sincronizado — a usar feriados calculados'}</span>
      <button id="sync">Atualizar calendário PT</button>
      <button class="primario" id="novo">+ Feriado / evento local</button></div>
    <table class="lista"><thead><tr><th>Data</th><th>Descrição</th><th>Tipo</th><th>Origem</th><th>Dia não útil</th><th></th></tr></thead>
    <tbody>${linhas.map((e) => `<tr class="${e.data < hoje() ? 'passado' : ''}" data-id="${e.id ?? ''}">
      <td>${dptc(e.data)}</td><td>${esc(e.nome)}</td><td>${TIPOS_CAL[e.tipo] || esc(e.tipo)}</td>
      <td class="sub">${{ google: 'Calendário PT', manual: 'Manual', calculado: 'Calculado' }[e.fonte]}</td>
      <td>${e.id ? `<input type="checkbox" data-nu ${e.nao_util ? 'checked' : ''}>` : (e.nao_util ? 'Sim' : 'Não')}</td>
      <td>${e.fonte === 'manual' ? '<button class="mini perigo" data-del>Apagar</button>' : ''}</td></tr>`).join('')
      || '<tr><td colspan="6" class="vazio">Sem entradas.</td></tr>'}</tbody></table>
    <p class="info">Os dias marcados como “não útil” não contam nas férias e aparecem sombreados no mapa. O Carnaval vem como facultativo (dia útil) — marque-o se houver tolerância de ponto.</p>`;
  $('#f-ano').onchange = (e) => { state.ano = Number(e.target.value); state.calAno = null; render(); };
  $('#sync').onclick = async (e) => {
    e.target.disabled = true; e.target.textContent = 'A atualizar…';
    try { const x = await api('/calendario/sincronizar', { method: 'POST' }); toast(`Calendário atualizado (${x.entradas} entradas).`); }
    catch (err) { alert(err.message); }
    state.calAno = null; render();
  };
  $('#novo').onclick = () => abrirDialogo({
    titulo: 'Novo feriado / evento',
    html: `<div class="linha"><div class="campo"><label>Data</label><input type="date" name="data" required></div>
      <div class="campo"><label>Tipo</label><select name="tipo">${Object.entries(TIPOS_CAL).map(([k, v]) => `<option value="${k}" ${k === 'local' ? 'selected' : ''}>${v}</option>`).join('')}</select></div></div>
      <div class="campo"><label>Descrição</label><input name="nome" required placeholder="ex.: Santo António (Lisboa), Tolerância de ponto"></div>
      <label class="sub"><input type="checkbox" name="nao_util" checked> Dia não útil</label>`,
    aoGravar: async (fd) => { await api('/calendario', { method: 'POST', body: fd }); state.calAno = null; toast('Gravado.'); },
  });
  main.querySelector('tbody').onchange = async (e) => {
    if (!e.target.matches('[data-nu]')) return;
    await api('/calendario/' + e.target.closest('tr').dataset.id, { method: 'PUT', body: { nao_util: e.target.checked } });
    state.calAno = null; toast('Atualizado.');
  };
  main.querySelector('tbody').onclick = async (e) => {
    if (!e.target.matches('[data-del]') || !confirm('Apagar esta entrada?')) return;
    await api('/calendario/' + e.target.closest('tr').dataset.id, { method: 'DELETE' });
    state.calAno = null; render();
  };
}

// ---------- Resumo ----------
async function vResumo(main) {
  const r = await api('/resumo?ano=' + state.ano);
  const tot = (k) => r.reduce((s, x) => s + x[k], 0);
  main.innerHTML = `
    <div class="toolbar"><h1 style="margin:0">Resumo anual</h1>
      <select id="f-ano">${[-2, -1, 0, 1].map((d) => { const a = Number(hoje().slice(0, 4)) + d; return `<option ${a === state.ano ? 'selected' : ''}>${a}</option>`; }).join('')}</select>
      <span class="grow"></span>
      <a href="/api/exportar.xlsx?modulo=resumo&ano=${state.ano}"><button>⬇ Resumo (Excel)</button></a>
      <a href="/api/exportar.xlsx?modulo=tudo&ano=${state.ano}" title="Um ficheiro Excel com uma folha por módulo (registos de ${state.ano})"><button class="primario">⬇ Exportar tudo (Excel)</button></a>
      <a href="/api/calendario.ics"><button>📅 Calendário completo (.ics)</button></a>
      <a href="/api/backup"><button>Cópia de segurança (JSON)</button></a></div>
    <table class="lista"><thead><tr><th>Elemento</th><th>Categoria</th><th class="num">Dias de férias (úteis)</th><th class="num">Semanas de prevenção</th><th class="num">Saídas em serviço</th><th class="num">Dias fora em serviço</th><th class="num">Buscas</th><th class="num">Reuniões</th></tr></thead>
    <tbody>${r.map((x) => `<tr class="${x.ativo ? '' : 'inativo'}"><td>${esc(x.nome)}</td><td>${esc(x.categoria)}</td><td class="num">${x.ferias_dias}</td><td class="num">${x.prevencoes}</td><td class="num">${x.saidas}</td><td class="num">${x.saidas_dias}</td><td class="num">${x.buscas}</td><td class="num">${x.reunioes}</td></tr>`).join('')}
    <tr><th>Total</th><th></th><th class="num">${tot('ferias_dias')}</th><th class="num">${tot('prevencoes')}</th><th class="num">${tot('saidas')}</th><th class="num">${tot('saidas_dias')}</th><th class="num">${tot('buscas')}</th><th class="num">${tot('reunioes')}</th></tr></tbody></table>
    <p class="info">Semanas de prevenção contadas pela segunda-feira de início dentro do ano.</p>
    <div id="copias"></div>`;
  $('#f-ano').onchange = (e) => { state.ano = Number(e.target.value); render(); };
  if (!ETID.movel) mostrarCopias();
}
async function mostrarCopias() {
  const el = $('#copias'); if (!el) return;
  const c = await api('/copias');
  const kb = (n) => `${Math.max(1, Math.round(n / 1024))} KB`;
  el.innerHTML = `
    <h2 style="margin-top:28px">Cópias de segurança automáticas</h2>
    <p class="info">Uma cópia por dia, ao arrancar a aplicação; guardam-se as últimas ${c.max}. Pasta: <code>${esc(c.pasta)}</code></p>
    <div class="toolbar"><span class="sub">${c.copias.length ? `${c.copias.length} cópia(s) · última: ${new Date(c.copias[0].criado).toLocaleString('pt-PT')}` : 'Ainda não há cópias.'}</span>
      <span class="grow"></span><button id="copia-agora">Fazer cópia agora</button></div>
    ${c.copias.length ? `<details><summary class="sub">Ver cópias</summary><ul>${c.copias.map((x) => `<li><code>${esc(x.ficheiro)}</code> <span class="sub">${kb(x.tamanho)}</span></li>`).join('')}</ul>
      <p class="info">Para repor uma cópia: feche a aplicação, substitua <code>data/etidgest.db</code> pelo ficheiro escolhido (apague também <code>etidgest.db-wal</code> e <code>etidgest.db-shm</code>) e volte a abrir.</p></details>` : ''}`;
  $('#copia-agora').onclick = async () => {
    try { const r = await api('/copias', { method: 'POST' }); toast('Cópia criada: ' + r.ficheiro); mostrarCopias(); } catch (e) { alert(e.message); }
  };
}

// ---------- Telemóvel (ativação no portátil) ----------
// sempre preto sobre branco, para ser legível pela câmara em qualquer tema
function qrSvg(texto, legenda) {
  const qr = qrcode(0, 'M');
  qr.addData(texto); qr.make();
  return `<figure class="qr">${qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true })}<figcaption class="info">${legenda}</figcaption></figure>`;
}
async function vTelemovel(main) {
  const t = await api('/movel');
  const recebido = t.recebido ? `Última receção do telemóvel: ${new Date(t.recebido.quando).toLocaleString('pt-PT')} — ${t.recebido.aplicadas} alteração(ões) aplicada(s)${t.recebido.por_resolver ? `, ${t.recebido.por_resolver} por resolver no telemóvel` : ''}.` : '';
  const marca = (k, txt) => `<label class="sub"><input type="checkbox" data-op="${k}" ${t[k] ? 'checked' : ''}> ${txt}</label><br>`;
  main.innerHTML = `
    <div class="toolbar"><h1 style="margin:0">Telemóvel</h1><span class="sub">consultar e registar no iPhone, mesmo sem rede</span><span class="grow"></span>
      <button id="t-ativo" class="${t.ativo ? '' : 'primario'}">${t.ativo ? 'Desativar acesso' : 'Ativar acesso do telemóvel'}</button></div>
    ${t.erro ? `<p class="erro">${esc(t.erro)}</p>` : ''}
    ${recebido ? `<p class="info">${recebido}</p>` : ''}
    <div class="card" style="margin-bottom:16px"><h3>iPhone por Dropbox</h3>
      ${t.dropbox.ligado ? `<p><button id="db-sync" class="primario">Sincronizar</button> <span class="info">${t.dropbox.enviado ? 'Último envio: ' + new Date(t.dropbox.enviado).toLocaleString('pt-PT') : 'Ainda não enviou.'}</span></p>
      <details><summary class="sub">Emparelhar o iPhone (só uma vez)</summary><p class="info">Na app do iPhone, toque em <b>Ler QR code</b>. Não mostre este código a ninguém: dá acesso aos ficheiros.</p><div class="qr-grande">${qrSvg(t.dropbox.emparelhar, 'Emparelhamento')}</div></details>`
      : `<div class="campo"><label>App key do Dropbox</label><input id="db-app" value="${esc(t.dropbox.app)}" autocomplete="off" spellcheck="false"></div>
      <p><button id="db-ligar" class="primario">1. Autorizar no Dropbox</button></p>
      <div class="campo"><label>2. Código que o Dropbox mostrar</label><input id="db-codigo" autocomplete="off" spellcheck="false"></div>
      <button id="db-concluir">3. Concluir</button>`}</div>
    <div class="card" style="margin-bottom:16px"><h3>O que é copiado para o telemóvel</h3>
      ${marca('processos', 'Processos e distribuição')}
      ${marca('nuipc', 'Números de processo (NUIPC / NAI)')}
      <p class="info">O texto livre (notas, observações, descrições) é sempre copiado: se tiver NUIPC escritos aí, vão também. Uma alteração aqui só chega ao telemóvel na sincronização seguinte.</p></div>
    ${t.dropbox.ligado ? '' : t.ativo ? `
    <div class="card"><h3>Preparar o iPhone (só uma vez)</h3>
      <p class="info">O iPhone e o portátil têm de estar na mesma rede, com o Equipa aberto.</p>
      <div class="qrs">${qrSvg(t.certificado, '1. Certificado')}${qrSvg(t.endereco, '4. Aplicação')}</div>
      <ol>
        <li>Aponte a Câmara do iPhone ao QR “1. Certificado” (ou abra no Safari <code>${esc(t.certificado)}</code>) e autorize o descarregamento do perfil (se o ficheiro for parar às Transferências, abra-o na aplicação Ficheiros).${t.ips[0] ? ` Se a página não abrir, experimente <code>${esc(t.certificado.replace(/\/\/[^:/]+/, '//' + t.ips[0]))}</code>: se assim abrir, o problema é o nome na rede (avahi / porta 5353); se não abrir, é a firewall.` : ''}</li>
        <li>Definições → <b>Perfil descarregado</b> → Instalar.</li>
        <li>Definições → Geral → Informações → <b>Definições de confiança de certificados</b> → ative “Equipa”.</li>
        <li>Com a Câmara, leia o QR “4. Aplicação” (ou abra no Safari <code>${esc(t.endereco)}</code>) → botão Partilhar → <b>Adicionar ao ecrã principal</b>.</li>
        <li>Abra o Equipa <b>pelo ícone do ecrã principal</b>, toque em <b>Ler QR code</b>, aponte ao código abaixo e escolha um PIN.</li>
      </ol>
      <p class="info">Impressão digital SHA-256 do certificado (compare no iPhone, nos detalhes do perfil):<br><code style="word-break:break-all">${esc(t.impressao)}</code></p>
      <p class="info">Endereço deste portátil na rede: ${t.ips.map(esc).join(', ') || 'sem rede'}.</p></div>
    <div class="card" style="margin-top:16px"><h3>Código de emparelhamento</h3>
      <p class="info">Leia este QR <b>dentro da app</b> no iPhone, no botão “Ler QR code” (passo 5), e não com a Câmara.</p>
      ${qrSvg('ETIDGEST:' + t.codigo, 'Código de emparelhamento')}
      <p class="codigo">${esc(t.codigo)}</p>
      <button id="t-novo">Gerar novo código</button> <span class="info">(o telemóvel pede o novo código na próxima sincronização)</span></div>` : '<p class="info">Enquanto estiver desativado, o Equipa só é acessível neste portátil.</p>'}`;
  const dbx = (body) => api('/movel/dropbox', { method: 'POST', body });
  if (t.dropbox.ligado) {
    $('#db-sync', main).onclick = async (e) => {
      const botao = e.target; botao.disabled = true; botao.textContent = 'A sincronizar…';
      try {
        const r = await dbx({ sincronizar: true });
        toast(`Enviado para o Dropbox. ${r.aplicadas} alteração(ões) do telemóvel aplicada(s)${r.por_resolver ? `, ${r.por_resolver} por resolver no telemóvel` : ''}.`);
      } catch (err) { alert(err.message); }
      render();
    };
  } else {
    $('#db-ligar', main).onclick = async () => {
      // a janela abre já no clique, senão o navegador bloqueia-a
      const janela = window.open('about:blank');
      try { const { url } = await dbx({ app_key: $('#db-app', main).value }); if (janela) janela.location = url; else location.href = url; }
      catch (e) { janela?.close(); alert(e.message); }
    };
    $('#db-concluir', main).onclick = async () => {
      const codigo = $('#db-codigo', main).value.trim();
      if (!codigo) return alert('Cole o código que o Dropbox mostrou.');
      try { await dbx({ codigo }); toast('Dropbox ligado.'); render(); } catch (e) { alert(e.message); }
    };
  }
  const gravar = async (body) => { try { await api('/movel', { method: 'PUT', body }); } catch (e) { alert(e.message); } setTimeout(render, 300); };
  $('#t-ativo', main).onclick = () => gravar({ ativo: !t.ativo });
  if ($('#t-novo', main)) $('#t-novo', main).onclick = () => { if (confirm('Gerar um novo código?')) gravar({ novo_codigo: true }); };
  main.querySelectorAll('[data-op]').forEach((c) => (c.onchange = () => gravar({ [c.dataset.op]: c.checked })));
}

// ---------- tema ----------
const selTema = $('#tema');
selTema.value = document.documentElement.dataset.tema;
selTema.onchange = () => { document.documentElement.dataset.tema = selTema.value; localStorage.setItem('etid-tema', selTema.value); };

// ---------- arranque ----------
const h0 = location.hash.slice(1);
if (h0 && [...document.querySelectorAll('#nav button')].some((b) => b.dataset.view === h0)) state.view = h0;
const arrancar = () => { render(); verificarLembretes(); };
if (ETID.movel) ETID.iniciar(arrancar); else arrancar();
setInterval(() => { if (!ETID.movel || ETID.dados()) verificarLembretes(); }, 30e3);
