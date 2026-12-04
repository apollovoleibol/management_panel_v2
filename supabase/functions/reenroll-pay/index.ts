// Rematrícula 2027: taxa paga por Pix do Asaas. Toda a regra fica em _shared/reenroll-pay.mjs (testada).
// Aqui entram só CORS, banco (chave de serviço) e Asaas. A plataforma exige o JWT público (chave anon) nesta função;
// a identificação da família é a sessão da rematrícula (token), conferida no banco.
import { UserError, publicMessage } from '../_shared/billing-guard.mjs';
import { handleReenrollPay } from '../_shared/reenroll-pay.mjs';
import { handleReenrollDebt } from '../_shared/reenroll-debt.mjs';
import { ORIGIN, ENV, CORS, response, adminClient } from '../_shared/billing-runtime.ts';

const BASE = Deno.env.get('ASAAS_BASE_URL') || 'https://api-sandbox.asaas.com/v3';

async function asaas(path: string, method = 'GET', body?: unknown) {
  const key = Deno.env.get('ASAAS_API_KEY');
  if (!key) throw new Error('Chave do Asaas não configurada.');
  const res = await fetch(BASE + path, { method, signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/json', 'User-Agent': 'Apollo-Huddle', access_token: key },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data: any = null; try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (!res.ok) {
    const msg = data?.errors?.map((e: any) => e.description).join(' ') || `Asaas respondeu ${res.status}`;
    if (res.status === 400 && data?.errors?.length) throw new UserError(msg);
    console.error('reenroll-pay provider error', res.status, msg.slice(0, 300));
    throw new Error(msg);
  }
  return data;
}

function makeStore(admin: any) {
  return {
    async context(token: string, athleteId: string) {
      const { data, error } = await admin.rpc('reenroll_pay_context', { p_token: token, p_athlete: athleteId });
      if (error) throw new UserError(error.message || 'Sua sessão expirou. Identifique-se novamente para continuar.');
      return data;
    },
    async customer(payer: any) {
      let { data: c } = await admin.from('billing_customers').select('*').eq('env', ENV).eq('cpf_cnpj', payer.doc).maybeSingle().throwOnError();
      if (c?.asaas_id) return c;
      const created = await asaas('/customers', 'POST', { name: payer.name, cpfCnpj: payer.doc, email: payer.email || undefined, mobilePhone: payer.phone || undefined, notificationDisabled: true });
      // Pagador que já existe (mesmo CPF): só liga o id do Asaas; dados de quem já está cadastrado não são sobrescritos por uma chamada pública.
      if (c) return (await admin.from('billing_customers').update({ asaas_id: created.id }).eq('id', c.id).select().single().throwOnError()).data;
      return (await admin.from('billing_customers').insert({ env: ENV, asaas_id: created.id, name: payer.name, cpf_cnpj: payer.doc, email: payer.email || null, phone: payer.phone || null }).select().single().throwOnError()).data;
    },
    async debtContext(token: string, athleteId: string) {
      const { data, error } = await admin.rpc('reenroll_debt_context', { p_token: token, p_athlete: athleteId });
      if (error) throw new UserError(error.message || 'Sua sessão expirou. Identifique-se novamente para continuar.');
      return data;
    },
    async debtAttach(athleteId: string, paymentId: string, method: string, base: number, charged: number) {
      await admin.rpc('reenroll_debt_attach', { p_athlete: athleteId, p_payment_id: paymentId, p_method: method, p_base: base, p_charged: charged }).throwOnError();
    },
    async debtCancel(athleteId: string, paymentId: string) { await admin.rpc('reenroll_debt_cancel', { p_athlete: athleteId, p_payment_id: paymentId }).throwOnError(); },
    async debtPaid(athleteId: string, paymentId: string, cents: number) {
      const { data } = await admin.rpc('reenroll_debt_paid', { p_athlete: athleteId, p_payment_id: paymentId, p_value_cents: cents }).throwOnError();
      return data;
    },
    async attach(athleteId: string, paymentId: string) { await admin.rpc('reenroll_pay_attach', { p_athlete: athleteId, p_payment_id: paymentId }).throwOnError(); },
    async markPaid(athleteId: string, paymentId: string, cents: number) {
      const { data } = await admin.rpc('reenroll_pay_paid', { p_athlete: athleteId, p_payment_id: paymentId, p_value_cents: cents }).throwOnError();
      return data;
    }
  };
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return response(405, { error: 'Método não permitido.' });
  if (request.headers.get('Origin') !== ORIGIN) return response(403, { error: 'Origem não permitida.' });
  let input: any;
  try {
    const raw = await request.text();
    if (raw.length > 8192) return response(413, { error: 'Pedido grande demais.' });
    input = JSON.parse(raw);
  } catch { return response(400, { error: 'JSON inválido.' }); }
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  try {
    const handler = String(input?.action || '').startsWith('debt_') ? handleReenrollDebt : handleReenrollPay;
    const result = await handler({ store: makeStore(adminClient()), asaas, input, today });
    return response(200, result);
  } catch (e) {
    if (!(e as any)?.userFacing) console.error('reenroll-pay failed', (e as Error)?.message);
    return response(409, { error: publicMessage(e), ...((e as any)?.needsCpf ? { needs_cpf: true } : {}) });
  }
});
