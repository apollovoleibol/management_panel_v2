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
await mig(); await mig(); // pode rodar de novo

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

// ─── E-mail Google do cadastro + rematrícula confirmada: entra direto, sem CPF ───
assert.equal(await claim(U_ANA), 1);
assert.deepEqual(await links(U_ANA), [{ athlete_id: ANA, relation: 'self' }]);
assert.deepEqual(await logOf(U_ANA), [{ athlete_id: ANA, method: 'rematricula', email: 'ana@gmail.com' }]);
assert.equal(await claim(U_ANA), 0, 'segunda vez não duplica');
assert.equal((await q('select count(*)::int n from public.v2_access_log'))[0].n, 1);
// Menor: e-mail do responsável, os dois irmãos de uma vez
assert.equal(await claim(U_MAE), 2);
assert.deepEqual(await links(U_MAE), [{ athlete_id: KID, relation: 'guardian' }, { athlete_id: KID2, relation: 'guardian' }]);
console.log('ok · e-mail do cadastro com rematrícula confirmada liga sem CPF (adulto e irmãos menores)');

// O e-mail do próprio menor não vale (é o do responsável), nem rematrícula sem confirmação, ciclo antigo ou atleta inativo
await db.exec(`insert into auth.users(id, email) values ('${id(37)}', 'kaio@gmail.com'); insert into auth.identities values ('${id(37)}', 'google');`);
assert.equal(await claim(id(37)), 0, 'menor não entra pelo próprio e-mail');
assert.equal(await claim(U_PEND), 0, 'rematrícula sem taxa paga não libera sozinha');
assert.equal(await claim(U_TIO), 0, 'inativo e ciclo 2026 fora');
assert.equal(await claim(U_SEMGOOGLE), 0, 'conta sem Google não entra pelo e-mail');
// Fora da rematrícula confirmada o caminho da 084 continua pedindo CPF
await as(U_PEND);
assert.equal((await q('select public.access_status(null) r'))[0].r.can_confirm, true);
console.log('ok · sem confirmação, menor pelo próprio e-mail, ciclo antigo, inativo e conta sem Google ficam de fora');

// ─── Qualquer conta Google: CPF + data de nascimento ───
await as(U_OUTRO);
let r = await identify(CPF_MAE, kidBirth);
assert.deepEqual(r, { ok: true, linked: 1, names: ['Kaio'] });
assert.deepEqual(await links(U_OUTRO), [{ athlete_id: KID, relation: 'guardian' }]);
assert.equal((await identify(CPF_MAE, kid2Birth)).linked, 1, 'o irmão com a data de nascimento dele');
assert.deepEqual((await logOf(U_OUTRO)).map(x => x.method), ['cpf_nascimento', 'cpf_nascimento']);
// Adulto: o próprio CPF; e-mail de fora do Google no cadastro não importa
await as(U_TIO);
r = await identify('153.509.460-56', '1988-11-30');
assert.equal(r.ok, true); assert.deepEqual(await links(U_TIO), [{ athlete_id: BETO, relation: 'self' }]);
console.log('ok · CPF + nascimento liga adulto e menor (CPF do responsável), com qualquer conta Google');

// Nada é revelado quando não confere; rematrícula sem confirmação não entra; conta sem Google é recusada
await as(U_PEND);
r = await identify(CPF_PEND, '1990-07-07');
assert.equal(r.ok, false); assert.ok(!('names' in r)); assert.match(r.error, /rematrícula confirmada/);
await as(U_SEMGOOGLE);
await fails(identify(CPF_BETO, '1988-11-30'), /Entre com sua conta Google/);
await as(null);
await fails(identify(CPF_BETO, '1988-11-30'), /Entre com sua conta Google/);
// Data errada conta como erro; 5 erros em 30 minutos travam
await as(U_PEND);
await db.exec('delete from private.access_attempts');
for (let i = 0; i < 5; i++) assert.equal((await identify(CPF_MAE, '2000-01-01')).ok, false);
r = await identify(CPF_MAE, kidBirth);
assert.equal(r.ok, false); assert.match(r.error, /Muitas tentativas/); assert.deepEqual(await links(U_PEND), []);
console.log('ok · nada revelado sem conferir; erros contam e travam em 5');

// ─── Desfazer no Huddle vale para os caminhos novos ───
await as(ATEND);
const pn = (await q('select public.access_panel() r'))[0].r;
const g = pn.recent.find(x => x.name === 'Ana Souza');
assert.equal(g.method, 'rematricula');
assert.equal(pn.recent.find(x => x.name === 'Beto Reis').method, 'cpf_nascimento');
await q('select public.access_undo($1)', [g.id]);
assert.equal(await claim(U_ANA), 0, 'conta desfeita não volta pelo e-mail');
await as(U_ANA); await db.exec('delete from private.access_attempts');
assert.equal((await identify(CPF_ANA, '1995-03-02')).ok, false, 'nem pelo CPF + nascimento');
// Painel: quem está sem acesso mostra se a rematrícula já está confirmada
await as(ATEND);
const pend = (await q('select public.access_panel() r'))[0].r.pending;
assert.equal(pend.find(x => x.id === ANA).reenrolled, true);
assert.equal(pend.find(x => x.id === PEND).reenrolled, false);
assert.equal(pend.find(x => x.id === PEND).birth_ok, true);
console.log('ok · desfazer bloqueia os caminhos novos; painel marca rematrícula confirmada');

// Permissões
for (const [f, auth] of [['public.access_identify(text,date)', true], ['public.v2_claim_pending_access()', true], ['public.access_panel()', true],
  ['private.access_reenrolled(uuid)', false], ['private.access_claim_reenrolled()', false]]) {
  const p = (await q(`select has_function_privilege('anon', '${f}', 'execute') a, has_function_privilege('authenticated', '${f}', 'execute') b`))[0];
  assert.deepEqual(p, { a: false, b: auth }, f);
}
// Rollback volta ao 084/058 e a 094 pode entrar de novo
await db.exec(read('ROLLBACK_094.sql'));
assert.equal((await q(`select count(*)::int n from public.v2_access_log where method not in ('email', 'link')`))[0].n, 0);
assert.equal(await claim(U_PEND), 0);
await mig();
console.log('acesso-rematricula-db: ok');
