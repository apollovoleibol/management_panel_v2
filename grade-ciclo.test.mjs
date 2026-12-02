// Migração 067 (grade de treinos por ciclo) em PostgreSQL descartável (PGlite).
// Uso: instalar @electric-sql/pglite em .verification e rodar `node grade-ciclo.test.mjs`.
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
const ADMIN = '00000000-0000-4000-8000-000000000001', COACH = '00000000-0000-4000-8000-000000000002';
const TEAM = n => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
await db.exec(`
create role anon; create role authenticated; create schema private; create schema auth;
grant usage on schema public, private, auth to anon, authenticated;
create table public.app_user(uid uuid); insert into public.app_user values (null);
grant select on public.app_user to anon, authenticated;
create function auth.uid() returns uuid language sql stable security definer as $$ select uid from public.app_user $$;
create table public.roles(uid uuid, role text, can_edit boolean default false);
insert into public.roles values ('${ADMIN}', 'admin', true), ('${COACH}', 'coach', false);
create function private.v2_role() returns text language sql stable security definer as $$ select role from public.roles where uid = auth.uid() $$;
create function private.v2_can(p_page text, p_mode text default 'view') returns boolean language sql stable security definer as $$
  select coalesce((select p_mode = 'view' or can_edit from public.roles where uid = auth.uid()), false) $$;
create function public.is_admin() returns boolean language sql stable security definer as $$ select private.v2_role() = 'admin' $$;
create table public.teams(id uuid primary key, name text, is_active boolean default true, training_schedule jsonb, training_duration_min integer, available_for_booking boolean default true);
create table public.athletes(id uuid primary key default gen_random_uuid(), team_id uuid, is_active boolean default true);
create table public.reenrollments(athlete_id uuid, season smallint, status text, team_2027_id uuid);
create table public.reenroll_offers(key text primary key, team_id uuid);
create table public.v2_training_changes(id uuid default gen_random_uuid(), team_id uuid, training_date date, kind text, start_time time, end_time time, makeup_for date);
create table public.v2_training_cancellations(team_id uuid, training_date date);
`);
// v2_slot_end vem da 048 (o resto da 048 depende de tabelas que este teste não precisa)
const m048 = readFileSync('supabase/migrations/048_training_exceptions.sql', 'utf8');
const i = m048.indexOf('create or replace function private.v2_slot_end');
await db.exec(m048.slice(i, m048.indexOf('\n$$;', i) + 4));
await db.exec(readFileSync('supabase/migrations/064_ciclos_anuais.sql', 'utf8'));

const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const as = uid => db.query('update public.app_user set uid = $1', [uid]);
const OFFERS = ['escolinha-b', 'escolinha-c', 'pre-equipe', 'sub-17-18-m', 'sub-16-17-f', 'johnson', 'escolinha-d', 'pre-equipe-b', 'sub-15-16-f',
  'sub-15-16-m', 'aldrin', 'borman', 'collins', 'hopper', 'armstrong', 'adulto-misto-seg-qua', 'adulto-misto-sex'];
// escolinha-c-1x, armstrong-1x e -2x dividem a equipe da turma principal; as duas do adulto misto dividem uma equipe
const teamOf = k => TEAM({ 'escolinha-c-1x': 2, 'armstrong-1x': 15, 'armstrong-2x': 15, 'adulto-misto-sex': 16 }[k] ?? (OFFERS.indexOf(k) + 1));
for (const k of [...OFFERS, 'escolinha-c-1x', 'armstrong-1x', 'armstrong-2x']) {
  await db.query(`insert into public.teams(id, name, training_schedule) values ($1, $2, '[{"day":1,"start":"18:00","end":"19:00"}]') on conflict do nothing`, [teamOf(k), k]);
}
await db.exec(`insert into public.teams(id, name, training_schedule) values ('${TEAM(99)}', 'Sem 2027', '[{"day":3,"start":"20:00","end":"22:00"}]')`);
for (const k of [...OFFERS, 'escolinha-c-1x', 'armstrong-1x', 'armstrong-2x']) await db.query(`insert into public.reenroll_offers values ($1, $2)`, [k, teamOf(k)]);
await db.exec(readFileSync('supabase/migrations/067_grade_por_ciclo_2027.sql', 'utf8'));

const grade = async (team, date) => (await q(`select private.team_grade($1, $2::date) as g`, [team, date]))[0].g;
const slots = g => g.map(s => `${s.day} ${s.start}-${s.end}`);

// 2026 não muda: vale teams.training_schedule
assert.deepEqual(slots(await grade(teamOf('aldrin'), '2026-06-06')), ['1 18:00-19:00'], 'datas de 2026 usam a grade de teams');
// 2027 usa a grade do ciclo
const expected = {
  'escolinha-b': ['6 13:30-14:30'], 'escolinha-c': ['2 18:00-19:00', '5 18:00-19:00'], 'pre-equipe': ['6 12:30-13:30'],
  'sub-17-18-m': ['2 16:30-18:00', '4 16:30-18:00'], 'sub-16-17-f': ['2 15:00-16:30', '4 15:00-16:30', '5 15:00-16:30'], johnson: ['6 10:30-12:30'],
  'pre-equipe-b': ['2 17:00-18:00', '4 17:00-18:00'], 'sub-15-16-f': ['1 14:00-15:30', '3 14:00-15:30'], 'sub-15-16-m': ['2 15:30-17:00', '4 15:30-17:00'],
  'adulto-misto-seg-qua': ['1 10:00-11:00', '3 10:00-11:00', '5 15:00-16:00'],
  aldrin: ['6 10:15-12:15'], borman: ['6 12:15-14:15'], collins: ['5 20:00-22:00'], hopper: ['3 20:00-22:00'],
  armstrong: ['1 19:00-20:00', '3 19:00-20:00', '6 09:00-10:15']
};
for (const [k, want] of Object.entries(expected)) assert.deepEqual(slots(await grade(teamOf(k), '2027-03-02')), want, `grade 2027 de ${k}`);
assert.deepEqual(slots(await grade(TEAM(99), '2027-03-02')), ['3 20:00-22:00'], 'equipe sem linha em 2027 usa teams.training_schedule');
// Escolinha D não treina em 2027, mas a equipe continua existindo e treina em 2026
assert.deepEqual(await grade(teamOf('escolinha-d'), '2027-03-02'), [], 'Escolinha D sem treinos em 2027');
assert.deepEqual(slots(await grade(teamOf('escolinha-d'), '2026-11-03')), ['1 18:00-19:00'], 'Escolinha D ainda treina em 2026');
// Idempotente
await db.exec(readFileSync('supabase/migrations/067_grade_por_ciclo_2027.sql', 'utf8'));
assert.equal((await q(`select count(*)::int n from public.team_season_schedules`))[0].n, Object.keys(expected).length + 1, 'uma linha por equipe + a Escolinha D');

// Treinos efetivos: a mesma semana em 2026 e em 2027
const tr = async (a, b) => (await q(`select team_id, training_date::text d, start_time::text s from private.v2_trainings($1::date, $2::date) where team_id = $3 order by 2`, [a, b, teamOf('sub-16-17-f')]));
assert.equal((await tr('2026-11-30', '2026-12-06')).length, 1, 'semana de 2026: grade antiga (segunda)');
assert.deepEqual((await tr('2027-03-01', '2027-03-07')).map(r => r.d), ['2027-03-02', '2027-03-04', '2027-03-05'], 'semana de 2027: terça, quinta e sexta');
assert.equal((await q(`select private.v2_grade_minutes($1, '2027-03-05'::date) as m`, [teamOf('sub-16-17-f')]))[0].m, 90, 'minutos da grade na sexta de 2027');
assert.equal((await q(`select private.v2_grade_minutes($1, '2026-12-04'::date) as m`, [teamOf('sub-16-17-f')]))[0].m, 0, 'sexta de 2026 não tinha treino');
// Escolinha D: nenhum treino em 2027
assert.equal((await q(`select count(*)::int n from private.v2_trainings('2027-03-01', '2027-03-31') where team_id = $1`, [teamOf('escolinha-d')]))[0].n, 0);

// Permissões: leitura aberta, escrita só da administração (ou coordenação com edição de equipes)
await as(null);
await db.exec('set role anon');
assert.ok((await q(`select count(*)::int n from public.team_season_schedules`))[0].n > 0, 'o chatbot (anon) lê a grade');
await assert.rejects(db.query(`update public.team_season_schedules set active = false`), /permission denied/);
await db.exec('reset role');
await as(COACH); await db.exec('set role authenticated');
const upd = await db.query(`update public.team_season_schedules set active = false returning team_id`);
assert.equal(upd.rows.length, 0, 'técnico não altera a grade (RLS)');
await db.exec('reset role');
await as(ADMIN); await db.exec('set role authenticated');
const ok = await db.query(`update public.team_season_schedules set schedule = '[{"day":2,"start":"17:00","end":"18:00"}]' where team_id = $1 and season = 2027 returning updated_by`, [teamOf('johnson')]);
assert.equal(ok.rows.length, 1, 'administrador altera a grade do ciclo');
assert.equal(ok.rows[0].updated_by, ADMIN, 'quem alterou fica registrado');
await db.exec('reset role');


// ─── Gatilho: teams.training_schedule = grade do ciclo atual (a partir de 2027) ───
const setYear = y => db.exec(`create or replace function private.current_season_year() returns smallint language sql stable as $$ select ${y}::smallint $$`);
await setYear(2026);
const T_ALDRIN = teamOf('aldrin');
await db.query(`update public.teams set training_schedule = '[{"day":1,"start":"18:00","end":"19:00"},{"day":3,"start":"18:00","end":"19:00"}]' where id = $1`, [T_ALDRIN]);
assert.equal((await q(`select count(*)::int n from public.team_season_schedules where team_id = $1 and season = 2026`, [T_ALDRIN]))[0].n, 0, 'em 2026 o gatilho não cria linhas');
await setYear(2027);
// Antes da virada: editar teams.training_schedule sem seguir a linha do ciclo é recusado (a grade semeada não se perde)
await assert.rejects(db.query(`update public.teams set training_schedule = '[{"day":4,"start":"19:00","end":"21:00"}]' where id = $1`, [T_ALDRIN]), /season_rollover/, 'edição que ignora a grade do ciclo é recusada');
assert.deepEqual(slots(await grade(T_ALDRIN, '2027-03-06')), ['6 10:15-12:15'], 'grade semeada intacta');
// Caminho do Huddle: grava a linha do ciclo e depois teams, com o mesmo valor
await db.query(`update public.team_season_schedules set schedule = '[{"day":4,"start":"19:00","end":"21:00"}]' where team_id = $1 and season = 2027`, [T_ALDRIN]);
await db.query(`update public.teams set training_schedule = '[{"day":4,"start":"19:00","end":"21:00"}]' where id = $1`, [T_ALDRIN]);
assert.deepEqual(slots(await grade(T_ALDRIN, '2026-06-06')), ['1 18:00-19:00', '3 18:00-19:00'], '2026 guardado com a grade que valia (arquivo protegido)');
assert.deepEqual(slots(await grade(T_ALDRIN, '2027-03-04')), ['4 19:00-21:00'], 'a grade nova é a do ciclo 2027');
// Com teams igual à linha, uma nova edição direta em teams (Manager App) é aceita e acompanha a linha
await db.query(`update public.teams set training_schedule = '[{"day":5,"start":"19:00","end":"21:00"}]' where id = $1`, [T_ALDRIN]);
assert.deepEqual(slots(await grade(T_ALDRIN, '2026-06-06')), ['1 18:00-19:00', '3 18:00-19:00'], 'uma segunda mudança não sobrescreve 2026');
assert.deepEqual(slots(await grade(T_ALDRIN, '2027-03-05')), ['5 19:00-21:00']);
// volta ao que a semeadura definiu, para o teste da virada
await db.query(`update public.team_season_schedules set schedule = '[{"day":6,"start":"10:15","end":"12:15"}]' where team_id = $1 and season = 2027`, [T_ALDRIN]);
await db.query(`update public.teams set training_schedule = '[{"day":1,"start":"18:00","end":"19:00"}]' where id = $1`, [T_ALDRIN]).catch(() => {}); // recusado de propósito: teams fica como está

// ─── Virada de ciclo (068) ───
await db.exec(readFileSync('supabase/migrations/068_virada_de_ciclo.sql', 'utf8'));
const A = n => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TNEW = teamOf('sub-15-16-m');
await db.query(`update public.teams set available_for_booking = false where id = $1`, [TNEW]);
// 1 e 5 mudam de equipe; 2 já está na equipe escolhida; 3 recusou; 4 está inativo
for (const [id, team, active] of [[1, 'pre-equipe', true], [2, 'pre-equipe', true], [3, 'pre-equipe', true], [4, 'pre-equipe', false], [5, 'escolinha-d', true], [6, 'escolinha-d', true]])
  await db.query(`insert into public.athletes(id, team_id, is_active) values ($1, $2, $3)`, [A(id), teamOf(team), active]);
for (const [id, status, team] of [[1, 'concluida', 'pre-equipe-b'], [2, 'concluida', 'pre-equipe'], [3, 'declinada', 'pre-equipe-b'], [4, 'concluida', 'pre-equipe-b'], [5, 'concluida', 'pre-equipe-b']])
  await db.query(`insert into public.reenrollments values ($1, 2027, $2, $3)`, [A(id), status, teamOf(team)]);

const dry = (await q(`select public.season_rollover(2027::smallint) as r`))[0].r;
assert.equal(dry.applied, false, 'ensaio não aplica');
assert.equal(dry.counts.athletes_moved, 2, 'moveria os atletas 1 e 5');
assert.deepEqual(dry.athletes_moved.map(m => m.athlete_id).sort(), [A(1), A(5)]);
assert.ok(dry.hidden_from_booking.some(t => t.team_id === TNEW), 'lista equipe nova fora do agendamento');
assert.equal((await q(`select team_id from public.athletes where id = $1`, [A(1)]))[0].team_id, teamOf('pre-equipe'), 'ensaio não mexeu em nada');
assert.equal((await q(`select count(*)::int n from public.season_rollovers`))[0].n, 0, 'ensaio não registra');

await setYear(2026);
await assert.rejects(db.query(`select public.season_rollover(2027::smallint, true)`), /ainda não começou/, 'antes de 2027 não aplica sem p_force');
await setYear(2027);

const done = (await q(`select public.season_rollover(2027::smallint, true) as r`))[0].r;
assert.equal(done.applied, true);
const teamOfAthlete = async n => (await q(`select team_id from public.athletes where id = $1`, [A(n)]))[0].team_id;
assert.equal(await teamOfAthlete(1), teamOf('pre-equipe-b'), 'atleta com rematrícula concluída foi para a equipe escolhida');
assert.equal(await teamOfAthlete(5), teamOf('pre-equipe-b'), 'atleta da Escolinha D também');
assert.equal(await teamOfAthlete(3), teamOf('pre-equipe'), 'quem recusou não é movido');
assert.equal(await teamOfAthlete(4), teamOf('pre-equipe'), 'atleta inativo não é movido');
assert.equal(done.inactivation_blocked[0].athletes, 1, 'Escolinha D tem 1 atleta ativo sem rematrícula: não é inativada');
assert.equal((await q(`select is_active from public.teams where id = $1`, [teamOf('escolinha-d')]))[0].is_active, true, 'equipe com atleta ativo não é inativada');
await db.query(`update public.athletes set is_active = false where id = $1`, [A(6)]);
const second = (await q(`select public.season_rollover(2027::smallint, true) as r`))[0].r;
assert.equal(second.counts.inactivated, 1, 'sem atletas ativos, a Escolinha D é inativada');
assert.equal((await q(`select is_active from public.teams where id = $1`, [teamOf('escolinha-d')]))[0].is_active, false, 'Escolinha D inativa');
assert.ok(Array.isArray(done.teams_without_cycle_grade), 'lista equipes ativas sem grade no ciclo');
assert.deepEqual(slots((await q(`select training_schedule s from public.teams where id = $1`, [T_ALDRIN]))[0].s), ['6 10:15-12:15'], 'teams.training_schedule = grade do ciclo');
assert.deepEqual(slots(await grade(T_ALDRIN, '2026-06-06')), ['1 18:00-19:00', '3 18:00-19:00'], '2026 continua com a grade antiga depois da virada');
assert.equal((await q(`select count(*)::int n from public.season_rollovers`))[0].n, 2, 'cada aplicação registrada');
const again = (await q(`select public.season_rollover(2027::smallint, true) as r`))[0].r;
assert.equal(again.counts.grades + again.counts.inactivated + again.counts.athletes_moved, 0, 'idempotente: segunda aplicação não muda nada');
await db.exec('set role anon');
await assert.rejects(db.query(`select public.season_rollover(2027::smallint)`), /permission denied/, 'anônimo não executa');
await db.exec('reset role');

console.log('Grade por ciclo: 2026 intacta, grade 2027 das 15 equipes, Escolinha D sem treinos, treinos efetivos pela data, permissões, gatilho do ciclo atual e rotina da virada passaram.');
