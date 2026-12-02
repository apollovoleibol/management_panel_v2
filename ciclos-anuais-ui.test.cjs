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
assert.match(fs.readFileSync('js/version.js', 'utf8'), /v2\.2[1-9]\.\d+/);

console.log('Ciclo anual (Huddle): janela, virada à 0h de Brasília, recorte de consulta e rótulo na barra superior.');

// Painel pelo ciclo e situação do atleta
{
  const { seasonAthleteState } = require('./js/season.js');
  const s27 = seasonNormalize({ year: 2027, grace_until: '2027-01-31', current_year: 2027 }), s26 = seasonNormalize({ year: 2026, current_year: 2026 });
  const a = { id: 'a', is_active: true, created_at: '2025-03-01T10:00:00Z' };
  assert.equal(seasonAthleteState(s26, a, {}, '2026-12-02'), 'active');
  assert.equal(seasonAthleteState(s27, a, {}, '2027-01-31'), 'pending');
  assert.equal(seasonAthleteState(s27, a, {}, '2027-02-01'), 'out');
  assert.equal(seasonAthleteState(s27, a, { a: 'concluida' }, '2027-03-01'), 'active');
  assert.equal(seasonAthleteState(s27, a, { a: 'declinada' }, '2027-01-10'), 'out');
  assert.equal(seasonAthleteState(s27, { ...a, created_at: '2027-01-20T12:00:00Z' }, {}, '2027-03-01'), 'active');
  const l = fs.readFileSync('js/live-data.js', 'utf8');
  for (const t of ['await seasonLoad()', 'logs = cycleLogs;', 'competitions = competitions.filter(c => inCycle(c.scheduled_at))', 'tryouts = tryouts.filter(b => inCycle(b.scheduled_at) || inCycle(b.created_at))', "seasonAthleteState(SEASON, a, SEASON_REENROLL)", 'inCycle(i.item_date)']) assert.ok(l.includes(t), 'falta: ' + t);
  console.log('Painel do Huddle pelo ciclo e rematrícula pendente.');
}

// Arquivo do ciclo
{
  const a = fs.readFileSync('js/archive.js', 'utf8'), m = fs.readFileSync('js/main.js', 'utf8'), l = fs.readFileSync('js/live-data.js', 'utf8'), h = fs.readFileSync('index.html', 'utf8');
  for (const t of ['SEASON.year < SEASON.currentYear', "APOLLO_AUTH.access?.role === 'admin'", 'archive-exit', 'somente leitura']) assert.ok(a.includes(t), 'archive.js: ' + t);
  assert.ok(m.includes('if (archiveActive()) return archiveRender();') && m.includes("!['archive-exit', 'logout'].includes(a)"), 'render e cliques bloqueados no arquivo');
  assert.ok(l.includes("archiveActive()) throw new Error('O arquivo do ciclo é somente leitura.')"), 'gravação bloqueada');
  assert.ok(h.indexOf('js/archive.js') > h.indexOf('js/season.js') && h.indexOf('js/archive.js') < h.indexOf('js/main.js'), 'ordem dos scripts');
  console.log('Arquivo do ciclo: só administrador, somente leitura, fora do menu.');
}
