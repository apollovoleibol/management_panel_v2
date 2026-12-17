import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handleReenrollDebt, cardCents, DEBT_DEADLINE } from './supabase/functions/_shared/reenroll-debt.mjs';

const ATH = 'aaaaaaaa-0000-4000-8000-0000000000d1';
const ctxBase = (o = {}) => ({ athlete_name: 'Gabriel Silva', open_cents: 15990, blocked: true, had_debt: true, payments: [],
  payer: { name: 'Gabriel Silva', cpf: '529.982.247-25', email: 'g@exemplo.com', phone: '(41) 999990000' }, ...o });

function world(over = {}) {
  const calls = { asaas: [], attached: [], cancelled: [], paid: [], customers: [] };
  const state = { ctx: ctxBase(over.ctx), payments: { ...(over.payments || {}) }, deleteFails: !!over.deleteFails };
  const store = {
    debtContext: async () => state.ctx,
    customer: async p => { calls.customers.push(p); return { asaas_id: 'cus_1' }; },
    debtAttach: async (a, id, method, base, charged) => { calls.attached.push([a, id, method, base, charged]); },
    debtCancel: async (a, id) => { calls.cancelled.push([a, id]); },
    debtPaid: async (a, id, cents) => { calls.paid.push([a, id, cents]); }
  };
  const asaas = async (path, method, body) => {
    calls.asaas.push([method || 'GET', path, body]);
    if (path === '/payments' && method === 'POST') { state.payments.pay_new = { id: 'pay_new', status: 'PENDING', value: body.value, dueDate: body.dueDate, invoiceUrl: 'https://sandbox.asaas.com/i/new' }; return state.payments.pay_new; }
    const m = /^\/payments\/([^/]+)(\/pixQrCode)?$/.exec(path);
    if (m && m[2]) return { payload: 'PIX-COPIA-E-COLA', encodedImage: 'img', expirationDate: '2026-12-06' };
    if (m && method === 'DELETE') { if (state.deleteFails) throw new Error('falhou'); state.payments[m[1]] = { ...state.payments[m[1]], status: 'DELETED' }; return { deleted: true }; }
    if (m) return state.payments[m[1]] || (() => { throw new Error('404'); })();
    throw new Error('rota inesperada ' + path);
  };
  return { store, asaas, calls, state };
}
const run = (w, input, today = '2026-12-03') => handleReenrollDebt({ store: w.store, asaas: w.asaas, input: { token: 't', athleteId: ATH, ...input }, today });
const pending = (id, method, base, charged, extra = {}) => ({ ctx: { payments: [{ id, method, base_cents: base, charged_cents: charged }] }, payments: { [id]: { id, status: 'PENDING', value: charged / 100, dueDate: '2026-12-10', invoiceUrl: 'https://x/i', ...extra } } });

test('cartão = valor-base + 3,5% (arredonda ao centavo); Pix = valor-base', () => {
  assert.equal(cardCents(15990), 16550); assert.equal(cardCents(9890), 10236); assert.equal(cardCents(100000), 103500);
  assert.equal(DEBT_DEADLINE, '2027-01-10');
});

test('debt_state sem cobrança: mostra os dois valores, calculados no servidor', async () => {
  const w = world();
  const r = await run(w, { action: 'debt_state' });
  assert.deepEqual([r.state, r.paid, r.blocked, r.base_cents, r.pix_cents, r.card_cents, r.card_surcharge_percent, r.needs_cpf, r.deadline], ['none', false, true, 15990, 15990, 16550, 3.5, false, '2027-01-10']);
  assert.equal(w.calls.asaas.length, 0);
});

test('Pix: cobra só o valor-base, sem multa e sem juros, ligado ao atleta', async () => {
  const w = world();
  const r = await run(w, { action: 'debt_create', method: 'PIX', value: 1 /* o navegador não dita o valor */ });
  assert.deepEqual([r.state, r.method, r.charged_cents, r.pix.payload], ['pending', 'PIX', 15990, 'PIX-COPIA-E-COLA']);
  const [, , body] = w.calls.asaas.find(c => c[1] === '/payments' && c[0] === 'POST');
  assert.deepEqual([body.billingType, body.value, body.customer, body.externalReference], ['PIX', 159.9, 'cus_1', `reenroll-debt:${ATH}`]);
  assert.deepEqual([body.fine, body.interest], [{ value: 0 }, { value: 0 }]);
  assert.equal(body.dueDate, '2026-12-05');
  assert.deepEqual(w.calls.attached, [[ATH, 'pay_new', 'PIX', 15990, 15990]]);
  assert.deepEqual(w.calls.customers[0], { name: 'Gabriel Silva', doc: '52998224725', email: 'g@exemplo.com', phone: '41999990000' });
});

test('cartão: +3,5% e link seguro do Asaas (a página não recebe dados do cartão)', async () => {
  const w = world();
  const r = await run(w, { action: 'debt_create', method: 'CARD' });
  assert.deepEqual([r.method, r.charged_cents, r.pix, r.invoiceUrl], ['CARD', 16550, null, 'https://sandbox.asaas.com/i/new']);
  const [, , body] = w.calls.asaas.find(c => c[1] === '/payments' && c[0] === 'POST');
  assert.deepEqual([body.billingType, body.value, body.dueDate], ['CREDIT_CARD', 165.5, '2026-12-06']);
  assert.deepEqual(w.calls.attached[0], [ATH, 'pay_new', 'CREDIT_CARD', 15990, 16550]);
});

test('o vencimento nunca passa de 10/01/2027 e depois do prazo não se cria cobrança', async () => {
  const w = world();
  await run(w, { action: 'debt_create', method: 'PIX' }, '2027-01-09');
  assert.equal(w.calls.asaas.find(c => c[0] === 'POST')[2].dueDate, '2027-01-10');
  const w2 = world();
  await assert.rejects(run(w2, { action: 'debt_create', method: 'PIX' }, '2027-01-11'), /terminou em 10\/01\/2027/);
  assert.equal(w2.calls.asaas.length, 0);
  assert.equal((await run(w2, { action: 'debt_state' }, '2027-01-11')).closed, true);
  const w3 = world(); // no dia 10 ainda dá
  assert.equal((await run(w3, { action: 'debt_create', method: 'CARD' }, '2027-01-10')).state, 'pending');
});

test('trocar Pix por cartão cancela a cobrança anterior antes de criar a nova', async () => {
  const w = world(pending('pay_old', 'PIX', 15990, 15990));
  const r = await run(w, { action: 'debt_create', method: 'CARD' });
  const order = w.calls.asaas.map(c => `${c[0]} ${c[1]}`);
  assert.ok(order.indexOf('DELETE /payments/pay_old') >= 0 && order.indexOf('DELETE /payments/pay_old') < order.indexOf('POST /payments'));
  assert.deepEqual(w.calls.cancelled, [[ATH, 'pay_old']]);
  assert.equal(r.method, 'CARD');
});

test('se não der para cancelar a anterior, não cria outra (evita pagar duas vezes)', async () => {
  const w = world({ ...pending('pay_old', 'PIX', 15990, 15990), deleteFails: true });
  await assert.rejects(run(w, { action: 'debt_create', method: 'CARD' }), /trocar a forma de pagamento/);
  assert.equal(w.calls.asaas.filter(c => c[0] === 'POST').length, 0);
});

test('pedir a mesma forma de novo reaproveita a cobrança (uma por atleta)', async () => {
  const w = world(pending('pay_old', 'PIX', 15990, 15990));
  const r = await run(w, { action: 'debt_create', method: 'PIX' });
  assert.deepEqual([r.state, r.paymentId], ['pending', 'pay_old']);
  assert.equal(w.calls.asaas.filter(c => c[0] === 'POST' || c[0] === 'DELETE').length, 0);
  assert.equal((await run(w, { action: 'debt_state' })).paymentId, 'pay_old');
});

test('pagamento confirmado no Asaas: registra o valor pago e devolve "paid"', async () => {
  const w = world(pending('pay_old', 'CREDIT_CARD', 15990, 16550, { status: 'CONFIRMED' }));
  const r = await run(w, { action: 'debt_state' });
  assert.deepEqual([r.state, r.paid, r.blocked], ['paid', true, false]);
  assert.deepEqual(w.calls.paid, [[ATH, 'pay_old', 16550]]);
});

test('já quitado: devolve o estado sem falar com o Asaas', async () => {
  const w = world({ ctx: { open_cents: 0, blocked: false } });
  assert.equal((await run(w, { action: 'debt_state' })).state, 'paid');
  assert.equal(w.calls.asaas.length, 0);
  const w2 = world({ ctx: { open_cents: 0, blocked: false, had_debt: false } });
  assert.equal((await run(w2, { action: 'debt_state' })).state, 'none');
});

test('CPF do pagador ausente ou inválido: pede o CPF antes de cancelar qualquer coisa', async () => {
  const w = world({ ...pending('pay_old', 'PIX', 15990, 15990), ctx: { payer: { name: 'Gabriel Silva', cpf: '', email: '', phone: '' }, payments: [{ id: 'pay_old', method: 'PIX', base_cents: 15990, charged_cents: 15990 }] } });
  assert.equal((await run(w, { action: 'debt_state' })).needs_cpf, true);
  await assert.rejects(run(w, { action: 'debt_create', method: 'CARD' }), e => e.needsCpf === true && /Informe o CPF/.test(e.message));
  assert.equal(w.calls.asaas.filter(c => c[0] === 'DELETE').length, 0, 'a cobrança anterior continua valendo');
  await assert.rejects(run(w, { action: 'debt_create', method: 'CARD', cpf: '111.111.111-11' }), /Informe o CPF/);
  const r = await run(w, { action: 'debt_create', method: 'CARD', cpf: '529.982.247-25' });
  assert.equal(r.method, 'CARD'); assert.equal(w.calls.customers.at(-1).doc, '52998224725');
});

test('recusas: forma de pagamento, ação, sessão', async () => {
  const w = world();
  await assert.rejects(run(w, { action: 'debt_create', method: 'BOLETO' }), /Pix ou cartão/);
  await assert.rejects(run(w, { action: 'debt_create' }), /Pix ou cartão/);
  await assert.rejects(run(w, { action: 'outra' }), /Ação desconhecida/);
  await assert.rejects(run(w, { action: 'debt_state', token: '' }), /sessão expirou/);
  await assert.rejects(run(w, { action: 'debt_state', athleteId: 'x' }), /sessão expirou/);
});

test('a função de borda roteia as ações debt_* e devolve needs_cpf', () => {
  const src = readFileSync(new URL('./supabase/functions/reenroll-pay/index.ts', import.meta.url), 'utf8');
  assert.match(src, /startsWith\('debt_'\) \? handleReenrollDebt : handleReenrollPay/);
  assert.match(src, /needs_cpf: true/);
  for (const f of ['reenroll_debt_context', 'reenroll_debt_attach', 'reenroll_debt_cancel', 'reenroll_debt_paid']) assert.match(src, new RegExp(f));
});

test('Pix: se o QR Code ainda não existe logo após criar a cobrança, tenta de novo até ele aparecer', async () => {
  const w = world();
  let n = 0;
  const base = w.asaas;
  w.asaas = async (path, method, body) => {
    if (/pixQrCode$/.test(path)) { n++; if (n < 3) throw new Error('QR ainda não gerado'); return { payload: 'PIX-ATRASADO', encodedImage: 'img', expirationDate: 'x' }; }
    return base(path, method, body);
  };
  const r = await run(w, { action: 'debt_create', method: 'PIX' });
  assert.equal(r.pix.payload, 'PIX-ATRASADO'); assert.equal(n, 3);
});

test('o webhook dá a baixa do débito da rematrícula (só com pagamento conferido no Asaas e sem derrubar o aviso se falhar)', () => {
  const src = readFileSync(new URL('./supabase/functions/billing-webhook/index.ts', import.meta.url), 'utf8');
  assert.match(src, /reenroll-debt:/); assert.match(src, /reenroll_debt_paid/);
  assert.match(src, /\['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'\]\.includes\(String\(p\.status\)\)/, 'status vem da consulta ao Asaas');
  assert.match(src, /externalReference: remote\.externalReference/, 'a referência também vem da consulta');
  assert.match(src, /catch \(e\) \{ console\.error\('reenroll debt paid failed'/, 'falha da baixa não derruba o webhook');
});

test('a tela de débito confere ao voltar ao primeiro plano (visibilidade, foco, pageshow e rede)', () => {
  const js = readFileSync(new URL('./js/rematricula.js', import.meta.url), 'utf8');
  for (const ev of ["'visibilitychange'", "'focus'", "'pageshow'", "'online'"]) assert.ok(js.includes(`addEventListener(${ev}, debtRecheck)`), ev);
});

test('o webhook não consulta o Pix Automático para as cobranças avulsas da rematrícula (taxa e débito)', () => {
  const src = readFileSync(new URL('./supabase/functions/billing-webhook/index.ts', import.meta.url), 'utf8').split('\r\n').join('\n');
  assert.ok(src.includes("const ownReenroll=/^(reenroll(-debt)?|avulsa|jan|uniforme|peneira):/.test(String(p.externalReference"), 'define ownReenroll pela referência externa (rematrícula, débito, avulsas da administração, janeiro da rematrícula, pedido de uniforme e peneira)');
  assert.ok(src.includes('!ownPackage && !ownEnrollment && !ownReenroll && p.pixTransaction'), 'ownReenroll evita firstPaymentContext');
});
