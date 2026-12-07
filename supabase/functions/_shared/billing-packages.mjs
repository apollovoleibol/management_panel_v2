// Pacotes de mensalidade adiantada. Regras puras (preço, saída, elegibilidade) e as ações do servidor.
// O preço é sempre calculado aqui: o navegador só diz atleta, meses e forma de pagamento.
import { UserError } from './billing-guard.mjs';

export const PAID = new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH']);
export const TERMS_VERSION = 'pacote-2027-v1';
export const HOLD = ['awaiting_payment', 'active', 'exit_requested'];
const DUE_AFTER_DAYS = 3;
const MAX_PACKAGE_CENTS = 2000000;

// ---- Datas (Brasília) -----------------------------------------------------------
export const brasiliaDay = (now = new Date()) => new Date(now.getTime() - 3 * 3600e3).toISOString().slice(0, 10);
const monthStart = day => `${String(day).slice(0, 7)}-01`;
export function addMonths(first, n) { const d = new Date(`${first}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n, 1); return d.toISOString().slice(0, 10); }
const addDays = (day, n) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const money = c => `R$ ${(c / 100).toFixed(2).replace('.', ',')}`;

// ---- Preço -----------------------------------------------------------------------
export function discountPercent(policy, method, months) {
  const scale = method === 'PIX' ? policy.pix : policy.card;
  if (!scale || months < policy.minMonths) return 0;
  return Math.round(Math.min(scale.cap, scale.start + scale.step * (months - policy.minMonths)) * 100) / 100;
}
export function coveredMonths(start, months) { return Array.from({ length: months }, (_, i) => addMonths(start, i)); }
// Primeiro mês ainda não pago, a partir do mês atual.
export function packageStart(paidMonths, today) {
  let m = monthStart(today);
  while (paidMonths.has(m.slice(0, 7))) m = addMonths(m, 1);
  return m;
}
export function quotePackage({ baseCents, months, method, policy, start }) {
  if (!Number.isInteger(months) || months < policy.minMonths || months > policy.maxMonths)
    throw new UserError(`Escolha de ${policy.minMonths} a ${policy.maxMonths} meses.`);
  if (!['PIX', 'CREDIT_CARD'].includes(method)) throw new UserError('Escolha Pix ou cartão.');
  if (!Number.isSafeInteger(baseCents) || baseCents < 500) throw new UserError('Mensalidade do atleta indisponível.');
  const covered = coveredMonths(start, months);
  if (covered[0].slice(0, 4) !== covered[months - 1].slice(0, 4)) throw new UserError('O pacote precisa terminar no mesmo ano em que começa. Escolha menos meses.');
  const discount = discountPercent(policy, method, months), full = baseCents * months;
  const total = Math.round(full * (1 - discount / 100));
  if (total < 500 || total > full || total > MAX_PACKAGE_CENTS) throw new UserError('Valor do pacote fora dos limites.');
  return { months, method, startMonth: covered[0], endMonth: covered[months - 1], monthlyCents: baseCents, discountPercent: discount,
    totalCents: total, savingsCents: full - total, coveredMonths: covered };
}

// Desistência: meses usados voltam ao preço de pontualidade; taxa só sobre o saldo não usado.
export function exitCalc({ totalCents, monthlyCents, monthsUsed, feePercent, regret = false }) {
  if (regret) return { monthsUsed: 0, usedCents: 0, balanceCents: totalCents, feePercent: 0, feeCents: 0, refundCents: totalCents };
  const used = Math.max(0, monthsUsed) * monthlyCents, balance = Math.max(0, totalCents - used);
  const fee = Math.round(balance * feePercent / 100);
  return { monthsUsed, usedCents: used, balanceCents: balance, feePercent, feeCents: fee, refundCents: balance - fee };
}
export const monthsUsed = (covered, today) => covered.filter(m => m <= monthStart(today)).length;
export const withinRegret = (paidAt, today, days) => !!paidAt && (new Date(`${today}T12:00:00Z`) - new Date(`${String(paidAt).slice(0, 10)}T12:00:00Z`)) / 86400000 <= days;

// ---- Elegibilidade -----------------------------------------------------------------
export function eligibility({ subscription, payments, hasPackage, today }) {
  if (hasPackage) return { ok: false, reason: 'Este atleta já tem um pacote em andamento.' };
  if (!subscription) return { ok: false, reason: 'A mensalidade deste atleta ainda não foi configurada pela administração.' };
  const late = payments.filter(p => p.status === 'OVERDUE' || (p.status === 'PENDING' && p.due_date && p.due_date < today));
  if (late.length) return { ok: false, reason: 'Regularize as mensalidades em atraso para contratar um pacote.' };
  return { ok: true };
}

// Cobrança avulsa sem competência (uniforme, campeonato, viagem…) não é mensalidade: não conta para atraso, meses pagos
// nem cobrança em dobro do pacote. Avulsa com competência (mensalidade fora da recorrência) continua contando.
export const monthlyRow = p => !(p?.kind === 'avulsa' && !p?.reference_month);

// ---- Acesso ao banco e ao Asaas ----------------------------------------------------
async function audit(admin, env, row) {
  try { await admin.from('billing_audit_log').insert({ env, ...row }).throwOnError(); } catch (e) { console.error('billing-package audit failed', e?.message); }
}
async function context(admin, env, athleteId, today) {
  const { data: subs } = await admin.from('billing_subscriptions').select('*').eq('env', env).eq('athlete_id', athleteId).in('status', ['active', 'pending', 'awaiting_choice', 'choosing']).order('created_at', { ascending: false }).throwOnError();
  const subscription = (subs || []).find(s => s.base_cents > 0) || null;
  const { data: rows } = await admin.from('billing_payments').select('status,due_date,subscription_id,kind,reference_month').eq('env', env).eq('athlete_id', athleteId).is('package_id', null).throwOnError();
  const payments = (rows || []).filter(monthlyRow);
  const { data: held } = await admin.from('billing_packages').select('id').eq('env', env).eq('athlete_id', athleteId).in('status', ['active', 'exit_requested']).throwOnError();
  const paidMonths = new Set(payments.filter(p => PAID.has(p.status) && p.due_date).map(p => String(p.due_date).slice(0, 7)));
  return { subscription, payments, hasActive: (held || []).length > 0, paidMonths, today };
}
async function policyOf(admin) {
  const { data } = await admin.from('billing_package_policies').select('version,policy').order('version', { ascending: false }).limit(1).maybeSingle().throwOnError();
  if (!data?.policy?.enabled) throw new UserError('Os pacotes ainda não estão disponíveis.');
  return data;
}

// Encerra a recorrência atual do atleta (o pacote cobre esses meses). Segue o padrão de billing-replace.mjs.
export async function stopRecurrence(admin, asaas, env, athleteId) {
  const { data: subs } = await admin.from('billing_subscriptions').select('*').eq('env', env).eq('athlete_id', athleteId).in('status', ['pending', 'active', 'awaiting_choice', 'choosing']).throwOnError();
  for (const s of subs || []) {
    if (s.automatic_mode === 'PIX_AUTOMATIC') {
      const { data: auth } = await admin.from('billing_pix_authorizations').select('asaas_authorization_id,provider_status').eq('subscription_id', s.id).eq('env', env).maybeSingle();
      if (auth?.asaas_authorization_id && !['CANCELLED', 'REFUSED', 'EXPIRED'].includes(auth.provider_status))
        await asaas(`/pix/automatic/authorizations/${encodeURIComponent(auth.asaas_authorization_id)}`, 'DELETE');
    }
    if (s.asaas_subscription_id) await asaas(`/subscriptions/${encodeURIComponent(s.asaas_subscription_id)}`, 'DELETE');
    else if (s.asaas_checkout_id && s.status === 'pending') await asaas(`/checkouts/${encodeURIComponent(s.asaas_checkout_id)}/cancel`, 'POST');
    await admin.from('billing_subscriptions').update({ status: 'canceled', updated_at: new Date().toISOString() }).eq('id', s.id).throwOnError();
  }
  return (subs || []).find(s => s.base_cents > 0)?.id || null;
}

// Pagamento confirmado → pacote ativo. Idempotente: o webhook pode repetir.
export async function activatePackage({ admin, env, asaas, paymentId }) {
  const { data: pkg } = await admin.from('billing_packages').select('*').eq('env', env).eq('asaas_payment_id', paymentId).maybeSingle().throwOnError();
  if (!pkg) return { handled: false };
  if (['active', 'completed', 'exit_requested', 'exited'].includes(pkg.status)) return { handled: true, already: true };
  // Pagamento que chegou depois de a tentativa ser descartada: só ativa se a família não tiver outro pacote em aberto.
  // Se tiver, o dinheiro já entrou e a equipe precisa decidir (devolver ou manter): fica registrado na auditoria.
  const { data: others } = await admin.from('billing_packages').select('id,status').eq('env', env).eq('athlete_id', pkg.athlete_id).in('status', ['awaiting_payment', 'active', 'exit_requested']).throwOnError();
  if ((others || []).some(o => o.id !== pkg.id)) {
    await audit(admin, env, { action: 'package_blocked', athlete_id: pkg.athlete_id, package_id: pkg.id, value_cents: pkg.total_cents, detail: { reason: 'paid_after_cancel', payment_id: paymentId } });
    return { handled: true, blocked: true };
  }
  // Mensalidade avulsa paga dentro do período entre a compra e a confirmação: cobrança em dobro a devolver, registrada para a equipe.
  const covered = coveredMonths(pkg.start_month, pkg.months).map(m => m.slice(0, 7));
  const { data: monthly } = await admin.from('billing_payments').select('status,due_date,asaas_payment_id,kind,reference_month').eq('env', env).eq('athlete_id', pkg.athlete_id).is('package_id', null).throwOnError();
  const doublePaid = (monthly || []).filter(monthlyRow).filter(p => PAID.has(p.status) && p.asaas_payment_id !== paymentId && covered.includes(String(p.due_date || '').slice(0, 7)));
  if (doublePaid.length) await audit(admin, env, { action: 'package_blocked', athlete_id: pkg.athlete_id, package_id: pkg.id, detail: { reason: 'month_paid_twice', months: doublePaid.map(p => String(p.due_date).slice(0, 7)) } });
  const replaced = await stopRecurrence(admin, asaas, env, pkg.athlete_id);
  const now = new Date().toISOString();
  await admin.from('billing_packages').update({ status: 'active', paid_at: now, updated_at: now, replaced_subscription_id: replaced || pkg.replaced_subscription_id }).eq('id', pkg.id).throwOnError();
  await admin.from('billing_package_months').upsert(coveredMonths(pkg.start_month, pkg.months).map(month => ({ package_id: pkg.id, month, status: 'covered' }))).throwOnError();
  await admin.from('billing_payments').update({ package_id: pkg.id }).eq('env', env).eq('asaas_payment_id', paymentId).throwOnError();
  await audit(admin, env, { action: 'package_activate', athlete_id: pkg.athlete_id, package_id: pkg.id, value_cents: pkg.total_cents, detail: { months: pkg.months } });
  return { handled: true, activated: true };
}

// Aviso de estorno do Asaas: a devolução aprovada pela equipe passa a "devolvida". Idempotente.
export async function settleExitRefund({ admin, env, paymentId }) {
  const { data: pkg } = await admin.from('billing_packages').select('id,athlete_id').eq('env', env).eq('asaas_payment_id', paymentId).maybeSingle().throwOnError();
  if (!pkg) return { handled: false };
  const { data: done } = await admin.from('billing_package_exits').update({ status: 'refunded' }).eq('package_id', pkg.id).eq('env', env).eq('status', 'approved').select('id').throwOnError();
  if (done?.length) await audit(admin, env, { action: 'package_exit_approve', athlete_id: pkg.athlete_id, package_id: pkg.id, detail: { exit_id: done[0].id, refund_confirmed: true } });
  return { handled: true, settled: done?.length || 0 };
}

// Fim do pacote: encerra e devolve a família à mensalidade (nova escolha da forma de pagamento).
export async function finishDuePackages({ admin, env, today }) {
  const { data: list } = await admin.from('billing_packages').select('*').eq('env', env).eq('status', 'active').throwOnError();
  let done = 0;
  for (const pkg of list || []) {
    const last = addMonths(pkg.start_month, pkg.months - 1);
    if (last >= monthStart(today)) continue;
    await admin.from('billing_packages').update({ status: 'completed', updated_at: new Date().toISOString() }).eq('id', pkg.id).eq('status', 'active').throwOnError();
    await admin.from('billing_package_months').update({ status: 'used' }).eq('package_id', pkg.id).throwOnError();
    if (pkg.replaced_subscription_id) {
      const { data: old } = await admin.from('billing_subscriptions').select('*').eq('id', pkg.replaced_subscription_id).maybeSingle().throwOnError();
      if (old) await admin.from('billing_subscriptions').insert({ env, athlete_id: old.athlete_id, customer_id: old.customer_id, method: 'PIX', value_cents: old.value_cents,
        base_cents: old.base_cents, base_override_reason: old.base_override_reason, package_name: old.package_name, policy_version: old.policy_version,
        policy_snapshot: old.policy_snapshot, due_day: old.due_day, description: old.description, status: 'awaiting_choice' }).throwOnError();
    }
    await audit(admin, env, { action: 'package_activate', athlete_id: pkg.athlete_id, package_id: pkg.id, detail: { finished: true } });
    done++;
  }
  return { finished: done };
}

async function ensureCustomer(admin, asaas, customer, athleteId) {
  if (customer.asaas_id) return customer;
  const c = await asaas('/customers', 'POST', { name: customer.name, cpfCnpj: customer.cpf_cnpj, email: customer.email || undefined, mobilePhone: customer.phone || undefined, externalReference: athleteId, notificationDisabled: true });
  const { data } = await admin.from('billing_customers').update({ asaas_id: c.id }).eq('id', customer.id).select().single().throwOnError();
  return data;
}

// ---- Ações --------------------------------------------------------------------------
// ctx: { admin, asaas(path,method,body), env, input, userId, canUseAthlete(id), isStaff(), mfaOk, rate, now }
export async function handlePackage(ctx) {
  const { admin, asaas, env, input, userId } = ctx, today = brasiliaDay(ctx.now), a = input.action;
  const uuid = v => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);

  if (a === 'quote' || a === 'purchase') {
    if (!uuid(input.athleteId)) throw new UserError('Solicitação inválida.');
    if (!(await ctx.canUseAthlete(input.athleteId))) throw new UserError('Atleta não vinculado a esta conta.');
    const { version, policy } = await policyOf(admin), c = await context(admin, env, input.athleteId, today);
    const elig = eligibility({ subscription: c.subscription, payments: c.payments, hasPackage: c.hasActive, today });
    if (!elig.ok) { if (a === 'purchase') throw new UserError(elig.reason); return { eligible: false, reason: elig.reason }; }
    const start = packageStart(c.paidMonths, today);
    // Pacote nunca atravessa o ano: sem meses suficientes até dezembro, só resta a mensalidade avulsa.
    if (12 - Number(start.slice(5, 7)) + 1 < policy.minMonths || start.slice(0, 4) !== today.slice(0, 4)) {
      const reason = 'Não há meses suficientes neste ano para um pacote. Continue pagando a mensalidade mês a mês.';
      if (a === 'purchase') throw new UserError(reason);
      return { eligible: false, reason, calendar: true };
    }
    const quote = quotePackage({ baseCents: c.subscription.base_cents, months: Number(input.months), method: input.method, policy, start });
    // Um mês já pago dentro do período escolhido seria cobrado duas vezes.
    if (quote.coveredMonths.some(m => c.paidMonths.has(m.slice(0, 7)))) {
      const reason = 'Há um mês já pago dentro do período escolhido. Escolha menos meses.';
      if (a === 'purchase') throw new UserError(reason);
      return { eligible: false, reason };
    }
    if (a === 'quote') return { eligible: true, quote, exitFeePercent: policy.exitFeePercent, regretDays: policy.regretDays, termsVersion: TERMS_VERSION };

    if (input.acceptTerms !== true || input.termsVersion !== TERMS_VERSION) throw new UserError('Leia e aceite o termo do pacote para continuar.');
    const since = new Date(Date.now() - 24 * 3600e3).toISOString();
    const { count: byUser } = await admin.from('billing_audit_log').select('id', { count: 'exact', head: true }).eq('env', env).eq('action', 'package_purchase').eq('actor', userId).gte('at', since).throwOnError();
    if ((byUser ?? 0) >= 20) { await audit(admin, env, { actor: userId, action: 'package_blocked', athlete_id: input.athleteId, detail: { reason: 'rate' } }); throw new UserError('Muitas tentativas hoje. Fale com a administração.'); }

    // Uma tentativa por vez: a anterior aguardando pagamento é descartada.
    const { data: stale } = await admin.from('billing_packages').select('id,asaas_payment_id').eq('env', env).eq('athlete_id', input.athleteId).eq('status', 'awaiting_payment').throwOnError();
    for (const s of stale || []) {
      // Pagamento já feito e ainda não processado pelo aviso: descartar a tentativa faria o pacote pago ser ativado depois de outro.
      if (s.asaas_payment_id) {
        const remote = await asaas(`/payments/${encodeURIComponent(s.asaas_payment_id)}`).catch(() => null);
        if (PAID.has(String(remote?.status))) throw new UserError('Seu pagamento anterior está sendo confirmado. Aguarde alguns minutos e atualize a página.');
      }
    }
    for (const s of stale || []) {
      if (s.asaas_payment_id) { try { await asaas(`/payments/${encodeURIComponent(s.asaas_payment_id)}`, 'DELETE'); } catch { /* já removida */ } }
      await admin.from('billing_packages').update({ status: 'canceled', updated_at: new Date().toISOString() }).eq('id', s.id).throwOnError();
    }
    const { data: pkg } = await admin.from('billing_packages').insert({ env, athlete_id: input.athleteId, customer_id: c.subscription.customer_id, method: quote.method,
      start_month: quote.startMonth, months: quote.months, monthly_cents: quote.monthlyCents, discount_percent: quote.discountPercent, total_cents: quote.totalCents,
      policy_version: version, policy_snapshot: policy, terms_version: TERMS_VERSION, terms_accepted_at: new Date().toISOString(), terms_accepted_by: userId }).select().single().throwOnError();
    try {
      const { data: customer } = await admin.from('billing_customers').select('*').eq('id', c.subscription.customer_id).single().throwOnError();
      const cust = await ensureCustomer(admin, asaas, customer, input.athleteId);
      const pay = await asaas('/payments', 'POST', { customer: cust.asaas_id, billingType: quote.method, value: quote.totalCents / 100, dueDate: addDays(today, DUE_AFTER_DAYS),
        description: `Pacote Apollo ${quote.months} meses (${quote.startMonth.slice(0, 7)} a ${quote.endMonth.slice(0, 7)})`.slice(0, 200), externalReference: pkg.id,
        fine: { value: 0 }, interest: { value: 0 } });
      await admin.from('billing_packages').update({ asaas_payment_id: pay.id, updated_at: new Date().toISOString() }).eq('id', pkg.id).throwOnError();
      const pix = quote.method === 'PIX' ? await asaas(`/payments/${encodeURIComponent(pay.id)}/pixQrCode`).catch(() => null) : null;
      await audit(admin, env, { actor: userId, action: 'package_purchase', athlete_id: input.athleteId, package_id: pkg.id, value_cents: quote.totalCents, detail: { months: quote.months, method: quote.method } });
      return { packageId: pkg.id, invoiceUrl: pay.invoiceUrl || null, pix: pix ? { payload: pix.payload, encodedImage: pix.encodedImage, expirationDate: pix.expirationDate } : null, quote };
    } catch (e) {
      await admin.from('billing_packages').update({ status: 'canceled', updated_at: new Date().toISOString() }).eq('id', pkg.id).is('asaas_payment_id', null);
      throw e;
    }
  }

  if (a === 'exit_quote' || a === 'exit_request') {
    if (!uuid(input.packageId)) throw new UserError('Solicitação inválida.');
    const { data: pkg } = await admin.from('billing_packages').select('*').eq('id', input.packageId).eq('env', env).maybeSingle().throwOnError();
    if (!pkg || !(await ctx.canUseAthlete(pkg.athlete_id))) throw new UserError('Pacote não vinculado a esta conta.');
    if (pkg.status !== 'active') throw new UserError('Este pacote não está ativo.');
    const policy = pkg.policy_snapshot, exemption = ['atestado', 'mudanca_cidade', 'turma_extinta'].includes(input.exemption) ? input.exemption : null;
    const { data: months } = await admin.from('billing_package_months').select('month').eq('package_id', pkg.id).throwOnError();
    const regret = withinRegret(pkg.paid_at, today, policy.regretDays);
    // Isenção alegada vale provisoriamente; a equipe confere o comprovante ao aprovar.
    const calc = exitCalc({ totalCents: pkg.total_cents, monthlyCents: pkg.monthly_cents, monthsUsed: monthsUsed((months || []).map(m => m.month), today),
      feePercent: exemption ? 0 : policy.exitFeePercent, regret });
    if (a === 'exit_quote') return { ...calc, regret, exemption, feePercentPolicy: policy.exitFeePercent };
    const reason = String(input.reason ?? '').trim().slice(0, 500);
    const { data: row, error } = await admin.from('billing_package_exits').insert({ package_id: pkg.id, env, requested_by: userId, reason: reason || null, exemption: regret ? 'arrependimento' : exemption,
      months_used: calc.monthsUsed, used_cents: calc.usedCents, balance_cents: calc.balanceCents, fee_percent: calc.feePercent, fee_cents: calc.feeCents, refund_cents: calc.refundCents }).select().single();
    if (error) throw new UserError('Já existe um pedido de saída para este pacote.');
    await admin.from('billing_packages').update({ status: 'exit_requested', updated_at: new Date().toISOString() }).eq('id', pkg.id).eq('status', 'active').throwOnError();
    await audit(admin, env, { actor: userId, action: 'package_exit_request', athlete_id: pkg.athlete_id, package_id: pkg.id, value_cents: calc.refundCents, detail: { exit_id: row.id, exemption: row.exemption } });
    return { exitId: row.id, ...calc };
  }

  if (a === 'exit_approve' || a === 'exit_reject') {
    if (!(await ctx.isStaff())) throw new UserError('Apenas administração e financeiro aprovam saídas.');
    if (!ctx.mfaOk) { const e = new UserError('Confirme o segundo fator (aplicativo autenticador) para aprovar saídas.'); e.code = 'MFA_REQUIRED'; throw e; }
    if (!uuid(input.exitId)) throw new UserError('Solicitação inválida.');
    const { data: ex } = await admin.from('billing_package_exits').select('*').eq('id', input.exitId).eq('env', env).maybeSingle().throwOnError();
    if (!ex || ex.status !== 'requested') throw new UserError('Pedido de saída não encontrado ou já decidido.');
    const { data: pkg } = await admin.from('billing_packages').select('*').eq('id', ex.package_id).single().throwOnError();
    const now = new Date().toISOString();
    // Quem pediu a saída (por exemplo, um responsável que também é da equipe) não a aprova sozinho.
    if (a === 'exit_approve' && ex.requested_by && ex.requested_by === userId) throw new UserError('Outra pessoa da equipe precisa aprovar este pedido.');
    if (a === 'exit_reject') {
      await admin.from('billing_package_exits').update({ status: 'rejected', decided_by: userId, decided_at: now }).eq('id', ex.id).eq('status', 'requested').throwOnError();
      await admin.from('billing_packages').update({ status: 'active', updated_at: now }).eq('id', pkg.id).throwOnError();
      await audit(admin, env, { actor: userId, action: 'package_exit_reject', athlete_id: pkg.athlete_id, package_id: pkg.id, detail: { exit_id: ex.id } });
      return { ok: true };
    }
    // Isenção só vale com a conferência da equipe; sem ela, a taxa da política é aplicada.
    let calc = { feePercent: ex.fee_percent, feeCents: ex.fee_cents, refundCents: ex.refund_cents };
    if (ex.exemption && ex.exemption !== 'arrependimento' && input.exemptionAccepted !== true) {
      const c = exitCalc({ totalCents: pkg.total_cents, monthlyCents: pkg.monthly_cents, monthsUsed: ex.months_used, feePercent: pkg.policy_snapshot.exitFeePercent });
      calc = { feePercent: c.feePercent, feeCents: c.feeCents, refundCents: c.refundCents };
    }
    const { data: locked } = await admin.from('billing_package_exits').update({ status: 'approved', decided_by: userId, decided_at: now, fee_percent: calc.feePercent, fee_cents: calc.feeCents, refund_cents: calc.refundCents })
      .eq('id', ex.id).eq('status', 'requested').select('id').throwOnError();
    if (!locked?.length) throw new UserError('Este pedido já está sendo decidido.');
    let ref = null;
    try {
      if (calc.refundCents > 0) {
        const r = await asaas(`/payments/${encodeURIComponent(pkg.asaas_payment_id)}/refund`, 'POST', { value: calc.refundCents / 100, description: `Saída do pacote Apollo: devolução de ${money(calc.refundCents)}` });
        if (!r?.id) throw new UserError('O Asaas não confirmou o pedido de devolução. Tente novamente.');
        ref = r.id;
      }
    } catch (e) {
      // Recusa clara do Asaas: nada foi devolvido, o pedido volta para decisão. Falha sem resposta (tempo esgotado, erro 5xx):
      // o estorno pode ter sido criado, então o pedido fica "aprovado" e a equipe confere no Asaas antes de qualquer nova tentativa.
      if (e?.userFacing) await admin.from('billing_package_exits').update({ status: 'requested', decided_by: null, decided_at: null }).eq('id', ex.id);
      else { await audit(admin, env, { actor: userId, action: 'package_blocked', athlete_id: pkg.athlete_id, package_id: pkg.id, detail: { reason: 'refund_unconfirmed', exit_id: ex.id } });
        throw new UserError('O Asaas não respondeu. Confira em Cobranças do Asaas se a devolução foi criada antes de tentar de novo.'); }
      throw e;
    }
    // O Asaas pode exigir autorização do dono da conta: só vira "devolvido" quando o aviso de estorno chega (settleExitRefund).
    await admin.from('billing_package_exits').update({ status: calc.refundCents > 0 ? 'approved' : 'refunded', asaas_refund_ref: ref }).eq('id', ex.id).throwOnError();
    await admin.from('billing_packages').update({ status: 'exited', updated_at: now }).eq('id', pkg.id).throwOnError();
    await admin.from('billing_package_months').update({ status: 'refunded' }).eq('package_id', pkg.id).eq('status', 'covered').gt('month', monthStart(today)).throwOnError();
    await audit(admin, env, { actor: userId, action: 'package_exit_approve', athlete_id: pkg.athlete_id, package_id: pkg.id, value_cents: calc.refundCents, detail: { exit_id: ex.id, exemption_accepted: input.exemptionAccepted === true } });
    return { ok: true, refundCents: calc.refundCents };
  }

  if (a === 'finish_due') {
    if (!ctx.jobOk) throw new UserError('Não autorizado.');
    return finishDuePackages({ admin, env, today });
  }
  throw new UserError('Solicitação inválida.');
}
