import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
// Regras e ações de pacote, com banco e Asaas falsos em memória.
import { UserError } from './supabase/functions/_shared/billing-guard.mjs';
import assert from 'node:assert/strict';
import { discountPercent, quotePackage, exitCalc, eligibility, packageStart, monthsUsed, withinRegret, handlePackage, activatePackage, finishDuePackages, settleExitRefund, TERMS_VERSION } from './supabase/functions/_shared/billing-packages.mjs';

const policy = { enabled: true, minMonths: 3, maxMonths: 11, exitFeePercent: 20, regretDays: 7, pix: { start: 7, step: 1.5, cap: 13 }, card: { start: 5, step: 1, cap: 9 } };

// ---- Preço ----------------------------------------------------------------------------
assert.deepEqual([3, 4, 5, 6, 7, 11].map(n => discountPercent(policy, 'PIX', n)), [7, 8.5, 10, 11.5, 13, 13]);
assert.deepEqual([3, 4, 5, 6, 7, 11].map(n => discountPercent(policy, 'CREDIT_CARD', n)), [5, 6, 7, 8, 9, 9]);
assert.equal(discountPercent(policy, 'PIX', 2), 0);
const q = (months, method, start = '2027-02-01') => quotePackage({ baseCents: 15000, months, method, policy, start });
assert.equal(q(3, 'PIX').totalCents, 41850);          // R$ 418,50
assert.equal(q(6, 'PIX').totalCents, 79650);          // R$ 796,50
assert.equal(q(11, 'PIX').totalCents, 143550);        // R$ 1.435,50
assert.equal(q(11, 'PIX').savingsCents, 21450);       // economia R$ 214,50
assert.equal(q(11, 'PIX').endMonth, '2027-12-01');
assert.throws(() => q(2, 'PIX'), /de 3 a 11 meses/);
assert.throws(() => q(12, 'PIX'), /de 3 a 11 meses/);
assert.throws(() => q(11, 'PIX', '2027-03-01'), /mesmo ano/);
assert.throws(() => q(6, 'BOLETO'), /Pix ou cartão/);
assert.throws(() => quotePackage({ baseCents: 100, months: 6, method: 'PIX', policy, start: '2027-02-01' }), /indisponível/);

// ---- Saída ----------------------------------------------------------------------------
const ex = exitCalc({ totalCents: 143550, monthlyCents: 15000, monthsUsed: 1, feePercent: 20 });
assert.deepEqual([ex.usedCents, ex.balanceCents, ex.feeCents, ex.refundCents], [15000, 128550, 25710, 102840]); // taxa R$ 257,10
assert.equal(exitCalc({ totalCents: 41850, monthlyCents: 15000, monthsUsed: 3, feePercent: 20 }).refundCents, 0);  // tudo usado
assert.equal(exitCalc({ totalCents: 41850, monthlyCents: 15000, monthsUsed: 5, feePercent: 20 }).balanceCents, 0); // nunca negativo
assert.equal(exitCalc({ totalCents: 79650, monthlyCents: 15000, monthsUsed: 1, feePercent: 0, regret: true }).refundCents, 79650);
assert.equal(monthsUsed(['2027-02-01', '2027-03-01', '2027-04-01'], '2027-03-15'), 2);
assert.equal(withinRegret('2027-02-01T10:00:00Z', '2027-02-08', 7), true);
assert.equal(withinRegret('2027-02-01T10:00:00Z', '2027-02-09', 7), false);

// ---- Elegibilidade e início ------------------------------------------------------------
const sub = { id: 's1', customer_id: 'c1', base_cents: 15000, status: 'active', due_day: 10, policy_snapshot: {}, description: 'Mensalidade' };
assert.equal(eligibility({ subscription: sub, payments: [], hasPackage: false, today: '2027-02-05' }).ok, true);
assert.equal(eligibility({ subscription: sub, payments: [{ status: 'OVERDUE' }], hasPackage: false, today: '2027-02-05' }).ok, false);
assert.equal(eligibility({ subscription: sub, payments: [{ status: 'PENDING', due_date: '2027-02-01' }], hasPackage: false, today: '2027-02-05' }).ok, false);
assert.equal(eligibility({ subscription: sub, payments: [{ status: 'PENDING', due_date: '2027-02-10' }], hasPackage: false, today: '2027-02-05' }).ok, true);
assert.equal(eligibility({ subscription: null, payments: [], hasPackage: false, today: '2027-02-05' }).ok, false);
assert.equal(eligibility({ subscription: sub, payments: [], hasPackage: true, today: '2027-02-05' }).ok, false);
assert.equal(packageStart(new Set(['2027-01']), '2027-01-20'), '2027-02-01');
assert.equal(packageStart(new Set(), '2027-02-05'), '2027-02-01');
assert.equal(packageStart(new Set(['2027-02', '2027-03']), '2027-02-20'), '2027-04-01');

// ---- Banco falso ----------------------------------------------------------------------
let seq = 0;
function makeDb(seed = {}) {
  const t = { billing_subscriptions: [], billing_payments: [], billing_packages: [], billing_package_months: [], billing_package_exits: [], billing_customers: [], billing_audit_log: [],
    billing_package_policies: [], billing_pix_authorizations: [], ...seed };
  const defaults = { billing_packages: { status: 'awaiting_payment' }, billing_package_exits: { status: 'requested' }, billing_package_months: {} };
  function from(table) {
    const rows = t[table], q = { op: 'select', f: [], ord: null, lim: null, one: false, head: false, count: null,
      select(_c, o) { if (o?.head) this.head = true; return this; },
      eq(k, v) { this.f.push(r => r[k] === v); return this; }, in(k, v) { this.f.push(r => v.includes(r[k])); return this; },
      is(k, v) { this.f.push(r => (r[k] ?? null) === v); return this; }, gte(k, v) { this.f.push(r => r[k] >= v); return this; }, gt(k, v) { this.f.push(r => r[k] > v); return this; },
      order(k, o) { this.ord = [k, o?.ascending !== false]; return this; }, limit(n) { this.lim = n; return this; },
      maybeSingle() { this.one = true; return this; }, single() { this.one = true; this.must = true; return this; }, throwOnError() { return this; },
      insert(v) { this.op = 'insert'; this.v = v; return this; }, update(v) { this.op = 'update'; this.v = v; return this; }, upsert(v) { this.op = 'upsert'; this.v = v; return this; },
      then(res, rej) { try { return Promise.resolve(this.run()).then(res, rej); } catch (e) { return Promise.reject(e).then(res, rej); } },
      run() {
        const match = rows.filter(r => this.f.every(fn => fn(r)));
        if (this.op === 'insert') {
          const list = [].concat(this.v).map(v => ({ id: `00000000-0000-0000-0000-${String(++seq).padStart(12, '0')}`,...(defaults[table] || {}), ...v }));
          if (table === 'billing_package_exits' && list.some(n => rows.some(r => r.package_id === n.package_id && ['requested', 'approved'].includes(r.status)))) return { data: null, error: { message: 'duplicate key' } };
          rows.push(...list); return { data: this.one ? list[0] : list, error: null };
        }
        if (this.op === 'upsert') { for (const v of [].concat(this.v)) { const i = rows.findIndex(r => r.package_id === v.package_id && r.month === v.month); if (i >= 0) Object.assign(rows[i], v); else rows.push({ ...v }); } return { data: null, error: null }; }
        if (this.op === 'update') { match.forEach(r => Object.assign(r, this.v)); return { data: this.one ? match[0] ?? null : match.map(r => ({ id: r.id })), error: null }; }
        let out = [...match]; if (this.ord) out.sort((a, b) => (a[this.ord[0]] > b[this.ord[0]] ? 1 : -1) * (this.ord[1] ? 1 : -1)); if (this.lim) out = out.slice(0, this.lim);
        if (this.head) return { data: null, count: out.length, error: null };
        if (this.one) { if (this.must && !out[0]) throw new Error('not found'); return { data: out[0] ?? null, error: null }; }
        return { data: out, error: null };
      } };
    return q;
  }
  return { t, from };
}
function setup({ enabled = true, payments = [], linked = true, staff = true, mfa = true } = {}) {
  const db = makeDb();
  db.t.billing_package_policies.push({ version: 1, policy: { ...policy, enabled } });
  db.t.billing_customers.push({ id: 'c1', asaas_id: 'cus_1', name: 'Maria', cpf_cnpj: '1' });
  db.t.billing_subscriptions.push({ ...sub, env: 'sandbox', athlete_id: 'a1'.padEnd(36, '0'), asaas_subscription_id: 'sub_asaas_1', created_at: '1' });
  db.t.billing_payments.push(...payments.map(p => ({ env: 'sandbox', athlete_id: 'a1'.padEnd(36, '0'), ...p })));
  const calls = [];
  const asaas = async (path, method = 'GET', body) => { calls.push({ path, method, body }); if (path.endsWith('/pixQrCode')) return { payload: 'PIXCODE', encodedImage: 'AAA', expirationDate: '2027-02-04' };
    if (path === '/payments' && method === 'POST') return { id: 'pay_pkg_' + calls.length, invoiceUrl: 'https://www.asaas.com/i/x' }; return { id: 'ref_1' }; };
  const athlete = 'a1'.padEnd(36, '0');
  const ctx = (input, over = {}) => ({ admin: db, asaas, env: 'sandbox', input, userId: 'u1', canUseAthlete: async () => linked, isStaff: async () => staff, mfaOk: mfa, now: new Date('2027-02-05T15:00:00Z'), ...over });
  return { db, calls, ctx, athlete };
}
const buy = (s, over = {}) => handlePackage(s.ctx({ action: 'purchase', athleteId: s.athlete, months: 6, method: 'PIX', acceptTerms: true, termsVersion: TERMS_VERSION, ...over }));

// ---- Cotação e compra ------------------------------------------------------------------
{
  const s = setup({ payments: [{ status: 'RECEIVED', due_date: '2027-01-10' }] });
  const quote = await handlePackage(s.ctx({ action: 'quote', athleteId: s.athlete, months: 6, method: 'PIX' }));
  assert.equal(quote.eligible, true); assert.equal(quote.quote.totalCents, 79650); assert.equal(quote.quote.startMonth, '2027-02-01'); assert.equal(quote.exitFeePercent, 20);
  assert.equal(s.db.t.billing_packages.length, 0);                                   // cotar não grava nada
  const bought = await buy(s);
  assert.equal(bought.quote.totalCents, 79650); assert.equal(bought.pix.payload, 'PIXCODE'); assert.match(bought.invoiceUrl, /^https:\/\/www\.asaas\.com/);
  const create = s.calls.find(c => c.path === '/payments' && c.method === 'POST');
  assert.equal(create.body.value, 796.5); assert.equal(create.body.billingType, 'PIX'); assert.equal(create.body.customer, 'cus_1');
  const pkg = s.db.t.billing_packages[0];
  assert.deepEqual([pkg.status, pkg.total_cents, pkg.monthly_cents, pkg.discount_percent, pkg.terms_version, pkg.terms_accepted_by], ['awaiting_payment', 79650, 15000, 11.5, TERMS_VERSION, 'u1']);
  assert.equal(pkg.asaas_payment_id, create.body.externalReference ? pkg.asaas_payment_id : null);
  assert.equal(s.db.t.billing_audit_log[0].action, 'package_purchase');
  // o navegador não manda preço: valor enviado é ignorado
  const s2 = setup(); await buy(s2, { totalCents: 1, valueCents: 1, discount: 99 }); assert.equal(s2.db.t.billing_packages[0].total_cents, 79650);
  // nova tentativa descarta a anterior (e remove a cobrança no Asaas)
  await buy(s, { months: 4, method: 'CREDIT_CARD' });
  assert.deepEqual(s.db.t.billing_packages.map(p => p.status), ['canceled', 'awaiting_payment']);
  assert.ok(s.calls.some(c => c.method === 'DELETE' && c.path.startsWith('/payments/')));
}
for (const [name, opts, over, msg] of [
  ['política desligada', { enabled: false }, {}, /ainda não estão disponíveis/],
  ['atleta de outra família', { linked: false }, {}, /não vinculado/],
  ['sem aceite do termo', {}, { acceptTerms: false }, /aceite o termo/],
  ['termo de versão antiga', {}, { termsVersion: 'velha' }, /aceite o termo/],
  ['mensalidade em atraso', { payments: [{ status: 'OVERDUE', due_date: '2027-01-10' }] }, {}, /em atraso/],
  ['poucos meses', {}, { months: 2 }, /de 3 a 11/],
]) {
  const s = setup(opts); await assert.rejects(buy(s, over), msg, name);
  assert.equal(s.db.t.billing_packages.length, 0, name); assert.equal(s.calls.filter(c => c.path === '/payments').length, 0, name);
}
{ // falha do Asaas não deixa pacote pendente
  const s = setup(); const failing = s.ctx({ action: 'purchase', athleteId: s.athlete, months: 6, method: 'PIX', acceptTerms: true, termsVersion: TERMS_VERSION }); failing.asaas = async () => { throw new Error('down'); };
  await assert.rejects(handlePackage(failing), /down/); assert.equal(s.db.t.billing_packages[0].status, 'canceled');
}

{ // mês já pago dentro do período: recusado na compra e informado na cotação (nada é gravado nem cobrado)
  const s = setup({ payments: [{ status: 'RECEIVED', due_date: '2027-01-10' }, { status: 'RECEIVED', due_date: '2027-05-10' }] });
  await assert.rejects(buy(s, { months: 6 }), /mês já pago dentro do período/);
  assert.equal(s.db.t.billing_packages.length, 0); assert.equal(s.calls.filter(c => c.path === '/payments').length, 0);
  const q2 = await handlePackage(s.ctx({ action: 'quote', athleteId: s.athlete, months: 6, method: 'PIX' }));
  assert.equal(q2.eligible, false); assert.match(q2.reason, /já pago/);
  assert.equal((await buy(s, { months: 3 })).quote.totalCents, 41850);                // fev a abr não toca no mês pago
}

{ // pacote nunca atravessa o ano: sem 3 meses livres até dezembro só resta a mensalidade avulsa
  const at2 = d => ({ now: new Date(d) });
  const ok = setup(); const oct = await handlePackage(ok.ctx({ action: 'quote', athleteId: ok.athlete, months: 3, method: 'PIX' }, at2('2027-10-05T15:00:00Z'))); assert.equal(oct.eligible, true); assert.equal(oct.quote.endMonth, '2027-12-01');
  for (const day of ['2027-11-05T15:00:00Z', '2027-12-05T15:00:00Z']) {
    const s = setup(); const q = await handlePackage(s.ctx({ action: 'quote', athleteId: s.athlete, months: 3, method: 'PIX' }, at2(day)));
    assert.equal(q.eligible, false); assert.match(q.reason, /mês a mês/);
    await assert.rejects(handlePackage(s.ctx({ action: 'purchase', athleteId: s.athlete, months: 3, method: 'PIX', acceptTerms: true, termsVersion: TERMS_VERSION }, at2(day))), /mês a mês/);
    assert.equal(s.db.t.billing_packages.length, 0); assert.equal(s.calls.filter(c => c.path === '/payments').length, 0);
  }
  // dezembro com os meses seguintes "pagos": começar em janeiro do ano seguinte também é recusado
  const s = setup({ payments: ['10', '11', '12'].map(m => ({ status: 'RECEIVED', due_date: `2027-${m}-10` })) });
  assert.equal((await handlePackage(s.ctx({ action: 'quote', athleteId: s.athlete, months: 3, method: 'PIX' }, at2('2027-10-05T15:00:00Z')))).eligible, false);
}

// ---- Ativação (webhook) --------------------------------------------------------------
const s = setup({ payments: [{ status: 'RECEIVED', due_date: '2027-01-10' }, { status: 'PENDING', due_date: '2027-02-10' }] });
await buy(s); const payId = s.db.t.billing_packages[0].asaas_payment_id;
assert.equal((await activatePackage({ admin: s.db, env: 'sandbox', asaas: async (p, m) => { s.calls.push({ path: p, method: m }); return {}; }, paymentId: 'outro' })).handled, false);
const act = await activatePackage({ admin: s.db, env: 'sandbox', asaas: async (p, m) => { s.calls.push({ path: p, method: m }); return {}; }, paymentId: payId });
assert.equal(act.activated, true);
let pkg = s.db.t.billing_packages[0];
assert.equal(pkg.status, 'active'); assert.equal(s.db.t.billing_package_months.length, 6); assert.deepEqual(s.db.t.billing_package_months.map(m => m.month).slice(0, 2), ['2027-02-01', '2027-03-01']);
assert.ok(s.calls.some(c => c.method === 'DELETE' && c.path === '/subscriptions/sub_asaas_1'));   // recorrência encerrada
assert.equal(s.db.t.billing_subscriptions[0].status, 'canceled'); assert.equal(pkg.replaced_subscription_id, 's1');
const deletes = s.calls.filter(c => c.method === 'DELETE').length;
assert.equal((await activatePackage({ admin: s.db, env: 'sandbox', asaas: async () => ({}), paymentId: payId })).already, true);
assert.equal(s.calls.filter(c => c.method === 'DELETE').length, deletes);                       // repetir o aviso não repete nada
await assert.rejects(buy(s), /já tem um pacote|configurada/);                                    // um pacote por atleta

// ---- Saída ------------------------------------------------------------------------------
{ // casos raros de pagamento
  const noAsaas = async () => ({});
  const late = setup(); await buy(late); const first = late.db.t.billing_packages[0]; first.status = 'canceled';                 // tentativa descartada, mas o pagamento chegou
  await buy(late, { months: 4 });                                                                                                    // e a família abriu outra
  const blocked = await activatePackage({ admin: late.db, env: 'sandbox', asaas: noAsaas, paymentId: first.asaas_payment_id });
  assert.equal(blocked.blocked, true); assert.equal(first.status, 'canceled'); assert.ok(late.db.t.billing_audit_log.some(r => r.detail?.reason === 'paid_after_cancel'));
  const solo = setup(); await buy(solo); solo.db.t.billing_packages[0].status = 'canceled';
  assert.equal((await activatePackage({ admin: solo.db, env: 'sandbox', asaas: noAsaas, paymentId: solo.db.t.billing_packages[0].asaas_payment_id })).activated, true);   // sem outro pacote: dinheiro recebido vira pacote
  const dbl = setup(); await buy(dbl); dbl.db.t.billing_payments.push({ env: 'sandbox', athlete_id: dbl.athlete, status: 'RECEIVED', due_date: '2027-03-10', asaas_payment_id: 'pay_monthly', package_id: null });
  await activatePackage({ admin: dbl.db, env: 'sandbox', asaas: noAsaas, paymentId: dbl.db.t.billing_packages[0].asaas_payment_id });
  assert.deepEqual(dbl.db.t.billing_audit_log.find(r => r.detail?.reason === 'month_paid_twice').detail.months, ['2027-03']);
}
const at = now => ({ now: new Date(now) });
const quoteExit = (extra = {}, when = '2027-03-10T15:00:00Z') => handlePackage(s.ctx({ action: 'exit_quote', packageId: pkg.id, ...extra }, at(when)));
pkg.paid_at = '2027-01-20T10:00:00Z';
let eq = await quoteExit(); assert.equal(eq.regret, false); assert.equal(eq.monthsUsed, 2); assert.equal(eq.usedCents, 30000); assert.equal(eq.balanceCents, 49650); assert.equal(eq.feeCents, 9930); assert.equal(eq.refundCents, 39720);
eq = await quoteExit({ exemption: 'atestado' }); assert.equal(eq.feeCents, 0);
eq = await quoteExit({}, '2027-01-25T15:00:00Z'); assert.equal(eq.regret, true); assert.equal(eq.refundCents, 79650);  // dentro de 7 dias
await assert.rejects(handlePackage(s.ctx({ action: 'exit_quote', packageId: pkg.id }, { canUseAthlete: async () => false })), /não vinculado/);
const req = await handlePackage(s.ctx({ action: 'exit_request', packageId: pkg.id, exemption: 'atestado', reason: 'Lesão' }, at('2027-03-10T15:00:00Z')));
assert.equal(req.refundCents, 49650); assert.equal(s.db.t.billing_packages[0].status, 'exit_requested');
await assert.rejects(handlePackage(s.ctx({ action: 'exit_request', packageId: pkg.id }, at('2027-03-10T15:00:00Z'))), /não está ativo/);
const exitId = s.db.t.billing_package_exits[0].id;
await assert.rejects(handlePackage(s.ctx({ action: 'exit_approve', exitId }, { staff: false, isStaff: async () => false })), /Apenas administração/);
await assert.rejects(handlePackage(s.ctx({ action: 'exit_approve', exitId }, { mfaOk: false })), /segundo fator/);
// sem conferir o atestado, a taxa de 20% é aplicada na aprovação
await assert.rejects(handlePackage(s.ctx({ action: 'exit_approve', exitId }, at('2027-03-10T15:00:00Z'))), /Outra pessoa da equipe/);   // quem pediu não aprova
assert.equal(s.calls.filter(c => c.path.endsWith('/refund')).length, 0);
const done = await handlePackage(s.ctx({ action: 'exit_approve', exitId, exemptionAccepted: false }, { userId: 'staff1', ...at('2027-03-10T15:00:00Z') }));
assert.equal(done.refundCents, 39720);
const refund = s.calls.filter(c => c.path.endsWith('/refund')).pop(); assert.equal(refund.body.value, 397.2);
// o Asaas pode esperar a autorização do dono da conta: só vira "devolvido" quando o aviso de estorno chega
assert.deepEqual([s.db.t.billing_packages[0].status, s.db.t.billing_package_exits[0].status, s.db.t.billing_package_exits[0].asaas_refund_ref], ['exited', 'approved', 'ref_1']);
assert.deepEqual(await settleExitRefund({ admin: s.db, env: 'sandbox', paymentId: 'outro' }), { handled: false });
assert.equal((await settleExitRefund({ admin: s.db, env: 'sandbox', paymentId: payId })).settled, 1);
assert.equal(s.db.t.billing_package_exits[0].status, 'refunded');
assert.equal((await settleExitRefund({ admin: s.db, env: 'sandbox', paymentId: payId })).settled, 0);                 // repetir o aviso não muda nada
assert.equal(s.db.t.billing_package_months.filter(m => m.status === 'refunded').length, 4);        // abril a julho: só os meses futuros são devolvidos
await assert.rejects(handlePackage(s.ctx({ action: 'exit_approve', exitId }, at('2027-03-10T15:00:00Z'))), /já decidido/);
assert.ok(['package_exit_request', 'package_exit_approve'].every(a => s.db.t.billing_audit_log.some(r => r.action === a)));

// ---- Fim do pacote -----------------------------------------------------------------------
{
  const f = setup(); await buy(f); await activatePackage({ admin: f.db, env: 'sandbox', asaas: async () => ({}), paymentId: f.db.t.billing_packages[0].asaas_payment_id });
  await assert.rejects(handlePackage(f.ctx({ action: 'finish_due' })), /Não autorizado/);
  assert.equal((await handlePackage(f.ctx({ action: 'finish_due' }, { jobOk: true, now: new Date('2027-07-15T15:00:00Z') }))).finished, 0);   // ainda cobre julho
  assert.equal((await handlePackage(f.ctx({ action: 'finish_due' }, { jobOk: true, now: new Date('2027-08-02T15:00:00Z') }))).finished, 1);
  assert.equal(f.db.t.billing_packages[0].status, 'completed');
  const resumed = f.db.t.billing_subscriptions.find(x => x.status === 'awaiting_choice'); assert.equal(resumed.base_cents, 15000); assert.equal(resumed.due_day, 10);
  assert.equal((await finishDuePackages({ admin: f.db, env: 'sandbox', today: '2027-09-01' })).finished, 0);                       // idempotente
}
{ // Asaas fora do ar na devolução: nada de nova tentativa às cegas; recusa clara volta para decisão
  const mk = async () => { const f = setup(); await buy(f); const id = f.db.t.billing_packages[0].asaas_payment_id; await activatePackage({ admin: f.db, env: 'sandbox', asaas: async () => ({}), paymentId: id });
    const k = f.db.t.billing_packages[0]; k.paid_at = '2027-01-20T10:00:00Z';
    await handlePackage(f.ctx({ action: 'exit_request', packageId: k.id }, at('2027-03-10T15:00:00Z'))); return f; };
  const approve = (f, asaas) => { const c = f.ctx({ action: 'exit_approve', exitId: f.db.t.billing_package_exits[0].id }, { userId: 'staff1', ...at('2027-03-10T15:00:00Z') }); c.asaas = asaas; return handlePackage(c); };
  const down = await mk(); await assert.rejects(approve(down, async () => { throw new Error('timeout'); }), /Confira em Cobranças/);
  assert.equal(down.db.t.billing_package_exits[0].status, 'approved'); assert.equal(down.db.t.billing_packages[0].status, 'exit_requested');
  assert.ok(down.db.t.billing_audit_log.some(r => r.detail?.reason === 'refund_unconfirmed'));
  await assert.rejects(approve(down, async () => ({ id: 'x' })), /já decidido/);
  const refused = await mk(); await assert.rejects(approve(refused, async () => { throw new UserError('Valor maior que o disponível'); }), /Valor maior/);
  assert.equal(refused.db.t.billing_package_exits[0].status, 'requested');
  const silent = await mk(); await assert.rejects(approve(silent, async () => null), /não confirmou/); assert.equal(silent.db.t.billing_package_exits[0].status, 'requested');
}
{ // pagamento anterior já feito: a nova tentativa não descarta o pacote que está prestes a ser ativado
  const f = setup(); await buy(f);
  const c = f.ctx({ action: 'purchase', athleteId: f.athlete, months: 4, method: 'PIX', acceptTerms: true, termsVersion: TERMS_VERSION }); const base = c.asaas;
  c.asaas = async (p, m = 'GET', b) => (m === 'GET' && p.startsWith('/payments/pay_') ? { status: 'RECEIVED' } : base(p, m, b));
  await assert.rejects(handlePackage(c), /está sendo confirmado/);
  assert.deepEqual(f.db.t.billing_packages.map(x => x.status), ['awaiting_payment']); assert.equal(f.calls.filter(x => x.method === 'DELETE').length, 0);
}
// ---- Contrato 2027 = política de pacotes do Huddle ---------------------------------------
{
  const { TEMPORADA, ctPacoteDesconto, contratoHtml } = createRequire(import.meta.url)('./js/contrato-2027.js');
  const seed = JSON.parse(/'(\{"enabled":false,"minMonths".*?\})'\)/.exec(readFileSync('supabase/migrations/057_billing_packages.sql', 'utf8'))[1]);
  const P = TEMPORADA.pacote;
  assert.deepEqual({ min: P.min, max: P.max, fee: P.taxaSaida, regret: P.arrependimento, pix: P.pix, card: P.cartao },
    { min: seed.minMonths, max: seed.maxMonths, fee: seed.exitFeePercent, regret: seed.regretDays, pix: seed.pix, card: seed.card }, 'contract and package policy agree');
  for (let n = P.min; n <= P.max; n++) {
    assert.equal(ctPacoteDesconto(P.pix, n), discountPercent(seed, 'PIX', n));
    assert.equal(ctPacoteDesconto(P.cartao, n), discountPercent(seed, 'CREDIT_CARD', n));
  }
  const text = contratoHtml({}).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.match(text, /taxa de saída de 20%/); assert.match(text, /primeiros 7 \(sete\) dias/); assert.doesNotMatch(text, /Tecnofit/);
  // O exemplo do Anexo II usa a mesma conta da saída do sistema
  const ex = exitCalc({ totalCents: 45000, monthlyCents: 10000, monthsUsed: 2, feePercent: seed.exitFeePercent });
  assert.match(text, new RegExp(`devolução de R\\$\\s${(ex.refundCents / 100).toFixed(2).replace('.', ',')}`));
}
console.log('Pacotes passed: scale, quote, exit math, eligibility, purchase guards, activation, exit approval and package end.');

// Uniforme (avulsa sem competência) em atraso não bloqueia nem desloca o pacote
{
  const s = setup({ payments: [{ status: 'OVERDUE', due_date: '2027-02-01', kind: 'avulsa', reference_month: null }, { status: 'RECEIVED', due_date: '2027-02-02', kind: 'avulsa', reference_month: null }] });
  const q = await handlePackage(s.ctx({ action: 'quote', athleteId: s.athlete, months: 6, method: 'PIX' }));
  assert.equal(q.eligible, true); assert.equal(q.quote.startMonth, '2027-02-01');
}
