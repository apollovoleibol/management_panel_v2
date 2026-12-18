// Virada antecipada (129): dezembro do ciclo anterior continua na Folha até 31/01.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('janela de fechamento: dezembro anterior até 31/01, nunca no arquivo nem na prévia', () => {
  const ctx = vm.createContext({ document: { getElementById: () => null }, sessionStorage: { getItem: () => null } });
  vm.runInContext(fs.readFileSync(`${__dirname}/js/season.js`, 'utf8'), ctx);
  const run = c => vm.runInContext(c, ctx);
  const w = run(`seasonCarryWindow(seasonNormalize({ year: 2027, current_year: 2027 }), '2026-12-17')`);
  assert.equal(w.month, '2026-12'); assert.equal(w.start, '2026-12-01'); assert.equal(w.endTs, '2027-01-01T00:00:00-03:00');
  assert.equal(run(`seasonHas(seasonCarryWindow(seasonNormalize({ year: 2027 }), '2027-01-31'), '2026-12-16')`), true);
  assert.equal(run(`seasonCarryWindow(seasonNormalize({ year: 2027 }), '2027-02-01')`), null, 'passou de 31/01');
  assert.equal(run(`seasonCarryWindow(seasonNormalize({ year: 2026, preview: true, current_year: 2027 }), '2026-12-17')`), null, 'arquivo');
});

test('a Folha usa a janela: lançamentos, pagamentos e treinos do app de dezembro; o resto do Huddle não', () => {
  const live = fs.readFileSync(`${__dirname}/js/live-data.js`, 'utf8'), pay = fs.readFileSync(`${__dirname}/js/payroll.js`, 'utf8');
  assert.match(live, /COACH_ITEMS = items\.filter\(i => inPay\(i\.item_date\)\)/);
  assert.match(live, /payouts\.filter\(p => inPay\(p\.month\.slice\(0, 10\)\)\)/);
  assert.match(live, /logs = cycleLogs;/, 'agenda e indicadores seguem só com o ciclo');
  assert.match(pay, /PAY_CARRY_SESSIONS/);
  assert.match(pay, /carry && carry === monthKey\(TODAY\) \? carry : CUR_MONTH/);
});
