// Mensalidade 2027 gerada pela rematrícula confirmada (taxa paga e pendência de 2026 liberada).
// Para cada rematrícula:
//   1. mensalidade recorrente no Pix mensal, a partir de fevereiro, pelo valor do plano escolhido (reenroll_offers.fee_cents);
//   2. cobrança de janeiro = plano − taxa de rematrícula (contrato, item 2.2), própria no Asaas ("jan:<rematrícula>").
//      Fica fora da assinatura do Asaas, então não some se a família trocar a forma de pagamento ou comprar pacote.
//      No banco, ela fica ligada à mensalidade, com base = plano − taxa: o mesmo motor (revalidatePayment, billing-reprice)
//      aplica o desconto de pontualidade, a multa e os juros, e gera o Pix com o valor do dia.
// Banco e Asaas entram por `store` e `provider` (a função billing-reenroll liga os reais; os testes, os falsos).
import { calculateQuote, validatePolicy } from './billing-rules.mjs';
import { firstDue, monthDueDay } from './billing-due.mjs';

// Taxa de rematrícula 2027 (contrato 2027, item 2.2; private.reenroll_fee_cents na migração 069)
export const REENROLL_FEE_CENTS = 4000;
const DAY = 86400000;
const addDays = (date, n) => new Date(Date.parse(`${date}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const digits = v => String(v || '').replace(/\D/g, '');
const money = c => `R$ ${(c / 100).toFixed(2).replace('.', ',')}`;

// Vencimento de janeiro: dia padrão de janeiro da temporada (ou a exceção do mês, ex.: 18/01/2027); se a confirmação chegar
// depois dele, 3 dias a partir de hoje
export function januaryDue(season, dueDay, today) {
  const due = `${season}-01-${String(monthDueDay(`${season}-01`, dueDay)).padStart(2, '0')}`;
  return due > today ? due : addDays(today, 3);
}

// Quem paga: o responsável, quando há (menor de idade); senão, o próprio atleta
export function payerOf(a) {
  const minor = !!String(a.parent_name || '').trim();
  return minor
    ? { name: String(a.parent_name).trim(), doc: digits(a.parent_cpf), email: a.parent_email || null, phone: digits(a.parent_phone) || null }
    : { name: String(a.full_name || '').trim(), doc: digits(a.cpf), email: a.email || null, phone: digits(a.phone) || null };
}

class DataError extends Error {}

export async function createSeasonBilling({ store, provider, reenrollmentId, today, env, feeCents = REENROLL_FEE_CENTS }) {
  const row = await store.claim(reenrollmentId);
  if (!row) return { status: 'skipped' };
  // Valor já pago no formulário (095): taxa de R$ 40,00, ou a primeira mensalidade inteira na matrícula do zero (janeiro não sai de novo)
  if (Number.isInteger(row.fee_due_cents) && row.fee_due_cents > 0) feeCents = row.fee_due_cents;
  const paidLabel = row.is_new ? 'primeira mensalidade paga na matrícula' : 'taxa de rematrícula';
  let sub = null, asaasSub = null;
  try {
    const ctx = await store.context(row);
    const { athlete, offer } = ctx;
    if (!athlete || athlete.is_active === false) throw new DataError('Atleta inativo ou não encontrado.');
    if (!offer || !(offer.fee_cents >= 500)) throw new DataError('A rematrícula não tem um plano válido escolhido.');
    if (ctx.openSubscription) throw new DataError('O atleta já tem uma mensalidade ativa ou aguardando: confira e ajuste manualmente.');
    if (ctx.heldPackage) throw new DataError('O atleta tem um pacote em andamento: confira manualmente.');
    const payer = payerOf(athlete);
    if (!payer.name || payer.doc.length !== 11) throw new DataError('CPF de quem paga ausente ou inválido no cadastro.');
    const policy = validatePolicy(ctx.policy.policy);
    const season = Number(row.season), dueDay = ctx.dueDay;
    // Recorrência a partir de fevereiro. Matrícula do zero (107): a primeira mensalidade (proporcional) é a do mês da entrada,
    // que pode ser depois de janeiro se a equipe começar mais tarde; a recorrência integral começa no mês seguinte a ela.
    const joined = row.is_new && /^\d{4}-\d{2}-\d{2}/.test(String(athlete.joined_at || '')) && String(athlete.joined_at).slice(0, 4) === String(season) ? String(athlete.joined_at) : null;
    const after = joined ? new Date(Date.UTC(season, Number(joined.slice(5, 7)), 1)).toISOString().slice(0, 10) : null;
    const notBefore = after && after > `${season}-02-01` ? after : `${season}-02-01`;
    const recurring = calculateQuote(offer.fee_cents, 'PIX', policy, 0);
    const description = `Mensalidade Apollo · ${athlete.full_name} · ${ctx.teamName}`.slice(0, 200);

    const customer = await store.ensureCustomer(payer, athlete.id);
    sub = await store.insertSubscription({ env, athlete_id: athlete.id, customer_id: customer.id, method: 'PIX', value_cents: recurring.principalCents,
      base_cents: offer.fee_cents, package_name: ctx.label, policy_version: ctx.policy.version, policy_snapshot: policy, due_day: dueDay,
      not_before: notBefore, description, payer_check: 'match', status: 'pending', reenrollment_id: row.id });

    // 1) Recorrência a partir de fevereiro
    const nextDueDate = firstDue({ dueDay, notBefore, now: new Date(`${today}T15:00:00Z`) });
    asaasSub = await provider.post('/subscriptions', { customer: customer.asaas_id, billingType: 'PIX', value: recurring.principalCents / 100, nextDueDate,
      cycle: 'MONTHLY', description, externalReference: sub.id,
      fine: { value: 0, type: 'PERCENTAGE' }, interest: { value: 0, type: 'PERCENTAGE' }, discount: { value: 0, type: 'PERCENTAGE' } });
    await store.activateSubscription(sub.id, asaasSub.id);

    // 2) Janeiro com o abatimento da taxa. Matrícula do zero (107): a primeira mensalidade paga na matrícula já é a de janeiro,
    // proporcional aos treinos do mês; janeiro não é cobrado de novo.
    const januaryBase = row.is_new ? 0 : offer.fee_cents - feeCents;
    let january = null;
    if (januaryBase >= 500) {
      const q = calculateQuote(januaryBase, 'PIX', policy, 0), due = januaryDue(season, dueDay, today);
      const pay = await provider.post('/payments', { customer: customer.asaas_id, billingType: 'PIX', value: q.totalCents / 100, dueDate: due,
        description: `Mensalidade de janeiro/${season} · ${athlete.full_name} · ${money(offer.fee_cents)} − ${paidLabel} ${money(feeCents)}`.slice(0, 500),
        externalReference: `jan:${row.id}`, fine: { value: 0, type: 'PERCENTAGE' }, interest: { value: 0, type: 'PERCENTAGE' }, discount: { value: 0, type: 'PERCENTAGE' } });
      await store.saveJanuary({ env, asaas_payment_id: pay.id, subscription_id: sub.id, athlete_id: athlete.id, value_cents: Math.round(Number(pay.value) * 100),
        billing_type: pay.billingType, status: pay.status, due_date: pay.dueDate, invoice_url: pay.invoiceUrl || null }, {
        kind: 'mensalidade', reference_month: `${season}-01-01`, base_cents: q.baseCents, method_adjustment_cents: q.methodAdjustmentCents, principal_cents: q.principalCents,
        fine_cents: 0, interest_cents: 0, policy_snapshot: policy, package_name: ctx.label, quote_state: 'current', quote_date: today,
        description: `Janeiro/${season}: ${money(offer.fee_cents)} − ${paidLabel} ${money(feeCents)}` });
      january = { id: pay.id, due, cents: q.totalCents };
    }
    await store.finish(row.id, 'criada', null, sub.id);
    await store.audit({ action: 'create', athlete_id: athlete.id, subscription_id: sub.id, value_cents: offer.fee_cents,
      detail: { source: 'rematricula', reenrollment: row.id, nextDueDate, january } });
    return { status: 'criada', subscriptionId: sub.id, nextDueDate, january };
  } catch (e) {
    const message = String(e?.message || e).slice(0, 300);
    if (e instanceof DataError || !sub) {
      // Nada foi criado no Asaas: a administração corrige o cadastro e manda tentar de novo
      if (sub) await store.discardSubscription(sub.id).catch(() => {});
      await store.finish(row.id, 'erro', message, null);
      return { status: 'erro', error: message };
    }
    // O Asaas pode ter aceitado algo: não tenta de novo sozinho (evita assinatura ou janeiro em dobro)
    await store.uncertain(sub.id, message).catch(() => {});
    await store.finish(row.id, 'incerto', asaasSub ? `Mensalidade criada no Asaas, mas ${message}` : message, sub.id);
    return { status: 'incerto', error: message };
  }
}
