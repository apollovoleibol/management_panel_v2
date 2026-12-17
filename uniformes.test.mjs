// Pedido de uniformes: regras do servidor (uniform-orders.mjs) com banco e Asaas falsos, e as ligações nas telas.
// Uso: node --test uniformes.test.mjs   (a migração 079 é testada em PGlite por uniformes-db.test.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isAdult, payerOf, cleanItems, dbError, handleUniform } from './supabase/functions/_shared/uniform-orders.mjs';
import { paymentKind, uniformOrderId } from './supabase/functions/_shared/billing-kind.mjs';

const ATH = 'aaaaaaaa-0000-4000-8000-000000000001', PER = 'dddddddd-0000-4000-8000-000000000001', ITEM = 'eeeeeeee-0000-4000-8000-000000000001';
const ORDER = 'ffffffff-0000-4000-8000-000000000001', USER = 'cccccccc-0000-4000-8000-000000000001';

test('regras puras: maioridade, pagador, itens e erros do banco', () => {
  assert.equal(isAdult('2008-12-07', '2026-12-07'), true);
  assert.equal(isAdult('2008-12-08', '2026-12-07'), false);
  assert.equal(isAdult(null, '2026-12-07'), false);
  const kid = { full_name: 'Lucas', birth_date: '2014-01-01', cpf: '111.111.111-11', parent_name: 'Paula', parent_cpf: '222.222.222-22' };
  assert.equal(payerOf(kid, '2026-12-07').doc, '22222222222', 'menor: paga o responsável');
  assert.equal(payerOf({ ...kid, birth_date: '1990-01-01' }, '2026-12-07').name, 'Lucas', 'adulto paga por si');
  assert.equal(payerOf({ ...kid, parent_cpf: '' }, '2026-12-07'), null);
  assert.deepEqual(cleanItems([{ itemId: ITEM, size: 'M', quantity: 2, price_cents: 1 }]), [{ itemId: ITEM, size: 'M', quantity: 2 }], 'preço do navegador é descartado');
  assert.throws(() => cleanItems([]), /pelo menos uma peça/);
  assert.throws(() => cleanItems([{ itemId: 'x', size: 'M' }]), /peça e tamanho/);
  assert.throws(() => cleanItems([{ itemId: ITEM, size: 'M', quantity: 11 }]), /Quantidade/);
  assert.equal(dbError({ code: '22023', message: 'As encomendas deste período estão fechadas.' }).userFacing, true);
  assert.match(dbError({ code: '23505', message: 'duplicate' }).message, /aguardando pagamento/);
  assert.equal(dbError({ code: 'XX000', message: 'boom' }).userFacing, undefined, 'erro interno não vai para o atleta ou responsável');
});

test('webhook: "uniforme:<pedido>" é cobrança avulsa e identifica o pedido', () => {
  assert.equal(paymentKind({ externalReference: `uniforme:${ORDER}` }), 'avulsa');
  assert.equal(uniformOrderId(`uniforme:${ORDER}`), ORDER);
  assert.equal(uniformOrderId('uniforme:qualquer'), null);
  const src = readFileSync('supabase/functions/billing-webhook/index.ts', 'utf8');
  assert.match(src, /\(reenroll\(-debt\)\?\|avulsa\|jan\|uniforme\|peneira\):/, 'pedido de uniforme não consulta o Pix Automático (403 em produção)');
  assert.match(src, /uniform_order_sync/);
});

// ---- Banco e Asaas falsos ----------------------------------------------------------------
function makeDb(seed = {}) {
  const tables = { billing_subscriptions: [], billing_customers: [], athletes: [], uniform_orders: [], billing_audit_log: [], billing_payments: [], ...structuredClone(seed) };
  const rpcs = [];
  const rpcImpl = { uniform_order_prepare: args => ({ data: { orderId: ORDER, totalCents: 32800, title: 'Uniformes Apollo | JAN 2027', dueDate: '2026-12-10', productionDays: 30 }, args }),
    uniform_order_sync: () => ({ data: 'paid' }) };
  const db = {
    tables, rpcs, rpcImpl,
    rpc(name, args) { rpcs.push([name, args]); const r = rpcImpl[name]?.(args) || { data: null }; return Promise.resolve({ data: r.data ?? null, error: r.error || null }); },
    from(table) {
      const rows = tables[table] ||= [];
      const q = { op: 'select', filters: [], value: null, one: false, head: false,
        select(_c, opts) { if (opts?.head) this.head = true; if (this.op === 'select') this.op = 'select'; this.returning = true; return this; },
        eq(k, v) { this.filters.push(r => r[k] === v); return this; }, is(k, v) { this.filters.push(r => (r[k] ?? null) === v); return this; },
        not(k, _op, v) { this.filters.push(r => (r[k] ?? null) !== (v === 'null' ? null : v)); return this; }, gte() { return this; },
        order() { return this; }, limit() { return this; }, in(k, vs) { this.filters.push(r => vs.includes(r[k])); return this; },
        insert(v) { this.op = 'insert'; this.value = v; return this; }, update(v) { this.op = 'update'; this.value = v; return this; },
        maybeSingle() { this.one = true; return this; }, single() { this.one = true; return this; }, throwOnError() { return this; },
        then(res, rej) {
          const hit = rows.filter(r => this.filters.every(f => f(r)));
          let data = null, count = null;
          if (this.op === 'select') { data = this.one ? hit[0] || null : hit; count = hit.length; if (this.head) data = null; }
          if (this.op === 'insert') { const row = { id: `${table}-${rows.length + 1}`, ...this.value }; rows.push(row); data = this.one ? row : [row]; }
          if (this.op === 'update') { hit.forEach(r => Object.assign(r, this.value)); data = this.one ? hit[0] || null : hit; }
          return Promise.resolve({ data, count, error: null }).then(res, rej);
        } };
      return q;
    } };
  return db;
}
function makeAsaas(remote = {}) {
  const calls = [];
  const fn = async (path, method = 'GET', body) => {
    calls.push([method, path, body]);
    if (method === 'POST' && path === '/customers') return { id: 'cus_new' };
    if (method === 'POST' && path === '/payments') return { id: 'pay_u1', value: body.value, billingType: body.billingType, status: 'PENDING', dueDate: body.dueDate, invoiceUrl: 'https://asaas.invalid/i/1' };
    if (path.endsWith('/pixQrCode')) return { payload: '000201pix', encodedImage: 'QUJD' };
    const m = /^\/payments\/([^/]+)$/.exec(path);
    if (m && method === 'GET') return remote[m[1]] ?? null;
    if (m && method === 'DELETE') return { deleted: true };
    throw new Error(`Asaas inesperado ${method} ${path}`);
  };
  fn.calls = calls;
  return fn;
}
const ctxOf = (db, asaas, input, over = {}) => ({ admin: db, asaas, env: 'sandbox', input, userId: USER, now: '2026-12-07T15:00:00Z',
  canUseAthlete: async id => id === ATH, isStaff: async () => false, savePayment: async (row, extra) => db.tables.billing_payments.push({ ...row, ...extra }), ...over });
const createInput = { action: 'create', athleteId: ATH, periodId: PER, method: 'PIX', items: [{ itemId: ITEM, size: 'M', quantity: 2, price_cents: 1 }] };

test('criar pedido: preço do banco, cliente da mensalidade, referência "uniforme:" e Pix', async () => {
  const db = makeDb({ billing_subscriptions: [{ env: 'sandbox', athlete_id: ATH, customer_id: 'c1' }], billing_customers: [{ id: 'c1', asaas_id: 'cus_1', name: 'Paula', cpf_cnpj: '22222222222' }],
    uniform_orders: [{ id: ORDER, athlete_id: ATH, status: 'pedido', env: 'sandbox' }] });
  const asaas = makeAsaas();
  const r = await handleUniform(ctxOf(db, asaas, createInput));
  const [name, args] = db.rpcs[0];
  assert.equal(name, 'uniform_order_prepare');
  assert.deepEqual(args.p_items, [{ itemId: ITEM, size: 'M', quantity: 2 }]);
  assert.equal(args.p_env, 'sandbox'); assert.equal(args.p_user, USER);
  const pay = asaas.calls.find(c => c[1] === '/payments')[2];
  assert.equal(pay.customer, 'cus_1');
  assert.equal(pay.value, 328, 'valor do banco (R$ 328,00), não do navegador');
  assert.equal(pay.externalReference, `uniforme:${ORDER}`);
  assert.equal(pay.description, 'Uniformes Apollo | JAN 2027', 'nome padrão do período, sem repetir "Uniformes Apollo"');
  assert.deepEqual([pay.fine.value, pay.interest.value], [0, 0]);
  assert.ok(!asaas.calls.some(c => c[1] === '/customers'), 'reaproveita o cliente do Asaas');
  assert.equal(db.tables.uniform_orders[0].asaas_payment_id, 'pay_u1');
  assert.equal(db.tables.billing_payments[0].kind, 'avulsa');
  assert.equal(db.tables.billing_payments[0].athlete_id, ATH);
  assert.equal(r.pix.payload, '000201pix');
  assert.equal(r.totalCents, 32800);
  assert.equal(db.tables.billing_audit_log[0].action, 'uniform_order');
});

test('criar pedido sem mensalidade: cria cliente pelo responsável, sem notificações do Asaas', async () => {
  const db = makeDb({ athletes: [{ id: ATH, full_name: 'Lucas', birth_date: '2014-01-01', parent_name: 'Paula', parent_cpf: '222.222.222-22' }],
    uniform_orders: [{ id: ORDER, athlete_id: ATH, status: 'pedido', env: 'sandbox' }] });
  const asaas = makeAsaas();
  await handleUniform(ctxOf(db, asaas, { ...createInput, method: 'CREDIT_CARD' }));
  const cust = asaas.calls.find(c => c[1] === '/customers')[2];
  assert.equal(cust.cpfCnpj, '22222222222'); assert.equal(cust.notificationDisabled, true);
  assert.equal(asaas.calls.find(c => c[1] === '/payments')[2].billingType, 'CREDIT_CARD');
  assert.ok(!asaas.calls.some(c => c[1].endsWith('/pixQrCode')), 'cartão não pede QR');
});

test('criar pedido: recusas', async () => {
  // Atleta de outro responsável
  await assert.rejects(handleUniform(ctxOf(makeDb(), makeAsaas(), createInput, { canUseAthlete: async () => false })), /não vinculado/);
  // Recusa do banco (período fechado) aparece para o responsável; nada vai ao Asaas
  const closed = makeDb(); closed.rpcImpl.uniform_order_prepare = () => ({ error: { code: '22023', message: 'As encomendas deste período estão fechadas.' } });
  const a1 = makeAsaas();
  await assert.rejects(handleUniform(ctxOf(closed, a1, createInput)), e => e.userFacing && /fechadas/.test(e.message));
  assert.equal(a1.calls.length, 0);
  // Sem CPF de quem paga: o pedido criado é descartado
  const nocpf = makeDb({ athletes: [{ id: ATH, full_name: 'Lucas', birth_date: '2014-01-01', parent_name: 'Paula' }], uniform_orders: [{ id: ORDER, athlete_id: ATH, status: 'pedido', env: 'sandbox' }] });
  await assert.rejects(handleUniform(ctxOf(nocpf, makeAsaas(), createInput)), /CPF de quem paga/);
  assert.equal(nocpf.tables.uniform_orders[0].status, 'cancelado');
  // Limite diário
  const busy = makeDb({ billing_audit_log: Array.from({ length: 20 }, () => ({ env: 'sandbox', action: 'uniform_order', actor: USER })) });
  await assert.rejects(handleUniform(ctxOf(busy, makeAsaas(), createInput)), /Muitos pedidos/);
  await assert.rejects(handleUniform(ctxOf(makeDb(), makeAsaas(), { ...createInput, method: 'BOLETO' })), /Pix ou cartão/);
});

test('pagar de novo e cancelar', async () => {
  const order = { id: ORDER, athlete_id: ATH, status: 'pedido', method: 'PIX', total_cents: 32800, env: 'sandbox', asaas_payment_id: 'pay_u1' };
  // Ainda em aberto: devolve o QR
  let db = makeDb({ uniform_orders: [{ ...order }] });
  let r = await handleUniform(ctxOf(db, makeAsaas({ pay_u1: { status: 'PENDING', value: 328, invoiceUrl: 'https://asaas.invalid/i/1' } }), { action: 'pay', orderId: ORDER }));
  assert.equal(r.pix.payload, '000201pix');
  // Já pago no Asaas: dá a baixa sem esperar o aviso
  db = makeDb({ uniform_orders: [{ ...order }] });
  r = await handleUniform(ctxOf(db, makeAsaas({ pay_u1: { status: 'RECEIVED', value: 328 } }), { action: 'pay', orderId: ORDER }));
  assert.equal(r.status, 'pago');
  assert.deepEqual(db.rpcs[0], ['uniform_order_sync', { p_payment: 'pay_u1', p_status: 'RECEIVED', p_value_cents: 32800 }]);
  // Responsável cancela pedido não pago: a cobrança some do Asaas
  db = makeDb({ uniform_orders: [{ ...order }] });
  const asaas = makeAsaas({ pay_u1: { status: 'PENDING', value: 328 } });
  await handleUniform(ctxOf(db, asaas, { action: 'cancel', orderId: ORDER }));
  assert.ok(asaas.calls.some(c => c[0] === 'DELETE' && c[1] === '/payments/pay_u1'));
  assert.equal(db.tables.uniform_orders[0].status, 'cancelado');
  assert.equal(db.tables.uniform_orders[0].cancel_reason, 'Cancelado pelo atleta ou responsável');
  // Pago enquanto cancelava: não cancela
  db = makeDb({ uniform_orders: [{ ...order }] });
  await assert.rejects(handleUniform(ctxOf(db, makeAsaas({ pay_u1: { status: 'CONFIRMED', value: 328 } }), { action: 'cancel', orderId: ORDER })), /já foi pago/);
  assert.equal(db.tables.uniform_orders[0].status, 'pedido', 'a baixa vem pela função do banco');
  // Equipe de Mensalidades cancela; quem não é responsável pelo atleta nem da equipe, não
  db = makeDb({ uniform_orders: [{ ...order }] });
  await handleUniform(ctxOf(db, makeAsaas({ pay_u1: { status: 'PENDING' } }), { action: 'cancel', orderId: ORDER }, { canUseAthlete: async () => false, isStaff: async () => true }));
  assert.equal(db.tables.uniform_orders[0].cancel_reason, 'Cancelado pela administração');
  db = makeDb({ uniform_orders: [{ ...order }] });
  await assert.rejects(handleUniform(ctxOf(db, makeAsaas(), { action: 'cancel', orderId: ORDER }, { canUseAthlete: async () => false })), /não vinculado/);
  // Pedido de outro ambiente não existe aqui
  db = makeDb({ uniform_orders: [{ ...order, env: 'production' }] });
  await assert.rejects(handleUniform(ctxOf(db, makeAsaas(), { action: 'pay', orderId: ORDER })), /não encontrado/);
});

// ---- Telas ---------------------------------------------------------------------------------
const read = f => readFileSync(f, 'utf8');
test('Atleta Apollo: Uniformes em destaque na Início (não mais em Mensalidades), com a frase de período fechado', () => {
  const html = read('app-atleta/index.html'), live = read('js/athlete-live.js'), ui = read('js/portal-uniforms.js');
  assert.match(html, /<script src="(?:\.\.\/)?js\/portal-uniforms\.js\?v=\d+"><\/script>/);
  assert.ok(html.indexOf('portal-uniforms.js') < html.indexOf('athlete-live.js'), 'carrega antes da tela');
  assert.match(live, /function portalHome[\s\S]*?PortalUniforms\?\.home/, 'cartão na Início');
  assert.doesNotMatch(live.slice(live.indexOf('function portalPayments'), live.indexOf('function portalPaymentHistory')), /PortalUniforms/, 'fora de Mensalidades');
  assert.ok(ui.includes('Aguarde a abertura das encomendas pela administração para fazer a compra do seu uniforme'));
  assert.match(ui, /rpc\('uniform_portal'\)/);
  assert.match(ui, /functions\.invoke\('uniform-order'/);
  assert.match(ui, /action: 'pay', orderId: state\.watch/, '"Já paguei" confere no Asaas');
  assert.doesNotMatch(ui, /price_cents\s*:/, 'a tela não manda preço ao servidor');
});
test('Huddle: página Uniformes com a permissão de Mensalidades e exportações sem dados pessoais', () => {
  const core = read('js/core.js'), main = read('js/main.js'), index = read('index.html'), page = read('js/uniforms-page.js');
  assert.match(core, /\{ id: 'uniformes'[^}]*derived: 'billing'/, 'técnico não vê: deriva de Mensalidades');
  assert.match(main, /uniformes: renderUniforms/);
  assert.match(index, /<script src="js\/uniforms-page\.js\?v=\d+"><\/script>/);
  assert.match(page, /uniform_size_grid/);
  assert.match(page, /uniform_order_set_status/);
  assert.doesNotMatch(page, /cpf|parent_phone|\bphone\b/i, 'nada de CPF ou telefone na página nem na lista do fornecedor');
});

test('cobrança criada e não ligada ao pedido é removida no Asaas', async () => {
  const db = makeDb({ billing_subscriptions: [{ env: 'sandbox', athlete_id: ATH, customer_id: 'c1' }], billing_customers: [{ id: 'c1', asaas_id: 'cus_1' }],
    uniform_orders: [{ id: ORDER, athlete_id: ATH, status: 'pedido', env: 'sandbox' }] });
  const from = db.from.bind(db);
  db.from = t => { const q = from(t); if (t === 'uniform_orders') { const u = q.update.bind(q); q.update = v => { if (v.asaas_payment_id) throw new Error('falha ao gravar'); return u(v); }; } return q; };
  const asaas = makeAsaas();
  await assert.rejects(handleUniform(ctxOf(db, asaas, createInput)), /falha ao gravar/);
  assert.ok(asaas.calls.some(c => c[0] === 'DELETE' && c[1] === '/payments/pay_u1'), 'cobrança solta removida');
  assert.equal(db.tables.uniform_orders[0].status, 'cancelado');
});

test('Huddle: nome do período é automático ("Uniformes Apollo | JAN 2027") e a previsão é de entrega', async () => {
  const src = read('js/uniforms-page.js');
  const { default: vm } = await import('node:vm');
  const fn = src.slice(src.indexOf('const UNI_MONTHS'), src.indexOf('const uniTeams'));
  const ctx = { UNI: { periods: [] }, uniToday: () => '2027-01-15' };
  vm.runInNewContext(fn + ';this.uniAutoTitle = uniAutoTitle;', ctx);
  assert.equal(ctx.uniAutoTitle(), 'Uniformes Apollo | JAN 2027');
  assert.equal(ctx.uniAutoTitle(null, '2026-12-07'), 'Uniformes Apollo | DEZ 2026');
  ctx.UNI.periods = [{ id: 'a', title: 'Uniformes Apollo | JAN 2027' }, { id: 'b', title: 'Uniformes Apollo | JAN 2027 (2)' }];
  assert.equal(ctx.uniAutoTitle(), 'Uniformes Apollo | JAN 2027 (3)', 'segundo período no mesmo mês');
  assert.equal(ctx.uniAutoTitle('a'), 'Uniformes Apollo | JAN 2027', 'o próprio período não conta como repetido');
  assert.match(src, /id="uniPTitle"[^>]*readonly/, 'nome não é digitado');
  assert.ok(src.includes('if (!id) row.title = uniAutoTitle();'), 'período novo nasce com o nome padrão');
  assert.ok(src.includes('opening && !p.opened_at ? { status: v, title: uniAutoTitle(p.id) }'), 'na primeira abertura o nome vai para o mês da abertura');
  for (const f of ['js/uniforms-page.js', 'js/portal-uniforms.js']) {
    assert.doesNotMatch(read(f), /prazo de produ|produzido/i, f);
    assert.match(read(f), /Previsão de entrega/, f);
    assert.doesNotMatch(read(f), /production_days/, f + ': previsão é data (delivery_on), não dias');
  }
  const css = read('uniformes.css');
  assert.doesNotMatch(css.match(/\.uni-teams\{[^}]*\}/)[0], /max-height|overflow/, 'lista de equipes sem rolagem própria');
});
