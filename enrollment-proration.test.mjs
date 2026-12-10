import test from 'node:test';
import assert from 'node:assert/strict';
import { plannedSessions, monthSessions, quoteEnrollment, startOptions, explainProration, firstChargeDescription } from './supabase/functions/_shared/enrollment-proration.mjs';

// Equipe ABCD: terça (2) e sábado (6). Fevereiro de 2027: 8 treinos; o dia 23 (terça) tem evento e cancela.
const abcd = [{ day: 2, start: '19:00', end: '20:30' }, { day: 6, start: '09:00', end: '10:30' }];
const base = { monthlyCents: 10000, schedule: abcd, cancelled: ['2027-02-23'] };

test('fevereiro de 2027 tem 8 treinos previstos e 7 depois do cancelamento', () => {
  assert.equal(plannedSessions(abcd, 2027, 2).length, 8);
  assert.deepEqual(monthSessions(abcd, 2027, 2, ['2027-02-23']).map(s => s.date),
    ['2027-02-02', '2027-02-06', '2027-02-09', '2027-02-13', '2027-02-16', '2027-02-20', '2027-02-27']);
});

test('exemplo do produto: entra no dia 18, restam 2 treinos de 7, paga R$ 28,57', () => {
  const q = quoteEnrollment({ ...base, startDate: '2027-02-20' });
  assert.deepEqual([q.planned, q.cancelled, q.held, q.remaining, q.cents, q.full], [8, 1, 7, 2, 2857, false]);
  assert.deepEqual(q.sessions, ['2027-02-20', '2027-02-27']);
});

test('começar no primeiro treino do mês cobra a mensalidade inteira', () => {
  const q = quoteEnrollment({ ...base, startDate: '2027-02-02' });
  assert.equal(q.cents, 10000); assert.equal(q.full, true);
});

test('o treino cancelado não pode ser a data de início e não conta como restante', () => {
  assert.throws(() => quoteEnrollment({ ...base, startDate: '2027-02-23' }), /dia de treino/);
  assert.equal(quoteEnrollment({ ...base, startDate: '2027-02-16' }).remaining, 3);
});

test('dia sem treino, mês sem treino e valores inválidos são recusados', () => {
  assert.throws(() => quoteEnrollment({ ...base, startDate: '2027-02-18' }), /dia de treino/);
  assert.throws(() => quoteEnrollment({ ...base, schedule: [], startDate: '2027-02-20' }), /não tem treinos/);
  assert.throws(() => quoteEnrollment({ ...base, monthlyCents: 99.5, startDate: '2027-02-20' }), /Mensalidade/);
  assert.throws(() => quoteEnrollment({ ...base, startDate: '18/02/2027' }), /Data/);
});

test('arredonda ao centavo mais próximo e nunca passa da mensalidade', () => {
  for (const monthlyCents of [9990, 10490, 11090, 18990]) for (const s of monthSessions(abcd, 2027, 3)) {
    const q = quoteEnrollment({ monthlyCents, schedule: abcd, startDate: s.date });
    assert.ok(q.cents > 0 && q.cents <= monthlyCents);
    assert.equal(q.cents, Math.round(monthlyCents * q.remaining / q.held));
  }
});

test('opções de início a partir da aprovação em 17/02: 20/02, 27/02, 02/03 e o primeiro treino de março', () => {
  const opts = startOptions({ ...base, fromDate: '2027-02-17' });
  assert.deepEqual(opts.map(o => o.startDate), ['2027-02-20', '2027-02-27', '2027-03-02']);
  assert.equal(opts[0].soonest, true); assert.equal(opts[0].cents, 2857);
  assert.equal(opts[2].full, true); assert.equal(opts[2].cents, 10000);
});

test('virada de ano: aprovado em 29/12 oferece janeiro', () => {
  const opts = startOptions({ monthlyCents: 10000, schedule: abcd, fromDate: '2027-12-29' });
  assert.ok(opts.some(o => o.month === '2028-01' && o.full));
});

test('o texto mostra a conta inteira, em português', () => {
  const t = explainProration(quoteEnrollment({ ...base, startDate: '2027-02-20' })).join(' ');
  assert.match(t, /R\$\s?100,00/); assert.match(t, /7 treinos \(8 previstos, 1 cancelado\)/);
  assert.match(t, /20\/02\/2027/); assert.match(t, /×\s2\s÷\s7\s=\sR\$\s?28,57/); assert.match(t, /mensalidade inteira/);
  const full = explainProration(quoteEnrollment({ ...base, startDate: '2027-02-02' })).join(' ');
  assert.match(full, /paga a mensalidade inteira/);
});

// ── Recesso entre ciclos (09/12/2026) e base do mês completo (10/12/2026) ──
// Os treinos do recesso não acontecem: não entram no que o atleta paga, mas a base continua sendo o mês completo da grade.
const CICLOS = [{ year: 2026, trainings_from: null, trainings_until: '2026-12-12' }, { year: 2027, trainings_from: '2027-01-16', trainings_until: null }];
const SAB = [{ day: 6, start: '10:30', end: '12:30' }];                                              // Johnson (sábado)
const TER_QUI = [{ day: 2, start: '16:30', end: '18:00' }, { day: 4, start: '16:30', end: '18:00' }]; // Sub-17/18 Masculino
const TER_QUI_SEX = [...TER_QUI, { day: 5, start: '15:00', end: '16:30' }];                          // 3x por semana
test('regra de 10/12: quem começa no primeiro treino do ciclo 2027 (16/01) paga só os treinos de janeiro', () => {
  const sab = quoteEnrollment({ monthlyCents: 10000, schedule: SAB, seasons: CICLOS, startDate: '2027-01-16' });
  assert.deepEqual([sab.held, sab.recess, sab.remaining, sab.cents, sab.full], [5, 2, 3, 6000, false]); // 3 de 5 sábados
  assert.deepEqual(sab.sessions, ['2027-01-16', '2027-01-23', '2027-01-30']);
  const tq = quoteEnrollment({ monthlyCents: 10000, schedule: TER_QUI, seasons: CICLOS, startDate: '2027-01-19' });
  assert.deepEqual([tq.held, tq.recess, tq.remaining, tq.cents], [8, 4, 4, 5000]);                     // 4 de 8
  const tqs = quoteEnrollment({ monthlyCents: 19990, schedule: TER_QUI_SEX, seasons: CICLOS, startDate: '2027-01-19' });
  assert.deepEqual([tqs.held, tqs.remaining, tqs.cents], [13, 6, Math.round(19990 * 6 / 13)]);        // 6 de 13
  assert.throws(() => quoteEnrollment({ monthlyCents: 10000, schedule: SAB, seasons: CICLOS, startDate: '2027-01-09' }), /dia de treino/, '09/01 é recesso');
});
test('o texto explica o recesso e nunca fala em mensalidade inteira para janeiro', () => {
  const t = explainProration(quoteEnrollment({ monthlyCents: 10000, schedule: SAB, seasons: CICLOS, startDate: '2027-01-16' })).join(' ');
  assert.match(t, /em janeiro, a grade da equipe tem 5 treinos\./);
  assert.match(t, /2 desses treinos ficam no recesso entre os ciclos e não são cobrados/);
  assert.match(t, /×\s3\s÷\s5\s=\sR\$\s?60,00/);
  assert.doesNotMatch(t, /paga a mensalidade inteira/);
});
test('fim de ciclo (dezembro): 1 sábado de 4 no mês; os do recesso não são cobrados', () => {
  const q = quoteEnrollment({ monthlyCents: 11990, schedule: SAB, seasons: CICLOS, startDate: '2026-12-12' });
  assert.deepEqual([q.held, q.recess, q.remaining, q.cents], [4, 2, 1, 2998]);
  assert.throws(() => quoteEnrollment({ monthlyCents: 11990, schedule: SAB, seasons: CICLOS, startDate: '2026-12-19' }), /dia de treino/);
});
test('mês completo, sem recesso: nada muda (primeiro treino = mensalidade inteira)', () => {
  const q = quoteEnrollment({ monthlyCents: 10000, schedule: TER_QUI, seasons: CICLOS, startDate: '2027-02-02' });
  assert.deepEqual([q.recess, q.full, q.cents], [0, true, 10000]);
});
test('opções de início no ciclo 2027 (sábado): 16/01, 23/01, 30/01 e o primeiro de fevereiro', () => {
  const opts = startOptions({ monthlyCents: 10000, schedule: SAB, seasons: CICLOS, fromDate: '2027-01-16' });
  assert.deepEqual(opts.map(o => [o.startDate, o.cents]), [['2027-01-16', 6000], ['2027-01-23', 4000], ['2027-01-30', 2000], ['2027-02-06', 10000]]);
});

test('descrição da 1ª cobrança de recém-matriculado: qualquer mês, valor quebrado explicado; mês inteiro = integral', () => {
  const d = firstChargeDescription({ name: 'Ana Lima', startDate: '2027-05-19', remaining: 2, held: 4, full: false });
  assert.equal(d, '1ª mensalidade PROPORCIONAL de atleta RECÉM-MATRICULADO(A) · Ana Lima · maio/2027: cobra só os treinos a partir da entrada em 19/05 (2 de 4 treinos previstos na grade do mês, sem os cancelados). Valor quebrado de propósito; as mensalidades seguintes são integrais.');
  assert.match(firstChargeDescription({ name: 'Ana Lima', startDate: '2027-08-02', remaining: 5, held: 5, full: true }), /^1ª mensalidade de atleta RECÉM-MATRICULADO\(A\) · Ana Lima · agosto\/2027: entrada no 1º treino do mês, valor integral\.$/);
  assert.ok(firstChargeDescription({ name: 'x'.repeat(600), startDate: '2027-03-10', remaining: 1, held: 4 }).length <= 500);
});
