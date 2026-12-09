import test from 'node:test';
import assert from 'node:assert/strict';
import { plannedSessions, monthSessions, quoteEnrollment, startOptions, explainProration } from './supabase/functions/_shared/enrollment-proration.mjs';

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
  assert.match(t, /20\/02\/2027/); assert.match(t, /× 2 ÷ 7 = R\$\s?28,57/); assert.match(t, /mensalidade inteira/);
  const full = explainProration(quoteEnrollment({ ...base, startDate: '2027-02-02' })).join(' ');
  assert.match(full, /paga a mensalidade inteira/);
});

// ── Recesso (correção de 09/12/2026): treinos fora do período de treinos do ciclo não contam ──
const CICLOS = [{ year: 2026, trainings_from: null, trainings_until: '2026-12-12' }, { year: 2027, trainings_from: '2027-01-18', trainings_until: null }];
const ARMSTRONG = [{ day: 1, start: '19:00', end: '20:00' }, { day: 3, start: '19:00', end: '20:00' }, { day: 6, start: '09:00', end: '10:15' }];
test('caso real (Dandara, 09/12): 1x no sábado, começa em 12/12, último treino do ano: 1 de 2 = R$ 59,95', () => {
  const q = quoteEnrollment({ monthlyCents: 11990, schedule: ARMSTRONG.filter(s => s.day === 6), seasons: CICLOS, startDate: '2026-12-12' });
  assert.equal(q.held, 2); assert.equal(q.planned, 2); assert.equal(q.remaining, 1); assert.equal(q.cents, 5995);
  assert.deepEqual(q.sessions, ['2026-12-12']);
  assert.match(explainProration(q).join(' '), /2 treinos\./); assert.doesNotMatch(explainProration(q).join(' '), /previstos/);
  // sem os ciclos, a conta antiga contava 19/12 e 26/12 (o erro): 3 de 4 = R$ 89,93
  assert.equal(quoteEnrollment({ monthlyCents: 11990, schedule: ARMSTRONG.filter(s => s.day === 6), startDate: '2026-12-12' }).cents, 8993);
});
test('caso real (Emily, 02/12): começa no primeiro treino do mês, paga a mensalidade inteira', () => {
  const q = quoteEnrollment({ monthlyCents: 9890, schedule: [{ day: 3, start: '18:00', end: '19:00' }], seasons: CICLOS, startDate: '2026-12-02' });
  assert.equal(q.cents, 9890); assert.equal(q.full, true); assert.deepEqual(q.sessions, ['2026-12-02', '2026-12-09']);
});
test('janeiro: os treinos antes do retorno (18/01) não contam; quem começa no retorno paga janeiro inteiro', () => {
  const sat = [{ day: 6, start: '09:00', end: '10:15' }];
  const first = quoteEnrollment({ monthlyCents: 11990, schedule: ARMSTRONG, seasons: CICLOS, startDate: '2027-01-18' });
  assert.equal(first.full, true); assert.equal(first.cents, 11990); assert.equal(first.sessions[0], '2027-01-18');
  const late = quoteEnrollment({ monthlyCents: 11990, schedule: sat, seasons: CICLOS, startDate: '2027-01-30' });
  assert.equal(late.held, 2); assert.equal(late.remaining, 1); assert.equal(late.cents, 5995);
  assert.throws(() => quoteEnrollment({ monthlyCents: 11990, schedule: sat, seasons: CICLOS, startDate: '2027-01-09' }), /dia de treino/);
  assert.throws(() => quoteEnrollment({ monthlyCents: 11990, schedule: sat, seasons: CICLOS, startDate: '2026-12-19' }), /dia de treino/);
});
test('opções de início em 09/12 (Armstrong 1x sábado): nenhuma data no recesso nem antes do retorno', () => {
  const opts = startOptions({ monthlyCents: 11990, schedule: [{ day: 6, start: '09:00', end: '10:15' }], seasons: CICLOS, fromDate: '2026-12-09' });
  assert.deepEqual(opts.map(o => [o.startDate, o.cents]), [['2026-12-12', 5995], ['2027-01-23', 11990], ['2027-01-30', 5995]]);
});
