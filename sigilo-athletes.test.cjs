const test = require('node:test'); const assert = require('node:assert/strict'); const fs = require('node:fs');
const read = f => fs.readFileSync(f, 'utf8');

test('Huddle não lê nem grava plano e banco em athletes (migração 061)', () => {
  const live = read('js/live-data.js'), ops = read('js/pages-ops.js');
  assert.doesNotMatch(live, /liveAll\('athletes',\s*'\*'/);
  const cols = live.match(/const athleteColumns = finance \? '([^']+)'/)[1].split(',');
  assert.equal(cols.length, 45);
  assert.ok(!cols.includes('payment_plan') && !cols.includes('payment_bank'));
  assert.match(live, /v2_athlete_payment_settings/);
  const save = ops.slice(ops.indexOf('async function saveAthlete'));
  assert.doesNotMatch(save.slice(0, save.indexOf('liveWrite')), /payload\.payment_(plan|bank)/);
  assert.match(save, /v2_athlete_payment_settings/);
});

test('billing-asaas lê o plano da tabela privada', () => {
  assert.match(read('supabase/functions/billing-asaas/index.ts'), /from\('v2_athlete_payment_settings'\)\.select\('payment_plan'\)/);
});

test('migração 061 concede por coluna e deixa de fora as duas financeiras', () => {
  const sql = read('supabase/migrations/061_sigilo_payment_athletes.sql');
  assert.match(sql, /revoke select, insert, update on public\.athletes from authenticated/);
  assert.match(sql, /column_name not in \('payment_plan', 'payment_bank'\)/);
  assert.match(sql, /grant select \(%1\$s\), insert \(%1\$s\), update \(%1\$s\) on public\.athletes to authenticated/);
});

test('nenhum script chama .catch direto em rpc/from do supabase-js (o retorno não tem catch e travava o login)', () => {
  for (const f of fs.readdirSync('js').filter(n => n.endsWith('.js'))) {
    assert.doesNotMatch(read('js/' + f), /\.rpc\([^)]*\)\s*\.catch\(/, f);
  }
});
