'use strict';
const loginCard = document.getElementById('card');
const loginMessage = document.getElementById('loginMessage');
const googleBtn = document.getElementById('googleBtn');
const googleLabel = googleBtn.querySelector('.google-label');
const loginClient = financeDbClient();
const loginRedirect = new URL('login.html', location.href).href;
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
  document.getElementById('panelChoice').onclick = () => navigateWithTransition('index.html');
  document.getElementById('athleteChoice').onclick = () => navigateWithTransition('area-do-atleta.html');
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
const ACCESS_DENIED = {
  usado: 'Este link de acesso já foi usado por outra conta Google. Entre com a conta usada no primeiro acesso ou peça um link novo à secretaria da Apollo.',
  expirado: 'Este link de acesso expirou. Peça um link novo à secretaria da Apollo pelo WhatsApp.',
  invalido: 'Este link de acesso não vale mais. Peça um link novo à secretaria da Apollo pelo WhatsApp.'
};
const ACCESS_NONE = 'Esta conta Google ainda não tem acesso. Atleta ou responsável: peça à secretaria da Apollo o link de acesso pelo WhatsApp e abra o link neste aparelho. Equipe: peça à administração para ativar seu perfil.';
function loginDenied(message) {
  loginRoot.classList.add('access-denied');
  loginRoot.classList.add('access-step');
  loginStatus(message, true);
  document.getElementById('logoutBtn').hidden = false;
}
function loginGo(route) {
  switch (route) {
    case 'panel': navigateWithTransition('index.html'); break;
    case 'athlete': navigateWithTransition('area-do-atleta.html'); break;
    case 'choice': loginChoice(); break;
    default: loginDenied(ACCESS_NONE);
  }
}
// Pede o CPF. Nada do cadastro aparece antes de o CPF conferir.
function accessForm(route) {
  loginRoot.classList.add('access-step');
  loginCard.innerHTML = `<div class="eyebrow">Primeiro acesso</div><h2>Confirme o CPF</h2>
    <p class="access-help"><b>Atleta maior de idade:</b> o seu CPF.<br><b>Atleta menor de idade:</b> o CPF do responsável no cadastro da Apollo.</p>
    <form class="access-form" id="accessForm" novalidate>
      <input id="accessCpf" inputmode="numeric" autocomplete="off" placeholder="000.000.000-00" maxlength="14" aria-label="CPF">
      <button class="btn primary" id="accessGo" type="submit">Confirmar</button>
    </form>
    <p class="access-msg" id="accessMsg" role="status" aria-live="polite"></p>
    <div class="access-more">${route !== 'inactive' ? '<button class="btn ghost sm" id="accessSkip" type="button">Agora não</button>' : ''}
    <button class="btn ghost sm" id="accessOut" type="button">Usar outra conta Google</button></div>`;
  const input = document.getElementById('accessCpf'), go = document.getElementById('accessGo'), msg = document.getElementById('accessMsg');
  const say = (text, error) => { msg.textContent = text; msg.classList.toggle('is-error', !!error); };
  input.addEventListener('input', () => { input.value = accessCpfMask(input.value); });
  document.getElementById('accessOut').onclick = apolloSignOut;
  const skip = document.getElementById('accessSkip');
  if (skip) skip.onclick = () => loginGo(route);
  document.getElementById('accessForm').addEventListener('submit', async event => {
    event.preventDefault();
    const cpf = input.value.replace(/\D/g, '');
    if (cpf.length !== 11) { say('Digite os 11 números do CPF.', true); input.focus(); return; }
    go.disabled = true; say('Conferindo…');
    let data = null;
    try {
      const res = await loginClient.rpc('access_confirm', { p_cpf: cpf, p_link: accessLink });
      if (res.error) throw res.error;
      data = res.data;
    } catch { go.disabled = false; say('Não foi possível conferir agora. Confira a conexão e tente de novo.', true); return; }
    if (!data?.ok) { go.disabled = false; say(data?.error || 'O CPF não confere com o cadastro.', true); return; }
    const freed = 'Acesso liberado: ' + accessList(data.names) + '.';
    if (data.pending > 0) {
      // Outro atleta ligado a esta conta tem outro CPF no cadastro: pode confirmar agora ou depois
      go.disabled = false; input.value = '';
      say(freed + ' Se houver outro atleta com outro CPF no cadastro, confirme também.');
      const more = document.querySelector('.access-more');
      if (more && !document.getElementById('accessNext')) more.insertAdjacentHTML('afterbegin', '<button class="btn primary sm" id="accessNext" type="button">Continuar</button>');
      document.getElementById('accessNext').onclick = () => loginAfterAccess();
      return;
    }
    accessLinkClear();
    say(freed);
    setTimeout(loginAfterAccess, 900);
  });
  // No celular o teclado só abre quando a pessoa toca no campo (não cobre o texto de ajuda)
  if (!matchMedia('(pointer: coarse)').matches) input.focus();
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
          if (route === 'inactive') return loginDenied('Muitas tentativas sem sucesso. Aguarde 30 minutos e tente de novo, ou fale com a secretaria da Apollo.');
        } else return accessForm(route);
      }
      if (route === 'inactive') return loginDenied(ACCESS_DENIED[linkState] || ACCESS_NONE);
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
