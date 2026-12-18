/* Visão geral · Agendamentos · Atletas */
'use strict';

/* ═══════════════ VISÃO GERAL ═══════════════ */
const monthKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
let CUR_MONTH = monthKey(TODAY); // acompanha o ciclo exibido (seasonSyncMonths)
const inMonth = (dateStr, key) => dateStr.slice(0, 7) === key;
function monthTotals(key) {
  const rows = LEDGER.filter(l => inMonth(l.date, key));
  const inn = rows.filter(r => r.type === 'in').reduce((s, r) => s + r.amount, 0);
  const out = rows.filter(r => r.type === 'out').reduce((s, r) => s + r.amount, 0);
  return { inn, out, bal: inn - out, mens: rows.filter(r => r.cat === 'Mensalidades').reduce((s, r) => s + r.amount, 0) };
}
// Últimos n meses terminando no mês de referência do ciclo; nunca inclui meses de outro ciclo
const lastMonths = n => {
  const [ay, am] = seasonAnchorMonth().split('-').map(Number);
  return [...Array(n)].map((_, i) => new Date(ay, am - 1 - (n - 1 - i), 1)).filter(m => m.getFullYear() === SEASON.year);
};
const EXEMPT_REASONS = { tecnico: 'técnico da Apollo', administrativo: 'equipe administrativa da Apollo', bolsista: 'bolsista' };
const expectedMonthly = () => ATHLETES.filter(a => a.active && !a.exempt).reduce((s, a) => { const p = PLANS.find(x => x.id === a.planId); return s + (p ? p.value : 0); }, 0);

function renderOverview() {
  if (isCoach()) return renderCoachOverview();
  const fin = seesFinance();
  const cur = monthTotals(CUR_MONTH), prevKey = monthKey(new Date(Number(CUR_MONTH.slice(0, 4)), Number(CUR_MONTH.slice(5)) - 2, 1)), prev = prevKey.slice(0, 4) === String(SEASON.year) ? monthTotals(prevKey) : { inn: 0, out: 0, bal: 0, mens: 0 };
  const expected = expectedMonthly();
  const delinq = DELINQ.reduce((s, d) => s + d.amount, 0), delinqAth = new Set(DELINQ.map(d => d.athleteId)).size;
  const coachCost = COACH_ITEMS.filter(i => inMonth(i.date, CUR_MONTH)).reduce((s, i) => s + itemValue(i), 0);
  const active = ATHLETES.filter(a => a.active).length;
  const monthName = MONTHS[TODAY.getMonth()];
  const dlt = (a, b, invert = false) => { if (!b) return ''; const v = (a - b) / b * 100; const good = invert ? v < 0 : v > 0; return `<span class="delta ${Math.abs(v) < .5 ? 'flat' : good ? 'up' : 'down'}">${v > 0 ? '▲' : v < 0 ? '▼' : ''} ${Math.abs(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%</span>`; };

  // Atendimento e conversão: mês escolhido (atual por padrão)
  const R = monthRange(S.ov.month);
  const pastAll = BOOKINGS.filter(b => parseLocal(b.date) < NOW && b.status !== 'Cancelado');
  const past = pastAll.filter(b => inRange(parseLocal(b.date), R));
  const showed = past.filter(b => !['Ausente', 'Pendente', 'Agendado'].includes(b.status)).length;
  const recentBookings = BOOKINGS.filter(b => b.createdAt && inRange(parseYmd(b.createdAt), R));
  const attended = recentBookings.filter(b => ['Em avaliação','Em cadastro','Reprovado','Tecnofit'].includes(b.status) || bookingPaid(b));
  const registering = recentBookings.filter(b => ['Em cadastro','Tecnofit'].includes(b.status) || bookingPaid(b));
  const enrolled = recentBookings.filter(bookingEnrolled);
  const funnel = [['Agendamentos', recentBookings.length, 'Supabase'], ['Compareceram ao teste', attended.length, 'Supabase'], ['Em cadastro', registering.length, 'Supabase'], [journeyOn() ? 'Matrícula paga' : 'Cadastros concluídos', enrolled.length, 'Supabase']];

  const months = lastMonths(6), labels = months.map(m => MON[m.getMonth()]);
  const realized = months.map(m => monthKey(m) === CUR_MONTH ? null : monthTotals(monthKey(m)).inn);
  const realizedVals = realized.filter(v => v != null);
  const growth = realizedVals.length > 1 && realizedVals[0] > 0 ? Math.pow(realizedVals.at(-1) / realizedVals[0], 1 / (realizedVals.length - 1)) : 1;
  const future = [1, 2, 3].map(k => new Date(TODAY.getFullYear(), TODAY.getMonth() + k, 1));
  const projStart = realizedVals.at(-1) || 0;
  const projection = [...realized.map((v, i) => i === realized.length - 2 ? v : null), Math.round(projStart * growth), ...future.map((_, k) => Math.round(projStart * Math.pow(growth, k + 2)))];
  const realLine = [...realized, null, null, null];
  const outLine = [...months.map(m => monthKey(m) === CUR_MONTH ? null : monthTotals(monthKey(m)).out), null, null, null];

  const svc = [
    ['Comparecimento', pct(showed, past.length), `${showed} de ${past.length} testes de ${R.label}`, 'check'],
    ['Reagendamentos', pct(recentBookings.filter(b => b.reag > 0).length, recentBookings.length), `dos agendamentos de ${R.label}`, 'refresh'],
    ['Conversão em cadastro', pct(enrolled.length, recentBookings.length, 1), `agendamentos de ${R.label}`, 'target'],
    ['Aguardando avaliação', pastAll.filter(b => ['Agendado','Pendente','Em avaliação'].includes(b.status)).length, 'testes passados sem conclusão (todos)', 'clock'],
  ];

  const tasks = ovTasks();
  const funnelHTML = `<div class="ov-period"><span class="muted small">Período</span><div class="seg" role="group" aria-label="Período">${[[0, 'Mês atual'], [-1, 'Mês anterior']].filter(([v]) => v === 0 || new Date(TODAY.getFullYear(), TODAY.getMonth() + v, 1).getFullYear() === SEASON.year).map(([v, l]) => `<button class="${S.ov.month === v ? 'on' : ''}" data-act="ov-month" data-v="${v}">${l}</button>`).join('')}</div></div>
  <div class="split-wide">
    <section class="panel"><div class="panel-head"><div><h2>Funil de conversão</h2><div class="sub">Agendamentos criados em ${R.label}${S.ov.month === 0 ? ' (até hoje)' : ''}</div></div><span class="tag nodot st-ok">Conversão total ${pct(enrolled.length, recentBookings.length, 1)}</span></div>
      <div class="panel-pad"><div class="funnel">${funnel.map(([l, v, s], i) => `<div class="funnel-row"><span>${l}</span><div class="funnel-bar"><span style="width:${recentBookings.length ? v / recentBookings.length * 100 : 0}%;opacity:${1 - i * .13}">${v}</span></div><span class="rate">${i ? pct(v, funnel[i - 1][1]) + ' da etapa' : 'base'}</span></div>`).join('')}</div>
      ${(() => { const stale = BOOKINGS.filter(b => myTeamIds().includes(b.teamId) && BOOKING_FILTERS.stale[1](b)).length; return stale ? `<div class="banner warn mt" style="margin-bottom:0">${icon('alert')}<span class="small"><b>${stale} teste(s) já realizados ainda sem resultado.</b> As etapas depois do teste só ficam corretas quando o status é atualizado. <button class="btn sm" data-act="pending-go" data-k="stale" style="margin-left:6px">Registrar resultados</button></span></div>` : ''; })()}
      <div class="grid g3 mt">${NUCLEI.map(n => { const local = recentBookings.filter(b => teamOf(b.teamId)?.n === n.id); const converted = local.filter(bookingEnrolled).length; const value = local.length ? Math.round(converted / local.length * 100) : 0; return `<div><div class="stat-line" style="border:0;padding:0 0 6px">${nTag(n.id)}<b>${local.length ? value + '%' : '—'}</b></div><div class="bar"><span style="width:${value}%;background:var(--brand)"></span></div><div class="hint" style="margin-top:4px">agendamento → cadastro concluído</div></div>`; }).join('')}</div></div>
    </section>
    <div><div class="service-metrics">${svc.map(([l, v, f, i]) => `<div class="service-metric">${kpiIcon(i)}${metricInfo(l)}<span>${l}</span><strong>${v}</strong><small>${f}</small></div>`).join('')}</div>
      ${serviceMetricsHTML()}</div>
  </div>`;
  const tabs = [['agenda', 'Agenda da semana'], ['funnel', 'Atendimento e conversão'], ['proj', 'Atletas e projeção'], fin ? ['fin', 'Financeiro'] : ['ops', 'Operação']];
  if (!tabs.some(([k]) => k === S.ov.tab)) S.ov.tab = 'agenda';
  const body = { agenda: () => `${weekCalendarHTML()}<div class="mt">${upcomingEventsHTML()}</div>`, funnel: () => funnelHTML, proj: athletesProjectionHTML, fin: ovFinanceHTML, ops: opsKpisHTML }[S.ov.tab]();
  return `
  <div class="page-head"><div><div class="eyebrow">${DOW_FULL[TODAY.getDay()]}, ${TODAY.getDate()} de ${monthName} de ${TODAY.getFullYear()}</div><h1>Visão geral</h1><p class="ph-keep">${ovGreeting(tasks)}</p></div>
    <div class="head-actions"><button class="btn" data-act="export-overview">${icon('download')} Exportar resumo</button></div></div>
  <div class="ov-home"><section class="panel ov-tasks">${ovTasksHTML(tasks)}</section><div class="ov-side">${ovTodayHTML()}</div></div>${ovUpcomingHTML()}
  ${S.ov.riskOpen ? `<div id="ovRisk" class="ov-risk">${dropoutRiskHTML()}</div>` : ''}
  <div class="section-title ov-insights-head" id="ovInsights"><h2>Agenda e indicadores</h2><div class="seg ov-tabs" role="tablist" aria-label="Agenda e indicadores">${tabs.map(([k, l]) => `<button role="tab" aria-selected="${S.ov.tab === k}" class="${S.ov.tab === k ? 'on' : ''}" data-act="ov-tab" data-v="${k}">${l}</button>`).join('')}</div></div>
  <div class="ov-insights">${body}</div>
  `;
}

function calWeekEvents(d) {
  const key = ymd(d), mine = myTeamIds();
  // Treinos efetivos: grade com a mudança de horário do dia, treinos extras e substituto (migração 048)
  return TEAMS.filter(t => t.active && S.cal.nuclei.has(t.n) && mine.includes(t.id)).flatMap(t => trainingsOn(t, key).map(s => ({
    t, s, key, testBlocked: t.blocked.includes(key), cancelled: t.cancelled?.includes(key),
    ex: trainingExTag(s), sub: trainingSubId(t.id, key), why: trainingCancelText(t, key),
    tests: BOOKINGS.filter(b => b.teamId === t.id && b.date.slice(0, 10) === key && b.status !== 'Cancelado' && !b.archived)
  }))).sort((a, b) => toMin(a.s.start) - toMin(b.s.start) || a.t.name.localeCompare(b.t.name, 'pt-BR'));
}
// Competições previstas (cadastradas no Manager App): faixa no topo do dia na agenda e lista de próximos eventos
const COMP_TYPE = { game: 'Jogo', tournament: 'Torneio', friendly: 'Amistoso', championship: 'Campeonato' };
const compLabel = k => `${k.time ? k.time + ' · ' : ''}${k.name}${k.opponent ? ' x ' + k.opponent : ''}`;
function calComps(key) {
  if (!S.cal.showComps) return [];
  const mine = myTeamIds();
  return COMPETITIONS.filter(k => k.date === key && mine.includes(k.teamId) && (!teamOf(k.teamId) || S.cal.nuclei.has(teamOf(k.teamId).n)))
    .sort((a, b) => (a.time || '').localeCompare(b.time || ''));
}
const compChip = k => `<button class="cal-comp" data-act="comp-open" data-id="${esc(k.id)}" title="${esc(`${compLabel(k)} · ${teamOf(k.teamId)?.name || ''}`)}">${icon('trophy')}<span>${esc(compLabel(k))}</span></button>`;
const compListItem = k => `<button class="item comp" data-act="comp-open" data-id="${esc(k.id)}"><span class="bar"></span><span class="time">${k.time || 'dia todo'}</span><span style="min-width:0;flex:1"><strong>${icon('trophy')} ${esc(k.name)}${k.opponent ? ' x ' + esc(k.opponent) : ''}</strong><small>${esc(teamOf(k.teamId)?.name || '')}${k.place ? ' · ' + esc(k.place) : ''}</small></span><span class="tag nodot st-agendado">${esc(COMP_TYPE[k.type] || 'Competição')}</span></button>`;
const compCountdown = k => { const dd = Math.round((parseYmd(k.date) - TODAY) / 864e5); return dd < 0 ? 'realizada' : dd === 0 ? 'hoje' : dd === 1 ? 'amanhã' : `em ${dd} dias`; };
function upcomingEventsHTML() {
  const mine = myTeamIds(), today = ymd(TODAY);
  const list = COMPETITIONS.filter(k => k.date >= today && mine.includes(k.teamId) && k.status !== 'completed')
    .sort((a, b) => `${a.date}${a.time || ''}`.localeCompare(`${b.date}${b.time || ''}`));
  if (!list.length) return `<section class="panel"><div class="panel-pad muted small">Nenhuma competição prevista.</div></section>`;
  const shown = list.slice(0, 8);
  return `<section class="panel"><div class="panel-head"><div><h2>Competições previstas</h2><div class="sub">${list.length} competição(ões) a partir de hoje${list.length > shown.length ? ` · mostrando as ${shown.length} próximas` : ''}</div></div></div>
    <div class="events">${shown.map(k => { const d = parseYmd(k.date), dd = Math.round((d - TODAY) / 864e5), t = teamOf(k.teamId);
      return `<button class="event-row" data-act="comp-open" data-id="${esc(k.id)}"><span class="event-date ${dd <= 7 ? 'soon' : ''}"><b>${d.getDate()}</b><small>${MON[d.getMonth()]}</small></span>
        <span class="event-body"><strong>${esc(k.name)}${k.opponent ? ` <span class="muted">x ${esc(k.opponent)}</span>` : ''}</strong><small>${esc(t?.name || '')} · ${DOW_FULL[d.getDay()]}${k.time ? ', ' + k.time : ''}${k.place ? ' · ' + esc(k.place) : ''}</small></span>
        <span class="event-tags"><span class="tag nodot st-agendado">${esc(COMP_TYPE[k.type] || 'Competição')}</span><span class="tag nodot ${dd <= 7 ? 'st-bad' : 'st-info'}">${compCountdown(k)}</span></span></button>`; }).join('')}</div></section>`;
}
function openCompetition(id) {
  const k = COMPETITIONS.find(x => x.id === id); if (!k) return;
  const d = parseYmd(k.date), t = teamOf(k.teamId);
  const rows = [['Equipe', t?.name], ['Data', `${DOW_FULL[d.getDay()]}, ${fmtDate(d)}${k.time ? ' às ' + k.time : ''} (${compCountdown(k)})`], ['Tipo', COMP_TYPE[k.type]], ['Adversário', k.opponent], ['Fase / rodada', k.round], ['Local', k.place], ['Situação', k.status === 'postponed' ? 'Adiada' : k.status === 'completed' ? 'Realizada' : 'Prevista']].filter(([, v]) => v);
  openDialog(dHead('Competição', esc(k.name)) + `<div class="d-body">${rows.map(([l, v]) => `<div class="stat-line"><span class="muted">${l}</span><b>${esc(v)}</b></div>`).join('')}</div><div class="d-foot"><button class="btn" data-act="close-dialog">Fechar</button></div>`);
}
// Quem conduz (substituto do dia ou técnico responsável) e a exceção do dia (cancelado, reposição, horário alterado)
const calWho = e => e.sub ? `substituto: ${trainingPersonName(e.sub)}` : (coachOf(e.t.coach)?.name || 'sem técnico');
const calNote = e => e.cancelled ? ` · treino cancelado${e.why ? ` (${e.why.toLowerCase()})` : ''}` : `${e.ex ? ' · ' + e.ex : ''}${e.testBlocked ? ' · sem novos testes' : ''}`;
const calEventTitle = e => `${e.t.name} · ${e.s.start}–${e.s.end} · ${calWho(e)}${calNote(e)}${e.tests.length ? ` · ${e.tests.length} teste(s)` : ''}`;
function calListItem(e) {
  return `<button class="item ${NCLASS(e.t.n)} ${e.cancelled ? 'cancelled' : ''}" data-act="cal-event" data-team="${e.t.id}" data-date="${e.key}" aria-label="${esc(calEventTitle(e))}"><span class="bar"></span><span class="time">${e.s.start}–${e.s.end}</span><span style="min-width:0;flex:1"><strong>${esc(e.t.name)}</strong><small>${esc(nucleusLabel(nucleusOf(e.t.n)?.name))} · ${esc(calWho(e))}${esc(calNote(e))}</small></span>${S.cal.showTests && e.tests.length ? `<span class="tag st-cancelado nodot">${e.tests.length} teste${e.tests.length > 1 ? 's' : ''}</span>` : ''}</button>`;
}
function weekCalendarHTML() {
  const ws = startOfWeek(S.cal.cursor), days = [...Array(7)].map((_, i) => addDays(ws, i)), end = addDays(ws, 6);
  const range = ws.getMonth() === end.getMonth() ? `${ws.getDate()} – ${end.getDate()} de ${MONTHS[end.getMonth()]} ${end.getFullYear()}` : `${ws.getDate()} ${MON[ws.getMonth()].toLowerCase()} – ${end.getDate()} ${MON[end.getMonth()].toLowerCase()} ${end.getFullYear()}`;
  const week = days.map(d => ({ d, key: ymd(d), evs: calWeekEvents(d), comps: calComps(ymd(d)) }));
  const all = week.flatMap(w => w.evs), total = all.filter(e => !e.cancelled).length, nComps = week.reduce((n, w) => n + w.comps.length, 0);
  // Mostra só o intervalo de horas com treinos (mínimo de 4 horas), em vez de 6h–23h fixos.
  let H0 = 7, H1 = 22;
  if (all.length) {
    H0 = Math.max(0, Math.floor(Math.min(...all.map(e => toMin(e.s.start))) / 60));
    H1 = Math.min(24, Math.ceil(Math.max(...all.map(e => toMin(e.s.end))) / 60));
    if (H1 - H0 < 4) H1 = Math.min(24, H0 + 4);
  }
  const PH = 56, MAXL = 3; // altura de cada hora; no máximo 3 colunas por horário
  const cols = week.map(({ d, key, evs, comps }) => {
    // Agrupa treinos sobrepostos; acima de 3 ao mesmo tempo, mostra "+N" que abre a lista do dia.
    const clusters = []; let cur = null, curEnd = -1;
    evs.forEach(e => {
      const st = toMin(e.s.start);
      if (!cur || st >= curEnd) { cur = { evs: [], lanes: [] }; clusters.push(cur); curEnd = -1; }
      let i = cur.lanes.findIndex(l => l <= st); if (i < 0) { i = cur.lanes.length; cur.lanes.push(0); }
      cur.lanes[i] = toMin(e.s.end); e.lane = i; cur.evs.push(e); curEnd = Math.max(curEnd, toMin(e.s.end));
    });
    let more = '';
    clusters.forEach(c => {
      const L = c.lanes.length;
      if (L <= MAXL) { c.evs.forEach(e => { e.L = L; e.show = true; }); return; }
      c.evs.forEach(e => { e.L = MAXL; e.show = e.lane < MAXL - 1; });
      const hidden = c.evs.filter(e => !e.show), a = Math.min(...hidden.map(e => toMin(e.s.start))), b = Math.max(...hidden.map(e => toMin(e.s.end)));
      more += `<button class="ev-more" style="top:${(a - H0 * 60) / 60 * PH}px;height:${Math.max(36, (b - a) / 60 * PH - 3)}px;left:calc(${(MAXL - 1) / MAXL * 100}% + 3px);width:calc(${100 / MAXL}% - 6px)" data-act="cal-day" data-date="${key}" title="Mais ${hidden.length} treino(s) neste horário — ver o dia">+${hidden.length}</button>`;
    });
    const isToday = key === ymd(TODAY);
    const html = evs.filter(e => e.show).map(e => {
      const top = (toMin(e.s.start) - H0 * 60) / 60 * PH, h = (toMin(e.s.end) - toMin(e.s.start)) / 60 * PH - 3;
      return `<button class="ev ${e.cancelled ? 'blocked' : NCLASS(e.t.n)} ${e.testBlocked && !e.cancelled ? 'test-unavailable' : ''}" style="top:${top}px;height:${h}px;left:calc(${e.lane / e.L * 100}% + 3px);width:calc(${100 / e.L}% - 6px)" data-act="cal-event" data-team="${e.t.id}" data-date="${key}" title="${esc(calEventTitle(e))}" aria-label="${esc(calEventTitle(e))}">
        <strong>${esc(e.t.name)}</strong><span>${e.s.start}–${e.s.end}${e.cancelled ? ' · sem treino' : e.ex ? ' · ' + esc(e.ex) : e.testBlocked ? ' · sem testes' : ''}</span>${h > 70 && e.L < 3 ? `<span>${esc(calWho(e))}</span>` : ''}${S.cal.showTests && e.tests.length ? `<span class="tests">${icon('target')} ${e.tests.length}</span>` : ''}</button>`;
    }).join('');
    const nowLine = isToday && NOW.getHours() >= H0 && NOW.getHours() < H1 ? `<div class="now-line" style="top:${((NOW.getHours() - H0) * 60 + NOW.getMinutes()) / 60 * PH}px"></div>` : '';
    return { head: `<div class="cal-head ${isToday ? 'today' : ''}"><div class="dname">${DOW[d.getDay()]}</div><div class="dnum">${d.getDate()}</div><span class="dcount">${evs.filter(e => !e.cancelled).length} treino${evs.filter(e => !e.cancelled).length === 1 ? '' : 's'}</span>${comps.length ? `<div class="cal-comps">${comps.map(compChip).join('')}</div>` : ''}</div>`, col: `<div class="cal-col ${isToday ? 'today' : ''}" style="height:${(H1 - H0) * PH}px;--ph:${PH}px">${html}${more}${nowLine}</div>` };
  });
  const gutter = [...Array(H1 - H0)].map((_, i) => i ? `<span style="top:${i * PH}px">${pad(H0 + i)}:00</span>` : '').join('');
  // Semanas com poucos treinos (ex.: técnico com 1 equipe) e celulares usam a lista, mais fácil de ler.
  const listOnly = total <= 4;
  const list = week.map(({ d, key, evs, comps }) => `<div class="day ${key === ymd(TODAY) ? 'today' : ''}"><h3>${DOW_FULL[d.getDay()]}, ${d.getDate()}/${pad(d.getMonth() + 1)}${key === ymd(TODAY) ? ' · hoje' : ''}</h3>${comps.map(compListItem).join('')}${evs.length ? evs.map(calListItem).join('') : comps.length ? '' : '<div class="empty-day">Sem treinos</div>'}</div>`)
    .filter((html, i) => !listOnly || week[i].evs.length || week[i].comps.length || week[i].key === ymd(TODAY)).join('');
  return `<section class="panel">
    <div class="cal-toolbar">
      <button class="btn sm" data-act="cal-today">Hoje</button>
      <button class="btn ghost sq" data-act="cal-nav" data-dir="-1" aria-label="Semana anterior">${icon('left')}</button>
      <button class="btn ghost sq" data-act="cal-nav" data-dir="1" aria-label="Próxima semana">${icon('right')}</button>
      <span class="range">${range}</span>
      <span class="muted small">${total} treino${total === 1 ? '' : 's'} na semana${nComps ? ` · ${nComps} competição${nComps === 1 ? '' : 'ões'}` : ''}</span>
      <div class="chips" style="margin-left:auto">${NUCLEI.filter(n => TEAMS.some(t => t.n === n.id && myTeamIds().includes(t.id))).map(n => `<button class="chip ${S.cal.nuclei.has(n.id) ? '' : 'off'}" data-act="cal-nucleus" data-n="${n.id}" aria-pressed="${S.cal.nuclei.has(n.id)}"><span class="dot" style="background:var(--n-${NCLASS(n.id)})"></span>${esc(nucleusLabel(n.name))}</button>`).join('')}
        <label class="chip" style="cursor:pointer"><input type="checkbox" data-act="cal-tests" ${S.cal.showTests ? 'checked' : ''} style="accent-color:var(--brand-btn);margin:0"> Testes agendados</label>
        <label class="chip" style="cursor:pointer"><input type="checkbox" data-act="cal-comps" ${S.cal.showComps ? 'checked' : ''} style="accent-color:var(--brand-btn);margin:0"> Competições</label></div>
    </div>
    ${listOnly ? '' : `<div class="cal-scroll grid-view"><div class="cal">
      <div class="cal-head" style="border-right:1px solid var(--line-2)"></div>${cols.map(c => c.head).join('')}
      <div class="cal-gutter" style="height:${(H1 - H0) * PH}px">${gutter}</div>${cols.map(c => c.col).join('')}
    </div></div>`}
    <div class="cal-list ${listOnly ? 'only' : ''}">${list || '<div class="day"><div class="empty-day">Nenhum treino nesta semana.</div></div>'}</div>
    <div class="panel-foot"><span>Cada cor é um núcleo. Treinos cancelados aparecem riscados; “sem testes” só fecha a data para novos agendamentos. Competições aparecem no topo do dia.</span><span>Clique em um treino para ver detalhes e testes marcados.</span></div>
  </section>`;
}
function openCalDay(date) {
  const d = parseYmd(date), evs = calWeekEvents(d);
  openDialog(dHead(`${evs.filter(e => !e.cancelled).length} treinos`, `${DOW_FULL[d.getDay()]}, ${d.getDate()} de ${MONTHS[d.getMonth()]}`) + `<div class="d-body cal-list only" style="padding-top:8px">${evs.map(calListItem).join('') || '<p class="muted">Sem treinos neste dia.</p>'}</div>`, 'drawer');
}

function openCalEvent(tid, date) {
  const t = teamOf(tid), d = parseYmd(date), s = trainingsOn(t, date)[0] || t.schedule.find(x => x.day === d.getDay()), n = nucleusOf(t.n), c = coachOf(t.coach);
  const blocked = t.blocked.includes(date), cancelled = t.cancelled?.includes(date);
  const ex = trainingExTag(s), sub = trainingSubId(tid, date), why = trainingCancelText(t, date), canAgenda = canManageTraining(t) && d >= addDays(TODAY, -7);
  const tests = BOOKINGS.filter(b => b.teamId === tid && b.date.slice(0, 10) === date && !b.archived);
  const count = ATHLETES.filter(a => a.active && a.teamId === tid).length;
  openDialog(dHead(`${DOW_FULL[d.getDay()]}, ${d.getDate()} de ${MONTHS[d.getMonth()]}`, esc(t.name), `${s.start} às ${s.end}`) + `<div class="d-body">
    <div style="display:flex;gap:8px;flex-wrap:wrap">${nTag(t.n)}<span class="tag nodot">${esc(t.category)}</span><span class="tag nodot">${ageRange(t)} · ${genderLabel(t.gender)}</span>${blocked ? '<span class="tag st-warn">Sem novos testes nesta data</span>' : ''}${cancelled ? `<span class="tag st-cancelado">Treino cancelado${why ? ' · ' + esc(why) : ''}</span>` : ''}${ex && !cancelled ? `<span class="tag st-info nodot">${esc(ex)}</span>` : ''}${sub ? `<span class="tag st-warn nodot">Substituto: ${esc(trainingPersonName(sub))}</span>` : ''}</div>
    <div class="kv"><div><small>Local</small><strong>${esc(n.venue)}</strong><div class="hint">${esc(n.address)}</div></div><div><small>Técnico responsável</small><strong>${c ? esc(c.name) : '—'}</strong></div><div><small>Atletas ativos</small><strong>${count}</strong></div><div><small>Duração</small><strong>${hoursBetween(s.start, s.end).toLocaleString('pt-BR')} h</strong></div></div>
    <h3>Testes marcados neste treino</h3>
    ${tests.length ? `<ul class="list" style="margin:6px -24px 0">${tests.map(b => `<li><span class="time-pill">${b.date.slice(11)}</span><div style="flex:1;min-width:0"><strong>${esc(b.nomeMenor || b.nome)}</strong><div class="hint">${b.nomeMenor ? (bookingGuardianDuplicated(b) ? 'Responsável não identificado' : 'Resp.: ' + esc(b.nome)) : fmtPhone(b.whatsapp)}</div></div>${stTag(b.status)}</li>`).join('')}</ul>` : '<p class="muted small">Nenhum teste marcado para esta data.</p>'}
  </div><div class="d-foot"><button class="btn left" data-act="goto-team" data-id="${tid}">${icon('pin')} Abrir equipe</button>${canAgenda ? `<button class="btn ${cancelled ? '' : 'danger'}" data-act="${cancelled ? 'training-restore' : 'training-cancel-open'}" data-team="${tid}" data-date="${date}">${cancelled ? 'Restaurar treino' : 'Sinalizar sem treino'}</button>` : ''}${!blocked && !cancelled && parseYmd(date) >= TODAY ? `<button class="btn primary" data-act="booking-new" data-team="${tid}" data-date="${date}" data-need="bookings">${icon('plus')} Agendar teste neste treino</button>` : ''}</div>`, 'drawer');
}
function canManageTraining(team) {
  const role = APOLLO_AUTH.access?.role;
  return !S.previewRole && (role === 'admin' || (role === 'coordination' && canEdit('teams')) || (role === 'coach' && LIVE.teamCoachIds.get(team.id)?.includes(S.userId)));
}

/* ═══════════════ AGENDAMENTOS ═══════════════ */
// Períodos mensais (Visão geral e Agendamentos)
if (!S.ov) S.ov = { month: 0 };
const monthRange = (offset = 0) => { const s = new Date(TODAY.getFullYear(), TODAY.getMonth() + offset, 1); return { s, e: new Date(s.getFullYear(), s.getMonth() + 1, 1), label: MONTHS[s.getMonth()] }; };
const inRange = (d, r) => !!d && d >= r.s && d < r.e;
// Testes por mês (data do teste), dos 5 meses anteriores até o atual
function monthsCount(pred) {
  return [-5, -4, -3, -2, -1, 0].map(k => { const r = monthRange(k); return BOOKINGS.filter(b => myTeamIds().includes(b.teamId) && pred(b) && inRange(parseLocal(b.date), r)).length; });
}
function renderBookings() {
  const R = monthRange(0);
  const k = [
    ['agendado', 'Agendados', b => b.status === 'Agendado', 'var(--ok)', 'check'],
    ['reag', 'Reagendados', b => b.reag > 0, 'var(--violet)', 'refresh'],
    ['ausente', 'Ausentes', b => b.status === 'Ausente', 'var(--warn)', 'clock'],
    ['cancelado', 'Cancelados', b => b.status === 'Cancelado', 'var(--brand)', 'x'],
  ].map(([id, l, pred, c, i]) => { const w = monthsCount(pred); return [id, l, w.at(-1), w, c, i]; });
  const teams = [...new Set(BOOKINGS.map(b => b.teamId))].filter(id => myTeamIds().includes(id)).map(teamOf).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
  return `${viewBanner('bookings')}${coachScopeBanner()}
  <div class="page-head"><div><div class="eyebrow">Operação · peneiras e aulas experimentais</div><h1>Agendamentos</h1><p>Agendamentos feitos pelo assistente e manualmente. Os próximos 2 dias ficam em destaque.</p></div>
    <div class="head-actions">${canUseServiceQueue() ? `<button class="btn" data-act="service-queue">${icon('whatsapp')} Atendimento humano</button>` : ''}${APOLLO_AUTH.access?.role === 'attendance' ? `<button class="btn" data-act="payment-contacts">${icon('whatsapp')} Contatos de mensalidades</button>` : ''}<button class="btn primary" data-act="booking-new" data-edit>${icon('plus')} Novo agendamento</button></div></div>
  <div class="grid g4 mb">${k.map(([id, l, v, w, c, i]) => `<div class="kpi click ${S.bk.kpi === id ? 'on' : ''}"><button class="kpi-activate" data-act="bk-kpi" data-k="${id}" aria-pressed="${S.bk.kpi === id}">${kpiIcon(i)}<span class="kpi-label">${l}</span><span class="kpi-value">${v}</span><span class="kpi-foot">em ${R.label}</span></button>${metricInfo(l)}${sparkline(w, c)}</div>`).join('')}</div>
  <section class="panel">
    <div class="toolbar">
      <div class="search">${icon('search')}<input class="input" id="bkQ" type="search" placeholder="Buscar por nome ou WhatsApp..." value="${esc(S.bk.q)}" aria-label="Buscar agendamento"></div>
      <select class="select" id="bkStatus" aria-label="Filtrar status"><option value="">Todos os status</option>${bookingStatuses(S.bk.status).map(s => `<option ${S.bk.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
      ${BOOKINGS.some(b => b.position) ? `<select class="select" id="bkPos" aria-label="Filtrar posição avaliada"><option value="">Todas as posições</option>${POSITIONS.map(p => `<option ${S.bk.position === p ? 'selected' : ''}>${p}</option>`).join('')}</select>` : ''}
      <select class="select" id="bkTeam" aria-label="Filtrar equipe"><option value="">Todas as equipes</option>${teams.map(t => `<option value="${t.id}" ${S.bk.team === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
      <div class="seg" role="group" aria-label="Visão"><button class="${S.bk.archived === false ? 'on' : ''}" data-act="bk-arch" data-v="0">Ativos <span class="muted">${BOOKINGS.filter(b => !b.archived).length}</span></button><button class="${S.bk.archived === true ? 'on' : ''}" data-act="bk-arch" data-v="1">${icon('archive')} Arquivados <span class="muted">${BOOKINGS.filter(b => b.archived).length}</span></button><button class="${S.bk.archived === 'all' ? 'on' : ''}" data-act="bk-arch" data-v="all">Todos <span class="muted">${BOOKINGS.length}</span></button></div>
    </div>
    <div id="bkTable">${bookingsTable()}</div>
  </section>`;
}
const BOOKING_DB_STATUS = { 'Pendente': 'PENDING', 'Agendado': 'CONFIRMED', 'Em avaliação': 'IN_EVALUATION',
  'Em cadastro': 'IN_REGISTRATION', 'Reprovado': 'REJECTED', 'Tecnofit': 'TECNOFIT', 'Ausente': 'MISSED', 'Cancelado': 'CANCELLED' };
// Resultado do teste em um clique (rótulo amigável → status do sistema)
const BOOKING_QUICK_2026 = [['Em avaliação', 'Compareceu'], ['Ausente', 'Faltou'], ['Em cadastro', 'Aprovado · em cadastro'], ['Tecnofit', 'Cadastro concluído · inserir no Tecnofit'], ['Cancelado', 'Cancelado']];
const BOOKING_QUICK_2027 = [['Em avaliação', 'Compareceu'], ['Ausente', 'Faltou'], ['Em cadastro', 'Aprovado'], ['Reprovado', 'Reprovado'], ['Cancelado', 'Cancelou']];
const bookingQuick = () => journeyOn() ? BOOKING_QUICK_2027 : BOOKING_QUICK_2026;
// Matrícula paga no Asaas (jornada da migração 115) ou, no histórico, cadastro concluído marcado à mão
const bookingPaid = b => { const j = JOURNEYS.get(b.id); return !!(j && j.enrollment && j.enrollment.status === 'paid'); };
const bookingEnrolled = b => bookingPaid(b) || (!journeyOn() && b.status === 'Tecnofit');
// Filtros abertos pelo bloco "Pendências" da Visão geral
const BOOKING_FILTERS = {
  stale: ['Testes que já aconteceram e estão sem resultado', b => !b.archived && parseLocal(b.date) < NOW && ['Agendado', 'Pendente', 'Em avaliação'].includes(b.status)],
  approved: ['Aprovados ainda sem cadastro', b => !b.archived && b.status === 'Em cadastro'],
  guardian: ['Sem dados do responsável', b => !b.archived && b.status === 'Pendente' && bookingGuardianMissing(b)],
  registered: ['Cadastros concluídos · inserir no Tecnofit', b => !b.archived && b.status === 'Tecnofit' && !journeyOn()],
};
// Ficha de atleta correspondente ao agendamento: mesmo nome (sem acentos) ou mesmo telefone com o mesmo primeiro nome
const normName = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
function bookingAthlete(b) {
  if (b.athleteId) { const linked = ATHLETES.find(a => a.id === b.athleteId); if (linked) return linked; }
  const n = normName(b.nomeMenor || b.nome), tel = digits(b.whatsapp).slice(-8);
  return ATHLETES.find(a => normName(a.name) === n
    || (tel.length === 8 && [a.phone, a.parentPhone].some(p => digits(p).slice(-8) === tel) && normName(a.name).split(' ')[0] === n.split(' ')[0]));
}
const bookingName = b => displayName(b.nomeMenor || b.nome);
function bookingsFiltered() {
  const q = S.bk.q.toLowerCase().trim();
  const mine = myTeamIds();
  const pending = BOOKING_FILTERS[S.bk.pending];
  return BOOKINGS.filter(b => mine.includes(b.teamId) && (pending ? pending[1](b) : S.bk.kpi || S.bk.archived === 'all' ? true : (S.bk.archived ? b.archived : !b.archived))
    && (!q || [b.nome, b.nomeMenor, b.whatsapp, fmtPhone(b.whatsapp)].some(v => String(v || '').toLowerCase().includes(q)))
    && (!S.bk.status || b.status === S.bk.status) && (!S.bk.team || b.teamId === S.bk.team) && (!S.bk.position || b.position === S.bk.position)
    && (!S.bk.kpi || ((S.bk.kpi === 'reag' ? b.reag > 0 : b.status.toLowerCase() === S.bk.kpi) && inRange(parseLocal(b.date), monthRange(0)))));
}
const bookingsSelectable = () => canEdit('bookings') && S.bk.archived !== true;
function bookingsTable() {
  const list = bookingsFiltered();
  const pending = BOOKING_FILTERS[S.bk.pending];
  const banner = pending ? `<div class="filter-banner">${icon('alert')}<span>Mostrando: <b>${pending[0]}</b> (${list.length})</span><button class="btn sm" data-act="bk-clear">Ver todos</button></div>` : '';
  if (!list.length) return banner + emptyState('Nenhum agendamento encontrado', pending ? 'Nada pendente aqui. 👍' : 'Ajuste a busca ou os filtros.', `<button class="btn sm" data-act="bk-clear">Limpar filtros</button>`);
  const ids = new Set(list.map(b => b.id));
  [...S.bk.sel].forEach(id => { if (!ids.has(id)) S.bk.sel.delete(id); });
  const { col, dir } = S.bk.sort, m = dir === 'asc' ? 1 : -1;
  const key = b => col === 'nome' ? bookingName(b).toLowerCase() : col === 'equipe' ? teamOf(b.teamId).name.toLowerCase() : b.date;
  const sorted = [...list].sort((a, b) => key(a) < key(b) ? -m : key(a) > key(b) ? m : 0);
  const futAll = sorted.filter(b => parseLocal(b.date) >= TODAY), pastAll = sorted.filter(b => parseLocal(b.date) < TODAY);
  if (col === 'data') pastAll.reverse();
  const shown = new Set(listPage(S.bk, JSON.stringify([S.bk.q, S.bk.status, S.bk.team, S.bk.position, S.bk.archived, S.bk.kpi, S.bk.pending, S.bk.sort]), [...futAll, ...pastAll]));
  const fut = futAll.filter(b => shown.has(b)), past = pastAll.filter(b => shown.has(b));
  const in48 = b => { const d = parseLocal(b.date); return d > NOW && d - NOW <= 48 * 36e5; };
  const sel = bookingsSelectable();
  const row = b => {
    const t = teamOf(b.teamId), minor = !!b.nomeMenor;
    return `<tr class="rowlink ${in48(b) ? 'soon' : ''} ${b.archived && S.bk.archived === 'all' ? 'is-archived' : ''}" data-act="booking-open" data-id="${b.id}" tabindex="0">
      ${sel ? `<td class="sel" data-stop><input type="checkbox" data-bk-sel="${b.id}" ${S.bk.sel.has(b.id) ? 'checked' : ''} aria-label="Selecionar ${esc(bookingName(b))}"></td>` : ''}
      <td class="c-main"><div class="person"><span class="avatar ${minor ? 'kid' : ''}">${minor ? icon('child') : initials(displayName(b.nome))}</span><div><strong>${esc(bookingName(b))}</strong>${minor ? `<small>Resp.: ${esc(displayName(b.nome))}</small>${bookingGuardianMissing(b) ? '<small style="color:var(--warn)">Faltam dados do responsável</small>' : ''}` : `<small>${fmtPhone(b.whatsapp)}</small>`}</div></div></td>
      <td class="c-act"><button class="btn sq wa-ghost" data-act="booking-wa" data-id="${b.id}" title="Mensagem no WhatsApp" aria-label="Mensagem no WhatsApp para ${esc(bookingName(b))}">${icon('whatsapp')}</button></td>
      <td class="c-sub" data-label="Teste"><div style="display:flex;align-items:center;gap:8px;white-space:nowrap;flex-wrap:wrap">${fmtDT(b.date)}${b.reag ? `<span class="reag" title="${b.reag} reagendamento(s)">${b.reag}</span>` : ''}${in48(b) ? '<span class="tag st-ok nodot">em 48h</span>' : ''}</div></td>
      <td class="c-sub" data-label="Equipe"><strong style="font-size:13px">${esc(t.name)}</strong>${b.position ? `<div><span class="tag nodot st-ok" title="Posição para a qual a pessoa será avaliada">${esc(b.position)}</span></div>` : t.competitive ? `<div><span class="tag nodot st-warn" title="Equipe competitiva sem posição registrada">Sem posição</span></div>` : ''}<div class="hint">${esc(nucleusOf(t.n)?.venue || '')}</div></td>
      <td class="c-status">${stTag(b.status)}${b.archived && S.bk.archived === 'all' ? `<div class="hint">${icon('archive')} Arquivado</div>` : ''}</td></tr>`;
  };
  const th = (c, l) => `<th><button class="sort ${col === c ? 'on' : ''}" data-act="bk-sort" data-col="${c}" aria-label="Ordenar por ${l}">${l} ${icon('sort')}</button></th>`;
  const allOn = sel && list.length && list.every(b => S.bk.sel.has(b.id));
  const cols = sel ? 6 : 5;
  return `${banner}<div class="table-wrap"><table class="cards"><thead><tr>${sel ? `<th class="sel"><input type="checkbox" data-bk-all ${allOn ? 'checked' : ''} aria-label="Selecionar todos os ${list.length} agendamentos"></th>` : ''}${th('nome', 'Atleta / Resp.')}<th><span class="sr">Contato</span></th>${th('data', 'Data do teste')}${th('equipe', 'Equipe / Local')}<th>Status</th></tr></thead><tbody>
    ${fut.map(row).join('')}${fut.length && past.length ? `<tr class="sep"><td colspan="${cols}">Agendamentos passados</td></tr>` : ''}${past.map(row).join('')}</tbody></table></div>${listMore('bk-more', shown.size, list.length)}
    ${S.bk.sel.size ? `<div class="bulk-bar" role="region" aria-label="Ações em lote"><b>${S.bk.sel.size} selecionado(s)</b><select class="select" id="bkBulkStatus" aria-label="Novo status"><option value="">Mudar status para…</option>${bookingQuick().concat([['Agendado', 'Agendado']]).map(([st, l]) => `<option value="${st}">${l}</option>`).join('')}</select><button class="btn primary sm" data-act="bk-bulk-status" data-edit>Aplicar</button><button class="btn sm" data-act="bk-bulk-archive" data-edit>${icon('archive')} Arquivar</button><span class="spacer"></span><button class="btn sm" data-act="bk-bulk-clear">Limpar seleção</button></div>` : ''}
    <div class="panel-foot"><span>${list.length} agendamento${list.length > 1 ? 's' : ''}${S.bk.archived === true ? ' arquivados' : S.bk.archived === false ? ' ativos' : ''}</span><span>${sel ? 'Marque várias linhas para mudar o status ou arquivar de uma vez.' : 'Clique em uma linha para ver detalhes, conversa e ações.'}</span></div>`;
}
function bookingsTableRefresh() {
  const el = $('#bkTable'); if (!el) return;
  el.innerHTML = bookingsTable();
  if (!canEdit('bookings')) $$('#bkTable [data-edit]').forEach(b => { b.classList.add('locked'); b.setAttribute('aria-disabled', 'true'); });
}
async function bookingsBulk(kind) {
  const ids = [...S.bk.sel];
  if (!ids.length || !canEdit('bookings')) return;
  let payload, label;
  if (kind === 'status') {
    const st = $('#bkBulkStatus')?.value;
    if (!st) return toast('Escolha o novo status.', true);
    payload = { status: BOOKING_DB_STATUS[st] }; label = `Status “${(bookingQuick().find(q => q[0] === st) || [st, st])[1]}”`;
  } else {
    if (!(await confirmBox({ title: `Arquivar ${ids.length} agendamento(s)?`, text: 'Eles deixam a lista principal, mas continuam na visão de arquivados.', ok: 'Arquivar', danger: true }))) return;
    payload = { archived_at: new Date().toISOString() }; label = 'Arquivamento';
  }
  let failed = 0;
  for (const id of ids) { try { await liveWrite('tryouts', payload, id); } catch { failed++; } }
  S.bk.sel.clear();
  await liveReload();
  toast(failed ? `${label} aplicado a ${ids.length - failed} de ${ids.length}. ${failed} não puderam ser alterados.` : `${label} aplicado a ${ids.length} agendamento(s).`, !!failed);
}
async function bookingQuickStatus(id, st, button) {
  if (!canEdit('bookings')) return;
  $$('#dlg .quick-status button').forEach(b => { b.disabled = true; });
  try {
    await liveWrite('tryouts', { status: BOOKING_DB_STATUS[st] }, id);
    await liveReload(); openBooking(id);
    toast(`Status atualizado: ${(bookingQuick().find(q => q[0] === st) || [st, st])[1]}.`);
  } catch (error) { $$('#dlg .quick-status button').forEach(b => { b.disabled = false; }); toast(`Não foi possível atualizar: ${error.message}`, true); }
}

const bookingGuardianPhone = b => { const p = digits(b?.bookingConsent?.guardianPhone || ''); return /^\d{10,13}$/.test(p) ? p : ''; };
// Menor sem WhatsApp do responsável legal: só em agendamentos antigos (os novos não são gravados sem ele).
const bookingGuardianMissing = b => !!b?.nomeMenor && b.status === 'Pendente' && !bookingGuardianPhone(b);
const bookingGuardianDuplicated = b => !!b?.nomeMenor && b.nome.trim().localeCompare(b.nomeMenor.trim(), 'pt-BR', { sensitivity: 'base' }) === 0;
function openBooking(id) {
  const b = BOOKINGS.find(x => x.id === id), t = teamOf(b.teamId), n = nucleusOf(t.n), ed = canEdit('bookings');
  openDialog(dHead('Agendamento', esc(bookingName(b)) + (journeyOn() && b.reag ? ` <span class="tag st-cancelado nodot" style="vertical-align:middle;margin-left:6px" title="${b.reag} reagendamento(s)">${b.reag}x reagendamento</span>` : ''), b.nomeMenor ? (bookingGuardianDuplicated(b) ? 'Responsável a confirmar' : 'Responsável: ' + esc(displayName(b.nome))) : '') + `<div class="d-body">
    ${bookingGuardianDuplicated(b) && !bookingGuardianMissing(b) ? `<div class="banner note">${icon('alert')}<span>O nome do responsável foi gravado igual ao do atleta. Confirme o responsável pelo WhatsApp antes de corrigir o cadastro.</span></div>` : ''}
    ${journeyOn() ? (b.archived ? '<div><span class="tag nodot">Arquivado</span></div>' : '') : `<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">${stTag(b.status)}${b.reag ? `<span class="tag st-em-cadastro nodot">${b.reag} reagendamento(s)</span>` : ''}${b.archived ? '<span class="tag nodot">Arquivado</span>' : ''}</div>`}
    ${bookingGuardianMissing(b) ? `<div class="banner warn">${icon('alert')}<span>Agendamento antigo sem o WhatsApp do responsável legal. Fale com o pai, mãe ou responsável e use <b>Completar dados do responsável</b>.</span></div>` : !journeyOn() && b.nomeMenor && bookingGuardianPhone(b) ? `<p class="hint">Responsável legal: ${esc(displayName(b.nome))} · ${b.bookingConsent?.guardianRelationship === 'LEGAL_GUARDIAN' ? 'responsável legal' : 'pai ou mãe'} · WhatsApp ${fmtPhone(bookingGuardianPhone(b))}${b.bookingConsent?.declaredBy === 'MINOR' ? ' · agendado pelo próprio atleta' : ''}</p>` : ''}
    ${journeyOn() ? `<h3 class="mt">Linha do tempo</h3><div id="jtMount" data-id="${id}">${journeyHtml(b)}</div>` : ed && !b.archived ? `<h3 class="mt">Resultado do teste</h3><div class="quick-status" role="group" aria-label="Atualizar o status do agendamento">${BOOKING_QUICK_2026.map(([st, label]) => `<button type="button" class="${b.status === st ? 'on' : ''}" aria-pressed="${b.status === st}" data-act="booking-status" data-id="${id}" data-status="${st}">${label}</button>`).join('')}</div><p class="hint" style="margin-top:2px">TECNOFIT indica cadastro concluído: o atendimento deve inserir o atleta manualmente no Tecnofit. O status também aparece para o técnico no Manager App.</p>` : ''}
    <div class="kv"><div><small>Data e hora</small><strong>${fmtDT(b.date)}</strong></div><div><small>WhatsApp</small><strong>${fmtPhone(b.whatsapp)}</strong></div><div><small>Equipe</small><strong>${esc(t.name)}</strong></div><div><small>Local</small><strong>${esc(n.venue)}</strong><div class="hint">${esc(n.address)}</div></div></div>
    <div class="grid g2" style="gap:8px">
      <button class="btn" data-act="booking-edit" data-id="${id}" data-edit>${icon(bookingGuardianMissing(b) ? 'shield' : 'edit')} ${bookingGuardianMissing(b) ? 'Completar dados do responsável' : 'Editar dados e data'}</button>
      <button class="btn" data-act="booking-chat" data-id="${id}">${icon('chat')} Ver conversa com o assistente</button>
      <button class="btn wa" data-act="booking-wa" data-id="${id}">${icon('whatsapp')} Mensagem no WhatsApp</button>
      <button class="btn" data-act="${b.archived ? 'booking-unarchive' : 'booking-archive'}" data-id="${id}" data-edit>${icon(b.archived ? 'unarchive' : 'archive')} ${b.archived ? 'Restaurar' : 'Arquivar'}</button>
    </div>
    <h3 class="mt2">Histórico</h3>
    <div class="timeline"><div>Agendamento criado<small>${b.createdAt ? b.createdAt.split('-').reverse().join('/') : 'Data indisponível'}</small></div>${b.reag ? `<div>Reagendado ${b.reag}x</div>` : ''}${b.status !== 'Agendado' && b.status !== 'Pendente' ? `<div>Status atual: ${esc(b.status === 'Tecnofit' && journeyOn() ? 'Matriculado' : b.status)}</div>` : ''}${b.archived ? '<div>Arquivado</div>' : ''}</div>
    ${ed ? '' : `<div class="banner view mt">${icon('eye')}<span>Seu perfil pode consultar este agendamento, mas não editar.</span></div>`}
  </div>`, 'drawer');

  if (journeyOn()) journeyMount(id);
}

function bookingForm(id, preset = {}) {
  const b = id ? BOOKINGS.find(x => x.id === id) : null;
  const st = { team: b ? b.teamId : preset.team || '', date: b ? b.date : '', month: b ? parseLocal(b.date) : preset.date ? parseYmd(preset.date) : new Date(TODAY) };
  if (preset.date && preset.team) { const t = teamOf(preset.team), s = t.schedule.find(x => x.day === parseYmd(preset.date).getDay()); if (s) st.date = `${preset.date}T${s.start}`; }
  const teams = TEAMS.filter(t => t.active);
  const draw = () => {
    const t = teamOf(st.team), minor = isMinorTeam(t);
    const body = $('#bkFormBody');
    body.querySelector('#fbPeople').classList.toggle('hide', !t);
    body.querySelector('#fbPickHint').classList.toggle('hide', !!t);
    body.querySelector('#fbNomeLbl').textContent = minor ? 'Nome do responsável *' : 'Nome do atleta *';
    body.querySelector('#fbNomeHint').textContent = minor ? 'Pai, mãe ou responsável legal. É o contato do agendamento.' : '';
    body.querySelector('#fbWppLbl').textContent = minor ? 'WhatsApp do responsável *' : 'WhatsApp do atleta *';
    body.querySelector('#fbWppHint').textContent = minor ? 'Os avisos do agendamento vão para este número.' + (b && b.whatsapp && digits(b.whatsapp) !== digits($('#fbWpp').value) ? ' Agendado pelo número ' + fmtPhone(b.whatsapp) + '.' : '') : '';
    body.querySelector('#fbMenorBox').classList.toggle('hide', !minor);
    body.querySelector('#fbRelBox').classList.toggle('hide', !minor);
    const comp = !!t?.competitive; body.querySelector('#fbPosBox').classList.toggle('hide', !comp);
    if (comp) { const sel = body.querySelector('#fbPos'), keep = sel.value || b?.position || ''; sel.innerHTML = '<option value="">Selecione</option>' + POSITIONS.map(p => `<option value="${p}" ${keep === p ? 'selected' : ''}>${p}${(t.openPositions || []).includes(p) ? ' (aberta)' : ' (fechada)'}</option>`).join(''); }
    body.querySelector('#fbAudience').textContent = !t ? '' : minor ? 'Equipe de base/escolinha: o agendamento fica no nome do pai, mãe ou responsável legal, com o WhatsApp dele.' : 'Equipe adulta: informe apenas o atleta.';
    body.querySelector('#fbDate').value = st.date ? fmtDT(st.date) : '';
    body.querySelector('#fbCal').innerHTML = t ? miniCal({ id: 'fbMcal', month: st.month, selected: st.date.slice(0, 10), isEnabled: d => d >= TODAY && t.schedule.some(s => s.day === d.getDay()) && teamTrainsOn(t, ymd(d)) && !t.blocked.includes(ymd(d)) && !t.cancelled?.includes(ymd(d)), cls: d => (t.blocked.includes(ymd(d)) || t.cancelled?.includes(ymd(d))) && t.schedule.some(s => s.day === d.getDay()) ? 'block' : t.schedule.some(s => s.day === d.getDay()) && d >= TODAY ? 'train' : '' }) + `<div class="hint" style="margin-top:6px">Dias em verde: treinos de ${esc(t.name)} (${t.schedule.map(schedText).join(', ')}). O horário é preenchido automaticamente.</div>` : '<div class="preview muted small">Selecione a equipe para ver os dias de treino disponíveis.</div>';
  };
  openDialog(dHead(id ? 'Editar agendamento' : 'Novo agendamento', id ? esc(b.nomeMenor || b.nome) : 'Agendar teste', id ? '' : 'O agendamento é criado com status Agendado e aparece para o técnico no Manager.') + `<form id="bkForm" class="d-body" novalidate><div id="bkFormBody">
    <div class="field"><label for="fbTeam">Equipe / Local *</label><select class="select" id="fbTeam" required><option value="">Selecione uma equipe...</option>${NUCLEI.map(n => `<optgroup label="Núcleo ${esc(n.name)}">${teams.filter(t => t.n === n.id).map(t => `<option value="${t.id}" ${st.team === t.id ? 'selected' : ''}>${esc(t.name)} — ${esc(n.venue)}</option>`).join('')}</optgroup>`).join('')}</select></div>
    <p class="hint" id="fbPickHint">Escolha a equipe para ver os campos do atleta.</p>
    <div id="fbPeople"><p class="hint" id="fbAudience" style="margin:-6px 0 12px"></p>
    <div class="field" id="fbMenorBox"><label for="fbMenor">Nome do atleta (menor de idade) *</label><input class="input" id="fbMenor" value="${esc(b ? b.nomeMenor : '')}"></div>
    <div class="field"><label for="fbNome" id="fbNomeLbl">Nome do atleta *</label><input class="input" id="fbNome" required value="${esc(b ? b.nome : '')}"><span class="hint" id="fbNomeHint"></span></div>
    <div class="field"><label for="fbWpp" id="fbWppLbl">WhatsApp *</label><input class="input" id="fbWpp" inputmode="tel" placeholder="(XX) XXXXX-XXXX" value="${esc(b ? fmtPhone(bookingGuardianPhone(b) || b.whatsapp) : '')}"><span class="hint" id="fbWppHint"></span><span class="err hide" id="fbWppErr">Número inválido — informe DDD e número.</span></div>
    <div class="field" id="fbRelBox"><label for="fbGuardianRelationship">Relação com o atleta *</label><select class="select" id="fbGuardianRelationship"><option value="">Selecione</option><option value="PARENT" ${b?.bookingConsent?.guardianRelationship === 'PARENT' ? 'selected' : ''}>Pai ou mãe</option><option value="LEGAL_GUARDIAN" ${b?.bookingConsent?.guardianRelationship === 'LEGAL_GUARDIAN' ? 'selected' : ''}>Responsável legal</option></select></div></div>
    <div class="field hide" id="fbPosBox"><label for="fbPos">Posição avaliada *</label><select class="select" id="fbPos"></select><span class="hint">Equipe competitiva: o teste avalia somente esta posição. Para agendar pelo assistente, o técnico precisa ter aberto a posição.</span></div>
    <div class="field"><label for="fbDate">Data e hora *</label><input class="input" id="fbDate" readonly placeholder="Escolha no calendário abaixo"><div id="fbCal"></div></div>
    ${id ? `<div class="field"><label for="fbStatus">Status</label><select class="select" id="fbStatus">${[...bookingStatuses(b.status), ...(STATUS.includes(b.status) ? [] : [b.status])].map(s => `<option ${b.status === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></div>` : ''}
    <div class="err" id="fbErr" role="alert"></div>
  </div></form>
  <div class="d-foot">${id ? `<button class="btn danger left" data-act="booking-delete" data-id="${id}" data-edit>${icon('trash')} Excluir</button>` : ''}<button class="btn" data-act="try-close">Cancelar</button><button class="btn ok" data-act="booking-save" data-id="${id || ''}">${icon('check')} Salvar</button></div>`, 'drawer');
  const dlg = $('#dlg'); dlg.dataset.dirty = '0';
  dlg._bk = st; draw();
  $('#fbTeam').addEventListener('change', e => { st.team = e.target.value; st.date = ''; draw(); dlg.dataset.dirty = '1'; });
  $('#fbWpp').addEventListener('input', e => { e.target.value = maskPhone(e.target.value); });
  $('#bkForm').addEventListener('input', () => { dlg.dataset.dirty = '1'; });
  $('#fbCal').addEventListener('click', e => {
    const nav = e.target.closest('[data-mcal]'); if (nav) { st.month = new Date(st.month.getFullYear(), st.month.getMonth() + Number(nav.dataset.mcal), 1); draw(); return; }
    const day = e.target.closest('[data-day]'); if (!day || day.disabled) return;
    const t = teamOf(st.team), s = t.schedule.find(x => x.day === parseYmd(day.dataset.day).getDay());
    st.date = `${day.dataset.day}T${s ? s.start : '00:00'}`; dlg.dataset.dirty = '1'; draw();
  });
}
async function saveBooking(id) {
  const st = $('#dlg')._bk, t = teamOf(st.team), minor = isMinorTeam(t);
  const nome = $('#fbNome').value.trim(), menor = $('#fbMenor').value.trim(), wpp = digits($('#fbWpp').value);
  $('#fbWppErr').classList.toggle('hide', !wpp || wpp.length >= 10);
  if (!st.team || !nome || !wpp || !st.date || (minor && !menor)) { $('#fbErr').textContent = 'Preencha todos os campos obrigatórios.'; return false; }
  const position = t.competitive ? $('#fbPos').value : '';
  if (t.competitive && !position) { $('#fbErr').textContent = 'Escolha a posição avaliada: a equipe é competitiva.'; return false; }
  if (wpp.length < 10) { $('#fbErr').textContent = 'Número de WhatsApp inválido.'; return false; }
  if (minor && nome.localeCompare(menor, 'pt-BR', { sensitivity: 'base' }) === 0) { $('#fbErr').textContent = 'Informe o nome do responsável; ele deve ser diferente do nome do atleta menor.'; return false; }
  const rel = $('#fbGuardianRelationship').value;
  if (minor && !['PARENT', 'LEGAL_GUARDIAN'].includes(rel)) { $('#fbErr').textContent = 'Informe a relação do responsável com o atleta.'; return false; }
  // Menor só é agendado com os dados do responsável legal; com eles, o agendamento já fica confirmado.
  let selectedStatus = id ? BOOKING_DB_STATUS[$('#fbStatus').value] : 'CONFIRMED';
  if (minor && selectedStatus === 'PENDING') selectedStatus = 'CONFIRMED';
  const bookingConsent = minor ? { version: '2026-10-31', subjectType: 'MINOR', guardianPhone: wpp, guardianRelationship: rel, declaredBy: 'STAFF' } : { version: '2026-10-31', subjectType: 'SELF' };
  const statuses = BOOKING_DB_STATUS;
  const before = id ? BOOKINGS.find(x => x.id === id) : null;
  if ((!before || before.date !== st.date) && (t.blocked.includes(st.date.slice(0, 10)) || t.cancelled?.includes(st.date.slice(0, 10)))) {
    $('#fbErr').textContent = 'Esta data não aceita novos testes. Escolha outro treino.'; return false;
  }
  const payload = { name: nome, minor_name: minor ? menor : null, whatsapp_phone: minor && before?.whatsapp ? before.whatsapp : wpp, booking_consent: bookingConsent,
    scheduled_at: st.date, target_team: t.name, target_location: nucleusOf(t.n)?.venue || '', team_id: t.id,
    status: selectedStatus };
  // Só envia a posição quando há o que gravar (equipe competitiva): assim o formulário segue funcionando antes da migração 060.
  if (t.competitive) payload.position = position;
  // O resultado do teste costuma ser decidido pelo técnico no Manager App enquanto este formulário está aberto.
  // Só regrava o status se a pessoa o mudou aqui; senão o formulário devolveria o valor antigo ("Agendado").
  if (before && $('#fbStatus')?.value === before.status && !(minor && selectedStatus === 'PENDING')) delete payload.status;
  if (before && before.date !== st.date) payload.reschedule_count = before.reag + 1;
  try {
    await liveWrite('tryouts', payload, id);
    $('#dlg').dataset.dirty = '0'; closeDialog(); await liveReload();
    toast(id ? 'Agendamento atualizado.' : 'Agendamento criado.'); return true;
  } catch (error) { $('#fbErr').textContent = `Não foi possível salvar: ${error.message}`; return false; }
}
function waMessage(id) {
  const b = BOOKINGS.find(x => x.id === id), t = teamOf(b.teamId), n = nucleusOf(t.n), d = parseLocal(b.date);
  const tomorrow = ymd(d) === ymd(addDays(TODAY, 1)), hh = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const greeting = bookingGuardianDuplicated(b) ? 'Olá!' : `Olá, ${displayName(b.nome).split(' ')[0]}!`;
  const whose = b.nomeMenor ? `o agendamento de ${displayName(b.nomeMenor)}` : 'o seu agendamento';
  const text = tomorrow
    ? `${greeting} Estou passando pra te lembrar que ${whose} está marcado para amanhã, às ${hh}. O endereço é ${n.address}. Até breve! 👋`
    : `${greeting} Tudo bem? ${whose[0].toUpperCase() + whose.slice(1)} para fazer parte da nossa equipe está marcado para o dia ${fmtDate(d)}, às ${hh}. Relembro que o endereço é ${n.address}. Te aguardamos! Até breve 👋`;
  const contact = bookingGuardianPhone(b) || b.whatsapp;
  const contactDigits = digits(contact);
  const num = contactDigits.length > 11 && contactDigits.startsWith('55') ? contactDigits : '55' + contactDigits;
  const d2 = $('#dlg2');
  d2.innerHTML = `<div class="d-head"><div><div class="eyebrow">${tomorrow ? 'Lembrete — o teste é amanhã' : 'Confirmação do agendamento'}</div><h2 id="dlg2Title">Mensagem para ${bookingGuardianDuplicated(b) ? 'o contato cadastrado' : esc(b.nome)}</h2></div></div>
    <div class="d-body"><textarea class="input" id="waText" rows="6">${esc(text)}</textarea><p class="hint">A mensagem é copiada e o WhatsApp abre no número ${fmtPhone(contact)}. Você ainda pode editar o texto antes de enviar.</p></div>
    <div class="d-foot"><button class="btn" data-r="close">Fechar</button><button class="btn" data-r="copy">${icon('copy')} Copiar</button><a class="btn wa" data-r="open" href="https://wa.me/${num}" target="_blank" rel="noopener">${icon('whatsapp')} Copiar e abrir WhatsApp</a></div>`;
  d2.onclick = e => { const r = e.target.closest('[data-r]'); if (!r) return; const txt = $('#waText').value; if (r.dataset.r !== 'close') { navigator.clipboard?.writeText(txt).catch(() => { }); toast('Mensagem copiada.'); } if (r.dataset.r === 'open') r.href = `https://wa.me/${num}?text=${encodeURIComponent(txt)}`; if (r.dataset.r !== 'copy') d2.close(); };
  d2.oncancel = null; d2.showModal();
}
const fmtBot = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/__(.+?)__/g, '<u>$1</u>').replace(/_(.+?)_/g, '<i>$1</i>');
// Conversa gravada pelo assistente (tabela chatlogs), buscada pelo telefone do agendamento
async function openChat(id) {
  const b = BOOKINGS.find(x => x.id === id);
  if (!b) return;
  openDialog(dHead('Histórico — Apollo AI Bot', esc(b.nome), fmtPhone(b.whatsapp)) + `<div class="d-body" id="chatBody"><p class="muted small">Carregando conversa…</p></div>
    <div class="d-foot"><button class="btn" data-act="booking-open" data-id="${id}">${icon('left')} Voltar ao agendamento</button></div>`, 'drawer');
  let html;
  try {
    const { data, error } = await financeDbClient().rpc('v2_chat_history', { p_phone: b.whatsapp });
    if (error) throw error;
    const msgs = (Array.isArray(data?.history) ? data.history : [])
      .map(m => ({ who: m.role === 'user' ? 'user' : 'bot', text: (m.parts || []).map(p => p.text || '').join('\n').trim(), at: m.timestamp }))
      .filter(m => m.text);
    const when = iso => { if (!iso) return ''; const d = new Date(iso); return isNaN(d) ? '' : `${fmtShort(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
    html = msgs.length
      ? `<p class="hint" style="margin-top:0">${msgs.length} mensagem(ns)${data.updated_at ? ` · última atualização ${when(data.updated_at)}` : ''}</p>
         <div class="chat" style="max-height:none">${msgs.map(m => `<div class="bubble ${m.who}">${fmtBot(m.text)}${m.at ? `<time>${when(m.at)}</time>` : ''}</div>`).join('')}</div>`
      : `<div class="banner note">${icon('info')}<span>Nenhuma conversa com o assistente encontrada para ${fmtPhone(b.whatsapp)}. O agendamento pode ter sido feito manualmente ou por outro número.</span></div>`;
  } catch (error) {
    html = `<div class="banner warn">${icon('alert')}<span>Não foi possível carregar a conversa. ${esc(error.message || '')}</span></div>`;
  }
  const target = $('#chatBody');
  if (target) { target.innerHTML = html; const c = target.querySelector('.chat'); if (c) c.lastElementChild?.scrollIntoView({ block: 'end' }); }
}

/* Listas longas: 25 por vez (LIST_STEP); volta ao início quando a busca, o filtro ou a ordem mudam */
function listPage(state, sig, list) {
  if (state.sig !== sig) { state.sig = sig; state.limit = LIST_STEP; }
  return list.slice(0, state.limit);
}
// Fim da lista: ao rolar até aqui, carrega os próximos sozinho. O botão fica para teclado e leitor de tela
const listMore = (act, shown, total) => total > shown ? `<div class="list-more" data-auto-more><span>Mostrando ${shown} de ${total}</span><button class="btn sm" data-act="${act}">Mostrar mais ${Math.min(LIST_STEP, total - shown)}</button></div>` : '';
const listMoreIO = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => entries.forEach(e => {
  if (!e.isIntersecting) return;
  listMoreIO.unobserve(e.target); // um clique por fim de lista; a lista redesenhada traz um novo fim
  const b = e.target.querySelector('button[data-act]'); if (b && !e.target.dataset.done) { e.target.dataset.done = '1'; b.click(); }
}), { rootMargin: '0px 0px 300px 0px' }) : null;
// As telas são redesenhadas inteiras (render, liveTable): observa cada novo fim de lista que aparecer
if (listMoreIO && typeof MutationObserver === 'function') new MutationObserver(() => document.querySelectorAll('[data-auto-more]:not([data-watch])').forEach(el => { el.dataset.watch = '1'; listMoreIO.observe(el); }))
  .observe(document.body, { childList: true, subtree: true });

/* ═══════════════ ATLETAS ═══════════════ */
function renderAthletes() {
  const pool = ATHLETES.filter(a => myTeamIds().includes(a.teamId));
  const act = pool.filter(a => a.active).length, minors = pool.filter(a => isMinorTeam(teamOf(a.teamId))).length;
  return `${viewBanner('athletes')}${coachScopeBanner()}
  <div class="page-head"><div><div class="eyebrow">Operação · cadastros</div><h1>Atletas</h1><p>Gerencie cadastros, planos e status dos atletas das equipes.</p></div>
    <div class="head-actions">${typeof acCanManage === 'function' && acCanManage() ? `<button class="btn" data-act="ac-open">${icon('lock')} Acesso à Área do Atleta</button>` : ''}<button class="btn primary" data-act="athlete-new" data-edit>${icon('plus')} Novo atleta</button></div></div>
  <div class="grid g4 mb">${[['Atletas cadastrados', pool.length, 'users', ''], ['Ativos', act, 'check', 'ativo'], ['Inativos', pool.length - act, 'x', 'inativo'], ['Menores de idade', minors, 'child', null]].map(([l, v, i, f]) => f === null
    ? `<div class="kpi">${kpiIcon(i)}<div class="kpi-label">${l}</div><div class="kpi-value">${v}</div></div>`
    : `<div class="kpi click ${!S.at.pending && S.at.status === f ? 'on' : ''}"><button class="kpi-activate" data-act="at-kpi" data-v="${f}" aria-pressed="${!S.at.pending && S.at.status === f}">${kpiIcon(i)}<span class="kpi-label">${l}</span><span class="kpi-value">${v}</span><span class="kpi-foot">${f ? 'mostrar na lista' : 'mostrar todos'}</span></button></div>`).join('')}</div>
  <section class="panel">
    <div class="toolbar">
      <div class="search">${icon('search')}<input class="input" id="atQ" type="search" placeholder="Buscar por nome, CPF ou telefone..." value="${esc(S.at.q)}" aria-label="Buscar atleta"></div>
      <select class="select" id="atStatus" aria-label="Filtrar status"><option value="ativo" ${S.at.status === 'ativo' ? 'selected' : ''}>Ativos</option><option value="inativo" ${S.at.status === 'inativo' ? 'selected' : ''}>Inativos</option><option value="" ${!S.at.status ? 'selected' : ''}>Todos os status</option></select>
      <select class="select" id="atTeam" aria-label="Filtrar equipe"><option value="">Todas as equipes</option>${NUCLEI.map(n => `<optgroup label="Núcleo ${esc(n.name)}">${TEAMS.filter(t => t.n === n.id && myTeamIds().includes(t.id)).map(t => `<option value="${t.id}" ${S.at.team === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</optgroup>`).join('')}</select>
    </div>
    <div id="atTable">${athletesTable()}</div>
  </section>`;
}
const athleteContact = a => { const t = teamOf(a.teamId), minor = isMinorTeam(t) || !!a.parentName; return { minor, tel: minor ? (a.parentPhone || a.phone) : a.phone }; };
// Filtros abertos pelo bloco "Pendências" da Visão geral
const ATHLETE_FILTERS = {
  noplan: ['Atletas ativos fora dos planos (sem plano ou plano fora do catálogo)', a => a.active && !a.planId && !a.exempt],
  nocontact: ['Atletas ativos sem WhatsApp de contato', a => a.active && digits(athleteContact(a).tel).length < 10],
};
function athletesTable() {
  const q = S.at.q.toLowerCase().trim(), qd = digits(q);
  const mine = myTeamIds();
  const pending = ATHLETE_FILTERS[S.at.pending];
  const list = ATHLETES.filter(a => mine.includes(a.teamId) && (!pending || pending[1](a)) && (!q || a.name.toLowerCase().includes(q) || a.parentName.toLowerCase().includes(q) || (qd && (digits(a.cpf).includes(qd) || digits(a.phone).includes(qd) || digits(a.parentPhone).includes(qd))))
    && (pending || !S.at.status || (S.at.status === 'ativo') === a.active) && (!S.at.team || a.teamId === S.at.team));
  const { col, dir } = S.at.sort, m = dir === 'asc' ? 1 : -1;
  const sortKey = a => col === 'equipe' ? teamOf(a.teamId)?.name || '' : col === 'status' ? (a.active ? '0' : '1') : displayName(a.name);
  list.sort((a, b) => m * sortKey(a).localeCompare(sortKey(b), 'pt-BR') || displayName(a.name).localeCompare(displayName(b.name), 'pt-BR'));
  const page = listPage(S.at, JSON.stringify([S.at.q, S.at.status, S.at.team, S.at.pending, S.at.sort]), list);
  const th = (c, l) => `<th><button class="sort ${col === c ? 'on' : ''}" data-act="at-sort" data-col="${c}" aria-label="Ordenar por ${l}">${l} ${icon('sort')}</button></th>`;
  const banner = pending ? `<div class="filter-banner">${icon('alert')}<span>Mostrando: <b>${pending[0]}</b> (${list.length})</span><button class="btn sm" data-act="at-clear">Ver todos</button></div>` : '';
  if (!list.length) return banner + emptyState('Nenhum atleta encontrado', pending ? 'Nada pendente aqui. 👍' : 'Tente outra busca ou filtro.');
  return `${banner}<div class="table-wrap"><table class="cards"><thead><tr>${th('nome', 'Atleta / Responsável')}<th>Contato</th>${th('equipe', 'Equipe / Plano')}${th('status', 'Status')}</tr></thead><tbody>${page.map(a => {
    const t = teamOf(a.teamId), { minor, tel } = athleteContact(a), name = displayName(a.name);
    return `<tr class="rowlink" data-act="athlete-open" data-id="${a.id}" tabindex="0">
      <td class="c-main"><div class="person"><span class="avatar ${minor ? 'kid' : ''}">${minor ? icon('child') : initials(name)}</span><div><strong>${esc(name)}</strong>${minor ? `<small>Resp.: ${esc(displayName(a.parentName) || 'não informado')}</small>` : `<small>${esc(a.email)}</small>`}</div></div></td>
      <td class="c-act"><div class="cell-actions"><span style="white-space:nowrap" class="hide-mobile">${fmtPhone(tel) || '<span class="muted">Sem WhatsApp</span>'}</span>${tel ? `<a class="btn sq wa-ghost" href="https://wa.me/55${digits(tel)}" target="_blank" rel="noopener" data-stop title="WhatsApp ${minor ? 'do responsável' : 'do atleta'}" aria-label="Abrir WhatsApp ${minor ? 'do responsável de' : 'de'} ${esc(name)}">${icon('whatsapp')}</a>` : ''}</div></td>
      <td class="c-sub" data-label="Equipe"><strong style="font-size:13px">${t ? esc(t.name) : 'Não definida'}</strong> ${t ? nTag(t.n, '') : ''}<div class="hint" style="max-width:300px;white-space:normal">${a.exempt ? 'Isento · ' + esc(EXEMPT_REASONS[a.exemptReason] || 'equipe Apollo') : esc(maskPlan(a.plan) || 'Sem plano')}</div></td>
      <td class="c-status">${a.active ? '<span class="tag st-agendado">Ativo</span>' : a.isActive !== false ? '<span class="tag st-cancelado" title="Cadastro ativo, sem a rematrícula do ciclo concluída">Sem rematrícula</span>' : '<span class="tag st-cancelado">Inativo</span>'}</td></tr>`;
  }).join('')}</tbody></table></div>${listMore('at-more', page.length, list.length)}<div class="panel-foot"><span>${list.length} de ${ATHLETES.filter(a => mine.includes(a.teamId)).length} atletas</span><span>Clique em um atleta para ver ou editar o cadastro.</span></div>`;
}
function athleteForm(id) {
  const a = id ? ATHLETES.find(x => x.id === id) : null, ro = !canEdit('athletes');
  openDialog(dHead(id ? 'Cadastro do atleta' : 'Novo atleta', id ? esc(a.name) : 'Cadastrar atleta', id ? `Atleta desde ${a.since.split('-').reverse().join('/')}` : 'Comece pela equipe: ela define plano e campos do responsável.') + `<form class="d-body" id="atForm" novalidate><fieldset class="plain" ${ro ? 'disabled' : ''}>
    ${ro ? `<div class="banner view">${icon('eye')}<span>Modo visualização — campos bloqueados para o seu perfil.</span></div>` : ''}
    <fieldset class="fieldset"><legend>Equipe e plano</legend>
      <div class="row2"><div class="field"><label for="faTeam">Equipe *</label><select class="select" id="faTeam" required><option value="">Selecione uma equipe...</option>${NUCLEI.map(n => `<optgroup label="Núcleo ${esc(n.name)}">${TEAMS.filter(t => t.n === n.id).map(t => `<option value="${t.id}" ${a && a.teamId === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</optgroup>`).join('')}</select></div>
      <div class="field"><label for="faStatus">Status</label><select class="select" id="faStatus"><option value="ativo">Ativo</option><option value="inativo" ${a && a.isActive === false ? 'selected' : ''}>Inativo</option></select>${a && a.isActive !== false && !a.active ? '<span class="hint">Cadastro ativo, ainda sem a rematrícula do ciclo concluída: por isso aparece fora dos Ativos.</span>' : ''}</div></div>
      <div class="field"><label for="faPlan">Plano / Mensalidade *</label><select class="select" id="faPlan"></select><span class="hint" id="faPlanHint"></span></div>
    </fieldset>
    <fieldset class="fieldset"><legend>Identificação</legend>
      <div class="field"><label for="faName">Nome completo do atleta *</label><input class="input" id="faName" required value="${esc(a ? a.name : '')}"></div>
      <div class="row2"><div class="field"><label for="faBirth">Data de nascimento</label><input class="input" type="date" id="faBirth" value="${a ? a.birth : ''}"></div><div class="field"><label for="faEmail">E-mail</label><input class="input" type="email" id="faEmail" value="${esc(a ? a.email : '')}"></div></div>
      <div class="row2"><div class="field"><label for="faCpf">CPF *</label><input class="input" id="faCpf" placeholder="000.000.000-00" value="${esc(a ? maskCpf(a.cpf) : '')}"></div><div class="field"><label for="faRg">RG</label><input class="input" id="faRg" placeholder="00.000.000-0" value="${esc(a ? a.rg : '')}"></div></div>
    </fieldset>
    <fieldset class="fieldset"><legend>Contato</legend>
      <div class="field"><label for="faWpp" id="faWppLbl">WhatsApp (atleta) *</label><input class="input" id="faWpp" inputmode="tel" placeholder="(XX) XXXXX-XXXX" value="${esc(a ? fmtPhone(a.phone) : '')}"></div>
      <div id="faRespBox"><div class="hint" style="margin:-4px 0 10px">Equipe de base (menores de 18 anos): dados do responsável são obrigatórios.</div>
        <div class="row2"><div class="field"><label for="faResp">Nome do responsável *</label><input class="input" id="faResp" value="${esc(a ? a.parentName : '')}"></div><div class="field"><label for="faRespWpp">WhatsApp do responsável *</label><input class="input" id="faRespWpp" inputmode="tel" placeholder="(XX) XXXXX-XXXX" value="${esc(a ? fmtPhone(a.parentPhone) : '')}"></div></div></div>
    </fieldset>
    <fieldset class="fieldset"><legend>${seesFinance() ? 'Endereço e pagamento' : 'Endereço'}</legend>
      <div class="field"><label for="faAddr">Endereço</label><input class="input" id="faAddr" placeholder="Rua, número, bairro, CEP" value="${esc(a ? a.address : '')}"></div>
      <div class="field ${seesFinance() ? '' : 'hide'}"><label for="faBank">Banco de pagamento</label><input class="input" id="faBank" placeholder="Ex.: Nubank" value="${esc(a ? a.bank : '')}"></div>
    </fieldset>
    <div class="err" id="faErr" role="alert"></div>
  </fieldset></form>
  ${a && seesFinance() && !journeyOn() ? `<div class="d-body fit"><div class="field"><label for="faClientId">Código do cliente no Tecnofit</label><div class="cell-actions"><input class="input" id="faClientId" inputmode="numeric" pattern="[0-9]+" value="${esc(a.tecnofitClientId || '')}" placeholder="Código numérico do relatório"><button type="button" class="btn sm" id="faLinkBtn" ${canEdit('finance') ? '' : 'disabled'}>Vincular</button></div><span class="hint">Vincule pelo código do relatório antes de mostrar mensalidades na Área do atleta. Confira a identidade do atleta no Tecnofit.</span><div class="err" id="faLinkErr" role="alert"></div></div></div>` : ''}
  <div class="d-foot">${id && !ro ? `<button class="btn danger left" data-act="athlete-delete" data-id="${id}">${icon('trash')} Excluir</button>` : ''}<button class="btn" data-act="try-close">${ro ? 'Fechar' : 'Cancelar'}</button>${ro ? '' : `<button class="btn ok" data-act="athlete-save" data-id="${id || ''}">${icon('check')} Salvar</button>`}</div>`, 'drawer');
  const dlg = $('#dlg'); dlg.dataset.dirty = '0';
  const sync = () => {
    const t = teamOf($('#faTeam').value), minor = isMinorTeam(t), sel = $('#faPlan'), prev = sel.value || (a ? a.plan : '');
    const plans = t ? plansOfTeam(t.id) : [];
    const exemptGroup = t && seesFinance() ? `<optgroup label="Isento (sem mensalidade)"><option value="isento:tecnico">Isento — técnico da Apollo</option><option value="isento:administrativo">Isento — equipe administrativa da Apollo</option><option value="isento:bolsista">Isento — bolsista</option></optgroup>` : '';
    // O isento não depende de plano: aparece mesmo quando a equipe ainda não tem planos cadastrados
    sel.innerHTML = !t ? '<option value="">Selecione uma equipe primeiro...</option>' : !plans.length ? '<option value="">Nenhum plano cadastrado para esta equipe</option>' + exemptGroup : '<option value="">Selecione...</option>' + plans.map(p => `<option value="${p.id}">${esc(planText(p))}</option>`).join('') + exemptGroup;
    const match = plans.find(p => planLabel(p) === prev || String(p.id) === String(prev));
    if (prev.startsWith('isento:') && sel.querySelector(`option[value="${prev}"]`)) sel.value = prev;
    else if (a && a.exempt && t && t.id === a.teamId && !sel.dataset.touched) sel.value = `isento:${a.exemptReason || 'tecnico'}`;
    else if (match) sel.value = match.id; else if (a && prev && t && t.id === a.teamId) { sel.insertAdjacentHTML('beforeend', `<option value="legacy" hidden>${esc(maskPlan(prev))}</option>`); sel.value = 'legacy'; }
    $('#faPlanHint').textContent = sel.value.startsWith('isento:') ? 'Isento: não gera mensalidade, pacote nem taxa de rematrícula. A frequência e os dias de treino do atleta continuam como estão.' : sel.value === 'legacy' ? 'Plano legado, fora do catálogo atual da equipe. Escolha um plano vigente ao salvar alterações de plano.' : t ? `Planos do Núcleo ${nucleusOf(t.n).name} vinculados a ${t.name}.` : '';
    $('#faRespBox').classList.toggle('hide', !minor);
    $('#faWppLbl').textContent = minor ? 'WhatsApp (atleta) — opcional' : 'WhatsApp (atleta) *';
  };
  sync();
  $('#faTeam').addEventListener('change', sync);
  $('#faPlan').addEventListener('change', e => { e.target.dataset.touched = '1'; sync(); });
  ['faWpp', 'faRespWpp'].forEach(i => $('#' + i).addEventListener('input', e => { e.target.value = maskPhone(e.target.value); }));
  $('#faCpf').addEventListener('input', e => { e.target.value = maskCpf(e.target.value); });
  $('#atForm').addEventListener('input', () => { dlg.dataset.dirty = '1'; });
  $('#atForm').addEventListener('change', () => { dlg.dataset.dirty = '1'; });
  if (a && seesFinance()) $('#faLinkBtn').addEventListener('click', async () => {
    const clientId = $('#faClientId').value.trim(), errorBox = $('#faLinkErr');
    if (!/^\d{1,30}$/.test(clientId)) { errorBox.textContent = 'Informe o código numérico do cliente no Tecnofit.'; return; }
    errorBox.textContent = ''; $('#faLinkBtn').disabled = true;
    try {
      const { error } = await financeDbClient().rpc('v2_link_tecnofit_client', {
        p_athlete: a.id, p_client_id: clientId
      });
      if (error) throw error;
      a.tecnofitClientId = clientId;
      toast('Código Tecnofit vinculado ao atleta.');
    } catch (error) { errorBox.textContent = `Não foi possível vincular: ${error.message}`; }
    finally { $('#faLinkBtn').disabled = !canEdit('finance'); }
  });
}
// Mesmo CPF do atleta, ou mesmo nome (sem acento e maiúsculas) e mesma data de nascimento, em qualquer cadastro carregado
function athleteTwin({ cpf, name, birth }) {
  const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const doc = digits(cpf);
  const realDoc = doc.length === 11 && !/^(\d)\1{10}$/.test(doc); // 000.000.000-00 e parecidos não identificam ninguém
  return ATHLETES.find(x => (realDoc && digits(x.cpf) === doc) || (birth && x.birth === birth && fold(x.name) === fold(name))) || null;
}
async function saveAthlete(id) {
  const t = teamOf($('#faTeam').value), minor = isMinorTeam(t), v = i => $('#' + i).value.trim();
  const planSel = $('#faPlan').value, plan = PLANS.find(p => String(p.id) === planSel), exemptReason = planSel.startsWith('isento:') ? planSel.slice(7) : '';
  // A mensagem fica no fim do formulário, que rola: leva o olho até ela e repete num aviso
  const err = m => { const box = $('#faErr'); box.textContent = m; box.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); toast(m, true); return false; };
  // Atleta já cadastrado (qualquer edição, inclusive inativar) nunca é barrado por dado que falta: só novos cadastros exigem tudo
  const lenient = !!id;
  if (!t) return err('Selecione a equipe.');
  if (!v('faName')) return err('Informe o nome completo do atleta.');
  if (lenient && v('faCpf') && digits(v('faCpf')).length !== 11) return err('O CPF informado está incompleto. Corrija ou apague o campo.');
  if (!lenient) {
    if (digits(v('faCpf')).length !== 11) return err('Informe um CPF com 11 dígitos.');
    if (plansOfTeam(t.id).length && !planSel) return err('Selecione o plano / mensalidade.');
    if (!minor && digits(v('faWpp')).length < 10) return err('Informe o WhatsApp do atleta.');
    if (minor && (!v('faResp') || digits(v('faRespWpp')).length < 10)) return err('Equipe de menores: informe nome e WhatsApp do responsável.');
  }
  const data = { name: v('faName'), birth: v('faBirth'), email: v('faEmail'), cpf: v('faCpf'), rg: v('faRg'), phone: digits(v('faWpp')), parentName: minor ? v('faResp') : '', parentPhone: minor ? digits(v('faRespWpp')) : '', teamId: t.id, address: v('faAddr'), bank: v('faBank'), active: $('#faStatus').value === 'ativo' };
  if (plan) Object.assign(data, { plan: planLabel(plan), planId: plan.id });
  // Já foi atleta (ativo ou inativo): não cria um segundo cadastro sem o histórico. O banco também barra (migração 131).
  const twin = !id && athleteTwin(data);
  if (twin) {
    const team = teamOf(twin.teamId)?.name || 'outra equipe';
    err(`Este atleta já tem cadastro (${team}, desde ${twin.since.split('-').reverse().join('/')}). Não cadastre de novo: abra o cadastro existente, mude o Status para Ativo se estiver Inativo e salve. Depois envie o link da rematrícula.`);
    const open = document.createElement('button');
    open.type = 'button'; open.className = 'btn sm'; open.textContent = 'Abrir cadastro existente'; open.style.marginTop = '8px';
    open.addEventListener('click', () => { $('#dlg').dataset.dirty = '0'; athleteForm(twin.id); });
    $('#faErr').append(document.createElement('br'), open);
    return false;
  }
  const payload = { full_name: data.name, birth_date: data.birth || null,
    email: data.email || null, cpf: digits(data.cpf), rg: data.rg || null,
    phone: data.phone || null, parent_name: data.parentName || null,
    parent_phone: data.parentPhone || null, team_id: data.teamId,
    address: data.address || null,
    is_active: data.active };
  if (lenient && !data.cpf) delete payload.cpf; // CPF em branco no cadastro antigo: não grava vazio
  try {
    const saved = await liveWrite('athletes', payload, id);
    if (seesFinance()) {
      // Migração 061: plano e banco ficam só na tabela privada (athletes não aceita mais essas colunas)
      const settings = { athlete_id: saved.id || id, payment_bank: data.bank || null, updated_at: new Date().toISOString() };
      if (plan) settings.payment_plan = planLabel(plan);
      const { error: payError } = await financeDbClient().from('v2_athlete_payment_settings').upsert(settings, { onConflict: 'athlete_id' });
      if (payError) throw new Error(`Cadastro salvo, mas plano e banco não: ${payError.message}`);
      // Isenção (técnico, equipe administrativa ou bolsista): só chama o servidor quando muda. Não cancela mensalidade já existente.
      const before = id ? ATHLETES.find(x => x.id === id) : null;
      if (planSel && (!!exemptReason !== !!before?.exempt || (exemptReason && exemptReason !== before?.exemptReason))) {
        const { data: ex, error: exError } = await financeDbClient().rpc('billing_athlete_exempt_set', { p_athlete: saved.id || id, p_exempt: !!exemptReason, p_reason: exemptReason || null });
        if (exError) throw new Error(`Cadastro salvo, mas a isenção não: ${exError.message}`);
        if (exemptReason && (ex?.open_subscriptions || ex?.open_packages)) toast(`Atleta isento. Atenção: ainda há ${ex.open_subscriptions || 0} mensalidade(s) e ${ex.open_packages || 0} pacote(s) abertos; cancele-os em Mensalidades.`, true);
      }
    }
    $('#dlg').dataset.dirty = '0'; closeDialog(); await liveReload();
    toast(id ? 'Cadastro atualizado.' : 'Atleta cadastrado.'); return true;
  } catch (error) {
    // Trava do banco (migração 131): o cadastro existe, mas esta tela ainda não o tinha carregado
    if (!id && /Já existe um cadastro deste\(a\) atleta/.test(error.message || '')) { liveReload(); return err('Este atleta já tem cadastro na Apollo (talvez inativo ou de outra equipe). Não cadastre de novo: atualize a página e procure em Atletas, com o filtro Todos os status, pelo nome ou CPF.'); }
    return err(`Não foi possível salvar: ${error.message}`);
  }
}
