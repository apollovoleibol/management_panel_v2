// Pedido de uniformes (migração 079). O atleta ou responsável escolhe peças e tamanhos na Área do Atleta; o preço vem do banco
// (public.uniform_order_prepare), nunca do navegador. A cobrança é avulsa no Asaas, com externalReference "uniforme:<pedido>":
// o billing-webhook reconhece o prefixo, não consulta o Pix Automático e marca o pedido como pago (public.uniform_order_sync).
import { UserError } from './billing-guard.mjs';

export const PAID = new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH']);
const OPEN = new Set(['PENDING', 'OVERDUE']);
const MAX_PER_DAY = 20;
const uuid = v => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const digits = v => String(v ?? '').replace(/\D/g, '');

// Maior de idade na data de hoje (Brasília). Sem data de nascimento, trata como menor (paga o responsável).
export function isAdult(birthDate, today) {
  if (!/^\d{4}-\d{2}-\d{2}/.test(String(birthDate || ''))) return false;
  const b = String(birthDate).slice(0, 10), y = Number(today.slice(0, 4)) - 18;
  return b <= `${y}${today.slice(4, 10)}`;
}
// Quem paga: adulto paga por si; menor, o responsável. Só nome e CPF válidos no tamanho (11 dígitos).
export function payerOf(athlete, today) {
  const adult = isAdult(athlete.birth_date, today);
  const name = String((adult ? athlete.full_name : athlete.parent_name) || '').trim();
  const doc = digits(adult ? athlete.cpf : athlete.parent_cpf);
  if (!name || doc.length !== 11) return null;
  return { name, doc, email: (adult ? athlete.email : athlete.parent_email) || null, phone: digits(adult ? athlete.phone : athlete.parent_phone) || null };
}
// Itens enviados pela Área do Atleta: só id, tamanho e quantidade passam adiante
export function cleanItems(list) {
  if (!Array.isArray(list) || !list.length || list.length > 20) throw new UserError('Escolha pelo menos uma peça.');
  return list.map(x => {
    if (!x || !uuid(x.itemId) || typeof x.size !== 'string' || !x.size.trim() || x.size.length > 20) throw new UserError('Escolha peça e tamanho.');
    const q = Number(x.quantity ?? 1);
    if (!Number.isInteger(q) || q < 1 || q > 10) throw new UserError('Quantidade inválida.');
    return { itemId: x.itemId, size: x.size, quantity: q };
  });
}
// Erro do banco: os recusados de propósito (22023) e o pedido em aberto (23505) viram mensagem para o atleta ou responsável
export function dbError(error) {
  if (!error) return null;
  if (error.code === '22023') return new UserError(String(error.message || 'Pedido inválido.'));
  if (error.code === '23505') return new UserError('Já existe um pedido aguardando pagamento. Pague ou cancele esse pedido antes de fazer outro.');
  return new Error(String(error.message || 'Falha no banco.'));
}
const pixOf = q => q && typeof q.payload === 'string' && q.payload ? { payload: q.payload, encodedImage: q.encodedImage || null, expirationDate: q.expirationDate || null } : null;

async function audit(admin, env, row) {
  try { await admin.from('billing_audit_log').insert({ env, ...row }).throwOnError(); } catch (e) { console.error('uniform-order audit failed', e?.message); }
}
// Cliente do Asaas: o mesmo da mensalidade do atleta; sem mensalidade, quem paga pelo cadastro (com as notificações do Asaas desligadas).
async function customerFor(admin, asaas, env, athleteId, today) {
  const { data: subs } = await admin.from('billing_subscriptions').select('customer_id').eq('env', env).eq('athlete_id', athleteId)
    .not('customer_id', 'is', null).order('created_at', { ascending: false }).limit(1).throwOnError();
  let customer = null;
  if (subs?.[0]?.customer_id) ({ data: customer } = await admin.from('billing_customers').select('*').eq('id', subs[0].customer_id).maybeSingle().throwOnError());
  if (!customer) {
    const { data: athlete } = await admin.from('athletes').select('id,full_name,birth_date,cpf,email,phone,parent_name,parent_cpf,parent_email,parent_phone')
      .eq('id', athleteId).maybeSingle().throwOnError();
    const payer = athlete && payerOf(athlete, today);
    if (!payer) throw new UserError('Falta o CPF de quem paga no cadastro do atleta. Fale com a secretaria para concluir a compra.');
    ({ data: customer } = await admin.from('billing_customers').select('*').eq('env', env).eq('cpf_cnpj', payer.doc).maybeSingle().throwOnError());
    if (!customer) ({ data: customer } = await admin.from('billing_customers').insert({ env, name: payer.name, cpf_cnpj: payer.doc, email: payer.email, phone: payer.phone }).select().single().throwOnError());
  }
  if (customer.asaas_id) return customer;
  const c = await asaas('/customers', 'POST', { name: customer.name, cpfCnpj: customer.cpf_cnpj, email: customer.email || undefined, mobilePhone: customer.phone || undefined,
    externalReference: athleteId, notificationDisabled: true });
  const { data } = await admin.from('billing_customers').update({ asaas_id: c.id }).eq('id', customer.id).select().single().throwOnError();
  return data;
}
async function orderOf(admin, env, id) {
  if (!uuid(id)) throw new UserError('Pedido inválido.');
  const { data } = await admin.from('uniform_orders').select('id,athlete_id,status,method,total_cents,env,asaas_payment_id,invoice_url,due_date').eq('id', id).maybeSingle().throwOnError();
  if (!data || (data.env && data.env !== env)) throw new UserError('Pedido não encontrado.');
  return data;
}
async function sync(admin, paymentId, status, valueCents) {
  const { data, error } = await admin.rpc('uniform_order_sync', { p_payment: paymentId, p_status: status, p_value_cents: valueCents });
  if (error) throw dbError(error);
  return data;
}

// ---- Ações --------------------------------------------------------------------------
// ctx: { admin, asaas(path, method, body), env, input, userId, canUseAthlete(id), isStaff(), savePayment(row, extra)?, now }
export async function handleUniform(ctx) {
  const { admin, asaas, env, input, userId } = ctx, a = input?.action;
  const today = new Date((ctx.now ? new Date(ctx.now) : new Date()).getTime() - 3 * 3600e3).toISOString().slice(0, 10);

  if (a === 'create') {
    if (!uuid(input.athleteId) || !uuid(input.periodId)) throw new UserError('Solicitação inválida.');
    if (!(await ctx.canUseAthlete(input.athleteId))) throw new UserError('Atleta não vinculado a esta conta.');
    const items = cleanItems(input.items), method = input.method === 'CREDIT_CARD' ? 'CREDIT_CARD' : input.method === 'PIX' ? 'PIX' : null;
    if (!method) throw new UserError('Escolha Pix ou cartão.');
    const since = new Date(Date.now() - 24 * 3600e3).toISOString();
    const { count } = await admin.from('billing_audit_log').select('id', { count: 'exact', head: true }).eq('env', env).eq('action', 'uniform_order').eq('actor', userId).gte('at', since).throwOnError();
    if ((count ?? 0) >= MAX_PER_DAY) throw new UserError('Muitos pedidos hoje. Fale com a administração.');
    const { data: prep, error } = await admin.rpc('uniform_order_prepare', { p_athlete: input.athleteId, p_period: input.periodId, p_items: items, p_method: method, p_user: userId, p_env: env });
    if (error) throw dbError(error);
    let created = null;
    try {
      const customer = await customerFor(admin, asaas, env, input.athleteId, today);
      const description = (prep.title.startsWith('Uniformes Apollo') ? prep.title : `Uniformes Apollo · ${prep.title}`).slice(0, 200);
      const pay = await asaas('/payments', 'POST', { customer: customer.asaas_id, billingType: method, value: prep.totalCents / 100, dueDate: prep.dueDate,
        description, externalReference: `uniforme:${prep.orderId}`, fine: { value: 0 }, interest: { value: 0 } });
      if (!pay?.id) throw new Error('O Asaas não devolveu a cobrança.');
      created = pay.id;
      await admin.from('uniform_orders').update({ asaas_payment_id: pay.id, invoice_url: pay.invoiceUrl || null }).eq('id', prep.orderId).throwOnError();
      created = null; // cobrança já ligada ao pedido: daqui em diante não é desfeita
      // Mensalidades (administração) mostra a cobrança como avulsa, já ligada ao atleta. Se falhar, o aviso do Asaas grava depois.
      try {
        await ctx.savePayment?.({ env, asaas_payment_id: pay.id, subscription_id: null, athlete_id: input.athleteId, value_cents: Math.round(Number(pay.value) * 100),
          net_cents: pay.netValue == null ? null : Math.round(Number(pay.netValue) * 100), billing_type: pay.billingType, status: pay.status, due_date: pay.dueDate,
          paid_at: null, invoice_url: pay.invoiceUrl || null, updated_at: new Date().toISOString() }, { kind: 'avulsa', description, created_by: userId });
      } catch (e) { console.error('uniform-order payment row failed', e?.message); }
      const pix = method === 'PIX' ? pixOf(await asaas(`/payments/${encodeURIComponent(pay.id)}/pixQrCode`).catch(() => null)) : null;
      await audit(admin, env, { actor: userId, action: 'uniform_order', athlete_id: input.athleteId, value_cents: prep.totalCents, detail: { order: prep.orderId, method } });
      return { orderId: prep.orderId, totalCents: prep.totalCents, dueDate: prep.dueDate, productionDays: prep.productionDays ?? null, invoiceUrl: pay.invoiceUrl || null, pix, method };
    } catch (e) {
      // Cobrança criada mas não ligada ao pedido: remove no Asaas para não ficar uma cobrança solta
      if (created) { try { await asaas(`/payments/${encodeURIComponent(created)}`, 'DELETE'); } catch (x) { console.error('uniform-order orphan payment', created, x?.message); } }
      // Nada ligado no Asaas: o pedido é descartado para o atleta ou responsável poder tentar de novo
      await admin.from('uniform_orders').update({ status: 'cancelado', canceled_at: new Date().toISOString(), cancel_reason: 'Falha ao criar a cobrança' })
        .eq('id', prep.orderId).is('asaas_payment_id', null);
      throw e;
    }
  }

  // Pagar de novo um pedido em aberto (QR do Pix ou página do Asaas). Confere antes se já foi pago.
  if (a === 'pay') {
    const order = await orderOf(admin, env, input.orderId);
    if (!(await ctx.canUseAthlete(order.athlete_id))) throw new UserError('Pedido não vinculado a esta conta.');
    if (order.status !== 'pedido') return { status: order.status };
    if (!order.asaas_payment_id) throw new UserError('Este pedido não tem cobrança. Cancele e faça outro.');
    const remote = await asaas(`/payments/${encodeURIComponent(order.asaas_payment_id)}`);
    if (remote && PAID.has(String(remote.status))) {
      await sync(admin, order.asaas_payment_id, String(remote.status), Math.round(Number(remote.value) * 100));
      return { status: 'pago' };
    }
    if (!remote || !OPEN.has(String(remote.status))) {
      if (!remote || remote.deleted || remote.status === 'REFUNDED') await sync(admin, order.asaas_payment_id, remote?.status === 'REFUNDED' ? 'REFUNDED' : 'DELETED', null);
      throw new UserError('A cobrança deste pedido não está mais disponível. Faça um novo pedido.');
    }
    const pix = order.method === 'PIX' ? pixOf(await asaas(`/payments/${encodeURIComponent(order.asaas_payment_id)}/pixQrCode`).catch(() => null)) : null;
    return { status: 'pedido', orderId: order.id, totalCents: order.total_cents, method: order.method, invoiceUrl: remote.invoiceUrl || order.invoice_url || null, pix };
  }

  // Cancelar pedido ainda não pago: o próprio atleta, o responsável ou a equipe de Mensalidades
  if (a === 'cancel') {
    const order = await orderOf(admin, env, input.orderId);
    const family = await ctx.canUseAthlete(order.athlete_id), staff = !family && (await ctx.isStaff());
    if (!family && !staff) throw new UserError('Pedido não vinculado a esta conta.');
    if (order.status !== 'pedido') throw new UserError(order.status === 'cancelado' ? 'Este pedido já foi cancelado.' : 'Pedido pago não pode ser cancelado por aqui. Fale com a administração.');
    if (order.asaas_payment_id) {
      const remote = await asaas(`/payments/${encodeURIComponent(order.asaas_payment_id)}`);
      if (remote && PAID.has(String(remote.status))) {
        await sync(admin, order.asaas_payment_id, String(remote.status), Math.round(Number(remote.value) * 100));
        throw new UserError('Este pedido já foi pago e não pode mais ser cancelado.');
      }
      if (remote && !remote.deleted) await asaas(`/payments/${encodeURIComponent(order.asaas_payment_id)}`, 'DELETE');
    }
    const reason = staff ? 'Cancelado pela administração' : 'Cancelado pelo atleta ou responsável';
    const { data: done } = await admin.from('uniform_orders').update({ status: 'cancelado', canceled_at: new Date().toISOString(), cancel_reason: reason })
      .eq('id', order.id).eq('status', 'pedido').select('id').throwOnError();
    if (!done?.length) throw new UserError('O pedido mudou enquanto cancelava. Atualize a página.');
    await audit(admin, env, { actor: userId, action: 'uniform_cancel', athlete_id: order.athlete_id, value_cents: order.total_cents, detail: { order: order.id, by: staff ? 'staff' : 'family' } });
    return { ok: true };
  }
  throw new UserError('Solicitação inválida.');
}
