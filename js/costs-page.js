/* Finanças · Custos do ciclo: custos fixos (quadras, materiais, serviços) e compras pontuais.
   A folha dos técnicos aparece espelhada, só para leitura: é editada e paga em Folha dos técnicos.
   Entra no Financeiro (visão anual) como custo de cada mês. */
'use strict';

const COSTS = [];
const COST_CATS = [['quadra', 'Quadras e espaços'], ['material', 'Material de treino'], ['infra', 'Infraestrutura'], ['servico', 'Serviços e sistemas'], ['taxa', 'Impostos e taxas'], ['outro', 'Outros']];
const CV = { tab: 'fixed' };
const costCat = id => (COST_CATS.find(c => c[0] === id) || COST_CATS[COST_CATS.length - 1])[1];
const costYear = () => (typeof SEASON !== 'undefined' && SEASON.year) || TODAY.getFullYear();
const costMonths = () => Array.from({ length: 12 }, (_, i) => `${costYear()}-${pad(i + 1)}`);
// Quanto um custo pesa em um mês do ciclo
const costIn = (c, k) => (c.kind === 'once' ? (c.month === k ? c.amount : 0) : (k >= c.from && k <= (c.to || '9999-12') ? c.amount : 0));
const costTotal = c => costMonths().reduce((n, k) => n + costIn(c, k), 0);
const costSpan = c => {
  const lbl = k => `${MON[Number(k.slice(5, 7)) - 1]}${k.slice(0, 4) === String(costYear()) ? '' : `/${k.slice(2, 4)}`}`;
  if (c.kind === 'once') return lbl(c.month);
  const from = c.from < `${costYear()}-01` ? `${costYear()}-01` : c.from, to = !c.to || c.to > `${costYear()}-12` ? `${costYear()}-12` : c.to;
  return from === `${costYear()}-01` && to === `${costYear()}-12` ? 'Ano todo' : `${lbl(from)} a ${lbl(to)}`;
};
const costMonthTotals = () => {
  const M = typeof fyModel === 'function' ? fyModel() : null;
  return costMonths().map((k, i) => {
    const f = COSTS.filter(c => c.kind !== 'once').reduce((n, c) => n + costIn(c, k), 0), o = COSTS.filter(c => c.kind === 'once').reduce((n, c) => n + costIn(c, k), 0);
    const m = M?.months[i];
    return { key: k, fixed: f, oneOff: o, payroll: m?.payroll || 0, payrollPaid: !!m?.payrollPaid, state: m?.state || 'future' };
  });
};

function costsChart(rows) {
  const max = Math.max(1, ...rows.map(r => r.fixed + r.oneOff + r.payroll));
  return `<div class="cs-chart" role="img" aria-label="Custos por mês: folha, fixos e compras">${rows.map(r => {
    const t = r.fixed + r.oneOff + r.payroll, hp = v => `${(v / max) * 100}%`;
    return `<div class="cs-col is-${r.state}" title="${fyCap(fyMonth(r.key))}: ${money(t)} (folha ${money(r.payroll)}, fixos ${money(r.fixed)}, compras ${money(r.oneOff)})"><small>${fyK(t).replace('R$ ', '').replace('R$ ', '')}</small>
      <span class="cs-stack"><i class="one" style="height:${hp(r.oneOff)}"></i><i class="fix" style="height:${hp(r.fixed)}"></i><i class="pay${r.payrollPaid ? '' : ' prev'}" style="height:${hp(r.payroll)}"></i></span><em>${MON[Number(r.key.slice(5, 7)) - 1]}</em></div>`;
  }).join('')}</div>
  <div class="fy-legend"><span><i class="pay"></i>Folha dos técnicos</span><span><i class="fix"></i>Custos fixos</span><span><i class="one"></i>Compras</span><span><i class="prev"></i>Folha prevista</span></div>`;
}

function costRow(c) {
  return `<tr class="rowlink" data-act="cost-edit" data-id="${c.id}" tabindex="0"><td><strong>${esc(c.desc)}</strong>${c.note ? `<div class="hint">${esc(c.note)}</div>` : ''}</td>
    <td>${esc(costCat(c.cat))}</td><td>${c.scope ? `<span class="tag nodot">${esc(c.scope)}</span>` : '<span class="muted">Toda a Apollo</span>'}</td><td>${costSpan(c)}</td>
    <td class="num">${money(c.amount)}${c.kind === 'once' ? '' : '<small class="muted">/mês</small>'}</td><td class="num"><b>${money(costTotal(c))}</b></td>
    <td class="num"><button class="btn sm ghost sq" data-act="cost-edit" data-id="${c.id}" aria-label="Editar ${esc(c.desc)}" data-edit>${icon('edit')}</button></td></tr>`;
}
function costTable(list, empty) {
  if (!list.length) return `<div class="panel-pad">${emptyState(empty[0], empty[1])}</div>`;
  const byCat = COST_CATS.map(([id, l]) => [l, list.filter(c => c.cat === id)]).filter(([, l]) => l.length);
  return `<div class="table-wrap"><table class="cs-table"><thead><tr><th>Custo</th><th>Categoria</th><th>Onde</th><th>Quando</th><th class="num">Valor</th><th class="num">No ciclo</th><th></th></tr></thead>
    <tbody>${byCat.map(([l, rows]) => `<tr class="cs-group"><td colspan="5">${esc(l)}</td><td class="num">${money(rows.reduce((n, c) => n + costTotal(c), 0))}</td><td></td></tr>${rows.sort((a, b) => costTotal(b) - costTotal(a)).map(costRow).join('')}`).join('')}</tbody></table></div>`;
}
function costPayroll(rows) {
  return `<div class="cs-lock">${icon('lock')}<span>Vem da <b>Folha dos técnicos</b>, só para leitura. Meses pagos mostram o valor pago; os outros, a previsão pela grade de treinos e o valor da hora.</span><button class="btn sm" data-act="go-payroll">${icon('wallet')} Abrir a Folha</button></div>
  <div class="table-wrap"><table class="cs-table"><thead><tr><th>Mês</th><th>Situação</th><th class="num">Valor</th></tr></thead><tbody>${rows.map(r => `<tr><td><b>${fyCap(fyMonth(r.key))}</b></td>
    <td>${r.payrollPaid ? '<span class="tag nodot st-ok">Paga</span>' : r.state === 'closed' ? '<span class="tag nodot st-warn">A fechar</span>' : '<span class="tag nodot">Prevista</span>'}</td><td class="num">${money(r.payroll)}</td></tr>`).join('')}</tbody>
    <tfoot><tr><td colspan="2"><b>Ciclo ${costYear()}</b></td><td class="num"><b>${money(rows.reduce((n, r) => n + r.payroll, 0))}</b></td></tr></tfoot></table></div>`;
}

function renderCosts() {
  if (typeof fyEnsure === 'function') fyEnsure();
  const rows = costMonthTotals(), M = typeof fyModel === 'function' ? fyModel() : null;
  const sum = f => rows.reduce((n, r) => n + f(r), 0), fixed = sum(r => r.fixed), once = sum(r => r.oneOff), pay = sum(r => r.payroll), paid = sum(r => (r.payrollPaid ? r.payroll : 0));
  const total = fixed + once + pay, fixedList = COSTS.filter(c => c.kind !== 'once'), onceList = COSTS.filter(c => c.kind === 'once');
  const perAthlete = M?.paying ? total / 12 / M.paying : 0;
  const tabs = [['fixed', 'Custos fixos', fixedList.length], ['once', 'Compras', onceList.length], ['payroll', 'Folha dos técnicos', 0]];
  if (!tabs.some(t => t[0] === CV.tab)) CV.tab = 'fixed';
  const body = CV.tab === 'once' ? costTable(onceList, ['Nenhuma compra no ciclo', 'Bolas, redes e outros gastos pontuais entram aqui, no mês da compra.'])
    : CV.tab === 'payroll' ? costPayroll(rows) : costTable(fixedList, ['Nenhum custo fixo', 'Cadastre a locação das quadras e os outros custos que se repetem todo mês.']);
  return `${viewBanner('costs')}<div class="page-head"><div><div class="eyebrow">Finanças · custos</div><h1>Custos</h1><p>Custos fixos e compras do ciclo; a folha dos técnicos entra espelhada.</p></div>
    <div class="head-actions"><span class="cs-cycle ph-context">${icon('calendar')} Ciclo ${costYear()}</span><button class="btn primary" data-act="cost-new" data-edit>${icon('plus')} Novo custo</button></div></div>
  <div class="grid g4 mb">
    ${fyKpi('Custo previsto no ciclo', fyK(total), fyParts([['Folha', pay], ['fixos', fixed], ['compras', once]]), 'wallet')}
    ${fyKpi('Custo médio por mês', fyK(total / 12), `Fixos: ${fyK(fixed / 12)} por mês`, 'calendar')}
    ${fyKpi('Folha dos técnicos', fyK(pay), fyParts([['Paga', paid], ['prevista', pay - paid]]), 'users')}
    ${fyKpi('Custo por atleta', perAthlete ? money(Math.round(perAthlete)) : '—', M ? `Por mês, com ${M.paying} pagantes` : 'Sem pagantes no ciclo', 'target')}
  </div>
  <section class="panel mb"><div class="panel-head"><div><h2>Custos por mês</h2><div class="sub">Ciclo ${costYear()}, do mesmo jeito que entram no Financeiro</div></div></div><div class="panel-pad">${costsChart(rows)}</div></section>
  <section class="panel"><div class="tabs">${tabs.map(([id, l, n]) => `<button class="${CV.tab === id ? 'on' : ''}" data-act="cost-tab" data-tab="${id}">${id === 'payroll' ? icon('lock') : ''}${l}${n ? ` <span class="pill">${n}</span>` : ''}</button>`).join('')}</div>${body}</section>`;
}

/* ─── Novo custo / editar ─── */
function costForm(id) {
  const c = COSTS.find(x => x.id === id) || { kind: 'monthly', cat: 'quadra', from: `${costYear()}-01`, to: `${costYear()}-12`, month: CUR_MONTH };
  const opts = (sel, from) => costMonths().map(k => `<option value="${k}" ${k === sel ? 'selected' : ''}>${fyCap(fyMonth(k))}</option>`).join('');
  const once = c.kind === 'once';
  openDialog(dHead('Custos', id ? 'Editar custo' : 'Novo custo') + `<div class="d-body cs-form">
    <div class="field"><label>Tipo</label><div class="fy-toggle cs-kind" role="radiogroup" aria-label="Tipo de custo">
      <button type="button" role="radio" aria-checked="${!once}" class="${once ? '' : 'on'}" data-act="cost-kind" data-v="monthly">${icon('refresh')}<span>Fixo mensal</span></button>
      <button type="button" role="radio" aria-checked="${once}" class="${once ? 'on' : ''}" data-act="cost-kind" data-v="once">${icon('file')}<span>Compra única</span></button></div></div>
    <div class="field"><label for="csDesc">Descrição</label><input id="csDesc" class="input" value="${esc(c.desc || '')}" placeholder="Ex.: Locação da quadra do Ginásio Norte"></div>
    <div class="row2"><div class="field"><label for="csCat">Categoria</label><select id="csCat" class="select">${COST_CATS.map(([v, l]) => `<option value="${v}" ${c.cat === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field"><label for="csAmount">${once ? 'Valor' : 'Valor por mês'} (R$)</label><input id="csAmount" class="input" type="number" min="0.01" step="0.01" value="${c.amount ? (c.amount / 100).toFixed(2) : ''}"></div></div>
    <div class="row2 cs-when" data-kind="monthly" ${once ? 'hidden' : ''}><div class="field"><label for="csFrom">De</label><select id="csFrom" class="select">${opts(c.from)}</select></div><div class="field"><label for="csTo">Até</label><select id="csTo" class="select">${opts(c.to)}</select></div></div>
    <div class="field cs-when" data-kind="once" ${once ? '' : 'hidden'}><label for="csMonth">Mês da compra</label><select id="csMonth" class="select">${opts(c.month)}</select></div>
    <div class="field"><label for="csScope">Onde <span class="muted">(opcional)</span></label><select id="csScope" class="select"><option value="">Toda a Apollo</option>${NUCLEI.map(n => `<option ${c.scope === n.name ? 'selected' : ''}>${esc(n.name)}</option>`).join('')}</select></div>
    <div class="field"><label for="csNote">Observação <span class="muted">(opcional)</span></label><input id="csNote" class="input" value="${esc(c.note || '')}" placeholder="Ex.: 12 h por mês a R$ 150"></div>
    <div class="err" id="csErr" role="alert"></div></div>
    <div class="d-foot">${id ? `<button class="btn left danger-ghost" data-act="cost-delete" data-id="${id}" data-edit>${icon('trash')} Excluir</button>` : ''}<button class="btn" data-act="close-dialog">Cancelar</button><button class="btn primary" data-act="cost-save" data-id="${id || ''}" data-edit>Salvar</button></div>`, 'drawer');
  $('#dlg').dataset.kind = c.kind;
}
function costKind(v) {
  $('#dlg').dataset.kind = v;
  $$('#dlg .cs-kind button').forEach(b => { const on = b.dataset.v === v; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
  $$('#dlg .cs-when').forEach(el => { el.hidden = el.dataset.kind !== v; });
  $('#dlg label[for="csAmount"]').textContent = `${v === 'once' ? 'Valor' : 'Valor por mês'} (R$)`;
}
async function costSave(id) {
  const kind = $('#dlg').dataset.kind || 'monthly', amount = centsInput($('#csAmount').value), desc = $('#csDesc').value.trim();
  const from = $('#csFrom').value, to = $('#csTo').value;
  if (!desc || !(amount > 0)) { $('#csErr').textContent = 'Informe a descrição e um valor maior que zero.'; return; }
  if (kind === 'monthly' && to < from) { $('#csErr').textContent = 'O mês final vem antes do inicial.'; return; }
  const btn = $('#dlg [data-act="cost-save"]'); if (btn) btn.disabled = true;
  const d = k => `${k}-01`, once = kind === 'once';
  const row = { season: Number(SEASON.year), kind, category: $('#csCat').value, description: desc, amount_cents: amount,
    from_month: once ? null : d(from), to_month: once ? null : d(to), month: once ? d($('#csMonth').value) : null,
    scope: $('#csScope').value || null, note: $('#csNote').value.trim() || null };
  const db = financeDbClient(), { error } = id ? await db.from('finance_costs').update(row).eq('id', id) : await db.from('finance_costs').insert(row);
  if (error) { if (btn) btn.disabled = false; $('#csErr').textContent = /row-level security|permission denied/i.test(error.message) ? 'Seu perfil não pode alterar os custos.' : `Não foi possível salvar: ${error.message}`; return; }
  CV.tab = once ? 'once' : 'fixed';
  $('#dlg').dataset.dirty = '0'; closeDialog(); await fyLoad(); toast(id ? 'Custo atualizado.' : 'Custo salvo.');
}
async function costDelete(id) {
  const c = COSTS.find(x => x.id === id);
  if (!c || !(await confirmBox({ title: `Excluir ${c.desc}?`, text: 'O custo sai do ciclo e do Financeiro.', ok: 'Excluir custo', danger: true }))) return;
  const { error } = await financeDbClient().from('finance_costs').delete().eq('id', id);
  if (error) return toast(`Não foi possível excluir: ${error.message}`, true);
  closeDialog(); await fyLoad(); toast('Custo excluído.');
}
async function costsAction(a, el) {
  switch (a) {
    case 'cost-tab': CV.tab = el.dataset.tab; return render(), true;
    case 'cost-new': return costForm(null), true;
    case 'cost-edit': return costForm(el.dataset.id), true;
    case 'cost-kind': return costKind(el.dataset.v), true;
    case 'cost-save': return costSave(el.dataset.id || null), true;
    case 'cost-delete': return costDelete(el.dataset.id), true;
    case 'go-payroll': return go('payments'), true;
    case 'go-costs': return go('costs'), true;
  }
  return false;
}
