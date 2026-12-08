const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Central de avisos: registro de fontes, níveis, adiamento por pessoa e tendências
const plain = x => JSON.parse(JSON.stringify(x));
function harness({ rpc, keep } = {}) {
  const calls = [], store = {};
  const context = vm.createContext({
    APOLLO_AUTH: { user: { id: 'u1' }, access: { role: 'admin' } }, console,
    financeDbClient: () => ({ rpc: async (name, args) => { calls.push({ name, args }); return rpc ? rpc(name, args) : { data: [], error: null }; } }),
    document: { body: { classList: { contains: () => false } }, hidden: true, querySelector: () => null, getElementById: () => null, addEventListener() {} },
    window: { addEventListener() {} }, MutationObserver: class { observe() {} disconnect() {} }, setInterval() {}, setTimeout: () => 0, clearTimeout() {},
    esc: v => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'),
    icon: n => `<i ${n}></i>`, toast() {}, S: { ov: {} },
    localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
    TODAY: new Date(2026, 11, 7), addDays: (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n),
    ymd: d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  });
  for (const f of ['inbox.js', 'inbox-ui.js']) vm.runInContext(fs.readFileSync(`${__dirname}/js/${f}`, 'utf8'), context);
  vm.runInContext(keep ? `INBOX_PROVIDERS.splice(0, INBOX_PROVIDERS.length, ...INBOX_PROVIDERS.filter(p => p.id === '${keep}'))` : 'INBOX_PROVIDERS.length = 0', context);
  return { context, calls, store, run: code => vm.runInContext(code, context) };
}

test('items are normalized, ordered urgente → pendência → tendência, and keyed by source', () => {
  const h = harness();
  h.run(`inboxRegister('a', () => [{ key: 'x', tone: '', n: 2, title: 'A', hint: 'h', btn: 'Ver', attrs: 'data-act="a"' }, { key: 'y', tone: 'warn', n: 1, title: 'B', btn: 'Ver', attrs: 'data-act="b"' }]);
         inboxRegister('b', () => [{ key: 'z', tone: 'bad', n: 3, title: 'C', btn: 'Ver', attrs: 'data-act="c"' }]);
         inboxRegister('t', ctx => ctx.trends ? [{ key: 't1', level: 'tendencia', title: 'T' }] : [])`);
  assert.deepEqual(plain(h.run('inboxCollect().map(i => [i.key, i.level])')), [['b:z', 'urgente'], ['a:y', 'pendencia'], ['a:x', 'pendencia']]);
  assert.deepEqual(plain(h.run('inboxCollect({ trends: true }).map(i => i.level)')), ['urgente', 'pendencia', 'pendencia', 'tendencia']);
  // Visão geral recebe exatamente os campos de antes, na ordem de antes (tom e depois ordem de registro)
  assert.deepEqual(plain(h.run('inboxTasks().map(t => [t.title, t.tone, t.btn, t.attrs])')),
    [['C', 'bad', 'Ver', 'data-act="c"'], ['B', 'warn', 'Ver', 'data-act="b"'], ['A', '', 'Ver', 'data-act="a"']]);
});

test('items with home:false or without a destination stay out of the Visão geral list', () => {
  const h = harness();
  h.run(`inboxRegister('a', () => [{ key: 'x', tone: 'bad', n: 1, title: 'Só no sino', home: false, btn: 'Ver', attrs: 'data-act="a"' }, { key: 'y', tone: 'warn', n: 1, title: 'Sem destino' }])`);
  assert.equal(h.run('inboxCollect().length'), 2);
  assert.deepEqual(plain(h.run('inboxTasks()')), []);
});

test('a provider that throws never breaks the others', () => {
  const h = harness();
  h.run(`inboxRegister('quebra', () => { throw new Error('x'); }); inboxRegister('ok', () => [{ key: 'k', tone: 'warn', n: 1, title: 'Ok' }])`);
  assert.deepEqual(plain(h.run('inboxCollect().map(i => i.key)')), ['ok:k']);
});

test('urgent items cannot be snoozed; a pending item comes back when its count grows', async () => {
  const h = harness({ rpc: async () => ({ data: null, error: { message: 'Could not find the function public.staff_inbox_state_list' } }) });
  h.run(`globalThis.cur = 3; inboxRegister('a', () => [{ key: 'p', tone: 'warn', n: cur, title: 'P' }, { key: 'u', tone: 'bad', n: 1, title: 'U' }])`);
  await h.run('inboxStateLoad()');
  assert.equal(h.run('INBOX_STATE.mode'), 'local', 'sem a migração 083, guarda no navegador');
  const [u, p] = h.run('inboxCollect()');
  await h.run('inboxSnooze(inboxCollect()[0], 1)');
  assert.equal(plain(h.run('inboxSplit(inboxCollect()).snoozed.length')), 0, 'urgente não adia');
  await h.run('inboxSnooze(inboxCollect()[1], 1)');
  assert.deepEqual(plain(h.run('inboxSplit(inboxCollect()).snoozed.map(i => i.key)')), ['a:p']);
  assert.deepEqual(plain(h.run('inboxSummary(inboxCollect())')), { urgente: 1, pendencia: 0, tendencia: 0, adiadas: 1 });
  h.run('cur = 4');
  assert.equal(h.run('inboxSplit(inboxCollect()).snoozed.length'), 0, 'o número cresceu: volta na hora');
  h.run('cur = 3');
  assert.equal(h.run('inboxSplit(inboxCollect()).snoozed.length'), 1);
  await h.run("inboxUnsnooze('a:p')");
  assert.equal(h.run('inboxSplit(inboxCollect()).snoozed.length'), 0);
  assert.ok(JSON.parse(Object.values(h.store)[0]).length === 0, 'o desfazer também limpa o navegador');
});

test('expired snooze is ignored', async () => {
  const h = harness({ rpc: async () => ({ data: [{ key: 'a:p', n: 5, until: '2020-01-01T00:00:00Z' }], error: null }) });
  h.run(`inboxRegister('a', () => [{ key: 'p', tone: 'warn', n: 1, title: 'P' }])`);
  await h.run('inboxStateLoad()');
  assert.equal(h.run('INBOX_STATE.mode'), 'server');
  assert.equal(h.run('inboxSplit(inboxCollect()).snoozed.length'), 0);
});

test('with migration 083 the snooze is saved on the server, and a failed save is rolled back', async () => {
  let fail = false;
  const h = harness({ rpc: async name => (name === 'staff_inbox_state_set' && fail ? { error: { message: 'boom' } } : { data: [], error: null }) });
  h.run(`inboxRegister('a', () => [{ key: 'p', tone: 'warn', n: 2, title: 'P' }])`);
  await h.run('inboxStateLoad()');
  await h.run('inboxSnooze(inboxCollect()[0], 7)');
  const set = h.calls.find(c => c.name === 'staff_inbox_state_set');
  assert.equal(set.args.p_key, 'a:p'); assert.equal(set.args.p_n, 2);
  const days = (new Date(set.args.p_until) - Date.now()) / 864e5;
  assert.ok(days > 6.9 && days < 7.1);
  fail = true;
  await h.run("inboxUnsnooze('a:p')").catch(() => {});
  await assert.rejects(h.run('inboxSnooze(inboxCollect()[0], 1)'), e => e.message === 'boom');
  assert.equal(h.run('inboxSplit(inboxCollect()).snoozed.length'), 0, 'falhou ao salvar: não some da lista');
});

test('trend read: compares the last week with the previous four and judges by direction', () => {
  const h = harness();
  const read = (series, goodWhen, abs, rel) => plain(h.run(`inboxTrendRead(${JSON.stringify({ series, goodWhen, abs, rel })})`));
  const worse = read([80, 82, 81, 83, 82, 70], 'up', 5, 0);
  assert.equal(worse.verdict, 'bad'); assert.equal(worse.dir, 'down'); assert.ok(Math.abs(worse.delta + 12) < 1e-9);
  assert.equal(read([2, 2, 3, 2, 2, 5], 'down', 2, .2).verdict, 'bad', 'mais risco = pior');
  assert.equal(read([6, 6, 5, 6, 6, 2], 'down', 2, .2).verdict, 'good');
  assert.equal(read([80, 82, 81, 83, 82, 81], 'up', 5, 0).verdict, 'flat', 'variação pequena não é tendência');
  assert.equal(read([null, null, null, 81, 82, 70], 'up', 5, 0), null, 'poucas semanas de histórico');
  assert.equal(read([80, 82, 81, 83, 82, null], 'up', 5, 0), null, 'sem dado na última semana');
  assert.equal(read([0, 0, 0, 0, 0, 3], 'down', 2, .3).verdict, 'bad', 'base zero não divide por zero');
});

test('trend card shows value, direction and an accessible sparkline; it never counts in the bell', () => {
  const h = harness();
  const item = plain(h.run(`inboxTrendItem({ key: 'att', title: 'Presença nos treinos', series: [80, 82, 81, 83, 82, 70, 71, 60].slice(0, 6), goodWhen: 'up', abs: 5, fmt: v => Math.round(v) + '%', unit: ' pts', hint: 'h' })`));
  assert.equal(item.verdict, 'bad'); assert.equal(item.value, '70%'); assert.match(item.delta, /−12 pts vs\. média das 4 semanas anteriores \(82%\)/);
  const html = h.run(`inboxTrendHTML(inboxTrendItem({ key: 'att', title: 'Presença', series: [80, 82, 81, 83, 82, 70], goodWhen: 'up', abs: 5, fmt: v => Math.round(v) + '%', unit: ' pts', hint: 'h' }))`);
  assert.match(html, /role="img" aria-label="Presença: últimas 6 semanas"/); assert.match(html, /piorando/);
  h.run(`inboxRegister('t', () => [{ key: 'x', level: 'tendencia', tone: 'bad', title: 'T', series: [1, 2], verdict: 'bad' }])`);
  assert.deepEqual(plain(h.run('inboxSummary(inboxCollect({ trends: true }))')), { urgente: 0, pendencia: 0, tendencia: 1, adiadas: 0 });
});

test('weekly buckets are eight closed weeks ending today', () => {
  const h = harness();
  const w = plain(h.run('inboxWeeks().map(x => [ymd(new Date(x.from)), ymd(new Date(x.to))])'));
  assert.equal(w.length, 8); assert.deepEqual(w[7], ['2026-11-30', '2026-12-07']); assert.deepEqual(w[0], ['2026-10-12', '2026-10-19']);
});

test('rows and actions render escaped, link actions open safely, and run actions are addressable by key', () => {
  const h = harness();
  const html = h.run(`inboxItemHTML({ key: 'a:b|c', level: 'pendencia', tone: 'warn', n: 8, title: '<b>t</b>', hint: 'x <u>y</u>', btn: 'Ver', attrs: 'data-act="a"', snoozable: true,
    rowsTotal: 8, actions: [], rows: Array.from({ length: 7 }, (_, i) => ({ label: '<img src=x>' + i, detail: 'd', actions: i === 0 ? [{ label: 'Conversar', href: 'https://wa.me/55?text=a&b' }, { label: 'Ok', run() {} }] : [] })) }, false)`);
  assert.ok(!html.includes('<img') && !html.includes('<b>t</b>'));
  assert.match(html, /target="_blank" rel="noopener"/);
  assert.match(html, /data-inbox-run="a%3Ab%7Cc\.0\.1"/);
  assert.match(html, /Mostrar mais 2/);
  assert.match(html, /Mostrando 7 de 8/);
  assert.match(html, /data-inbox-snooze="a:b\|c" data-days="7"/);
  const urgent = h.run(`inboxItemHTML({ key: 'k', level: 'urgente', tone: 'bad', n: 1, title: 'U', hint: '', snoozable: false, rows: [], actions: [] }, false)`);
  assert.ok(!urgent.includes('data-inbox-snooze'), 'urgente não tem Adiar');
});

test('page wiring: scripts, styles and Visão geral use the single inbox', () => {
  const html = fs.readFileSync(`${__dirname}/index.html`, 'utf8'), home = fs.readFileSync(`${__dirname}/js/home.js`, 'utf8');
  assert.ok(html.indexOf('js/billing-notices.js') < html.indexOf('js/inbox.js') && html.indexOf('js/inbox.js') < html.indexOf('js/inbox-ui.js') && html.indexOf('js/inbox-ui.js') < html.indexOf('js/main.js'));
  assert.match(html, /inbox\.css\?v=\d/);
  assert.match(home, /function ovTasks\(\) \{ return inboxTasks\(\); \}/);
  const main = fs.readFileSync(`${__dirname}/js/main.js`, 'utf8');
  assert.match(main, /if \(typeof inboxSchedule === 'function'\) inboxSchedule\(\);\r?\n\}\r?\nfunction go\(page\)/, 'o sino se atualiza a cada render');
  const ui = fs.readFileSync(`${__dirname}/js/inbox.js`, 'utf8') + fs.readFileSync(`${__dirname}/js/inbox-ui.js`, 'utf8');
  assert.ok(!/família/i.test(ui), 'sem a palavra família');
  assert.ok(!/notifications/.test(ui.replace(/public\.notifications[^\n]*\n/g, '').replace(/\/\*[\s\S]*?\*\//g, '')), 'a central não grava em notifications');
});

test('rematrícula source: fee, 2026 debt (only when the lookup loaded), reminders, and inline release', async () => {
  const h = harness({ keep: 'reenroll' });
  const calls = [];
  h.run(`globalThis.reRole = () => 'admin'; globalThis.reCanFee = () => true; globalThis.reCanContract = () => true;
    globalThis.reTeamName = id => 'Equipe ' + id; globalThis.displayName = n => n; globalThis.reIdle = () => 'parada há 3 dias';
    globalThis.reenrollLoad = () => {}; globalThis.reDebtSet = async (r, a) => { globalThis.__debt = [r.id, a]; };
    globalThis.reWhatsApp = async r => { globalThis.__wa = r.id; }; globalThis.reQueue = () => RE.rows.filter(r => r.status === 'em_andamento');
    globalThis.RE = { error: '', confOk: true, rows: [
      { id: 'a1', name: 'ANA', status: 'concluida', fee_status: 'enviado', fee_at: '2026-12-01T10:00:00Z', team_id: 't1' },
      { id: 'a2', name: 'BIA', status: 'concluida', fee_status: 'aprovado', confirmed_at: null, team_id: 't2' },
      { id: 'a3', name: 'CAIO', contact_name: 'MÃE', status: 'em_andamento', updated_at: '2026-12-01T10:00:00Z', team_id: 't3' },
      { id: 'a4', name: 'DUDA', status: 'declinada', delete_requested: true, decline_reason: 'Mudança', declined_at: '2026-12-02T10:00:00Z', team_id: 't3' }] };`);
  const list = h.run('inboxCollect()');
  assert.deepEqual(plain(list.map(i => i.key)), ['reenroll:fee', 'reenroll:debt', 'reenroll:declined', 'reenroll:remind']);
  assert.ok(list.every(i => i.level === 'pendencia'));
  const debt = list.find(i => i.key === 'reenroll:debt');
  await debt.rows[0].actions[0].run();
  assert.deepEqual(plain(h.run('__debt')), ['a2', 'clear']);
  await list.find(i => i.key === 'reenroll:remind').rows[0].actions[0].run();
  assert.equal(h.run('__wa'), 'a3');
  h.run('RE.confOk = false');
  assert.ok(!h.run('inboxCollect()').some(i => i.key === 'reenroll:debt'), 'sem a consulta da pendência, nada de falso alarme');
  h.run("reRole = () => 'coach'");
  assert.deepEqual(plain(h.run('inboxCollect()')), [], 'técnico não vê a fonte');
});

test('financial trend: weekly points from daily snapshots, estimated weeks flagged, hidden without the migration or for other roles', async () => {
  let reply = async () => ({ data: [], error: null });
  const h = harness({ rpc: (n, a) => reply(n, a), keep: 'trends' });
  const day = n => { const d = new Date(2026, 11, 7 + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  // 57 dias de fotos: atraso cresce de R$ 1.000 para R$ 2.680 (centavos); recebido R$ 100 por dia
  const rows = Array.from({ length: 57 }, (_, i) => ({ day: day(i - 56), overdue_cents: 100000 + i * 3000, overdue_count: 5, overdue_athletes: 4, received_cents: 10000, estimated: i < 40 }));
  h.run(`globalThis.seesHealth = () => true; globalThis.money = c => 'R$ ' + (c / 100).toFixed(0); globalThis.canView = () => false; globalThis.me = () => ({ role: 'Administrador' });
    globalThis.myTeamIds = () => []; globalThis.SESSIONS = []; globalThis.TEAMS = []; globalThis.BOOKINGS = []; globalThis.ATHLETES = []; globalThis.dropoutVisible = () => false;`);
  reply = async name => (name === 'billing_trend' ? { data: rows, error: null } : { data: [], error: null });
  h.run('inboxCollect({ trends: true })');            // dispara a carga
  await h.run('INBOX_FIN.loading');
  const list = plain(h.run('inboxCollect({ trends: true })'));
  const over = list.find(i => i.key === 'trends:overdue-money'), rec = list.find(i => i.key === 'trends:received');
  assert.ok(over && rec);
  assert.equal(over.verdict, 'bad', 'atraso crescendo é ruim'); assert.equal(over.value, 'R$ 2680');
  assert.deepEqual(over.series.length, 8); assert.ok(over.series.every(v => v > 0));
  assert.match(over.hint, /Hoje: 5 cobrança\(s\) de 4 atleta\(s\) vencidas/); assert.match(over.hint, /estimadas/);
  assert.equal(rec.verdict, 'flat', 'recebimento constante é estável'); assert.equal(rec.value, 'R$ 700');
  assert.equal(h.calls.filter(c => c.name === 'billing_trend').length, 1, 'carrega uma vez e guarda por 10 min');

  const series = plain(h.run(`inboxFinSeries(${JSON.stringify(rows.slice(0, 20))})`));
  assert.ok(series.overdue.some(v => v === null) && series.received.some(v => v === null), 'ponto sem fotos suficientes fica sem dado');

  // Sem a migração: nenhuma tendência financeira e nenhum alarme
  const g = harness({ rpc: async () => ({ data: null, error: { message: 'Could not find the function public.billing_trend' } }), keep: 'trends' });
  g.run(`globalThis.seesHealth = () => true; globalThis.canView = () => false; globalThis.me = () => ({}); globalThis.myTeamIds = () => []; globalThis.dropoutVisible = () => false;`);
  g.run('inboxCollect({ trends: true })'); await g.run('INBOX_FIN.loading');
  assert.equal(plain(g.run('inboxCollect({ trends: true })')).length, 0); assert.equal(g.run('INBOX_FIN.missing'), true);

  // Outros perfis nem tentam
  const o = harness({ keep: 'trends' });
  o.run(`globalThis.seesHealth = () => false; globalThis.canView = () => false; globalThis.me = () => ({}); globalThis.myTeamIds = () => []; globalThis.dropoutVisible = () => false;`);
  o.run('inboxCollect({ trends: true })');
  assert.equal(o.calls.filter(c => c.name === 'billing_trend').length, 0);
});
