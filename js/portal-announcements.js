/* Área do Atleta · Comunicados (migração 080).
   Na Início: comunicados não lidos de todos os atletas da conta, e os últimos já lidos.
   Abrir marca como lido para o atleta (vale para todas as contas ligadas a ele). Texto simples, sempre escapado. */
(function () {
  'use strict';
  const PA = { data: null, loading: false, failed: false };
  const esc = v => portalEsc(v);
  const when = at => new Date(at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

  async function load() {
    if (PA.loading || typeof financeDbClient !== 'function') return;
    PA.loading = true;
    try {
      const { data, error } = await financeDbClient().rpc('my_announcements');
      if (error) throw error;
      PA.data = data || []; PA.failed = false;
    } catch (e) { PA.failed = true; console.warn('Comunicados indisponíveis', e?.message || e); }
    finally { PA.loading = false; if (PORTAL.tab === 'home' && PA.data) portalRender(); }
  }

  // Para quem: com mais de um atleta na conta, diz de quem é o comunicado
  function forWhom(x) {
    if ((PORTAL.athletes || []).length < 2) return '';
    const names = (x.athletes || []).map(a => (PORTAL.athletes.find(p => p.id === a.id)?.full_name || '').split(' ')[0]).filter(Boolean);
    return names.length ? ` · para ${names.join(' e ')}` : '';
  }
  const row = x => `<li class="pa-item ${x.read ? 'is-read' : ''}"><button type="button" data-pa="open" data-id="${esc(x.id)}">
      <span class="pa-dot" aria-hidden="true"></span><span class="pa-text"><b>${esc(x.title)}</b><small>${esc(x.sender_label)} · ${esc(when(x.created_at))}${esc(forWhom(x))}</small></span>
      <span class="pa-go">${x.read ? 'Ver' : 'Ler'}</span></button></li>`;

  // Início: some quando não há comunicado nenhum nos últimos 90 dias
  function section() {
    if (!PA.data) { if (!PA.failed) load(); return PA.failed ? '' : `<section class="panel panel-pad pa-panel" aria-busy="true">${portalSec('megaphone', 'Comunicados')}<p class="aa-none">Carregando…</p></section>`; }
    const unread = PA.data.filter(x => !x.read), read = PA.data.filter(x => x.read).slice(0, 3);
    // Bloco fixo de comunicados (app Atleta Apollo): aparece mesmo vazio, para o atleta saber onde eles chegam
    const title = unread.length ? (unread.length === 1 ? '1 comunicado novo' : `${unread.length} comunicados novos`) : 'Comunicados';
    return `<section class="panel panel-pad pa-panel ${unread.length ? 'portal-attention is-warn' : ''}" aria-live="polite">${portalSec('megaphone', title)}
      ${unread.length || read.length ? `<ul class="pa-list">${unread.map(row).join('')}${read.map(row).join('')}</ul>` : '<p class="aa-none">Nenhum comunicado da Apollo por enquanto. Quando a administração enviar, ele aparece aqui.</p>'}</section>`;
  }

  async function open(id) {
    const x = (PA.data || []).find(i => String(i.id) === String(id));
    if (!x) return;
    const dlg = portal$('#dlg');
    dlg.innerHTML = `<div class="d-head"><div><h2 id="dlgTitle">${esc(x.title)}</h2><p>${esc(x.sender_label)} · ${esc(new Date(x.created_at).toLocaleDateString('pt-BR'))}${esc(forWhom(x))}</p></div></div>
      <div class="d-body"><p class="pa-body">${esc(x.body)}</p></div>
      <div class="d-foot"><button class="btn primary" type="button" data-pa="close">Entendi</button></div>`;
    dlg.showModal();
    if (x.read) return;
    try {
      const { error } = await financeDbClient().rpc('announcement_read', { p_id: Number(x.id) });
      if (error) throw error;
      x.read = true; (x.athletes || []).forEach(a => { a.read = true; });
    } catch (e) { console.warn('Leitura não registrada', e?.message || e); }
  }

  document.addEventListener('click', e => {
    const el = e.target.closest('[data-pa]');
    if (!el) return;
    if (el.dataset.pa === 'open') return open(el.dataset.id);
    if (el.dataset.pa === 'close') { portal$('#dlg').close(); if (PORTAL.tab === 'home') portalRender(); }
  });

  window.PortalAnnouncements = { section, load, _state: PA };
})();
