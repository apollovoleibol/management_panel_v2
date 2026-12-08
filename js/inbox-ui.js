/* Central de avisos: sino da barra superior e painel lateral (urgente, pendências, tendências, adiadas).
 * A lista e as regras ficam em inbox.js; aqui só a tela, o contador do sino e os cliques.
 *
 * Desenho do painel:
 *   - resumo no topo: uma frase que diz o estado geral e por onde começar
 *   - abas em controle segmentado (setas do teclado navegam entre elas)
 *   - filtro por área quando a aba mistura duas ou mais (Financeiro, Atendimento…); urgente nunca é filtrado
 *   - cada aviso é um cartão que abre e fecha sem redesenhar o painel; o estado aberto sobrevive às atualizações
 *   - tendências em cartões de indicador, as que pioram primeiro */
'use strict';
const INBOX = { tab: '', view: [], timer: 0, started: false, area: '', expanded: new Map(), more: new Set(), menu: '', at: 0, loading: false, shown: '', seen: new Set(), since: 0 };
const inboxReady = () => !!APOLLO_AUTH.user && document.body.classList.contains('app-ready');
const inboxIsOpen = () => !!document.getElementById('inboxBody') && !!document.getElementById('dlg')?.open;
const inboxPlain = html => String(html || '').replace(/<[^>]+>/g, '');
const inboxPlural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Ícone de cada fonte (nomes de ICONS em core.js); o que não estiver aqui usa o sino
const INBOX_SOURCE_ICON = { billing: 'money', health: 'shield', 'profile-review': 'edit', leads: 'target', dropout: 'users', payroll: 'wallet',
  tecnofit: 'upload', makeups: 'calendar', reenroll: 'file', pending: 'clock', trends: 'chart' };
// Fontes cujas linhas são pessoas: ganham iniciais; as outras (treinos, testes do sistema) ganham um marcador simples
const INBOX_PEOPLE = new Set(['billing', 'profile-review', 'leads', 'dropout', 'reenroll']);
const INBOX_NO_AREA = 'Geral';

// Redesenha sem empilhar: vários avisos de "mudou" no mesmo instante viram uma só atualização
function inboxSchedule() { clearTimeout(INBOX.timer); INBOX.timer = setTimeout(inboxRefresh, 0); }
function inboxRefresh() {
  if (!inboxReady()) return inboxBadge(null);
  const open = inboxIsOpen();
  INBOX.view = inboxCollect({ trends: open });
  inboxBadge(inboxSummary(INBOX.view));
  inboxRing(INBOX.view);
  if (open) inboxRender();
}
function inboxBadge(sum) {
  const button = document.querySelector('[data-inbox-bell]');
  if (!button) return;
  button.hidden = !APOLLO_AUTH.user;
  const total = sum ? sum.urgente + sum.pendencia : 0;
  button.innerHTML = `${icon('bell')}${total ? `<span class="notif-count ${sum.urgente ? '' : 'is-warn'}">${total > 99 ? '99+' : total}</span>` : ''}`;
  const parts = sum ? [sum.urgente && `${sum.urgente} urgente${sum.urgente === 1 ? '' : 's'}`, sum.pendencia && `${sum.pendencia} pendência${sum.pendencia === 1 ? '' : 's'}`].filter(Boolean) : [];
  button.title = parts.length ? `Avisos: ${parts.join(' · ')}` : 'Avisos';
  button.setAttribute('aria-label', parts.length ? `Central de avisos: ${parts.join(', ')}` : 'Central de avisos');
  button.classList.toggle('has-urgent', !!sum?.urgente);
}
// O sino balança uma vez quando aparece um urgente que ainda não tinha aparecido nesta sessão.
// Nos primeiros 20 s as fontes ainda estão chegando: só registra o que já existe, sem balançar.
// Uma fonte que falha e volta não balança de novo (o aviso já tinha sido visto).
const INBOX_RING_SETTLE = 20000;
function inboxRing(items) {
  const keys = inboxSplit(items).active.filter(i => i.level === 'urgente' && !i.silent).map(i => i.key);
  const now = Date.now(), fresh = keys.filter(k => !INBOX.seen.has(k));
  if (!INBOX.since) INBOX.since = now;
  keys.forEach(k => INBOX.seen.add(k));
  const button = document.querySelector('[data-inbox-bell]');
  if (!fresh.length || now - INBOX.since < INBOX_RING_SETTLE || !button) return;
  button.classList.toggle('is-ringing', true);
  setTimeout(() => button.classList.toggle('is-ringing', false), 1400);
}

/* ─── Peças do painel ─── */
const inboxAgo = ts => {
  if (!ts) return '';
  const min = Math.floor((Date.now() - ts) / 60000);
  return min < 1 ? 'Atualizado agora' : min < 60 ? `Atualizado há ${min} min` : `Atualizado há ${Math.floor(min / 60)} h`;
};
function inboxInitials(name) {
  const parts = inboxPlain(name).trim().split(/\s+/).filter(p => p && !/^(da|de|do|das|dos|e)$/i.test(p));
  return ((parts[0]?.[0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '·';
}
// Cor estável por nome (sempre a mesma pessoa com a mesma cor), só com tons do tema
const inboxHue = name => [...inboxPlain(name)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 5;
const inboxArea = i => i.owner || INBOX_NO_AREA;
const inboxIsCount = n => typeof n === 'number' && Number.isFinite(n);
// Aberto por padrão: urgentes sempre; nas outras abas, só o primeiro cartão
function inboxIsExpanded(i, first) {
  if (INBOX.expanded.has(i.key)) return INBOX.expanded.get(i.key);
  return i.level === 'urgente' || first;
}
function inboxBack(key) {
  const s = INBOX_STATE.map.get(key);
  if (!s) return '';
  const days = Math.max(1, Math.ceil((s.until - Date.now()) / 864e5));
  return days === 1 ? 'Volta amanhã' : `Volta em ${days} dias`;
}

function inboxActionHTML(a, ref) {
  const label = esc(a.label);
  if (a.href) return `<a class="btn sm wa-ghost inbox-act" href="${esc(a.href)}" target="_blank" rel="noopener">${/wa\.me|whatsapp/i.test(a.href + a.label) ? icon('whatsapp') : ''}${label}</a>`;
  if (a.attrs) return `<button class="btn sm inbox-act" type="button" ${a.attrs} data-inbox-nav>${label}</button>`;
  return `<button class="btn sm inbox-act ${a.danger ? 'danger' : ''}" type="button" data-inbox-run="${esc(ref)}">${label}</button>`;
}
const inboxRef = (key, row, act) => `${encodeURIComponent(key)}.${row}.${act}`;
function inboxRowHTML(i, r, ri) {
  const lead = INBOX_PEOPLE.has(i.source) ? `<span class="inbox-av av-${inboxHue(r.label)}" aria-hidden="true">${esc(inboxInitials(r.label))}</span>` : '<span class="inbox-dot" aria-hidden="true"></span>';
  const since = r.since ? `<small class="inbox-since">desde ${esc(inboxDay(r.since))}</small>` : '';
  return `<li class="inbox-row">${lead}<div class="inbox-row-main"><b>${esc(r.label)}</b>${r.detail ? `<small>${esc(r.detail)}</small>` : ''}${r.note ? `<small class="inbox-note">${esc(r.note)}</small>` : ''}${since}</div>
    <div class="inbox-row-actions">${(r.actions || []).map((a, ai) => inboxActionHTML(a, inboxRef(i.key, ri, ai))).join('')}</div></li>`;
}
// Prévia do cartão fechado: as primeiras pessoas empilhadas
function inboxStackHTML(i) {
  if (!INBOX_PEOPLE.has(i.source) || !i.rows.length) return '';
  const shown = i.rows.slice(0, 3), extra = (i.rowsTotal || i.rows.length) - shown.length;
  return `<span class="inbox-stack" aria-hidden="true">${shown.map(r => `<span class="inbox-av av-${inboxHue(r.label)}">${esc(inboxInitials(r.label))}</span>`).join('')}${extra > 0 ? `<span class="inbox-av av-more">+${extra > 99 ? 99 : extra}</span>` : ''}</span>`;
}
function inboxItemHTML(i, snoozed, first = false) {
  const tone = i.tone || 'neutral', shown = i.rows.slice(0, INBOX_ROWS_SHOWN), rest = i.rows.slice(INBOX_ROWS_SHOWN);
  const total = i.rowsTotal || i.rows.length, hasRows = i.rows.length > 0, open = hasRows && inboxIsExpanded(i, first);
  const key = esc(i.key), bodyId = `inbox-b-${encodeURIComponent(i.key).replace(/%/g, '')}`;
  const menuOpen = INBOX.menu === i.key ? ' open' : '';
  const snooze = i.snoozable && !snoozed ? `<details class="inbox-snooze"${menuOpen} data-inbox-menu="${key}"><summary class="btn sm ghost">${icon('clock')}Adiar</summary><div class="inbox-menu" role="group" aria-label="Adiar ${esc(i.title)}">
      <button class="inbox-menu-opt" type="button" data-inbox-snooze="${key}" data-days="1"><b>Por 1 dia</b><small>Volta amanhã</small></button>
      <button class="inbox-menu-opt" type="button" data-inbox-snooze="${key}" data-days="7"><b>Por 7 dias</b><small>Volta na próxima semana</small></button>
      <p>Volta antes se o número aumentar.</p></div></details>` : '';
  const back = snoozed ? `<span class="inbox-back">${icon('clock')}${esc(inboxBack(i.key))} ou antes, se aumentar</span><button class="btn sm" type="button" data-inbox-unsnooze="${key}">Voltar a mostrar</button>` : '';
  const area = i.owner ? `<span class="inbox-area">${esc(i.owner)}</span>` : '';
  const count = inboxIsCount(i.n) ? `<span class="inbox-count">${i.n}</span>` : '';
  const headInner = `<span class="inbox-ico">${icon(INBOX_SOURCE_ICON[i.source] || 'bell')}</span>
      <span class="inbox-title"><b>${esc(i.title)}</b><small>${esc(inboxPlain(i.hint))}</small></span>
      <span class="inbox-meta">${hasRows ? inboxStackHTML(i) : ''}${count}${hasRows ? `<span class="inbox-chev">${icon('right')}</span>` : ''}</span>`;
  const head = hasRows
    ? `<button type="button" class="inbox-head" aria-expanded="${open}" aria-controls="${bodyId}" data-inbox-toggle="${key}">${headInner}</button>`
    : `<div class="inbox-head">${headInner}</div>`;
  const moreOpen = INBOX.more.has(i.key) ? ' open' : '';
  const go = i.btn && i.attrs ? `<button class="btn sm primary" type="button" ${i.attrs} data-inbox-nav>${esc(i.btn)} ${icon('arrow')}</button>` : '';
  return `<section class="inbox-item inbox-card tone-${tone}${open ? ' is-open' : ''}${snoozed ? ' is-snoozed' : ''}" data-inbox-card="${key}" aria-label="${esc(i.title)}">${head}
    ${hasRows ? `<div class="inbox-body" id="${bodyId}"><div class="inbox-body-in">
      <ul class="inbox-rows">${shown.map((r, ri) => inboxRowHTML(i, r, ri)).join('')}</ul>
      ${rest.length ? `<details class="inbox-more"${moreOpen} data-inbox-more="${key}"><summary>Mostrar mais ${rest.length}</summary><ul class="inbox-rows">${rest.map((r, ri) => inboxRowHTML(i, r, ri + INBOX_ROWS_SHOWN)).join('')}</ul></details>` : ''}
      ${total > i.rows.length ? `<p class="inbox-cap">Mostrando ${i.rows.length} de ${total}. A lista completa está na tela própria.</p>` : ''}
    </div></div>` : ''}
    ${area || snooze || back || go ? `<footer>${area}<span class="inbox-foot-act">${snooze}${back}${go}</span></footer>` : ''}</section>`;
}
// "15 agendamentos" vira número grande e unidade menor; "72%" e valores em reais ficam inteiros
function inboxValueHTML(value) {
  const m = /^(.*?\d[\d.,%]*)\s+([^\d]+)$/.exec(String(value || ''));
  return m ? `${esc(m[1])}<small>${esc(m[2])}</small>` : esc(value);
}
const INBOX_TREND_ARROW = { up: '↑', down: '↓', flat: '→' };
function inboxTrendHTML(i) {
  const tag = { good: 'is-good', bad: 'is-bad', flat: 'is-flat' }[i.verdict];
  const dir = i.dir || 'flat';
  return `<section class="inbox-item inbox-trend tone-${i.verdict === 'bad' ? 'bad' : i.verdict === 'good' ? 'ok' : 'neutral'}" aria-label="${esc(i.title)}">
    <div class="inbox-trend-top"><span class="inbox-trend-name">${esc(i.title)}</span><span class="inbox-delta ${tag}"><span aria-hidden="true">${INBOX_TREND_ARROW[dir]}</span>${esc(i.word)}</span></div>
    <div class="inbox-trend-val"><strong>${inboxValueHTML(i.value)}</strong>${inboxSparkline(i.series, `${i.title}: últimas ${i.series.length} semanas`)}</div>
    <p class="inbox-trend-delta">${esc(i.delta)}</p>
    ${i.hint ? `<p class="inbox-trend-hint">${esc(i.hint)}</p>` : ''}
    ${i.btn && i.attrs ? `<footer><button class="btn sm ghost" type="button" ${i.attrs} data-inbox-nav>${esc(i.btn)} ${icon('arrow')}</button></footer>` : ''}</section>`;
}
const INBOX_EMPTY = {
  urgente: ['Nada urgente agora', 'Quando algo exigir ação imediata, ele aparece aqui e no sino, em vermelho. Não dá para adiar.'],
  pendencia: ['Nenhuma pendência', 'Tudo o que depende de você está em dia.'],
  tendencia: ['Sem dados suficientes ainda', 'As tendências precisam de pelo menos quatro semanas de histórico para comparar.'],
  adiadas: ['Nada adiado', 'As pendências que você adiar ficam aqui e voltam sozinhas no prazo ou se o número crescer.']
};
// Frase do topo: o estado geral em uma linha e por onde começar
function inboxHeroHTML(lists, sum) {
  const u = sum.urgente, p = sum.pendencia, a = lists.adiadas.length;
  const firstU = lists.urgente.find(i => !i.silent), firstP = lists.pendencia.find(i => !i.silent);
  let tone, ic, title, sub;
  if (u) {
    tone = 'bad'; ic = 'alert'; title = u === 1 ? '1 aviso urgente' : `${u} avisos urgentes`;
    sub = `Comece por <b>${esc(firstU?.title || '')}</b>${p ? ` · ${inboxPlural(p, 'pendência', 'pendências')} na fila` : ''}`;
  } else if (p) {
    tone = 'warn'; ic = 'clock'; title = `${inboxPlural(p, 'pendência', 'pendências')}, nada urgente`;
    sub = `A primeira da fila: <b>${esc(firstP?.title || '')}</b>${a ? ` · ${inboxPlural(a, 'adiada', 'adiadas')}` : ''}`;
  } else {
    tone = 'ok'; ic = 'check'; title = 'Tudo em dia';
    sub = a ? `${inboxPlural(a, 'pendência adiada volta', 'pendências adiadas voltam')} sozinha${a === 1 ? '' : 's'} no prazo.` : 'Nada depende de você agora.';
  }
  return `<div class="inbox-hero tone-${tone}" role="status" aria-live="polite"><span class="inbox-hero-ic">${icon(ic)}</span><div><b>${title}</b><small>${sub}</small></div></div>`;
}
function inboxRender() {
  const body = document.getElementById('inboxBody');
  if (!body) return;
  const { active, snoozed } = inboxSplit(INBOX.view), sum = inboxSummary(INBOX.view);
  const lists = { urgente: active.filter(i => i.level === 'urgente'), pendencia: active.filter(i => i.level === 'pendencia'), tendencia: active.filter(i => i.level === 'tendencia'), adiadas: snoozed };
  const tab = INBOX.tab && (INBOX.tab !== 'adiadas' || snoozed.length) ? INBOX.tab : lists.urgente.length ? 'urgente' : lists.pendencia.length ? 'pendencia' : lists.tendencia.length ? 'tendencia' : 'urgente';
  const tabs = [['urgente', 'Urgente', sum.urgente], ['pendencia', 'Pendências', sum.pendencia], ['tendencia', 'Tendências', sum.tendencia], ...(snoozed.length ? [['adiadas', 'Adiadas', snoozed.length]] : [])];
  let list = lists[tab];
  // Filtro por área: só onde a aba mistura áreas; urgente e tendências nunca são filtrados
  const areas = tab === 'pendencia' || tab === 'adiadas' ? [...list.reduce((m, i) => m.set(inboxArea(i), (m.get(inboxArea(i)) || 0) + 1), new Map())] : [];
  const area = areas.length > 1 && areas.some(([k]) => k === INBOX.area) ? INBOX.area : '';
  if (area) list = list.filter(i => inboxArea(i) === area);
  if (tab === 'tendencia') list = [...list].sort((a, b) => ({ bad: 0, good: 1, flat: 2 }[a.verdict] - { bad: 0, good: 1, flat: 2 }[b.verdict]));
  const [emptyTitle, emptyText] = INBOX_EMPTY[tab];
  // Guarda rolagem e foco para que a atualização automática não tire o lugar de quem está lendo
  const scroll = body.scrollTop, focus = inboxFocusKey(document.activeElement);
  const chips = areas.length > 1 ? `<div class="inbox-areas" role="group" aria-label="Filtrar por área">${[['', 'Todas', lists[tab].length], ...areas.sort((x, y) => (x[0] === INBOX_NO_AREA) - (y[0] === INBOX_NO_AREA) || y[1] - x[1]).map(([k, n]) => [k, k, n])].map(([k, label, n]) =>
    `<button type="button" class="inbox-chip" aria-pressed="${k === area}" data-inbox-area="${esc(k)}">${esc(label)}<b>${n}</b></button>`).join('')}</div>` : '';
  const emptyCta = tab === 'urgente' && lists.pendencia.length ? `<button class="btn sm" type="button" data-inbox-tab="pendencia">Ver ${inboxPlural(lists.pendencia.length, 'pendência', 'pendências')} ${icon('arrow')}</button>` : '';
  body.innerHTML = `${inboxHeroHTML(lists, sum)}
    <div class="inbox-tabs" role="tablist" aria-label="Tipo de aviso">${tabs.map(([k, label, n]) => `<button type="button" role="tab" id="inbox-tab-${k}" class="inbox-tab ${k === 'urgente' && n ? 'is-urgent' : ''}" aria-selected="${k === tab}" tabindex="${k === tab ? 0 : -1}" data-inbox-tab="${k}">${label}<b>${n}</b></button>`).join('')}</div>
    <div class="inbox-panel" role="tabpanel" aria-labelledby="inbox-tab-${tab}">
    ${chips}
    ${tab === 'tendencia' && list.length ? '<p class="inbox-intro">Última semana fechada comparada com a média das 4 anteriores. Só leitura: mostram para onde as coisas caminham.</p>' : ''}
    ${tab === 'urgente' && list.length ? '<p class="inbox-intro">Exigem ação imediata e não podem ser adiados.</p>' : ''}
    ${list.length ? `<div class="${tab === 'tendencia' ? 'inbox-trends' : 'inbox-list'}">${list.map((i, n) => (tab === 'tendencia' ? inboxTrendHTML(i) : inboxItemHTML(i, tab === 'adiadas', n === 0))).join('')}</div>`
      : `<div class="inbox-empty"><span class="inbox-empty-ic">${icon(tab === 'tendencia' ? 'chart' : 'check')}</span><b>${emptyTitle}</b><small>${emptyText}</small>${emptyCta}</div>`}
    </div>`;
  // Os cartões só entram com animação quando a aba muda; a atualização automática redesenha parada
  body.classList.toggle('is-quiet', INBOX.shown === `${tab}|${area}`); INBOX.shown = `${tab}|${area}`;
  body.scrollTop = scroll;
  if (focus) body.querySelector(focus)?.focus();
  const stamp = document.getElementById('inboxStamp');
  if (stamp) stamp.textContent = INBOX.loading ? 'Atualizando…' : inboxAgo(INBOX.at);
  document.querySelector('[data-inbox-refresh]')?.classList.toggle('is-spinning', INBOX.loading);
}
// Endereço do elemento focado, para devolver o foco ao mesmo botão depois de redesenhar
function inboxFocusKey(el) {
  if (!el?.closest?.('#inboxBody')) return '';
  for (const a of ['data-inbox-tab', 'data-inbox-toggle', 'data-inbox-area', 'data-inbox-run', 'data-inbox-unsnooze']) {
    const v = el.getAttribute(a);
    if (v !== null) return `[${a}="${typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(v) : v}"]`;
  }
  return '';
}
function inboxOpen() {
  if (!APOLLO_AUTH.user) return;
  Object.assign(INBOX, { tab: '', area: '', menu: '', shown: '' });
  INBOX.expanded.clear(); INBOX.more.clear();
  openDialog(`<div class="d-head inbox-dhead"><div><div class="eyebrow">Sua conta</div><h2 id="dlgTitle">Central de avisos</h2></div>
      <div class="inbox-dhead-act"><button class="x" type="button" data-inbox-refresh aria-label="Atualizar avisos" title="Atualizar">${icon('refresh')}</button><button class="x" data-act="close-dialog" aria-label="Fechar">${icon('x')}</button></div></div>
    <div class="d-body" id="inboxBody" role="region" aria-label="Avisos"><div class="inbox-skel" aria-hidden="true"><span></span><span></span><span></span></div></div>
    <div class="d-foot inbox-foot"><span class="inbox-stamp" id="inboxStamp">Carregando…</span><button class="btn" data-act="close-dialog">Fechar</button></div>`, 'drawer inbox-drawer');
  inboxReload(false);
}
// Recarrega as fontes que vêm do servidor e redesenha
async function inboxReload(force) {
  INBOX.loading = true;
  inboxRefresh();
  await Promise.allSettled([inboxFinLoad(force), inboxStateLoad(), billingNoticesLoad(), ovHealthLoad(force), typeof reenrollLoad === 'function' && inboxReenrollRoles() ? reenrollLoad(force) : null, typeof prLoad === 'function' ? prLoad(force) : null]);
  INBOX.loading = false; INBOX.at = Date.now();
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
  button.disabled = true; button.classList.add('is-busy');
  try { await action.run(); if (!action.keepOpen) toast(action.done || 'Pronto.'); }
  catch (e) { toast(e?.message || 'Não foi possível concluir.', true); }
  inboxRefresh();
}
// Abre e fecha o cartão sem redesenhar o painel (a animação fica no CSS)
function inboxToggle(head) {
  const card = head.closest('[data-inbox-card]'), open = head.getAttribute('aria-expanded') !== 'true';
  INBOX.expanded.set(head.dataset.inboxToggle, open);
  head.setAttribute('aria-expanded', String(open));
  card?.classList.toggle('is-open', open);
}
function inboxCloseMenus(except) {
  document.querySelectorAll('#inboxBody details.inbox-snooze[open]').forEach(d => { if (d !== except) d.removeAttribute('open'); });
  if (!except) INBOX.menu = '';
}
document.addEventListener('click', async e => {
  if (e.target.closest('[data-inbox-bell]')) return inboxOpen();
  if (e.target.closest('[data-inbox-refresh]')) return inboxReload(true);
  const menu = e.target.closest('#inboxBody details.inbox-snooze');
  if (e.target.closest('#inboxBody')) inboxCloseMenus(menu);
  const tab = e.target.closest('[data-inbox-tab]');
  if (tab) { INBOX.tab = tab.dataset.inboxTab; INBOX.menu = ''; inboxRender(); document.querySelector(`#inboxBody [role="tab"][data-inbox-tab="${tab.dataset.inboxTab}"]`)?.focus(); return; }
  const area = e.target.closest('[data-inbox-area]');
  if (area) { INBOX.area = area.dataset.inboxArea; return inboxRender(); }
  const toggle = e.target.closest('[data-inbox-toggle]');
  if (toggle) return inboxToggle(toggle);
  const more = e.target.closest('[data-inbox-more] > summary');
  if (more) { const k = more.parentElement.dataset.inboxMore; more.parentElement.open ? INBOX.more.delete(k) : INBOX.more.add(k); return; }
  if (menu && e.target.closest('summary')) { INBOX.menu = menu.open ? '' : menu.dataset.inboxMenu; return; }
  const nav = e.target.closest('[data-inbox-nav]');
  if (nav) { closeDialog(); return; } // o clique segue para o roteador do painel (data-act / data-page)
  const run = e.target.closest('[data-inbox-run]');
  if (run) return inboxRun(run);
  const snooze = e.target.closest('[data-inbox-snooze]');
  if (snooze) {
    const item = INBOX.view.find(i => i.key === snooze.dataset.inboxSnooze); snooze.disabled = true; INBOX.menu = '';
    try { await inboxSnooze(item, Number(snooze.dataset.days)); toast(`Adiado por ${snooze.dataset.days === '1' ? '1 dia' : '7 dias'}. Volta antes se o número aumentar.`); }
    catch (err) { toast(err?.message || 'Não foi possível adiar.', true); }
    return inboxRefresh();
  }
  const back = e.target.closest('[data-inbox-unsnooze]');
  if (back) {
    try { await inboxUnsnooze(back.dataset.inboxUnsnooze); toast('Voltou para Pendências.'); } catch (err) { toast(err?.message || 'Não foi possível desfazer.', true); }
    // Sem mais nada adiado, a central mostra Pendências, onde o aviso acabou de voltar
    if (!inboxSplit(inboxCollect()).snoozed.length) INBOX.tab = 'pendencia';
    return inboxRefresh();
  }
});
// Abas como as de qualquer sistema: setas, Home e End trocam de aba
document.addEventListener('keydown', e => {
  const tab = e.target.closest?.('#inboxBody [role="tab"]');
  if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  const all = [...tab.parentElement.querySelectorAll('[role="tab"]')], at = all.indexOf(tab);
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : (at + (e.key === 'ArrowRight' ? 1 : -1) + all.length) % all.length;
  e.preventDefault(); all[next].click();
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
