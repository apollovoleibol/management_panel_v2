/* PRÉVIA LOCAL do módulo de Mensalidades — usada só por preview-mensalidades-huddle.html.
   Substitui o Supabase e o Asaas por dados FICTÍCIOS gerados a partir dos atletas de demonstração do core.js.
   Nada é gravado: as "gravações" ficam na memória desta aba e somem ao recarregar. */
'use strict';
(() => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const Y = Number(today.slice(0, 4)), curM = Number(today.slice(5, 7));
  const pad2 = n => String(n).padStart(2, '0');
  const uuid = (() => { let n = 0; return p => `${p}-${(++n).toString(16).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`; })();
  const addD = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
  const DB = { billing_subscriptions: [], billing_payments: [], billing_customers: [], billing_packages: [], debts: [], settings: null, plans: {} };
  const fee = (cents, type) => type === 'CREDIT_CARD' ? Math.round(cents * 0.0349) + 49 : 199;

  ATHLETES.filter(a => a.active).forEach((a, i) => {
    const plan = PLANS.find(p => p.id === a.planId), base = plan ? plan.value : 15990;
    const minor = !!a.parentName;
    const cust = { id: uuid('cus'), name: minor ? a.parentName : a.name, cpf_cnpj: '00000000000', email: '', phone: minor ? a.parentPhone : a.phone };
    DB.billing_customers.push(cust);
    if (i % 13 === 4) { // sem mensalidade: alguns com débito do Tecnofit
      if (i % 2) [9, 10].forEach(m => DB.debts.push({ id: DB.debts.length + 1, athlete_id: a.id, ref_month: `${Y}-${pad2(m)}-01`, amount_cents: base, status: 'aberto', paid_at: null }));
      return;
    }
    const join = a.since.slice(0, 7) > `${Y}-01` ? a.since.slice(0, 7) : `${Y}-01`;
    const method = i % 10 < 6 ? 'PIX' : i % 10 < 9 ? 'CREDIT_CARD' : 'PIX';
    const waiting = i % 10 === 9 && i % 3 === 0;
    const sub = { id: uuid('sub'), athlete_id: a.id, customer_id: cust.id, method, automatic_mode: null, status: waiting ? 'awaiting_choice' : 'active', value_cents: method === 'CREDIT_CARD' ? Math.round(base * 1.035) : base, base_cents: base, due_day: 10, created_at: `${join}-01T12:00:00Z` };
    DB.billing_subscriptions.push(sub);
    // Pacote de 6 meses (março a agosto) para alguns atletas
    const pkg = i % 17 === 2 && join <= `${Y}-03`;
    if (pkg) DB.billing_packages.push({ id: uuid('pkg'), athlete_id: a.id, status: 'active', method: 'PIX', start_month: `${Y}-03-01`, months: 6, total_cents: Math.round(base * 6 * 0.9), paid_at: `${Y}-03-02`,
      covered_months: [3, 4, 5, 6, 7, 8].map(m => ({ month: `${Y}-${pad2(m)}-01`, status: m < curM ? 'used' : 'covered' })) });
    if (waiting) return;
    const lateFrom = i % 9 === 0 ? curM - (1 + (i % 3)) : i % 23 === 7 ? curM - 4 : 99;
    for (let m = Number(join.slice(5, 7)); m <= Math.min(12, curM); m++) {
      if (pkg && m >= 3 && m <= 8) continue;
      const due = `${Y}-${pad2(m)}-10`, value = sub.value_cents, type = method;
      const row = { id: uuid('pay'), asaas_payment_id: `pay_demo_${i}_${m}`, subscription_id: sub.id, athlete_id: a.id, value_cents: value, net_cents: null, billing_type: type, due_date: due, reference_month: `${Y}-${pad2(m)}-01`, invoice_url: 'https://www.asaas.com/i/demonstracao', kind: 'mensalidade', base_cents: base };
      if (due >= today) row.status = 'PENDING';
      else if (m >= lateFrom) row.status = 'OVERDUE';
      else { row.status = i % 41 === 3 && m === 2 ? 'RECEIVED_IN_CASH' : 'RECEIVED'; row.paid_at = addD(due, (i + m) % 7 - 4); row.net_cents = value - fee(value, type);
        // Hora do pagamento (aviso do webhook); 1 em 11 sem hora, como os pagos antes da v3
        if (i % 11) row.paid_at_ts = `${row.paid_at}T${pad2([7, 8, 9, 10, 12, 12, 13, 18, 19, 19, 20, 21, 22, 23, 6][(i * 5 + m * 3) % 15])}:${pad2((i * 7 + m * 13) % 60)}:00-03:00`; }
      DB.billing_payments.push(row);
    }
  });
  // Cobranças avulsas
  ATHLETES.filter(a => a.active).slice(0, 60).forEach((a, i) => {
    if (i % 7) return;
    const due = addD(today, i % 2 ? -18 : 9), paid = i % 3 === 0;
    DB.billing_payments.push({ id: uuid('pay'), asaas_payment_id: `pay_demo_av_${i}`, athlete_id: a.id, value_cents: i % 2 ? 12000 : 8500, billing_type: 'UNDEFINED', due_date: due, kind: 'avulsa',
      description: i % 2 ? 'Uniforme 2027' : 'Inscrição em campeonato', status: paid ? 'RECEIVED' : due < today ? 'OVERDUE' : 'PENDING', paid_at: paid ? addD(due, -2) : null, net_cents: paid ? (i % 2 ? 12000 : 8500) - 199 : null, invoice_url: 'https://www.asaas.com/i/demonstracao' });
  });

  ['billing_subscriptions', 'billing_payments', 'billing_customers', 'billing_packages'].forEach(t => DB[t].forEach(r => { r.env = 'production'; }));
  // Linha do sandbox: não pode aparecer na página (filtro por ambiente)
  DB.billing_payments.push({ id: uuid('pay'), env: 'sandbox', asaas_payment_id: 'pay_sandbox', athlete_id: ATHLETES[0].id, value_cents: 999900, status: 'OVERDUE', due_date: `${Y}-01-10`, kind: 'avulsa', description: 'TESTE SANDBOX' });
  const policy = { enabled: true, methods: { PIX: 0, CREDIT_CARD: 3.5 }, graceDays: 0, fine: { type: 'PERCENTAGE', value: 2 }, tiers: [{ fromDay: 1, rate: 1, period: 'month' }], punctuality: 5 };
  // Diferença a cobrar (cláusula 4.3): mensalidades pagas com atraso pelo valor do plano (Pix antigo). O servidor calcula; aqui, igual.
  const lateQuote = (base, days) => { const full = Math.round(base * 1.05); return full + Math.floor(full * 0.02) + Math.round(full * 0.01 * days / 30); };
  DB.billing_payments.filter(p => p.kind === 'mensalidade' && p.status === 'RECEIVED' && p.billing_type === 'PIX' && p.reference_month >= `${Y}-08`)
    .filter((p, i, all) => all.findIndex(x => x.athlete_id === p.athlete_id) === i).slice(0, 4).forEach((p, i) => {
      const days = [12, 6, 23, 3][i]; p.paid_at = addD(p.due_date, days); p.paid_at_ts = `${p.paid_at}T19:4${i}:00-03:00`; p.value_cents = p.base_cents; p.policy_snapshot = structuredClone(policy);
      p.shortfall_expected_cents = lateQuote(p.base_cents, days); p.shortfall_cents = p.shortfall_expected_cents - p.value_cents;
      if (i === 3) Object.assign(p, { shortfall_resolved_at: `${today}T10:00:00-03:00`, shortfall_note: 'Dispensada: responsável avisou do problema no banco' });
    });
  const offersFor = season => TEAMS.filter(t => t.active !== false).flatMap(t => plansOfTeam(t.id).map(p => {
    const s0 = (t.schedule || [])[0], days = (t.schedule || []).map(s => s.day).slice(0, p.days);
    return { key: `${t.id}-${p.days}x-${season}`, team_id: t.id, label: t.name, freq: `${p.days}x por semana`, days: MensCore.daysText(days), time_label: s0 ? `${s0.start}–${s0.end}` : '', fee_cents: p.value, is_active: true, location: nucleusOf(t.n)?.venue || '', athletes: athletesOnPlan(p.id).filter(a => a.teamId === t.id).length,
      // 2027 = ciclo em rematrícula: opções já escolhidas na rematrícula ficam travadas (como o servidor faz)
      reenroll_season: season === 2027, enroll_season: season === 2027, locked: season === 2027 && p.days > 1 };
  }));

  const result = data => Promise.resolve({ data, error: null });
  function query(table) {
    let rows = table === 'athletes' ? null : (DB[table] || []).slice(), single = false;
    const q = {
      select() { return q; }, order() { return q; }, limit() { return q; }, in() { return q; }, gte() { return q; }, lte() { return q; }, lt() { return q; }, not() { return q; }, or() { return q; },
      eq(col, v) { if (rows) rows = rows.filter(r => r[col] === v); else single = v; return q; },
      maybeSingle() { if (table === 'athletes') return result({ cpf: '000.000.000-00', email: 'exemplo@exemplo.com', parent_cpf: '000.000.000-00', parent_email: 'responsavel@exemplo.com', full_name: '', phone: '', parent_name: '', parent_phone: '' }); return result(rows[0] || null); },
      single() { return q.maybeSingle(); },
      then(ok, ko) { return result(rows || []).then(ok, ko); },
    };
    return q;
  }
  const client = {
    from: query,
    auth: { getSession: () => result({ session: null }), getUser: () => result({ user: null }), onAuthStateChange() { }, signOut: () => result(null) },
    rpc(name, args = {}) {
      if (name === 'billing_admin_debts') return result(DB.debts);
      if (name === 'billing_settings_get') return result(DB.settings);
      if (name === 'billing_settings_save') { DB.settings = structuredClone(args.p_settings); return result(DB.settings); }
      if (name === 'billing_plans_list') { DB.plans[args.p_season] ||= offersFor(args.p_season); return result(DB.plans[args.p_season]); }
      if (name === 'billing_plans_save') {
        const keep = (DB.plans[args.p_season] ||= offersFor(args.p_season)).filter(o => o.team_id !== args.p_team), t = teamOf(args.p_team);
        const saved = args.p_plans.map(p => ({ key: p.key || `${args.p_team}-${p.freq}x-${args.p_season}-${Math.random().toString(16).slice(2, 6)}`, team_id: args.p_team, label: t.name, freq: `${p.freq}x por semana`, days: p.days, time_label: p.time_label, fee_cents: p.fee_cents, is_active: p.is_active, location: nucleusOf(t.n)?.venue || '', athletes: 0 }));
        DB.plans[args.p_season] = [...keep, ...saved]; return result(saved);
      }
      if (name === 'billing_plans_sync') return result({ season: 2027, teams: TEAMS.length, athletes: 0 });
      // Mensalidade gerada pela rematrícula (075): algumas geradas, aguardando, uma com erro, uma incerta e não confirmadas
      if (name === 'billing_reenroll_billing_list') {
        DB.reenroll ||= ATHLETES.filter(a => a.active).slice(0, 26).map((a, i) => ({ id: `re-${i}`, athlete_id: a.id, athlete: a.name, team: teamOf(a.teamId)?.name || '', freq: `${1 + (i % 3)}x por semana`,
          fee_cents: [10990, 15990, 18990][i % 3], confirmed: i < 18, billing_status: i < 12 ? 'criada' : i === 12 ? 'erro' : i === 13 ? 'incerto' : null,
          billing_error: i === 12 ? 'CPF de quem paga ausente ou inválido no cadastro.' : i === 13 ? 'Mensalidade criada no Asaas, mas Asaas: 500' : null }));
        return result(DB.reenroll);
      }
      if (name === 'billing_reenroll_billing_set') { const r = DB.reenroll.find(x => x.id === args.p_reenrollment); Object.assign(r, args.p_action === 'retry' ? { billing_status: null, billing_error: null } : { billing_status: 'manual', billing_error: args.p_note }); return result({ ok: true }); }
      if (name === 'billing_shortfall_waive') { const p = DB.billing_payments.find(x => x.id === args.p_payment); Object.assign(p, { shortfall_resolved_at: new Date().toISOString(), shortfall_note: `Dispensada: ${args.p_reason}` }); return result(null); }
      if (name === 'billing_get_policy') return result({ version: 7, policy: structuredClone(policy), workerReady: true });
      if (name === 'billing_policy_history') return result([{ version: 7, created_at: `${today}T12:00:00-03:00`, policy: structuredClone(policy) }]);
      return Promise.resolve({ data: null, error: { message: 'Prévia local: ação sem servidor.' } });
    },
    functions: { async invoke(name, { body }) {
      await new Promise(r => setTimeout(r, 350));
      const pay = DB.billing_payments.find(p => p.id === body.paymentId);
      if (body.action === 'pix') {
        if (!pay) return { data: null, error: { message: 'Cobrança não encontrada.', context: new Response(JSON.stringify({ error: 'Cobrança não encontrada.' })) } };
        const late = Math.max(0, Math.round((Date.parse(today) - Date.parse(pay.due_date)) / 864e5));
        const total = pay.base_cents ? pay.value_cents + Math.round(pay.value_cents * 0.02) + Math.round(pay.value_cents * 0.01 * late / 30) : pay.value_cents;
        return { data: { payload: `00020101021226820014br.gov.bcb.pix2560pix.asaas.com/qr/cobv/DEMONSTRACAO-${pay.asaas_payment_id}5204000053039865406${(total / 100).toFixed(2)}5802BR5914APOLLO VOLEI6009SAO PAULO62070503***6304DEMO`, valueCents: total }, error: null };
      }
      if (body.action === 'debt_pix') {
        // Como em produção: só existe Pix se ele já foi gerado no formulário de rematrícula (aqui, um em cada três)
        if (ATHLETES.findIndex(a => a.id === body.athleteId) % 3) return { data: null, error: { message: 'sem Pix', context: new Response(JSON.stringify({ error: 'O Pix do débito ainda não foi gerado: a mensagem leva o link da rematrícula.' })) } };
        const cents = DB.debts.filter(d => d.athlete_id === body.athleteId && d.status === 'aberto').reduce((n, d) => n + d.amount_cents, 0);
        return { data: { payload: `00020101021226820014br.gov.bcb.pix2560pix.asaas.com/qr/cobv/DEMONSTRACAO-DEBITO5204000053039865406${(cents / 100).toFixed(2)}5802BR6304DEMO`, valueCents: cents }, error: null };
      }
      if (body.action === 'charge') {
        const row = { id: uuid('pay'), env: 'production', asaas_payment_id: `pay_demo_new_${Date.now()}`, athlete_id: body.athleteId, value_cents: body.valueCents, billing_type: body.method, due_date: body.dueDate, kind: 'avulsa', description: body.description, reference_month: body.referenceMonth, status: 'PENDING', invoice_url: 'https://www.asaas.com/i/demonstracao' };
        DB.billing_payments.push(row);
        if (body.shortfallOf) Object.assign(DB.billing_payments.find(x => x.id === body.shortfallOf), { shortfall_payment_id: row.id, shortfall_resolved_at: new Date().toISOString(), shortfall_note: 'Cobrada à parte' });
        return { data: { ok: true, id: row.id, invoiceUrl: row.invoice_url }, error: null };
      }
      if (body.action === 'charge_cancel') { if (pay) pay.status = 'DELETED'; return { data: { ok: true }, error: null }; }
      return { data: null, error: { message: 'Prévia local: esta ação não grava nada.', context: new Response(JSON.stringify({ error: 'Prévia local: esta ação não grava nada.' })) } };
    } },
  };
  window.supabase = { createClient: () => client };
  // Sem login e sem banco: o painel abre direto com os dados de demonstração do core.js
  window.apolloRequireArea = async () => ({ ok: true });
  window.liveLoadPanel = async () => { };
  window.financeDbInit = async () => { FIN_DB.ready = true; };
  window.financeManualRefresh = async () => { };
  window.apolloCheckSession = async () => true;
  if (!USERS.some(u => u.id === S.userId)) USERS.push({ id: S.userId, name: 'Administração (prévia)', email: 'previa@exemplo.com', role: 'Administrador', perms: ROLE_PRESETS.Administrador, active: true });
  if (!location.hash) history.replaceState(null, '', '#billing');
})();
