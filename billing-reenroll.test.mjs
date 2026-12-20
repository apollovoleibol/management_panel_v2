// Mensalidade 2027 gerada pela rematrícula confirmada: recorrência a partir de fevereiro e janeiro com a taxa abatida.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createSeasonBilling, januaryDue, payerOf, REENROLL_FEE_CENTS } from './supabase/functions/_shared/billing-reenroll.mjs';
import { revalidatePayment } from './supabase/functions/_shared/billing-payment.mjs';
import { calculateQuote } from './supabase/functions/_shared/billing-rules.mjs';
import { CONTRACT_VERSION } from './supabase/functions/_shared/enrollment.mjs';
import { paymentKind, januaryReenrollmentId } from './supabase/functions/_shared/billing-kind.mjs';

const RID = '11111111-2222-4333-8444-555555555555';
const POLICY = { enabled: true, methods: { PIX: 0, CREDIT_CARD: 0 }, graceDays: 0, fine: { type: 'PERCENTAGE', value: 2 }, tiers: [{ fromDay: 1, rate: 1, period: 'month' }], punctuality: 5 };
const MINOR = { id: 'ath-1', full_name: 'Ana Souza', is_active: true, cpf: null, parent_name: 'Marta Souza', parent_cpf: '529.982.247-25', parent_email: 'm@x.invalid', parent_phone: '(11) 98888-7777' };

function harness({ athlete = MINOR, fee = 18990, open = null, held = false, claim = true, fail = {}, row = {} } = {}) {
  const calls = [], state = { finish: null, subs: [], january: null, uncertain: null, discarded: null, audit: [] };
  const store = {
    claim: async id => claim ? { id, athlete_id: athlete?.id, season: 2027, offer_key: 'adulto-2x-2027', ...row } : null,
    context: async () => ({ athlete, offer: { fee_cents: fee, team_id: 't', freq: '2x por semana', season: 2027 }, teamName: 'Adulto Misto',
      label: '2x por semana - R$ 189,90 - sem taxa de matrícula', dueDay: 10, policy: { version: 2, policy: POLICY }, openSubscription: open, heldPackage: held }),
    ensureCustomer: async payer => { calls.push(['customer', payer.doc]); return { id: 'cust-1', asaas_id: 'cus_1' }; },
    insertSubscription: async v => { const s = { id: 'sub-1', ...v }; state.subs.push(s); return s; },
    activateSubscription: async (id, asaasId) => calls.push(['activate', id, asaasId]),
    discardSubscription: async id => { state.discarded = id; },
    uncertain: async (id, msg) => { state.uncertain = [id, msg]; },
    saveJanuary: async (row, extra) => { state.january = { ...row, ...extra }; },
    finish: async (id, status, error, subId) => { state.finish = { id, status, error, subId }; },
    audit: async row => state.audit.push(row),
  };
  const provider = { post: async (path, body) => {
    calls.push([path, body]);
    if (fail[path]) throw new Error(fail[path]);
    return path === '/subscriptions' ? { id: 'sub_asaas' } : { id: 'pay_jan', value: body.value, billingType: 'PIX', status: 'PENDING', dueDate: body.dueDate, invoiceUrl: 'https://www.asaas.com/i/x' };
  } };
  return { calls, state, run: (today = '2026-12-10') => createSeasonBilling({ store, provider, reenrollmentId: RID, today, env: 'production' }) };
}

test('rematrícula confirmada: Pix mensal a partir de fevereiro e janeiro = plano − R$ 40', async () => {
  const h = harness(), out = await h.run();
  assert.equal(out.status, 'criada');
  const [sub] = h.state.subs;
  assert.equal(sub.base_cents, 18990); assert.equal(sub.method, 'PIX'); assert.equal(sub.not_before, '2027-02-01'); assert.equal(sub.reenrollment_id, RID);
  const subCall = h.calls.find(c => c[0] === '/subscriptions')[1];
  assert.equal(subCall.nextDueDate, '2027-02-10', 'recorrência começa em fevereiro'); assert.equal(subCall.value, 189.9); assert.equal(subCall.billingType, 'PIX');
  const jan = h.calls.find(c => c[0] === '/payments')[1];
  assert.equal(jan.value, 149.9, '189,90 − 40,00'); assert.equal(jan.dueDate, '2027-01-18', 'janeiro/2027 vence excepcionalmente no dia 18'); assert.equal(jan.externalReference, `jan:${RID}`);
  assert.equal(jan.fine.value, 0); assert.equal(jan.interest.value, 0, 'encargos pelo motor próprio, não pelo Asaas');
  assert.equal(h.state.january.base_cents, 14990); assert.equal(h.state.january.subscription_id, 'sub-1'); assert.equal(h.state.january.kind, 'mensalidade');
  assert.equal(h.state.january.reference_month, '2027-01-01'); assert.deepEqual(h.state.january.policy_snapshot, POLICY);
  assert.deepEqual(h.state.finish, { id: RID, status: 'criada', error: null, subId: 'sub-1' });
  assert.equal(h.state.audit[0].detail.source, 'rematricula');
});

test('matrícula do zero (095): janeiro já pago inteiro na matrícula não é cobrado de novo; recorrente a partir de fevereiro', async () => {
  const h = harness({ row: { is_new: true, fee_due_cents: 18990 } }), out = await h.run();
  assert.equal(out.status, 'criada');
  assert.equal(h.calls.filter(c => c[0] === '/payments').length, 0, 'sem cobrança de janeiro');
  assert.equal(h.calls.find(c => c[0] === '/subscriptions')[1].nextDueDate, '2027-02-10');
  // 107: a primeira mensalidade paga agora é proporcional (menor que o plano); mesmo assim janeiro não sai de novo
  const hp = harness({ row: { is_new: true, fee_due_cents: 6294 } }); await hp.run();
  assert.equal(hp.calls.filter(c => c[0] === '/payments').length, 0, 'proporcional: sem cobrança do saldo de janeiro');
  // Equipe que começa depois de janeiro: a 1ª mensalidade (proporcional) é a do mês da entrada; a integral começa no mês seguinte
  const hm = harness({ athlete: { ...MINOR, joined_at: '2027-03-06' }, row: { is_new: true, fee_due_cents: 5000 } }); await hm.run();
  assert.equal(hm.calls.find(c => c[0] === '/subscriptions')[1].nextDueDate, '2027-04-10');
  assert.equal(hm.calls.filter(c => c[0] === '/payments').length, 0);
  // Rematrícula com a taxa registrada como valor pago (fee_due_cents = 4000): janeiro = plano − 40, como antes
  const h2 = harness({ row: { is_new: false, fee_due_cents: 4000 } }); await h2.run();
  assert.equal(h2.calls.find(c => c[0] === '/payments')[1].value, 149.9);
});

test('quem paga: o responsável do menor; o próprio atleta adulto', async () => {
  assert.equal(payerOf(MINOR).doc, '52998224725'); assert.equal(payerOf(MINOR).name, 'Marta Souza');
  const adult = { id: 'a2', full_name: 'Bruno Lima', is_active: true, cpf: '111.444.777-35', parent_name: '', email: 'b@x.invalid', phone: '11977776666' };
  assert.deepEqual(payerOf(adult), { name: 'Bruno Lima', doc: '11144477735', email: 'b@x.invalid', phone: '11977776666' });
  const h = harness({ athlete: adult }); await h.run(); assert.deepEqual(h.calls[0], ['customer', '11144477735']);
});

test('confirmação depois do dia 10 de janeiro: janeiro vence em 3 dias, nunca some', async () => {
  assert.equal(januaryDue(2027, 10, '2026-12-10'), '2027-01-18');
  assert.equal(januaryDue(2027, 10, '2027-01-18'), '2027-01-21');
  assert.equal(januaryDue(2028, 10, '2027-12-10'), '2028-01-10', 'a exceção do dia 18 vale só para janeiro/2027');
  const h = harness(); await h.run('2027-01-20');
  assert.equal(h.calls.find(c => c[0] === '/payments')[1].dueDate, '2027-01-23');
  assert.equal(h.calls.find(c => c[0] === '/subscriptions')[1].nextDueDate, '2027-02-10');
});

test('rodar de novo não cria nada: a rematrícula já foi tomada', async () => {
  const h = harness({ claim: false }), out = await h.run();
  assert.equal(out.status, 'skipped'); assert.equal(h.calls.length, 0); assert.equal(h.state.finish, null);
});

test('dados faltando ou mensalidade existente: erro, nada no Asaas, dá para tentar de novo', async () => {
  for (const [opts, msg] of [[{ athlete: { ...MINOR, parent_cpf: '123' } }, /CPF/], [{ open: { id: 'x' } }, /já tem uma mensalidade/], [{ held: true }, /pacote/], [{ fee: 0 }, /plano válido/]]) {
    const h = harness(opts), out = await h.run();
    assert.equal(out.status, 'erro'); assert.match(out.error, msg); assert.equal(h.calls.filter(c => c[0].startsWith('/')).length, 0);
    assert.equal(h.state.finish.status, 'erro'); assert.equal(h.state.subs.length, 0);
  }
});

test('falha no Asaas depois de gravar a mensalidade: incerta, sem nova tentativa automática', async () => {
  const h = harness({ fail: { '/subscriptions': 'timeout' } }), out = await h.run();
  assert.equal(out.status, 'incerto'); assert.deepEqual(h.state.uncertain, ['sub-1', 'timeout']); assert.equal(h.state.finish.status, 'incerto');
  const j = harness({ fail: { '/payments': 'Asaas: 500' } }), o2 = await j.run();
  assert.equal(o2.status, 'incerto'); assert.match(j.state.finish.error, /^Mensalidade criada no Asaas, mas Asaas: 500/);
});

function january({ today, remote = {}, sub = {} } = {}) {
  const row = { id: 'local', env: 'production', status: 'PENDING', asaas_payment_id: 'pay_jan', subscription_id: 'sub-1', base_cents: 14990, policy_snapshot: POLICY };
  let r = { id: 'pay_jan', billingType: 'PIX', status: 'PENDING', value: 149.9, dueDate: '2027-01-11', externalReference: `jan:${RID}`, invoiceUrl: 'https://www.asaas.com/i/x', ...remote };
  const events = [];
  const store = { claim: async () => row, subscription: async () => ({ env: 'production', asaas_subscription_id: 'sub_asaas', method: 'PIX', status: 'canceled', base_cents: 18990, reenrollment_id: RID, ...sub }),
    markUpdating: async () => events.push('updating'), finish: async (p, l, c) => { Object.assign(row, c); return { id: row.id }; }, recordStatus: async () => {}, uncertain: async () => {}, release: async () => {} };
  const provider = { get: async () => ({ ...r }), update: async (id, b) => { events.push('write'); r = { ...r, ...b }; return r; }, pix: async () => ({ payload: 'PIX' }) };
  return { events, run: () => revalidatePayment({ store, provider, paymentId: 'local', env: 'production', today }) };
}

test('janeiro usa o motor das mensalidades: em dia mantém o valor (e o Pix), atrasado perde a pontualidade e tem multa e juros', async () => {
  const onTime = january({ today: '2027-01-11' }), a = await onTime.run();
  assert.equal(a.quote.value_cents, 14990); assert.deepEqual(onTime.events, [], 'em dia: nenhuma alteração no Asaas, mesmo código Pix');
  const late = january({ today: '2027-02-10' }), b = await late.run();
  // 149,90 + 5% = 157,40 (integral do saldo); multa 2% = 3,14; juros 1% a.m. por 30 dias = 1,57
  assert.equal(b.quote.base_cents, 14990, 'a base continua o saldo: o próximo recálculo não acumula');
  assert.equal(b.quote.principal_cents, 15740); assert.equal(b.quote.fine_cents, 314); assert.equal(b.quote.value_cents, 15740 + 314 + b.quote.interest_cents);
  assert.ok(late.events.includes('write'));
  const cartao = january({ today: '2027-01-11', sub: { method: 'CREDIT_CARD', status: 'active' } }), c = await cartao.run();
  assert.equal(c.quote.value_cents, 14990, 'família que passou para o cartão: janeiro continua sendo o Pix avulso do saldo');
});

test('janeiro de outra rematrícula ou com assinatura do Asaas não passa pelo atalho', async () => {
  await assert.rejects(() => january({ today: '2027-01-11', sub: { reenrollment_id: '99999999-2222-4333-8444-555555555555' } }).run(), /Vínculo/);
  await assert.rejects(() => january({ today: '2027-01-11', remote: { externalReference: 'avulsa:x' } }).run(), /Vínculo/);
});

test('webhook reconhece o janeiro: tipo mensalidade, atleta pela rematrícula, sem consultar o Pix Automático', () => {
  assert.equal(paymentKind({ externalReference: `jan:${RID}` }), 'mensalidade');
  assert.equal(januaryReenrollmentId(`jan:${RID}`), RID); assert.equal(januaryReenrollmentId(`reenroll:${RID}`), null);
  const wh = readFileSync('./supabase/functions/billing-webhook/index.ts', 'utf8');
  assert.match(wh, /\/\^\(reenroll\(-debt\)\?\|avulsa\|jan\|uniforme\|peneira\):\//);
  assert.match(wh, /reenrollmentId\(p\.externalReference\) \|\| januaryReenrollmentId\(p\.externalReference\)/);
});

test('taxa abatida = taxa do contrato e da migração 069; função agendada e protegida', () => {
  const { TEMPORADA } = createRequire(import.meta.url)('./js/contrato-2027.js');
  assert.equal(REENROLL_FEE_CENTS, TEMPORADA.taxa);
  assert.match(readFileSync('./supabase/migrations/069_rematricula_taxa_asaas.sql', 'utf8'), /reenroll_fee_cents\(\) returns integer language sql immutable set search_path = '' as \$\$ select 4000 \$\$/);
  const m = readFileSync('./supabase/migrations/075_mensalidade_pela_rematricula.sql', 'utf8');
  assert.match(m, /cron\.schedule\('billing-reenroll', '\*\/5 \* \* \* \*'/); assert.match(m, /name = 'billing_job_token'/);
  assert.match(m, /create unique index if not exists billing_subscriptions_reenrollment/);
  assert.match(readFileSync('./supabase/config.toml', 'utf8'), /\[functions\.billing-reenroll\]\s*\nverify_jwt = false/);
  const fn = readFileSync('./supabase/functions/billing-reenroll/index.ts', 'utf8');
  assert.match(fn, /auto_reenroll_billing !== true\) return response\(200, \{ processed: 0, off: true, customers \}\)/, 'só gera mensalidade com o interruptor ligado (o pagador sincroniza sempre)');
  assert.match(fn, /\.is\('billing_status', null\)\.eq\('status', 'concluida'\)\.not\('confirmed_at', 'is', null\)/);
  assert.match(readFileSync('./supabase/migrations/073_mensalidades_huddle.sql', 'utf8'), /'auto_reenroll_billing', coalesce\(\(p_settings->>'auto_reenroll_billing'\)::boolean, false\)/, 'o interruptor sobrevive ao salvar Configurações');
});

test('contrato 2027 v2: mesma versão no texto, no servidor e na matrícula; janeiro e isento como no sistema', () => {
  const { CONTRATO_VERSION, TEMPORADA, contratoHtml } = createRequire(import.meta.url)('./js/contrato-2027.js');
  assert.equal(CONTRATO_VERSION, 'contrato-2027-v2');
  assert.equal(CONTRACT_VERSION, CONTRATO_VERSION, 'a matrícula de atleta novo exige a mesma versão do contrato');
  assert.match(readFileSync('./supabase/migrations/092_contrato_2027_v2.sql', 'utf8'), new RegExp(`select '${CONTRATO_VERSION}'::text`));
  const text = h => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const brl = c => `R\\$\\s${(c / 100).toFixed(2).replace('.', ',')}`;
  const blank = text(contratoHtml({}));
  // Janeiro em atraso (item 2.2 e Anexo II) = o que o motor cobra: (plano − taxa) + pontualidade, sem multa nem juros no dia
  const saldo = 10000 - TEMPORADA.taxa, late = calculateQuote(saldo, 'PIX', POLICY, 1).principalCents;
  assert.match(blank, new RegExp(`saldo é de ${brl(saldo)} pago até o dia 10, ou ${brl(late)}`));
  assert.equal(TEMPORADA.janeiroTardio, 3); assert.equal(januaryDue(2027, 10, '2027-01-20'), '2027-01-23', 'saldo de janeiro vence 3 dias depois da confirmação tardia');
  assert.doesNotMatch(blank, /chave apollovoleibol|comprovante anexado/, 'a taxa é paga pelo Pix gerado no formulário');
  assert.match(blank, /quando a CONTRATADA o disponibilizar, Pix Automático/);
  assert.match(blank, /2\.7\. Matrícula de atleta novo/);
  assert.doesNotMatch(blank, /abatido da mensalidade seguinte/, 'treino cancelado tem reposição, sem abatimento');
  // Isento: o Quadro-Resumo não mostra taxa nem mensalidade a pagar
  const turma = { label: 'Collins', location: 'PUC', days: 'Sexta', time: '20h–22h', freq: '1x por semana', fee_cents: 10490 };
  const isento = text(contratoHtml({ minor: false, turma, isento: true }));
  assert.match(isento, /Mensalidade Isento\(a\)/); assert.match(isento, /Taxa de rematrícula Isento\(a\)/);
  assert.doesNotMatch(isento, /Pagamento até o vencimento R\$/, 'o Quadro-Resumo do isento não tem valor a pagar');
  const pagante = text(contratoHtml({ minor: false, turma }));
  assert.match(pagante, /Taxa de rematrícula R\$\s40,00 , por Pix gerado no formulário de rematrícula/); assert.match(pagante, /Pagamento até o vencimento R\$\s104,90/);
});
