// Matrícula do zero (095) em PostgreSQL descartável (PGlite): rascunho inativo, mesmas etapas, primeira mensalidade no lugar da taxa e ativação.
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { CONTRATO_VERSION } = createRequire(import.meta.url)('./js/contrato-2027.js');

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
insert into public.v2_staff_stub values ('bbbbbbbb-0000-4000-8000-000000000001', 'admin', true), ('bbbbbbbb-0000-4000-8000-000000000002', 'coach', false);
insert into public.profiles(id, full_name, email, role) values ('bbbbbbbb-0000-4000-8000-000000000001', 'Admin', 'a@x', 'admin');
create function private.v2_role() returns text language sql stable as $$ select s.role from public.v2_staff_stub s where s.uid = auth.uid() $$;
create function private.v2_can(p_page text, p_mode text default 'view') returns boolean language sql stable as $$
  select coalesce((select p_mode = 'view' or s.can_edit from public.v2_staff_stub s where s.uid = auth.uid()), false) $$;
create function private.v2_team_scope(p_team uuid) returns boolean language sql stable as $$
  select private.v2_role() <> 'coach' or exists (select 1 from public.team_coaches tc where tc.team_id = p_team and tc.coach_id = auth.uid()) $$;
`);
const ADMIN = 'bbbbbbbb-0000-4000-8000-000000000001', COACH = 'bbbbbbbb-0000-4000-8000-000000000002';
const mig = f => db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await mig('049_rematricula_2027.sql'); await mig('050_rematricula_sem_atestado.sql');
const T1 = '11111111-1111-4111-8111-111111111111', T2 = '22222222-2222-4222-8222-222222222222';
await db.exec(`insert into public.teams(id, name, category) values ('${T1}', 'Equipe Collins', 'Adulto'), ('${T2}', 'Escolinha B', 'Escolinha');`);
for (const f of ['051_rematricula_contrato_pix.sql', '052_rematricula_turma_armstrong.sql', '053_rematricula_armstrong_frequencias.sql', '055_rematricula_vagas_dias_rascunho.sql', '062_rematricula_posicao.sql', '069_rematricula_taxa_asaas.sql', '092_contrato_2027_v2.sql']) await mig(f);

const ADULT = 'aaaaaaaa-0000-4000-8000-000000000001', KID = 'aaaaaaaa-0000-4000-8000-000000000002';
const kidBirth = new Date(new Date().getFullYear() - 12, 4, 10).toISOString().slice(0, 10);
await db.exec(`
insert into public.athletes(id, team_id, full_name, birth_date, cpf, rg, email, phone, emergency_contact, address, anamnesis_restrictions, height, position)
  values ('${ADULT}', '${T1}', 'Carla Souza', '1990-05-20', '529.982.247-25', '12.345.678-9', 'carla@exemplo.com', '41999990000', 'Mãe - 41 98888-0000', 'Rua Antiga, 1', 'Sim: joelho', '170', 'Oposto');
insert into public.athletes(id, team_id, full_name, birth_date, cpf, phone, parent_name, parent_cpf, parent_phone, email, emergency_contact)
  values ('${KID}', '${T2}', 'Lucas Lima', '${kidBirth}', '11144477735', '(41) 97777-1111', 'Paula Lima', '935.411.347-80', '41977771111', 'paula@exemplo.com', 'Paula - 41 97777-1111');
`);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const call = async (fn, ...args) => (await q(`select public.${fn}(${args.map((_, i) => '$' + (i + 1)).join(',')}) as r`, args))[0].r;
const fails = async (promise, pattern, msg) => { await assert.rejects(promise, e => pattern.test(e.message), msg); };



// ─── Bases que a 076 usa e que já existem em produção (stubs mínimos), depois a 076 e a 095 ───
await db.exec(`
create function private.reenroll_debt_blocked(p uuid) returns boolean language sql stable as $$ select false $$;
alter table public.reenrollments add column billing_status text, add column billing_error text, add column billing_at timestamptz;
create table public.billing_payments(id uuid primary key default gen_random_uuid(), env text default 'production', asaas_payment_id text unique not null,
  athlete_id uuid, value_cents int, status text, kind text, due_date date, paid_at_ts timestamptz, updated_at timestamptz not null default now());
create table public.billing_events(id text primary key, event text, payload jsonb default '{}', received_at timestamptz not null default now(), processed_at timestamptz, error text);
create table public.notifications(id bigserial primary key, user_id uuid, type text, title text, body text, data jsonb);
create schema cron;
create table cron.job(jobid bigserial primary key, jobname text, schedule text, command text, active boolean default true);
create table cron.job_run_details(jobid bigint, status text, start_time timestamptz, return_message text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job(jobname, schedule, command) values (n, s, c) returning jobid $$;
create function cron.unschedule(id bigint) returns boolean language sql as $$ delete from cron.job where jobid = id returning true $$;
create table public.seasons(year int primary key, trainings_from date, trainings_until date);
insert into public.seasons values (2027, current_date + 40, null);
alter table public.teams add column description text, add column available_for_booking boolean not null default true;
alter table public.athletes add column joined_at date default current_date, add column created_at timestamptz not null default now();
`);
await mig('076_nao_falhar.sql');
// em produção vem da 070 (não carregada nesta cadeia)
db.exec(readFileSync('supabase/migrations/070_rematricula_debitos_2026.sql', 'utf8').match(/create or replace function private\.reenroll_norm_name[\s\S]*?\$\$;/)[0]);
await db.exec(`update public.reenroll_offers set team_id = '${T1}' where key = 'collins'; update public.teams set competitive = true where id = '${T1}'`);
await mig('095_matricula_do_zero.sql');

const DRAFT_TEAM = '00000000-0000-4000-8000-000000002027';
const one = async (sql, p = []) => (await q(sql, p))[0];
const collinsFee = (await one(`select fee_cents from public.reenroll_offers where key = 'collins'`)).fee_cents;

// 1) Validação: nome, CPF, WhatsApp e data
let r = await call('reenroll_start_new', 'Ana', '2000-01-01', '123', '41', null);
assert.equal(r.ok, false);
assert.match(r.error, /nome e sobrenome/); assert.match(r.error, /CPF inválido/); assert.match(r.error, /WhatsApp inválido/);

// 2) Adulto novo: rascunho inativo na equipe interna, rematrícula is_new e sem pendência de 2026
const NEW_CPF = '390.533.447-05';
r = await call('reenroll_start_new', 'ana maria da silva', '1998-03-04', NEW_CPF, '(41) 99999-1234', null);
assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.existing, false);
const tok = r.token;
let data = await call('reenroll_get', tok);
assert.equal(data.athletes.length, 1);
const NEW = data.athletes[0].id;
assert.equal(data.athletes[0].is_new, true, 'reenroll_get informa a matrícula do zero');
let ath = await one(`select full_name, is_active, team_id, cpf, phone, parent_cpf, raw_form_data ->> 'source' src from public.athletes where id = $1`, [NEW]);
assert.deepEqual([ath.full_name, ath.is_active, ath.team_id, ath.cpf, ath.parent_cpf, ath.src], ['Ana Maria da Silva', false, DRAFT_TEAM, '390.533.447-05', null, 'matricula-do-zero']);
let re = await one(`select is_new, debt_status, status from public.reenrollments where athlete_id = $1`, [NEW]);
assert.deepEqual([re.is_new, re.debt_status, re.status], [true, 'liberado', 'em_andamento']);
assert.equal((await one(`select is_active from public.teams where id = $1`, [DRAFT_TEAM])).is_active, false, 'equipe dos rascunhos é inativa');

// 3) Mesmo CPF e nascimento de novo: retoma o rascunho (não cria outro)
r = await call('reenroll_start_new', 'Ana Maria da Silva', '1998-03-04', '39053344705', '41999991234', null);
assert.equal(r.ok, true);
assert.equal((await call('reenroll_get', r.token)).athletes[0].id, NEW, 'retoma o mesmo rascunho');
assert.equal((await one(`select count(*)::int n from public.athletes where team_id = $1`, [DRAFT_TEAM])).n, 1);

// 4) CPF e nascimento de quem já é atleta ativo(a): segue pela rematrícula normal
r = await call('reenroll_start_new', 'Carla Souza', '1990-05-20', '52998224725', '41999990000', null);
assert.equal(r.ok, true); assert.equal(r.existing, true);
assert.deepEqual((await call('reenroll_get', r.token)).athletes.map(a => a.id), [ADULT]);

// 4b) WhatsApp do cadastro + nascimento (CPF diferente): também segue pela rematrícula, sem criar outro cadastro
r = await call('reenroll_start_new', 'Carla Souza', '1990-05-20', '111.444.777-35', '(41) 99999-0000', null);
assert.equal(r.ok, true); assert.equal(r.existing, true);
// 4c) Mesmo nome e nascimento de atleta ativo(a), com CPF e WhatsApp desconhecidos: recusa, sem sessão e sem cadastro
r = await call('reenroll_start_new', 'CARLA  souza', '1990-05-20', '935.411.347-80', '41933332222', null);
assert.equal(r.ok, false); assert.equal(r.already, true); assert.equal(r.token, undefined);
assert.equal((await one(`select count(*)::int n from public.athletes where team_id = $1`, [DRAFT_TEAM])).n, 1, 'nenhum rascunho novo');

// 5) As mesmas etapas, sem "confirme que está correto" (os dados são da própria pessoa)
const cad = { full_name: 'Ana Maria da Silva', cpf: NEW_CPF, rg: '12.345.678-9', birth_date: '1998-03-04', email: 'ana@exemplo.com', phone: '41999991234',
  emergency_name: 'jose da silva', emergency_relation: 'Pai', emergency_phone: '41988887777' };
await call('reenroll_save', tok, NEW, 'cadastro', { fields: cad, confirmed: [] });
await call('reenroll_save', tok, NEW, 'endereco', { cep: '80000-000', rua: 'Rua Nova', numero: '10', bairro: 'Centro', cidade: 'Curitiba', uf: 'PR' });
const health = { estatura: '165', peso: '60', q3: 'Não', q4: ['Não'], q9: 'Regular', q9_1: '4', q10: ['Sedentarismo'], q12: ['Asma'], q13: ['Mãe'], q15: '' };
for (const n of [1, 2, 5, 6, 7, 8, 11, 14]) health['q' + n + '_yn'] = 'Não';
await call('reenroll_save', tok, NEW, 'saude', health);
await call('reenroll_save', tok, NEW, 'equipe', { offer_key: 'collins', position: 'Ponteiro' });
await call('reenroll_save', tok, NEW, 'termos', { contrato: true, dados: true, declaracao: true, imagem: false, hash: 'b'.repeat(64), version: CONTRATO_VERSION, ua: 'Teste' });
assert.equal((await one(`select private.reenroll_contract_data(r, false) ->> 'novo' n from public.reenrollments r where athlete_id = $1`, [NEW])).n, 'true', 'contrato com a variante de atleta novo');

// 6) Valor a pagar: o plano da turma (primeira mensalidade), não a taxa
let ctx = await call('reenroll_pay_context', tok, NEW);
assert.deepEqual([ctx.fee_cents, ctx.is_new, ctx.ready], [collinsFee, true, true]);
assert.equal((await call('reenroll_pay_context', (await call('reenroll_start', '52998224725', '1990-05-20')).token, ADULT)).fee_cents, 4000, 'rematrícula segue com R$ 40,00');

// 7) Trocar de turma com Pix gerado: o Pix antigo deixa de valer (valor diferente)
await call('reenroll_pay_attach', NEW, 'pay_new_1');
await call('reenroll_save', tok, NEW, 'equipe', { offer_key: 'escolinha-b' });
assert.equal((await one(`select asaas_payment_id from public.reenrollments where athlete_id = $1`, [NEW])).asaas_payment_id, null);
await call('reenroll_save', tok, NEW, 'equipe', { offer_key: 'collins', position: 'Ponteiro' });
await call('reenroll_save', tok, NEW, 'termos', { contrato: true, dados: true, declaracao: true, imagem: false, hash: 'b'.repeat(64), version: CONTRATO_VERSION, ua: 'Teste' });
await call('reenroll_pay_attach', NEW, 'pay_new_2');

// 8) Pagamento menor que a primeira mensalidade é recusado; o valor certo conclui e ativa
await fails(call('reenroll_pay_paid', NEW, 'pay_new_2', 4000), /Valor pago menor/);
const paid = await call('reenroll_pay_paid', NEW, 'pay_new_2', collinsFee);
assert.equal(paid.finished, true); assert.equal(paid.confirmed, true, 'sem 2026, a matrícula já nasce confirmada');
ath = await one(`select is_active, team_id, joined_at::text j, position, email, terms_accepted from public.athletes where id = $1`, [NEW]);
const from = (await one(`select trainings_from::text f from public.seasons where year = 2027`)).f;
assert.deepEqual([ath.is_active, ath.team_id, ath.j, ath.position, ath.email, ath.terms_accepted], [true, T1, from, 'Ponteiro', 'ana@exemplo.com', true]);
re = await one(`select status, fee_due_cents, confirmed_at is not null c from public.reenrollments where athlete_id = $1`, [NEW]);
assert.deepEqual([re.status, re.fee_due_cents, re.c], ['concluida', collinsFee, true]);

// 10) Menor de idade: CPF e WhatsApp viram os do(a) responsável
const kidB = new Date(new Date().getFullYear() - 10, 1, 2).toISOString().slice(0, 10);
r = await call('reenroll_start_new', 'Pedro Henrique Costa', kidB, '111.444.777-35', '41977776666', null);
const KIDNEW = (await call('reenroll_get', r.token)).athletes[0].id;
ath = await one(`select cpf, phone, parent_cpf, parent_phone from public.athletes where id = $1`, [KIDNEW]);
assert.deepEqual([ath.cpf, ath.phone, ath.parent_cpf], [null, null, '111.444.777-35']);

// 11) Limite de tentativas sem sucesso para o mesmo CPF
for (let i = 0; i < 5; i++) await call('reenroll_start_new', 'X', '1999-01-01', '248.438.034-80', '1', null);
r = await call('reenroll_start_new', 'Joana Prado', '1999-01-01', '248.438.034-80', '41966665555', null);
assert.equal(r.ok, false); assert.match(r.error, /Muitas tentativas/);

// 12) Depois do início dos treinos, a matrícula do zero fecha (vale o caminho da aula experimental)
await db.exec(`update public.seasons set trainings_from = current_date where year = 2027`);
r = await call('reenroll_start_new', 'Bruna Lopes Vieira', '2001-02-03', '529.982.247-25', '41955554444', null);
assert.equal(r.ok, false); assert.match(r.error, /já começaram/);

// 13) Permissões: o formulário (anon) chama; as auxiliares não
const g = await one(`select has_function_privilege('anon', 'public.reenroll_start_new(text,date,text,text,text)', 'execute') a,
  has_function_privilege('anon', 'private.reenroll_amount(public.reenrollments)', 'execute') b`);
assert.deepEqual([g.a, g.b], [true, false]);

// 13b) 101: quem já se matriculou pelo chat (enrollments aguardando pagamento ou paga) não segue na rematrícula nem paga a taxa
await db.exec(`create table public.enrollments(id uuid primary key default gen_random_uuid(), athlete_id uuid, status text not null)`);
await mig('101_rematricula_bloqueia_matricula_chat.sql');
await mig('101_rematricula_bloqueia_matricula_chat.sql'); // aplicar de novo não duplica a trava
for (const sig of ['public.reenroll_save(text,uuid,text,jsonb)', 'public.reenroll_pay_context(text,uuid)', 'private.reenroll_finish_core(uuid)'])
  assert.equal(((await one(`select pg_get_functiondef($1::regprocedure) d`, [sig])).d.match(/reenroll_block_chat_enrolled/g) || []).length, 1, `${sig} com uma trava`);
const tk = (await call('reenroll_start', '52998224725', '1990-05-20')).token;
assert.equal((await call('reenroll_pay_context', tk, ADULT)).fee_cents, 4000, 'sem matrícula pelo chat, a rematrícula segue');
await db.exec(`insert into public.enrollments(athlete_id, status) values ('${ADULT}', 'paid')`);
await fails(call('reenroll_pay_context', tk, ADULT), /já foi feita pelo chat/, 'não gera a cobrança da taxa');
await fails(call('reenroll_save', tk, ADULT, 'endereco', { cep: '80000-000', rua: 'Rua Nova', numero: '10', bairro: 'Centro', cidade: 'Curitiba', uf: 'PR' }), /já foi feita pelo chat/);
await fails(call('reenroll_finish', tk, ADULT), /já foi feita pelo chat/);
await db.exec(`update public.enrollments set status = 'awaiting_payment' where athlete_id = '${ADULT}'`);
await fails(call('reenroll_pay_context', tk, ADULT), /já foi feita pelo chat/, 'aguardando pagamento também bloqueia');
await db.exec(`update public.enrollments set status = 'canceled' where athlete_id = '${ADULT}'`);
assert.equal((await call('reenroll_pay_context', tk, ADULT)).fee_cents, 4000, 'matrícula cancelada não bloqueia');
assert.equal((await one(`select has_function_privilege('anon', 'private.reenroll_block_chat_enrolled(uuid)', 'execute') a`)).a, false);
await mig('ROLLBACK_101.sql');
for (const sig of ['public.reenroll_save(text,uuid,text,jsonb)', 'public.reenroll_pay_context(text,uuid)', 'private.reenroll_finish_core(uuid)'])
  assert.ok(!(await one(`select pg_get_functiondef($1::regprocedure) d`, [sig])).d.includes('reenroll_block_chat_enrolled'), `${sig} sem a trava depois da reversão`);
assert.ok(readFileSync('supabase/VERIFY_101.sql', 'utf8').includes('reenroll_block_chat_enrolled'));

// 13c) 102: quem está com a matrícula em andamento pelo chat é levado ao chat ao se identificar na rematrícula
const cpfGen = base => { const d = base.split('').map(Number); for (const n of [9, 10]) { let t = 0; for (let i = 0; i < n; i++) t += d[i] * (n + 1 - i); const r = (t * 10) % 11; d.push(r === 10 ? 0 : r); } return d.join(''); };
await db.exec(`update public.seasons set trainings_from = current_date + 40 where year = 2027;
create table public.tryouts(id uuid primary key default gen_random_uuid(), name text, minor_name text, phone text, whatsapp_phone text, status text, athlete_id uuid, archived_at timestamptz);
alter table public.enrollments add column tryout_id uuid, add column created_at timestamptz not null default now();
delete from public.enrollments;
insert into public.tryouts(name, whatsapp_phone, status) values ('Bruno Alves', '(41) 98765-4321', 'IN_REGISTRATION');
insert into public.tryouts(name, minor_name, whatsapp_phone, status, archived_at) values ('Rita Prado', 'Davi Prado', '41986543210', 'IN_REGISTRATION', now());`);
await mig('102_rematricula_leva_ao_chat.sql');
await mig('102_rematricula_leva_ao_chat.sql'); // aplicar de novo não duplica
for (const sig of ['public.reenroll_start(text,date,text)', 'public.reenroll_start_new(text,date,text,text,text)'])
  assert.equal(((await one(`select pg_get_functiondef($1::regprocedure) d`, [sig])).d.match(/reenroll_chat_route\(/g) || []).length, 1, `${sig} consulta o chat uma vez`);
r = await call('reenroll_start', '41987654321', '2001-01-01');
assert.deepEqual([r.ok, r.chat, r.whatsapp, r.token], [false, 'continue', '(41) 98765-4321', undefined], 'agendamento aprovado: vai para o chat');
const drafts = async () => (await one(`select count(*)::int n from public.athletes where team_id = $1`, [DRAFT_TEAM])).n;
const before = await drafts();
r = await call('reenroll_start_new', 'Bruno Alves Souza', '2001-01-01', cpfGen('123456789'), '41 98765-4321', null);
assert.equal(r.chat, 'continue', 'matrícula do zero com o mesmo WhatsApp e primeiro nome: vai para o chat');
assert.equal(await drafts(), before, 'sem rascunho');
r = await call('reenroll_start_new', 'Carlos Alves Souza', '2005-01-01', cpfGen('987654321'), '41 98765-4321', null);
assert.equal(r.ok, true, 'irmão (outro primeiro nome) segue na matrícula do zero'); assert.equal(r.chat, undefined);
r = await call('reenroll_start', '41986543210', '2001-01-01');
assert.equal(r.ok, false); assert.equal(r.chat, undefined, 'agendamento arquivado não desvia');
await db.exec(`insert into public.tryouts(id, name, whatsapp_phone, status, athlete_id) values ('cccccccc-0000-4000-8000-000000000001', 'Carla Souza', '41912345678', 'ENROLLED', '${ADULT}');
insert into public.enrollments(athlete_id, status, tryout_id) values ('${ADULT}', 'awaiting_payment', 'cccccccc-0000-4000-8000-000000000001');`);
r = await call('reenroll_start', '52998224725', '1990-05-20');
assert.deepEqual([r.ok, r.chat, r.whatsapp], [false, 'continue', '(41) 91234-5678'], 'matrícula pelo chat aguardando pagamento: vai para o chat, com o WhatsApp do agendamento');
await db.exec(`update public.enrollments set status = 'paid' where athlete_id = '${ADULT}'`);
r = await call('reenroll_start', '52998224725', '1990-05-20');
assert.deepEqual([r.ok, r.chat], [false, 'done']); assert.match(r.error, /já foi feita pelo chat/);
const mixed = (await one(`select private.reenroll_chat_route(array['${ADULT}','${KID}']::uuid[], null, null) r`)).r;
assert.deepEqual(mixed, { ids: [KID] }, 'com irmãos, só o(a) atleta do chat sai da sessão');
assert.equal((await one(`select has_function_privilege('anon', 'private.reenroll_chat_route(uuid[],text,text)', 'execute') a`)).a, false);
// 131) Trava contra cadastro duplicado de quem já foi atleta
const defBefore131 = (await one(`select pg_get_functiondef('public.reenroll_start_new(text,date,text,text,text)'::regprocedure) d`)).d;
const EX = 'aaaaaaaa-0000-4000-8000-000000000131', EX_CPF = cpfGen('131131131');
await db.exec(`insert into public.athletes(id, team_id, full_name, birth_date, cpf, phone, is_active) values ('${EX}', '${T1}', 'Otavio Exemplo Lima', '2004-06-07', '${EX_CPF}', '41961616161', false)`);
await mig('131_trava_cadastro_duplicado.sql');
await mig('131_trava_cadastro_duplicado.sql'); // aplicar de novo não duplica
const total = async () => (await one(`select count(*)::int n from public.athletes`)).n;
let n0 = await total();
r = await call('reenroll_start_new', 'Otavio Exemplo Lima', '2004-06-07', EX_CPF, '41 96161-6161', null);
assert.deepEqual([r.ok, r.already], [false, true], 'ex-atleta inativo pelo CPF: aviso, sem rascunho'); assert.match(r.error, /cadastro anterior/);
r = await call('reenroll_start_new', 'Otávio  exemplo lima', '2004-06-07', cpfGen('454545454'), '41 95454-5454', null);
assert.deepEqual([r.ok, r.already], [false, true], 'mesmo nome e nascimento (CPF digitado diferente): aviso');
r = await call('reenroll_start_new', 'Otavio Lima', '2004-06-07', cpfGen('565656565'), '(41) 96161-6161', null);
assert.deepEqual([r.ok, r.already], [false, true], 'mesmo WhatsApp e nascimento: aviso');
assert.equal(await total(), n0, 'nenhum cadastro novo');
// Responsável que já foi atleta (CPF dele no campo cpf do próprio cadastro) matricula o filho: não é barrado
const kidB131 = new Date(new Date().getFullYear() - 9, 1, 1).toISOString().slice(0, 10);
r = await call('reenroll_start_new', 'Theo Exemplo Lima', kidB131, EX_CPF, '41 97878-7878', null);
assert.equal(r.ok, true, 'filho de ex-atleta, com o CPF do responsável: segue na matrícula do zero'); n0 = await total();
r = await call('reenroll_start_new', 'Marina Nova Rocha', '2006-02-02', cpfGen('676767676'), '41 96767-6767', null);
assert.equal(r.ok, true, 'atleta realmente novo segue normalmente'); assert.equal(await total(), n0 + 1);
// Gatilho: vale para qualquer gravação nova (Novo atleta do Huddle, matrícula depois da aula experimental)
const dupErr = e => /Já existe um cadastro deste\(a\) atleta/.test(e.message) && e.hint === 'validation';
await assert.rejects(db.exec(`insert into public.athletes(team_id, full_name, birth_date, cpf) values ('${T2}', 'Outro Nome', '2010-01-01', '${EX_CPF.replace(/(\d{3})(\d{3})(\d{3})/, '$1.$2.$3-')}')`), dupErr, 'mesmo CPF do atleta, com máscara');
await assert.rejects(db.exec(`insert into public.athletes(team_id, full_name, birth_date) values ('${T2}', 'OTÁVIO EXEMPLO LIMA', '2004-06-07')`), dupErr, 'mesmo nome e nascimento');
await db.exec(`insert into public.athletes(team_id, full_name, birth_date, parent_cpf) values ('${T2}', 'Gêmeo Exemplo Lima', '2004-06-07', '${EX_CPF}')`); // CPF só como responsável e outro nome: passa (irmãos)
await db.exec(`insert into public.athletes(team_id, full_name, birth_date, cpf, is_active) values ('${DRAFT_TEAM}', 'Rascunho Teste Silva', '2003-03-03', '${cpfGen('787878787')}', false)`);
await db.exec(`insert into public.athletes(team_id, full_name, birth_date, cpf) values ('${T1}', 'Rascunho Teste Silva', '2003-03-03', '${cpfGen('787878787')}')`); // rascunho da matrícula do zero não trava a matrícula real
await db.exec(`update public.athletes set is_active = true where id = '${EX}'`); // reativar continua livre
await db.exec(`insert into public.athletes(team_id, full_name, cpf) values ('${T2}', 'Sem Cpf Um', '000.000.000-00'), ('${T2}', 'Sem Cpf Dois', '00000000000')`); // CPF de enchimento não trava
assert.equal((await one(`select has_function_privilege('anon', 'private.athletes_block_duplicate()', 'execute') a`)).a, false);
// 137) Limite de tentativas que não se contorna (SAP-04, SDB-05)
const V137 = 'aaaaaaaa-0000-4000-8000-000000000137', V_BIRTH = '2010-03-03';
await db.exec(`insert into public.athletes(id, team_id, full_name, birth_date, cpf, parent_cpf, parent_phone, is_active) values ('${V137}', '${T1}', 'Vitor Teste Lima', '${V_BIRTH}', null, '${cpfGen('137137137')}', '41977771370', true)`);
await mig('137_rematricula_limite_tentativas.sql');
await mig('137_rematricula_limite_tentativas.sql'); // aplicar de novo não muda nada
await db.exec(`delete from private.reenroll_attempts`);
const fmts = ['41977771370', '5541977771370', '4177771370', '554177771370']; // o mesmo celular nos 4 formatos aceitos
for (let i = 0; i < 5; i++) { r = await call('reenroll_start', fmts[i % 4], `2000-01-0${i + 1}`); assert.equal(r.ok, false); }
r = await call('reenroll_start', fmts[1], V_BIRTH);
assert.match(r.error, /Muitas tentativas/, '137: o 6º palpite, em outro formato do mesmo celular, já é barrado');
await db.exec(`update private.reenroll_attempts set at = now() - interval '2 hours'`);
r = await call('reenroll_start', fmts[2], V_BIRTH); assert.equal(r.ok, true, '137: passados 30 min, quem sabe a data entra');
for (let i = 0; i < 5; i++) await call('reenroll_start', fmts[3], `2000-02-0${i + 1}`);
await db.exec(`update private.reenroll_attempts set at = now() - interval '2 hours'`);
r = await call('reenroll_start', fmts[0], V_BIRTH); assert.match(r.error, /Muitas tentativas/, '137: 10 erros no dia barram até o dia seguinte');
r = await call('reenroll_start', cpfGen('137137137'), V_BIRTH); assert.equal(r.ok, true, '137: pelo CPF a pessoa ainda entra');
// desvio ao chat só pelo WhatsApp conta como erro
await db.exec(`delete from private.reenroll_attempts`);
r = await call('reenroll_start', '41987654321', '2001-01-01'); assert.equal(r.chat, 'continue');
assert.equal((await one(`select count(*)::int n from private.reenroll_attempts where not ok`)).n, 1, '137: desvio ao chat sem atleta conta como erro');
// matrícula do zero: no máximo 3 rascunhos por dia com o mesmo WhatsApp
const d0 = await drafts();
for (let i = 0; i < 3; i++) { r = await call('reenroll_start_new', 'Marcos Teste Rocha', `2009-0${i + 1}-15`, cpfGen(`70${i}70${i}70${i}`), '(41) 97777-1370', null); assert.equal(r.ok, true); }
assert.equal(await drafts(), d0 + 3);
r = await call('reenroll_start_new', 'Marcos Teste Rocha', '2009-07-15', cpfGen('808808808'), '41 97777-1370', null);
assert.match(r.error, /Muitas tentativas/, '137: 4º rascunho no dia com o mesmo WhatsApp é barrado'); assert.equal(await drafts(), d0 + 3);
r = await call('reenroll_start_new', 'Marcos Teste Rocha', '2009-01-15', cpfGen('700700700'), '(41) 97777-1370', null);
assert.equal(r.ok, true, '137: retomar o próprio rascunho continua valendo');
r = await call('reenroll_start_new', 'Vitor Teste Lima', V_BIRTH, cpfGen('909909909'), '41977771370', null);
assert.match(r.error, /Muitas tentativas/, '137: travado no dia até acertando a data (senão a trava denunciaria o acerto)');
await db.exec(`update public.athletes set created_at = now() - interval '2 days' where raw_form_data ->> 'source' = 'matricula-do-zero'`);
r = await call('reenroll_start_new', 'Vitor Teste Lima', V_BIRTH, cpfGen('909909909'), '41977771370', null);
assert.equal(r.ok, true, '137: no dia seguinte quem acerta a data é levado à rematrícula'); assert.equal(r.existing, true);
await mig('ROLLBACK_137.sql');
assert.ok(!(await one(`select pg_get_functiondef('public.reenroll_start(text,date,text)'::regprocedure) d`)).d.includes("'tel:'"), 'ROLLBACK_137 volta o texto anterior');
await db.exec(`delete from private.reenroll_attempts; delete from public.athletes where id = '${V137}'`);
await mig('ROLLBACK_131.sql');
assert.equal((await one(`select count(*)::int n from pg_trigger where tgname = 'b_block_duplicate'`)).n, 0);
assert.equal((await one(`select pg_get_functiondef('public.reenroll_start_new(text,date,text,text,text)'::regprocedure) d`)).d, defBefore131, 'reversão devolve a função de produção (igual à 102 do repositório)');
await db.exec(`delete from public.reenrollments where athlete_id in (select id from public.athletes where full_name in ('Marina Nova Rocha','Gêmeo Exemplo Lima','Rascunho Teste Silva','Otavio Exemplo Lima','Theo Exemplo Lima','Sem Cpf Um','Sem Cpf Dois'));
  delete from public.athletes where full_name in ('Marina Nova Rocha','Gêmeo Exemplo Lima','Rascunho Teste Silva','Otavio Exemplo Lima','Theo Exemplo Lima','Sem Cpf Um','Sem Cpf Dois')`);
console.log('131: ex-atleta não ganha cadastro novo (matrícula do zero avisa; gatilho barra qualquer gravação nova); reversão volta ao estado de produção.');
await mig('ROLLBACK_102.sql');
for (const sig of ['public.reenroll_start(text,date,text)', 'public.reenroll_start_new(text,date,text,text,text)']) {
  const d = (await one(`select pg_get_functiondef($1::regprocedure) d`, [sig])).d;
  assert.ok(!d.includes('reenroll_chat_route') && !d.includes('v_chat'), `${sig} sem a 102`);
}
assert.equal((await call('reenroll_start', '52998224725', '1990-05-20')).ok, true, 'depois da reversão, a identificação volta ao normal');
assert.ok(readFileSync('supabase/VERIFY_102.sql', 'utf8').includes('reenroll_chat_route'));
await db.exec(`delete from public.enrollments; update public.seasons set trainings_from = current_date where year = 2027`);

// 14) Reversão: desfaz as trocas nas funções, apaga rascunhos e tira as colunas; a rematrícula continua funcionando
await mig('ROLLBACK_095.sql');
for (const sig of ['public.reenroll_get(text)', 'public.reenroll_save(text,uuid,text,jsonb)', 'public.reenroll_pay_context(text,uuid)', 'public.reenroll_pay_paid(uuid,text,integer)',
  'private.reenroll_contract_data(public.reenrollments,boolean)', 'private.reenroll_finish_core(uuid)']) {
  const def = (await one(`select pg_get_functiondef($1::regprocedure) d`, [sig])).d;
  assert.ok(!/is_new|fee_due_cents|reenroll_amount/.test(def), `${sig} sem resto da 095`);
}
assert.equal((await one(`select count(*)::int n from information_schema.columns where table_name = 'reenrollments' and column_name in ('is_new', 'fee_due_cents')`)).n, 0);
assert.equal((await one(`select count(*)::int n from public.athletes where id = $1 and is_active`, [NEW])).n, 1, 'concluída fica como atleta comum');
assert.equal((await one(`select count(*)::int n from public.athletes where id = $1`, [KIDNEW])).n, 0, 'rascunho não concluído sai');
const k2 = await call('reenroll_start', '52998224725', '1990-05-20');
assert.equal((await call('reenroll_get', k2.token)).athletes[0].id, ADULT, 'rematrícula segue depois da reversão');
assert.ok(readFileSync('supabase/VERIFY_095.sql', 'utf8').includes('reenroll_start_new'));
console.log('095: matrícula do zero cria rascunho inativo, retoma, desvia quem já é atleta, cobra a primeira mensalidade e ativa na conclusão.');
