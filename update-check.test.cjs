// Aviso de versão nova (Huddle e App Atleta Apollo)
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs');
globalThis.window = undefined; new Function(fs.readFileSync('js/update-check.js', 'utf8'))();
const { parseVersion, decide, FRESH_MS } = globalThis.ApolloUpdate;
test('lê a versão do version.js', () => {
  assert.equal(parseVersion("const APOLLO_VERSION = 'v2.40.0';"), 'v2.40.0');
  assert.equal(parseVersion('<html>erro'), null);
});
test('quando atualizar sozinho, quando só avisar', () => {
  const base = { current: 'v1', latest: 'v2', sinceVisibleMs: 1000, dirty: false, alreadyTried: false };
  assert.equal(decide(base), 'now', 'acabou de chegar, nada digitado');
  assert.equal(decide({ ...base, sinceVisibleMs: FRESH_MS + 1 }), 'banner', 'já está usando: só avisa');
  assert.equal(decide({ ...base, dirty: true }), 'banner', 'com algo digitado nunca recarrega sozinho');
  assert.equal(decide({ ...base, alreadyTried: true }), 'banner', 'uma tentativa por versão (sem laço)');
  assert.equal(decide({ ...base, latest: 'v1' }), 'none');
  assert.equal(decide({ ...base, latest: null }), 'none', 'servidor não respondeu direito');
  assert.equal(decide({ ...base, current: null }), 'none');
});
test('páginas carregam a versão e a checagem; o service worker não guarda o version.js', () => {
  for (const [f, pre] of [['index.html', 'js/'], ['login.html', 'js/'], ['app-atleta/index.html', '../js/'], ['app-atleta/login.html', '../js/']]) {
    const h = fs.readFileSync(f, 'utf8');
    assert.ok(h.indexOf(pre + 'version.js') > -1 && h.indexOf(pre + 'version.js') < h.indexOf(pre + 'update-check.js'), f);
  }
  assert.match(fs.readFileSync('sw.js', 'utf8'), /endsWith\('\/version\.js'\)/);
  assert.match(fs.readFileSync('js/version.js', 'utf8'), /v2\.43\.0/);
});
