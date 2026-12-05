// Planos com uma fonte só: Mensalidades → Planos (reenroll_offers) grava teams.available_payment_plans, que o Manager App,
// o chatbot, a matrícula (enroll, via gatilho da 018) e o cadastro de atletas leem. Texto da migração 073 (o comportamento foi
// conferido num banco de ensaio antes de aplicar).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync('./supabase/migrations/073_mensalidades_huddle.sql', 'utf8');
// Corpo da função: do nome até o "$$;" que fecha o corpo aberto pelo primeiro "$$"
const fn = name => { const i = sql.indexOf(`function ${name}(`); assert.ok(i > 0, name); return sql.slice(i, sql.indexOf('$$;', sql.indexOf('$$', i) + 2) + 3); };

test('ciclo da matrícula: dezembro e o recesso depois dos treinos já valem o ano seguinte', () => {
  const f = fn('private.billing_enroll_season');
  assert.match(f, /extract\(month from d\) = 12/);
  assert.match(f, /s\.trainings_until < d\) then y \+ 1/);
  assert.match(f, /America\/Sao_Paulo/, 'data de Brasília, não UTC');
});

test('sincronizar uma equipe: rótulo no formato que todos leem, mantém o que não mudou e leva os atletas junto', () => {
  const f = fn('private.billing_sync_team_plans');
  assert.match(f, /format\('%sx por semana - R\$ %s - sem taxa de matrícula'/);
  assert.match(f, /translate\(to_char\(o\.fee_cents \/ 100\.0, 'FM999,990\.00'\), ',\.', '\.,'\)/, 'R$ 1.799,90');
  assert.match(f, /and is_active/, 'só opções ativas viram plano');
  assert.match(f, /v_label := coalesce\(v_keep,/, 'mesma frequência e mesmo preço: o rótulo antigo fica');
  assert.match(f, /update public\.v2_athlete_payment_settings s set payment_plan = v_label/);
  assert.match(f, /from public\.reenrollments r join public\.reenroll_offers ro on ro\.key = r\.offer_key/, 'a escolha da rematrícula (equipe e frequência) manda');
  assert.match(f, /r\.status = 'concluida'\s+and ro\.team_id = p_team/);
  assert.match(f, /and not exists \(select 1 from public\.reenrollments r where r\.athlete_id = s\.athlete_id and r\.season = p_season/, 'quem escolheu na rematrícula não volta para a regra da frequência atual');
  assert.match(f, /a\.team_id = p_team/, 'só atletas da própria equipe');
  assert.match(f, /por\\s\*semana', 'i'\)\)\[1\]::int = o\.days\s+and not exists/, 'e só da mesma frequência');
  assert.match(f, /is null and trim\(l\) <> ''/, 'rótulo fora do formato é preservado');
  assert.match(f, /return 0; end if;/, 'equipe sem oferta no ciclo não é alterada');
  assert.match(sql, /revoke all on function private\.billing_enroll_season\(\), private\.billing_sync_team_plans\(uuid, int\) from public, anon, authenticated/);
});

test('salvar no ciclo da matrícula sincroniza na hora e recusa duas opções da mesma frequência', () => {
  const f = fn('public.billing_plans_save');
  assert.match(f, /if p_season = private\.billing_enroll_season\(\) then/);
  assert.match(f, /Há duas opções ativas com a mesma frequência nesta equipe/);
  assert.match(f, /perform private\.billing_sync_team_plans\(p_team, p_season\)/);
});

test('botão Sincronizar: exige permissão de edição, registra na auditoria e roda uma vez na migração', () => {
  const f = fn('public.billing_plans_sync');
  assert.match(f, /private\.v2_can\('billing','edit'\)/);
  assert.match(f, /billing_audit_log/);
  assert.match(sql, /grant execute on function public\.billing_plans_sync\(\) to authenticated/);
  assert.match(sql, /for t in select id from public\.teams loop v_total := v_total \+ private\.billing_sync_team_plans\(t\.id, v_season\)/);
});

test('a tela de Planos chama o Sincronizar e sempre salva com a sincronização', () => {
  const cfg = readFileSync('./js/mens-config.js', 'utf8');
  assert.match(cfg, /rpc\('billing_plans_sync'/);
  assert.match(cfg, /p_sync_enrollment: true/);
});

test('074 agenda o recálculo diário sem guardar o token no arquivo', () => {
  const m = readFileSync('./supabase/migrations/074_billing_reprice_cron.sql', 'utf8');
  assert.match(m, /cron\.schedule\('billing-reprice', '\*\/5 \* \* \* \*'/);
  assert.match(m, /functions\/v1\/billing-reprice/);
  assert.match(m, /from vault\.decrypted_secrets where name = 'billing_job_token'/, 'o token vem do Vault');
  assert.doesNotMatch(m.replace(/^--.*$/gm, ''), /Bearer [A-Za-z0-9_\-]{16,}/, 'nenhum token escrito no SQL');
  assert.match(readFileSync('./supabase/config.toml', 'utf8'), /\[functions\.billing-reprice\]\s*\nverify_jwt = false/, 'a função confere o próprio token');
});

test('Configurações: interruptor e lista da mensalidade gerada pela rematrícula', () => {
  const cfg = readFileSync('./js/mens-config.js', 'utf8'), page = readFileSync('./js/mens-page.js', 'utf8');
  assert.match(cfg, /data-ms-cfg="auto_reenroll_billing"/);
  assert.match(cfg, /rpc\('billing_reenroll_billing_list'\)/); assert.match(cfg, /rpc\('billing_reenroll_billing_set'/);
  assert.match(page, /auto_reenroll_billing: false \}/, 'nasce desligado');
  assert.match(readFileSync('./js/main.js', 'utf8'), /'ms-rb-retry','ms-rb-resolve'/, 'a prévia não grava');
});

test('073 não tira do registro de auditoria nenhuma ação das migrações anteriores nem das funções', () => {
  const list = sql => new Set([...sql.matchAll(/'([a-z_]+)'/g)].map(m => m[1]));
  const m058 = readFileSync('./supabase/migrations/058_matricula_v2.sql', 'utf8');
  const before = list(m058.slice(m058.indexOf('add constraint billing_audit_log_action_check'), m058.indexOf(');', m058.indexOf('add constraint billing_audit_log_action_check'))));
  const i = sql.indexOf('add constraint billing_audit_log_action_check'), now = list(sql.slice(i, sql.indexOf('));', i)));
  for (const a of before) assert.ok(now.has(a), `073 removeria a ação ${a}`);
  for (const a of ['pix', 'charge', 'charge_cancel', 'settings', 'plans', 'shortfall', 'reenroll_billing', 'enroll', 'package_purchase']) assert.ok(now.has(a), a);
});
