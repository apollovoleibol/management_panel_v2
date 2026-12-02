import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handleReenrollPay } from './supabase/functions/_shared/reenroll-pay.mjs';

const ATH = 'aaaaaaaa-0000-4000-8000-000000000001';
const ctxBase = (o = {}) => ({ reenrollment_id: 'rr-1', status: 'em_andamento', fee_status: 'pendente', fee_paid_at: null, asaas_payment_id: null, debt_status: 'pendente', debt_note: null,
  confirmed: false, fee_cents: 4000, ready: true, athlete_name: 'Ana Souza', payer: { name: 'Carla Souza', cpf: '529.982.247-25', email: 'carla@exemplo.com', phone: '(41) 999990000' }, ...o });

function world(over = {}) {
  const calls = { asaas: [], attached: [], paid: [], customers: [] };
  const state = { ctx: ctxBase(over.ctx), payments: { ...(over.payments || {}) } };
  const store = {
    context: async () => state.ctx,
    customer: async p => { calls.customers.push(p); return { asaas_id: 'cus_1' }; },
    attach: async (a, id) => { calls.attached.push([a, id]); state.ctx.asaas_payment_id = id; },
    markPaid: async (a, id, cents) => { calls.paid.push([a, id, cents]); state.ctx.fee_status = 'aprovado'; return { ok: true, confirmed: state.ctx.debt_status === 'liberado' }; }
  };
  const asaas = async (path, method, body) => {
    calls.asaas.push([method || 'GET', path, body]);
    if (path === '/payments' && method === 'POST') { state.payments.pay_new = { id: 'pay_new', status: 'PENDING', value: body.value, dueDate: body.dueDate, invoiceUrl: 'https://sandbox.asaas.com/i/new' }; return state.payments.pay_new; }
    const m = /^\/payments\/([^/]+)(\/pixQrCode)?$/.exec(path);
    if (m && m[2]) return { payload: 'PIX-COPIA-E-COLA', encodedImage: 'base64img', expirationDate: '2026-12-06 23:59:59' };
    if (m) return state.payments[m[1]] || (() => { throw new Error('404'); })();
    throw new Error('rota inesperada ' + path);
  };
  return { store, asaas, calls, state };
}
const run = (w, input, today = '2026-12-03') => handleReenrollPay({ store: w.store, asaas: w.asaas, input: { token: 't', athleteId: ATH, ...input }, today });

test('create: cobra R$ 40,00 por Pix no Asaas, ligado à rematrícula, sem multa nem juros, e devolve o QR', async () => {
  const w = world();
  const r = await run(w, { action: 'create' });
  assert.equal(r.state, 'pending'); assert.equal(r.paid, false); assert.equal(r.fee_cents, 4000);
  assert.equal(r.pix.payload, 'PIX-COPIA-E-COLA'); assert.equal(r.paymentId, 'pay_new');
  const [, , body] = w.calls.asaas.find(c => c[1] === '/payments' && c[0] === 'POST');
  assert.equal(body.billingType, 'PIX'); assert.equal(body.value, 40); assert.equal(body.customer, 'cus_1');
  assert.equal(body.externalReference, 'reenroll:rr-1'); assert.deepEqual([body.fine, body.interest], [{ value: 0 }, { value: 0 }]);
  assert.equal(body.dueDate, '2026-12-05', 'vence em 2 dias');
  assert.deepEqual(w.calls.customers[0], { name: 'Carla Souza', doc: '52998224725', email: 'carla@exemplo.com', phone: '41999990000' });
  assert.deepEqual(w.calls.attached, [[ATH, 'pay_new']]);
});

test('create de novo reaproveita o Pix pendente (uma cobrança por atleta)', async () => {
  const w = world({ ctx: { asaas_payment_id: 'pay_old' }, payments: { pay_old: { id: 'pay_old', status: 'PENDING', value: 40, dueDate: '2026-12-04', invoiceUrl: 'u' } } });
  const r = await run(w, { action: 'create' });
  assert.equal(r.state, 'pending'); assert.equal(r.paymentId, 'pay_old');
  assert.equal(w.calls.asaas.filter(c => c[0] === 'POST').length, 0, 'não cria outra cobrança');
});

test('Pix vencido: uma nova cobrança é criada; state não cria nada', async () => {
  const w = world({ ctx: { asaas_payment_id: 'pay_old' }, payments: { pay_old: { id: 'pay_old', status: 'OVERDUE', value: 40, dueDate: '2026-11-30' } } });
  assert.equal((await run(w, { action: 'state' })).state, 'none');
  assert.equal(w.calls.asaas.filter(c => c[0] === 'POST').length, 0);
  assert.equal((await run(w, { action: 'create' })).paymentId, 'pay_new');
});

test('pagamento recebido no Asaas: taxa dada como paga (valor conferido) e sem pendência ainda não confirma', async () => {
  const w = world({ ctx: { asaas_payment_id: 'pay_old' }, payments: { pay_old: { id: 'pay_old', status: 'RECEIVED', value: 40, dueDate: '2026-12-04' } } });
  const r = await run(w, { action: 'state' });
  assert.equal(r.state, 'paid'); assert.equal(r.paid, true); assert.equal(r.confirmed, false, 'pendência de 2026 ainda não liberada');
  assert.deepEqual(w.calls.paid, [[ATH, 'pay_old', 4000]]);
  assert.equal(r.debt_status, 'pendente');
});

test('com a pendência liberada, o pagamento confirma a rematrícula', async () => {
  const w = world({ ctx: { asaas_payment_id: 'pay_old', debt_status: 'liberado' }, payments: { pay_old: { id: 'pay_old', status: 'CONFIRMED', value: 40, dueDate: '2026-12-04' } } });
  const r = await run(w, { action: 'state' });
  assert.equal(r.confirmed, true);
});

test('já paga: devolve o estado sem falar com o Asaas', async () => {
  const w = world({ ctx: { fee_status: 'aprovado', debt_status: 'liberado', confirmed: true } });
  const r = await run(w, { action: 'create' });
  assert.equal(r.state, 'paid'); assert.equal(r.confirmed, true); assert.equal(w.calls.asaas.length, 0);
});

test('recusas: etapas incompletas, CPF inválido, sessão ausente, ação desconhecida', async () => {
  await assert.rejects(run(world({ ctx: { ready: false } }), { action: 'create' }), /Conclua as etapas anteriores/);
  await assert.rejects(run(world({ ctx: { payer: { name: 'Carla Souza', cpf: '111.111.111-11' } } }), { action: 'create' }), /CPF/);
  await assert.rejects(run(world({ ctx: { payer: { name: '', cpf: '529.982.247-25' } } }), { action: 'create' }), /nome e o CPF/);
  await assert.rejects(handleReenrollPay({ store: world().store, asaas: world().asaas, input: { action: 'create', athleteId: ATH }, today: '2026-12-03' }), /sessão expirou/);
  await assert.rejects(run(world(), { action: 'refund' }), /Ação desconhecida/);
  await assert.rejects(run(world(), { action: 'create', athleteId: 'x' }), /sessão expirou/);
});

test('o estado "state" de quem ainda não gerou o Pix não cria cobrança', async () => {
  const w = world();
  const r = await run(w, { action: 'state' });
  assert.equal(r.state, 'none'); assert.equal(w.calls.asaas.length, 0);
});

test('a função de borda confere a origem, só aceita POST e usa a chave de serviço', () => {
  const src = readFileSync(new URL('./supabase/functions/reenroll-pay/index.ts', import.meta.url), 'utf8');
  assert.ok(src.includes("request.headers.get('Origin') !== ORIGIN") && src.includes("request.method !== 'POST'"));
  assert.ok(src.includes('adminClient()') && src.includes("'reenroll_pay_paid'") && src.includes("'reenroll_pay_context'"));
  assert.ok(src.includes('api-sandbox.asaas.com'), 'sem ASAAS_BASE_URL, o padrão é o sandbox');
});
