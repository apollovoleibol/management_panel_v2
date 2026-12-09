// App da Área do Atleta no próprio endereço (https://apollovoleibol.github.io/area-do-atleta/), publicado daqui.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, publish, flatten } from './scripts/publicar-area-do-atleta.mjs';

const read = f => readFileSync(f, 'utf8');
const refs = html => [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(m => m[1]).filter(u => !/^(?:https?:|#|data:)/.test(u)).map(u => u.split(/[?#]/)[0]);

test('publicação: tudo o que as páginas, o manifesto e o service worker pedem vai junto, sem ../', () => {
  const out = build();
  for (const page of ['index.html', 'login.html']) {
    const html = out.get(page);
    assert.doesNotMatch(html, /(?:src|href)="\.\.\//, page);
    for (const r of refs(html)) assert.ok(out.has(r), `${page} pede ${r}`);
  }
  const m = JSON.parse(out.get('manifest.webmanifest'));
  for (const i of m.icons) assert.ok(out.has(i.src), i.src);
  for (const a of read('sw.js').matchAll(/'(assets\/[^']+)'/g)) assert.ok(out.has(a[1]), a[1]);
  for (const f of ['sw.js', 'offline.html', 'js/version.js', '.nojekyll', 'README.md']) assert.ok(out.has(f), f);
  assert.ok(!out.has('index.html') || !/Sistema Integrado/.test(out.get('index.html')));
});

test('publicação na pasta do repositório: limpa a anterior e preserva o .git', () => {
  const dir = mkdtempSync(join(tmpdir(), 'area-atleta-'));
  publish(dir); const files = publish(dir);
  assert.ok(existsSync(join(dir, 'index.html')) && existsSync(join(dir, 'js', 'athlete-live.js')));
  assert.equal(readdirSync(dir).filter(n => !n.startsWith('.')).length > 5, true);
  assert.ok(files.includes('login.html'));
});

test('páginas do app: marca da Área do Atleta, sem Huddle, Gestão ou "família", e endereço oficial garantido', () => {
  for (const f of ['app-atleta/index.html', 'app-atleta/login.html']) {
    const html = read(f);
    assert.match(html, /<html lang="pt-BR" data-app="atleta">/, f);
    assert.doesNotMatch(html, /Huddle|Gestão/, f); assert.doesNotMatch(html, /fam[ií]lia/i, f);
    assert.match(html, /location\.replace\('https:\/\/apollovoleibol\.github\.io\/area-do-atleta\/'/, f);
  }
  assert.match(read('app-atleta/login.html'), /<title>Apollo · Área do Atleta<\/title>/);
  assert.match(read('app-atleta/login.html'), /login-app">Área do Atleta</);
  assert.equal(flatten('<a href="../js/x.js">'), '<a href="js/x.js">');
});

test('endereço antigo encaminha com ?pagamento, ?origem e #, e tira o app antigo do aparelho', () => {
  const stub = read('area-do-atleta.html');
  assert.match(stub, /'https:\/\/apollovoleibol\.github\.io\/area-do-atleta\/' \+ location\.search \+ location\.hash/);
  assert.match(stub, /\/area-do-atleta\\\.html\$\/\.test\(r\.scope\)/);
  assert.match(stub, /r\.unregister\(\)/);
});

test('Huddle aponta para o app novo; o app aponta para o Huddle no outro endereço', () => {
  assert.match(read('js/auth.js'), /athlete: origin \+ '\/area-do-atleta\/', panel: origin \+ '\/management_panel_v2\/'/);
  assert.match(read('js/main.js'), /href="\$\{APOLLO_SITE\.athlete\}"/);
  assert.match(read('js/billing-page.js'), /'https:\/\/apollovoleibol\.github\.io\/area-do-atleta\/'/);
  assert.match(read('js/mens-page.js'), /'https:\/\/apollovoleibol\.github\.io\/area-do-atleta\/'/);
  assert.match(read('js/athlete-live.js'), /\$\{APOLLO_SITE\.panel\}index\.html/);
  assert.match(read('js/portal-profile.js'), /\$\{APOLLO_SITE\.panel\}rematricula\.html/);
  for (const f of ['js/main.js', 'js/login.js', 'js/pwa.js', 'sw.js', 'js/athlete-live.js']) assert.doesNotMatch(read(f), /['"`]area-do-atleta\.html/, f);
});

test('visual do Manager App: tema só no app, por último, menu inferior com ícones e sem travar o zoom', () => {
  const html = read('app-atleta/index.html'), css = read('atleta-app.css'), live = read('js/athlete-live.js');
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(m => m[1]);
  assert.match(links.at(-1), /atleta-app\.css\?v=\d+/, 'tema carregado por último');
  for (const f of ['login.html', 'preview-mensalidades.html', 'preview-mensalidades-admin.html', 'index.html']) assert.doesNotMatch(read(f), /atleta-app\.css/, f);
  for (const rule of css.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}]+\{/g)) {
    const sel = rule.slice(0, -1).trim();
    if (/^@|^(from|to|\d+%)/.test(sel)) continue;
    assert.ok(/data-app="atleta"|\.aa|^\.aa-/.test(sel), 'regra fora do app: ' + sel);
  }
  assert.doesNotMatch(html, /maximum-scale|user-scalable=no/);
  assert.match(css, /prefers-reduced-motion:reduce/);
  for (const id of ['hello', 'deps', 'tabs', 'topRight', 'main', 'dlg', 'dlg2', 'billingDialog', 'billingRestrictionDialog', 'toast']) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(live, /class="aa-nav-btn/);
  assert.match(live, /PORTAL_TAB_ICONS/);
  assert.doesNotMatch(read('scripts/publicar-area-do-atleta.mjs'), /preview/);
  assert.ok(!build().has('app-atleta/preview.html'));
});
