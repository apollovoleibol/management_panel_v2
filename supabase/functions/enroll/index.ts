// Matrícula v2 (chatbot): opções de início e conclusão com a primeira cobrança proporcional.
// Toda a regra fica em _shared/enrollment.mjs (testada). Aqui entram só CORS, banco (chave de serviço) e Asaas.
// A plataforma exige o JWT público (chave anon) nesta função; a identificação da família é o agendamento aprovado
// + o WhatsApp dele, com limite de tentativas. Nenhum dado financeiro ou de outro atleta é devolvido.
import { UserError, publicMessage } from '../_shared/billing-guard.mjs';
import { handleEnrollment } from '../_shared/enrollment.mjs';
import { validatePolicy, calculateQuote } from '../_shared/billing-rules.mjs';
import { firstOfNextMonth } from '../_shared/billing-due.mjs';
import { ORIGIN, ENV, CORS, response, adminClient } from '../_shared/billing-runtime.ts';

const BASE = Deno.env.get('ASAAS_BASE_URL') || 'https://api-sandbox.asaas.com/v3';
const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '');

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
    console.error('enroll provider error', res.status, msg.slice(0, 300));
    throw new Error(msg);
  }
  return data;
}

function makeStore(admin: any, today: string) {
  return {
    async failures({ tryoutId, ip }: any) {
      const { data } = await admin.rpc('enroll_failures', { p_tryout: tryoutId, p_ip: ip }).throwOnError();
      return { byTryout: Number(data?.by_tryout || 0), byIp: Number(data?.by_ip || 0) };
    },
    async recordAttempt({ tryoutId, ip, ok }: any) { await admin.rpc('enroll_record_attempt', { p_tryout: tryoutId, p_ip: ip, p_ok: ok }).throwOnError(); },
    async tryout(id: string) {
      const { data } = await admin.from('tryouts').select('id,status,athlete_id,team_id,whatsapp_phone,booking_consent,position').eq('id', id).maybeSingle().throwOnError();
      return data ? { ...data, guardian_phone: data.booking_consent?.guardianPhone || null } : null;
    },
    async team(id: string) {
      const { data: t } = await admin.from('teams').select('id,name,training_schedule,location_id').eq('id', id).maybeSingle().throwOnError();
      if (!t) return null;
      const [{ data: loc }, { data: plans }, { data: coaches }, { data: sched }] = await Promise.all([
        admin.from('training_locations').select('name,address').eq('id', t.location_id).maybeSingle(),
        admin.from('v2_team_payment_plans').select('available_payment_plans').eq('team_id', id).maybeSingle(),
        admin.from('team_coaches').select('coach_id').eq('team_id', id).limit(1),
        admin.from('team_season_schedules').select('season,schedule,active').eq('team_id', id)
      ]);
      // Grade por ciclo (067): ciclo sem treinos (active = false) vira lista vazia
      const grades: Record<number, unknown> = {};
      for (const r of sched || []) grades[Number(r.season)] = r.active ? r.schedule : [];
      let coach_name = null;
      if (coaches?.[0]?.coach_id) coach_name = (await admin.from('profiles').select('full_name').eq('id', coaches[0].coach_id).maybeSingle()).data?.full_name || null;
      return { ...t, location: loc, plans: plans?.available_payment_plans || [], coach_name, grades };
    },
    async seasons() {
      // Antes da migração 067 as colunas não existem: sem ciclos, a janela é "hoje" (como antes)
      const { data, error } = await admin.from('seasons').select('year,trainings_from,trainings_until');
      return error ? [] : data || [];
    },
    // Primeiro e último treino da equipe em cada ciclo (migração 106). Sem a tabela, vale a data geral do ciclo.
    async teamCycles(teamId: string) {
      const { data, error } = await admin.from('team_cycles').select('season,starts_on,ends_on').eq('team_id', teamId);
      return error ? [] : data || [];
    },
    // Planos do ciclo (Mensalidades → Planos): em quais dias cada frequência pode treinar
    async offers(teamId: string, season: number) {
      const { data, error } = await admin.from('reenroll_offers').select('freq,weekdays,day_pick,is_active').eq('team_id', teamId).eq('season', season).eq('is_active', true);
      if (error) return [];
      return (data || []).map((o: any) => ({ freq: Number(String(o.freq).match(/\d/)?.[0] || 0), weekdays: o.weekdays || [], day_pick: o.day_pick, is_active: o.is_active }));
    },
    // Vagas por dia de treino (migração 110): { capacity, free: { "6": 3, ... } }. Sem a função, não limita.
    async dayVagas(teamId: string, season: number) {
      const { data, error } = await admin.rpc('enroll_day_vagas', { p_team: teamId, p_season: season });
      if (error) { console.error('enroll_day_vagas', error.message); return null; }
      return data;
    },
    async cancellations(teamId: string, from: string, to: string) {
      const { data } = await admin.from('v2_training_cancellations').select('training_date').eq('team_id', teamId).gte('training_date', from).lte('training_date', to).throwOnError();
      return (data || []).map((r: any) => r.training_date);
    },
    async openEnrollment(tryoutId: string) {
      const { data } = await admin.from('enrollments').select('id,status,asaas_payment_id,athlete_id,start_date,first_cents,quote,form,google_email,created_at').eq('tryout_id', tryoutId)
        .in('status', ['awaiting_payment', 'paid']).maybeSingle().throwOnError();
      if (!data) return null;
      const { data: a } = await admin.from('athletes').select('full_name').eq('id', data.athlete_id).maybeSingle();
      return { ...data, athlete_name: a?.full_name || null };
    },
    // Mesmo atleta (CPF do atleta, ou CPF do responsável + nascimento) já ativo, ou com cobrança da rematrícula / matrícula do zero gerada.
    async existingAthlete({ cpf, parentCpf, birthDate }: any) {
      const only = (v: any) => String(v ?? '').replace(/\D/g, '');
      const { data } = await admin.from('athletes').select('id,is_active,cpf,parent_cpf').eq('birth_date', birthDate).throwOnError();
      const same = (data || []).filter((a: any) => (cpf && only(a.cpf) === cpf) || (parentCpf && only(a.parent_cpf) === parentCpf));
      if (same.some((a: any) => a.is_active)) return true;
      if (!same.length) return false;
      const { data: re } = await admin.from('reenrollments').select('id').in('athlete_id', same.map((a: any) => a.id)).not('asaas_payment_id', 'is', null).limit(1).throwOnError();
      return (re || []).length > 0;
    },
    async commit(athlete: any, enrollment: any) {
      const { data, error } = await admin.rpc('enroll_commit', { p_athlete: athlete, p_enrollment: enrollment });
      // Dia lotado na hora de gravar (trava da migração 110): mensagem para o atleta, não erro genérico
      if (error && error.hint === 'validation') throw new UserError(error.message);
      if (error) throw error;
      return { enrollmentId: data.enrollment_id, athleteId: data.athlete_id };
    },
    async customer(payer: any) {
      let { data: c } = await admin.from('billing_customers').select('*').eq('env', ENV).eq('cpf_cnpj', payer.doc).maybeSingle().throwOnError();
      if (c?.asaas_id) return c;
      const created = await asaas('/customers', 'POST', { name: payer.name, cpfCnpj: payer.doc, email: payer.email || undefined, mobilePhone: payer.phone || undefined, notificationDisabled: true });
      // Pagador que já existe (mesmo CPF): só liga o id do Asaas; nome, e-mail e telefone de quem já está cadastrado não são sobrescritos por uma chamada pública.
      if (c) return (await admin.from('billing_customers').update({ asaas_id: created.id }).eq('id', c.id).select().single().throwOnError()).data;
      return (await admin.from('billing_customers').insert({ env: ENV, asaas_id: created.id, name: payer.name, cpf_cnpj: payer.doc, email: payer.email || null, phone: payer.phone || null }).select().single().throwOnError()).data;
    },
    async saveProgress(tryoutId: string, page: string, index: number, total: number) {
      await admin.rpc('enroll_progress_save', { p_tryout: tryoutId, p_page: page, p_index: index, p_total: total }).throwOnError();
    },
    async setPosition(athleteId: string, position: string) { await admin.from('athletes').update({ position }).eq('id', athleteId).throwOnError(); },
    async attachPayment(id: string, paymentId: string) { await admin.from('enrollments').update({ asaas_payment_id: paymentId, updated_at: new Date().toISOString() }).eq('id', id).throwOnError(); },
    async rollback(id: string) { await admin.rpc('enroll_rollback', { p_enrollment: id }).throwOnError(); },
    // Mensalidades seguintes: assinatura "aguardando a escolha da forma de pagamento", como nas demais famílias.
    // `not_before` = primeiro dia do mês seguinte ao de entrada: a recorrência nunca cai no mês já pago pela matrícula,
    // qualquer que seja o dia em que a família escolha a forma de pagamento (migração 059).
    async subscription({ athleteId, payerDoc, baseCents, startDate, teamName, planDays }: any) {
      const { data: customer } = await admin.from('billing_customers').select('id').eq('env', ENV).eq('cpf_cnpj', payerDoc).single().throwOnError();
      const { data: rule } = await admin.from('billing_policy_versions').select('version,policy').order('version', { ascending: false }).limit(1).single().throwOnError();
      const policy = validatePolicy(rule.policy), quote = calculateQuote(baseCents, 'PIX', policy, 0);
      const dueDay = Math.min(28, Math.max(1, Number(Deno.env.get('ENROLL_DUE_DAY') || 10)));
      await admin.from('billing_subscriptions').insert({ env: ENV, athlete_id: athleteId, customer_id: customer.id, method: 'PIX', value_cents: quote.principalCents, base_cents: baseCents,
        package_name: `${teamName} - ${planDays}x por semana`, policy_version: rule.version, policy_snapshot: policy, due_day: dueDay, not_before: firstOfNextMonth(startDate), description: `Mensalidade Apollo - ${teamName}`.slice(0, 200),
        payer_check: 'match', status: 'awaiting_choice' }).throwOnError();
    },
    async audit(row: any) {
      try { await admin.from('billing_audit_log').insert({ env: ENV, action: row.action, athlete_id: row.athleteId, value_cents: row.valueCents, detail: row.detail }).throwOnError(); }
      catch (e) { console.error('enroll audit failed', (e as Error)?.message); }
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
    if (raw.length > 65536) return response(413, { error: 'Pedido grande demais.' });
    input = JSON.parse(raw);
  } catch { return response(400, { error: 'JSON inválido.' }); }
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const ip = (request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || '').split(',')[0].trim() || null;
  try {
    const admin = adminClient();
    const result = await handleEnrollment({ store: makeStore(admin, today), asaas, input: { ...input, userAgent: request.headers.get('user-agent') || '' }, today, ip });
    return response(200, result);
  } catch (e) {
    if (!(e as any)?.userFacing) console.error('enroll failed', (e as Error)?.message);
    return response(409, { error: publicMessage(e) });
  }
});
