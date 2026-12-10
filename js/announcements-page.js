/* Huddle · Comunicados (migração 080), para atletas e responsáveis.
   Administração e coordenação enviam para todos, um núcleo ou uma equipe; o técnico só para as próprias equipes.
   Atendimento e financeiro acompanham a leitura. Quem pode enviar vem do servidor (papel), não da permissão de página:
   o técnico tem só "ver" em Atletas e mesmo assim envia para a equipe dele. Texto simples, sempre escapado. */
'use strict';
const AN = { data: null, loading: false, error: '', missing: false, scope: '', sending: false };
const AN_SCOPE = { all: 'Todos os atletas', location: 'Um núcleo', team: 'Uma equipe' };

function anLoad() {
  if (AN.loading || typeof financeDbClient !== 'function') return;
  AN.loading = true;
  Promise.resolve().then(() => financeDbClient().rpc('announcements_panel'))
    .then(({ data, error }) => {
      if (error) { AN.missing = /Could not find the function|PGRST202/i.test(error.message || ''); AN.error = AN.missing ? 'Comunicados ainda não foram ativados no banco.' : error.message; }
      else { AN.data = data; AN.error = ''; }
    }, e => { AN.error = e?.message || 'Falha ao consultar'; })
    .finally(() => { AN.loading = false; if (S.page === 'comunicados') render(); });
}

const anWhen = at => new Date(at).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
const anAudience = x => x.scope === 'all' ? 'Todos os atletas' : x.target_name || '—';

function anTargets(scope) {
  const d = AN.data || {};
  const list = scope === 'location' ? d.locations || [] : scope === 'team' ? d.teams || [] : [];
  return list.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
}

function anCompose() {
  const d = AN.data;
  const scopes = d.can_send_all ? ['all', 'location', 'team'] : ['team'];
  if (!scopes.includes(AN.scope)) AN.scope = scopes[0];
  if (AN.scope === 'team' && !(d.teams || []).length) return `<section class="panel mb"><div class="panel-pad muted">Nenhuma equipe ativa vinculada ao seu perfil para enviar comunicados.</div></section>`;
  return `<section class="panel mb an-compose"><div class="panel-head"><div><h2>Novo comunicado</h2><div class="sub">Atletas e responsáveis veem na Início da Área do Atleta. Texto simples, sem formatação.</div></div></div>
    <div class="panel-pad">
      <div class="grid g2">
        <div class="field"><label for="anScope">Para quem</label><select class="select" id="anScope" ${scopes.length === 1 ? 'disabled' : ''}>${scopes.map(s => `<option value="${s}" ${AN.scope === s ? 'selected' : ''}>${AN_SCOPE[s]}</option>`).join('')}</select></div>
        <div class="field" id="anTargetField" ${AN.scope === 'all' ? 'hidden' : ''}><label for="anTarget">${AN.scope === 'location' ? 'Núcleo' : 'Equipe'}</label><select class="select" id="anTarget">${anTargets(AN.scope)}</select></div>
      </div>
      <div class="field"><label for="anTitle">Título</label><input class="input" id="anTitle" maxlength="120" placeholder="Ex.: Recesso de fim de ano"></div>
      <div class="field"><label for="anBody">Texto</label><textarea class="input" id="anBody" rows="5" maxlength="2000" placeholder="Escreva como falaria com atletas e responsáveis."></textarea><div class="hint"><span id="anCount">0</span>/2000</div></div>
      <div class="an-actions"><button class="btn primary" data-act="an-send" ${AN.sending ? 'disabled' : ''}>${icon('megaphone')} ${AN.sending ? 'Enviando…' : 'Enviar comunicado'}</button></div>
    </div></section>`;
}

function anCard(x) {
  // Leitura conta só quem tem conta de atleta ou responsável ligada; os outros não têm como abrir
  const reach = x.reachable ?? x.total, off = x.total - reach;
  const pct = reach ? Math.round((x.read / reach) * 100) : 0;
  return `<article class="an-card ${x.archived ? 'is-off' : ''}">
    <div class="an-top"><div><h3>${esc(x.title)}</h3><div class="muted small">${esc(anAudience(x))} · ${esc(x.sender_label)}${x.sent_name ? ` (${esc(displayName(x.sent_name))})` : ''} · ${esc(anWhen(x.created_at))}</div></div>
      ${x.archived ? '<span class="tag nodot">Fora do ar</span>' : ''}</div>
    <p class="an-body">${esc(x.body)}</p>
    <div class="an-read"><div class="bar" aria-hidden="true"><span style="width:${pct}%"></span></div>
      <span class="small"><b>${x.read}</b> de ${reach} leram${off ? ` <span class="muted">· ${off} sem acesso à Área do Atleta</span>` : ''}</span></div>
    <div class="an-actions"><button class="btn sm" data-act="an-detail" data-id="${x.id}">Quem leu</button>
      ${x.can_archive ? `<button class="btn sm" data-act="an-archive" data-id="${x.id}">Tirar do ar</button>` : ''}</div>
  </article>`;
}

function renderAnnouncements() {
  if (!AN.data && !AN.loading && !AN.error) setTimeout(anLoad, 0);
  const head = `<div class="page-head"><div><div class="eyebrow">Operação · atletas</div><h1>Comunicados</h1>
    <p>Avisos escritos para atletas e responsáveis, com confirmação de leitura. Administração e coordenação enviam para todos, um núcleo ou uma equipe; o técnico, para as próprias equipes.</p></div></div>`;
  if (AN.error) return `${head}<section class="panel">${emptyState('Comunicados indisponíveis', esc(AN.error), AN.missing ? '' : `<button class="btn sm" data-act="an-reload">${icon('refresh')} Tentar de novo</button>`)}</section>`;
  if (!AN.data) return `${head}<section class="panel"><div class="empty">${icon('megaphone')}<h3>Carregando comunicados…</h3></div></section>`;
  const items = AN.data.items || [];
  const compose = AN.data.can_send && !S.previewRole ? anCompose() : '';
  return `${head}${compose}<section class="panel"><div class="panel-head"><div><h2>Enviados</h2><div class="sub">Últimos 6 meses${AN.data.role === 'coach' ? ' · leitura só dos atletas das suas equipes' : ''}</div></div></div>
    ${items.length ? `<div class="an-list">${items.map(anCard).join('')}</div>` : emptyState('Nenhum comunicado ainda', 'Os comunicados enviados aparecem aqui, com quantos já leram.')}</section>`;
}

async function anSend() {
  const scope = AN.scope, target = scope === 'all' ? null : (document.getElementById('anTarget')?.value || null);
  const title = (document.getElementById('anTitle')?.value || '').trim(), body = (document.getElementById('anBody')?.value || '').trim();
  if (title.length < 3) { toast('Escreva um título (pelo menos 3 letras).', true); return document.getElementById('anTitle')?.focus(); }
  if (!body) { toast('Escreva o texto do comunicado.', true); return document.getElementById('anBody')?.focus(); }
  if (scope !== 'all' && !target) return toast('Escolha o núcleo ou a equipe.', true);
  const who = scope === 'all' ? 'todos os atletas ativos' : (document.getElementById('anTarget')?.selectedOptions[0]?.textContent || '');
  if (!(await confirmBox({ title: 'Enviar o comunicado?', text: `Vai para ${who}. Depois de enviado, o texto não muda; dá para tirar do ar.`, ok: 'Enviar' }))) return;
  AN.sending = true; render();
  try {
    const { data, error } = await financeDbClient().rpc('announcement_send', { p_title: title, p_body: body, p_scope: scope, p_target: target });
    if (error) throw error;
    const off = data.recipients - (data.reachable ?? data.recipients);
    toast(`Comunicado enviado para ${data.recipients} ${data.recipients === 1 ? 'atleta' : 'atletas'}${off ? `; ${off} sem acesso à Área do Atleta (avise pelo WhatsApp)` : ''}.`);
    AN.sending = false; AN.data = null; anLoad(); render();
  } catch (e) {
    AN.sending = false; render();
    // Mantém o que foi escrito depois do render
    const t = document.getElementById('anTitle'), b = document.getElementById('anBody');
    if (t) t.value = title; if (b) { b.value = body; anCountSync(); }
    toast(`Não foi possível enviar: ${e.message || e}`, true);
  }
}

async function anDetail(id) {
  const x = (AN.data?.items || []).find(i => String(i.id) === String(id));
  try {
    const { data, error } = await financeDbClient().rpc('announcement_detail', { p_id: Number(id) });
    if (error) throw error;
    const noAccess = data.filter(r => r.access === false && !r.read_at), unread = data.filter(r => !r.read_at && r.access !== false), read = data.filter(r => r.read_at);
    const li = r => `<li><b>${esc(displayName(r.name))}</b> <span class="muted small">· ${esc(r.team || 'sem equipe')}${r.read_at ? ` · ${esc(new Date(r.read_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }))}` : ''}</span></li>`;
    openDialog(`${dHead('Comunicado', esc(x?.title || 'Leitura'), `${read.length} de ${data.length - noAccess.length} leram`)}<div class="d-body">
      <h3>Ainda não leram (${unread.length})</h3>${unread.length ? `<ul class="health-list">${unread.map(li).join('')}</ul>` : '<p class="muted">Todos com acesso já leram.</p>'}
      ${read.length ? `<h3 class="mt">Leram (${read.length})</h3><ul class="health-list">${read.map(li).join('')}</ul>` : ''}
      ${noAccess.length ? `<h3 class="mt">Sem acesso à Área do Atleta (${noAccess.length})</h3><p class="muted small">Sem conta de atleta ou responsável ligada: não têm como abrir. Para estes, avise pelo WhatsApp.</p><ul class="health-list">${noAccess.map(li).join('')}</ul>` : ''}</div>`);
  } catch (e) { toast(`Não foi possível consultar: ${e.message || e}`, true); }
}

async function anArchive(id) {
  if (!(await confirmBox({ title: 'Tirar do ar?', text: 'Some da Área do Atleta. O registro e a leitura continuam aqui.', ok: 'Tirar do ar', danger: true }))) return;
  try {
    const { error } = await financeDbClient().rpc('announcement_archive', { p_id: Number(id) });
    if (error) throw error;
    toast('Comunicado tirado do ar.'); AN.data = null; anLoad();
  } catch (e) { toast(`Não foi possível tirar do ar: ${e.message || e}`, true); }
}

function anCountSync() { const b = document.getElementById('anBody'), c = document.getElementById('anCount'); if (b && c) c.textContent = b.value.length; }

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act^="an-"]');
  if (!el) return;
  const act = el.dataset.act;
  if (act === 'an-send') return anSend();
  if (act === 'an-detail') return anDetail(el.dataset.id);
  if (act === 'an-archive') return anArchive(el.dataset.id);
  if (act === 'an-reload') { AN.error = ''; AN.data = null; return anLoad(); }
});
document.addEventListener('input', e => { if (e.target.id === 'anBody') anCountSync(); });
document.addEventListener('change', e => {
  if (e.target.id !== 'anScope') return;
  AN.scope = e.target.value;
  const f = document.getElementById('anTargetField');
  if (f) { f.hidden = AN.scope === 'all'; f.querySelector('label').textContent = AN.scope === 'location' ? 'Núcleo' : 'Equipe'; document.getElementById('anTarget').innerHTML = anTargets(AN.scope); }
});
