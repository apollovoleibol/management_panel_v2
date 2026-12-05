// Diferença a cobrar (contrato 2027, cláusula 4.3): mensalidade paga depois do vencimento por um valor menor que o devido no dia do
// pagamento (ex.: a família usou um Pix gerado antes do vencimento, sem o integral + 5%, a multa e os juros). Só para cobranças com o
// desconto de pontualidade. Puro: sem banco, sem Asaas.
import { calculateQuote } from './billing-rules.mjs';
import { daysOverdue } from './billing-payment.mjs';

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/**
 * row: a linha de billing_payments já com o pagamento (base_cents, policy_snapshot, billing_type, due_date, paid_at, quote_date, value_cents).
 * Devolve { shortfallCents, expectedCents, daysLate } ou null quando não há o que cobrar.
 * - Pago em dia (até o primeiro dia útil após o vencimento): nada.
 * - A família recebeu um valor já calculado com atraso (quote_date depois do vencimento): vale esse valor; a diferença de juros dos
 *   poucos dias entre o cálculo e o pagamento não é cobrada.
 * - Sem cálculo de atraso (o Pix era o do valor em dia): o devido é o do dia do pagamento.
 */
export function paymentShortfall(row) {
  const policy = row?.policy_snapshot;
  if (!policy || !(Number(policy.punctuality) > 0) || !Number.isSafeInteger(row.base_cents) || !Number.isSafeInteger(row.value_cents)) return null;
  const due = String(row.due_date || ''), paid = String(row.paid_at || '').slice(0, 10);
  if (!ISO.test(due) || !ISO.test(paid)) return null;
  if (String(row.status || '').toUpperCase() === 'RECEIVED_IN_CASH') return null; // valor combinado na administração
  const paidDays = daysOverdue(due, paid, policy);
  if (!paidDays) return null;
  const quoted = ISO.test(String(row.quote_date || '')) && row.quote_date <= paid ? daysOverdue(due, row.quote_date, policy) : 0;
  const method = ['PIX', 'CREDIT_CARD'].includes(row.billing_type) ? row.billing_type : 'PIX';
  const days = quoted > 0 ? quoted : paidDays;
  const expected = calculateQuote(row.base_cents, method, policy, days).totalCents;
  const shortfall = expected - row.value_cents;
  return shortfall > 0 ? { shortfallCents: shortfall, expectedCents: expected, daysLate: paidDays } : null;
}
