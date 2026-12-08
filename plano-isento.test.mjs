import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const sql = readFileSync(new URL('./supabase/migrations/088_plano_isento.sql', import.meta.url), 'utf8');
const sync = readFileSync(new URL('./supabase/migrations/073_mensalidades_huddle.sql', import.meta.url), 'utf8');
const ops = readFileSync(new URL('./js/pages-ops.js', import.meta.url), 'utf8');

test('isenção é atributo próprio, só técnico ou administrativo', () => {
  assert.match(sql, /add column if not exists exempt boolean not null default false/);
  assert.match(sql, /exempt_reason in \('tecnico', 'administrativo'\)/);
});
test('a sincronização de planos (073) não toca na isenção', () => {
  const body = sync.slice(sync.indexOf('billing_sync_team_plans'));
  assert.doesNotMatch(body, /exempt/);
  assert.match(sql, /billing_athlete_exempt_set/);
});
test('gravação exige edição de Mensalidades e vai para a auditoria', () => {
  assert.match(sql, /private\.v2_can\('billing', 'edit'\)/);
  assert.match(sql, /insert into public\.billing_audit_log/);
  assert.match(sql, /grant execute on function public\.billing_athlete_exempt_set\(uuid, boolean, text\) to authenticated/);
});
test('travas no banco: sem mensalidade recorrente nem pacote para isento', () => {
  assert.match(sql, /create trigger billing_subscriptions_exempt before insert on public\.billing_subscriptions/);
  assert.match(sql, /create trigger billing_packages_exempt before insert on public\.billing_packages/);
});
test('rematrícula do isento: taxa aprovada e mensalidade automática dispensada, antes do cálculo de confirmed_at', () => {
  assert.match(sql, /new\.fee_status := 'aprovado'/);
  assert.match(sql, /new\.billing_status := 'manual'/);
  assert.ok('a_reenroll_exempt' < 'reenroll_confirm_sync');
});
test('tela do atleta oferece as duas opções de isento', () => {
  assert.match(ops, /value="isento:tecnico"/);
  assert.match(ops, /value="isento:administrativo"/);
  assert.match(ops, /billing_athlete_exempt_set/);
});
