// Proteções compartilhadas das funções de cobrança.
// Tetos de valor, conferência de quem paga, limites da política de encargos,
// erros que podem ser mostrados ao usuário e comparação de segredos.

// ---- Erros -------------------------------------------------------------------
// Só UserError chega ao navegador. Qualquer outro erro (banco, rede, provedor)
// é registrado no servidor e vira uma mensagem genérica.
export class UserError extends Error {
  constructor(message) { super(message); this.name = 'UserError'; this.userFacing = true; }
}
export const GENERIC_ERROR = 'Não foi possível concluir agora. Tente novamente em instantes ou fale com a administração.';
export function publicMessage(error) { return error && error.userFacing === true ? String(error.message) : GENERIC_ERROR; }

// ---- Segredos ----------------------------------------------------------------
// Comparação sem atalho: percorre o maior dos dois textos, inclusive no tamanho.
export function safeEqual(a, b) {
  const x = String(a ?? ''), y = String(b ?? '');
  if (!x || !y) return false;
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
  return diff === 0;
}

// ---- Valores -----------------------------------------------------------------
// Teto absoluto de uma mensalidade e teto relativo ao valor do pacote do atleta.
// Os dois podem ser ajustados por variável de ambiente (centavos e fator).
export const DEFAULT_LIMITS = Object.freeze({ maxMonthlyCents: 100000, maxPackageFactor: 2 });
export function limitsFrom(env = {}) {
  const cents = Number(env.BILLING_MAX_MONTHLY_CENTS), factor = Number(env.BILLING_MAX_PACKAGE_FACTOR);
  return {
    maxMonthlyCents: Number.isSafeInteger(cents) && cents >= 500 ? cents : DEFAULT_LIMITS.maxMonthlyCents,
    maxPackageFactor: Number.isFinite(factor) && factor >= 1 ? factor : DEFAULT_LIMITS.maxPackageFactor,
  };
}
export function assertValueWithinLimits({ valueCents, baseCents = 0, limits = DEFAULT_LIMITS }) {
  if (!Number.isSafeInteger(valueCents) || valueCents < 500) throw new UserError('O valor mensal mínimo é R$ 5,00.');
  if (valueCents > limits.maxMonthlyCents)
    throw new UserError(`O valor passa do limite de R$ ${(limits.maxMonthlyCents / 100).toFixed(2).replace('.', ',')} por mensalidade. Peça ao responsável pelo sistema para ajustar o limite, se for correto.`);
  if (baseCents > 0 && valueCents > Math.round(baseCents * limits.maxPackageFactor))
    throw new UserError('O valor é mais que o dobro do pacote cadastrado do atleta. Confira o valor ou ajuste o pacote.');
}

// ---- Quem paga ---------------------------------------------------------------
const digits = value => String(value ?? '').replace(/\D/g, '');
// 'match'      o CPF é do atleta (adulto) ou do responsável cadastrado
// 'unverified' o cadastro do atleta não tem nenhum CPF para conferir (a criação é bloqueada)
// 'mismatch'   o cadastro tem CPF e o pagador informado é outro (exige motivo)
export function payerCheck({ payerDoc, athlete }) {
  const doc = digits(payerDoc), known = [digits(athlete?.cpf), digits(athlete?.parent_cpf)].filter(v => v.length === 11);
  if (!known.length) return 'unverified';
  return known.includes(doc) ? 'match' : 'mismatch';
}
export function assertPayer({ payerDoc, athlete, overrideReason }) {
  const result = payerCheck({ payerDoc, athlete });
  if (result === 'unverified')
    throw new UserError('O cadastro do atleta não tem o CPF dele nem o do responsável. Cadastre o CPF no atleta para poder conferir quem paga e tente de novo.');
  if (result === 'mismatch' && !String(overrideReason ?? '').trim())
    throw new UserError('O CPF de quem paga não é o do atleta nem o do responsável cadastrado. Informe o motivo para continuar.');
  return result;
}

// ---- Política de encargos ----------------------------------------------------
// A multa já é limitada a 2% no motor. Aqui entram os juros e o ajuste por modalidade.
export const POLICY_LIMITS = Object.freeze({ maxMonthlyInterestPercent: 1, minMethodAdjustment: -20, maxMethodAdjustment: 10 });
const PERIOD_DAYS = { day: 1, week: 7, month: 30 };
export function assertPolicyWithinLimits(policy, limits = POLICY_LIMITS) {
  for (const [method, value] of Object.entries(policy?.methods || {})) {
    if (value < limits.minMethodAdjustment || value > limits.maxMethodAdjustment)
      throw new UserError(`O ajuste da modalidade ${method} deve ficar entre ${limits.minMethodAdjustment}% e ${limits.maxMethodAdjustment}%.`);
  }
  for (const [index, tier] of (policy?.tiers || []).entries()) {
    const monthly = tier.rate * (30 / PERIOD_DAYS[tier.period]);
    if (!(monthly <= limits.maxMonthlyInterestPercent + 1e-9))
      throw new UserError(`Os juros da faixa ${index + 1} equivalem a ${monthly.toFixed(2)}% ao mês, acima do limite de ${limits.maxMonthlyInterestPercent}%.`);
  }
}

// ---- Segundo fator (aal2) ----------------------------------------------------
// O token já foi validado pelo Supabase; aqui só se lê a declaração de nível.
export function hasSecondFactor(token) {
  try {
    const payload = String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(payload)).aal === 'aal2';
  } catch { return false; }
}
export function mfaRequired(env = {}, runtime = 'sandbox') {
  const flag = String(env.BILLING_REQUIRE_MFA ?? '').toLowerCase();
  if (flag === 'true') return true;
  if (flag === 'false') return false;
  return runtime === 'production';
}

// ---- Volume ------------------------------------------------------------------
export const DEFAULT_RATE = Object.freeze({ perUserPerDay: 300, perDay: 400 });
export function rateFrom(env = {}) {
  const user = Number(env.BILLING_MAX_CREATES_PER_USER_DAY), all = Number(env.BILLING_MAX_CREATES_PER_DAY);
  return {
    perUserPerDay: Number.isInteger(user) && user > 0 ? user : DEFAULT_RATE.perUserPerDay,
    perDay: Number.isInteger(all) && all > 0 ? all : DEFAULT_RATE.perDay,
  };
}
export function assertUnderRate({ userCount, dayCount, rate = DEFAULT_RATE }) {
  if (userCount >= rate.perUserPerDay || dayCount >= rate.perDay)
    throw new UserError('Foram criadas mensalidades demais hoje. Por segurança, novas criações ficam bloqueadas até amanhã. Fale com o responsável pelo sistema se for necessário.');
}
