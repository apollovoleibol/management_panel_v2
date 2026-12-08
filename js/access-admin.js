/* Huddle · Acesso à Área do Atleta (migração 084), na página Atletas.
   Administração, coordenação e atendimento enviam pelo WhatsApp um link pessoal (7 dias, uma conta Google só)
   e acompanham cada acesso novo, com "Desfazer". No primeiro acesso a pessoa confirma o CPF:
   atleta maior de idade, o próprio; menor, o do responsável. Quem pode vem do servidor (papel).
   Rematrícula 2027 confirmada (094) entra sozinha: e-mail Google do cadastro direto, ou CPF + data de nascimento. */
'use strict';
const AC = { data: null, loading: false, error: '', missing: false, tab: 'pending', q: '', sending: '' };
const AC_ROLES = ['admin', 'coordination', 'attendance'];
const acCanManage = () => !S.previewRole && typeof APOLLO_AUTH !== 'undefined' && AC_ROLES.includes(APOLLO_AUTH.access?.role);

// Texto do WhatsApp aprovado pelo usuário em 07/12/2026: mudar só com nova aprovação. Sem valores e sem prazos além da validade do link.
function acMessage({ contact, minor, athletes }, url) {
  const first = s => displayName(String(s || '').trim().split(/\s+/)[0] || '');
  const who = first(contact?.name);
  const list = (athletes || []).map(first);
  const names = list.length > 1 ? list.slice(0, -1).join(', ') + ' e ' + list[list.length - 1] : list[0] || '';
  const hello = who ? `Olá, ${who}!` : 'Olá!';
  const intro = minor ? `${hello} Este é o link de acesso à Área do Atleta da Apollo Voleibol para acompanhar ${names}:`
    : `${hello} Este é o seu link de acesso à Área do Atleta da Apollo Voleibol:`;
  const cpf = minor ? 'confirme o seu CPF (o mesmo do cadastro do atleta)' : 'confirme o seu CPF';
  return `${intro}\n${url}\n\nEntre com a sua conta Google e, no primeiro acesso, ${cpf}. O link é pessoal, vale por 7 dias e só pode ser usado por uma conta Google.\n\nSe o Google não abrir, abra o link no Chrome ou no Safari.`;
}
const acLinkUrl = token => new URL('/area-do-atleta/login.html', location.href).href.split('#')[0] + '#acesso=' + token;

function acLoad() {
  if (AC.loading || typeof financeDbClient !== 'function') return;
  AC.loading = true;
  Promise.resolve().then(() => financeDbClient().rpc('access_panel'))
    .then(({ data, error }) => {
      if (error) { AC.missing = /Could not find the function|PGRST202/i.test(error.message || ''); AC.error = AC.missing ? 'O acesso com CPF ainda não foi ativado no banco.' : error.message; }
      else { AC.data = data; AC.error = ''; }
    }, e => { AC.error = e?.message || 'Falha ao consultar'; })
    .finally(() => { AC.loading = false; acPaint(); });
}

const acWhen = at => new Date(at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const AC_METHOD = { link: r => `pelo link enviado por ${esc(displayName(r.sent_by || 'Equipe'))}`, email: () => 'pelo e-mail do cadastro',
  rematricula: () => 'automático: rematrícula confirmada e e-mail do cadastro', cpf_nascimento: () => 'rematrícula confirmada, com CPF e data de nascimento' };
const AC_LINK = { enviado: ['Link enviado', 'st-agendado'], usado: ['Link usado', 'st-agendado'], expirado: ['Link expirou', 'st-cancelado'],
  bloqueado: ['Link bloqueado: CPF errado 5 vezes', 'st-cancelado'], trocado: ['Link substituído', ''] };

// Agrupa por WhatsApp do contato: irmãos com o mesmo responsável recebem um link só
function acGroups() {
  const q = AC.q.toLowerCase().trim(), qd = digits(q);
  const map = new Map();
  for (const a of AC.data?.pending || []) {
    const key = a.contact?.phone || 'sem:' + a.id;
    if (!map.has(key)) map.set(key, { key, phone: a.contact?.phone || '', name: a.contact?.name || '', minor: a.minor, items: [] });
    map.get(key).items.push(a);
  }
  return [...map.values()].filter(g => !q || g.items.some(a => a.name.toLowerCase().includes(q)) || g.name.toLowerCase().includes(q) || (qd && g.phone.includes(qd)))
    .sort((x, y) => (x.phone ? 0 : 1) - (y.phone ? 0 : 1) || displayName(x.items[0].name).localeCompare(displayName(y.items[0].name), 'pt-BR'));
}

function acGroupCard(g) {
  const noCpf = g.items.filter(a => !a.cpf_ok), last = g.items.map(a => a.last_link).filter(Boolean).sort((x, y) => String(y.at).localeCompare(String(x.at)))[0];
  const tooMany = g.items.length > 10, blocked = !g.phone || noCpf.length === g.items.length || tooMany;
  const why = !g.phone ? 'Sem WhatsApp válido no cadastro.' : noCpf.length === g.items.length
    ? `Sem o CPF ${g.minor ? 'do responsável' : 'do atleta'} no cadastro: complete antes de enviar.` : tooMany ? 'Mais de 10 atletas no mesmo WhatsApp.' : '';
  const st = last ? AC_LINK[last.state] || [last.state, ''] : null;
  const reen = g.items.filter(a => a.reenrolled);
  const self = reen.length ? `<div class="small ac-last"><span class="tag st-agendado">${reen.length === g.items.length ? 'Rematrícula confirmada' : esc(reen.map(a => displayName(a.name)).join(', ')) + ': rematrícula confirmada'}</span> <span class="muted">entra sozinho(a) com o e-mail do cadastro ou com CPF e data de nascimento${reen.some(a => !a.birth_ok) ? ' (falta a data de nascimento no cadastro)' : ''}</span></div>` : '';
  return `<article class="ac-card">
    <div class="ac-top"><div><strong>${g.items.map(a => esc(displayName(a.name))).join(', ')}</strong>
      <div class="muted small">${g.minor ? `Resp.: ${esc(displayName(g.name) || 'não informado')}` : 'Atleta maior de idade'} · ${g.phone ? esc(fmtPhone(g.phone)) : 'sem WhatsApp'} · ${esc([...new Set(g.items.map(a => a.team).filter(Boolean))].join(', ') || 'sem equipe')}</div></div>
      <button class="btn sm ${blocked ? '' : 'wa'}" data-act="ac-send" data-key="${esc(g.key)}" ${blocked || AC.sending ? 'disabled' : ''}>${icon('whatsapp')} ${AC.sending === g.key ? 'Abrindo…' : last ? 'Enviar link novo' : 'Enviar link'}</button></div>
    ${self}${st ? `<div class="small ac-last"><span class="tag ${st[1]}">${esc(st[0])}</span> <span class="muted">${esc(acWhen(last.at))} por ${esc(displayName(last.by || 'Equipe'))}</span></div>` : ''}
    ${why ? `<div class="small ac-warn">${icon('alert')} ${esc(why)}</div>` : noCpf.length ? `<div class="small ac-warn">${icon('alert')} ${esc(noCpf.map(a => displayName(a.name)).join(', '))}: sem CPF no cadastro, não conseguirá confirmar.</div>` : ''}
  </article>`;
}

function acRecent() {
  const list = AC.data?.recent || [];
  if (!list.length) return emptyState('Nenhum acesso nos últimos 30 dias', 'Cada acesso liberado aparece aqui: quem entrou, com qual conta Google e quando.');
  return `<div class="ac-list">${list.map(r => `<article class="ac-card ${r.undone ? 'is-off' : ''}"><div class="ac-top"><div>
      <strong>${esc(displayName(r.name))}</strong>
      <div class="muted small">${esc(r.email || 'conta sem e-mail')} · ${esc(acWhen(r.at))} · ${(AC_METHOD[r.method] || AC_METHOD.email)(r)}</div></div>
      ${r.undone ? '<span class="tag nodot">Desfeito</span>' : `<button class="btn sm" data-act="ac-undo" data-id="${r.id}">Desfazer</button>`}</div></article>`).join('')}</div>`;
}

function acBody() {
  if (AC.error) return emptyState('Acesso indisponível', esc(AC.error), AC.missing ? '' : `<button class="btn sm" data-act="ac-reload">${icon('refresh')} Tentar de novo</button>`);
  if (!AC.data) return `<div class="empty">${icon('lock')}<h3>Carregando…</h3></div>`;
  const groups = acGroups(), pend = (AC.data.pending || []).length, rec = (AC.data.recent || []).filter(r => !r.undone).length;
  const tabs = `<div class="seg" role="tablist"><button class="${AC.tab === 'pending' ? 'on' : ''}" data-act="ac-tab" data-tab="pending" role="tab" aria-selected="${AC.tab === 'pending'}">Sem acesso (${pend})</button><button class="${AC.tab === 'recent' ? 'on' : ''}" data-act="ac-tab" data-tab="recent" role="tab" aria-selected="${AC.tab === 'recent'}">Acessos novos (${rec})</button></div>`;
  if (AC.tab === 'recent') return tabs + `<p class="muted small mt">"Desfazer" tira o acesso e impede que a mesma conta Google volte para esse atleta, pelo link ou pelo e-mail.</p>` + acRecent();
  return `${tabs}<p class="muted small mt">O link vale 7 dias e só para uma conta Google. No primeiro acesso a pessoa confirma o CPF: atleta maior de idade, o próprio; menor, o do responsável. Quem entra com o e-mail do cadastro também confirma o CPF, sem precisar de link. Com a rematrícula 2027 confirmada, a pessoa entra sozinha: com o e-mail Google do cadastro, direto; com outra conta Google, com CPF e data de nascimento.</p>
    <div class="search mt">${icon('search')}<input class="input" id="acQ" type="search" placeholder="Buscar por atleta, responsável ou WhatsApp..." value="${esc(AC.q)}" aria-label="Buscar"></div>
    <div class="ac-list" id="acList">${groups.length ? groups.map(acGroupCard).join('') : emptyState('Ninguém aqui', AC.q ? 'Tente outra busca.' : 'Todos os atletas ativos já têm acesso.')}</div>`;
}

function acPaint() {
  const box = document.getElementById('acBody');
  if (!box) return;
  const focus = document.activeElement?.id === 'acQ', pos = focus ? document.activeElement.selectionStart : 0;
  box.innerHTML = acBody();
  if (focus) { const i = document.getElementById('acQ'); if (i) { i.focus(); i.setSelectionRange(pos, pos); } }
}

function acOpen() {
  if (!acCanManage()) return toast('Seu perfil não envia links de acesso.', true);
  openDialog(`${dHead('Área do Atleta', 'Acesso de atletas e responsáveis', 'Envie o link pelo WhatsApp e acompanhe quem entrou.')}<div class="d-body" id="acBody">${acBody()}</div>`, 'drawer wide');
  AC.data = null; AC.error = ''; acLoad(); acPaint();
}

async function acSend(key) {
  const g = acGroups().find(x => x.key === key);
  if (!g || !g.phone) return;
  const ids = g.items.filter(a => a.cpf_ok).map(a => a.id);
  const win = window.open('', '_blank');
  AC.sending = key; acPaint();
  try {
    await liveRequireSession();
    const { data, error } = await financeDbClient().rpc('access_link_create', { p_athletes: ids });
    if (error) throw error;
    const phone = data.contact?.phone || g.phone;
    const url = `https://wa.me/55${phone}?text=${encodeURIComponent(acMessage(data, acLinkUrl(data.token)))}`;
    if (win) win.location = url; else window.location.href = url;
    toast('WhatsApp aberto com o link. Os links anteriores desses atletas deixaram de valer.');
  } catch (e) {
    if (win) win.close();
    toast(`Não foi possível gerar o link: ${e.message || e}`, true);
  }
  AC.sending = ''; AC.data = null; acLoad();
}

async function acUndo(id) {
  const r = (AC.data?.recent || []).find(x => String(x.id) === String(id));
  if (!(await confirmBox({ title: 'Desfazer este acesso?', text: `${esc(displayName(r?.name || 'O atleta'))} sai da conta <b>${esc(r?.email || '')}</b>, e essa conta não consegue se ligar de novo a esse atleta. Para liberar outra conta, envie um link novo.`, ok: 'Desfazer', danger: true }))) return;
  try {
    const { error } = await financeDbClient().rpc('access_undo', { p_log: Number(id) });
    if (error) throw error;
    toast('Acesso desfeito.'); AC.data = null; acLoad();
  } catch (e) { toast(`Não foi possível desfazer: ${e.message || e}`, true); }
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act^="ac-"]');
  if (!el) return;
  const act = el.dataset.act;
  if (act === 'ac-open') return acOpen();
  if (act === 'ac-tab') { AC.tab = el.dataset.tab; return acPaint(); }
  if (act === 'ac-send') return acSend(el.dataset.key);
  if (act === 'ac-undo') return acUndo(el.dataset.id);
  if (act === 'ac-reload') { AC.error = ''; AC.data = null; acPaint(); return acLoad(); }
});
document.addEventListener('input', e => {
  if (e.target.id !== 'acQ') return;
  AC.q = e.target.value;
  const list = document.getElementById('acList');
  if (list) { const g = acGroups(); list.innerHTML = g.length ? g.map(acGroupCard).join('') : emptyState('Ninguém aqui', 'Tente outra busca.'); }
});
