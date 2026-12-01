// Tela de pacotes da Área do atleta, com o servidor e o banco simulados.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const policy = { enabled: true, minMonths: 3, maxMonths: 11, exitFeePercent: 20, regretDays: 7, pix: { start: 7, step: 1.5, cap: 13 }, card: { start: 5, step: 1, cap: 9 } };
function fixture({ packages = [], pol = policy, handlers = {}, payments = [], today = '2027-02-05' } = {}) {
  const listeners = {}, calls = [], msgs = [];
  const dialog = { innerHTML: '', open: false };
  const els = {};
  const context = {
    window: {}, Math, Number, String, Array, Set, JSON, Promise, URL, navigator: {},
    document: { addEventListener: (n, fn) => { listeners[n] = fn; }, querySelector: s => s === '#billingDialog' ? dialog : els[s] || null },
    PORTAL: { athletes: [{ id: 'a', full_name: 'Ana' }], selected: 'a' },
    portalEsc: v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    portalMoney: v => `R$ ${(v / 100).toFixed(2).replace('.', ',')}`,
    financeDbClient: () => ({
      rpc: async name => { assert.equal(name, 'billing_portal_packages'); return { data: { policy: pol, packages } }; },
      functions: { invoke: async (name, { body }) => { assert.equal(name, 'billing-package'); calls.push(JSON.parse(JSON.stringify(body))); const h = handlers[body.action]; return h ? { data: typeof h === 'function' ? h(body) : h } : { data: { error: 'sem resposta' } }; } }
    })
  };
  context.window.PortalBilling = { ui: { openSheet: d => { d.open = true; }, dialogHead: (t, s = '') => `<h2>${t}</h2><p>${s}</p>`, loading() {}, message: t => msgs.push(t),
    safeUrl: v => /^https:\/\/(.+\.)?asaas\.com\//.test(v || '') ? v : '', monthName: k => k, shortMonth: k => k, payments: () => payments, today: () => today } };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'js/portal-packages.js'), 'utf8'), context);
  const api = context.window.PortalPackages;
  const target = attrs => ({ hasAttribute: n => n in attrs, dataset: Object.fromEntries(Object.entries(attrs).map(([k, v]) => [k.replace(/^data-/, '').replace(/-(.)/g, (_, c) => c.toUpperCase()), v])), disabled: false });
  const click = async attrs => listeners.click({ target: { closest: () => target(attrs) }, preventDefault() {} });
  const live = () => { for (const id of ['#pkgTiles', '#pkgSummary', '#pkgBuy', '[data-pkg-save="PIX"]', '[data-pkg-save="CREDIT_CARD"]']) els[id] = { innerHTML: '', textContent: '' }; };
  return { api, dialog, calls, msgs, els, listeners, click, live, athlete: context.PORTAL.athletes[0] };
}
const quote = { eligible: true, quote: { startMonth: '2027-02-01', monthlyCents: 15000 }, exitFeePercent: 20, regretDays: 7, termsVersion: 'pacote-2027-v1' };
const jan = { status: 'RECEIVED', due_date: '2027-01-10' };
const tile = (html, off) => (html.match(new RegExp(`<button[^>]*data-pkg-m="${off}"[^>]*>`)) || [''])[0];

test('preview math follows the decided scale (Pix 7% to 13%, card 5% to 9%)', async () => {
  const f = fixture(); await f.api.load();
  assert.deepEqual([3, 5, 6, 7, 11].map(n => f.api.discount('PIX', n)), [7, 10, 11.5, 13, 13]);
  assert.deepEqual([3, 5, 7, 11].map(n => f.api.discount('CREDIT_CARD', n)), [5, 7, 9, 9]);
  assert.equal(f.api.total(15000, 6, 'PIX'), 79650); assert.equal(f.api.total(15000, 11, 'PIX'), 143550);
});

test('nothing is offered when the policy is off, but an existing package is still shown', async () => {
  const off = fixture({ pol: { ...policy, enabled: false } }); await off.api.load();
  assert.equal(off.api.render(off.athlete, { base: 15000 }), '');
  const active = fixture({ pol: { ...policy, enabled: false }, packages: [{ id: 'k', athlete_id: 'a', status: 'active', start_month: '2027-02-01', months: 3, total_cents: 41850, discount_percent: 7, covered_months: [{ month: '2027-02-01', status: 'used' }, { month: '2027-03-01', status: 'covered' }] }] });
  await active.api.load(); const html = active.api.render(active.athlete, {});
  assert.match(html, /Pacote ativo/); assert.match(html, /data-pkg-exit="k"/); assert.match(html, /R\$ 418,50/); assert.doesNotMatch(html, /data-pkg-open/);
  const nobase = fixture(); await nobase.api.load(); assert.equal(nobase.api.render(nobase.athlete, {}), '');
  const on = fixture(); await on.api.load(); assert.match(on.api.render(on.athlete, { base: 15000 }), /até 13% de desconto no Pix[\s\S]*data-pkg-open="a"/);
});

test('the family is warned 30 days before the package ends, never earlier or after', async () => {
  const pkg = { id: 'k', athlete_id: 'a', status: 'active', start_month: '2027-02-01', months: 6, total_cents: 79650, discount_percent: 11.5, covered_months: [] };   // termina em 31/07
  const html = today => { const f = fixture({ today, packages: [pkg] }); return f.api.load().then(() => f.api.render(f.athlete, {})); };
  assert.match(await html('2027-07-02'), /termina em 30 dias/); assert.match(await html('2027-07-30'), /termina em 2 dias/); assert.match(await html('2027-07-31'), /termina em 1 dia\./);
  assert.doesNotMatch(await html('2027-07-01'), /termina em/); assert.doesNotMatch(await html('2027-05-10'), /termina em/); assert.doesNotMatch(await html('2027-08-01'), /termina em/);
  const dec = { ...pkg, start_month: '2027-07-01', months: 6 };                                                   // termina em 31/12: sem erro de virada de ano
  const f = fixture({ today: '2027-12-20', packages: [dec] }); await f.api.load(); assert.match(f.api.render(f.athlete, {}), /termina em 12 dias/);
});

test('a package never crosses the year: with fewer than 3 free months left the offer is not shown', async () => {
  for (const [today, shown] of [['2027-10-05', true], ['2027-11-05', false], ['2027-12-05', false]]) {
    const f = fixture({ today }); await f.api.load();
    assert.equal(/data-pkg-open/.test(f.api.render(f.athlete, { base: 15000 })), shown, today);
  }
  const lateNov = fixture({ today: '2027-11-20', payments: [{ status: 'OVERDUE', due_date: '2027-11-10' }] }); await lateNov.api.load();
  assert.match(lateNov.api.render(lateNov.athlete, { base: 15000 }), /data-pkg-open/);                        // com atraso a oferta explica o que fazer
});

test('the dialog shows the 12 months: past and paid in gray, the package highlighted, the gain emphasized', async () => {
  const f = fixture({ handlers: { quote }, payments: [jan] }); await f.api.load(); await f.click({ 'data-pkg-open': 'a' });
  const html = f.dialog.innerHTML;
  assert.equal((html.match(/class="pk-tile /g) || []).length, 12);                     // o ano inteiro está visível
  assert.match(html, /class="pk-tile is-off" data-pkg-m="-1" disabled[^>]*aria-label="jan \(pago\)"/);   // janeiro: pago, cinza, desabilitado
  assert.match(tile(html, 0), /pk-tile is-on/); assert.match(tile(html, 5), /pk-tile is-on/);            // fev a jul no pacote
  assert.match(tile(html, 6), /is-open/); assert.doesNotMatch(tile(html, 6), /is-on/);
  assert.match(html, /Você economiza[\s\S]*R\$ 103,50/); assert.match(html, /11,5% de desconto/); assert.match(html, /Pagando mês a mês[\s\S]*R\$ 900,00/); assert.match(html, /No pacote[\s\S]*R\$ 796,50/);
  assert.match(html, /é como ganhar 0,7 mensalidade de graça/); assert.match(html, /taxa de 20%/); assert.match(html, /7 dias/);
  assert.match(html, /Contratar por R\$ 796,50/);
  assert.match(html, /pk-pix/); assert.match(html, /pk-cardic/); assert.match(html, /economiza R\$ 103,50/);          // ícones e economia por forma de pagamento
});

test('months before today are gray and cannot be chosen', async () => {
  const f = fixture({ handlers: { quote: { ...quote, quote: { ...quote.quote, startMonth: '2027-05-01' } } }, today: '2027-05-03', payments: [{ status: 'RECEIVED', due_date: '2027-04-10' }] });
  await f.api.load(); await f.click({ 'data-pkg-open': 'a' }); const html = f.dialog.innerHTML;
  for (const m of ['jan', 'fev', 'mar', 'abr']) assert.match(html, new RegExp(`is-off"[^>]*disabled[^>]*aria-label="${m}`));
  f.live(); await f.click({ 'data-pkg-m': '-2' }); await f.click({ 'data-pkg-m': '-1' });
  assert.equal(f.els['#pkgTiles'].innerHTML, '');                                         // tocar no que já passou não muda nada
});

test('an overdue month blocks the package until it is paid', async () => {
  const f = fixture({ handlers: { quote: { eligible: false, reason: 'Regularize as mensalidades em atraso para contratar um pacote.' } }, today: '2027-03-05', payments: [jan, { status: 'OVERDUE', due_date: '2027-02-10' }] });
  await f.api.load(); await f.click({ 'data-pkg-open': 'a' }); const html = f.dialog.innerHTML;
  assert.match(html, /pk-tile is-late[^>]*disabled[^>]*aria-label="fev \(em atraso\)"/); assert.match(html, /Primeiro, pague a mensalidade em atraso/); assert.match(html, /Regularize/);
  assert.doesNotMatch(html, /is-on|is-open|data-pkg-buy/); assert.match(html, /Ver mensalidades em atraso/); assert.match(html, /data-billing-close/);
  f.live(); await f.click({ 'data-pkg-m': '3' }); assert.deepEqual(f.calls.map(c => c.action), ['quote']);        // nada é escolhido nem enviado
  assert.equal(f.els['#pkgTiles'].innerHTML, '');
  const other = fixture({ handlers: { quote: { eligible: false, reason: 'Este atleta já tem um pacote em andamento.' } } }); await other.api.load(); await other.click({ 'data-pkg-open': 'a' });
  assert.match(other.dialog.innerHTML, /Pacote indisponível agora/); assert.match(other.dialog.innerHTML, /em andamento/); assert.doesNotMatch(other.dialog.innerHTML, /pk-tile/);
});

test('the choice stops before the first paid month and at the end of the year', async () => {
  const f = fixture({ handlers: { quote }, payments: [jan, { status: 'RECEIVED', due_date: '2027-06-10' }] }); await f.api.load(); await f.click({ 'data-pkg-open': 'a' });
  const html = f.dialog.innerHTML;
  assert.match(tile(html, 3), /is-open|is-on/); assert.doesNotMatch(tile(html, 3), /disabled/);                   // maio: livre
  assert.match(html, /is-off"[^>]*data-pkg-m="4" disabled[^>]*aria-label="jun \(pago\)"/);                       // junho já está pago: a escolha para em maio
  assert.match(tile(html, 5), /disabled/);
  const nov = fixture({ handlers: { quote: { ...quote, quote: { ...quote.quote, startMonth: '2027-11-01' } } }, today: '2027-11-02' }); await nov.api.load(); await nov.click({ 'data-pkg-open': 'a' });
  assert.match(nov.dialog.innerHTML, /Não há meses livres suficientes/);                                          // novembro: só 2 meses restam
});

test('tapping a month sets the end of the package, never below the minimum, and updates price and gain', async () => {
  const f = fixture({ handlers: { quote }, payments: [jan] }); await f.api.load(); await f.click({ 'data-pkg-open': 'a' }); f.live();
  await f.click({ 'data-pkg-m': '8' });                                                       // até outubro: 9 meses
  assert.match(f.els['#pkgSummary'].innerHTML, /9 meses/); assert.match(f.els['#pkgSummary'].innerHTML, /13% de desconto/);
  assert.equal(f.api.total(15000, 9, 'PIX'), 117450); assert.match(f.els['#pkgBuy'].textContent, /Contratar por R\$ 1174,50/);
  await f.click({ 'data-pkg-m': '0' });                                                       // primeiro mês: vale o mínimo de 3
  assert.match(f.els['#pkgSummary'].innerHTML, /3 meses/); assert.match(f.els['#pkgSummary'].innerHTML, /R\$ 31,50/);
  await f.click({ 'data-pkg-m': '10' });                                                      // dezembro: 11 meses (o máximo) cabem
  assert.match(f.els['#pkgSummary'].innerHTML, /11 meses/); assert.match(f.els['#pkgSummary'].innerHTML, /R\$ 214,50/);
  await f.click({ 'data-pkg-m': '11' });                                                      // depois de dezembro não existe: ignorado
  assert.match(f.els['#pkgSummary'].innerHTML, /11 meses/);
  await f.click({ 'data-pkg-m': '0' });
  await f.listeners.change({ target: { closest: s => s === 'input[name=pkgMethod]' ? { value: 'CREDIT_CARD' } : null } });
  assert.match(f.els['#pkgSummary'].innerHTML, /5% de desconto/); assert.match(f.els['[data-pkg-save="CREDIT_CARD"]'].textContent, /^economiza R\$ /);
});

test('buying requires the terms, never sends a price and shows the payment', async () => {
  const f = fixture({ handlers: { quote, purchase: { packageId: 'k', invoiceUrl: 'https://sandbox.asaas.com/i/abc', pix: { payload: 'PIXCODE', encodedImage: 'AAA=' }, quote: { totalCents: 79650 } } }, payments: [jan] });
  await f.api.load(); await f.click({ 'data-pkg-open': 'a' });
  await f.click({ 'data-pkg-buy': '' }); assert.deepEqual(f.calls.map(c => c.action), ['quote']); assert.match(f.msgs.at(-1), /Marque a confirmação/);
  f.els['#pkgTerms'] = { checked: true }; f.live();
  await f.listeners.change({ target: { closest: s => s === 'input[name=pkgMethod]' ? { value: 'CREDIT_CARD' } : null } });
  await f.click({ 'data-pkg-buy': '' });
  const sent = f.calls.at(-1); assert.deepEqual(sent, { action: 'purchase', athleteId: 'a', months: 6, method: 'CREDIT_CARD', acceptTerms: true, termsVersion: 'pacote-2027-v1' });
  assert.ok(!('totalCents' in sent) && !('valueCents' in sent));
  assert.match(f.dialog.innerHTML, /Pagar pacote com cartão/); assert.match(f.dialog.innerHTML, /href="https:\/\/sandbox\.asaas\.com\/i\/abc"/);
  const pix = fixture({ handlers: { quote, purchase: { invoiceUrl: 'https://evil.example/x', pix: { payload: 'PIXCODE', encodedImage: 'AAA=' }, quote: { totalCents: 79650 } } }, payments: [jan] });
  await pix.api.load(); await pix.click({ 'data-pkg-open': 'a' }); pix.els['#pkgTerms'] = { checked: true }; await pix.click({ 'data-pkg-buy': '' });
  assert.match(pix.dialog.innerHTML, /PIXCODE/); assert.match(pix.dialog.innerHTML, /data-billing-copy/); assert.doesNotMatch(pix.dialog.innerHTML, /evil\.example/);   // link fora do Asaas é descartado
});

test('server refusals are shown to the family and nothing else changes', async () => {
  const f = fixture({ handlers: { quote, purchase: { error: 'Regularize as mensalidades em atraso para contratar um pacote.' } }, payments: [jan] });
  await f.api.load(); await f.click({ 'data-pkg-open': 'a' }); f.els['#pkgTerms'] = { checked: true }; await f.click({ 'data-pkg-buy': '' });
  assert.match(f.msgs.at(-1), /Regularize/); assert.doesNotMatch(f.dialog.innerHTML, /Pagar pacote/);
});

test('exit flow shows the real numbers, re-quotes for an exemption and sends only package and reason', async () => {
  const pkg = { id: 'k', athlete_id: 'a', status: 'active', start_month: '2027-02-01', months: 6, total_cents: 79650, discount_percent: 11.5, covered_months: [] };
  const q = o => ({ monthsUsed: 2, usedCents: 30000, balanceCents: 49650, feePercent: 20, feeCents: 9930, refundCents: 39720, regret: false, ...o });
  const f = fixture({ packages: [pkg], handlers: { exit_quote: b => b.exemption ? q({ feePercent: 0, feeCents: 0, refundCents: 49650 }) : q(), exit_request: { exitId: 'e' } } });
  await f.api.load(); await f.click({ 'data-pkg-exit': 'k' });
  assert.match(f.dialog.innerHTML, /R\$ 397,20/); assert.match(f.dialog.innerHTML, /Taxa de saída \(20%\)/);
  f.els['#pkgExitBody'] = { innerHTML: '' };
  await f.listeners.change({ target: { closest: s => s === '[data-pkg-exemption]' ? { value: 'atestado' } : null } });
  assert.match(f.els['#pkgExitBody'].innerHTML, /R\$ 496,50/);
  f.els['#pkgExemption'] = { value: 'atestado' }; await f.click({ 'data-pkg-exit-send': '' });
  assert.deepEqual(f.calls.at(-1), { action: 'exit_request', packageId: 'k', exemption: 'atestado' });
  assert.match(f.dialog.innerHTML, /Pedido enviado/);
  const pending = fixture({ packages: [{ ...pkg, status: 'exit_requested', exit: { refund_cents: 39720 } }] }); await pending.api.load();
  const html = pending.api.render(pending.athlete, {}); assert.match(html, /em análise/); assert.match(html, /R\$ 397,20/); assert.doesNotMatch(html, /data-pkg-exit=/);
});

test('monthsOf tells the month-by-month strip which months a package covers, awaits, used or refunded', async () => {
  const pkg = (id, status, months) => ({ id, athlete_id: 'a', status, covered_months: months.map(([m, s]) => ({ month: m, status: s })) });
  const f = fixture({ packages: [
    pkg('1', 'active', [['2027-02-01', 'covered'], ['2027-03-01', 'covered']]),
    pkg('2', 'exited', [['2027-04-01', 'used'], ['2027-05-01', 'refunded'], ['2027-06-01', 'covered']]),
    { id: '3', athlete_id: 'other', status: 'active', covered_months: [{ month: '2027-09-01', status: 'covered' }] }] });
  await f.api.load();
  assert.deepEqual(JSON.parse(JSON.stringify(f.api.monthsOf('a'))), { '2027-02': 'covered', '2027-03': 'covered', '2027-04': 'used', '2027-05': 'refunded' });
  const g = fixture({ packages: [pkg('4', 'awaiting_payment', [['2027-02-01', 'covered']])] }); await g.api.load();
  assert.deepEqual(JSON.parse(JSON.stringify(g.api.monthsOf('a'))), { '2027-02': 'wait' });
});
