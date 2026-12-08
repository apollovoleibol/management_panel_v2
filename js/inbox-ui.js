/* Central de avisos: sino da barra superior e painel lateral (urgente, pendências, tendências, adiadas).
 * A lista e as regras ficam em inbox.js; aqui só a tela, o contador do sino e os cliques. */
'use strict';
const INBOX = { tab: '', view: [], timer: 0, started: false };
const inboxReady = () => !!APOLLO_AUTH.user && document.body.classList.contains('app-ready');
const inboxIsOpen = () => !!document.getElementById('inboxBody') && !!document.getElementById('dlg')?.open;
const inboxPlain = html => String(html || '').replace(/<[^>]+>/g, '');

// Redesenha sem empilhar: vários avisos de "mudou" no mesmo instante viram uma só atualização
function inboxSchedule() { clearTimeout(INBOX.timer); INBOX.timer = setTimeout(inboxRefresh, 0); }
function inboxRefresh() {
  if (!inboxReady()) return inboxBadge(null);
  const open = inboxIsOpen();
  INBOX.view = inboxCollect({ trends: open });
  inboxBadge(inboxSummary(INBOX.view));
  if (open) inboxRender();
}
function inboxBadge(sum) {
  const button = document.querySelector('[data-inbox-bell]');
  if (!button) return;
  button.hidden = !APOLLO_AUTH.user;
  const total = sum ? sum.urgente + sum.pendencia : 0;
  button.innerHTML = `${icon('bell')}${total ? `<span class="notif-count ${sum.urgente ? '' : 'is-warn'}">${total}</span>` : ''}`;
  const parts = sum ? [sum.urgente && `${sum.urgente} urgente${sum.urgente === 1 ? '' : 's'}`, sum.pendencia && `${sum.pendencia} pendência${sum.pendencia === 1 ? '' : 's'}`].filter(Boolean) : [];
  button.title = parts.length ? `Avisos: ${parts.join(' · ')}` : 'Avisos';
  button.setAttribute('aria-label', parts.length ? `Central de avisos: ${parts.join(', ')}` : 'Central de avisos');
  button.classList.toggle('has-urgent', !!sum?.urgente);
}

/* ─── Painel ─── */
function inboxActionHTML(a, ref) {
  const label = esc(a.label);
  if (a.href) return `<a class="btn sm wa-ghost" href="${esc(a.href)}" target="_blank" rel="noopener">${label}</a>`;
  if (a.attrs) return `<button class="btn sm" type="button" ${a.attrs} data-inbox-nav>${label}</button>`;
  return `<button class="btn sm ${a.danger ? 'danger' : ''}" type="button" data-inbox-run="${esc(ref)}">${label}</button>`;
}
const inboxRef = (key, row, act) => `${encodeURIComponent(key)}.${row}.${act}`;
function inboxRowHTML(i, r, ri) {
  return `<li class="inbox-row"><div class="inbox-row-main"><b>${esc(r.label)}</b>${r.detail ? `<small>${esc(r.detail)}</small>` : ''}${r.note ? `<small class="inbox-note">${esc(r.note)}</small>` : ''}</div>
    <div class="inbox-row-actions">${(r.actions || []).map((a, ai) => inboxActionHTML(a, inboxRef(i.key, ri, ai))).join('')}</div></li>`;
}
function inboxItemHTML(i, snoozed) {
  const tone = i.tone || 'neutral', shown = i.rows.slice(0, INBOX_ROWS_SHOWN), rest = i.rows.slice(INBOX_ROWS_SHOWN);
  const total = i.rowsTotal || i.rows.length;
  const snooze = i.snoozable && !snoozed ? `<details class="inbox-snooze"><summary class="btn sm ghost">Adiar</summary><div><button class="btn sm" type="button" data-inbox-snooze="${esc(i.key)}" data-days="1">Por 1 dia</button><button class="btn sm" type="button" data-inbox-snooze="${esc(i.key)}" data-days="7">Por 7 dias</button></div></details>` : '';
  const back = snoozed ? `<button class="btn sm" type="button" data-inbox-unsnooze="${esc(i.key)}">Voltar a mostrar</button>` : '';
  return `<section class="inbox-item tone-${tone}" aria-label="${esc(i.title)}"><header><span class="inbox-n">${i.n}</span><div class="inbox-title"><b>${esc(i.title)}</b><small>${esc(inboxPlain(i.hint))}</small></div></header>
    ${shown.length ? `<ul class="inbox-rows">${shown.map((r, ri) => inboxRowHTML(i, r, ri)).join('')}</ul>` : ''}
    ${rest.length ? `<details class="inbox-more"><summary>Mostrar mais ${rest.length}</summary><ul class="inbox-rows">${rest.map((r, ri) => inboxRowHTML(i, r, ri + INBOX_ROWS_SHOWN)).join('')}</ul></details>` : ''}
    ${total > i.rows.length ? `<p class="inbox-cap">Mostrando ${i.rows.length} de ${total}. A lista completa está na tela própria.</p>` : ''}
    <footer>${i.btn && i.attrs ? `<button class="btn sm primary" type="button" ${i.attrs} data-inbox-nav>${esc(i.btn)} ${icon('arrow')}</button>` : ''}${snooze}${back}</footer></section>`;
}
function inboxTrendHTML(i) {
  const tag = { good: 'st-ok', bad: 'st-bad', flat: '' }[i.verdict];
  return `<section class="inbox-item inbox-trend tone-${i.verdict === 'bad' ? 'bad' : i.verdict === 'good' ? 'ok' : 'neutral'}" aria-label="${esc(i.title)}">
    <div class="inbox-trend-top"><div class="inbox-title"><b>${esc(i.title)}</b><small>${esc(i.hint)}</small></div>${inboxSparkline(i.series, `${i.title}: últimas ${i.series.length} semanas`)}</div>
    <div class="inbox-trend-val"><strong>${esc(i.value)}</strong><span class="tag nodot ${tag}">${esc(i.word)}</span><small>${esc(i.delta)}</small></div>
    ${i.btn && i.attrs ? `<footer><button class="btn sm" type="button" ${i.attrs} data-inbox-nav>${esc(i.btn)} ${icon('arrow')}</button></footer>` : ''}</section>`;
}
const INBOX_EMPTY = {
  urgente: ['Nada urgente agora', 'Quando algo exigir ação imediata, ele aparece aqui e no sino, em vermelho. Não dá para adiar.'],
  pendencia: ['Nenhuma pendência', 'Tudo o que depende de você está em dia.'],
  tendencia: ['Sem dados suficientes ainda', 'As tendências precisam de pelo menos quatro semanas de histórico para comparar.'],
  adiadas: ['Nada adiado', 'As pendências que você adiar ficam aqui e voltam sozinhas no prazo ou se o número crescer.']
};
function inboxRender() {
  const body = document.getElementById('inboxBody');
  if (!body) return;
  const { active, snoozed } = inboxSplit(INBOX.view), sum = inboxSummary(INBOX.view);
  const lists = { urgente: active.filter(i => i.level === 'urgente'), pendencia: active.filter(i => i.level === 'pendencia'), tendencia: active.filter(i => i.level === 'tendencia'), adiadas: snoozed };
  const tab = INBOX.tab && (INBOX.tab !== 'adiadas' || snoozed.length) ? INBOX.tab : lists.urgente.length ? 'urgente' : lists.pendencia.length ? 'pendencia' : lists.tendencia.length ? 'tendencia' : 'urgente';
  const tabs = [['urgente', 'Urgente', sum.urgente], ['pendencia', 'Pendências', sum.pendencia], ['tendencia', 'Tendências', sum.tendencia], ...(snoozed.length ? [['adiadas', 'Adiadas', snoozed.length]] : [])];
  const list = lists[tab], [emptyTitle, emptyText] = INBOX_EMPTY[tab];
  const scroll = body.scrollTop;
  body.innerHTML = `<div class="inbox-tabs" role="group" aria-label="Tipo de aviso">${tabs.map(([k, label, n]) => `<button type="button" class="inbox-tab ${k === 'urgente' && n ? 'is-urgent' : ''}" aria-pressed="${k === tab}" data-inbox-tab="${k}">${label}<b>${n}</b></button>`).join('')}</div>
    ${tab === 'tendencia' ? '<p class="inbox-intro">Última semana fechada comparada com a média das 4 anteriores. Só leitura: servem para ver para onde as coisas caminham.</p>' : ''}
    ${tab === 'urgente' && list.length ? '<p class="inbox-intro">Exigem ação imediata e não podem ser adiados.</p>' : ''}
    ${list.length ? list.map(i => (tab === 'tendencia' ? inboxTrendHTML(i) : inboxItemHTML(i, tab === 'adiadas'))).join('') : `<div class="inbox-empty">${icon('check')}<div><b>${emptyTitle}</b><small>${emptyText}</small></div></div>`}`;
  body.scrollTop = scroll;
}
function inboxOpen() {
  if (!APOLLO_AUTH.user) return;
  INBOX.tab = '';
  openDialog(`${dHead('Sua conta', 'Central de avisos', 'O que exige ação agora, o que está pendente e para onde as coisas caminham.')}<div class="d-body" id="inboxBody" role="region" aria-live="polite" aria-label="Avisos">Carregando avisos…</div><div class="d-foot"><button class="btn" data-act="close-dialog">Fechar</button><button class="btn" data-inbox-refresh>Atualizar</button></div>`, 'drawer');
  inboxReload(false);
}
// Recarrega as fontes que vêm do servidor e redesenha
async function inboxReload(force) {
  inboxRefresh();
  await Promise.allSettled([inboxFinLoad(force), inboxStateLoad(), billingNoticesLoad(), ovHealthLoad(force), typeof reenrollLoad === 'function' && inboxReenrollRoles() ? reenrollLoad(force) : null, typeof prLoad === 'function' ? prLoad(force) : null]);
  inboxRefresh();
}

/* ─── Cliques ─── */
function inboxFind(ref) {
  const [k, r, a] = ref.split('.'), item = INBOX.view.find(i => i.key === decodeURIComponent(k));
  return item ? (r === '-' ? item.actions : item.rows[Number(r)]?.actions)?.[Number(a)] : null;
}
async function inboxRun(button) {
  const action = inboxFind(button.dataset.inboxRun);
  if (!action?.run) return;
  if (action.confirm && !(await confirmBox(action.confirm))) return;
  button.disabled = true;
  try { await action.run(); if (!action.keepOpen) toast(action.done || 'Pronto.'); }
  catch (e) { toast(e?.message || 'Não foi possível concluir.', true); }
  inboxRefresh();
}
document.addEventListener('click', async e => {
  if (e.target.closest('[data-inbox-bell]')) return inboxOpen();
  if (e.target.closest('[data-inbox-refresh]')) return inboxReload(true);
  const tab = e.target.closest('[data-inbox-tab]');
  if (tab) { INBOX.tab = tab.dataset.inboxTab; return inboxRender(); }
  const nav = e.target.closest('[data-inbox-nav]');
  if (nav) { closeDialog(); return; } // o clique segue para o roteador do painel (data-act / data-page)
  const run = e.target.closest('[data-inbox-run]');
  if (run) return inboxRun(run);
  const snooze = e.target.closest('[data-inbox-snooze]');
  if (snooze) {
    const item = INBOX.view.find(i => i.key === snooze.dataset.inboxSnooze); snooze.disabled = true;
    try { await inboxSnooze(item, Number(snooze.dataset.days)); toast(`Adiado por ${snooze.dataset.days === '1' ? '1 dia' : '7 dias'}. Volta antes se o número aumentar.`); }
    catch (err) { toast(err?.message || 'Não foi possível adiar.', true); }
    return inboxRefresh();
  }
  const back = e.target.closest('[data-inbox-unsnooze]');
  if (back) {
    try { await inboxUnsnooze(back.dataset.inboxUnsnooze); } catch (err) { toast(err?.message || 'Não foi possível desfazer.', true); }
    return inboxRefresh();
  }
});

/* ─── Início: botão na barra, carga inicial e atualização periódica ─── */
function inboxStart() {
  if (!document.body.classList.contains('app-ready')) return;
  const top = document.querySelector('.top-right');
  if (top && !top.querySelector('[data-inbox-bell]')) {
    const button = document.createElement('button'); button.className = 'icon-btn notif-btn'; button.type = 'button';
    button.dataset.inboxBell = ''; button.innerHTML = icon('bell'); button.title = 'Avisos'; button.setAttribute('aria-label', 'Central de avisos');
    button.hidden = !APOLLO_AUTH.user; top.prepend(button);
  }
  if (!INBOX.started) { INBOX.started = true; inboxStateLoad(); }
  billingNoticesLoad(); inboxRefresh();
}
const inboxStartupObserver = new MutationObserver(() => {
  if (document.body.classList.contains('app-ready')) { inboxStartupObserver.disconnect(); inboxStart(); }
});
inboxStartupObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
inboxStart();
window.addEventListener('focus', () => { if (inboxReady()) { billingNoticesLoad(); inboxRefresh(); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden && inboxReady()) { billingNoticesLoad(); inboxRefresh(); } });
setInterval(() => { if (!document.hidden && inboxReady()) { billingNoticesLoad(); if (typeof prLoad === 'function') prLoad(false); ovHealthLoad(false); if (typeof reenrollLoad === 'function' && inboxReenrollRoles()) reenrollLoad(false); inboxRefresh(); } }, 60000);
