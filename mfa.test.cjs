const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const mfaSource = fs.readFileSync('js/mfa.js', 'utf8');
const pageSource = fs.readFileSync('js/billing-page.js', 'utf8');
const invokeSource = pageSource.slice(pageSource.indexOf('async function billingErrorCode'), pageSource.indexOf('async function billingForm'));

function mfaClient({ level = 'aal1', totp = [], all = [], enrollError = null, verifyError = null } = {}) {
  const calls = { unenroll: [], enroll: [], verify: [] };
  return { calls, auth: {
    getSession: async () => ({ data: { session: { access_token: 'novo-token' } } }),
    mfa: {
      getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: level }, error: null }),
      listFactors: async () => ({ data: { totp, all }, error: null }),
      unenroll: async arg => { calls.unenroll.push(arg.factorId); return { error: null }; },
      enroll: async arg => { calls.enroll.push(arg); return enrollError ? { data: null, error: enrollError } : { data: { id: 'f-new', totp: { qr_code: 'data:image/svg+xml;utf8,<svg/>', secret: 'ABCD' } }, error: null }; },
      challengeAndVerify: async arg => { calls.verify.push(arg); return { error: verifyError }; },
    } } };
}
const load = () => { const context = vm.createContext({ Date, Math, String, Array }); vm.runInContext(mfaSource, context); return context; };

test('no step is needed when the session is already at the second factor', async () => {
  const ctx = load();
  assert.deepEqual({ ...(await ctx.apolloMfaPlan(mfaClient({ level: 'aal2' }))) }, { step: 'none' });
});
test('a verified authenticator asks for the code; none enrolled asks to enroll', async () => {
  const ctx = load();
  const plan = await ctx.apolloMfaPlan(mfaClient({ totp: [{ id: 'f1', status: 'verified' }], all: [{ id: 'f1', factor_type: 'totp', status: 'verified' }] }));
  assert.equal(plan.step, 'verify'); assert.equal(plan.factorId, 'f1');
  const fresh = await ctx.apolloMfaPlan(mfaClient({ all: [{ id: 'stale', factor_type: 'totp', status: 'unverified' }] }));
  assert.equal(fresh.step, 'enroll'); assert.deepEqual(Array.from(fresh.stale), ['stale']);
});
test('enrolling removes abandoned factors first and returns the QR and the key', async () => {
  const ctx = load(), client = mfaClient();
  const setup = await ctx.apolloMfaEnroll(client, ['stale-1', 'stale-2']);
  assert.deepEqual(client.calls.unenroll, ['stale-1', 'stale-2']);
  assert.equal(client.calls.enroll[0].factorType, 'totp'); assert.match(client.calls.enroll[0].friendlyName, /^Huddle \d{4}-\d{2}-\d{2} /);
  assert.deepEqual({ ...setup }, { factorId: 'f-new', qr: 'data:image/svg+xml;utf8,<svg/>', secret: 'ABCD' });
  await assert.rejects(ctx.apolloMfaEnroll(mfaClient({ enrollError: new Error('boom') })), /boom/);
});
test('the code is cleaned, validated and verified; wrong codes give a friendly message', async () => {
  const ctx = load(), client = mfaClient();
  assert.equal(await ctx.apolloMfaVerify(client, 'f1', ' 123 456 '), 'novo-token');
  assert.deepEqual({ ...client.calls.verify[0] }, { factorId: 'f1', code: '123456' });
  for (const code of ['', '12345', '1234567', 'abcdef', null]) await assert.rejects(ctx.apolloMfaVerify(client, 'f1', code), /6 números/);
  await assert.rejects(ctx.apolloMfaVerify(mfaClient({ verifyError: { message: 'Invalid TOTP code entered' } }), 'f1', '123456'), /incorreto ou expirado/);
});

function invokeHarness({ responses, mfaResult = true }) {
  const calls = { invoke: [], mfa: 0 }; const queue = [...responses];
  const context = vm.createContext({ financeDbClient: () => ({ functions: { invoke: async (name, options) => { calls.invoke.push({ name, body: options.body }); return queue.shift(); } } }),
    apolloEnsureMfa: async () => { calls.mfa++; return mfaResult; }, Error });
  vm.runInContext(invokeSource, context);
  return { calls, context };
}
const failure = code => ({ data: null, error: { context: { clone: () => ({ json: async () => ({ error: 'x', code }) }), json: async () => ({ error: 'x', code }) } } });
const success = { data: { ok: true, id: 'sub-1' }, error: null };

test('a successful call never opens the second-factor dialog', async () => {
  const h = invokeHarness({ responses: [success] });
  const result = await h.context.billingInvoke({ action: 'sync', id: 'sub-1' });
  assert.equal(result.data.ok, true); assert.equal(h.calls.mfa, 0); assert.equal(h.calls.invoke.length, 1); assert.equal(h.calls.invoke[0].name, 'billing-asaas');
});
test('MFA_REQUIRED opens the dialog once and repeats the same request', async () => {
  const h = invokeHarness({ responses: [failure('MFA_REQUIRED'), success] });
  const body = { action: 'create', athleteId: 'a1' };
  const result = await h.context.billingInvoke(body);
  assert.equal(result.data.ok, true); assert.equal(h.calls.mfa, 1); assert.equal(h.calls.invoke.length, 2);
  assert.deepEqual(h.calls.invoke[1].body, body);
});
test('declining the second factor stops the operation without a second call', async () => {
  const h = invokeHarness({ responses: [failure('MFA_REQUIRED')], mfaResult: false });
  await assert.rejects(h.context.billingInvoke({ action: 'cancel', id: 's' }), /segundo fator/);
  assert.equal(h.calls.invoke.length, 1);
});
test('other errors are returned untouched and the response body stays readable', async () => {
  const h = invokeHarness({ responses: [failure('OUTRO')] });
  const result = await h.context.billingInvoke({ action: 'sync' });
  assert.ok(result.error); assert.equal(h.calls.mfa, 0); assert.equal((await result.error.context.json()).code, 'OUTRO');
});
test('the admin screen and the app load the second-factor module and use the shared invoke', () => {
  const index = fs.readFileSync('index.html', 'utf8');
  assert.ok(index.indexOf('js/mfa.js') > 0 && index.indexOf('js/mfa.js') < index.indexOf('js/billing-page.js'));
  assert.doesNotMatch(pageSource, /functions\.invoke\('billing-asaas'.*\n.*action: 'create'/);
  assert.equal((pageSource.match(/functions\.invoke\('billing-asaas'/g) || []).length, 1, 'only billingInvoke talks to billing-asaas');
});
