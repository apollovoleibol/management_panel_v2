/* Pacotes de mensalidade adiantada, lado da equipe: acompanhar os pacotes e decidir os pedidos de saída.
   Quem decide precisa do segundo fator (o servidor exige); a devolução é feita pelo Asaas. */
'use strict';

const BILLPK = { loaded: false, loading: false, error: '', packages: [], exits: [] };
const BILLPK_STATUS = { awaiting_payment: ['Aguardando pagamento', 'st-warn'], active: ['Ativo', 'st-ok'], completed: ['Concluído', 'st-cancelado'], exit_requested: ['Saída pedida', 'st-bad'],
  exited: ['Encerrado por saída', 'st-cancelado'], canceled: ['Cancelado', 'st-cancelado'], expired: ['Expirado', 'st-cancelado'] };
const BILLPK_EXEMPT = { atestado: 'Atestado', mudanca_cidade: 'Mudança de cidade', turma_extinta: 'Turma extinta', arrependimento: 'Arrependimento (7 dias)' };
const BILLPK_MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const billPkMonth = (start, offset) => { const y = Number(String(start).slice(0, 4)), i = Number(String(start).slice(5, 7)) - 1 + offset; return `${BILLPK_MONTHS[i % 12]}/${String(y + Math.floor(i / 12)).slice(2)}`; };
const billPkRange = p => `${billPkMonth(p.start_month, 0)} a ${billPkMonth(p.start_month, p.months - 1)}`;
const billPkPending = () => BILLPK.exits.filter(e => e.status === 'requested');
const billPkPackage = id => BILLPK.packages.find(p => p.id === id);
const billPkAthlete = p => ATHLETES.find(a => a.id === p?.athlete_id);
const billPkName = p => esc(billPkAthlete(p)?.name || 'Atleta');
const billPkTag = ([l, c]) => `<span class="tag nodot ${c}">${esc(l)}</span>`;

async function billPackagesLoad(force = false) {
  if (BILLPK.loading || (BILLPK.loaded && !force)) return;
  BILLPK.loading = true; BILLPK.error = '';
  try {
    const db = financeDbClient();
    const [p, e] = await Promise.all([db.from('billing_packages').select('*').order('created_at', { ascending: false }), db.from('billing_package_exits').select('*').order('requested_at', { ascending: false })]);
    if (p.error || e.error) throw (p.error || e.error);
    BILLPK.packages = p.data; BILLPK.exits = e.data; BILLPK.loaded = true;
  } catch (err) { BILLPK.error = err.message || 'Não foi possível carregar os pacotes.'; }
  BILLPK.loading = false;
  if (S.page === 'billing') render();
}

// Conteúdo da aba "Pacotes": primeiro o que precisa de decisão, depois todos os pacotes.
function billPackagesBody() {
  if (!BILLPK.loaded) { if (!BILLPK.loading) billPackagesLoad(); return `<div class="panel-pad muted">${BILLPK.error ? esc(BILLPK.error) : 'Carregando pacotes…'}</div>`; }
  const pending = billPkPending().filter(e => billMatches(billPkPackage(e.package_id)?.athlete_id));
  const list = BILLPK.packages.filter(p => billMatches(p.athlete_id));
  const exits = pending.length ? `<div class="bl-pk-block"><h3>Pedidos de saída para decidir <span class="bl-count is-bad">${pending.length}</span></h3><div class="table-wrap"><table><thead><tr><th>Atleta</th><th>Pacote</th><th>Motivo</th><th>Usado</th><th>Taxa</th><th>Devolver</th><th></th></tr></thead><tbody>${pending.map(e => {
    const p = billPkPackage(e.package_id) || {};
    return `<tr><td><strong>${billPkName(p)}</strong><div class="hint">pedido em ${billDate(e.requested_at)}</div></td><td>${p.months} meses<div class="hint">${esc(billPkRange(p))} · ${money(p.total_cents)}</div></td>
      <td>${e.exemption ? esc(BILLPK_EXEMPT[e.exemption] || e.exemption) : 'Outro motivo'}${e.reason ? `<div class="hint">${esc(e.reason)}</div>` : ''}</td>
      <td class="num">${e.months_used} mês(es)<div class="hint">${money(e.used_cents)}</div></td><td class="num">${money(e.fee_cents)}<div class="hint">${esc(String(e.fee_percent).replace('.', ','))}%</div></td>
      <td class="num"><b>${money(e.refund_cents)}</b></td><td class="row-actions"><button class="btn sm primary" data-act="pk-review" data-id="${e.id}" data-edit>Analisar</button></td></tr>`;
  }).join('')}</tbody></table></div></div>` : '';
  const waiting = BILLPK.exits.filter(e => e.status === 'approved' && billMatches(billPkPackage(e.package_id)?.athlete_id));
  const refunds = waiting.length ? `<div class="bl-pk-block"><h3>Devoluções aguardando o Asaas <span class="bl-count">${waiting.length}</span></h3><div class="banner warn">${icon('alert')}<span>O Asaas pode pedir a autorização do dono da conta para concluir o estorno. Confira em Cobranças do Asaas.</span></div><div class="table-wrap"><table><thead><tr><th>Atleta</th><th>Pacote</th><th>Devolver</th><th>Aprovado em</th></tr></thead><tbody>${waiting.map(e => {
    const p = billPkPackage(e.package_id) || {};
    return `<tr><td><strong>${billPkName(p)}</strong></td><td>${p.months} meses<div class="hint">${esc(billPkRange(p))}</div></td><td class="num"><b>${money(e.refund_cents)}</b></td><td>${e.decided_at ? billDate(e.decided_at) : ''}</td></tr>`;
  }).join('')}</tbody></table></div></div>` : '';
  const all = list.length ? `<div class="bl-pk-block"><h3>Todos os pacotes</h3><div class="table-wrap"><table><thead><tr><th>Atleta</th><th>Período</th><th>Valor</th><th>Pagamento</th><th>Situação</th></tr></thead><tbody>${list.map(p => `<tr>
      <td><strong>${billPkName(p)}</strong></td><td>${p.months} meses<div class="hint">${esc(billPkRange(p))}</div></td>
      <td class="num"><b>${money(p.total_cents)}</b><div class="hint">${esc(String(p.discount_percent).replace('.', ','))}% de desconto</div></td>
      <td>${p.method === 'CREDIT_CARD' ? 'Cartão' : 'Pix'}${p.paid_at ? `<div class="hint">pago em ${billDate(p.paid_at)}</div>` : ''}</td><td>${billPkTag(BILLPK_STATUS[p.status] || [p.status, ''])}</td></tr>`).join('')}</tbody></table></div></div>`
    : emptyState('Nenhum pacote contratado', 'Quando um atleta ou responsável contratar um pacote na Área do atleta, ele aparece aqui.');
  return `${BILLPK.error ? `<div class="banner warn">${icon('alert')}<span>${esc(BILLPK.error)}</span></div>` : ''}${exits}${refunds}${all}`;
}

// Chama a função de pacotes; se o servidor pedir o segundo fator, confirma e repete uma vez (como em Mensalidades).
async function packageInvoke(body) {
  const call = () => financeDbClient().functions.invoke('billing-package', { body });
  let result = await call();
  if (result.error && await billingErrorCode(result.error) === 'MFA_REQUIRED') {
    if (!(typeof apolloEnsureMfa === 'function' && await apolloEnsureMfa())) throw new Error('Confirme o segundo fator para continuar.');
    result = await call();
  }
  if (result.error) { let msg = result.error.message; try { msg = (await result.error.context.json()).error || msg; } catch { /* mantém a mensagem */ } throw new Error(msg); }
  if (result.data?.error) throw new Error(result.data.error);
  return result.data;
}

// O que volta se a taxa da política for aplicada (isenção não aceita) ou não (comprovante conferido).
function billPkAmounts(ex, pkg) {
  const percent = Number(pkg?.policy_snapshot?.exitFeePercent ?? ex.fee_percent), fee = Math.round(ex.balance_cents * percent / 100);
  return { withFee: { fee, percent, refund: ex.balance_cents - fee }, withoutFee: { fee: 0, percent: 0, refund: ex.balance_cents } };
}
function billPkReview(exitId) {
  const ex = BILLPK.exits.find(x => x.id === exitId), pkg = ex && billPkPackage(ex.package_id);
  if (!ex || !pkg || ex.status !== 'requested') return toast('Este pedido já foi decidido. Atualize a lista.', true);
  const claimed = ex.exemption && ex.exemption !== 'arrependimento', amt = billPkAmounts(ex, pkg);
  const line = (label, value, strong = false) => `<div class="stat-line${strong ? ' strong' : ''}"><span>${label}</span><b>${value}</b></div>`;
  openDialog(dHead('Pacotes', 'Pedido de saída', `${billPkName(pkg)} · ${pkg.months} meses (${esc(billPkRange(pkg))})`) + `<div class="d-body" id="pkReview">
    ${line('Pago no pacote', money(pkg.total_cents))}${line(`Meses já usados (${ex.months_used}), a preço de pontualidade`, money(ex.used_cents))}${line('Saldo não usado', money(ex.balance_cents))}
    ${ex.exemption === 'arrependimento' ? '<p class="hint">Dentro do prazo de arrependimento: devolução integral, sem taxa.</p>' : ''}
    ${claimed ? `<div class="banner warn">${icon('alert')}<span>Na Área do atleta, foi informado <b>${esc(BILLPK_EXEMPT[ex.exemption])}</b>${ex.reason ? ` · “${esc(ex.reason)}”` : ''}. Confira o comprovante antes de isentar a taxa.</span></div>
      <label class="check"><input type="checkbox" id="pkExempt"> Conferi o comprovante e aceito a isenção da taxa</label>` : `${ex.reason ? `<p class="hint">Motivo: ${esc(ex.reason)}</p>` : ''}`}
    <div id="pkTotals">${line(`Taxa de saída (${esc(String((claimed ? amt.withFee : { percent: ex.fee_percent }).percent).replace('.', ','))}%)`, money(claimed ? amt.withFee.fee : ex.fee_cents))}${line('Devolver a quem pagou', money(claimed ? amt.withFee.refund : ex.refund_cents), true)}</div>
    <p class="hint">A devolução é feita pelo Asaas, na mesma forma de pagamento da compra. Não dá para desfazer.</p><div class="err" id="pkErr" role="alert"></div></div>
    <div class="d-foot"><button class="btn" data-act="close-dialog">Fechar</button><button class="btn danger" id="pkReject" data-edit>Recusar pedido</button><button class="btn primary" id="pkApprove" data-edit>${icon('check')} Aprovar e devolver</button></div>`, 'drawer');
  const refresh = () => {
    const ok = claimed && $('#pkExempt')?.checked, pick = ok ? amt.withoutFee : amt.withFee;
    if (claimed) { $('#pkTotals').innerHTML = `${line(`Taxa de saída (${String(pick.percent).replace('.', ',')}%)`, money(pick.fee))}${line('Devolver a quem pagou', money(pick.refund), true)}`; $('#pkApprove').lastChild.textContent = ` Aprovar e devolver ${money(pick.refund)}`; }
  };
  $('#pkExempt')?.addEventListener('change', refresh); refresh();
  const decide = async (action, button, busyText) => {
    $('#pkErr').textContent = ''; const label = button.innerHTML; button.disabled = true; button.textContent = busyText;
    try {
      await packageInvoke({ action, exitId: ex.id, ...(action === 'exit_approve' ? { exemptionAccepted: !!$('#pkExempt')?.checked } : {}) });
      closeDialog(); await billPackagesLoad(true); toast(action === 'exit_approve' ? 'Saída aprovada. O Asaas fará a devolução.' : 'Pedido recusado. O pacote continua ativo.');
    } catch (e) { $('#pkErr').textContent = e.message; button.disabled = false; button.innerHTML = label; }
  };
  $('#pkApprove').onclick = async () => {
    const ok = claimed && $('#pkExempt')?.checked, refund = (ok ? amt.withoutFee : amt.withFee).refund;
    if (!(await confirmBox({ title: 'Aprovar a saída?', text: `Vamos pedir ao Asaas a devolução de <b>${money(refund)}</b>. Esta ação não pode ser desfeita.`, ok: 'Aprovar e devolver' }))) return;
    await decide('exit_approve', $('#pkApprove'), 'Aprovando…');
  };
  $('#pkReject').onclick = async () => {
    if (!(await confirmBox({ title: 'Recusar o pedido?', text: 'O pacote continua ativo e não há devolução.', ok: 'Recusar pedido', danger: true }))) return;
    await decide('exit_reject', $('#pkReject'), 'Recusando…');
  };
}

async function billingPackageAction(act, el) {
  if (act === 'pk-review') return billPkReview(el.dataset.id);
}
