/* Financeiro do ciclo 2027: tudo vem do Asaas, sem importar relatórios (migração 108, finance_asaas_feed).
   - Cobranças: billing_payments, atualizada na hora pelo aviso do Asaas, mais a cópia de /payments (data de crédito, líquido,
     cobranças criadas direto no Asaas).
   - Extrato e saldo: a cópia de /financialTransactions, que roda de hora em hora e também ao abrir o Financeiro (só leitura).
   O ciclo 2026 continua com os relatórios do Tecnofit (finance-reports.js), como histórico.
   Para o resto do Huddle (início, sino, contador do menu), os dados do Asaas são montados em FIN_REPORTS no mesmo formato
   dos relatórios do Tecnofit; a página do Financeiro usa as telas abaixo. */
'use strict';

const FA = { feed: null, loadedAt: 0, loading: false, error: '', syncing: false, timer: null };
const FA_SINCE = '2026-12';
const FA_PAID = new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH']);
const FA_OPEN = new Set(['PENDING', 'OVERDUE']);
const FA_METHOD = { PIX: 'Pix', BOLETO: 'Boleto', CREDIT_CARD: 'Cartão de crédito', DEBIT_CARD: 'Cartão de débito', UNDEFINED: 'A escolher' };
const FA_STATUS = {
  RECEIVED: ['Recebido', 'st-ok'], CONFIRMED: ['Confirmado, aguardando crédito', 'st-info'], RECEIVED_IN_CASH: ['Recebido em dinheiro', 'st-ok'],
  PENDING: ['A vencer', 'st-info'], OVERDUE: ['Vencido', 'st-bad'], REFUNDED: ['Estornado', 'st-warn'], REFUND_REQUESTED: ['Estorno pedido', 'st-warn'],
  REFUND_IN_PROGRESS: ['Estorno em andamento', 'st-warn'], DELETED: ['Removida', 'st-warn'], CHARGEBACK_REQUESTED: ['Contestação', 'st-bad']
};

// No ciclo 2027 em diante, o Financeiro é do Asaas
const finAsaasLens = () => typeof SEASON !== 'undefined' && Number(SEASON.year) >= 2027;
const faMonth = iso => String(iso || '').slice(0, 7);
const faDate = iso => iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '—';
const faMonthName = key => { const [y, m] = String(key).split('-').map(Number); return `${MONTHS[m - 1]}/${y}`; };
// Recorte da tela: '2027' (ano, visão Anual) ou '2027-03' (mês, visão Mensal)
const faIn = (iso, key) => (String(key).length === 4 ? String(iso || '').startsWith(key) : faMonth(iso) === key);
const faWhen = key => (String(key).length === 4 ? `no ciclo ${key}` : `em ${monthLabel(key)}`);
const faDays = iso => Math.max(0, Math.round((TODAY - parseYmd(String(iso).slice(0, 10))) / 864e5));

// Nome do que foi cobrado, igual para todas as telas. "Mensalidade…" entra nos alertas de atraso.
function faItem(p) {
  const mes = p.reference_month ? ` de ${faMonthName(faMonth(p.reference_month))}` : '';
  if (p.kind === 'mensalidade' || (!p.kind && p.subscription)) return `Mensalidade${mes}`;
  if (p.kind === 'pacote') return `Pacote de mensalidades${p.package ? ` (${p.package})` : ''}`;
  if (p.kind === 'matricula') return 'Mensalidade proporcional (1ª, matrícula pelo chat)';
  if (p.kind === 'rematricula') return p.is_new ? '1ª mensalidade (matrícula do zero)' : 'Taxa de rematrícula';
  if (p.kind === 'debito') return 'Quitação de mensalidades de 2026';
  if (p.kind === 'avulsa') return p.description || 'Cobrança avulsa';
  if (p.kind === 'peneira') return 'Inscrição na peneira';
  return p.description || (p.origin === 'asaas' ? 'Cobrança criada no Asaas' : 'Cobrança');
}
// Grupo do fluxo de caixa
function faGroup(p) {
  if (p.kind === 'mensalidade' || (!p.kind && p.subscription)) return 'Mensalidades';
  if (p.kind === 'pacote') return 'Pacotes';
  if (p.kind === 'matricula' || (p.kind === 'rematricula' && p.is_new)) return '1ª mensalidade de recém-matriculados';
  if (p.kind === 'rematricula') return 'Taxas de rematrícula';
  if (p.kind === 'debito') return 'Quitação de 2026';
  if (p.kind === 'peneira') return 'Inscrições na peneira';
  return 'Outras cobranças';
}
const faIsDebt = p => FA_OPEN.has(p.status) && (p.kind === 'mensalidade' || p.kind === 'pacote' || p.kind === 'matricula' || (!p.kind && p.subscription));

async function finAsaasLoad({ sync = false } = {}) {
  if (FA.loading || typeof financeDbClient !== 'function') return;
  FA.loading = true;
  try {
    const { data, error } = await financeDbClient().rpc('finance_asaas_feed');
    if (error) throw error;
    FA.feed = data; FA.error = ''; FA.loadedAt = Date.now();
  } catch (e) { FA.error = e?.message || 'Falha ao ler os dados do Asaas'; }
  finally { FA.loading = false; }
  if (typeof finApplyLens === 'function') finApplyLens();
  if (typeof render === 'function') render();
  // Extrato com mais de 15 minutos: pede uma cópia nova ao Asaas (só leitura) e lê de novo
  const age = FA.feed?.synced_at ? Date.now() - new Date(FA.feed.synced_at).getTime() : Infinity;
  if (sync && age > 15 * 60000) finAsaasSync(true);
}
async function finAsaasSync(quiet = false) {
  if (FA.syncing) return;
  FA.syncing = true; if (!quiet) render();
  try {
    const { error } = await financeDbClient().functions.invoke('asaas-reconcile', { body: { trigger: 'manual' } });
    if (error) throw error;
    FA.syncing = false;
    await finAsaasLoad();
    if (!quiet) toast('Dados do Asaas atualizados.');
  } catch (e) { FA.syncing = false; if (!quiet) { toast('Não foi possível atualizar agora. Tente de novo em instantes.', true); render(); } }
}
// Enquanto o Financeiro de 2027 está aberto, as cobranças são relidas a cada minuto (o aviso do Asaas já as atualizou no banco)
function finAsaasEnsure() {
  if (!FA.loading && Date.now() - FA.loadedAt > 60000) finAsaasLoad({ sync: true });
  else if (FA.feed && !FA.syncing && Date.now() - new Date(FA.feed.synced_at || 0).getTime() > 15 * 60000) finAsaasSync(true);
  if (!FA.timer) FA.timer = setInterval(() => {
    if (document.visibilityState === 'visible' && S.page === 'finance' && finAsaasLens()) finAsaasLoad({ sync: true });
  }, 60000);
}

// Mesmo formato dos relatórios do Tecnofit, para o início, o sino e o contador do menu
function finAsaasReports() {
  const f = FA.feed;
  if (!f) return null;
  const at = f.synced_at || new Date(FA.loadedAt).toISOString();
  const pays = (f.payments || []).filter(p => faMonth(p.due || p.paid) >= FA_SINCE || p.paid);
  const name = p => p.athlete || p.customer || 'Sem atleta';
  const receivables = pays.filter(p => FA_PAID.has(p.status) && p.paid).map(p => ({
    key: p.id, clientId: p.athlete_id || p.customer || p.id, athleteId: p.athlete_id, name: name(p), item: faItem(p), group: faGroup(p),
    method: FA_METHOD[p.method] || p.method || '', date: String(p.paid).slice(0, 10), creditDate: p.credit || '', gross: p.value_cents || 0,
    fees: Math.max(0, (p.value_cents || 0) - (p.net_cents ?? p.value_cents ?? 0)), net: p.net_cents ?? p.value_cents ?? 0, received: true,
    transaction: p.id, status: p.status, invoice: p.invoice, team: p.team }));
  const open = pays.filter(faIsDebt).map(p => ({
    key: p.id, clientId: p.athlete_id || p.customer || p.id, athleteId: p.athlete_id, name: name(p), clientStatus: '', item: faItem(p),
    dueDates: [p.due], due: p.due, sale: p.value_cents || 0, open: p.value_cents || 0, installments: [{ date: p.due, amount: p.value_cents || 0 }],
    needsReview: false, invoice: p.invoice, team: p.team, status: p.status }));
  const statement = (f.ledger || []).map(l => ({ key: l.id, date: l.date, amount: l.value_cents, type: arType(l.type), client: l.athlete || l.description || '', saleId: l.payment_id || '', balance: l.balance_cents }));
  const byMonth = {};
  receivables.forEach(r => { const m = byMonth[faMonth(r.date)] ||= { month: faMonth(r.date), categories: {}, total: 0 }; m.categories[r.group] = (m.categories[r.group] || 0) + r.gross; m.total += r.gross; });
  const flow = Object.values(byMonth);
  const pack = (type, data) => ({ type, data, count: data.length, at, source: 'asaas' });
  return { receivables: pack('receivables', receivables), open: pack('open', open), statement: pack('statement', statement), flow: pack('flow', flow) };
}

// ---- Página ----------------------------------------------------------------------------------------------
function faMonths() {
  const anchor = seasonAnchorMonth(), set = new Set([anchor]);
  const add = iso => { const k = faMonth(iso); if (k >= FA_SINCE && k <= anchor) set.add(k); };
  (FA.feed?.payments || []).forEach(p => { add(p.paid); add(p.due); });
  (FA.feed?.ledger || []).forEach(l => add(l.date));
  for (let d = new Date(Number(anchor.slice(0, 4)), 0, 1); monthKey(d) <= anchor; d.setMonth(d.getMonth() + 1)) set.add(monthKey(d));
  return [...set].sort().reverse();
}
function faMonthOptions(key) {
  return faMonths().map(k => { const [y, m] = k.split('-').map(Number); return `<option value="${k}" ${k === key ? 'selected' : ''}>${MONTHS[m - 1][0].toUpperCase() + MONTHS[m - 1].slice(1)} ${y}</option>`; }).join('');
}
function faSyncLine() {
  const f = FA.feed, when = f?.synced_at ? new Date(f.synced_at) : null;
  const mins = when ? Math.round((Date.now() - when) / 60000) : null;
  const ago = mins === null ? 'ainda sem cópia' : mins < 1 ? 'agora' : mins < 60 ? `há ${mins} min` : `em ${arWhen(f.synced_at)}`;
  return `<div class="fin-sync small muted">${icon('check')}<span>Dados do Asaas, sem importação. Cobranças atualizadas na hora; extrato e saldo ${ago}.</span>
    <button class="btn sm ghost" data-act="fin-asaas-sync" ${FA.syncing ? 'disabled' : ''}>${FA.syncing ? 'Atualizando…' : 'Atualizar agora'}</button></div>`;
}
function faStatusTag(s) { const [l, c] = FA_STATUS[s] || [s, '']; return `<span class="tag nodot ${c}">${esc(l)}</span>`; }

function faPaidOf(key) { return (FIN_REPORTS.receivables?.data || []).filter(r => faIn(r.date, key)); }
function faRefundsOf(key) { return (FA.feed?.payments || []).filter(p => /^REFUND/.test(p.status) && faIn(p.refunded_at || p.paid || p.due, key)); }

function faSummaryHtml(key) {
  const paid = faPaidOf(key), gross = finSum(paid, 'gross'), fees = finSum(paid, 'fees'), net = finSum(paid, 'net');
  const alerts = finAlertRows(), overdue = finSum(alerts, 'alertAmount');
  const upcoming = finOpenInstallments().filter(r => r.date >= ymd(TODAY)), upcomingMonth = upcoming.filter(r => faMonth(r.date) === key);
  const ledger = (FIN_REPORTS.statement?.data || []).filter(r => faMonth(r.date) === key);
  const groups = {}; paid.forEach(r => { groups[r.group] = (groups[r.group] || 0) + r.gross; });
  const bal = FA.feed?.balance_cents;
  return `<div class="panel-pad"><div class="grid g3 mb">
      ${finKpi('Recebido líquido', money(net), `Bruto ${money(gross)} · taxas ${money(fees)} · ${paid.length} pagamento(s)`, 'trend')}
      ${finKpi('Em atraso', money(overdue), `${new Set(alerts.map(a => a.clientId)).size} atleta(s) · ${alerts.length} cobrança(s) vencida(s)`, 'alert')}
      ${finKpi('A vencer', money(finSum(upcoming, 'amount')), `${upcoming.length} cobrança(s) no prazo${upcomingMonth.length ? ` · ${upcomingMonth.length} em ${monthLabel(key)}` : ''}`, 'clock')}
    </div>
    <div class="split-wide">
      <section class="panel"><div class="panel-head"><div><h2>O que entrou em ${monthLabel(key)}</h2></div></div><div class="panel-pad">
        ${Object.keys(groups).length ? Object.entries(groups).sort((a, b) => b[1] - a[1]).map(([g, v]) => `<div class="stat-line"><span>${esc(g)}</span><b>${money(v)}</b></div>`).join('') : '<p class="muted small">Nenhum pagamento neste mês.</p>'}
        ${paid.length ? `<div class="stat-line"><span>Taxas do Asaas</span><b>− ${money(fees)}</b></div><div class="stat-line"><span><b>Líquido</b></span><b>${money(net)}</b></div>` : ''}
      </div></section>
      <section class="panel"><div class="panel-head"><div><h2>Conta Asaas</h2></div></div><div class="panel-pad">
        <div class="stat-line"><span>Saldo agora</span><b>${bal == null ? '—' : money(bal)}</b></div>
        <div class="stat-line"><span>Entradas no extrato do mês</span><b>${money(finSum(ledger.filter(r => r.amount > 0), 'amount'))}</b></div>
        <div class="stat-line"><span>Saídas no extrato do mês</span><b>${money(-finSum(ledger.filter(r => r.amount < 0), 'amount'))}</b></div>
        ${faRefundsOf(key).length ? `<div class="stat-line"><span>Estornos</span><b>${faRefundsOf(key).length}</b></div>` : ''}
      </div></section>
    </div>
    <section class="panel mt"><div class="panel-head"><div><h2>Mensalidades que pedem atenção</h2></div><button class="btn sm" data-act="fin-tab" data-tab="alerts">Ver alertas</button></div><div class="panel-pad">
      ${alerts.length ? alerts.slice(0, 4).map(r => `<div class="stat-line"><span><b>${esc(displayName(r.name))}</b><small class="muted"> · ${r.days} dias de atraso</small></span><strong>${money(r.alertAmount)}</strong></div>`).join('') : '<p class="muted small">Nenhuma mensalidade vencida.</p>'}
    </div></section></div>`;
}
function faReceiptsHtml(key) {
  const paid = faPaidOf(key).sort((a, b) => b.date.localeCompare(a.date)), refunds = faRefundsOf(key);
  const rows = paid.map(r => `<tr><td>${faDate(r.date)}</td><td><strong>${esc(displayName(r.name))}</strong>${r.team ? `<div class="hint">${esc(r.team)}</div>` : ''}</td><td>${esc(r.item)}</td><td>${esc(r.method)}</td>
      <td class="num">${money(r.gross)}</td><td class="num">${r.fees ? `− ${money(r.fees)}` : '—'}</td><td class="num"><b>${money(r.net)}</b></td><td>${r.creditDate ? faDate(r.creditDate) : '—'}</td>
      <td>${faStatusTag(r.status)}${r.invoice ? ` <a class="hint" href="${esc(r.invoice)}" target="_blank" rel="noopener noreferrer">fatura</a>` : ''}</td></tr>`).join('');
  const refundRows = refunds.map(p => `<tr><td>${faDate(p.refunded_at || p.paid)}</td><td><strong>${esc(displayName(p.athlete || p.customer || ''))}</strong></td><td>${esc(faItem(p))}</td><td>${esc(FA_METHOD[p.method] || '')}</td>
      <td class="num">${money(p.value_cents)}</td><td class="num">—</td><td class="num">—</td><td>—</td><td>${faStatusTag(p.status)}</td></tr>`).join('');
  return `<div class="panel-pad"><p class="muted small">${paid.length} pagamento(s) ${faWhen(key)}: bruto ${money(finSum(paid, 'gross'))}, taxas ${money(finSum(paid, 'fees'))}, líquido ${money(finSum(paid, 'net'))}.${refunds.length ? ` Estornos aparecem no fim e não entram nos totais.` : ''}</p></div>
    <div class="table-wrap"><table class="fa-table"><thead><tr><th>Pago em</th><th>Atleta</th><th>Cobrança</th><th>Forma</th><th class="num">Bruto</th><th class="num">Taxa</th><th class="num">Líquido</th><th>Crédito</th><th>Situação</th></tr></thead>
    <tbody>${rows + refundRows || '<tr><td colspan="9" class="muted">Nenhum pagamento neste mês.</td></tr>'}</tbody></table></div>`;
}
function faStatementHtml(key) {
  const list = (FIN_REPORTS.statement?.data || []).filter(r => faIn(r.date, key));
  const inn = finSum(list.filter(r => r.amount > 0), 'amount'), out = -finSum(list.filter(r => r.amount < 0), 'amount');
  return `<div class="panel-pad"><p class="muted small">${list.length} movimento(s) na conta Asaas ${faWhen(key)}: entradas ${money(inn)}, saídas ${money(out)}.</p></div>
    <div class="table-wrap"><table class="fa-table"><thead><tr><th>Data</th><th>Tipo</th><th>Atleta ou descrição</th><th class="num">Valor</th><th class="num">Saldo</th></tr></thead>
    <tbody>${list.map(r => `<tr><td>${faDate(r.date)}</td><td>${esc(r.type)}</td><td>${esc(r.client ? displayName(r.client) : '—')}</td><td class="num" style="color:${r.amount < 0 ? 'var(--brand-ink)' : 'inherit'}">${r.amount < 0 ? '− ' : ''}${money(Math.abs(r.amount))}</td><td class="num">${r.balance == null ? '—' : money(r.balance)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Sem movimentos neste mês.</td></tr>'}</tbody></table></div>`;
}
function faFlowHtml(key) {
  const months = faMonths().slice().reverse(), ledger = FIN_REPORTS.statement?.data || [];
  const manual = m => FIN_MANUAL.filter(r => faMonth(r.date) === m);
  const rows = months.map(m => {
    const l = ledger.filter(r => faMonth(r.date) === m);
    const inn = finSum(l.filter(r => r.amount > 0), 'amount') + finSum(manual(m).filter(r => r.type === 'in'), 'amount');
    const out = -finSum(l.filter(r => r.amount < 0), 'amount') + finSum(manual(m).filter(r => r.type === 'out'), 'amount');
    return { month: m, inn, out, net: inn - out };
  });
  const cur = String(key).length === 4 ? rows.filter(r => faIn(r.month, key)).reduce((a, r) => ({ inn: a.inn + r.inn, out: a.out + r.out, net: a.net + r.net }), { inn: 0, out: 0, net: 0 }) : rows.find(r => r.month === key) || { inn: 0, out: 0, net: 0 };
  const flow = (FIN_REPORTS.flow?.data || []).find(r => r.month === key);
  const cats = flow ? Object.entries(flow.categories).sort((a, b) => b[1] - a[1]) : [];
  const COLORS = ['var(--info)', 'var(--ok)', 'var(--violet)', 'var(--warn)', 'var(--brand)', 'var(--muted)'];
  const max = Math.max(1, ...rows.map(r => r.inn));
  return `<div class="panel-pad flow-view">
    <div class="grid g3 mb">${finKpi('Entradas', money(cur.inn), `${fyCap(faWhen(key).replace(/^(em|no) /, ''))} · extrato do Asaas e lançamentos`, 'money')}${finKpi('Saídas', money(cur.out), 'Taxas, transferências e lançamentos', 'wallet')}${finKpi('Resultado', money(cur.net), 'Entradas menos saídas', 'trend')}</div>
    ${cats.length ? `<div class="flow-mix"><div class="gap-stack">${cats.map(([n, v], j) => `<span style="flex:${v};background:${COLORS[j % COLORS.length]}" title="${esc(n)}: ${money(v)}"></span>`).join('')}</div>
      <div class="flow-cats">${cats.map(([n, v], j) => `<div class="flow-cat"><i style="background:${COLORS[j % COLORS.length]}"></i><span>${esc(n)}</span><b>${money(v)}</b><small>${Math.round(v / flow.total * 100)}%</small></div>`).join('')}</div></div>` : ''}
    <h3 class="mt2">Entradas por mês</h3>
    <div class="flow-chart" role="img" aria-label="Entradas por mês">${rows.map(r => `<div class="flow-col ${r.month === key ? 'on' : ''}" title="${monthLabel(r.month)}: entradas ${money(r.inn)}, saídas ${money(r.out)}"><small>${moneyK(r.inn).replace('R$ ', '')}</small><span style="height:${Math.max(2, r.inn / max * 100)}%"></span><em>${MON[parseYmd(r.month + '-01').getMonth()]}</em></div>`).join('')}</div>
  </div>`;
}
function faAlertsHtml() {
  const all = finAlertRows(), upcoming = finOpenInstallments().filter(r => r.date >= ymd(TODAY));
  const rows = all.map(r => {
    const contact = finContactFor(r), href = contact?.name && finWhatsappHref(contact.phone);
    const tone = r.days > 60 ? 'st-bad' : r.days > 30 ? 'st-warn' : 'st-info';
    const action = href ? `<a class="btn sq wa-ghost" href="${href}" target="_blank" rel="noopener noreferrer" aria-label="Abrir WhatsApp de ${esc(displayName(contact.name))}">${icon('whatsapp')}</a>`
      : contact ? `<span class="hint">${contact.minor ? 'Falta WhatsApp do responsável' : 'Falta WhatsApp do atleta'}</span>` : '<span class="hint">Sem atleta no Huddle</span>';
    return `<tr><td class="c-main"><strong>${esc(displayName(contact?.athlete.name || r.name))}</strong><div class="hint">${r.team ? esc(r.team) : ''}${contact ? `${r.team ? ' · ' : ''}${contact.minor ? 'resp. ' : ''}${esc(displayName(contact.name))}` : ''}</div></td>
      <td class="c-act">${action}</td>
      <td class="c-sub" data-label="Cobrança">${esc(r.item)}<div class="hint">Venc. ${faDate(r.due)}${r.invoice ? ` · <a href="${esc(r.invoice)}" target="_blank" rel="noopener noreferrer">fatura</a>` : ''}</div></td>
      <td class="c-sub num" data-label="Atraso"><span class="tag nodot ${tone}">${r.days} dias</span></td>
      <td class="c-status num"><strong>${money(r.alertAmount)}</strong></td></tr>`;
  }).join('');
  return `<div class="panel-pad"><div class="grid g3 kpis">${finKpi('Atletas com atraso', String(new Set(all.map(r => r.clientId)).size), `${all.length} cobrança(s)`, 'users')}${finKpi('Saldo vencido', money(finSum(all, 'alertAmount')), 'Mensalidades vencidas e não pagas', 'alert')}${finKpi('A vencer', money(finSum(upcoming, 'amount')), `${upcoming.length} cobrança(s) no prazo`, 'clock')}</div></div>
    <div class="table-wrap"><table class="cards fa-table"><thead><tr><th>Atleta</th><th>Contato</th><th>Cobrança</th><th class="num">Atraso</th><th class="num">Valor</th></tr></thead><tbody>${rows || '<tr><td colspan="5" class="muted">Nenhuma mensalidade vencida.</td></tr>'}</tbody></table></div>`;
}

function renderFinanceAsaas() {
  finAsaasEnsure();
  if (!faMonths().includes(S.fin.month)) S.fin.month = seasonAnchorMonth();
  const year = fyScope() === 'year', key = year ? String(SEASON.year) : S.fin.month, alerts = finAlertRows();
  const recon = typeof finAsaasHtml === 'function' && typeof seesHealth === 'function' && seesHealth();
  const tabs = [['summary', 'Resumo'], ['receipts', 'Recebimentos'], ['statement', 'Extrato'], ['flow', 'Fluxo de caixa'], ['alerts', `Alertas${alerts.length ? ` (${alerts.length})` : ''}`], ['manual', 'Lançamentos'], ...(recon ? [['asaas', 'Conciliação']] : [])];
  const content = { summary: () => (year ? fyYearHtml() : faSummaryHtml(key)), receipts: () => faReceiptsHtml(key), statement: () => faStatementHtml(key), flow: () => faFlowHtml(key), alerts: faAlertsHtml, manual: () => finManualHtml(key), ...(recon ? { asaas: finAsaasHtml } : {}) };
  if (!content[S.fin.tab]) S.fin.tab = 'summary';
  const body = !FA.feed ? (FA.error ? `<div class="panel-pad">${emptyState('Não foi possível ler os dados do Asaas', esc(FA.error))}</div>` : '<div class="panel-pad"><p class="muted">Carregando os dados do Asaas…</p></div>') : content[S.fin.tab]();
  return `${viewBanner('finance')}<div class="page-head"><div><div class="eyebrow">Finanças · Asaas</div><h1>Financeiro</h1><p>Recebimentos, extrato, fluxo de caixa e alertas, direto do Asaas.</p></div><div class="head-actions">${fyScopeControls(faMonthOptions(S.fin.month))}<button class="btn primary" data-act="finance-manual-new" data-edit>${icon('plus')} Lançamento manual</button></div></div>
  ${faSyncLine()}
  <section class="panel"><div class="tabs fin-tabs">${tabs.map(([id, name]) => `<button class="${S.fin.tab === id ? 'on' : ''}" data-act="fin-tab" data-tab="${id}">${name}</button>`).join('')}</div>${body}</section>`;
}
