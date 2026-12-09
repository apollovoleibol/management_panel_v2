// Rematrícula confirmada libera a Área do Atleta — migração 094 (sobre 058 e 084) em PostgreSQL descartável (PGlite).
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
const read = f => readFileSync('supabase/migrations/' + f, 'utf8');
const piece = (src, start) => { const i = src.indexOf(start); const j = src.indexOf('$$;', i); assert.ok(i >= 0 && j > i, start); return src.slice(i, j + 3); };
const m049 = read('049_rematricula_2027.sql'), m015 = read('015_v2_athlete_portal.sql'), m058 = read('058_matricula_v2.sql');
await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema private; create schema auth; create schema extensions;
create table public.app_user(uid uuid); insert into public.app_user values (null);
create function auth.uid() returns uuid language sql stable as $$ select uid from public.app_user $$;
create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz default now());
create table auth.identities(user_id uuid, provider text);
create function extensions.digest(p text, alg text) returns bytea language sql immutable as $$ select sha256(convert_to(p, 'UTF8')) $$;
create function extensions.gen_random_bytes(n int) returns bytea language sql volatile as $$
  select substring(decode(md5(random()::text) || md5(random()::text) || md5(random()::text), 'hex') from 1 for n) $$;
create table public.teams(id uuid primary key, name text);
create table public.profiles(id uuid primary key, full_name text);
create table public.athletes(id uuid primary key, team_id uuid, full_name text not null, birth_date date, is_active boolean default true,
  cpf text, email text, phone text, parent_name text, parent_cpf text, parent_email text, parent_phone text);
create table public.v2_athlete_access(user_id uuid not null references auth.users(id) on delete cascade,
  athlete_id uuid not null references public.athletes(id) on delete cascade, relation text not null check (relation in ('self','guardian')),
  created_at timestamptz not null default now(), primary key (user_id, athlete_id));
create table public.enrollments(id uuid primary key default gen_random_uuid(), athlete_id uuid, google_email text, status text,
  access_claimed_at timestamptz, updated_at timestamptz);
create table public.reenrollments(id uuid primary key default gen_random_uuid(), season smallint not null default 2027,
  athlete_id uuid not null references public.athletes(id), status text not null, confirmed_at timestamptz);
create table public.v2_staff_stub(uid uuid primary key, role text);
create function private.v2_role() returns text language sql stable as $$ select s.role from public.v2_staff_stub s where s.uid = auth.uid() $$;
${piece(m049, 'create or replace function private.reenroll_season')}
${piece(m049, 'create or replace function private.reenroll_digits')}
${piece(m049, 'create or replace function private.reenroll_phone')}
${piece(m015, 'create or replace function private.v2_portal_link')}
`);
await db.exec(read('084_acesso_com_cpf.sql'));
const mig = () => db.exec(read('094_acesso_pela_rematricula.sql'));
await mig();
await db.exec(read('099_acesso_por_codigo_email.sql'));

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T = id(1), ATEND = id(23);
const [U_ANA, U_MAE, U_PEND, U_SEMGOOGLE, U_OUTRO, U_TIO] = [id(31), id(32), id(33), id(34), id(35), id(36)];
const [ANA, KID, KID2, PEND, BETO, SAIU, VELHO] = [id(41), id(42), id(43), id(44), id(45), id(46), id(47)];
// CPFs de teste (dígitos verificadores válidos, sem relação com pessoas)
const CPF_ANA = '52998224725', CPF_MAE = '39053344705', CPF_PEND = '11144477735', CPF_BETO = '15350946056';
const y = new Date().getFullYear(), kidBirth = `${y - 12}-05-10`, kid2Birth = `${y - 9}-08-21`;
await db.exec(`
insert into auth.users(id, email) values ('${ATEND}','atend@x'), ('${U_ANA}','ana@gmail.com'), ('${U_MAE}','mae@gmail.com'), ('${U_PEND}','pend@gmail.com'),
  ('${U_SEMGOOGLE}','beto@hotmail.com'), ('${U_OUTRO}','outra@gmail.com'), ('${U_TIO}','tio@gmail.com');
insert into auth.identities select id, 'google' from auth.users where id <> '${U_SEMGOOGLE}';
insert into auth.identities values ('${U_SEMGOOGLE}', 'email');
insert into public.teams values ('${T}', 'Aldrin');
insert into public.profiles values ('${ATEND}', 'Ana Atendimento');
insert into public.v2_staff_stub values ('${ATEND}', 'attendance');
insert into public.athletes(id, team_id, full_name, birth_date, cpf, email, parent_name, parent_cpf, parent_email, is_active) values
  ('${ANA}', '${T}', 'Ana Souza', '1995-03-02', '${CPF_ANA}', ' Ana@Gmail.com ', null, null, null, true),
  ('${KID}', '${T}', 'Kaio Lima', '${kidBirth}', null, 'kaio@gmail.com', 'Marta Lima', '${CPF_MAE}', 'mae@gmail.com', true),
  ('${KID2}', '${T}', 'Lia Lima', '${kid2Birth}', null, null, 'Marta Lima', '${CPF_MAE}', 'mae@gmail.com', true),
  ('${PEND}', '${T}', 'Pedro Neto', '1990-07-07', '${CPF_PEND}', 'pend@gmail.com', null, null, null, true),
  ('${BETO}', '${T}', 'Beto Reis', '1988-11-30', '${CPF_BETO}', 'beto@hotmail.com', null, null, null, true),
  ('${SAIU}', '${T}', 'Sai Uchoa', '1992-01-01', '${CPF_BETO}', 'tio@gmail.com', null, null, null, false),
  ('${VELHO}', '${T}', 'Vel Ho', '1985-01-01', '${CPF_ANA}', 'tio@gmail.com', null, null, null, true);
insert into public.reenrollments(season, athlete_id, status, confirmed_at) values
  (2027, '${ANA}', 'concluida', now()), (2027, '${KID}', 'concluida', now()), (2027, '${KID2}', 'concluida', now()),
  (2027, '${PEND}', 'concluida', null),              -- enviada, falta pagar a taxa
  (2027, '${BETO}', 'concluida', now()), (2027, '${SAIU}', 'concluida', now()),
  (2026, '${VELHO}', 'concluida', now());            -- ciclo antigo não conta
`);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const as = uid => db.query('update public.app_user set uid = $1', [uid]);
const claim = async uid => { await as(uid); return (await q('select public.v2_claim_pending_access() n'))[0].n; };
const identify = async (cpf, birth) => (await q('select public.access_identify($1, $2::date) r', [cpf, birth]))[0].r;
const links = async uid => q('select athlete_id, relation from public.v2_athlete_access where user_id = $1 order by athlete_id', [uid]);
const logOf = async uid => q('select athlete_id, method, email from public.v2_access_log where user_id = $1 order by athlete_id', [uid]);
const fails = (p, re, msg) => assert.rejects(p, e => re.test(e.message), msg);

// ─── Irmãos (100): a data de nascimento de um confere e o outro entra junto, pelo mesmo CPF do responsável ───
await db.exec(read('100_acesso_irmaos_automatico.sql')); await db.exec(read('100_acesso_irmaos_automatico.sql')); // pode rodar de novo
const U_PAI = id(61);
await db.exec(`insert into auth.users(id, email) values ('${U_PAI}', 'pai@outlook.com'); insert into auth.identities values ('${U_PAI}', 'email');`);
await as(U_PAI);
let r = await identify(CPF_MAE, kidBirth);
assert.equal(r.ok, true);
assert.equal(r.linked, 2, 'Kaio pela data e Lia pelo mesmo CPF do responsável');
assert.deepEqual((await links(U_PAI)).map(x => x.athlete_id).sort(), [KID, KID2].sort());
assert.deepEqual(r.names.slice().sort(), ['Kaio', 'Lia']);
assert.equal((await links(U_PAI)).every(x => x.relation === 'guardian'), true);
assert.equal((await logOf(U_PAI)).length, 2);
console.log('ok · irmãos entram juntos pelo CPF do responsável');
// Segunda vez não duplica e já não acha nada novo
await db.exec('delete from private.access_attempts');
assert.equal((await identify(CPF_MAE, kidBirth)).ok, false, 'tudo já ligado: nada novo');
// Só depois de uma data conferir: data errada não libera irmão nenhum
const U_X = id(62);
await db.exec(`insert into auth.users(id, email) values ('${U_X}', 'x2@outlook.com'); insert into auth.identities values ('${U_X}', 'email');`);
await as(U_X);
assert.equal((await identify(CPF_MAE, '2000-01-01')).ok, false);
assert.equal((await links(U_X)).length, 0, 'sem data de nascimento certa, nenhum irmão');
// Irmão sem rematrícula confirmada ou inativo não entra de carona
await db.exec(`insert into public.athletes(id, team_id, full_name, birth_date, parent_name, parent_cpf, is_active)
  values ('${id(71)}', '${T}', 'Zeca Lima', '${y - 7}-01-01', 'Marta Lima', '${CPF_MAE}', true), ('${id(72)}', '${T}', 'Inativo Lima', '${y - 8}-01-01', 'Marta Lima', '${CPF_MAE}', false);
  insert into public.reenrollments(season, athlete_id, status, confirmed_at) values (2027, '${id(72)}', 'concluida', now());`);
await db.exec('delete from private.access_attempts');
const U_Y = id(63);
await db.exec(`insert into auth.users(id, email) values ('${U_Y}', 'y@outlook.com'); insert into auth.identities values ('${U_Y}', 'email');`);
await as(U_Y);
r = await identify(CPF_MAE, kidBirth);
assert.equal(r.linked, 2, 'só os dois com rematrícula confirmada e ativos');
assert.equal((await links(U_Y)).some(x => x.athlete_id === id(71) || x.athlete_id === id(72)), false);
console.log('ok · sem rematrícula confirmada, inativo e data errada ficam de fora');
// Rollback volta a um atleta por data
await db.exec(read('ROLLBACK_100.sql'));
const U_Z = id(64);
await db.exec(`insert into auth.users(id, email) values ('${U_Z}', 'z@outlook.com'); insert into auth.identities values ('${U_Z}', 'email');`);
await as(U_Z); await db.exec('delete from private.access_attempts');
assert.equal((await identify(CPF_MAE, kidBirth)).linked, 1, 'rollback: um por data');
await db.exec(read('100_acesso_irmaos_automatico.sql'));
console.log('acesso-irmaos-db: ok');
