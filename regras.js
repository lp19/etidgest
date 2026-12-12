// Regras partilhadas entre o portátil (server.js) e o telemóvel (offline.js): têm de se comportar da mesma forma.
'use strict';
const REGRAS = (() => {
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const fmt = (d) => d.toISOString().slice(0, 10);
  const addDays = (s, n) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return fmt(d); };
  const validDate = (s) => typeof s === 'string' && ISO.test(s) && fmt(parse(s)) === s;
  const TIPOS = ['ferias', 'saida', 'busca', 'prevencao', 'reuniao'];

  // devolve a mensagem de erro (ou null); completa b.fim
  function validarEvento(b) {
    if (!TIPOS.includes(b.tipo)) return 'Tipo inválido.';
    if (!validDate(b.inicio)) return 'Data de início inválida.';
    if (b.tipo === 'prevencao') {
      if (parse(b.inicio).getUTCDay() !== 1) return 'A prevenção tem de começar a uma segunda-feira.';
      b.fim = addDays(b.inicio, 7);
    } else if (!b.fim) b.fim = b.inicio;
    if (!validDate(b.fim)) return 'Data de fim inválida.';
    if (b.fim < b.inicio) return 'A data de fim é anterior à de início.';
    if (!Array.isArray(b.membros) || b.membros.length === 0) return 'Selecione pelo menos um elemento.';
    if (b.tipo === 'ferias' && b.membros.length !== 1) return 'Um registo de férias corresponde a um único elemento.';
    return null;
  }
  // Quando colidem dois registos do mesmo elemento com datas sobrepostas:
  //  • férias colidem com tudo; com a prevenção conta também a segunda da passagem de turno (de férias não se passa o turno);
  //  • prevenção colide com saídas e buscas, mas não com reuniões;
  //  • saídas, buscas e reuniões colidem entre si se os horários se cruzarem (sem horas definidas = dia inteiro).
  const fimEfetivo = (e) => (e.tipo === 'prevencao' ? addDays(e.fim, -1) : e.fim);
  function horasSobrepoem(a, b) {
    const ai = a.hora_inicio || '00:00', af = a.hora_fim || '23:59', bi = b.hora_inicio || '00:00', bf = b.hora_fim || '23:59';
    return ai < bf && bi < af;
  }
  function colidem(a, b) {
    const tipos = [a.tipo, b.tipo];
    const fimDe = (e) => (tipos.includes('ferias') ? e.fim : fimEfetivo(e));
    if (a.inicio > fimDe(b) || b.inicio > fimDe(a)) return false;
    if (tipos.includes('ferias')) return true;
    if (tipos.includes('prevencao')) return !tipos.includes('reuniao');
    return horasSobrepoem(a, b);
  }
  const NOMES_TIPO = { ferias: 'Férias', saida: 'Saída em serviço', busca: 'Buscas', prevencao: 'Prevenção', reuniao: 'Reunião' };
  const mensagemConflito = (nome, c) => `${nome}: ${c.tipo === 'prevencao' ? 'está de PREVENÇÃO' : NOMES_TIPO[c.tipo]} ${c.inicio === c.fim ? 'em ' + c.inicio : `de ${c.inicio} a ${c.fim}`}${c.hora_inicio ? ` (${c.hora_inicio}${c.hora_fim ? '–' + c.hora_fim : ''})` : ''}`;

  // k-ésima ocorrência a partir de inicio (meses/anos ajustados ao último dia quando o dia não existe, ex.: 31 → 30/28)
  function ocorrencia(inicio, rep, k) {
    if (rep === 'diaria') return addDays(inicio, k);
    if (rep === 'semanal') return addDays(inicio, 7 * k);
    const [y, m, d] = inicio.split('-').map(Number);
    const meses = rep === 'anual' ? 12 * k : k;
    const ny = y + Math.floor((m - 1 + meses) / 12), nm = (m - 1 + meses) % 12;
    const ultimo = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
    return fmt(new Date(Date.UTC(ny, nm, Math.min(d, ultimo))));
  }
  // próxima ocorrência depois de l.data e não anterior a h (as ocorrências falhadas são saltadas)
  function proximaOcorrencia(l, h) {
    for (let k = 1; k < 100000; k++) { const o = ocorrencia(l.inicio, l.repeticao, k); if (o > l.data && o >= h) return o; }
    return null;
  }
  return { parse, fmt, addDays, validDate, validarEvento, fimEfetivo, colidem, mensagemConflito, ocorrencia, proximaOcorrencia };
})();
if (typeof module !== 'undefined') module.exports = REGRAS;
