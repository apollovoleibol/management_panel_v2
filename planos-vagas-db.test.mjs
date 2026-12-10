// Planos com dias à escolha (109) e vagas por dia de treino (110), em PostgreSQL descartável (PGlite).
// Cenário da Armstrong: segunda, quarta e sábado; 1x e 2x à escolha, 3x fixo; 25 atletas por treino.
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const m109 = readFileSync('supabase/migrations/109_planos_dias_a_escolha.sql', 'utf8');
const m110 = readFileSync('supabase/migrations/110_vagas_por_dia.sql', 'utf8');
const db = new PGlite();
await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema private;
create table public.app_user(uid uuid); insert into public.app_user values ('bbbbbbbb-0000-4000-8000-000000000001');
create schema auth; create function auth.uid() returns uuid language sql stable as $$ select uid from public.app_user $$;
create function private.v2_can(p_page text, p_mode text default 'view') returns boolean language sql stable as $$ select true $$;
create function private.billing_enroll_season() returns int language sql stable as $$ select 2026 $$;
create function private.reenroll_season() returns int language sql stable as $$ select 2027 $$;
create function private.billing_sync_team_plans(p_team uuid, p_season int) returns int language sql as $$ select 0 $$;
create table public.billing_audit_log(env text, actor uuid, action text, detail jsonb);
create table public.teams(id uuid primary key, name text);
create table public.athletes(id uuid primary key default gen_random_uuid(), team_id uuid, full_name text, is_active boolean default true, joined_at date);
create table public.seasons(year int primary key, grace_until date);
create table public.reenroll_offers(key text primary key, season int, team_id uuid, label text, location text, days text, weekdays smallint[],
  day_options text[], day_pick smallint, slot_group text, capacity smallint not null default 25, time_label text, freq text, fee_cents int, note text,
  sort int, is_active boolean default true);
create table public.reenrollments(id uuid primary key default gen_random_uuid(), athlete_id uuid, season int, status text, offer_key text,
  train_days text[], steps jsonb default '{}', is_new boolean default false, updated_at timestamptz default now());
create table public.enrollments(id uuid primary key default gen_random_uuid(), athlete_id uuid, team_id uuid, status text, start_date date,
  form jsonb, created_at timestamptz default now());
create function private.reenroll_days_of(r public.reenrollments) returns text[] language sql stable as $$
  select coalesce(r.train_days, (select o.day_options from public.reenroll_offers o where o.key = r.offer_key), '{}') $$;
create function private.reenroll_days_label(p text[]) returns text language sql immutable as $$
  select string_agg(case d when 'seg' then 'segunda' when 'ter' then 'terça' when 'qua' then 'quarta'
    when 'qui' then 'quinta' when 'sex' then 'sexta' when 'sab' then 'sábado' else d end, ', '
    order by array_position(array['seg','ter','qua','qui','sex','sab'], d)) from unnest(p) d $$;
`);
// 109 inteira; 110 até antes das duas funções copiadas do banco (reenroll_save e enroll_commit, conferidas à parte)
await db.exec(m109);
await db.exec(m110.slice(0, m110.indexOf('CREATE OR REPLACE FUNCTION public.reenroll_save')) + '\ncommit;');
// billing_plans_list devolve a lista da equipe depois de salvar (definição real em produção; aqui a mínima)
await db.exec(`create function public.billing_plans_list(p_season int) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(jsonb_build_object('key', key, 'team_id', team_id, 'weekdays', weekdays, 'day_options', day_options, 'day_pick', day_pick, 'days', days, 'freq', freq)), '[]') from public.reenroll_offers where season = p_season $$;`);

const ARM = '11111111-1111-4111-8111-111111111111', OUT = '22222222-2222-4222-8222-222222222222';
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const one = async (sql, params = []) => Object.values((await q(sql, params))[0])[0];
await db.exec(`insert into public.teams values ('${ARM}', 'Equipe Armstrong'), ('${OUT}', 'Outra');
insert into public.seasons values (2027, current_date + 30);
insert into public.reenroll_offers(key, season, team_id, label, days, weekdays, day_options, day_pick, slot_group, freq, fee_cents, sort) values
  ('armstrong-1x-2027', 2027, '${ARM}', 'Equipe Armstrong', '1 dia à escolha: segunda, quarta ou sábado', '{1,3,6}', '{seg,qua,sab}', 1, 'armstrong-2027', '1x por semana', 11990, 1),
  ('armstrong-2x-2027', 2027, '${ARM}', 'Equipe Armstrong', '2 dias à escolha: segunda, quarta ou sábado', '{1,3,6}', '{seg,qua,sab}', 2, 'armstrong-2027', '2x por semana', 16990, 2),
  ('armstrong-3x-2027', 2027, '${ARM}', 'Equipe Armstrong', 'Segunda, quarta e sábado', '{1,3,6}', '{seg,qua,sab}', null, 'armstrong-2027', '3x por semana', 19990, 3);`);

test('109: salvar a Armstrong como está (1x e 2x com 3 dias) passa e grava os dias à escolha', async () => {
  const plans = [
    { key: 'armstrong-1x-2027', freq: 1, days: '1 dia à escolha: segunda, quarta ou sábado', weekdays: [1, 3, 6], fee_cents: 11990, is_active: true },
    { key: 'armstrong-2x-2027', freq: 2, days: '2 dias à escolha: segunda, quarta ou sábado', weekdays: [1, 3, 6], fee_cents: 16990, is_active: true },
    { key: 'armstrong-3x-2027', freq: 3, days: 'Segunda, quarta e sábado', weekdays: [1, 3, 6], fee_cents: 19990, is_active: true }];
  await q(`select public.billing_plans_save(2027, $1, $2::jsonb, true)`, [ARM, JSON.stringify(plans)]);
  const rows = await q(`select key, day_options, day_pick, days from public.reenroll_offers where team_id = $1 order by key`, [ARM]);
  assert.deepEqual(rows.map(r => [r.key, r.day_options, r.day_pick]), [
    ['armstrong-1x-2027', ['seg', 'qua', 'sab'], 1], ['armstrong-2x-2027', ['seg', 'qua', 'sab'], 2], ['armstrong-3x-2027', ['seg', 'qua', 'sab'], null]]);
  assert.equal(rows[0].days, '1 dia à escolha: segunda, quarta ou sábado');
  // Menos dias que a frequência continua recusado
  await assert.rejects(q(`select public.billing_plans_save(2027, $1, $2::jsonb, true)`, [ARM, JSON.stringify([{ key: 'armstrong-3x-2027', freq: 3, weekdays: [1, 3], fee_cents: 19990 }])]), /pelo menos 3 dia/);
  // Plano novo à escolha nasce com day_pick e no mesmo grupo de vagas da equipe
  await q(`select public.billing_plans_save(2027, $1, $2::jsonb, true)`, [OUT, JSON.stringify([{ freq: 1, days: '1 dia à escolha: terça ou sexta', weekdays: [5, 2], fee_cents: 10000 }])]);
  assert.deepEqual(await q(`select day_options, day_pick, slot_group from public.reenroll_offers where team_id = $1`, [OUT]), [{ day_options: ['ter', 'sex'], day_pick: 1, slot_group: 'outra-2027' }]);
});

// 25 atletas no sábado: 10 da 3x (concluída), 9 da 1x sábado (concluída), 5 reservas em andamento, 1 matrícula paga pelo chat
async function fillSaturday() {
  for (let i = 0; i < 10; i++) await q(`insert into public.reenrollments(season, status, offer_key, steps) values (2027, 'concluida', 'armstrong-3x-2027', '{"equipe":1}')`);
  for (let i = 0; i < 9; i++) await q(`insert into public.reenrollments(season, status, offer_key, train_days, steps) values (2027, 'concluida', 'armstrong-1x-2027', '{sab}', '{"equipe":1}')`);
  for (let i = 0; i < 5; i++) await q(`insert into public.reenrollments(season, status, offer_key, train_days, steps) values (2027, 'em_andamento', 'armstrong-2x-2027', '{qua,sab}', '{"equipe":1}')`);
  const a = await one(`insert into public.athletes(team_id, full_name, joined_at) values ($1, 'Dandara', '2027-01-18') returning id`, [ARM]);
  await q(`insert into public.enrollments(athlete_id, team_id, status, start_date, form) values ($1, $2, 'paid', '2026-12-12', '{"planDays":1,"weekdays":[6]}')`, [a, ARM]);
}

test('110: contagem por dia, reservas e matrícula do chat; o que não conta', async () => {
  await fillSaturday();
  const free = await one(`select private.team_day_free($1, 2027)`, [ARM]);
  assert.deepEqual(free, { 1: 15, 3: 10, 6: 0 });
  assert.deepEqual(await one(`select private.reenroll_vagas(o) from public.reenroll_offers o where key = 'armstrong-1x-2027'`), { seg: 15, qua: 10, sab: 0 });
  assert.deepEqual(await one(`select public.enroll_day_vagas($1, 2027)`, [ARM]), { capacity: 25, free: { 1: 15, 3: 10, 6: 0 } });
  // Não contam: em andamento sem a turma escolhida, recusada, atleta inativo, chat aguardando há mais de 3 dias, matrícula do zero parada há 8 dias
  await q(`insert into public.reenrollments(season, status, offer_key, train_days, steps) values (2027, 'em_andamento', 'armstrong-1x-2027', '{seg}', '{}'), (2027, 'declinada', 'armstrong-1x-2027', '{seg}', '{"equipe":1}')`);
  const gone = await one(`insert into public.athletes(team_id, full_name, is_active) values ($1, 'Saiu', false) returning id`, [ARM]);
  await q(`insert into public.reenrollments(athlete_id, season, status, offer_key, train_days, steps) values ($1, 2027, 'concluida', 'armstrong-1x-2027', '{seg}', '{"equipe":1}')`, [gone]);
  const late = await one(`insert into public.athletes(team_id, full_name, joined_at) values ($1, 'Pix velho', '2027-01-16') returning id`, [ARM]);
  await q(`insert into public.enrollments(athlete_id, team_id, status, start_date, form, created_at) values ($1, $2, 'awaiting_payment', '2027-01-16', '{"weekdays":[1]}', now() - interval '4 days')`, [late, ARM]);
  await q(`insert into public.reenrollments(season, status, offer_key, train_days, steps, is_new, updated_at) values (2027, 'em_andamento', 'armstrong-1x-2027', '{seg}', '{"equipe":1}', true, now() - interval '8 days')`);
  assert.deepEqual(await one(`select private.team_day_free($1, 2027)`, [ARM]), { 1: 15, 3: 10, 6: 0 });
  // Matrícula do zero recente reserva (o atleta fica inativo até concluir, como na 095)
  const draft = await one(`insert into public.athletes(team_id, full_name, is_active) values ($1, 'Rascunho', false) returning id`, [ARM]);
  await q(`insert into public.reenrollments(athlete_id, season, status, offer_key, train_days, steps, is_new) values ($1, 2027, 'em_andamento', 'armstrong-1x-2027', '{seg}', '{"equipe":1}', true)`, [draft]);
  assert.equal((await one(`select private.team_day_free($1, 2027)`, [ARM]))['1'], 14);
});

test('110: trava recusa sábado lotado, deixa segunda e quarta, e quem já tem a vaga salva de novo', async () => {
  const guard = (days, skip = null, fixed = false) => q(`select private.team_days_guard($1, 2027, $2::smallint[], $3, null, $4)`, [ARM, days, skip, fixed]);
  await assert.rejects(guard([6]), /O treino de sábado já tem 25 atletas\. Escolha outro dia\./);
  await assert.rejects(guard([1, 3, 6], null, true), /Esta opção está sem vagas: o treino de sábado já tem 25 atletas/);
  await guard([1]); await guard([1, 3]);
  // Pela rematrícula: 1x com sábado recusa; 3x (fixo) recusa; 2x segunda e quarta passa
  const o = key => `(select o from public.reenroll_offers o where key = '${key}')`;
  await assert.rejects(q(`select private.reenroll_days_guard(${o('armstrong-1x-2027')}, '{sab}', null)`), /sábado/);
  await assert.rejects(q(`select private.reenroll_days_guard(${o('armstrong-3x-2027')}, null, null)`), /sem vagas/);
  await q(`select private.reenroll_days_guard(${o('armstrong-2x-2027')}, '{seg,qua}', null)`);
  // Uma das 25 (reserva em andamento) troca de ideia e salva o sábado de novo: a própria vaga não conta contra ela
  const mine = await one(`select id from public.reenrollments where status = 'em_andamento' and offer_key = 'armstrong-2x-2027' limit 1`);
  await q(`select private.reenroll_days_guard(${o('armstrong-2x-2027')}, '{qua,sab}', $1)`, [mine]);
  // Ela desiste: a vaga do sábado volta
  await q(`update public.reenrollments set status = 'declinada' where id = $1`, [mine]);
  assert.equal((await one(`select private.team_day_free($1, 2027)`, [ARM]))['6'], 1);
  await guard([6]);
});

test('110: reenroll_save e enroll_commit chamam a trava (definições copiadas do banco)', () => {
  const save = m110.slice(m110.indexOf('CREATE OR REPLACE FUNCTION public.reenroll_save'), m110.indexOf('CREATE OR REPLACE FUNCTION public.enroll_commit'));
  assert.match(save, /if not \(r\.offer_key is not distinct from o\.key and r\.train_days is not distinct from v_days\) then\s+perform private\.reenroll_days_guard\(o, v_days, r\.id\);/);
  assert.ok(save.indexOf('reenroll_days_guard') > save.indexOf("elsif p_step = 'equipe'") && save.indexOf('reenroll_days_guard') < save.indexOf('update public.reenrollments set asaas_payment_id'), 'confere antes de gravar a turma');
  const commit = m110.slice(m110.indexOf('CREATE OR REPLACE FUNCTION public.enroll_commit'));
  assert.ok(commit.indexOf('team_days_guard') < commit.indexOf('insert into public.athletes'), 'confere antes de criar o atleta');
  assert.match(m110, /grant execute on function public\.enroll_day_vagas\(uuid, int\) to service_role/);
  assert.match(m110, /revoke all on function public\.enroll_day_vagas\(uuid, int\) from public, anon, authenticated/);
});

test('ROLLBACK 109 e 110 restauram as definições anteriores', async () => {
  const r110 = readFileSync('supabase/migrations/ROLLBACK_110.sql', 'utf8'), r109 = readFileSync('supabase/migrations/ROLLBACK_109.sql', 'utf8');
  assert.doesNotMatch(r110, /perform private\.(team|reenroll)_days_guard/, 'sem a trava');
  assert.match(r110, /r\.status = 'concluida' and ro\.slot_group = o\.slot_group/, 'vagas antigas, só informativas');
  assert.match(r109, /precisa de exatamente % dia\(s\) da semana/);
});

// ─── 111: vagas por treino editáveis e atletas previstos (por equipe e por plano) ───
test('111: previstos por equipe e por plano vêm da mesma lista da trava; vagas editáveis valem para planos novos', async () => {
  const m111 = readFileSync('supabase/migrations/111_vagas_e_previstos.sql', 'utf8');
  const before = await one(`select private.team_day_free($1, 2027)`, [ARM]);
  await db.exec(m111);
  assert.deepEqual(await one(`select private.team_day_free($1, 2027)`, [ARM]), before, 'contagem por dia igual à da 110');
  const v = (await one(`select public.billing_team_day_load(2027)`))[ARM];
  const seats = await q(`select offer_key, confirmed from private.team_seats($1, 2027)`, [ARM]);
  assert.equal(v.confirmed + v.reserved, seats.length);
  assert.equal(v.plans['armstrong-3x-2027'].confirmed, 10);
  assert.equal(v.plans['armstrong-1x-2027'].confirmed, 10, '9 da rematrícula + a matrícula paga pelo chat (1x)');
  assert.equal(v.plans['armstrong-1x-2027'].reserved, 1, 'matrícula do zero em andamento');
  // Vagas por treino: 30 libera o sábado; plano novo herda 30
  const r = await one(`select public.billing_team_capacity_save(2027, $1, 30)`, [ARM]);
  assert.equal(r.capacity, 30); assert.equal(r.free['6'], 30 - 24);
  await q(`insert into public.reenroll_offers(key, season, team_id, freq, weekdays, day_options) values ('armstrong-4x-2027', 2027, $1, '4x por semana', '{1,3,6}', '{seg,qua,sab}')`, [ARM]);
  assert.equal(await one(`select capacity from public.reenroll_offers where key = 'armstrong-4x-2027'`), 30);
  await assert.rejects(q(`select public.billing_team_capacity_save(2027, $1, 0)`, [ARM]), /de 1 a 200/);
  await assert.rejects(q(`select public.billing_team_capacity_save(2027, gen_random_uuid(), 20)`), /Cadastre os planos/);
  assert.match(m111, /'plans',\s+jsonb_build_object\('what', 'capacity'/, 'ação aceita pelo registro de auditoria');
  await db.exec(readFileSync('supabase/migrations/ROLLBACK_111.sql', 'utf8'));
  await db.exec(m111);
});
