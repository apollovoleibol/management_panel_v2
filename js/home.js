/* Visão geral: o que fazer agora (por urgência), o dia de hoje e indicadores em abas */
'use strict';
if (!S.ov.tab) S.ov.tab = 'agenda';

const OV_TONE = { bad: 0, warn: 1, '': 2 };
const ovDaysSince = iso => iso ? Math.max(0, Math.floor((Date.now() - new Date(iso.length <= 16 ? iso + (iso.length === 10 ? 'T12:00' : '') : iso).getTime()) / 864e5)) : null;
// Dias desde a última importação do Tecnofit (null quando nunca houve)
function finImportAgeDays() {
  const stamps = Object.values(FIN_REPORTS).filter(Boolean).map(r => r.at).filter(Boolean).map(s => new Date(s).getTime());
  return stamps.length ? Math.floor((Date.now() - Math.max(...stamps)) / 864e5) : null;
}

// Todas as tarefas do dia num lugar só; cada uma leva direto à lista ou à página certa
function ovTasks() {
  const tasks = [], mine = myTeamIds();
  const add = t => { if (t.n) tasks.push(t); };
  if (showsLeadCards()) {
    [['stale', 'Registrar resultado de testes', 'Compareceu, faltou, aprovado ou reprovado', b => b.date, 'Registrar', d => d >= 3 ? 'bad' : 'warn'],
     ['guardian', 'Completar dados do responsável', 'Menores agendados sem o WhatsApp do responsável legal', b => b.createdAt || b.date, 'Completar', () => 'warn'],
     ['approved', 'Aprovados sem cadastro', 'Enviar o link do cadastro e acompanhar', b => b.approvedAt || b.date, 'Ver lista', d => d >= 14 ? 'warn' : ''],
     ['registered', 'Inserir no Tecnofit', 'Cadastro concluído, falta a inserção manual', b => b.approvedAt || b.date, 'Ver lista', d => d >= 7 ? 'warn' : '']]
      .forEach(([k, title, hint, since, btn, tone]) => {
        const list = BOOKINGS.filter(b => mine.includes(b.teamId) && BOOKING_FILTERS[k][1](b));
        const oldest = list.reduce((m, b) => Math.max(m, ovDaysSince(since(b)) ?? 0), 0);
        add({ n: list.length, title, hint: `${hint}${oldest ? ` · o mais antigo há ${oldest} dia${oldest === 1 ? '' : 's'}` : ''}`, tone: tone(oldest), btn, attrs: `data-act="pending-go" data-k="${k}"` });
      });
  }
  if (dropoutVisible(me()?.role, canView('overview'))) {
    const rows = calculateDropoutRisk(ATHLETES, SESSIONS, new Date(), mine), risk = rows.filter(a => a.streak <= 5).length;
    add({ n: rows.length, title: 'Atletas em risco de evasão', hint: `${risk} com 2 a 5 faltas seguidas${rows.length - risk ? ` · ${rows.length - risk} para conferir (6 ou mais)` : ''}`, tone: risk ? 'bad' : 'warn', btn: S.ov.riskOpen ? 'Fechar lista' : 'Ver atletas', attrs: 'data-act="ov-risk"' });
  }
  if (canView('payments') && typeof payCoach === 'function') {
    const prev = new Date(TODAY.getFullYear(), TODAY.getMonth() - 1, 1), open = COACHES.map(c => payCoach(c.id, monthKey(prev))).filter(r => r.state === 'review' || r.state === 'ready');
    const toReview = open.reduce((n, r) => n + r.pending.length, 0);
    add({ n: open.length, title: `Fechar a folha de ${MONTHS[prev.getMonth()]}`, hint: `${toReview ? `${toReview} lançamento${toReview === 1 ? '' : 's'} para revisar · ` : ''}${money(open.reduce((n, r) => n + r.total, 0))} a pagar`, tone: TODAY.getDate() > 10 ? 'bad' : 'warn', btn: 'Abrir folha', attrs: 'data-page="payments"' });
  }
  if (seesFinance()) {
    const age = finImportAgeDays();
    if (age === null || age > 10) add({ n: icon('upload'), title: 'Importar relatórios do Tecnofit', hint: age === null ? 'Nenhum relatório importado ainda' : `Última importação há ${age} dias: o Financeiro está desatualizado`, tone: age === null || age > 35 ? 'bad' : 'warn', btn: 'Importar', attrs: 'data-act="ov-finance" data-tab="imports"' });
  }
  if (canView('overview') && typeof pendingMakeups === 'function') {
    const mk = pendingMakeups(), old = mk.filter(m => parseYmd(m.date) < addDays(TODAY, -7)).length;
    add({ n: mk.length, title: 'Reposições pendentes', hint: `Treinos cancelados em cima da hora ainda sem reposição${mk[0] ? ` · o mais antigo em ${trDM(mk[0].date)}` : ''}`,
      tone: old ? 'bad' : 'warn', btn: 'Ver lista', attrs: 'data-act="ov-makeups"' });
  }
  pendingItems().forEach(i => add({ n: i.n, title: i.label[0].toUpperCase() + i.label.slice(1), hint: i.hint, tone: '', btn: 'Ver lista', attrs: `data-act="pending-go" data-k="${i.k}"` }));
  return tasks.map((t, i) => ({ ...t, i })).sort((a, b) => OV_TONE[a.tone] - OV_TONE[b.tone] || a.i - b.i);
}
function ovTasksHTML(tasks) {
  const tip = t => esc(String(t.hint || '').replace(/<[^>]+>/g, ''));
  const [first, ...others] = tasks, tiles = others.slice(0, 3), rest = others.slice(3);
  const hero = t => `<button class="ov-hero ov-task ${t.tone ? 'tone-' + t.tone : ''}" ${t.attrs} title="${tip(t)}"><span class="ov-task-n">${t.n}</span><span class="ov-task-body"><small class="ov-eyebrow">Comece por aqui</small><b>${t.title}</b><small>${shortHint(t)}</small></span><span class="ov-task-go">${t.btn} ${icon('arrow')}</span></button>`;
  const tile = t => `<button class="ov-tile ${t.tone ? 'tone-' + t.tone : ''}" ${t.attrs} title="${tip(t)}"><b>${t.n}</b><span>${t.title}</span></button>`;
  const row = t => `<button class="ov-row ${t.tone ? 'tone-' + t.tone : ''}" ${t.attrs} title="${tip(t)}"><span class="ov-row-n">${t.n}</span><span>${t.title}</span>${icon('arrow')}</button>`;
  return `<div class="panel-head"><div><h2>O que fazer agora</h2></div></div>
    ${first ? `<div class="ov-focus">${hero(first)}${tiles.length ? `<div class="ov-tiles">${tiles.map(tile).join('')}</div>` : ''}${rest.length ? `<details class="ov-more"><summary>${icon('right')} Mais ${rest.length} pendência${rest.length === 1 ? '' : 's'}</summary><div class="ov-rows">${rest.map(row).join('')}</div></details>` : ''}</div>`
      : `<div class="ov-done">${icon('check')}<div><b>Tudo em dia</b><small>Quando aparecer algo para resolver, ele vem para cá.</small></div></div>`}`;
}
// Texto curto do destaque: só a parte que decide a ação (o resto fica na dica ao passar o mouse)
function shortHint(t) {
  const m = String(t.hint || '').match(/o mais antigo (?:há|em) [^·]+$/);
  return esc(m ? m[0].replace(/^o/, 'O') : String(t.hint || '').split(' · ')[0]);
}

// Coluna do lado: só os treinos de hoje (mesma altura do bloco de tarefas)
function ovTodayHTML() {
  const evs = calWeekEvents(TODAY), key = ymd(TODAY);
  const training = e => { const c = e.sub ? { name: trainingPersonName(e.sub) } : coachOf(e.t.coach); return `<button class="ov-ev ${e.cancelled ? 'off' : ''} ${NCLASS(e.t.n)}" data-act="cal-event" data-team="${e.t.id}" data-date="${key}"><b>${e.s.start}</b><span>${esc(e.t.name)}<small>${c ? esc(c.name.split(' ')[0]) + (e.sub ? ' (substituto)' : '') : 'sem técnico'}${e.cancelled ? ' · cancelado' : e.ex ? ' · ' + esc(e.ex) : ''}</small></span>${e.tests.length ? `<span class="tag st-info nodot">${e.tests.length} teste${e.tests.length > 1 ? 's' : ''}</span>` : ''}</button>`; };
  return `<section class="panel ov-today"><div class="panel-head"><div><h2>Hoje</h2><div class="sub">${fmtShort(TODAY)} · ${payPlural(evs.filter(e => !e.cancelled).length, 'treino', 'treinos')}</div></div><button class="btn sm ghost" data-act="ov-tab" data-v="agenda" data-scroll>Semana ${icon('arrow')}</button></div>
      <div class="ov-ev-list">${evs.map(training).join('') || '<p class="muted small" style="margin:0">Sem treinos hoje.</p>'}</div></section>`;
}

// Faixa de largura total: próximos testes (7 dias) e competições (30 dias), lado a lado em cartões do mesmo tamanho
function ovUpcomingHTML() {
  const mine = myTeamIds(), key = ymd(TODAY);
  const tests = canView('bookings') ? BOOKINGS.filter(b => mine.includes(b.teamId) && !b.archived && b.status !== 'Cancelado' && parseLocal(b.date) >= NOW && parseLocal(b.date) <= addDays(NOW, 7)).sort((a, b) => a.date.localeCompare(b.date)) : [];
  const comps = COMPETITIONS.filter(k => mine.includes(k.teamId) && k.date >= key && k.date <= ymd(addDays(TODAY, 30)) && k.status !== 'completed').sort((a, b) => `${a.date}${a.time || ''}`.localeCompare(`${b.date}${b.time || ''}`)).slice(0, 3);
  if (!tests.length && !comps.length) return '';
  // Bloco de data em forma de folha de calendário: dia da semana, número do dia e mês; hoje e amanhã em destaque
  const MON3 = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const dateTile = d => { const dd = Math.round((startOfDay(d) - TODAY) / 864e5), rel = dd === 0 ? 'Hoje' : dd === 1 ? 'Amanhã' : DOW[d.getDay()];
    return `<span class="ov-date ${dd === 0 ? 'is-today' : dd === 1 ? 'is-soon' : ''}" aria-label="${fmtDate(d)}"><small>${esc(rel)}</small><b>${d.getDate()}</b><em>${MON3[d.getMonth()]}</em></span>`; };
  const card = ({ cls, act, id, d, time, title, kind, team, tag = '' }) => `<button class="ov-up ${cls}" data-act="${act}" data-id="${id}">${dateTile(d)}<span class="ov-up-body"><b>${title}</b><small>${time ? `<span class="ov-time">${icon('clock')}${time}</span>` : ''}<span class="ov-kind">${kind}</span>${team ? ' · ' + team : ''}</small></span>${tag}</button>`;
  const items = [
    ...tests.slice(0, 6).map(b => card({ cls: '', act: 'booking-open', id: b.id, d: parseLocal(b.date), time: b.date.slice(11, 16), title: esc(bookingName(b)), kind: 'Teste', team: esc(teamOf(b.teamId)?.name || ''), tag: b.status === 'Pendente' ? stTag(b.status) : '' })),
    ...comps.map(k => card({ cls: 'is-comp', act: 'comp-open', id: esc(k.id), d: parseYmd(k.date), time: k.time || '', title: esc(k.name) + (k.opponent ? ` x ${esc(k.opponent)}` : ''), kind: 'Competição', team: esc(teamOf(k.teamId)?.name || '') }))
  ];
  const sub = [tests.length ? payPlural(tests.length, 'teste', 'testes') + ' em 7 dias' : '', comps.length ? payPlural(comps.length, 'competição', 'competições') + ' em 30 dias' : ''].filter(Boolean).join(' · ');
  return `<section class="panel ov-upcoming"><div class="panel-head"><div><h2>Em breve</h2><div class="sub">${sub}</div></div>${canView('bookings') ? `<button class="btn sm ghost" data-page="bookings">Agendamentos ${icon('arrow')}</button>` : ''}</div>
    <div class="ov-up-grid">${items.join('')}</div></section>`;
}

function ovGreeting(tasks) {
  const h = new Date().getHours(), first = String(me()?.name || '').replace(/^Prévia · /, '').split(' ')[0];
  const tests48 = canView('bookings') ? BOOKINGS.filter(b => myTeamIds().includes(b.teamId) && !b.archived && b.status !== 'Cancelado' && parseLocal(b.date) >= NOW && parseLocal(b.date) - NOW <= 48 * 36e5).length : 0;
  return `${h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'}${first ? ', ' + esc(first) : ''}. ${tasks.length ? payPlural(tasks.length, 'pendência', 'pendências') : 'Tudo em dia'}${tests48 ? ` · ${payPlural(tests48, 'teste', 'testes')} em 48 h` : ''}.`;
}
