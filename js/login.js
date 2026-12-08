'use strict';
const loginCard = document.getElementById('card');
const loginMessage = document.getElementById('loginMessage');
const googleBtn = document.getElementById('googleBtn');
const googleLabel = googleBtn.querySelector('.google-label');
const loginClient = financeDbClient();
const loginRedirect = new URL('login.html', location.href).href;
// Onde cada área mora: no app do atleta, o painel é o Huddle (outro endereço); no Huddle, o atleta vai para o app.
const LOGIN_TO = APOLLO_SITE.athleteApp ? { panel: APOLLO_SITE.panel + 'index.html', athlete: 'index.html' }
  : { panel: 'index.html', athlete: APOLLO_SITE.athlete };
// Link de acesso do WhatsApp aberto no login do Huddle (links antigos): segue para o login do app, com o link
if (!APOLLO_SITE.athleteApp && /(?:^#|&)acesso=/.test(location.hash || '')) location.replace(APOLLO_SITE.athlete + 'login.html' + location.hash);
const loginRoot = document.querySelector('.login');
let loginPending = false;
let navigating = false;
document.getElementById('loginVersion').textContent = APOLLO_VERSION;

function loginStatus(message, isError = false) {
  loginMessage.textContent = message;
  loginMessage.style.color = isError ? '#ff9b94' : '';
}
function navigateWithTransition(target) {
  if (navigating) return;
  navigating = true;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    location.replace(target);
    return;
  }
  loginRoot.classList.remove('access-denied');
  loginRoot.classList.add('access-granted');
  window.dispatchEvent(new Event('huddle:access-granted'));
  setTimeout(() => location.replace(target), 950);
}
function loginChoice() {
  const name = APOLLO_AUTH.user?.user_metadata?.full_name || APOLLO_AUTH.user?.email || 'você';
  loginCard.innerHTML = `<div class="eyebrow">Escolha sua área</div><h2>Olá, ${name.replace(/[&<>"']/g, '')}</h2>
    <div class="choice"><button id="panelChoice">Painel de Gestão</button><button id="athleteChoice">Área do atleta</button></div>
    <button class="btn ghost mt" id="logoutChoice">Sair</button>`;
  document.getElementById('panelChoice').onclick = () => navigateWithTransition(LOGIN_TO.panel);
  document.getElementById('athleteChoice').onclick = () => navigateWithTransition(LOGIN_TO.athlete);
  document.getElementById('logoutChoice').onclick = apolloSignOut;
}
// ─── Primeiro acesso de atleta ou responsável (migração 084) ───
// Link pessoal enviado pela secretaria no WhatsApp: login.html#acesso=TOKEN. Fica guardado neste aparelho
// (o Google volta para login.html sem o #) e sai quando o link termina. O CPF confirma o cadastro antes de liberar.
const ACCESS_KEY = 'apollo_access_link', ACCESS_KEEP_MS = 8 * 864e5;
const accessStore = () => { try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; } };
function accessLinkClear() { accessLink = null; try { accessStore()?.removeItem(ACCESS_KEY); } catch { /* sem armazenamento */ } }
function accessLinkRead() {
  const store = accessStore();
  const found = /(?:^#|&)acesso=([A-Za-z0-9_-]{20,})/.exec(location.hash || '');
  if (found) try { store?.setItem(ACCESS_KEY, JSON.stringify({ t: found[1], at: Date.now() })); } catch { return found[1]; }
  try {
    const saved = JSON.parse(store?.getItem(ACCESS_KEY) || 'null');
    if (saved?.t && Date.now() - saved.at < ACCESS_KEEP_MS) return saved.t;
    if (saved) store.removeItem(ACCESS_KEY);
  } catch { /* valor estragado: ignora */ }
  return found ? found[1] : null;
}
// O # sai da barra de endereço antes do Google e depois de entrar (até lá, "Abrir no navegador" ainda leva o link)
function accessHashClear() {
  if (!/acesso=/.test(location.hash || '')) return;
  try { history.replaceState(null, '', location.pathname + location.search); } catch { /* navegador antigo */ }
}
let accessLink = accessLinkRead();

const accessEsc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const accessName = s => String(s || '').toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase());
const accessList = names => { const n = (names || []).map(accessName); return n.length > 1 ? n.slice(0, -1).join(', ') + ' e ' + n[n.length - 1] : (n[0] || ''); };
const accessCpfMask = v => { const d = String(v || '').replace(/\D/g, '').slice(0, 11);
  return d.replace(/^(\d{3})(\d)/, '$1.$2').replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d{1,2})$/, '.$1-$2'); };

async function accessStatus() {
  try {
    const { data, error } = await loginClient.rpc('access_status', { p_link: accessLink });
    return error ? null : data;
  } catch { return null; }
}
// Telas do primeiro acesso: um painel só, com ícone, título, explicação curta e a conta Google em uso
const AX_ICON = {
  shield: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3z"/><path d="M9 12l2 2 4-4"/></svg>',
  info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>',
  clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>'
};
const axAccount = () => `<p class="ax-account">Conectado como <b>${accessEsc(APOLLO_AUTH.user?.email || 'conta Google')}</b><button class="ax-link" id="logoutBtn" type="button">Trocar conta</button></p>`;
function axShell(icon, title, body) {
  loginRoot.classList.add('access-step');
  loginCard.innerHTML = `<div class="ax"><div class="ax-icon">${AX_ICON[icon]}</div><h2 class="ax-title">${title}</h2>${body}${axAccount()}</div>`;
  const out = document.getElementById('logoutBtn');
  if (out) { out.hidden = false; out.onclick = apolloSignOut; }
}
const axRows = rows => `<dl class="ax-rows">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
const ACCESS_DENIED = {
  usado: ['Link já usado', 'Este link de acesso já foi usado por outra conta Google. Entre com a conta usada no primeiro acesso ou peça um link novo à secretaria da Apollo.'],
  expirado: ['Link expirado', 'Este link de acesso expirou. Peça um link novo à secretaria da Apollo pelo WhatsApp.'],
  invalido: ['Link fora do ar', 'Este link de acesso não vale mais. Peça um link novo à secretaria da Apollo pelo WhatsApp.'],
  locked: ['Muitas tentativas', 'Muitas tentativas sem sucesso. Aguarde 30 minutos e tente de novo, ou fale com a secretaria da Apollo.']
};
const ACCESS_NONE = axRows([['Atleta ou responsável', 'Peça à secretaria da Apollo o link de acesso pelo WhatsApp e abra o link neste aparelho.'],
  ['Equipe Apollo', 'Peça à administração para ativar seu perfil.']]);
function loginDenied(kind) {
  loginRoot.classList.add('access-denied');
  const known = ACCESS_DENIED[kind];
  // Link encerrado: quem já tem a rematrícula 2027 confirmada ainda entra com CPF e data de nascimento (094)
  const alt = known && kind !== 'locked' ? '<button class="ax-btn ghost" id="accessIdentifyBtn" type="button">Rematrícula 2027 confirmada? Entre com CPF e data de nascimento</button>' : '';
  axShell(kind === 'locked' || kind === 'expirado' ? 'clock' : 'info', known ? known[0] : 'Esta conta ainda não tem acesso',
    `<div class="ax-text" id="loginMessage" role="status">${known ? `<p>${known[1]}</p>` : ACCESS_NONE}</div>${alt}`);
  const btn = document.getElementById('accessIdentifyBtn');
  if (btn) btn.onclick = () => accessIdentify();
}
function loginGo(route) {
  switch (route) {
    case 'panel': navigateWithTransition(LOGIN_TO.panel); break;
    case 'athlete': navigateWithTransition(LOGIN_TO.athlete); break;
    case 'choice': loginChoice(); break;
    default: loginDenied();
  }
}
// Pede o CPF. Nada do cadastro aparece antes de o CPF conferir.
function accessForm(route) {
  axShell('shield', 'Confirme seu CPF', `<p class="ax-sub">É só no primeiro acesso, para garantir que é você.</p>
    ${axRows([['Atleta com 18 anos ou mais', 'CPF do atleta'], ['Atleta menor de idade', 'CPF do responsável']])}
    <form class="ax-form" id="accessForm" novalidate>
      <label class="ax-label" for="accessCpf">CPF</label>
      <input class="ax-input" id="accessCpf" inputmode="numeric" autocomplete="off" placeholder="000.000.000-00" maxlength="14">
      <p class="ax-msg" id="accessMsg" role="status" aria-live="polite"></p>
      <button class="ax-btn" id="accessGo" type="submit" disabled>Confirmar</button>
      <div class="ax-more" id="accessMore">${route !== 'inactive' ? '<button class="ax-btn ghost" id="accessSkip" type="button">Agora não</button>' : ''}</div>
    </form>`);
  const input = document.getElementById('accessCpf'), go = document.getElementById('accessGo'), msg = document.getElementById('accessMsg');
  const ready = () => input.value.replace(/\D/g, '').length === 11;
  const say = (text, tone) => { msg.textContent = text; msg.classList.toggle('is-error', tone === 'error'); msg.classList.toggle('is-ok', tone === 'ok'); };
  input.addEventListener('input', () => { input.value = accessCpfMask(input.value); go.disabled = !ready(); if (msg.classList.contains('is-error')) say(''); });
  const skip = document.getElementById('accessSkip');
  if (skip) skip.onclick = () => loginGo(route);
  document.getElementById('accessForm').addEventListener('submit', async event => {
    event.preventDefault();
    const cpf = input.value.replace(/\D/g, '');
    if (cpf.length !== 11) { say('Digite os 11 números do CPF.', 'error'); input.focus(); return; }
    go.disabled = true; go.textContent = 'Conferindo…'; say('');
    let data = null;
    try {
      const res = await loginClient.rpc('access_confirm', { p_cpf: cpf, p_link: accessLink });
      if (res.error) throw res.error;
      data = res.data;
    } catch { go.disabled = !ready(); go.textContent = 'Confirmar'; say('Não foi possível conferir agora. Confira a conexão e tente de novo.', 'error'); return; }
    go.textContent = 'Confirmar';
    if (!data?.ok) { go.disabled = !ready(); say(data?.error || 'O CPF não confere com o cadastro.', 'error'); return; }
    const freed = 'Acesso liberado: ' + accessList(data.names) + '.';
    if (data.pending > 0) {
      // Outro atleta ligado a esta conta tem outro CPF no cadastro: pode confirmar agora ou depois
      input.value = ''; go.disabled = true;
      say(freed + ' Se houver outro atleta com outro CPF no cadastro, confirme também.', 'ok');
      const more = document.getElementById('accessMore');
      if (more && !document.getElementById('accessNext')) more.insertAdjacentHTML('afterbegin', '<button class="ax-btn ghost" id="accessNext" type="button">Continuar para a Área do Atleta</button>');
      document.getElementById('accessNext').onclick = () => loginAfterAccess();
      return;
    }
    accessLinkClear();
    say(freed, 'ok');
    setTimeout(loginAfterAccess, 900);
  });
  // No celular o teclado só abre quando a pessoa toca no campo (não cobre a explicação)
  if (!matchMedia('(pointer: coarse)').matches) input.focus();
}
// Rematrícula 2027 confirmada, com uma conta Google qualquer: CPF + data de nascimento do atleta (094).
// Quem entra com o e-mail do cadastro nem passa por aqui: o login já liga sozinho. Nada do cadastro aparece antes de conferir.
const accessBirthMask = v => { const d = String(v || '').replace(/\D/g, '').slice(0, 8);
  return d.replace(/^(\d{2})(\d)/, '$1/$2').replace(/^(\d{2})\/(\d{2})(\d)/, '$1/$2/$3'); };
const accessBirthIso = v => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(v || '')); if (!m) return null;
  const iso = `${m[3]}-${m[2]}-${m[1]}`, d = new Date(iso + 'T12:00:00');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso && d <= new Date() && +m[3] >= 1900 ? iso : null; };
function accessIdentify() {
  loginRoot.classList.remove('access-denied');
  axShell('shield', 'Primeiro acesso', `<p class="ax-sub">Para quem já tem a rematrícula 2027 confirmada.</p>
    ${axRows([['Atleta com 18 anos ou mais', 'CPF e data de nascimento do atleta'], ['Atleta menor de idade', 'CPF do responsável e data de nascimento do atleta']])}
    <form class="ax-form" id="identifyForm" novalidate>
      <label class="ax-label" for="identifyCpf">CPF</label>
      <input class="ax-input" id="identifyCpf" inputmode="numeric" autocomplete="off" placeholder="000.000.000-00" maxlength="14">
      <label class="ax-label ax-gap" for="identifyBirth">Data de nascimento do atleta</label>
      <input class="ax-input" id="identifyBirth" inputmode="numeric" autocomplete="off" placeholder="dd/mm/aaaa" maxlength="10">
      <p class="ax-msg" id="identifyMsg" role="status" aria-live="polite"></p>
      <button class="ax-btn" id="identifyGo" type="submit" disabled>Entrar</button>
      <div class="ax-more" id="identifyMore"></div>
    </form>
    <div class="ax-text">${axRows([['Ainda não rematriculou?', 'Peça à secretaria da Apollo o link de acesso pelo WhatsApp.'], ['Equipe Apollo', 'Peça à administração para ativar seu perfil.']])}</div>`);
  const cpf = document.getElementById('identifyCpf'), birth = document.getElementById('identifyBirth');
  const go = document.getElementById('identifyGo'), msg = document.getElementById('identifyMsg');
  const ready = () => cpf.value.replace(/\D/g, '').length === 11 && birth.value.replace(/\D/g, '').length === 8;
  const say = (text, tone) => { msg.textContent = text; msg.classList.toggle('is-error', tone === 'error'); msg.classList.toggle('is-ok', tone === 'ok'); };
  cpf.addEventListener('input', () => { cpf.value = accessCpfMask(cpf.value); go.disabled = !ready(); if (msg.classList.contains('is-error')) say(''); });
  birth.addEventListener('input', () => { birth.value = accessBirthMask(birth.value); go.disabled = !ready(); if (msg.classList.contains('is-error')) say(''); });
  document.getElementById('identifyForm').addEventListener('submit', async event => {
    event.preventDefault();
    const d = cpf.value.replace(/\D/g, ''), iso = accessBirthIso(birth.value);
    if (d.length !== 11) { say('Digite os 11 números do CPF.', 'error'); cpf.focus(); return; }
    if (!iso) { say('Digite a data de nascimento no formato dd/mm/aaaa.', 'error'); birth.focus(); return; }
    go.disabled = true; go.textContent = 'Conferindo…'; say('');
    let data = null;
    try {
      const res = await loginClient.rpc('access_identify', { p_cpf: d, p_birth: iso });
      if (res.error) throw res.error;
      data = res.data;
    } catch { go.disabled = !ready(); go.textContent = 'Entrar'; say('Não foi possível conferir agora. Confira a conexão e tente de novo.', 'error'); return; }
    go.textContent = 'Entrar';
    if (!data?.ok) { go.disabled = !ready(); say(data?.error || 'Não encontramos rematrícula confirmada com esses dados.', 'error'); return; }
    // Irmão com outra data de nascimento: pode liberar agora ou seguir
    cpf.value = ''; birth.value = ''; go.disabled = true;
    say('Acesso liberado: ' + accessList(data.names) + '. Tem outro atleta? Digite os dados dele também.', 'ok');
    const more = document.getElementById('identifyMore');
    if (more && !document.getElementById('identifyNext')) more.insertAdjacentHTML('afterbegin', '<button class="ax-btn ghost" id="identifyNext" type="button">Continuar para a Área do Atleta</button>');
    document.getElementById('identifyNext').onclick = () => loginAfterAccess();
  });
  if (!matchMedia('(pointer: coarse)').matches) cpf.focus();
}
async function loginAfterAccess() {
  try { loginGo(apolloRoute(await apolloLoadAccess())); }
  catch { location.replace('login.html'); }
}

async function loginRoute() {
  const access = await apolloLoadAccess();
  if (!APOLLO_AUTH.user) {
    if (APOLLO_AUTH.googleRequired) loginStatus('Esta sessão não foi criada com Google. Entre com a conta Google cadastrada na Apollo.', true);
    else if (accessLink && !loginMessage.textContent)
      loginStatus('Primeiro acesso: entre com a conta Google que vai usar na Área do Atleta. Se o Google não abrir, abra o link no Chrome ou no Safari.');
    return;
  }
  accessHashClear();
  const route = apolloRoute(access);
  // Link guardado vem antes da rota, mesmo para quem já tem acesso (ex.: um irmão novo)
  if (accessLink || route === 'inactive') {
    const st = await accessStatus();
    if (st) {
      const linkState = accessLink ? st.link : null;
      if (!st.can_confirm || (linkState && linkState !== 'ok')) accessLinkClear();
      if (st.can_confirm && (route === 'inactive' || linkState === 'ok')) {
        if (st.locked) {
          if (route === 'inactive') return loginDenied('locked');
        } else return accessForm(route);
      }
      // Sem nada para confirmar: link encerrado explica; o resto entra com CPF e data de nascimento (rematrícula confirmada)
      if (route === 'inactive') return linkState && linkState !== 'ok' ? loginDenied(linkState) : accessIdentify();
    }
  }
  loginGo(route);
}

function setGooglePending(pending) {
  loginPending = pending;
  googleBtn.disabled = pending;
  googleBtn.classList.toggle('is-loading', pending);
  googleBtn.setAttribute('aria-busy', String(pending));
  googleLabel.textContent = pending ? 'Validando acesso...' : 'Entrar com Google';
}
googleBtn.addEventListener('click', async () => {
  if (loginPending) return;
  loginRoot.classList.remove('access-denied');
  setGooglePending(true);
  loginStatus('');
  accessHashClear();
  const timeout = setTimeout(() => {
    if (!loginPending) return;
    setGooglePending(false);
    loginStatus('O Google não abriu. Tente novamente.', true);
  }, 12000);
  try {
    const { error } = await loginClient.auth.signInWithOAuth({
      provider: 'google', options: { redirectTo: loginRedirect }
    });
    if (error) throw error;
  } catch (error) {
    clearTimeout(timeout);
    setGooglePending(false);
    loginStatus('Não foi possível abrir o Google. Confira sua conexão e tente novamente.', true);
  }
});
document.getElementById('logoutBtn').addEventListener('click', apolloSignOut);
if (new URL(location.href).searchParams.get('sessao') === 'expirada')
  loginStatus('Sua sessão terminou (por exemplo, ao sair no Manager App com a mesma conta). Entre novamente para continuar.', true);
loginRoute().catch(() => loginStatus('Não foi possível verificar seu acesso. Confira a conexão e recarregue a página.', true));
