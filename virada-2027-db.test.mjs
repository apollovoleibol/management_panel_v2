// Virada antecipada para 2027 e recesso — migração 129 em PostgreSQL descartável (PGlite). Uso: node virada-2027-db.test.mjs
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
const T1 = '11111111-0000-4000-8000-000000000001', T2 = '11111111-0000-4000-8000-000000000002';
await db.exec(`
create role anon; create role authenticated; create schema private;
create table public.seasons(year smallint primary key, starts_on date, ends_on date, grace_until date, trainings_from date, trainings_until date);
insert into public.seasons values (2026, '2026-01-01', '2026-12-31', null, null, '2026-12-12'), (2027, '2027-01-01', '2027-12-31', '2027-01-31', '2027-01-16', null);
create table public.teams(id uuid primary key, name text, is_active boolean, training_schedule jsonb);
-- T1: segunda e quarta; T2: sábado, volta em 26/01/2027 (data própria)
insert into public.teams values ('${T1}', 'Equipe 1', true, '[{"day":1,"start":"18:00","end":"20:00"},{"day":3,"start":"18:00","end":"20:00"}]'),
                                ('${T2}', 'Equipe 2', true, '[{"day":6,"start":"09:00","end":"11:00"}]');
create table public.team_season_schedules(team_id uuid, season smallint, schedule jsonb, active boolean, primary key (team_id, season));
insert into public.team_season_schedules values ('${T1}', 2027, '[{"day":2,"start":"19:00","end":"21:00"}]', true);
create table public.team_cycles(team_id uuid, season smallint, starts_on date, ends_on date, primary key (team_id, season));
insert into public.team_cycles values ('${T2}', 2027, '2027-01-26', null);
create function private.team_cycle_bounds(p_team uuid, p_season smallint) returns table(starts_on date, ends_on date) language sql stable as $$
  select coalesce(c.starts_on, s.trainings_from), coalesce(c.ends_on, s.trainings_until)
    from (select 1) x left join public.seasons s on s.year = p_season left join public.team_cycles c on c.team_id = p_team and c.season = p_season $$;
create table public.v2_training_cancellations(team_id uuid, training_date date);
create table public.attendance(log_id uuid); create table public.v2_training_substitutes(team_id uuid, training_date date, substitute_id uuid);
create table public.team_coaches(team_id uuid, coach_id uuid, is_head boolean); create table public.profiles(id uuid, full_name text, is_active boolean);
alter table public.teams add column color_hex text;
create function private.v2_today() returns date language sql stable as $$ select date '2026-12-18' $$;
create function private.v2_role() returns text language sql stable as $$ select 'coach' $$;
create function private.v2_main_log(uuid, date) returns uuid language sql stable as $$ select null::uuid $$;
create table public.app_user(uid uuid); insert into public.app_user values ('cccccccc-0000-4000-8000-000000000001');
create schema auth; create function auth.uid() returns uuid language sql stable as $$ select uid from public.app_user $$;
create table public.v2_training_changes(id uuid default gen_random_uuid(), team_id uuid, training_date date, kind text, start_time time, end_time time);
create table public.tasks(id uuid primary key default gen_random_uuid(), n serial, title text, status text check (status in ('pending','in_progress','completed','cancelled')), created_at timestamptz default now(), updated_at timestamptz);
insert into public.tasks(title, status, created_at) values ('Chamada pendente: Equipe 1 (16/12)', 'pending', '2026-12-17T12:00:00Z'),
  ('Chamada pendente: Equipe 2 (21/11)', 'pending', '2026-11-22T12:00:00Z'), ('Feita', 'completed', '2026-11-01T12:00:00Z');`);
await db.exec(readFileSync(new URL('./supabase/migrations/129_virada_antecipada_2027.sql', import.meta.url), 'utf8'));
const q = async (sql, ...p) => (await db.query(sql, p)).rows;
const grade = async (team, d) => (await q(`select private.team_grade($1, $2::date) g`, team, d))[0].g;
const slots = async (team, d) => (await q(`select * from private.portal_team_slots($1, $2::date)`, team, d)).map(r => r.start_time);

// 2026 termina em 16/12: treinos de 14 a 16/12 continuam, 17/12 em diante é recesso
assert.equal((await q(`select trainings_until::text u from public.seasons where year = 2026`))[0].u, '2026-12-16');
assert.equal((await grade(T1, '2026-12-16')).length, 2, '16/12 ainda tem treino');
assert.deepEqual(await grade(T1, '2026-12-21'), [], 'recesso de dezembro');
assert.deepEqual(await grade(T1, '2027-01-11'), [], 'recesso de janeiro');
// volta geral 16/01 com a grade de 2027; equipe com data própria volta em 26/01
assert.deepEqual((await grade(T1, '2027-01-19')).map(s => s.day), [2], 'grade do ciclo 2027');
assert.deepEqual(await grade(T2, '2027-01-23'), [], 'equipe 2 ainda em recesso');
assert.equal((await grade(T2, '2027-01-30')).length, 1, 'equipe 2 voltou');
// aviso de véspera: nada no recesso, só treino extra lançado à mão; normal depois da volta
assert.deepEqual(await slots(T1, '2026-12-21'), []);
await db.exec(`insert into public.v2_training_changes(team_id, training_date, kind, start_time, end_time) values ('${T1}', '2026-12-21', 'extra', '10:00', '11:00')`);
assert.deepEqual(await slots(T1, '2026-12-21'), ['10:00'], 'extra no recesso continua');
assert.deepEqual(await slots(T1, '2027-01-19'), ['19:00']);
await db.exec(`insert into public.v2_training_cancellations values ('${T1}', '2027-01-19')`);
assert.deepEqual(await slots(T1, '2027-01-19'), [], 'cancelado continua cancelado');
// chamadas liberadas: em 18/12 a janela (16 a 18/12) começa na abertura do ciclo 2027 (17/12); 16/12 não aparece
await db.exec(`create or replace function private.v2_trainings(p_from date, p_to date) returns table(team_id uuid, training_date date, start_time time, end_time time, minutes int, source text, cancelled boolean)
  language sql stable as $$ select '${T1}'::uuid, d::date, '18:00'::time, '20:00'::time, 120, 'grade', false from generate_series(p_from, p_to, interval '1 day') d $$`);
assert.deepEqual(JSON.parse((await q(`select public.manager_open_trainings()::text r`))[0].r).map(x => x.date), ['2026-12-18', '2026-12-17']);
// tarefas abertas canceladas e guardadas para o rollback; concluídas intactas
assert.equal((await q(`select count(*)::int n from private.virada_2027_tasks`))[0].n, 2);
assert.deepEqual((await q(`select status from public.tasks order by n`)).map(r => r.status), ['cancelled', 'cancelled', 'completed']);
// ciclo em andamento: o maior entre o ano de Brasília e o último ciclo aberto
await db.exec(`update public.seasons set opens_on = (now() at time zone 'America/Sao_Paulo')::date where year = 2027`);
assert.equal((await q(`select private.current_season_year() y`))[0].y, Math.max(2027, new Date().getFullYear()));
await db.exec(`update public.seasons set opens_on = (now() at time zone 'America/Sao_Paulo')::date + 1 where year = 2027`);
const cal = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric' }).format(new Date()));
assert.equal((await q(`select private.current_season_year() y`))[0].y, cal, 'antes de abrir, vale o ano de Brasília');
// ROLLBACK_129 devolve tudo
await db.exec(readFileSync(new URL('./supabase/migrations/ROLLBACK_129.sql', import.meta.url), 'utf8'));
assert.deepEqual((await q(`select status from public.tasks order by n`)).map(r => r.status), ['pending', 'pending', 'completed']);
assert.equal((await grade(T1, '2026-12-21')).length, 2, 'grade volta a ignorar o recesso');
assert.equal((await q(`select trainings_until::text u from public.seasons where year = 2026`))[0].u, '2026-12-12');
console.log('virada-2027-db: ok');
