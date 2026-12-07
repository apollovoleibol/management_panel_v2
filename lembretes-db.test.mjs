// Lembretes de rematrícula — migração 077 em PostgreSQL descartável (PGlite em .verification).
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema private; create schema auth; create schema extensions; create schema storage;
create table public.app_user(uid uuid); insert into public.app_user values (null);
create function auth.uid() returns uuid language sql stable as $$ select uid from public.app_user $$;
create function extensions.digest(p text, alg text) returns bytea language sql immutable as $$ select sha256(convert_to(p, 'UTF8')) $$;
create function extensions.gen_random_bytes(n int) returns bytea language sql volatile as $$
  select substring(decode(md5(random()::text) || md5(random()::text) || md5(random()::text), 'hex') from 1 for n) $$;
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create table public.training_locations(id uuid primary key default gen_random_uuid(), name text);
create table public.teams(id uuid primary key default gen_random_uuid(), name text, category text, gender text, age_min int, age_max int, location_id uuid, is_active boolean default true, competitive boolean not null default false);
create table public.profiles(id uuid primary key, full_name text, email text, role text, is_active boolean default true);
create table public.team_coaches(team_id uuid, coach_id uuid);
create table public.athletes(id uuid primary key default gen_random_uuid(), team_id uuid not null, full_name text not null, birth_date date,
  phone text, parent_phone text, parent_email text, is_active boolean default true, cpf text, rg text, email text, address text,
  emergency_contact text, parent_name text, parent_cpf text, parent_rg text, height text, weight text, terms_accepted boolean, raw_form_data jsonb,
  anamnesis_restrictions text, anamnesis_pain text, anamnesis_fainting text, anamnesis_posture text, anamnesis_lesion text, anamnesis_surgery text,
  anamnesis_deficiency text, anamnesis_other_activities text, anamnesis_eating_habits text, anamnesis_meals_per_day text,
  anamnesis_personal_history text, anamnesis_continuous_illness text, anamnesis_diagnostics text, anamnesis_family_history text,
  anamnesis_medications text, anamnesis_observations text, position text);
create table public.v2_staff_stub(uid uuid primary key, role text, can_edit boolean);
insert into public.v2_staff_stub values ('bbbbbbbb-0000-4000-8000-000000000001', 'admin', true), ('bbbbbbbb-0000-4000-8000-000000000002', 'coach', false),
  ('bbbbbbbb-0000-4000-8000-000000000003', 'attendance', true);
insert into public.profiles(id, full_name, email, role) values ('bbbbbbbb-0000-4000-8000-000000000001', 'Admin Apollo', 'a@x', 'admin'),
  ('bbbbbbbb-0000-4000-8000-000000000003', 'Ana Atendimento', 'b@x', 'attendance');
create function private.v2_role() returns text language sql stable as $$ select s.role from public.v2_staff_stub s where s.uid = auth.uid() $$;
create function private.v2_can(p_page text, p_mode text default 'view') returns boolean language sql stable as $$
  select coalesce((select p_mode = 'view' or s.can_edit from public.v2_staff_stub s where s.uid = auth.uid()), false) $$;
create function private.v2_team_scope(p_team uuid) returns boolean language sql stable as $$
  select private.v2_role() <> 'coach' or exists (select 1 from public.team_coaches tc where tc.team_id = p_team and tc.coach_id = auth.uid()) $$;
`);
const ADMIN = 'bbbbbbbb-0000-4000-8000-000000000001', COACH = 'bbbbbbbb-0000-4000-8000-000000000002', ATEND = 'bbbbbbbb-0000-4000-8000-000000000003';
const mig = f => db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await mig('049_rematricula_2027.sql'); await mig('050_rematricula_sem_atestado.sql');
const T1 = '11111111-1111-4111-8111-111111111111', T2 = '22222222-2222-4222-8222-222222222222';
await db.exec(`insert into public.teams(id, name, category) values ('${T1}', 'Equipe Collins', 'Adulto'), ('${T2}', 'Escolinha B', 'Escolinha');`);
for (const f of ['051_rematricula_contrato_pix.sql', '052_rematricula_turma_armstrong.sql', '053_rematricula_armstrong_frequencias.sql', '055_rematricula_vagas_dias_rascunho.sql', '062_rematricula_posicao.sql', '069_rematricula_taxa_asaas.sql', '077_rematricula_lembretes.sql']) await mig(f);

// Irmãos com o mesmo WhatsApp do responsável; um atleta inativo
const K1 = 'aaaaaaaa-0000-4000-8000-000000000001', K2 = 'aaaaaaaa-0000-4000-8000-000000000002', OUT = 'aaaaaaaa-0000-4000-8000-000000000003';
await db.exec(`
insert into public.athletes(id, team_id, full_name, birth_date, parent_name, parent_phone) values
  ('${K1}', '${T2}', 'Lucas Lima', '2014-05-10', 'Paula Lima', '41977771111'),
  ('${K2}', '${T2}', 'Bia Lima', '2016-03-02', 'Paula Lima', '41977771111');
insert into public.athletes(id, team_id, full_name, birth_date, phone, is_active) values ('${OUT}', '${T1}', 'Saiu Antes', '1990-01-01', '41955550000', false);
`);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const as = uid => db.query('update public.app_user set uid = $1', [uid]);
const remind = async (ids, force = false) => (await q(`select public.reenroll_remind(2027::smallint, $1::uuid[], $2) as r`, [ids, force]))[0].r;
const panel = async () => (await q(`select public.reenroll_reminder_panel(2027::smallint) as r`))[0].r;
const fails = (p, re, msg) => assert.rejects(p, e => re.test(e.message), msg);

// Sem login: recusado
await as(null);
await fails(remind([K1]), /Sem permissão/, 'sem perfil da equipe não registra');
await fails(panel(), /Sem permissão/);

// Atendimento lembra a família: um registro por irmão, com o nome de quem mandou
await as(ATEND);
assert.deepEqual(await remind([K1, K2]), { ok: true, count: 2 });
const rows = await q(`select athlete_id, sent_by_name from public.reenroll_reminders order by athlete_id`);
assert.deepEqual(rows.map(r => [r.athlete_id, r.sent_by_name]), [[K1, 'Ana Atendimento'], [K2, 'Ana Atendimento']]);

// Outra pessoa tenta lembrar um dos irmãos no mesmo dia: avisa quem e quando, sem registrar
await as(ADMIN);
const again = await remind([K2]);
assert.equal(again.ok, false); assert.equal(again.recent_by, 'Ana Atendimento'); assert.ok(again.recent_at);
assert.equal((await q(`select count(*)::int n from public.reenroll_reminders`))[0].n, 2, 'não duplica');
// Decidiu mandar de novo: registra
assert.equal((await remind([K2], true)).ok, true);
// Passados 3 dias, a família volta para a fila sem aviso
await q(`update public.reenroll_reminders set sent_at = now() - interval '4 days'`);
assert.equal((await remind([K1])).ok, true, 'lembrete antigo não bloqueia');

const p = await panel();
const byId = Object.fromEntries(p.map(x => [x.athlete_id, x]));
assert.equal(byId[K1].count, 2); assert.equal(byId[K2].count, 2);
assert.equal(byId[K1].last_by, 'Admin Apollo', 'último lembrete de cada atleta');

// Limites e escopo
await fails(remind([]), /de 1 a 10/);
await fails(remind(Array.from({ length: 11 }, () => K1)), /de 1 a 10/);
await fails(remind([OUT]), /fora do seu acesso/, 'atleta inativo não entra');
await as(COACH);
await fails(remind([K1]), /fora do seu acesso/, 'técnico só lembra a própria equipe');
assert.deepEqual(await panel(), [], 'técnico não vê lembretes de outras equipes');
await q(`insert into public.team_coaches values ($1, $2)`, [T2, COACH]);
assert.equal((await panel()).length, 2, 'técnico da equipe vê os lembretes dela');

// Permissões: tabela fechada; funções só para usuário logado
const priv = (await q(`select has_table_privilege('authenticated', 'public.reenroll_reminders', 'select') t,
  has_function_privilege('anon', 'public.reenroll_remind(smallint, uuid[], boolean)', 'execute') a,
  has_function_privilege('authenticated', 'public.reenroll_remind(smallint, uuid[], boolean)', 'execute') u,
  has_function_privilege('authenticated', 'private.reenroll_in_scope(uuid, smallint)', 'execute') s`))[0];
assert.deepEqual(priv, { t: false, a: false, u: true, s: false });

console.log('077: lembretes registrados por família, sem repetir em 3 dias, no escopo de cada perfil.');
