// Gera a mensalidade 2027 (Pix mensal a partir de fevereiro) e a cobrança de janeiro (plano − taxa de rematrícula) de cada
// rematrícula confirmada. Chamada pelo pg_cron (migração 074) a cada 5 minutos, com o token BILLING_JOB_TOKEN; trata até 3
// rematrículas por vez. Só roda com o interruptor "auto_reenroll_billing" ligado em Mensalidades → Configurações.
import { adminClient, response, ENV, BASE } from '../_shared/billing-runtime.ts';
import { safeEqual, GENERIC_ERROR } from '../_shared/billing-guard.mjs';
import { brasiliaDate } from '../_shared/billing-payment.mjs';
import { mergePayment } from '../_shared/billing-webhook-merge.mjs';
import { createSeasonBilling } from '../_shared/billing-reenroll.mjs';
import { syncCustomers } from '../_shared/billing-customer-sync.mjs';

async function asaasSend(method: string, path: string, body: unknown) {
  const key = Deno.env.get('ASAAS_API_KEY'); if (!key) throw new Error('Asaas não configurado.');
  const r = await fetch(BASE + path, { method, signal: AbortSignal.timeout(15000),
    headers: { access_token: key, 'Content-Type': 'application/json', 'User-Agent': 'Apollo-Huddle' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error(data?.errors?.map((e: any) => e.description).join(' ') || `Asaas: ${r.status}`);
  return data;
}
const asaasPost = (path: string, body: unknown) => asaasSend('POST', path, body);

// Pagador alterado em "Meus dados" (078): o cadastro do cliente no Asaas acompanha
// deno-lint-ignore no-explicit-any
function customerStore(admin: any) {
  return {
    async pending(limit: number) {
      const { data } = await admin.from('billing_customers').select('id,asaas_id,name,email,phone').eq('env', ENV).eq('sync_pending', true)
        .not('asaas_id', 'is', null).order('synced_at', { ascending: true, nullsFirst: true }).limit(limit).throwOnError();
      return data || [];
    },
    async done(id: string) { await admin.from('billing_customers').update({ sync_pending: false, sync_error: null, synced_at: new Date().toISOString() }).eq('id', id).throwOnError(); },
    async failed(id: string, error: string) {
      const { data: before } = await admin.from('billing_customers').select('name,sync_error').eq('id', id).maybeSingle().throwOnError();
      await admin.from('billing_customers').update({ sync_error: error, synced_at: new Date().toISOString() }).eq('id', id).throwOnError();
      // Primeira falha vira alerta em Saúde do sistema (e push da administração); as tentativas seguintes não repetem
      if (before && before.sync_error == null) {
        await admin.from('ops_events').insert({ kind: 'customer_sync_failed', ref: before.name || id, detail: String(error).slice(0, 300) }).then(() => null, () => null);
      }
    }
  };
}

// deno-lint-ignore no-explicit-any
function store(admin: any) {
  return {
    async claim(id: string) {
      const { data } = await admin.from('reenrollments').update({ billing_status: 'processando', billing_at: new Date().toISOString() })
        .eq('id', id).is('billing_status', null).eq('status', 'concluida').not('confirmed_at', 'is', null).select('id,athlete_id,season,offer_key,fee_due_cents,is_new').maybeSingle().throwOnError();
      return data;
    },
    // deno-lint-ignore no-explicit-any
    async context(row: any) {
      const { data: athlete } = await admin.from('athletes').select('id,full_name,is_active,joined_at,cpf,email,phone,parent_name,parent_cpf,parent_email,parent_phone').eq('id', row.athlete_id).maybeSingle().throwOnError();
      const { data: offer } = await admin.from('reenroll_offers').select('key,season,team_id,freq,fee_cents').eq('key', row.offer_key).maybeSingle().throwOnError();
      const { data: team } = offer ? await admin.from('teams').select('name,available_payment_plans').eq('id', offer.team_id).maybeSingle().throwOnError() : { data: null };
      const days = offer ? Number(String(offer.freq).split('x')[0]) : 0;
      const label = (team?.available_payment_plans || []).find((l: string) => Number((/^\s*(\d)\s*x/i.exec(l) || [])[1]) === days) || `${team?.name || ''} - ${days}x por semana`;
      const { data: settings } = await admin.from('billing_settings').select('settings').eq('singleton', true).maybeSingle().throwOnError();
      const { data: policy } = await admin.from('billing_policy_versions').select('version,policy').order('version', { ascending: false }).limit(1).single().throwOnError();
      const { data: open } = await admin.from('billing_subscriptions').select('id').eq('env', ENV).eq('athlete_id', row.athlete_id).in('status', ['pending', 'active', 'awaiting_choice', 'choosing']).limit(1).throwOnError();
      const { data: held } = await admin.from('billing_packages').select('id').eq('env', ENV).eq('athlete_id', row.athlete_id).in('status', ['awaiting_payment', 'active', 'exit_requested']).limit(1).throwOnError();
      return { athlete, offer: offer && offer.season === row.season ? offer : null, teamName: team?.name || '', label, dueDay: Number(settings?.settings?.due_day) || 10,
        policy, openSubscription: open?.[0] || null, heldPackage: !!held?.length };
    },
    // deno-lint-ignore no-explicit-any
    async ensureCustomer(payer: any, athleteId: string) {
      let { data: c } = await admin.from('billing_customers').select('*').eq('env', ENV).eq('cpf_cnpj', payer.doc).maybeSingle().throwOnError();
      if (!c) ({ data: c } = await admin.from('billing_customers').insert({ env: ENV, name: payer.name, cpf_cnpj: payer.doc, email: payer.email, phone: payer.phone }).select().single().throwOnError());
      if (c.asaas_id) return c;
      const created = await asaasPost('/customers', { name: c.name, cpfCnpj: c.cpf_cnpj, email: c.email || undefined, mobilePhone: c.phone || undefined, externalReference: athleteId, notificationDisabled: true });
      return (await admin.from('billing_customers').update({ asaas_id: created.id }).eq('id', c.id).select().single().throwOnError()).data;
    },
    // deno-lint-ignore no-explicit-any
    async insertSubscription(values: any) { return (await admin.from('billing_subscriptions').insert(values).select().single().throwOnError()).data; },
    async activateSubscription(id: string, asaasId: string) {
      await admin.from('billing_subscriptions').update({ asaas_subscription_id: asaasId, status: 'active', updated_at: new Date().toISOString() }).eq('id', id).throwOnError();
    },
    async discardSubscription(id: string) { await admin.from('billing_subscriptions').update({ status: 'canceled', updated_at: new Date().toISOString() }).eq('id', id).is('asaas_subscription_id', null).throwOnError(); },
    async uncertain(id: string, error: string) { await admin.from('billing_subscriptions').update({ creation_error: error, updated_at: new Date().toISOString() }).eq('id', id).throwOnError(); },
    // Primeiro grava como o webhook grava (mergePayment, que não aceita composição de fora); depois, a composição de janeiro
    // deno-lint-ignore no-explicit-any
    async saveJanuary(row: any, extra: any) {
      await mergePayment(admin, { ...row, paid_at: null, updated_at: new Date().toISOString() }, {});
      await admin.from('billing_payments').update(extra).eq('asaas_payment_id', row.asaas_payment_id).eq('env', row.env).throwOnError();
    },
    async finish(id: string, status: string, error: string | null, subId: string | null) {
      await admin.from('reenrollments').update({ billing_status: status, billing_error: error, billing_at: new Date().toISOString(), ...(subId ? { billing_subscription_id: subId } : {}) }).eq('id', id).throwOnError();
    },
    // deno-lint-ignore no-explicit-any
    async audit(row: any) {
      try { await admin.from('billing_audit_log').insert({ env: ENV, actor: null, ...row }).throwOnError(); } catch (e) { console.error('billing-reenroll audit failed', (e as Error)?.message); }
    }
  };
}

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') return response(405, { error: 'Método não permitido.' });
  const expected = Deno.env.get('BILLING_JOB_TOKEN');
  if (!expected || !safeEqual(request.headers.get('Authorization') || '', `Bearer ${expected}`)) return response(401, { error: 'Não autorizado.' });
  const admin = adminClient();
  try {
    // Roda mesmo com a geração desligada: é só o cadastro de quem paga
    let customers = 0;
    try { customers = (await syncCustomers({ store: customerStore(admin), provider: { put: (p: string, b: unknown) => asaasSend('PUT', p, b) } })).length; }
    catch (e) { console.error('billing-reenroll customer sync failed', (e as Error)?.message); }
    const { data: settings } = await admin.from('billing_settings').select('settings').eq('singleton', true).maybeSingle().throwOnError();
    if (settings?.settings?.auto_reenroll_billing !== true) return response(200, { processed: 0, off: true, customers });
    const today = brasiliaDate();
    const { data: rows } = await admin.from('reenrollments').select('id').is('billing_status', null).eq('status', 'concluida').not('confirmed_at', 'is', null)
      .gte('season', Number(today.slice(0, 4))).order('confirmed_at').limit(3).throwOnError();
    const result = [];
    for (const r of rows || []) {
      try { result.push({ id: r.id, ...(await createSeasonBilling({ store: store(admin), provider: { post: asaasPost }, reenrollmentId: r.id, today, env: ENV })) }); }
      catch (e) { console.error('billing-reenroll item failed', r.id, (e as Error)?.message); result.push({ id: r.id, status: 'falhou' }); }
    }
    return response(200, { processed: result.length, result: result.map(x => ({ id: x.id, status: x.status })) });
  } catch (e) { console.error('billing-reenroll failed', (e as Error)?.message); return response(500, { error: GENERIC_ERROR }); }
});
