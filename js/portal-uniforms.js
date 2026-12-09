/* Uniformes na Área do atleta (migração 079). Lê public.uniform_portal() (só os atletas da conta) e compra pela função
   uniform-order, que refaz o preço no servidor: a tela manda só peça, tamanho, quantidade e forma de pagamento.
   Sem período aberto para a equipe do atleta, o cartão só pede para aguardar a abertura pela administração. */
'use strict';
window.PortalUniforms = (() => {
  const CLOSED = 'Aguarde a abertura das encomendas pela administração para fazer a compra do seu uniforme';
  const state = { loaded: false, loading: false, error: false, periods: [], orders: [], today: '', cart: null, busy: false };
  const esc = v => portalEsc(v);
  const ui = () => window.PortalBilling.ui;
  const dialogEl = () => document.querySelector('#billingDialog');
  const STEPS = [['pedido', 'Pedido'], ['pago', 'Pago'], ['em_producao', 'Em produção'], ['pronto', 'Pronto para retirada'], ['entregue', 'Entregue']];
  const KIND = { treino: 'Treino', jogo: 'Jogo' };
  const SHIRT = '<svg class="pk-glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3 3 6l2 5 2-1v11h10V10l2 1 2-5-5-3c-.5 1.7-2 3-4 3s-3.5-1.3-4-3Z"/></svg>';
  const photo = path => { if (!path) return ''; try { return financeDbClient().storage.from('uniformes').getPublicUrl(path).data.publicUrl || ''; } catch { return ''; } };

  async function load() {
    if (state.loading) return;
    state.loading = true;
    try {
      const { data, error } = await financeDbClient().rpc('uniform_portal');
      if (error) throw error;
      state.periods = Array.isArray(data?.periods) ? data.periods : [];
      state.orders = Array.isArray(data?.orders) ? data.orders : [];
      state.today = data?.today || ''; state.error = false;
    } catch {
      // Sem a migração ou fora do ar: o cartão mostra o período como fechado, sem travar a aba de pagamentos
      state.periods = []; state.orders = []; state.error = true;
    } finally { state.loading = false; state.loaded = true; }
  }
  async function call(body) {
    const { data, error } = await financeDbClient().functions.invoke('uniform-order', { body });
    let out = data;
    if (error) { try { out = await error.context.json(); } catch { out = null; } }
    if (!out || out.error) throw new Error(out?.error || 'Não foi possível concluir agora. Tente novamente em instantes.');
    return out;
  }
  const openFor = athlete => state.periods.filter(p => (p.athlete_ids || []).includes(athlete.id) && (!state.today || p.closes_on >= state.today));
  const ordersOf = athlete => state.orders.filter(o => o.athlete_id === athlete.id);

  // ─── Cartão na aba de pagamentos ───
  function render(athlete) {
    if (!state.loaded) { if (!state.loading) load().then(() => { if (PORTAL.tab === 'pay') portalRender(); }); return `<section class="pk-card uni-card is-wait" aria-busy="true"><span class="pk-icon" aria-hidden="true">${SHIRT}</span><div><strong>Uniformes</strong><p>Conferindo as encomendas…</p></div></section>`; }
    const periods = openFor(athlete), orders = ordersOf(athlete);
    const head = periods.length
      ? periods.map(p => {
        const pending = orders.find(o => o.period_id === p.id && o.status === 'pedido');
        return `<div class="uni-open"><p><b>${esc(p.title)}</b> · encomendas até ${portalDate(p.closes_on)}${p.delivery_on ? `. Previsão de entrega: ${portalDate(p.delivery_on)}` : ''}.</p>
          <div class="pb-auto-actions">${pending
            ? `<button class="btn primary" data-uni-pay="${esc(pending.id)}">Pagar pedido pendente</button><button class="btn ghost" data-uni-cancel="${esc(pending.id)}">Cancelar pedido</button>`
            : `<button class="btn primary" data-uni-open="${esc(p.id)}">Fazer pedido</button>`}</div></div>`; }).join('')
      : `<p class="uni-closed">${esc(CLOSED)}</p>`;
    return `<section class="pk-card uni-card ${periods.length ? '' : 'is-off'}" aria-labelledby="uniTitle"><span class="pk-icon" aria-hidden="true">${SHIRT}</span><div class="uni-body">
      <strong id="uniTitle">Uniformes</strong>${head}${orders.map(orderHtml).join('')}</div></section>`;
  }
  // Início (app Atleta Apollo): com encomendas abertas, um cartão em destaque; sem período aberto, só os pedidos em andamento
  function home(athlete) {
    if (!state.loaded) { if (!state.loading) load().then(() => { if (PORTAL.tab === 'home') portalRender(); }); return ''; }
    const periods = openFor(athlete), orders = ordersOf(athlete).filter(o => o.status !== 'entregue' && o.status !== 'cancelado');
    if (!periods.length && !orders.length) return '';
    const head = periods.map(p => {
      const pending = orders.find(o => o.period_id === p.id && o.status === 'pedido');
      return `<div class="uni-open"><p><b>${esc(p.title)}</b> · encomendas até ${portalDate(p.closes_on)}${p.delivery_on ? `. Previsão de entrega: ${portalDate(p.delivery_on)}` : ''}.</p>
        <div class="pb-auto-actions">${pending
          ? `<button class="btn primary" data-uni-pay="${esc(pending.id)}">Pagar pedido pendente</button><button class="btn ghost" data-uni-cancel="${esc(pending.id)}">Cancelar pedido</button>`
          : `<button class="btn primary" data-uni-open="${esc(p.id)}">Fazer pedido</button>`}</div></div>`; }).join('');
    return `<section class="pk-card uni-card uni-home${periods.length ? ' is-hot' : ''}" aria-labelledby="uniHomeTitle"><span class="pk-icon" aria-hidden="true">${SHIRT}</span><div class="uni-body">
      <span class="uni-kicker">${periods.length ? 'Encomendas abertas' : 'Seu pedido'}</span><strong id="uniHomeTitle">Uniformes</strong>${head}${orders.map(orderHtml).join('')}</div></section>`;
  }
  function orderHtml(o) {
    const idx = STEPS.findIndex(s => s[0] === o.status);
    const lines = (o.items || []).map(l => `${l.quantity}× ${esc(l.name)} (${esc(l.size)})`).join(' · ');
    const eta = o.delivery_on && ['pago', 'em_producao'].includes(o.status) ? `<p class="uni-note">Previsão de entrega: ${portalDate(o.delivery_on)}.</p>` : '';
    const pickup = o.status === 'pronto' && o.pickup_note ? `<p class="uni-note"><b>Retirada:</b> ${esc(o.pickup_note)}</p>` : '';
    return `<div class="uni-order"><p class="uni-order-head"><span>${esc(o.period_title)} · ${portalMoney(o.total_cents)}</span><span class="uni-chip is-${esc(o.status)}">${esc(STEPS[idx]?.[1] || o.status)}</span></p>
      <p class="uni-lines">${lines}</p>
      <ol class="uni-steps" aria-label="Andamento do pedido">${STEPS.map((s, i) => `<li class="${i < idx ? 'done' : i === idx ? 'now' : ''}"${i === idx ? ' aria-current="step"' : ''}>${esc(s[1])}</li>`).join('')}</ol>${eta}${pickup}</div>`;
  }

  // ─── Escolha das peças ───
  function sizeChart(chart) {
    if (!chart || !Array.isArray(chart.rows) || !chart.rows.length) return '';
    const cols = Array.isArray(chart.columns) ? chart.columns : [];
    return `<details class="uni-chart"><summary>Tabela de medidas</summary><div class="uni-chart-wrap"><table>${cols.length ? `<thead><tr>${cols.map(c => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead>` : ''}
      <tbody>${chart.rows.map(r => `<tr>${(Array.isArray(r) ? r : []).map((c, i) => i ? `<td>${esc(c)}</td>` : `<th scope="row">${esc(c)}</th>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
  }
  function itemHtml(it) {
    const src = photo(it.photo_path);
    return `<article class="uni-item" data-uni-item="${esc(it.id)}">${src ? `<img src="${esc(src)}" alt="${esc(it.name)}" loading="lazy" width="96" height="96">` : `<span class="uni-ph" aria-hidden="true">${SHIRT}</span>`}
      <div class="uni-item-main"><p class="uni-item-top"><b>${esc(it.name)}</b><span class="uni-tag">${esc(KIND[it.kind] || it.kind)}</span></p>
        <p class="uni-price">${portalMoney(it.price_cents)}</p>${it.description ? `<p class="uni-desc">${esc(it.description)}</p>` : ''}${sizeChart(it.size_chart)}
        <div class="uni-pick"><label>Tamanho<select class="input" data-uni-size><option value="">—</option>${(it.sizes || []).map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join('')}</select></label>
          <label>Quantidade<input class="input" type="number" min="0" max="10" step="1" value="0" inputmode="numeric" data-uni-qty></label></div></div></article>`;
  }
  function picked() {
    const f = state.cart; if (!f) return [];
    return [...document.querySelectorAll('[data-uni-item]')].map(el => {
      const it = f.period.items.find(i => i.id === el.dataset.uniItem), size = el.querySelector('[data-uni-size]')?.value || '';
      const qty = Math.max(0, Math.min(10, Math.floor(Number(el.querySelector('[data-uni-qty]')?.value) || 0)));
      return { it, size, qty };
    }).filter(x => x.it && x.qty > 0);
  }
  function refresh() {
    const lines = picked(), total = lines.reduce((n, x) => n + x.qty * x.it.price_cents, 0), missing = lines.some(x => !x.size);
    const btn = document.querySelector('#uniBuy'), sum = document.querySelector('#uniSummary');
    if (sum) sum.innerHTML = lines.length ? lines.map(x => `<p class="pk-line"><span>${x.qty}× ${esc(x.it.name)}${x.size ? ` (${esc(x.size)})` : ' · <em>escolha o tamanho</em>'}</span><b>${portalMoney(x.qty * x.it.price_cents)}</b></p>`).join('') + `<p class="pk-line pk-strong"><span>Total</span><b>${portalMoney(total)}</b></p>` : '<p class="pbd-hint">Escolha tamanho e quantidade das peças que quer comprar.</p>';
    if (btn) { btn.disabled = !lines.length || missing || total < 500; btn.textContent = lines.length ? `Pagar ${portalMoney(total)}` : 'Pagar'; }
  }
  function open(periodId) {
    const athlete = portalCurrent(), period = state.periods.find(p => p.id === periodId);
    if (!athlete || !period) return;
    state.cart = { athleteId: athlete.id, period };
    dialogEl().innerHTML = `<div class="billing-dialog-content pk-dialog uni-dialog">${ui().dialogHead(esc(period.title), `Encomendas até ${portalDate(period.closes_on)} · ${esc(athlete.full_name)}`)}
      <div class="uni-items">${period.items.map(itemHtml).join('')}</div>
      <div id="uniSummary" class="pk-summary" aria-live="polite"></div>
      <div class="pk-methods" role="radiogroup" aria-label="Forma de pagamento">
        <label class="pk-method"><input type="radio" name="uniMethod" value="PIX" checked><span><strong>Pix</strong><small>Confirmação em instantes</small></span></label>
        <label class="pk-method"><input type="radio" name="uniMethod" value="CREDIT_CARD"><span><strong>Cartão de crédito</strong><small>Na página segura do Asaas</small></span></label></div>
      <p class="pbd-hint">${period.delivery_on ? `Previsão de entrega: ${portalDate(period.delivery_on)}. ` : ''}${period.pickup_note ? `Retirada: ${esc(period.pickup_note)}.` : 'Retirada no clube; avisamos aqui quando estiver pronto.'}</p>
      <div id="billingDialogMessage" class="pbd-msg" role="status" aria-live="polite"></div>
      <button id="uniBuy" class="btn primary pb-cta" data-uni-buy disabled>Pagar</button>
      <p class="pbd-foot">O valor final é conferido no servidor antes da cobrança.</p></div>`;
    ui().openSheet(dialogEl()); refresh();
  }
  function paySheet(r) {
    state.watch = r.orderId || null;
    const card = r.method === 'CREDIT_CARD', url = ui().safeUrl(r.invoiceUrl, true), pix = r.pix && typeof r.pix.payload === 'string' && r.pix.payload ? r.pix : null;
    const qr = pix && typeof pix.encodedImage === 'string' && /^[A-Za-z0-9+/=\r\n]+$/.test(pix.encodedImage) && pix.encodedImage.length < 1000000 ? pix.encodedImage.replace(/[\r\n]/g, '') : '';
    dialogEl().innerHTML = `<div class="billing-dialog-content">${ui().dialogHead(card ? 'Pagar uniforme com cartão' : 'Pagar uniforme com Pix', `<b>${portalMoney(r.totalCents)}</b>`)}
      ${pix && !card ? `<div class="billing-pix pbd-pix">${qr ? `<img src="data:image/png;base64,${qr}" alt="QR Code Pix do pedido de uniforme" width="200" height="200">` : ''}<p class="pbd-hint">Abra o app do seu banco, escolha Pix e leia o QR Code, ou copie o código abaixo.</p><textarea id="billingPixCode" readonly rows="3">${esc(pix.payload)}</textarea><button class="btn primary pb-cta" data-billing-copy>Copiar código Pix</button><p id="billingCopyStatus" role="status" aria-live="polite"></p></div>` : ''}
      ${url ? `<a class="btn ${card || !pix ? 'primary pb-cta' : 'ghost pbd-link'}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${card ? 'Abrir página segura de pagamento' : 'Abrir página do Asaas'}</a>` : ''}
      <div id="billingDialogMessage" class="pbd-msg" role="status" aria-live="polite"></div>
      <button class="btn pbd-return" data-uni-refresh>Já paguei · atualizar</button><p class="pbd-foot">O pedido aparece como pago assim que o Asaas confirmar.</p></div>`;
    ui().openSheet(dialogEl());
  }
  async function buy(trigger) {
    const f = state.cart; if (!f || state.busy) return;
    const lines = picked();
    if (!lines.length || lines.some(x => !x.size)) { ui().message('Escolha o tamanho de cada peça.'); return; }
    const method = document.querySelector('input[name=uniMethod]:checked')?.value === 'CREDIT_CARD' ? 'CREDIT_CARD' : 'PIX';
    state.busy = true; ui().loading(trigger, true); trigger.disabled = true;
    try {
      const r = await call({ action: 'create', athleteId: f.athleteId, periodId: f.period.id, method, items: lines.map(x => ({ itemId: x.it.id, size: x.size, quantity: x.qty })) });
      state.cart = null; paySheet(r); load();
    } catch (e) { ui().message(e.message); trigger.disabled = false; } finally { state.busy = false; ui().loading(trigger, false); }
  }
  async function act(kind, id, trigger) {
    if (state.busy) return;
    if (kind === 'cancel') {
      const { result } = await portalSheet({ title: 'Cancelar este pedido de uniforme?', body: 'A cobrança é cancelada e você pode fazer outro pedido enquanto as encomendas estiverem abertas.', yes: 'Cancelar pedido', no: 'Manter pedido' });
      if (result !== 'yes') return;
    }
    state.busy = true; ui().loading(trigger, true);
    try {
      const r = await call({ action: kind, orderId: id });
      if (kind === 'pay' && r.status === 'pedido') paySheet(r);
      else { portalToast(kind === 'cancel' ? 'Pedido cancelado.' : 'Pagamento confirmado!'); }
      await load(); portalRender();
    } catch (e) { portalToast(e.message, true); } finally { state.busy = false; ui().loading(trigger, false); }
  }

  document.addEventListener('input', e => { if (state.cart && e.target?.closest?.('[data-uni-item]')) refresh(); });
  document.addEventListener('change', e => { if (state.cart && e.target?.closest?.('[data-uni-item]')) refresh(); });
  document.addEventListener('click', async e => {
    const t = e.target?.closest?.('[data-uni-open],[data-uni-buy],[data-uni-pay],[data-uni-cancel],[data-uni-refresh]'); if (!t) return;
    e.preventDefault();
    if (t.hasAttribute('data-uni-open')) open(t.dataset.uniOpen);
    else if (t.hasAttribute('data-uni-buy')) await buy(t);
    else if (t.hasAttribute('data-uni-pay')) await act('pay', t.dataset.uniPay, t);
    else if (t.hasAttribute('data-uni-cancel')) await act('cancel', t.dataset.uniCancel, t);
    else {
      // Confere no Asaas (a ação pay dá a baixa se já foi pago), mesmo que o aviso do Asaas tenha falhado
      ui().loading(t, true); if (state.watch) { try { await call({ action: 'pay', orderId: state.watch }); } catch { /* segue com o que o banco tem */ } } await load(); dialogEl().close(); portalRender();
      const o = state.orders.find(x => x.id === state.watch);
      portalToast(o && o.status !== 'pedido' ? 'Pagamento confirmado! Acompanhe o pedido aqui.' : 'Ainda não recebemos a confirmação do Asaas. Se já pagou, aguarde alguns instantes e atualize.');
    }
  });
  return { load, render, home, CLOSED };
})();
