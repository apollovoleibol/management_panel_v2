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

test('conferência de 2026: a Folha vê o ano inteiro até 31/01/2027 e depois fecha sozinha', () => {
  const ctx = vm.createContext({ document: { getElementById: () => null }, sessionStorage: { getItem: () => null } });
  vm.runInContext(fs.readFileSync(`${__dirname}/js/season.js`, 'utf8'), ctx);
  const run = c => vm.runInContext(c, ctx), s27 = `seasonNormalize({ year: 2027, current_year: 2027 })`;
  for (const d of ['2026-01-01', '2026-10-15', '2026-12-31', '2026-10-31T23:30:00-03:00']) assert.equal(run(`seasonHas(seasonPayrollWindow(${s27}, '2026-12-21'), '${d}')`), true, d);
  assert.equal(run(`seasonHas(seasonPayrollWindow(${s27}, '2026-12-21'), '2025-12-31')`), false);
  assert.equal(run(`seasonPayrollWindow(${s27}, '2026-12-21').month`), '2026-12');
  assert.equal(run(`seasonPayrollWindow(${s27}, '2027-01-31').start`), '2026-01-01');
  assert.equal(run(`seasonPayrollWindow(${s27}, '2027-02-01')`), null, 'fecha sozinha');
  assert.equal(run(`seasonPayrollWindow(seasonNormalize({ year: 2028, current_year: 2028 }), '2028-01-10')`).start, '2027-12-01', 'próxima virada: só dezembro');
  assert.equal(run(`seasonPayrollWindow(seasonNormalize({ year: 2026, preview: true, current_year: 2027 }), '2026-12-21')`), null, 'arquivo');
  assert.match(fs.readFileSync(`${__dirname}/js/live-data.js`, 'utf8'), /const carry = typeof seasonPayrollWindow === 'function' \? seasonPayrollWindow\(\) : null/);
});

test('a Folha usa a janela: lançamentos, pagamentos e treinos do app de dezembro; o resto do Huddle não', () => {
  const live = fs.readFileSync(`${__dirname}/js/live-data.js`, 'utf8'), pay = fs.readFileSync(`${__dirname}/js/payroll.js`, 'utf8');
  assert.match(live, /COACH_ITEMS = items\.filter\(i => inPay\(i\.item_date\)\)/);
  assert.match(live, /payouts\.filter\(p => inPay\(p\.month\.slice\(0, 10\)\)\)/);
  assert.match(live, /logs = cycleLogs;/, 'agenda e indicadores seguem só com o ciclo');
  assert.match(pay, /PAY_CARRY_SESSIONS/);
  assert.match(pay, /carry && carry === monthKey\(TODAY\) \? carry : CUR_MONTH/);
});

test('Arquivo 2026: o atalho da Folha aparece só enquanto ela está aberta e para quem vê a Folha', () => {
  const ctx = vm.createContext({ document: { getElementById: () => null }, sessionStorage: { getItem: () => null }, canView: () => true });
  for (const f of ['season', 'archive']) vm.runInContext(fs.readFileSync(`${__dirname}/js/${f}.js`, 'utf8'), ctx);
  const run = c => vm.runInContext(c, ctx);
  run(`SEASON = seasonNormalize({ year: 2026, preview: true, current_year: 2027 })`);
  assert.equal(run(`archivePayrollOpen('2026-12-21')`), true);
  assert.equal(run(`archivePayrollOpen('2027-02-01')`), false, 'fechou');
  run(`canView = () => false`); assert.equal(run(`archivePayrollOpen('2026-12-21')`), false, 'sem acesso à Folha');
  assert.match(fs.readFileSync(`${__dirname}/js/main.js`, 'utf8'), /a === 'archive-payroll'\) \{ S\.page = 'payments'/);
});
