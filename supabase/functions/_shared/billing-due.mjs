// Primeiro vencimento de uma assinatura mensal.
// É a próxima ocorrência do dia escolhido, estritamente depois de hoje (no fuso de Brasília), e nunca antes de `notBefore`.
// `notBefore` existe para a matrícula: o mês de entrada já foi pago pela primeira mensalidade proporcional,
// então a assinatura só pode começar no mês seguinte, mesmo que a família escolha a forma de pagamento no meio do mês.
const BRT_OFFSET_MS = 3 * 3600e3;
const iso = d => d.toISOString().slice(0, 10);

export function todayBrt(now = new Date()) { return iso(new Date(now.getTime() - BRT_OFFSET_MS)); }

export function firstDue({ dueDay, notBefore = null, now = new Date() }) {
  if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28) throw new Error('Dia de vencimento inválido.');
  if (notBefore !== null && !/^\d{4}-\d{2}-\d{2}$/.test(String(notBefore))) throw new Error('Data mínima inválida.');
  const today = todayBrt(now), y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)) - 1;
  for (let i = 0; i < 40; i++) {
    const candidate = iso(new Date(Date.UTC(y, m + i, dueDay)));
    if (candidate > today && (!notBefore || candidate >= notBefore)) return candidate;
  }
  throw new Error('Não foi possível calcular o vencimento.');
}

// Mensalidade criada na virada do ano (dezembro, ou o recesso depois do fim dos treinos do ano: seasons.trainings_until) é do
// ciclo seguinte: a primeira cobrança só pode cair a partir de 1º de janeiro. Mesma regra de private.billing_enroll_season (073).
// Fora disso, null (comportamento de sempre).
export function seasonNotBefore({ now = new Date(), trainingsUntil = null } = {}) {
  const today = todayBrt(now), y = Number(today.slice(0, 4));
  return today.slice(5, 7) === '12' || (trainingsUntil && today > String(trainingsUntil).slice(0, 10)) ? `${y + 1}-01-01` : null;
}

// Exceções de vencimento por mês, decididas pela administração. Janeiro/2027: os treinos só voltam em 16/01,
// então a mensalidade de janeiro vence excepcionalmente no dia 18 (decisão de 20/12/2026). Nos demais meses, o dia normal.
export const SPECIAL_DUE_DAYS = { '2027-01': 18 };
export function monthDueDay(month, dueDay) { return SPECIAL_DUE_DAYS[String(month).slice(0, 7)] || dueDay; }

// Primeiro dia do mês seguinte ao de uma data "AAAA-MM-DD".
export function firstOfNextMonth(date) {
  const y = Number(String(date).slice(0, 4)), m = Number(String(date).slice(5, 7));
  return iso(new Date(Date.UTC(y, m, 1)));
}
