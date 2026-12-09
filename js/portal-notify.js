/* Atleta Apollo · Notificações (migração 096).
   Sino no topo com os avisos da conta (treino amanhã, competição nova, convocação, véspera de competição, mensalidades e
   comunicados) e a inscrição deste aparelho para receber no celular (Web Push, mesma chave do Manager App).
   Os avisos são gerados no servidor (gatilhos e rotina diária); aqui só se lê, marca como lido e inscreve o aparelho. */
(function () {
  'use strict';
  const VAPID = 'BDwUaa6dtPeX5i5bgRj1a0f-y59NokFwP5xGTCrdq5rZzF9a1r0Oq3507I5Qkuoqu8VFq7P2F-Ky1dSKfDfJztY';
  const PN = { list: null, loading: false, failed: false, push: 'unknown', busy: false };
  const esc = v => portalEsc(v);
  const KIND = {
    training_tomorrow: ['calendar', 'Treino'], competition_new: ['trophy', 'Competição'], callup: ['star', 'Convocação'],
    competition_tomorrow: ['trophy', 'Competição'], payment_open: ['wallet', 'Mensalidade'], payment_due: ['clock', 'Mensalidade'],
    payment_late: ['info', 'Mensalidade'], payment_ok: ['check', 'Pagamento'], announcement: ['megaphone', 'Comunicado']
  };
  const TAB = { './?aba=agenda': 'agenda', './?aba=mensalidades': 'pay', './?aba=inicio': 'home' };
  const unread = () => (PN.list || []).filter(n => !n.read_at).length;

  function ago(at) {
    const m = Math.round((Date.now() - new Date(at)) / 60000);
    if (m < 1) return 'agora';
    if (m < 60) return `há ${m} min`;
    const h = Math.round(m / 60);
    if (h < 24) return `há ${h} h`;
    const d = Math.round(h / 24);
    return d === 1 ? 'ontem' : d < 7 ? `há ${d} dias` : new Date(at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  }

  async function load() {
    if (PN.loading || typeof financeDbClient !== 'function') return;
    PN.loading = true;
    try {
      const { data, error } = await financeDbClient().from('v2_portal_notifications')
        .select('id,athlete_id,kind,title,body,url,created_at,read_at').order('created_at', { ascending: false }).limit(60);
      if (error) throw error;
      PN.list = data || []; PN.failed = false;
    } catch (e) { PN.failed = true; PN.list = PN.list || []; console.warn('Notificações indisponíveis', e?.message || e); }
    finally { PN.loading = false; paintBell(); }
  }

  // ─── Aparelho (Web Push) ───
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
  const key = b64 => { const p = '='.repeat((4 - b64.length % 4) % 4), raw = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, c => c.charCodeAt(0)); };
  async function pushStatus() {
    if (isIOS() && !standalone()) return 'ios-install';
    if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) return 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    if (Notification.permission === 'granted') {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && await reg.pushManager.getSubscription()) return 'active';
    }
    return 'available';
  }
  async function save(sub) {
    const { error } = await financeDbClient().rpc('portal_register_push', { p_subscription: sub.toJSON(), p_user_agent: navigator.userAgent });
    if (error) throw error;
  }
  async function subscribe() {
    if (PN.busy) return;
    PN.busy = true; paintSheet();
    try {
      if (await Notification.requestPermission() !== 'granted') { portalToast('Permissão de notificação não concedida.', true); return; }
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key(VAPID) });
      await save(sub);
      portalToast('Notificações ativadas neste aparelho.');
    } catch (e) { portalToast('Não foi possível ativar as notificações agora.', true); console.warn(e); }
    finally { PN.busy = false; PN.push = await pushStatus(); paintSheet(); if (PORTAL.tab === 'home') portalRender(); }
  }
  async function unsubscribe() {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = reg && await reg.pushManager.getSubscription();
      if (sub) { await financeDbClient().from('v2_portal_push_subscriptions').delete().eq('endpoint', sub.endpoint); await sub.unsubscribe(); }
      portalToast('Notificações desativadas neste aparelho.');
    } catch (e) { console.warn(e); }
    PN.push = await pushStatus(); paintSheet();
  }
  // Ao abrir: reconfirma a inscrição (o navegador pode renová-la) sem pedir permissão de novo
  async function sync() {
    try {
      PN.push = await pushStatus();
      if (PN.push === 'active') { const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription(); if (sub) await save(sub); }
    } catch (e) { console.warn('[push] sync', e?.message || e); }
  }

  // ─── Sino e lista ───
  function button() {
    const n = unread();
    return `<button class="aa-icon-btn aa-bell" id="pnBell" data-pn="open" aria-label="Notificações${n ? `: ${n} não lida${n > 1 ? 's' : ''}` : ''}" title="Notificações">${portalIcon('bell')}${n ? `<span class="aa-bell-n" aria-hidden="true">${n > 9 ? '9+' : n}</span>` : ''}</button>`;
  }
  function paintBell() {
    const old = document.getElementById('pnBell');
    if (old) old.outerHTML = button();
  }
  function deviceBox() {
    const s = PN.push;
    if (s === 'active') return `<div class="pn-device is-on">${portalIcon('check')}<span><b>Notificações ativas neste aparelho</b><small>Você recebe os avisos mesmo com o app fechado.</small></span><button class="btn sm ghost" data-pn="off">Desativar</button></div>`;
    if (s === 'available') return `<div class="pn-device">${portalIcon('bell')}<span><b>Receba os avisos no celular</b><small>Treinos, competições, convocações e mensalidades.</small></span><button class="btn sm primary" data-pn="on" ${PN.busy ? 'disabled' : ''}>${PN.busy ? 'Ativando…' : 'Ativar'}</button></div>`;
    if (s === 'ios-install') return `<div class="pn-device">${portalIcon('info')}<span><b>No iPhone, instale o app primeiro</b><small>No Safari, toque em Compartilhar e em "Adicionar à Tela de Início". Depois abra o Atleta Apollo pelo ícone e ative aqui.</small></span></div>`;
    if (s === 'denied') return `<div class="pn-device">${portalIcon('info')}<span><b>Notificações bloqueadas</b><small>Libere as notificações deste site nas configurações do navegador e volte aqui.</small></span></div>`;
    if (s === 'unsupported') return `<div class="pn-device">${portalIcon('info')}<span><b>Este navegador não recebe notificações</b><small>Os avisos continuam aparecendo aqui no sino.</small></span></div>`;
    return '';
  }
  function item(n) {
    const [icon, label] = KIND[n.kind] || ['bell', 'Aviso'];
    const who = (PORTAL.athletes || []).length > 1 ? (PORTAL.athletes.find(a => a.id === n.athlete_id)?.full_name || '') : '';
    return `<li class="pn-item${n.read_at ? '' : ' is-new'} is-${esc(n.kind)}"><button type="button" data-pn="go" data-id="${esc(n.id)}">
      <span class="pn-ic">${portalIcon(icon)}</span><span class="pn-text"><small>${esc(label)}${who ? ` · ${esc(portalFirst(who))}` : ''} · ${esc(ago(n.created_at))}</small><b>${esc(n.title)}</b>${n.body ? `<span>${esc(n.body)}</span>` : ''}</span>${n.read_at ? '' : '<i class="pn-dot" aria-hidden="true"></i>'}</button></li>`;
  }
  function sheetHtml() {
    const list = PN.list || [];
    return `<span class="aa-grab" aria-hidden="true"></span><div class="d-head pn-head"><div><h2 id="dlgTitle">Notificações</h2><p>${unread() ? `${unread()} não lida${unread() > 1 ? 's' : ''}` : 'Tudo lido'}</p></div>${unread() ? '<button class="btn sm ghost" data-pn="all">Marcar todas como lidas</button>' : ''}</div>
      <div class="d-body pn-body">${deviceBox()}
      ${PN.failed && !list.length ? '<p class="aa-none">Não foi possível carregar as notificações agora.</p>'
        : list.length ? `<ul class="pn-list">${list.map(item).join('')}</ul>` : `<div class="pn-empty">${portalIcon('bell', 'aa-i-lg')}<b>Nenhuma notificação ainda</b><p>Avisos de treinos, competições, convocações e mensalidades aparecem aqui.</p></div>`}</div>
      <div class="d-foot"><button class="btn" type="button" data-pn="close">Fechar</button></div>`;
  }
  function paintSheet() { const dlg = document.getElementById('dlg'); if (dlg?.dataset.pn === '1' && dlg.open) dlg.innerHTML = sheetHtml(); }
  async function openSheet() {
    const dlg = document.getElementById('dlg');
    dlg.dataset.pn = '1'; dlg.innerHTML = sheetHtml(); dlg.showModal();
    const once = () => { delete dlg.dataset.pn; dlg.removeEventListener('close', once); };
    dlg.addEventListener('close', once);
    PN.push = await pushStatus(); paintSheet();
    if (!PN.list) await load(); paintSheet();
  }
  async function markRead(ids) {
    const list = (PN.list || []).filter(n => !n.read_at && (!ids || ids.includes(n.id)));
    if (!list.length) return;
    list.forEach(n => { n.read_at = new Date().toISOString(); });
    paintBell(); paintSheet();
    try { const { error } = await financeDbClient().rpc('portal_notifications_read', { p_ids: ids || null }); if (error) throw error; }
    catch (e) { console.warn('Leitura não registrada', e?.message || e); }
  }
  function go(id) {
    const n = (PN.list || []).find(x => x.id === id);
    if (!n) return;
    markRead([id]);
    document.getElementById('dlg').close();
    if (n.athlete_id && PORTAL.athletes.some(a => a.id === n.athlete_id)) PORTAL.selected = n.athlete_id;
    PORTAL.tab = TAB[n.url] || 'home';
    portalRender(); portalToTop();
  }

  // Início: convite discreto para ativar no celular, até ativar ou dispensar
  function invite() {
    if (PN.push !== 'available' && PN.push !== 'ios-install') return '';
    if (localStorage.getItem('aa-push-later') && Date.now() - Number(localStorage.getItem('aa-push-later')) < 14 * 864e5) return '';
    return `<section class="panel panel-pad aa-invite">${portalIcon('bell', 'aa-invite-i')}<div><h2>Ative as notificações</h2><p>Saiba na hora de treinos, competições, convocações e mensalidades${PN.push === 'ios-install' ? '. No iPhone, primeiro adicione o app à Tela de Início' : ''}.</p>
      <div class="aa-invite-act">${PN.push === 'available' ? '<button class="btn sm primary" data-pn="on">Ativar</button>' : '<button class="btn sm primary" data-pn="open">Como ativar</button>'}<button class="btn sm ghost" data-pn="later">Agora não</button></div></div></section>`;
  }

  document.addEventListener('click', e => {
    const el = e.target.closest('[data-pn]');
    if (!el) return;
    const a = el.dataset.pn;
    if (a === 'open') return openSheet();
    if (a === 'close') return document.getElementById('dlg').close();
    if (a === 'on') return subscribe();
    if (a === 'off') return unsubscribe();
    if (a === 'all') return markRead(null);
    if (a === 'go') return go(el.dataset.id);
    if (a === 'later') { localStorage.setItem('aa-push-later', String(Date.now())); if (PORTAL.tab === 'home') portalRender(); }
  });

  async function start() {
    await Promise.all([load(), sync()]);
    // Veio pelo toque numa notificação: marca como lida
    const id = new URLSearchParams(location.search).get('aviso');
    if (id) markRead([id]);
    if (PORTAL.tab === 'home') portalRender();
  }
  // Volta ao app: atualiza o sino
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && PN.list) load(); });

  window.PortalNotify = { start, load, button, invite, _state: PN };
})();
