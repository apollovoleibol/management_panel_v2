// Primeira mensalidade proporcional da matrícula (decisões de 01/12/2026 e 10/12/2026).
//
//   valor = mensalidade × treinos que o atleta fará no mês ÷ (treinos da grade no mês − treinos cancelados)
//
// A base (o divisor) é o mês completo da grade: a mensalidade vale por um mês inteiro de treinos.
// "Que o atleta fará" são os treinos do mês a partir da data de início (inclusive), não cancelados e dentro do ciclo da equipe.
// Treinos fora do ciclo (antes do primeiro treino ou depois do último, o recesso entre ciclos) não acontecem: não entram no que
// o atleta paga, mas continuam na base. Ex.: ciclo que começa em 16/01, equipe de sábado: janeiro tem 5 sábados e o atleta faz 3,
// então paga 3/5 da mensalidade, nunca janeiro inteiro (correção de 10/12/2026; antes o recesso saía também da base).
// Arredonda ao centavo mais próximo (metade para cima). Quem começa no primeiro treino de um mês completo paga a mensalidade inteira.
// Só datas "AAAA-MM-DD" e dias da semana (0 = domingo): sem fuso horário, igual no navegador e no servidor.

const pad = n => String(n).padStart(2, '0');
const key = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const parts = iso => { const [y, m, d] = String(iso).split('-').map(Number); return { y, m, d }; };
const weekday = iso => { const { y, m, d } = parts(iso); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const isoOk = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const nextMonth = (y, m) => (m === 12 ? [y + 1, 1] : [y, m + 1]);

// O dia está dentro do período de treinos do ciclo do seu ano? Sem ciclo cadastrado ou sem data, não há limite.
// seasons: [{ year, trainings_from, trainings_until }] (datas ISO ou null).
export function inSeason(date, seasons = []) {
  const s = (seasons || []).find(x => Number(x.year) === Number(String(date).slice(0, 4)));
  if (!s) return true;
  if (s.trainings_from && date < String(s.trainings_from).slice(0, 10)) return false;
  if (s.trainings_until && date > String(s.trainings_until).slice(0, 10)) return false;
  return true;
}

// Normaliza a grade: [{day, start, end}] ou {dia: {start, end}}.
function slots(schedule) {
  const raw = Array.isArray(schedule) ? schedule : Object.entries(schedule || {}).map(([day, t]) => ({ day: Number(day), ...t }));
  return raw.filter(s => Number.isInteger(Number(s.day)) && Number(s.day) >= 0 && Number(s.day) <= 6)
    .map(s => ({ day: Number(s.day), start: s.start || '', end: s.end || '' }));
}

// Treinos previstos de um mês (antes dos cancelamentos), em ordem. Dias fora do período de treinos do ciclo ficam de fora.
export function plannedSessions(schedule, year, month, seasons = []) {
  const grid = slots(schedule), out = [];
  for (let d = 1; d <= daysIn(year, month); d++) {
    const date = key(year, month, d), wd = weekday(date);
    if (!inSeason(date, seasons)) continue;
    for (const s of grid.filter(x => x.day === wd)) out.push({ date, start: s.start, end: s.end });
  }
  return out;
}

// Treinos que de fato acontecem no mês: previstos menos cancelados (lista de datas "AAAA-MM-DD").
export function monthSessions(schedule, year, month, cancelled = [], seasons = []) {
  const off = new Set(cancelled);
  return plannedSessions(schedule, year, month, seasons).filter(s => !off.has(s.date));
}

// Cotação para um início em `startDate` (precisa ser um dia de treino do ciclo, não cancelado).
export function quoteEnrollment({ monthlyCents, schedule, cancelled = [], seasons = [], startDate }) {
  if (!Number.isInteger(monthlyCents) || monthlyCents <= 0) throw new Error('Mensalidade inválida.');
  if (!isoOk(startDate)) throw new Error('Data de início inválida.');
  const { y, m } = parts(startDate);
  const planned = plannedSessions(schedule, y, m);              // a grade do mês completo
  const held = monthSessions(schedule, y, m, cancelled);        // a base: o mês completo menos os cancelados
  const inCycle = monthSessions(schedule, y, m, cancelled, seasons); // os que de fato acontecem (fora do recesso)
  if (!inCycle.length) throw new Error('A equipe não tem treinos neste mês.');
  if (!inCycle.some(s => s.date === startDate)) throw new Error('A data de início precisa ser um dia de treino.');
  const remaining = inCycle.filter(s => s.date >= startDate);
  const cents = Math.round(monthlyCents * remaining.length / held.length);
  return {
    startDate, month: `${y}-${pad(m)}`, monthlyCents, planned: planned.length, cancelled: planned.length - held.length,
    held: held.length, recess: held.length - inCycle.length, remaining: remaining.length, cents, full: remaining.length === held.length,
    sessions: remaining.map(s => s.date)
  };
}

// Datas que a família pode escolher para começar: os próximos `count` treinos a partir de `fromDate`
// (data da aprovação/matrícula) mais o primeiro treino do mês seguinte, sem repetir.
// A primeira opção é a mais próxima (`soonest`); as outras dão tempo de a família se organizar.
export function startOptions({ monthlyCents, schedule, cancelled = [], seasons = [], fromDate, count = 3 }) {
  if (!isoOk(fromDate)) throw new Error('Data inválida.');
  const dates = [];
  let [y, m] = [parts(fromDate).y, parts(fromDate).m];
  for (let i = 0; i < 3 && dates.length < count; i++, [y, m] = nextMonth(y, m)) {
    for (const s of monthSessions(schedule, y, m, cancelled, seasons)) if (s.date >= fromDate && dates.length < count) dates.push(s.date);
  }
  const [ny, nm] = nextMonth(parts(fromDate).y, parts(fromDate).m);
  const first = monthSessions(schedule, ny, nm, cancelled, seasons)[0];
  if (first && !dates.includes(first.date)) dates.push(first.date);
  return dates.map((date, i) => ({ ...quoteEnrollment({ monthlyCents, schedule, cancelled, seasons, startDate: date }), soonest: i === 0 }));
}

const BRL = c => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(c / 100);
const BR_DATE = iso => { const { y, m, d } = parts(iso); return `${pad(d)}/${pad(m)}/${y}`; };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const MONTH_NAMES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

// Descrição da primeira cobrança de quem acabou de se matricular (chat ou matrícula do zero), em qualquer mês.
// Deixa claro no extrato e nos relatórios que o valor é "quebrado" de propósito: só os treinos previstos na grade do mês,
// sem os cancelados, a partir da entrada. Da mensalidade seguinte em diante o valor é integral.
export function firstChargeDescription({ name, startDate, remaining, held, full }) {
  const iso = String(startDate || ''), mes = `${MONTH_NAMES[Number(iso.slice(5, 7)) - 1] || ''}/${iso.slice(0, 4)}`;
  const quem = String(name || '').trim() || 'atleta';
  if (full || !(held > 0) || remaining >= held)
    return `1ª mensalidade de atleta RECÉM-MATRICULADO(A) · ${quem} · ${mes}: entrada no 1º treino do mês, valor integral.`.slice(0, 500);
  const dia = `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  return (`1ª mensalidade PROPORCIONAL de atleta RECÉM-MATRICULADO(A) · ${quem} · ${mes}: cobra só os treinos a partir da entrada em ${dia} `
    + `(${remaining} de ${held} treinos previstos na grade do mês, sem os cancelados). Valor quebrado de propósito; as mensalidades seguintes são integrais.`).slice(0, 500);
}
const monthName = ym => MONTH_NAMES[Number(String(ym).slice(5, 7)) - 1] || '';

// Texto que o atleta lê antes de pagar. Sempre mostra a conta inteira.
export function explainProration(q) {
  const mes = monthName(q.month);
  const lines = [
    `A mensalidade é ${BRL(q.monthlyCents)} e, em ${mes}, a grade da equipe tem ${plural(q.held, 'treino', 'treinos')}${q.cancelled ? ` (${q.planned} previstos, ${plural(q.cancelled, 'cancelado', 'cancelados')})` : ''}.`
  ];
  if (q.recess) lines.push(`${q.recess === 1 ? '1 desses treinos fica' : `${q.recess} desses treinos ficam`} no recesso entre os ciclos e não ${q.recess === 1 ? 'é cobrado' : 'são cobrados'}.`);
  if (q.full) lines.push(`Você começa no primeiro treino do mês, então paga a mensalidade inteira: ${BRL(q.cents)}.`);
  else lines.push(`Você começa em ${BR_DATE(q.startDate)} e fará ${plural(q.remaining, 'treino', 'treinos')} em ${mes}.`,
    // A conta não quebra no meio (espaços fixos): o resultado nunca fica sozinho na última linha
    `Você paga só esses treinos: ${[BRL(q.monthlyCents), '×', q.remaining, '÷', q.held, '=', BRL(q.cents)].join(' ')}.`);
  lines.push('A partir do mês seguinte, vale a mensalidade inteira.');
  return lines;
}
