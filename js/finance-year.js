/* Financeiro · visão anual do ciclo (Anual é o padrão; Mensal abre o seletor de mês ao lado).
   Doze cards, um por mês, e abaixo o detalhamento do ciclo: receita prevista e recebida, custos (folha dos técnicos,
   custos fixos e compras), resultado, inadimplência, caixa e ponto de equilíbrio, mais os sinais que pedem decisão.
   O modelo vem de fyModel(): meses passados são realizados, o mês corrente é misto e os futuros são previsão. */
'use strict';

const FY_LIMIT = { late: 0.05, runway: 2 };
// Dados do ciclo: receita prevista (finance_year_plan, migração 112) e custos cadastrados (finance_costs).
// Regra da receita prevista (10/12/2026): só rematrículas concluídas e matrículas pelo chat já pagas para o ciclo
// (desde 1º/12 do ano anterior a matrícula entra direto no ciclo; o que pagou é o 1º mês de treino).
const FY = { year: null, plan: null, loading: false, at: 0, error: '' };
async function fyLoad() {
  if (FY.loading || typeof financeDbClient !== 'function') return;
  const year = Number(SEASON.year); FY.loading = true;
  try {
    const db = financeDbClient();
    const [plan, costs] = await Promise.all([db.rpc('finance_year_plan', { p_year: year }),
      db.from('finance_costs').select('id,kind,category,description,amount_cents,from_month,to_month,month,scope,note').eq('season', year)]);
    if (plan.error) throw plan.error;
    if (costs.error) throw costs.error;
    const mk = d => (d ? String(d).slice(0, 7) : '');
    COSTS.splice(0, COSTS.length, ...costs.data.map(c => ({ id: c.id, kind: c.kind, cat: c.category, desc: c.description, amount: c.amount_cents,
      from: mk(c.from_month), to: mk(c.to_month), month: mk(c.month), scope: c.scope || '', note: c.note || '' })));
    FY.plan = plan.data; FY.year = year; FY.error = ''; FY.at = Date.now();
  } catch (e) { FY.error = e?.message || 'Falha ao ler o ciclo'; }
  finally { FY.loading = false; }
  if (typeof render === 'function' && ['finance', 'costs'].includes(S.page)) render();
}
function fyEnsure() { if (!FY.loading && (FY.year !== Number(SEASON.year) || Date.now() - FY.at > 120000) && !(FY.error && Date.now() - FY.at < 60000)) { FY.at = Date.now(); fyLoad(); } }

// Folha prevista de um mês: grade do ciclo de cada equipe × valor da hora do técnico principal, só nos dias de treino
// (fora do recesso e sem treino cancelado)
function fyPayrollForecast(key) {
  const y = Number(key.slice(0, 4)), m = Number(key.slice(5, 7)), last = new Date(y, m, 0).getDate();
  let cents = 0;
  TEAMS.filter(t => t.active !== false && t.coach).forEach(t => {
    const c = coachOf(t.coach); if (!c || !(c.rate > 0)) return;
    for (let d = 1; d <= last; d++) {
      const ds = `${key}-${pad(d)}`;
      if ((typeof teamTrainsOn === 'function' && !teamTrainsOn(t, ds)) || (t.cancelled || []).includes(ds)) continue;
      const dow = new Date(y, m - 1, d).getDay();
      (t.schedule || []).filter(s => s.day === dow).forEach(s => { cents += Math.round(c.rate * hoursBetween(s.start, s.end)); });
    }
  });
  return cents;
}
// Folha de um mês: paga (valor pago), mês já com lançamentos (valor da Folha) ou a previsão pela grade
function fyPayroll(key, state) {
  const rows = typeof payCoach === 'function' ? payPeople().map(c => payCoach(c.id, key)).filter(r => r.state !== 'idle') : [];
  const total = rows.reduce((n, r) => n + r.total, 0), paid = rows.length > 0 && rows.every(r => r.state === 'paid');
  if (paid) return { cents: total, paid: true };
  if (state === 'closed' && total > 0) return { cents: total, paid: false };
  // A previsão pela grade é só dos técnicos; o Marketing entra pelo realizado (126)
  const mk = rows.filter(r => r.mk).reduce((n, r) => n + r.total, 0);
  return { cents: Math.max(total - mk, fyPayrollForecast(key)) + mk, paid: false };
}

function fyBuild() {
  if (!FY.plan || FY.year !== Number(SEASON.year)) return null;
  const year = Number(SEASON.year), now = monthKey(TODAY), today = ymd(TODAY);
  const pays = (typeof FA !== 'undefined' && FA.feed?.payments) || [];
  const paid = pays.filter(p => FA_PAID.has(p.status) && p.paid), net = p => p.net_cents ?? p.value_cents ?? 0;
  // Mês da cobrança: a competência; a matrícula paga antes do ciclo (desde 1º/12) é o 1º mês de treino, em janeiro (113)
  const monthOf = p => (p.reference_month ? faMonth(p.reference_month) : p.kind === 'matricula' && faMonth(p.paid) < `${year}-01` ? `${year}-01` : faMonth(p.paid));
  const manualOut = FIN_MANUAL.filter(r => r.type === 'out' && r.cat !== 'Folha técnica' && r.cat !== 'Folha marketing');
  const months = (FY.plan.months || []).map(pm => {
    const key = pm.month, state = key < now ? 'closed' : key === now ? 'current' : 'future';
    const pr = fyPayroll(key, state);
    return { key, state, expected: pm.expected_cents || 0, paying: pm.paying || 0,
      received: paid.filter(p => monthOf(p) === key).reduce((n, p) => n + net(p), 0),
      overdue: pays.filter(p => faIsDebt(p) && faMonth(p.due) === key && String(p.due).slice(0, 10) < today).reduce((n, p) => n + (p.value_cents || 0), 0),
      payroll: pr.cents, payrollPaid: pr.paid,
      fixed: COSTS.filter(c => c.kind !== 'once').reduce((n, c) => n + costIn(c, key), 0),
      oneOff: COSTS.filter(c => c.kind === 'once').reduce((n, c) => n + costIn(c, key), 0) + manualOut.filter(r => faMonth(r.date) === key).reduce((n, r) => n + r.amount, 0),
      recess: false };
  });
  const withPaying = months.filter(m => m.paying > 0), cur = months.find(m => m.key === now) || withPaying[0];
  const ticket = withPaying.length ? Math.round(withPaying.reduce((n, m) => n + m.expected, 0) / withPaying.reduce((n, m) => n + m.paying, 0)) : 0;
  return { year, months, balance: (typeof FA !== 'undefined' && FA.feed?.balance_cents) || 0, paying: cur?.paying || 0, ticket,
    before: paid.filter(p => monthOf(p) < `${year}-01`).reduce((n, p) => n + net(p), 0),
    pipeline: { pending: FY.plan.pending?.athletes || 0, pendingMonthly: FY.plan.pending?.monthly_cents || 0 } };
}
let FY_SOURCE = fyBuild; // a prévia local troca por dados de exemplo
const fyModel = () => (typeof FY_SOURCE === 'function' ? FY_SOURCE() : null);
const fyScope = () => (S.fin.scope === 'month' ? 'month' : 'year');
const fyCap = s => s.charAt(0).toUpperCase() + s.slice(1);
const fyMonth = k => MONTHS[Number(k.slice(5, 7)) - 1];
const fyPct = (v, d = 1) => `${(v * 100).toLocaleString('pt-BR', { maximumFractionDigits: d })}%`;
const fyK = c => `${c < 0 ? '− ' : ''}${moneyK(Math.abs(c)).replace('R$ ', 'R$ ').replace(' mil', ' mil')}`;
// Partes de um rodapé ("Folha R$ 38,9 mil · fixos …"): cada uma fica inteira na linha, sem valor sozinho na quebra
const fyParts = list => list.map(([l, v]) => `<span class="fy-nw">${l} ${fyK(v)}</span>`).join(' · ');
const fyCost = m => m.payroll + m.fixed + m.oneOff;
// Receita do mês: realizada nos meses fechados; prevista no mês corrente e nos futuros
const fyRevenue = m => (m.state === 'closed' ? m.received : m.expected);
const fyResult = m => fyRevenue(m) - fyCost(m);

// Seletor do topo: Anual | Mensal. No Mensal, o seletor de mês sai de trás do seletor, à direita, com setas < > para passar o mês
function fyMonthStep(d) {
  const list = faMonths().slice().sort(), i = list.indexOf(S.fin.month), k = list[i + d];
  if (k) { S.fin.month = k; render(); }
}
function fyScopeControls(options) {
  const month = fyScope() === 'month', anim = S.fin.scopeAnim && month ? ' opening' : '';
  S.fin.scopeAnim = false;
  const list = month ? faMonths().slice().sort() : [], i = list.indexOf(S.fin.month);
  return `<div class="fy-scope ph-context${month ? ' is-month' : ''}${anim}">
    <div class="fy-toggle" role="radiogroup" aria-label="Período">
      <button type="button" role="radio" aria-checked="${!month}" class="${month ? '' : 'on'}" data-act="fin-scope" data-v="year">${icon('chart')}<span>Anual</span></button>
      <button type="button" role="radio" aria-checked="${month}" class="${month ? 'on' : ''}" data-act="fin-scope" data-v="month">${icon('calendar')}<span>Mensal</span></button>
    </div>${month ? `<div class="fy-month">
      <button type="button" class="fy-step" data-act="fin-month-step" data-d="-1" aria-label="Mês anterior" ${i <= 0 ? 'disabled' : ''}>${icon('left')}</button>
      <select id="finMonth" aria-label="Mês">${options}</select>
      <button type="button" class="fy-step" data-act="fin-month-step" data-d="1" aria-label="Próximo mês" ${i < 0 || i >= list.length - 1 ? 'disabled' : ''}>${icon('right')}</button></div>` : ''}</div>`;
}

function fyCard(m) {
  const cost = fyCost(m), rev = fyRevenue(m), res = rev - cost, name = MON[Number(m.key.slice(5, 7)) - 1];
  const tag = { closed: ['Fechado', 'st-ok'], current: ['Em andamento', 'st-info'], future: ['Previsto', ''] }[m.state];
  const got = m.expected ? Math.min(1, m.received / m.expected) : 0;
  const foot = m.state === 'closed' ? (m.expected ? `Atraso <b class="${m.overdue / m.expected > FY_LIMIT.late ? 'bad' : ''}">${fyPct(m.overdue / m.expected)}</b>` : 'Sem cobranças')
    : m.state === 'current' ? `Recebido <b>${fyPct(got, 0)}</b> do previsto`
    : m.recess ? 'Recesso de parte das equipes' : `${m.paying} pagantes previstos`;
  return `<button type="button" class="fy-card is-${m.state} ${res < 0 ? 't-neg' : 't-pos'}" data-act="fy-month" data-k="${m.key}" aria-label="${fyCap(fyMonth(m.key))}: resultado ${m.state === 'closed' ? '' : 'previsto '}${money(res)}. Abrir o mês">
    <span class="fy-card-head"><b>${name}<span class="fy-go" aria-hidden="true">${icon('right')}</span></b><span class="tag nodot ${tag[1]}">${tag[0]}</span></span>
    <span class="fy-card-label">${m.state === 'closed' ? 'Resultado' : 'Resultado previsto'}</span>
    <strong class="fy-card-value ${res < 0 ? 'neg' : 'pos'}">${m.state === 'closed' ? '' : '≈ '}${fyK(res)}</strong>
    <span class="fy-card-line"><span>Receita</span><b>${fyK(rev)}</b></span>
    <span class="fy-card-bar" aria-hidden="true"><i style="width:${m.state === 'future' ? 0 : Math.round(got * 100)}%"></i></span>
    <span class="fy-card-line"><span>Custos</span><b>${fyK(cost)}</b></span>
    <span class="fy-card-foot">${foot}</span>
  </button>`;
}

function fyTotals(M) {
  const sum = (list, f) => list.reduce((n, m) => n + f(m), 0);
  const closed = M.months.filter(m => m.state === 'closed'), due = M.months.filter(m => m.state !== 'future');
  const expected = sum(M.months, m => m.expected), received = sum(M.months, m => m.received);
  const payroll = sum(M.months, m => m.payroll), fixed = sum(M.months, m => m.fixed), oneOff = sum(M.months, m => m.oneOff);
  const cost = payroll + fixed + oneOff, result = sum(M.months, fyResult);
  const dueExpected = sum(due, m => m.expected), overdue = sum(due, m => m.overdue);
  const monthlyCost = cost / 12, ticket = M.ticket || 1;
  return { closed, expected, received, payroll, fixed, oneOff, cost, result, margin: expected ? result / expected : 0,
    lateRate: dueExpected ? overdue / dueExpected : 0, overdue, monthlyCost, runway: monthlyCost ? M.balance / monthlyCost : 0,
    breakEven: Math.ceil(monthlyCost / ticket), payrollShare: expected ? payroll / expected : 0 };
}

// Sinais que pedem decisão agora: cada um diz o que acontece e quando
function fySignals(M, T) {
  const out = [], neg = M.months.filter(m => m.state !== 'closed' && fyResult(m) < 0);
  if (M.pipeline && M.pipeline.pending > 0) out.push(['warn', 'Receita ainda não garantida', `${M.pipeline.pending} atletas ativos ainda sem rematrícula concluída. Ficam fora da previsão até concluírem; juntos, somam até ${fyK(M.pipeline.pendingMonthly)} por mês.`]);
  if (neg.length) out.push(['bad', neg.length === M.months.length ? 'Todos os meses fecham no vermelho' : `${neg.length === 1 ? 'Um mês fecha' : `${neg.length} meses fecham`} no vermelho`, `${neg.length === M.months.length ? 'Em todo o ciclo' : neg.map(m => fyCap(fyMonth(m.key))).join(', ').replace(/, ([^,]*)$/, ' e $1')}, os custos passam a receita prevista. Planeje o caixa antes.`]);
  if (T.lateRate > FY_LIMIT.late) out.push(['bad', `Inadimplência de ${fyPct(T.lateRate)}`, `Acima do limite de ${fyPct(FY_LIMIT.late, 0)}. ${fyK(T.overdue)} vencidos e não pagos no ciclo.`]);
  if (T.runway < FY_LIMIT.runway) out.push(['warn', `Caixa para ${T.runway.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mês`, `O saldo cobre menos de ${FY_LIMIT.runway} meses de custos. Evite compras grandes até o próximo recebimento.`]);
  if (M.paying < T.breakEven) out.push(['bad', 'Abaixo do ponto de equilíbrio', `São ${M.paying} pagantes; o ciclo pede ao menos ${T.breakEven} para cobrir os custos.`]);
  if (!out.length) out.push(['ok', 'Nada pede ação agora', 'Receita, custos, inadimplência e caixa dentro dos limites.']);
  return out;
}

function fyChart(M) {
  const W = 760, H = 230, pad = { l: 8, r: 8, t: 24, b: 26 }, n = M.months.length, gw = (W - pad.l - pad.r) / n, bw = Math.min(18, gw * 0.3);
  const max = Math.max(1, ...M.months.map(m => Math.max(m.expected, m.received, fyCost(m))));
  const y = v => pad.t + (H - pad.t - pad.b) * (1 - v / max), h = v => (H - pad.t - pad.b) * (v / max);
  let acc = 0; const accs = M.months.map(m => (acc += fyResult(m)));
  const aLo = Math.min(0, ...accs), aHi = Math.max(1, ...accs), ay = v => pad.t + (H - pad.t - pad.b) * (1 - (v - aLo) / (aHi - aLo));
  const bars = M.months.map((m, i) => {
    const x = pad.l + gw * i + gw / 2, rx = x - bw - 2, cx = x + 2, cost = fyCost(m), fut = m.state === 'future';
    const rev = m.state === 'closed' ? `<rect class="fy-b-rev" x="${rx}" y="${y(m.received)}" width="${bw}" height="${h(m.received)}" rx="3"/>`
      : `<rect class="fy-b-exp" x="${rx}" y="${y(m.expected)}" width="${bw}" height="${h(m.expected)}" rx="3"/>${m.received ? `<rect class="fy-b-rev" x="${rx}" y="${y(m.received)}" width="${bw}" height="${h(m.received)}" rx="3"/>` : ''}`;
    return `<g><title>${fyCap(fyMonth(m.key))}: receita ${money(fyRevenue(m))}, custos ${money(cost)}, resultado ${money(fyResult(m))}</title>${rev}<rect class="fy-b-cost${fut ? ' fut' : ''}" x="${cx}" y="${y(cost)}" width="${bw}" height="${h(cost)}" rx="3"/><text x="${x}" y="${H - 8}" text-anchor="middle">${MON[i]}</text></g>`;
  }).join('');
  const pts = accs.map((v, i) => `${pad.l + gw * i + gw / 2},${ay(v)}`).join(' ');
  const last = accs.length - 1;
  return `<svg class="fy-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Receita e custos por mês, com o resultado acumulado do ciclo">
    <line class="fy-zero" x1="${pad.l}" x2="${W - pad.r}" y1="${ay(0)}" y2="${ay(0)}"/>${bars}
    <polyline class="fy-acc" points="${pts}"/>${accs.map((v, i) => `<circle class="fy-acc-dot${M.months[i].state === 'future' ? ' fut' : ''}" cx="${pad.l + gw * i + gw / 2}" cy="${ay(v)}" r="3.5"/>`).join('')}
    <text class="fy-acc-label" x="${pad.l + gw * last + gw / 2 - 8}" y="${last && accs[last] < accs[last - 1] ? ay(accs[last]) + 18 : Math.max(12, ay(accs[last]) - 9)}" text-anchor="end">${fyK(accs[last])}</text></svg>
    <div class="fy-legend"><span><i class="rev"></i>Recebido</span><span><i class="exp"></i>Receita prevista</span><span><i class="cost"></i>Custos</span><span><i class="acc"></i>Resultado acumulado</span></div>`;
}

function fyTable(M, T) {
  let acc = 0;
  const row = m => { const r = fyResult(m); acc += r; return `<tr class="is-${m.state}" data-act="fy-month" data-k="${m.key}"><td><b>${fyCap(fyMonth(m.key))}</b>${m.state === 'current' ? ' <span class="tag nodot st-info">agora</span>' : ''}</td>
    <td class="num">${money(m.expected)}</td><td class="num">${m.state === 'future' ? '<span class="muted">—</span>' : money(m.received)}</td><td class="num">${m.state === 'future' ? '<span class="muted">—</span>' : m.overdue ? `<span class="bad">${money(m.overdue)}</span>` : money(0)}</td>
    <td class="num">${money(m.payroll)}${m.payrollPaid ? '' : '<small class="muted"> prev.</small>'}</td><td class="num">${money(m.fixed + m.oneOff)}</td>
    <td class="num"><b class="${r < 0 ? 'bad' : ''}">${money(r)}</b></td><td class="num ${acc < 0 ? 'bad' : ''}">${money(acc)}</td></tr>`; };
  return `<div class="table-wrap"><table class="fy-table"><thead><tr><th>Mês</th><th class="num">Receita prevista</th><th class="num">Recebido</th><th class="num">Em atraso</th><th class="num">Folha</th><th class="num">Custos e compras</th><th class="num">Resultado</th><th class="num">Acumulado</th></tr></thead>
    <tbody>${M.months.map(row).join('')}</tbody>
    <tfoot><tr><td><b>Ciclo ${M.year}</b></td><td class="num"><b>${money(T.expected)}</b></td><td class="num"><b>${money(T.received)}</b></td><td class="num"><b>${money(T.overdue)}</b></td><td class="num"><b>${money(T.payroll)}</b></td><td class="num"><b>${money(T.fixed + T.oneOff)}</b></td><td class="num"><b class="${T.result < 0 ? 'bad' : ''}">${money(T.result)}</b></td><td></td></tr></tfoot></table></div>
    <p class="hint fy-note">Receita prevista: só rematrículas concluídas e atletas novos que já pagaram a matrícula (desde dezembro de ${M.year - 1} entram direto em ${M.year}; o valor pago é o primeiro mês). Meses fechados mostram o que entrou; o mês corrente e os seguintes, a previsão. Folha marcada como “prev.” ainda não foi paga: vem da grade de treinos e do valor da hora de cada técnico.${M.before ? ` ${money(M.before)} recebidos antes do ciclo (taxas de rematrícula e cobranças de ${M.year - 1}) não entram nos meses.` : ''}</p>`;
}

// Para onde vai cada R$ 100 da receita prevista
function fyMix(T) {
  const base = Math.max(T.expected, T.cost) || 1;
  const parts = [['Folha de pagamento', T.payroll, 'pay'], ['Custos fixos', T.fixed, 'fix'], ['Compras', T.oneOff, 'one'], ['Resultado', Math.max(0, T.result), 'res']];
  return `<div class="fy-mix" role="img" aria-label="Composição da receita prevista">${parts.map(([l, v, c]) => v > 0 ? `<span class="${c}" style="flex:${v}" title="${l}: ${money(v)}"></span>` : '').join('')}</div>
    <div class="fy-mix-legend">${parts.map(([l, v, c]) => `<div><i class="${c}"></i><span>${l}</span><b>${fyPct(v / base, 0)}</b><small>${money(v)}</small></div>`).join('')}</div>`;
}

function fyKpi(label, value, foot, iconName, tone = '') {
  return `<div class="kpi fy-kpi ${tone}">${kpiIcon(iconName)}${metricInfo(label)}<div class="kpi-label">${label}</div><div class="kpi-value">${value}</div><div class="kpi-foot">${foot}</div></div>`;
}

function fyYearHtml() {
  fyEnsure();
  const M = fyModel();
  if (!M) return `<div class="panel-pad">${FY.error ? emptyState('Não foi possível ler o ciclo', esc(FY.error)) : '<p class="muted">Carregando o ciclo…</p>'}</div>`;
  // Entrada em cascata só quando os cards aparecem (troca de visão ou de página), não a cada atualização dos dados
  const fyEnter = document.querySelector('.fy-cards') ? '' : ' entering';
  const T = fyTotals(M), sig = fySignals(M, T), got = T.expected ? T.received / T.expected : 0;
  const runway = T.runway.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  return `<div class="panel-pad fy">
    <div class="fy-cards${fyEnter}">${M.months.map((m, i) => fyCard(m).replace('<button ', `<button style="--i:${i}" `)).join('')}</div>
    <h2 class="fy-h">Ciclo ${M.year}</h2>
    <div class="fy-kpis">
      ${fyKpi('Receita do ciclo', `${fyK(T.received)} <small>de ${fyK(T.expected)}</small>`, `<span class="fy-kbar"><i style="width:${Math.round(got * 100)}%"></i></span>${fyPct(got, 0)} recebido até agora`, 'trend')}
      ${fyKpi('Custos do ciclo', fyK(T.cost), fyParts([['Folha', T.payroll], ['fixos', T.fixed], ['compras', T.oneOff]]), 'wallet')}
      ${fyKpi('Resultado previsto', `<span class="${T.result < 0 ? 'bad' : ''}">${fyK(T.result)}</span>`, T.result < 0 ? `Custos passam a receita prevista em ${fyK(-T.result)}` : `Margem de ${fyPct(T.margin, 0)} sobre a receita prevista`, 'chart', T.result < 0 ? 'is-bad' : '')}
      ${fyKpi('Inadimplência', fyPct(T.lateRate), `${fyK(T.overdue)} vencidos e não pagos · limite ${fyPct(FY_LIMIT.late, 0)}`, 'alert', T.lateRate > FY_LIMIT.late ? 'is-bad' : '')}
      ${fyKpi('Caixa', fyK(M.balance), `Saldo no Asaas · cobre ${runway} ${T.runway >= 1 && T.runway < 2 ? 'mês' : 'meses'} de custos`, 'money', T.runway < FY_LIMIT.runway ? 'is-warn' : '')}
      ${fyKpi('Ponto de equilíbrio', `${T.breakEven} <small>atletas</small>`, `Pagantes hoje: ${M.paying} · ticket médio ${money(M.ticket)}`, 'users', M.paying < T.breakEven ? 'is-bad' : '')}
    </div>
    <div class="fy-split">
      <section class="panel"><div class="panel-head"><div><h2>Receita e custos por mês</h2><div class="sub">Barras: receita e custos · linha: resultado acumulado do ciclo</div></div></div><div class="panel-pad">${fyChart(M)}</div></section>
      <section class="panel"><div class="panel-head"><div><h2>Pede atenção</h2><div class="sub">O que decidir agora para não faltar caixa</div></div></div><div class="panel-pad fy-signals">${sig.map(([t, h, p]) => `<div class="fy-signal ${t}">${icon(t === 'ok' ? 'check' : 'alert')}<div><b>${h}</b><p>${p}</p></div></div>`).join('')}</div></section>
    </div>
    <section class="panel mt"><div class="panel-head"><div><h2>Para onde vai a receita</h2><div class="sub">Receita prevista do ciclo, dividida entre os custos e o resultado</div></div><button class="btn sm" data-act="go-costs">${icon('wallet')} Ver custos</button></div><div class="panel-pad">${fyMix(T)}</div></section>
    <section class="panel mt"><div class="panel-head"><div><h2>Mês a mês</h2><div class="sub">Clique em um mês para abrir o detalhe</div></div></div>${fyTable(M, T)}</section>
  </div>`;
}
