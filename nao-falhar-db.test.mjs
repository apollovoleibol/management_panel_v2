// Fase 1 "não falhar" — migração 076 em PostgreSQL descartável (PGlite). Uso: node nao-falhar-db.test.mjs (PGlite em .verification).
// Uso: instalar @electric-sql/pglite em .verification e rodar `node rematricula-asaas-db.test.mjs`.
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


const as = uid => db.query('update public.app_user set uid = $1', [uid]);
const { token } = await call('reenroll_start', '52998224725', '1990-05-20');
let data = await call('reenroll_get', token);
const me = () => data.athletes.find(a => a.id === ADULT);
const { position: _p, ...rest } = me().data;
await call('reenroll_save', token, ADULT, 'cadastro', { fields: { ...rest, emergency_name: 'maria souza', emergency_relation: 'Mãe', emergency_phone: '41988880000' }, confirmed: Object.keys(rest) });
await call('reenroll_save', token, ADULT, 'endereco', { cep: '80000-000', rua: 'Rua Nova', numero: '10', bairro: 'Centro', cidade: 'Curitiba', uf: 'PR' });
const health = { estatura: '171', peso: '68,5', q3: 'Não', q4: ['Não'], q9: 'Regular', q9_1: '4', q10: ['Sedentarismo'], q12: ['Asma'], q13: ['Mãe'], q15: '' };
for (const n of [1, 2, 5, 6, 7, 8, 11, 14]) health['q' + n + '_yn'] = 'Não';
await call('reenroll_save', token, ADULT, 'saude', health);
await call('reenroll_save', token, ADULT, 'equipe', { offer_key: 'collins' });

// ─── Bases que a 076 usa e que já existem em produção (stubs mínimos) ───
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
`);

// Contrato aceito e Pix da taxa criado, como no formulário
const TERMS = { contrato: true, dados: true, declaracao: true, imagem: true, hash: 'a'.repeat(64), version: CONTRATO_VERSION, ua: 'Teste' };
await call('reenroll_save', token, ADULT, 'termos', TERMS);
await call('reenroll_pay_attach', ADULT, 'pay_1');

await mig('076_nao_falhar.sql');
assert.equal((await q(`select count(*)::int n from cron.job where jobname = 'ops-alert'`))[0].n, 1, 'alerta agendado a cada 15 minutos');

const reen = async id => (await q(`select status, fee_status, autofinish_error from public.reenrollments where athlete_id = $1`, [id]))[0];

// 1) Aviso do Asaas gravado como pendente: nada muda
await q(`insert into public.billing_payments(asaas_payment_id, athlete_id, value_cents, status, kind) values ('pay_1', $1, 4000, 'PENDING', 'rematricula')`, [ADULT]);
assert.deepEqual(await reen(ADULT), { status: 'em_andamento', fee_status: 'pendente', autofinish_error: null });

// 2) Pago, com a família fora da tela: baixa da taxa E conclusão no servidor, com a ficha atualizada
await q(`update public.billing_payments set status = 'RECEIVED', paid_at_ts = now() where asaas_payment_id = 'pay_1'`);
assert.deepEqual(await reen(ADULT), { status: 'concluida', fee_status: 'aprovado', autofinish_error: null }, 'pagou e não voltou: concluída mesmo assim');
const ficha = (await q(`select address, height from public.athletes where id = $1`, [ADULT]))[0];
assert.match(ficha.address, /Rua Nova/, 'o endereço da rematrícula foi para a ficha'); assert.equal(ficha.height, '171');
// Aviso repetido e a tela da família depois: inofensivos, e a foto da ficha anterior não é sobrescrita
const prevOf = async () => (await q(`select previous_data::text p from public.reenrollments where athlete_id = $1`, [ADULT]))[0].p;
const prev = await prevOf();
assert.doesNotMatch(prev, /Rua Nova/, 'previous_data guarda a ficha de antes');
await q(`update public.billing_payments set status = 'CONFIRMED' where asaas_payment_id = 'pay_1'`);
assert.equal((await call('reenroll_finish', token, ADULT)).ok, true, 'a família ainda pode tocar em Concluir');
assert.equal((await call('reenroll_pay_paid', ADULT, 'pay_1', 4000)).finished, true);
assert.equal(await prevOf(), prev, 'concluir de novo não troca a ficha anterior');

// 3) Pago com etapa faltando: a taxa é baixada, a rematrícula fica aberta e vira exceção (sem desfazer o pagamento)
const k = await call('reenroll_start', '11144477735', kidBirth);
await call('reenroll_save', k.token, KID, 'endereco', { cep: '80000-000', rua: 'Rua B', numero: '5', bairro: 'Centro', cidade: 'Curitiba', uf: 'PR' });
await call('reenroll_pay_attach', KID, 'pay_2');
await q(`insert into public.billing_payments(asaas_payment_id, athlete_id, value_cents, status, kind) values ('pay_2', $1, 4000, 'RECEIVED', 'rematricula')`, [KID]);
assert.deepEqual(await reen(KID), { status: 'em_andamento', fee_status: 'aprovado', autofinish_error: null }, 'falta etapa: não conclui, mas o pagamento fica');

// 4) Saúde do sistema: só administração e financeiro
await as(COACH);
await fails(call('ops_health'), /administração e o financeiro/);
await as(ADMIN);
await q(`update public.reenrollments set fee_paid_at = now() - interval '1 hour' where athlete_id = $1`, [KID]);
let h = await call('ops_health');
const exc = key => h.exceptions.find(e => e.key === key);
assert.equal(exc('reenroll_paid_open').count, 1);
assert.equal(exc('reenroll_paid_open').items[0].name, 'Lucas Lima');
assert.match(exc('reenroll_paid_open').items[0].detail, /^Falta: /, 'diz o que falta');
assert.equal(exc('reenroll_fee_unsynced').count, 0);
assert.ok(h.cron.some(c => c.name === 'ops-alert'));
// Rematrícula concluída sem CPF de quem paga: aparece antes de a geração falhar
assert.equal(exc('payer_cpf_missing').count, 0);
await q(`update public.athletes set cpf = null where id = $1`, [ADULT]);
h = await call('ops_health');
assert.equal(exc('payer_cpf_missing').count, 1); assert.equal(exc('payer_cpf_missing').items[0].detail, 'CPF do atleta');
await q(`update public.athletes set cpf = '529.982.247-25' where id = $1`, [ADULT]);
// Geração com erro
await q(`update public.reenrollments set billing_status = 'erro', billing_error = 'CPF de quem paga ausente', billing_at = now() where athlete_id = $1`, [ADULT]);
h = await call('ops_health');
assert.equal(exc('billing_failed').count, 1);
await q(`update public.reenrollments set billing_status = 'criada' where athlete_id = $1`, [ADULT]);
// Falha registrada pelo servidor (Pix sem QR Code) e resolvida pela administração
await q(`insert into public.ops_events(kind, ref) values ('pix_empty', 'pay_9')`);
h = await call('ops_health');
assert.equal(exc('ops_events').count, 1); assert.equal(exc('ops_events').items[0].name, 'Pix sem QR Code');
await call('ops_event_resolve', exc('ops_events').items[0].id);
h = await call('ops_health');
assert.equal(exc('ops_events').count, 0);

// 5) Alertas: avisa uma vez, não repete sem piorar, e volta a avisar quando reaparece
await q(`insert into public.billing_events(id, event, received_at) values ('evt_1', 'PAYMENT_RECEIVED', now() - interval '1 hour')`);
const tick = async () => (await q(`select private.ops_alert_tick() as n`))[0].n;
assert.equal(await tick(), 2, 'rematrícula travada + aviso do Asaas parado');
const notes = await q(`select user_id, type, title from public.notifications order by id`);
assert.deepEqual(notes.map(n => [n.user_id, n.type]), [[ADMIN, 'ops_alert'], [ADMIN, 'ops_alert']], 'só para administradores');
assert.equal(await tick(), 0, 'o mesmo problema não repete a cada 15 minutos');
await q(`update public.billing_events set processed_at = now() where id = 'evt_1'`);
await q(`update public.reenrollments set status = 'declinada' where athlete_id = $1`, [KID]);
assert.equal(await tick(), 0);
assert.equal((await q(`select count(*)::int n from private.ops_alert_state`))[0].n, 0, 'resolvido: sai do registro');
await q(`update public.billing_events set processed_at = null where id = 'evt_1'`);
assert.equal(await tick(), 1, 'voltou: avisa de novo');
await q(`update public.billing_events set processed_at = now() where id = 'evt_1'`);
assert.equal(await tick(), 0);

// Dia sem avisos não é falha; cobrança de produção pendente 2 dias depois de vencer é aviso perdido (sandbox não conta)
await q(`update public.billing_events set received_at = now() - interval '5 days'`);
await q(`insert into public.billing_payments(env, asaas_payment_id, value_cents, status, kind, due_date) values
  ('production', 'pay_open', 12000, 'PENDING', 'mensalidade', current_date + 3),
  ('sandbox', 'pay_sb', 12000, 'PENDING', 'avulsa', current_date - 30)`);
assert.equal(await tick(), 0, '5 dias sem aviso, cobrança ainda no prazo: sem alarme');
assert.equal((await q(`select (private.ops_snapshot() -> 'webhook' ->> 'open_charges')::int n`))[0].n, 1, 'sandbox fora da conta');
await q(`update public.billing_payments set due_date = current_date - 3 where asaas_payment_id = 'pay_open'`);
assert.equal(await tick(), 1, 'venceu há 3 dias e segue pendente: avisa');
assert.match((await q(`select title from public.notifications order by id desc limit 1`))[0].title, /Avisos do Asaas perdidos/);
await q(`update public.billing_payments set status = 'OVERDUE' where asaas_payment_id = 'pay_open'`);
assert.equal(await tick(), 0, 'o aviso de vencida chegou: resolvido');

// 6) A migração dá baixa em quem pagou antes dela (pagamento gravado sem o gatilho)
await q(`drop trigger billing_payments_reenroll_fee on public.billing_payments`);
await q(`update public.reenrollments set status = 'em_andamento', fee_status = 'pendente', asaas_payment_id = 'pay_3' where athlete_id = $1`, [KID]);
await q(`insert into public.billing_payments(asaas_payment_id, athlete_id, value_cents, status, kind) values ('pay_3', $1, 4000, 'RECEIVED', 'rematricula')`, [KID]);
await mig('076_nao_falhar.sql');
assert.equal((await reen(KID)).fee_status, 'aprovado', 'reaplicar a migração recupera o pagamento sem baixa');

console.log('076: taxa paga conclui no servidor, exceções e saúde só para administração e financeiro, alertas sem repetição.');
