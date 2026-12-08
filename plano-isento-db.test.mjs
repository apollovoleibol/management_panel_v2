// Plano Isento (088/089) na rematrícula, em PostgreSQL descartável (PGlite): taxa aprovada sem Pix, aviso de isento e conclusão.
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
// Em produção auth.uid() sempre existe em auth.users (exempt_by referencia essa tabela): o teste faz o mesmo
const as = async uid => {
  if (uid) await db.query('insert into auth.users(id) values ($1) on conflict do nothing', [uid]).catch(() => {});
  return db.query('update public.app_user set uid = $1', [uid]);
};

// 1) Sem os atletas da planilha no cadastro, a migração NÃO pode passar em silêncio (inadimplente sem vínculo escaparia do bloqueio)
await assert.rejects(mig('070_rematricula_debitos_2026.sql'), e => /sem correspondência única/.test(e.message) && /Gabriel dos Santos e Silva/.test(e.message));
await db.exec('rollback');

// 2) Atletas da planilha (o do cadastro pode estar em maiúsculas e sem acento) e migração
const NAMES = ["Angelo Thomazi", "Anna Beatriz Crestani Wognski", "Camila Ramos Pampuch", "Christine Mafuz de Souza", "David Ruan Canani Dantas de Paula", "Gabriel dos Santos e Silva", "Gabriel Toledo da Silva", "Giovanna Gabrielli Alberguini", "Gustavo Henrique dos Santos de Melo Miranda", "Gustavo Rocco Cordeiro", "Iago Brandon Maciel da Silva", "João Francisco", "Julia Gabrielle da Silva", "Leandro Freitas Pires", "Luana Corbani Pracz", "Luis Felipe Magno Moreira", "Maria Vitória Pires da Silva", "Mariah Hecke Martins", "Matheus Almeida da Luz", "Maycon Alexandre Lagos de Oliveira", "Nathalia Calegalim Rocha", "Nicolas Assman", "Rafael Arcanjo", "Samuel da Silva de Oliveira Junior", "Sophia da Silva Sene"];
const DEBTOR = 'aaaaaaaa-0000-4000-8000-0000000000d1';
for (const [i, n] of NAMES.entries()) {
  // Os seis do cadastro com grafia diferente da planilha entram por id fixo (alias da migração)
  const ALIAS = { 'Giovanna Gabrielli Alberguini': ['35f686a8-ed6f-489e-937a-a61bebb8a41c', 'Giovanna Gabrieli Alberguini'], 'Iago Brandon Maciel da Silva': ['b27169a8-ef37-41fe-81bf-ba043bd4a20b', 'Iago Brandon Maciel Silva'], 'Leandro Freitas Pires': ['7ed0726e-6a3b-4d49-a852-19a8503af572', 'Leandro de Freitas Pires'],
    'Luana Corbani Pracz': ['18bb3203-1de0-475d-877d-66644a92769b', 'Luana Corbani Pracz'], 'Nathalia Calegalim Rocha': ['5d64eee3-e628-4b7d-a4b6-f0423c91b696', 'Nathalia Callegalim Rocha'],
    'Nicolas Assman': ['42929030-6afb-4e6e-acd6-acb5ba0c5f1c', 'Nicolas Assmann'], 'Sophia da Silva Sene': ['c9eeef18-562d-4b19-82b8-88e76e4b329c', 'Sophia Silva da sene'] };
  const id = n === 'Gabriel dos Santos e Silva' ? DEBTOR : ALIAS[n] ? ALIAS[n][0] : `aaaaaaaa-0000-4000-8000-${String(100 + i).padStart(12, '0')}`;
  const stored = ALIAS[n] ? ALIAS[n][1] : n.startsWith('Maria Vit') ? 'MARIA VITORIA PIRES DA SILVA' : n;
  await db.query(`insert into public.athletes(id, team_id, full_name, birth_date, cpf, rg, email, phone, emergency_contact)
    values ($1, $2, $3, '1995-03-15', $4, '11.222.333-4', $5, '41999991111', 'Mãe - 41 98888-0000')`, [id, T1, stored, n === 'Gabriel dos Santos e Silva' ? '111.444.777-35' : null, `a${i}@exemplo.com`]);
  if (n === 'Luana Corbani Pracz') await db.query('update public.athletes set is_active = false where id = $1', [id]);
}
// um homônimo inativo não atrapalha
await db.query(`insert into public.athletes(team_id, full_name, birth_date, is_active) values ($1, 'Nicolas Assman', '2001-01-01', false)`, [T1]);
await mig('070_rematricula_debitos_2026.sql');
await mig('092_contrato_2027_v2.sql'); // 092 de novo: prazo de 10/01/2027 na reenroll_debt_view da 070

// Trechos de que a 088/089 dependem, sem o resto da 076 (ops_health, alertas): a conclusão da rematrícula
const m076 = readFileSync('supabase/migrations/076_nao_falhar.sql', 'utf8');
await db.exec(m076.slice(m076.indexOf('create or replace function private.reenroll_finish_core'), m076.indexOf('-- Taxa paga + nenhuma etapa faltando')));
// Tabelas de cobrança que a 088 consulta (o que importa aqui é existirem)
await db.exec(`
create table public.v2_athlete_payment_settings(athlete_id uuid primary key references public.athletes(id) on delete cascade, payment_plan text, payment_bank text, updated_at timestamptz not null default now());
create table public.billing_subscriptions(id uuid primary key default gen_random_uuid(), athlete_id uuid, status text);
create table public.billing_packages(id uuid primary key default gen_random_uuid(), athlete_id uuid, status text);
create table public.billing_audit_log(id uuid primary key default gen_random_uuid(), env text, actor uuid, action text, athlete_id uuid, detail jsonb);
create table auth.users(id uuid primary key);
`);
// Colunas da 075 (já aplicada em produção) que o gatilho da 088 preenche; o teste não carrega a 075 inteira
await db.exec("alter table public.reenrollments add column if not exists billing_status text, add column if not exists billing_error text, add column if not exists billing_at timestamptz");
await mig('088_plano_isento.sql');
await mig('089_rematricula_isento.sql');
await mig('091_rematricula_contato_nome_completo.sql');

// 1) Só quem edita Mensalidades liga a isenção, e é preciso dizer o motivo
await as(COACH);
await fails(call('billing_athlete_exempt_set', ADULT, true, 'tecnico'), /Acesso negado/);
await as(ADMIN);
await fails(call('billing_athlete_exempt_set', ADULT, true, null), /técnico ou equipe administrativa/);
await fails(call('billing_athlete_exempt_set', ADULT, true, 'outro'), /técnico ou equipe administrativa/);
const r = await call('billing_athlete_exempt_set', ADULT, true, 'tecnico');
assert.deepEqual([r.ok, r.exempt, r.open_subscriptions, r.open_packages], [true, true, 0, 0]);
assert.equal((await q(`select count(*)::int n from public.billing_audit_log where athlete_id = $1 and action = 'settings'`, [ADULT]))[0].n, 1);

// 2) Travas: nenhuma mensalidade recorrente nem pacote nasce para o isento; para os outros, normal
await fails(db.query(`insert into public.billing_subscriptions(athlete_id, status) values ($1, 'active')`, [ADULT]), /Atleta isento/);
await fails(db.query(`insert into public.billing_packages(athlete_id, status) values ($1, 'active')`, [ADULT]), /Atleta isento/);
await db.query(`insert into public.billing_subscriptions(athlete_id, status) values ($1, 'active')`, [KID]);

// 3) A rematrícula informa a isenção ao formulário (e só do atleta isento)
await db.exec(`update public.athletes set cpf = '529.982.247-25' where id = '${ADULT}'`);
const { token } = await call('reenroll_start', '52998224725', '1990-05-20');
let data = await call('reenroll_get', token);
const ath = id => data.athletes.find(a => a.id === id);
assert.equal(ath(ADULT).exempt, true, 'o formulário recebe exempt = true');
assert.equal(ath(ADULT).debt !== undefined, true, 'o resto de reenroll_get continua (função só ganhou o campo)');

// 4) Ao salvar a primeira etapa, a taxa já nasce aprovada (Isento), sem Pix, e a mensalidade automática é dispensada
const TERMS = { contrato: true, dados: true, declaracao: true, imagem: true, hash: 'a'.repeat(64), version: CONTRATO_VERSION, ua: 'Teste' };
const { position: _p, ...rest } = ath(ADULT).data;
// 3b) Contato de emergência: só o primeiro nome não passa (091); nome e sobrenome passa
const cad = emergency_name => call('reenroll_save', token, ADULT, 'cadastro', { fields: { ...rest, emergency_name, emergency_relation: 'Mãe', emergency_phone: '41988880000' }, confirmed: Object.keys(rest) });
await fails(cad('Maria'), /nome e sobrenome completos/);
await fails(cad('Maria S.'), /nome e sobrenome completos|só letras/);
await call('reenroll_save', token, ADULT, 'cadastro', { fields: { ...rest, emergency_name: 'maria souza', emergency_relation: 'Mãe', emergency_phone: '41988880000' }, confirmed: Object.keys(rest) });
let row = (await q(`select fee_status, fee_name, fee_path, billing_status, confirmed_at from public.reenrollments where athlete_id = $1`, [ADULT]))[0];
assert.deepEqual([row.fee_status, row.fee_name, row.fee_path, row.billing_status], ['aprovado', 'Isento (equipe Apollo)', 'isento', 'manual']);
data = await call('reenroll_get', token);
assert.equal(ath(ADULT).reenrollment.fee.status, 'aprovado');
// 4b) Contrato v2 (092): o Quadro-Resumo recebe 'isento' para mostrar "Isento(a)" no lugar da mensalidade e da taxa
const isentoNoContrato = async () => (await q(`select private.reenroll_contract_data(r, true) ->> 'isento' as i from public.reenrollments r where athlete_id = $1`, [ADULT]))[0].i;
assert.equal(await isentoNoContrato(), 'true');

// 5) Quem não é isento segue pagando: a taxa continua pendente
await db.exec(`update public.athletes set cpf = '11144477735' where id = '${KID}'`);
const k = await call('reenroll_start', '11144477735', kidBirth);
const kd = await call('reenroll_get', k.token);
assert.notEqual(kd.athletes.find(a => a.id === KID).exempt, true);

// 6) Desligar a isenção devolve a cobrança normal (nada é apagado)
await call('billing_athlete_exempt_set', ADULT, false, null);
assert.equal(await q(`select private.athlete_exempt($1) as e`, [ADULT]).then(x => x[0].e), false);
assert.equal(await isentoNoContrato(), 'false', 'sem isenção, o contrato volta a mostrar mensalidade e taxa');
await db.query(`insert into public.billing_subscriptions(athlete_id, status) values ($1, 'active')`, [ADULT]);
console.log('plano-isento-db: ok');
