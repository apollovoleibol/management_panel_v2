import test from 'node:test';
import assert from 'node:assert/strict';
import { firstDue, firstOfNextMonth, todayBrt } from './supabase/functions/_shared/billing-due.mjs';

const at = s => new Date(`${s}Z`);   // instante em UTC

test('sem data mínima: próxima ocorrência do dia, e hoje já conta como passado', () => {
  assert.equal(firstDue({ dueDay: 10, now: at('2027-02-05T15:00:00') }), '2027-02-10');
  assert.equal(firstDue({ dueDay: 10, now: at('2027-02-10T15:00:00') }), '2027-03-10');
  assert.equal(firstDue({ dueDay: 10, now: at('2027-02-20T15:00:00') }), '2027-03-10');
  assert.equal(firstDue({ dueDay: 28, now: at('2027-12-30T15:00:00') }), '2028-01-28');
});

test('fuso de Brasília: 01h UTC ainda é o dia anterior no Brasil', () => {
  assert.equal(todayBrt(at('2027-02-10T01:00:00')), '2027-02-09');
  assert.equal(firstDue({ dueDay: 10, now: at('2027-02-10T01:00:00') }), '2027-02-10');
});

test('matrícula: o mês de entrada já foi pago, então a assinatura só começa no mês seguinte', () => {
  const notBefore = firstOfNextMonth('2027-02-20');
  assert.equal(notBefore, '2027-03-01');
  // escolheu a forma de pagamento no mesmo dia, dias depois, ou no começo do mês: nunca cai em fevereiro
  for (const now of ['2027-02-17T15:00:00', '2027-02-18T15:00:00', '2027-02-27T15:00:00'])
    assert.equal(firstDue({ dueDay: 10, notBefore, now: at(now) }), '2027-03-10');
  // dia de vencimento antes de hoje continua indo para março; depois de hoje também, e não fevereiro
  assert.equal(firstDue({ dueDay: 25, notBefore, now: at('2027-02-17T15:00:00') }), '2027-03-25');
});

test('início em mês futuro (março): a assinatura começa em abril, e a data mínima passada não atrapalha depois', () => {
  const notBefore = firstOfNextMonth('2027-03-02');
  assert.equal(firstDue({ dueDay: 10, notBefore, now: at('2027-02-17T15:00:00') }), '2027-04-10');
  assert.equal(firstDue({ dueDay: 10, notBefore, now: at('2027-04-02T15:00:00') }), '2027-04-10');
  assert.equal(firstDue({ dueDay: 10, notBefore, now: at('2027-04-12T15:00:00') }), '2027-05-10');
});

test('virada de ano e entradas inválidas', () => {
  assert.equal(firstOfNextMonth('2027-12-28'), '2028-01-01');
  assert.equal(firstDue({ dueDay: 5, notBefore: '2028-01-01', now: at('2027-12-29T15:00:00') }), '2028-01-05');
  assert.throws(() => firstDue({ dueDay: 31 }), /inválido/); assert.throws(() => firstDue({ dueDay: 10, notBefore: '1/3/2027' }), /inválida/);
});
