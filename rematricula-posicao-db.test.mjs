// Rematrícula 2027 — migração 062 (posição obrigatória em equipe competitiva) em PostgreSQL descartável (PGlite).
// Uso: instalar @electric-sql/pglite em .verification e rodar `node rematricula-posicao-db.test.mjs`.
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { CONTRATO_VERSION } = createRequire(import.meta.url)('./js/contrato-2027.js');

const db = new PGlite();
await db.exec(`
create role anon; create role authenticated;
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
create function private.v2_role() returns text language sql stable as $$ select s.role from public.v2_staff_stub s where s.uid = auth.uid() $$;
create function private.v2_can(p_page text, p_mode text default 'view') returns boolean language sql stable as $$
  select coalesce((select p_mode = 'view' or s.can_edit from public.v2_staff_stub s where s.uid = auth.uid()), false) $$;
create function private.v2_team_scope(p_team uuid) returns boolean language sql stable as $$
  select private.v2_role() <> 'coach' or exists (select 1 from public.team_coaches tc where tc.team_id = p_team and tc.coach_id = auth.uid()) $$;
`);
const mig = f => db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await mig('049_rematricula_2027.sql'); await mig('050_rematricula_sem_atestado.sql');
const T1 = '11111111-1111-4111-8111-111111111111', T2 = '22222222-2222-4222-8222-222222222222';
await db.exec(`insert into public.teams(id, name, category) values ('${T1}', 'Equipe Collins', 'Adulto'), ('${T2}', 'Escolinha B', 'Escolinha');`);
for (const f of ['051_rematricula_contrato_pix.sql', '052_rematricula_turma_armstrong.sql', '053_rematricula_armstrong_frequencias.sql', '055_rematricula_vagas_dias_rascunho.sql', '062_rematricula_posicao.sql', '092_contrato_2027_v2.sql']) await mig(f);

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

const { token } = await call('reenroll_start', '52998224725', '1990-05-20');
let data = await call('reenroll_get', token);
const me = () => data.athletes.find(a => a.id === ADULT);
assert.equal(me().data.position, 'Oposto', 'a posição atual da ficha preenche o formulário');
assert.equal(data.offers.find(o => o.key === 'collins').competitive, false, 'equipe ainda não classificada');

// Cadastro, endereço e saúde (o resto da rematrícula)
const { position: _p, ...rest } = me().data;
await call('reenroll_save', token, ADULT, 'cadastro', { fields: { ...rest, emergency_name: 'maria souza', emergency_relation: 'Mãe', emergency_phone: '41988880000' }, confirmed: Object.keys(rest) });
await call('reenroll_save', token, ADULT, 'endereco', { cep: '80000-000', rua: 'Rua Nova', numero: '10', bairro: 'Centro', cidade: 'Curitiba', uf: 'PR' });
const health = { estatura: '171', peso: '68,5', q3: 'Não', q4: ['Não'], q9: 'Regular', q9_1: '4', q10: ['Sedentarismo'], q12: ['Asma'], q13: ['Mãe'], q15: '' };
for (const n of [1, 2, 5, 6, 7, 8, 11, 14]) health['q' + n + '_yn'] = 'Não';
await call('reenroll_save', token, ADULT, 'saude', health);

// Equipe não competitiva: sem posição, nada muda
let r = await call('reenroll_save', token, ADULT, 'equipe', { offer_key: 'collins' });
assert.ok(!r.missing.includes('equipe'), 'equipe comum não pede posição');
assert.equal((await q(`select position from public.reenrollments where athlete_id = $1`, [ADULT]))[0].position, null);
r = await call('reenroll_save', token, ADULT, 'equipe', { offer_key: 'collins', position: 'Central' });
assert.equal((await q(`select position from public.reenrollments where athlete_id = $1`, [ADULT]))[0].position, null, 'posição enviada para equipe comum não é guardada');

// A equipe passa a ser competitiva: a etapa volta a faltar e a posição é exigida
await q(`update public.teams set competitive = true where id = $1`, [T1]);
assert.ok((await q(`select private.reenroll_missing(x) as m from public.reenrollments x where athlete_id = $1`, [ADULT]))[0].m.includes('equipe'), 'sem posição, a etapa da turma falta');
data = await call('reenroll_get', token);
assert.equal(data.offers.find(o => o.key === 'collins').competitive, true, 'o formulário sabe que a turma é competitiva');
await fails(call('reenroll_save', token, ADULT, 'equipe', { offer_key: 'collins' }), /Escolha a posição em que joga/, 'posição obrigatória');
await fails(call('reenroll_save', token, ADULT, 'equipe', { offer_key: 'collins', position: '' }), /Escolha a posição/, 'vazia não vale');
await fails(call('reenroll_save', token, ADULT, 'equipe', { offer_key: 'collins', position: 'Goleiro' }), /Escolha a posição/, 'só as cinco posições');
await fails(call('reenroll_save', token, ADULT, 'equipe', { offer_key: 'collins', position: 'Universal' }), /Escolha a posição/, 'Universal não é aceita na rematrícula');
r = await call('reenroll_save', token, ADULT, 'equipe', { offer_key: 'collins', position: 'Líbero', note: 'ok' });
assert.ok(!r.missing.includes('equipe'));
data = await call('reenroll_get', token);
assert.equal(me().reenrollment.position, 'Líbero', 'a posição escolhida volta ao formulário');

// Contrato, comprovante e conclusão: a posição vai para a ficha do atleta
const TERMS = { contrato: true, dados: true, declaracao: true, imagem: true, hash: 'a'.repeat(64), version: CONTRATO_VERSION, ua: 'Teste' };
await call('reenroll_save', token, ADULT, 'termos', TERMS);
const slot = await call('reenroll_upload_slot', token, ADULT, 'jpg');
await q(`insert into storage.objects(bucket_id, name) values ('rematricula', $1)`, [slot.path]);
await call('reenroll_attach_fee', token, ADULT, slot.path, 'pix.jpg', 'image/jpeg', 1000);
assert.equal((await q(`select position from public.athletes where id = $1`, [ADULT]))[0].position, 'Oposto', 'antes de concluir a ficha não muda');
await call('reenroll_finish', token, ADULT);
assert.equal((await q(`select position from public.athletes where id = $1`, [ADULT]))[0].position, 'Líbero', 'ao concluir, a posição vai para athletes.position');

// Restrição do banco
await assert.rejects(q(`update public.reenrollments set position = 'Goleiro' where athlete_id = $1`, [ADULT]), /reenrollments_position_check/, 'o banco recusa posição fora das cinco');

console.log('Rematrícula 062: posição obrigatória em equipe competitiva, opcional nas demais, gravada na ficha ao concluir.');
