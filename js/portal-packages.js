/* Pacotes de mensalidade adiantada na Área do atleta. O preço mostrado aqui é só uma prévia
   instantânea; quem calcula e cobra é a função billing-package, que refaz a conta no servidor. */
'use strict';
window.PortalPackages = (() => {
  const state = { policy: null, packages: [], flow: null, exit: null, busy: false, dragging: false };
  const esc = value => portalEsc(value);
  const ui = () => window.PortalBilling.ui;
  const OPEN = ['awaiting_payment', 'active', 'exit_requested'];
  const PAID = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'];
  const dialogEl = () => document.querySelector('#billingDialog');
  const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

  // Ícones: o Pix é a marca oficial (verde #32BCAD); os demais seguem o traço do app
  const PIX_ICON = '<svg class="pk-brand pk-pix" viewBox="0 0 24 24" aria-hidden="true"><path fill="#32BCAD" d="M5.283 18.36a3.505 3.505 0 0 0 2.493-1.032l3.6-3.6a.684.684 0 0 1 .946 0l3.613 3.613a3.504 3.504 0 0 0 2.493 1.032h.71l-4.56 4.56a3.647 3.647 0 0 1-5.156 0L4.85 18.36ZM18.428 5.627a3.505 3.505 0 0 0-2.493 1.032l-3.613 3.614a.67.67 0 0 1-.946 0l-3.6-3.6A3.505 3.505 0 0 0 5.283 5.64h-.434l4.573-4.572a3.646 3.646 0 0 1 5.156 0l4.559 4.559ZM1.068 9.422 3.79 6.699h1.492a2.483 2.483 0 0 1 1.744.722l3.6 3.6a1.73 1.73 0 0 0 2.443 0l3.614-3.613a2.482 2.482 0 0 1 1.744-.723h1.767l2.737 2.737a3.646 3.646 0 0 1 0 5.156l-2.736 2.736h-1.768a2.482 2.482 0 0 1-1.744-.722l-3.613-3.613a1.77 1.77 0 0 0-2.444 0l-3.6 3.6a2.483 2.483 0 0 1-1.744.722H3.791l-2.723-2.723a3.646 3.646 0 0 1 0-5.156"/></svg>';
  const CARD_ICON = '<svg class="pk-brand pk-cardic" viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="M2.5 10h19M6.5 15h4"/></svg>';
  const GIFT_ICON = '<svg class="pk-glyph" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M5 12v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-8M7.5 8a2.5 2.5 0 1 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 1 1 0 5"/></svg>';
  const CHECK_ICON = '<svg class="pk-glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
  const ALERT_ICON = '<svg class="pk-glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7v6M12 17h.01"/></svg>';

  async function call(body) {
    const { data, error } = await financeDbClient().functions.invoke('billing-package', { body });
    let out = data;
    if (error) { try { out = await error.context.json(); } catch { out = null; } }
    if (!out || out.error) throw new Error(out?.error || 'Não foi possível concluir agora. Tente novamente em instantes.');
    return out;
  }
  async function load() {
    try {
      const { data, error } = await financeDbClient().rpc('billing_portal_packages');
      if (error) throw error;
      state.policy = data?.policy || null; state.packages = Array.isArray(data?.packages) ? data.packages : [];
    } catch { state.policy = null; state.packages = []; }
  }

  // ─── Prévia de preço (espelha a regra do servidor) ───
  function discount(method, months) {
    const p = state.policy, scale = method === 'PIX' ? p.pix : p.card;
    if (months < p.minMonths) return 0;
    return Math.round(Math.min(scale.cap, scale.start + scale.step * (months - p.minMonths)) * 100) / 100;
  }
  const total = (base, months, method) => Math.round(base * months * (1 - discount(method, months) / 100));
  const key = (start, offset) => { const year = start.slice(0, 4), idx = Number(start.slice(5, 7)) - 1 + offset; return `${year}-${String(idx + 1).padStart(2, '0')}`; };
  const range = (start, months) => `${ui().shortMonth(key(start, 0))} a ${ui().shortMonth(key(start, months - 1))}`;
  const pct = n => `${String(n).replace('.', ',')}%`;
  const free = cents => Math.round(cents * 10) / 10;
  const current = athlete => state.packages.find(p => p.athlete_id === athlete.id && OPEN.includes(p.status));

  // ─── Cartões na aba Mensalidades ───
  function render(athlete, { base } = {}) {
    if (!state.policy) return '';
    const own = current(athlete);
    if (own) return ownCard(own);
    if (!state.policy.enabled || !(base > 0)) return '';
    // Pacote não atravessa o ano: sem meses livres suficientes até dezembro (e sem atraso a explicar), a oferta nem aparece.
    const tiles = yearTiles(athlete.id, ''), first = tiles.findIndex(t => t.state === 'open');
    if (!tiles.some(t => t.state === 'late') && (first < 0 || capMonths(tiles, tiles[first].key + '-01') < state.policy.minMonths)) return '';
    return `<section class="pk-card"><span class="pk-icon" aria-hidden="true">★</span><div><strong>Pague adiantado e economize</strong>
      <p>Escolha de ${state.policy.minMonths} a ${state.policy.maxMonths} meses de uma vez, com até ${pct(state.policy.pix.cap)} de desconto no Pix.</p>
      <div class="pb-auto-actions"><button class="btn primary" data-pkg-open="${esc(athlete.id)}">Ver pacotes</button></div></div></section>`;
  }
  function ownCard(pkg) {
    const months = (pkg.covered_months || []).map(m => `<span class="pk-m ${m.status === 'used' ? 'is-used' : m.status === 'refunded' ? 'is-refunded' : ''}">${esc(ui().shortMonth(String(m.month).slice(0, 7)))}</span>`).join('');
    if (pkg.status === 'awaiting_payment') return `<section class="pk-card is-wait"><span class="pk-icon" aria-hidden="true">…</span><div><strong>Pagamento do pacote pendente</strong>
      <p>${pkg.months} meses · ${portalMoney(pkg.total_cents)}. Assim que o Asaas confirmar, o pacote começa a valer.</p>
      <div class="pb-auto-actions"><button class="btn" data-billing-return>Já paguei · atualizar</button><button class="btn ghost" data-pkg-open="${esc(pkg.athlete_id)}">Escolher outro</button></div></div></section>`;
    if (pkg.status === 'exit_requested') return `<section class="pk-card is-wait"><span class="pk-icon" aria-hidden="true">…</span><div><strong>Pedido de saída em análise</strong>
      <p>A administração confere e confirma a devolução${pkg.exit ? ` de ${portalMoney(pkg.exit.refund_cents)}` : ''}. Você será avisado.</p></div></section>`;
    // Aviso a 30 dias do fim: depois do último mês a família volta à mensalidade e escolhe como pagar.
    const endsIn = Math.ceil((Date.UTC(Number(String(pkg.start_month).slice(0, 4)), Number(String(pkg.start_month).slice(5, 7)) - 1 + pkg.months, 1) - Date.parse(`${ui().today()}T00:00:00Z`)) / 86400000);
    const ending = pkg.status === 'active' && endsIn > 0 && endsIn <= 30
      ? `<p class="pk-ending" role="status"><b>Seu pacote termina em ${endsIn} ${endsIn === 1 ? 'dia' : 'dias'}.</b> Depois disso você volta a pagar a mensalidade e escolhe a forma de pagamento. Nada é cobrado sem a sua escolha.</p>` : '';
    return `<section class="pk-card is-on"><span class="pk-icon" aria-hidden="true">✓</span><div><strong>Pacote ativo · ${esc(range(String(pkg.start_month).slice(0, 7) + '-01', pkg.months))}</strong>
      <p>${pkg.months} meses pagos adiantado (${portalMoney(pkg.total_cents)}, ${pct(pkg.discount_percent)} de desconto). Não há mensalidade a pagar nesse período.</p>
      <div class="pk-months" aria-label="Meses do pacote">${months}</div>${ending}
      <div class="pb-auto-actions"><button class="btn sm ghost" data-pkg-exit="${esc(pkg.id)}">Quero sair do pacote</button></div></div></section>`;
  }

  // ─── Os 12 meses do ano: o que já passou, o que está pago, o que está em atraso e o que pode entrar ───
  function yearTiles(athleteId, start) {
    const today = ui().today(), cur = today.slice(0, 7), year = cur.slice(0, 4), rows = ui().payments(athleteId);
    const monthOf = p => String(p.due_date || p.reference_month || '').slice(0, 7);
    const paid = new Set(rows.filter(p => PAID.includes(p.status)).map(monthOf));
    const late = new Set(rows.filter(p => p.status === 'OVERDUE' || (p.status === 'PENDING' && p.due_date && String(p.due_date).slice(0, 10) < today)).map(monthOf));
    return Array.from({ length: 12 }, (_, i) => {
      const mk = `${year}-${String(i + 1).padStart(2, '0')}`;
      const st = late.has(mk) ? 'late' : paid.has(mk) ? 'paid' : mk < cur ? 'past' : (start && mk < start.slice(0, 7)) ? 'past' : 'open';
      return { key: mk, label: MONTHS[i], state: st };
    });
  }
  // Quantos meses seguidos, a partir do início, podem entrar (para antes do primeiro mês pago ou em atraso)
  function capMonths(tiles, start) {
    const from = tiles.findIndex(t => t.key === start.slice(0, 7)); if (from < 0) return 0;
    let n = 0; while (from + n < 12 && tiles[from + n].state === 'open' && n < state.policy.maxMonths) n++;
    return n;
  }
  function tilesHtml(f) {
    const from = f.tiles.findIndex(t => t.key === f.start.slice(0, 7));
    return f.tiles.map((t, i) => {
      const off = i - from, inPkg = f.eligible && off >= 0 && off < f.months, pickable = f.eligible && off >= 0 && off < f.cap;
      const cls = t.state === 'late' ? 'is-late' : inPkg ? 'is-on' : pickable ? 'is-open' : 'is-off';
      const glyph = t.state === 'late' ? ALERT_ICON : t.state === 'paid' ? CHECK_ICON : '';
      const note = t.state === 'late' ? 'em atraso' : t.state === 'paid' ? 'pago' : t.state === 'past' ? 'já passou' : inPkg ? 'no pacote' : pickable ? '' : 'indisponível';
      return `<button type="button" class="pk-tile ${cls}" data-pkg-m="${off}" ${pickable ? '' : 'disabled'} aria-pressed="${inPkg ? 'true' : 'false'}" aria-label="${esc(t.label)}${note ? ` (${note})` : ''}"><span>${esc(t.label)}</span>${glyph ? `<i>${glyph}</i>` : ''}</button>`;
    }).join('');
  }
  const methodSave = (f, method) => { const t = total(f.base, f.months, method), full = f.base * f.months; return `economiza ${portalMoney(full - t)}`; };

  function summary(f) {
    const t = total(f.base, f.months, f.method), full = f.base * f.months, saved = full - t, per = Math.round(t / f.months), months = free(saved / f.base);
    return `<div class="pk-gain"><span class="pk-gain-ic">${GIFT_ICON}</span><div><small>Você economiza</small><b>${portalMoney(saved)}</b><span class="pk-pill">${pct(discount(f.method, f.months))} de desconto</span></div></div>
      <div class="pk-compare"><div><small>Pagando mês a mês</small><s>${portalMoney(full)}</s></div><div class="is-pkg"><small>No pacote</small><b>${portalMoney(t)}</b></div></div>
      <p class="pk-sub">${f.months} meses · ${esc(range(f.start, f.months))} · ${portalMoney(per)} por mês${months >= 0.5 ? ` · é como ganhar ${String(months).replace('.', ',')} ${months <= 1 ? 'mensalidade' : 'mensalidades'} de graça` : ''}</p>`;
  }
  function refresh() {
    const f = state.flow; if (!f) return;
    const set = (sel, fn) => { const el = document.querySelector(sel); if (el) fn(el); };
    set('#pkgTiles', el => { el.innerHTML = tilesHtml(f); });
    set('#pkgSummary', el => { el.innerHTML = summary(f); });
    set('#pkgBuy', el => { el.textContent = `Contratar por ${portalMoney(total(f.base, f.months, f.method))}`; });
    for (const m of ['PIX', 'CREDIT_CARD']) set(`[data-pkg-save="${m}"]`, el => { el.textContent = methodSave(f, m); });
  }
  function pick(off) {
    const f = state.flow; if (!f || !f.eligible || !Number.isFinite(off) || off < 0 || off >= f.cap) return;
    const months = Math.max(state.policy.minMonths, off + 1);
    if (months > f.cap || months === f.months) return;
    f.months = months; refresh();
    try { navigator.vibrate?.(8); } catch { /* sem vibração neste aparelho */ }
  }

  async function open(athleteId, trigger) {
    if (state.busy) return;
    const athlete = PORTAL.athletes.find(a => a.id === athleteId); if (!athlete || athlete.id !== PORTAL.selected) return;
    state.busy = true; ui().loading(trigger, true);
    try {
      const q = await call({ action: 'quote', athleteId, months: state.policy.minMonths, method: 'PIX' });
      const dialog = dialogEl();
      const tiles = yearTiles(athleteId, q.eligible ? q.quote.startMonth : '');
      if (!q.eligible) {
        const lateMonths = tiles.filter(t => t.state === 'late');
        dialog.innerHTML = `<div class="billing-dialog-content pk-dialog">${ui().dialogHead('Pacotes', 'Escolha os meses que quer pagar adiantado.')}
          ${lateMonths.length ? `<div class="pk-tiles is-locked" role="group" aria-label="Meses do ano">${tilesHtml({ tiles, start: tiles[0].key + '-01', months: 0, cap: 0, eligible: false })}</div>` : ''}
          <div class="pk-block"><span class="pk-block-ic">${ALERT_ICON}</span><div><strong>${lateMonths.length ? 'Primeiro, pague a mensalidade em atraso' : 'Pacote indisponível agora'}</strong><p>${esc(q.reason)}</p></div></div>
          <button class="btn primary pb-cta" data-billing-close>${lateMonths.length ? 'Ver mensalidades em atraso' : 'Entendi'}</button></div>`;
        ui().openSheet(dialog); return;
      }
      const start = q.quote.startMonth, cap = Math.min(capMonths(tiles, start), state.policy.maxMonths);
      if (cap < state.policy.minMonths) { dialog.innerHTML = `<div class="billing-dialog-content">${ui().dialogHead('Pacotes')}<p>Não há meses livres suficientes neste ano para um pacote. Continue pagando mês a mês.</p><button class="btn primary pb-cta" data-billing-close>Entendi</button></div>`; ui().openSheet(dialog); return; }
      state.flow = { athleteId, eligible: true, base: q.quote.monthlyCents, start, tiles, cap, months: Math.min(6, cap), method: 'PIX', termsVersion: q.termsVersion, fee: q.exitFeePercent, regretDays: q.regretDays };
      const f = state.flow;
      dialog.innerHTML = `<div class="billing-dialog-content pk-dialog">${ui().dialogHead('Pague adiantado e economize', 'Toque ou arraste até o último mês que quer pagar agora.')}
        <div id="pkgTiles" class="pk-tiles" role="group" aria-label="Meses do ano" data-pkg-grid>${tilesHtml(f)}</div>
        <p class="pk-legend"><span class="pk-key"><i class="k-on"></i>No pacote</span><span class="pk-key"><i class="k-off"></i>Já passou ou já pago</span><span>Mínimo de ${state.policy.minMonths} meses</span></p>
        <div id="pkgSummary" class="pk-summary" aria-live="polite">${summary(f)}</div>
        <div class="pk-methods" role="radiogroup" aria-label="Forma de pagamento">
          <label class="pk-method"><input type="radio" name="pkgMethod" value="PIX" checked>${PIX_ICON}<span><strong>Pix</strong><small data-pkg-save="PIX">${methodSave(f, 'PIX')}</small></span><em>Melhor preço</em></label>
          <label class="pk-method"><input type="radio" name="pkgMethod" value="CREDIT_CARD">${CARD_ICON}<span><strong>Cartão de crédito</strong><small data-pkg-save="CREDIT_CARD">${methodSave(f, 'CREDIT_CARD')}</small></span></label></div>
        <label class="billing-consent-check pk-terms"><input type="checkbox" id="pkgTerms"> Entendo que, ao sair do pacote, os meses já usados voltam ao valor da mensalidade em dia e é retida uma taxa de ${pct(f.fee)} sobre o saldo não usado. Nos primeiros ${f.regretDays} dias posso desistir com devolução integral.</label>
        <div id="billingDialogMessage" class="pbd-msg" role="status" aria-live="polite"></div>
        <button id="pkgBuy" class="btn primary pb-cta" data-pkg-buy>Contratar por ${portalMoney(total(f.base, f.months, f.method))}</button>
        <p class="pbd-foot">O valor final é conferido no servidor antes da cobrança.</p></div>`;
      ui().openSheet(dialog);
    } catch (e) { ui().message(e.message); } finally { state.busy = false; ui().loading(trigger, false); }
  }
  async function buy(trigger) {
    const f = state.flow; if (!f || state.busy) return;
    if (!document.querySelector('#pkgTerms')?.checked) { ui().message('Marque a confirmação do termo para continuar.'); return; }
    state.busy = true; ui().loading(trigger, true); trigger.disabled = true;
    try {
      const r = await call({ action: 'purchase', athleteId: f.athleteId, months: f.months, method: f.method, acceptTerms: true, termsVersion: f.termsVersion });
      const url = ui().safeUrl(r.invoiceUrl, true), pix = r.pix && typeof r.pix.payload === 'string' && r.pix.payload ? r.pix : null;
      const qr = pix && typeof pix.encodedImage === 'string' && /^[A-Za-z0-9+/=\r\n]+$/.test(pix.encodedImage) && pix.encodedImage.length < 1000000 ? pix.encodedImage.replace(/[\r\n]/g, '') : '';
      const card = f.method === 'CREDIT_CARD';
      dialogEl().innerHTML = `<div class="billing-dialog-content">${ui().dialogHead(card ? 'Pagar pacote com cartão' : 'Pagar pacote com Pix', `${f.months} meses · <b>${portalMoney(r.quote.totalCents)}</b>`)}
        ${pix && !card ? `<div class="billing-pix pbd-pix">${qr ? `<img src="data:image/png;base64,${qr}" alt="QR Code Pix do pacote" width="200" height="200">` : ''}<p class="pbd-hint">Abra o app do seu banco, escolha Pix e leia o QR Code, ou copie o código abaixo.</p><textarea id="billingPixCode" readonly rows="3">${esc(pix.payload)}</textarea><button class="btn primary pb-cta" data-billing-copy>Copiar código Pix</button><p id="billingCopyStatus" role="status" aria-live="polite"></p></div>` : ''}
        ${url ? `<a class="btn ${card || !pix ? 'primary pb-cta' : 'ghost pbd-link'}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${card ? 'Abrir página segura de pagamento' : 'Abrir página do Asaas'}</a>` : ''}
        <button class="btn pbd-return" data-billing-return>Já paguei · atualizar</button><p class="pbd-foot">O pacote começa a valer assim que o Asaas confirmar o pagamento.</p></div>`;
      state.flow = null;
    } catch (e) { ui().message(e.message); trigger.disabled = false; } finally { state.busy = false; ui().loading(trigger, false); }
  }

  // ─── Saída ───
  const exitBody = q => `<div class="pk-summary">
      <p class="pk-line"><span>Meses já usados (${q.monthsUsed})</span><b>${portalMoney(q.usedCents)}</b></p>
      <p class="pk-line"><span>Saldo não usado</span><b>${portalMoney(q.balanceCents)}</b></p>
      <p class="pk-line"><span>Taxa de saída (${pct(q.feePercent)})</span><b>− ${portalMoney(q.feeCents)}</b></p>
      <p class="pk-line pk-strong"><span>Você recebe de volta</span><b>${portalMoney(q.refundCents)}</b></p></div>
    ${q.regret ? '<p class="pbd-hint">Você está dentro do prazo de arrependimento: devolução integral.</p>' : ''}`;
  async function openExit(packageId, trigger) {
    if (state.busy) return; state.busy = true; ui().loading(trigger, true);
    try {
      const q = await call({ action: 'exit_quote', packageId });
      state.exit = { packageId };
      dialogEl().innerHTML = `<div class="billing-dialog-content pk-dialog">${ui().dialogHead('Sair do pacote?', 'Veja quanto volta para você antes de decidir.')}
        <div id="pkgExitBody">${exitBody(q)}</div>
        <label class="pk-label" for="pkgExemption">Motivo</label>
        <select id="pkgExemption" class="pk-select" data-pkg-exemption><option value="">Outro motivo</option><option value="atestado">Lesão ou doença, com atestado</option><option value="mudanca_cidade">Mudança de cidade</option><option value="turma_extinta">Turma extinta</option></select>
        <p class="pbd-hint">Atestado, mudança de cidade e turma extinta não têm taxa, mas a administração confere o comprovante.</p>
        <div id="billingDialogMessage" class="pbd-msg" role="status" aria-live="polite"></div>
        <button class="btn danger pb-cta" data-pkg-exit-send>Pedir saída</button><button class="btn pbd-return" data-billing-close>Manter meu pacote</button></div>`;
      ui().openSheet(dialogEl());
    } catch (e) { ui().message(e.message); } finally { state.busy = false; ui().loading(trigger, false); }
  }
  async function sendExit(trigger) {
    if (!state.exit || state.busy) return; state.busy = true; ui().loading(trigger, true);
    try {
      const exemption = document.querySelector('#pkgExemption')?.value || '';
      await call({ action: 'exit_request', packageId: state.exit.packageId, exemption });
      state.exit = null;
      dialogEl().innerHTML = `<div class="billing-dialog-content pbd-success"><h2 id="billingDialogTitle">Pedido enviado</h2><p>A administração vai conferir e confirmar a devolução. Você será avisado.</p><button class="btn primary pb-cta" data-billing-return>Fechar</button></div>`;
    } catch (e) { ui().message(e.message); } finally { state.busy = false; ui().loading(trigger, false); }
  }

  // ─── Eventos ───
  // Arrastar sobre os meses escolhe até onde vai o pacote; tocar em um mês faz o mesmo.
  const tileAt = (x, y) => document.elementFromPoint?.(x, y)?.closest?.('[data-pkg-m]');
  document.addEventListener('pointerdown', event => {
    const grid = event.target?.closest?.('[data-pkg-grid]'); if (!grid || !state.flow) return;
    state.dragging = true; grid.setPointerCapture?.(event.pointerId);
    const t = tileAt(event.clientX, event.clientY) || event.target.closest('[data-pkg-m]'); if (t) pick(Number(t.dataset.pkgM));
  });
  document.addEventListener('pointermove', event => {
    if (!state.dragging || !state.flow) return;
    const t = tileAt(event.clientX, event.clientY); if (t) pick(Number(t.dataset.pkgM));
  });
  const stopDrag = () => { state.dragging = false; };
  document.addEventListener('pointerup', stopDrag); document.addEventListener('pointercancel', stopDrag);
  document.addEventListener('change', async event => {
    const radio = event.target?.closest?.('input[name=pkgMethod]');
    if (radio && state.flow) { state.flow.method = radio.value === 'CREDIT_CARD' ? 'CREDIT_CARD' : 'PIX'; refresh(); return; }
    const select = event.target?.closest?.('[data-pkg-exemption]');
    if (select && state.exit) {
      try { const q = await call({ action: 'exit_quote', packageId: state.exit.packageId, exemption: select.value }); const body = document.querySelector('#pkgExitBody'); if (body) body.innerHTML = exitBody(q); }
      catch (e) { ui().message(e.message); }
    }
  });
  document.addEventListener('click', async event => {
    const t = event.target?.closest?.('[data-pkg-open],[data-pkg-buy],[data-pkg-exit],[data-pkg-exit-send],[data-pkg-m]'); if (!t) return;
    event.preventDefault();
    if (t.hasAttribute('data-pkg-m')) pick(Number(t.dataset.pkgM));
    else if (t.hasAttribute('data-pkg-open')) await open(t.dataset.pkgOpen, t);
    else if (t.hasAttribute('data-pkg-buy')) await buy(t);
    else if (t.hasAttribute('data-pkg-exit')) await openExit(t.dataset.pkgExit, t);
    else await sendExit(t);
  });
  // Situação de cada mês coberto por pacote do atleta, para a faixa "Mês a mês" ('covered', 'wait', 'used' ou 'refunded')
  function monthsOf(athleteId) {
    const out = {};
    for (const p of state.packages) {
      if (p.athlete_id !== athleteId) continue;
      for (const m of p.covered_months || []) {
        const k = String(m.month).slice(0, 7);
        out[k] = m.status === 'refunded' ? 'refunded' : m.status === 'used' ? 'used' : p.status === 'awaiting_payment' ? 'wait' : OPEN.includes(p.status) ? 'covered' : out[k];
        if (!out[k]) delete out[k];
      }
    }
    return out;
  }
  return { load, render, discount, total, monthsOf };
})();
