// Toda função cujo cabeçalho manda publicar com --no-verify-jwt precisa estar no config.toml com verify_jwt = false;
// senão um "supabase functions deploy" sem a flag liga a verificação e a função passa a responder 401 em silêncio.
// Uso: node config-verify-jwt.test.mjs
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';
const toml = readFileSync('supabase/config.toml', 'utf8');
const off = new Set([...toml.matchAll(/\[functions\.([\w-]+)\]\s*\n\s*verify_jwt\s*=\s*false/g)].map(m => m[1]));
for (const f of readdirSync('supabase/functions')) {
  const p = `supabase/functions/${f}/index.ts`;
  if (!existsSync(p)) continue;
  if (readFileSync(p, 'utf8').includes('--no-verify-jwt')) assert.ok(off.has(f), `${f}: falta [functions.${f}] verify_jwt = false no config.toml`);
}
for (const f of ['call-reminder', 'portal-push']) assert.ok(off.has(f), f);
console.log('config-verify-jwt: ok');
