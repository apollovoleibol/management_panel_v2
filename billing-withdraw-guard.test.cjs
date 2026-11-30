const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');
const guard = require('./supabase/functions/_shared/billing-guard.mjs');
const source = stripTypeScriptTypes(fs.readFileSync('supabase/functions/billing-withdraw-guard/index.ts', 'utf8').replace(/^import .*;\r?\n/gm, ''));

function harness({ production = false, auditFails = false } = {}) {
  const audit = []; let handle;
  const env = { ASAAS_WITHDRAW_TOKEN: 'segredo-de-saque', SUPABASE_URL: 'https://x.invalid', SUPABASE_SECRET_KEYS: '{"default":"sec"}', ASAAS_BASE_URL: production ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3' };
  const createClient = () => ({ from: table => ({ insert: row => ({ throwOnError: async () => { if (auditFails) throw new Error('db down'); audit.push({ table, ...row }); } }) }) });
  vm.runInNewContext(source, { Response, Request, JSON, Math, Number, String, console: { error() {} }, createClient, safeEqual: guard.safeEqual, Deno: { env: { get: k => env[k] }, serve: h => { handle = h; } } });
  const send = (body, { token = 'segredo-de-saque', method = 'POST', raw } = {}) => handle(new Request('https://x.invalid', { method, headers: { 'asaas-access-token': token, 'Content-Type': 'application/json' }, ...(method === 'POST' ? { body: raw ?? JSON.stringify(body) } : {}) }));
  return { audit, send };
}

test('every withdrawal that reaches the endpoint is refused and recorded', async () => {
  const h = harness();
  const reply = await h.send({ type: 'TRANSFER', transfer: { id: 'tra_1', value: 1500.5 } });
  assert.equal(reply.status, 200);
  const body = await reply.json(); assert.equal(body.status, 'REFUSED'); assert.match(body.refuseReason, /Huddle/);
  assert.equal(h.audit.length, 1);
  assert.deepEqual({ table: h.audit[0].table, env: h.audit[0].env, action: h.audit[0].action, value: h.audit[0].value_cents, id: h.audit[0].detail.id, type: h.audit[0].detail.type },
    { table: 'billing_audit_log', env: 'sandbox', action: 'withdraw_refused', value: 150050, id: 'tra_1', type: 'TRANSFER' });
});
test('production events are recorded as production', async () => {
  const h = harness({ production: true }); await h.send({ type: 'TRANSFER', transfer: { id: 'tra_9', value: 10 } });
  assert.equal(h.audit[0].env, 'production');
});
test('unreadable or odd payloads are refused too, with no invented value', async () => {
  for (const raw of ['not json', '{}', '{"transfer":{"value":"abc"}}', '{"transfer":{"value":-5}}', '{"value":99999999999999}']) {
    const h = harness(); const reply = await h.send(null, { raw });
    assert.equal(reply.status, 200); assert.equal((await reply.json()).status, 'REFUSED'); assert.equal(h.audit[0].value_cents, null);
  }
});
test('a missing, wrong or empty token is rejected before anything is recorded', async () => {
  for (const token of ['', 'errado', 'segredo-de-saqueX', 'segredo-de-saq']) {
    const h = harness(); const reply = await h.send({ type: 'TRANSFER' }, { token });
    assert.equal(reply.status, 401); assert.equal(h.audit.length, 0); assert.doesNotMatch(JSON.stringify(await reply.json()), /APPROVED|REFUSED/);
  }
  const noSecret = harness(); const vmEnvless = await noSecret.send({}, { token: '' }); assert.equal(vmEnvless.status, 401);
});
test('only POST is accepted and an audit failure never turns a refusal into an approval', async () => {
  assert.equal((await harness().send(null, { method: 'GET' })).status, 405);
  const h = harness({ auditFails: true }); const reply = await h.send({ type: 'TRANSFER', transfer: { id: 'x', value: 1 } });
  assert.equal(reply.status, 200); assert.equal((await reply.json()).status, 'REFUSED');
});
test('the function can never approve: no APPROVED status exists in its code', () => {
  assert.doesNotMatch(fs.readFileSync('supabase/functions/billing-withdraw-guard/index.ts', 'utf8'), /APPROVED/);
});
