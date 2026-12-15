// Último acesso no Huddle: o painel e o app do atleta avisam o banco; a administração vê na lista de usuários
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const auth = readFileSync('js/auth.js', 'utf8'), live = readFileSync('js/live-data.js', 'utf8'), page = readFileSync('js/pages-admin.js', 'utf8');
test('painel e app do atleta avisam o banco, no máximo a cada 5 minutos', () => {
  assert.match(auth, /rpc\('touch_last_seen', \{ p_app: APOLLO_SITE\.athleteApp \? 'atleta' : 'huddle' \}\)/);
  assert.match(auth, /Date\.now\(\) - last > 5 \* 60 \* 1000/);
});
test('administração vê o último acesso de cada usuário na lista', () => {
  assert.match(live, /rpc\('admin_last_seen'\)/);
  assert.match(live, /last: p\.id === user\.id \? 'Agora' : seenLabel\(p\.id\)/);
  assert.match(page, /<th>Último acesso<\/th>/);
  for (const f of ['index.html', 'login.html', 'app-atleta/index.html', 'app-atleta/login.html']) assert.match(readFileSync(f, 'utf8'), /auth\.js\?v=29/);
});
