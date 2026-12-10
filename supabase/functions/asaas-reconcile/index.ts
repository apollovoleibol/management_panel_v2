// Conciliação diária com o Asaas (migração 105). Só LÊ o Asaas: extrato, cobranças, saldo e webhooks.
// Chamada pelo agendamento diário (Authorization: Bearer BILLING_JOB_TOKEN) ou pelo botão "Conferir agora"
// do Huddle (sessão de administração ou financeiro). Grava a cópia e deixa a comparação para private.asaas_recon_apply.
import { adminClient, callerClient, response, BASE, ENV, CORS } from '../_shared/billing-runtime.ts';
import { safeEqual, UserError } from '../_shared/billing-guard.mjs';

const SINCE = '2026-12-01';
const cents = (v: unknown) => Math.round(Number(v || 0) * 100);
const day = (d = new Date()) => new Date(d.getTime() - 3 * 36e5).toISOString().slice(0, 10); // data de Brasília

async function get(path: string) {
  const key = Deno.env.get('ASAAS_API_KEY'); if (!key) throw new Error('Asaas não configurado.');
  const r = await fetch(BASE + path, { signal: AbortSignal.timeout(20000), headers: { access_token: key, 'User-Agent': 'Apollo-Huddle' } });
  const text = await r.text();
  if (!r.ok) throw new Error(`Asaas ${r.status} em ${path.split('?')[0]}: ${text.slice(0, 160)}`);
  return text ? JSON.parse(text) : null;
}
async function all(path: string, max = 60) { // paginação do Asaas (limit até 100)
  const out: any[] = [];
  for (let page = 0, offset = 0; page < max; page++, offset += 100) {
    const r = await get(`${path}${path.includes('?') ? '&' : '?'}limit=100&offset=${offset}`);
    out.push(...(r?.data || []));
    if (!r?.hasMore) return out;
  }
  throw new Error(`Paginação longa demais em ${path.split('?')[0]}`);
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return response(405, { error: 'Método não permitido.' });
  const job = Deno.env.get('BILLING_JOB_TOKEN');
  const isJob = !!job && safeEqual(request.headers.get('Authorization') || '', `Bearer ${job}`);
  if (!isJob) {
    try { const client = await callerClient(request); await client.rpc('asaas_recon_can_run').throwOnError(); }
    catch (e) { return response(e instanceof UserError ? 401 : 403, { error: e instanceof UserError ? e.message : 'Somente a administração e o financeiro.' }); }
  }
  const admin = adminClient();
  const { data: run } = await admin.from('asaas_recon_runs').insert({ env: ENV, trigger: isJob ? 'cron' : 'manual' }).select('id').single().throwOnError();
  const stats: Record<string, unknown> = {};
  try {
    const today = day(), now = new Date().toISOString();

    // Extrato completo desde a entrada em produção
    const ledger = await all(`/financialTransactions?startDate=${SINCE}&finishDate=${today}`);
    stats.ledger = ledger.length;
    for (let i = 0; i < ledger.length; i += 200) {
      await admin.from('asaas_ledger').upsert(ledger.slice(i, i + 200).map(t => ({
        id: String(t.id), env: ENV, date: t.date, type: String(t.type || 'UNKNOWN'), value_cents: cents(t.value),
        balance_cents: t.balance == null ? null : cents(t.balance), description: t.description || null,
        payment_id: t.paymentId || null, transfer_id: t.transferId || null, raw: t, last_seen_at: now
      })), { onConflict: 'id' }).throwOnError();
    }
    // O último movimento (mais recente) traz o saldo depois dele
    // (no mesmo dia a ordem da lista não é garantida: o último é o movimento cujo saldo não é o "saldo anterior" de nenhum outro)
    const lastDay = ledger.reduce((m, t) => (String(t.date) > m ? String(t.date) : m), '');
    const sameDay = ledger.filter(t => String(t.date) === lastDay);
    const last = sameDay.find(t => !sameDay.some(o => o !== t && cents(o.balance) - cents(o.value) === cents(t.balance))) || sameDay.at(-1);

    // Todas as cobranças, de qualquer origem e situação
    const charges = await all(`/payments?dateCreated[ge]=${SINCE}`);
    stats.charges = charges.length;
    const knownIds = new Set<string>();
    for (let from = 0; ; from += 1000) { // PostgREST devolve no máximo 1000 linhas por vez
      const { data: page } = await admin.from('billing_payments').select('asaas_payment_id').eq('env', ENV).not('asaas_payment_id', 'is', null).order('id').range(from, from + 999).throwOnError();
      (page || []).forEach((k: any) => knownIds.add(k.asaas_payment_id));
      if (!page || page.length < 1000) break;
    }
    const names = new Map<string, string>();
    for (const c of charges.filter(c => !knownIds.has(c.id) && c.customer)) { // nome só de quem o Huddle não conhece
      if (names.has(c.customer)) continue;
      try { names.set(c.customer, (await get(`/customers/${encodeURIComponent(c.customer)}`))?.name || ''); } catch { names.set(c.customer, ''); }
    }
    for (let i = 0; i < charges.length; i += 200) {
      await admin.from('asaas_charges').upsert(charges.slice(i, i + 200).map(c => ({
        id: c.id, env: ENV, status: c.deleted ? 'DELETED' : String(c.status), billing_type: c.billingType || null, value_cents: cents(c.value),
        net_cents: c.netValue == null ? null : cents(c.netValue), due_date: c.dueDate || null, date_created: c.dateCreated || null,
        payment_date: c.clientPaymentDate || c.paymentDate || null, customer: c.customer || null, customer_name: names.get(c.customer) || null,
        subscription: c.subscription || null, external_reference: c.externalReference || null, description: c.description || null, raw: c, last_seen_at: now
      })), { onConflict: 'id' }).throwOnError();
    }
    // Sumiu da lista do Asaas = apagada lá (tudo o que esta cópia não tocou; sem limite de linhas)
    const { data: gone } = await admin.from('asaas_charges').update({ status: 'DELETED' }).eq('env', ENV).neq('status', 'DELETED').lt('last_seen_at', now).select('id').throwOnError();
    stats.gone = (gone || []).length;

    const balance = await get('/finance/balance');
    const hooks = await get('/webhooks').catch((e: Error) => ({ error: e.message }));
    const webhooks = Array.isArray((hooks as any)?.data) ? (hooks as any).data.map((w: any) => ({ id: w.id, name: w.name, url: w.url, enabled: w.enabled,
      interrupted: w.interrupted, penalizedRequestsCount: w.penalizedRequestsCount ?? null, sendType: w.sendType, events: (w.events || []).length })) : [];
    if ((hooks as any)?.error) stats.webhooks_error = (hooks as any).error;

    await admin.from('asaas_recon_runs').update({ balance_cents: balance?.balance == null ? null : cents(balance.balance),
      ledger_balance_cents: last?.balance == null ? null : cents(last.balance), webhooks }).eq('id', run.id).throwOnError();
    const { data: applied } = await admin.rpc('asaas_recon_apply_job', { p_env: ENV, p_run: run.id }).throwOnError();
    Object.assign(stats, applied || {});
    await admin.from('asaas_recon_runs').update({ finished_at: new Date().toISOString(), ok: true, stats }).eq('id', run.id).throwOnError();
    return response(200, { ok: true, ...stats });
  } catch (e) {
    const message = String((e as Error)?.message || e).slice(0, 500);
    console.error('asaas-reconcile failed', message);
    await admin.from('asaas_recon_runs').update({ finished_at: new Date().toISOString(), ok: false, error: message, stats }).eq('id', run.id);
    return response(500, { ok: false, error: message });
  }
});
