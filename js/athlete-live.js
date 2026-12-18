/* Real athlete/guardian portal. All reads are scoped by database RLS. */
'use strict';
const PORTAL = { athletes: [], teams: [], locations: [], attendance: [], competitions: [], invoices: [], notices: [], blocked: [], changes: [],
  callups: [], exempt: new Set(), selected: null, tab: (q => q.has('pagamento') ? 'pay' : ({ inicio: 'home', agenda: 'agenda', evolucao: 'evo', mensalidades: 'pay', dados: 'cad' })[q.get('aba')] || 'home')(new URLSearchParams(location.search)),
  error: '', historyError: '' };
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
  // Recesso (migrações 106 e 129): fora do período de treinos da equipe não há treino da grade; o extra continua
  const trainsOn = d => { const y = d.slice(0, 4), own = PORTAL.cycles?.[`${team?.id}|${y}`] || {}, g = PORTAL.seasons?.[y] || {};
    const from = own.starts_on || g.trainings_from, until = own.ends_on || g.trainings_until; return !(from && d < from) && !(until && d > until); };
  const out = [], now = new Date(), p2 = n => String(n).padStart(2, '0');
  const nowKey = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}T${p2(now.getHours())}:${p2(now.getMinutes())}`;
  for (let i = 0; i < days; i++) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const dateStr = `${date.getFullYear()}-${p2(date.getMonth() + 1)}-${p2(date.getDate())}`;
    const cancel = PORTAL.blocked.find(b => b.team_id === team?.id && b.training_date === dateStr);
    const change = changes.find(c => c.training_date === dateStr && c.kind === 'change');
    const slots = (trainsOn(dateStr) ? scheduleOn(date.getFullYear()) : []).filter(s => Number(s.day) === date.getDay()).map(s => change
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
  const [athletes, teams, locations, attendance, competitions, notices, blocked, invoices, changes, grades, callups, exempt, seasons, cycles] = await Promise.all([
    portalRead('athletes', 'id,team_id,full_name,birth_date,position,jersey_number,joined_at,is_active,phone,parent_phone'),
    portalRead('teams', 'id,name,category,gender,training_schedule,location_id,is_active'),
    portalRead('training_locations', 'id,name,venue,address,phone'),
    portalRead('attendance', 'athlete_id,status,created_at'),
    portalRead('competitions', 'id,team_id,name,opponent,scheduled_at,venue_name,venue_address,status'),
    portalRead('v2_portal_notices', 'id,athlete_id,kind,subject_date,value,created_at'),
    portalRead('v2_training_cancellations', 'team_id,training_date,reason').catch(() => portalRead('v2_training_cancellations', 'team_id,training_date')),
    financeDbClient().rpc('v2_my_invoices').then(({ data, error }) => {
      PORTAL.historyError = error ? 'O histórico anterior não pôde ser carregado agora.' : '';
      return error ? [] : data || [];
    }).catch(() => { PORTAL.historyError = 'O histórico anterior não pôde ser carregado agora.'; return []; }),
    portalRead('v2_training_changes', 'team_id,training_date,kind,start_time,end_time,makeup_for').catch(() => []),
    portalRead('team_season_schedules', 'team_id,season,schedule,active').catch(() => []),
    portalRead('v2_competition_callups', 'competition_id,athlete_id,position').catch(() => []),
    financeDbClient().rpc('my_payment_exemptions').then(({ data, error }) => error ? [] : (data || []).map(r => typeof r === 'string' ? r : r?.my_payment_exemptions || r?.athlete_id)).catch(() => []),
    portalRead('seasons', 'year,trainings_from,trainings_until').catch(() => []),
    portalRead('team_cycles', 'team_id,season,starts_on,ends_on').catch(() => [])
  ]);
  PORTAL.grades = Object.fromEntries(grades.map(r => [`${r.team_id}|${r.season}`, r]));
  PORTAL.seasons = Object.fromEntries(seasons.map(r => [String(r.year), r]));
  PORTAL.cycles = Object.fromEntries(cycles.map(r => [`${r.team_id}|${r.season}`, r]));
  PORTAL.callups = callups; PORTAL.exempt = new Set(exempt.filter(Boolean));
  PORTAL.athletes = athletes.filter(a => ids.includes(a.id) && a.is_active);
  PORTAL.teams = teams; PORTAL.locations = locations; PORTAL.attendance = attendance;
  PORTAL.competitions = competitions; PORTAL.notices = notices; PORTAL.blocked = blocked; PORTAL.invoices = invoices; PORTAL.changes = changes;
  if (!PORTAL.athletes.some(a => a.id === PORTAL.selected)) PORTAL.selected = PORTAL.athletes[0]?.id || null;
  portalRender();
  await window.PortalBilling.load();
  portalRender();
  window.ApolloPwa?.invite();
  window.PortalEval?.start();
  window.PortalNotify?.start();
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
  camera: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13.5" r="3.5"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
  megaphone: '<path d="M3 11v2a1 1 0 0 0 1 1h3l6 4V6L7 10H4a1 1 0 0 0-1 1Z"/><path d="M17 9a4 4 0 0 1 0 6M7 14l1.5 5h2.5l-1-5"/>',
  shirt: '<path d="M8 3 3 6l2 5 2-1v11h10V10l2 1 2-5-5-3c-.5 1.7-2 3-4 3s-3.5-1.3-4-3Z"/>',
  flame: '<path d="M12 22c4 0 7-2.7 7-6.6 0-3.4-2.2-5.6-3.6-7.4-.4 1.9-1.4 3-2.4 3.4.4-3.5-1-6.5-4-8.4.2 3.4-1.4 5.3-3 7.1C4.8 11.4 5 13 5 15.4 5 19.3 8 22 12 22Z"/>',
  trend: '<path d="m3 17 6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2"/>',
  phone: '<path d="M5 4h3.5l1.5 4-2 1.5a11 11 0 0 0 6.5 6.5L16 14l4 1.5V19a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1Z"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  pin: '<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-5h4v5"/>',
  heart: '<path d="M12 20s-8-4.6-8-10.2A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 8 2.8C20 15.4 12 20 12 20Z"/><path d="M8.5 12.5h2l1.2-2.2 1.6 4 1.2-1.8h1.5"/>',
  siren: '<path d="M7 18v-6a5 5 0 0 1 10 0v6"/><path d="M4 18h16v3H4zM12 3v2M4.2 6.2l1.4 1.4M19.8 6.2l-1.4 1.4"/>',
  id: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2.2"/><path d="M5.8 16c.5-1.5 1.7-2.4 3.2-2.4s2.7.9 3.2 2.4M15 10h3.5M15 13.5h3.5"/>',
  shield: '<path d="M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6Z"/><path d="m9 12 2 2 4-4"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9Z"/>',
  flag: '<path d="M5 21V4M5 4h11l-2.5 4L16 12H5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  zap: '<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"/>',
  hourglass: '<path d="M6 3h12M6 21h12M7 3c0 5 10 5 10 9s-10 4-10 9M17 3c0 5-10 5-10 9s10 4 10 9"/>'
};
const portalIcon = (name, cls = '') => `<svg class="aa-i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${PORTAL_ICONS[name] || ''}</svg>`;
const PORTAL_TABS = [['home','Início'],['agenda','Agenda'],['evo','Evolução'],['pay','Mensalidades'],['cad','Meus dados']];
const PORTAL_TAB_ICONS = { home: 'home', agenda: 'calendar', evo: 'chart', pay: 'wallet', cad: 'athlete' };
// Primeiro nome com inicial maiúscula e o resto minúsculo (contas do Google às vezes vêm como "cezar" ou "CEZAR")
const portalFirst = name => { const f = String(name || '').trim().split(/\s+/)[0] || ''; return f ? f[0].toLocaleUpperCase('pt-BR') + f.slice(1).toLocaleLowerCase('pt-BR') : ''; };
// Data e hora de Brasília de um instante gravado (competições): "2026-12-13T23:00:00+00" é dia 13 às 20:00
const PORTAL_TZ = { timeZone: 'America/Sao_Paulo' };
const portalLocalDate = ts => new Date(ts).toLocaleDateString('en-CA', PORTAL_TZ);
const portalLocalHM = (ts, minus = 0) => new Date(new Date(ts).getTime() - minus * 60000).toLocaleTimeString('pt-BR', { ...PORTAL_TZ, hour: '2-digit', minute: '2-digit' });
const portalUpcoming = athlete => PORTAL.competitions.filter(x => x.team_id === athlete.team_id && x.scheduled_at && x.scheduled_at >= new Date().toISOString() && !['completed', 'cancelled', 'canceled'].includes(x.status))
  .sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
// Gênero pela equipe (teams.gender: 'F', 'M' ou 'Misto'); em equipe mista, a forma neutra
const portalG = (athlete, m, f, x) => ({ F: f, M: m })[portalTeam(athlete)?.gender] ?? x;
const PORTAL_POS_F = { Levantador: 'Levantadora', Oposto: 'Oposta', Ponteiro: 'Ponteira' };
const portalPos = (athlete, pos) => portalTeam(athlete)?.gender === 'F' ? (PORTAL_POS_F[pos] || pos) : pos;
const portalCalled = (athlete, c) => PORTAL.callups.find(k => k.competition_id === c.id && k.athlete_id === athlete.id);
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
  portal$('#hello').innerHTML = `${avatar}<span class="aa-who-text"><small>Atleta Apollo</small><b>${portalEsc(portalFirst(name) || 'Olá')}</b></span>`;
  portal$('#topRight').innerHTML = `${window.PortalNotify ? window.PortalNotify.button() : ''}${apolloHasStaffAccess() ? `<a class="aa-icon-btn aa-icon-btn-wide" href="${APOLLO_SITE.panel}index.html" title="Abrir o painel da equipe Apollo">${portalIcon('dashboard')}<span>Painel</span></a>` : ''}<button class="aa-icon-btn" id="portalLogout" title="Sair" aria-label="Sair da conta">${portalIcon('logout')}</button>`;
  portal$('#portalLogout').onclick = apolloSignOut;
  if (!athlete) {
    portal$('#deps').textContent = '';
    portal$('#tabs').textContent = '';
    portal$('#main').innerHTML = `${portalPage('Atleta Apollo', `Olá, ${portalFirst(name)}`)}<section class="panel panel-pad aa-empty">${portalIcon('info', 'aa-i-lg')}<h2>Nenhum atleta ativo nesta conta</h2><p>Se você é atleta ou responsável e esperava ver alguém aqui, fale com a secretaria da Apollo.</p></section>`;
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
  const comps = portalUpcoming(athlete);
  const prep = next && comps.length ? portalPrepFor(team, comps).get(next.date) : null;
  return `${portalPage(today, portalFirst(name) ? `${hi}, ${portalFirst(name)}` : hi)}
    <section class="aa-hero" aria-label="Próximo treino">
      <div class="aa-hero-top"><span class="aa-hero-label">${portalIcon('clock')}Próximo treino</span>${next ? `<span class="aa-pill aa-pill-red">${portalFromToday(next.date)}</span>` : ''}</div>
      ${next ? `<div class="aa-hero-body">${portalDateBadge(next.date, 'lg')}<div class="aa-hero-text"><h2>${portalEsc(team?.name || 'Equipe a definir')}</h2><p class="aa-when">${portalEsc(next.start)} às ${portalEsc(next.end)}</p></div></div>`
        : `<div class="aa-hero-text"><h2>${portalEsc(team?.name || 'Equipe a definir')}</h2><p class="aa-when">Agenda ainda não cadastrada</p></div>`}
      ${prep ? `<p class="aa-hero-prep">${portalIcon('target')}<span>Treino preparatório para <b>${portalEsc(prep.name)}</b></span></p>` : ''}
      ${next?.note ? `<p class="aa-hero-note">${portalIcon('info')}<span>${portalEsc(next.note)}</span></p>` : ''}
      ${place ? `<p class="aa-hero-place">${portalIcon('location')}<span>${portalEsc(place)}</span></p>` : ''}
      ${next ? `<div class="aa-hero-act">${portalAbsenceButton(athlete, next.date, true)}</div>` : ''}</section>
    ${comps.length ? portalCompHighlight(athlete, portalCompGroups(comps).slice(0, 2)) : ''}
    ${window.PortalLeague ? window.PortalLeague.home(athlete) : ''}
    ${window.PortalUniforms?.home ? window.PortalUniforms.home(athlete) : ''}
    ${window.PortalNotify ? window.PortalNotify.invite() : ''}
    ${window.PortalEval ? window.PortalEval.section() : ''}${window.PortalAnnouncements ? window.PortalAnnouncements.section() : ''}${portalAttention(athlete)}${window.PortalProfile ? window.PortalProfile.attention(athlete) : ''}
    <section class="panel panel-pad">${portalSec('chart', 'Presença registrada', '<button class="aa-link" data-tab="evo">Ver evolução</button>')}
      <div class="aa-tiles"><div><small>Presenças</small><b>${attendance.filter(x => x.status === 'present').length}</b></div>
      <div><small>Faltas</small><b>${attendance.filter(x => x.status === 'absent').length}</b></div>
      <div><small>Justificadas</small><b>${attendance.filter(x => x.status === 'excused').length}</b></div></div></section>
    ${comps.length ? '' : `<section class="panel panel-pad">${portalSec('trophy', 'Próxima competição')}<p class="aa-none">Nenhuma competição agendada para a equipe.</p></section>`}`;
}
// Jogos da mesma competição no mesmo dia (o Manager grava uma linha por jogo) viram um cartão só, com o horário do primeiro jogo
function portalCompGroups(list) {
  const out = [];
  list.forEach(c => { const key = `${portalLocalDate(c.scheduled_at)}|${String(c.name || '').trim().toLowerCase()}`, g = out.find(x => x.key === key);
    if (g) g.games.push(c); else out.push({ ...c, key, games: [c] }); });
  return out.map(g => ({ ...g, opponent: [...new Set(g.games.map(x => (x.opponent || '').trim()).filter(Boolean))].join(', ') }));
}
// Competições da equipe em destaque na Início: todos os atletas da equipe veem (não só os convocados)
function portalCompHighlight(athlete, list) {
  return `<section class="aa-comp" aria-label="Competições da equipe">${list.map(c => {
    const games = c.games || [c], day = portalLocalDate(c.scheduled_at), called = games.map(g => portalCalled(athlete, g)).find(Boolean), reply = portalEventReply(athlete, c.id);
    return `<article class="aa-comp-card"><div class="aa-comp-top"><span class="aa-hero-label">${portalIcon('trophy')}Competição da equipe</span><span class="aa-pill aa-pill-gold">${portalFromToday(day)}</span></div>
      <div class="aa-hero-body">${portalDateBadge(day, 'lg aa-date-gold')}<div class="aa-hero-text"><h2>${portalEsc(c.name)}</h2>${c.opponent ? `<p class="aa-comp-vs">vs ${portalEsc(c.opponent)}</p>` : ''}
        <p class="aa-when">${games.length > 1 ? `${games.length} jogos · 1º às ` : ''}${portalLocalHM(c.scheduled_at)} · chegue às ${portalLocalHM(c.scheduled_at, 60)}</p></div></div>
      ${c.venue_name || c.venue_address ? `<p class="aa-hero-place">${portalIcon('location')}<span>${portalEsc([c.venue_name, c.venue_address].filter(Boolean).join(' · '))}</span></p>` : ''}
      ${called ? `<p class="aa-comp-called">${portalIcon('star')}<span>${portalEsc(portalFirst(athlete.full_name))} foi ${portalG(athlete, 'convocado', 'convocada', 'convocado(a)')}${called.position ? ` · ${portalEsc(portalPos(athlete, called.position))}` : ''}</span></p>` : ''}
      <div class="aa-hero-act">${reply === null ? `<button class="btn primary" data-event="${c.id}">Confirmar disponibilidade</button>` : `<button class="btn ${reply ? 'aa-replied' : 'aa-unavail'}" data-event="${c.id}" title="Toque para mudar a resposta">${portalIcon(reply ? 'check' : 'x')}${reply ? 'Disponível' : 'Indisponível'}</button>`}</div></article>`; }).join('')}</section>`;
}
// Treinos preparatórios: o último dia de treino antes de cada competição (até 14 dias antes) → competição
function portalPrepFor(team, comps) {
  const out = new Map(), days = [...new Set(portalSchedule(team, 35).map(s => s.date))];
  comps.forEach(c => {
    const day = portalLocalDate(c.scheduled_at), limit = new Date(`${day}T12:00:00`); limit.setDate(limit.getDate() - 14);
    const prev = days.filter(d => d < day && new Date(`${d}T12:00:00`) >= limit).pop();
    if (prev && !out.has(prev)) out.set(prev, c);
  });
  return out;
}
// Início: a situação das mensalidades vem das cobranças reais (Asaas) e, só como histórico, do que veio do Tecnofit.
function portalAttention(athlete) {
  const a = window.PortalBilling.attention(athlete);
  const legacy = portalInvoices(athlete).filter(portalPendingInvoice).length;
  const go = '<button class="btn sm primary" data-tab="pay">Ver mensalidades</button>';
  let tone = 'ok', title = 'Tudo em dia', text = 'Nenhuma mensalidade vencida.', action = '';
  if (PORTAL.exempt.has(athlete.id)) return `<section class="panel panel-pad portal-attention is-ok"><p class="aa-kicker">${portalIcon('wallet')}Mensalidades</p><h2>Atleta isento(a)</h2><p>Não há mensalidades a pagar.</p></section>`;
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
function portalPresenceNoticed(athlete, date) {
  return PORTAL.notices.some(n => n.athlete_id === athlete.id && n.kind === 'presence' && n.subject_date === date);
}
// Presença do treino: dois botões quadrados (✓ vou, ✕ não vou). Ausência avisada vira a tag amarela "Justificado".
// big: no cartão do próximo treino, os mesmos dois botões com texto.
function portalAbsenceButton(athlete, date, big = false) {
  if (portalAbsenceNoticed(athlete, date)) return `<span class="aa-tag-just">${portalIcon('info')}Justificado</span>`;
  const going = portalPresenceNoticed(athlete, date), day = portalDate(date);
  return `<span class="aa-att${big ? ' is-big' : ''}" role="group" aria-label="Presença em ${day}">
    <button class="aa-att-btn is-no" data-absence="${date}" aria-label="Não vou: avisar ausência em ${day}" title="Não vou">${portalIcon('x')}${big ? '<span>Não vou</span>' : ''}</button>
    <button class="aa-att-btn is-yes${going ? ' on' : ''}" data-presence="${date}" aria-pressed="${going}" aria-label="${going ? 'Presença confirmada' : 'Vou: confirmar presença'} em ${day}" title="${going ? 'Presença confirmada' : 'Vou'}"${going ? ' disabled' : ''}>${portalIcon('check')}${big ? `<span>${going ? 'Confirmado' : 'Vou'}</span>` : ''}</button></span>`;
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
function portalSheet({ title, body = '', field = '', yes = 'Confirmar', no = 'Cancelar', third = '', required = false, tone = '' }) {
  return new Promise(resolve => {
    const dlg = portal$('#dlg2');
    dlg.innerHTML = `<form method="dialog" class="portal-sheet"><span class="aa-grab" aria-hidden="true"></span><h2 id="dlg2Title">${portalEsc(title)}</h2>${body ? `<p class="muted">${portalEsc(body)}</p>` : ''}
      ${field ? `<div class="field"><label for="sheetField">${portalEsc(field)}</label><textarea class="input" id="sheetField" maxlength="200" rows="3"${required ? ' required aria-required="true" placeholder="Ex.: consulta médica, prova na escola…"' : ''}></textarea>${required ? '<p class="hint" id="sheetHint">Obrigatório para registrar a ausência.</p>' : ''}</div>` : ''}
      <div class="portal-sheet-actions"><button class="btn primary${tone ? ' ' + tone : ''}" value="yes"${required ? ' disabled' : ''}>${portalEsc(yes)}</button>${third ? `<button class="btn" value="third" formnovalidate>${portalEsc(third)}</button>` : ''}<button class="btn ghost" value="no" formnovalidate>${portalEsc(no)}</button></div></form>`;
    const done = () => { dlg.removeEventListener('close', done); resolve({ result: dlg.returnValue, value: (dlg.querySelector('#sheetField')?.value || '').trim() }); };
    dlg.addEventListener('close', done);
    // Justificativa obrigatória: o botão só libera com pelo menos 3 letras
    if (required) { const f = dlg.querySelector('#sheetField'), b = dlg.querySelector('[value="yes"]'); f.addEventListener('input', () => { b.disabled = f.value.trim().length < 3; }); setTimeout(() => f.focus(), 60); }
    dlg.returnValue = 'no'; dlg.showModal();
  });
}
function portalCompetitions(athlete, one = false) {
  const list = portalUpcoming(athlete);
  return (one ? list.slice(0, 1) : list).map(c => { const day = portalLocalDate(c.scheduled_at), called = portalCalled(athlete, c);
    return `<div class="aa-row">${portalDateBadge(day)}<span class="aa-row-main"><b>${portalEsc(c.name)}${c.opponent ? ` <span class="aa-vs">vs ${portalEsc(c.opponent)}</span>` : ''}</b><small>${portalFromToday(day)} · ${portalLocalHM(c.scheduled_at)}${c.venue_name ? ` · ${portalEsc(c.venue_name)}` : ''}${called ? ` · <span class="aa-ok">${portalG(athlete, 'convocado', 'convocada', 'convocado(a)')}</span>` : ''}</small></span>
    ${(reply => reply === null ? `<button class="btn sm primary" data-event="${c.id}">Disponível?</button>` : `<button class="btn sm ${reply ? 'aa-replied' : 'aa-unavail'}" data-event="${c.id}" title="Toque para mudar a resposta">${portalIcon(reply ? 'check' : 'x')}${reply ? 'Disponível' : 'Indisponível'}</button>`)(portalEventReply(athlete, c.id))}</div>`; }).join('') || '<p class="aa-none">Nenhuma competição agendada.</p>';
}
function portalAgenda(athlete, team) {
  const loc = portalLocation(team), todayKey = new Date().toLocaleDateString('en-CA');
  const place = [loc?.venue || loc?.name, loc?.address].filter(Boolean).join(' · ');
  const prep = portalPrepFor(team, portalUpcoming(athlete));
  return `${portalPage(portalContext(athlete, team), 'Agenda')}
    <section class="panel panel-pad">${portalSec('calendar', 'Próximos treinos')}${place ? `<p class="aa-place">${portalIcon('location')}<span>${portalEsc(place)}</span></p>` : ''}
    ${portalSchedule(team, 28, true).map(s => { const c = !s.cancelled && prep.get(s.date);
      return `<div class="aa-row${s.cancelled ? ' is-off' : ''}${c ? ' is-prep' : ''}">${c ? `<p class="aa-prep">${portalIcon('target')}<span>Preparatório · ${portalEsc(c.name)} · ${portalDM(portalLocalDate(c.scheduled_at))}</span></p>` : ''}${portalDateBadge(s.date, s.date === todayKey ? 'is-today' : '')}<span class="aa-row-main"><b class="aa-time">${s.cancelled ? '<s>' : ''}${portalEsc(s.start)} – ${portalEsc(s.end)}${s.cancelled ? '</s>' : ''}</b><small${s.cancelled ? ' class="aa-bad"' : s.note ? ' class="aa-note"' : ''}>${s.note ? portalEsc(s.note) : portalFromToday(s.date)}</small></span>${s.cancelled ? '' : portalAbsenceButton(athlete, s.date)}</div>`; }).join('') || '<p class="aa-none">Horários não cadastrados.</p>'}</section>
    <section class="panel panel-pad">${portalSec('trophy', 'Competições')}${portalCompetitions(athlete)}</section>`;
}
// Evolução: só dados reais (chamadas dos técnicos, avisos de ausência, competições e convocações)
// Evolução tem duas vistas: a Liga da Equipe (padrão) e os números de presença
function portalEvolution(athlete, team) {
  const view = PORTAL.evo || 'liga';
  const seg = `<div class="aa-seg" role="tablist" aria-label="Evolução">${[['liga', 'Liga da Equipe', 'trophy'], ['numeros', 'Meus números', 'chart']].map(([id, label, icon]) =>
    `<button role="tab" data-evo="${id}" aria-selected="${view === id}" class="${view === id ? 'on' : ''}">${portalIcon(icon)}<span>${label}</span></button>`).join('')}</div>`;
  if (view === 'liga' && window.PortalLeague) return `${portalPage(portalContext(athlete, team), 'Evolução')}${seg}${window.PortalLeague.view(athlete)}`;
  return portalNumbers(athlete, team, seg);
}
function portalNumbers(athlete, team, seg) {
  const rows = PORTAL.attendance.filter(x => x.athlete_id === athlete.id).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const count = (s, list = rows) => list.filter(x => x.status === s).length;
  const pct = list => list.length ? Math.round(100 * count('present', list) / list.length) : null;
  const rate = pct(rows);
  const C = 2 * Math.PI * 52, fill = rate === null ? 0 : C * rate / 100;
  const since = d => rows.filter(x => Date.now() - new Date(x.created_at) <= d * 864e5);
  const last30 = since(30), prev30 = rows.filter(x => { const age = Date.now() - new Date(x.created_at); return age > 30 * 864e5 && age <= 60 * 864e5; });
  const r30 = pct(last30), rPrev = pct(prev30), delta = r30 !== null && rPrev !== null ? r30 - rPrev : null;
  // Sequências de presença: faltas justificadas não quebram a sequência
  let cur = 0, best = 0, run = 0;
  rows.forEach(x => { if (x.status === 'present') { run++; best = Math.max(best, run); } else if (x.status === 'absent') run = 0; });
  for (let i = rows.length - 1; i >= 0; i--) { if (rows[i].status === 'present') cur++; else if (rows[i].status === 'absent') break; }
  // Últimos 6 meses
  const months = [...Array(6)].map((_, i) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 5 + i); return d.toLocaleDateString('en-CA').slice(0, 7); });
  const bars = months.map(m => { const list = rows.filter(x => portalLocalDate(x.created_at).slice(0, 7) === m), v = pct(list);
    const label = new Date(`${m}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
    return `<div class="aa-bar${v === null ? ' is-empty' : ''}" role="img" aria-label="${label}: ${v === null ? 'sem chamadas' : `${v}% de presença em ${list.length} treinos`}"><span class="aa-bar-v">${v === null ? '—' : v + '%'}</span><span class="aa-bar-track"><i style="--h:${v || 0}%"></i></span><small>${label}</small></div>`; }).join('');
  const year = String(new Date().getFullYear());
  const teamComps = PORTAL.competitions.filter(c => c.team_id === athlete.team_id && String(c.scheduled_at || '').slice(0, 4) === year && c.scheduled_at < new Date().toISOString());
  const going = PORTAL.notices.filter(n => n.athlete_id === athlete.id && n.kind === 'event_response' && n.value?.attending).map(n => n.value.competitionId);
  const calls = PORTAL.callups.filter(k => k.athlete_id === athlete.id).length;
  const absences = PORTAL.notices.filter(n => n.athlete_id === athlete.id && n.kind === 'absence').length;
  const joined = athlete.joined_at ? Math.max(0, Math.floor((Date.now() - new Date(athlete.joined_at)) / (30.44 * 864e5))) : null;
  const tile = (icon, label, value, sub = '') => `<div class="aa-stat">${portalIcon(icon)}<small>${label}</small><b>${value}</b>${sub ? `<span>${sub}</span>` : ''}</div>`;
  return `${portalPage(portalContext(athlete, team), 'Evolução')}${seg}
    <section class="panel panel-pad">${portalSec('chart', 'Presença nos treinos')}
    <div class="aa-ring-wrap"><div class="aa-ring" role="img" aria-label="${rate === null ? 'Sem chamadas registradas' : `Presença de ${rate}%`}"><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52" class="aa-ring-track"/><circle cx="60" cy="60" r="52" class="aa-ring-fill" stroke-dasharray="${fill.toFixed(1)} ${C.toFixed(1)}"/></svg><span><b>${rate === null ? '—' : rate + '%'}</b><small>presença</small></span></div>
    <div class="aa-tiles aa-tiles-2"><div><small>Chamadas</small><b>${rows.length}</b></div><div><small>Presenças</small><b>${count('present')}</b></div><div><small>Faltas</small><b>${count('absent')}</b></div><div><small>Justificadas</small><b>${count('excused')}</b></div></div></div></section>
    <section class="panel panel-pad">${portalSec('trend', 'Ritmo')}
      <div class="aa-stats">${tile('flame', 'Sequência atual', cur, cur === 1 ? 'treino seguido' : 'treinos seguidos')}${tile('star', 'Melhor sequência', best, best === 1 ? 'treino' : 'treinos')}
      ${tile('calendar', 'Últimos 30 dias', r30 === null ? '—' : r30 + '%', delta === null ? `${last30.length} chamada(s)` : `<em class="${delta >= 0 ? 'aa-up' : 'aa-down'}">${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta)} p.p.</em> vs. 30 dias antes`)}
      ${tile('clock', 'Tempo de Apollo', joined === null ? '—' : joined < 12 ? `${joined} ${joined === 1 ? 'mês' : 'meses'}` : `${Math.floor(joined / 12)} ${joined < 24 ? 'ano' : 'anos'}`, athlete.joined_at ? `desde ${portalDate(athlete.joined_at)}` : '')}</div></section>
    <section class="panel panel-pad">${portalSec('chart', 'Presença mês a mês')}<div class="aa-bars">${bars}</div><p class="hint">Percentual de presença nas chamadas de cada mês.</p></section>
    <section class="panel panel-pad">${portalSec('trophy', `Competições em ${year}`)}
      <div class="aa-stats">${tile('trophy', 'Da equipe', teamComps.length, 'já disputadas')}${tile('check', 'Disponível', teamComps.filter(c => going.includes(c.id)).length, 'respostas pelo app')}
      ${tile('star', 'Convocações', calls, 'registradas')}${tile('info', 'Ausências avisadas', absences, 'pelo app')}</div></section>
    <section class="panel panel-pad aa-soon">${portalSec('target', 'Avaliações técnicas')}<p>Avaliações técnicas e scout aparecerão aqui quando forem vinculados ao cadastro do atleta.</p></section>`;
}
function portalPayments(athlete, team) {
  return portalPage(portalContext(athlete, team), 'Mensalidades') + window.PortalBilling.render(athlete) + portalPaymentHistory(athlete);
}
function portalPaymentHistory(athlete) {
  if (PORTAL.exempt.has(athlete.id)) return `<section class="panel panel-pad billing-history aa-exempt-note">${portalSec('shield', 'Histórico')}<p><b>Atleta isento(a).</b> Não há mensalidades a pagar enquanto a isenção estiver valendo.</p></section>`;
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
  const initials = String(athlete.full_name || '').trim().split(/\s+/).filter(Boolean).map(w => w[0]).filter((_, i, a) => i === 0 || i === a.length - 1).join('').toUpperCase();
  const fact = (icon, label, value) => `<div class="aa-fact">${portalIcon(icon)}<span><small>${label}</small><b>${value}</b></span></div>`;
  return `${portalPage(portalContext(athlete, team), 'Meus dados')}
    <section class="aa-id" aria-label="Atleta"><span class="aa-id-av" aria-hidden="true">${portalEsc(initials || 'A')}</span><div class="aa-id-main"><h2>${portalEsc(athlete.full_name)}</h2>
      <p>${portalEsc(team?.name || 'Equipe a definir')}${athlete.position ? ` · ${portalEsc(athlete.position)}` : ''}</p>
      <div class="aa-id-tags">${athlete.jersey_number != null && athlete.jersey_number !== '' ? `<span class="aa-pill">${portalIcon('shirt')}Nº ${portalEsc(athlete.jersey_number)}</span>` : ''}<span class="aa-pill">${portalIcon(minor ? 'team' : 'athlete')}${minor ? 'Menor de idade' : 'Atleta adulto(a)'}</span>${PORTAL.exempt.has(athlete.id) ? `<span class="aa-pill aa-pill-ok">${portalIcon('shield')}Isento(a)</span>` : ''}</div></div></section>
    ${mine}
    <section class="panel panel-pad${mine ? ' mt' : ''}">${portalSec('team', 'Equipe e autorizações')}
    <div class="aa-facts">${mine ? '' : fact('athlete', 'Atleta', portalEsc(athlete.full_name)) + fact('calendar', 'Nascimento', portalDate(athlete.birth_date))}
    ${fact('team', 'Equipe', portalEsc(team?.name || '—'))}${fact('location', 'Núcleo', portalEsc(loc?.name || '—'))}${fact('flag', 'Na Apollo desde', portalDate(athlete.joined_at))}</div>
    ${minor ? `<p class="aa-callout">${portalIcon('info')}<span>Autorizações para menores devem ser enviadas pelo responsável legal vinculado a esta conta.</span></p>` : ''}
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
  const target = event.target.closest('[data-tab],[data-athlete],[data-evo],[data-absence],[data-presence],[data-event],[data-consent]');
  if (!target) return;
  if (target.dataset.evo) { PORTAL.evo = target.dataset.evo; portalRender(); return; }
  if (target.dataset.tab) { PORTAL.tab = target.dataset.tab; portalRender(); portalToTop(); if(PORTAL.tab==='pay')window.PortalBilling.notify(); return; }
  if (target.dataset.athlete) { PORTAL.selected = target.dataset.athlete; portalRender(); window.PortalBilling.notify(); return; }
  try {
    if (target.dataset.absence) {
      // O motivo aparece para o técnico na chamada do Manager App (já marcada como justificada)
      const { result, value } = await portalSheet({ title: `Não vai ao treino de ${portalDate(target.dataset.absence)}?`,
        body: 'Conte o motivo. O técnico verá a falta como justificada na chamada.', field: 'Justificativa', required: true, yes: 'Registrar ausência', no: 'Voltar' });
      if (result !== 'yes' || value.length < 3) return;
      await portalNotice('absence', target.dataset.absence, { reason: value.slice(0, 200) });
      portalToast('Ausência registrada como justificada.'); window.PortalLeague?.reset();
    } else if (target.dataset.presence) {
      const { result } = await portalSheet({ title: `Confirmar presença no treino de ${portalDate(target.dataset.presence)}?`,
        body: 'Sua confirmação fica registrada. Se mudar de ideia, toque em ✕ e informe o motivo da ausência.', yes: 'Confirmar presença', no: 'Voltar', tone: 'aa-ok-btn' });
      if (result !== 'yes') return;
      await portalNotice('presence', target.dataset.presence, { going: true });
      portalToast('Presença confirmada.'); window.PortalLeague?.reset();
    } else if (target.dataset.event) {
      // Disponibilidade para a competição: o técnico vê a resposta ao convocar (o Manager alerta se convocar alguém indisponível)
      const who = portalCurrent(), comp = PORTAL.competitions.find(c => c.id === target.dataset.event);
      const adult = !portalMinor(who), name = portalFirst(who.full_name);
      const { result } = await portalSheet({ title: adult ? `Você está ${disponível} para ${comp?.name || 'esta competição'}?` : `${name} está disponível para ${comp?.name || 'esta competição'}?`,
        body: 'O técnico vê esta resposta na hora de fazer a convocação. Você pode mudar depois.', yes: 'Disponível', third: 'Indisponível', no: 'Voltar', tone: 'aa-ok-btn' });
      if (result === 'no') return;
      await portalNotice('event_response', null, { competitionId: target.dataset.event, attending: result === 'yes' });
      portalToast(result === 'yes' ? 'Disponibilidade confirmada.' : 'Indisponibilidade registrada.'); window.PortalLeague?.reset();
    } else if (target.dataset.consent) {
      await portalNotice('image_consent', null, { authorized: target.dataset.consent === 'yes' });
      portalToast('Sua resposta foi registrada.');
    }
  } catch (error) { portalToast(`Não foi possível registrar: ${error.message}`, true); }
});
portalLoad().catch(error => portalError(error.message));
