// whatsapp-webhook — recebe da Meta (app "Arko") os status das mensagens enviadas e as mensagens recebidas.
//
// GET: confirmação do endereço ao salvar o webhook na Meta (hub.verify_token = WHATSAPP_VERIFY_TOKEN; devolve hub.challenge).
// POST: só aceita corpo assinado com a chave secreta do app (WHATSAPP_APP_SECRET, cabeçalho X-Hub-Signature-256).
//   · status (enviada, entregue, lida, falhou) atualizam whatsapp_outbox sem nunca voltar de estado;
//   · mensagens recebidas ficam em whatsapp_inbound; "SAIR" grava a recusa em whatsapp_optins, "VOLTAR" desfaz.
// Sem resposta automática nesta versão. Responde 200 rápido: a Meta reenvia o que não recebe 200.
// Sem JWT (a Meta não manda token do Supabase); a segurança é a assinatura:
//   supabase functions deploy whatsapp-webhook --no-verify-jwt --project-ref hrakdydodcmllwnkmrkg

import { createClient } from 'npm:@supabase/supabase-js@2';
import { validSignature, parseWebhook, mergeStatus, optinIntent, phoneKey, normalizePhone } from '../_shared/whatsapp.mjs';
import { safeEqual } from '../_shared/billing-guard.mjs';

const text = (body: string, status = 200) => new Response(body, { status, headers: { 'Content-Type': 'text/plain' } });

function adminClient() {
  const key = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  return createClient(Deno.env.get('SUPABASE_URL')!, key!, { auth: { persistSession: false, autoRefreshToken: false } });
}

Deno.serve(async (req) => {
  const url = new URL(req.url);

  if (req.method === 'GET') {
    const expected = Deno.env.get('WHATSAPP_VERIFY_TOKEN') || '';
    const ok = url.searchParams.get('hub.mode') === 'subscribe' && safeEqual(url.searchParams.get('hub.verify_token') || '', expected);
    return ok ? text(url.searchParams.get('hub.challenge') || '') : text('forbidden', 403);
  }
  if (req.method !== 'POST') return text('method not allowed', 405);

  const raw = await req.text();
  if (!await validSignature(raw, req.headers.get('X-Hub-Signature-256'), Deno.env.get('WHATSAPP_APP_SECRET'))) {
    return text('invalid signature', 401);
  }
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return text('ok'); }

  const { statuses, messages } = parseWebhook(body);
  const admin = adminClient();

  for (const s of statuses) {
    try {
      const { data: row } = await admin.from('whatsapp_outbox').select('id, status').eq('wamid', s.wamid).maybeSingle();
      if (!row) continue;
      const next = mergeStatus(row.status, s.status);
      if (next === row.status) continue;
      const patch: Record<string, unknown> = { status: next, updated_at: new Date().toISOString() };
      if (next === 'delivered') patch.delivered_at = s.at;
      if (next === 'read') patch.read_at = s.at;
      if (next === 'failed') patch.error = s.error;
      // Só grava se ninguém mudou o status no meio do caminho
      await admin.from('whatsapp_outbox').update(patch).eq('id', row.id).eq('status', row.status);
    } catch (e) { console.error('whatsapp-webhook status', s.wamid, (e as Error)?.message); }
  }

  for (const m of messages) {
    try {
      await admin.from('whatsapp_inbound').upsert({
        wamid: m.wamid, phone: m.phone, name: m.name, type: m.type, body: m.body, raw: m.raw
      }, { onConflict: 'wamid', ignoreDuplicates: true });
      const intent = optinIntent(m.body);
      const key = phoneKey(m.phone);
      if (intent && key) {
        await admin.from('whatsapp_optins').upsert({
          phone_key: key, phone: normalizePhone(m.phone) || m.phone, status: intent, source: 'whatsapp', updated_at: new Date().toISOString()
        });
        if (intent === 'out') {
          // Cancela o que ainda está na fila para esse número
          const { data: queued } = await admin.from('whatsapp_outbox').select('id, phone').eq('status', 'queued');
          const ids = (queued || []).filter((q: { phone: string }) => phoneKey(q.phone) === key).map((q: { id: string }) => q.id);
          if (ids.length) await admin.from('whatsapp_outbox').update({ status: 'canceled', error: 'recusou pelo WhatsApp', updated_at: new Date().toISOString() })
            .in('id', ids).eq('status', 'queued');
        }
      }
    } catch (e) { console.error('whatsapp-webhook message', m.wamid, (e as Error)?.message); }
  }

  return text('ok');
});
