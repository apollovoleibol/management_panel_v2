// Menu lateral (07/12/2026): com 12 itens, a lista passava por baixo da pessoa e dos botões Configurações/Sair
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync('styles.css', 'utf8');
const main = readFileSync('js/main.js', 'utf8').replace(/\r\n/g, '\n');
const html = readFileSync('index.html', 'utf8');
const mens = readFileSync('js/mens-page.js', 'utf8');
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
  assert.match(block, /^@media \(min-width:861px\) and \(hover:hover\)\{\n  \.sidebar\{--side-ease:[^;]+;width:70px;/);
  assert.match(block, /\.sidebar~\.main\{margin-left:70px\}/, 'a página não se mexe quando o menu abre');
  assert.match(block, /\.sidebar\.expanded\{width:244px;/);
  assert.match(block, /\.sidebar:not\(\.expanded\) \.brand-a\{display:block/);
  assert.match(css, /\n\.brand \.brand-a\{display:none\}/, 'aberto, volta a marca inteira (vence o .brand img)');
  assert.match(html, /<img class="brand-a" src="assets\/apollo-a\.svg" alt="" aria-hidden="true">/);
  assert.match(main, /<span class="nav-text">\$\{p\.label\}<\/span>/, 'o nome continua no botão para leitores de tela');
  assert.match(main, /sideSet\(false\); sb\.classList\.remove\('open'\); sb\.classList\.add\('picked'\)/);
  assert.match(main, /mouseleave[\s\S]*sb\.classList\.remove\('picked'\)/);
  assert.match(main, /focusin/);
});

test('Planos saiu de Cadastros (fica em Mensalidades → Planos, com o ícone do cartão do plano); Uniformes em Cadastros', () => {
  const order = [...core.matchAll(/\{ id: '(\w+)', label: '[^']+', icon: '(\w+)', group: '([^']+)'/g)].map(m => [m[1], m[2], m[3]]);
  const ids = order.map(o => o[0]);
  assert.ok(!ids.includes('packages'), 'Planos não aparece mais em Cadastros');
  assert.match(mens, /\['plans', 'Planos', 'plan'\]/, 'a aba Planos de Mensalidades usa o ícone do cartão do plano');
  const by = Object.fromEntries(order.map(o => [o[0], o]));
  assert.equal(by.uniformes[2], 'CADASTROS'); assert.equal(by.uniformes[1], 'shirt');
  assert.equal(by.comunicados[1], 'megaphone'); assert.equal(by.costs[1], 'receipt'); assert.equal(by.costs[2], 'FINANÇAS');
  const groups = order.map(o => o[2]).filter((g, i, a) => g !== a[i - 1]);
  assert.equal(new Set(groups).size, groups.length, 'cada grupo aparece uma vez só');
  for (const k of ['megaphone', 'plan', 'shirt']) assert.match(core, new RegExp(`\n  ${k}: '`));
});

test('números do menu sempre no vermelho do Huddle', () => {
  assert.match(v29, /\.nav \.count,\.nav \.count\.urgent\{background:var\(--brand-btn\);color:#fff\}/);
  assert.doesNotMatch(v29, /\.nav \.count\{background:#ffffff1f/);
});

test('organização: Visão geral sem grupo; Operação, Cadastros, Finanças e Marketing nessa ordem', () => {
  const order = [...core.matchAll(/\{ id: '(\w+)', label: '[^']+', icon: '\w+', group: '([^']*)'/g)].map(m => [m[1], m[2]]);
  assert.deepEqual(order[0], ['overview', '']);
  assert.deepEqual([...new Set(order.slice(1).map(o => o[1]))], ['OPERAÇÃO', 'CADASTROS', 'FINANÇAS', 'MARKETING', 'SISTEMA']);
  assert.deepEqual(order.filter(o => o[1] === 'FINANÇAS').map(o => o[0]), ['finance', 'billing', 'messaging', 'costs', 'payments']);
  assert.match(main, /if \(group\) html \+= `<div class="nav-label"/, 'sem rótulo vazio para a Visão geral');
  assert.match(main, /\$\('#crumbGroup'\)\.hidden = \$\('#crumbGroup'\)\.nextElementSibling\.hidden = !cur\.group/);
});

test('perfis de acesso por nome da página: mudar a ordem do menu não troca permissão', () => {
  assert.match(core, /const P = given => Object\.fromEntries\(PERM_PAGES\.map\(p => \[p\.id, given\[p\.id\] \|\| 'none'\]\)\)/);
  assert.match(core, /'Financeiro': P\(\{ overview: 'view', athletes: 'view', billing: 'edit', payments: 'edit', finance: 'edit' \}\)/);
  assert.match(core, /'Técnico': P\(\{ overview: 'view', bookings: 'view', athletes: 'view', teams: 'view' \}\)/);
});

test('animações: abre devagar em cascata, fecha rápido, e só anima no instante de abrir ou fechar', () => {
  assert.match(css, /\.sidebar\.expanded\{width:244px;box-shadow:24px 0 60px #0007;transition:width \.34s var\(--side-ease\)/);
  assert.match(css, /calc\(\.05s \+ var\(--i,0\) \* 14ms\)/);
  assert.match(css, /\.sidebar\.side-anim:not\(\.expanded\) \.nav \.count\{animation:side-badge/);
  assert.match(css, /\.nav button\.active\.enter::before\{animation:side-bar/);
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\.sidebar,\.sidebar \*,\.sidebar \*::before,\.sidebar~\.main::after\{transition:none!important;animation:none!important\}\}/);
  assert.match(main, /setTimeout\(\(\) => sb\.classList\.remove\('side-anim'\), 700\)/);
});

test('etiqueta do ciclo em prévia não herda a caixa .preview (padding 12px e fonte 13px)', () => {
  assert.match(readFileSync('js/season.js', 'utf8'), /el\.classList\.toggle\('is-preview', SEASON\.preview\)/);
  assert.match(css, /\n\.season-chip\.is-preview\{/);
  assert.doesNotMatch(css, /\.season-chip\.preview\{/);
});

test('listas longas carregam 25 por vez e sozinhas ao chegar no fim', () => {
  const ops = readFileSync('js/pages-ops.js', 'utf8'), mens = readFileSync('js/mens-page.js', 'utf8'), re = readFileSync('js/reenroll-page.js', 'utf8');
  assert.match(core, /const LIST_STEP = 25;/);
  assert.match(ops, /<div class="list-more" data-auto-more>/);
  assert.match(ops, /new IntersectionObserver\(/);
  assert.match(ops, /querySelectorAll\('\[data-auto-more\]:not\(\[data-watch\]\)'\)/);
  assert.match(main, /case 'at-more': S\.at\.limit \+= LIST_STEP;/);
  assert.match(main, /case 'bk-more': S\.bk\.limit \+= LIST_STEP;/);
  assert.match(re, /case 're-more': RE\.limit \+= LIST_STEP;/);
  assert.match(mens, /case 'ms-more': MV\.limit \+= LIST_STEP;/);
  assert.match(mens, /listMore\('ms-more', shown\.length, rows\.length\)/);
  for (const src of [ops, mens, re, main, core]) assert.doesNotMatch(src, /limit (\+)?= (50|120)\b|limit: (50|120)\b/);
});
