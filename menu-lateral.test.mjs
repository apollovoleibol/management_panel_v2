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
  assert.match(html, /styles\.css\?v=26/); assert.match(html, /js\/main\.js\?v=2\.28\.1/);
});
