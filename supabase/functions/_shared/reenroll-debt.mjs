// Débitos de 2026 pagos dentro da rematrícula (migração 070). Regra pura e testável: a função reenroll-pay só traz CORS, banco e Asaas.
// Durante a rematrícula a cobrança é SÓ o valor-base das mensalidades em atraso (sem multa e sem juros): Pix = valor-base; cartão de crédito = valor-base + 3,5%.
// O valor vem sempre do banco (nunca do navegador). Uma cobrança pendente por atleta: trocar de Pix para cartão cancela a anterior no Asaas.
// O pagamento só libera a rematrícula depois de conferido no Asaas (consulta direta) e com valor pago >= valor cobrado.
import { UserError } from './billing-guard.mjs';

export const DEBT_DEADLINE = '2027-01-10'; // fim da rematrícula: último dia para quitar
export const CARD_SURCHARGE_PER_MILLE = 35; // 3,5%
const PAID = new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH']);
const METHODS = { PIX: 'PIX', CARD: 'CREDIT_CARD' };
const digits = v => String(v ?? '').replace(/\D/g, '');
const uuid = v => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(v || ''));
function cpfOk(value) {
  const d = digits(value);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const check = n => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return check(9) === Number(d[9]) && check(10) === Number(d[10]);
}
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const minDate = (a, b) => (a < b ? a : b);

export const cardCents = baseCents => Math.round((baseCents * (1000 + CARD_SURCHARGE_PER_MILLE)) / 1000);
export const chargeCents = (baseCents, method) => (method === METHODS.CARD ? cardCents(baseCents) : baseCents);

const view = (ctx, extra = {}) => ({
  state: 'none', paid: ctx.open_cents === 0 && !!ctx.had_debt, open: ctx.open_cents > 0, blocked: !!ctx.blocked, deadline: DEBT_DEADLINE,
  base_cents: ctx.open_cents, pix_cents: chargeCents(ctx.open_cents, METHODS.PIX), card_cents: chargeCents(ctx.open_cents, METHODS.CARD),
  card_surcharge_percent: CARD_SURCHARGE_PER_MILLE / 10, needs_cpf: !cpfOk(ctx.payer?.cpf), athlete_name: ctx.athlete_name || null, ...extra
});

// Em produção o QR Code pode levar um instante para existir logo depois da cobrança: tenta algumas vezes antes de desistir
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function pixOf(asaas, id, { tries = 4, wait = 700 } = {}) {
  for (let i = 0; i < tries; i++) {
    const q = await asaas(`/payments/${encodeURIComponent(id)}/pixQrCode`).catch(() => null);
    if (q?.payload) return { payload: q.payload, encodedImage: q.encodedImage, expirationDate: q.expirationDate };
    if (i < tries - 1) await sleep(wait);
  }
  return null;
}

async function pendingView(ctx, p, row, asaas) {
  const method = row.method === METHODS.CARD ? 'CARD' : 'PIX';
  return view(ctx, { state: 'pending', method, paymentId: p.id, invoiceUrl: p.invoiceUrl || null, charged_cents: row.charged_cents,
    pix: method === 'PIX' ? await pixOf(asaas, p.id) : null });
}

export async function handleReenrollDebt({ store, asaas, input, today }) {
  const action = String(input?.action || '');
  if (!['debt_state', 'debt_create'].includes(action)) throw new UserError('Ação desconhecida.');
  if (!input.token || !uuid(input.athleteId)) throw new UserError('Sua sessão expirou. Identifique-se novamente para continuar.');
  const ctx = await store.debtContext(String(input.token), input.athleteId);
  if (ctx.open_cents === 0) return view(ctx, { state: ctx.had_debt ? 'paid' : 'none' });

  // Cobranças pendentes: confere no Asaas se alguma foi paga ou ainda vale
  let usable = null;
  for (const row of ctx.payments || []) {
    const p = await asaas(`/payments/${encodeURIComponent(row.id)}`).catch(() => null); // cobrança apagada no Asaas: não vale mais
    if (!p) { row.live = false; continue; }
    if (PAID.has(String(p?.status))) {
      await store.debtPaid(input.athleteId, row.id, Math.round(Number(p.value) * 100));
      return view({ ...ctx, open_cents: 0, blocked: false }, { state: 'paid' });
    }
    row.live = String(p?.status) === 'PENDING' && String(p.dueDate || '') >= today;
    row.remote = p;
    if (row.live && !usable) usable = row;
  }

  const closed = today > DEBT_DEADLINE;
  if (action === 'debt_state') {
    if (usable && !closed) return pendingView(ctx, usable.remote, usable, asaas);
    return view(ctx, { closed });
  }

  // debt_create
  if (closed) throw new UserError(`O prazo para quitar o débito e fazer a rematrícula terminou em ${DEBT_DEADLINE.split('-').reverse().join('/')}. Fale com a secretaria da Apollo.`);
  const method = METHODS[String(input.method || '')];
  if (!method) throw new UserError('Escolha Pix ou cartão de crédito.');
  if (usable && usable.method === method) return pendingView(ctx, usable.remote, usable, asaas);

  const payer = { name: String(ctx.payer?.name || '').trim(), doc: digits(ctx.payer?.cpf || input.cpf), email: String(ctx.payer?.email || '').trim(), phone: digits(ctx.payer?.phone) };
  if (!cpfOk(payer.doc) && cpfOk(input.cpf)) payer.doc = digits(input.cpf);
  if (!payer.name) throw new UserError('Não encontramos o nome de quem paga no cadastro. Fale com a secretaria da Apollo.');
  if (!cpfOk(payer.doc)) throw Object.assign(new UserError('Informe o CPF de quem vai pagar para gerar a cobrança.'), { needsCpf: true });

  // Troca de forma de pagamento: cancela a cobrança anterior antes de criar a nova (ninguém paga duas vezes)
  for (const row of ctx.payments || []) {
    try { await asaas(`/payments/${encodeURIComponent(row.id)}`, 'DELETE'); } catch (e) {
      const gone = await asaas(`/payments/${encodeURIComponent(row.id)}`).then(p => ['DELETED', 'OVERDUE', 'REFUNDED'].includes(String(p?.status))).catch(() => true);
      if (!gone) throw new UserError('Não foi possível trocar a forma de pagamento agora. Tente de novo em instantes.');
    }
    await store.debtCancel(input.athleteId, row.id);
  }

  const customer = await store.customer(payer);
  const charged = chargeCents(ctx.open_cents, method);
  const payment = await asaas('/payments', 'POST', {
    customer: customer.asaas_id, billingType: method, value: charged / 100,
    dueDate: minDate(addDays(today, method === METHODS.PIX ? 2 : 3), DEBT_DEADLINE),
    description: `Rematrícula 2027 - mensalidades de 2026 em atraso (valor-base, sem multa e juros) - ${ctx.athlete_name || 'atleta'}`.slice(0, 500),
    externalReference: `reenroll-debt:${input.athleteId}`, fine: { value: 0 }, interest: { value: 0 }
  });
  await store.debtAttach(input.athleteId, payment.id, method, ctx.open_cents, charged);
  return pendingView(ctx, payment, { method, charged_cents: charged }, asaas);
}
