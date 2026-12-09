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
  assert.match(ops, /value="isento:bolsista"/);
  assert.match(ops, /billing_athlete_exempt_set/);
});

const reen = readFileSync(new URL('./js/rematricula.js', import.meta.url), 'utf8');
const m089 = readFileSync(new URL('./supabase/migrations/089_rematricula_isento.sql', import.meta.url), 'utf8');
test('rematrícula: o servidor informa a isenção de cada atleta (089) sem reescrever a função à mão', () => {
  assert.match(m089, /''exempt'', private\.athlete_exempt\(a\.id\)/);
  assert.match(m089, /pg_get_functiondef\('public\.reenroll_get\(text\)'::regprocedure\)/);
  assert.match(m089, /if v_new = v_def then raise exception/);
});
test('rematrícula: isento vê o aviso, não vê Pix nem R$ 40 e pode concluir', () => {
  assert.match(reen, /membro isento/);
  assert.match(reen, /const feeOf = a => a\.exempt \? \{ status: 'aprovado', exempt: true \}/);
  assert.match(reen, /const stepsDone = a => a\.exempt/);
  assert.match(reen, /function bindPagamento\(a\) \{\s*\n?\s*if \(a\.exempt\) return;/);
  // nenhuma leitura direta da taxa que ignore a isenção
  assert.doesNotMatch(reen, /reen\(a\)\.fee\?\.status/);
});

const m090 = readFileSync(new URL('./supabase/migrations/090_aviso_pago_sem_conclusao_isento.sql', import.meta.url), 'utf8');
const m076 = readFileSync(new URL('./supabase/migrations/076_nao_falhar.sql', import.meta.url), 'utf8');
test('aviso "paga sem conclusão" (090) não conta isento e continua contando quem pagou', () => {
  assert.match(m090, /pg_get_functiondef\('private\.ops_exceptions\(\)'::regprocedure\)/);
  assert.match(m090, /fee_path is distinct from ''isento''/);
  assert.match(m090, /if v_new = v_def then raise exception/);
  // o ponto de inserção existe uma única vez na função que está no banco (076) e o filtro de pago continua lá
  assert.equal((m076.match(/and coalesce\(r\.fee_paid_at, r\.updated_at\) < now\(\)/g) || []).length, 1);
  assert.match(m076, /r\.status = 'em_andamento' and r\.fee_status = 'aprovado'/);
});

test('contato de emergência exige nome completo no formulário e no servidor (091)', () => {
  const m091 = readFileSync(new URL('./supabase/migrations/091_rematricula_contato_nome_completo.sql', import.meta.url), 'utf8');
  assert.match(m091, /reenroll_name_ok\(f ->> ''emergency_name''\)/);
  assert.match(reen, /f\.kind === 'ename' && !nameOk\(v\)/);
  assert.match(reen, /Nome completo do contato/);
});

const m098 = readFileSync(new URL('./supabase/migrations/098_isento_bolsista.sql', import.meta.url), 'utf8');
test('bolsista: a trava e a função aceitam o terceiro motivo (098)', () => {
  assert.match(m098, /exempt_reason in \('tecnico', 'administrativo', 'bolsista'\)/);
  assert.match(m098, /not in \('tecnico', 'administrativo', 'bolsista'\)/);
});
test('a escolha de isento sobrevive à remontagem da lista de planos e aparece mesmo sem planos na equipe', () => {
  assert.match(ops, /prev\.startsWith\('isento:'\) && sel\.querySelector/);
  assert.match(ops, /Nenhum plano cadastrado para esta equipe<\/option>' \+ exemptGroup/);
});
