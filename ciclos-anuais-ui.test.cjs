// Ciclo anual no Huddle (módulo js/season.js, barra superior e carregamento). Uso: node ciclos-anuais-ui.test.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { seasonBrazilYear, seasonWindow, seasonNormalize, seasonHas, seasonApply } = require('./js/season.js');

assert.equal(seasonBrazilYear(new Date('2027-01-01T02:59:59Z')), 2026, '23h59 de 31/12 em Brasília ainda é 2026');
assert.equal(seasonBrazilYear(new Date('2027-01-01T03:00:00Z')), 2027, '0h de 01/01 em Brasília já é 2027');

const w = seasonWindow(2027);
assert.deepEqual([w.start, w.end], ['2027-01-01', '2027-12-31']);
assert.equal(w.startTs, '2027-01-01T00:00:00-03:00'); assert.equal(w.endTs, '2028-01-01T00:00:00-03:00');

const s = seasonNormalize({ year: 2027, grace_until: '2027-01-31', preview: false, current_year: 2027, years: [2026, 2027] });
assert.equal(s.year, 2027); assert.equal(s.graceUntil, '2027-01-31'); assert.equal(s.loaded, true);
const fb = seasonNormalize(null, new Date('2027-03-10T12:00:00Z'));
assert.equal(fb.year, 2027); assert.equal(fb.loaded, false); assert.equal(fb.preview, false);
assert.equal(seasonNormalize({ year: 2026, preview: true, current_year: 2027 }).preview, true);

assert.equal(seasonHas(w, '2027-01-01'), true); assert.equal(seasonHas(w, '2026-12-31'), false);
assert.equal(seasonHas(w, '2027-01-01T02:59:59Z'), false); assert.equal(seasonHas(w, '2027-01-01T03:00:00Z'), true);
assert.equal(seasonHas(w, '2028-01-01T03:00:00Z'), false); assert.equal(seasonHas(w, null), false);

const calls = [], q = { gte(c, v) { calls.push(['gte', c, v]); return q; }, lte(c, v) { calls.push(['lte', c, v]); return q; }, lt(c, v) { calls.push(['lt', c, v]); return q; } };
seasonApply(q, w, 'started_at'); seasonApply(q, w, 'due_date', true);
assert.deepEqual(calls, [['gte', 'started_at', w.startTs], ['lt', 'started_at', w.endTs], ['gte', 'due_date', '2027-01-01'], ['lte', 'due_date', '2027-12-31']]);

// Ligações: barra superior, carregamento junto com os dados e ordem dos scripts
const html = fs.readFileSync('index.html', 'utf8'), live = fs.readFileSync('js/live-data.js', 'utf8'), css = fs.readFileSync('styles.css', 'utf8');
assert.ok(html.includes('id="seasonChip"'), 'rótulo do ciclo na barra superior');
assert.ok(html.indexOf('js/season.js') > 0 && html.indexOf('js/season.js') < html.indexOf('js/live-data.js'), 'season.js antes de live-data.js');
assert.ok(live.includes('seasonLoad()'), 'o ciclo carrega junto com os dados do painel');
assert.ok(css.includes('.season-chip'), 'estilo do rótulo');
assert.ok(fs.readFileSync('js/season.js', 'utf8').includes("rpc('season_info'"), 'usa a função do banco');
assert.match(fs.readFileSync('js/version.js', 'utf8'), /v2\.(2[1-9]|[3-9]\d)\.\d+/);

console.log('Ciclo anual (Huddle): janela, virada à 0h de Brasília, recorte de consulta e rótulo na barra superior.');

// Painel pelo ciclo e situação do atleta
{
  const { seasonAthleteState } = require('./js/season.js');
  const s27 = seasonNormalize({ year: 2027, grace_until: '2027-01-31', current_year: 2027 }), s26 = seasonNormalize({ year: 2026, current_year: 2026 });
  const a = { id: 'a', is_active: true, created_at: '2025-03-01T10:00:00Z' };
  assert.equal(seasonAthleteState(s26, a, {}, '2026-12-02'), 'active');
  assert.equal(seasonAthleteState(s27, a, {}, '2027-01-31'), 'out'); // rematrícula não paga fica fora
  assert.equal(seasonAthleteState(s27, a, {}, '2027-02-01'), 'out');
  assert.equal(seasonAthleteState(s27, a, { a: 'concluida' }, '2027-03-01'), 'active');
  assert.equal(seasonAthleteState(s27, a, { a: 'declinada' }, '2027-01-10'), 'out');
  assert.equal(seasonAthleteState(s27, { ...a, created_at: '2027-01-20T12:00:00Z' }, {}, '2027-03-01'), 'out'); // cadastro novo sem pagar
  assert.equal(seasonAthleteState(s27, { ...a, created_at: '2027-01-20T12:00:00Z' }, { a: 'concluida' }, '2027-03-01'), 'active'); // 1ª proporcional paga
  const l = fs.readFileSync('js/live-data.js', 'utf8');
  for (const t of ['await seasonLoad()', 'logs = cycleLogs;', 'competitions = competitions.filter(c => inCycle(c.scheduled_at))', 'tryouts = tryouts.filter(b => inCycle(b.scheduled_at) || inCycle(b.created_at))', "seasonAthleteState(SEASON, a, SEASON_REENROLL)", 'inPay(i.item_date)']) assert.ok(l.includes(t), 'falta: ' + t);
  console.log('Painel do Huddle pelo ciclo e rematrícula pendente.');
}

// Arquivo do ciclo
{
  const a = fs.readFileSync('js/archive.js', 'utf8'), m = fs.readFileSync('js/main.js', 'utf8'), l = fs.readFileSync('js/live-data.js', 'utf8'), h = fs.readFileSync('index.html', 'utf8');
  for (const t of ['SEASON.year < SEASON.currentYear', "APOLLO_AUTH.access?.role === 'admin'", 'archive-exit', 'somente leitura']) assert.ok(a.includes(t), 'archive.js: ' + t);
  assert.ok(m.includes('if (archiveActive()) return archiveRender();') && m.includes("!['archive-exit', 'archive-payroll', 'logout'].includes(a)"), 'render e cliques bloqueados no arquivo');
  assert.ok(l.includes("archiveActive()) throw new Error('O arquivo do ciclo é somente leitura.')"), 'gravação bloqueada');
  assert.ok(h.indexOf('js/archive.js') > h.indexOf('js/season.js') && h.indexOf('js/archive.js') < h.indexOf('js/main.js'), 'ordem dos scripts');
  console.log('Arquivo do ciclo: só administrador, somente leitura, fora do menu.');
}

// Financeiro pelo ciclo
{
  const { seasonLensReport } = require('./js/season.js');
  const s27 = seasonNormalize({ year: 2027, grace_until: '2027-01-31', current_year: 2027 }), s26 = seasonNormalize({ year: 2026, current_year: 2027 });
  const rec = [{ date: '2026-12-31' }, { date: '2027-01-01' }, { date: '2027-06-10' }];
  assert.deepEqual(seasonLensReport('receivables', rec, s27).map(r => r.date), ['2027-01-01', '2027-06-10']);
  assert.deepEqual(seasonLensReport('statement', rec, s26).map(r => r.date), ['2026-12-31']);
  assert.deepEqual(seasonLensReport('flow', [{ month: '2026-12' }, { month: '2027-01' }], s27).map(r => r.month), ['2027-01']);
  const open = [
    { key: 'a', installments: [{ date: '2026-10-10', amount: 100 }, { date: '2027-02-10', amount: 100 }], open: 200, dueDates: ['2026-10-10', '2027-02-10'] },
    { key: 'b', installments: [{ date: '2028-01-10', amount: 50 }], open: 50 },
    { key: 'c', installments: [{ date: '2026-11-10', amount: 70 }, { date: '2028-01-10', amount: 30 }], open: 100 }
  ];
  const o27 = seasonLensReport('open', open, s27);
  assert.deepEqual(o27.map(r => r.key), ['a', 'c'], 'dívida de 2026 atravessa a virada; parcela de 2028 fica fora');
  assert.equal(o27.find(r => r.key === 'c').open, 70, 'saldo recalculado sem a parcela futura');
  assert.deepEqual(seasonLensReport('open', open, s26).map(r => r.key), ['a', 'c'], 'em 2026 só entram parcelas até 31/12/2026');
  assert.equal(seasonLensReport('open', open, s26).find(r => r.key === 'a').open, 100);
  const f = ['finApplyLens();', 'seasonLensReport(type,'], fdb = fs.readFileSync('js/finance-db.js', 'utf8');
  for (const t of f) assert.ok(fdb.includes(t), 'finance-db: ' + t);
  assert.ok(fs.readFileSync('js/finance-page.js', 'utf8').includes('seasonHas(SEASON, r.entry_date)'));
  assert.ok(fs.readFileSync('js/billing-page.js', 'utf8').includes('cycleHas(p)'));
  assert.ok(fs.readFileSync('js/pages-ops.js', 'utf8').includes('.filter(m => m.getFullYear() === SEASON.year)'));
  console.log('Financeiro pelo ciclo: recebimentos, extrato, fluxo, vendas em aberto (dívida atravessa), manuais, cobranças e meses.');
}

// Visão geral em foco
{
  const h = fs.readFileSync('js/home.js', 'utf8'), c = fs.readFileSync('ux.css', 'utf8');
  for (const t of ['Comece por aqui', 'ov-tiles', 'Mais ${rest.length} pendência', 'ovUpcomingHTML']) assert.ok(h.includes(t), 'home.js: ' + t);
  for (const t of ['.ov-hero', '.ov-tile', '.ov-up-grid', 'align-items:stretch']) assert.ok(c.includes(t), 'ux.css: ' + t);
  assert.ok(fs.readFileSync('js/onboarding.js', 'utf8').includes("'.ov-tasks'"), 'o guia continua apontando para o bloco');
  console.log('Visão geral em foco: destaque, três números e o resto recolhido.');
}
