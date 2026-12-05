// Executa billing-asaas/index.ts com banco e Asaas falsos para provar as proteções da administração.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');
// Os módulos ESM precisam ser carregados antes de qualquer import() dinâmico.
const guard = require('./supabase/functions/_shared/billing-guard.mjs');
const rules = require('./supabase/functions/_shared/billing-rules.mjs');
const due = require('./supabase/functions/_shared/billing-due.mjs');

const source = stripTypeScriptTypes(fs.readFileSync(`${__dirname}/supabase/functions/billing-asaas/index.ts`, 'utf8').replace(/^import .*;\r?\n/gm, ''));
const ORIGIN = 'https://apollovoleibol.github.io';
const token = aal => `h.${Buffer.from(JSON.stringify({ aal })).toString('base64url')}.s`;
const policy = (extra = {}) => ({ enabled: false, methods: { PIX: 0, CREDIT_CARD: 0 }, graceDays: 0, fine: { type: 'PERCENTAGE', value: 2 }, tiers: [{ fromDay: 1, rate: 1, period: 'month' }], ...extra });

function harness({ production = false, edit = true, athlete, rule = policy(), counts = { user: 0, day: 0 }, dbError = null, openSubscription = false } = {}) {
  const state = { audit: [], inserted: [], athleteQueries: 0, providerCalls: [] };
  const athleteRow = athlete === undefined ? { id: 'a1', full_name: 'Ana', payment_plan: 'Pacote Adulto R$ 190,00', cpf: '111.222.333-96', parent_cpf: '529.982.247-25' } : athlete;
  function from(table) {
    const q = { table, op: 'select', filters: {}, headCount: false,
      select(_cols, options) { if (options?.head) this.headCount = true; return this; },
      eq(k, v) { this.filters[k] = v; return this; }, in(k, v) { this.filters[k] = v; return this; }, is(k, v) { this.filters[k] = v; return this; },
      gte(k, v) { this.since = v; return this; }, order() { return this; }, limit() { return this; },
      maybeSingle() { this.single = true; return this; }, single() { this.single = true; return this; }, throwOnError() { this.throws = true; return this; },
      insert(v) { this.op = 'insert'; this.value = v; return this; }, update(v) { this.op = 'update'; this.value = v; return this; },
      upsert(v) { this.op = 'insert'; this.value = v; return this; },
      then(resolve, reject) {
        try {
          if (dbError && table === 'athletes') throw dbError;
          let data = null, count = null;
          if (table === 'athletes') { state.athleteQueries++; data = athleteRow; }
          else if (table === 'billing_policy_versions') data = { version: 3, policy: rule };
          else if (table === 'billing_audit_log') {
            if (this.op === 'insert') { state.audit.push(this.value); data = [this.value]; }
            else if (this.headCount) count = this.filters.actor ? counts.user : counts.day;
          } else if (table === 'billing_subscriptions') {
            if (this.op === 'insert') { const row = { id: 'sub-1', ...this.value }; state.inserted.push(row); data = row; }
            else data = openSubscription ? [{ id: 'open' }] : [];
          } else if (table === 'billing_customers') {
            if (this.op === 'insert') data = { id: 'cust-1', ...this.value };
            else data = null;
          }
          return Promise.resolve({ data, count, error: null }).then(resolve, reject);
        } catch (error) { return Promise.reject(error).then(resolve, reject); }
      } };
    return q;
  }
  const env = { ASAAS_BASE_URL: production ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3', ASAAS_API_KEY: 'k', SUPABASE_URL: 'https://x.invalid',
    SUPABASE_PUBLISHABLE_KEYS: '{"default":"pub"}', SUPABASE_SECRET_KEYS: '{"default":"sec"}' };
  let handle;
  const createClient = (_url, key) => key === 'pub'
    ? { auth: { getUser: async () => ({ data: { user: { id: 'staff-1' } } }) }, rpc: async () => ({ data: { pages: { billing: { edit } } } }) }
    : { from };
  vm.runInNewContext(source, { Response, Request, Date, AbortSignal, URL, console: { error() {}, log() {} },
    fetch: async url => { state.providerCalls.push(String(url)); return new Response('{}', { status: 500 }); }, createClient, LOGO_BASE64: '',
    firstDue: due.firstDue, seasonNotBefore: due.seasonNotBefore, todayBrt: due.todayBrt, calculateQuote: rules.calculateQuote, validatePolicy: rules.validatePolicy, mergePayment: async () => {}, assertEnabled: () => {}, finishReplacement: async () => {},
    UserError: guard.UserError, publicMessage: guard.publicMessage, assertValueWithinLimits: guard.assertValueWithinLimits, limitsFrom: guard.limitsFrom,
    assertPayer: guard.assertPayer, assertPolicyWithinLimits: guard.assertPolicyWithinLimits, hasSecondFactor: guard.hasSecondFactor,
    mfaRequired: guard.mfaRequired, rateFrom: guard.rateFrom, assertUnderRate: guard.assertUnderRate,
    Deno: { env: { get: key => env[key] }, serve: h => { handle = h; } } });
  const body = (overrides = {}) => ({ action: 'create', athleteId: 'a1', valueCents: 19000, dueDay: 10, description: 'Mensalidade Apollo · Ana',
    payer: { name: 'Maria', cpfCnpj: '529.982.247-25', email: 'm@x.invalid', phone: '41999990000' }, ...overrides });
  const send = async (payload, aal = 'aal2') => {
    const reply = await handle(new Request('https://x.invalid', { method: 'POST', headers: { Origin: ORIGIN, Authorization: `Bearer ${token(aal)}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }));
    return { status: reply.status, json: await reply.json() };
  };
  return { state, body, send };
}

test('creation succeeds for the registered guardian, records the payer check and the audit trail', async () => {
  const h = harness();
  const reply = await h.send(h.body());
  assert.equal(reply.status, 200); assert.equal(reply.json.awaitingChoice, true);
  assert.equal(h.state.inserted[0].payer_check, 'match'); assert.equal(h.state.inserted[0].payer_override_reason, null);
  assert.equal(h.state.audit.length, 1);
  assert.deepEqual({ actor: h.state.audit[0].actor, action: h.state.audit[0].action, value: h.state.audit[0].value_cents, sub: h.state.audit[0].subscription_id },
    { actor: 'staff-1', action: 'create', value: 19000, sub: 'sub-1' });
  assert.equal(h.state.providerCalls.length, 0);
});
test('only users with edit permission on Mensalidades can create', async () => {
  const h = harness({ edit: false });
  assert.equal((await h.send(h.body())).status, 403); assert.equal(h.state.inserted.length, 0); assert.equal(h.state.audit.length, 0);
});
test('production requires the second factor; sandbox does not', async () => {
  const prod = harness({ production: true });
  const refused = await prod.send(prod.body(), 'aal1');
  assert.equal(refused.status, 403); assert.equal(refused.json.code, 'MFA_REQUIRED'); assert.equal(prod.state.inserted.length, 0); assert.equal(prod.state.athleteQueries, 0);
  for (const aal of ['aal2']) assert.equal((await harness({ production: true }).send(harness().body(), aal)).status, 200);
  const sandbox = harness(); assert.equal((await sandbox.send(sandbox.body(), 'aal1')).status, 200);
  const cancel = harness({ production: true }); assert.equal((await cancel.send({ action: 'cancel', id: 'sub-1' }, 'aal1')).json.code, 'MFA_REQUIRED');
});
test('value above the absolute cap or twice the package is refused before anything is stored', async () => {
  for (const [valueCents, message] of [[100001, /limite de R\$ 1000,00/], [2147483647, /limite/], [38001, /dobro do pacote/]]) {
    const h = harness(); const reply = await h.send(h.body({ valueCents, baseOverrideReason: 'bolsa' }));
    assert.equal(reply.status, 400); assert.match(reply.json.error, message); assert.equal(h.state.inserted.length, 0);
  }
  const ok = harness(); assert.equal((await ok.send(ok.body({ valueCents: 38000, baseOverrideReason: 'dois treinos' }))).status, 200);
});
test('a payer that is neither the athlete nor the registered guardian needs a stated reason', async () => {
  const h = harness(); const other = { name: 'Tio', cpfCnpj: '390.533.447-05', email: '', phone: '' };
  const refused = await h.send(h.body({ payer: other }));
  assert.equal(refused.status, 400); assert.match(refused.json.error, /Informe o motivo/); assert.equal(h.state.inserted.length, 0);
  const allowed = await h.send(h.body({ payer: other, payerOverrideReason: 'O tio paga a mensalidade' }));
  assert.equal(allowed.status, 200); assert.equal(h.state.inserted[0].payer_check, 'mismatch'); assert.equal(h.state.inserted[0].payer_override_reason, 'O tio paga a mensalidade');
  assert.equal(h.state.audit[0].detail.payer_override, true);
});
test('an athlete without any CPF on file blocks creation until the CPF is registered', async () => {
  for (const extra of [{}, { payerOverrideReason: 'A avó paga' }]) {
    const h = harness({ athlete: { id: 'a1', full_name: 'Ana', payment_plan: 'R$ 190,00', cpf: null, parent_cpf: '' } });
    const reply = await h.send(h.body(extra));
    assert.equal(reply.status, 400); assert.match(reply.json.error, /Cadastre o CPF no atleta/);
    assert.equal(h.state.inserted.length, 0); assert.equal(h.state.audit.length, 0); assert.equal(h.state.providerCalls.length, 0);
  }
});
test('creation volume is limited and the blocked attempt is audited', async () => {
  for (const counts of [{ user: 300, day: 0 }, { user: 0, day: 400 }]) {
    const h = harness({ counts }); const reply = await h.send(h.body());
    assert.equal(reply.status, 400); assert.match(reply.json.error, /demais hoje/); assert.equal(h.state.inserted.length, 0);
    assert.deepEqual(h.state.audit.map(r => r.action), ['create_blocked']);
  }
  const edge = harness({ counts: { user: 299, day: 399 } }); assert.equal((await edge.send(edge.body())).status, 200);
});
test('a saved policy above the legal limits stops creation', async () => {
  for (const extra of [{ tiers: [{ fromDay: 1, rate: 5, period: 'month' }] }, { methods: { PIX: 0, CREDIT_CARD: 50 } }]) {
    const h = harness({ rule: policy(extra) }); const reply = await h.send(h.body());
    assert.equal(reply.status, 400); assert.equal(h.state.inserted.length, 0);
  }
});
test('internal and database errors never reach the browser', async () => {
  const h = harness({ dbError: new Error('permission denied for table athletes (SQLSTATE 42501)') });
  const reply = await h.send(h.body());
  assert.equal(reply.status, 502); assert.equal(reply.json.error, guard.GENERIC_ERROR); assert.doesNotMatch(JSON.stringify(reply.json), /permission|SQLSTATE|athletes/);
});
test('an athlete that already has an open charge is refused without leaking details', async () => {
  const h = harness({ openSubscription: true }); const reply = await h.send(h.body());
  assert.equal(reply.status, 409); assert.equal(h.state.inserted.length, 0);
});
