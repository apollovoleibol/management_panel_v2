// Validação de saque do Asaas via webhook. O Huddle nunca origina saques nem transferências:
// toda solicitação que chega aqui é recusada e registrada. Se a chave da API vazar, ela não
// consegue tirar dinheiro da conta. Saques legítimos são feitos pelo painel do Asaas.
// Autenticado pelo cabeçalho asaas-access-token = ASAAS_WITHDRAW_TOKEN.
import { createClient } from 'npm:@supabase/supabase-js@2';
import {safeEqual} from '../_shared/billing-guard.mjs';

const BASE = Deno.env.get('ASAAS_BASE_URL') || 'https://api-sandbox.asaas.com/v3';
const ENV = BASE.includes('sandbox') ? 'sandbox' : 'production';
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405);
  const expected = Deno.env.get('ASAAS_WITHDRAW_TOKEN') || '';
  if (!safeEqual(request.headers.get('asaas-access-token') || '', expected)) return reply({ error: 'Unauthorized' }, 401);
  // deno-lint-ignore no-explicit-any
  let evt: any = {};
  try { evt = await request.json(); } catch { /* recusa mesmo sem corpo legível */ }
  try {
    const secret = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, secret!, { auth: { persistSession: false, autoRefreshToken: false } });
    const cents = Math.round(Number(evt?.transfer?.value ?? evt?.value ?? 0) * 100);
    await admin.from('billing_audit_log').insert({ env: ENV, action: 'withdraw_refused', value_cents: Number.isSafeInteger(cents) && cents > 0 && cents <= 2147483647 ? cents : null,
      detail: { type: String(evt?.type ?? '').slice(0, 40), id: String(evt?.transfer?.id ?? evt?.id ?? '').slice(0, 60) } }).throwOnError();
  } catch (e) { console.error('billing-withdraw-guard audit failed', (e as Error)?.message); }
  return reply({ status: 'REFUSED', refuseReason: 'Saques não são originados pelo Huddle. Faça pelo painel do Asaas.' });
});
