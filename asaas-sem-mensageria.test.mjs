// Decisão de 04/12/2026: o Asaas cobra um pacote de notificações (e-mail + SMS) por cobrança paga (R$ 0,99 em promoção, R$ 1,99 depois).
// Todo cliente criado no Asaas pelo sistema nasce com as notificações do Asaas desligadas (notificationDisabled: true).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('./supabase/functions/', import.meta.url));
const files = [];
(function walk(d) { for (const n of readdirSync(d)) { const p = join(d, n); statSync(p).isDirectory() ? walk(p) : /\.(ts|mjs)$/.test(n) && files.push(p); } })(root);

test('todo POST /customers do Asaas desliga as notificações do cliente', () => {
  let found = 0;
  for (const f of files) {
    const src = readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
    const re = /asaas\(\s*'\/customers'\s*,[^]*?\n?[^]*?\)\s*;?/g;
    let i = -1;
    while ((i = src.indexOf("'/customers'", i + 1)) >= 0) {
      const call = src.slice(i, i + 520);
      if (!/POST/.test(call.slice(0, 140))) continue; // consultas GET não criam cliente
      found++;
      assert.ok(/notificationDisabled:\s*true/.test(call), `${f.split('functions')[1]} cria cliente sem notificationDisabled: true`);
      assert.ok(!/notificationDisabled:\s*false/.test(call), `${f.split('functions')[1]} liga as notificações do cliente`);
    }
  }
  assert.ok(found >= 5, `esperava ao menos 5 pontos de criação de cliente, achei ${found}`);
});

test('nenhum trecho reativa notificações', () => {
  for (const f of files) assert.ok(!/notificationDisabled:\s*false/.test(readFileSync(f, 'utf8')), f);
});
