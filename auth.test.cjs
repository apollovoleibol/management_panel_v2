const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('js/auth.js', 'utf8');
const token = method => `header.${Buffer.from(JSON.stringify({ amr: [{ method }] })).toString('base64url')}.signature`;

function harness(session, access = { role: 'coach', pages: { overview: { view: true } }, athleteIds: [] }, athleteApp = false) {
  const calls = { user: 0, rpc: 0, redirects: [] };
  const client = {
    auth: {
      getSession: async () => ({ data: { session }, error: null }),
      getUser: async () => { calls.user++; return { data: { user: { id: 'staff-1' } }, error: null }; }
    },
    rpc: async () => { calls.rpc++; return { data: access, error: null }; }
  };
  const context = vm.createContext({
    financeDbClient: () => client,
    atob: input => Buffer.from(input, 'base64').toString('binary'),
    location: { replace: url => calls.redirects.push(url) },
    ...(athleteApp ? { document: { documentElement: { dataset: { app: 'atleta' } }, addEventListener() {} } } : {})
  });
  vm.runInContext(source, context);
  return { calls, context };
}

test('without a session, redirect to login without requesting user or permissions', async () => {
  const { calls, context } = harness(null);
  const result = await vm.runInContext("apolloRequireArea('panel')", context);
  assert.equal(result.ok, false);
  assert.deepEqual(calls.redirects, ['login.html']);
  assert.equal(calls.user, 0);
  assert.equal(calls.rpc, 0);
});

test('password session from v1 cannot open v2', async () => {
  const { calls, context } = harness({ access_token: token('password') });
  const result = await vm.runInContext("apolloRequireArea('panel')", context);
  assert.equal(result.ok, false);
  assert.deepEqual(calls.redirects, ['login.html']);
  assert.equal(calls.rpc, 0);
  assert.equal(vm.runInContext('APOLLO_AUTH.googleRequired', context), true);
});

test('Google session receives its panel permission from the database', async () => {
  const { calls, context } = harness({ access_token: token('oauth') });
  const result = await vm.runInContext("apolloRequireArea('panel')", context);
  assert.equal(result.ok, true);
  assert.equal(calls.rpc, 2);   // reivindica matrículas pagas e lê o acesso
  assert.deepEqual(calls.redirects, []);
});

test('Google session with no assigned profile cannot open the panel', async () => {
  const { calls, context } = harness({ access_token: token('oauth') }, { role: null, pages: {}, athleteIds: [] });
  const result = await vm.runInContext("apolloRequireArea('panel')", context);
  assert.equal(result.ok, false);
  assert.deepEqual(calls.redirects, ['login.html']);
});

test('signing out elsewhere sends the open page back to login with the expired notice', async () => {
  const { calls, context } = harness({ access_token: token('oauth') });
  let listener;
  vm.runInContext('financeDbClient()', context).auth.onAuthStateChange = fn => { listener = fn; };
  const result = await vm.runInContext("apolloRequireArea('panel')", context);
  assert.equal(result.ok, true);
  listener('INITIAL_SESSION', { access_token: 'x' });
  assert.deepEqual(calls.redirects, []);
  listener('SIGNED_OUT', null);
  assert.deepEqual(calls.redirects, ['login.html?sessao=expirada']);
});

test('a revoked session is caught before writing', async () => {
  const { calls, context } = harness({ access_token: token('oauth') });
  const auth = vm.runInContext('financeDbClient()', context).auth;
  let signedOut = null;
  auth.getUser = async () => ({ data: { user: null }, error: { status: 403, message: 'session_not_found' } });
  auth.signOut = async options => { signedOut = options; return { error: null }; };
  assert.equal(await vm.runInContext('apolloCheckSession()', context), false);
  assert.equal(signedOut?.scope, 'local');
  assert.deepEqual(calls.redirects, ['login.html?sessao=expirada']);
});

test('a network failure while checking does not log the user out', async () => {
  const { calls, context } = harness({ access_token: token('oauth') });
  vm.runInContext('financeDbClient()', context).auth.getUser = async () => ({ data: { user: null }, error: { status: 0, message: 'Failed to fetch' } });
  assert.equal(await vm.runInContext('apolloCheckSession()', context), true);
  assert.deepEqual(calls.redirects, []);
});

test('o vínculo da matrícula é criado antes de ler o acesso (também para o irmão matriculado depois)', async () => {
  const calls = [];
  let linked = false;
  const client = {
    auth: {
      getSession: async () => ({ data: { session: { access_token: token('oauth') } }, error: null }),
      getUser: async () => ({ data: { user: { id: 'u1' } }, error: null })
    },
    rpc: async name => {
      calls.push(name);
      if (name === 'v2_claim_pending_access') { linked = true; return { data: 1, error: null }; }
      return { data: { role: null, pages: {}, athleteIds: linked ? ['a1'] : [] }, error: null };
    }
  };
  const context = vm.createContext({ financeDbClient: () => client, atob: s => Buffer.from(s, 'base64').toString('binary'), location: { replace() {} } });
  vm.runInContext(source, context);
  const access = await vm.runInContext('apolloLoadAccess()', context);
  assert.deepEqual(calls, ['v2_claim_pending_access', 'v2_my_access']);
  assert.deepEqual(Array.from(access.athleteIds), ['a1']);
});

test('falha ao reivindicar não derruba o login', async () => {
  const client = {
    auth: { getSession: async () => ({ data: { session: { access_token: token('oauth') } }, error: null }), getUser: async () => ({ data: { user: { id: 'u1' } }, error: null }) },
    rpc: async name => { if (name === 'v2_claim_pending_access') throw new Error('rede'); return { data: { role: null, pages: {}, athleteIds: ['a1'] }, error: null }; }
  };
  const context = vm.createContext({ financeDbClient: () => client, atob: s => Buffer.from(s, 'base64').toString('binary'), location: { replace() {} } });
  vm.runInContext(source, context);
  const access = await vm.runInContext('apolloLoadAccess()', context);
  assert.deepEqual(Array.from(access.athleteIds), ['a1']);
});

test('código por e-mail (otp) vale no app do atleta e entrega só o acesso de atleta', async () => {
  const both = { role: 'coach', pages: { overview: { view: true } }, athleteIds: ['a1'] };
  const { context } = harness({ access_token: token('otp') }, both, true);
  const result = await vm.runInContext("apolloRequireArea('athlete')", context);
  assert.equal(result.ok, true);
  assert.equal(vm.runInContext("apolloRoute(APOLLO_AUTH.access)", context), 'athlete');
});

test('código por e-mail não abre o painel da equipe, nem no app do atleta', async () => {
  const staff = { role: 'coach', pages: { overview: { view: true } }, athleteIds: [] };
  const app = harness({ access_token: token('otp') }, staff, true);
  assert.equal((await vm.runInContext("apolloRequireArea('panel')", app.context)).ok, false);
  const panel = harness({ access_token: token('otp') }, staff, false);
  assert.equal((await vm.runInContext("apolloRequireArea('panel')", panel.context)).ok, false);
  assert.equal(vm.runInContext('APOLLO_AUTH.googleRequired', panel.context), true);
});
