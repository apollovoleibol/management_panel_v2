/* Mensalidades (v3) — o Huddle no lugar do Tecnofit.
   Abas: Visão geral (resumo + grade de 12 meses por atleta) · Cobranças (mês a mês, detalhe, WhatsApp com Pix) ·
   Configurações (vencimento, desconto de pontualidade, multa e juros, mensagens) · Planos (por equipe: frequência, dias e preço) ·
   Relatórios (mens-reports.js). Regras puras em mens-core.js; Asaas só pelo servidor (billing-asaas). */
'use strict';

const MENS = { loaded: false, loading: false, error: '', subs: [], pays: [], customers: new Map(), packages: [], debts: [], settings: null, offers: null, policy: null, warnings: [] };
const MENS_SETTINGS_DEFAULT = { due_day: 10,
  wa_overdue: MensCore.WA_OVERDUE, wa_overdue_link: MensCore.WA_OVERDUE_LINK, wa_reminder: MensCore.WA_REMINDER, wa_reminder_pix: MensCore.WA_REMINDER_PIX, auto_reenroll_billing: false };
const MV = { tab: 'overview', year: null, q: '', f: { status: '', month: '', plan: '', team: '', coach: '', nucleus: '', method: '' }, group: '', limit: LIST_STEP,
  c: { month: '', status: 'open', kind: '', q: '', sort: 'days' }, report: '' };
const MENS_TABS = [['overview', 'Visão geral', 'grid'], ['charges', 'Cobranças', 'money'], ['packages', 'Pacotes', 'archive'], ['settings', 'Configurações', 'settings'], ['plans', 'Planos', 'plan'], ['reports', 'Relatórios', 'chart']];
const MENS_ENV = BILL_SANDBOX ? 'sandbox' : 'production';
const MENS_PORTAL ='https://apollovoleibol.github.io/area-do-atleta/';
const MC = MensCore;
const mensToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const mensDate = d => d ? String(d).slice(0, 10).split('-').reverse().join('/') : '—';
// Data e hora do pagamento ("08/03/2027 às 14:32"); sem o instante registrado, só a data
const mensPaid = ch => { const t = MensCore.paidTime(ch); return ch?.paid_at ? `${mensDate(ch.paid_at)}${t ? ` às ${t}` : ''}` : '—'; };
const mensMonthLabel = key => { const n = MC.monthName(key); return n ? `${n[0].toUpperCase()}${n.slice(1)}/${String(key).slice(2, 4)}` : '—'; };
const mensSettings = () => ({ ...MENS_SETTINGS_DEFAULT, ...Object.fromEntries(Object.entries(MENS.settings || {}).filter(([k, v]) => k !== 'bonus' && v !== '' && v != null)) });

// Mesmos desenhos dos quadradinhos da Área do atleta (portal-billing.js → SVG)
const MENS_GLYPH = { check: 'M5 12.5l4.5 4.5L19 7.5', alert: 'M12 7v6 M12 16.8h.01', clock: 'M12 7v5l3 2 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z',
  box: 'M21 8 12 3 3 8v8l9 5 9-5z M3 8l9 5 9-5 M12 13v8', hourglass: 'M6 3h12 M6 21h12 M7 3v3a5 5 0 0 0 10 0V3 M7 21v-3a5 5 0 0 1 10 0v3',
  undo: 'M9 14 4 9l5-5 M4 9h10.5a5.5 5.5 0 0 1 0 11H11', ban: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z M4.9 4.9l14.2 14.2' };
const mensGlyph = name => MENS_GLYPH[name] ? `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${MENS_GLYPH[name]}"/></svg>` : '';

/* ─── Carga ─── */
async function mensLoad(force = false) {
  if (MENS.loading || (MENS.loaded && !force)) return;
  MENS.loading = true; MENS.error = ''; MENS.warnings = [];
  if (typeof billPackagesLoad === 'function') billPackagesLoad(force); // aba Pacotes: pedidos de saída e devoluções
  try {
    const db = financeDbClient();
    const soft = async (label, promise, fallback) => { try { const r = await promise; if (r.error) throw r.error; return r.data ?? fallback; } catch (e) { MENS.warnings.push(label); return fallback; } };
    // Só o ambiente em uso: as linhas de teste do sandbox ficam nas mesmas tabelas e inflariam os números
    const [s, p, c] = await Promise.all([
      db.from('billing_subscriptions').select('*').eq('env', MENS_ENV).order('created_at', { ascending: false }),
      // Inscrições na peneira (128) não são de atleta matriculado: ficam na página Peneira 2027 e no Financeiro
      db.from('billing_payments').select('*').eq('env', MENS_ENV).or('kind.is.null,kind.neq.peneira').order('due_date', { ascending: true }),
      db.from('billing_customers').select('id,name,cpf_cnpj,email,phone').eq('env', MENS_ENV)
    ]);
    if (s.error || p.error || c.error) throw (s.error || p.error || c.error);
    MENS.subs = s.data; MENS.pays = p.data; MENS.customers = new Map(c.data.map(x => [x.id, x]));
    Object.assign(BILL, { subs: MENS.subs, pays: MENS.pays, customers: MENS.customers, loaded: true }); // "Nova mensalidade" e mensagens (billing-page.js)
    const [pk, debts, settings] = await Promise.all([
      soft('pacotes', db.from('billing_packages').select('id,athlete_id,status,method,start_month,months,total_cents,paid_at,covered_months:billing_package_months(month,status)').eq('env', MENS_ENV), []),
      soft('débitos de 2026', db.rpc('billing_admin_debts'), []),
      soft('configurações', db.rpc('billing_settings_get'), null)
    ]);
    MENS.packages = pk; MENS.debts = debts; MENS.settings = settings;
    MENS.loaded = true; MENS.loadedAt = Date.now(); // invalida o modelo calculado (status mudam sem mudar a quantidade de linhas)
  } catch (e) { MENS.error = e.message || 'Não foi possível carregar as mensalidades.'; }
  MENS.loading = false;
  if (S.page === 'billing' || S.page === 'messaging') render();
}

/* ─── Modelo de cada atleta ativo ─── */
const mensCoachIds = t => !t ? [] : (typeof LIVE !== 'undefined' && LIVE.ready ? (LIVE.teamCoachIds.get(t.id) || []) : (t.coach ? [t.coach] : []));
const mensCoachName = id => (COACHES.find(c => c.id === id) || {}).name || '';
function mensMinor(a) {
  if (a?.birth) { const b = parseYmd(a.birth); return b > new Date(TODAY.getFullYear() - 18, TODAY.getMonth(), TODAY.getDate()); }
  return isMinorTeam(teamOf(a?.teamId)) || !!a?.parentName;
}
const MENS_METHOD = { pix: 'Pix mensal', card: 'Cartão recorrente', pixauto: 'Pix Automático', pkg: 'Pacote', choice: 'Escolha na Área do atleta', pending: 'Aguardando ativação', none: 'Sem mensalidade' };
function mensSubOf(athleteId) { return MENS.subs.find(s => s.athlete_id === athleteId && !['canceled', 'expired'].includes(s.status)); }
function mensMethodKey(sub, pkg) {
  if (pkg) return 'pkg';
  if (!sub) return 'none';
  if (['awaiting_choice', 'choosing'].includes(sub.status)) return 'choice';
  if (sub.automatic_mode === 'PIX_AUTOMATIC') return sub.status === 'active' ? 'pixauto' : 'pending';
  if (sub.method === 'CREDIT_CARD') return sub.status === 'active' ? 'card' : 'pending';
  return 'pix';
}
function mensPlanKey(a) { if (a.exempt) return 'isento'; return a.planId != null ? `id:${a.planId}` : a.plan ? `l:${a.plan}` : ''; }
function mensPlanName(a) { if (a.exempt) return 'Isento · ' + ({ administrativo: 'equipe administrativa', bolsista: 'bolsista' }[a.exemptReason] || 'técnico'); const p = PLANS.find(x => x.id === a.planId); return p ? `${p.days}x por semana · ${money(p.value)}` : String(a.plan || '').replace(/\s*-\s*(sem|com) taxa.*$/i, '').replace(' - ', ' · ') || 'Sem plano'; }

let MENS_MODEL = null, MENS_MODEL_KEY = '';
function mensModel() {
  const today = mensToday(), year = MV.year || SEASON.year;
  const key = `${today}|${year}|${MENS.pays.length}|${MENS.subs.length}|${MENS.debts.length}|${MENS.packages.length}|${ATHLETES.length}|${MENS.loadedAt || ''}`;
  if (MENS_MODEL && MENS_MODEL_KEY === key) return MENS_MODEL;
  const charges = MC.unifyCharges(MENS.pays, MENS.debts);
  const byAthlete = new Map();
  for (const ch of charges) { if (!byAthlete.has(ch.athlete_id)) byAthlete.set(ch.athlete_id, []); byAthlete.get(ch.athlete_id).push(ch); }
  const expected = {};
  const rows = ATHLETES.filter(a => a.active).map(a => {
    const t = teamOf(a.teamId), mine = byAthlete.get(a.id) || [], sub = mensSubOf(a.id);
    const pk = MC.packageMonths(MENS.packages, a.id), pkgLive = MENS.packages.find(p => p.athlete_id === a.id && ['awaiting_payment', 'active', 'exit_requested'].includes(p.status));
    // Matrícula = primeira mensalidade (proporcional) de quem entrou; avulsa com competência informada também conta no mês
    const monthRows = mine.filter(ch => ['mensalidade', 'debito', 'pacote', 'matricula'].includes(ch.kind) || (ch.kind === 'avulsa' && ch.reference_month));
    const states = MC.yearStates(monthRows, pk, year, today, a.since);
    // Previsto: mensalidade ativa sem cobrança gerada nos meses de hoje em diante (o Asaas gera uma de cada vez)
    if (sub && ['active', 'pending', 'awaiting_choice', 'choosing'].includes(sub.status)) {
      const base = sub.value_cents ?? sub.base_cents ?? 0;
      states.forEach(s => { if (s.key >= today.slice(0, 7) && ['soon', 'none'].includes(s.state) && !monthRows.some(ch => MC.monthKey(ch) === s.key)) { expected[s.key] = (expected[s.key] || 0) + base; s.expected = base; } });
    }
    const open = mine.filter(ch => MC.isOpen(ch)), late = open.filter(ch => MC.isOverdue(ch, today));
    const sumc = l => l.reduce((n, ch) => n + (Number(ch.value_cents) || 0), 0);
    const minor = mensMinor(a);
    const customer = sub && MENS.customers.get(sub.customer_id);
    return { a, t, sub, minor, payer: displayName(minor ? a.parentName : a.name) || a.name, phone: customer?.phone || (minor ? a.parentPhone || a.phone : a.phone),
      nucleus: t?.n || '', coaches: mensCoachIds(t), plan: mensPlanKey(a), method: mensMethodKey(sub, pkgLive), states, charges: mine,
      paidYear: sumc(mine.filter(ch => MC.isPaid(ch) && String(ch.paid_at || '').startsWith(String(year)))), openCents: sumc(open), lateCents: sumc(late),
      maxLate: Math.max(0, ...late.map(ch => MC.daysLate(ch, today))) };
  });
  MENS_MODEL = { today, year, charges, rows, expected }; MENS_MODEL_KEY = key;
  return MENS_MODEL;
}

/* ─── Filtros (compartilhados por Visão geral e Relatórios) ─── */
function mensRowState(r) {
  if (MV.f.month) return (r.states.find(s => s.key === MV.f.month) || {}).state || 'none';
  return r.lateCents ? 'late' : r.method === 'none' ? 'nosub' : r.openCents ? 'open' : 'ok';
}
function mensFiltered(rows) {
  const q = MV.q.trim().toLocaleLowerCase('pt-BR'), f = MV.f;
  return rows.filter(r => (!q || r.a.name.toLocaleLowerCase('pt-BR').includes(q) || String(r.a.parentName || '').toLocaleLowerCase('pt-BR').includes(q))
    && (!f.team || r.a.teamId === f.team) && (!f.nucleus || r.nucleus === f.nucleus) && (!f.coach || r.coaches.includes(f.coach))
    && (!f.plan || r.plan === f.plan) && (!f.method || r.method === f.method) && (!f.status || mensRowState(r) === f.status));
}
const MENS_STATUS_ALL = [['late', 'Com atraso'], ['open', 'Com cobrança em aberto'], ['ok', 'Em dia'], ['nosub', 'Sem mensalidade']];
const MENS_STATUS_MONTH = [['paid', 'Paga'], ['late', 'Atrasada'], ['open', 'Em aberto'], ['pkg', 'Pacote'], ['soon', 'Em breve'], ['none', 'Sem cobrança'], ['canceled', 'Cancelada'], ['refunded', 'Estornada']];
const MENS_GROUPS = [['', 'Sem agrupamento'], ['team', 'Equipe'], ['nucleus', 'Núcleo'], ['coach', 'Técnico'], ['plan', 'Plano'], ['method', 'Forma de pagamento'], ['status', 'Situação']];
function mensGroupKey(r, g) {
  if (g === 'team') return r.a.teamId; if (g === 'nucleus') return r.nucleus; if (g === 'coach') return r.coaches[0] || '';
  if (g === 'plan') return r.plan; if (g === 'method') return r.method; if (g === 'status') return mensRowState(r); return '';
}
function mensGroupLabel(g, key, list) {
  if (g === 'team') return teamOf(key)?.name; if (g === 'nucleus') return key ? nucleusLabel(nucleusOf(key)?.name) : '';
  if (g === 'coach') return mensCoachName(key) || 'Sem técnico'; if (g === 'plan') return list[0] ? mensPlanName(list[0].a) : '';
  if (g === 'method') return MENS_METHOD[key]; if (g === 'status') return (MV.f.month ? MENS_STATUS_MONTH : MENS_STATUS_ALL).find(x => x[0] === key)?.[1] || MC.TILE[key]?.[0];
  return '';
}
function mensOptions(list, value, all) { return `<option value="">${all}</option>${list.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(value) ? 'selected' : ''}>${esc(l)}</option>`).join('')}`; }
function mensFilterBar(rows, { group = true, collapsible = true } = {}) {
  const f = MV.f, y = MV.year || SEASON.year;
  const teams = [...new Map(rows.map(r => [r.a.teamId, teamOf(r.a.teamId)?.name || '—'])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
  const nuclei = [...new Set(rows.map(r => r.nucleus).filter(Boolean))].map(id => [id, nucleusLabel(nucleusOf(id)?.name)]);
  const coaches = [...new Set(rows.flatMap(r => r.coaches))].map(id => [id, mensCoachName(id)]).filter(x => x[1]).sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
  const plans = [...new Map(rows.filter(r => r.plan).map(r => [r.plan, mensPlanName(r.a)])).entries()].sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'));
  const methods = Object.entries(MENS_METHOD).filter(([k]) => rows.some(r => r.method === k));
  const months = MC.MONTHS.map((m, i) => [`${y}-${String(i + 1).padStart(2, '0')}`, `${m[0].toUpperCase()}${m.slice(1)}`]);
  const active = Object.values(f).filter(Boolean).length + (MV.q ? 1 : 0) + (MV.group ? 1 : 0);
  // Uma linha só: cada filtro é um seletor compacto cujo primeiro item diz o que ele filtra; o que está em uso fica destacado
  const sel = (id, all, list, value) => `<select class="select ms-sel ${value ? 'is-on' : ''}" data-ms-filter="${id}" aria-label="${esc(all)}">${mensOptions(list, value, all)}</select>`;
  // Sempre à vista só o que mais se usa (busca, mês e situação); o resto abre em "Mais filtros", que mostra quantos estão em uso
  const extraOn = ['team', 'plan', 'coach', 'nucleus', 'method'].filter(k => f[k]).length + (group && MV.group ? 1 : 0);
  const showExtra = !collapsible || MV.moreFilters;
  const more = collapsible ? `<button class="ms-more-f ${MV.moreFilters ? 'on' : ''}" data-act="ms-more-filters" aria-expanded="${MV.moreFilters ? 'true' : 'false'}">${icon('filter')} ${MV.moreFilters ? 'Menos filtros' : 'Mais filtros'}${extraOn ? ` <span class="mr-badge">${extraOn}</span>` : ''}</button>` : '';
  return `<div class="ms-filters" role="group" aria-label="Filtros">
    <div class="search ms-search">${icon('search')}<input class="input" id="msQ" type="search" placeholder="Buscar atleta ou responsável" value="${esc(MV.q)}" aria-label="Buscar atleta ou responsável"></div>
    ${sel('month', 'Ano inteiro', months, f.month)}
    ${sel('status', f.month ? 'Qualquer situação no mês' : 'Qualquer situação', f.month ? MENS_STATUS_MONTH : MENS_STATUS_ALL, f.status)}
    ${more}${showExtra ? `
    ${sel('team', 'Todas as equipes', teams, f.team)}
    ${sel('plan', 'Todos os planos', plans, f.plan)}
    ${sel('coach', 'Todos os técnicos', coaches, f.coach)}
    ${sel('nucleus', 'Todos os núcleos', nuclei, f.nucleus)}
    ${sel('method', 'Todas as formas', methods, f.method)}
    ${group ? `<select class="select ms-sel ${MV.group ? 'is-on' : ''}" data-ms-group aria-label="Agrupar por">${MENS_GROUPS.map(([v, l]) => `<option value="${v}" ${MV.group === v ? 'selected' : ''}>${v ? `Agrupar por ${l.toLowerCase()}` : 'Sem agrupamento'}</option>`).join('')}</select>` : ''}
    ` : ''}
    ${active ? `<button class="ms-clear" data-act="ms-clear">${icon('x')} Limpar</button>` : ''}
  </div>`;
}

/* ─── Topo: resumo financeiro ─── */
// Resumo em quatro blocos: o que ainda entra neste mês, o que já entrou (mês e ano), quem está devendo e como estão os atletas
function mensKpis(m) {
  const s = MC.summary({ charges: m.charges, today: m.today, year: m.year, expectedByMonth: m.expected });
  const month = m.today.slice(0, 7), mon = MC.monthName(m.today);
  const toCome = m.charges.filter(ch => MC.isOpen(ch) && !MC.isOverdue(ch, m.today) && String(ch.due_date || '').startsWith(month));
  const toGenerate = m.expected[month] || 0, toComeCents = toCome.reduce((n, ch) => n + (ch.value_cents || 0), 0) + toGenerate;
  const st = { ok: 0, late: 0, nosub: 0 }; m.rows.forEach(r => { st[r.lateCents ? 'late' : r.method === 'none' ? 'nosub' : 'ok']++; });
  const pct = (n, d) => d ? `${Math.round(n / d * 100)}%` : '—';
  return `<div class="ms-summary">
    <div class="ms-sum"><span class="ms-sum-l">${icon('clock')} A receber este mês</span><strong>${money(toComeCents)}</strong>
      <small>${toCome.length} cobrança(s) ainda no prazo${toGenerate ? ` + ${money(toGenerate)} de mensalidades a gerar` : ''}</small></div>
    <div class="ms-sum is-good"><span class="ms-sum-l">${icon('money')} Recebido em ${mon}</span><strong>${money(s.receivedMonth)}</strong>
      <small>${s.receivedMonthCount} pagamento(s)</small>
      <div class="ms-sum-sub"><span>Recebido em ${m.year}</span><b>${money(s.receivedYear)}</b></div></div>
    <button type="button" class="ms-sum is-bad" data-act="ms-goto-late"><span class="ms-sum-l">${icon('alert')} Inadimplência</span><strong>${money(s.overdue)}</strong>
      <small>${s.overdueAthletes} atleta(s) · ${s.overdueCount} cobrança(s) vencida(s)</small>
      <div class="ms-sum-sub"><span>Do valor vencido no ano</span><b>${String(s.delinquencyRate).replace('.', ',')}%</b></div></button>
    <div class="ms-sum"><span class="ms-sum-l">${icon('users')} Atletas ativos</span><strong>${m.rows.length}</strong>
      <div class="ms-bar3" role="img" aria-label="${st.ok} em dia, ${st.late} com atraso, ${st.nosub} sem mensalidade"><i class="ok" style="flex:${st.ok}"></i><i class="late" style="flex:${st.late}"></i><i class="none" style="flex:${st.nosub}"></i></div>
      <small class="ms-bar3-l"><span><i class="ok"></i>${st.ok} em dia (${pct(st.ok, m.rows.length)})</span><span><i class="late"></i>${st.late} com atraso</span><span><i class="none"></i>${st.nosub} sem mensalidade</span></small></div>
  </div>`;
}

/* ─── Aba 1: Visão geral ─── */
function mensTile(r, s) {
  const [label, glyph] = MC.TILE[s.state] || MC.TILE.none, ch = r.charges.find(c => MC.monthKey(c) === s.key && (c.kind !== 'avulsa' || c.reference_month));
  const tip = `${mensMonthLabel(s.key)} · ${label}${ch ? ` · ${money(ch.value_cents || 0)}${ch.paid_at ? ` · pago em ${mensPaid(ch)}` : ch.due_date ? ` · vence ${mensDate(ch.due_date)}` : ''}` : s.expected ? ` · previsto ${money(s.expected)}` : ''}`;
  const now = s.key === r._now ? ' is-now' : '';
  return ch ? `<button type="button" class="ms-t is-${s.state}${now}" data-act="ms-charge" data-id="${esc(ch.id)}" title="${esc(tip)}" aria-label="${esc(tip)}">${mensGlyph(glyph)}</button>`
    : `<span class="ms-t is-${s.state}${now}" title="${esc(tip)}" role="img" aria-label="${esc(tip)}">${mensGlyph(glyph)}</span>`;
}
function mensPerson(r) {
  return `<div class="person ms-person"><span class="avatar ${r.minor ? 'kid' : ''}">${r.minor ? icon('child') : initials(r.a.name)}</span><div><button type="button" class="ms-name" data-act="ms-athlete" data-id="${esc(r.a.id)}">${esc(displayName(r.a.name) || r.a.name)}</button>${r.minor ? `<small>Resp.: ${esc(displayName(r.a.parentName) || 'não informado')}</small>` : `<small>${esc(teamOf(r.a.teamId)?.name || '')}</small>`}</div></div>`;
}
function mensOverview(m) {
  const now = m.today.slice(0, 7);
  const rows = mensFiltered(m.rows).sort((a, b) => a.a.name.localeCompare(b.a.name, 'pt-BR'));
  rows.forEach(r => { r._now = now; });
  const head = `<tr><th class="ms-col-name">Atleta</th><th class="ms-col-team">Equipe · plano</th>${MC.MONTHS_SHORT.map((n, i) => { const k = `${m.year}-${String(i + 1).padStart(2, '0')}`; return `<th class="ms-col-m ${k === now ? 'is-now' : ''} ${MV.f.month === k ? 'is-pick' : ''}"><button type="button" data-act="ms-month" data-m="${k}" title="Filtrar ${MC.MONTHS[i]}">${n}</button></th>`; }).join('')}<th class="num">Pago no ano</th><th class="num">Em aberto</th></tr>`;
  const line = r => `<tr class="${r.lateCents ? 'has-late' : ''}"><td class="ms-col-name">${mensPerson(r)}</td>
    <td class="ms-col-team"><span>${esc(teamOf(r.a.teamId)?.name || '—')}</span><small>${esc(mensPlanName(r.a))} · ${esc(MENS_METHOD[r.method])}</small></td>
    ${r.states.map(s => `<td class="ms-col-m">${mensTile(r, s)}</td>`).join('')}
    <td class="num">${r.paidYear ? money(r.paidYear) : '<span class="muted">—</span>'}</td>
    <td class="num">${r.openCents ? `<b class="${r.lateCents ? 'ms-bad' : ''}">${money(r.openCents)}</b>${r.maxLate ? `<small class="ms-late-d">${r.maxLate} dia(s)</small>` : ''}` : '<span class="muted">—</span>'}</td></tr>`;
  let body;
  const shown = rows.slice(0, MV.limit);
  if (!rows.length) body = `<tr><td colspan="16">${emptyState('Nenhum atleta com esses filtros', 'Ajuste ou limpe os filtros para ver os atletas.')}</td></tr>`;
  else if (MV.group) {
    body = MC.groupBy(rows, r => mensGroupKey(r, MV.group), (k, list) => mensGroupLabel(MV.group, k, list)).map(g => {
      const late = g.rows.reduce((n, r) => n + r.lateCents, 0), paid = g.rows.reduce((n, r) => n + r.paidYear, 0), open = g.rows.reduce((n, r) => n + r.openCents, 0);
      return `<tr class="ms-group"><th colspan="14"><span>${esc(g.label)}</span><small>${g.rows.length} atleta(s)${late ? ` · ${money(late)} em atraso` : ''}</small></th><th class="num">${money(paid)}</th><th class="num">${open ? money(open) : '—'}</th></tr>${g.rows.map(line).join('')}`;
    }).join('');
  } else body = shown.map(line).join('');
  const legend = ['paid', 'open', 'late', 'pkg', 'pkgwait', 'soon', 'canceled', 'none', 'before'].map(st => `<li><span class="ms-t is-${st}">${mensGlyph(MC.TILE[st][1])}</span>${esc(MC.TILE[st][0])}</li>`).join('');
  const years = [...new Set([SEASON.year, SEASON.currentYear, ...(SEASON.years || []), m.year])].filter(Boolean).sort();
  // Sem rolagem interna: a página rola e a barra de filtros + o cabeçalho da tabela ficam presos logo abaixo do topo
  return `<section class="panel ms-panel">
    <div class="ms-phead"><div class="ms-ptitle"><h2>Mês a mês</h2><span class="ms-count">${rows.length === m.rows.length ? `${rows.length} atletas` : `${rows.length} de ${m.rows.length} atletas`}</span></div>
      <div class="ms-head-actions"><div class="seg ms-years" role="group" aria-label="Ano">${years.map(y => `<button class="${y === m.year ? 'on' : ''}" data-act="ms-year" data-y="${y}">${y}</button>`).join('')}</div>
      <button class="btn sm ghost ${MV.legend ? 'on' : ''}" data-act="ms-legend" aria-expanded="${MV.legend ? 'true' : 'false'}">${icon('info')} Legenda</button>
      <button class="btn sm ghost" data-act="ms-export-grid" title="Exportar a grade (CSV)">${icon('download')} Exportar</button></div></div>
    ${MV.legend ? `<ul class="ms-legend" aria-label="Legenda">${legend}</ul>` : ''}
    <div class="ms-stick">${mensFilterBar(m.rows)}</div>
    <div class="ms-flow"><table class="ms-grid"><thead>${head}</thead><tbody>${body}</tbody></table></div>
    ${!MV.group ? listMore('ms-more', shown.length, rows.length) : ''}</section>`;
}

/* ─── Aba 2: Cobranças ─── */
// Mês da mensalidade vigente: o mês atual (ou o último mês do ano exibido, se for um ano passado)
function mensChargeDefaultMonth(m) { const now = m.today.slice(0, 7); return now.startsWith(String(m.year)) ? now : `${m.year}-12`; }
function mensChargeRows(m) {
  const c = MV.c, month = c.month || mensChargeDefaultMonth(m), q = c.q.trim().toLocaleLowerCase('pt-BR');
  const active = new Map(m.rows.map(r => [r.a.id, r]));
  let list = m.charges.map(ch => ({ ch, r: active.get(ch.athlete_id) || mensGhostRow(ch.athlete_id) }));
  if (c.status === 'shortfall') list = list.filter(x => mensShortfallOpen(x.ch)); // diferenças a cobrar: todos os meses
  else if (c.status === 'late') list = list.filter(x => MC.isOverdue(x.ch, m.today)); // inadimplência: todos os meses
  else {
    list = list.filter(x => month === 'all' || MC.monthKey(x.ch) === month || (x.ch.due_date || '').startsWith(month));
    if (c.status === 'open') list = list.filter(x => MC.isOpen(x.ch));
    if (c.status === 'upcoming') list = list.filter(x => MC.isOpen(x.ch) && !MC.isOverdue(x.ch, m.today));
    if (c.status === 'paid') list = list.filter(x => MC.isPaid(x.ch));
  }
  if (c.kind) list = list.filter(x => x.ch.kind === c.kind);
  if (q) list = list.filter(x => x.r.a.name.toLocaleLowerCase('pt-BR').includes(q) || String(x.r.a.parentName || '').toLocaleLowerCase('pt-BR').includes(q));
  const sorters = { days: (a, b) => MC.daysLate(b.ch, m.today) - MC.daysLate(a.ch, m.today) || String(a.ch.due_date).localeCompare(String(b.ch.due_date)),
    value: (a, b) => (b.ch.value_cents || 0) - (a.ch.value_cents || 0), name: (a, b) => a.r.a.name.localeCompare(b.r.a.name, 'pt-BR'), due: (a, b) => String(a.ch.due_date).localeCompare(String(b.ch.due_date)) };
  return list.sort(sorters[c.sort] || sorters.days);
}
// Diferença a cobrar (contrato, cláusula 4.3): paga em atraso por menos que o devido (ex.: Pix gerado antes do vencimento).
// O servidor (webhook) calcula e grava; aqui só se cobra à parte ou se dispensa.
const mensShortfallOpen = ch => ch.shortfall_cents > 0 && !ch.shortfall_resolved_at;
function mensShortfallDesc(ch) {
  const late = ch.due_date && ch.paid_at ? MC.daysBetween(ch.due_date, String(ch.paid_at).slice(0, 10)) : 0;
  return `Diferença da mensalidade de ${mensMonthLabel(MC.monthKey(ch))} (paga com ${late} dia(s) de atraso: devido ${money(ch.shortfall_expected_cents || 0)}, pago ${money(ch.value_cents || 0)})`.slice(0, 120);
}
function mensShortfallBlock(ch, edit) {
  if (!(ch.shortfall_cents > 0)) return '';
  const done = ch.shortfall_resolved_at, linked = ch.shortfall_payment_id && mensFindCharge(ch.shortfall_payment_id);
  const small = ch.shortfall_cents < 500;
  return `<div class="ms-shortfall ${done ? 'is-done' : ''}"><div><b>${done ? 'Diferença resolvida' : 'Diferença a cobrar'} · ${money(ch.shortfall_cents)}</b>
    <small>Paga depois do vencimento por ${money(ch.value_cents || 0)}, mas o devido no dia era ${money(ch.shortfall_expected_cents || 0)} (valor integral + multa e juros). Provavelmente quem pagou usou um Pix gerado antes do vencimento. O contrato (cláusula 4.3) permite cobrar a diferença à parte, informando o cálculo.</small>
    ${done ? `<small class="ms-shortfall-note">${esc(ch.shortfall_note || 'Resolvida')}${linked ? ` · <button type="button" class="ms-link" data-act="ms-charge" data-id="${esc(linked.id)}">ver a cobrança</button>` : ''}</small>`
      : small ? '<small class="ms-shortfall-note">Abaixo do mínimo de R$ 5,00 do Asaas: não dá para cobrar sozinha. Dispense ou inclua numa próxima cobrança avulsa.</small>' : ''}</div>
    ${!done && edit ? `<div class="ms-shortfall-actions">${small ? '' : `<button class="btn sm primary" data-act="ms-shortfall-charge" data-id="${esc(ch.id)}" data-edit>${icon('plus')} Cobrar diferença</button>`}<button class="btn sm ghost" data-act="ms-shortfall-waive" data-id="${esc(ch.id)}" data-edit>Dispensar</button></div>` : ''}</div>`;
}
function mensShortfallWaive(id) {
  const ch = mensFindCharge(id); if (!ch) return;
  openDialog(dHead('Mensalidades', 'Dispensar a diferença', `${money(ch.shortfall_cents)} da mensalidade de ${esc(mensMonthLabel(MC.monthKey(ch)))}. A dispensa fica registrada com o motivo.`) + `<div class="d-body">
    <div class="field"><label for="msSwReason">Motivo *</label><input class="input" id="msSwReason" maxlength="300" placeholder="Ex.: responsável avisou do problema no banco; combinado com a direção"></div><div class="err" id="msSwErr" role="alert"></div></div>
    <div class="d-foot"><span class="spacer"></span><button class="btn" data-act="close-dialog">Cancelar</button><button class="btn primary" id="msSwSave">${icon('check')} Dispensar diferença</button></div>`);
  $('#msSwSave').onclick = async () => {
    const reason = $('#msSwReason').value.trim(); if (reason.length < 3) return $('#msSwErr').textContent = 'Informe o motivo.';
    const btn = $('#msSwSave'); btn.disabled = true;
    try { const { error } = await financeDbClient().rpc('billing_shortfall_waive', { p_payment: ch.id, p_reason: reason }); if (error) throw error; closeDialog(); await mensLoad(true); toast('Diferença dispensada.'); }
    catch (e) { $('#msSwErr').textContent = e.message; btn.disabled = false; }
  };
}
function mensGhostRow(id) { // cobrança de atleta inativo: ainda aparece em Cobranças
  const a = ATHLETES.find(x => x.id === id) || { id, name: 'Atleta inativo', teamId: null, parentName: '' };
  return { a, t: teamOf(a.teamId), minor: mensMinor(a), payer: displayName(mensMinor(a) ? a.parentName : a.name) || a.name, phone: mensMinor(a) ? a.parentPhone || a.phone : a.phone, charges: [], states: [], method: 'none' };
}
function mensChargeTag(ch, today) {
  if (MC.isOverdue(ch, today)) return '<span class="tag nodot st-bad">Em atraso</span>';
  if (MC.isOpen(ch)) return ch.due_date === today ? '<span class="tag nodot st-warn">Vence hoje</span>' : '<span class="tag nodot st-pendente">A vencer</span>';
  if (MC.isPaid(ch)) return `<span class="tag nodot st-ok">${String(ch.status).toUpperCase() === 'RECEIVED_IN_CASH' ? 'Pago em dinheiro' : 'Paga'}</span>`;
  return `<span class="tag nodot st-cancelado">${MC.TILE[String(ch.status).startsWith('REFUND') ? 'refunded' : 'canceled'][0]}</span>`;
}
const mensMethodShort = ch => ch.billing_type === 'CREDIT_CARD' ? 'Cartão' : ch.billing_type === 'PIX' ? 'Pix' : ch.billing_type === 'UNDEFINED' ? 'Pix ou cartão' : ch.billing_type === 'BOLETO' ? 'Boleto' : '—';
function mensCharges(m) {
  const c = MV.c, month = c.month || mensChargeDefaultMonth(m), list = mensChargeRows(m);
  const late = m.charges.filter(ch => MC.isOverdue(ch, m.today)), shortN = m.charges.filter(mensShortfallOpen).length;
  const openIn = k => m.charges.filter(ch => MC.isOpen(ch) && MC.monthKey(ch) === k).length;
  const chips = MC.MONTHS_SHORT.map((n, i) => { const k = `${m.year}-${String(i + 1).padStart(2, '0')}`, o = openIn(k);
    return `<button class="ms-chip ${c.status !== 'late' && month === k ? 'on' : ''} ${k === m.today.slice(0, 7) ? 'is-now' : ''}" data-act="ms-cmonth" data-m="${k}">${n}${o ? `<i>${o}</i>` : ''}</button>`; }).join('');
  const total = list.reduce((n, x) => n + (Number(x.ch.value_cents) || 0), 0);
  const seg = [['open', 'Em aberto'], ['upcoming', 'A vencer'], ['paid', 'Pagas'], ['all', 'Todas']];
  const kinds = [...new Set(m.charges.map(ch => ch.kind))].map(k => [k, MC.KIND[k] || k]);
  const rowsHtml = list.slice(0, 300).map(({ ch, r }) => {
    const d = MC.daysLate(ch, m.today);
    return `<tr class="ms-crow" data-act="ms-charge" data-id="${esc(ch.id)}" tabindex="0">
      <td>${mensPerson(r)}</td>
      <td><b>${esc(ch.kind === 'avulsa' ? (ch.description || 'Cobrança avulsa') : MC.KIND[ch.kind] || 'Cobrança')}</b><small class="ms-sub">${ch.kind === 'avulsa' ? 'Avulsa' : `Competência ${esc(mensMonthLabel(MC.monthKey(ch)))}`}</small></td>
      <td>${mensDate(ch.due_date)}${ch.paid_at ? `<small class="ms-sub">pago em ${mensPaid(ch)}</small>` : ''}</td>
      <td class="num">${c.status === 'shortfall' && ch.paid_at ? `<span class="ms-dd">${MC.daysBetween(ch.due_date, String(ch.paid_at).slice(0, 10))} dias</span>` : d ? `<span class="ms-dd ${d > 60 ? 'is-60' : d > 30 ? 'is-30' : ''}">${d} dia${d === 1 ? '' : 's'}</span>` : '<span class="muted">—</span>'}</td>
      <td class="num">${c.status === 'shortfall' ? `<b class="ms-bad">${money(ch.shortfall_cents)}</b><small class="ms-sub">pago ${money(ch.value_cents || 0)} de ${money(ch.shortfall_expected_cents || 0)}</small>` : `<b>${money(ch.value_cents || 0)}</b>`}</td>
      <td>${mensMethodShort(ch)}</td>
      <td>${mensChargeTag(ch, m.today)}${mensShortfallOpen(ch) ? `<small class="ms-sub ms-bad">diferença de ${money(ch.shortfall_cents)}</small>` : ''}</td>
      <td class="row-actions">${mensShortfallOpen(ch) && canEdit('billing') ? `<button class="btn sm" data-act="ms-charge" data-id="${esc(ch.id)}" title="Ver o cálculo e cobrar ou dispensar a diferença">Resolver diferença</button>` : MC.isOpen(ch) ? `<button class="btn sq wa-ghost" data-act="ms-wa" data-id="${esc(ch.id)}" title="Enviar mensagem por WhatsApp${d ? ' com o Pix Copia e Cola' : ''}" aria-label="Enviar mensagem por WhatsApp para ${esc(r.payer)}">${icon('whatsapp')}</button>` : ''}</td></tr>`;
  }).join('');
  return `<section class="panel ms-panel">
    <div class="ms-phead"><div class="ms-ptitle"><h2>${c.status === 'shortfall' ? 'Diferenças a cobrar · pagas em atraso por menos que o devido' : c.status === 'late' ? 'Inadimplentes · todos os meses' : `Cobranças de ${mensMonthLabel(month)}`}</h2><span class="ms-count">${list.length} cobrança(s) · ${money(total)}</span></div>
      <div class="ms-head-actions"><button class="btn sm ghost" data-act="ms-export-charges">${icon('download')} Exportar</button></div></div>
    <div class="ms-stick">
      <div class="ms-cbar">
        <button class="ms-chip ms-chip-late ${c.status === 'late' ? 'on' : ''}" data-act="ms-cstatus" data-v="late">${icon('alert')} Inadimplentes <i>${new Set(late.map(x => x.athlete_id)).size}</i></button>
        ${shortN || c.status === 'shortfall' ? `<button class="ms-chip ms-chip-late ${c.status === 'shortfall' ? 'on' : ''}" data-act="ms-cstatus" data-v="shortfall" title="Pagas em atraso por menos que o devido (Pix antigo)">Diferenças a cobrar <i>${shortN}</i></button>` : ''}
        <span class="ms-sep" aria-hidden="true"></span>
        <div class="ms-chips" role="group" aria-label="Mês">${chips}</div>
      </div>
      <div class="ms-filters">
        <div class="search ms-search">${icon('search')}<input class="input" id="msCQ" type="search" placeholder="Buscar atleta ou responsável" value="${esc(c.q)}" aria-label="Buscar nas cobranças"></div>
        ${['late', 'shortfall'].includes(c.status) ? '' : `<div class="seg" role="group" aria-label="Situação">${seg.map(([v, l]) => `<button class="${c.status === v ? 'on' : ''}" data-act="ms-cstatus" data-v="${v}">${l}</button>`).join('')}</div>`}
        <select class="select ms-sel ${c.kind ? 'is-on' : ''}" data-ms-ckind aria-label="Tipo de cobrança">${mensOptions(kinds, c.kind, 'Todos os tipos')}</select>
        <select class="select ms-sel" data-ms-csort aria-label="Ordenar por">${[['days', 'Mais atrasadas primeiro'], ['due', 'Por vencimento'], ['value', 'Maior valor primeiro'], ['name', 'Por nome']].map(([v, l]) => `<option value="${v}" ${c.sort === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      </div>
    </div>
    ${list.length ? `<div class="ms-flow"><table class="ms-ctable"><thead><tr><th>Atleta</th><th>Cobrança</th><th>Vencimento</th><th class="num">${c.status === 'shortfall' ? 'Pago com atraso de' : 'Desde o vencimento'}</th><th class="num">${c.status === 'shortfall' ? 'Diferença' : 'Valor devido'}</th><th>Forma</th><th>Situação</th><th></th></tr></thead><tbody>${rowsHtml}</tbody></table></div>`
      : emptyState(c.status === 'shortfall' ? 'Nenhuma diferença a cobrar' : c.status === 'late' ? 'Nenhum inadimplente' : 'Nenhuma cobrança aqui', c.status === 'shortfall' ? 'Todas as diferenças foram cobradas ou dispensadas.' : c.status === 'late' ? 'Tudo em dia. 👍' : 'Troque o mês ou a situação, ou lance uma nova cobrança.')}
    ${list.length > 300 ? '<div class="panel-foot">Mostrando as 300 primeiras. Use os filtros ou exporte a lista completa.</div>' : ''}
  </section>`;
}

/* ─── Detalhe da cobrança ─── */
function mensFindCharge(id) { return mensModel().charges.find(ch => String(ch.id) === String(id)); }
function mensChargeDetail(id) {
  const m = mensModel(), ch = mensFindCharge(id); if (!ch) return toast('Cobrança não encontrada.', true);
  const r = m.rows.find(x => x.a.id === ch.athlete_id) || mensGhostRow(ch.athlete_id), d = MC.daysLate(ch, m.today);
  const fact = (l, v) => `<div><dt>${l}</dt><dd>${v}</dd></div>`;
  const lost = [ch.principal_cents, ch.base_cents, ch.method_adjustment_cents].every(Number.isSafeInteger) ? ch.principal_cents - ch.base_cents - ch.method_adjustment_cents : 0;
  const comp = [['Valor do plano (em dia)', ch.base_cents], ['Perda do desconto de pontualidade', lost], ['Ajuste da forma', ch.method_adjustment_cents], ['Multa', ch.fine_cents], ['Juros', ch.interest_cents]].filter(([, v]) => v != null && v !== 0);
  const edit = canEdit('billing');
  openDialog(dHead(esc(MC.KIND[ch.kind] || 'Cobrança'), esc(ch.kind === 'avulsa' ? ch.description || 'Cobrança avulsa' : `${MC.KIND[ch.kind] || 'Cobrança'} de ${mensMonthLabel(MC.monthKey(ch))}`), `${esc(displayName(r.a.name) || r.a.name)}${r.minor ? ` · responsável: ${esc(r.payer)}` : ''}`) + `<div class="d-body ms-detail">
    <div class="ms-detail-hero ${d ? 'is-late' : MC.isPaid(ch) ? 'is-paid' : ''}"><div><span>${MC.isPaid(ch) ? 'Valor pago' : 'Valor devido'}</span><strong>${money(ch.value_cents || 0)}</strong></div>${mensChargeTag(ch, m.today)}${d ? `<em>${d} dia${d === 1 ? '' : 's'} desde o vencimento</em>` : ''}</div>
    <dl class="ms-facts">${fact('Competência', esc(mensMonthLabel(MC.monthKey(ch))))}${fact('Vencimento', mensDate(ch.due_date))}${fact('Forma', mensMethodShort(ch))}${fact('Pago em', ch.paid_at ? mensPaid(ch) : '—')}
      ${ch.net_cents != null ? fact('Líquido (após taxa)', money(ch.net_cents)) + fact('Taxa do Asaas', money((ch.value_cents || 0) - ch.net_cents)) : ''}
      ${fact('Equipe', esc(teamOf(r.a.teamId)?.name || '—'))}${fact('Origem', ch.source === 'tecnofit' ? 'Tecnofit (2026)' : 'Asaas')}</dl>
    ${mensShortfallBlock(ch, edit)}
    ${comp.length ? `<div class="ms-comp"><h3>Composição</h3>${comp.map(([l, v]) => `<div class="stat-line"><span>${l}</span><b>${money(v)}</b></div>`).join('')}</div>` : ''}
    ${ch.source === 'tecnofit' ? '<p class="hint">Débito importado do Tecnofit. O vencimento de referência é o dia 10 da competência. A quitação é pelo formulário de rematrícula ou pela mensagem com Pix.</p>' : ''}
    ${MC.isOverdue(ch, m.today) && ch.source === 'asaas' ? '<p class="hint">Ao gerar o Pix, o servidor recalcula multa e juros do dia: o valor da mensagem é o mesmo do código.</p>' : ''}
    ${r.states.length ? `<div class="ms-detail-year"><h3>Mês a mês · ${m.year}</h3><div class="ms-detail-tiles">${r.states.map(s => `<div><small>${s.short}</small>${mensTile(r, s)}</div>`).join('')}</div></div>` : ''}
    <div class="ms-contact"><span>${icon('whatsapp')} ${esc(r.payer)}</span><b>${r.phone ? esc(fmtPhone(r.phone)) : 'Sem WhatsApp cadastrado'}</b></div>
    ${typeof msgChargeTimeline === 'function' ? msgChargeTimeline(ch) : ''}
  </div><div class="d-foot ms-detail-foot">
    ${ch.kind === 'avulsa' && MC.isOpen(ch) && edit ? `<button class="btn danger" data-act="ms-cancel-charge" data-id="${esc(ch.id)}" data-edit>${icon('x')} Cancelar cobrança</button>` : '<span></span>'}
    <div>${ch.invoice_url ? `<a class="btn" href="${esc(ch.invoice_url)}" target="_blank" rel="noopener">${icon('file')} Fatura</a>` : ''}
    ${MC.isOpen(ch) ? `<button class="btn" data-act="ms-copy-pix" data-id="${esc(ch.id)}">${icon('copy')} Copiar Pix</button><button class="btn wa" data-act="ms-wa" data-id="${esc(ch.id)}">${icon('whatsapp')} Enviar por WhatsApp</button>` : `<button class="btn" data-act="close-dialog">Fechar</button>`}</div>
  </div>`, 'drawer ms-drawer');
}

// Mensalidade recorrente do atleta (assinatura no Asaas): situação e ações da versão anterior da página (billing-page.js)
function mensSubBlock(r) {
  const s = r.sub;
  if (!s) return `<div class="ms-sub-box is-empty"><div><b>Sem mensalidade recorrente</b><small>Ninguém está sendo cobrado todo mês por este atleta.</small></div><button class="btn sm primary" data-act="ms-new-sub" data-edit>${icon('calendar')} Criar mensalidade</button></div>`;
  const link = s.status === 'pending' ? s.checkout_url : null;
  return `<div class="ms-sub-box"><div><b>Mensalidade recorrente</b> ${billTag(billSubState(s))}<small>${billMethod(s)} · ${money(s.base_cents ?? s.value_cents ?? 0)} · vence todo dia ${esc(s.due_day)}</small></div>
    <div class="ms-sub-actions">${link ? `<button class="btn sm" data-act="bl-copy" data-url="${esc(link)}" title="Copiar o link de cadastro do cartão">${icon('copy')} Link do cartão</button>` : ''}
      <button class="btn sm sq wa-ghost" data-act="bl-wa" data-id="${esc(s.id)}" title="${['awaiting_choice', 'choosing'].includes(s.status) ? 'Pedir a escolha da forma de pagamento' : 'Enviar o link da mensalidade'} por WhatsApp" aria-label="Enviar mensagem por WhatsApp">${icon('whatsapp')}</button>
      ${s.status === 'active' ? `<button class="btn sm" data-act="bl-sync" data-id="${esc(s.id)}" title="Buscar cobranças no Asaas">${icon('refresh')}</button>` : ''}
      <button class="btn sm danger" data-act="bl-cancel" data-id="${esc(s.id)}" data-edit title="Cancelar mensalidade">${icon('x')}</button></div></div>`;
}
// Histórico do atleta: todas as cobranças, do ano e anteriores
function mensAthleteDetail(id) {
  const m = mensModel(), r = m.rows.find(x => x.a.id === id) || mensGhostRow(id);
  const list = [...r.charges].sort((a, b) => String(b.due_date).localeCompare(String(a.due_date)));
  openDialog(dHead('Atleta', esc(displayName(r.a.name) || r.a.name), `${esc(teamOf(r.a.teamId)?.name || '')} · ${esc(mensPlanName(r.a))} · ${esc(MENS_METHOD[r.method] || '')}`) + `<div class="d-body ms-detail">
    <div class="ms-detail-year"><h3>Mês a mês · ${m.year}</h3><div class="ms-detail-tiles">${r.states.map(s => `<div><small>${s.short}</small>${mensTile(r, s)}</div>`).join('')}</div></div>
    <dl class="ms-facts"><div><dt>Pago no ano</dt><dd>${money(r.paidYear || 0)}</dd></div><div><dt>Em aberto</dt><dd>${money(r.openCents || 0)}</dd></div><div><dt>Em atraso</dt><dd class="${r.lateCents ? 'ms-bad' : ''}">${money(r.lateCents || 0)}</dd></div><div><dt>Quem paga</dt><dd>${esc(r.payer)}${r.phone ? `<small>${esc(fmtPhone(r.phone))}</small>` : ''}</dd></div></dl>
    ${mensSubBlock(r)}
    <h3 class="ms-h3">Cobranças</h3>${list.length ? `<div class="table-wrap"><table><thead><tr><th>Cobrança</th><th>Vencimento</th><th class="num">Valor</th><th>Situação</th></tr></thead><tbody>${list.map(ch => `<tr class="ms-crow" data-act="ms-charge" data-id="${esc(ch.id)}" tabindex="0"><td>${esc(ch.kind === 'avulsa' ? ch.description || 'Avulsa' : `${MC.KIND[ch.kind]} · ${mensMonthLabel(MC.monthKey(ch))}`)}</td><td>${mensDate(ch.due_date)}</td><td class="num">${money(ch.value_cents || 0)}</td><td>${mensChargeTag(ch, m.today)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">Nenhuma cobrança registrada.</p>'}
  </div><div class="d-foot"><button class="btn" data-act="close-dialog">Fechar</button><button class="btn primary" data-act="ms-new-charge" data-athlete="${esc(r.a.id)}" data-edit>${icon('plus')} Nova cobrança</button></div>`, 'drawer ms-drawer');
}

/* ─── WhatsApp e Pix ─── */
async function mensInvoke(body) {
  const { data, error } = await billingInvoke(body);
  if (error) { let msg = error.message; try { msg = (await error.context.json()).error || msg; } catch { } throw new Error(msg); }
  return data;
}
// Pix Copia e Cola atualizado (multa e juros do dia) — só o servidor fala com o Asaas
async function mensPix(ch) {
  if (ch.source === 'tecnofit') return mensInvoke({ action: 'debt_pix', athleteId: ch.athlete_id });
  return mensInvoke({ action: 'pix', paymentId: ch.id });
}
function mensMessage(ch, r, pix) {
  const cfg = mensSettings();
  // Débito de 2026: o Pix quita todos os meses em aberto de uma vez, então a mensagem cita todos (e conta do mais antigo)
  const debts = ch.source === 'tecnofit' ? (r.charges.length ? r.charges : mensModel().charges.filter(c => c.athlete_id === ch.athlete_id)).filter(c => c.source === 'tecnofit' && MC.isOpen(c)).sort((x, y) => String(x.due_date).localeCompare(String(y.due_date))) : [];
  const list = debts.length > 1 ? debts : [ch];
  return MC.whatsappText({ payer: r.payer, athlete: r.a.name, minor: r.minor, kind: ch.kind, months: list.map(c => MC.monthKey(c)).filter(k => k !== 'unknown'), due: list[0].due_date,
    today: mensToday(), cents: pix?.valueCents ?? (debts.length > 1 ? debts.reduce((n, c) => n + (c.value_cents || 0), 0) : ch.value_cents) ?? 0,
    pix: pix?.payload || null, link: pix?.invoiceUrl || ch.invoice_url || (ch.source === 'tecnofit' && typeof REENROLL_URL === 'string' ? REENROLL_URL : MENS_PORTAL), description: ch.description, onTime: !MC.isOverdue(ch, mensToday()) }, { overdue: cfg.wa_overdue, overdueLink: cfg.wa_overdue_link, reminder: cfg.wa_reminder, reminderPix: cfg.wa_reminder_pix });
}
// WhatsApp: monta a mensagem com o Pix Copia e Cola da própria cobrança e COPIA para a área de transferência; o admin abre a
// conversa e cola. A cópia é pedida dentro do clique (ClipboardItem com promessa): o navegador não a bloqueia enquanto o Pix
// é buscado no servidor. Em dia, o Pix é o mesmo que o Asaas gerou na criação; em atraso, é o da mesma cobrança com o valor do dia.
async function mensWhatsapp(id, el) {
  const ch = mensFindCharge(id); if (!ch) return;
  const m = mensModel(), r = m.rows.find(x => x.a.id === ch.athlete_id) || mensGhostRow(ch.athlete_id);
  const wantPix = MC.isOpen(ch) && ch.billing_type !== 'CREDIT_CARD';
  let warn = '';
  loadingBtn(el, true);
  const textP = (async () => { let pix = null; if (wantPix) { try { pix = await mensPix(ch); } catch (e) { warn = e.message; } } return mensMessage(ch, r, pix); })();
  let copied = false;
  try { if (window.ClipboardItem && navigator.clipboard?.write) { await navigator.clipboard.write([new ClipboardItem({ 'text/plain': textP.then(t => new Blob([t], { type: 'text/plain' })) })]); copied = true; } } catch { copied = false; }
  const text = await textP;
  if (!copied) { try { await navigator.clipboard.writeText(text); copied = true; } catch { copied = false; } }
  loadingBtn(el, false);
  mensWaDialog(r, text, copied, warn);
}
function mensWaDialog(r, text, copied, warn) {
  const digits = String(r.phone || '').replace(/\D/g, ''), local = digits.length >= 12 && digits.startsWith('55') ? digits.slice(2) : digits;
  const chat = local.length >= 10 ? `https://wa.me/55${local.slice(-11)}` : 'https://web.whatsapp.com/';
  openDialog(dHead('WhatsApp', copied ? 'Mensagem copiada ✓' : 'Copie a mensagem', `${esc(r.payer)} · ${r.phone ? esc(fmtPhone(r.phone)) : 'sem WhatsApp cadastrado'}`) + `<div class="d-body">
    ${warn ? `<div class="banner note">${icon('info')}<span>Pix indisponível agora (${esc(warn)}): a mensagem leva o link de pagamento.</span></div>` : ''}
    <p class="hint">${copied ? 'Abra a conversa e cole (Ctrl+V) a mensagem abaixo.' : 'O navegador não deixou copiar sozinho: use “Copiar de novo” e depois cole na conversa.'}</p>
    <div class="ms-bubble ms-wa-text">${esc(text).replace(/\n/g, '<br>')}</div></div>
    <div class="d-foot"><button class="btn" id="msWaCopy">${icon('copy')} Copiar de novo</button><span class="spacer"></span><button class="btn" data-act="close-dialog">Fechar</button>
    <a class="btn wa" href="${esc(chat)}" target="_blank" rel="noopener" id="msWaOpen">${icon('whatsapp')} Abrir conversa</a></div>`);
  $('#msWaCopy').onclick = async () => { try { await navigator.clipboard.writeText(text); toast('Mensagem copiada.'); } catch { toast('Selecione o texto e copie com Ctrl+C.', true); } };
  $('#msWaOpen').addEventListener('click', () => setTimeout(closeDialog, 300));
}
async function mensCopyPix(id, el) {
  const ch = mensFindCharge(id); if (!ch) return;
  loadingBtn(el, true);
  try { const pix = await mensPix(ch); if (!pix?.payload) throw new Error('o Asaas não devolveu o código'); await navigator.clipboard.writeText(pix.payload); toast(`Pix Copia e Cola copiado (${money(pix.valueCents ?? ch.value_cents)}).`); }
  catch (e) { toast(`Não foi possível gerar o Pix: ${e.message}`, true); }
  loadingBtn(el, false);
}

/* ─── Nova cobrança (avulsa) ─── */
const MENS_CHARGE_PRESETS = ['Mensalidade avulsa', 'Uniforme', 'Inscrição em campeonato', 'Viagem', 'Treino extra', 'Taxa de matrícula'];
async function mensNewCharge(athleteId = '', preset = null) {
  if (!canEdit('billing')) return toast('Seu perfil não pode lançar cobranças.', true);
  const pool = ATHLETES.filter(a => a.active).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const cfg = mensSettings(), due = new Date(Date.parse(`${mensToday()}T12:00:00Z`) + 3 * 864e5).toISOString().slice(0, 10);
  openDialog(dHead('Mensalidades', preset?.shortfallOf ? 'Cobrar diferença' : 'Nova cobrança', preset?.shortfallOf ? 'Diferença de mensalidade paga em atraso por menos que o devido (contrato, cláusula 4.3). O valor é calculado pelo servidor e a descrição mostra o cálculo para quem paga.' : 'Cobrança avulsa (uniforme, campeonato, viagem, mensalidade fora da recorrência…). Para a mensalidade de todo mês, use “Nova mensalidade recorrente”.') + `<form id="msChargeForm" class="d-body" novalidate>
    <div class="field"><label for="msCAth">Atleta *</label><input class="input" id="msCAth" list="msCAthList" placeholder="Digite o nome…" autocomplete="off" value="${esc(ATHLETES.find(a => a.id === athleteId)?.name || '')}"><datalist id="msCAthList">${pool.map(a => `<option value="${esc(a.name)}">${esc(teamOf(a.teamId)?.name || '')}</option>`).join('')}</datalist></div>
    <fieldset class="bl-payer"><legend id="msCPayerT">Quem paga</legend>
      <div class="row2"><div class="field"><label for="msCName">Nome *</label><input class="input" id="msCName"></div><div class="field"><label for="msCDoc">CPF *</label><input class="input" id="msCDoc" inputmode="numeric" placeholder="000.000.000-00"></div></div>
      <div class="row2"><div class="field"><label for="msCPhone">WhatsApp</label><input class="input" id="msCPhone" inputmode="tel"></div><div class="field"><label for="msCEmail">E-mail</label><input class="input" id="msCEmail" type="email"></div></div></fieldset>
    <div class="field"><label for="msCDesc">Descrição *</label><input class="input" id="msCDesc" list="msCDescList" maxlength="120" placeholder="Ex.: Uniforme 2027"><datalist id="msCDescList">${MENS_CHARGE_PRESETS.map(p => `<option value="${esc(p)}">`).join('')}</datalist></div>
    <div class="row2"><div class="field"><label for="msCValue">Valor (R$) *</label><input class="input" id="msCValue" inputmode="decimal" placeholder="0,00"></div><div class="field"><label for="msCDue">Vencimento *</label><input class="input" id="msCDue" type="date" value="${due}" min="${mensToday()}"></div></div>
    <div class="row2"><div class="field"><label for="msCMethod">Forma</label><select class="select" id="msCMethod"><option value="PIX">Pix</option><option value="CREDIT_CARD">Cartão de crédito</option><option value="UNDEFINED">Pix ou cartão, quem paga escolhe (sem o acréscimo do cartão)</option></select></div>
      <div class="field"><label for="msCRef">Competência (opcional)</label><input class="input" id="msCRef" type="month"><span class="hint">Preencha se for uma mensalidade: o mês aparece na grade.</span></div></div>
    <div class="field hide" id="msCReasonBox"><label for="msCReason">Por que quem paga não é o atleta nem o responsável cadastrado? *</label><input class="input" id="msCReason" maxlength="300" placeholder="Ex.: o tio paga o uniforme"></div>
    <label class="check-row"><input type="checkbox" id="msCRules" checked> Aplicar multa e juros das regras de cobrança se pagar com atraso</label>
    <div class="err" id="msCErr" role="alert"></div>
  </form><div class="d-foot"><button class="btn ghost" data-act="ms-new-sub" data-edit>${icon('calendar')} Nova mensalidade recorrente</button><span class="spacer"></span><button class="btn" data-act="close-dialog">Cancelar</button><button class="btn primary" id="msCSave">${icon('check')} Lançar cobrança</button></div>`, 'drawer');
  const pick = () => pool.find(a => a.name === $('#msCAth').value.trim());
  const fill = async () => {
    const a = pick(); if (!a) return;
    const minor = mensMinor(a);
    $('#msCPayerT').textContent = minor ? 'Quem paga · responsável' : 'Quem paga · o próprio atleta';
    $('#msCName').value = displayName(minor ? a.parentName : a.name) || ''; $('#msCPhone').value = fmtPhone((minor ? a.parentPhone : a.phone) || '');
    try {
      const { data } = await financeDbClient().from('athletes').select('cpf,email,parent_cpf,parent_email').eq('id', a.id).maybeSingle();
      if (pick()?.id !== a.id) return;
      $('#msCDoc').value = maskCpf((minor ? data?.parent_cpf : data?.cpf) || ''); $('#msCEmail').value = (minor ? data?.parent_email : data?.email) || '';
    } catch { }
  };
  $('#msCAth').addEventListener('change', fill); if (athleteId) fill();
  if (preset?.shortfallOf) { // diferença: atleta, valor e descrição fixos (o servidor confere o valor)
    $('#msCAth').readOnly = true; $('#msCDesc').value = preset.description; $('#msCValue').value = (preset.cents / 100).toFixed(2).replace('.', ','); $('#msCValue').readOnly = true;
    // sem competência: a diferença não deve mexer no quadradinho do mês, que já está pago
  }
  $('#msCSave').onclick = async () => {
    const err = $('#msCErr'); err.textContent = '';
    const a = pick(), doc = digits($('#msCDoc').value), desc = $('#msCDesc').value.trim(), dueDate = $('#msCDue').value;
    let cents; try { cents = billingRulesCents($('#msCValue').value, 'o valor'); } catch { cents = NaN; }
    if (!a) return err.textContent = 'Escolha o atleta na lista.';
    if (!$('#msCName').value.trim()) return err.textContent = 'Informe quem paga.';
    if (![11, 14].includes(doc.length)) return err.textContent = 'CPF de quem paga inválido.';
    if (!desc) return err.textContent = 'Descreva a cobrança.';
    if (!(cents >= 500)) return err.textContent = 'Informe o valor (mínimo R$ 5,00).';
    if (!dueDate || dueDate < mensToday()) return err.textContent = 'O vencimento não pode ser no passado.';
    const btn = $('#msCSave'); btn.disabled = true; btn.textContent = 'Lançando…';
    try {
      const data = await mensInvoke({ action: 'charge', athleteId: a.id, ...(preset?.shortfallOf ? { shortfallOf: preset.shortfallOf } : {}), description: desc, valueCents: cents, dueDate, method: $('#msCMethod').value,
        referenceMonth: $('#msCRef').value ? `${$('#msCRef').value}-01` : null, applyRules: $('#msCRules').checked, payerOverrideReason: $('#msCReason').value.trim(),
        payer: { name: $('#msCName').value.trim(), cpfCnpj: doc, email: $('#msCEmail').value.trim(), phone: digits($('#msCPhone').value) } });
      closeDialog(); await mensLoad(true);
      toast('Cobrança lançada.');
      if (data?.id) { MV.tab = 'charges'; render(); mensChargeDetail(data.id); }
    } catch (e) {
      err.textContent = e.message; btn.disabled = false; btn.innerHTML = `${icon('check')} Lançar cobrança`;
      if (/quem paga não é o do atleta|CPF de quem paga não é/.test(e.message)) { $('#msCReasonBox')?.classList.remove('hide'); $('#msCReason')?.focus(); }
    }
  };
}

/* ─── Página ─── */
function renderBilling() {
  if (!MENS.loaded && !MENS.loading) mensLoad();
  if (!MV.year) MV.year = SEASON.year;
  // Sem faixa própria para os botões: as ações dividem a linha com as abas (abas à esquerda, ações à direita)
  const actions = `<div class="ms-topbar-actions"><button class="btn" data-act="ms-reload" title="Atualizar" aria-label="Atualizar">${icon('refresh')}</button><button class="btn" data-act="ms-new-sub" data-edit>${icon('calendar')} Nova mensalidade</button><button class="btn primary" data-act="ms-new-charge" data-edit>${icon('plus')} Nova cobrança</button></div>`;
  const head = `${viewBanner('billing')}<h1 class="sr">Mensalidades</h1>`;
  if (!MENS.loaded) return `${head}<div class="ms-topbar"><span></span>${actions}</div>${MENS.error ? `<div class="banner warn">${icon('alert')}<span>${esc(MENS.error)}</span></div>` : '<div class="panel panel-pad muted">Carregando mensalidades…</div>'}`;
  const m = mensModel();
  const lateN = new Set(m.charges.filter(ch => MC.isOverdue(ch, m.today)).map(ch => ch.athlete_id)).size;
  const pkN = typeof billPkPending === 'function' ? billPkPending().length : 0;
  const tabs = `<nav class="ms-tabs" role="tablist" aria-label="Seções de mensalidades">${MENS_TABS.map(([id, l, ic]) => `<button role="tab" aria-selected="${MV.tab === id}" class="${MV.tab === id ? 'on' : ''}" data-act="ms-tab" data-tab="${id}">${icon(ic)}<span>${l}</span>${id === 'charges' && lateN ? `<i class="ms-badge">${lateN}</i>` : ''}${id === 'packages' && pkN ? `<i class="ms-badge">${pkN}</i>` : ''}</button>`).join('')}</nav>`;
  const warn = MENS.warnings.length ? `<div class="banner note">${icon('info')}<span>Parte dos dados ainda não está disponível (${esc(MENS.warnings.join(', '))}). O restante da página funciona normalmente.</span></div>` : '';
  const body = MV.tab === 'charges' ? mensCharges(m) : MV.tab === 'packages' ? `<section class="panel ms-panel">${billPackagesBody()}</section>` : MV.tab === 'settings' ? mensSettingsTab() : MV.tab === 'plans' ? mensPlansTab() : MV.tab === 'reports' ? mensReportsTab(m) : mensOverview(m);
  requestAnimationFrame(mensStickySync);
  // Abas no alto; o resumo (cartões de números) só na Visão geral, onde ele é o assunto
  return `${head}<div class="ms-topbar">${tabs}${actions}</div>${MENS.error ? `<div class="banner warn">${icon('alert')}<span>${esc(MENS.error)}</span></div>` : ''}${warn}${MV.tab === 'overview' ? mensKpis(m) : ''}${body}`;
}
// O cabeçalho da tabela fica preso logo abaixo da barra de filtros: a altura dela muda com a largura da tela
function mensStickySync() {
  document.querySelectorAll('.ms-panel').forEach(p => { const s = p.querySelector('.ms-stick'); p.style.setProperty('--ms-fh', `${s ? s.offsetHeight : 0}px`); });
}
window.addEventListener('resize', () => { if (S.page === 'billing') mensStickySync(); });

/* ─── Eventos ─── */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act^="ms-"]');
  if (!el || (S.page !== 'billing' && !(S.page === 'messaging' && el.dataset.act === 'ms-cfg-save') && !el.closest('dialog'))) return;
  if (el.hasAttribute('data-edit') && (!canEdit('billing') || (typeof archiveActive === 'function' && archiveActive()))) return; // main.js já avisa
  if (S.previewRole && PREVIEW_WRITE_ACTIONS.has(el.dataset.act)) return;
  const a = el.dataset.act, id = el.dataset.id;
  if (el.tagName === 'A') return;
  e.preventDefault();
  switch (a) {
    case 'ms-tab': MV.tab = el.dataset.tab; return render();
    case 'ms-more-filters': MV.moreFilters = !MV.moreFilters; return render();
    case 'ms-legend': MV.legend = !MV.legend; return render();
    case 'ms-reload': MENS_MODEL = null; MENS.offers = null; return mensLoad(true).then(() => toast('Mensalidades atualizadas.'));
    case 'ms-year': MV.year = Number(el.dataset.y); MV.f.month = ''; MV.c.month = ''; return render();
    case 'ms-month': MV.f.month = MV.f.month === el.dataset.m ? '' : el.dataset.m; MV.f.status = ''; return render();
    case 'ms-more': MV.limit += LIST_STEP; return render();
    case 'ms-clear': MV.q = ''; Object.keys(MV.f).forEach(k => { MV.f[k] = ''; }); MV.group = ''; return render();
    case 'ms-goto-late': MV.tab = 'charges'; MV.c.status = 'late'; return render();
    case 'ms-cmonth': MV.c.month = el.dataset.m; if (['late', 'shortfall'].includes(MV.c.status)) MV.c.status = 'open'; return render();
    case 'ms-cstatus': MV.c.status = MV.c.status === el.dataset.v && ['late', 'shortfall'].includes(el.dataset.v) ? 'open' : el.dataset.v; return render();
    case 'ms-shortfall-charge': { const ch = mensFindCharge(id); if (!ch) return; closeDialog(); return mensNewCharge(ch.athlete_id, { shortfallOf: ch.id, cents: ch.shortfall_cents, description: mensShortfallDesc(ch), ref: MC.monthKey(ch) }); }
    case 'ms-shortfall-waive': closeDialog(); return mensShortfallWaive(id);
    case 'ms-charge': return mensChargeDetail(id);
    case 'ms-athlete': return mensAthleteDetail(id);
    case 'ms-wa': e.stopPropagation(); return mensWhatsapp(id, el);
    case 'ms-copy-pix': return mensCopyPix(id, el);
    case 'ms-new-charge': return mensNewCharge(el.dataset.athlete || '');
    case 'ms-new-sub': closeDialog(); return billingForm();
    case 'ms-cancel-charge': return mensCancelCharge(id, el);
    case 'ms-export-grid': return mensExportGrid();
    case 'ms-export-charges': return mensExportCharges();
    default: if (typeof mensConfigAction === 'function') return mensConfigAction(a, el, e);
  }
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || !e.target.matches?.('tr.ms-crow')) return;
  e.preventDefault(); mensChargeDetail(e.target.dataset.id);
});
document.addEventListener('change', e => {
  if (S.page !== 'billing') return;
  const t = e.target;
  if (t.dataset.msFilter) { MV.f[t.dataset.msFilter] = t.value; if (t.dataset.msFilter === 'month') MV.f.status = ''; MV.limit = LIST_STEP; return render(); }
  if (t.matches('[data-ms-group]')) { MV.group = t.value; return render(); }
  if (t.matches('[data-ms-ckind]')) { MV.c.kind = t.value; return render(); }
  if (t.matches('[data-ms-csort]')) { MV.c.sort = t.value; return render(); }
});
document.addEventListener('input', e => {
  const id = e.target.id; if (id !== 'msQ' && id !== 'msCQ') return;
  if (id === 'msQ') MV.q = e.target.value; else MV.c.q = e.target.value;
  const pos = e.target.selectionStart; render();
  const q = $('#' + id); if (q) { q.focus(); q.setSelectionRange(pos, pos); }
});

async function mensCancelCharge(id, el) {
  const ch = mensFindCharge(id); if (!ch) return;
  if (!(await confirmBox({ title: 'Cancelar esta cobrança?', text: `${ch.description || 'Cobrança avulsa'} · ${money(ch.value_cents || 0)}. Ela é removida no Asaas e deixa de poder ser paga.`, ok: 'Cancelar cobrança', danger: true }))) return;
  loadingBtn(el, true);
  try { await mensInvoke({ action: 'charge_cancel', paymentId: ch.id }); closeDialog(); await mensLoad(true); toast('Cobrança cancelada.'); }
  catch (e) { toast(e.message, true); }
  loadingBtn(el, false);
}

/* ─── Exportações rápidas (as completas estão em Relatórios) ─── */
function mensExportGrid() {
  const m = mensModel(), rows = mensFiltered(m.rows);
  const out = [['Atleta', 'Responsável', 'Equipe', 'Núcleo', 'Técnico', 'Plano', 'Forma de pagamento', ...MC.MONTHS.map(x => `${x}/${m.year}`), 'Pago no ano (R$)', 'Em aberto (R$)', 'Em atraso (R$)', 'Maior atraso (dias)']];
  rows.forEach(r => out.push([r.a.name, r.minor ? r.a.parentName || '' : '', teamOf(r.a.teamId)?.name || '', nucleusOf(r.nucleus)?.name || '', r.coaches.map(mensCoachName).join(', '), mensPlanName(r.a), MENS_METHOD[r.method],
    ...r.states.map(s => MC.TILE[s.state][0]), MC.centsCell(r.paidYear), MC.centsCell(r.openCents), MC.centsCell(r.lateCents), r.maxLate || '']));
  download(`mensalidades-${m.year}-mes-a-mes-${m.today}.csv`, MC.csv(out));
}
function mensExportCharges() {
  const m = mensModel(), list = mensChargeRows(m);
  const out = [['Atleta', 'Responsável', 'Telefone', 'Equipe', 'Tipo', 'Descrição', 'Competência', 'Vencimento', 'Dias desde o vencimento', 'Valor (R$)', 'Líquido (R$)', 'Forma', 'Situação', 'Pago em', 'Hora do pagamento', 'Fatura']];
  list.forEach(({ ch, r }) => out.push([r.a.name, r.minor ? r.a.parentName || '' : '', fmtPhone(r.phone || ''), teamOf(r.a.teamId)?.name || '', MC.KIND[ch.kind] || ch.kind, ch.description || '', MC.monthKey(ch), mensDate(ch.due_date),
    MC.daysLate(ch, m.today) || '', MC.centsCell(ch.value_cents), MC.centsCell(ch.net_cents), mensMethodShort(ch), mensChargeTag(ch, m.today).replace(/<[^>]+>/g, ''), ch.paid_at ? mensDate(ch.paid_at) : '', MC.paidTime(ch), ch.invoice_url || '']));
  download(`cobrancas-${MV.c.status === 'late' ? 'inadimplentes' : MV.c.month || mensChargeDefaultMonth(m)}-${m.today}.csv`, MC.csv(out));
}
