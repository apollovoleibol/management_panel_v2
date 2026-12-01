// Migração 060 (equipes competitivas e posições abertas) em PostgreSQL descartável.
// Uso: instalar @electric-sql/pglite em .verification e rodar `node posicoes-abertas.test.mjs`.
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
create role anon; create role authenticated;
create schema private; create schema auth; grant usage on schema auth, private to anon, authenticated;
create table public.app_user(uid uuid); insert into public.app_user values (null); grant select on public.app_user to authenticated, anon;
create function auth.uid() returns uuid language sql stable as $$ select uid from public.app_user $$;
grant execute on function auth.uid() to anon, authenticated;
create table public.teams(id uuid primary key default gen_random_uuid(), name text);
create table public.team_coaches(team_id uuid, coach_id uuid, is_head boolean);
create table public.tryouts(id uuid primary key default gen_random_uuid(), team_id uuid, status text, name text, position text, target_team text);
create table public.staff_stub(uid uuid primary key, role text, teams_edit boolean, bookings_edit boolean);
create function private.v2_role() returns text language sql stable as $$ select s.role from public.staff_stub s where s.uid = auth.uid() $$;
create function private.v2_can(p text, m text default 'view') returns boolean language sql stable as $$
  select coalesce((select case p when 'teams' then s.teams_edit when 'bookings' then s.bookings_edit else false end from public.staff_stub s where s.uid = auth.uid()), false) $$;
grant select on public.staff_stub, public.team_coaches, public.teams to authenticated, anon;
grant insert, update on public.teams to authenticated; grant insert, update on public.tryouts to anon, authenticated; grant select on public.tryouts to authenticated, anon;
`);
await db.exec(readFileSync('supabase/migrations/060_equipes_competitivas_posicoes.sql', 'utf8'));

const COMP = '11111111-1111-4111-8111-111111111111', REC = '22222222-2222-4222-8222-222222222222';
const ADMIN = 'aaaaaaaa-0000-4000-8000-000000000001', COACH = 'aaaaaaaa-0000-4000-8000-000000000002', OTHER = 'aaaaaaaa-0000-4000-8000-000000000003', DESK = 'aaaaaaaa-0000-4000-8000-000000000004', COORD = 'aaaaaaaa-0000-4000-8000-000000000005';
await db.exec(`
insert into public.teams(id, name) values ('${COMP}', 'Adulto competitivo'), ('${REC}', 'Escolinha');
insert into public.team_coaches values ('${COMP}', '${COACH}', true);
insert into public.staff_stub values ('${ADMIN}', 'admin', true, true), ('${COORD}', 'coordination', true, true), ('${DESK}', 'attendance', false, true), ('${OTHER}', 'coach', false, false);
`);
const as = async (uid, role) => db.exec(`reset role; update public.app_user set uid = ${uid ? `'${uid}'` : 'null'}; ${role ? `set role ${role}` : ''}`);
const ok = (sql, params) => db.query(sql, params);

// 1. Classificação: só administradores; sem usuário (servidor) passa
await as(COORD, 'authenticated');
await assert.rejects(ok(`update public.teams set competitive = true where id = '${COMP}'`), /administradores/);
await as(ADMIN, 'authenticated');
await ok(`update public.teams set competitive = true where id = '${COMP}'`);
await ok(`update public.teams set name = 'Adulto competitivo A' where id = '${COMP}'`);
await as(COORD, 'authenticated');
await ok(`update public.teams set name = 'Adulto competitivo' where id = '${COMP}'`);   // outras colunas seguem livres
await as(null);

// 2. Posições abertas: só técnico da equipe ou quem edita Equipes; posição válida; anônimo lê
await as(OTHER, 'authenticated');
await assert.rejects(ok(`insert into public.team_open_positions(team_id, position) values ('${COMP}', 'Líbero')`), /row-level security/);
await as(COACH, 'authenticated');
await assert.rejects(ok(`insert into public.team_open_positions(team_id, position) values ('${COMP}', 'Goleiro')`), /check/);
await assert.rejects(ok(`insert into public.team_open_positions(team_id, position, opened_by) values ('${COMP}', 'Líbero', '${OTHER}')`), /row-level security/, 'não se registra em nome de outro');
await ok(`insert into public.team_open_positions(team_id, position) values ('${COMP}', 'Líbero')`);
await as(COORD, 'authenticated');
await ok(`insert into public.team_open_positions(team_id, position) values ('${COMP}', 'Ponteiro')`);
await assert.rejects(ok(`insert into public.team_open_positions(team_id, position) values ('${COMP}', 'Ponteiro')`), /duplicate|unique/);
await as(null, 'anon');
assert.deepEqual((await ok(`select position from public.team_open_positions where team_id = '${COMP}' order by position`)).rows.map(r => r.position), ['Líbero', 'Ponteiro']);
await assert.rejects(ok(`insert into public.team_open_positions(team_id, position) values ('${COMP}', 'Central')`), /permission denied/);
await assert.rejects(ok(`delete from public.team_open_positions where team_id = '${COMP}'`), /permission denied/);

// 3. Agendamento anônimo (chatbot): equipe competitiva exige posição aberta; recreativa segue livre
await assert.rejects(ok(`insert into public.tryouts(team_id, status, name) values ('${COMP}', 'CONFIRMED', 'Ana')`), /competitiva/);
await assert.rejects(ok(`insert into public.tryouts(team_id, status, name, position) values ('${COMP}', 'CONFIRMED', 'Ana', 'Central')`), /não está aberta/);
await ok(`insert into public.tryouts(team_id, status, name, position) values ('${COMP}', 'CONFIRMED', 'Ana', 'Líbero')`);
await ok(`insert into public.tryouts(team_id, status, name) values ('${REC}', 'CONFIRMED', 'Beto')`);
await ok(`insert into public.tryouts(team_id, status, name) values ('${COMP}', 'CANCELLED', 'Cancelado')`);

// 4. Fechar a posição impede novos agendamentos, mas os marcados ficam
await as(COACH, 'authenticated');
await ok(`delete from public.team_open_positions where team_id = '${COMP}' and position = 'Líbero'`);
await as(null, 'anon');
await assert.rejects(ok(`insert into public.tryouts(team_id, status, name, position) values ('${COMP}', 'CONFIRMED', 'Caio', 'Líbero')`), /não está aberta/);
assert.equal((await ok(`select count(*)::int n from public.tryouts where name = 'Ana'`)).rows[0].n, 1);
await as(OTHER, 'authenticated');
await ok(`update public.tryouts set status = 'IN_REGISTRATION' where name = 'Ana'`);   // mudar o status de quem já está marcado não é barrado

// 5. Atendimento (edita Agendamentos) registra manualmente; técnico sem permissão de agendamento não burla
await as(DESK, 'authenticated');
await ok(`insert into public.tryouts(team_id, status, name, position) values ('${COMP}', 'CONFIRMED', 'Manual', 'Oposto')`);
await as(OTHER, 'authenticated');
await assert.rejects(ok(`insert into public.tryouts(team_id, status, name, position) values ('${COMP}', 'CONFIRMED', 'Burla', 'Oposto')`), /não está aberta/);

// 6. Trocar de equipe ou de posição reaplica a regra
await as(null, 'anon');
await assert.rejects(ok(`update public.tryouts set position = 'Oposto' where name = 'Ana'`), /não está aberta/);
await as(null);
await assert.rejects(ok(`update public.tryouts set position = 'Oposto' where name = 'Ana'`), /não está aberta/);
await assert.rejects(ok(`update public.tryouts set team_id = '${COMP}', position = null where name = 'Beto'`), /competitiva/);
// 7. Sem team_id, a equipe vale pelo nome: não é caminho para escapar da regra
await as(null, 'anon');
await assert.rejects(ok(`insert into public.tryouts(status, name, target_team) values ('CONFIRMED', 'Sem id', 'Adulto competitivo')`), /competitiva/);
await assert.rejects(ok(`insert into public.tryouts(status, name, target_team) values ('CONFIRMED', 'Sem id', 'Adulto competitivo - Núcleo Centro')`), /competitiva/);
await ok(`insert into public.tryouts(status, name, target_team) values ('CONFIRMED', 'Outra equipe', 'Escolinha')`);
await ok(`insert into public.tryouts(status, name, target_team) values ('CONFIRMED', 'Nome desconhecido', 'Equipe que não existe')`);

// 8. Cliente anônimo não define status de aprovação nem de matrícula; a equipe define
await assert.rejects(ok(`insert into public.tryouts(team_id, status, name) values ('${REC}', 'IN_REGISTRATION', 'Furou')`), /só pode ser definido pela equipe/);
await assert.rejects(ok(`insert into public.tryouts(team_id, status, name) values ('${REC}', 'enrolled', 'Furou')`), /só pode ser definido pela equipe/);
await ok(`insert into public.tryouts(team_id, status, name) values ('${REC}', 'CONFIRMED', 'Normal')`);
await assert.rejects(ok(`update public.tryouts set status = 'IN_REGISTRATION' where name = 'Normal'`), /só pode ser definido pela equipe/);
await ok(`update public.tryouts set status = 'CANCELLED' where name = 'Normal'`);
await as(COORD, 'authenticated');
await ok(`insert into public.tryouts(team_id, status, name) values ('${REC}', 'IN_REGISTRATION', 'Aprovado pela equipe')`);
await db.exec('reset role');
console.log('Equipes competitivas (060): classificação só por admin, posições abertas, regra no banco para o chatbot, fechamento sem derrubar agendados e atendimento manual passaram.');
