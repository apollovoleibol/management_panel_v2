/* Finanças · Mensageria — lembretes e alertas de cobrança pelo WhatsApp (Arko, API oficial da Meta).
   Abas: Visão geral (jornada do aviso, funil e o que precisa de atenção) · Cobranças (situação de cada atleta no mês) ·
   Disparos (avisos da administração) · Contatos (aceites) · Respostas · Ajustes.
   Uma regra só: js/whatsapp.mjs é cópia idêntica de supabase/functions/_shared/whatsapp.mjs (o servidor que envia).
   Atletas, responsáveis, telefones e cobranças vêm do mesmo modelo das Mensalidades (mens-page.js → mensModel).
   Visual em mensageria.css, todo sob .mg (não mexe nos componentes ms-* das Mensalidades). */
'use strict';

const MSG = { loaded: false, loading: false, error: '', missing: false, engine: null, settings: null, outbox: [], optins: new Map(), inbound: [],
  camps: [], periods: [], admins: [], ordered: new Set(), signers: [], signersError: false, campDraft: {},
  draft: null, tab: 'overview', month: '', q: '', f: '', oq: '', cf: '', animKey: '', ink: null, barShown: false };
const MSG_TABS = [['overview', 'Visão geral', 'grid'], ['status', 'Cobranças', 'money'], ['camps', 'Disparos', 'megaphone'], ['consent', 'Contatos', 'users'], ['inbox', 'Respostas', 'chat'], ['settings', 'Ajustes', 'settings']];
const MSG_DEFAULT = { mode: 'off', test_numbers: [], require_optin: true, contract_optin: true, stages: ['d-3', 'd0', 'd+1', 'd+7'], kinds: ['mensalidade'],
  send_hour_from: 8, send_hour_to: 20, templates: { reminder: 'apollo_lembrete_mensalidade', overdue: 'apollo_mensalidade_atraso', language: 'pt_BR' } };
const MSG_KINDS = [['mensalidade', 'Mensalidade'], ['matricula', 'Matrícula (1ª mensalidade)'], ['pacote', 'Pacote'], ['rematricula', 'Rematrícula'], ['avulsa', 'Cobrança avulsa']];
const MSG_MODES = [['off', 'Desligado', 'Nada é enviado. A página mostra o que o Arko faria.', 'power'],
  ['test', 'Teste', 'Só os números de teste recebem, com as cobranças reais deles.', 'flask'],
  ['live', 'Ligado', 'Envia para quem tem aceite, registrado ou pelo contrato 2027.', 'send']];
const MSG_OUT = { queued: ['Na fila', 'clock', ''], sending: ['Enviando', 'clock', ''], sent: ['Enviada', 'check', 'st-ok'], delivered: ['Entregue', 'checks', 'st-ok'],
  read: ['Lida', 'checks', 'st-ok'], failed: ['Falhou', 'alert', 'st-bad'], canceled: ['Cancelada', 'x', ''] };
const MSG_SENT = new Set(['sent', 'delivered', 'read']);
const msgSettings = () => ({ ...MSG_DEFAULT, ...(MSG.settings || {}), templates: { ...MSG_DEFAULT.templates, ...(MSG.settings?.templates || {}) } });
const msgMonth = () => MSG.month || mensToday().slice(0, 7);
const msgDay = ymd => ymd ? `${ymd.slice(8, 10)}/${ymd.slice(5, 7)}` : '—';
const msgWeekday = ymd => ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'][new Date(`${ymd}T12:00:00Z`).getUTCDay()];
const msgWhen = iso => iso ? new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(',', ' às') : '';
const msgHue = s => [...String(s || '')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 17);
const msgAv = (name, cls = '') => /\p{L}/u.test(String(name || '')) ? `<span class="mg-av ${cls}" style="--h:${msgHue(name)}" aria-hidden="true">${esc(initials(name))}</span>`
  : `<span class="mg-av is-empty ${cls}" aria-hidden="true">${icon('phone')}</span>`;
const msgPlural = (n, one, many) => `${n}\u00a0${n === 1 ? one : many}`; // espaço fixo: número e palavra nunca se separam na quebra
const msgReduced = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const msgTop = () => window.scrollTo({ top: 0, behavior: msgReduced() ? 'auto' : 'smooth' });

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
      db.from('whatsapp_outbox').select('id,payment_id,athlete_id,stage,campaign,run_key,phone,status,error,created_at,sent_at,delivered_at,read_at').gte('created_at', from).order('created_at').limit(5000),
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
  const outBy = new Map(MSG.outbox.filter(o => o.payment_id).map(o => [`${o.payment_id}|${o.stage}`, o]));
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
      const sent = stages.filter(s => s.o && MSG_SENT.has(s.o.status));
      const sum = MC.isPaid(ch) ? 'paid' : stages.some(s => s.o?.status === 'failed') ? 'failed' : sent.length ? 'sent'
        : p.ok && stages.some(s => ['planned', 'today'].includes(s.state)) ? 'planned' : !p.ok && !['paid', 'closed', 'card', 'pixauto', 'kind'].includes(p.reason) ? 'blocked' : 'none';
      items.push({ r, ch, who, consent, p, eff, moved: eff !== String(ch.due_date).slice(0, 10), stages, sent, sum });
    }
  }
  return { m, month, cfg, today, items, _contract: base._contract };
}

/* ─── Página: herói do Arko, abas e corpo ─── */
function renderMessaging() {
  if (!MSG.loaded && !MSG.loading) msgLoad();
  if (MSG.loaded && MSG.loadedMonth !== msgMonth() && !MSG.loading) msgLoad(true);
  if (MSG.tab === 'check') MSG.tab = 'overview';
  const banner = viewBanner('messaging');
  if (MSG.error) return `${banner}<div class="mg"><div class="banner warn">${icon('alert')}<span>${esc(MSG.error)}</span>
    <button class="btn sm" data-act="msg-reload">${icon('refresh')} Tentar de novo</button></div></div>`;
  if (!MSG.loaded || !MENS.loaded) return `${banner}${msgSkeleton()}`;
  const M = msgModel(), key = `${MSG.tab}|${M.month}`, enter = MSG.animKey !== key;
  MSG.animKey = key;
  const missing = MSG.missing ? `<div class="banner note">${icon('info')}<span>A mensageria ainda não foi instalada no banco (migração 123). A página mostra o que o Arko faria com a configuração padrão; salvar fica disponível depois da instalação.</span></div>` : '';
  const body = MSG.tab === 'status' ? msgStatus(M) : MSG.tab === 'camps' ? msgCamps(M) : MSG.tab === 'consent' ? msgConsent(M)
    : MSG.tab === 'inbox' ? msgInbox(M) : MSG.tab === 'settings' ? msgSettingsTab(M) : msgOverview(M);
  requestAnimationFrame(() => msgAfterRender(enter));
  return `${banner}<div class="mg${enter && !msgReduced() ? ' mg-enter' : ''}">${missing}${msgHero(M)}${msgTabs(M)}
    <div class="mg-body" role="tabpanel" id="mgPanel" aria-labelledby="mgTab-${MSG.tab}">${body}</div></div>`;
}
function msgSkeleton() {
  const stat = '<div class="mg-stat"><span class="mg-skel" style="width:60%"></span><span class="mg-skel mg-skel-lg" style="width:40%"></span><span class="mg-skel" style="width:80%"></span></div>';
  return `<div class="mg mg-loading" aria-busy="true" aria-label="Carregando a mensageria"><div class="mg-hero"><div class="mg-hero-main">
    <span class="mg-skel mg-skel-av"></span><div class="mg-hero-txt"><span class="mg-skel" style="width:160px"></span><span class="mg-skel mg-skel-lg" style="width:220px"></span><span class="mg-skel" style="width:60%"></span></div></div>
    <div class="mg-stats">${stat.repeat(4)}</div></div>
    <div class="mg-ov"><div class="panel mg-card"><span class="mg-skel mg-skel-block"></span></div><div class="panel mg-card"><span class="mg-skel mg-skel-block"></span></div></div></div>`;
}
// Depois de cada desenho: a tinta da aba desliza da aba anterior, os números contam na entrada e a barra de salvar sobe
function msgAfterRender(enter) {
  const tabs = $('.mg-tabs'), on = tabs?.querySelector('[aria-selected="true"]'), ink = tabs?.querySelector('.mg-ink');
  if (on && ink) {
    const to = { x: on.offsetLeft, w: on.offsetWidth }, from = MSG.ink || to;
    ink.style.transition = 'none'; ink.style.transform = `translateX(${from.x}px)`; ink.style.width = `${from.w}px`;
    void ink.offsetWidth;
    if (!msgReduced()) ink.style.transition = '';
    ink.style.transform = `translateX(${to.x}px)`; ink.style.width = `${to.w}px`;
    MSG.ink = to;
  }
  if (enter && !msgReduced()) $$('.mg [data-count]').forEach(el => {
    const to = Number(el.dataset.count) || 0, t0 = performance.now(), dur = 700;
    if (!to) return;
    const step = t => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = Math.round(to * e).toLocaleString('pt-BR'); if (k < 1) requestAnimationFrame(step); };
    el.textContent = '0'; requestAnimationFrame(step);
  });
  const bar = $('.mg-savebar');
  if (bar) { const dirty = bar.dataset.dirty === '1'; if (dirty && !MSG.barShown) { void bar.offsetWidth; bar.classList.add('on'); } MSG.barShown = dirty; }
  else MSG.barShown = false;
}

function msgHero(M) {
  const c = M.cfg, saved = c.mode, edit = canEdit('messaging') && !MSG.missing, draftMode = MSG.draft?.mode;
  const st = { off: ['Desligado', 'Nenhuma mensagem sai. Tudo abaixo mostra o que o Arko faria se estivesse ligado.'],
    test: ['Em teste', `Só ${msgPlural(c.test_numbers.length, 'número de teste recebe', 'números de teste recebem')}, com as cobranças reais desses números.`],
    live: ['Ligado', `Envia das ${c.send_hour_from}h às ${c.send_hour_to}h para ${c.require_optin ? 'quem tem aceite' : 'todos que não recusaram'}.`] }[saved] || ['Desligado', ''];
  const seg = MSG_MODES.map(([v, l, t, ic]) => `<button type="button" role="radio" aria-checked="${saved === v}" class="${saved === v ? 'on' : ''}${draftMode && draftMode !== saved && draftMode === v ? ' is-draft' : ''}"
      data-act="msg-mode-go" data-v="${v}" ${edit ? '' : 'disabled'} title="${esc(t)}">${icon(ic)}<span>${l}</span></button>`).join('');
  return `<header class="mg-hero is-${saved}">
    <div class="mg-hero-main">
      <span class="mg-avatar" aria-hidden="true">${icon('whatsapp')}<i class="mg-pulse"></i></span>
      <div class="mg-hero-txt"><span class="mg-eyebrow">Mensageria · WhatsApp oficial da Apollo</span>
        <h1>Arko <span class="mg-state"><i></i>${st[0]}</span></h1><p>${st[1]}</p></div>
      <div class="mg-hero-act"><div class="mg-seg" role="radiogroup" aria-label="Modo do Arko">${seg}</div>
        <button class="btn mg-ibtn" data-act="msg-reload" title="Atualizar" aria-label="Atualizar">${icon('refresh')}</button></div>
    </div>
    ${msgStats(M)}</header>`;
}
function msgReach(M) {
  const E = MSG.engine, payers = msgPayers(M), test = new Set(M.cfg.test_numbers.map(n => E.normalizePhone(n)));
  const apt = payers.filter(x => x.c?.status !== 'out' && (M.cfg.mode === 'test' ? test.has(x.phone) : x.c?.status === 'in' || M.cfg.require_optin === false));
  return { payers, apt };
}
function msgNext(M) {
  const all = M.items.flatMap(x => x.stages.filter(s => ['planned', 'today'].includes(s.state)).map(s => ({ x, s })));
  if (!all.length) return null;
  const date = all.reduce((d, a) => (a.s.date < d ? a.s.date : d), all[0].s.date), same = all.filter(a => a.s.date === date);
  return { date, n: same.length, stage: same[0].s.stage };
}
function msgStats(M) {
  const E = MSG.engine, open = M.items.filter(x => MC.isOpen(x.ch)).length, paid = M.items.filter(x => MC.isPaid(x.ch)).length;
  const msgs = M.items.flatMap(x => x.stages.filter(s => s.o)), sent = msgs.filter(s => MSG_SENT.has(s.o.status)), seen = sent.filter(s => s.o.status !== 'sent').length;
  const { payers, apt } = msgReach(M), pct = payers.length ? Math.round(apt.length / payers.length * 100) : 0, next = msgNext(M);
  const monthName = MC.monthName(`${M.month}-01`);
  const stat = (tab, ic, label, value, sub, extra = '', tone = '') => `<button type="button" class="mg-stat ${tone}" data-act="msg-tab" data-tab="${tab}">
      <span class="mg-stat-l">${icon(ic)}${label}</span><strong>${value}</strong><small>${sub}</small>${extra}<span class="mg-stat-go">${icon('arrow')}</span></button>`;
  return `<div class="mg-stats">
    ${stat('status', 'money', `Cobranças em ${esc(monthName)}`, `<span data-count="${M.items.length}">${M.items.length}</span>`,
      M.items.length ? `${open} em aberto · ${paid} ${paid === 1 ? 'paga' : 'pagas'}` : 'Nenhuma cobrança gerada no mês')}
    ${stat('consent', 'users', 'Contatos que podem receber', `<span data-count="${apt.length}">${apt.length}</span><em>de ${payers.length}</em>`,
      M.cfg.mode === 'test' ? 'No modo teste, só os números de teste' : `${pct}% dos contatos, com aceite ou contrato`,
      `<span class="mg-meter" style="--p:${pct}%"><i></i></span>`, pct < 60 ? 'is-warn' : '')}
    ${stat('status', 'whatsapp', 'Avisos enviados', `<span data-count="${sent.length}">${sent.length}</span>`,
      sent.length ? `${Math.round(seen / sent.length * 100)}% entregues ou lidos` : `Nenhum aviso enviado em ${esc(monthName)}`)}
    ${stat('status', 'calendar', M.cfg.mode === 'off' ? 'Próximo envio, se ligado' : 'Próximo envio',
      next ? `<span class="mg-nowrap">${msgWeekday(next.date)} ${msgDay(next.date)}</span>` : '—',
      next ? `${esc(E.STAGE_LABEL[next.stage])} · ${msgPlural(next.n, 'cobrança', 'cobranças')}` : 'Nada previsto neste mês', '', next ? 'is-info' : '')}
  </div>`;
}
function msgDirty() {
  if (!MSG.draft) return false;
  const pick = s => JSON.stringify({ ...s, test_numbers: (s.test_numbers || []).map(n => MSG.engine.normalizePhone(n) || n), updated_at: null, updated_by: null, id: null });
  return pick(MSG.draft) !== pick(msgSettings());
}
function msgTabs(M) {
  const att = msgChecks(M).filter(c => c.level === 'bad' || c.level === 'warn').length;
  const week = MSG.inbound.filter(i => Date.now() - Date.parse(i.received_at) < 7 * 864e5).length;
  const badge = id => id === 'overview' && att ? `<span class="mg-badge is-bad">${att}</span>` : id === 'status' && M.items.length ? `<span class="mg-badge">${M.items.length}</span>`
    : id === 'inbox' && week ? `<span class="mg-badge is-info">${week}</span>` : id === 'settings' && msgDirty() ? '<span class="mg-dirty" title="Alterações não salvas"></span>' : '';
  return `<nav class="mg-tabs" role="tablist" aria-label="Seções da mensageria">${MSG_TABS.map(([id, l, ic]) => `<button role="tab" id="mgTab-${id}" aria-controls="mgPanel" aria-selected="${MSG.tab === id}" tabindex="${MSG.tab === id ? 0 : -1}"
      class="${MSG.tab === id ? 'on' : ''}" data-act="msg-tab" data-tab="${id}">${icon(ic)}<span>${l}</span>${badge(id)}</button>`).join('')}<span class="mg-ink" aria-hidden="true"></span></nav>`;
}

/* ─── Visão geral ─── */
function msgOverview(M) {
  return `<div class="mg-ov"><div class="mg-col">${msgJourney(M)}${msgFunnel(M)}</div><div class="mg-col">${msgAttention(M)}${msgReplies(M)}</div></div>`;
}
function msgJourney(M) {
  const E = MSG.engine, groups = new Map();
  for (const x of M.items) { if (!groups.has(x.eff)) groups.set(x.eff, []); groups.get(x.eff).push(x); }
  const monthName = MC.monthName(`${M.month}-01`);
  if (!groups.size) return `<section class="panel mg-card mg-journey"><div class="mg-card-h"><span class="mg-card-ic">${icon('calendar')}</span><div><h2>Jornada do aviso</h2>
    <p>Nenhuma cobrança gerada em ${esc(monthName)}. O Arko só avisa cobranças que já existem no Asaas.</p></div></div></section>`;
  const [eff, list] = [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))[0];
  const others = M.items.length - list.length, dates = list[0].stages.map(s => s.date), today = M.today, off = M.cfg.mode === 'off';
  const nodes = E.STAGES.map((stage, i) => {
    const on = M.cfg.stages.includes(stage), date = dates[i], at = x => x.stages[i];
    const sent = list.filter(x => at(x).o && MSG_SENT.has(at(x).o.status)).length, failed = list.filter(x => at(x).o?.status === 'failed').length;
    const ahead = list.filter(x => ['planned', 'today'].includes(at(x).state)).length, missed = list.filter(x => at(x).state === 'missed').length;
    const when = date < today ? 'past' : date === today ? 'now' : 'next';
    const cap = !on ? 'Etapa desligada' : when === 'past' ? (sent ? `${msgPlural(sent, 'enviada', 'enviadas')}${failed ? ` · ${failed} com falha` : ''}` : missed ? msgPlural(missed, 'não enviada', 'não enviadas') : 'Nada a enviar')
      : ahead ? (off ? `${ahead} seriam avisadas` : msgPlural(ahead, 'prevista', 'previstas')) : 'Nada a enviar';
    const tone = !on ? 'is-off' : failed ? 'is-bad' : when === 'past' ? (sent ? 'is-ok' : missed ? 'is-warn' : 'is-idle') : when === 'now' ? 'is-now' : ahead ? 'is-plan' : 'is-idle';
    return `<li class="mg-jn ${tone}" style="--i:${i}"><span class="mg-jn-dot">${icon(tone === 'is-ok' ? 'check' : tone === 'is-off' ? 'x' : E.isOverdueStage(stage) ? 'alert' : 'bell')}</span>
      <b>${esc(E.STAGE_LABEL[stage])}</b><small class="mg-nowrap">${msgWeekday(date)} ${msgDay(date)}</small><em>${esc(cap)}</em>
      <span class="mg-jn-kind">${E.isOverdueStage(stage) ? 'Alerta de atraso' : 'Lembrete'}</span></li>`;
  }).join('');
  // Posição de hoje na trilha: os nós ficam em 12,5% · 37,5% · 62,5% · 87,5%
  let pos;
  if (today < dates[0]) pos = 2; else if (today > dates[3]) pos = 98; else if (today === dates[3]) pos = 87.5;
  else { const i = dates.findIndex((d, k) => today >= d && today < dates[k + 1]), span = (Date.parse(dates[i + 1]) - Date.parse(dates[i])) || 1; pos = 12.5 + 25 * (i + (Date.parse(today) - Date.parse(dates[i])) / span); }
  const paidN = list.filter(x => MC.isPaid(x.ch)).length, paidPct = Math.round(paidN / list.length * 100);
  return `<section class="panel mg-card mg-journey"><div class="mg-card-h"><span class="mg-card-ic">${icon('calendar')}</span><div><h2>Jornada do aviso</h2>
      <p>Vencimento em <b class="mg-nowrap">${msgWeekday(eff)} ${msgDay(eff)}</b> · ${msgPlural(list.length, 'cobrança', 'cobranças')}${others ? ` · mais ${others} com outro vencimento` : ''}</p></div>
      ${list.some(x => x.moved) ? '<span class="tag nodot st-pendente" title="Vencimento em fim de semana ou feriado: pelo contrato, paga-se no dia útil seguinte sem atraso">Dia útil seguinte</span>' : ''}</div>
    <div class="mg-jt" style="--today:${pos}%"><span class="mg-jt-rail"><i></i></span><span class="mg-jt-today"><b>Hoje</b><small>${msgDay(today)}</small></span><ol>${nodes}</ol></div>
    <div class="mg-jpaid"><span>${icon('checks')}<b>${paidN}</b>&nbsp;de ${list.length} já pagas</span><span class="mg-meter is-ok" style="--p:${paidPct}%"><i></i></span><b>${paidPct}%</b></div></section>`;
}
function msgFunnel(M) {
  const it = M.items, total = it.length;
  if (!total) return '';
  const wa = it.filter(x => x.who.phone), ok = wa.filter(x => x.consent?.status === 'in' || (M.cfg.mode === 'test' && x.p.reason !== 'testonly'));
  const told = it.filter(x => x.sent.length), paid = told.filter(x => MC.isPaid(x.ch));
  const steps = [['Cobranças do mês', total, 'money', ''], ['Com WhatsApp válido', wa.length, 'phone', `${total - wa.length} sem celular ou com telefone fixo`],
    ['Com aceite', ok.length, 'check', `${wa.length - ok.length} sem aceite ou que recusaram`], ['Avisadas pelo Arko', told.length, 'whatsapp', M.cfg.mode === 'off' ? 'O Arko está desligado' : ''],
    ['Pagas depois do aviso', paid.length, 'checks', '']];
  const drop = (d, i, n) => !d ? '' : (i === 1 || i === 2) && steps[i - 1][1] > n ? `<button type="button" class="mg-fn-drop" data-act="${i === 1 ? 'msg-filter' : 'msg-tab'}" ${i === 1 ? 'data-f="blocked"' : 'data-tab="consent"'}>${icon('alert')}${esc(d)}</button>`
    : i === 3 ? `<span class="mg-fn-drop is-muted">${icon('power')}${esc(d)}</span>` : '';
  return `<section class="panel mg-card"><div class="mg-card-h"><span class="mg-card-ic">${icon('filter')}</span><div><h2>Do cadastro ao pagamento</h2>
      <p>Quantas cobranças de ${esc(MC.monthName(`${M.month}-01`))} passam por cada etapa do Arko.</p></div></div>
    <ol class="mg-funnel">${steps.map(([l, n, ic, d], i) => `<li style="--p:${Math.max(n / total * 100, n ? 3 : 0)}%;--i:${i}"><span class="mg-fn-l">${icon(ic)}${l}</span>
      <span class="mg-fn-bar"><i></i></span><b>${n}</b><small>${Math.round(n / total * 100)}%</small>${drop(d, i, n)}</li>`).join('')}</ol></section>`;
}
function msgAttention(M) {
  const all = msgChecks(M), top = all.filter(c => c.level === 'bad' || c.level === 'warn'), rest = all.filter(c => !top.includes(c));
  const ic = { bad: 'alert', warn: 'alert', info: 'info', ok: 'check' };
  const card = c => `<li class="mg-att is-${c.level}"><span class="mg-att-ic">${icon(ic[c.level])}</span><div><b>${esc(c.title)}</b><p>${esc(c.text)}</p>
      ${c.list.length ? `<div class="mg-names">${c.list.slice(0, 5).map(n => `<span>${msgAv(n, 'xs')}${esc(String(n).split(' ')[0])}</span>`).join('')}${c.list.length > 5 ? `<span class="mg-more-n" title="${esc(c.list.slice(5).join(', '))}">+${c.list.length - 5}</span>` : ''}</div>` : ''}
      ${c.action ? `<button class="mg-link" data-act="msg-tab" data-tab="${c.action[0]}">${esc(c.action[1])}${icon('arrow')}</button>` : ''}</div></li>`;
  return `<section class="panel mg-card"><div class="mg-card-h"><span class="mg-card-ic ${top.length ? 'is-bad' : 'is-ok'}">${icon(top.length ? 'alert' : 'check')}</span><div><h2>${top.length ? 'Precisa de atenção' : 'Tudo em ordem'}</h2>
      <p>${top.length ? `${msgPlural(top.length, 'ponto', 'pontos')} entre Mensalidades e mensageria para acertar.` : 'Mensalidades e mensageria estão alinhadas.'}</p></div></div>
    ${top.length ? `<ul class="mg-atts">${top.map(card).join('')}</ul>` : `<div class="mg-allgood">${icon('check')}<span>Nenhuma pendência agora</span></div>`}
    ${rest.length ? `<details class="mg-fold"><summary>${icon('down')}Outras observações <span class="mg-badge">${rest.length}</span></summary><ul class="mg-atts">${rest.map(card).join('')}</ul></details>` : ''}</section>`;
}
function msgReplies(M) {
  const E = MSG.engine, names = msgPhoneNames(M), last = MSG.inbound.slice(0, 4);
  return `<section class="panel mg-card"><div class="mg-card-h"><span class="mg-card-ic">${icon('chat')}</span><div><h2>Últimas respostas</h2><p>O que escreveram para o número do Arko.</p></div>
      ${MSG.inbound.length ? `<button class="mg-link" data-act="msg-tab" data-tab="inbox">Ver todas${icon('arrow')}</button>` : ''}</div>
    ${last.length ? `<ul class="mg-mini-chat">${last.map(i => { const who = i.name || E.formatPhone(i.phone) || i.phone, at = names.get(E.phoneKey(i.phone)), intent = E.optinIntent(i.body);
      return `<li>${msgAv(who, 'sm')}<div><span class="mg-mini-h"><b>${esc(who)}</b><small>${esc(msgWhen(i.received_at))}</small></span>
        <p>${esc(i.body || `(${i.type})`)}</p>${intent ? `<span class="mg-pill ${intent === 'out' ? 'is-bad' : 'is-ok'}">${intent === 'out' ? 'Pediu para sair' : 'Voltou a aceitar'}</span>` : at ? `<small class="muted">${esc(at.join(', '))}</small>` : ''}</div></li>`; }).join('')}</ul>`
      : `<div class="mg-quiet">${icon('chat')}<span>Nenhuma resposta nos últimos 45 dias.</span></div>`}</section>`;
}
function msgPhoneNames(M) {
  const E = MSG.engine, by = new Map();
  for (const r of M.m.rows) { const k = E.phoneKey(r.phone); if (k) { if (!by.has(k)) by.set(k, []); by.get(k).push(r.a.name); } }
  return by;
}

/* ─── Cobranças ─── */
const MSG_SUM = { failed: ['Falhou', 'is-bad', 'alert'], blocked: ['Não recebe', 'is-warn', 'ban'], planned: ['Previsto', 'is-info', 'clock'], sent: ['Avisado', 'is-ok', 'checks'],
  none: ['Sem aviso', '', 'x'], paid: ['Paga', 'is-ok', 'check'] };
const MSG_FILTERS = [['', 'Todas'], ['planned', 'Previstas'], ['sent', 'Avisadas'], ['blocked', 'Não recebem'], ['failed', 'Falhas'], ['paid', 'Pagas']];
const MSG_ORDER = { failed: 0, blocked: 1, planned: 2, sent: 3, none: 4, paid: 5 };
function msgMonths() {
  const list = Array.from({ length: 12 }, (_, i) => `${SEASON.year}-${pad(i + 1)}`);
  return [...new Set([...list, mensToday().slice(0, 7), msgMonth()])].sort();
}
function msgNode(s) {
  const E = MSG.engine, label = E.STAGE_LABEL[s.stage], date = `${msgWeekday(s.date)} ${msgDay(s.date)}`, o = s.o;
  const map = { planned: ['Prevista', 'is-plan', ''], today: ['Sai hoje', 'is-now', ''], missed: ['Não enviada', 'is-warn', 'x'], blocked: ['Não vai sair', 'is-idle', ''],
    none: ['Não enviada', 'is-idle', ''], off: ['Etapa desligada', 'is-off', ''] };
  const [l, cls, ic] = o ? [MSG_OUT[o.status]?.[0] || o.status, o.status === 'failed' ? 'is-bad' : MSG_SENT.has(o.status) ? 'is-ok' : 'is-plan', MSG_OUT[o.status]?.[1] || ''] : map[s.state];
  const when = o ? msgWhen(o.read_at || o.delivered_at || o.sent_at || o.created_at) : '';
  const tip = `${label} · ${date}\n${l}${when ? ` · ${when}` : ''}${o?.error ? ` · ${o.error}` : ''}`;
  return `<i class="mg-n ${cls}" data-tip="${esc(tip)}" aria-label="${esc(tip.replace('\n', ': '))}" role="img">${ic ? icon(ic) : ''}</i>`;
}
function msgConsentMini(x) {
  if (!x.who.phone) return '';
  const c = x.consent;
  return c?.status === 'in' ? `<span class="mg-cs is-in" title="${c.source === 'contract' ? 'Aceite pelo contrato 2027' : 'Aceite registrado'}">${icon(c.source === 'contract' ? 'file' : 'check')}${c.source === 'contract' ? 'Contrato' : 'Aceite'}</span>`
    : c?.status === 'out' ? `<span class="mg-cs is-out">${icon('ban')}Recusou</span>` : `<span class="mg-cs">${icon('info')}Sem aceite</span>`;
}
function msgOutcome(x, M) {
  const E = MSG.engine, [l, cls, ic] = MSG_SUM[x.sum];
  let sub = '';
  if (x.sum === 'paid') sub = x.sent.length ? 'depois do aviso' : x.ch.paid_at ? `em ${msgDay(String(x.ch.paid_at).slice(0, 10))}` : '';
  else if (x.sum === 'sent') { const o = x.sent.at(-1).o; sub = `${MSG_OUT[o.status][0].toLowerCase()} ${msgWhen(o.read_at || o.delivered_at || o.sent_at)}`; }
  else if (x.sum === 'planned') { const n = x.stages.find(s => ['today', 'planned'].includes(s.state)); sub = n ? `${M.cfg.mode === 'off' ? 'seria em' : n.state === 'today' ? 'sai hoje,' : 'em'} ${msgWeekday(n.date)} ${msgDay(n.date)}` : ''; }
  else if (x.sum === 'failed') sub = x.stages.find(s => s.o?.status === 'failed')?.o?.error || 'erro no envio';
  else sub = E.REASONS[x.p.reason] || '';
  return `<span class="mg-pill ${cls}">${icon(ic)}${l}</span>${sub ? `<small>${esc(sub)}</small>` : ''}`;
}
function msgStatus(M) {
  const E = MSG.engine, q = MSG.q.trim().toLocaleLowerCase('pt-BR');
  const list = M.items.filter(x => (!MSG.f || x.sum === MSG.f) && (!q || `${x.r.a.name} ${x.r.payer}`.toLocaleLowerCase('pt-BR').includes(q)))
    .sort((a, b) => MSG_ORDER[a.sum] - MSG_ORDER[b.sum] || a.eff.localeCompare(b.eff) || a.r.a.name.localeCompare(b.r.a.name, 'pt-BR'));
  const months = msgMonths(), mi = months.indexOf(M.month);
  const count = f => M.items.filter(x => !f || x.sum === f).length;
  const rows = list.map((x, i) => `<div class="mg-row is-${x.sum}" role="row" data-act="msg-charge" data-id="${esc(x.ch.id)}" tabindex="0" style="--i:${Math.min(i, 14)}">
      <div class="mg-c-who" role="cell">${msgAv(x.r.a.name)}<div><b>${esc(x.r.a.name)}</b><small>${esc(teamOf(x.r.a.teamId)?.name || 'Sem equipe')}</small></div></div>
      <div class="mg-c-to" role="cell"><span>${esc(x.r.payer)}${x.r.minor ? ' <small class="muted">· responsável</small>' : ''}</span>
        <small>${x.who.phone ? `<span class="mg-nowrap">${esc(E.formatPhone(x.who.phone))}</span>${msgConsentMini(x)}` : `<span class="mg-cs is-warn">${icon('phone')}${esc(E.REASONS[x.p.reason === 'landline' ? 'landline' : 'nophone'])}</span>`}</small></div>
      <div class="mg-c-val" role="cell"><b class="mg-nowrap">${money(x.ch.value_cents || 0)}</b><small><span class="mg-nowrap">vence ${msgDay(x.eff)}</span>${x.moved ? `<span class="mg-moved" title="Vencimento original em ${msgWeekday(String(x.ch.due_date).slice(0, 10))} ${msgDay(String(x.ch.due_date).slice(0, 10))}: pelo contrato, paga-se no dia útil seguinte sem atraso">dia útil</span>` : ''}${mensChargeTag(x.ch, M.today)}</small></div>
      <div class="mg-c-track" role="cell"><span class="mg-track">${x.stages.map(msgNode).join('')}</span></div>
      <div class="mg-c-out" role="cell">${msgOutcome(x, M)}</div>
      <span class="mg-c-go" aria-hidden="true">${icon('right')}</span></div>`).join('');
  return `<section class="panel mg-card mg-list-card">
    <div class="mg-toolbar">
      <div class="mg-month" role="group" aria-label="Mês"><button class="mg-step" data-act="msg-month" data-step="-1" ${mi <= 0 ? 'disabled' : ''} aria-label="Mês anterior">${icon('left')}</button>
        <select data-msg="month" aria-label="Mês">${months.map(k => `<option value="${k}" ${k === M.month ? 'selected' : ''}>${esc(mensMonthLabel(k))}</option>`).join('')}</select>
        <button class="mg-step" data-act="msg-month" data-step="1" ${mi >= months.length - 1 ? 'disabled' : ''} aria-label="Próximo mês">${icon('right')}</button></div>
      <label class="mg-search">${icon('search')}<input type="search" placeholder="Buscar atleta ou responsável" value="${esc(MSG.q)}" data-msg="q" aria-label="Buscar atleta ou responsável"></label>
      <div class="mg-chips" role="group" aria-label="Filtrar">${MSG_FILTERS.map(([f, l]) => { const n = count(f); return `<button class="mg-chip ${MSG.f === f ? 'on' : ''}${f ? ` ${MSG_SUM[f][1]}` : ''}" data-act="msg-filter" data-f="${f}" aria-pressed="${MSG.f === f}" ${n || MSG.f === f ? '' : 'disabled'}>${f ? '<i class="mg-dot"></i>' : ''}${l}<span>${n}</span></button>`; }).join('')}</div>
    </div>
    ${list.length ? `<div class="mg-rows" role="table" aria-label="Cobranças do mês e avisos do Arko">
      <div class="mg-row mg-row-h" role="row"><span role="columnheader">Atleta</span><span role="columnheader">Quem recebe</span><span role="columnheader">Cobrança</span>
        <span role="columnheader" class="mg-c-track"><span class="mg-track-h" title="3 dias antes · no vencimento · 1 dia depois · 7 dias depois"><i>−3</i><i>Venc.</i><i>+1</i><i>+7</i></span></span><span role="columnheader">Arko</span><span></span></div>
      ${rows}</div>`
      : `<div class="mg-empty">${icon(M.items.length ? 'search' : 'money')}<b>${M.items.length ? 'Nada neste filtro' : `Nenhuma cobrança em ${esc(MC.monthName(`${M.month}-01`))}`}</b>
        <p>${M.items.length ? 'Troque o filtro ou limpe a busca.' : 'As cobranças do mês aparecem aqui assim que são geradas em Mensalidades.'}</p>
        ${MSG.f || MSG.q ? '<button class="btn sm" data-act="msg-clear">Limpar filtros</button>' : ''}</div>`}
    <p class="mg-foot">${icon('info')}<span>As etapas contam do vencimento efetivo: vencimento em fim de semana ou feriado passa para o dia útil seguinte, como no contrato. Passe o mouse nos pontos para ver cada aviso; clique na linha para abrir a cobrança.</span></p></section>`;
}

/* ─── Disparos da administração (além das cobranças) ─── */
const MSG_AUD = { payers: 'Responsáveis e atletas adultos', coaches: 'Técnicos', admins: 'Administração' };
const MSG_CAMP_LOOK = { uniform_open: ['shirt', 'violet'], uniform_closing: ['shirt', 'warn'], coach_hours: ['clock', 'teal'], admin_digest: ['chart', 'info'] };
function msgCamp(kind) {
  const E = MSG.engine, row = MSG.camps.find(c => c.kind === kind);
  return { ...E.CAMPAIGN_DEFAULT, template: E.CAMPAIGNS[kind].template, ...(row || {}), ...(MSG.campDraft[kind] || {}), kind };
}
function msgCampAudience(kind, M, numbers = []) {
  const E = MSG.engine, cfg = M.cfg, def = E.CAMPAIGNS[kind], seen = new Set(), out = { ok: 0, no: 0, names: [], okNames: [] };
  let people = [];
  if (def.audience === 'payers') {
    const per = MSG.periods.find(p => p.status === 'aberto'), teams = new Set(per?.team_ids || []);
    people = M.m.rows.filter(r => (!teams.size || teams.has(r.a.teamId)) && !(kind === 'uniform_closing' && MSG.ordered.has(r.a.id))).map(r => ({ name: r.payer, phone: E.normalizePhone(r.phone), staff: false }));
  } else if (def.audience === 'coaches') people = (typeof COACHES !== 'undefined' ? COACHES : []).map(c => ({ name: c.name, phone: E.normalizePhone(c.phone), staff: true }));
  else people = [...MSG.admins.map(a => ({ name: a.full_name, phone: E.normalizePhone(a.phone), staff: true })), ...numbers.map(n => ({ name: E.formatPhone(E.normalizePhone(n)) || n, phone: E.normalizePhone(n), staff: true }))];
  for (const p of people) {
    if (p.phone && seen.has(p.phone)) continue; if (p.phone) seen.add(p.phone);
    const why = E.campaignAllowed({ phone: p.phone, consent: msgConsentOf(M, p.phone)?.status, settings: cfg, staff: p.staff });
    if (why) { out.no++; out.names.push(p.name); } else { out.ok++; out.okNames.push(p.name); }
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
// Como a mensagem chega no celular de quem recebe: conversa com a Apollo, balão com a hora e os links destacados
function msgPhone(text, { foot = '', time = '09:00', compact = false } = {}) {
  const body = esc(text).replace(/(https?:\/\/[^\s]+?)([.,;]?)(?=\s|$)/g, '<span class="mg-wa-link">$1</span>$2');
  return `<div class="mg-wa${compact ? ' is-compact' : ''}"><div class="mg-wa-bar"><span class="mg-wa-av">A</span><div><b>Apollo Voleibol</b><small>Conta comercial</small></div></div>
    <div class="mg-wa-body"><div class="mg-wa-msg">${body}${foot ? `<small class="mg-wa-foot">${esc(foot)}</small>` : ''}<span class="mg-wa-time">${time}</span></div></div></div>`;
}
function msgCamps(M) {
  const E = MSG.engine, edit = canEdit('messaging') && !MSG.missing, dis = edit ? '' : 'disabled';
  const open = MSG.periods.find(p => p.status === 'aberto');
  const cards = Object.entries(E.CAMPAIGNS).map(([kind, def], idx) => {
    const c = msgCamp(kind), aud = msgCampAudience(kind, M, c.numbers || []), [ic, tone] = MSG_CAMP_LOOK[kind] || ['whatsapp', 'info'];
    const dirty = !!MSG.campDraft[kind] && Object.keys(MSG.campDraft[kind]).length > 0;
    const period = def.trigger === 'event' ? open || MSG.periods[0] : null;
    const params = E.campaignParams(kind, { firstName: def.audience === 'admins' ? '' : 'Carla' }, { today: M.today, period: period || { title: 'Uniformes 2027', closes_on: M.today }, digest: msgCampDigest(M), lead_days: c.lead_days });
    const sent = MSG.outbox.filter(o => o.campaign === kind), last = sent.at(-1);
    const runNow = def.trigger === 'event' && !open ? 'Nenhum período de uniformes aberto' : M.cfg.mode === 'off' ? 'O Arko está desligado' : !aud.ok ? 'Ninguém pode receber agora' : '';
    const sel = (k, opts, cur, label, fmt = n => n) => `<select class="mg-inline-sel" data-mgc="${kind}" data-k="${k}" aria-label="${label}" ${dis}>${opts.map(n => `<option value="${n}" ${cur === n ? 'selected' : ''}>${fmt(n)}</option>`).join('')}</select>`;
    const sched = def.trigger === 'monthly'
      ? `Todo dia ${sel('day', Array.from({ length: 28 }, (_, i) => i + 1), c.day, 'Dia do mês')} a partir das ${sel('hour', Array.from({ length: 14 }, (_, i) => i + 7), c.hour, 'Hora', h => `${pad(h)}h`)}`
        + (kind === 'coach_hours' ? `, com prazo de ${sel('lead_days', [1, 2, 3, 5], c.lead_days, 'Prazo em dias')} dia(s) para conferir` : '')
      : kind === 'uniform_closing' ? `${sel('lead_days', [1, 2, 3, 5, 7], c.lead_days, 'Dias antes')} dia(s) antes de o período fechar, só para quem ainda não pediu`
      : `Logo depois que um período é aberto em Cadastros → Uniformes${open ? ` · aberto agora: <b>${esc(open.title)}</b>` : ''}`;
    const extra = kind === 'admin_digest' ? `<label class="mg-field"><span>Outros números, além dos administradores</span><textarea class="mg-input" rows="2" data-mgc="${kind}" data-k="numbers" placeholder="Um por linha, com DDD" ${dis}>${esc((c.numbers || []).map(n => E.formatPhone(n) || n).join('\n'))}</textarea></label>` : '';
    const lastTxt = last ? `Último em ${esc(msgWhen(last.sent_at || last.created_at))} · ${msgPlural(sent.filter(o => o.run_key === last.run_key && MSG_SENT.has(o.status)).length, 'enviada', 'enviadas')}` : 'Ainda não disparado';
    return `<article class="panel mg-camp tone-${tone} ${c.enabled ? 'is-on' : ''}" style="--i:${idx}">
      <header><span class="mg-camp-ic">${icon(ic)}</span><div><h2>${esc(def.label)}</h2><p>${esc(def.when)}.</p></div>
        <label class="mg-switch" title="${c.enabled ? 'Sai sozinho no momento certo' : 'Só sai com “Disparar agora”'}"><input type="checkbox" role="switch" data-mgc="${kind}" data-k="enabled" ${c.enabled ? 'checked' : ''} ${dis}><span class="mg-sw" aria-hidden="true"></span><span>Automático</span></label></header>
      <p class="mg-camp-when">${icon('calendar')}<span>${sched}</span></p>
      <div class="mg-camp-aud"><span class="mg-stack">${aud.okNames.slice(0, 4).map(n => msgAv(n, 'sm')).join('') || `<span class="mg-av sm is-empty">${icon('users')}</span>`}</span>
        <span><b>${msgPlural(aud.ok, 'pessoa recebe', 'pessoas recebem')}</b> · ${esc(MSG_AUD[def.audience])}${aud.no ? `<br><span class="mg-warn-t" title="${esc(aud.names.slice(0, 15).join(', '))}">${aud.no} sem WhatsApp, sem aceite ou fora do teste</span>` : ''}</span>
        <span class="mg-cat ${def.category === 'Marketing' ? 'is-mkt' : ''}" title="${def.category === 'Marketing' ? 'Categoria Marketing na Meta: custa mais por mensagem que Utilidade' : 'Categoria Utilidade na Meta: a mais barata'}">${esc(def.category)}</span></div>
      ${extra}
      ${msgPhone(E.renderCampaign(kind, params), { time: `${pad(def.trigger === 'monthly' ? c.hour : 9)}:00`, compact: true })}
      <details class="mg-adv"><summary>${icon('settings')}Modelo na Meta<code>${esc(c.template)}</code></summary><label class="mg-field"><span>Nome do modelo aprovado (igual ao cadastrado na Meta)</span>
        <input class="mg-input mono" data-mgc="${kind}" data-k="template" value="${esc(c.template)}" ${dis}></label></details>
      <footer><span class="mg-camp-last">${icon(last ? 'checks' : 'clock')}${lastTxt}${c.run_requested_at ? ' · disparo pedido, sai na próxima rodada' : ''}</span>
        ${runNow ? `<span class="mg-why">${icon('info')}${esc(runNow)}</span>` : ''}
        <span class="mg-camp-btns">${dirty ? `<button class="btn sm primary mg-pop" data-act="msg-camp-save" data-kind="${kind}" data-edit ${dis}>${icon('check')} Salvar</button>` : ''}
        <button class="btn sm mg-wa-btn" data-act="msg-camp-run" data-kind="${kind}" data-edit ${dis || (runNow ? 'disabled' : '')} title="${esc(runNow || 'Envia na próxima rodada do Arko (a cada 10 minutos, dentro do horário)')}">${icon('send')} Disparar agora</button></span></footer></article>`;
  }).join('');
  return `<div class="mg-intro">${icon('megaphone')}<p>Além das cobranças, o Arko envia avisos escolhidos pela administração. Cada um usa um modelo próprio aprovado na Meta, segue o modo do Arko e nunca vai para quem respondeu SAIR.</p></div>
    <section class="mg-camps">${cards}</section>`;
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

/* ─── Conferência: Mensalidades × mensageria (aparece na Visão geral) ─── */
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

/* ─── Contatos (aceites) ─── */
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
const MSG_CF = [['', 'Todos', ''], ['contract', 'Pelo contrato', 'is-ok'], ['in', 'Aceite registrado', 'is-ok2'], ['none', 'Sem registro', 'is-none'], ['out', 'Recusaram', 'is-bad']];
const msgCfOf = x => x.c?.status === 'in' ? (x.c.source === 'contract' ? 'contract' : 'in') : x.c?.status === 'out' ? 'out' : 'none';
function msgConsent(M) {
  const E = MSG.engine, q = MSG.oq.trim().toLocaleLowerCase('pt-BR'), all = msgPayers(M), cfg = msgSettings();
  const list = all.filter(x => (!MSG.cf || msgCfOf(x) === MSG.cf) && (!q || `${x.payer} ${x.athletes.join(' ')}`.toLocaleLowerCase('pt-BR').includes(q)));
  const n = k => all.filter(x => msgCfOf(x) === k).length, total = all.length || 1, withIn = n('contract') + n('in');
  const src = { whatsapp: 'pelo WhatsApp', admin: 'pela administração', portal: 'pela Área do Atleta' };
  const how = c => c.source === 'contract' ? 'Contrato 2027 aceito (cláusula 14.1)' : `${src[c.source] || c.source || ''} em ${msgWhen(c.updated_at)}${c.note ? ` · ${c.note}` : ''}`;
  const dis = MSG.missing ? 'disabled' : '', last = new Map();
  for (const i of MSG.inbound) { const k = E.phoneKey(i.phone); if (k && !last.has(k)) last.set(k, i); }
  const rows = list.map((x, i) => { const st = msgCfOf(x), r = last.get(x.k), body = String(r?.body || '');
    return `<li class="mg-contact" style="--i:${Math.min(i, 14)}">${msgAv(x.payer)}<div class="mg-ct-main"><b>${esc(x.payer)}</b><small>${esc(x.athletes.join(', '))}</small></div>
      <span class="mg-nowrap mg-ct-phone">${icon('phone')}${esc(E.formatPhone(x.phone))}</span>
      <div class="mg-ct-st">${st === 'none' ? '<span class="mg-pill">Sem registro</span>' : `<span class="mg-pill ${st === 'out' ? 'is-bad' : 'is-ok'}">${icon(st === 'out' ? 'ban' : st === 'contract' ? 'file' : 'check')}${st === 'out' ? 'Recusou' : 'Aceite'}</span><small>${esc(how(x.c))}</small>`}
        ${r ? `<small class="mg-ct-last" title="${esc(body)}">${icon('reply')}“${esc(body ? body.slice(0, 48) : `(${r.type})`)}${body.length > 48 ? '…' : ''}”</small>` : ''}</div>
      <div class="mg-ct-act">${st !== 'in' && st !== 'contract' ? `<button class="btn sm" data-act="msg-optin" data-phone="${x.phone}" data-name="${esc(x.payer)}" data-v="in" data-edit ${dis}>${icon('check')} Registrar aceite</button>` : ''}
        ${st !== 'out' ? `<button class="btn sm ghost mg-ibtn" data-act="msg-optin" data-phone="${x.phone}" data-name="${esc(x.payer)}" data-v="out" data-edit ${dis} title="Registrar recusa" aria-label="Registrar recusa de ${esc(x.payer)}">${icon('ban')}</button>` : ''}
        ${x.c && x.c.source !== 'contract' ? `<button class="btn sm ghost mg-ibtn" data-act="msg-optin" data-phone="${x.phone}" data-name="${esc(x.payer)}" data-v="clear" data-edit ${dis} title="Limpar registro" aria-label="Limpar registro de ${esc(x.payer)}">${icon('x')}</button>` : ''}</div></li>`; }).join('');
  return `<section class="panel mg-card">
    <div class="mg-cover"><p><b><span data-count="${withIn}">${withIn}</span> de ${all.length}</b> contatos com aceite${cfg.require_optin ? ', obrigatório para receber no modo ligado' : ''}.</p>
      <span class="mg-cover-bar">${MSG_CF.slice(1).map(([k, l, cls]) => n(k) ? `<i class="${cls}" style="--w:${n(k) / total * 100}%" title="${esc(l)}: ${n(k)}"></i>` : '').join('')}</span></div>
    ${MSG.signersError && cfg.contract_optin ? `<div class="banner warn">${icon('alert')}<span>Não foi possível ler os contratos 2027 aceitos. A lista mostra só os aceites registrados.</span></div>` : ''}
    <div class="mg-toolbar"><label class="mg-search">${icon('search')}<input type="search" placeholder="Buscar responsável ou atleta" value="${esc(MSG.oq)}" data-msg="oq" aria-label="Buscar responsável ou atleta"></label>
      <div class="mg-chips" role="group" aria-label="Filtrar por aceite">${MSG_CF.map(([f, l, cls]) => { const c = f ? n(f) : all.length; return `<button class="mg-chip ${MSG.cf === f ? 'on' : ''}" data-act="msg-cf" data-f="${f}" aria-pressed="${MSG.cf === f}" ${c || MSG.cf === f ? '' : 'disabled'}>${f ? `<i class="mg-dot ${cls}"></i>` : ''}${l}<span>${c}</span></button>`; }).join('')}</div></div>
    ${list.length ? `<ul class="mg-contacts">${rows}</ul>` : `<div class="mg-empty">${icon('users')}<b>Ninguém neste filtro</b><p>Troque o filtro ou limpe a busca.</p></div>`}
    <p class="mg-foot">${icon('info')}<span>${cfg.contract_optin ? 'Quem aceitou o contrato 2027 já conta com aceite. ' : ''}Quem responde SAIR no WhatsApp passa a “Recusou” sozinho; VOLTAR desfaz.</span></p></section>`;
}
async function msgOptin(el) {
  const v = el.dataset.v, phone = el.dataset.phone;
  const name = el.dataset.name || 'este número';
  if (v === 'in' && !(await confirmBox({ title: 'Registrar aceite?', ok: 'Registrar aceite',
    text: `Confirme que ${esc(name)} concordou em receber os avisos de cobrança da Apollo pelo WhatsApp (por exemplo, no contrato ou numa conversa com a secretaria).` }))) return;
  const note = v === 'in' ? 'Registrado pela administração no Huddle' : null;
  loadingBtn(el, true);
  const { error } = await financeDbClient().rpc('whatsapp_optin_set', { p_phone: phone, p_status: v, p_note: note || null });
  loadingBtn(el, false);
  if (error) return toast(`Não foi possível registrar: ${error.message}`, true);
  toast(v === 'in' ? 'Aceite registrado.' : v === 'out' ? 'Recusa registrada.' : 'Registro removido.'); msgLoad(true);
}

/* ─── Respostas: conversas por número ─── */
function msgInbox(M) {
  const E = MSG.engine, names = msgPhoneNames(M), convs = new Map();
  if (!MSG.inbound.length) return `<section class="panel mg-card"><div class="mg-empty is-big"><span class="mg-empty-art">${icon('chat')}</span><b>Nenhuma resposta nos últimos 45 dias</b>
    <p>O que os responsáveis escreverem para o número do Arko aparece aqui, agrupado por conversa. O Arko ainda não responde sozinho.</p></div></section>`;
  for (const i of MSG.inbound) { const k = E.phoneKey(i.phone) || i.phone; if (!convs.has(k)) convs.set(k, []); convs.get(k).push(i); }
  const cards = [...convs.entries()].map(([k, msgs], idx) => {
    const top = msgs[0], who = top.name || E.formatPhone(top.phone) || top.phone, at = names.get(k) || [], wa = E.normalizePhone(top.phone);
    return `<article class="panel mg-conv" style="--i:${Math.min(idx, 12)}"><header>${msgAv(who)}<div><b>${esc(who)}</b><small>${at.length ? esc(at.join(', ')) : 'Número fora do cadastro'} · <span class="mg-nowrap">${esc(E.formatPhone(top.phone) || top.phone)}</span></small></div>
        ${wa ? `<a class="btn sm" href="https://wa.me/${wa}" target="_blank" rel="noopener">${icon('reply')} Responder</a>` : ''}</header>
      <div class="mg-conv-body">${msgs.length > 4 ? `<small class="mg-conv-more">e mais ${msgs.length - 4} mensagem(ns) antes</small>` : ''}${msgs.slice(0, 4).reverse().map(i => { const intent = E.optinIntent(i.body);
        return `<div class="mg-bub"><p>${esc(i.body || `(${i.type})`)}</p><small>${esc(msgWhen(i.received_at))}</small></div>${intent ? `<span class="mg-pill ${intent === 'out' ? 'is-bad' : 'is-ok'}">${icon(intent === 'out' ? 'ban' : 'check')}${intent === 'out' ? 'Recusa registrada' : 'Aceite registrado'}</span>` : ''}`; }).join('')}</div></article>`;
  }).join('');
  return `<div class="mg-intro">${icon('chat')}<p>Respostas recebidas no número do Arko nos últimos 45 dias. Para responder, o botão abre a conversa no seu WhatsApp; o Arko ainda não conversa sozinho.</p></div><section class="mg-convs">${cards}</section>`;
}

/* ─── Ajustes ─── */
function msgDraft() { if (!MSG.draft) MSG.draft = structuredClone(msgSettings()); return MSG.draft; }
function msgSettingsTab(M) {
  const E = MSG.engine, d = msgDraft(), edit = canEdit('messaging') && !MSG.missing, dis = edit ? '' : 'disabled', dirty = msgDirty();
  const due = (typeof mensSettings === 'function' ? mensSettings().due_day : 10) || 10;
  // Exemplo com o vencimento padrão das Mensalidades no próximo mês
  const nx = new Date(Date.parse(`${M.today.slice(0, 7)}-01T12:00:00Z`)); nx.setUTCMonth(nx.getUTCMonth() + 1);
  const sample = { due_date: `${nx.toISOString().slice(0, 7)}-${pad(due)}`, policy_snapshot: { punctuality: 5 } };
  const sched = E.scheduleOf(sample, E.STAGES);
  const hours = (sel, from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i).map(h => `<option value="${h}" ${h === sel ? 'selected' : ''}>${pad(h)}h</option>`).join('');
  const demo = ['Carla', 'Ana Souza', msgDay(E.effectiveDue(sample)), 'R$ 250,00', 'https://www.asaas.com/i/exemplo'];
  const waCard = typeof mensWaCard === 'function' ? mensWaCard(mensCfgDraft(), canEdit('billing') ? '' : 'disabled') : '';
  const reach = msgReach({ ...M, cfg: { ...M.cfg, ...d } });
  const sec = (id, ic, title, text, body) => `<section class="panel mg-sec" id="mgSec-${id}"><header><span class="mg-card-ic">${icon(ic)}</span><div><h2>${title}</h2><p>${text}</p></div></header>${body}</section>`;
  const sw = (key, label, hint) => `<label class="mg-switch is-row"><input type="checkbox" role="switch" data-mg="${key}" ${d[key] ? 'checked' : ''} ${dis}><span class="mg-sw" aria-hidden="true"></span><span><b>${label}</b><small>${hint}</small></span></label>`;
  const modeCards = MSG_MODES.map(([v, l, t, ic]) => `<button type="button" role="radio" aria-checked="${d.mode === v}" class="mg-modec is-${v} ${d.mode === v ? 'on' : ''}" data-act="msg-mode" data-v="${v}" ${dis}>
      <span class="mg-modec-ic">${icon(ic)}</span><b>${l}${M.cfg.mode === v ? ' <small class="mg-now">atual</small>' : ''}</b><small>${t}</small><span class="mg-modec-tick">${icon('check')}</span></button>`).join('');
  const liveNote = d.mode === 'live' && M.cfg.mode !== 'live' ? `<p class="mg-callout is-warn">${icon('alert')}<span>Ao salvar, <b>${msgPlural(reach.apt.length, 'contato passa', 'contatos passam')} a receber</b> lembretes e alertas das ${d.send_hour_from}h às ${d.send_hour_to}h.</span></p>`
    : d.mode === 'test' && !d.test_numbers.length ? `<p class="mg-callout is-info">${icon('info')}<span>Adicione pelo menos um número de teste abaixo para salvar o modo teste.</span></p>` : '';
  const testChips = `<div class="mg-numbers ${d.mode === 'test' ? 'is-hot' : ''}"><span class="mg-numbers-l">${icon('flask')}Números de teste</span>
      <div class="mg-numbers-in">${d.test_numbers.map((n, i) => `<span class="mg-num">${esc(E.formatPhone(n) || n)}<button type="button" data-act="msg-num-del" data-i="${i}" aria-label="Remover ${esc(E.formatPhone(n) || n)}" ${dis}>${icon('x')}</button></span>`).join('')}
      <input class="mg-num-in" data-mg-num placeholder="${d.test_numbers.length ? 'Adicionar outro' : '(41) 99999-9999'}" inputmode="tel" aria-label="Adicionar número de teste" ${dis}></div>
      <small>No modo teste, só estes números recebem, e só se tiverem cobrança real. Digite e tecle Enter.</small></div>`;
  const stages = `<ol class="mg-stps">${sched.map((s, i) => { const on = d.stages.includes(s.stage);
    return `<li style="--i:${i}"><label class="mg-stp ${on ? 'on' : ''} ${E.isOverdueStage(s.stage) ? 'is-late' : ''}"><input type="checkbox" data-mg-stage="${s.stage}" ${on ? 'checked' : ''} ${dis}>
      <span class="mg-stp-dot">${icon(on ? 'check' : 'x')}</span><b>${esc(E.STAGE_LABEL[s.stage])}</b><small class="mg-nowrap">${msgWeekday(s.date)} ${msgDay(s.date)}</small>
      <em>${E.isOverdueStage(s.stage) ? 'Alerta de atraso, com o valor do dia' : 'Lembrete'}</em></label></li>`; }).join('')}</ol>
    ${E.effectiveDue(sample) !== sample.due_date ? `<p class="mg-callout is-info">${icon('info')}<span>Dia ${due} cai em ${msgWeekday(sample.due_date)}: o vencimento efetivo passa para ${msgWeekday(E.effectiveDue(sample))} ${msgDay(E.effectiveDue(sample))}, e as etapas acompanham.</span></p>` : ''}`;
  const hoursRow = `<div class="mg-hours"><span>Das</span><select class="mg-inline-sel" data-mg="send_hour_from" aria-label="Início" ${dis}>${hours(d.send_hour_from, 6, 21)}</select><span>às</span>
      <select class="mg-inline-sel" data-mg="send_hour_to" aria-label="Fim" ${dis}>${hours(d.send_hour_to, 7, 22)}</select></div>
    <div class="mg-hbar" style="--a:${d.send_hour_from / 24 * 100}%;--b:${d.send_hour_to / 24 * 100}%"><span class="mg-hbar-track"><i></i></span><span class="mg-hbar-l"><span>0h</span><span>6h</span><span>12h</span><span>18h</span><span>24h</span></span></div>`;
  return `<div class="mg-set">
    ${sec('mode', 'whatsapp', 'Modo do Arko', 'Lembretes e alertas sozinhos pelo número oficial do WhatsApp, com os modelos aprovados na Meta.',
      `<div class="mg-modecs" role="radiogroup" aria-label="Modo do Arko">${modeCards}</div>${liveNote}${testChips}`)}
    <div class="mg-grid-2">
      ${sec('who', 'users', 'Quem recebe', 'Recomendado pela Meta e pela LGPD. Quem respondeu SAIR nunca recebe.',
        `<div class="mg-sws">${sw('require_optin', 'Só quem tem aceite', 'No modo ligado, envia só para quem aceitou receber.')}
          ${sw('contract_optin', 'Contrato 2027 conta como aceite', 'O contrato prevê comunicações pelo WhatsApp de quem contrata (cláusula 14.1).')}</div>
          <p class="mg-reach">${icon('users')}<span>Com estas regras, <b>${reach.apt.length} de ${reach.payers.length}</b> contatos podem receber.</span></p>`)}
      ${sec('hours', 'clock', 'Horário de envio', 'Fora desta janela nada sai; o que estiver na fila espera o dia seguinte.', hoursRow)}
    </div>
    ${sec('stages', 'calendar', 'Etapas do aviso', `Contadas do vencimento efetivo. Exemplo com o vencimento padrão das Mensalidades (dia ${due}). Clique para ligar ou desligar cada etapa.`, stages)}
    ${sec('kinds', 'money', 'Cobranças com aviso', 'Cartão recorrente e Pix Automático nunca recebem: são cobrados sozinhos.',
      `<div class="mg-toggles">${MSG_KINDS.map(([k, l]) => `<label class="mg-toggle ${d.kinds.includes(k) ? 'on' : ''}"><input type="checkbox" data-mg-kind="${k}" ${d.kinds.includes(k) ? 'checked' : ''} ${dis}>${icon(d.kinds.includes(k) ? 'check' : 'plus')}${l}</label>`).join('')}</div>`)}
    ${sec('tpl', 'file', 'Modelos na Meta', 'O texto é aprovado pela Meta e não muda por aqui; o nome precisa ser igual ao cadastrado. Valor e link vêm da cobrança na hora do envio.',
      `<div class="mg-tpls"><div class="mg-tpl"><label class="mg-field"><span>Lembrete · 3 dias antes e no vencimento</span><input class="mg-input mono" data-mg-tpl="reminder" value="${esc(d.templates.reminder)}" ${dis}></label>
          ${msgPhone(E.renderTemplate('reminder', demo), { foot: E.TEMPLATE_TEXT.footer, time: `${pad(d.send_hour_from)}:00` })}</div>
        <div class="mg-tpl"><label class="mg-field"><span>Atraso · 1 e 7 dias depois</span><input class="mg-input mono" data-mg-tpl="overdue" value="${esc(d.templates.overdue)}" ${dis}></label>
          ${msgPhone(E.renderTemplate('overdue', [...demo.slice(0, 3), 'R$ 262,50', demo[4]]), { foot: E.TEMPLATE_TEXT.footer, time: `${pad(d.send_hour_from)}:00` })}</div></div>`)}
    ${waCard ? `<details class="panel mg-sec mg-manual"><summary><span class="mg-card-ic">${icon('edit')}</span><div><h2>Mensagens do botão WhatsApp</h2><p>Envio manual pela secretaria em Mensalidades → Cobranças. Tem o próprio botão de salvar.</p></div><span class="mg-chev">${icon('down')}</span></summary>
      <div class="mg-manual-in">${waCard}<div class="mg-manual-save"><button class="btn primary" data-act="ms-cfg-save" data-edit ${canEdit('billing') ? '' : 'disabled'}>${icon('check')} Salvar mensagens manuais</button></div></div></details>` : ''}
    <p class="mg-callout">${icon('lock')}<span><b>Avisos do Asaas (e-mail e SMS)</b> seguem desligados para todos os clientes, por custo. O WhatsApp do Asaas custa cerca de R$ 0,55 por mensagem; o Arko sai bem mais barato. Mudança só pelo Asaas.</span></p>
    <p class="mg-saved">${MSG.settings?.updated_at ? `${icon('check')}Salvo em ${esc(msgWhen(MSG.settings.updated_at))}` : 'Configuração padrão, ainda não salva.'}</p>
    <div class="mg-savebar ${dirty && MSG.barShown ? 'on' : ''}" data-dirty="${dirty ? 1 : 0}" role="region" aria-label="Salvar ajustes" ${dirty ? '' : 'aria-hidden="true"'}>
      <span class="mg-savebar-l"><i class="mg-dirty"></i>${MSG.missing ? 'Salvar fica disponível depois da instalação (migração 123).' : 'Alterações não salvas no envio automático'}</span>
      <button class="btn" data-act="msg-reset" ${dirty ? '' : 'tabindex="-1"'} ${dis}>Desfazer</button><button class="btn primary" data-act="msg-save" data-edit ${dirty ? '' : 'tabindex="-1"'} ${dis}>${icon('check')} Salvar</button></div>
  </div>`;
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
function msgAddNumber(input) {
  const E = MSG.engine, raw = input.value.trim();
  if (!raw) return;
  const n = E.normalizePhone(raw);
  if (!n) { input.classList.remove('is-err'); void input.offsetWidth; input.classList.add('is-err'); return toast('Número inválido: use DDD e celular com 9 dígitos.', true); }
  const d = msgDraft();
  if (!d.test_numbers.map(x => E.normalizePhone(x)).includes(n)) d.test_numbers = [...d.test_numbers, n];
  render(); $('[data-mg-num]')?.focus();
}

/* ─── Linha do tempo na cobrança (Mensalidades → Cobranças → detalhe) ─── */
function msgChargeTimeline(ch) {
  if (!MSG.loaded || !MSG.engine || MSG.missing) return '';
  const rows = MSG.outbox.filter(o => o.payment_id === ch.id).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  if (!rows.length) return `<div class="mg-tl"><h3>${icon('whatsapp')} Avisos automáticos</h3><p class="hint">Nenhum aviso do Arko para esta cobrança.</p></div>`;
  const today = mensToday(), todayMsg = rows.some(o => String(o.sent_at || '').length && msgWhen(o.sent_at).startsWith(`${today.slice(8, 10)}/${today.slice(5, 7)}`));
  return `<div class="mg-tl"><h3>${icon('whatsapp')} Avisos automáticos</h3>${todayMsg ? '<p class="banner note">O Arko já avisou hoje: evite mandar outra mensagem pelo botão.</p>' : ''}
    <ol>${rows.map(o => { const [l, ic, c] = MSG_OUT[o.status] || [o.status, 'info', '']; return `<li class="${c === 'st-bad' ? 'is-bad' : c ? 'is-ok' : ''}"><span class="mg-tl-dot">${icon(ic)}</span><div><b>${esc(MSG.engine.STAGE_LABEL[o.stage] || o.stage || '')}</b> <span class="tag nodot ${c || ''}">${l}</span>
      <small class="muted">${esc(msgWhen(o.read_at || o.delivered_at || o.sent_at || o.created_at))}${o.error ? ` · ${esc(o.error)}` : ''}</small></div></li>`; }).join('')}</ol></div>`;
}

/* ─── Eventos ─── */
let msgSoonT = 0;
const msgSoon = () => { clearTimeout(msgSoonT); msgSoonT = setTimeout(() => S.page === 'messaging' && render(), msgReduced() ? 0 : 240); };
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act^="msg-"]');
  if (!el || S.page !== 'messaging') return;
  if (el.hasAttribute('data-edit') && (!canEdit('messaging') || el.disabled)) return;
  if (S.previewRole && PREVIEW_WRITE_ACTIONS.has(el.dataset.act)) return;
  e.preventDefault();
  switch (el.dataset.act) {
    case 'msg-tab': { const jump = !el.closest('.mg-tabs'); MSG.tab = el.dataset.tab; render(); return jump ? msgTop() : undefined; }
    case 'msg-filter': MSG.tab = 'status'; MSG.f = MSG.f === el.dataset.f ? '' : el.dataset.f; return render();
    case 'msg-cf': MSG.cf = MSG.cf === el.dataset.f ? '' : el.dataset.f; return render();
    case 'msg-clear': MSG.f = ''; MSG.q = ''; return render();
    case 'msg-month': { const ms = msgMonths(), i = ms.indexOf(msgMonth()) + Number(el.dataset.step); if (ms[i]) { MSG.month = ms[i]; msgLoad(true); render(); } return; }
    case 'msg-reload': MENS_MODEL = null; el.classList.add('is-spin'); return Promise.all([mensLoad(true), msgLoad(true)]).then(() => toast('Mensageria atualizada.'));
    case 'msg-charge': return mensChargeDetail(el.dataset.id);
    case 'msg-mode': msgDraft().mode = el.dataset.v; return render();
    case 'msg-mode-go': msgDraft().mode = el.dataset.v; MSG.tab = 'settings'; render(); return msgTop();
    case 'msg-num-del': { const d = msgDraft(); d.test_numbers = d.test_numbers.filter((_, i) => i !== Number(el.dataset.i)); return render(); }
    case 'msg-reset': MSG.draft = null; return render();
    case 'msg-save': return msgSave(el);
    case 'msg-optin': return msgOptin(el);
    case 'msg-camp-save': return msgCampSave(el);
    case 'msg-camp-run': return msgCampRun(el);
  }
});
document.addEventListener('keydown', e => {
  if (S.page !== 'messaging') return;
  const t = e.target;
  if (e.key === 'Enter' && t.matches?.('[data-mg-num]')) { e.preventDefault(); return msgAddNumber(t); }
  if ((e.key === 'Enter' || e.key === ' ') && t.matches?.('[data-act="msg-charge"]')) { e.preventDefault(); return mensChargeDetail(t.dataset.id); }
  // Setas entre as abas (padrão de tablist)
  if (t.matches?.('.mg-tabs [role="tab"]') && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
    e.preventDefault();
    const ids = MSG_TABS.map(x => x[0]), i = ids.indexOf(MSG.tab);
    MSG.tab = ids[e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length];
    render(); $(`#mgTab-${MSG.tab}`)?.focus();
  }
});
document.addEventListener('change', e => {
  if (S.page !== 'messaging') return;
  const t = e.target, d = MSG.draft || (t.dataset.mg || t.dataset.mgStage || t.dataset.mgKind || t.dataset.mgTpl ? msgDraft() : null);
  if (t.dataset.msg === 'month') { MSG.month = t.value; msgLoad(true); return render(); }
  if (t.matches('[data-mg-num]')) return t.value.trim() ? msgAddNumber(t) : undefined;
  if (t.dataset.mgc) {
    const k = t.dataset.k, cur = MSG.campDraft[t.dataset.mgc] ||= {};
    cur[k] = k === 'enabled' ? t.checked : k === 'numbers' ? t.value.split(/\n|;/).map(x => x.trim()).filter(Boolean) : k === 'template' ? t.value.trim() : Number(t.value);
    return k === 'enabled' ? msgSoon() : render(); // o interruptor desliza antes de a página redesenhar
  }
  if (!d) return;
  if (t.dataset.mg === 'require_optin' || t.dataset.mg === 'contract_optin') d[t.dataset.mg] = t.checked;
  else if (t.dataset.mg === 'send_hour_from' || t.dataset.mg === 'send_hour_to') d[t.dataset.mg] = Number(t.value);
  else if (t.dataset.mgStage) d.stages = MSG.engine.STAGES.filter(s => (s === t.dataset.mgStage ? t.checked : d.stages.includes(s)));
  else if (t.dataset.mgKind) d.kinds = MSG_KINDS.map(k => k[0]).filter(k => (k === t.dataset.mgKind ? t.checked : d.kinds.includes(k)));
  else if (t.dataset.mgTpl) d.templates[t.dataset.mgTpl] = t.value.trim();
  else return;
  // Etapas, tipos e interruptores mudam na hora; o redesenho vem depois da animação
  const box = t.closest('.mg-stp, .mg-toggle');
  if (box) box.classList.toggle('on', t.checked);
  return t.type === 'checkbox' ? msgSoon() : render();
});
document.addEventListener('input', e => {
  if (S.page !== 'messaging' || !e.target.dataset?.msg || e.target.dataset.msg === 'month') return;
  MSG[e.target.dataset.msg] = e.target.value;
  const pos = e.target.selectionStart; render();
  const again = $(`[data-msg="${e.target.dataset.msg}"]`); if (again) { again.focus(); again.setSelectionRange?.(pos, pos); }
});
