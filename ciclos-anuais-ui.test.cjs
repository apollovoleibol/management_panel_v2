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
assert.match(fs.readFileSync('js/version.js', 'utf8'), /v2\.20\.0/);

console.log('Ciclo anual (Huddle): janela, virada à 0h de Brasília, recorte de consulta e rótulo na barra superior.');
