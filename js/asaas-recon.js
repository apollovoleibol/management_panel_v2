/* Financeiro · aba Asaas: conciliação diária (migração 105, função asaas-reconcile).
   Mostra, de cima para baixo, só o que importa: se está tudo certo, o que precisa de atenção e o extrato do mês.
   Nada aqui escreve no Asaas: "Conferir agora" só lê, e "Conferido" grava uma nota no Huddle. */
'use strict';

const AR = { month: '', data: null, loading: false, error: '', at: 0, running: false, showReviewed: false };
const AR_TYPES = {
  PAYMENT_RECEIVED: 'Cobrança recebida', PAYMENT_FEE: 'Taxa da cobrança', PAYMENT_MESSAGING_NOTIFICATION_FEE: 'Taxa de mensageria',
  PAYMENT_NOTIFICATION_FEE: 'Taxa de notificação', PAYMENT_REFUND: 'Estorno', PAYMENT_REVERSAL: 'Estorno', PAYMENT_CHARGEBACK: 'Contestação de cartão',
  PAYMENT_CHARGEBACK_REVERSAL: 'Contestação revertida', TRANSFER: 'Transferência', TRANSFER_FEE: 'Taxa de transferência', TRANSFER_REVERSAL: 'Transferência devolvida',
  RECEIVABLE_ANTICIPATION_GROSS_CREDIT: 'Antecipação', RECEIVABLE_ANTICIPATION_FEE: 'Taxa de antecipação', RECEIVABLE_ANTICIPATION_DEBIT: 'Antecipação descontada',
  PIX_TRANSACTION_DEBIT: 'Pix enviado', PIX_TRANSACTION_CREDIT: 'Pix recebido', BILL_PAYMENT: 'Pagamento de conta', ASAAS_CARD_TRANSACTION: 'Cartão Asaas',
  INVOICE_FEE: 'Taxa de nota fiscal', CREDIT: 'Crédito', DEBIT: 'Débito'
};
const arType = t => AR_TYPES[t] || String(t || '').toLowerCase().replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
const arDate = d => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const arWhen = ts => { if (!ts) return 'nunca'; const d = new Date(ts); return `${d.toLocaleDateString('pt-BR')} às ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`; };

function arLoad(force = false) {
  const month = S.fin.month;
  if (AR.loading || typeof financeDbClient !== 'function') return;
  if (!force && AR.month === month && (AR.data || AR.error) && Date.now() - AR.at < 60000) return;
  AR.loading = true; AR.month = month;
  Promise.resolve().then(() => financeDbClient().rpc('asaas_recon_overview', { p_month: `${month}-01` }))
    .then(({ data, error }) => { AR.data = error ? null : data; AR.error = error ? error.message || 'Falha ao consultar' : ''; },
      e => { AR.data = null; AR.error = e?.message || 'Falha ao consultar'; })
    .finally(() => { AR.loading = false; AR.at = Date.now(); if (S.page === 'finance' && S.fin.tab === 'asaas') render(); });
}

function finAsaasHtml() {
  if (typeof seesHealth === 'function' && !seesHealth() && !AR.data) return `<div class="panel-pad">${emptyState('Só para administração e financeiro', 'A conciliação com o Asaas fica visível para a administração e o financeiro.')}</div>`;
  arLoad();
  if (!AR.data) return AR.error ? `<div class="panel-pad"><div class="banner warn">${icon('alert')}<span>Não foi possível carregar a conciliação: ${esc(AR.error)}</span><button class="btn sm" data-act="ar-reload">Tentar de novo</button></div></div>`
    : `<div class="panel-pad ar-loading"><span class="sk-line" style="width:40%"></span><span class="sk-line" style="width:70%"></span><span class="sk-block"></span></div>`;
  const d = AR.data, run = d.last_run || {}, findings = d.findings || [];
  const open = findings.filter(f => !f.resolved_at && !f.reviewed_at).sort((a, b) => (a.severity === 'bad' ? 0 : 1) - (b.severity === 'bad' ? 0 : 1));
  const reviewed = findings.filter(f => f.reviewed_at);
  const hooks = run.webhooks || [], hookOk = hooks.length && hooks.every(w => w.enabled && !w.interrupted);
  const stale = !d.last_ok || Date.now() - new Date(d.last_ok).getTime() > 36 * 36e5;
  const bad = open.filter(f => f.severity === 'bad').length;
  const tone = stale || bad ? 'bad' : open.length ? 'warn' : 'ok';
  const headline = stale ? 'A cópia diária do Asaas não rodou' : bad ? `${bad} divergência${bad > 1 ? 's' : ''} com o Asaas` : open.length ? `${open.length} movimento${open.length > 1 ? 's' : ''} para conferir` : 'Tudo bate com o Asaas';
  const ledger = d.ledger || [], t = d.totals || {};
  return `<div class="ar">
    <div class="ar-status is-${tone}">
      <span class="ar-dot">${icon(tone === 'ok' ? 'check' : 'alert')}</span>
      <div class="ar-status-txt"><b>${headline}</b>
        <small>Última conferência: ${esc(arWhen(d.last_ok))}${run.ok === false ? ` · a última tentativa falhou: ${esc(run.error || '')}` : ''}</small></div>
      <dl class="ar-facts">
        <div><dt>Saldo no Asaas</dt><dd>${run.balance_cents == null ? '—' : money(run.balance_cents)}</dd></div>
        <div><dt>Avisos do Asaas</dt><dd class="${hookOk ? 'ok' : 'bad'}">${hooks.length ? (hookOk ? 'Funcionando' : 'Pausados') : '—'}</dd></div>
      </dl>
      <button class="btn" data-act="ar-run" ${AR.running ? 'disabled' : ''}>${icon('refresh')} ${AR.running ? 'Conferindo…' : 'Conferir agora'}</button>
    </div>

    ${open.length ? `<section class="ar-block"><h3>Precisa de atenção</h3><ul class="ar-list">${open.map(f => `<li class="ar-item is-${f.severity}">
        <span class="ar-tag">${f.severity === 'bad' ? 'Divergência' : 'Conferir'}</span>
        <div class="ar-item-txt"><b>${esc(f.title)}</b><small>${esc(f.body || '')}${f.occurred_on ? ` · ${arDate(f.occurred_on)}` : ''}</small></div>
        ${f.value_cents != null ? `<span class="ar-val ${f.value_cents < 0 ? 'neg' : ''}">${money(f.value_cents)}</span>` : '<span></span>'}
        <button class="btn sm" data-act="ar-review" data-k="${esc(f.key)}">${icon('check')} Conferido</button></li>`).join('')}</ul>
      <p class="ar-hint">Divergências somem sozinhas quando o Asaas e o Huddle voltam a bater. Movimentos para conferir saem da lista quando você explica o que são.</p></section>` : ''}

    <section class="ar-block">
      <div class="ar-block-head"><h3>Extrato do Asaas · ${esc(monthLabelLong(S.fin.month))}</h3>
        <div class="ar-sum"><span>Entradas <b class="ok">${money(t.in || 0)}</b></span><span>Saídas <b class="bad">${money(Math.abs(t.out || 0))}</b></span></div></div>
      ${ledger.length ? `<div class="table-wrap ar-table"><table><thead><tr><th>Data</th><th>Movimento</th><th>Atleta</th><th class="num">Valor</th><th class="num">Saldo</th></tr></thead><tbody>
        ${ledger.map(l => `<tr class="${l.finding && !l.finding.reviewed ? 'ar-unexplained' : ''}"><td>${arDate(l.date)}</td>
          <td><b>${esc(arType(l.type))}</b><small>${esc(l.description || '')}</small></td>
          <td>${l.athlete ? esc(displayName(l.athlete)) : l.known ? '<span class="muted">Sem atleta</span>' : '<span class="ar-flag">Sem cobrança no Huddle</span>'}</td>
          <td class="num ${l.value_cents < 0 ? 'neg' : 'pos'}">${l.value_cents < 0 ? '−' : '+'} ${money(Math.abs(l.value_cents))}</td>
          <td class="num muted">${l.balance_cents == null ? '' : money(l.balance_cents)}</td></tr>`).join('')}
        </tbody></table></div>` : emptyState('Nenhum movimento neste mês', 'O extrato do Asaas não tem entradas nem saídas no mês escolhido.')}
    </section>

    ${reviewed.length ? `<section class="ar-block"><button class="ar-toggle" data-act="ar-reviewed" aria-expanded="${AR.showReviewed}">${icon(AR.showReviewed ? 'arrow' : 'right')} Já conferidos (${reviewed.length})</button>
      ${AR.showReviewed ? `<ul class="ar-list is-done">${reviewed.map(f => `<li class="ar-item"><span class="ar-tag">Conferido</span>
        <div class="ar-item-txt"><b>${esc(f.title)}</b><small>${esc(f.review_note || '')} · ${esc(f.reviewed_by || '')} em ${arDate(f.reviewed_at)}</small></div>
        ${f.value_cents != null ? `<span class="ar-val">${money(f.value_cents)}</span>` : '<span></span>'}
        <button class="btn sm ghost" data-act="ar-reopen" data-k="${esc(f.key)}">Reabrir</button></li>`).join('')}</ul>` : ''}</section>` : ''}
  </div>`;
}
const monthLabelLong = key => { const [y, m] = String(key).split('-').map(Number); return `${MONTHS[m - 1]} de ${y}`; };

function arReviewDialog(f) {
  openDialog(dHead('Conciliação com o Asaas', 'Marcar como conferido', esc(`${f.title} · ${f.body || ''}`)) + `<div class="d-body">
    <div class="field"><label for="arNote">O que é este movimento?</label><input id="arNote" class="input" maxlength="300" placeholder="Ex.: teste de produção, transferência para a conta da Apollo"></div>
    <div class="err" id="arErr" role="alert"></div></div>
    <div class="d-foot"><button class="btn" data-act="close-dialog">Cancelar</button><button class="btn primary" id="arSave" data-k="${esc(f.key)}">${icon('check')} Conferido</button></div>`);
  setTimeout(() => $('#arNote')?.focus(), 30);
  $('#arSave').onclick = async () => {
    const note = $('#arNote').value.trim();
    if (note.length < 3) { $('#arErr').textContent = 'Escreva em poucas palavras o que é este movimento.'; return; }
    loadingBtn($('#arSave'), true);
    const { error } = await financeDbClient().rpc('asaas_recon_review', { p_key: f.key, p_note: note });
    loadingBtn($('#arSave'), false);
    if (error) { $('#arErr').textContent = error.message; return; }
    closeDialog(); toast('Movimento conferido.'); arAfterChange();
  };
}
function arAfterChange() { AR.at = 0; arLoad(true); if (typeof ovHealthLoad === 'function') ovHealthLoad(true); }

async function arAction(a, el) {
  if (a === 'ar-reload') { AR.error = ''; return arLoad(true); }
  if (a === 'ar-reviewed') { AR.showReviewed = !AR.showReviewed; return render(); }
  if (a === 'ar-review') { const f = (AR.data?.findings || []).find(x => x.key === el.dataset.k); if (f) arReviewDialog(f); return; }
  if (a === 'ar-reopen') {
    const { error } = await financeDbClient().rpc('asaas_recon_reopen', { p_key: el.dataset.k });
    if (error) return toast(error.message, true);
    toast('Item reaberto.'); return arAfterChange();
  }
  if (a === 'ar-run') {
    AR.running = true; render();
    try {
      const { data, error } = await financeDbClient().functions.invoke('asaas-reconcile', { body: { trigger: 'manual' } });
      if (error || !data?.ok) throw new Error(data?.error || error?.message || 'A conferência falhou.');
      toast(data.open ? `Conferência feita: ${data.open} item(ns) para olhar.` : 'Conferência feita: tudo bate com o Asaas.');
    } catch (e) { toast(e.message, true); }
    AR.running = false; arAfterChange(); render();
  }
}
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act^="ar-"]'); if (!el) return;
  if (el.dataset.act === 'ar-open') { e.stopPropagation(); S.fin.tab = 'asaas'; closeDialog(); return go('finance'); }
  if (S.page !== 'finance') return;
  e.stopPropagation(); arAction(el.dataset.act, el);
}, true);
