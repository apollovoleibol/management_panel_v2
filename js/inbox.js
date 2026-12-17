/* Central de avisos: fonte única do que exige ação (urgente), do que está pendente e das tendências.
 *
 * O sino da barra superior e o bloco "O que fazer agora" da Visão geral leem a MESMA lista (inboxCollect),
 * então os dois nunca discordam. Cada fonte é um "provider" registrado aqui; ele devolve itens no formato:
 *   { key, tone: 'bad'|'warn'|'', n, title, hint, btn, attrs,      // mesmos campos que a Visão geral já usava
 *     level?, owner?, home?, rows?, rowsTotal?, actions? }          // extras da central
 *   - level: 'urgente' (tone bad) | 'pendencia' (warn ou vazio) | 'tendencia' (só leitura)
 *   - home:  false tira o item do "O que fazer agora" (avisos de mensalidade e tendências ficam só no sino)
 *   - rows:  linhas do item (um atleta, um treino, um teste), cada uma com as próprias ações
 *   - ação:  { label, run?: async fn, attrs?: 'data-act="…"', href?, confirm?: {title,text,ok,danger}, danger? }
 * Urgente nunca pode ser adiado. Pendência adiada volta sozinha se o número crescer ou o prazo acabar.
 * Nada aqui grava em public.notifications (o gatilho dela dispara push externo): a central é interna. */
'use strict';

const INBOX_LEVELS = { urgente: { label: 'Urgente', order: 0 }, pendencia: { label: 'Pendências', order: 1 }, tendencia: { label: 'Tendências', order: 2 } };
const INBOX_TONE_LEVEL = { bad: 'urgente', warn: 'pendencia', '': 'pendencia' };
const INBOX_TONE_ORDER = { bad: 0, warn: 1, '': 2, ok: 3 };
const INBOX_PROVIDERS = [];
const INBOX_ROWS_SHOWN = 5;
const inboxMissing = err => /Could not find the function|does not exist|PGRST202/i.test(String(err?.message || err || ''));
const inboxCount = item => (Number.isFinite(item?.n) ? item.n : 1);

function inboxRegister(id, collect) { INBOX_PROVIDERS.push({ id, collect }); }

// Lista completa, já normalizada e ordenada (urgente → pendência → tendência; dentro, pelo tom e pela ordem de registro)
function inboxCollect({ trends = false } = {}) {
  const out = [];
  INBOX_PROVIDERS.forEach(p => {
    let list = [];
    try { list = p.collect({ trends }) || []; } catch (e) { console.warn(`Central de avisos: fonte "${p.id}" falhou`, e); }
    list.forEach(raw => {
      const tone = raw.tone || '';
      const level = raw.level || INBOX_TONE_LEVEL[tone] || 'pendencia';
      if (level === 'tendencia' && !trends) return;
      out.push({ ...raw, key: `${p.id}:${raw.key}`, source: p.id, tone, level, home: raw.home !== false,
        snoozable: level === 'pendencia', rows: raw.rows || [], actions: raw.actions || [], idx: out.length });
    });
  });
  return out.sort((a, b) => INBOX_LEVELS[a.level].order - INBOX_LEVELS[b.level].order || INBOX_TONE_ORDER[a.tone] - INBOX_TONE_ORDER[b.tone] || a.idx - b.idx);
}

// Visão geral: as mesmas tarefas de antes, agora vindas da central
function inboxTasks() {
  return inboxCollect().filter(i => i.home && i.btn && i.attrs)
    .map(i => ({ n: i.n, title: i.title, hint: i.hint, tone: i.tone, btn: i.btn, attrs: i.attrs }));
}

/* ─── Adiar pendências (por pessoa) ─── */
// Servidor (migração 083) quando existir; sem ela, guarda neste navegador. Mesma regra nos dois: some até o prazo,
// mas volta na hora se o número de casos passar do que existia quando foi adiada.
const INBOX_STATE = { map: new Map(), user: null, mode: '', loading: null };
const inboxLocalKey = () => `apollo-inbox-state:${APOLLO_AUTH.user?.id || 'anon'}`;
function inboxLocalRead() {
  try { return JSON.parse(localStorage.getItem(inboxLocalKey()) || '[]'); } catch { return []; }
}
function inboxLocalWrite() {
  try { localStorage.setItem(inboxLocalKey(), JSON.stringify([...INBOX_STATE.map].map(([key, v]) => ({ key, n: v.n, until: new Date(v.until).toISOString() })))); } catch { /* sem armazenamento */ }
}
function inboxStateApply(rows) {
  INBOX_STATE.map = new Map((Array.isArray(rows) ? rows : []).filter(r => r?.key && r.until && new Date(r.until) > new Date())
    .map(r => [r.key, { n: Number(r.n) || 0, until: new Date(r.until).getTime() }]));
}
function inboxStateLoad() {
  const user = APOLLO_AUTH.user?.id || null;
  if (!user) return Promise.resolve();
  if (INBOX_STATE.user === user && INBOX_STATE.loading) return INBOX_STATE.loading;
  INBOX_STATE.user = user; INBOX_STATE.map = new Map();
  INBOX_STATE.loading = (async () => {
    try {
      const { data, error } = await financeDbClient().rpc('staff_inbox_state_list');
      if (error) throw error;
      INBOX_STATE.mode = 'server'; inboxStateApply(data);
    } catch (e) {
      INBOX_STATE.mode = 'local'; inboxStateApply(inboxLocalRead());
    }
    if (typeof inboxRefresh === 'function') inboxRefresh();
  })();
  return INBOX_STATE.loading;
}
function inboxSnoozed(item) {
  if (!item.snoozable) return false;
  const s = INBOX_STATE.map.get(item.key);
  return !!s && s.until > Date.now() && inboxCount(item) <= s.n;
}
// Separa o que aparece agora do que está adiado
function inboxSplit(items) {
  const active = [], snoozed = [];
  items.forEach(i => (inboxSnoozed(i) ? snoozed : active).push(i));
  return { active, snoozed };
}
async function inboxSnooze(item, days) {
  if (!item?.snoozable) return;
  const until = Date.now() + days * 864e5;
  INBOX_STATE.map.set(item.key, { n: inboxCount(item), until });
  if (INBOX_STATE.mode === 'server') {
    const { error } = await financeDbClient().rpc('staff_inbox_state_set', { p_key: item.key, p_n: inboxCount(item), p_until: new Date(until).toISOString() });
    if (error) { INBOX_STATE.map.delete(item.key); throw error; }
  } else inboxLocalWrite();
}
async function inboxUnsnooze(key) {
  const prev = INBOX_STATE.map.get(key);
  INBOX_STATE.map.delete(key);
  if (INBOX_STATE.mode === 'server') {
    const { error } = await financeDbClient().rpc('staff_inbox_state_clear', { p_key: key });
    if (error) { if (prev) INBOX_STATE.map.set(key, prev); throw error; }
  } else inboxLocalWrite();
}

// Contagem do sino: quantos itens urgentes e quantas pendências (já sem as adiadas)
function inboxSummary(items) {
  const { active, snoozed } = inboxSplit(items), counted = active.filter(i => !i.silent);  // silent: aviso sobre a própria central (não conta no sino)
  return { urgente: counted.filter(i => i.level === 'urgente').length, pendencia: counted.filter(i => i.level === 'pendencia').length,
    tendencia: active.filter(i => i.level === 'tendencia').length, adiadas: snoozed.length };
}

/* ─── Tendências: leitura pura, testável ─── */
// series: valores por semana, da mais antiga para a mais recente (null = sem dado). Compara a última semana com a média das 4 anteriores.
function inboxTrendRead({ series, goodWhen = 'up', abs = 1, rel = 0 }) {
  const cur = series[series.length - 1];
  const base = series.slice(-5, -1).filter(v => Number.isFinite(v));
  if (!Number.isFinite(cur) || base.length < 3) return null;
  const baseline = base.reduce((s, v) => s + v, 0) / base.length, delta = cur - baseline;
  const big = Math.abs(delta) >= abs && (baseline === 0 || Math.abs(delta) / Math.abs(baseline) >= rel);
  const dir = !big ? 'flat' : delta > 0 ? 'up' : 'down';
  const verdict = dir === 'flat' ? 'flat' : dir === goodWhen ? 'good' : 'bad';
  return { current: cur, baseline, delta, dir, verdict };
}
function inboxSparkline(series, label) {
  const pts = series.map((v, i) => (Number.isFinite(v) ? [i, v] : null)).filter(Boolean);
  if (pts.length < 2) return '';
  const lo = Math.min(...pts.map(p => p[1])), hi = Math.max(...pts.map(p => p[1])), span = hi - lo || 1, W = 120, H = 30, step = W / (series.length - 1);
  const xy = ([i, v]) => `${(i * step).toFixed(1)},${(H - 3 - ((v - lo) / span) * (H - 6)).toFixed(1)}`, last = pts[pts.length - 1];
  const [lx, ly] = xy(last).split(',');
  // Linha com uma área suave por baixo; o último ponto ganha um halo (é o valor da semana que acabou)
  const line = pts.map(xy).join(' '), area = `M${xy(pts[0])} L${line.split(' ').join(' L')} L${xy(last).split(',')[0]},${H} L${xy(pts[0]).split(',')[0]},${H} Z`;
  return `<svg class="inbox-spark" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}"><path d="${area}" fill="currentColor" opacity=".1"/><polyline points="${line}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${lx}" cy="${ly}" r="5" fill="currentColor" opacity=".18"/><circle cx="${lx}" cy="${ly}" r="2.6" fill="currentColor"/></svg>`;
}
// Oito semanas fechadas, da mais antiga para a mais recente; a última termina hoje (hoje fica de fora)
function inboxWeeks(count = 8, end = TODAY) {
  return Array.from({ length: count }, (_, k) => ({ from: addDays(end, -7 * (count - k)), to: addDays(end, -7 * (count - k - 1)) }));
}
const inboxIn = (date, w) => !!date && date >= ymd(w.from) && date < ymd(w.to);
const inboxSigned = (n, unit) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}${unit}`;

function inboxTrendItem({ key, title, series, goodWhen, abs, rel, fmt, unit, hint, btn, attrs }) {
  const t = inboxTrendRead({ series, goodWhen, abs, rel });
  if (!t) return null;
  const d = unit ? Math.round(t.delta * 10) / 10 : Math.round(t.delta);
  const word = { good: 'melhorando', bad: 'piorando', flat: 'estável' }[t.verdict];
  return { key, level: 'tendencia', tone: t.verdict === 'bad' ? 'bad' : t.verdict === 'good' ? 'ok' : '', home: false, title, series, verdict: t.verdict, dir: t.dir, word,
    value: fmt(t.current), delta: t.verdict === 'flat' ? 'sem mudança relevante' : `${inboxSigned(d, unit)} vs. média das 4 semanas anteriores (${fmt(t.baseline)})`,
    hint, btn, attrs };
}
function inboxTrends() {
  const out = [], mine = myTeamIds(), weeks = inboxWeeks(), plural = (n, a, b) => (Math.round(n) === 1 ? a : b);
  if (canView('overview')) {
    const att = weeks.map(w => {
      let p = 0, t = 0;
      SESSIONS.forEach(s => { if (s.recorded && mine.includes(s.teamId) && inboxIn(s.date, w)) Object.values(s.att || {}).forEach(v => { t++; if (v === 'present') p++; }); });
      return t ? Math.round(p / t * 100) : null;
    });
    out.push(inboxTrendItem({ key: 'attendance', title: 'Presença nos treinos', series: att, goodWhen: 'up', abs: 5, fmt: v => `${Math.round(v)}%`, unit: ' pts',
      hint: 'Presentes sobre todas as marcações das chamadas registradas na semana.' }));
    const cancels = weeks.map(w => TEAMS.filter(t => t.active && mine.includes(t.id)).reduce((n, t) => n + Object.keys(t.cancelInfo || {}).filter(d => inboxIn(d, w)).length, 0));
    out.push(inboxTrendItem({ key: 'cancellations', title: 'Treinos cancelados', series: cancels, goodWhen: 'down', abs: 2, rel: .3,
      fmt: v => `${Math.round(v)} ${plural(v, 'treino', 'treinos')}`, unit: '', hint: 'Treinos sinalizados como não realizados por semana.',
      btn: 'Reposições', attrs: 'data-act="ov-makeups"' }));
  }
  if (typeof dropoutVisible === 'function' && dropoutVisible(me()?.role, canView('overview'))) {
    const risk = weeks.map((w, i) => calculateDropoutRisk(ATHLETES, SESSIONS, i === weeks.length - 1 ? new Date() : w.to, mine).length);
    out.push(inboxTrendItem({ key: 'dropout', title: 'Atletas em risco de evasão', series: risk, goodWhen: 'down', abs: 2, rel: .2,
      fmt: v => `${Math.round(v)} ${plural(v, 'atleta', 'atletas')}`, unit: '', hint: 'Com 2 ou mais faltas seguidas nos últimos 60 dias (lista de hoje aplicada às semanas anteriores).',
      btn: 'Ver atletas', attrs: 'data-act="ov-risk"' }));
  }
  if (canView('bookings')) {
    const made = weeks.map(w => BOOKINGS.filter(b => mine.includes(b.teamId) && inboxIn(b.createdAt, w)).length);
    out.push(inboxTrendItem({ key: 'tests', title: 'Novos agendamentos de teste', series: made, goodWhen: 'up', abs: 3, rel: .25,
      fmt: v => `${Math.round(v)} ${plural(v, 'agendamento', 'agendamentos')}`, unit: '', hint: 'Agendamentos criados por semana.', btn: 'Agendamentos', attrs: 'data-page="bookings"' }));
  }
  if (inboxReenrollRoles() && RE.rows && !RE.error) {
    const done = RE.rows.filter(r => r.status === 'concluida'), per = weeks.map(w => done.filter(r => inboxIn(String(r.completed_at || '').slice(0, 10), w)).length);
    out.push(inboxTrendItem({ key: 'reenroll', title: 'Rematrículas concluídas por semana', series: per, goodWhen: 'up', abs: 5, rel: .3,
      fmt: v => `${Math.round(v)} ${plural(v, 'conclusão', 'conclusões')}`, unit: '', hint: `${done.length} de ${RE.rows.length} atletas já concluíram a rematrícula 2027 (${RE.rows.length ? Math.round(done.length / RE.rows.length * 100) : 0}%).`,
      btn: 'Rematrículas', attrs: 'data-page="rematricula"' }));
  }
  if (seesHealth()) {
    if (!INBOX_FIN.rows && !INBOX_FIN.missing) inboxFinLoad();
    if (INBOX_FIN.rows?.length) {
      const f = inboxFinSeries(INBOX_FIN.rows), est = f.estimated ? ' Semanas antes da ativação da foto diária são estimadas.' : '';
      out.push(inboxTrendItem({ key: 'overdue-money', title: 'Mensalidades em atraso (valor)', series: f.overdue, goodWhen: 'down', abs: 30000, rel: .1, fmt: v => money(v), unit: '',
        hint: `${f.today ? `Hoje: ${f.today.overdue_count} cobrança(s) de ${f.today.overdue_athletes} atleta(s) vencidas.` : ''}${est}`.trim(), btn: 'Mensalidades', attrs: 'data-page="billing"' }));
      out.push(inboxTrendItem({ key: 'received', title: 'Recebido por semana', series: f.received, goodWhen: 'up', abs: 50000, rel: .15, fmt: v => money(v), unit: '',
        hint: `Mensalidades e pacotes pagos no Asaas.${est}`, btn: 'Mensalidades', attrs: 'data-page="billing"' }));
    }
  }
  return out.filter(Boolean);
}

/* ─── Tendência financeira (migração 087): fotos diárias do atraso, só administração e financeiro ─── */
const INBOX_FIN = { rows: null, at: 0, loading: null, missing: false, user: null };
function inboxFinLoad(force = false) {
  if (!seesHealth() || typeof financeDbClient !== 'function') return Promise.resolve();
  const user = APOLLO_AUTH.user?.id;
  if (INBOX_FIN.user !== user) Object.assign(INBOX_FIN, { rows: null, at: 0, missing: false, user });
  if (INBOX_FIN.loading) return INBOX_FIN.loading;
  if (!force && INBOX_FIN.at && Date.now() - INBOX_FIN.at < 600000) return Promise.resolve();
  INBOX_FIN.loading = Promise.resolve().then(() => financeDbClient().rpc('billing_trend', { p_days: 70 }))
    .then(({ data, error }) => { if (error) { INBOX_FIN.missing = inboxMissing(error); INBOX_FIN.rows = null; } else INBOX_FIN.rows = Array.isArray(data) ? data : []; },
      () => { INBOX_FIN.rows = null; })
    .finally(() => { INBOX_FIN.loading = null; INBOX_FIN.at = Date.now(); if (typeof inboxSchedule === 'function') inboxSchedule(); });
  return INBOX_FIN.loading;
}
// Oito pontos semanais terminando hoje: valor em atraso na foto mais recente até o dia e total recebido na semana
function inboxFinSeries(rows, end = TODAY) {
  const days = rows.map(r => ({ ...r, day: String(r.day).slice(0, 10) })).sort((a, b) => a.day.localeCompare(b.day));
  const points = Array.from({ length: 8 }, (_, k) => addDays(end, -7 * (7 - k)));
  const overdue = points.map(p => { const last = days.filter(r => r.day <= ymd(p)).pop(); return last && last.day >= ymd(addDays(p, -3)) ? Number(last.overdue_cents) : null; });
  const received = points.map(p => { const from = ymd(addDays(p, -7)), to = ymd(p), part = days.filter(r => r.day > from && r.day <= to);
    return part.length >= 5 ? part.reduce((n, r) => n + Number(r.received_cents), 0) : null; });
  return { overdue, received, today: days.filter(r => r.day <= ymd(end)).pop(), estimated: days.some(r => r.estimated && r.day >= ymd(addDays(end, -56))) };
}

/* ─── Fontes ─── */
const INBOX_HEALTH_NAMES = { payer_changed: 'Pagador trocado', customer_sync_failed: 'Cadastro do pagador não atualizou no Asaas' };
const inboxDay = iso => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const inboxRowsCap = (list, mapper, cap = 12) => list.slice(0, cap).map(mapper);

// Mensalidades vencidas dos atletas do técnico (avisos internos; nunca dispara mensagem externa)
inboxRegister('billing', () => {
  if (typeof billingNoticesEligible !== 'function' || !billingNoticesEligible() || BILLING_NOTICES.user !== APOLLO_AUTH.user.id) return [];
  if (BILLING_NOTICES.error) return [{ key: 'error', tone: 'warn', n: 1, title: 'Avisos de mensalidades indisponíveis', hint: `${BILLING_NOTICES.error} Os avisos não puderam ser confirmados.`, home: false, silent: true }];
  const open = BILLING_NOTICES.rows.filter(r => !r.resolved_at);
  const row = r => ({ label: r.athlete_name || 'Atleta', detail: `${r.team_name || 'Sem equipe'} · ${Number(r.overdue_count) || 0} cobrança(s) vencida(s)${r.earliest_due ? ` desde ${inboxDay(r.earliest_due)}` : ''}`,
    note: r.read_at ? 'Aviso lido' : '', actions: r.read_at ? [] : [{ label: 'Marcar como lido', run: () => billingNoticeRead(r.id) }] });
  const group = (key, tone, title, hint, list) => list.length ? [{ key, tone, n: list.length, title, hint, home: false, rows: inboxRowsCap(list, row), rowsTotal: list.length }] : [];
  const real = open.filter(r => !r.simulation);
  return [
    ...group('blocked', 'bad', 'Presença restrita por mensalidade', 'A presença está restrita até a regularização da mensalidade · Técnicos e administração', real.filter(r => r.blocked)),
    ...group('overdue', 'warn', 'Mensalidades vencidas', 'Há cobrança vencida. A restrição de presença está desativada · Técnicos e administração', real.filter(r => !r.blocked)),
    ...group('sandbox', '', 'Avisos de teste (sandbox)', 'Simulação: não restringe a participação nos treinos', open.filter(r => r.simulation))
  ];
});

// Saúde do sistema (migração 076): só administração e financeiro
inboxRegister('health', () => {
  if (!seesHealth()) return [];
  ovHealthLoad();
  const h = S.ov.health, out = [], probs = healthProblems(h);
  if (probs.length) out.push({ key: 'system', n: probs.length, title: 'Saúde do sistema', hint: probs.join(' · '), tone: 'bad', btn: 'Ver', attrs: 'data-act="ov-health"', owner: 'Administração',
    rows: probs.map(p => ({ label: p, detail: '', actions: [] })), rowsTotal: probs.length });
  healthExceptions(h).forEach(e => out.push({ key: e.key, n: e.count, title: e.title, hint: `${e.hint} · ${e.owner}`, tone: e.severity === 'bad' ? 'bad' : 'warn',
    btn: 'Ver lista', attrs: /^asaas_recon/.test(e.key) ? 'data-act="ar-open"' : `data-act="ov-health" data-k="${esc(e.key)}"`, owner: e.owner,
    rows: inboxRowsCap(e.items || [], i => ({ label: INBOX_HEALTH_NAMES[i.name] || i.name || '', detail: i.detail || '', since: i.since,
      actions: e.key === 'ops_events' && i.id ? [{ label: 'Resolvido', run: () => inboxOpsResolve(i.id) }] : [] })), rowsTotal: e.count }));
  return out;
});

// Correções de cadastro pedidas na Área do Atleta: a conferência (com os avisos de pagador e acesso) continua na tela própria
inboxRegister('profile-review', () => {
  if (typeof profileReviewTasks !== 'function') return [];
  return profileReviewTasks().map(t => ({ key: 'pending', ...t, owner: 'Atendimento',
    rows: inboxRowsCap(PR.data?.pending || [], c => ({ label: displayName(c.name), detail: `${c.team || 'Sem equipe'} · ${Object.keys(c.changes || {}).map(prLabel).join(', ')} · pedido em ${inboxDay(c.at)}`,
      actions: [{ label: 'Conferir', attrs: 'data-act="pr-open"' }] })), rowsTotal: t.n }));
});

// Jornada do lead (atendimento e administração)
inboxRegister('leads', () => {
  if (!showsLeadCards()) return [];
  const mine = myTeamIds(), out = [], wa = b => ({ label: 'WhatsApp', run: async () => waMessage(b.id), keepOpen: true }), open = b => ({ label: 'Abrir', attrs: `data-act="booking-open" data-id="${esc(b.id)}"` });
  const result = (b, st, label) => ({ label, run: () => inboxBookingStatus(b.id, st) });
  const kinds = [
    ['stale', 'Registrar resultado de testes', 'Compareceu, faltou, aprovado ou reprovado', b => b.date, 'Registrar', d => (d >= 3 ? 'bad' : 'warn'),
      b => (canEdit('bookings') ? [result(b, 'Em avaliação', 'Compareceu'), result(b, 'Ausente', 'Faltou')] : [open(b)])],
    ['guardian', 'Completar dados do responsável', 'Menores agendados sem o WhatsApp do responsável legal', b => b.createdAt || b.date, 'Completar', () => 'warn', b => [open(b)]],
    ['approved', 'Aprovados sem cadastro', 'Enviar o link do cadastro e acompanhar', b => b.approvedAt || b.date, 'Ver lista', d => (d >= 14 ? 'warn' : ''), b => [wa(b), open(b)]],
    ...(tecnofitAtivo() ? [['registered', 'Inserir no Tecnofit', 'Cadastro concluído, falta a inserção manual', b => b.approvedAt || b.date, 'Ver lista', d => (d >= 7 ? 'warn' : ''), b => [open(b)]]] : [])
  ];
  kinds.forEach(([k, title, hint, since, btn, tone, actions]) => {
    const list = BOOKINGS.filter(b => mine.includes(b.teamId) && BOOKING_FILTERS[k][1](b)).sort((a, b) => String(since(a)).localeCompare(String(since(b))));
    const oldest = list.reduce((m, b) => Math.max(m, ovDaysSince(since(b)) ?? 0), 0);
    out.push({ key: k, n: list.length, title, hint: `${hint}${oldest ? ` · o mais antigo há ${oldest} dia${oldest === 1 ? '' : 's'}` : ''}`, tone: tone(oldest), btn, attrs: `data-act="pending-go" data-k="${k}"`, owner: 'Atendimento',
      rows: inboxRowsCap(list, b => ({ label: bookingName(b), detail: `${teamOf(b.teamId)?.name || 'Sem equipe'} · ${fmtDT(b.date)}`, actions: actions(b) })), rowsTotal: list.length });
  });
  return out.filter(i => i.n);
});

inboxRegister('dropout', () => {
  if (!dropoutVisible(me()?.role, canView('overview'))) return [];
  const rows = calculateDropoutRisk(ATHLETES, SESSIONS, new Date(), myTeamIds()), risk = rows.filter(a => a.streak <= 5).length;
  if (!rows.length) return [];
  return [{ key: 'risk', n: rows.length, title: 'Atletas em risco de evasão', hint: `${risk} com 2 a 5 faltas seguidas${rows.length - risk ? ` · ${rows.length - risk} para conferir (6 ou mais)` : ''}`,
    tone: risk ? 'bad' : 'warn', btn: S.ov.riskOpen ? 'Fechar lista' : 'Ver atletas', attrs: 'data-act="ov-risk"', owner: 'Atendimento',
    rows: inboxRowsCap(rows, a => { const url = dropoutContactUrl(a);
      return { label: displayName(a.name), detail: `${teamOf(a.teamId)?.name || 'Sem equipe'} · ${a.streak} faltas seguidas · última chamada ${fmtShort(new Date(a.last))}`,
        actions: url ? [{ label: 'Conversar', href: url }] : [], note: url ? '' : 'Sem telefone' }; }), rowsTotal: rows.length }];
});

inboxRegister('payroll', () => {
  if (!canView('payments') || typeof payCoach !== 'function') return [];
  const prev = new Date(TODAY.getFullYear(), TODAY.getMonth() - 1, 1), open = payPeople().map(c => payCoach(c.id, monthKey(prev))).filter(r => r.state === 'review' || r.state === 'ready');
  const toReview = open.reduce((n, r) => n + r.pending.length, 0);
  if (!open.length) return [];
  return [{ key: 'close', n: open.length, title: `Fechar a folha de ${MONTHS[prev.getMonth()]}`, hint: `${toReview ? `${toReview} lançamento${toReview === 1 ? '' : 's'} para revisar · ` : ''}${money(open.reduce((n, r) => n + r.total, 0))} a pagar`,
    tone: TODAY.getDate() > 10 ? 'bad' : 'warn', btn: 'Abrir folha', attrs: 'data-page="payments"', owner: 'Financeiro' }];
});

inboxRegister('tecnofit', () => {
  if (!(seesFinance() && tecnofitAtivo()) || (typeof finAsaasLens === 'function' && finAsaasLens())) return [];
  const age = finImportAgeDays();
  if (!(age === null || age > 10)) return [];
  return [{ key: 'import', n: icon('upload'), title: 'Importar relatórios do Tecnofit', hint: age === null ? 'Nenhum relatório importado ainda' : `Última importação há ${age} dias: o Financeiro está desatualizado`,
    tone: age === null || age > 35 ? 'bad' : 'warn', btn: 'Importar', attrs: 'data-act="ov-finance" data-tab="imports"', owner: 'Financeiro' }];
});

inboxRegister('makeups', () => {
  if (!canView('overview') || typeof pendingMakeups !== 'function') return [];
  const mk = pendingMakeups(), old = mk.filter(m => parseYmd(m.date) < addDays(TODAY, -7)).length;
  if (!mk.length) return [];
  const waive = canWaiveMakeup();
  return [{ key: 'pending', n: mk.length, title: 'Reposições pendentes', hint: `Treinos cancelados em cima da hora ainda sem reposição${mk[0] ? ` · o mais antigo em ${trDM(mk[0].date)}` : ''}`,
    tone: old ? 'bad' : 'warn', btn: 'Ver lista', attrs: 'data-act="ov-makeups"', owner: 'Coordenação',
    rows: inboxRowsCap(mk, m => ({ label: m.team.name, detail: `Treino de ${trDM(m.date)} · ${TRAINING_REASONS[m.reason] || 'Outro'}${m.late ? ' · em cima da hora' : ''} · faltam ${m.missing} min · ${coachOf(m.team.coach)?.name || 'sem técnico'}`,
      actions: waive ? [{ label: 'Dispensar', run: () => inboxWaiveMakeup(m), confirm: { title: 'Dispensar a reposição?', text: `${esc(m.team.name)} · treino de ${trDM(m.date)}. O treino continua cancelado e deixa de aparecer como pendente.`, ok: 'Dispensar' } }] : [] })), rowsTotal: mk.length }];
});

// Rematrículas 2027 (equipe que acompanha a página): lembretes, taxa, pendência de 2026 e desistências
const inboxReenrollRoles = () => typeof reRole === 'function' && ['admin', 'finance', 'coordination', 'attendance'].includes(reRole());
inboxRegister('reenroll', () => {
  if (typeof reenrollLoad !== 'function' || !inboxReenrollRoles()) return [];
  if (RE.error) return [];
  if (!RE.rows) { reenrollLoad(); return []; }
  const rows = RE.rows, nav = 'data-page="rematricula"', open = r => ({ label: 'Abrir', attrs: `data-act="re-open" data-id="${esc(r.id)}"` }), out = [];
  const who = r => displayName(r.name);
  if (reCanFee()) {
    const fee = rows.filter(r => r.status === 'concluida' && r.fee_status === 'enviado');
    if (fee.length) out.push({ key: 'fee', n: fee.length, title: 'Comprovantes de taxa para validar', hint: 'Pix da taxa enviado e ainda não conferido · Financeiro', tone: 'warn', btn: 'Abrir', attrs: nav, owner: 'Financeiro',
      rows: inboxRowsCap(fee, r => ({ label: who(r), detail: `${reTeamName(r.team_2027_id || r.team_id)} · enviado em ${inboxDay(r.fee_at)}`, actions: [open(r)] })), rowsTotal: fee.length });
    // Só vale com a consulta da taxa/pendência carregada (sem ela, todos pareceriam sem confirmação)
    const debt = RE.confOk ? rows.filter(r => r.status === 'concluida' && r.fee_status === 'aprovado' && !r.confirmed_at) : [];
    if (debt.length) out.push({ key: 'debt', n: debt.length, title: 'Taxa paga, falta liberar a pendência de 2026', hint: 'A rematrícula só é confirmada depois de conferir os débitos de 2026 · Financeiro', tone: 'warn', btn: 'Abrir', attrs: nav, owner: 'Financeiro',
      rows: inboxRowsCap(debt, r => ({ label: who(r), detail: `${reTeamName(r.team_2027_id || r.team_id)}${r.debt_status === 'bloqueada' ? ' · pendência registrada' : ''}`,
        actions: [{ label: 'Liberar', run: () => reDebtSet(r, 'clear'), keepOpen: true }, open(r)] })), rowsTotal: debt.length });
  }
  const gone = rows.filter(r => r.status === 'declinada' && r.delete_requested);
  if (gone.length) out.push({ key: 'declined', n: gone.length, title: 'Pedidos de exclusão de dados', hint: 'Atletas que não vão continuar e pediram a exclusão do cadastro', tone: 'warn', btn: 'Abrir', attrs: nav, owner: 'Atendimento',
    rows: inboxRowsCap(gone, r => ({ label: who(r), detail: `${r.decline_reason || 'Sem motivo informado'} · ${inboxDay(r.declined_at)}`, actions: [open(r)] })), rowsTotal: gone.length });
  if (inboxReenrollRoles() && reCanContract()) {
    const queue = reQueue();
    if (queue.length) out.push({ key: 'remind', n: queue.length, title: 'Rematrículas para lembrar', hint: 'Contatos com rematrícula pendente sem lembrete nos últimos 3 dias', tone: '', btn: 'Abrir', attrs: nav, owner: 'Atendimento',
      rows: inboxRowsCap(queue, r => ({ label: displayName(r.contact_name || r.name), detail: `${who(r)} · ${r.status === 'em_andamento' ? reIdle(r.updated_at) : 'não iniciada'}`,
        actions: [{ label: 'WhatsApp', run: () => reWhatsApp(r), keepOpen: true }] })), rowsTotal: queue.length });
  }
  return out;
});

inboxRegister('pending', () => pendingItems().map(i => ({ key: i.k, n: i.n, title: i.label[0].toUpperCase() + i.label.slice(1), hint: i.hint, tone: '', btn: 'Ver lista', attrs: `data-act="pending-go" data-k="${i.k}"` })));

inboxRegister('trends', ctx => (ctx.trends ? inboxTrends() : []));

/* ─── Ações feitas dentro da central (cada uma devolve a promessa; a tela se redesenha depois) ─── */
async function inboxOpsResolve(id) {
  const { error } = await financeDbClient().rpc('ops_event_resolve', { p_id: Number(id) });
  if (error) throw error;
  await ovHealthLoad(true);
}
async function inboxWaiveMakeup(m) {
  if (!canWaiveMakeup()) throw new Error('Seu perfil não pode dispensar reposições.');
  const { error } = await financeDbClient().rpc('manager_waive_makeup', { p_team: m.team.id, p_date: m.date, p_waive: true });
  if (error) throw error;
  await liveReload();
}
async function inboxBookingStatus(id, st) {
  if (!canEdit('bookings')) throw new Error('Seu perfil não pode alterar agendamentos.');
  await liveWrite('tryouts', { status: BOOKING_DB_STATUS[st] }, id);
  await liveReload();
}
async function billingNoticeRead(id) {
  const { error } = await financeDbClient().rpc('billing_staff_notice_read', { p_notice_id: id });
  if (error) throw error;
  await billingNoticesLoad();
}
