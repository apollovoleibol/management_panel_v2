// Competições do técnico e adversários — migração 119 em PostgreSQL descartável (PGlite). Uso: node competicoes-db.test.mjs
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
const ADMIN = 'bbbbbbbb-0000-4000-8000-000000000001', C1 = 'cccccccc-0000-4000-8000-000000000001', C2 = 'cccccccc-0000-4000-8000-000000000002';
await db.exec(`
create role anon; create role authenticated;
create schema private; create schema auth;
create table auth.users(id uuid primary key);
create table public.app_user(uid uuid); insert into public.app_user values (null);
create function auth.uid() returns uuid language sql stable as $$ select uid from public.app_user $$;
create table public.profiles(id uuid primary key, full_name text, role text, is_active boolean default true);
create table public.teams(id uuid primary key default gen_random_uuid(), name text);
create table public.team_coaches(team_id uuid, coach_id uuid);
create function public.is_admin() returns boolean language sql stable as $$ select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') $$;
create function private.v2_role() returns text language sql stable as $$ select role from public.profiles where id = auth.uid() and is_active $$;
create table public.competitions(id uuid primary key default gen_random_uuid(), team_id uuid not null references public.teams(id), name text not null, round text, opponent text,
  scheduled_at timestamptz not null, competition_type text default 'game', status text default 'upcoming');
create table public.competition_results(id uuid primary key default gen_random_uuid(), competition_id uuid references public.competitions(id), outcome text);
alter table public.competitions enable row level security;
create policy competitions_select on public.competitions for select using (public.is_admin() or exists (select 1 from public.team_coaches tc where tc.team_id = competitions.team_id and tc.coach_id = auth.uid()));
create policy competitions_admin_all on public.competitions for all using (public.is_admin());
grant usage on schema public, private, auth to authenticated; grant select on public.app_user to authenticated; grant select, insert, update, delete on public.competitions, public.competition_results to authenticated; grant select on public.teams, public.team_coaches, public.profiles to authenticated;
insert into auth.users values ('${ADMIN}'), ('${C1}'), ('${C2}');
insert into public.profiles values ('${ADMIN}', 'Admin', 'admin', true), ('${C1}', 'Técnico Um', 'coach', true), ('${C2}', 'Técnico Dois', 'coach', true);
`);
const [{ id: T1 }] = (await db.query(`insert into public.teams(name) values ('Johnson') returning id`)).rows;
const [{ id: T2 }] = (await db.query(`insert into public.teams(name) values ('Aldrin') returning id`)).rows;
await db.query(`insert into public.team_coaches values ($1, $2), ($3, $4)`, [T1, C1, T2, C2]);
// jogo antigo, antes da migração
await db.query(`insert into public.competitions(team_id, name, opponent, scheduled_at) values ($1, 'Copa', '  Pinheiros   ', '2027-03-01T12:00:00Z')`, [T1]);
await db.exec(readFileSync(new URL('./supabase/migrations/119_competicoes_tecnico_e_adversarios.sql', import.meta.url), 'utf8'));

const as = async (uid, role = 'authenticated') => { await db.exec(`reset role; update public.app_user set uid = ${uid ? `'${uid}'` : 'null'}; set role ${uid ? role : 'anon'}`); };
const q = async (sql, ...p) => (await db.query(sql, p)).rows;
const fails = async (fn, re) => { try { await fn(); } catch (e) { assert.match(e.message, re); return; } assert.fail('deveria falhar: ' + re); };
const add = (team, opp, at = '2027-04-01T12:00:00Z', status = 'upcoming') => q(`insert into public.competitions(team_id, name, opponent, scheduled_at, status) values ($1, 'Copa', $2, $3, $4) returning id, opponent, opponent_id`, team, opp, at, status);

// Jogo antigo entrou na lista com a grafia limpa
await db.exec('reset role');
assert.deepEqual((await q(`select opponent from public.competitions`)).map(r => r.opponent), ['Pinheiros']);

// Técnico cria na própria equipe; não na dos outros; nem como concluída
await as(C1);
const a = (await add(T1, 'PINHEIROS'))[0];
assert.equal(a.opponent, 'Pinheiros', 'reaproveita a grafia já salva');
await fails(() => add(T2, 'Sesi'), /row-level security/);
await fails(() => add(T1, 'Sesi', '2027-04-02T12:00:00Z', 'completed'), /row-level security/);
assert.equal((await q(`update public.competitions set round = '1ª' where team_id = $1 returning id`, T1)).length, 3 - 1, 'técnico edita a própria equipe (2 jogos até aqui)');
assert.equal((await q(`update public.competitions set round = '1ª' where team_id = $1 returning id`, T2)).length, 0, 'e não a dos outros');
await fails(() => q(`update public.competitions set team_id = $1 where team_id = $2`, T2, T1), /row-level security/);
assert.equal((await q(`update public.competitions set opponent = 'PINHEIROS ' where opponent = 'Pinheiros' returning opponent`)).every(r => r.opponent === 'Pinheiros'), true, 'editar o adversário mantém a grafia salva');
assert.equal((await q(`delete from public.competitions where team_id = $1 returning id`, T1)).length, 0, 'técnico não exclui');
await fails(() => q(`select * from public.competition_opponents`), /permission denied/);

// Mesmo adversário com acento, caixa ou espaço diferente conta como um só
await add(T1, 'pinheiros ', '2027-05-01T12:00:00Z'); await add(T1, 'Sesi São Paulo', '2027-05-02T12:00:00Z'); await add(T1, 'sesi sao  paulo', '2027-05-03T12:00:00Z');
const semOpp = (await q(`insert into public.competitions(team_id, name, opponent, scheduled_at) values ($1, 'Copa', '   ', '2027-06-01T12:00:00Z') returning opponent, opponent_id`, T1))[0];
assert.deepEqual(semOpp, { opponent: null, opponent_id: null });

// A lista de sugestões é do clube todo; o técnico da outra equipe também vê
await as(C2);
assert.deepEqual((await q(`select public.manager_opponent_names() r`))[0].r, ['Pinheiros', 'Sesi São Paulo']);
await fails(() => q(`select public.manager_opponent_games($1, 2027)`, T1), /Equipe sem acesso/);

// Contagem do ciclo: jogos por adversário (cancelado não conta), com vitórias e derrotas
await as(ADMIN);
const jogos = (await q(`select id, opponent from public.competitions where opponent = 'Pinheiros' order by scheduled_at`));
assert.equal(jogos.length, 3);
await q(`insert into public.competition_results(competition_id, outcome) values ($1, 'win'), ($2, 'loss')`, jogos[0].id, jogos[1].id);
await add(T1, 'Pinheiros', '2027-07-01T12:00:00Z', 'cancelled'); await add(T1, 'Pinheiros', '2026-12-31T12:00:00Z');
const r = (await q(`select public.manager_opponent_games($1, 2027) r`, T1))[0].r;
assert.deepEqual(r, [{ opponent: 'Pinheiros', games: 3, played: 2, wins: 1, losses: 1 }, { opponent: 'Sesi São Paulo', games: 2, played: 0, wins: 0, losses: 0 }]);
await as(null);
await fails(() => q(`select public.manager_opponent_names()`), /permission denied|Acesso negado/);
console.log('competicoes-db: ok');
