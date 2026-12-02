// Migração 063 (manager_team_composition) em PostgreSQL descartável (PGlite).
// Uso: instalar @electric-sql/pglite em .verification e rodar `node composicao-equipes.test.mjs`.
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
const U = n => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const COACH = U(1), OTHER = U(2), ADMIN = U(3);
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222', C = '33333333-3333-4333-8333-333333333333';
await db.exec(`
create role anon; create role authenticated; create schema private; create schema auth;
create table public.app_user(uid uuid); insert into public.app_user values (null);
create function auth.uid() returns uuid language sql stable as $$ select uid from public.app_user $$;
create table public.teams(id uuid primary key, name text, is_active boolean default true, competitive boolean not null default false);
create table public.team_coaches(team_id uuid, coach_id uuid);
create table public.reenrollments(id uuid primary key default gen_random_uuid(), athlete_id uuid, season smallint, status text, team_2027_id uuid, position text);
create table public.tryouts(id uuid primary key default gen_random_uuid(), team_id uuid, target_team text, status text, position text);
create table public.enrollments(id uuid primary key default gen_random_uuid(), tryout_id uuid, athlete_id uuid, team_id uuid, status text);
create function private.reenroll_season() returns smallint language sql immutable as $$ select 2027::smallint $$;
create function private.can_manage_open_positions(p_team uuid) returns boolean language sql stable as $$
  select exists (select 1 from public.team_coaches tc where tc.team_id = p_team and tc.coach_id = auth.uid()) or auth.uid() = '${ADMIN}'::uuid $$;
`);
await db.exec(readFileSync('supabase/migrations/063_composicao_equipes_2027.sql', 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const as = uid => db.query('update public.app_user set uid = $1', [uid]);
const comp = async () => (await q('select public.manager_team_composition() as r'))[0].r;
const cell = (r, team, pos) => r.rows.find(x => x.team_id === team && x.position === pos);

await db.exec(`
insert into public.teams values ('${A}', 'Equipe Aldrin', true, true), ('${B}', 'Equipe Escolinha B', true, false), ('${C}', 'Equipe Hopper', true, true);
insert into public.team_coaches values ('${A}', '${COACH}'), ('${B}', '${COACH}'), ('${C}', '${OTHER}');
-- Rematrículas 2027 na Aldrin: 2 concluídas de Oposto, 1 de Líbero, 1 em andamento (com posição), 1 declinada; uma de 2026 (não conta)
insert into public.reenrollments(athlete_id, season, status, team_2027_id, position) values
 ('${U(11)}', 2027, 'concluida', '${A}', 'Oposto'), ('${U(12)}', 2027, 'concluida', '${A}', 'Oposto'), ('${U(13)}', 2027, 'concluida', '${A}', 'Líbero'),
 ('${U(14)}', 2027, 'em_andamento', '${A}', 'Central'), ('${U(15)}', 2027, 'declinada', '${A}', 'Central'), ('${U(16)}', 2026, 'concluida', '${A}', 'Central'),
 ('${U(17)}', 2027, 'concluida', '${B}', 'Central');
-- Agendamentos do chatbot: Aldrin tem 3 de Levantador (1 cancelado), 1 de Oposto; um sem team_id (casa pelo nome); Hopper tem 1
insert into public.tryouts(id, team_id, target_team, status, position) values
 ('${U(21)}', '${A}', null, 'IN_REGISTRATION', 'Levantador'), ('${U(22)}', null, 'Equipe Aldrin - sáb (10h)', 'IN_REGISTRATION', 'Levantador'),
 ('${U(23)}', '${A}', null, 'CANCELLED', 'Levantador'), ('${U(24)}', '${A}', null, 'IN_REGISTRATION', 'Oposto'), ('${U(25)}', '${C}', null, 'IN_REGISTRATION', 'Ponteiro'),
 ('${U(26)}', '${A}', null, 'IN_REGISTRATION', null);
-- Matrículas novas: 21 paga (Levantador), 22 aguardando pagamento, 24 paga mas a pessoa já tem rematrícula concluída (não conta duas vezes)
insert into public.enrollments(tryout_id, athlete_id, team_id, status) values
 ('${U(21)}', '${U(31)}', '${A}', 'paid'), ('${U(22)}', '${U(32)}', '${A}', 'awaiting_payment'), ('${U(24)}', '${U(11)}', '${A}', 'paid');
`);

await assert.rejects(comp(), /Acesso restrito/, 'sem login não vê');

await as(COACH);
let r = await comp();
assert.equal(r.season, 2027);
assert.deepEqual([...new Set(r.rows.map(x => x.team_id))], [A], 'técnico vê só equipe competitiva dele (Escolinha B não é competitiva; Hopper é de outro técnico)');
assert.equal(r.rows.length, 5, 'cinco posições por equipe');
assert.deepEqual(r.rows.map(x => x.position), ['Levantador', 'Oposto', 'Líbero', 'Central', 'Ponteiro']);
assert.equal(cell(r, A, 'Oposto').rematricula, 2, 'rematrículas concluídas de 2027 por posição');
assert.equal(cell(r, A, 'Líbero').rematricula, 1);
assert.equal(cell(r, A, 'Central').rematricula, 0, 'em andamento, declinada e de 2026 não entram');
assert.equal(cell(r, A, 'Levantador').novos, 1, 'matrícula nova paga entra com a posição do agendamento');
assert.equal(cell(r, A, 'Oposto').novos, 0, 'quem já tem rematrícula concluída não conta duas vezes');
assert.equal(cell(r, A, 'Levantador').agendados, 2, 'interesse: agendamentos não cancelados (inclui o casado pelo nome)');
assert.equal(cell(r, A, 'Levantador').matriculados, 1, 'conversão: agendamentos que viraram matrícula paga');
assert.equal(cell(r, A, 'Oposto').agendados, 1); assert.equal(cell(r, A, 'Oposto').matriculados, 1);
assert.deepEqual(r.pending, [{ team_id: A, n: 1 }, { team_id: A, n: 1 }], 'pendentes: rematrícula em andamento e matrícula aguardando pagamento');
assert.ok(!JSON.stringify(r).match(/cpf|email|name/i), 'só números, nenhum dado pessoal');

await as(OTHER);
r = await comp();
assert.deepEqual([...new Set(r.rows.map(x => x.team_id))], [C], 'cada técnico vê a própria equipe');
assert.equal(cell(r, C, 'Ponteiro').agendados, 1);

await as(ADMIN);
r = await comp();
assert.deepEqual([...new Set(r.rows.map(x => x.team_id))].sort(), [A, C], 'administrador vê todas as competitivas');

const grants = (await q(`select has_function_privilege('anon', 'public.manager_team_composition()', 'execute') as anon, has_function_privilege('authenticated', 'public.manager_team_composition()', 'execute') as auth`))[0];
assert.equal(grants.anon, false, 'anônimo não executa'); assert.equal(grants.auth, true);

console.log('Composição 2027: rematrículas, matrículas novas, interesse e conversão por posição; só equipes competitivas e só para quem as gerencia.');
