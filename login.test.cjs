const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('js/login.js', 'utf8');

function harness(signInWithOAuth, user = null, route = 'unauthorized', reducedMotion = false) {
  const events = {};
  const timers = [];
  const redirects = [];
  const dispatched = [];
  const rootClasses = new Set();
  const root = { classList: {
    add(name) { rootClasses.add(name); },
    remove(name) { rootClasses.delete(name); }
  } };
  const label = { textContent: 'Entrar com Google' };
  const button = {
    disabled: false,
    attributes: {},
    classList: { values: new Set(), toggle(name, on) { on ? this.values.add(name) : this.values.delete(name); } },
    querySelector: () => label,
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(name, callback) { events[name] = callback; }
  };
  const message = { textContent: '', style: {} };
  const logout = { hidden: true, addEventListener() {} };
  const version = { textContent: '' };
  const elements = {
    card: { innerHTML: '' }, loginMessage: message, googleBtn: button, logoutBtn: logout, loginVersion: version,
    panelChoice: {}, athleteChoice: {}
  };
  const context = vm.createContext({
    document: { getElementById: id => elements[id], querySelector: () => root },
    financeDbClient: () => ({ auth: { signInWithOAuth } }),
    location: { href: 'http://localhost/login.html', replace(target) { redirects.push(target); } },
    window: { dispatchEvent(event) { dispatched.push(event.type); } },
    Event: class { constructor(type) { this.type = type; } },
    matchMedia: () => ({ matches: reducedMotion }),
    URL,
    APOLLO_VERSION: 'v2.5',
    APOLLO_AUTH: { user, googleRequired: false },
    APOLLO_SITE: { athlete: 'https://x/area-do-atleta/', panel: 'https://x/management_panel_v2/', athleteApp: false },
    apolloLoadAccess: async () => ({}),
    apolloRoute: () => route,
    apolloSignOut() {},
    setTimeout: callback => { timers.push(callback); return timers.length; },
    clearTimeout() {}
  });
  vm.runInContext(source, context);
  return { events, elements, button, label, message, logout, rootClasses, timers, redirects, dispatched };
}

test('Google sign-in blocks duplicate clicks and restores the button after failure', async () => {
  let resolveOAuth;
  let calls = 0;
  const pending = new Promise(resolve => { resolveOAuth = resolve; });
  const { events, button, label, message } = harness(() => { calls++; return pending; });
  const first = events.click();
  await events.click();
  assert.equal(calls, 1);
  assert.equal(button.disabled, true);
  assert.equal(label.textContent, 'Validando acesso...');
  assert.equal(button.attributes['aria-busy'], 'true');
  resolveOAuth({ error: new Error('OAuth unavailable') });
  await first;
  assert.equal(button.disabled, false);
  assert.equal(label.textContent, 'Entrar com Google');
  assert.match(message.textContent, /tente novamente/i);
});

test('unauthorized account receives a recovery step and a way to switch accounts', async () => {
  const { elements, logout, rootClasses, redirects, dispatched } = harness(async () => ({ error: null }), { email: 'athlete@example.test' });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(elements.card.innerHTML, /administra.+ativar seu perfil/i);
  assert.equal(logout.hidden, false);
  assert.equal(rootClasses.has('access-denied'), true);
  assert.deepEqual(redirects, []);
  assert.deepEqual(dispatched, ['login:layout'], 'só a troca de etapa; nada de saída');
  assert.equal(rootClasses.has('scene-panel'), true, 'painel único: o título recolhe');
});

test('authorized panel account triggers the star exit and navigates after its easing interval', async () => {
  const state = harness(async () => ({ error: null }), { email: 'coach@example.test' }, 'panel');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.rootClasses.has('access-granted'), true);
  assert.deepEqual(state.dispatched, ['huddle:access-granted']);
  assert.deepEqual(state.redirects, []);
  state.timers[0]();
  assert.deepEqual(state.redirects, ['index.html']);
});

test('authorized athlete account uses the athlete destination, while reduced motion navigates immediately', async () => {
  const state = harness(async () => ({ error: null }), { email: 'athlete@example.test' }, 'athlete', true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(state.redirects, ['https://x/area-do-atleta/']);
  assert.deepEqual(state.dispatched, []);
});

test('an account with both areas waits for the chosen destination before transitioning', async () => {
  const state = harness(async () => ({ error: null }), { email: 'dual@example.test' }, 'choice');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(state.redirects, []);
  assert.deepEqual(state.dispatched, ['login:layout']);
  assert.equal(state.rootClasses.has('scene-panel'), true, 'a escolha é um painel único, sem o título por trás');
  assert.match(state.elements.card.innerHTML, /Olá, Dual Pessoa|Olá!/);
  assert.doesNotMatch(state.elements.card.innerHTML, /dual@example\.test<\/h2>/, 'o e-mail não vira título');
  assert.ok(state.elements.card.innerHTML.indexOf('panelChoice') < state.elements.card.innerHTML.indexOf('athleteChoice'), 'no Huddle o painel vem primeiro');
  state.elements.athleteChoice.onclick();
  assert.deepEqual(state.dispatched, ['login:layout', 'huddle:access-granted']);
  state.timers[0]();
  assert.deepEqual(state.redirects, ['https://x/area-do-atleta/']);
});

test('a escolha cumprimenta pelo primeiro nome, com maiúscula, e nunca pelo nome inteiro em minúsculas', async () => {
  const state = harness(async () => ({ error: null }), { email: 'c@example.test', user_metadata: { full_name: 'cezar de costa' } }, 'choice');
  await new Promise(resolve => setImmediate(resolve));
  assert.match(state.elements.card.innerHTML, /<h2 class="ax-title">Olá, Cezar<\/h2>/);
  assert.match(state.elements.card.innerHTML, /Conectado como <b>c@example\.test<\/b>/, 'troca de conta no rodapé, como nas outras etapas');
});

test('login do app do atleta oferece o código por e-mail, sem a palavra família', () => {
  const html = fs.readFileSync('app-atleta/login.html', 'utf8');
  const code = fs.readFileSync('js/login.js', 'utf8');
  assert.match(html, /id="emailBtn"/);
  assert.match(code, /signInWithOtp\(\{ email, options: \{ shouldCreateUser: true \} \}\)/);
  assert.match(code, /verifyOtp\(\{ email, token: input\.value, type: 'email' \}\)/);
  assert.doesNotMatch(code.slice(code.indexOf('Código por e-mail'), code.indexOf("getElementById('logoutBtn').addEventListener")), /fam[ií]lia/i);
});
