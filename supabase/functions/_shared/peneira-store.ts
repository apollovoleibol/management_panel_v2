// Banco e e-mail da peneira (migração 128), usados pela função peneira e pelo aviso do Asaas (billing-webhook).
// A regra fica em peneira.mjs (testada); aqui só as consultas com a chave de serviço e o envio pelo Apps Script.
const COLS = 'id,code,created_at,token_hash,respondent,guardian_name,athlete_name,birth_date,phone,cpf,email,team_id,team_name,category,gender,level,grp,position,status,asaas_payment_id,value_cents,paid_at,email_sent_at,email_claimed_at,email_error';

// deno-lint-ignore no-explicit-any
export function peneiraStore(admin: any, env: string, asaas?: (path: string, method?: string, body?: unknown) => Promise<any>) {
  return {
    async days() { return (await admin.from('peneira_days').select('*').order('event_date').throwOnError()).data || []; },
    async teams() {
      const [{ data: teams }, { data: places }] = await Promise.all([
        admin.from('teams').select('id,name,category,gender,age_min,age_max,is_active,location_id,training_schedule').eq('is_active', true).throwOnError(),
        admin.from('training_locations').select('id,name').throwOnError()
      ]);
      // deno-lint-ignore no-explicit-any
      const where = new Map((places || []).map((l: any) => [l.id, l.name]));
      // deno-lint-ignore no-explicit-any
      return (teams || []).map((t: any) => ({ ...t, location: where.get(t.location_id) || null }));
    },
    async taken(grp: string, since: string) {
      const { count } = await admin.from('peneira_inscricoes').select('id', { count: 'exact', head: true }).eq('grp', grp)
        .or(`status.eq.paga,and(status.eq.pendente,created_at.gte.${since})`).throwOnError();
      return count || 0;
    },
    async findDup(cpf: string, birth: string, name: string) {
      const { data } = await admin.from('peneira_inscricoes').select(COLS).eq('cpf', cpf).eq('birth_date', birth).ilike('athlete_name', name.replace(/[%_\\]/g, '\\$&')).neq('status', 'cancelada').limit(1).throwOnError();
      return data?.[0] || null;
    },
    async byId(id: string) { return (await admin.from('peneira_inscricoes').select(COLS).eq('id', id).maybeSingle().throwOnError()).data; },
    async insert(row: unknown) { return (await admin.from('peneira_inscricoes').insert(row).select(COLS).single().throwOnError()).data; },
    async update(id: string, cols: Record<string, unknown>) {
      return (await admin.from('peneira_inscricoes').update({ ...cols, updated_at: new Date().toISOString() }).eq('id', id).select(COLS).single().throwOnError()).data;
    },
    async attach(id: string, paymentId: string) {
      return (await admin.from('peneira_inscricoes').update({ asaas_payment_id: paymentId, updated_at: new Date().toISOString() }).eq('id', id).eq('status', 'pendente').select(COLS).single().throwOnError()).data;
    },
    // Só a cobrança ligada à inscrição a confirma; repetir o aviso não muda nada (devolve a linha já paga)
    async markPaid(paymentId: string, cents: number) {
      const now = new Date().toISOString();
      const { data } = await admin.from('peneira_inscricoes').update({ status: 'paga', paid_at: now, value_cents: cents, updated_at: now })
        .eq('asaas_payment_id', paymentId).eq('status', 'pendente').select(COLS).maybeSingle().throwOnError();
      if (data) return data;
      return (await admin.from('peneira_inscricoes').select(COLS).eq('asaas_payment_id', paymentId).maybeSingle().throwOnError()).data;
    },
    // Reserva o envio: duas conferências ao mesmo tempo (aviso do Asaas e a tela) não mandam dois e-mails.
    // Uma reserva de mais de 10 minutos sem resultado é considerada perdida.
    async claimEmail(id: string, force = false) {
      const now = new Date(), stale = new Date(now.getTime() - 10 * 60000).toISOString();
      let q = admin.from('peneira_inscricoes').update({ email_claimed_at: now.toISOString() }).eq('id', id).eq('status', 'paga')
        .or(`email_claimed_at.is.null,email_claimed_at.lt.${stale}`);
      if (!force) q = q.is('email_sent_at', null);
      const { data } = await q.select('id').maybeSingle().throwOnError();
      return !!data;
    },
    async emailDone(id: string, error: string | null) {
      // A reserva acaba nos dois casos: um reenvio pedido logo depois (Huddle) não fica preso nela
      const cols = error ? { email_error: error, email_claimed_at: null } : { email_sent_at: new Date().toISOString(), email_error: null, email_claimed_at: null };
      return (await admin.from('peneira_inscricoes').update(cols).eq('id', id).select(COLS).single().throwOnError()).data;
    },
    async customer(payer: { name: string; doc: string; email: string; phone: string }) {
      if (!asaas) throw new Error('Asaas indisponível.');
      const { data: c } = await admin.from('billing_customers').select('*').eq('env', env).eq('cpf_cnpj', payer.doc).maybeSingle().throwOnError();
      if (c?.asaas_id) return c;
      const created = await asaas('/customers', 'POST', { name: payer.name, cpfCnpj: payer.doc, email: payer.email || undefined, mobilePhone: payer.phone || undefined, notificationDisabled: true });
      // Pagador que já existe (mesmo CPF): só liga o id do Asaas; os dados de quem já está cadastrado não são sobrescritos por uma chamada pública
      if (c) return (await admin.from('billing_customers').update({ asaas_id: created.id }).eq('id', c.id).select().single().throwOnError()).data;
      return (await admin.from('billing_customers').insert({ env, asaas_id: created.id, name: payer.name, cpf_cnpj: payer.doc, email: payer.email || null, phone: payer.phone || null }).select().single().throwOnError()).data;
    }
  };
}

// E-mail pela conta apollovoleibol@gmail.com: Apps Script "Apollo Peneira" (supabase/apps-script/peneira-email.gs), protegido por segredo
export async function peneiraMail(msg: { to: string; subject: string; html: string; text: string }) {
  const url = Deno.env.get('PENEIRA_MAIL_URL'), secret = Deno.env.get('PENEIRA_MAIL_SECRET');
  if (!url || !secret) throw new Error('E-mail da peneira não configurado (PENEIRA_MAIL_URL / PENEIRA_MAIL_SECRET).');
  const res = await fetch(url, { method: 'POST', redirect: 'follow', signal: AbortSignal.timeout(20000), headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ secret, to: msg.to, subject: msg.subject, html: msg.html, text: msg.text, name: 'Apollo Voleibol' }) });
  const body = await res.text();
  let data: any = null; try { data = JSON.parse(body); } catch { /* resposta não-JSON */ }
  if (!res.ok || !data?.success) throw new Error(data?.error || `Apps Script respondeu ${res.status}`);
}
