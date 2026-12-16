// whatsapp-send — lembretes de mensalidade e alertas de atraso pelo WhatsApp (app "Arko", API oficial da Meta).
//
// Chamada pelo pg_cron a cada 10 minutos (migração 123), com o token BILLING_JOB_TOKEN (o mesmo do billing-reprice).
// Não faz nada com whatsapp_settings.mode = 'off' (começa assim) nem fora de 08h–20h de São Paulo.
//   1. Enfileira: cada cobrança em aberto do ambiente atual ganha no máximo uma mensagem por etapa (3 dias antes,
//      no dia, 1 e 7 dias depois). Modo 'test': só para os números de whatsapp_settings.test_numbers.
//      Modo 'live': só para quem aceitou (whatsapp_optins), salvo require_optin = false. Quem recusou nunca recebe.
//   2. Envia: reserva cada linha antes de enviar (duas execuções nunca mandam a mesma) e relê a cobrança;
//      se já foi paga ou cancelada, a linha é cancelada sem envio. A mensagem é montada na hora, com o valor do dia;
//      alerta de atraso espera o billing-reprice recalcular a cobrança hoje (multa, juros e perda do desconto).
// Teste manual (ignora horário e modo; só para número em test_numbers):
//   POST { "test": { "to": "5541999999999" } } com o mesmo token → manda o modelo de lembrete com dados de exemplo.
//   supabase functions deploy whatsapp-send --no-verify-jwt --project-ref hrakdydodcmllwnkmrkg

import { adminClient, ENV } from '../_shared/billing-runtime.ts';
import { safeEqual } from '../_shared/billing-guard.mjs';
import {
  normalizePhone, phoneKey, recipient, spNow, withinSendingHours, stageFor, buildMessage, templatePayload, priceReady
} from '../_shared/whatsapp.mjs';

const BATCH = 20;
const MAX_ATTEMPTS = 3;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const shift = (ymd: string, days: number) => {
  const d = new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10);
};

type Settings = { mode: 'off' | 'test' | 'live'; test_numbers: string[]; require_optin: boolean; stages: string[];
  kinds: string[]; templates: { reminder: string; overdue: string; language?: string } };

// deno-lint-ignore no-explicit-any
async function sendTemplate(to: string, template: string, language: string | undefined, params: string[]): Promise<any> {
  const token = Deno.env.get('WHATSAPP_TOKEN'), phoneId = Deno.env.get('WHATSAPP_PHONE_NUMBER_ID');
  if (!token || !phoneId) throw new Error('WHATSAPP_TOKEN ou WHATSAPP_PHONE_NUMBER_ID não configurado');
  const version = Deno.env.get('WHATSAPP_GRAPH_VERSION') || 'v23.0';
  const res = await fetch(`https://graph.facebook.com/${version}/${phoneId}/messages`, {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(templatePayload({ to, template, language, params }))
  });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, wamid: body?.messages?.[0]?.id || null,
    error: body?.error ? `${body.error.code ?? res.status} ${String(body.error.message || '').slice(0, 200)}` : null };
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const expected = Deno.env.get('BILLING_JOB_TOKEN');
  if (!expected || !safeEqual(req.headers.get('Authorization') || '', `Bearer ${expected}`)) return json({ error: 'unauthorized' }, 401);

  const admin = adminClient();
  const { data: settings } = await admin.from('whatsapp_settings').select('*').maybeSingle();
  const cfg = settings as Settings | null;
  if (!cfg) return json({ error: 'whatsapp_settings vazio (migração 123)' }, 500);
  const allow = new Set((cfg.test_numbers || []).map(normalizePhone).filter(Boolean));

  // ─── Teste manual ───
  let body: { test?: { to?: string } } = {};
  try { body = await req.json(); } catch { /* corpo vazio da agenda */ }
  if (body.test) {
    const to = normalizePhone(body.test.to);
    if (!to || !allow.has(to)) return json({ error: 'número fora de whatsapp_settings.test_numbers' }, 400);
    const today = spNow().date;
    const { template, params } = buildMessage({
      stage: 'd0', templates: cfg.templates,
      payment: { due_date: today, value_cents: 12345, invoice_url: 'https://www.asaas.com/i/exemplo' },
      who: { payerFirstName: 'Teste', athleteName: 'Atleta de Exemplo' }
    });
    try { return json(await sendTemplate(to, template, cfg.templates.language, params)); }
    catch (e) { return json({ error: (e as Error).message }, 500); }
  }

  if (cfg.mode === 'off') return json({ skipped: 'off' });
  if (!withinSendingHours()) return json({ skipped: 'fora do horário' });
  const today = spNow().date;

  // ─── 1. Enfileirar ───
  let queued = 0;
  try {
    const { data: rows } = await admin.from('billing_payments')
      .select('id, athlete_id, status, billing_type, due_date, value_cents, invoice_url, kind, ' +
        'billing_subscriptions(automatic_mode, billing_customers(phone)), ' +
        'athletes(full_name, birth_date, phone, parent_name, parent_phone)')
      .eq('env', ENV).in('status', ['PENDING', 'OVERDUE']).in('kind', cfg.kinds)
      .gte('due_date', shift(today, -7)).lte('due_date', shift(today, 3))
      .not('invoice_url', 'is', null).throwOnError();

    const { data: optins } = await admin.from('whatsapp_optins').select('phone_key, status');
    const optin = new Map((optins || []).map((o: { phone_key: string; status: string }) => [o.phone_key, o.status]));

    const inserts = [];
    // deno-lint-ignore no-explicit-any
    for (const p of (rows || []) as any[]) {
      if (p.billing_subscriptions?.automatic_mode) continue;            // Pix Automático é debitado sozinho
      const stage = stageFor(p, today, cfg.stages);
      if (!stage || !p.athletes) continue;
      const who = recipient({ athlete: p.athletes, customerPhone: p.billing_subscriptions?.billing_customers?.phone, today });
      if (!who.phone) continue;
      const consent = optin.get(phoneKey(who.phone));
      if (consent === 'out') continue;
      if (cfg.mode === 'test' && !allow.has(who.phone)) continue;
      if (cfg.mode === 'live' && cfg.require_optin && consent !== 'in') continue;
      const { template, params } = buildMessage({ stage, payment: p, who, templates: cfg.templates });
      inserts.push({ payment_id: p.id, athlete_id: p.athlete_id, stage, phone: who.phone, template, params });
    }
    if (inserts.length) {
      const { data } = await admin.from('whatsapp_outbox')
        .upsert(inserts, { onConflict: 'payment_id,stage', ignoreDuplicates: true }).select('id').throwOnError();
      queued = data?.length || 0;
    }
  } catch (e) { console.error('whatsapp-send enqueue', (e as Error)?.message); }

  // ─── 2. Enviar ───
  const result = { queued, sent: 0, failed: 0, canceled: 0, retry: 0, waiting: 0 };
  // Linha presa em 'sending' (a função caiu no meio) volta para a fila; o teste do dia da etapa evita envio atrasado
  await admin.from('whatsapp_outbox').update({ status: 'queued', updated_at: new Date().toISOString() })
    .eq('status', 'sending').lt('updated_at', new Date(Date.now() - 15 * 60 * 1000).toISOString());
  const { data: pending } = await admin.from('whatsapp_outbox').select('id').eq('status', 'queued')
    .order('created_at').limit(BATCH);
  for (const { id } of pending || []) {
    const now = new Date().toISOString();
    const { data: row } = await admin.from('whatsapp_outbox')
      .update({ status: 'sending', updated_at: now }).eq('id', id).eq('status', 'queued')
      .select('id, payment_id, stage, phone, template, params, attempts, created_at').maybeSingle();
    if (!row) continue;                                                // outra execução pegou
    const cancel = async (why: string) => {
      await admin.from('whatsapp_outbox').update({ status: 'canceled', error: why, updated_at: new Date().toISOString() }).eq('id', id);
      result.canceled++;
    };
    try {
      // Relê a cobrança: valor do dia (multa e juros), link e situação
      const { data: pay } = await admin.from('billing_payments')
        .select('status, due_date, value_cents, invoice_url, quote_date, quote_state, policy_snapshot').eq('id', row.payment_id).maybeSingle();
      if (!pay || !['PENDING', 'OVERDUE'].includes(String(pay.status).toUpperCase())) { await cancel('cobrança não está mais em aberto'); continue; }
      if (spNow(new Date(row.created_at)).date !== today) { await cancel('passou o dia da etapa'); continue; }
      const { data: o } = await admin.from('whatsapp_optins').select('status').eq('phone_key', phoneKey(row.phone)).maybeSingle();
      if (o?.status === 'out') { await cancel('recusou pelo WhatsApp'); continue; }
      if (!priceReady(pay, row.stage, today)) {                        // billing-reprice ainda não recalculou hoje
        await admin.from('whatsapp_outbox').update({ status: 'queued', updated_at: new Date().toISOString() }).eq('id', id);
        result.waiting++; continue;
      }
      const msg = buildMessage({ stage: row.stage, payment: pay, templates: cfg.templates,
        who: { payerFirstName: row.params?.[0], athleteName: row.params?.[1] } });

      const r = await sendTemplate(row.phone, msg.template, cfg.templates.language, msg.params);
      const attempts = row.attempts + 1;
      if (r.ok && r.wamid) {
        await admin.from('whatsapp_outbox').update({ status: 'sent', wamid: r.wamid, attempts, template: msg.template, params: msg.params,
          sent_at: new Date().toISOString(), error: null, updated_at: new Date().toISOString() }).eq('id', id).eq('status', 'sending');
        result.sent++;
      } else {
        // 4xx (número sem WhatsApp, modelo não aprovado…) não adianta repetir; 5xx/429 tenta de novo até 3 vezes
        const again = (r.status >= 500 || r.status === 429) && attempts < MAX_ATTEMPTS;
        await admin.from('whatsapp_outbox').update({ status: again ? 'queued' : 'failed', attempts, error: r.error,
          updated_at: new Date().toISOString() }).eq('id', id);
        if (again) result.retry++; else result.failed++;
      }
    } catch (e) {
      const attempts = row.attempts + 1;
      await admin.from('whatsapp_outbox').update({ status: attempts < MAX_ATTEMPTS ? 'queued' : 'failed', attempts,
        error: String((e as Error)?.message || e).slice(0, 200), updated_at: new Date().toISOString() }).eq('id', id);
      if (attempts < MAX_ATTEMPTS) result.retry++; else result.failed++;
    }
  }
  return json(result);
});
