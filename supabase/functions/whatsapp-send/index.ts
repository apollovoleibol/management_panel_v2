// whatsapp-send — lembretes de mensalidade e alertas de atraso pelo WhatsApp (app "Arko", API oficial da Meta).
//
// Chamada pelo pg_cron a cada 10 minutos (migração 123), com o token BILLING_JOB_TOKEN (o mesmo do billing-reprice).
// Não faz nada com whatsapp_settings.mode = 'off' (começa assim) nem fora do horário de envio (padrão 08h–20h, São Paulo).
// Tudo se configura no Huddle → Finanças → Mensageria.
//   1. Enfileira: cada cobrança em aberto do ambiente atual ganha no máximo uma mensagem por etapa (3 dias antes,
//      no dia, 1 e 7 dias depois do vencimento efetivo: fim de semana e feriado passam para o dia útil seguinte). Modo 'test': só para os números de whatsapp_settings.test_numbers.
//      Modo 'live': só para quem aceitou (whatsapp_optins ou contrato 2027 aceito, com contract_optin), salvo require_optin = false.
//      Quem recusou nunca recebe.
//   2. Envia: reserva cada linha antes de enviar (duas execuções nunca mandam a mesma) e relê a cobrança;
//      se já foi paga ou cancelada, a linha é cancelada sem envio. A mensagem é montada na hora, com o valor do dia;
//      alerta de atraso espera o billing-reprice recalcular a cobrança hoje (multa, juros e perda do desconto).
// Teste manual (ignora horário e modo; só para número em test_numbers):
//   POST { "test": { "to": "5541999999999" } } com o mesmo token → manda o modelo de lembrete com dados de exemplo.
//   supabase functions deploy whatsapp-send --no-verify-jwt --project-ref hrakdydodcmllwnkmrkg

import { adminClient, ENV } from '../_shared/billing-runtime.ts';
import { safeEqual } from '../_shared/billing-guard.mjs';
import {
  normalizePhone, phoneKey, recipient, spNow, withinSendingHours, plan, buildMessage, templatePayload, priceReady,
  campaignRuns, campaignAllowed, campaignParams, prevMonth, effectiveDue, contractConsentKeys, consentOf
} from '../_shared/whatsapp.mjs';

const BATCH = 20;
const MAX_ATTEMPTS = 3;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const shift = (ymd: string, days: number) => {
  const d = new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10);
};

type Settings = { mode: 'off' | 'test' | 'live'; test_numbers: string[]; require_optin: boolean; contract_optin?: boolean; stages: string[];
  kinds: string[]; send_hour_from?: number; send_hour_to?: number; templates: { reminder: string; overdue: string; language?: string } };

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

// ─── Configuração única: número, app, webhook e modelos ───
// POST { "setup": { "waba": "...", "app": "...", "status": true, "register_pin": "123456", "subscribe": true,
//                   "webhook": true, "templates": ["apollo_lembrete_mensalidade", ...] | "all", "list_templates": true } }
type SetupRequest = { waba?: string; app?: string; status?: boolean; register_pin?: string; subscribe?: boolean;
  webhook?: boolean; templates?: string[] | 'all'; list_templates?: boolean; get?: string; debug_token?: boolean;
  request_code?: 'SMS' | 'VOICE'; verify_code?: string };

const SIGN = 'Administração | Apollo Voleibol';
const OPTOUT = 'Responda SAIR para não receber estes avisos.';
const TEMPLATES: Record<string, { category: 'UTILITY' | 'MARKETING'; body: string; example: string[]; footer?: string }> = {
  apollo_lembrete_mensalidade: { category: 'UTILITY', footer: OPTOUT,
    body: `Olá, {{1}}! A mensalidade de {{2}} vence em {{3}}. O valor é {{4}}. Para pagar com Pix ou boleto, acesse {{5}} e, se já pagou, desconsidere esta mensagem. ${SIGN}`,
    example: ['Carla', 'Ana Souza', '10/02', 'R$ 250,00', 'https://www.asaas.com/i/exemplo'] },
  apollo_mensalidade_atraso: { category: 'UTILITY', footer: OPTOUT,
    body: `Olá, {{1}}. A mensalidade de {{2}} venceu em {{3}} e ainda está em aberto. O valor atualizado é {{4}}. Para pagar com Pix ou boleto, acesse {{5}} e, se já pagou, desconsidere esta mensagem. ${SIGN}`,
    example: ['Carla', 'Ana Souza', '10/02', 'R$ 262,50', 'https://www.asaas.com/i/exemplo'] },
  apollo_uniformes_abertos: { category: 'MARKETING',
    body: `Olá, {{1}}! A Apollo abriu os pedidos de {{2}}, que vão até {{3}}. Para escolher os itens e os tamanhos, acesse {{4}} e, se tiver dúvidas, fale com a secretaria. ${SIGN}`,
    example: ['Carla', 'uniformes 2027', '20/02', 'https://exemplo.com/uniformes'] },
  apollo_uniformes_fechando: { category: 'UTILITY',
    body: `Olá, {{1}}. Último aviso: os pedidos de {{2}} fecham em {{3}}. Se ainda quiser pedir, acesse {{4}} e conclua o pedido até lá. ${SIGN}`,
    example: ['Carla', 'uniformes 2027', '20/02', 'https://exemplo.com/uniformes'] },
  apollo_fechamento_horas: { category: 'UTILITY',
    body: `Olá, {{1}}! Estamos fechando as horas de treino de {{2}} para o pagamento. Confira as chamadas e os treinos no Manager App até {{3}}, quando a folha do mês é fechada. ${SIGN}`,
    example: ['Paulo', 'janeiro', '05/02'] },
  apollo_resumo_mensal: { category: 'UTILITY',
    body: 'Resumo de {{1}} da Apollo. Financeiro: recebido {{2}}; em atraso {{3}}, de {{4}} atleta(s); a receber neste mês {{5}}. Equipes: {{6}} atletas ativos em {{7}} equipes, com {{8}} entrada(s) e {{9}} saída(s). Folha dos técnicos: {{10}}. Detalhes no Huddle.',
    example: ['janeiro', 'R$ 40.000,00', 'R$ 2.500,00', '10', 'R$ 38.000,00', '170', '12', '8', '3', 'R$ 9.000,00'] }
};

// deno-lint-ignore no-explicit-any
async function graph(method: string, path: string, token: string, body?: unknown): Promise<any> {
  const version = Deno.env.get('WHATSAPP_GRAPH_VERSION') || 'v23.0';
  const res = await fetch(`https://graph.facebook.com/${version}/${path}`, {
    method, headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const out = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, ...(res.ok ? { data: out } : { error: `${out?.error?.code ?? res.status} ${String(out?.error?.message || '').slice(0, 300)}` }) };
}

// deno-lint-ignore no-explicit-any
async function runSetup(req: SetupRequest): Promise<Record<string, any>> {
  const token = Deno.env.get('WHATSAPP_TOKEN'), phoneId = Deno.env.get('WHATSAPP_PHONE_NUMBER_ID');
  if (!token || !phoneId) throw new Error('WHATSAPP_TOKEN ou WHATSAPP_PHONE_NUMBER_ID não configurado');
  // deno-lint-ignore no-explicit-any
  const out: Record<string, any> = {};
  if (req.status) out.status = await graph('GET', `${phoneId}?fields=display_phone_number,verified_name,status,quality_rating,platform_type,code_verification_status,name_status`, token);
  // Nova verificação do número (erro 133006): pede o código por SMS ou ligação e confirma antes do registro
  if (req.request_code) {
    if (!['SMS', 'VOICE'].includes(req.request_code)) throw new Error('request_code deve ser SMS ou VOICE');
    out.request_code = await graph('POST', `${phoneId}/request_code`, token, { code_method: req.request_code, language: 'pt_BR' });
  }
  if (req.verify_code) {
    if (!/^\d{6}$/.test(req.verify_code)) throw new Error('verify_code precisa ter 6 dígitos');
    out.verify_code = await graph('POST', `${phoneId}/verify_code`, token, { code: req.verify_code });
  }
  if (req.register_pin) {
    if (!/^\d{6}$/.test(req.register_pin)) throw new Error('register_pin precisa ter 6 dígitos');
    out.register = await graph('POST', `${phoneId}/register`, token, { messaging_product: 'whatsapp', pin: req.register_pin });
  }
  if (req.subscribe) {
    if (!req.waba) throw new Error('waba obrigatório');
    out.subscribe = await graph('POST', `${req.waba}/subscribed_apps`, token, {});
    out.subscribed_apps = await graph('GET', `${req.waba}/subscribed_apps`, token);
  }
  if (req.webhook) {
    const secret = Deno.env.get('WHATSAPP_APP_SECRET'), verify = Deno.env.get('WHATSAPP_VERIFY_TOKEN');
    if (!req.app || !secret || !verify) throw new Error('app, WHATSAPP_APP_SECRET e WHATSAPP_VERIFY_TOKEN são obrigatórios');
    const version = Deno.env.get('WHATSAPP_GRAPH_VERSION') || 'v23.0';
    const res = await fetch(`https://graph.facebook.com/${version}/${req.app}/subscriptions`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ object: 'whatsapp_business_account', fields: 'messages',
        callback_url: 'https://hrakdydodcmllwnkmrkg.supabase.co/functions/v1/whatsapp-webhook', verify_token: verify,
        access_token: `${req.app}|${secret}` })
    });
    const o = await res.json().catch(() => ({}));
    out.webhook = { ok: res.ok, status: res.status, ...(res.ok ? { data: o } : { error: `${o?.error?.code ?? res.status} ${String(o?.error?.message || '').slice(0, 300)}` }) };
  }
  if (req.templates) {
    if (!req.waba) throw new Error('waba obrigatório');
    const names = req.templates === 'all' ? Object.keys(TEMPLATES) : req.templates;
    out.templates = {};
    for (const name of names) {
      const t = TEMPLATES[name];
      if (!t) { out.templates[name] = { error: 'modelo desconhecido' }; continue; }
      const components = [{ type: 'BODY', text: t.body, example: { body_text: [t.example] } }];
      if (t.footer) components.push({ type: 'FOOTER', text: t.footer } as never);
      out.templates[name] = await graph('POST', `${req.waba}/message_templates`, token,
        { name, language: 'pt_BR', category: t.category, components });
    }
  }
  if (req.debug_token) { // mostra escopos e ativos do token, sem devolver o token
    const secret = Deno.env.get('WHATSAPP_APP_SECRET');
    if (!req.app || !secret) throw new Error('app e WHATSAPP_APP_SECRET são obrigatórios');
    const r = await fetch(`https://graph.facebook.com/debug_token?input_token=${encodeURIComponent(token)}&access_token=${encodeURIComponent(`${req.app}|${secret}`)}`);
    const o = await r.json().catch(() => ({}));
    out.debug_token = { status: r.status, data: o?.data ? { app_id: o.data.app_id, type: o.data.type, is_valid: o.data.is_valid, expires_at: o.data.expires_at,
      scopes: o.data.scopes, granular_scopes: o.data.granular_scopes } : o };
  }
  if (req.get) out.get = await graph('GET', req.get.replace(/^\/+/, ''), token); // consulta somente leitura
  if (req.list_templates) {
    if (!req.waba) throw new Error('waba obrigatório');
    out.list_templates = await graph('GET', `${req.waba}/message_templates?fields=name,status,category,language&limit=100`, token);
  }
  return out;
}

// ─── Disparos da administração (Mensageria → Disparos) ───
const PAID = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'];
const first = (s: string) => String(s || '').trim().split(/\s+/)[0]?.replace(/^./, c => c.toUpperCase()) || '';
// deno-lint-ignore no-explicit-any
async function digestData(admin: any, today: string) {
  const ref = prevMonth(today), start = `${ref}-01`, end = `${today.slice(0, 7)}-01`, monthEnd = shift(`${today.slice(0, 7)}-28`, 4).slice(0, 7) + '-01';
  const [paid, open, ath, teams, coaches, payouts] = await Promise.all([
    admin.from('billing_payments').select('value_cents').eq('env', ENV).in('status', PAID).gte('paid_at', start).lt('paid_at', end),
    admin.from('billing_payments').select('athlete_id, value_cents, due_date, policy_snapshot').eq('env', ENV).in('status', ['PENDING', 'OVERDUE']).lt('due_date', monthEnd),
    admin.from('athletes').select('is_active, joined_at, left_at'),
    admin.from('teams').select('id').eq('is_active', true),
    admin.from('profiles').select('id').eq('role', 'coach').eq('is_active', true),
    admin.from('v2_coach_payouts').select('coach_id').eq('month', start)
  ]);
  // Consulta com erro não pode virar "R$ 0,00" no resumo: sem os números, o resumo não sai
  const bad = [paid, open, ath, teams, coaches, payouts].find(r => r.error);
  if (bad) throw new Error(`resumo mensal: ${bad.error.message}`);
  const sum = (l: { value_cents: number }[]) => l.reduce((n, x) => n + (Number(x.value_cents) || 0), 0);
  // deno-lint-ignore no-explicit-any
  const opens = (open.data || []) as any[], late = opens.filter(p => effectiveDue(p) < today);
  const inMonth = (d: string | null) => !!d && d >= start && d < end;
  // deno-lint-ignore no-explicit-any
  const A = (ath.data || []) as any[];
  const nCoach = coaches.data?.length || 0, nPaid = payouts.data?.length || 0;
  return {
    received: sum(paid.data || []), overdue: sum(late), overdueAthletes: new Set(late.map(p => p.athlete_id)).size,
    toReceive: sum(opens.filter(p => effectiveDue(p) >= today)), athletes: A.filter(a => a.is_active).length, teams: teams.data?.length || 0,
    joined: A.filter(a => inMonth(String(a.joined_at || '').slice(0, 10))).length, left: A.filter(a => inMonth(String(a.left_at || '').slice(0, 10))).length,
    payroll: nCoach ? `${nPaid} de ${nCoach} técnicos pagos` : 'sem técnicos ativos'
  };
}
// Aceites: whatsapp_optins (vence sempre) + contrato 2027 aceito, quando contract_optin está ligado (whatsapp.mjs → consentOf).
// Se a leitura dos contratos falhar, segue só com os aceites registrados: na dúvida, envia para menos gente.
// deno-lint-ignore no-explicit-any
async function loadConsent(admin: any, cfg: Settings, today: string) {
  const { data: optins } = await admin.from('whatsapp_optins').select('phone_key, status').throwOnError();
  const optinMap = new Map((optins || []).map((o: { phone_key: string; status: string }) => [o.phone_key, o.status]));
  let contract = new Set<string>();
  if (cfg.contract_optin !== false) {
    try {
      const [re, en] = await Promise.all([
        admin.from('reenrollments').select('athlete_id, status, contract_version, contract_data').not('contract_version', 'is', null).throwOnError(),
        admin.from('enrollments').select('athlete_id, status, contract_version, accepted_at').not('accepted_at', 'is', null).throwOnError()
      ]);
      const ids = [...new Set([...(re.data || []), ...(en.data || [])].map((x: { athlete_id: string }) => x.athlete_id).filter(Boolean))];
      const athletes = [];
      for (let i = 0; i < ids.length; i += 200) {
        const { data } = await admin.from('athletes').select('id, full_name, birth_date, phone, parent_name, parent_phone').in('id', ids.slice(i, i + 200)).throwOnError();
        athletes.push(...(data || []));
      }
      contract = contractConsentKeys({ reenrollments: re.data || [], enrollments: en.data || [], athletes, today });
    } catch (e) { console.error('whatsapp-send contratos', (e as Error)?.message); }
  }
  return (phone: string) => consentOf(phoneKey(phone), { optins: optinMap, contract, settings: cfg })?.status;
}
// deno-lint-ignore no-explicit-any
async function enqueueCampaigns(admin: any, cfg: Settings, today: string, hour: number, consent: (phone: string) => string | undefined) {
  const { data: camps } = await admin.from('whatsapp_campaigns').select('*');
  const { data: periods } = await admin.from('uniform_periods').select('id, title, status, opened_at, closes_on, team_ids');
  let queued = 0;
  for (const c of camps || []) {
    const runs = campaignRuns(c, { today, hour, periods: periods || [] });
    if (!runs.length) continue;
    try {
      for (const run of runs) {
        // Quem recebe
        let people: { name: string; phone: string; staff: boolean }[] = [];
        if (c.kind === 'coach_hours' || c.kind === 'admin_digest') {
          const ids = c.kind === 'admin_digest'
            ? ((await admin.from('v2_staff').select('user_id').eq('role', 'admin').eq('is_active', true)).data || []).map((x: { user_id: string }) => x.user_id) : null;
          let q = admin.from('profiles').select('id, full_name, phone').eq('is_active', true);
          q = ids ? q.in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']) : q.eq('role', 'coach');
          people = ((await q).data || []).map((p: { full_name: string; phone: string }) => ({ name: p.full_name, phone: normalizePhone(p.phone), staff: true }));
          if (c.kind === 'admin_digest') people.push(...(c.numbers || []).map((n: string) => ({ name: '', phone: normalizePhone(n), staff: true })));
        } else {
          const teamIds: string[] = run.period?.team_ids || [];
          let q = admin.from('athletes').select('id, team_id, full_name, birth_date, phone, parent_name, parent_phone').eq('is_active', true);
          if (teamIds.length) q = q.in('team_id', teamIds);
          const { data: subs } = await admin.from('billing_subscriptions').select('athlete_id, billing_customers(phone)').eq('env', ENV).eq('status', 'active');
          const cust = new Map((subs || []).map((s: { athlete_id: string; billing_customers: { phone: string } }) => [s.athlete_id, s.billing_customers?.phone]));
          // Último aviso: quem já fez o pedido neste período não recebe
          const done = new Set<string>();
          if (c.kind === 'uniform_closing' && run.period?.id) {
            const { data: ord } = await admin.from('uniform_orders').select('athlete_id').eq('period_id', run.period.id).neq('status', 'cancelado').throwOnError();
            for (const o of ord || []) done.add(o.athlete_id);
          }
          people = ((await q).data || []).filter((a: { id: string }) => !done.has(a.id)).map((a: { id: string; full_name: string }) => {
            const w = recipient({ athlete: a, customerPhone: cust.get(a.id), today });
            return { name: w.payerName, phone: w.phone, staff: false };
          });
        }
        const seen = new Set<string>(), digest = c.kind === 'admin_digest' ? await digestData(admin, today) : null;
        const rows = [];
        for (const p of people) {
          if (!p.phone || seen.has(p.phone)) continue;
          seen.add(p.phone);
          if (campaignAllowed({ phone: p.phone, consent: consent(p.phone), settings: cfg, staff: p.staff })) continue;
          rows.push({ campaign: c.kind, run_key: run.key, recipient_name: p.name || null, phone: p.phone, template: c.template,
            params: campaignParams(c.kind, { firstName: first(p.name) }, { today, period: run.period, digest, lead_days: c.lead_days }) });
        }
        if (rows.length) {
          const { data } = await admin.from('whatsapp_outbox').upsert(rows, { onConflict: 'campaign,run_key,phone', ignoreDuplicates: true }).select('id').throwOnError();
          queued += data?.length || 0;
        }
        // "Disparar agora" atendido: limpa o pedido (só se ninguém pediu de novo no meio)
        if (run.manual) await admin.from('whatsapp_campaigns').update({ run_requested_at: null }).eq('kind', c.kind).eq('run_requested_at', c.run_requested_at);
      }
    } catch (e) { console.error('whatsapp-send campaign', c.kind, (e as Error)?.message); }
  }
  return queued;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const expected = Deno.env.get('BILLING_JOB_TOKEN');
  if (!expected || !safeEqual(req.headers.get('Authorization') || '', `Bearer ${expected}`)) return json({ error: 'unauthorized' }, 401);

  // ─── Configuração única da conta (usa os segredos do Supabase; nada sai na resposta além de status) ───
  let setupBody: { setup?: SetupRequest } = {};
  try { setupBody = await req.clone().json(); } catch { /* corpo vazio da agenda */ }
  if (setupBody.setup) {
    try { return json(await runSetup(setupBody.setup)); }
    catch (e) { return json({ error: (e as Error).message }, 500); }
  }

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
  if (!withinSendingHours(new Date(), cfg.send_hour_from ?? 8, cfg.send_hour_to ?? 20)) return json({ skipped: 'fora do horário' });
  const today = spNow().date;

  // ─── 1. Enfileirar ───
  let queued = 0, consent: ((phone: string) => string | undefined) | null = null;
  try { consent = await loadConsent(admin, cfg, today); } catch (e) { console.error('whatsapp-send aceites', (e as Error)?.message); }
  if (consent) try {
    // Janela larga: no Carnaval o vencimento efetivo (primeiro dia útil) pode cair dias depois do vencimento
    const { data: rows } = await admin.from('billing_payments')
      .select('id, athlete_id, status, billing_type, due_date, value_cents, invoice_url, kind, policy_snapshot, ' +
        'billing_subscriptions(automatic_mode, billing_customers(phone)), ' +
        'athletes(full_name, birth_date, phone, parent_name, parent_phone)')
      .eq('env', ENV).in('status', ['PENDING', 'OVERDUE']).in('kind', cfg.kinds)
      .gte('due_date', shift(today, -14)).lte('due_date', shift(today, 3)).throwOnError();


    const inserts = [];
    // deno-lint-ignore no-explicit-any
    for (const p of (rows || []) as any[]) {
      if (!p.athletes) continue;
      const who = recipient({ athlete: p.athletes, customerPhone: p.billing_subscriptions?.billing_customers?.phone, today });
      // Mesma regra que o Huddle mostra em Finanças → Mensageria (whatsapp.mjs → plan)
      const r = plan({ payment: { ...p, automatic: !!p.billing_subscriptions?.automatic_mode }, who, settings: cfg,
        consent: consent(who.phone), today });
      if (!r.ok || !r.stage) continue;
      const { template, params } = buildMessage({ stage: r.stage, payment: p, who, templates: cfg.templates });
      inserts.push({ payment_id: p.id, athlete_id: p.athlete_id, stage: r.stage, phone: who.phone, template, params });
    }
    if (inserts.length) {
      const { data } = await admin.from('whatsapp_outbox')
        .upsert(inserts, { onConflict: 'payment_id,stage', ignoreDuplicates: true }).select('id').throwOnError();
      queued = data?.length || 0;
    }
  } catch (e) { console.error('whatsapp-send enqueue', (e as Error)?.message); }
  if (consent) queued += await enqueueCampaigns(admin, cfg, today, spNow().hour, consent);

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
      .select('id, payment_id, campaign, stage, phone, template, params, attempts, created_at').maybeSingle();
    if (!row) continue;                                                // outra execução pegou
    const cancel = async (why: string) => {
      await admin.from('whatsapp_outbox').update({ status: 'canceled', error: why, updated_at: new Date().toISOString() }).eq('id', id);
      result.canceled++;
    };
    try {
      // Cobrança: só no dia da etapa. Disparo da administração pedido no fim do horário: termina na manhã seguinte
      const made = spNow(new Date(row.created_at)).date;
      if (row.payment_id ? made !== today : made < shift(today, -1)) { await cancel(row.payment_id ? 'passou o dia da etapa' : 'disparo antigo'); continue; }
      const { data: o } = await admin.from('whatsapp_optins').select('status').eq('phone_key', phoneKey(row.phone)).maybeSingle();
      if (o?.status === 'out') { await cancel('recusou pelo WhatsApp'); continue; }
      let msg = { template: row.template, params: row.params as string[] };          // disparo da administração: pronto na fila
      if (row.payment_id) {
        // Relê a cobrança: valor do dia (multa e juros), link e situação
        const { data: pay } = await admin.from('billing_payments')
          .select('status, due_date, value_cents, invoice_url, quote_date, quote_state, policy_snapshot').eq('id', row.payment_id).maybeSingle();
        if (!pay || !['PENDING', 'OVERDUE'].includes(String(pay.status).toUpperCase())) { await cancel('cobrança não está mais em aberto'); continue; }
        if (!priceReady(pay, row.stage, today)) {                      // billing-reprice ainda não recalculou hoje
          await admin.from('whatsapp_outbox').update({ status: 'queued', updated_at: new Date().toISOString() }).eq('id', id);
          result.waiting++; continue;
        }
        msg = buildMessage({ stage: row.stage, payment: pay, templates: cfg.templates,
          who: { payerFirstName: row.params?.[0], athleteName: row.params?.[1] } });
      }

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
