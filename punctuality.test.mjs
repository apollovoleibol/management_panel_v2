// Desconto de pontualidade (contrato 2027, cláusulas 4.2 e 5.1): o valor do plano já é o valor com desconto;
// pago em atraso vale plano + 5%, e multa e juros incidem sobre esse integral.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calculateQuote, validatePolicy, businessDue, isHoliday } from './js/billing-rules.mjs';
import { daysOverdue } from './supabase/functions/_shared/billing-payment.mjs';
import { buildForecast } from './js/billing-forecast.mjs';

const POLICY = { enabled: true, methods: { PIX: 0, CREDIT_CARD: 0 }, graceDays: 0, fine: { type: 'PERCENTAGE', value: 2 },
  tiers: [{ fromDay: 1, rate: 1, period: 'month' }], punctuality: 5 };
const { punctuality, ...OLD } = POLICY;

test('em dia paga o valor do plano; em atraso, o integral + multa e juros sobre o integral', () => {
  assert.equal(calculateQuote(15990, 'PIX', POLICY, 0).totalCents, 15990);
  const q30 = calculateQuote(15990, 'PIX', POLICY, 30);
  assert.equal(q30.punctualityLostCents, 800);
  assert.equal(q30.principalCents, 16790);
  assert.equal(q30.fineCents, 335); // teto de 2% arredondado para baixo (CDC)
  assert.equal(q30.interestCents, 168);
  assert.equal(q30.totalCents, 17293);
  assert.equal(calculateQuote(15990, 'PIX', POLICY, 1).principalCents, 16790);
});
test('a perda do desconto independe da tolerância e dos encargos ligados', () => {
  assert.equal(calculateQuote(15990, 'PIX', { ...POLICY, enabled: false }, 3).totalCents, 16790);
  assert.equal(calculateQuote(15990, 'PIX', { ...POLICY, graceDays: 5 }, 3).totalCents, 16790);
});
test('política antiga (sem o campo) não muda nada', () => {
  assert.equal(calculateQuote(15990, 'PIX', OLD, 30).totalCents, 16469);
  assert.equal('punctuality' in validatePolicy(OLD), false);
  assert.equal(validatePolicy(POLICY).punctuality, 5);
  assert.throws(() => validatePolicy({ ...POLICY, punctuality: 25 }));
  assert.throws(() => validatePolicy({ ...POLICY, punctuality: '5' }));
});
test('vencimento em fim de semana ou feriado: o primeiro dia útil seguinte ainda é em dia', () => {
  assert.equal(businessDue('2027-04-10'), '2027-04-12'); // sábado → segunda
  assert.equal(businessDue('2027-02-08'), '2027-02-10'); // carnaval (seg e ter)
  assert.equal(businessDue('2027-03-10'), '2027-03-10');
  assert.equal(isHoliday('2027-03-26'), true); // sexta-feira santa
  assert.equal(isHoliday('2027-05-27'), true); // corpus christi
  assert.equal(daysOverdue('2027-04-10', '2027-04-12', POLICY), 0);
  assert.equal(daysOverdue('2027-04-10', '2027-04-12', OLD), 2); // política antiga: dias corridos
  assert.equal(daysOverdue('2027-04-10', '2027-04-13', POLICY), 3); // passado o dia útil, conta desde o vencimento
  assert.equal(daysOverdue('2027-03-10', '2027-03-11'), 1);
});
test('previsão do portal parte do valor do plano e mostra a perda do desconto', () => {
  const terms = { enabled: true, graceDays: 0, fine: POLICY.fine, tiers: POLICY.tiers, punctuality: 5 };
  const row = { forecast_terms: terms, principal_cents: 15990, base_cents: 15990, method_adjustment_percent: 0, status: 'PENDING', quote_state: 'current', due_date: '2027-03-10' };
  const f = buildForecast(row, '2027-03-09');
  assert.equal(f.forecast.find(x => x.days === 30).totalCents, calculateQuote(15990, 'PIX', POLICY, 30).totalCents);
  assert.match(f.forecast_description, /perde o desconto de pontualidade/);
  // já revalidada em atraso (principal com os 5%): não soma os 5% duas vezes
  const late = buildForecast({ ...row, principal_cents: 16790 }, '2027-03-20');
  assert.equal(late.forecast[0].totalCents, calculateQuote(15990, 'PIX', POLICY, 11).totalCents);
});
test('migração 073 publica a nova versão da política e não toca em 2026', () => {
  const sql = readFileSync('./supabase/migrations/073_mensalidades_huddle.sql', 'utf8');
  assert.match(sql, /jsonb_build_object\('punctuality', 5\)/);
  assert.match(sql, /due_date >= date '2027-01-01' and status in \('PENDING', 'OVERDUE'\)/);
  assert.match(sql, /if p \? 'punctuality' then/);
  assert.doesNotMatch(sql, /bonus/);
});
