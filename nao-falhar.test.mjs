// Fase 1 "não falhar" (migração 076): o que o banco descartável não cobre — Huddle, função do Asaas e permissões
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync('supabase/migrations/076_nao_falhar.sql', 'utf8');
const home = readFileSync('js/home.js', 'utf8');
const inbox = readFileSync('js/inbox.js', 'utf8');
const main = readFileSync('js/main.js', 'utf8');
const html = readFileSync('index.html', 'utf8');
const asaas = readFileSync('supabase/functions/billing-asaas/index.ts', 'utf8');

test('076: a família e o servidor concluem pelo mesmo corpo, e o aviso do Asaas dá a baixa', () => {
  assert.match(sql, /create or replace function public\.reenroll_finish\(p_token text, p_athlete uuid\)[\s\S]*?perform private\.reenroll_require\(p_token, p_athlete\);\s*return private\.reenroll_finish_core\(p_athlete\);/);
  // Família e servidor ao mesmo tempo: o segundo espera a trava e encontra a rematrícula concluída
  assert.match(sql, /select \* into r from public\.reenrollments where id = r\.id for update;\s*if r\.status = 'concluida' then return/);
  assert.match(sql, /create trigger billing_payments_reenroll_fee after insert or update of status, value_cents on public\.billing_payments/);
  // Falha na conclusão não desfaz o pagamento
  assert.match(sql, /exception when others then\s*update public\.reenrollments set autofinish_error/);
  assert.match(sql, /exception when others then\s*insert into public\.ops_events \(kind, ref, detail\) values \('reenroll_fee_sync_failed'/);
  assert.ok(sql.startsWith('-- 076') && sql.includes('begin;') && sql.trimEnd().endsWith('commit;'));
});

test('076: saúde só para administração e financeiro; nada para anônimo', () => {
  assert.match(sql, /not in \('admin', 'finance'\) then\s*raise exception 'Somente a administração e o financeiro veem a saúde do sistema\.'/);
  assert.match(sql, /revoke all on function public\.ops_health\(\), public\.ops_event_resolve\(bigint\) from public, anon;/);
  assert.match(sql, /revoke all on public\.ops_events from public, anon, authenticated;/);
  assert.match(sql, /from public\.profiles pr where pr\.role = 'admin' and pr\.is_active is true/, 'alerta vai só para administradores');
  assert.match(sql, /cron\.schedule\('ops-alert', '\*\/15 \* \* \* \*'/);
});

test('Pix sem QR Code fica registrado, sem derrubar a resposta', () => {
  assert.match(asaas, /if \(\['PIX', 'UNDEFINED', 'BOLETO'\]\.includes\(remote\.billingType\) && !q\?\.payload\) \{\s*await admin\.from\('ops_events'\)\.insert\(\{ kind: 'pix_empty'/);
  assert.match(asaas, /\.then\(\(\) => null, \(\) => null\)/);
});

test('Visão geral: exceções e saúde para administração e financeiro; Tecnofit sai em 2027', () => {
  assert.match(home, /const seesHealth = \(\) => !S\.previewRole && typeof APOLLO_AUTH !== 'undefined' && \['admin', 'finance'\]\.includes\(APOLLO_AUTH\.access\?\.role\);/);
  assert.match(inbox, /inboxRegister\('health'/); assert.match(home, /function ovTasks\(\) \{ return inboxTasks\(\); \}/);
  assert.match(home, /const healthMissing = h =>/, 'antes da migração, sem alarme falso');
  assert.match(home, /const TECNOFIT_ATE = '2027-01-01';/);
  assert.match(inbox, /\.\.\.\(tecnofitAtivo\(\) \? \[\['registered', 'Inserir no Tecnofit'/);
  assert.match(inbox, /if \(!\(seesFinance\(\) && tecnofitAtivo\(\)\)\) return \[\];/);
  assert.match(main, /case 'ov-health': return ovHealthDialog\(el\.dataset\.k \|\| ''\);/);
  assert.match(main, /case 'ops-resolve': return opsResolve\(el\.dataset\.id\);/);
  assert.match(html, /js\/home\.js\?v=2\.2\d\.\d/); assert.match(html, /js\/main\.js\?v=2\.2\d\.\d/); assert.match(html, /styles\.css\?v=2\d/);
});
