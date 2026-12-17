// Avisos do Asaas (webhook). Autenticado pelo cabeçalho asaas-access-token = ASAAS_WEBHOOK_TOKEN.
// Cada evento é gravado uma única vez (billing_events.id) e depois aplicado às tabelas de mensalidades.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { mergePayment } from '../_shared/billing-webhook-merge.mjs';
import { paymentKind, debtAthlete, reenrollmentId, januaryReenrollmentId, uniformOrderId, peneiraRef, eventInstant } from '../_shared/billing-kind.mjs';
import { settlePeneira } from '../_shared/peneira.mjs';
import { peneiraStore, peneiraMail } from '../_shared/peneira-store.ts';
import {applyPixAutomaticEvent,firstPaymentContext,reconcileFirstPayment} from '../_shared/billing-pix-automatic.mjs';
import {finishReplacement} from '../_shared/billing-replace.mjs';
import {safeEqual} from '../_shared/billing-guard.mjs';
import {activatePackage,settleExitRefund,PAID as PACKAGE_PAID} from '../_shared/billing-packages.mjs';

const BASE = Deno.env.get('ASAAS_BASE_URL') || 'https://api-sandbox.asaas.com/v3';
const ENV = BASE.includes('sandbox') ? 'sandbox' : 'production';
const ok = () => new Response('ok', { status: 200 });
async function pixApi(path:string){
 const r=await fetch(BASE+path,{signal:AbortSignal.timeout(15000),headers:{access_token:Deno.env.get('ASAAS_API_KEY')||'','User-Agent':'Apollo-Huddle'}});
 if(!r.ok)throw new Error(`Pix Automatic lookup failed (${r.status})`);return r.json();
}

// Chamadas de escrita ao Asaas usadas ao ativar um pacote (encerrar a recorrência dos meses cobertos).
async function providerCall(path: string, method = 'GET', body?: unknown) {
  const r = await fetch(BASE + path, { method, signal: AbortSignal.timeout(15000), headers: { access_token: Deno.env.get('ASAAS_API_KEY') || '', 'User-Agent': 'Apollo-Huddle', 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Asaas ${r.status}`);
  const text = await r.text(); return text ? JSON.parse(text) : null;
}

function cents(value: unknown) {
  const amount = Math.round(Number(value) * 100);
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > 2147483647) throw new Error('Invalid provider amount');
  return amount;
}

// Conditional invoice writes preserve concurrent updates, including changes
// arriving during the same timestamp millisecond.
async function saveRow(admin: any, table: string, key: string, value: any, previous: any) {
  let result;
  if (!previous) {
    result = await admin.from(table).upsert(value, { onConflict: key, ignoreDuplicates: true }).select(key).throwOnError();
  } else {
    let query = admin.from(table).update(value).eq(key, value[key]).eq('env', ENV).eq('status', previous.status);
    if (previous.updated_at != null) query = query.eq('updated_at', previous.updated_at);
    for (const column of ['asaas_payment_id', 'pdf_url', 'xml_url', 'number', 'effective_date', 'value_cents', 'status_description'])
      query = previous[column] == null ? query.is(column, null) : query.eq(column, previous[column]);
    result = await query.select(key).throwOnError();
  }
  if (!result.data?.length) throw new Error('Concurrent billing change; retry event');
}

async function applyInvoice(admin: any, evt: any, now: string) {
  const invoice = evt.invoice;
  const { data: previous } = await admin.from('billing_invoices').select('*').eq('asaas_invoice_id', invoice.id).maybeSingle().throwOnError();
  if (previous && previous.env !== ENV) throw new Error('Invoice environment mismatch');
  const eventStatus: Record<string, string> = { INVOICE_CREATED: 'SCHEDULED', INVOICE_SYNCHRONIZED: 'SYNCHRONIZED',
    INVOICE_AUTHORIZED: 'AUTHORIZED', INVOICE_PROCESSING_CANCELLATION: 'PROCESSING_CANCELLATION', INVOICE_CANCELED: 'CANCELED',
    INVOICE_CANCELLATION_DENIED: 'CANCELLATION_DENIED', INVOICE_ERROR: 'ERROR' };
  const status = invoice.status || eventStatus[evt.event];
  if (!status) throw new Error('Invoice status missing');
  if (previous?.status === 'CANCELED' && status !== 'CANCELED') return;
  if (['AUTHORIZED', 'PROCESSING_CANCELLATION', 'CANCELLATION_DENIED'].includes(previous?.status)
    && ['SCHEDULED', 'SYNCHRONIZED', 'ERROR'].includes(status)) return;
  if (['PROCESSING_CANCELLATION', 'CANCELLATION_DENIED'].includes(previous?.status) && status === 'AUTHORIZED' && evt.event !== 'INVOICE_CANCELLATION_DENIED') return;
  if (previous?.asaas_payment_id && invoice.payment && previous.asaas_payment_id !== invoice.payment) throw new Error('Invoice payment link changed');
  await saveRow(admin, 'billing_invoices', 'asaas_invoice_id', {
    asaas_invoice_id: invoice.id, env: ENV, asaas_payment_id: invoice.payment || previous?.asaas_payment_id || null, status,
    number: invoice.number || previous?.number || null, effective_date: invoice.effectiveDate || previous?.effective_date || null,
    pdf_url: invoice.pdfUrl || previous?.pdf_url || null, xml_url: invoice.xmlUrl || previous?.xml_url || null,
    status_description: invoice.statusDescription ?? previous?.status_description ?? null,
    value_cents: invoice.value == null ? previous?.value_cents ?? null : cents(invoice.value), updated_at: now
  }, previous);
}

// O aviso do Asaas só tem o token como autenticação. Por isso cada pagamento é conferido
// no próprio Asaas antes de gravar: valor, status e vínculo vêm da consulta, não do aviso.
async function remotePayment(id: string) {
  const r = await fetch(`${BASE}/payments/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(15000),
    headers: { access_token: Deno.env.get('ASAAS_API_KEY') || '', 'User-Agent': 'Apollo-Huddle' } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Payment lookup failed (${r.status})`);
  const body = await r.json();
  if (body?.id !== id) throw new Error('Payment lookup mismatch');
  return body;
}
// deno-lint-ignore no-explicit-any
async function confirmedPayment(p: any, event: string) {
  const remote = await remotePayment(p.id);
  if (!remote) {
    if (event === 'PAYMENT_DELETED') return { ...p, status: 'DELETED' };
    throw new Error('Payment not found at provider');
  }
  return { ...p, id: remote.id, status: remote.deleted ? 'DELETED' : remote.status, value: remote.value, netValue: remote.netValue,
    billingType: remote.billingType, dueDate: remote.dueDate, paymentDate: remote.paymentDate, clientPaymentDate: remote.clientPaymentDate,
    invoiceUrl: remote.invoiceUrl, subscription: remote.subscription ?? p.subscription, checkoutSession: remote.checkoutSession ?? p.checkoutSession,
    pixTransaction: remote.pixTransaction ?? p.pixTransaction, customer: remote.customer ?? p.customer, externalReference: remote.externalReference ?? p.externalReference };
}

Deno.serve(async request => {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const expected = Deno.env.get('ASAAS_WEBHOOK_TOKEN') || '';
  if (!safeEqual(request.headers.get('asaas-access-token') || '', expected)) return new Response('Unauthorized', { status: 401 });
  // deno-lint-ignore no-explicit-any
  let evt: any;
  try { evt = await request.json(); } catch { return new Response('Bad request', { status: 400 }); }
  if (!evt?.id || !evt?.event) return new Response('Bad request', { status: 400 });

  const url = Deno.env.get('SUPABASE_URL')!;
  const secret = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const admin = createClient(url, secret!, { auth: { persistSession: false, autoRefreshToken: false } });

  try {
    const { data: prev } = await admin.from('billing_events').select('processed_at').eq('id', evt.id).maybeSingle().throwOnError();
    if (prev?.processed_at) return ok();
    if (!prev) await admin.from('billing_events').insert({ id: evt.id, event: evt.event, payload: evt }).throwOnError();
    const now = new Date().toISOString();
    await applyPixAutomaticEvent(admin,pixApi,evt,ENV);
    let p = evt.payment;
    const s = evt.subscription, ck = evt.checkout;
    if (p?.id && String(evt.event).startsWith('PAYMENT_')) p = await confirmedPayment(p, evt.event);
    if (p?.id) {
      let sub = null;
      // Pix de pacote não tem assinatura e não é o primeiro pagamento do Pix Automático: não consulta aquela API
      const {data:ownPackage}=await admin.from('billing_packages').select('id').eq('env',ENV).eq('asaas_payment_id',p.id).maybeSingle().throwOnError();
      // Primeira mensalidade da matrícula: avulsa, sem assinatura. Não consulta o Pix Automático e já nasce ligada ao atleta.
      const {data:ownEnrollment}=await admin.from('enrollments').select('id,athlete_id').eq('asaas_payment_id',p.id).maybeSingle().throwOnError();
      // Cobranças avulsas da rematrícula (taxa "reenroll:<id>" e débito "reenroll-debt:<atleta>") não são Pix Automático: não consulta aquela API.
      // Em produção a chave não tem acesso a ela (403) e a consulta derrubava o webhook com 500, pausando a fila do Asaas.
      // Cobranças avulsas lançadas pela administração ("avulsa:<uuid>", Mensalidades v3) também não.
      // Janeiro da rematrícula ("jan:<rematrícula>", billing-reenroll) também é avulsa no Asaas.
      // Pedido de uniforme ("uniforme:<pedido>", uniform-order, migração 079) também.
      // Inscrição na peneira ("peneira:<inscrição>", função peneira, migração 128) também.
      const ownReenroll=/^(reenroll(-debt)?|avulsa|jan|uniforme|peneira):/.test(String(p.externalReference || ''));
      const initial=!ownPackage && !ownEnrollment && !ownReenroll && p.pixTransaction && !p.subscription?await firstPaymentContext(admin,pixApi,p,ENV):null;
      if(initial?.subscription)sub=initial.subscription;
      if (p.subscription) ({ data: sub } = await admin.from('billing_subscriptions').select('id,athlete_id,base_cents,package_name,method,policy_snapshot').eq('env', ENV).eq('asaas_subscription_id', p.subscription).maybeSingle().throwOnError());
      // Cobrança pode chegar antes de SUBSCRIPTION_CREATED. O checkout identifica
      // exatamente a mensalidade, inclusive quando o mesmo pagador tem vários atletas.
      if (!sub && p.checkoutSession) {
        ({ data: sub } = await admin.from('billing_subscriptions').select('id,athlete_id,base_cents,package_name,method,policy_snapshot').eq('env', ENV).eq('asaas_checkout_id', p.checkoutSession).maybeSingle().throwOnError());
        if (sub && p.subscription) await admin.from('billing_subscriptions').update({ asaas_subscription_id: p.subscription, updated_at: now }).eq('id', sub.id).throwOnError();
      }
      // Tipo da cobrança (Mensalidades v3) e atleta das cobranças da rematrícula, para a página da administração
      const kind = paymentKind({ externalReference: p.externalReference, subscription: sub, ownPackage, ownEnrollment });
      let refAthlete = debtAthlete(p.externalReference);
      const reId = reenrollmentId(p.externalReference) || januaryReenrollmentId(p.externalReference);
      if (!refAthlete && reId) {
        const { data: re } = await admin.from('reenrollments').select('athlete_id').eq('id', reId).maybeSingle().throwOnError();
        refAthlete = re?.athlete_id || null;
      }
      const uniformId = uniformOrderId(p.externalReference);
      if (!refAthlete && uniformId) {
        const { data: uo } = await admin.from('uniform_orders').select('athlete_id').eq('id', uniformId).maybeSingle().throwOnError();
        refAthlete = uo?.athlete_id || null;
      }
      // Data e HORA do pagamento: a cobrança do Asaas só traz a data; o instante vem do próprio aviso (dateCreated, horário de
      // Brasília) ou, sem ele, da chegada do aviso. Gravado uma vez só: o primeiro aviso de pago vence (mergePayment preserva).
      const paidStatus = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'].includes(String(p.status));
      await mergePayment(admin, {
        ...(kind ? { kind } : {}),
        ...(paidStatus ? { paid_at_ts: eventInstant(evt?.dateCreated, now) } : {}),
        env: ENV, asaas_payment_id: p.id, asaas_subscription_id: p.subscription || null,
        subscription_id: sub?.id || null, athlete_id: sub?.athlete_id || ownEnrollment?.athlete_id || refAthlete || null,
        value_cents: p.value == null ? null : cents(p.value), net_cents: p.netValue == null ? null : cents(p.netValue),
        billing_type: p.billingType || null, status: evt.event === 'PAYMENT_DELETED' || p.status === 'DELETED' ? 'DELETED' : p.status || null,
        due_date: p.dueDate || null, paid_at: p.clientPaymentDate || p.paymentDate || null,
        invoice_url: p.invoiceUrl || null, updated_at: now
        ,pix_transaction_id:p.pixTransaction || null,pix_conciliation_id:initial?.conciliationId || null
      }, { subscription: sub, providerPayment: p });
      if(initial?.authorization && sub)await reconcileFirstPayment(admin,initial.authorization,sub,ENV);
      // Pagamento de pacote confirmado: ativa o pacote (idempotente; o aviso pode repetir)
      if (PACKAGE_PAID.has(String(p.status)) && String(evt.event).startsWith('PAYMENT_')) await activatePackage({ admin, env: ENV, asaas: providerCall, paymentId: p.id });
      // Débito de 2026 pago pelo formulário de rematrícula (externalReference "reenroll-debt:<atleta>"): dá a baixa na hora, sem depender
      // da tela aberta. Só usa o status e o valor da consulta ao Asaas (confirmedPayment). Se falhar, a tela confere de novo ao ser aberta.
      const debtRef = /^reenroll-debt:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.exec(String(p.externalReference || ''));
      if (debtRef && ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'].includes(String(p.status)) && String(evt.event).startsWith('PAYMENT_')) {
        try {
          await admin.rpc('reenroll_debt_paid', { p_athlete: debtRef[1], p_payment_id: p.id, p_value_cents: Math.round(Number(p.value) * 100) }).throwOnError();
        } catch (e) { console.error('reenroll debt paid failed', (e as Error)?.message); }
      }
      // Pedido de uniforme: pago → "pago"; cobrança removida ou estornada → "cancelado" (idempotente). Só usa o status e o valor da
      // consulta ao Asaas. Se falhar, não derruba o aviso: quem pagou confere de novo pelo "Já paguei · atualizar" (uniform-order, pay).
      if (uniformId && String(evt.event).startsWith('PAYMENT_')) {
        const st = evt.event === 'PAYMENT_DELETED' || p.status === 'DELETED' ? 'DELETED' : ['PAYMENT_REFUNDED'].includes(evt.event) ? 'REFUNDED' : String(p.status || '');
        if (['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH', 'DELETED', 'REFUNDED'].includes(st)) {
          try { await admin.rpc('uniform_order_sync', { p_payment: p.id, p_status: st, p_value_cents: p.value == null ? null : cents(p.value) }).throwOnError(); }
          catch (e) { console.error('uniform order sync failed', (e as Error)?.message); }
        }
      }
      // Inscrição na peneira paga: confirma a inscrição e manda o e-mail de confirmação (idempotente: o e-mail sai uma vez só).
      // Só usa o status e o valor da consulta ao Asaas. Se falhar, não derruba o aviso: a tela da inscrição confere de novo.
      if (peneiraRef(p.externalReference) && ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'].includes(String(p.status)) && String(evt.event).startsWith('PAYMENT_')) {
        try { await settlePeneira({ store: peneiraStore(admin, ENV), mail: peneiraMail, paymentId: p.id, cents: cents(p.value) }); }
        catch (e) { console.error('peneira paid failed', (e as Error)?.message); }
      }
      // Estorno confirmado pelo Asaas (o pagamento foi reconsultado acima): a devolução do pacote aprovada vira "devolvida"
      if (['PAYMENT_REFUNDED', 'PAYMENT_PARTIALLY_REFUNDED'].includes(evt.event)) await settleExitRefund({ admin, env: ENV, paymentId: p.id });
    }
    if (evt.event.startsWith('INVOICE_')) {
      if (!evt.invoice?.id) throw new Error('Invoice payload missing');
      await applyInvoice(admin, evt, now);
    }
    if (s?.id) {
      if (evt.event === 'SUBSCRIPTION_CREATED') {
        // Pelo identificador nosso (Pix) ou, no cartão via checkout, pelo pagador com cartão pendente
        let target = null;
        if (s.checkoutSession) ({ data: target } = await admin.from('billing_subscriptions').select('id,athlete_id').eq('env', ENV).eq('asaas_checkout_id', s.checkoutSession).maybeSingle().throwOnError());
        if (!target && s.externalReference) ({ data: target } = await admin.from('billing_subscriptions').select('id,athlete_id').eq('env', ENV).eq('id', s.externalReference).maybeSingle().throwOnError());
        if (!target && s.customer) {
          let { data: cust } = await admin.from('billing_customers').select('id').eq('asaas_id', s.customer).maybeSingle().throwOnError();
          // Cliente criado pelo checkout do cartão: identifica pelo CPF/CNPJ
          if (!cust) {
            const r = await fetch(`${BASE}/customers/${s.customer}`, { headers: { access_token: Deno.env.get('ASAAS_API_KEY') || '', 'User-Agent': 'Apollo-Huddle' } });
            if (!r.ok) throw new Error(`Asaas customer lookup failed (${r.status})`);
            const c = await r.json();
            const doc = String(c?.cpfCnpj || '').replace(/\D/g, '');
            if (doc) {
              ({ data: cust } = await admin.from('billing_customers').select('id,asaas_id').eq('env', ENV).eq('cpf_cnpj', doc).maybeSingle().throwOnError());
              if (cust && !(cust as any).asaas_id) await admin.from('billing_customers').update({ asaas_id: s.customer }).eq('id', cust.id).throwOnError();
            }
          }
          if (cust) ({ data: target } = await admin.from('billing_subscriptions').select('id,athlete_id').eq('customer_id', cust.id)
            .eq('method', 'CREDIT_CARD').eq('status', 'pending').is('asaas_subscription_id', null)
            .order('created_at', { ascending: false }).limit(1).maybeSingle().throwOnError());
        }
        if (target) {
          await admin.from('billing_subscriptions').update({ asaas_subscription_id: s.id, status: 'active', updated_at: now }).eq('id', target.id).throwOnError();
          // Recupera cobranças recebidas antes do vínculo da assinatura.
          await admin.from('billing_payments').update({ subscription_id: target.id, athlete_id: target.athlete_id, updated_at: now })
            .eq('env', ENV).eq('asaas_subscription_id', s.id).is('subscription_id', null).throwOnError();
          // Troca de forma de pagamento: encerra a mensalidade anterior
          await finishReplacement(admin, target.id, ENV);
        }
      }
      if (['SUBSCRIPTION_DELETED', 'SUBSCRIPTION_INACTIVATED'].includes(evt.event))
        await admin.from('billing_subscriptions').update({ status: 'canceled', updated_at: now }).eq('asaas_subscription_id', s.id).throwOnError();
    }
    // Checkout pago: se a assinatura ainda não foi vinculada, pelo menos marca como ativa pelo nosso identificador
    if (ck?.id && evt.event === 'CHECKOUT_PAID')
      await admin.from('billing_subscriptions').update({ status: 'active', updated_at: now }).eq('asaas_checkout_id', ck.id).eq('status', 'pending').throwOnError();
    if (ck?.id && ['CHECKOUT_EXPIRED', 'CHECKOUT_CANCELED'].includes(evt.event))
      await admin.from('billing_subscriptions').update({ status: 'expired', updated_at: now }).eq('asaas_checkout_id', ck.id).eq('status', 'pending').throwOnError();
    await admin.from('billing_events').update({ processed_at: now, error: null }).eq('id', evt.id).throwOnError();
  } catch (e) {
    // Mantém o evento pendente e pede nova entrega ao Asaas. Falhar ao registrar
    // o erro também não pode transformar a falha original em HTTP 200.
    try {
      await admin.from('billing_events').update({ error: String((e as any)?.message || e).slice(0, 500) }).eq('id', evt.id).throwOnError();
    } catch { /* O banco pode continuar indisponível. */ }
    return new Response('Processing failed; retry later', { status: 500 });
  }
  return ok();
});
