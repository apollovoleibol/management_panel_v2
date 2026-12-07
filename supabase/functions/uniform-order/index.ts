// Pedido de uniformes (migração 079): criar, pagar de novo e cancelar.
// Toda a regra fica em _shared/uniform-orders.mjs; aqui só entram autenticação, CORS e o Asaas.
// Atleta ou responsável: sessão válida + atleta vinculado (RPC billing_portal_can_use_athlete com o token da sessão).
// Equipe (só cancelar pedido não pago): página Mensalidades com edição (v2_my_access).
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleUniform } from '../_shared/uniform-orders.mjs';
import { mergePayment } from '../_shared/billing-webhook-merge.mjs';
import { publicMessage } from '../_shared/billing-guard.mjs';

const origin = 'https://apollovoleibol.github.io';
const cors = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...cors } });
const BASE = Deno.env.get('ASAAS_BASE_URL') || 'https://api-sandbox.asaas.com/v3';
const ENV = BASE.includes('sandbox') ? 'sandbox' : 'production';

async function asaas(path: string, method = 'GET', body?: unknown) {
  const key = Deno.env.get('ASAAS_API_KEY');
  if (!key) throw new Error('Chave do Asaas não configurada.');
  const res = await fetch(BASE + path, { method, signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/json', 'User-Agent': 'Apollo-Huddle', access_token: key },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  // deno-lint-ignore no-explicit-any
  let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (res.status === 404) return null;
  if (!res.ok) {
    // deno-lint-ignore no-explicit-any
    const msg = data?.errors?.map((e: any) => e.description).join(' ') || `Asaas respondeu ${res.status}`;
    if (res.status === 400 && data?.errors?.length) { const e = new Error(msg); (e as any).userFacing = true; throw e; }
    console.error('uniform-order provider error', res.status, msg.slice(0, 300));
    throw new Error(msg);
  }
  return data;
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return json(405, { error: 'Método não permitido.' });
  if (request.headers.get('Origin') !== origin) return json(403, { error: 'Origem não permitida.' });
  // deno-lint-ignore no-explicit-any
  let input: any;
  try { input = await request.json(); } catch { return json(400, { error: 'JSON inválido.' }); }
  const url = Deno.env.get('SUPABASE_URL')!;
  const secret = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const admin = createClient(url, secret!, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    const token = request.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) return json(401, { error: 'Entre novamente para continuar.' });
    const publishable = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') || '{}').default || Deno.env.get('SUPABASE_ANON_KEY');
    const caller = createClient(url, publishable!, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false } });
    const { data: u } = await caller.auth.getUser(token);
    if (!u?.user) return json(401, { error: 'Sessão inválida. Entre novamente.' });
    const result = await handleUniform({ admin, asaas, env: ENV, input, userId: u.user.id,
      canUseAthlete: async (id: string) => (await caller.rpc('billing_portal_can_use_athlete', { p_athlete_id: id })).data === true,
      isStaff: async () => (await caller.rpc('v2_my_access')).data?.pages?.billing?.edit === true,
      // Mesma gravação do webhook (mergePayment) e depois o tipo e a descrição, para Mensalidades mostrar a cobrança como avulsa
      // deno-lint-ignore no-explicit-any
      savePayment: async (row: any, extra: any) => {
        await mergePayment(admin, row, {});
        await admin.from('billing_payments').update(extra).eq('asaas_payment_id', row.asaas_payment_id).eq('env', row.env).throwOnError();
      } });
    return json(200, result);
  } catch (e) {
    if (!(e as any)?.userFacing) console.error('uniform-order failed', (e as Error)?.message);
    return json((e as any)?.userFacing ? 409 : 502, { error: publicMessage(e) });
  }
});
