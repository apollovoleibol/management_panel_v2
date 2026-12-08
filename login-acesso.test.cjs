// Primeiro acesso com CPF no login (084): link do WhatsApp guardado, pedido do CPF e mensagens sem "família"
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('js/login.js', 'utf8');
const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde';
const tick = () => new Promise(r => setImmediate(r));

function harness({ user = { email: 'paula@example.test' }, route = 'inactive', hash = '', saved = null, status = null, confirm = null, identify = null, routeAfter = 'athlete', site = 'atleta' } = {}) {
  const store = new Map(saved ? [['apollo_access_link', JSON.stringify(saved)]] : []);
  const rpcCalls = [], redirects = [], replaced = [];
  let loads = 0;
  const forms = {}, nodes = {};
  const el = id => nodes[id] || (nodes[id] = { id, hidden: true, textContent: '', value: '', disabled: false, style: {},
    classList: { set: new Set(), toggle(n, on) { on ? this.set.add(n) : this.set.delete(n); }, add(n) { this.set.add(n); }, remove(n) { this.set.delete(n); } },
    addEventListener(name, fn) { (forms[id] ||= {})[name] = fn; }, focus() {}, querySelector: () => ({ textContent: '' }), setAttribute() {},
    insertAdjacentHTML(_, html) { const m = /id="(\w+)"/.exec(html); if (m) el(m[1]); } });
  const card = el('card');
  Object.defineProperty(card, 'innerHTML', { set(html) { this._html = html; for (const m of html.matchAll(/id="(\w+)"/g)) delete nodes[m[1]], el(m[1]); }, get() { return this._html || ''; } });
  const root = { classList: { set: new Set(), add(n) { this.set.add(n); }, remove(n) { this.set.delete(n); } } };
  const client = {
    auth: { signInWithOAuth: async () => ({ error: null }) },
    rpc: async (name, args) => {
      rpcCalls.push(JSON.parse(JSON.stringify([name, args])));
      if (name === 'access_status') return typeof status === 'function' ? status(args) : { data: status, error: status ? null : { message: 'x' } };
      if (name === 'access_confirm') return { data: confirm(args), error: null };
      if (name === 'access_identify') return { data: identify(args), error: null };
      return { data: null, error: null };
    }
  };
  const context = vm.createContext({
    document: { getElementById: el, querySelector: s => s === '.login' ? root : s === '.access-more' ? el('more') : null },
    financeDbClient: () => client,
    location: { href: 'http://localhost/login.html' + hash, hash, pathname: '/login.html', search: '', replace(t) { redirects.push(t); } },
    history: { replaceState(_, __, url) { replaced.push(url); context.location.hash = ''; } },
    localStorage: { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) },
    window: { dispatchEvent() {} }, Event: class { constructor(t) { this.type = t; } },
    matchMedia: () => ({ matches: true }), URL, APOLLO_VERSION: 'v', JSON, Date, setTimeout: fn => { fn(); return 1; }, clearTimeout() {},
    APOLLO_AUTH: { user, googleRequired: false },
    APOLLO_SITE: { athlete: 'https://x/area-do-atleta/', panel: 'https://x/management_panel_v2/', athleteApp: site !== 'huddle' },
    apolloLoadAccess: async () => { loads++; return {}; },
    apolloRoute: () => loads > 1 ? routeAfter : route,
    apolloSignOut() {}
  });
  vm.runInContext(source, context);
  return { context, store, rpcCalls, redirects, replaced, nodes, card, root, forms, submit: async () => { await forms.accessForm.submit({ preventDefault() {} }); await tick(); },
    submitId: async () => { await forms.identifyForm.submit({ preventDefault() {} }); await tick(); } };
}

test('link do WhatsApp: guardado no aparelho e tirado da barra só ao entrar com Google', async () => {
  const h = harness({ user: null, hash: '#acesso=' + TOKEN });
  await tick();
  assert.equal(JSON.parse(h.store.get('apollo_access_link')).t, TOKEN);
  assert.deepEqual(h.replaced, [], 'até o clique, "Abrir no navegador" ainda leva o link');
  assert.match(h.nodes.loginMessage.textContent, /Primeiro acesso: entre com a conta Google/);
  assert.match(h.nodes.loginMessage.textContent, /abra o link no Chrome ou no Safari/);
  await h.forms.googleBtn.click();
  assert.deepEqual(h.replaced, ['/login.html']);
});

test('na volta do Google, o link guardado vai para o servidor e o CPF é pedido sem mostrar nomes', async () => {
  const h = harness({ saved: { t: TOKEN, at: Date.now() }, status: { link: 'ok', can_confirm: true, locked: false, linked: 0 },
    confirm: () => ({ ok: true, linked: 2, names: ['BIA', 'CAIO LIMA'], pending: 0 }) });
  await tick();
  assert.deepEqual(h.rpcCalls[0], ['access_status', { p_link: TOKEN }]);
  assert.match(h.card.innerHTML, /Confirme seu CPF/);
  assert.match(h.card.innerHTML, /<dt>Atleta com 18 anos ou mais<\/dt><dd>CPF do atleta<\/dd>.*<dt>Atleta menor de idade<\/dt><dd>CPF do responsável<\/dd>/);
  assert.match(h.card.innerHTML, /Conectado como <b>paula@example\.test<\/b>/, 'mostra a conta Google em uso');
  assert.match(h.card.innerHTML, /id="accessGo" type="submit" disabled/, 'Confirmar só com os 11 números');
  assert.doesNotMatch(h.card.innerHTML, /accessSkip/, 'sem acesso ainda: não há "Agora não"');
  h.nodes.accessCpf.value = '529.982';
  await h.submit();
  assert.match(h.nodes.accessMsg.textContent, /11 números/);
  assert.equal(h.rpcCalls.length, 1, 'CPF incompleto nem vai ao servidor');
  h.nodes.accessCpf.value = '529.982.247-25';
  await h.submit();
  assert.deepEqual(h.rpcCalls[1], ['access_confirm', { p_cpf: '52998224725', p_link: TOKEN }]);
  assert.match(h.nodes.accessMsg.textContent, /^Acesso liberado: Bia e Caio Lima\.$/);
  assert.equal(h.store.has('apollo_access_link'), false, 'link termina no aparelho');
  assert.deepEqual(h.redirects, ['index.html']);
});

test('CPF que não confere: mensagem do servidor, botão de volta e link mantido', async () => {
  const h = harness({ saved: { t: TOKEN, at: Date.now() }, status: { link: 'ok', can_confirm: true, locked: false, linked: 0 },
    confirm: () => ({ ok: false, error: 'O CPF não confere com o cadastro. Confira e tente de novo.' }) });
  await tick();
  h.nodes.accessCpf.value = '11111111111';
  await h.submit();
  assert.equal(h.nodes.accessMsg.textContent, 'O CPF não confere com o cadastro. Confira e tente de novo.');
  assert.equal(h.nodes.accessMsg.classList.set.has('is-error'), true);
  assert.equal(h.nodes.accessGo.disabled, false);
  assert.equal(h.store.has('apollo_access_link'), true);
});

test('quem já tem acesso e abre um link novo confirma o CPF, podendo deixar para depois', async () => {
  const h = harness({ route: 'athlete', saved: { t: TOKEN, at: Date.now() }, status: { link: 'ok', can_confirm: true, locked: false, linked: 1 } });
  await tick();
  assert.match(h.card.innerHTML, /accessSkip/);
  h.nodes.accessSkip.onclick();
  assert.deepEqual(h.redirects, ['index.html']);
});

test('e-mail do cadastro sem link: pede o CPF; com acesso e sem link, nem consulta', async () => {
  const h = harness({ status: { link: null, can_confirm: true, locked: false, linked: 0 } });
  await tick();
  assert.deepEqual(h.rpcCalls[0], ['access_status', { p_link: null }]);
  assert.match(h.card.innerHTML, /Confirme seu CPF/);
  const ok = harness({ route: 'athlete', status: { link: null, can_confirm: true, locked: false, linked: 1 } });
  await tick();
  assert.deepEqual(ok.rpcCalls, []); assert.deepEqual(ok.redirects, ['index.html']);
});

test('link usado, expirado ou fora do ar: explica, apaga do aparelho e oferece outra conta', async () => {
  for (const [state, re] of [['usado', /já foi usado por outra conta Google/], ['expirado', /expirou\. Peça um link novo/], ['invalido', /não vale mais/]]) {
    const h = harness({ saved: { t: TOKEN, at: Date.now() }, status: { link: state, can_confirm: false, locked: false, linked: 0 } });
    await tick();
    assert.match(h.card.innerHTML, re, state);
    assert.equal(h.nodes.logoutBtn.hidden, false);
    assert.equal(h.store.has('apollo_access_link'), false, state);
  }
  // Com acesso, o link encerrado só some e a pessoa segue
  const h = harness({ route: 'athlete', saved: { t: TOKEN, at: Date.now() }, status: { link: 'concluido', can_confirm: false, locked: false, linked: 2 } });
  await tick();
  assert.equal(h.store.has('apollo_access_link'), false); assert.deepEqual(h.redirects, ['index.html']);
});

test('sem nada para confirmar: CPF + data de nascimento (rematrícula confirmada) e orientação, sem "família"', async () => {
  const h = harness({ status: { link: null, can_confirm: false, locked: false, linked: 0 },
    identify: a => a.p_birth === '2014-05-10' ? { ok: true, linked: 1, names: ['KAIO'] } : { ok: false, error: 'Não encontramos rematrícula confirmada com esse CPF e essa data de nascimento.' } });
  await tick();
  assert.match(h.card.innerHTML, /Primeiro acesso/);
  assert.match(h.card.innerHTML, /rematrícula 2027 confirmada/);
  assert.match(h.card.innerHTML, /<dt>Atleta menor de idade<\/dt><dd>CPF do responsável e data de nascimento do atleta<\/dd>/);
  assert.match(h.card.innerHTML, /<dt>Ainda não rematriculou\?<\/dt><dd>Peça à secretaria da Apollo o link de acesso pelo WhatsApp/);
  assert.match(h.card.innerHTML, /<dt>Equipe Apollo<\/dt><dd>Peça à administração para ativar seu perfil/);
  assert.match(h.card.innerHTML, /id="identifyGo" type="submit" disabled/);
  // Data inválida nem vai ao servidor
  h.nodes.identifyCpf.value = '390.533.447-05'; h.nodes.identifyBirth.value = '31/02/2014';
  await h.submitId();
  assert.match(h.nodes.identifyMsg.textContent, /dd\/mm\/aaaa/);
  assert.equal(h.rpcCalls.filter(c => c[0] === 'access_identify').length, 0);
  h.nodes.identifyBirth.value = '11/05/2014';
  await h.submitId();
  assert.deepEqual(h.rpcCalls.at(-1), ['access_identify', { p_cpf: '39053344705', p_birth: '2014-05-11' }]);
  assert.match(h.nodes.identifyMsg.textContent, /Não encontramos/);
  h.nodes.identifyCpf.value = '390.533.447-05'; h.nodes.identifyBirth.value = '10/05/2014';
  await h.submitId();
  assert.match(h.nodes.identifyMsg.textContent, /^Acesso liberado: Kaio\. Tem outro atleta\?/);
  assert.equal(h.nodes.identifyCpf.value, '', 'campos limpos para um irmão');
  await h.nodes.identifyNext.onclick(); await tick();
  assert.deepEqual(h.redirects, ['index.html']);
  assert.doesNotMatch(source, /fam[ií]lia/i);
});

test('link encerrado: oferece entrar com CPF e data de nascimento', async () => {
  const h = harness({ saved: { t: TOKEN, at: Date.now() }, status: { link: 'expirado', can_confirm: false, locked: false, linked: 0 } });
  await tick();
  assert.match(h.card.innerHTML, /expirou/);
  assert.match(h.card.innerHTML, /id="accessIdentifyBtn"/);
  h.nodes.accessIdentifyBtn.onclick();
  assert.match(h.card.innerHTML, /id="identifyForm"/);
  const lk = harness({ status: { link: null, can_confirm: true, locked: true, linked: 0 } });
  await tick();
  assert.doesNotMatch(lk.card.innerHTML, /accessIdentifyBtn/, 'travado não oferece outro caminho');
});

test('muitas tentativas: trava com aviso; sem a migração, o login segue como antes', async () => {
  const h = harness({ status: { link: null, can_confirm: true, locked: true, linked: 0 } });
  await tick();
  assert.match(h.card.innerHTML, /Muitas tentativas/);
  const old = harness({ route: 'athlete', saved: { t: TOKEN, at: Date.now() }, status: null });
  await tick();
  assert.deepEqual(old.redirects, ['index.html']);
});

test('link guardado há mais de 8 dias é descartado', async () => {
  const h = harness({ route: 'athlete', saved: { t: TOKEN, at: Date.now() - 9 * 864e5 } });
  await tick();
  assert.equal(h.store.has('apollo_access_link'), false);
  assert.deepEqual(h.rpcCalls, []);
});

test('irmão com outro CPF: libera o primeiro e deixa confirmar o outro ou continuar', async () => {
  const h = harness({ saved: { t: TOKEN, at: Date.now() }, status: { link: 'ok', can_confirm: true, locked: false, linked: 0 },
    confirm: () => ({ ok: true, linked: 1, names: ['BIA'], pending: 1 }) });
  await tick();
  h.nodes.accessCpf.value = '52998224725';
  await h.submit();
  assert.match(h.nodes.accessMsg.textContent, /Acesso liberado: Bia\. Se houver outro atleta com outro CPF/);
  assert.equal(h.store.has('apollo_access_link'), true);
  assert.equal(h.nodes.accessCpf.value, '');
  await h.nodes.accessNext.onclick(); await tick();
  assert.deepEqual(h.redirects, ['index.html']);
});

test('link do WhatsApp aberto no login do Huddle segue para o login do app do atleta, com o link', async () => {
  const h = harness({ user: null, hash: '#acesso=' + TOKEN, site: 'huddle' });
  await tick();
  assert.equal(h.redirects[0], 'https://x/area-do-atleta/login.html#acesso=' + TOKEN);
});

test('no app do atleta, quem é da equipe vai para o Huddle no outro endereço', async () => {
  const h = harness({ route: 'panel' });
  await tick();
  assert.deepEqual(h.redirects, ['https://x/management_panel_v2/index.html']);
});
