/* Maps the existing Manager App data into the v2 presentation model. */
'use strict';

const LIVE = { ready: false, loading: false, error: '', teamCoachIds: new Map() };
// Nomes chegam com espaços sobrando de cadastros antigos; sem isso a ordem alfabética e as buscas falham
const cleanName = s => String(s || '').replace(/\s+/g, ' ').trim();
let PORTAL_ACCESS = [];
async function liveReload() {
  if (typeof payBonusReset === 'function') payBonusReset();
  await liveLoadPanel(false);
  if (seesFinance()) await financeManualRefresh();
  render();
}
// Sem sessão a gravação iria como anônima e o banco descartaria sem erro
async function liveRequireSession() {
  if (typeof archiveActive === 'function' && archiveActive()) throw new Error('O arquivo do ciclo é somente leitura.');
  if (typeof apolloCheckSession === 'function' && !(await apolloCheckSession()))
    throw new Error('Sua sessão terminou. Entre novamente para salvar.');
}
async function liveWrite(table, payload, id = null) {
  await liveRequireSession();
  const query = id ? financeDbClient().from(table).update(payload).eq('id', id)
    : financeDbClient().from(table).insert(payload);
  const { data, error } = await query.select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('Nenhum registro foi gravado. Confira suas permissões.');
  return data[0];
}
async function liveDelete(table, id) {
  await liveRequireSession();
  const { data, error } = await financeDbClient().from(table).delete().eq('id', id).select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('Nenhum registro foi excluído. Confira suas permissões.');
}
// Ordem fixa: sem ela, a leitura de 500 em 500 pode repetir ou pular linhas (presenças passam de 4 mil)
// A 1ª página traz o total; as demais saem em paralelo (antes eram uma depois da outra, e cada
// offset maior ficava mais lento: presenças levavam ~26 s só nisso).
async function liveAll(table, columns = '*', order = 'id') {
  const PAGE = 500, PARALLEL = 4;
  const page = async (start, count) => {
    let query = financeDbClient().from(table).select(columns, count ? { count: 'exact' } : undefined);
    for (const column of order.split(',')) query = query.order(column.trim());
    const { data, error, count: total } = await query.range(start, start + PAGE - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    return { data, total };
  };
  const first = await page(0, true);
  if (first.data.length < PAGE) return first.data;
  const total = first.total ?? Infinity;
  const pages = [first.data];
  const starts = [];
  for (let s = PAGE; s < total; s += PAGE) starts.push(s);
  if (!Number.isFinite(total)) { // sem total do servidor: volta ao modo sequencial
    for (let s = PAGE; ; s += PAGE) { const next = (await page(s, false)).data; pages.push(next); if (next.length < PAGE) break; }
    return pages.flat();
  }
  const results = new Array(starts.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(PARALLEL, starts.length) }, async () => {
    while (cursor < starts.length) { const i = cursor++; results[i] = (await page(starts[i], false)).data; }
  }));
  return pages.concat(results).flat();
}
// Presenças e registros de treino só são gravados pelo app dos técnicos, nunca por este painel:
// recarregar depois de salvar um atleta/equipe não precisa buscar milhares de linhas de novo.
const LIVE_HEAVY = { at: 0, logs: null, attendance: null, ttl: 10 * 60 * 1000 };
async function liveHeavy(force) {
  if (!force && LIVE_HEAVY.logs && Date.now() - LIVE_HEAVY.at < LIVE_HEAVY.ttl) return [LIVE_HEAVY.logs, LIVE_HEAVY.attendance];
  const [logs, attendance] = await Promise.all([
    liveAll('training_logs', 'id,team_id,coach_id,conducted_by,started_at,ended_at,duration_minutes'),
    liveAll('attendance', 'log_id,athlete_id,status', 'log_id,athlete_id')
  ]);
  Object.assign(LIVE_HEAVY, { at: Date.now(), logs, attendance });
  return [logs, attendance];
}

// Grade por ciclo: team_season_schedules (067). Preenchido em liveLoadPanel.
let TEAM_GRADES = new Map();
// Período de treinos de cada ciclo (migração 106): data geral (seasons) e a de cada equipe (team_cycles, em TEAMS[].cycles).
// Entre o último treino de um ciclo e o primeiro do seguinte é recesso: sem mensalidade e sem agendamento.
let SEASON_DATES = new Map();
function teamCycleOf(t, year) {
  const own = (t && t.cycles && t.cycles[year]) || {}, g = SEASON_DATES.get(Number(year)) || {};
  return { from: own.from || g.from || null, until: own.until || g.until || null, own, general: g };
}
function teamTrainsOn(t, dateStr) {
  const c = teamCycleOf(t, Number(String(dateStr).slice(0, 4)));
  return !(c.from && dateStr < c.from) && !(c.until && dateStr > c.until);
}
// Grade que vale no ciclo: a da linha do ciclo (vazia se a equipe não treina no ciclo); senão teams.training_schedule.
function liveGradeOf(team, year) {
  const row = TEAM_GRADES.get(`${team.id}|${year}`);
  return row ? (row.active ? row.schedule : []) : liveTeamSchedule(team.training_schedule);
}
function liveTeamSchedule(raw) {
  if (Array.isArray(raw)) return raw.filter(s => s && Number.isInteger(Number(s.day)))
    .map(s => ({ day: Number(s.day), start: s.start || '', end: s.end || '' }))
    .filter(s => s.start && s.end);
  if (raw && typeof raw === 'object') return Object.entries(raw)
    .map(([day, s]) => ({ day: Number(day), start: s?.start || '', end: s?.end || '' }))
    .filter(s => Number.isInteger(s.day) && s.start && s.end);
  return [];
}

// Frequência e valor lidos do texto do plano. Cadastros antigos escrevem o mesmo pacote
// de outro jeito ("1x semana - R$ 98,90 (Equipe Aldrin)"), então a comparação usa esses dois dados.
function planTerms(raw) {
  const label = String(raw || '');
  const days = Number((label.match(/(\d+)\s*x/i) || [])[1]) || 0;
  const amount = (label.match(/R\$\s*([\d.]+,\d{2})/) || [])[1];
  return { days, value: amount ? Math.round(Number(amount.replace(/\./g, '').replace(',', '.')) * 100) : 0 };
}
const planMatches = (p, raw) => { if (p.sourceLabel === raw) return true; const t = planTerms(raw); return !!t.days && !!t.value && p.days === t.days && p.value === t.value; };
function livePlan(raw, nucleusId, teamId, index) {
  const label = String(raw || '');
  const days = Number((label.match(/(\d+)\s*x\s*por\s*semana/i) || [])[1]) || 0;
  const amount = (label.match(/R\$\s*([\d.]+,\d{2})/) || [])[1];
  const fee = (label.match(/taxa de matr[ií]cula de\s*R\$\s*([\d.]+,\d{2})/i) || [])[1];
  const cents = str => str ? Math.round(Number(str.replace(/\./g, '').replace(',', '.')) * 100) : 0;
  return { id: index, days, value: cents(amount), fee: cents(fee), n: nucleusId, teams: [teamId], sourceLabel: label };
}

async function liveLoadPanel(forceHeavy = true) {
  if (LIVE.loading) return;
  LIVE.loading = true; LIVE.error = '';
  try {
    await seasonLoad().catch(() => {});
    seasonSyncMonths();
    if (typeof finApplyLens === 'function') finApplyLens();
    const access = APOLLO_AUTH.access;
    const role = access.role;
    const isAdmin = role === 'admin';
    const finance = role === 'admin' || role === 'finance';
    // Migração 061: payment_plan e payment_bank não são mais legíveis em athletes; vêm de v2_athlete_payment_settings.
    // Coluna nova de athletes precisa entrar nesta lista e ser concedida ao papel authenticated na migração.
    const athleteColumns = finance ? 'id,team_id,full_name,birth_date,position,jersey_number,photo_url,phone,parent_phone,parent_email,health_notes,is_active,joined_at,left_at,created_at,updated_at,cpf,rg,email,address,emergency_contact,parent_name,parent_cpf,parent_rg,height,weight,terms_accepted,raw_form_data,anamnesis_restrictions,anamnesis_pain,anamnesis_fainting,anamnesis_posture,anamnesis_lesion,anamnesis_surgery,anamnesis_deficiency,anamnesis_other_activities,anamnesis_eating_habits,anamnesis_meals_per_day,anamnesis_personal_history,anamnesis_continuous_illness,anamnesis_diagnostics,anamnesis_family_history,anamnesis_medications,anamnesis_observations,training_days' : role === 'coach'
      ? 'id,team_id,full_name,birth_date,phone,parent_phone,parent_email,is_active,joined_at,left_at,created_at,position,jersey_number'
      : 'id,team_id,full_name,birth_date,email,cpf,rg,phone,parent_name,parent_phone,parent_email,address,is_active,joined_at,left_at,created_at,position,jersey_number';
    const teamColumns = finance ? '*' : 'id,name,category,gender,training_days,training_time,gym_location,is_active,training_schedule,location_id,description,age_min,age_max,available_for_booking';
    let [locations, teams, links, athletes, athletePayments, tryouts, coaches, unavailable, cancellations, [logs, attendance], competitions, staff, portalLinks, trainingChanges, trainingSubs, seenRows] = await Promise.all([
      liveAll('training_locations', 'id,name,venue,address,phone,notes,is_active'),
      liveAll('teams', teamColumns),
      liveAll('team_coaches', 'team_id,coach_id,is_head', 'team_id,coach_id'),
      liveAll('athletes', athleteColumns),
      // Plano e banco do atleta: tabela privada (RLS por permissão de Pacotes). Sem permissão, segue vazio.
      finance ? liveAll('v2_athlete_payment_settings', 'athlete_id,payment_plan,payment_bank,exempt,exempt_reason', 'athlete_id')
        .catch(() => liveAll('v2_athlete_payment_settings', 'athlete_id,payment_plan,payment_bank', 'athlete_id')).catch(() => []) : Promise.resolve([]),
      liveAll('tryouts', 'id,name,minor_name,whatsapp_phone,scheduled_at,target_team,team_id,status,reschedule_count,archived_at,created_at,approved_at,athlete_id,booking_consent'),
      isAdmin ? liveAll('profiles', 'id,full_name,email,phone,role,is_active') : liveAll('profiles', 'id,full_name,email,phone,role,is_active'),
      liveAll('team_unavailable_dates', 'team_id,date', 'team_id,date'),
      liveAll('v2_training_cancellations', 'team_id,training_date,reason,late,lost_minutes,makeup_required,waived_at', 'team_id,training_date'),
      liveHeavy(forceHeavy),
      liveAll('competitions', 'id,team_id,name,scheduled_at,venue_name,status,opponent,round,competition_type'),
      isAdmin ? liveAll('v2_staff', 'user_id,role,permissions,is_active', 'user_id') : Promise.resolve([]),
      isAdmin ? liveAll('v2_athlete_access', 'user_id,athlete_id,relation', 'user_id,athlete_id') : Promise.resolve([]),
      // Exceções de treino (migração 048): mudanças de horário, treinos extras e substitutos
      liveAll('v2_training_changes', 'id,team_id,training_date,kind,start_time,end_time,makeup_for', 'id').catch(() => []),
      liveAll('v2_training_substitutes', 'team_id,training_date,substitute_id', 'team_id,training_date').catch(() => []),
      // Último acesso de cada usuário (migração 122): só a administração lê
      isAdmin ? financeDbClient().rpc('admin_last_seen').then(r => r.data || [], () => []) : Promise.resolve([])
    ]);
    // Ciclo: cada evento pertence ao ciclo da sua própria data; o que é do cadastro (atletas, equipes) segue como está.
    // Agendamentos de teste valem no ciclo do primeiro contato e no do agendamento.
    const inCycle = v => seasonHas(SEASON, v);
    // Folha: dezembro do ciclo anterior continua até 31/01 para fechar e pagar (só lançamentos, pagamentos e treinos do app).
    // Temporariamente, 2026 inteiro (seasonPayrollWindow)
    const carry = typeof seasonPayrollWindow === 'function' ? seasonPayrollWindow() : null;
    const inPay = v => inCycle(v) || (!!carry && seasonHas(carry, v));
    const carryLogs = carry ? logs.filter(l => !inCycle(l.started_at) && seasonHas(carry, l.started_at)) : [];
    const cycleLogs = logs.filter(l => inCycle(l.started_at));
    const cycleLogIds = new Set(cycleLogs.map(l => l.id));
    // Presenças dos treinos anteriores: a revisão da Folha mostra "chamada com N presentes"
    const carryIds = new Set(carryLogs.map(l => l.id)), carryAtt = new Map();
    attendance.forEach(a => { if (carryIds.has(a.log_id)) carryAtt.set(a.log_id, { ...(carryAtt.get(a.log_id) || {}), [a.athlete_id]: a.status }); });
    logs = cycleLogs; attendance = attendance.filter(a => cycleLogIds.has(a.log_id));
    // Datas sem novos testes valem para todos os ciclos (a tabela não tem ciclo): no Ciclo 2027 o admin vê e altera também
    // as de dezembro de 2026, e vice-versa, sem trocar de ciclo. Só são consultadas data a data (t.blocked.includes).
    cancellations = cancellations.filter(u => inCycle(u.training_date));
    trainingChanges = trainingChanges.filter(c => inCycle(c.training_date)); trainingSubs = trainingSubs.filter(x => inCycle(x.training_date));
    competitions = competitions.filter(c => inCycle(c.scheduled_at));
    tryouts = tryouts.filter(b => inCycle(b.scheduled_at) || inCycle(b.created_at));
    // Matrícula do zero em andamento (migração 095): rascunho na equipe técnica interna, fora das listas até a conclusão
    const DRAFT_TEAM = '00000000-0000-4000-8000-000000002027';
    teams = teams.filter(t => t.id !== DRAFT_TEAM);
    athletes = athletes.filter(a => a.team_id !== DRAFT_TEAM);
    const user = APOLLO_AUTH.user;
    LIVE.teamCoachIds = new Map();
    for (const link of links) LIVE.teamCoachIds.set(link.team_id,
      [...(LIVE.teamCoachIds.get(link.team_id) || []), link.coach_id]);
    const ownProfile = coaches.find(p => p.id === user.id);
    const roleNames = { admin: 'Administrador', finance: 'Financeiro', coordination: 'Coordenação técnica', attendance: 'Atendimento', coach: 'Técnico', marketing: 'Marketing' };
    const staffById = new Map(staff.map(s => [s.user_id, s]));
    const seenById = new Map(seenRows.map(r => [r.user_id, r]));
    // "Hoje às 14:32 · Manager App" (horário de Brasília)
    const seenLabel = id => {
      const r = seenById.get(id);
      if (!r) return 'Nunca acessou';
      const tz = { timeZone: 'America/Sao_Paulo' }, d = new Date(r.last_seen_at);
      const day = x => new Intl.DateTimeFormat('en-CA', tz).format(x);
      const hour = new Intl.DateTimeFormat('pt-BR', { ...tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
      const when = day(d) === day(new Date()) ? 'Hoje' : day(d) === day(new Date(Date.now() - 864e5)) ? 'Ontem' : new Intl.DateTimeFormat('pt-BR', { ...tz, day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
      const app = { manager: 'Manager App', huddle: 'Huddle', atleta: 'Atleta Apollo' }[r.app];
      return `${when} às ${hour}${app ? ' · ' + app : ''}`;
    };
    USERS = (isAdmin ? coaches : [ownProfile].filter(Boolean)).map(p => {
      const row = staffById.get(p.id);
      const systemRole = p.id === user.id ? role : row?.role || (p.role === 'admin' ? 'admin' : p.role === 'coach' ? 'coach' : null);
      const uiRole = roleNames[systemRole] || 'Atendimento';
      const defaults = ROLE_PRESETS[uiRole] || ROLE_PRESETS['Atendimento'];
      const perms = Object.fromEntries(PAGES.map(page => [page.id,
        p.id === user.id ? (access.pages?.[page.id]?.edit ? 'edit' : access.pages?.[page.id]?.view ? 'view' : 'none')
          : (row?.permissions?.[page.id] || defaults[page.id] || 'none')]));
      return { id: p.id, name: p.full_name || p.email, email: p.email,
        role: uiRole, legacyRole: p.role, unassigned: p.role === 'customer' && !row,
        coachId: systemRole === 'coach' ? p.id : null,
        active: p.is_active !== false && row?.is_active !== false && !(p.role === 'customer' && !row),
        last: p.id === user.id ? 'Agora' : seenLabel(p.id), perms };
    });
    if (!USERS.some(p => p.id === user.id)) USERS.unshift({ id: user.id,
      name: ownProfile?.full_name || user.user_metadata?.full_name || user.email,
      email: user.email, role: roleNames[role], coachId: role === 'coach' ? user.id : null,
      active: true, last: 'Agora', perms: Object.fromEntries(PAGES.map(p => [p.id,
        access.pages?.[p.id]?.edit ? 'edit' : access.pages?.[p.id]?.view ? 'view' : 'none'])) });
    S.userId = user.id;

    NUCLEI.splice(0, NUCLEI.length, ...locations.map(n => ({
      id: n.id, name: n.name, venue: n.venue || n.name, address: n.address || '', phone: n.phone || '', notes: n.notes || ''
    })));
    COACHES.splice(0, COACHES.length, ...coaches.filter(p => p.role === 'coach' && p.is_active !== false)
      .map(c => ({ id: c.id, name: c.full_name, phone: c.phone || '', rate: 0, daily: 0, pix: '' })));
    const blocked = new Map();
    unavailable.forEach(u => blocked.set(u.team_id, [...(blocked.get(u.team_id) || []), u.date]));
    const cancelled = new Map(), cancelInfo = new Map(), changesByTeam = new Map();
    cancellations.forEach(u => {
      cancelled.set(u.team_id, [...(cancelled.get(u.team_id) || []), u.training_date]);
      cancelInfo.set(u.team_id, { ...(cancelInfo.get(u.team_id) || {}), [u.training_date]: { reason: u.reason || '', late: !!u.late,
        lost: u.lost_minutes || 0, makeupRequired: !!u.makeup_required, waived: !!u.waived_at } });
    });
    trainingChanges.forEach(c => changesByTeam.set(c.team_id, [...(changesByTeam.get(c.team_id) || []), { id: c.id, date: c.training_date,
      kind: c.kind, start: String(c.start_time).slice(0, 5), end: String(c.end_time).slice(0, 5), makeupFor: c.makeup_for || null }]));
    TRAINING_SUBS = new Map(trainingSubs.map(x => [`${x.team_id}|${x.training_date}`, x.substitute_id]));
    // Classificação e posições abertas (migração 060). Se ainda não foi aplicada, a tela segue sem esses dados.
    const [competitiveRows, openRows] = await Promise.all([
      liveAll('teams', 'id,competitive').catch(() => []), liveAll('team_open_positions', 'team_id,position', 'team_id,position').catch(() => [])]);
    const competitiveOf = new Map(competitiveRows.map(r => [r.id, r.competitive === true]));
    // Grade por ciclo (migração 067). Sem a migração ou sem linha no ciclo, vale teams.training_schedule.
    TEAM_GRADES = new Map((await liveAll('team_season_schedules', 'team_id,season,schedule,active', 'team_id,season').catch(() => []))
      .map(r => [`${r.team_id}|${r.season}`, { schedule: liveTeamSchedule(r.schedule), active: r.active !== false }]));
    const [seasonDates, cycleRows] = await Promise.all([
      liveAll('seasons', 'year,trainings_from,trainings_until', 'year').catch(() => []),
      liveAll('team_cycles', 'team_id,season,starts_on,ends_on', 'team_id,season').catch(() => [])]);
    SEASON_DATES = new Map(seasonDates.map(r => [Number(r.year), { from: r.trainings_from || null, until: r.trainings_until || null }]));
    const cyclesOf = id => Object.fromEntries(cycleRows.filter(r => r.team_id === id).map(r => [Number(r.season), { from: r.starts_on || null, until: r.ends_on || null }]));
    const positionOfTryout = new Map((await liveAll('tryouts', 'id,position').catch(() => [])).map(r => [r.id, r.position || '']));
    TEAMS = teams.map(t => ({
      competitive: competitiveOf.get(t.id) === true, openPositions: openRows.filter(r => r.team_id === t.id).map(r => r.position),
      id: t.id, name: t.name, category: t.category || '', desc: t.description || '',
      ageMin: t.age_min ?? '', ageMax: t.age_max ?? null, gender: t.gender || 'Misto',
      n: t.location_id || locations.find(n => n.name === t.gym_location)?.id || null,
      coach: links.find(x => x.team_id === t.id && x.is_head)?.coach_id || links.find(x => x.team_id === t.id)?.coach_id || null,
      available: t.available_for_booking !== false, active: t.is_active !== false,
      schedule: liveGradeOf(t, SEASON.year), baseSchedule: liveTeamSchedule(t.training_schedule),
      cycleGrade: TEAM_GRADES.has(`${t.id}|${SEASON.year}`), cycleActive: TEAM_GRADES.get(`${t.id}|${SEASON.year}`)?.active !== false, blocked: blocked.get(t.id) || [], cancelled: cancelled.get(t.id) || [],
      cancelInfo: cancelInfo.get(t.id) || {}, changes: changesByTeam.get(t.id) || [], cycles: cyclesOf(t.id)
    }));
    const planMap = new Map();
    let planNumber = 1;
    if (finance) teams.forEach(t => (t.available_payment_plans || []).forEach(raw => {
      const key = `${t.location_id}|${raw}`;
      if (planMap.has(key)) { planMap.get(key).teams.push(t.id); return; }
      planMap.set(key, livePlan(raw, t.location_id, t.id, planNumber++));
    }));
    PLANS = [...planMap.values()];
    const paymentOf = new Map(athletePayments.map(p => [p.athlete_id, p]));
    athletes.forEach(a => { const p = paymentOf.get(a.id); a.payment_plan = p?.payment_plan || null; a.payment_bank = p?.payment_bank || null; a.exempt = p?.exempt === true; a.exempt_reason = p?.exempt_reason || null; });
    ATHLETES = athletes.map(a => ({
      id: a.id, teamId: a.team_id, name: cleanName(a.full_name), birth: a.birth_date || '',
      email: a.email || '', cpf: a.cpf || '', rg: a.rg || '', phone: a.phone || '',
      parentName: cleanName(a.parent_name), parentPhone: a.parent_phone || '',
      address: a.address || '', bank: finance ? (a.payment_bank || '') : '',
      plan: finance ? (a.payment_plan || '') : '',
      exempt: finance && a.exempt === true, exemptReason: finance ? (a.exempt_reason || '') : '',
      planId: finance ? (PLANS.find(p => p.sourceLabel === a.payment_plan && p.teams.includes(a.team_id))
        || PLANS.find(p => p.teams.includes(a.team_id) && planMatches(p, a.payment_plan)))?.id : null,
      since: a.joined_at || (a.created_at || '').slice(0, 10) || ymd(TODAY), active: seasonAthleteState(SEASON, a, SEASON_REENROLL) !== 'out',
      // Cadastro ativo de verdade (is_active), independente do ciclo: é o que a ficha mostra e grava no Status
      isActive: a.is_active !== false,
      reenrollPending: seasonAthleteState(SEASON, a, SEASON_REENROLL) === 'pending'
    }));
    PORTAL_ACCESS = portalLinks.map(link => ({ ...link,
      userName: coaches.find(p => p.id === link.user_id)?.full_name || 'Conta sem perfil',
      userEmail: coaches.find(p => p.id === link.user_id)?.email || '',
      athleteName: athletes.find(a => a.id === link.athlete_id)?.full_name || 'Atleta não encontrado'
    }));
    const statuses = { PENDING: 'Pendente', CONFIRMED: 'Agendado', CANCELED: 'Cancelado', CANCELLED: 'Cancelado',
      IN_EVALUATION: 'Em avaliação', IN_REGISTRATION: 'Em cadastro', REJECTED: 'Reprovado', TECNOFIT: 'Tecnofit', MISSED: 'Ausente' };
    BOOKINGS = tryouts.map(b => ({
      id: b.id, nome: cleanName(b.name), nomeMenor: cleanName(b.minor_name), whatsapp: b.whatsapp_phone || '',
      teamId: b.team_id || TEAMS.find(t => b.target_team === t.name)?.id
        || TEAMS.find(t => String(b.target_team || '').startsWith(`${t.name} - `))?.id || null,
      date: b.scheduled_at ? b.scheduled_at.slice(0, 16) : '', status: statuses[String(b.status || '').toUpperCase()] || 'Pendente',
      reag: b.reschedule_count || 0, archived: !!b.archived_at, createdAt: (b.created_at || '').slice(0, 10),
      approvedAt: b.approved_at || '', athleteId: b.athlete_id || null, bookingConsent: b.booking_consent || null, position: positionOfTryout.get(b.id) || ''
    })).filter(b => b.teamId && b.date);
    // Ciclo 2027: jornada de cada agendamento (matrícula, página do cadastro e cobrança no Asaas). Sem a migração 115, só o status vale.
    if (journeyOn()) { JOURNEYS.clear(); await journeyLoad(BOOKINGS.map(b => b.id)); }
    const attendanceByLog = new Map();
    attendance.forEach(a => { if (!attendanceByLog.has(a.log_id)) attendanceByLog.set(a.log_id, {});
      attendanceByLog.get(a.log_id)[a.athlete_id] = a.status; });
    // Horas de quem conduziu o treino (substituto) ou, sem registro, de quem confirmou
    SESSIONS = logs.map(l => ({ teamId: l.team_id, coach: l.conducted_by || l.coach_id, startedAt: l.started_at, date: l.started_at.slice(0, 10),
      start: l.started_at.slice(11, 16), hours: (l.duration_minutes || 0) / 60,
      recorded: attendanceByLog.has(l.id), att: attendanceByLog.get(l.id) || {} }));
    PAY_CARRY_SESSIONS = carryLogs.map(l => ({ teamId: l.team_id, coach: l.conducted_by || l.coach_id, startedAt: l.started_at, date: l.started_at.slice(0, 10),
      start: l.started_at.slice(11, 16), hours: (l.duration_minutes || 0) / 60, recorded: carryAtt.has(l.id), att: carryAtt.get(l.id) || {} }));
    // Data e hora no fuso local (scheduled_at vem em UTC); canceladas ficam fora da agenda
    COMPETITIONS.splice(0, COMPETITIONS.length, ...competitions.filter(c => c.status !== 'cancelled').map(c => { const d = new Date(c.scheduled_at); return {
      id: c.id, teamId: c.team_id, name: c.name, date: ymd(d), time: `${pad(d.getHours())}:${pad(d.getMinutes())}`, place: c.venue_name || '',
      opponent: c.opponent || '', round: c.round || '', type: c.competition_type || 'game', status: c.status || 'upcoming' }; }));
    LEDGER = []; DELINQ = []; IMPORTS = []; COACH_ITEMS = []; PAYOUTS = {}; PAY_STAFF = [];
    if (finance) {
      const [rates, items, payouts, tecnofitLinks] = await Promise.all([
        // pay_model, piece_id e campaign_id: migração 126 (sem ela, a folha segue só com os técnicos)
        liveAll('v2_coach_rates', 'coach_id,hourly_cents,daily_cents,pix_key,pay_model', 'coach_id').catch(() => liveAll('v2_coach_rates', 'coach_id,hourly_cents,daily_cents,pix_key', 'coach_id')),
        liveAll('v2_coach_items', 'id,coach_id,team_id,item_date,kind,description,hours,amount_cents,status,created_by,podium_id,piece_id,campaign_id')
          .catch(() => liveAll('v2_coach_items', 'id,coach_id,team_id,item_date,kind,description,hours,amount_cents,status,created_by,podium_id')),
        liveAll('v2_coach_payouts', 'coach_id,month,amount_cents,paid_at', 'coach_id,month'),
        liveAll('v2_tecnofit_athlete_links', 'athlete_id,client_id', 'athlete_id')
      ]);
      const clientByAthlete = new Map(tecnofitLinks.map(link => [link.athlete_id, link.client_id]));
      ATHLETES.forEach(athlete => { athlete.tecnofitClientId = clientByAthlete.get(athlete.id) || ''; });
      const profileName = id => { const p = coaches.find(x => x.id === id); return p?.full_name || p?.email || 'Sem nome'; };
      const addStaff = (id, pix = '') => { if (!COACHES.some(c => c.id === id) && !PAY_STAFF.some(p => p.id === id)) PAY_STAFF.push({ id, name: profileName(id), area: 'marketing', rate: 0, daily: 0, pix }); };
      for (const r of rates) {
        const coach = COACHES.find(c => c.id === r.coach_id);
        if (coach) Object.assign(coach, { rate: r.hourly_cents, daily: r.daily_cents, pix: r.pix_key || '' });
        else if (r.pay_model === 'marketing') addStaff(r.coach_id, r.pix_key || '');
      }
      items.filter(i => i.kind === 'piece' || i.kind === 'campaign').forEach(i => addStaff(i.coach_id));
      PAY_STAFF.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      COACH_ITEMS = items.filter(i => inPay(i.item_date)).map(i => ({ id: i.id, coach: i.coach_id, teamId: i.team_id,
        date: i.item_date, type: ({ training: 'treino', competition: 'competicao', extra: 'extra', piece: 'peca', campaign: 'campanha' })[i.kind], pieceId: i.piece_id || null, campaignId: i.campaign_id || null,
        desc: i.description, hours: Number(i.hours), amount: i.amount_cents,
        status: ({ approved: 'aprovado', rejected: 'reprovado' })[i.status] || 'pendente',
        origin: i.created_by === i.coach_id ? 'Técnico' : 'Manual', podium: !!i.podium_id }));
      PAYOUTS = Object.fromEntries(payouts.filter(p => inPay(p.month.slice(0, 10))).map(p => [`${p.coach_id}|${p.month.slice(0, 7)}`,
        { paidAt: p.paid_at.slice(0, 10), amount: p.amount_cents }]));
    }
    FIN_MANUAL.splice(0);
    FEEDER.history = [];
    S.cal.nuclei = new Set(NUCLEI.map(n => n.id));
    await serviceMetricsLoad();
    LIVE.ready = true;
  } catch (error) { LIVE.error = error.message; throw error; }
  finally { LIVE.loading = false; }
}
