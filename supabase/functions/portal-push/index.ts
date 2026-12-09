// portal-push — envia ao celular um aviso do app Atleta Apollo (Web Push).
//
// Chamada pelo gatilho do banco a cada linha nova em v2_portal_notifications (migração 096). Envia para todos os aparelhos
// inscritos da conta (v2_portal_push_subscriptions) e remove inscrições expiradas. Mesma chave VAPID do Manager App
// (segredos VAPID_PRIVATE_KEY / VAPID_PUBLIC_KEY do projeto).
//
// Sem JWT: só envia aviso recém-criado (até 5 min) e ainda não enviado (pushed_at), então repetir a chamada não tem efeito.
//   supabase functions deploy portal-push --no-verify-jwt --project-ref hrakdydodcmllwnkmrkg

import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const DEFAULT_VAPID_PUBLIC_KEY = 'BDwUaa6dtPeX5i5bgRj1a0f-y59NokFwP5xGTCrdq5rZzF9a1r0Oq3507I5Qkuoqu8VFq7P2F-Ky1dSKfDfJztY';
const APP = 'https://apollovoleibol.github.io/area-do-atleta/';
const MAX_AGE_MS = 5 * 60 * 1000;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// O toque abre o app do atleta: só caminhos do próprio app
function target(url: string, id: string) {
  const u = new URL(/^\.?\/?(\?|$)/.test(url || '') ? (url || './') : './', APP);
  u.searchParams.set('origem', 'push'); u.searchParams.set('aviso', id);
  return u.href;
}

Deno.serve(async (req) => {
  let id = '';
  try { id = String((await req.json()).id || ''); } catch { return json({ error: 'invalid body' }, 400); }
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: 'invalid id' }, 400);

  const privateKey = Deno.env.get('VAPID_PRIVATE_KEY');
  if (!privateKey) return json({ error: 'VAPID_PRIVATE_KEY not configured' }, 500);
  webpush.setVapidDetails(Deno.env.get('VAPID_SUBJECT') || 'mailto:apollovoleibol@gmail.com',
    Deno.env.get('VAPID_PUBLIC_KEY') || DEFAULT_VAPID_PUBLIC_KEY, privateKey);
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false, autoRefreshToken: false } });

  // Marca como enviado antes de enviar: só uma execução segue adiante
  const { data: n } = await admin.from('v2_portal_notifications')
    .update({ pushed_at: new Date().toISOString() })
    .eq('id', id).is('pushed_at', null)
    .gte('created_at', new Date(Date.now() - MAX_AGE_MS).toISOString())
    .select('id, user_id, kind, title, body, url')
    .maybeSingle();
  if (!n) return json({ skipped: true });

  const { data: subs } = await admin.from('v2_portal_push_subscriptions').select('id, subscription').eq('user_id', n.user_id);
  if (!subs?.length) return json({ delivered: 0, reason: 'no subscriptions' });

  const payload = JSON.stringify({ title: n.title, body: n.body || '', url: target(n.url, n.id), tag: n.id });
  let delivered = 0;
  const failures: string[] = [];
  for (const s of subs) {
    try {
      await webpush.sendNotification(s.subscription, payload, { TTL: 86400, urgency: 'high' });
      delivered++;
    } catch (e) {
      const code = (e as { statusCode?: number })?.statusCode;
      failures.push(`${code ?? '?'} ${String((e as { body?: string })?.body || (e as Error)?.message || '').slice(0, 160)}`);
      if (code === 404 || code === 410) await admin.from('v2_portal_push_subscriptions').delete().eq('id', s.id);
    }
  }
  return json({ delivered, devices: subs.length, failures });
});
