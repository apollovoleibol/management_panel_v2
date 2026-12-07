const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs');
const read = f => fs.readFileSync(f, 'utf8');

test('manifesto: instalável, em português, com ícones existentes', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  assert.equal(m.display, 'standalone'); assert.equal(m.lang, 'pt-BR');
  assert.ok(m.icons.some(i => i.sizes === '192x192') && m.icons.some(i => i.sizes === '512x512'));
  for (const i of m.icons) assert.ok(fs.existsSync(i.src), i.src);
  assert.ok(fs.existsSync(m.start_url.split('?')[0].replace('./', '')));
});

test('service worker só toca no próprio domínio e não guarda API nem POST', () => {
  const sw = read('sw.js');
  assert.match(sw, /url\.origin !== self\.location\.origin\) return/);
  assert.match(sw, /request\.method !== 'GET'\) return/);
  const code = sw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /supabase|asaas|access_token|Authorization/i);
});

test('área do atleta e login declaram o app e a área não usa diálogos nativos', () => {
  for (const f of ['area-do-atleta.html', 'login.html']) assert.match(read(f), /rel="manifest" href="manifest\.webmanifest"/);
  assert.match(read('area-do-atleta.html'), /js\/pwa\.js/);
  const live = read('js/athlete-live.js');
  assert.doesNotMatch(live, /\b(?:alert|confirm|prompt)\(/);
  assert.doesNotMatch(live, /Tecnofit<\/h2>|relatório do Tecnofit/);
});

test('arquivos alterados trazem ?v= novo e o resumo da Início espera a primeira carga', () => {
  const html = read('area-do-atleta.html');
  assert.match(html, /portal-billing\.js\?v=24/); assert.match(html, /atleta\.css\?v=22/); assert.match(html, /athlete-live\.js\?v=2\.2\d\.\d/);
  assert.match(read('preview-mensalidades.html'), /portal-billing\.js\?v=24/);
  assert.match(read('js/portal-billing.js'), /ready: state\.loaded && !state\.loading/);
  assert.match(read('js/pwa.js'), /scope: '\.\/area-do-atleta\.html'/);
  assert.match(read('js/version.js'), /v2.25.0/); assert.match(read('CHANGELOG.md'), /## v2\.19\.0/); assert.match(read('CHANGELOG.md'), /## v2\.18\.0/);
});
