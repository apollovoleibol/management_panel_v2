// Rematrícula 2027 — migração 069 (taxa por Pix do Asaas e pendências de 2026) em PostgreSQL descartável (PGlite).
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

// Antes do contrato a cobrança ainda não pode ser criada
let ctx = await call('reenroll_pay_context', token, ADULT);
assert.equal(ctx.ready, false, 'sem contrato aceito, o pagamento não está pronto');
assert.equal(ctx.fee_cents, 4000); assert.equal(ctx.fee_status, 'pendente'); assert.equal(ctx.debt_status, 'pendente'); assert.equal(ctx.confirmed, false);
const TERMS = { contrato: true, dados: true, declaracao: true, imagem: true, hash: 'a'.repeat(64), version: CONTRATO_VERSION, ua: 'Teste' };
await call('reenroll_save', token, ADULT, 'termos', TERMS);
ctx = await call('reenroll_pay_context', token, ADULT);
assert.equal(ctx.ready, true);
assert.equal(ctx.payer.cpf, '529.982.247-25', 'o pagador é quem contrata, do contrato aceito');
assert.equal(ctx.payer.name, 'Carla Souza');
await fails(call('reenroll_pay_context', 'token-invalido', ADULT), /sessão expirou/, 'só a sessão da família');

// O envio de comprovante foi desligado
await fails(call('reenroll_upload_slot', token, ADULT, 'jpg'), /agora é paga por Pix do Asaas/);
await fails(call('reenroll_attach_fee', token, ADULT, 'x', 'p.jpg', 'image/jpeg', 1), /agora é paga por Pix do Asaas/);

// Sem pagamento, a conclusão ainda falta o pagamento
await fails(call('reenroll_finish', token, ADULT), /pagamento/);
// Cobrança criada: o pagamento só vale para a cobrança ligada à rematrícula e com o valor da taxa
await call('reenroll_pay_attach', ADULT, 'pay_123');
await fails(call('reenroll_pay_paid', ADULT, 'pay_outra', 4000), /não pertence/);
await fails(call('reenroll_pay_paid', ADULT, 'pay_123', 3999), /menor que a taxa/);
let r = await call('reenroll_pay_paid', ADULT, 'pay_123', 4000);
assert.equal(r.ok, true); assert.equal(r.confirmed, false, 'taxa paga, mas pendência de 2026 ainda não liberada');
let row = (await q(`select fee_status, fee_path, fee_name, fee_mime, fee_reviewed_by, asaas_payment_id, debt_status, confirmed_at, steps ? 'pagamento' as step from public.reenrollments where athlete_id = $1`, [ADULT]))[0];
assert.deepEqual([row.fee_status, row.fee_path, row.fee_name, row.fee_mime, row.fee_reviewed_by, row.asaas_payment_id, row.debt_status, row.confirmed_at, row.step],
  ['aprovado', 'asaas:pay_123', 'Pix Asaas pay_123', 'asaas', 'Asaas', 'pay_123', 'pendente', null, true]);
assert.equal((await call('reenroll_pay_paid', ADULT, 'pay_123', 4000)).ok, true, 'repetir o aviso do mesmo pagamento é inofensivo');

// Concluir: todas as etapas feitas, rematrícula concluída (mas ainda não confirmada)
r = await call('reenroll_finish', token, ADULT);
assert.equal(r.ok, true);
data = await call('reenroll_get', token);
assert.equal(me().reenrollment.status, 'concluida'); assert.equal(me().reenrollment.fee.status, 'aprovado');
assert.equal((await q(`select confirmed_at from public.reenrollments where athlete_id = $1`, [ADULT]))[0].confirmed_at, null, 'concluída não é confirmada: falta liberar a pendência de 2026');

data = await call('reenroll_get', token);
assert.deepEqual([me().reenrollment.enrollment_confirmed, me().reenrollment.debt_status], [false, 'pendente'], 'o formulário vê a situação da confirmação e da pendência');
// Pendências de 2026: só administração e financeiro
await as(COACH);
await fails(call('reenroll_staff_debt', ADULT, 'clear'), /administração e o financeiro/);
await fails(call('reenroll_confirmation_panel', 2027), /administração e o financeiro/);
await as(ADMIN);
await fails(call('reenroll_staff_debt', ADULT, 'tchau'), /Ação desconhecida/);
await call('reenroll_staff_debt', ADULT, 'clear', 'Quitado em 03/12');
row = (await q(`select debt_status, debt_note, debt_reviewed_by, confirmed_at from public.reenrollments where athlete_id = $1`, [ADULT]))[0];
assert.deepEqual([row.debt_status, row.debt_note, row.debt_reviewed_by, !!row.confirmed_at], ['liberado', 'Quitado em 03/12', 'Admin', true], 'taxa paga + pendência liberada = confirmada');
data = await call('reenroll_get', token);
assert.deepEqual([me().reenrollment.enrollment_confirmed, me().reenrollment.debt_status], [true, 'liberado']);
const firstConfirmed = (await q(`select confirmed_at from public.reenrollments where athlete_id = $1`, [ADULT]))[0].confirmed_at;
const panel = await call('reenroll_confirmation_panel', 2027);
const pr = panel.find(p => p.athlete_id === ADULT);
assert.deepEqual([pr.fee_status, pr.debt_status, !!pr.confirmed_at, pr.asaas_payment_id], ['aprovado', 'liberado', true, 'pay_123']);
await call('reenroll_staff_debt', ADULT, 'clear', 'conferido de novo');
assert.equal((await q(`select confirmed_at from public.reenrollments where athlete_id = $1`, [ADULT]))[0].confirmed_at.getTime(), new Date(firstConfirmed).getTime(), 'a data da confirmação não muda');
await call('reenroll_staff_debt', ADULT, 'block', 'Mensalidades de out. e nov. em aberto');
row = (await q(`select debt_status, debt_note, confirmed_at from public.reenrollments where athlete_id = $1`, [ADULT]))[0];
assert.deepEqual([row.debt_status, row.debt_note, row.confirmed_at], ['pendente', 'Mensalidades de out. e nov. em aberto', null], 'pendência volta: deixa de estar confirmada');
await call('reenroll_staff_debt', ADULT, 'clear');

// Permissões de execução
const grants = await q(`select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as auth, has_function_privilege('service_role', p.oid, 'execute') as svc
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('reenroll_pay_context', 'reenroll_pay_attach', 'reenroll_pay_paid', 'reenroll_staff_debt', 'reenroll_confirmation_panel')`);
const g = Object.fromEntries(grants.map(x => [x.proname, x]));
for (const f of ['reenroll_pay_context', 'reenroll_pay_attach', 'reenroll_pay_paid']) assert.deepEqual([g[f].anon, g[f].auth, g[f].svc], [false, false, true], `${f} só com a chave de serviço`);
for (const f of ['reenroll_staff_debt', 'reenroll_confirmation_panel']) assert.deepEqual([g[f].anon, g[f].auth], [false, true], `${f} só equipe autenticada`);

console.log('Rematrícula 069: taxa por Pix do Asaas (valor e cobrança conferidos), comprovante desligado, confirmação só com taxa paga e pendência de 2026 liberada.');
