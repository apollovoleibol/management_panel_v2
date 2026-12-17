// Peneira Apollo 2027 (migração 128): página pública peneira.html. Inscrição, Pix do Asaas (R$ 12) e e-mail de confirmação.
// Toda a regra fica em _shared/peneira.mjs (testada). A plataforma exige o JWT público (chave anon) nesta função; quem se inscreve
// é identificado pela inscrição (id + token). A ação "resend" (Huddle) exige a sessão de quem pode editar Atletas.
import { UserError, publicMessage } from '../_shared/billing-guard.mjs';
import { handlePeneira, sendConfirmation } from '../_shared/peneira.mjs';
import { peneiraStore, peneiraMail } from '../_shared/peneira-store.ts';
import { ORIGIN, ENV, CORS, response, adminClient, callerClient } from '../_shared/billing-runtime.ts';

const BASE = Deno.env.get('ASAAS_BASE_URL') || 'https://api-sandbox.asaas.com/v3';

async function asaas(path: string, method = 'GET', body?: unknown) {
  const key = Deno.env.get('ASAAS_API_KEY');
  if (!key) throw new Error('Chave do Asaas não configurada.');
  const res = await fetch(BASE + path, { method, signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/json', 'User-Agent': 'Apollo-Huddle', access_token: key },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  // deno-lint-ignore no-explicit-any
  let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (!res.ok) {
    // deno-lint-ignore no-explicit-any
    const msg = data?.errors?.map((e: any) => e.description).join(' ') || `Asaas respondeu ${res.status}`;
    if (res.status === 400 && data?.errors?.length) throw new UserError(msg);
    console.error('peneira provider error', res.status, msg.slice(0, 300));
    throw new Error(msg);
  }
  return data;
}

const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2, '0')).join('');
const hash = async (t: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))), b => b.toString(16).padStart(2, '0')).join('');

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return response(405, { error: 'Método não permitido.' });
  if (request.headers.get('Origin') !== ORIGIN) return response(403, { error: 'Origem não permitida.' });
  // deno-lint-ignore no-explicit-any
  let input: any;
  try {
    const raw = await request.text();
    if (raw.length > 8192) return response(413, { error: 'Pedido grande demais.' });
    input = JSON.parse(raw);
  } catch { return response(400, { error: 'JSON inválido.' }); }
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const admin = adminClient();
  const store = peneiraStore(admin, ENV, asaas);
  try {
    if (input?.action === 'resend') {
      const caller = await callerClient(request);
      const { data: can } = await caller.rpc('peneira_can_edit');
      if (!can) throw new UserError('Sem permissão para reenviar o e-mail.');
      const row = await store.byId(String(input.id || ''));
      if (!row || row.status !== 'paga') throw new UserError('Só inscrições pagas recebem a confirmação.');
      const done = await sendConfirmation({ store, mail: peneiraMail, row, force: true });
      if (done?.email_error) throw new UserError(`O e-mail não saiu: ${done.email_error}`);
      return response(200, { ok: true, email_sent_at: done?.email_sent_at || null, email_error: done?.email_error || null });
    }
    return response(200, await handlePeneira({ store, asaas, mail: peneiraMail, input, today, newToken, hash }));
  } catch (e) {
    if (!(e as { userFacing?: boolean })?.userFacing) console.error('peneira failed', (e as Error)?.message);
    return response(409, { error: publicMessage(e) });
  }
});
