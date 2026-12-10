// Menu lateral (07/12/2026): com 12 itens, a lista passava por baixo da pessoa e dos botões Configurações/Sair
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync('styles.css', 'utf8');
const main = readFileSync('js/main.js', 'utf8').replace(/\r\n/g, '\n');
const html = readFileSync('index.html', 'utf8');
const rule = sel => { const m = css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\{([^}]*)\\}`)); assert.ok(m, sel); return m[1]; };

test('a lista do meio rola por dentro; marca e rodapé com a pessoa não encolhem', () => {
  const nav = rule('.nav');
  assert.match(nav, /flex:1;min-height:0/);
  assert.match(nav, /overflow-y:auto/);
  assert.match(nav, /margin:0 -14px;padding:2px 14px/, 'a marca do item ativo (left:-14px) continua visível');
  assert.match(rule('.side-user'), /flex-shrink:0/);
  assert.match(rule('.brand'), /flex-shrink:0/);
  assert.match(rule('.nav-label'), /flex-shrink:0/);
});

test('cabe em notebook: itens até 38px, 4,3% da altura da tela', () => {
  assert.match(rule('.nav button'), /height:clamp\(28px,4\.3vh,38px\)/);
});

test('borda esmaecida só onde há mais itens, e o item aberto fica à vista', () => {
  assert.match(css, /\.nav\.more-down\{[^}]*mask-image:linear-gradient\(#000 calc\(100% - 28px\),transparent\)/);
  assert.match(css, /\.nav\.more-up\{[^}]*mask-image:linear-gradient\(transparent,#000 28px\)/);
  assert.match(main, /nav\.classList\.toggle\('more-down', over && nav\.scrollTop \+ nav\.clientHeight < nav\.scrollHeight - 1\)/);
  assert.match(main, /nav\.querySelector\('button\.active'\)\?\.scrollIntoView\(\{ block: 'nearest' \}\)/);
  assert.match(main, /if \(nav\.dataset\.fade\) return;/, 'eventos de rolagem ligados uma vez só');
  assert.match(html, /styles\.css\?v=[23]\d/); assert.match(html, /js\/main\.js\?v=2\.[23]\d\.\d/);
});

test('marca: logo à esquerda, fio vertical e HUDDLE; ciclo abaixo, à esquerda, com o menu de ciclos ancorado nele', () => {
  assert.match(html, /<div class="brand-row"><img src="assets\/apollo-logo\.svg" alt="Apollo"><span class="brand-sep" aria-hidden="true"><\/span><span class="brand-name">HUDDLE<\/span><\/div>/);
  assert.ok(html.indexOf('id="seasonChip"') > html.indexOf('class="brand-row"'), 'ciclo na linha de baixo');
  assert.doesNotMatch(html, /PAINEL DE GESTÃO/);
  assert.match(html, /<title>Apollo · Huddle<\/title>/);
  assert.match(rule('.brand'), /align-items:flex-start/);
  assert.match(rule('.brand-sep'), /width:1px/);
  assert.match(rule('.brand-name'), /letter-spacing:3\.5px/);
  assert.doesNotMatch(css, /\.season-menu\{[^}]*translateX/, 'menu de ciclos alinhado à esquerda, sem centralizar');
});

// Menu compacto (10/12/2026): fechado só com os ícones; abre ao passar o mouse e fecha ao escolher um item ou tirar o mouse
const core = readFileSync('js/core.js', 'utf8');
const v29 = readFileSync('huddle-v29.css', 'utf8');

test('menu compacto só no computador com mouse; abre por cima da página e fecha ao escolher', () => {
  const block = css.slice(css.indexOf('@media (min-width:861px) and (hover:hover){'));
  assert.match(block, /^@media \(min-width:861px\) and \(hover:hover\)\{\n  \.sidebar\{width:70px;/);
  assert.match(block, /\.sidebar~\.main\{margin-left:70px\}/, 'a página não se mexe quando o menu abre');
  assert.match(block, /\.sidebar\.expanded\{width:244px;/);
  assert.match(block, /\.sidebar:not\(\.expanded\) \.brand-a\{display:block/);
  assert.match(css, /\n\.brand \.brand-a\{display:none\}/, 'aberto, volta a marca inteira (vence o .brand img)');
  assert.match(html, /<img class="brand-a" src="assets\/apollo-a\.svg" alt="" aria-hidden="true">/);
  assert.match(main, /<span class="nav-text">\$\{p\.label\}<\/span>/, 'o nome continua no botão para leitores de tela');
  assert.match(main, /sb\.classList\.remove\('open', 'expanded'\); sb\.classList\.add\('picked'\)/);
  assert.match(main, /mouseleave[\s\S]*sb\.classList\.remove\('picked'\)/);
  assert.match(main, /focusin/);
});

test('Uniformes em Operação depois de Planos; ícones de megafone, cartão do plano e camiseta', () => {
  const order = [...core.matchAll(/\{ id: '(\w+)', label: '[^']+', icon: '(\w+)', group: '([^']+)'/g)].map(m => [m[1], m[2], m[3]]);
  const ids = order.map(o => o[0]);
  assert.equal(ids.indexOf('uniformes'), ids.indexOf('packages') + 1);
  const by = Object.fromEntries(order.map(o => [o[0], o]));
  assert.equal(by.uniformes[2], 'OPERAÇÃO'); assert.equal(by.uniformes[1], 'shirt');
  assert.equal(by.comunicados[1], 'megaphone'); assert.equal(by.packages[1], 'plan');
  const groups = order.map(o => o[2]).filter((g, i, a) => g !== a[i - 1]);
  assert.equal(new Set(groups).size, groups.length, 'cada grupo aparece uma vez só');
  for (const k of ['megaphone', 'plan', 'shirt']) assert.match(core, new RegExp(`\n  ${k}: '`));
});

test('números do menu sempre no vermelho do Huddle', () => {
  assert.match(v29, /\.nav \.count,\.nav \.count\.urgent\{background:var\(--brand-btn\);color:#fff\}/);
  assert.doesNotMatch(v29, /\.nav \.count\{background:#ffffff1f/);
});
