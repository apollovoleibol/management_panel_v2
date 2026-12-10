// Taxa de rematrícula por Pix do Asaas. Regra pura e testável: a função reenroll-pay só traz CORS, banco e Asaas.
// A família se identifica pela sessão da rematrícula (token). A cobrança é única por atleta: enquanto houver Pix válido ele é reaproveitado,
// e o pagamento é conferido no Asaas (consulta direta) antes de dar a taxa como paga. Nada financeiro de outro atleta é devolvido.
import { UserError } from './billing-guard.mjs';
import { firstChargeDescription } from './enrollment-proration.mjs';

const PAID = new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH']);
const digits = v => String(v ?? '').replace(/\D/g, '');
const uuid = v => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(v || ''));
function cpfOk(value) {
  const d = digits(value);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const check = n => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return check(9) === Number(d[9]) && check(10) === Number(d[10]);
}
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

const view = (ctx, extra = {}) => ({
  state: 'none', paid: ctx.fee_status === 'aprovado', confirmed: !!ctx.confirmed, debt_status: ctx.debt_status || 'pendente', debt_note: ctx.debt_note || null,
  fee_cents: ctx.fee_cents, is_new: !!ctx.is_new, new_quote: ctx.new_quote || null, athlete_name: ctx.athlete_name || null, ...extra
});

async function pixOf(asaas, id) {
  const q = await asaas(`/payments/${encodeURIComponent(id)}/pixQrCode`).catch(() => null);
  return q ? { payload: q.payload, encodedImage: q.encodedImage, expirationDate: q.expirationDate } : null;
}

export async function handleReenrollPay({ store, asaas, input, today }) {
  const action = String(input?.action || '');
  if (!['state', 'create'].includes(action)) throw new UserError('Ação desconhecida.');
  if (!input.token || !uuid(input.athleteId)) throw new UserError('Sua sessão expirou. Identifique-se novamente para continuar.');
  const ctx = await store.context(String(input.token), input.athleteId);
  if (ctx.fee_status === 'aprovado') return view(ctx, { state: 'paid' });

  // Pagamento já criado: confere no Asaas se foi pago ou se ainda vale
  let usable = null;
  if (ctx.asaas_payment_id) {
    const p = await asaas(`/payments/${encodeURIComponent(ctx.asaas_payment_id)}`);
    if (PAID.has(String(p?.status))) {
      const done = await store.markPaid(input.athleteId, ctx.asaas_payment_id, Math.round(Number(p.value) * 100));
      return view({ ...ctx, fee_status: 'aprovado', confirmed: done?.confirmed }, { state: 'paid' });
    }
    // Pix com valor diferente do devido (ex.: a turma ou as datas do ciclo mudaram) não é reaproveitado: sai um novo
    if (String(p?.status) === 'PENDING' && String(p.dueDate || '') >= today && Math.round(Number(p.value) * 100) === ctx.fee_cents) usable = p;
  }
  if (usable) return view(ctx, { state: 'pending', paymentId: usable.id, invoiceUrl: usable.invoiceUrl || null, pix: await pixOf(asaas, usable.id) });
  if (action === 'state') return view(ctx);

  // Nova cobrança Pix
  if (!ctx.ready) throw new UserError('Conclua as etapas anteriores (cadastro, turma e contrato) antes de pagar a taxa.');
  const payer = { name: String(ctx.payer?.name || '').trim(), doc: digits(ctx.payer?.cpf), email: String(ctx.payer?.email || '').trim(), phone: digits(ctx.payer?.phone) };
  if (!payer.name || !cpfOk(payer.doc)) throw new UserError('Confira o nome e o CPF de quem contrata (etapa do contrato): são usados na cobrança.');
  const customer = await store.customer(payer);
  const payment = await asaas('/payments', 'POST', {
    customer: customer.asaas_id, billingType: 'PIX', value: ctx.fee_cents / 100, dueDate: addDays(today, 2),
    description: ctx.is_new ? firstChargeDescription({ name: ctx.athlete_name, startDate: ctx.new_quote?.start, remaining: ctx.new_quote?.remaining, held: ctx.new_quote?.held, full: ctx.new_quote?.full ?? true })
      : `Taxa de rematrícula 2027 - ${ctx.athlete_name || 'atleta'}`.slice(0, 500), externalReference: `reenroll:${ctx.reenrollment_id}`,
    fine: { value: 0 }, interest: { value: 0 }
  });
  await store.attach(input.athleteId, payment.id);
  return view(ctx, { state: 'pending', paymentId: payment.id, invoiceUrl: payment.invoiceUrl || null, pix: await pixOf(asaas, payment.id) });
}
