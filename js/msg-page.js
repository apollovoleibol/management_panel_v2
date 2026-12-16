/* Finanças · Mensageria — lembretes e alertas de cobrança pelo WhatsApp (Arko, API oficial da Meta).
   Abas: Disparos (situação de cada atleta/responsável no mês) · Conferência (o que as Mensalidades e a mensageria
   precisam acertar entre si) · Aceites · Respostas · Configurações.
   Uma regra só: js/whatsapp.mjs é cópia idêntica de supabase/functions/_shared/whatsapp.mjs (o servidor que envia).
   Atletas, responsáveis, telefones e cobranças vêm do mesmo modelo das Mensalidades (mens-page.js → mensModel). */
'use strict';

const MSG = { loaded: false, loading: false, error: '', missing: false, engine: null, settings: null, outbox: [], optins: new Map(), inbound: [],
  camps: [], periods: [], admins: [], ordered: new Set(), signers: [], signersError: false, campDraft: {},
  draft: null, tab: 'status', month: '', q: '', f: '', oq: '' };
const MSG_TABS = [['status', 'Cobranças', 'money'], ['camps', 'Disparos', 'whatsapp'], ['check', 'Conferência', 'check'], ['consent', 'Aceites', 'users'], ['inbox', 'Respostas', 'chat'], ['settings', 'Configurações', 'settings']];
const MSG_DEFAULT = { mode: 'off', test_numbers: [], require_optin: true, contract_optin: true, stages: ['d-3', 'd0', 'd+1', 'd+7'], kinds: ['mensalidade'],
  send_hour_from: 8, send_hour_to: 20, templates: { reminder: 'apollo_lembrete_mensalidade', overdue: 'apollo_mensalidade_atraso', language: 'pt_BR' } };
const MSG_KINDS = [['mensalidade', 'Mensalidade'], ['matricula', 'Matrícula (1ª mensalidade)'], ['pacote', 'Pacote'], ['rematricula', 'Rematrícula'], ['avulsa', 'Cobrança avulsa']];
const MSG_MODES = [['off', 'Desligado', 'Nada é enfileirado nem enviado. A página mostra o que o Arko faria.'],
  ['test', 'Teste', 'Só os números de teste recebem, com cobranças reais desses números.'],
  ['live', 'Ligado', 'Envia para os responsáveis com aceite (registrado ou pelo contrato 2027).']];
const MSG_OUT = { queued: ['Na fila', 'clock', ''], sending: ['Enviando', 'clock', ''], sent: ['Enviada', 'check', 'st-ok'], delivered: ['Entregue', 'check', 'st-ok'],
  read: ['Lida', 'check', 'st-ok'], failed: ['Falhou', 'alert', 'st-bad'], canceled: ['Cancelada', 'x', ''] };
const msgSettings = () => ({ ...MSG_DEFAULT, ...(MSG.settings || {}), templates: { ...MSG_DEFAULT.templates, ...(MSG.settings?.templates || {}) } });
const msgMonth = () => MSG.month || mensToday().slice(0, 7);
const msgDay = ymd => ymd ? `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}` : '—';
const msgWeekday = ymd => ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'][new Date(`${ymd}T12:00:00Z`).getUTCDay()];
const msgWhen = iso => iso ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(',', ' às') : '';

/* ─── Carga ─── */
async function msgLoad(force = false) {
  if (MSG.loading || (MSG.loaded && !force)) return;
  MSG.loading = true; MSG.error = '';
  if (typeof mensLoad === 'function') mensLoad(force);
  if (typeof mensPolicyLoad === 'function') mensPolicyLoad();
  try {
    MSG.engine ||= await import('./whatsapp.mjs?v=3');
    const db = financeDbClient(), month = msgMonth();
    const from = new Date(Date.parse(`${month}-01T12:00:00Z`) - 20 * 864e5).toISOString();
    const soft = q => q.then(r => r, e => ({ data: null, error: e }));
    const [s, o, p, i, c, up, st, sg] = await Promise.all([
      db.from('whatsapp_settings').select('*').maybeSingle(),
      db.from('whatsapp_outbox').select('id,payment_id,athlete_id,stage,phone,status,error,created_at,sent_at,delivered_at,read_at').gte('created_at', from).order('created_at').limit(5000),
      db.from('whatsapp_optins').select('*'),
      db.from('whatsapp_inbound').select('id,phone,name,type,body,received_at').gte('received_at', new Date(Date.now() - 45 * 864e5).toISOString()).order('received_at', { ascending: false }).limit(300),
      db.from('whatsapp_campaigns').select('*'),
      soft(db.from('uniform_periods').select('id,title,status,opened_at,closes_on,team_ids').order('created_at', { ascending: false }).limit(20)),
      soft(db.from('v2_staff').select('user_id,role,is_active').eq('role', 'admin').eq('is_active', true)),
      soft(db.rpc('whatsapp_contract_signers'))
    ]);
    const err = s.error || o.error || p.error || i.error;
    // Antes da migração 123 as tabelas não existem: a página funciona com o padrão e explica
    MSG.missing = !!err && /does not exist|relation .* not exist|42P01|schema cache/i.test(`${err.code} ${err.message}`);
    if (err && !MSG.missing) throw err;
    MSG.settings = MSG.missing ? null : s.data; MSG.outbox = MSG.missing ? [] : o.data || []; MSG.inbound = MSG.missing ? [] : i.data || [];
    MSG.optins = new Map((MSG.missing ? [] : p.data || []).map(x => [x.phone_key, x]));
    MSG.camps = MSG.missing || c.error ? [] : c.data || []; MSG.periods = up.data || [];
    MSG.signers = sg.data || []; MSG.signersError = !MSG.missing && !!sg.error;
    const adminIds = new Set((st.data || []).map(x => x.user_id));
    const openP = MSG.periods.find(x => x.status === 'aberto');
    MSG.ordered = new Set(openP ? ((await soft(db.from('uniform_orders').select('athlete_id').eq('period_id', openP.id).neq('status', 'cancelado'))).data || []).map(x => x.athlete_id) : []);
    if (adminIds.size) { const pr = await soft(db.from('profiles').select('id,full_name,phone').in('id', [...adminIds])); MSG.admins = pr.data || []; }
    MSG.loaded = true; MSG.loadedMonth = month;
  } catch (e) { MSG.error = e.message || 'Não foi possível carregar a mensageria.'; }
  MSG.loading = false;
  if (S.page === 'messaging' || (S.page === 'billing' && $('#dlg')?.open)) render();
}

/* ─── Modelo: cada cobrança do mês com a decisão do Arko ─── */
function msgModel() {
  const E = MSG.engine, m = mensModel(), month = msgMonth(), cfg = msgSettings(), today = m.today, base = { m, cfg };
  const outBy = new Map(MSG.outbox.map(o => [`${o.payment_id}|${o.stage}`, o]));
  const items = [];
  for (const r of m.rows) {
    const phone = E.normalizePhone(r.phone);
    const consent = msgConsentOf(base, phone);
    const who = { phone, rawPhone: r.phone || '', payerFirstName: String(r.payer || '').split(' ')[0], payerName: r.payer, athleteName: r.a.name, minor: r.minor };
    for (const ch of r.charges) {
      if (ch.source === 'tecnofit' || MC.monthKey(ch) !== month) continue;
      const payment = { ...ch, automatic: !!r.sub?.automatic_mode };
      const p = E.plan({ payment, who, settings: cfg, consent: consent?.status, today });
      const eff = E.effectiveDue(ch);
      const stages = E.scheduleOf(ch, E.STAGES).map(s => {
        const o = outBy.get(`${ch.id}|${s.stage}`), on = cfg.stages.includes(s.stage);
        const state = o ? o.status : !on ? 'off' : !p.ok ? (s.date < today ? 'none' : 'blocked') : s.date < today ? 'missed' : s.date === today ? 'today' : 'planned';
        return { ...s, o, state };
      });
      const sent = stages.filter(s => s.o && ['sent', 'delivered', 'read'].includes(s.o.status));
      const sum = MC.isPaid(ch) ? 'paid' : stages.some(s => s.o?.status === 'failed') ? 'failed' : sent.length ? 'sent'
        : p.ok && stages.some(s => ['planned', 'today'].includes(s.state)) ? 'planned' : !p.ok && !['paid', 'closed', 'card', 'pixauto', 'kind'].includes(p.reason) ? 'blocked' : 'none';
      items.push({ r, ch, who, consent, p, eff, moved: eff !== String(ch.due_date).slice(0, 10), stages, sent, sum });
    }
  }
  return { m, month, cfg, today, items, _contract: base._contract };
}

/* ─── Cabeçalho, indicadores e abas ─── */
function renderMessaging() {
  if (!MSG.loaded && !MSG.loading) msgLoad();
  if (MSG.loaded && MSG.loadedMonth !== msgMonth() && !MSG.loading) msgLoad(true);
  const head = `${viewBanner('messaging')}<div class="page-head"><div><div class="eyebrow">Finanças · mensageria</div><h1>Mensageria</h1>
    <p>Lembretes e alertas de cobrança pelo WhatsApp, com o Arko, alinhados às Mensalidades.</p></div>
    <div class="head-actions">${MSG.loaded ? msgModeChip() : ''}<button class="btn" data-act="msg-reload" title="Atualizar" aria-label="Atualizar">${icon('refresh')}</button></div></div>`;
  if (MSG.error) return `${head}<div class="banner warn">${icon('alert')}<span>${esc(MSG.error)}</span></div>`;
  if (!MSG.loaded || !MENS.loaded) return `${head}<div class="panel panel-pad muted">Carregando a mensageria…</div>`;
  const M = msgModel();
  const missing = MSG.missing ? `<div class="banner note">${icon('info')}<span>A mensageria ainda não foi instalada no banco (migração 123). A página mostra o que o Arko faria com a configuração padrão; salvar fica disponível depois da instalação.</span></div>` : '';
  const tabs = `<nav class="ms-tabs" role="tablist" aria-label="Seções da mensageria">${MSG_TABS.map(([id, l, ic]) => `<button role="tab" aria-selected="${MSG.tab === id}" class="${MSG.tab === id ? 'on' : ''}" data-act="msg-tab" data-tab="${id}">${icon(ic)}<span>${l}</span>${id === 'check' ? msgCheckBadge(M) : ''}</button>`).join('')}</nav>`;
  const body = MSG.tab === 'camps' ? msgCamps(M) : MSG.tab === 'check' ? msgCheck(M) : MSG.tab === 'consent' ? msgConsent(M) : MSG.tab === 'inbox' ? msgInbox(M) : MSG.tab === 'settings' ? msgSettingsTab(M) : msgStatus(M);
  return `${head}${missing}${msgKpis(M)}<div class="ms-topbar">${tabs}</div>${body}`;
}
function msgModeChip() {
  const c = msgSettings(), [, l] = MSG_MODES.find(x => x[0] === c.mode) || MSG_MODES[0];
  return `<button class="mg-mode is-${c.mode}" data-act="msg-tab" data-tab="settings" title="Alterar em Configurações">${icon('whatsapp')}<span>Arko: <b>${l}</b></span></button>`;
}
function msgKpis(M) {
  const msgs = M.items.flatMap(x => x.stages.filter(s => s.o)), sent = msgs.filter(s => ['sent', 'delivered', 'read'].includes(s.o.status));
  const seen = sent.filter(s => ['delivered', 'read'].includes(s.o.status)).length, failed = msgs.filter(s => s.o.status === 'failed').length;
  const ahead = M.items.reduce((n, x) => n + x.stages.filter(s => ['planned', 'today'].includes(s.state)).length, 0);
  const blocked = M.items.filter(x => x.sum === 'blocked').length;
  const paidAfter = M.items.filter(x => MC.isPaid(x.ch) && x.sent.length).length;
  return `<div class="ms-summary mg-kpis">
    <div class="ms-sum"><span class="ms-sum-l">${icon('whatsapp')} Enviadas em ${esc(MC.monthName(`${M.month}-01`))}</span><strong>${sent.length}</strong>
      <small>${sent.length ? `${Math.round(seen / sent.length * 100)}% entregues ou lidas` : 'Nenhuma mensagem enviada no mês'}</small></div>
    <div class="ms-sum"><span class="ms-sum-l">${icon('clock')} Previstas até o fim do mês</span><strong>${ahead}</strong><small>Pelas etapas e pelo modo atual</small></div>
    <button type="button" class="ms-sum ${blocked ? 'is-bad' : ''}" data-act="msg-filter" data-f="blocked"><span class="ms-sum-l">${icon('alert')} Sem como receber</span><strong>${blocked}</strong>
      <small>Sem WhatsApp, telefone fixo, sem aceite ou recusa</small></button>
    <div class="ms-sum ${failed ? 'is-bad' : 'is-good'}"><span class="ms-sum-l">${icon('check')} Pagas depois do aviso</span><strong>${paidAfter}</strong>
      <small>${failed ? `${failed} mensagem(ns) com falha no mês` : 'Nenhuma falha de envio no mês'}</small></div></div>`;
}

/* ─── Disparos ─── */
const MSG_SUM = { sent: ['Avisado', 'st-ok'], planned: ['Previsto', ''], failed: ['Falhou', 'st-bad'], blocked: ['Não recebe', 'st-warn'], paid: ['Paga', 'st-ok'], none: ['Sem aviso', ''] };
const MSG_FILTERS = [['', 'Todos'], ['sent', 'Avisados'], ['planned', 'Previstos'], ['blocked', 'Não recebem'], ['failed', 'Falhas'], ['paid', 'Pagas']];
function msgStageChip(s) {
  const E = MSG.engine, label = E.STAGE_LABEL[s.stage], date = `${msgWeekday(s.date)} ${msgDay(s.date)}`;
  const o = s.o, [ol, oi, oc] = o ? MSG_OUT[o.status] || [o.status, 'info', ''] : [];
  const map = { planned: ['Prevista', 'clock', 'is-plan'], today: ['Hoje', 'clock', 'is-plan'], missed: ['Não enviada', 'x', 'is-miss'], blocked: ['Não vai', 'x', 'is-off'],
    none: ['Não enviada', 'x', 'is-off'], off: ['Etapa desligada', 'x', 'is-off'] };
  const [l, ic, cls] = o ? [ol, oi, oc === 'st-bad' ? 'is-bad' : oc ? 'is-ok' : 'is-plan'] : map[s.state];
  const when = o ? msgWhen(o.read_at || o.delivered_at || o.sent_at || o.created_at) : '';
  return `<span class="mg-stage ${cls}" title="${esc(`${label} · ${date} · ${l}${when ? ` (${when})` : ''}${o?.error ? ` · ${o.error}` : ''}`)}">${icon(ic)}<b>${esc(label)}</b><small>${esc(date)}</small></span>`;
}
function msgConsentTag(x) {
  if (!x.who.phone) return '';
  const c = x.consent;
  return c?.status === 'in' ? `<span class="tag nodot st-ok"${c.source === 'contract' ? ' title="Pelo contrato 2027 aceito"' : ''}>Aceite</span>` : c?.status === 'out' ? '<span class="tag nodot st-bad">Recusou</span>' : '<span class="tag nodot">Sem aceite</span>';
}
function msgStatus(M) {
  const q = MSG.q.trim().toLocaleLowerCase('pt-BR');
  const list = M.items.filter(x => (!MSG.f || x.sum === MSG.f) && (!q || `${x.r.a.name} ${x.r.payer}`.toLocaleLowerCase('pt-BR').includes(q)))
    .sort((a, b) => a.eff.localeCompare(b.eff) || a.r.a.name.localeCompare(b.r.a.name, 'pt-BR'));
  const months = Array.from({ length: 12 }, (_, i) => `${SEASON.year}-${pad(i + 1)}`);
  const count = f => M.items.filter(x => !f || x.sum === f).length;
  const rows = list.map(x => {
    const [sl, sc] = MSG_SUM[x.sum];
    return `<tr class="rowlink" data-act="msg-charge" data-id="${esc(x.ch.id)}" tabindex="0">
      <td><strong>${esc(x.r.a.name)}</strong><div class="hint">${esc(teamOf(x.r.a.teamId)?.name || '')}</div></td>
      <td><span>${esc(x.r.payer)}${x.r.minor ? ' <small class="muted">(responsável)</small>' : ''}</span>
        <div class="hint">${x.who.phone ? `${esc(MSG.engine.formatPhone(x.who.phone))} ${msgConsentTag(x)}` : `<span class="mg-warn">${esc(MSG.engine.REASONS[x.p.reason === 'landline' ? 'landline' : 'nophone'])}</span>`}</div></td>
      <td><b>${money(x.ch.value_cents || 0)}</b><div class="hint">Vence ${msgDay(x.eff)}${x.moved ? ` <span title="Vencimento em ${msgWeekday(String(x.ch.due_date).slice(0, 10))} ${msgDay(String(x.ch.due_date).slice(0, 10))}: pelo contrato, paga-se no dia útil seguinte sem atraso">(dia útil)</span>` : ''}</div></td>
      <td>${mensChargeTag(x.ch, M.today)}</td>
      <td><div class="mg-stages">${x.stages.map(msgStageChip).join('')}</div></td>
      <td><span class="tag nodot ${sc}">${sl}</span>${!x.p.ok && ['blocked', 'none'].includes(x.sum) ? `<div class="hint">${esc(MSG.engine.REASONS[x.p.reason] || '')}</div>` : ''}</td></tr>`;
  }).join('');
  return `<section class="panel ms-panel"><div class="ms-filters mg-filters">
      <select class="select" data-msg="month" aria-label="Mês">${months.map(k => `<option value="${k}" ${k === M.month ? 'selected' : ''}>${esc(mensMonthLabel(k))}</option>`).join('')}</select>
      <input class="input" type="search" placeholder="Buscar atleta ou responsável" value="${esc(MSG.q)}" data-msg="q" aria-label="Buscar">
      <div class="mg-chips">${MSG_FILTERS.map(([f, l]) => `<button class="chip ${MSG.f === f ? 'on' : ''}" data-act="msg-filter" data-f="${f}">${l} <span class="pill">${count(f)}</span></button>`).join('')}</div></div>
    ${list.length ? `<div class="table-wrap"><table class="mg-table"><thead><tr><th>Atleta</th><th>Quem recebe</th><th>Cobrança</th><th>Situação</th><th>Etapas do aviso</th><th>Arko</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : `<div class="panel-pad">${emptyState('Nenhuma cobrança neste filtro', 'As cobranças do mês aparecem aqui assim que são geradas em Mensalidades.')}</div>`}
    <p class="hint mg-foot">As etapas contam do vencimento efetivo: vencimento em fim de semana ou feriado passa para o dia útil seguinte, como no contrato. Clique na linha para abrir a cobrança.</p></section>`;
}

/* ─── Disparos da administração (além das cobranças) ─── */
const MSG_AUD = { payers: 'Responsáveis e atletas adultos', coaches: 'Técnicos', admins: 'Administração' };
function msgCamp(kind) {
  const E = MSG.engine, row = MSG.camps.find(c => c.kind === kind);
  return { ...E.CAMPAIGN_DEFAULT, template: E.CAMPAIGNS[kind].template, ...(row || {}), ...(MSG.campDraft[kind] || {}), kind };
}
function msgCampAudience(kind, M, numbers = []) {
  const E = MSG.engine, cfg = M.cfg, def = E.CAMPAIGNS[kind], seen = new Set(), out = { ok: 0, no: 0, names: [] };
  let people = [];
  if (def.audience === 'payers') {
    const per = MSG.periods.find(p => p.status === 'aberto'), teams = new Set(per?.team_ids || []);
    people = M.m.rows.filter(r => (!teams.size || teams.has(r.a.teamId)) && !(kind === 'uniform_closing' && MSG.ordered.has(r.a.id))).map(r => ({ name: r.payer, phone: E.normalizePhone(r.phone), staff: false }));
  } else if (def.audience === 'coaches') people = (typeof COACHES !== 'undefined' ? COACHES : []).map(c => ({ name: c.name, phone: E.normalizePhone(c.phone), staff: true }));
  else people = [...MSG.admins.map(a => ({ name: a.full_name, phone: E.normalizePhone(a.phone), staff: true })), ...numbers.map(n => ({ name: E.formatPhone(E.normalizePhone(n)) || n, phone: E.normalizePhone(n), staff: true }))];
  for (const p of people) {
    if (p.phone && seen.has(p.phone)) continue; if (p.phone) seen.add(p.phone);
    const why = E.campaignAllowed({ phone: p.phone, consent: msgConsentOf(M, p.phone)?.status, settings: cfg, staff: p.staff });
    if (why) { out.no++; out.names.push(p.name); } else out.ok++;
  }
  return out;
}
function msgCampDigest(M) {
  // Mesmos números das Mensalidades, para a prévia do resumo (o servidor recalcula no envio)
  const E = MSG.engine, ref = E.prevMonth(M.today), items = M.m.rows.flatMap(r => r.charges.filter(c => c.source !== 'tecnofit'));
  const paid = items.filter(c => MC.isPaid(c) && String(c.paid_at || c.payment_date || '').slice(0, 7) === ref).reduce((n, c) => n + (c.value_cents || 0), 0);
  const late = items.filter(c => MC.isOverdue(c, M.today));
  const ahead = items.filter(c => MC.isOpen(c) && !MC.isOverdue(c, M.today) && String(c.due_date).slice(0, 7) === M.today.slice(0, 7));
  return { received: paid, overdue: late.reduce((n, c) => n + (c.value_cents || 0), 0), overdueAthletes: new Set(late.map(c => c.athlete_id)).size,
    toReceive: ahead.reduce((n, c) => n + (c.value_cents || 0), 0), athletes: M.m.rows.length, teams: new Set(M.m.rows.map(r => r.a.teamId)).size,
    joined: 0, left: 0, payroll: 'calculada no envio' };
}
function msgCamps(M) {
  const E = MSG.engine, edit = canEdit('messaging') && !MSG.missing, dis = edit ? '' : 'disabled';
  const open = MSG.periods.find(p => p.status === 'aberto');
  const cards = Object.entries(E.CAMPAIGNS).map(([kind, def]) => {
    const c = msgCamp(kind), aud = msgCampAudience(kind, M, c.numbers || []);
    const period = def.trigger === 'event' ? open || MSG.periods[0] : null;
    const params = E.campaignParams(kind, { firstName: def.audience === 'admins' ? '' : 'Carla' }, { today: M.today, period: period || { title: 'Uniformes 2027', closes_on: M.today }, digest: msgCampDigest(M), lead_days: c.lead_days });
    const sent = MSG.outbox.filter(o => o.campaign === kind), last = sent.at(-1);
    const runNow = def.trigger === 'event' && !open ? 'Nenhum período de uniformes aberto' : M.cfg.mode === 'off' ? 'O Arko está desligado' : '';
    const sched = def.trigger === 'monthly'
      ? `<div class="mg-hours"><label for="mgDay-${kind}">Todo dia</label><select id="mgDay-${kind}" class="select" data-mgc="${kind}" data-k="day" ${dis}>${Array.from({ length: 28 }, (_, i) => `<option ${c.day === i + 1 ? 'selected' : ''}>${i + 1}</option>`).join('')}</select>
          <span>a partir das</span><select class="select" data-mgc="${kind}" data-k="hour" aria-label="Hora" ${dis}>${Array.from({ length: 14 }, (_, i) => i + 7).map(h => `<option value="${h}" ${c.hour === h ? 'selected' : ''}>${pad(h)}h</option>`).join('')}</select></div>`
      : kind === 'uniform_closing' ? `<div class="mg-hours"><select class="select" data-mgc="${kind}" data-k="lead_days" aria-label="Dias antes" ${dis}>${[1, 2, 3, 5, 7].map(n => `<option value="${n}" ${c.lead_days === n ? 'selected' : ''}>${n}</option>`).join('')}</select><span>dia(s) antes de o período fechar</span></div>`
      : `<p class="hint">Sai na rodada seguinte à abertura do período em Cadastros → Uniformes.</p>`;
    const extra = kind === 'coach_hours' ? `<div class="mg-hours"><span>Prazo para conferir:</span><select class="select" data-mgc="${kind}" data-k="lead_days" aria-label="Prazo" ${dis}>${[1, 2, 3, 5].map(n => `<option value="${n}" ${c.lead_days === n ? 'selected' : ''}>${n}</option>`).join('')}</select><span>dia(s) depois do aviso</span></div>`
      : kind === 'admin_digest' ? `<div class="field"><label for="mgNum-${kind}">Outros números (além dos administradores)</label><textarea id="mgNum-${kind}" class="input" rows="2" data-mgc="${kind}" data-k="numbers" placeholder="Um por linha, com DDD" ${dis}>${esc((c.numbers || []).map(n => E.formatPhone(n) || n).join('\n'))}</textarea></div>` : '';
    return `<article class="panel ms-card mg-camp ${c.enabled ? '' : 'is-off'}"><div class="ms-card-head"><span class="ms-ic">${icon(kind.startsWith('uniform') ? 'shirt' : kind === 'coach_hours' ? 'clock' : 'chart')}</span>
        <div><h2>${esc(def.label)}</h2><p>${esc(def.when)}.</p></div>
        <label class="check"><input type="checkbox" data-mgc="${kind}" data-k="enabled" ${c.enabled ? 'checked' : ''} ${dis}> Automático</label></div>
      <div class="mg-camp-meta"><span class="tag nodot">${esc(MSG_AUD[def.audience])}</span><span class="tag nodot ${aud.ok ? 'st-ok' : ''}">${aud.ok} recebe(m)</span>
        ${aud.no ? `<span class="tag nodot st-warn" title="${esc(aud.names.slice(0, 12).join(', '))}">${aud.no} sem WhatsApp, aceite ou fora do teste</span>` : ''}<span class="tag nodot">Meta: ${esc(def.category)}</span></div>
      ${sched}${extra}
      <div class="field"><label for="mgTpl-${kind}">Modelo na Meta</label><input id="mgTpl-${kind}" class="input" data-mgc="${kind}" data-k="template" value="${esc(c.template)}" ${dis}></div>
      <div class="ms-wa-preview"><span>Prévia</span><div class="ms-bubble">${esc(E.renderCampaign(kind, params))}</div></div>
      <div class="mg-camp-foot"><span class="hint">${last ? `Último: ${esc(msgWhen(last.sent_at || last.created_at))} · ${sent.filter(o => o.run_key === last.run_key && ['sent', 'delivered', 'read'].includes(o.status)).length} enviada(s)` : 'Ainda não disparado.'}${c.run_requested_at ? ' · disparo pedido, sai na próxima rodada' : ''}</span>
        <span class="cell-actions"><button class="btn sm" data-act="msg-camp-save" data-kind="${kind}" data-edit ${dis}>Salvar</button>
        <button class="btn sm primary" data-act="msg-camp-run" data-kind="${kind}" data-edit ${dis || (runNow ? 'disabled' : '')} title="${esc(runNow || 'Envia na próxima rodada do Arko (a cada 10 minutos, dentro do horário)')}">${icon('whatsapp')} Disparar agora</button></span></div></article>`;
  }).join('');
  return `<p class="hint mg-intro">Além das cobranças, o Arko envia avisos escolhidos pela administração. Cada um usa um modelo próprio aprovado na Meta, segue o modo (desligado, teste ou ligado) e nunca vai para quem respondeu SAIR.</p><section class="mg-camps">${cards}</section>`;
}
async function msgCampSave(el) {
  const E = MSG.engine, c = msgCamp(el.dataset.kind), nums = (c.numbers || []).map(n => E.normalizePhone(n));
  if (nums.some(n => !n)) return toast('Há número inválido: use DDD e celular com 9 dígitos.', true);
  loadingBtn(el, true);
  const { data, error } = await financeDbClient().rpc('whatsapp_campaign_save', { p_kind: c.kind, p_settings: { enabled: c.enabled, day: c.day, hour: c.hour, lead_days: c.lead_days, numbers: nums, template: c.template } });
  loadingBtn(el, false);
  if (error) return toast(`Não foi possível salvar: ${error.message}`, true);
  MSG.camps = [...MSG.camps.filter(x => x.kind !== c.kind), data]; delete MSG.campDraft[c.kind]; toast('Disparo salvo.'); render();
}
async function msgCampRun(el) {
  const E = MSG.engine, kind = el.dataset.kind, def = E.CAMPAIGNS[kind], aud = msgCampAudience(kind, msgModel(), msgCamp(kind).numbers || []);
  if (!(await confirmBox({ title: `Disparar “${def.label}”?`, ok: 'Disparar agora',
    text: `${aud.ok} pessoa(s) recebem na próxima rodada do Arko, dentro do horário de envio. Cada número recebe uma vez.` }))) return;
  loadingBtn(el, true);
  const { error } = await financeDbClient().rpc('whatsapp_campaign_run', { p_kind: kind });
  loadingBtn(el, false);
  if (error) return toast(`Não foi possível disparar: ${error.message}`, true);
  toast('Disparo pedido: sai na próxima rodada.'); msgLoad(true);
}

/* ─── Conferência: Mensalidades × mensageria ─── */
function msgChecks(M) {
  const E = MSG.engine, cfg = M.cfg, pol = MENS_CFG?.policy, out = [];
  const open = M.items.filter(x => MC.isOpen(x.ch));
  const names = l => [...new Set(l.map(x => x.r.a.name))];
  const push = (level, title, text, list = [], action = null) => out.push({ level, title, text, list, action });
  if (cfg.mode === 'off') push('warn', 'Arko desligado', 'Nenhuma mensagem automática sai. Os lembretes ainda dependem do botão WhatsApp em Cobranças.', [], ['settings', 'Configurar']);
  if (cfg.mode === 'test') push('info', 'Modo teste', `Só ${cfg.test_numbers.length} número(s) de teste recebem. Os demais aparecem como “Modo teste: número fora da lista”.`, [], ['settings', 'Configurar']);
  const noPhone = open.filter(x => ['nophone', 'landline'].includes(x.p.reason));
  if (noPhone.length) push('bad', `${names(noPhone).length} atleta(s) sem WhatsApp válido`, 'Cobrança em aberto sem celular do responsável (ou do atleta adulto). Corrija o cadastro do atleta ou o cliente no Asaas.', names(noPhone));
  const noConsent = open.filter(x => x.p.reason === 'noconsent');
  if (noConsent.length) push('warn', `${names(noConsent).length} responsável(is) sem aceite`, 'Com o aceite obrigatório, o Arko não envia para quem não tem aceite registrado nem contrato 2027 aceito.', names(noConsent), ['consent', 'Registrar aceites']);
  const out1 = open.filter(x => x.p.reason === 'out');
  if (out1.length) push('info', `${names(out1).length} responsável(is) recusaram`, 'Responderam SAIR no WhatsApp. Só voltam a receber se responderem VOLTAR ou se a administração registrar novo aceite.', names(out1));
  const moved = M.items.filter(x => x.moved && MC.isOpen(x.ch));
  if (moved.length) push('ok', `${moved.length} vencimento(s) em fim de semana ou feriado`, 'Pelo contrato, paga-se no dia útil seguinte sem atraso. As etapas do Arko já seguem esse dia: ninguém recebe aviso de atraso estando em dia.');
  if (pol && pol.graceDays > 0 && cfg.stages.includes('d+1'))
    push('warn', `Tolerância de ${pol.graceDays} dia(s) nas regras de cobrança`, 'O alerta de “1 dia depois” sai dentro da tolerância, quando ainda não há multa. Considere desligar essa etapa ou zerar a tolerância.', [], ['settings', 'Revisar etapas']);
  if (!cfg.stages.includes('d0')) push('warn', 'Aviso do vencimento desligado', `O dia do vencimento é o último com o desconto de pontualidade de ${typeof MENS_PUNCTUALITY !== 'undefined' ? MENS_PUNCTUALITY : 5}%. É o aviso que mais evita atraso.`, [], ['settings', 'Revisar etapas']);
  if (cfg.stages.some(E.isOverdueStage)) push('ok', 'Valor do alerta de atraso', 'O alerta de atraso só sai depois que a cobrança é recalculada no dia (multa, juros e perda do desconto): o valor da mensagem é o mesmo da fatura.');
  const auto = open.filter(x => ['card', 'pixauto'].includes(x.p.reason));
  if (auto.length) push('ok', `${auto.length} cobrança(s) automática(s)`, 'Cartão recorrente e Pix Automático são cobrados sozinhos: o Arko não manda lembrete para eles.');
  const kind = open.filter(x => x.p.reason === 'kind');
  if (kind.length) push('info', `${kind.length} cobrança(s) de tipos sem aviso`, `Tipos fora dos avisos: ${[...new Set(kind.map(x => MC.kindOf ? MC.kindOf(x.ch) : x.ch.kind))].join(', ')}.`, names(kind), ['settings', 'Escolher tipos']);
  const nolink = open.filter(x => x.p.reason === 'nolink');
  if (nolink.length) push('bad', `${nolink.length} cobrança(s) sem link de pagamento`, 'Sem a fatura do Asaas, a mensagem não tem para onde levar. Atualize as mensalidades.', names(nolink));
  const toGen = M.m.expected?.[M.month] || 0;
  if (toGen) push('info', 'Mensalidades ainda não geradas no mês', `${money(toGen)} em mensalidades ativas ainda sem cobrança no Asaas. O Arko só avisa cobranças já geradas.`);
  const late = M.items.filter(x => MC.isOverdue(x.ch, M.today) && !x.sent.length && x.p.ok);
  if (late.length) push('warn', `${names(late).length} atleta(s) em atraso sem nenhum aviso no mês`, 'Estão aptos a receber, mas nenhuma etapa saiu (Arko desligado ou etapas desligadas). Use o botão WhatsApp em Cobranças enquanto isso.', names(late));
  push('info', 'Avisos do Asaas (e-mail e SMS)', 'Continuam desligados para todos os clientes, por custo. O lembrete pelo WhatsApp do Arko substitui esses avisos.');
  return out;
}
function msgCheckBadge(M) { const n = msgChecks(M).filter(c => c.level === 'bad' || c.level === 'warn').length; return n ? ` <span class="pill is-bad">${n}</span>` : ''; }
function msgCheck(M) {
  const ic = { bad: 'alert', warn: 'alert', info: 'info', ok: 'check' };
  return `<section class="mg-checks">${msgChecks(M).map(c => `<article class="panel mg-check is-${c.level}"><span class="mg-check-ic">${icon(ic[c.level])}</span>
    <div><h3>${esc(c.title)}</h3><p>${esc(c.text)}</p>${c.list.length ? `<p class="hint">${esc(c.list.slice(0, 8).join(', '))}${c.list.length > 8 ? ` e mais ${c.list.length - 8}` : ''}</p>` : ''}</div>
    ${c.action ? `<button class="btn sm" data-act="msg-tab" data-tab="${c.action[0]}">${esc(c.action[1])}</button>` : ''}</article>`).join('')}</section>`;
}

/* ─── Aceites ─── */
function msgPayers(M) {
  const E = MSG.engine, by = new Map();
  for (const r of M.m.rows) {
    const phone = E.normalizePhone(r.phone); if (!phone) continue;
    const k = E.phoneKey(phone);
    if (!by.has(k)) by.set(k, { k, phone, payer: r.payer, athletes: [], c: msgConsentOf(M, phone) });
    by.get(k).athletes.push(r.a.name);
  }
  return [...by.values()].sort((a, b) => a.payer.localeCompare(b.payer, 'pt-BR'));
}
function msgConsent(M) {
  const q = MSG.oq.trim().toLocaleLowerCase('pt-BR'), all = msgPayers(M);
  const list = all.filter(x => !q || `${x.payer} ${x.athletes.join(' ')}`.toLocaleLowerCase('pt-BR').includes(q));
  const n = s => all.filter(x => (x.c?.status || '') === s).length, src = { whatsapp: 'pelo WhatsApp', admin: 'pela administração', portal: 'pela Área do Atleta' };
  const byContract = all.filter(x => x.c?.source === 'contract').length, cfg = msgSettings();
  const how = c => c.source === 'contract' ? 'pelo contrato 2027' : `${src[c.source] || c.source || ''} em ${msgWhen(c.updated_at)}${c.note ? ` · ${c.note}` : ''}`;
  const dis = MSG.missing ? 'disabled' : '';
  return `<section class="panel ms-panel"><div class="ms-filters mg-filters">
      <input class="input" type="search" placeholder="Buscar responsável ou atleta" value="${esc(MSG.oq)}" data-msg="oq" aria-label="Buscar">
      <span class="hint">${n('in')} com aceite${byContract ? ` (${byContract} pelo contrato 2027)` : ''} · ${n('out')} recusaram · ${n('')} sem registro${cfg.require_optin ? ' · o aceite é obrigatório para receber' : ''}</span></div>
    ${MSG.signersError && cfg.contract_optin ? `<div class="banner warn">${icon('alert')}<span>Não foi possível ler os contratos 2027 aceitos. A lista mostra só os aceites registrados.</span></div>` : ''}
    <div class="table-wrap"><table class="mg-table"><thead><tr><th>Quem recebe</th><th>Atleta(s)</th><th>WhatsApp</th><th>Aceite</th><th class="num"></th></tr></thead><tbody>
    ${list.map(x => `<tr><td><strong>${esc(x.payer)}</strong></td><td>${esc(x.athletes.join(', '))}</td><td>${esc(MSG.engine.formatPhone(x.phone))}</td>
      <td>${x.c ? `<span class="tag nodot ${x.c.status === 'in' ? 'st-ok' : 'st-bad'}">${x.c.status === 'in' ? 'Aceite' : 'Recusou'}</span><div class="hint">${esc(how(x.c))}</div>` : '<span class="tag nodot">Sem registro</span>'}</td>
      <td class="num"><div class="cell-actions">${x.c?.status !== 'in' ? `<button class="btn sm" data-act="msg-optin" data-phone="${x.phone}" data-v="in" data-edit ${dis}>${icon('check')} Registrar aceite</button>` : ''}
        ${x.c?.status !== 'out' ? `<button class="btn sm ghost" data-act="msg-optin" data-phone="${x.phone}" data-v="out" data-edit ${dis}>Registrar recusa</button>` : ''}
        ${x.c && x.c.source !== 'contract' ? `<button class="btn sm ghost" data-act="msg-optin" data-phone="${x.phone}" data-v="clear" data-edit ${dis}>Limpar</button>` : ''}</div></td></tr>`).join('')}
    </tbody></table></div><p class="hint mg-foot">${cfg.contract_optin ? 'Quem aceitou o contrato 2027 já conta com aceite (cláusula 14.1). ' : ''}Respondendo SAIR no WhatsApp, o número passa a “Recusou” sozinho; VOLTAR desfaz.</p></section>`;
}
async function msgOptin(el) {
  const v = el.dataset.v, phone = el.dataset.phone;
  const name = el.closest('tr')?.querySelector('strong')?.textContent || 'este número';
  if (v === 'in' && !(await confirmBox({ title: 'Registrar aceite?', ok: 'Registrar aceite',
    text: `Confirme que ${esc(name)} concordou em receber os avisos de cobrança da Apollo pelo WhatsApp (por exemplo, no contrato ou numa conversa com a secretaria).` }))) return;
  const note = v === 'in' ? 'Registrado pela administração no Huddle' : null;
  loadingBtn(el, true);
  const { error } = await financeDbClient().rpc('whatsapp_optin_set', { p_phone: phone, p_status: v, p_note: note || null });
  loadingBtn(el, false);
  if (error) return toast(`Não foi possível registrar: ${error.message}`, true);
  toast(v === 'in' ? 'Aceite registrado.' : v === 'out' ? 'Recusa registrada.' : 'Registro removido.'); msgLoad(true);
}

/* ─── Respostas ─── */
function msgInbox(M) {
  const E = MSG.engine, byKey = new Map();
  for (const r of M.m.rows) { const k = E.phoneKey(r.phone); if (k) { if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(r.a.name); } }
  if (!MSG.inbound.length) return `<section class="panel panel-pad">${emptyState('Nenhuma resposta nos últimos 45 dias', 'O que os responsáveis escreverem para o número do Arko aparece aqui. O Arko ainda não responde sozinho.')}</section>`;
  return `<section class="panel ms-panel"><div class="table-wrap"><table class="mg-table"><thead><tr><th>Quando</th><th>De</th><th>Atleta(s)</th><th>Mensagem</th></tr></thead><tbody>
    ${MSG.inbound.map(i => { const at = byKey.get(E.phoneKey(i.phone)) || [], intent = E.optinIntent(i.body);
      return `<tr><td>${esc(msgWhen(i.received_at))}</td><td><strong>${esc(i.name || '—')}</strong><div class="hint">${esc(E.formatPhone(i.phone) || i.phone)}</div></td>
        <td>${at.length ? esc(at.join(', ')) : '<span class="muted">Número fora do cadastro</span>'}</td>
        <td>${esc(i.body || `(${i.type})`)}${intent ? ` <span class="tag nodot ${intent === 'out' ? 'st-bad' : 'st-ok'}">${intent === 'out' ? 'Recusa registrada' : 'Aceite registrado'}</span>` : ''}</td></tr>`; }).join('')}
    </tbody></table></div><p class="hint mg-foot">Para responder, use o WhatsApp da secretaria: o Arko ainda não conversa.</p></section>`;
}

/* ─── Configurações ─── */
function msgDraft() { if (!MSG.draft) MSG.draft = structuredClone(msgSettings()); return MSG.draft; }
function msgSettingsTab(M) {
  const E = MSG.engine, d = msgDraft(), edit = canEdit('messaging') && !MSG.missing, dis = edit ? '' : 'disabled';
  const due = (typeof mensSettings === 'function' ? mensSettings().due_day : 10) || 10;
  // Exemplo com o vencimento padrão das Mensalidades no próximo mês
  const nx = new Date(Date.parse(`${M.today.slice(0, 7)}-01T12:00:00Z`)); nx.setUTCMonth(nx.getUTCMonth() + 1);
  const sample = { due_date: `${nx.toISOString().slice(0, 7)}-${pad(due)}`, policy_snapshot: { punctuality: 5 } };
  const sched = E.scheduleOf(sample, E.STAGES);
  const hours = (sel, from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i).map(h => `<option value="${h}" ${h === sel ? 'selected' : ''}>${pad(h)}h</option>`).join('');
  const demo = ['Carla', 'Ana Souza', msgDay(E.effectiveDue(sample)), 'R$ 250,00', 'https://www.asaas.com/i/exemplo'];
  const waCard = typeof mensWaCard === 'function' ? mensWaCard(mensCfgDraft(), canEdit('billing') ? '' : 'disabled') : '';
  return `<section class="ms-cfg"><div class="ms-cfg-grid">
    <article class="panel ms-card ms-card-wide"><div class="ms-card-head"><span class="ms-ic">${icon('whatsapp')}</span><div><h2>Envio automático (Arko)</h2>
      <p>Lembretes e alertas enviados sozinhos pelo número oficial do WhatsApp, com os modelos aprovados na Meta.</p></div></div>
      <div class="mg-modes" role="radiogroup" aria-label="Modo do Arko">${MSG_MODES.map(([v, l, t]) => `<button type="button" role="radio" aria-checked="${d.mode === v}" class="mg-modebtn ${d.mode === v ? 'on' : ''}" data-act="msg-mode" data-v="${v}" ${dis}><b>${l}</b><small>${t}</small></button>`).join('')}</div>
      <div class="row2"><div class="field"><label for="mgTest">Números de teste</label><textarea id="mgTest" class="input" rows="3" data-mg="test_numbers" placeholder="Um por linha, com DDD: (41) 99999-9999" ${dis}>${esc(d.test_numbers.map(n => E.formatPhone(n) || n).join('\n'))}</textarea>
          <span class="hint">No modo teste, só estes números recebem, e só se tiverem cobrança real.</span></div>
        <div class="field"><label>Quem pode receber no modo ligado</label><label class="check"><input type="checkbox" data-mg="require_optin" ${d.require_optin ? 'checked' : ''} ${dis}> Só quem tem aceite</label>
          <label class="check"><input type="checkbox" data-mg="contract_optin" ${d.contract_optin ? 'checked' : ''} ${dis}> Contrato 2027 aceito conta como aceite</label>
          <span class="hint">Recomendado pela Meta e pela LGPD. O contrato prevê comunicações pelo WhatsApp de quem contrata (cláusula 14.1). Quem respondeu SAIR nunca recebe.</span>
          <label for="mgFrom" class="mg-lbl">Horário de envio</label><div class="mg-hours"><select id="mgFrom" class="select" data-mg="send_hour_from" ${dis}>${hours(d.send_hour_from, 6, 21)}</select><span>às</span>
          <select class="select" data-mg="send_hour_to" aria-label="Até" ${dis}>${hours(d.send_hour_to, 7, 22)}</select></div></div></div></article>

    <article class="panel ms-card"><div class="ms-card-head"><span class="ms-ic">${icon('calendar')}</span><div><h2>Etapas do aviso</h2>
      <p>Contadas do vencimento efetivo. Exemplo com o vencimento padrão das Mensalidades (dia ${due}):</p></div></div>
      <div class="mg-stage-list">${sched.map(s => `<label class="check"><input type="checkbox" data-mg-stage="${s.stage}" ${d.stages.includes(s.stage) ? 'checked' : ''} ${dis}>
        <span><b>${esc(E.STAGE_LABEL[s.stage])}</b> <small class="muted">${msgWeekday(s.date)} ${msgDay(s.date)} · ${E.isOverdueStage(s.stage) ? 'alerta de atraso, com o valor do dia' : 'lembrete'}</small></span></label>`).join('')}</div>
      ${E.effectiveDue(sample) !== sample.due_date ? `<p class="hint">Dia ${due} cai em ${msgWeekday(sample.due_date)}: o vencimento efetivo passa para ${msgWeekday(E.effectiveDue(sample))} ${msgDay(E.effectiveDue(sample))}.</p>` : ''}</article>

    <article class="panel ms-card"><div class="ms-card-head"><span class="ms-ic">${icon('money')}</span><div><h2>Cobranças com aviso</h2><p>Cartão recorrente e Pix Automático nunca recebem: são cobrados sozinhos.</p></div></div>
      <div class="mg-stage-list">${MSG_KINDS.map(([k, l]) => `<label class="check"><input type="checkbox" data-mg-kind="${k}" ${d.kinds.includes(k) ? 'checked' : ''} ${dis}> ${l}</label>`).join('')}</div></article>

    <article class="panel ms-card ms-card-wide"><div class="ms-card-head"><span class="ms-ic">${icon('file')}</span><div><h2>Modelos na Meta</h2>
      <p>O texto é aprovado pela Meta e não muda por aqui; o nome precisa ser igual ao cadastrado. Valor e link vêm da cobrança na hora do envio.</p></div></div>
      <div class="ms-msg-grid">
        <div class="field"><label for="mgTplR">Lembrete (3 dias antes e no vencimento)</label><input id="mgTplR" class="input" data-mg-tpl="reminder" value="${esc(d.templates.reminder)}" ${dis}></div>
        <div class="ms-wa-preview"><span>Prévia</span><div class="ms-bubble">${esc(E.renderTemplate('reminder', demo))}<small>${esc(E.TEMPLATE_TEXT.footer)}</small></div></div>
        <div class="field"><label for="mgTplO">Atraso (1 e 7 dias depois)</label><input id="mgTplO" class="input" data-mg-tpl="overdue" value="${esc(d.templates.overdue)}" ${dis}></div>
        <div class="ms-wa-preview"><span>Prévia</span><div class="ms-bubble">${esc(E.renderTemplate('overdue', [...demo.slice(0, 3), 'R$ 262,50', demo[4]]))}<small>${esc(E.TEMPLATE_TEXT.footer)}</small></div></div>
      </div></article>
    </div>
    <div class="ms-savebar"><span class="hint">${MSG.missing ? 'Salvar fica disponível depois da instalação (migração 123).' : MSG.settings?.updated_at ? `Salvo em ${esc(msgWhen(MSG.settings.updated_at))}.` : 'Configuração padrão.'}</span>
      <button class="btn" data-act="msg-reset" ${dis}>Desfazer alterações</button><button class="btn primary" data-act="msg-save" data-edit ${dis}>${icon('check')} Salvar envio automático</button></div>

    ${waCard ? `<div class="ms-cfg-grid mg-manual">${waCard}</div><div class="ms-savebar"><span class="hint">Mensagens do botão WhatsApp em Mensalidades → Cobranças (envio manual pela secretaria).</span>
      <button class="btn primary" data-act="ms-cfg-save" data-edit ${canEdit('billing') ? '' : 'disabled'}>${icon('check')} Salvar mensagens manuais</button></div>` : ''}

    <div class="ms-cfg-grid"><article class="panel ms-card ms-card-wide"><div class="ms-card-head"><span class="ms-ic">${icon('lock')}</span><div><h2>Avisos do Asaas (e-mail e SMS)</h2>
      <p>Desligados para todos os clientes, por custo (cobrados por cobrança paga). O Asaas também oferece WhatsApp a cerca de R$ 0,55 por mensagem; o Arko sai bem mais barato. Mudança só pelo Asaas.</p></div></div></article></div>
  </section>`;
}
// Aceite de cada número: registrado (whatsapp_optins, vence sempre) ou pelo contrato 2027 aceito (mesma regra do whatsapp-send)
function msgContractKeys(M) {
  if (M._contract) return M._contract;
  const E = MSG.engine;
  const athletes = M.m.rows.map(r => ({ id: r.a.id, phone: r.minor ? r.a.parentPhone || r.a.phone : r.a.phone }));
  return (M._contract = E.contractConsentKeys({ reenrollments: MSG.signers, athletes, today: M.m.today }));
}
const msgConsentOf = (M, phone) => MSG.engine.consentOf(MSG.engine.phoneKey(phone), { optins: MSG.optins, contract: msgContractKeys(M), settings: M.cfg });
function msgRead() {
  const E = MSG.engine, d = msgDraft(), errors = [];
  const nums = d.test_numbers.map(n => E.normalizePhone(n));
  if (nums.some(n => !n)) errors.push('Há número de teste inválido: use DDD e celular com 9 dígitos.');
  if (d.mode === 'test' && !nums.length) errors.push('O modo teste precisa de pelo menos um número de teste.');
  if (!(d.send_hour_to > d.send_hour_from)) errors.push('O horário final precisa ser depois do inicial.');
  if (!d.templates.reminder.trim() || !d.templates.overdue.trim()) errors.push('Informe o nome dos dois modelos.');
  return { errors, payload: { ...d, test_numbers: nums.filter(Boolean) } };
}
async function msgSave(el) {
  const { errors, payload } = msgRead();
  if (errors.length) return toast(errors[0], true);
  if (payload.mode === 'live' && msgSettings().mode !== 'live' && !(await confirmBox({ title: 'Ligar o Arko?', ok: 'Ligar envio automático',
    text: `Os responsáveis ${payload.require_optin ? 'com aceite ' : ''}passam a receber lembretes e alertas de cobrança pelo WhatsApp, das ${payload.send_hour_from}h às ${payload.send_hour_to}h.` }))) return;
  loadingBtn(el, true);
  const { data, error } = await financeDbClient().rpc('whatsapp_settings_save', { p_settings: payload });
  loadingBtn(el, false);
  if (error) return toast(`Não foi possível salvar: ${error.message}`, true);
  MSG.settings = data; MSG.draft = null; toast('Envio automático salvo.'); render();
}

/* ─── Linha do tempo na cobrança (Mensalidades → Cobranças → detalhe) ─── */
function msgChargeTimeline(ch) {
  if (!MSG.loaded || !MSG.engine || MSG.missing) return '';
  const rows = MSG.outbox.filter(o => o.payment_id === ch.id).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  if (!rows.length) return `<div class="mg-tl"><h3>${icon('whatsapp')} Avisos automáticos</h3><p class="hint">Nenhum aviso do Arko para esta cobrança.</p></div>`;
  const today = mensToday(), todayMsg = rows.some(o => String(o.sent_at || '').length && msgWhen(o.sent_at).startsWith(`${today.slice(8, 10)}/${today.slice(5, 7)}`));
  return `<div class="mg-tl"><h3>${icon('whatsapp')} Avisos automáticos</h3>${todayMsg ? '<p class="banner note">O Arko já avisou hoje: evite mandar outra mensagem pelo botão.</p>' : ''}
    <ul>${rows.map(o => { const [l, , c] = MSG_OUT[o.status] || [o.status]; return `<li><b>${esc(MSG.engine.STAGE_LABEL[o.stage])}</b> <span class="tag nodot ${c || ''}">${l}</span> <small class="muted">${esc(msgWhen(o.read_at || o.delivered_at || o.sent_at || o.created_at))}${o.error ? ` · ${esc(o.error)}` : ''}</small></li>`; }).join('')}</ul></div>`;
}

/* ─── Eventos ─── */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act^="msg-"]');
  if (!el || S.page !== 'messaging') return;
  if (el.hasAttribute('data-edit') && (!canEdit('messaging') || el.disabled)) return;
  if (S.previewRole && PREVIEW_WRITE_ACTIONS.has(el.dataset.act)) return;
  e.preventDefault();
  switch (el.dataset.act) {
    case 'msg-tab': MSG.tab = el.dataset.tab; return render();
    case 'msg-filter': MSG.tab = 'status'; MSG.f = MSG.f === el.dataset.f ? '' : el.dataset.f; return render();
    case 'msg-reload': MENS_MODEL = null; return Promise.all([mensLoad(true), msgLoad(true)]).then(() => toast('Mensageria atualizada.'));
    case 'msg-charge': return mensChargeDetail(el.dataset.id);
    case 'msg-mode': msgDraft().mode = el.dataset.v; return render();
    case 'msg-reset': MSG.draft = null; return render();
    case 'msg-save': return msgSave(el);
    case 'msg-optin': return msgOptin(el);
    case 'msg-camp-save': return msgCampSave(el);
    case 'msg-camp-run': return msgCampRun(el);
  }
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || S.page !== 'messaging' || !e.target.matches?.('tr[data-act="msg-charge"]')) return;
  e.preventDefault(); mensChargeDetail(e.target.dataset.id);
});
document.addEventListener('change', e => {
  if (S.page !== 'messaging') return;
  const t = e.target, d = MSG.draft || (t.dataset.mg || t.dataset.mgStage || t.dataset.mgKind || t.dataset.mgTpl ? msgDraft() : null);
  if (t.dataset.msg === 'month') { MSG.month = t.value; return msgLoad(true); }
  if (t.dataset.mgc) {
    const k = t.dataset.k, cur = MSG.campDraft[t.dataset.mgc] ||= {};
    cur[k] = k === 'enabled' ? t.checked : k === 'numbers' ? t.value.split(/\n|;/).map(x => x.trim()).filter(Boolean) : k === 'template' ? t.value.trim() : Number(t.value);
    return k === 'enabled' ? render() : undefined;
  }
  if (!d) return;
  if (t.dataset.mg === 'require_optin' || t.dataset.mg === 'contract_optin') d[t.dataset.mg] = t.checked;
  else if (t.dataset.mg === 'send_hour_from' || t.dataset.mg === 'send_hour_to') d[t.dataset.mg] = Number(t.value);
  else if (t.dataset.mgStage) d.stages = MSG.engine.STAGES.filter(s => (s === t.dataset.mgStage ? t.checked : d.stages.includes(s)));
  else if (t.dataset.mgKind) d.kinds = MSG_KINDS.map(k => k[0]).filter(k => (k === t.dataset.mgKind ? t.checked : d.kinds.includes(k)));
  else if (t.dataset.mgTpl) d.templates[t.dataset.mgTpl] = t.value.trim();
  else if (t.dataset.mg === 'test_numbers') d.test_numbers = t.value.split(/\n|;|,(?=\s*\()/).map(s => s.trim()).filter(Boolean);
});
document.addEventListener('input', e => {
  if (S.page !== 'messaging' || !e.target.dataset?.msg || e.target.dataset.msg === 'month') return;
  MSG[e.target.dataset.msg] = e.target.value;
  const pos = e.target.selectionStart; render();
  const again = $(`[data-msg="${e.target.dataset.msg}"]`); if (again) { again.focus(); again.setSelectionRange?.(pos, pos); }
});
