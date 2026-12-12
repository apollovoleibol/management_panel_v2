// Convocação (rascunho, app, e-mail) — migração 120 em PostgreSQL descartável (PGlite). Uso: node convocacao-db.test.mjs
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
create table public.profiles(id uuid primary key, role text, is_active boolean default true, full_name text, phone text, email text);
create table public.teams(id uuid primary key default gen_random_uuid(), name text, gender text);
create table public.team_coaches(team_id uuid, coach_id uuid);
create function public.is_admin() returns boolean language sql stable as $$ select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') $$;
create table public.athletes(id uuid primary key default gen_random_uuid(), team_id uuid, full_name text, position text, email text, parent_email text, is_active boolean default true);
create table public.reenrollments(id uuid primary key default gen_random_uuid(), athlete_id uuid, position text, created_at timestamptz default now());
create table public.competitions(id uuid primary key default gen_random_uuid(), team_id uuid, name text, opponent text, round text, venue_name text, venue_address text,
  scheduled_at timestamptz, competition_type text default 'game', status text default 'upcoming');
create table public.v2_competition_callups(competition_id uuid, athlete_id uuid, position text, called_by uuid, called_at timestamptz default now(), primary key (competition_id, athlete_id));
create table public.avisos(athlete_id uuid, chave text unique);
-- o aviso do Atleta Apollo (096) dispara na gravação e não repete para quem já recebeu
create function public.stub_notify() returns trigger language plpgsql as $$ begin insert into public.avisos values (new.athlete_id, new.competition_id || ':' || new.athlete_id) on conflict do nothing; return new; end $$;
create trigger t after insert on public.v2_competition_callups for each row execute function public.stub_notify();
insert into auth.users values ('${ADMIN}'), ('${C1}'), ('${C2}');
insert into public.profiles values ('${ADMIN}', 'admin', true, 'Admin', null, null), ('${C1}', 'coach', true, 'Carlos Técnico Silva', ' (41) 99999-0000 ', 'carlos@apollo.com'), ('${C2}', 'coach', true, 'Dora Dois', '', null);
`);
await db.exec(readFileSync(new URL('./supabase/migrations/120_convocacao_rascunho_app_email.sql', import.meta.url), 'utf8'));
await db.exec(readFileSync(new URL('./supabase/migrations/121_convocacao_genero_equipe.sql', import.meta.url), 'utf8'));
await db.exec(`grant usage on schema public, private to authenticated`);

const as = async uid => { await db.exec(`reset role; update public.app_user set uid = ${uid ? `'${uid}'` : 'null'}`); };
const q = async (sql, ...p) => (await db.query(sql, p)).rows;
const fails = async (fn, re) => { try { await fn(); } catch (e) { assert.match(e.message, re); return; } assert.fail('deveria falhar: ' + re); };
const [{ id: T1 }] = await q(`insert into public.teams(name, gender) values ('Johnson', 'F') returning id`);
const [{ id: T2 }] = await q(`insert into public.teams(name) values ('Aldrin') returning id`);
await q(`insert into public.team_coaches values ($1, $2), ($3, $4)`, T1, C1, T2, C2);
const ath = async (name, pos, email, parent, team = T1, active = true) => (await q(`insert into public.athletes(team_id, full_name, position, email, parent_email, is_active) values ($1,$2,$3,$4,$5,$6) returning id`, team, name, pos, email, parent, active))[0].id;
const A1 = await ath('Ana Levantadora', 'Levantador', 'ana@x.com', 'pai.ana@x.com');
const A2 = await ath('Bia Sem Posição', null, 'bia@x.com', null);
const A3 = await ath('Cris Rematrícula', null, 'CRIS@x.com ', 'cris@x.com');   // e-mails iguais com caixa diferente: um só
const A4 = await ath('Dani Sem Email', 'Oposto', null, 'invalido');
const A5 = await ath('Eva Inativa', 'Central', 'eva@x.com', null, T1, false);
const AX = await ath('Outra Equipe', 'Líbero', 'x@x.com', null, T2);
await q(`insert into public.reenrollments(athlete_id, position) values ($1, 'Ponteiro'), ($1, null)`, A3);
const mk = async (name, at, opp) => (await q(`insert into public.competitions(team_id, name, opponent, scheduled_at, venue_name, venue_address, competition_type) values ($1,$2,$3,$4,'Ginásio','Rua 1','tournament') returning id`, T1, name, opp, at))[0].id;
const G1 = await mk('Copa Funcel', '2027-05-02T11:30:00Z', 'Mackenzie');
const G2 = await mk('Copa Funcel', '2027-05-02T13:30:00Z', 'Osasco');
await mk('Copa Funcel', '2027-05-03T13:30:00Z', 'Outro dia');
const call = async (uid, fn, ...p) => { await as(uid); await db.exec(`set role authenticated`); try { return (await q(`select public.${fn} r`, ...p))[0].r; } finally { await db.exec(`reset role`); } };

// Cadastro: posição do atleta, ou a da última rematrícula; ninguém de fora da equipe nem inativo
let g = await call(C1, 'manager_callup_get($1)', G1);
assert.deepEqual(g.positions, { [A1]: 'Levantador', [A3]: 'Ponteiro', [A4]: 'Oposto' });
assert.equal(g.status, 'draft'); assert.equal(g.saved, false);
await fails(() => call(C2, 'manager_callup_get($1)', G1), /Sem permissão/);

// Rascunho: guarda sem avisar ninguém, e só atletas ativos da equipe
const sel = [{ id: A1, position: 'Levantador' }, { id: A2, position: null }, { id: A5, position: 'Central' }, { id: AX, position: 'Líbero' }, { id: A1, position: 'Levantador' }];
let r = await call(C1, 'manager_callup_save($1, $2::jsonb)', G1, JSON.stringify(sel));
assert.equal(r.status, 'draft'); assert.equal(r.count, 2);
assert.equal((await q(`select count(*)::int n from public.v2_competition_callups`))[0].n, 0, 'rascunho não grava no app');
assert.equal((await q(`select count(*)::int n from public.avisos`))[0].n, 0, 'rascunho não avisa');
g = await call(C1, 'manager_callup_get($1)', G1); assert.equal(g.saved, true); assert.equal(g.selection.length, 2);
await fails(() => call(C2, 'manager_callup_save($1, $2::jsonb)', G1, '[]'), /Sem permissão/);
await fails(() => call(C1, 'manager_callup_send_app($1, $2::jsonb)', G1, '[]'), /pelo menos um atleta/);

// Enviar pelo app: grava e avisa cada convocado uma vez; depois ainda dá para editar
r = await call(C1, 'manager_callup_send_app($1, $2::jsonb)', G1, JSON.stringify([{ id: A1, position: 'Levantador' }, { id: A2, position: null }]));
assert.equal(r.status, 'app');
assert.deepEqual((await q(`select athlete_id from public.v2_competition_callups order by athlete_id`)).map(x => x.athlete_id).sort(), [A1, A2].sort());
assert.equal((await q(`select count(*)::int n from public.avisos`))[0].n, 2);
r = await call(C1, 'manager_callup_save($1, $2::jsonb)', G1, JSON.stringify([{ id: A1, position: 'Levantador' }, { id: A3, position: 'Ponteiro' }]));
assert.equal(r.status, 'app', 'editar depois do app continua no app');
assert.deepEqual((await q(`select athlete_id from public.v2_competition_callups order by athlete_id`)).map(x => x.athlete_id).sort(), [A1, A3].sort(), 'quem saiu deixa de ser convocado no app');
assert.equal((await q(`select count(*)::int n from public.avisos`))[0].n, 3, 'só o novo recebe aviso; quem já tinha não repete');
await fails(() => call(C1, 'manager_callup_discard($1)', G1), /já enviada/);

// E-mail: trava a lista e entrega destinatários (atleta e responsável) e os jogos do mesmo dia
const p = await call(C1, 'manager_callup_email_prepare($1, $2::jsonb)', G1, JSON.stringify([{ id: A1, position: 'Levantador' }, { id: A3, position: 'Ponteiro' }, { id: A4, position: 'Oposto' }]));
assert.deepEqual(p.coach, { name: 'Carlos Técnico Silva', phone: '(41) 99999-0000', email: 'carlos@apollo.com' }, 'assinatura: nome completo e telefone do técnico');
assert.equal(p.event.name, 'Copa Funcel'); assert.equal(p.event.team, 'Johnson'); assert.equal(p.event.team_gender, 'F'); assert.equal(p.event.first_game_at, '2027-05-02T11:30:00+00:00');
assert.deepEqual(p.games.map(x => x.opponent), ['Mackenzie', 'Osasco'], 'só os jogos do mesmo dia');
const by = Object.fromEntries(p.recipients.map(x => [x.athlete_id, x]));
assert.deepEqual(by[A1].emails.sort(), ['ana@x.com', 'pai.ana@x.com']);
assert.deepEqual(by[A3].emails.sort(), ['cris@x.com'], 'e-mail repetido com caixa diferente vira um só');
assert.deepEqual(by[A4].emails, [], 'e-mail inválido não vale: o técnico é avisado');
g = await call(C1, 'manager_callup_get($1)', G1); assert.equal(g.locked, true); assert.equal(g.emailed_at, null);
await fails(() => call(C1, 'manager_callup_save($1, $2::jsonb)', G1, '[]'), /não pode mais ser alterada/);
await fails(() => call(C1, 'manager_callup_send_app($1, $2::jsonb)', G1, '[]'), /não pode mais ser alterada/);
await fails(() => call(C1, 'record_callup($1, $2::jsonb)', G1, '[]'), /não pode mais ser alterada/);
// o envio falhou? dá para preparar de novo; depois de confirmado, não
await call(C1, 'manager_callup_email_prepare($1, null)', G1);
await call(C1, 'manager_callup_email_done($1, $2)', G1, 3);
g = await call(C1, 'manager_callup_get($1)', G1); assert.equal(g.email_count, 3); assert.ok(g.emailed_at);
await fails(() => call(C1, 'manager_callup_email_prepare($1, null)', G1), /já foi enviada por e-mail/);

// Rascunho se descarta; o administrador também pode convocar
await call(C1, 'manager_callup_save($1, $2::jsonb)', G2, JSON.stringify([{ id: A1, position: 'Levantador' }]));
await call(C1, 'manager_callup_discard($1)', G2);
assert.equal((await call(C1, 'manager_callup_get($1)', G2)).saved, false);
assert.equal((await call(ADMIN, 'manager_callup_save($1, $2::jsonb)', G2, JSON.stringify([{ id: A1, position: null }]))).count, 1);
await as(null);
await fails(async () => { await db.exec(`set role anon`); await q(`select public.manager_callup_get($1)`, G1); }, /permission denied/);
console.log('convocacao-db: ok');
