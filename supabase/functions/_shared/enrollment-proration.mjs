// Primeira mensalidade proporcional da matrícula (decisão de 01/12/2026).
//
//   valor = mensalidade × treinos restantes no mês ÷ (treinos previstos no mês − treinos cancelados)
//
// "Restantes" são os treinos do mês a partir da data de início escolhida (inclusive) que não foram cancelados.
// Treinos fora do período de treinos do ciclo (antes de seasons.trainings_from ou depois de seasons.trainings_until, o recesso)
// não existem: não entram nem nos previstos nem nos restantes (correção de 09/12/2026).
// Arredonda ao centavo mais próximo (metade para cima). Quem começa no primeiro treino do mês paga a mensalidade inteira.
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

// Cotação para um início em `startDate` (precisa ser um dia de treino não cancelado).
export function quoteEnrollment({ monthlyCents, schedule, cancelled = [], seasons = [], startDate }) {
  if (!Number.isInteger(monthlyCents) || monthlyCents <= 0) throw new Error('Mensalidade inválida.');
  if (!isoOk(startDate)) throw new Error('Data de início inválida.');
  const { y, m } = parts(startDate);
  const planned = plannedSessions(schedule, y, m, seasons);
  const held = monthSessions(schedule, y, m, cancelled, seasons);
  if (!held.length) throw new Error('A equipe não tem treinos neste mês.');
  const remaining = held.filter(s => s.date >= startDate);
  if (!held.some(s => s.date === startDate)) throw new Error('A data de início precisa ser um dia de treino.');
  const cents = Math.round(monthlyCents * remaining.length / held.length);
  return {
    startDate, month: `${y}-${pad(m)}`, monthlyCents, planned: planned.length, cancelled: planned.length - held.length,
    held: held.length, remaining: remaining.length, cents, full: remaining.length === held.length,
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

// Texto que o atleta lê antes de pagar. Sempre mostra a conta inteira.
export function explainProration(q) {
  const lines = [
    `A mensalidade é ${BRL(q.monthlyCents)} e, neste mês, a equipe terá ${plural(q.held, 'treino', 'treinos')}${q.cancelled ? ` (${q.planned} previstos, ${plural(q.cancelled, 'cancelado', 'cancelados')})` : ''}.`
  ];
  if (q.full) lines.push(`Você começa no primeiro treino do mês, então paga a mensalidade inteira: ${BRL(q.cents)}.`);
  else lines.push(`Você começa em ${BR_DATE(q.startDate)} e fará ${plural(q.remaining, 'treino', 'treinos')} neste mês.`,
    `Você paga só o que resta: ${BRL(q.monthlyCents)} × ${q.remaining} ÷ ${q.held} = ${BRL(q.cents)}.`);
  lines.push('A partir do mês seguinte, vale a mensalidade inteira.');
  return lines;
}
