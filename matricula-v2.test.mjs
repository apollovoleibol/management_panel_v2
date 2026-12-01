// Migração 058 (matrícula v2) em PostgreSQL descartável.
// Uso: instalar @electric-sql/pglite em .verification e rodar `node matricula-v2.test.mjs`.
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema private; create schema auth; grant usage on schema auth, private to anon, authenticated;
create table public.app_user(uid uuid); insert into public.app_user values (null); grant select on public.app_user to authenticated;
create function auth.uid() returns uuid language sql stable as $$ select uid from public.app_user $$;
create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
create table auth.identities(user_id uuid, provider text);
create table public.teams(id uuid primary key default gen_random_uuid(), name text);
create table public.athletes(id uuid primary key default gen_random_uuid(), created_at timestamptz not null default now(), team_id uuid, full_name text, birth_date date, is_active boolean default true,
  cpf text, rg text, email text, address text, phone text, emergency_contact text, parent_name text, parent_cpf text, parent_rg text, parent_phone text, parent_email text,
  training_days text, height text, weight text, joined_at date, terms_accepted boolean, raw_form_data jsonb, anamnesis_restrictions text, anamnesis_pain text,
  anamnesis_fainting text, anamnesis_posture text, anamnesis_lesion text, anamnesis_surgery text, anamnesis_deficiency text, anamnesis_other_activities text,
  anamnesis_eating_habits text, anamnesis_meals_per_day text, anamnesis_personal_history text, anamnesis_continuous_illness text, anamnesis_diagnostics text,
  anamnesis_family_history text, anamnesis_medications text, anamnesis_observations text);
create table public.tryouts(id uuid primary key default gen_random_uuid(), status text, athlete_id uuid, updated_at timestamptz);
create table public.billing_audit_log(id bigserial primary key, action text not null check(action in ('create','cancel','sync','create_blocked','withdraw_refused','package_purchase','package_activate','package_exit_request','package_exit_approve','package_exit_reject','package_blocked')));
create table public.billing_payments(id uuid primary key default gen_random_uuid(), asaas_payment_id text unique not null, status text);
create table public.v2_athlete_access(user_id uuid not null, athlete_id uuid not null, relation text not null check (relation in ('self','guardian')),
  created_at timestamptz not null default now(), primary key (user_id, athlete_id));
create table public.v2_staff_stub(uid uuid primary key, can_view boolean, role text default 'attendance');
create function private.v2_role() returns text language sql stable as $$ select s.role from public.v2_staff_stub s where s.uid = auth.uid() $$;
create function private.v2_can(p text, m text default 'view') returns boolean language sql stable as $$
  select coalesce((select s.can_view from public.v2_staff_stub s where s.uid = auth.uid()), false) $$;
grant select on public.v2_staff_stub to authenticated;
create function private.v2_team_scope(t uuid) returns boolean language sql stable as $$ select true $$;
`);
await db.exec(readFileSync('supabase/migrations/058_matricula_v2.sql', 'utf8'));

const T = '11111111-1111-4111-8111-111111111111';
const ADULT = 'aaaaaaaa-0000-4000-8000-000000000001', KID = 'aaaaaaaa-0000-4000-8000-000000000002', OTHER = 'aaaaaaaa-0000-4000-8000-000000000003';
const U_ADULT = 'cccccccc-0000-4000-8000-000000000001', U_PARENT = 'cccccccc-0000-4000-8000-000000000002', U_MAIL = 'cccccccc-0000-4000-8000-000000000003', U_STAFF = 'cccccccc-0000-4000-8000-000000000004';
const kidBirth = new Date(new Date().getFullYear() - 12, 4, 10).toISOString().slice(0, 10);
const hash = 'a'.repeat(64);
await db.exec(`
insert into public.teams(id, name) values ('${T}', 'ABCD');
insert into public.athletes(id, team_id, full_name, birth_date) values
  ('${ADULT}', '${T}', 'Carla Souza', '1990-05-20'), ('${KID}', '${T}', 'Lucas Lima', '${kidBirth}'), ('${OTHER}', '${T}', 'Outro Atleta', '1995-01-01');
insert into auth.users values ('${U_ADULT}', 'Carla@Gmail.com', now()), ('${U_PARENT}', 'paula@gmail.com', now()), ('${U_MAIL}', 'carla@gmail.com', now()), ('${U_STAFF}', 'staff@apollo.com', now());
insert into auth.identities values ('${U_ADULT}', 'google'), ('${U_PARENT}', 'google'), ('${U_MAIL}', 'email'), ('${U_STAFF}', 'google');
insert into public.v2_staff_stub values ('${U_STAFF}', true, 'attendance'), ('cccccccc-0000-4000-8000-000000000008', true, 'coach');
`);
const as = async uid => db.exec(`update public.app_user set uid = ${uid ? `'${uid}'` : 'null'}`);
const paid = (athlete, email, extra = '') => `insert into public.enrollments(athlete_id, team_id, status, google_email, start_date, first_cents, contract_version, contract_hash, accepted_at ${extra ? ',' + extra.split('|')[0] : ''})
  values ('${athlete}', '${T}', 'paid', '${email}', '2027-02-20', 2857, 'contrato-2027-v1', '${hash}', now() ${extra ? ',' + extra.split('|')[1] : ''})`;
const count = async uid => (await db.query(`select athlete_id, relation from public.v2_athlete_access where user_id = '${uid}' order by relation`)).rows;
const claim = async uid => { await as(uid); return (await db.query('select public.v2_claim_pending_access() as n')).rows[0].n; };

// 1. Privilégios: ninguém escreve; anon não lê
await db.exec(`set role anon`);
await assert.rejects(db.exec(`select * from public.enrollments`), /permission denied/);
await db.exec(`reset role; set role authenticated`);
await assert.rejects(db.exec(`insert into public.enrollments(status) values ('draft')`), /permission denied/);
await db.exec(`reset role`);

// 2. A matrícula não pode estar paga sem contrato, início, valor, e-mail e ficha
await assert.rejects(db.exec(`insert into public.enrollments(status, google_email) values ('paid', 'x@gmail.com')`), /check/);
await assert.rejects(db.exec(`insert into public.enrollments(athlete_id, status, google_email, start_date, first_cents, contract_hash, accepted_at)
  values ('${ADULT}', 'paid', 'x@gmail.com', '2027-02-20', 2857, 'curto', now())`), /check/);
await assert.rejects(db.exec(`insert into public.enrollments(google_email) values ('Maiusculo@Gmail.com')`), /check/);

// 2b. Só matrícula paga dá acesso (aguardando pagamento não liga a conta)
await db.exec(`insert into public.enrollments(athlete_id, team_id, status, google_email, start_date, first_cents, contract_version, contract_hash, accepted_at, asaas_payment_id)
  values ('${OTHER}', '${T}', 'awaiting_payment', 'pendente@gmail.com', '2027-02-20', 2857, 'contrato-2027-v1', '${hash}', now(), 'pay_wait')`);
await db.exec(`insert into auth.users values ('cccccccc-0000-4000-8000-000000000009', 'pendente@gmail.com', now()); insert into auth.identities values ('cccccccc-0000-4000-8000-000000000009', 'google')`);
assert.equal(await claim('cccccccc-0000-4000-8000-000000000009'), 0);
await db.exec(`insert into public.billing_payments(asaas_payment_id, status) values ('pay_wait', 'PENDING')`);
assert.equal(await claim('cccccccc-0000-4000-8000-000000000009'), 0);
await db.exec(`update public.billing_payments set status = 'RECEIVED' where asaas_payment_id = 'pay_wait'`);
assert.equal((await db.query(`select status from public.enrollments where asaas_payment_id = 'pay_wait'`)).rows[0].status, 'paid');
assert.equal(await claim('cccccccc-0000-4000-8000-000000000009'), 1, 'pago: o acesso é ligado');
await db.exec(`delete from public.v2_athlete_access where user_id = 'cccccccc-0000-4000-8000-000000000009'; delete from public.enrollments where asaas_payment_id = 'pay_wait'`);

// 3. Adulto: a conta Google com o mesmo e-mail (qualquer caixa) recebe vínculo "self"
await db.exec(paid(ADULT, 'carla@gmail.com'));
assert.equal(await claim(null), 0);
assert.equal(await claim(U_ADULT), 1);
assert.deepEqual(await count(U_ADULT), [{ athlete_id: ADULT, relation: 'self' }]);
assert.equal(await claim(U_ADULT), 0, 'idempotente');

// 4. Conta com o mesmo e-mail, mas sem login Google, não recebe nada
assert.equal(await claim(U_MAIL), 0);
assert.deepEqual(await count(U_MAIL), []);

// 5. Menor: o responsável recebe "guardian"; e-mail diferente não recebe
await db.exec(paid(KID, 'paula@gmail.com'));
assert.equal(await claim(U_STAFF), 0);
assert.equal(await claim(U_PARENT), 1);
assert.deepEqual(await count(U_PARENT), [{ athlete_id: KID, relation: 'guardian' }]);

// 6. Matrícula ainda em rascunho ou cancelada não dá acesso
await db.exec(`insert into public.enrollments(athlete_id, google_email, status) values ('${OTHER}', 'paula@gmail.com', 'draft')`);
assert.equal(await claim(U_PARENT), 0);
assert.deepEqual((await count(U_PARENT)).length, 1);

// 7. Um agendamento tem no máximo uma matrícula aberta
const TRY = 'dddddddd-0000-4000-8000-000000000001';
await db.exec(`insert into public.enrollments(tryout_id) values ('${TRY}')`);
await assert.rejects(db.exec(`insert into public.enrollments(tryout_id) values ('${TRY}')`), /unique|duplicate/);
await db.exec(`update public.enrollments set status = 'canceled' where tryout_id = '${TRY}'`);
await db.exec(`insert into public.enrollments(tryout_id) values ('${TRY}')`);

// 8. Equipe autorizada lê; família não
await as(U_STAFF); await db.exec(`set role authenticated`);
assert.ok((await db.query('select count(*)::int n from public.enrollments')).rows[0].n >= 3);
await db.exec('reset role'); await as('cccccccc-0000-4000-8000-000000000008'); await db.exec(`set role authenticated`);
assert.equal((await db.query('select count(*)::int n from public.enrollments')).rows[0].n, 0, 'técnico não lê CPF de quem paga nem o e-mail');
await db.exec(`reset role`); await as(U_ADULT); await db.exec(`set role authenticated`);
assert.equal((await db.query('select count(*)::int n from public.enrollments')).rows[0].n, 0);
await db.exec(`reset role`);

// 9. enroll_commit / enroll_rollback: só a chave de serviço, atômico, colunas permitidas, sem passar pela passagem manual
const TR = 'eeeeeeee-0000-4000-8000-000000000001';
await db.exec(`insert into public.tryouts(id, status) values ('${TR}', 'IN_REGISTRATION')`);
const athlete = JSON.stringify({ team_id: T, full_name: 'Marina Dias', birth_date: '2010-03-04', cpf: '52998224725', joined_at: '2027-02-20', is_active: false, id: 'ffffffff-0000-4000-8000-000000000001', raw_form_data: { a: 1 } });
const enr = JSON.stringify({ tryout_id: TR, respondent: 'guardian', google_email: 'Pai@Gmail.com', payer_cpf: '52998224725', start_date: '2027-02-20',
  quote: { cents: 2857 }, first_cents: 2857, contract_version: 'contrato-2027-v1', contract_hash: hash, accepted_meta: { ip: '1.1.1.1' } });
for (const role of ['anon', 'authenticated']) {
  await db.exec(`set role ${role}`);
  await assert.rejects(db.query('select public.enroll_commit($1::jsonb, $2::jsonb)', [athlete, enr]), /permission denied/);
  await db.exec('reset role');
}
await db.exec('set role service_role');
const committed = (await db.query('select public.enroll_commit($1::jsonb, $2::jsonb) as r', [athlete, enr])).rows[0].r;
await db.exec('reset role');
assert.notEqual(committed.athlete_id, 'ffffffff-0000-4000-8000-000000000001', 'o id vem do banco, não do navegador');
const created = (await db.query(`select a.is_active, a.full_name, e.status, e.google_email, e.first_cents, t.status as tstatus, t.athlete_id from public.athletes a
  join public.enrollments e on e.athlete_id = a.id join public.tryouts t on t.id = e.tryout_id where a.id = '${committed.athlete_id}'`)).rows[0];
assert.ok((await db.query(`select created_at from public.athletes where id = '${committed.athlete_id}'`)).rows[0].created_at, 'colunas com padrão não viram NULL');
assert.deepEqual([created.is_active, created.status, created.google_email, created.first_cents, created.tstatus, created.athlete_id],
  [true, 'awaiting_payment', 'pai@gmail.com', 2857, 'ENROLLED', committed.athlete_id]);
await db.exec('set role service_role');
await assert.rejects(db.query('select public.enroll_commit($1::jsonb, $2::jsonb)', [athlete, enr]), /já tem cadastro/);
assert.equal((await db.query('select public.enroll_rollback($1::uuid) as ok', [committed.enrollment_id])).rows[0].ok, true);
assert.equal((await db.query('select public.enroll_rollback($1::uuid) as ok', [committed.enrollment_id])).rows[0].ok, false);
await db.exec('reset role');
assert.equal((await db.query(`select count(*)::int n from public.athletes where full_name = 'Marina Dias'`)).rows[0].n, 0);
assert.deepEqual((await db.query(`select status, athlete_id from public.tryouts where id = '${TR}'`)).rows[0], { status: 'IN_REGISTRATION', athlete_id: null });
// Com cobrança já criada, o rollback não apaga nada
await db.exec('set role service_role');
const again = (await db.query('select public.enroll_commit($1::jsonb, $2::jsonb) as r', [athlete, enr])).rows[0].r;
await db.exec(`reset role; update public.enrollments set asaas_payment_id = 'pay_x' where id = '${again.enrollment_id}'; set role service_role`);
assert.equal((await db.query('select public.enroll_rollback($1::uuid) as ok', [again.enrollment_id])).rows[0].ok, false);
await db.exec('reset role');

// 10. Limite de tentativas: conta só as falhas dos últimos 30 minutos, por agendamento e por IP; só a chave de serviço
await db.exec('set role authenticated');
await assert.rejects(db.query('select public.enroll_failures($1::uuid, $2)', [TR, '1.2.3.4']), /permission denied/);
await db.exec('reset role; set role service_role');
for (let i = 0; i < 3; i++) await db.query('select public.enroll_record_attempt($1::uuid, $2, false)', [TR, '1.2.3.4']);
await db.query('select public.enroll_record_attempt($1::uuid, $2, true)', [TR, '1.2.3.4']);
assert.deepEqual((await db.query('select public.enroll_failures($1::uuid, $2) as f', [TR, '1.2.3.4'])).rows[0].f, { by_tryout: 3, by_ip: 3 });
assert.deepEqual((await db.query('select public.enroll_failures($1::uuid, $2) as f', [TR, null])).rows[0].f, { by_tryout: 3, by_ip: 0 });
await db.exec(`reset role; update private.enroll_attempts set at = now() - interval '2 hours'`);
await db.exec('set role service_role');
assert.deepEqual((await db.query('select public.enroll_failures($1::uuid, $2) as f', [TR, '1.2.3.4'])).rows[0].f, { by_tryout: 0, by_ip: 0 });
await db.exec('reset role');

// 11. Auditoria aceita as novas ações da matrícula e continua recusando as desconhecidas
for (const action of ['enroll', 'enroll_subscription_failed', 'enroll_subscription_deferred', 'create']) await db.query('insert into public.billing_audit_log(action) values ($1)', [action]);
await assert.rejects(db.query(`insert into public.billing_audit_log(action) values ('qualquer')`), /check/);

console.log('Matrícula v2 (058): privilégios, travas da matrícula paga, vínculo de acesso por e-mail Google (adulto e responsável), idempotência e leitura pela equipe passaram.');
