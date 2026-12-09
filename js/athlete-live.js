/* Real athlete/guardian portal. All reads are scoped by database RLS. */
'use strict';
const PORTAL = { athletes: [], teams: [], locations: [], attendance: [], competitions: [], invoices: [], notices: [], blocked: [], changes: [],
  selected: null, tab: new URLSearchParams(location.search).has('pagamento') ? 'pay' : 'home', error: '', historyError: '' };
const portal$ = selector => document.querySelector(selector);
const portalEsc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const portalDate = value => value ? new Date(`${String(value).slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR') : '—';
const portalMoney = value => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value || 0) / 100);
const portalCurrent = () => PORTAL.athletes.find(a => a.id === PORTAL.selected);
const portalTeam = athlete => PORTAL.teams.find(t => t.id === athlete?.team_id);
const portalLocation = team => PORTAL.locations.find(x => x.id === team?.location_id);
const portalMinor = athlete => !athlete?.birth_date || new Date(athlete.birth_date) > new Date(new Date().setFullYear(new Date().getFullYear() - 18));
async function portalRead(table, fields) {
  const { data, error } = await financeDbClient().from(table).select(fields);
  if (error) throw error;
  return data;
}
const PORTAL_REASONS = { court: 'quadra indisponível', weather: 'clima', holiday: 'feriado ou evento', other: 'outro motivo' };
const portalDM = d => `${String(d).slice(8, 10)}/${String(d).slice(5, 7)}`;
const portalHM = t => String(t || '').slice(0, 5);
// Treinos efetivos das próximas semanas: a grade com as mudanças de horário do dia e as
// reposições/treinos extras registrados pelos técnicos (migração 048). Com withCancelled,
// os cancelados também voltam, marcados e com o motivo.
function portalSchedule(team, days = 28, withCancelled = false) {
  const slotsOf = raw => Array.isArray(raw) ? raw : Object.entries(raw || {}).map(([day, time]) => ({ day: Number(day), ...time }));
  // Cada data usa a grade do seu ciclo (team_season_schedules, migração 067); sem linha, teams.training_schedule
  const scheduleOn = year => { const g = PORTAL.grades?.[`${team?.id}|${year}`]; return g ? (g.active ? slotsOf(g.schedule) : []) : slotsOf(team?.training_schedule); };
  const changes = PORTAL.changes.filter(c => c.team_id === team?.id);
  const out = [], now = new Date(), p2 = n => String(n).padStart(2, '0');
  const nowKey = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}T${p2(now.getHours())}:${p2(now.getMinutes())}`;
  for (let i = 0; i < days; i++) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const dateStr = `${date.getFullYear()}-${p2(date.getMonth() + 1)}-${p2(date.getDate())}`;
    const cancel = PORTAL.blocked.find(b => b.team_id === team?.id && b.training_date === dateStr);
    const change = changes.find(c => c.training_date === dateStr && c.kind === 'change');
    const slots = scheduleOn(date.getFullYear()).filter(s => Number(s.day) === date.getDay()).map(s => change
      ? { start: portalHM(change.start_time), end: portalHM(change.end_time),
          note: change.makeup_for ? `Horário estendido para repor o treino de ${portalDM(change.makeup_for)}` : 'Horário alterado neste dia' }
      : { start: s.start, end: s.end, note: '' });
    changes.filter(c => c.training_date === dateStr && c.kind === 'extra').forEach(c => slots.push({
      start: portalHM(c.start_time), end: portalHM(c.end_time),
      note: c.makeup_for ? `Reposição do treino de ${portalDM(c.makeup_for)}` : 'Treino extra' }));
    slots.forEach(s => {
      if (`${dateStr}T${s.end}` <= nowKey) return;
      if (cancel) {
        if (withCancelled) out.push({ date: dateStr, start: s.start, end: s.end, cancelled: true,
          note: `Treino cancelado${cancel.reason ? ' · ' + PORTAL_REASONS[cancel.reason] : ''}` });
        return;
      }
      out.push({ date: dateStr, ...s });
    });
  }
  return out.sort((x, y) => `${x.date}${x.start}`.localeCompare(`${y.date}${y.start}`));
}
function portalInvoices(athlete) { return PORTAL.invoices.filter(x => x.athleteId === athlete.id); }
function portalPendingInvoice(invoice) {
  const row = invoice.data || {};
  return invoice.reportType === 'open' && (row.installments || []).some(x => x.date < new Date().toISOString().slice(0, 10) && x.amount > 0);
}
async function portalLoad() {
  const access = await apolloRequireArea('athlete');
  if (!access.ok) { if (access.error) portalError(access.error); return; }
  const ids = access.access.athleteIds;
  const [athletes, teams, locations, attendance, competitions, notices, blocked, invoices, changes, grades] = await Promise.all([
    portalRead('athletes', 'id,team_id,full_name,birth_date,position,jersey_number,joined_at,is_active,phone,parent_phone'),
    portalRead('teams', 'id,name,category,gender,training_schedule,location_id,is_active'),
    portalRead('training_locations', 'id,name,venue,address,phone'),
    portalRead('attendance', 'athlete_id,status,created_at'),
    portalRead('competitions', 'id,team_id,name,scheduled_at,venue_name,status'),
    portalRead('v2_portal_notices', 'id,athlete_id,kind,subject_date,value,created_at'),
    portalRead('v2_training_cancellations', 'team_id,training_date,reason').catch(() => portalRead('v2_training_cancellations', 'team_id,training_date')),
    financeDbClient().rpc('v2_my_invoices').then(({ data, error }) => {
      PORTAL.historyError = error ? 'O histórico anterior não pôde ser carregado agora.' : '';
      return error ? [] : data || [];
    }).catch(() => { PORTAL.historyError = 'O histórico anterior não pôde ser carregado agora.'; return []; }),
    portalRead('v2_training_changes', 'team_id,training_date,kind,start_time,end_time,makeup_for').catch(() => []),
    portalRead('team_season_schedules', 'team_id,season,schedule,active').catch(() => [])
  ]);
  PORTAL.grades = Object.fromEntries(grades.map(r => [`${r.team_id}|${r.season}`, r]));
  PORTAL.athletes = athletes.filter(a => ids.includes(a.id) && a.is_active);
  PORTAL.teams = teams; PORTAL.locations = locations; PORTAL.attendance = attendance;
  PORTAL.competitions = competitions; PORTAL.notices = notices; PORTAL.blocked = blocked; PORTAL.invoices = invoices; PORTAL.changes = changes;
  if (!PORTAL.athletes.some(a => a.id === PORTAL.selected)) PORTAL.selected = PORTAL.athletes[0]?.id || null;
  portalRender();
  await window.PortalBilling.load();
  portalRender();
  window.ApolloPwa?.invite();
  window.PortalEval?.start();
}
function portalClearSkeleton() {
  portal$('#main').setAttribute('aria-busy', 'false');
  portal$('#hello').removeAttribute('aria-hidden');
  portal$('#deps').removeAttribute('aria-hidden');
}
function portalError(message) {
  PORTAL.error = message;
  portalClearSkeleton();
  for (const selector of ['#hello', '#deps', '#tabs', '#topRight']) portal$(selector).textContent = '';
  const offline = !navigator.onLine || /failed to fetch|networkerror|load failed/i.test(message);
  portal$('#main').innerHTML = `<section class="panel panel-pad portal-attention is-warn" role="alert"><h2>${offline ? 'Sem conexão' : 'Não foi possível carregar'}</h2><p>${offline ? 'Confira a internet do celular e tente de novo.' : portalEsc(message)}</p><button class="btn primary" id="portalRetry">Tentar de novo</button></section>`;
  portal$('#portalRetry').onclick = () => location.reload();
}
// ─── Visual do Manager App (v2.29): cabeçalho de vidro, menu inferior com ícones e cartões escuros ───
const PORTAL_ICONS = {
  home: '<path d="M3 12 12 4l9 8M5 10v10a1 1 0 0 0 1 1h3v-6h6v6h3a1 1 0 0 0 1-1V10"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  chart: '<path d="M3 21v-7M9 21v-12M15 21v-5M21 21V8"/>',
  wallet: '<path d="M3 7a2 2 0 0 1 2-2h13v4"/><path d="M3 7v11a2 2 0 0 0 2 2h15V9H5a2 2 0 0 1-2-2Z"/><circle cx="16" cy="14.5" r="1.3"/>',
  athlete: '<circle cx="12" cy="6" r="3"/><path d="M5 21v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  location: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  trophy: '<path d="M6 4h12v3a6 6 0 0 1-12 0V4Z"/><path d="M6 7H3a3 3 0 0 0 0 6h3M18 7h3a3 3 0 0 1 0 6h-3M9 17h6M10 21h4M12 17v4"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/>',
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="2"/><rect x="14" y="3" width="7" height="5" rx="2"/><rect x="14" y="12" width="7" height="9" rx="2"/><rect x="3" y="16" width="7" height="5" rx="2"/>',
  check: '<path d="m5 12 5 5L20 7"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-5M12 8h.01"/>',
  team: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 21c0-3.6 2.9-6.5 6.5-6.5s6.5 2.9 6.5 6.5"/><circle cx="17" cy="9" r="2.5"/><path d="M21.5 17.5c0-2.2-1.7-4-4-4-.7 0-1.3.2-1.9.4"/>',
  receipt: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M14 3v6h6"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13.5" r="3.5"/>'
};
const portalIcon = (name, cls = '') => `<svg class="aa-i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${PORTAL_ICONS[name] || ''}</svg>`;
const PORTAL_TABS = [['home','Início'],['agenda','Agenda'],['evo','Evolução'],['pay','Mensalidades'],['cad','Meus dados']];
const PORTAL_TAB_ICONS = { home: 'home', agenda: 'calendar', evo: 'chart', pay: 'wallet', cad: 'athlete' };
// Primeiro nome com inicial maiúscula (contas do Google às vezes vêm em minúsculas: "cezar")
const portalFirst = name => { const f = String(name || '').trim().split(/\s+/)[0] || ''; return f ? f[0].toLocaleUpperCase('pt-BR') + f.slice(1) : ''; };
const portalDay = value => new Date(`${String(value).slice(0, 10)}T12:00:00`);
const portalDateBadge = (value, cls = '') => { const d = portalDay(value);
  return `<span class="aa-date ${cls}"><small>${d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')}</small><b>${d.getDate()}</b><small>${d.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')}</small></span>`; };
function portalFromToday(value) {
  const t = new Date(); t.setHours(12, 0, 0, 0);
  const n = Math.round((portalDay(value) - t) / 864e5);
  return n === 0 ? 'Hoje' : n === 1 ? 'Amanhã' : `Em ${n} dias`;
}
const portalSec = (icon, title, extra = '') => `<div class="aa-sec">${portalIcon(icon)}<h2>${portalEsc(title)}</h2>${extra}</div>`;
const portalPage = (eyebrow, title) => `<header class="aa-page"><p class="aa-eyebrow">${portalEsc(eyebrow)}</p><h1>${portalEsc(title)}</h1></header>`;
function portalContext(athlete, team) { return `${portalFirst(athlete.full_name)}${team ? ` · ${team.name}` : ''}`; }

function portalRender() {
  portalClearSkeleton();
  const athlete = portalCurrent();
  const name = APOLLO_AUTH.user?.user_metadata?.full_name || APOLLO_AUTH.user?.email || '';
  const photo = APOLLO_AUTH.user?.user_metadata?.avatar_url || APOLLO_AUTH.user?.user_metadata?.picture || '';
  const avatar = photo ? `<img class="aa-avatar" src="${portalEsc(photo)}" alt="" referrerpolicy="no-referrer">` : `<span class="aa-avatar" aria-hidden="true">${portalEsc(portalFirst(name).slice(0, 1).toUpperCase() || 'A')}</span>`;
  portal$('#hello').innerHTML = `${avatar}<span class="aa-who-text"><small>Área do Atleta</small><b>${portalEsc(portalFirst(name) || 'Olá')}</b></span>`;
  portal$('#topRight').innerHTML = `${apolloHasStaffAccess() ? `<a class="aa-icon-btn aa-icon-btn-wide" href="${APOLLO_SITE.panel}index.html" title="Abrir o painel da equipe Apollo">${portalIcon('dashboard')}<span>Painel</span></a>` : ''}<button class="aa-icon-btn" id="portalLogout" title="Sair" aria-label="Sair da conta">${portalIcon('logout')}</button>`;
  portal$('#portalLogout').onclick = apolloSignOut;
  if (!athlete) {
    portal$('#deps').textContent = '';
    portal$('#tabs').textContent = '';
    portal$('#main').innerHTML = `${portalPage('Área do Atleta', `Olá, ${portalFirst(name)}`)}<section class="panel panel-pad aa-empty">${portalIcon('info', 'aa-i-lg')}<h2>Nenhum atleta ativo nesta conta</h2><p>Se você é atleta ou responsável e esperava ver alguém aqui, fale com a secretaria da Apollo.</p></section>`;
    return;
  }
  const team = portalTeam(athlete);
  portal$('#deps').innerHTML = PORTAL.athletes.length > 1 ? `<div class="aa-deps-in" role="group" aria-label="Escolher atleta">${PORTAL.athletes.map(a =>
    `<button class="dep ${a.id === athlete.id ? 'on' : ''}" data-athlete="${a.id}" aria-pressed="${a.id === athlete.id}"><span class="avatar">${portalEsc(a.full_name.slice(0, 1))}</span><span><strong>${portalEsc(portalFirst(a.full_name))}</strong><small>${portalEsc(portalTeam(a)?.name || '')}</small></span></button>`).join('')}</div>` : '';
  portal$('#deps').classList.toggle('hide', PORTAL.athletes.length < 2);
  const overdue = window.PortalBilling?.attention(athlete)?.overdueCount || 0;
  portal$('#tabs').innerHTML = `<div class="aa-nav-in">${PORTAL_TABS.map(([id, label]) => `<button data-tab="${id}" class="aa-nav-btn${PORTAL.tab === id ? ' on' : ''}"${PORTAL.tab === id ? ' aria-current="page"' : ''}${id === 'pay' && overdue ? ' aria-label="Mensalidades: há mensalidade em atraso"' : ''}>${portalIcon(PORTAL_TAB_ICONS[id])}<span>${label}</span>${id === 'pay' && overdue ? '<i class="aa-nav-dot" aria-hidden="true"></i>' : ''}</button>`).join('')}</div>`;
  const views = { home: portalHome, agenda: portalAgenda, evo: portalEvolution, pay: portalPayments, cad: portalRegistration };
  portal$('#main').innerHTML = views[PORTAL.tab](athlete, team);
  portalEnter(`${PORTAL.tab}|${athlete.id}`);
}
// Entrada em cascata só ao abrir, trocar de aba ou de atleta; recargas de dados não repetem a animação
function portalEnter(view) {
  if (PORTAL.view === view) return;
  PORTAL.view = view;
  const body = document.body;
  body.classList.remove('aa-enter'); void body.offsetWidth; body.classList.add('aa-enter');
  clearTimeout(portalEnter.t); portalEnter.t = setTimeout(() => body.classList.remove('aa-enter'), 900);
}
function portalHome(athlete, team) {
  const next = portalSchedule(team, 21)[0], loc = portalLocation(team);
  const attendance = PORTAL.attendance.filter(x => x.athlete_id === athlete.id);
  const name = APOLLO_AUTH.user?.user_metadata?.full_name || '';
  const hour = new Date().getHours(), hi = hour < 5 ? 'Boa noite' : hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
  const today = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  const place = [loc?.venue || loc?.name, loc?.address].filter(Boolean).join(' · ');
  return `${portalPage(today, portalFirst(name) ? `${hi}, ${portalFirst(name)}` : hi)}
    <section class="aa-hero" aria-label="Próximo treino">
      <div class="aa-hero-top"><span class="aa-hero-label">${portalIcon('clock')}Próximo treino</span>${next ? `<span class="aa-pill aa-pill-red">${portalFromToday(next.date)}</span>` : ''}</div>
      ${next ? `<div class="aa-hero-body">${portalDateBadge(next.date, 'lg')}<div class="aa-hero-text"><h2>${portalEsc(team?.name || 'Equipe a definir')}</h2><p class="aa-when">${portalEsc(next.start)} às ${portalEsc(next.end)}</p></div></div>`
        : `<div class="aa-hero-text"><h2>${portalEsc(team?.name || 'Equipe a definir')}</h2><p class="aa-when">Agenda ainda não cadastrada</p></div>`}
      ${next?.note ? `<p class="aa-hero-note">${portalIcon('info')}<span>${portalEsc(next.note)}</span></p>` : ''}
      ${place ? `<p class="aa-hero-place">${portalIcon('location')}<span>${portalEsc(place)}</span></p>` : ''}
      ${next ? `<div class="aa-hero-act">${portalAbsenceButton(athlete, next.date, true)}</div>` : ''}</section>
    ${window.PortalEval ? window.PortalEval.section() : ''}${window.PortalAnnouncements ? window.PortalAnnouncements.section() : ''}${portalAttention(athlete)}${window.PortalProfile ? window.PortalProfile.attention(athlete) : ''}
    <section class="panel panel-pad">${portalSec('chart', 'Presença registrada', '<button class="aa-link" data-tab="evo">Ver evolução</button>')}
      <div class="aa-tiles"><div><small>Presenças</small><b>${attendance.filter(x => x.status === 'present').length}</b></div>
      <div><small>Faltas</small><b>${attendance.filter(x => x.status === 'absent').length}</b></div>
      <div><small>Justificadas</small><b>${attendance.filter(x => x.status === 'excused').length}</b></div></div></section>
    <section class="panel panel-pad">${portalSec('trophy', 'Próxima competição')}${portalCompetitions(athlete, true)}</section>`;
}
// Início: a situação das mensalidades vem das cobranças reais (Asaas) e, só como histórico, do que veio do Tecnofit.
function portalAttention(athlete) {
  const a = window.PortalBilling.attention(athlete);
  const legacy = portalInvoices(athlete).filter(portalPendingInvoice).length;
  const go = '<button class="btn sm primary" data-tab="pay">Ver mensalidades</button>';
  let tone = 'ok', title = 'Tudo em dia', text = 'Nenhuma mensalidade vencida.', action = '';
  if (!a.ready && !a.error) { title = 'Conferindo suas mensalidades…'; text = 'Só um instante.'; tone = 'wait'; }
  else if (a.error) { title = 'Mensalidades indisponíveis'; text = 'Não conseguimos conferir agora. Abra a aba Mensalidades para tentar de novo.'; tone = 'warn'; action = '<button class="btn sm" data-tab="pay">Abrir mensalidades</button>'; }
  else if (a.overdueCount) {
    tone = 'bad'; title = a.overdueCount === 1 ? '1 mensalidade em atraso' : `${a.overdueCount} mensalidades em atraso`;
    text = `Total em atraso: ${portalMoney(a.overdueCents)}. Pague para evitar novos encargos.`; action = go;
  } else if (a.nextDue) {
    title = 'Tudo em dia'; text = `Próxima mensalidade: ${portalMoney(a.nextCents)}, vence em ${portalDate(a.nextDue)}.`; action = '<button class="btn sm" data-tab="pay">Ver mensalidades</button>';
  } else if (legacy) { tone = 'warn'; title = 'Cobrança anterior em aberto'; text = `${legacy} cobrança(s) do período anterior ao Huddle ainda constam em aberto. Fale com a secretaria.`; }
  return `<section class="panel panel-pad portal-attention is-${tone}" aria-live="polite"><p class="aa-kicker">${portalIcon('wallet')}Mensalidades</p><h2>${portalEsc(title)}</h2><p>${portalEsc(text)}</p>${action}</section>`;
}
function portalAbsenceNoticed(athlete, date) {
  return PORTAL.notices.some(n => n.athlete_id === athlete.id && n.kind === 'absence' && n.subject_date === date);
}
function portalAbsenceButton(athlete, date, primary = false) {
  return portalAbsenceNoticed(athlete, date)
    ? `<span class="aa-pill aa-pill-ok">${portalIcon('check')}Ausência avisada</span>`
    : `<button class="btn sm${primary ? ' primary' : ''}" data-absence="${date}">Avisar ausência</button>`;
}
function portalEventReply(athlete, competitionId) {
  const reply = PORTAL.notices.filter(n => n.athlete_id === athlete.id && n.kind === 'event_response' && n.value?.competitionId === competitionId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  return reply ? !!reply.value.attending : null;
}
function portalToast(text, error = false) {
  const el = portal$('#toast');
  el.textContent = text; el.classList.toggle('err', error); el.classList.remove('hide');
  clearTimeout(portalToast.t); portalToast.t = setTimeout(() => el.classList.add('hide'), 4200);
}
// Folha de decisão no lugar dos diálogos nativos do navegador: serve para pedir motivo, confirmar e avisar.
function portalSheet({ title, body = '', field = '', yes = 'Confirmar', no = 'Cancelar', third = '' }) {
  return new Promise(resolve => {
    const dlg = portal$('#dlg2');
    dlg.innerHTML = `<form method="dialog" class="portal-sheet"><span class="aa-grab" aria-hidden="true"></span><h2 id="dlg2Title">${portalEsc(title)}</h2>${body ? `<p class="muted">${portalEsc(body)}</p>` : ''}
      ${field ? `<div class="field"><label for="sheetField">${portalEsc(field)}</label><textarea class="input" id="sheetField" maxlength="200" rows="3"></textarea></div>` : ''}
      <div class="portal-sheet-actions"><button class="btn primary" value="yes">${portalEsc(yes)}</button>${third ? `<button class="btn" value="third">${portalEsc(third)}</button>` : ''}<button class="btn ghost" value="no">${portalEsc(no)}</button></div></form>`;
    const done = () => { dlg.removeEventListener('close', done); resolve({ result: dlg.returnValue, value: (dlg.querySelector('#sheetField')?.value || '').trim() }); };
    dlg.addEventListener('close', done);
    dlg.returnValue = 'no'; dlg.showModal();
  });
}
function portalCompetitions(athlete, one = false) {
  const list = PORTAL.competitions.filter(x => x.team_id === athlete.team_id && x.scheduled_at >= new Date().toISOString())
    .sort((a,b) => a.scheduled_at.localeCompare(b.scheduled_at));
  return (one ? list.slice(0, 1) : list).map(c => `<div class="aa-row">${portalDateBadge(c.scheduled_at)}<span class="aa-row-main"><b>${portalEsc(c.name)}</b><small>${portalFromToday(c.scheduled_at)}${c.venue_name ? ` · ${portalEsc(c.venue_name)}` : ''}</small></span>
    ${(reply => reply === null ? `<button class="btn sm primary" data-event="${c.id}">Responder</button>` : `<button class="btn sm aa-replied" data-event="${c.id}" title="Toque para mudar a resposta">${portalIcon('check')}${reply ? 'Vou' : 'Não vou'}</button>`)(portalEventReply(athlete, c.id))}</div>`).join('') || '<p class="aa-none">Nenhuma competição agendada.</p>';
}
function portalAgenda(athlete, team) {
  const loc = portalLocation(team), todayKey = new Date().toLocaleDateString('en-CA');
  const place = [loc?.venue || loc?.name, loc?.address].filter(Boolean).join(' · ');
  return `${portalPage(portalContext(athlete, team), 'Agenda')}
    <section class="panel panel-pad">${portalSec('calendar', 'Treinos das próximas quatro semanas')}${place ? `<p class="aa-place">${portalIcon('location')}<span>${portalEsc(place)}</span></p>` : ''}
    ${portalSchedule(team, 28, true).map(s => `<div class="aa-row${s.cancelled ? ' is-off' : ''}">${portalDateBadge(s.date, s.date === todayKey ? 'is-today' : '')}<span class="aa-row-main"><b class="aa-time">${s.cancelled ? '<s>' : ''}${portalEsc(s.start)} – ${portalEsc(s.end)}${s.cancelled ? '</s>' : ''}</b><small${s.cancelled ? ' class="aa-bad"' : s.note ? ' class="aa-note"' : ''}>${s.note ? portalEsc(s.note) : portalFromToday(s.date)}</small></span>${s.cancelled ? '' : portalAbsenceButton(athlete, s.date)}</div>`).join('') || '<p class="aa-none">Horários não cadastrados.</p>'}</section>
    <section class="panel panel-pad">${portalSec('trophy', 'Competições')}${portalCompetitions(athlete)}</section>`;
}
function portalEvolution(athlete, team) {
  const rows = PORTAL.attendance.filter(x => x.athlete_id === athlete.id);
  const count = s => rows.filter(x => x.status === s).length;
  const rate = rows.length ? Math.round(100 * count('present') / rows.length) : null;
  const C = 2 * Math.PI * 52, fill = rate === null ? 0 : C * rate / 100;
  return `${portalPage(portalContext(athlete, team), 'Evolução')}
    <section class="panel panel-pad">${portalSec('chart', 'Presença nos treinos')}
    <div class="aa-ring-wrap"><div class="aa-ring" role="img" aria-label="${rate === null ? 'Sem chamadas registradas' : `Presença de ${rate}%`}"><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52" class="aa-ring-track"/><circle cx="60" cy="60" r="52" class="aa-ring-fill" stroke-dasharray="${fill.toFixed(1)} ${C.toFixed(1)}"/></svg><span><b>${rate === null ? '—' : rate + '%'}</b><small>presença</small></span></div>
    <div class="aa-tiles aa-tiles-2"><div><small>Chamadas</small><b>${rows.length}</b></div><div><small>Presenças</small><b>${count('present')}</b></div><div><small>Faltas</small><b>${count('absent')}</b></div><div><small>Justificadas</small><b>${count('excused')}</b></div></div></div>
    <p class="hint">Registros feitos pelos técnicos no Manager App, a cada treino.</p></section>
    <section class="panel panel-pad aa-soon">${portalSec('trophy', 'Avaliações técnicas')}<p>Avaliações técnicas e scout aparecerão aqui quando forem vinculados ao cadastro do atleta.</p></section>`;
}
function portalPayments(athlete, team) {
  return portalPage(portalContext(athlete, team), 'Mensalidades') + window.PortalBilling.render(athlete) + (window.PortalUniforms?.render(athlete) || '') + portalPaymentHistory(athlete);
}
function portalPaymentHistory(athlete) {
  const rows = portalInvoices(athlete);
  if (!rows.length) return PORTAL.historyError ? `<section class="panel panel-pad billing-history">${portalSec('receipt', 'Histórico anterior')}<p>${portalEsc(PORTAL.historyError)}</p></section>` : '';
  return `<section class="panel panel-pad billing-history">${portalSec('receipt', 'Histórico anterior')}<p class="muted small">Mensalidades de antes do Huddle. São só consulta: o que vale para pagar está acima.</p>
    ${rows.map(invoice => { const r = invoice.data || {}; const open = invoice.reportType === 'open';
      return `<div class="aa-row"><span class="aa-row-main"><b>${portalEsc(r.item || 'Mensalidade')}</b><small>${open ? `Vencimento: ${portalDate(r.due)}` : `Recebido em: ${portalDate(r.date)}`}</small></span>
        <span class="aa-row-end"><b>${portalMoney(open ? r.open : r.gross)}</b><small class="${open ? 'aa-bad' : 'aa-ok'}">${open ? 'Em aberto' : 'Recebido'}</small></span></div>`; }).join('')}</section>`;
}
function portalRegistration(athlete, team) {
  const loc = portalLocation(team), minor = portalMinor(athlete);
  const consent = PORTAL.notices.filter(n => n.athlete_id === athlete.id && n.kind === 'image_consent').sort((a,b) => b.created_at.localeCompare(a.created_at))[0];
  const answer = consent ? !!consent.value?.authorized : null;
  // Meus dados (078): atleta ou responsável atualiza contato, endereço, emergência e saúde; correções de identificação vão para a secretaria
  const mine = window.PortalProfile ? window.PortalProfile.section(athlete) : '';
  return `${portalPage(portalContext(athlete, team), 'Meus dados')}${mine}<section class="panel panel-pad${mine ? ' mt' : ''}">${portalSec('team', 'Equipe e autorizações')}
    ${mine ? '' : `<div class="stat-line"><span>Atleta</span><b>${portalEsc(athlete.full_name)}</b></div><div class="stat-line"><span>Nascimento</span><b>${portalDate(athlete.birth_date)}</b></div>`}
    <div class="stat-line"><span>Equipe</span><b>${portalEsc(team?.name || '—')}</b></div>
    <div class="stat-line"><span>Núcleo</span><b>${portalEsc(loc?.name || '—')}</b></div>
    <div class="stat-line"><span>Desde</span><b>${portalDate(athlete.joined_at)}</b></div>
    ${minor ? `<div class="banner note mt">Autorizações para menores devem ser enviadas pelo responsável legal vinculado a esta conta.</div>` : ''}
    <div class="aa-consent"><p class="aa-kicker">${portalIcon('camera')}Uso de imagem</p><p class="aa-consent-now">Última resposta: <b>${answer === null ? 'pendente' : answer ? 'autorizado' : 'não autorizado'}</b></p>
    <div class="aa-seg" role="group" aria-label="Uso de imagem"><button class="${answer === true ? 'on' : ''}" data-consent="yes" aria-pressed="${answer === true}">Autorizar</button><button class="${answer === false ? 'on' : ''}" data-consent="no" aria-pressed="${answer === false}">Não autorizar</button></div></div>
    <p class="hint mt">${mine ? 'As alterações feitas aqui' : 'Para corrigir dados pessoais, condições de saúde ou documentos, procure a secretaria. Os avisos enviados aqui'} ficam registrados com a conta e a data.</p></section>`;
}
async function portalNotice(kind, subjectDate, value) {
  const athlete = portalCurrent();
  const { error } = await financeDbClient().from('v2_portal_notices').insert({
    athlete_id: athlete.id, author_id: APOLLO_AUTH.user.id, kind,
    subject_date: subjectDate || null, value
  });
  if (error) throw error;
  await portalLoad();
}
// Troca de aba: volta ao topo e leva o foco ao conteúdo (leitor de tela anuncia a nova seção)
function portalToTop() {
  window.scrollTo(0, 0);
  portal$('#main').focus({ preventScroll: true });
}
document.addEventListener('click', async event => {
  const target = event.target.closest('[data-tab],[data-athlete],[data-absence],[data-event],[data-consent]');
  if (!target) return;
  if (target.dataset.tab) { PORTAL.tab = target.dataset.tab; portalRender(); portalToTop(); if(PORTAL.tab==='pay')window.PortalBilling.notify(); return; }
  if (target.dataset.athlete) { PORTAL.selected = target.dataset.athlete; portalRender(); window.PortalBilling.notify(); return; }
  try {
    if (target.dataset.absence) {
      // O motivo aparece para o técnico na chamada do Manager App (já marcada como justificada)
      const { result, value } = await portalSheet({ title: `Avisar ausência em ${portalDate(target.dataset.absence)}`,
        body: 'O técnico verá a falta como justificada na chamada.', field: 'Motivo (opcional)', yes: 'Avisar ausência', no: 'Voltar' });
      if (result !== 'yes') return;
      await portalNotice('absence', target.dataset.absence, { reason: value.slice(0, 200) || 'Ausência avisada na Área do atleta' });
      portalToast('Ausência avisada.');
    } else if (target.dataset.event) {
      const { result } = await portalSheet({ title: 'Você vai participar desta competição?', yes: 'Vou participar', third: 'Não vou', no: 'Voltar' });
      if (result === 'no') return;
      await portalNotice('event_response', null, { competitionId: target.dataset.event, attending: result === 'yes' });
      portalToast('Resposta registrada.');
    } else if (target.dataset.consent) {
      await portalNotice('image_consent', null, { authorized: target.dataset.consent === 'yes' });
      portalToast('Sua resposta foi registrada.');
    }
  } catch (error) { portalToast(`Não foi possível registrar: ${error.message}`, true); }
});
portalLoad().catch(error => portalError(error.message));
