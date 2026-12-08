const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Avisos de mensalidade: os dados (billing-notices.js) alimentam a fonte "billing" da Central de avisos (inbox.js / inbox-ui.js)
function harness() {
  const calls = [], flags = { ready: false }, button = { setAttribute() {}, hidden: false, innerHTML: '', title: '', classList: { toggle() {} } };
  const auth = { user: { id: 'coach-A' }, access: { role: 'coach' } };
  let reply = async () => ({ data: [], error: null });
  const context = vm.createContext({
    APOLLO_AUTH: auth, console,
    financeDbClient: () => ({ rpc: async (name, args) => { calls.push({ name, args }); return reply(name, args); } }),
    document: { body: { classList: { contains: () => flags.ready } }, hidden: true, querySelector: sel => (sel === '[data-inbox-bell]' ? button : null),
      getElementById: () => null, addEventListener() {} },
    window: { addEventListener() {} }, MutationObserver: class { observe() {} disconnect() {} }, setInterval() {},
    setTimeout: fn => { fn(); return 0; }, clearTimeout() {},
    esc: value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'),
    toast() {}, icon: name => `<svg data-icon="${name}"></svg>`, S: { ov: {} }, localStorage: { getItem: () => null, setItem() {} }
  });
  for (const f of ['billing-notices.js', 'inbox.js', 'inbox-ui.js']) vm.runInContext(fs.readFileSync(`${__dirname}/js/${f}`, 'utf8'), context);
  vm.runInContext("INBOX_PROVIDERS.splice(0, INBOX_PROVIDERS.length, ...INBOX_PROVIDERS.filter(p => p.id === 'billing'))", context);
  flags.ready = true;
  return { context, calls, auth, button, reply: fn => { reply = fn; }, run: code => vm.runInContext(code, context) };
}
const plain = x => JSON.parse(JSON.stringify(x));
const items = h => h.run('inboxCollect()');

test('sandbox notices are labelled as simulation, never urgent, and names are escaped in the panel', async () => {
  const h = harness();
  h.reply(async () => ({ data: [
    { id: 'n1', athlete_name: '<script>secret</script>', team_name: 'Equipe A', simulation: true, blocked: false, overdue_count: 1, earliest_due: '2026-10-10' },
    { id: 'n2', athlete_name: 'Atleta B', team_name: 'Equipe A', simulation: false, blocked: true, overdue_count: 2 }
  ], error: null }));
  await h.run('billingNoticesLoad()');
  const list = items(h);
  assert.deepEqual(plain(list.map(i => [i.key, i.level])), [['billing:blocked', 'urgente'], ['billing:sandbox', 'pendencia']]);
  const sandbox = list.find(i => i.key === 'billing:sandbox');
  assert.match(sandbox.title, /sandbox/); assert.match(sandbox.hint, /não restringe a participação/);
  const html = h.run('(list => list.map(i => inboxItemHTML(i, false)).join(""))')(list);
  assert.ok(!html.includes('<script>')); assert.match(html, /&lt;script&gt;/);
  assert.match(html, /desde 10\/10\/2026/);
  assert.match(html, /Marcar como lido/);
  assert.deepEqual(h.calls.map(c => c.name), ['billing_staff_notices']);
});

test('badge counts urgent and pending items, red only when something is urgent', async () => {
  const h = harness();
  h.reply(async () => ({ data: [{ id: 'n1', athlete_name: 'A', simulation: false, blocked: false, overdue_count: 1 }], error: null }));
  await h.run('billingNoticesLoad()');
  assert.match(h.button.innerHTML, /<span class="notif-count is-warn">1<\/span>/);
  assert.equal(h.button.title, 'Avisos: 1 pendência');
  h.reply(async () => ({ data: [{ id: 'n2', athlete_name: 'B', simulation: false, blocked: true, overdue_count: 1 }], error: null }));
  await h.run('billingNoticesLoad()');
  assert.match(h.button.innerHTML, /<span class="notif-count ">1<\/span>/);
  assert.equal(h.button.title, 'Avisos: 1 urgente');
});

test('billing notices never appear in the Visão geral task list', async () => {
  const h = harness();
  h.reply(async () => ({ data: [{ id: 'n2', athlete_name: 'B', simulation: false, blocked: true, overdue_count: 1 }], error: null }));
  await h.run('billingNoticesLoad()');
  assert.equal(items(h).length, 1);
  assert.deepEqual(plain(h.run('inboxTasks()')), []);
});

test('unavailable server shows a confirmation error without a false count', async () => {
  const h = harness();
  h.reply(async () => ({ data: null, error: { message: 'permission denied' } }));
  await h.run('billingNoticesLoad()');
  const [only] = items(h);
  assert.match(only.hint, /não puderam ser confirmados/);
  assert.ok(!h.button.innerHTML.includes('notif-count'));
  assert.equal(h.button.title, 'Avisos');
});

test('account switch while loading never displays the previous account notices', async () => {
  const h = harness(); let release;
  h.reply(() => new Promise(resolve => { release = resolve; }));
  const first = h.run('billingNoticesLoad()');
  h.auth.user = { id: 'coach-B' };
  assert.deepEqual(plain(items(h)), [], 'enquanto carrega, nada da conta anterior');
  h.reply(async () => ({ data: [{ id: 'B', athlete_name: 'Only coach B', overdue_count: 1, simulation: true }], error: null }));
  const second = h.run('billingNoticesLoad()');
  release({ data: [{ id: 'A', athlete_name: 'Private coach A' }], error: null });
  await Promise.all([first, second]);
  const text = JSON.stringify(items(h));
  assert.match(text, /Only coach B/); assert.ok(!text.includes('Private coach A'));
  assert.equal(h.calls.length, 2);
});

test('marking as read calls the server and reloads', async () => {
  const h = harness();
  h.reply(async name => (name === 'billing_staff_notices' ? { data: [{ id: 'n9', athlete_name: 'C', overdue_count: 1 }], error: null } : { error: null }));
  await h.run('billingNoticesLoad()');
  const action = items(h)[0].rows[0].actions[0];
  assert.equal(action.label, 'Marcar como lido');
  await action.run();
  assert.deepEqual(h.calls.map(c => c.name), ['billing_staff_notices', 'billing_staff_notice_read', 'billing_staff_notices']);
  assert.deepEqual(plain(h.calls[1].args), { p_notice_id: 'n9' });
});

test('athlete accounts cannot load staff notices', async () => {
  const h = harness(); h.auth.access = { role: null };
  await h.run('billingNoticesLoad()');
  assert.equal(h.calls.length, 0);
  assert.deepEqual(plain(items(h)), []);
});
