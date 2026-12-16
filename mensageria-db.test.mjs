// Mensageria (WhatsApp Arko) — migração 123 em PostgreSQL descartável (PGlite em .verification).
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

const db = new PGlite();
await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema private; create schema auth; create schema cron; create schema net; create schema vault;
create table auth.users(id uuid primary key);
create table public.app_user(uid uuid); insert into public.app_user values (null);
create function auth.uid() returns uuid language sql stable as $$ select uid from public.app_user $$;
create table cron.job(jobid serial primary key, jobname text, schedule text, command text);
create function cron.unschedule(id int) returns boolean language sql as $$ delete from cron.job where jobid = id returning true $$;
create function cron.schedule(n text, s text, c text) returns int language sql as $$ insert into cron.job(jobname, schedule, command) values (n, s, c) returning jobid $$;
create table vault.decrypted_secrets(name text, decrypted_secret text);
create table public.athletes(id uuid primary key default gen_random_uuid());
create table public.reenrollments(athlete_id uuid, status text, contract_version text, contract_data jsonb);
create table public.enrollments(athlete_id uuid, status text, contract_version text, accepted_at timestamptz);
create table public.billing_payments(id uuid primary key default gen_random_uuid());
create table public.staff_stub(uid uuid primary key, can_edit boolean);
create function private.v2_can(p_page text, p_mode text default 'view') returns boolean language sql stable as $$
  select coalesce((select p_mode = 'view' or s.can_edit from public.staff_stub s where s.uid = auth.uid()), false) $$;
`);
const ADMIN = 'bbbbbbbb-0000-4000-8000-000000000001', VIEW = 'bbbbbbbb-0000-4000-8000-000000000002';
await db.exec(`insert into auth.users values ('${ADMIN}'), ('${VIEW}'); insert into public.staff_stub values ('${ADMIN}', true), ('${VIEW}', false);`);
const sql = readFileSync('supabase/migrations/123_whatsapp_arko.sql', 'utf8').replace(/create extension[^;]+;/g, '');
await db.exec(sql);
const q = async (s, p = []) => (await db.query(s, p)).rows;
const as = uid => db.query('update public.app_user set uid = $1', [uid]);
const fails = (p, re) => assert.rejects(p, e => re.test(e.message), String(re));

test('começa desligado: modo off, disparos da administração desligados, agenda criada', async () => {
  assert.equal((await q('select mode from public.whatsapp_settings'))[0].mode, 'off');
  assert.deepEqual((await q('select kind from public.whatsapp_campaigns where not enabled order by kind')).map(r => r.kind),
    ['admin_digest', 'coach_hours', 'uniform_closing', 'uniform_open']);
  assert.equal((await q(`select count(*)::int n from cron.job where jobname = 'whatsapp-send'`))[0].n, 1);
  await db.exec(readFileSync('supabase/migrations/123_whatsapp_arko.sql', 'utf8').replace(/create extension[^;]+;/g, ''));   // reaplicável
  assert.equal((await q(`select count(*)::int n from cron.job where jobname = 'whatsapp-send'`))[0].n, 1);
});

test('configurações: só quem edita Mensalidades, com validação no banco', async () => {
  await as(VIEW);
  await fails(q(`select public.whatsapp_settings_save('{"mode":"test"}'::jsonb)`), /Acesso negado/);
  await as(ADMIN);
  await fails(q(`select public.whatsapp_settings_save('{"mode":"test","test_numbers":[]}'::jsonb)`), /teste/i);
  await fails(q(`select public.whatsapp_settings_save('{"mode":"test","test_numbers":["4133334444"]}'::jsonb)`), /inválido/i);
  const r = (await q(`select (public.whatsapp_settings_save('{"mode":"test","test_numbers":["(41) 99914-7597"],"send_hour_from":9,"send_hour_to":19}'::jsonb)).*`))[0];
  assert.equal(r.mode, 'test'); assert.deepEqual(r.test_numbers, ['5541999147597']); assert.equal(r.send_hour_from, 9);
  await fails(q(`select public.whatsapp_settings_save('{"send_hour_from":20,"send_hour_to":10}'::jsonb)`), /./);
});

test('aceites: registrar, recusar e limpar pelo Huddle', async () => {
  await as(ADMIN);
  await q(`select public.whatsapp_optin_set('41999147597', 'in', 'contrato 2027')`);
  let r = (await q('select * from public.whatsapp_optins'))[0];
  assert.equal(r.phone_key, '554199147597'); assert.equal(r.source, 'admin'); assert.equal(r.updated_by, ADMIN);
  await q(`select public.whatsapp_optin_set('5541999147597', 'out')`);
  assert.equal((await q('select status from public.whatsapp_optins'))[0].status, 'out');
  await q(`select public.whatsapp_optin_set('5541999147597', 'clear')`);
  assert.equal((await q('select count(*)::int n from public.whatsapp_optins'))[0].n, 0);
  await as(VIEW);
  await fails(q(`select public.whatsapp_optin_set('5541999147597', 'in')`), /Acesso negado/);
});

test('disparos da administração: salvar e "Disparar agora" (bloqueado com o Arko desligado)', async () => {
  await as(ADMIN);
  const c = (await q(`select (public.whatsapp_campaign_save('admin_digest', '{"enabled":true,"day":5,"hour":8,"numbers":["(41) 98888-7777"]}'::jsonb)).*`))[0];
  assert.equal(c.enabled, true); assert.equal(c.day, 5); assert.deepEqual(c.numbers, ['5541988887777']);
  await fails(q(`select public.whatsapp_campaign_save('admin_digest', '{"numbers":["123"]}'::jsonb)`), /inválido/i);
  await fails(q(`select public.whatsapp_campaign_save('outro', '{}'::jsonb)`), /inválido/i);
  await db.exec(`update public.whatsapp_settings set mode = 'off'`);
  await fails(q(`select public.whatsapp_campaign_run('admin_digest')`), /desligado/);
  await db.exec(`update public.whatsapp_settings set mode = 'test'`);
  assert.ok((await q(`select public.whatsapp_campaign_run('admin_digest') as t`))[0].t);
  assert.ok((await q(`select run_requested_at from public.whatsapp_campaigns where kind = 'admin_digest'`))[0].run_requested_at);
  await as(VIEW);
  await fails(q(`select public.whatsapp_campaign_run('admin_digest')`), /Acesso negado/);
});

test('fila: uma mensagem por cobrança e etapa, e por número em cada rodada de disparo', async () => {
  const [{ id: pay }] = await q('insert into public.billing_payments default values returning id');
  const ins = (cols, vals) => q(`insert into public.whatsapp_outbox (${cols}, phone, template, params) values (${vals}, '5541999147597', 't', '[]')`);
  await ins('payment_id, stage', `'${pay}', 'd0'`);
  await fails(ins('payment_id, stage', `'${pay}', 'd0'`), /duplicate|unique/i);
  await ins('campaign, run_key', `'admin_digest', '2027-03'`);
  await fails(ins('campaign, run_key', `'admin_digest', '2027-03'`), /duplicate|unique/i);
  await fails(ins('payment_id, stage, campaign, run_key', `'${pay}', 'd+1', 'admin_digest', 'x'`), /check/i);   // é uma coisa ou outra
  await fails(ins('stage', `'d0'`), /check/i);
});

test('leitura: só tabelas com RLS e sem acesso para anon', async () => {
  const rls = await q(`select relname, relrowsecurity from pg_class where relname like 'whatsapp\\_%' and relkind = 'r'`);
  assert.equal(rls.length, 5); assert.ok(rls.every(r => r.relrowsecurity));
  const anon = await q(`select count(*)::int n from information_schema.role_table_grants where grantee = 'anon' and table_name like 'whatsapp\\_%'`);
  assert.equal(anon[0].n, 0);
});

test('contratos 2027 aceitos: leitura só com a permissão de Mensalidades, sem os recusados', async () => {
  await db.exec(`insert into public.reenrollments values
    ('cccccccc-0000-4000-8000-000000000001', 'em_andamento', 'contrato-2027-v2', '{"contratante":{"phone":"(41) 99914-7597"}}'),
    ('cccccccc-0000-4000-8000-000000000002', 'declinada', 'contrato-2027-v2', '{"contratante":{"phone":"(41) 98888-1111"}}'),
    ('cccccccc-0000-4000-8000-000000000003', 'concluida', null, null);
    insert into public.enrollments values ('cccccccc-0000-4000-8000-000000000004', 'paid', 'contrato-2027-v2', now()),
    ('cccccccc-0000-4000-8000-000000000005', 'canceled', 'contrato-2027-v2', now());`);
  await as(null);
  await fails(q('select * from public.whatsapp_contract_signers()'), /Acesso negado/);
  await as(VIEW);
  const rows = await q('select athlete_id, contract_phone from public.whatsapp_contract_signers() order by athlete_id');
  assert.deepEqual(rows.map(r => [r.athlete_id.slice(-1), r.contract_phone]), [['1', '(41) 99914-7597'], ['4', null]]);
  assert.equal((await q('select contract_optin from public.whatsapp_settings'))[0].contract_optin, true);
  await as(ADMIN);
  assert.equal((await q(`select (public.whatsapp_settings_save('{"contract_optin":false}'::jsonb)).contract_optin`))[0].contract_optin, false);
  await q(`select public.whatsapp_settings_save('{"contract_optin":true}'::jsonb)`);
});
