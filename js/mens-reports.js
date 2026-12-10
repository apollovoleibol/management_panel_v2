/* Mensalidades · aba Relatórios: relatórios detalhados com prévia na tela e exportação em CSV (Excel brasileiro) ou .xlsx.
   Os relatórios por atleta respeitam os filtros (equipe, núcleo, técnico, plano, forma, situação). O .xlsx é montado no navegador
   (JSZip, já usado pela importação do Tecnofit), com uma planilha por relatório no "pacote completo". */
'use strict';

const MENS_REP = { from: '', to: '', dim: 'team', filters: false };
const MENS_REPORTS = [
  ['matrix', 'Mapa anual', 'Atleta × mês, com a situação de cada mensalidade e os totais do ano.', 'grid'],
  ['late', 'Inadimplência', 'Quem deve, quanto, desde quando e o contato de quem paga.', 'alert'],
  ['aging', 'Envelhecimento da dívida', 'Valor em atraso por faixa de dias (1–30, 31–60, 61–90, mais de 90).', 'clock'],
  ['monthly', 'Previsto × recebido', 'Mês a mês: previsto, recebido bruto e líquido, em atraso e % realizado.', 'chart'],
  ['receipts', 'Recebimentos', 'Cada pagamento no período: data, hora, dia da semana, antecedência, forma, bruto, taxa e líquido.', 'money'],
  ['timing', 'Horário dos pagamentos', 'Quantos pagamentos entram em cada faixa de horário e dia da semana.', 'clock'],
  ['breakdown', 'Receita por grupo', 'Recebido, em aberto e em atraso por equipe, núcleo, técnico, plano ou forma.', 'layers'],
  ['extra', 'Cobranças avulsas', 'Uniformes, campeonatos, viagens e outras cobranças fora da mensalidade.', 'file'],
  ['nosub', 'Atletas sem mensalidade', 'Ativos sem mensalidade nem pacote: ninguém está cobrando.', 'users'],
];
const MENS_DIMS = [['team', 'Equipe'], ['nucleus', 'Núcleo'], ['coach', 'Técnico'], ['plan', 'Plano'], ['method', 'Forma de pagamento']];
const mrMoney = c => ({ cents: Number(c) || 0 });
const MENS_WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

function mensRepPeriod(m) {
  const y = String(m.year);
  return { from: MENS_REP.from || `${y}-01`, to: MENS_REP.to || `${y}-12` };
}
const mensInPeriod = (date, p) => { const k = String(date || '').slice(0, 7); return k >= p.from && k <= p.to; };

// Cada relatório devolve { title, cols: [[rótulo, 'text'|'money'|'num'|'pct']], rows: [[...]], total?: [...] }
function mensReport(id, m) {
  const rows = mensFiltered(m.rows), ids = new Set(rows.map(r => r.a.id)), p = mensRepPeriod(m), t = m.today;
  const team = r => teamOf(r.a.teamId)?.name || '', nuc = r => nucleusOf(r.nucleus)?.name || '', coach = r => r.coaches.map(mensCoachName).join(', ');
  const sum = (list, f) => list.reduce((n, x) => n + (Number(f(x)) || 0), 0);
  const byId = new Map(m.rows.map(r => [r.a.id, r]));
  const rowOf = ch => byId.get(ch.athlete_id) || mensGhostRow(ch.athlete_id);
  if (id === 'matrix') {
    const cols = [['Atleta', 'text'], ['Responsável', 'text'], ['Equipe', 'text'], ['Plano', 'text'], ['Forma', 'text'], ...MC.MONTHS_SHORT.map(n => [n, 'text']), ['Pago no ano', 'money'], ['Em aberto', 'money'], ['Em atraso', 'money']];
    const out = rows.map(r => [r.a.name, r.minor ? r.a.parentName || '' : '', team(r), mensPlanName(r.a), MENS_METHOD[r.method], ...r.states.map(s => ({ state: s.state })), mrMoney(r.paidYear), mrMoney(r.openCents), mrMoney(r.lateCents)]);
    return { title: `Mapa anual ${m.year}`, cols, rows: out, total: ['Total', '', '', '', '', ...MC.MONTHS_SHORT.map(() => ''), mrMoney(sum(rows, r => r.paidYear)), mrMoney(sum(rows, r => r.openCents)), mrMoney(sum(rows, r => r.lateCents))] };
  }
  if (id === 'late') {
    const late = rows.filter(r => r.lateCents).sort((a, b) => b.maxLate - a.maxLate);
    const cols = [['Atleta', 'text'], ['Quem paga', 'text'], ['WhatsApp', 'text'], ['Equipe', 'text'], ['Núcleo', 'text'], ['Técnico', 'text'], ['Cobranças vencidas', 'num'], ['Competências', 'text'], ['Vencimento mais antigo', 'text'], ['Maior atraso (dias)', 'num'], ['Valor em atraso', 'money']];
    const out = late.map(r => { const l = r.charges.filter(ch => MC.isOverdue(ch, t)).sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)));
      return [r.a.name, r.payer, r.phone ? fmtPhone(r.phone) : '', team(r), nuc(r), coach(r), l.length, l.map(ch => mensMonthLabel(MC.monthKey(ch))).join(', '), mensDate(l[0]?.due_date), r.maxLate, mrMoney(r.lateCents)]; });
    return { title: 'Inadimplência por atleta', cols, rows: out, total: ['Total', `${late.length} atleta(s)`, '', '', '', '', sum(out, x => x[6]), '', '', '', mrMoney(sum(late, r => r.lateCents))] };
  }
  if (id === 'aging') {
    const list = m.charges.filter(ch => ids.has(ch.athlete_id) || !byId.has(ch.athlete_id));
    const b = MC.aging(list, t), total = sum(b, x => x.cents);
    return { title: 'Envelhecimento da dívida', cols: [['Faixa', 'text'], ['Cobranças', 'num'], ['Atletas', 'num'], ['Valor', 'money'], ['% do total', 'pct']],
      rows: b.map(x => [x.label, x.count, x.athletes, mrMoney(x.cents), total ? Math.round(x.cents / total * 1000) / 10 : 0]), total: ['Total', sum(b, x => x.count), '', mrMoney(total), total ? 100 : 0], chart: b };
  }
  if (id === 'monthly') {
    const list = m.charges.filter(ch => ids.has(ch.athlete_id) || !byId.has(ch.athlete_id));
    const mm = MC.monthly(list, m.year, m.expected, t).filter(x => x.key >= p.from && x.key <= p.to);
    return { title: `Previsto × recebido ${m.year}`, cols: [['Mês', 'text'], ['Previsto', 'money'], ['Recebido (bruto)', 'money'], ['Taxas', 'money'], ['Recebido (líquido)', 'money'], ['Em atraso', 'money'], ['% realizado', 'pct']],
      rows: mm.map(x => [`${x.label[0].toUpperCase()}${x.label.slice(1)}`, mrMoney(x.forecast), mrMoney(x.received), mrMoney(x.received - x.net), mrMoney(x.net), mrMoney(x.overdue), x.forecast ? Math.round(x.received / x.forecast * 1000) / 10 : 0]),
      total: ['Total', mrMoney(sum(mm, x => x.forecast)), mrMoney(sum(mm, x => x.received)), mrMoney(sum(mm, x => x.received - x.net)), mrMoney(sum(mm, x => x.net)), mrMoney(sum(mm, x => x.overdue)), sum(mm, x => x.forecast) ? Math.round(sum(mm, x => x.received) / sum(mm, x => x.forecast) * 1000) / 10 : 0], chart: mm };
  }
  if (id === 'receipts') {
    const list = m.charges.filter(ch => MC.isPaid(ch) && mensInPeriod(ch.paid_at, p) && (ids.has(ch.athlete_id) || !byId.has(ch.athlete_id)))
      .sort((a, b) => String(a.paid_at).localeCompare(String(b.paid_at)) || String(a.paid_at_ts || '').localeCompare(String(b.paid_at_ts || '')));
    const vsDue = ch => { if (!ch.due_date || !ch.paid_at) return ''; const d = MC.daysBetween(ch.due_date, String(ch.paid_at).slice(0, 10)); return d === 0 ? 'No dia' : d < 0 ? `${-d} dia(s) antes` : `${d} dia(s) depois`; };
    const out = list.map(ch => { const r = rowOf(ch), pp = MC.paidParts(ch); return [mensDate(ch.paid_at), pp ? pp.time : '', pp ? MENS_WEEKDAYS[pp.weekday] : MENS_WEEKDAYS[new Date(`${String(ch.paid_at).slice(0, 10)}T12:00:00Z`).getUTCDay()], r.a.name, r.payer, team(r), MC.KIND[ch.kind] || ch.kind, ch.kind === 'avulsa' ? ch.description || '' : mensMonthLabel(MC.monthKey(ch)), mensDate(ch.due_date), vsDue(ch), mensMethodShort(ch), mrMoney(ch.value_cents), mrMoney(ch.net_cents == null ? 0 : ch.value_cents - ch.net_cents), mrMoney(ch.net_cents ?? ch.value_cents)]; });
    return { title: `Recebimentos ${mensMonthLabel(p.from)} a ${mensMonthLabel(p.to)}`, cols: [['Pago em', 'text'], ['Hora', 'text'], ['Dia da semana', 'text'], ['Atleta', 'text'], ['Quem paga', 'text'], ['Equipe', 'text'], ['Tipo', 'text'], ['Referência', 'text'], ['Vencimento', 'text'], ['Em relação ao vencimento', 'text'], ['Forma', 'text'], ['Bruto', 'money'], ['Taxa', 'money'], ['Líquido', 'money']],
      rows: out, total: ['Total', '', '', `${out.length} pagamento(s)`, '', '', '', '', '', '', '', mrMoney(sum(list, ch => ch.value_cents)), mrMoney(sum(list, ch => ch.net_cents == null ? 0 : ch.value_cents - ch.net_cents)), mrMoney(sum(list, ch => ch.net_cents ?? ch.value_cents))] };
  }
  if (id === 'timing') {
    const list = m.charges.filter(ch => MC.isPaid(ch) && mensInPeriod(ch.paid_at, p) && (ids.has(ch.athlete_id) || !byId.has(ch.athlete_id)));
    const tm = MC.timing(list), withTime = sum(tm.rows, x => x.count), days = [1, 2, 3, 4, 5, 6, 0];
    const out = tm.rows.map(x => [x.label, ...days.map(d => x.byDay[d]), x.count, mrMoney(x.cents), withTime ? Math.round(x.count / withTime * 1000) / 10 : 0]);
    if (tm.noTime) out.push(['Sem hora registrada (pagos antes da v3 ou sem aviso do Asaas)', ...days.map(() => ''), tm.noTime, mrMoney(tm.noTimeCents), '']);
    return { title: `Horário dos pagamentos ${mensMonthLabel(p.from)} a ${mensMonthLabel(p.to)}`, cols: [['Faixa de horário', 'text'], ...days.map(d => [MENS_WEEKDAYS[d].slice(0, 3), 'num']), ['Pagamentos', 'num'], ['Valor', 'money'], ['% dos pagamentos com hora', 'pct']],
      rows: out, total: ['Total', ...days.map(d => sum(tm.rows, x => x.byDay[d])), withTime + tm.noTime, mrMoney(sum(tm.rows, x => x.cents) + tm.noTimeCents), withTime ? 100 : 0], chart: tm };
  }
  if (id === 'breakdown') {
    const dim = MENS_REP.dim, groups = MC.groupBy(rows, r => mensGroupKey(r, dim), (k, list) => mensGroupLabel(dim, k, list));
    const paidIn = r => sum(r.charges.filter(ch => MC.isPaid(ch) && mensInPeriod(ch.paid_at, p)), ch => ch.value_cents);
    const out = groups.map(g => { const recv = sum(g.rows, paidIn), late = sum(g.rows, r => r.lateCents), open = sum(g.rows, r => r.openCents) - late;
      return [g.label, g.rows.length, g.rows.filter(r => r.lateCents).length, mrMoney(recv), mrMoney(open), mrMoney(late), g.rows.length ? mrMoney(Math.round(recv / g.rows.length)) : mrMoney(0)]; });
    const label = MENS_DIMS.find(d => d[0] === dim)[1];
    return { title: `Receita por ${label.toLowerCase()}`, cols: [[label, 'text'], ['Atletas', 'num'], ['Inadimplentes', 'num'], ['Recebido no período', 'money'], ['A vencer', 'money'], ['Em atraso', 'money'], ['Recebido por atleta', 'money']],
      rows: out, total: ['Total', sum(out, x => x[1]), sum(out, x => x[2]), mrMoney(sum(out, x => x[3].cents)), mrMoney(sum(out, x => x[4].cents)), mrMoney(sum(out, x => x[5].cents)), ''] };
  }
  if (id === 'extra') {
    const list = m.charges.filter(ch => ch.kind === 'avulsa' && mensInPeriod(ch.due_date, p)).sort((a, b) => String(b.due_date).localeCompare(String(a.due_date)));
    const out = list.map(ch => { const r = rowOf(ch); return [r.a.name, team(r), ch.description || 'Cobrança avulsa', mensDate(ch.due_date), mrMoney(ch.value_cents), mensChargeTag(ch, t).replace(/<[^>]+>/g, ''), ch.paid_at ? mensDate(ch.paid_at) : '']; });
    return { title: 'Cobranças avulsas', cols: [['Atleta', 'text'], ['Equipe', 'text'], ['Descrição', 'text'], ['Vencimento', 'text'], ['Valor', 'money'], ['Situação', 'text'], ['Pago em', 'text']],
      rows: out, total: ['Total', '', `${out.length} cobrança(s)`, '', mrMoney(sum(list, ch => ch.value_cents)), '', ''] };
  }
  // nosub
  const none = rows.filter(r => r.method === 'none');
  return { title: 'Atletas ativos sem mensalidade', cols: [['Atleta', 'text'], ['Responsável', 'text'], ['WhatsApp', 'text'], ['Equipe', 'text'], ['Núcleo', 'text'], ['Plano no cadastro', 'text'], ['Na Apollo desde', 'text']],
    rows: none.map(r => [r.a.name, r.minor ? r.a.parentName || '' : '', r.phone ? fmtPhone(r.phone) : '', team(r), nuc(r), mensPlanName(r.a), mensDate(r.a.since)]), total: ['Total', `${none.length} atleta(s)`, '', '', '', '', ''] };
}

const mrCellText = (v, type) => v == null ? '' : v.state ? MC.TILE[v.state][0] : type === 'money' ? (v.cents === undefined && v === '' ? '' : money(v.cents ?? 0)) : type === 'pct' ? `${String(v).replace('.', ',')}%` : String(v);
function mrCellHtml(v, type) {
  if (v && v.state) return `<span class="ms-t is-${v.state}" title="${esc(MC.TILE[v.state][0])}">${mensGlyph(MC.TILE[v.state][1])}</span>`;
  if (v === '' || v == null) return '';
  return esc(mrCellText(v, type));
}
function mensRepChart(rep, id) {
  if (id === 'monthly') {
    const max = Math.max(1, ...rep.chart.map(x => Math.max(x.forecast, x.received)));
    return `<div class="ms-chart" role="img" aria-label="Previsto e recebido por mês">${rep.chart.map(x => `<div class="ms-bar"><div class="ms-bar-pair"><i class="f" style="height:${Math.round(x.forecast / max * 100)}%" title="Previsto ${money(x.forecast)}"></i><i class="r" style="height:${Math.round(x.received / max * 100)}%" title="Recebido ${money(x.received)}"></i></div><small>${x.label.slice(0, 3)}</small></div>`).join('')}</div>
      <div class="ms-chart-legend"><span><i class="f"></i>Previsto</span><span><i class="r"></i>Recebido</span></div>`;
  }
  if (id === 'timing') { // mapa de calor: faixa de horário × dia da semana
    const days = [1, 2, 3, 4, 5, 6, 0], max = Math.max(1, ...rep.chart.rows.flatMap(x => x.byDay));
    return `<div class="ms-heat" role="img" aria-label="Pagamentos por faixa de horário e dia da semana"><span></span>${days.map(d => `<b>${MENS_WEEKDAYS[d].slice(0, 3)}</b>`).join('')}
      ${rep.chart.rows.map(x => `<span>${esc(x.label.replace(/\s*\(.*\)/, ''))}<small>${x.from}h–${x.to}h</small></span>${days.map(d => `<i style="--a:${(x.byDay[d] / max).toFixed(3)}" title="${MENS_WEEKDAYS[d]}, ${x.from}h–${x.to}h: ${x.byDay[d]} pagamento(s)">${x.byDay[d] || ''}</i>`).join('')}`).join('')}</div>`;
  }
  if (id === 'aging') {
    const max = Math.max(1, ...rep.chart.map(x => x.cents));
    return `<div class="ms-hbars">${rep.chart.map((x, i) => `<div><span>${x.label}</span><div class="ms-hbar"><i class="a${i}" style="width:${Math.round(x.cents / max * 100)}%"></i></div><b>${money(x.cents)}</b></div>`).join('')}</div>`;
  }
  return '';
}
// Relatórios agrupados pela pergunta que respondem: a vitrine mostra o número principal de cada um, e o relatório
// aberto ocupa a largura toda (filtros recolhidos, exportação num lugar só).
const MENS_REP_GROUPS = [['Quem está devendo', ['late', 'aging']], ['Quanto entrou', ['monthly', 'receipts', 'breakdown', 'timing']], ['Controle', ['matrix', 'extra', 'nosub']]];
const mrSum = (rep, col) => rep.rows.reduce((n, r) => n + (Number(r[col]?.cents ?? r[col]) || 0), 0);
// Número principal de cada relatório (vitrine) e os destaques do relatório aberto: [rótulo, valor, tom]
function mensRepHighlights(id, rep) {
  const t = rep.total || [], c = i => money(t[i]?.cents || 0), n = rep.rows.length;
  if (id === 'late') return [['Em atraso', c(10), 'bad'], ['Atletas', String(n)], ['Cobranças vencidas', String(t[6] || 0)]];
  if (id === 'aging') { const top = rep.rows.at(-1); return [['Há mais de 90 dias', top ? money(top[3].cents) : money(0), 'bad'], ['Em atraso no total', c(3)], ['Cobranças', String(t[1] || 0)]]; }
  if (id === 'monthly') return [['Recebido', c(2), 'ok'], ['Previsto', c(1)], ['Realizado', `${String(t[6] || 0).replace('.', ',')}%`]];
  if (id === 'receipts') return [['Líquido', c(13), 'ok'], ['Pagamentos', String(n)], ['Taxas', c(12)]];
  if (id === 'timing') { const best = [...rep.rows].filter(r => typeof r[8] === 'number').sort((a, b) => b[8] - a[8])[0]; return [['Horário mais comum', best ? best[0].replace(/\s*\(.*\)/, '') : '—'], ['Pagamentos', String(t[8] || 0)]]; }
  if (id === 'breakdown') return [['Recebido no período', c(3), 'ok'], ['Em atraso', c(5), 'bad'], ['Grupos', String(n)]];
  if (id === 'extra') return [['Cobranças avulsas', String(n)], ['Valor', c(4)]];
  if (id === 'nosub') return [['Atletas sem cobrança', String(n), n ? 'bad' : 'ok']];
  return [['Atletas', String(n)], ['Pago no ano', money(mrSum(rep, rep.cols.length - 3)), 'ok'], ['Em atraso', money(mrSum(rep, rep.cols.length - 1)), 'bad']];
}
const mrActiveFilters = () => Object.values(MV.f).filter(Boolean).length + (MV.q ? 1 : 0);

function mensReportsTab(m) {
  const meta = MENS_REPORTS.find(r => r[0] === MV.report);
  return meta ? mensReportView(m, meta) : mensReportGallery(m);
}
function mensReportGallery(m) {
  const byId = Object.fromEntries(MENS_REPORTS.map(r => [r[0], r])), f = mrActiveFilters();
  return `<section class="mr-gallery">
    <div class="mr-gallery-head"><p>Escolha o relatório pela pergunta que você quer responder. ${f ? `<b>${f} filtro(s) em uso</b> valem para todos.` : 'Todos usam o ano de ' + m.year + '.'}</p>
      <button class="btn" data-act="ms-rep-all">${icon('download')} Baixar todos (.xlsx)</button></div>
    ${MENS_REP_GROUPS.map(([title, ids]) => `<div class="mr-group"><h3>${title}</h3><div class="mr-cards">${ids.map(id => {
      const [rid, label, desc, ic] = byId[id], h = mensRepHighlights(rid, mensReport(rid, m))[0];
      return `<button class="mr-card" data-act="ms-rep" data-r="${rid}"><span class="mr-ic">${icon(ic)}</span><span class="mr-txt"><b>${label}</b><small>${desc}</small></span>
        <span class="mr-kpi ${h[2] ? 'is-' + h[2] : ''}"><small>${h[0]}</small>${esc(h[1])}</span></button>`; }).join('')}</div></div>`).join('')}
  </section>`;
}
function mensReportView(m, meta) {
  const id = meta[0], rep = mensReport(id, m), p = mensRepPeriod(m), f = mrActiveFilters();
  const months = MC.MONTHS.map((n, i) => [`${m.year}-${String(i + 1).padStart(2, '0')}`, `${n[0].toUpperCase()}${n.slice(1)}`]);
  const usesPeriod = ['monthly', 'receipts', 'timing', 'breakdown', 'extra'].includes(id);
  const shown = rep.rows.slice(0, 250), wide = rep.cols.length > 10;
  return `<section class="panel mr-view">
    <div class="mr-top">
      <button class="mr-back" data-act="ms-rep" data-r="">${icon('left')} Relatórios</button>
      <div class="mr-title"><h2>${esc(meta[1])}</h2><p>${esc(meta[2])}</p></div>
      <div class="mr-actions">
        <button class="btn ${MENS_REP.filters || f ? 'is-on' : ''}" data-act="ms-rep-filters" aria-expanded="${MENS_REP.filters ? 'true' : 'false'}">${icon('filter')} Filtros${f ? ` <span class="mr-badge">${f}</span>` : ''}</button>
        <button class="btn" data-act="ms-rep-csv">${icon('download')} CSV</button>
        <button class="btn primary" data-act="ms-rep-xlsx">${icon('download')} Excel</button>
      </div>
    </div>
    ${usesPeriod || id === 'breakdown' ? `<div class="mr-period">
      ${usesPeriod ? `<label><span>De</span><select class="select" data-ms-rep="from">${months.map(([v, l]) => `<option value="${v}" ${p.from === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label><span>até</span><select class="select" data-ms-rep="to">${months.map(([v, l]) => `<option value="${v}" ${p.to === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}
      ${id === 'breakdown' ? `<label><span>Agrupar por</span><select class="select" data-ms-rep="dim">${MENS_DIMS.map(([v, l]) => `<option value="${v}" ${MENS_REP.dim === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}</div>` : ''}
    ${MENS_REP.filters ? `<div class="mr-filters">${mensFilterBar(m.rows, { group: false, collapsible: false })}</div>` : ''}
    <div class="mr-kpis">${mensRepHighlights(id, rep).map(([l, v, tone]) => `<div class="mr-k ${tone ? 'is-' + tone : ''}"><small>${l}</small><b>${esc(v)}</b></div>`).join('')}</div>
    ${mensRepChart(rep, id)}
    ${rep.rows.length ? `<div class="table-wrap mr-table ${wide ? 'is-wide' : ''}"><table><thead><tr>${rep.cols.map(([h, ty]) => `<th class="${ty !== 'text' ? 'num' : ''}">${esc(h)}</th>`).join('')}</tr></thead><tbody>
      ${shown.map(row => `<tr>${row.map((v, i) => `<td class="${rep.cols[i][1] !== 'text' ? 'num' : ''} ${v && v.state ? 'ms-col-m' : ''}">${mrCellHtml(v, rep.cols[i][1])}</td>`).join('')}</tr>`).join('')}
      </tbody>${rep.total ? `<tfoot><tr>${rep.total.map((v, i) => `<th class="${rep.cols[i][1] !== 'text' ? 'num' : ''}">${mrCellHtml(v, rep.cols[i][1])}</th>`).join('')}</tr></tfoot>` : ''}</table></div>
      <div class="mr-foot">${rep.rows.length > shown.length ? `Mostrando ${shown.length} de ${rep.rows.length} linhas. O Excel traz todas.` : `${rep.rows.length} linha(s).`}</div>`
      : emptyState('Nada a mostrar', f ? 'Nenhum dado com esses filtros. Limpe os filtros ou mude o período.' : 'Nenhum dado neste período.')}
  </section>`;
}

/* ─── Exportação ─── */
const mensRepFile = (rep, m, ext) => `${rep.title.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${m.today}.${ext}`;
function mensRepCsv(rep) {
  const cell = (v, ty) => v && v.state ? MC.TILE[v.state][0] : ty === 'money' ? (v === '' ? '' : MC.centsCell(v.cents)) : ty === 'pct' ? (v === '' ? '' : String(v).replace('.', ',')) : v ?? '';
  return MC.csv([rep.cols.map(([h, ty]) => ty === 'money' ? `${h} (R$)` : ty === 'pct' ? `${h} (%)` : h), ...rep.rows.map(r => r.map((v, i) => cell(v, rep.cols[i][1]))), ...(rep.total ? [rep.total.map((v, i) => cell(v, rep.cols[i][1]))] : [])]);
}
// .xlsx mínimo e válido (Office Open XML): uma planilha por relatório, cabeçalho em negrito, moeda e percentual formatados
async function mensXlsx(reports) {
  if (typeof JSZip === 'undefined') throw new Error('Gerador de planilhas indisponível.');
  const x = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  const col = n => { let s = ''; n++; while (n) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; };
  const cell = (v, ty, ref, bold) => {
    if (v && v.state) v = MC.TILE[v.state][0];
    if (ty === 'money' && v && typeof v === 'object') return `<c r="${ref}" s="${bold ? 4 : 2}"><v>${(v.cents / 100).toFixed(2)}</v></c>`;
    if (ty === 'pct' && typeof v === 'number') return `<c r="${ref}" s="${bold ? 5 : 3}"><v>${(v / 100).toFixed(4)}</v></c>`;
    if (ty === 'num' && typeof v === 'number') return `<c r="${ref}" s="${bold ? 1 : 0}"><v>${v}</v></c>`;
    if (v === '' || v == null) return '';
    return `<c r="${ref}" t="inlineStr" s="${bold ? 1 : 0}"><is><t xml:space="preserve">${x(v)}</t></is></c>`;
  };
  const zip = new JSZip(), names = new Set();
  const sheets = reports.map((rep, i) => {
    let name = rep.title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31).trim() || `Planilha ${i + 1}`; while (names.has(name)) name = `${name.slice(0, 28)} ${i}`; names.add(name);
    const head = rep.cols.map(([h], c) => cell(h, 'text', `${col(c)}1`, true)).join('');
    const body = rep.rows.map((r, ri) => `<row r="${ri + 2}">${r.map((v, c) => cell(v, rep.cols[c][1], `${col(c)}${ri + 2}`, false)).join('')}</row>`).join('');
    const tot = rep.total ? `<row r="${rep.rows.length + 2}">${rep.total.map((v, c) => cell(v, rep.cols[c][1], `${col(c)}${rep.rows.length + 2}`, true)).join('')}</row>` : '';
    const widths = rep.cols.map(([h, ty], c) => `<col min="${c + 1}" max="${c + 1}" width="${ty === 'text' ? Math.min(40, Math.max(10, h.length + 4, ...rep.rows.slice(0, 200).map(r => String(r[c]?.state ? 'Pacote aguardando' : r[c] ?? '').length + 2))) : 14}" customWidth="1"/>`).join('');
    zip.file(`xl/worksheets/sheet${i + 1}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths}</cols><sheetData><row r="1">${head}</row>${body}${tot}</sheetData><autoFilter ref="A1:${col(rep.cols.length - 1)}${rep.rows.length + 1}"/></worksheet>`);
    return name;
  });
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((n, i) => `<sheet name="${x(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  zip.file('xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;R$&quot; #,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6">'
    + [[0, 0], [0, 1], [164, 0], [10, 0], [164, 1], [10, 1]].map(([n, f]) => `<xf numFmtId="${n}" fontId="${f}" fillId="0" borderId="0" xfId="0"${n ? ' applyNumberFormat="1"' : ''}${f ? ' applyFont="1"' : ''}/>`).join('')
    + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
  return zip.generateAsync({ type: typeof Blob === 'undefined' ? 'nodebuffer' : 'blob', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
function mensSaveBlob(name, blob) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); }

async function mensReportsAction(a, el) {
  const m = mensModel();
  if (a === 'ms-rep') { MV.report = el.dataset.r; render(); return $('#content .ms-tabs, #content [role=tablist]')?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
  if (a === 'ms-rep-filters') { MENS_REP.filters = !MENS_REP.filters; return render(); }
  if (a === 'ms-rep-csv') { const rep = mensReport(MV.report, m); return download(mensRepFile(rep, m, 'csv'), mensRepCsv(rep)); }
  if (a === 'ms-rep-xlsx' || a === 'ms-rep-all') {
    loadingBtn(el, true);
    try {
      const reps = a === 'ms-rep-all' ? MENS_REPORTS.map(([id]) => mensReport(id, m)) : [mensReport(MV.report, m)];
      mensSaveBlob(a === 'ms-rep-all' ? `mensalidades-relatorios-${m.year}-${m.today}.xlsx` : mensRepFile(reps[0], m, 'xlsx'), await mensXlsx(reps));
      toast(a === 'ms-rep-all' ? `${reps.length} relatórios exportados.` : 'Relatório exportado.');
    } catch (e) { toast(e.message, true); }
    loadingBtn(el, false);
  }
}
document.addEventListener('change', e => {
  const k = e.target.dataset?.msRep; if (!k || S.page !== 'billing') return;
  MENS_REP[k] = e.target.value;
  if (k !== 'dim' && MENS_REP.from && MENS_REP.to && MENS_REP.from > MENS_REP.to) MENS_REP[k === 'from' ? 'to' : 'from'] = e.target.value;
  render();
});
