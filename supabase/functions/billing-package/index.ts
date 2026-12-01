// Pacotes de mensalidade adiantada: cotação, compra e saída (família) e aprovação de saída (equipe).
// Toda a regra fica em _shared/billing-packages.mjs; aqui só entram autenticação, CORS e o Asaas.
// Família: sessão válida + atleta vinculado (RPC com o token dela). Equipe: página billing com edição + segundo fator em produção.
// finish_due: tarefa agendada, autenticada pelo segredo BILLING_JOB_TOKEN no cabeçalho x-job-token.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handlePackage } from '../_shared/billing-packages.mjs';
import { UserError, publicMessage, safeEqual, hasSecondFactor, mfaRequired } from '../_shared/billing-guard.mjs';

const origin = 'https://apollovoleibol.github.io';
const cors = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-job-token', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...cors } });
const BASE = Deno.env.get('ASAAS_BASE_URL') || 'https://api-sandbox.asaas.com/v3';
const ENV = BASE.includes('sandbox') ? 'sandbox' : 'production';

async function asaas(path: string, method = 'GET', body?: unknown) {
  const key = Deno.env.get('ASAAS_API_KEY');
  if (!key) throw new Error('Chave do Asaas não configurada.');
  const res = await fetch(BASE + path, { method, signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/json', 'User-Agent': 'Apollo-Huddle', access_token: key },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (res.status === 404) return null;
  if (!res.ok) {
    const msg = data?.errors?.map((e: any) => e.description).join(' ') || `Asaas respondeu ${res.status}`;
    if (res.status === 400 && data?.errors?.length) throw new UserError(msg);
    console.error('billing-package provider error', res.status, msg.slice(0, 300));
    throw new Error(msg);
  }
  return data;
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return json(405, { error: 'Método não permitido.' });
  if (request.headers.get('Origin') !== origin && !request.headers.get('x-job-token')) return json(403, { error: 'Origem não permitida.' });
  let input: any;
  try { input = await request.json(); } catch { return json(400, { error: 'JSON inválido.' }); }
  const url = Deno.env.get('SUPABASE_URL')!;
  const secret = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const admin = createClient(url, secret!, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    if (input.action === 'finish_due') {
      const jobOk = safeEqual(request.headers.get('x-job-token') || '', Deno.env.get('BILLING_JOB_TOKEN') || '');
      return json(200, await handlePackage({ admin, asaas, env: ENV, input, userId: null, jobOk }));
    }
    const token = request.headers.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) return json(401, { error: 'Entre novamente para continuar.' });
    const publishable = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') || '{}').default || Deno.env.get('SUPABASE_ANON_KEY');
    const caller = createClient(url, publishable!, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false, autoRefreshToken: false } });
    const { data: u } = await caller.auth.getUser(token);
    if (!u?.user) return json(401, { error: 'Sessão inválida. Entre novamente.' });
    const guardEnv = { BILLING_REQUIRE_MFA: Deno.env.get('BILLING_REQUIRE_MFA') };
    const result = await handlePackage({ admin, asaas, env: ENV, input, userId: u.user.id,
      canUseAthlete: async (id: string) => (await caller.rpc('billing_portal_can_use_athlete', { p_athlete_id: id })).data === true,
      isStaff: async () => (await caller.rpc('v2_my_access')).data?.pages?.billing?.edit === true,
      mfaOk: !mfaRequired(guardEnv, ENV) || hasSecondFactor(token) });
    return json(200, result);
  } catch (e) {
    if (!(e as any)?.userFacing) console.error('billing-package failed', (e as Error)?.message);
    return json((e as any)?.code === 'MFA_REQUIRED' ? 403 : 409, { error: publicMessage(e), ...((e as any)?.code ? { code: (e as any).code } : {}) });
  }
});
