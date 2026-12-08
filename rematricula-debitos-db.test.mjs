// Rematrícula 2027 — migração 070 (débitos de 2026 pagos no formulário) em PostgreSQL descartável (PGlite).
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

const debts = await q(`select count(distinct athlete_id)::int n, sum(amount_cents)::int total, min(ref_month)::text first, max(ref_month)::text last from public.reenroll_debts`);
assert.deepEqual(debts[0], { n: 25, total: 610590, first: '2026-07-01', last: '2026-11-01' }, '25 atletas, R$ 6.105,90, de julho a novembro (dezembro fora)');
const gab = await q(`select to_char(ref_month, 'YYYY-MM') m, amount_cents c from public.reenroll_debts where athlete_id = $1 order by 1`, [DEBTOR]);
assert.deepEqual(gab, [{ m: '2026-11', c: 15990 }], 'Gabriel: só novembro (dezembro ignorado)');
assert.equal((await q(`select count(*)::int n from public.reenroll_debts where name_raw in ('Alicia Bueno Marinho', 'Emanuele Brum Fontoura Mordini')`))[0].n, 0, 'quem só deve dezembro não entra');
assert.equal((await q(`select sum(amount_cents)::int t from public.reenroll_debts where name_raw like 'Maria Vit%'`))[0].t, 94950, 'Maria Vitória: julho a novembro');

// 3) Identificação: o formulário devolve o débito e o bloqueio
const TERMS = { contrato: true, dados: true, declaracao: true, imagem: true, hash: 'a'.repeat(64), version: CONTRATO_VERSION, ua: 'Teste' };
const { token } = await call('reenroll_start', '11144477735', '1995-03-15');
let data = await call('reenroll_get', token);
const me = () => data.athletes.find(a => a.id === DEBTOR);
assert.deepEqual([me().debt.blocked, me().debt.open_cents, me().debt.paid, me().debt.deadline], [true, 15990, false, '2027-01-10']);
assert.deepEqual(me().debt.months, [{ month: '2026-11', cents: 15990, status: 'aberto' }]);
const { position: _p, ...rest } = me().data;
const saveCadastro = () => call('reenroll_save', token, DEBTOR, 'cadastro', { fields: { ...rest, emergency_name: 'maria souza', emergency_relation: 'Mãe', emergency_phone: '41988880000' }, confirmed: Object.keys(rest) });

// 4) No banco, com débito aberto, nenhuma etapa avança; a taxa de R$ 40 nem pode ser cobrada
await fails(saveCadastro(), /mensalidades de 2026 em aberto/);
await fails(call('reenroll_pay_context', token, DEBTOR), /mensalidades de 2026 em aberto/);
assert.equal((await q(`select count(*)::int n from public.reenrollments where athlete_id = $1 and steps <> '{}'::jsonb`, [DEBTOR]))[0].n, 0, 'nada foi gravado');

// 5) Cobrança do débito: Pix (valor-base) e depois cartão (+3,5%). A anterior é cancelada; valor a menor é recusado
let ctx = await call('reenroll_debt_context', token, DEBTOR);
assert.deepEqual([ctx.open_cents, ctx.blocked, ctx.had_debt, ctx.payments.length, ctx.payer.cpf, ctx.payer.name], [15990, true, true, 0, '111.444.777-35', 'Gabriel dos Santos e Silva'], 'adulto paga com os próprios dados');
await fails(call('reenroll_debt_context', 'token-invalido', DEBTOR), /sessão expirou/);
await call('reenroll_debt_attach', DEBTOR, 'pay_pix', 'PIX', 15990, 15990);
await call('reenroll_debt_attach', DEBTOR, 'pay_card', 'CREDIT_CARD', 15990, 16550);
ctx = await call('reenroll_debt_context', token, DEBTOR);
assert.deepEqual(ctx.payments.map(p => p.id), ['pay_card'], 'só a cobrança mais recente fica pendente');
await fails(call('reenroll_debt_paid', DEBTOR, 'pay_outra', 99999), /não pertence/);
await fails(call('reenroll_debt_paid', DEBTOR, 'pay_card', 15990), /menor que o débito/);
assert.equal((await q(`select count(*)::int n from public.reenroll_debts where athlete_id = $1 and status = 'aberto'`, [DEBTOR]))[0].n, 1, 'pagamento a menor não libera');
assert.equal((await call('reenroll_debt_paid', DEBTOR, 'pay_card', 16550)).ok, true);
assert.equal((await call('reenroll_debt_paid', DEBTOR, 'pay_card', 16550)).ok, true, 'avisar de novo é inofensivo');
const row = (await q(`select debt_status, debt_reviewed_by from public.reenrollments where athlete_id = $1`, [DEBTOR]))[0];
assert.deepEqual([row.debt_status, row.debt_reviewed_by], ['liberado', 'Asaas']);
data = await call('reenroll_get', token);
assert.deepEqual([me().debt.blocked, me().debt.open_cents, me().debt.paid], [false, 0, true]);
await saveCadastro(); // liberado: o formulário avança
ctx = await call('reenroll_debt_context', token, DEBTOR);
assert.deepEqual([ctx.open_cents, ctx.blocked], [0, false]);
assert.equal((await call('reenroll_pay_context', token, DEBTOR)).fee_cents, 4000, 'a taxa de R$ 40 passa a poder ser cobrada');

// 6) Quem não tem débito não é afetado
const { token: t2 } = await call('reenroll_start', '52998224725', '1990-05-20');
const d2 = await call('reenroll_get', t2);
assert.equal(d2.athletes.find(a => a.id === ADULT).debt, null);
await call('reenroll_pay_context', t2, ADULT); // não lança

// 6b) Fora da lista: liberado automaticamente (padrão da coluna e linhas antigas sem revisão); dentro da lista: pendente
assert.equal((await q(`select debt_status s from public.reenrollments where athlete_id = $1`, [ADULT]))[0].s, 'liberado', 'Carla (fora da lista) nasce liberada ou foi liberada pela migração');
assert.equal((await q(`select column_default d from information_schema.columns where table_name = 'reenrollments' and column_name = 'debt_status'`))[0].d, "'liberado'::text");
assert.equal((await q(`select count(distinct r.athlete_id)::int n from public.reenrollments r join public.reenroll_debts d on d.athlete_id = r.athlete_id where r.debt_status = 'pendente' and d.status = 'aberto'`))[0].n, 24, 'os demais inadimplentes seguem pendentes (Gabriel já pagou)');

// 7) Liberação pela equipe (pagou fora do Asaas) e recusa continuam possíveis
const SOPHIA = (await q(`select athlete_id from public.reenroll_debts where name_raw like 'Sophia%' limit 1`))[0].athlete_id;
assert.equal((await q(`select count(*)::int n from public.reenrollments where athlete_id = $1`, [SOPHIA]))[0].n, 1, 'a migração já cria a rematrícula dos inadimplentes (a equipe consegue liberar)');
await fails(db.query(`update public.reenrollments set steps = steps || '{"cadastro":"2026-12-03T10:00:00Z"}'::jsonb where athlete_id = $1`, [SOPHIA]), /mensalidades de 2026 em aberto/);
await fails(db.query(`update public.reenrollments set status = 'concluida' where athlete_id = $1`, [SOPHIA]), /mensalidades de 2026 em aberto/);
await db.query(`update public.reenrollments set status = 'declinada', declined_at = now() where athlete_id = $1`, [SOPHIA]);
await db.query(`update public.reenrollments set status = 'em_andamento', declined_at = null where athlete_id = $1`, [SOPHIA]);
await as(ADMIN);
await call('reenroll_staff_debt', SOPHIA, 'clear', 'Pagou na secretaria');
await db.query(`update public.reenrollments set steps = steps || '{"cadastro":"2026-12-03T10:00:00Z"}'::jsonb where athlete_id = $1`, [SOPHIA]);
assert.equal((await q(`select private.reenroll_debt_blocked($1) b`, [SOPHIA]))[0].b, false);

// 8) Menor de idade: quem paga é o responsável
await db.query(`update public.athletes set parent_email = 'paula@exemplo.com' where id = $1`, [KID]);
await db.query(`insert into public.reenroll_debts(athlete_id, name_raw, ref_month, amount_cents) values ($1, 'Lucas Lima', '2026-10-01', 9890)`, [KID]);
const { token: t3 } = await call('reenroll_start', '93541134780', kidBirth);
const kc = await call('reenroll_debt_context', t3, KID);
assert.deepEqual([kc.payer.name, kc.payer.cpf, kc.payer.email, kc.open_cents], ['Paula Lima', '935.411.347-80', 'paula@exemplo.com', 9890]);

// 9) Permissões
const grants = await q(`select p.proname, has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as auth, has_function_privilege('service_role', p.oid, 'execute') as svc
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in ('reenroll_debt_context', 'reenroll_debt_attach', 'reenroll_debt_cancel', 'reenroll_debt_paid')`);
assert.equal(grants.length, 4);
for (const g of grants) assert.deepEqual([g.anon, g.auth, g.svc], [false, false, true], `${g.proname} só com a chave de serviço`);
await db.exec('set role anon');
await assert.rejects(db.query('select * from public.reenroll_debts'), /permission denied/);
await assert.rejects(db.query('select * from public.reenroll_debt_payments'), /permission denied/);
await db.exec('reset role');

console.log('Rematrícula 070: 25 atletas / R$ 6.105,90 semeados (dezembro fora), bloqueio no banco, pagamento Pix/cartão libera, liberação da equipe, menor paga pelo responsável.');
