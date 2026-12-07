// Meus dados — migração 078 em PostgreSQL descartável (PGlite em .verification).
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema private; create schema auth; create schema extensions; create schema storage;
create table public.app_user(uid uuid); insert into public.app_user values (null);
create function auth.uid() returns uuid language sql stable as $$ select uid from public.app_user $$;
create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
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
-- Vínculo conta ↔ atleta (015): aqui, uma tabela simples
create table public.link_stub(uid uuid, athlete uuid);
create function private.v2_portal_link(p_athlete uuid) returns boolean language sql stable as $$
  select exists (select 1 from public.link_stub l where l.uid = auth.uid() and l.athlete = p_athlete) $$;
-- Cobrança (030) e falhas registradas (076): só as colunas usadas
create table public.billing_customers(id uuid primary key default gen_random_uuid(), asaas_id text, env text default 'production', name text, cpf_cnpj text, email text, phone text);
create table public.billing_subscriptions(id uuid primary key default gen_random_uuid(), env text default 'production', athlete_id uuid, customer_id uuid, status text);
create table public.ops_events(id bigserial primary key, kind text, ref text, detail text, created_at timestamptz default now(), resolved_at timestamptz);
`);
const mig = f => db.exec(readFileSync('supabase/migrations/' + f, 'utf8'));
await mig('049_rematricula_2027.sql'); await mig('050_rematricula_sem_atestado.sql');
const T1 = '11111111-1111-4111-8111-111111111111';
await db.exec(`insert into public.teams(id, name, category) values ('${T1}', 'Escolinha B', 'Escolinha');`);
for (const f of ['051_rematricula_contrato_pix.sql', '052_rematricula_turma_armstrong.sql', '053_rematricula_armstrong_frequencias.sql', '055_rematricula_vagas_dias_rascunho.sql', '062_rematricula_posicao.sql', '069_rematricula_taxa_asaas.sql', '078_meus_dados.sql', '081_sem_familia.sql']) await mig(f);
// 081 pode rodar de novo sem efeito
await mig('081_sem_familia.sql');
{ const src = (await db.query("select string_agg(prosrc, ' ') s from pg_proc where proname in ('profile_change_review', 'reenroll_staff_fee')")).rows[0].s;
  if (/fam[ií]lia/i.test(src)) throw new Error('081: mensagem antiga'); }

const MAE = 'cccccccc-0000-4000-8000-000000000001', ADULTO = 'cccccccc-0000-4000-8000-000000000002', OUTRA = 'cccccccc-0000-4000-8000-000000000003';
const ATEND = 'bbbbbbbb-0000-4000-8000-000000000003', COACH = 'bbbbbbbb-0000-4000-8000-000000000002';
const KID = 'aaaaaaaa-0000-4000-8000-000000000001', ADU = 'aaaaaaaa-0000-4000-8000-000000000002';
// CPFs de teste válidos (dígitos verificadores corretos)
const CPF_MAE = '52998224725', CPF_NOVO = '11144477735', CPF_ADU = '39053344705';
await db.exec(`
insert into auth.users values ('${MAE}', 'paula@x', '{"full_name":"Paula Lima"}'), ('${ADULTO}', 'carla@x', '{}'), ('${OUTRA}', 'o@x', '{}'),
  ('${ATEND}', 'ana@x', '{}'), ('${COACH}', 'tec@x', '{}');
insert into public.v2_staff_stub values ('${ATEND}', 'attendance', false), ('${COACH}', 'coach', false);
insert into public.profiles(id, full_name, role) values ('${ATEND}', 'Ana Atendimento', 'attendance');
insert into public.athletes(id, team_id, full_name, birth_date, parent_name, parent_cpf, parent_phone, parent_email, email, emergency_contact)
  values ('${KID}', '${T1}', 'Lucas Lima', '2014-05-10', 'Paula Lima', '${CPF_MAE}', '(41) 977771111', 'paula@x', 'lucas@x', 'Paula Lima (mãe) - (41) 977771111');
insert into public.athletes(id, team_id, full_name, birth_date, cpf, phone, email) values ('${ADU}', '${T1}', 'Carla Dias', '1990-01-01', '${CPF_ADU}', '(41) 955550000', 'carla@x');
insert into public.link_stub values ('${MAE}', '${KID}'), ('${ADULTO}', '${ADU}');
insert into public.billing_customers(asaas_id, name, cpf_cnpj, email, phone) values ('cus_1', 'Paula Lima', '${CPF_MAE}', 'paula@x', '41977771111');
`);
const q = async (sql, params = []) => (await db.query(sql, params)).rows;
const as = uid => db.query('update public.app_user set uid = $1', [uid]);
const save = async (athlete, section, data) => (await q(`select public.my_profile_save($1, $2, $3::jsonb) r`, [athlete, section, JSON.stringify(data)]))[0].r;
const profile = async athlete => (await q(`select public.my_profile($1) r`, [athlete]))[0].r;
const fails = (p, re, msg) => assert.rejects(p, e => re.test(e.message), msg);
const kid = async () => (await q(`select * from public.athletes where id = $1`, [KID]))[0];

// Sem vínculo: nada
await as(OUTRA);
await fails(profile(KID), /Sem acesso/, 'outra conta não lê');
await fails(save(KID, 'contato', { email: 'x@y.com' }), /Sem acesso/);

// Leitura: CPF mascarado
await as(MAE);
let p = await profile(KID);
assert.equal(p.minor, true); assert.equal(p.parent_cpf, '***.***.***-25'); assert.equal(p.busy, false);
assert.equal(p.health_due, false, 'nunca revisada não cobra: a rematrícula cuida');

// Contato: muda na hora, no formato da rematrícula, com histórico e pagador acompanhando
await fails(save(KID, 'contato', { email: 'lucas@x', parent_phone: '4199' }), /WhatsApp do\(a\) responsável inválido/);
await fails(save(KID, 'contato', { email: '', parent_phone: '41988887777' }), /Preencha: E-mail/);
let r = await save(KID, 'contato', { email: 'Lucas@Novo.com', parent_phone: '41 98888-7777', parent_email: 'paula@novo.com' });
assert.equal(r.ok, true); assert.equal(r.payer_changed, true);
let a = await kid();
assert.equal(a.parent_phone, '(41) 988887777'); assert.equal(a.email, 'lucas@novo.com'); assert.equal(a.parent_email, 'paula@novo.com');
const hist = (await q(`select section, status, changes, requested_name from public.v2_profile_changes where athlete_id = $1`, [KID]))[0];
assert.equal(hist.status, 'aplicado'); assert.equal(hist.requested_name, 'Paula Lima');
assert.deepEqual(hist.changes.parent_phone, { de: '(41) 977771111', para: '(41) 988887777' });
const cust = (await q(`select email, phone, sync_pending from public.billing_customers`))[0];
assert.deepEqual(cust, { email: 'paula@novo.com', phone: '41988887777', sync_pending: true }, 'Asaas recebe o contato novo do pagador');
// Mesmo dado de novo: sem histórico novo
assert.equal((await save(KID, 'contato', { email: 'lucas@novo.com', parent_phone: '(41) 988887777', parent_email: 'paula@novo.com' })).changed, 0);

// Endereço e emergência no formato que o Manager App lê
await save(KID, 'endereco', { cep: '80000000', rua: 'rua das flores', numero: '120', complemento: 'Ap 3', bairro: 'centro', cidade: 'curitiba', uf: 'pr' });
assert.equal((await kid()).address, 'Rua das Flores, 120 - Ap 3 - Centro - Curitiba/PR - CEP 80000-000');
await fails(save(KID, 'emergencia', { emergency_name: 'Vó', emergency_relation: 'avó' }), /informe nome, parentesco e telefone/);
await save(KID, 'emergencia', { emergency_name: 'maria lima', emergency_relation: 'Avó', emergency_phone: '41999990000' });
assert.equal((await kid()).emergency_contact, 'Maria Lima (avó) - (41) 999990000');

// Saúde: mesma validação e mesmas colunas da rematrícula; conta como revisão
const saude = { estatura: '150', peso: '42,5', q1_yn: 'Não', q2_yn: 'Sim', q2_text: 'joelho', q3: 'Não', q4: ['Não'], q5_yn: 'Não', q6_yn: 'Não', q7_yn: 'Não',
  q8_yn: 'Sim', q8_text: 'natação', q9: 'Adequada', q9_1: '4', q10: ['Não tenho histórico'], q11_yn: 'Não', q12: ['Asma'], q13: ['Pai', 'Mãe'], q14_yn: 'Não', q15: '' };
await fails(save(KID, 'saude', { ...saude, q2_text: '' }), /Detalhe a resposta da pergunta 2/);
await save(KID, 'saude', saude);
a = await kid();
assert.equal(a.anamnesis_pain, 'Sim: joelho'); assert.equal(a.anamnesis_family_history, 'Pai|Mãe'); assert.equal(a.weight, '42.5'); assert.equal(a.anamnesis_observations, null);
p = await profile(KID);
assert.ok(p.health_at, 'data da revisão'); assert.equal(p.health_due, false);
await q(`update public.v2_profile_changes set created_at = now() - interval '13 months' where section = 'saude'`);
assert.equal((await profile(KID)).health_due, true, 'depois de 12 meses, pede para revisar');

// Identificação: vira pedido; nada muda até a aprovação; pedido novo substitui o anterior
await fails(save(KID, 'identificacao', { parent_cpf: '12345678900' }), /CPF do\(a\) responsável inválido/);
await fails(save(KID, 'identificacao', { cpf: CPF_MAE }), /não podem ser iguais/);
await fails(save(KID, 'identificacao', { full_name: 'Lucas Lima' }), /Nenhum dado diferente/);
r = await save(KID, 'identificacao', { full_name: 'lucas lima souza' });
assert.equal(r.pending, true);
r = await save(KID, 'identificacao', { full_name: 'Lucas Lima Souza', parent_name: 'Rosa Martins', parent_cpf: CPF_NOVO });
assert.deepEqual(r.fields, ['full_name', 'parent_cpf', 'parent_name']);
assert.equal((await kid()).full_name, 'Lucas Lima', 'cadastro igual até aprovar');
assert.equal((await q(`select count(*)::int n from public.v2_profile_changes where status = 'pendente'`))[0].n, 1);
assert.deepEqual((await profile(KID)).pending.fields, ['full_name', 'parent_cpf', 'parent_name']);

// Huddle: técnico não vê nem aprova; atendimento vê os valores e aprova
await as(COACH);
await fails(q(`select public.profile_changes_panel()`), /Somente administração/);
await as(ATEND);
const panel = (await q(`select public.profile_changes_panel() r`))[0].r;
assert.equal(panel.pending.length, 1);
const req = panel.pending[0];
assert.equal(req.payer_doc, true, 'troca o CPF de quem paga'); assert.equal(req.flips_age, false);
assert.equal(req.changes.parent_cpf.para, '111.444.777-35');
await fails(q(`select public.profile_change_review($1, false, '')`, [req.id]), /motivo da recusa: o atleta ou o responsável vê esta resposta/);
// Mensalidade ativa no CPF anterior: aprovar registra falha para o financeiro
const [{ id: custId }] = await q(`select id from public.billing_customers`);
await q(`insert into public.billing_subscriptions(athlete_id, customer_id, status) values ($1, $2, 'active')`, [KID, custId]);
r = (await q(`select public.profile_change_review($1, true) r`, [req.id]))[0].r;
assert.equal(r.status, 'aprovado'); assert.equal(r.doc_changed, true); assert.equal(r.open_subscription, true);
a = await kid();
assert.equal(a.full_name, 'Lucas Lima Souza'); assert.equal(a.parent_name, 'Rosa Martins'); assert.equal(a.parent_cpf, '111.444.777-35');
assert.equal((await q(`select count(*)::int n from public.ops_events where kind = 'payer_changed'`))[0].n, 1);
await fails(q(`select public.profile_change_review($1, true)`, [req.id]), /já foi tratado/);

// Pedido antigo: a rematrícula gravou depois do pedido; aprovar desfaria a mudança mais nova
await as(MAE);
await save(KID, 'identificacao', { parent_name: 'Rosa Martins Lima' });
await q(`update public.athletes set parent_name = 'Rosa Maria Martins' where id = $1`, [KID]);
await as(ATEND);
const old = (await q(`select public.profile_changes_panel() r`))[0].r.pending[0];
assert.equal(old.stale, 'nome do(a) responsável'); assert.equal(old.current.parent_name, 'Rosa Maria Martins', '"Hoje" mostra o cadastro de agora');
await fails(q(`select public.profile_change_review($1, true)`, [old.id]), /mudou desde o pedido \(nome do\(a\) responsável\)/);
assert.equal((await kid()).parent_name, 'Rosa Maria Martins', 'nada sobrescrito');
await q(`update public.v2_profile_changes set status = 'cancelado' where id = $1`, [old.id]);

// Recusa com motivo: a Área do Atleta mostra o motivo
await as(MAE);
await save(KID, 'identificacao', { birth_date: '2006-01-01' });
await as(ATEND);
const req2 = (await q(`select public.profile_changes_panel() r`))[0].r.pending[0];
assert.equal(req2.flips_age, true, 'data nova muda a maioridade: o acesso de quem pediu muda');
await q(`select public.profile_change_review($1, false, 'Envie a certidão pela secretaria')`, [req2.id]);
await as(MAE);
p = await profile(KID);
assert.equal(p.pending, null);
assert.equal(p.history.find(h => h.status === 'recusado').note, 'Envie a certidão pela secretaria');
assert.ok(!JSON.stringify(p.history).includes('111.444'), 'histórico na Área do Atleta sem valores');

// Rematrícula em andamento: o cadastro muda só por ela (a conclusão gravaria por cima)
await q(`insert into public.reenrollments(athlete_id, season, status) values ($1, 2027, 'em_andamento')`, [KID]);
assert.equal((await profile(KID)).busy, true);
await fails(save(KID, 'contato', { email: 'lucas@outro.com', parent_phone: '41988887777' }), /rematrícula 2027 está em andamento/);
await as(MAE); await save(KID, 'identificacao', { full_name: 'Lucas Lima Souza Neto' }).catch(() => {});
await q(`update public.reenrollments set status = 'concluida', completed_at = now() where athlete_id = $1`, [KID]);
assert.equal((await save(KID, 'contato', { email: 'lucas@outro.com', parent_phone: '41988887777', parent_email: 'paula@novo.com' })).ok, true, 'concluída: volta a editar');

// Adulto: WhatsApp do próprio atleta é obrigatório; mudou o contato de quem paga (ele mesmo)
await as(ADULTO);
await fails(save(ADU, 'contato', { email: 'carla@x.com' }), /Preencha: WhatsApp do\(a\) atleta/);
r = await save(ADU, 'contato', { email: 'carla@x.com', phone: '41955551111' });
assert.equal(r.ok, true); assert.equal(r.payer_changed, true, 'adulto paga: o contato novo dele vai para o pagador');

// Permissões: tabela fechada; funções só para usuário logado
const priv = (await q(`select has_table_privilege('authenticated', 'public.v2_profile_changes', 'select') t,
  has_function_privilege('anon', 'public.my_profile_save(uuid, text, jsonb)', 'execute') a,
  has_function_privilege('authenticated', 'public.my_profile_save(uuid, text, jsonb)', 'execute') u,
  has_function_privilege('authenticated', 'private.profile_payer_sync(jsonb)', 'execute') s`))[0];
assert.deepEqual(priv, { t: false, a: false, u: true, s: false });

console.log('078: atleta ou responsável muda contato, endereço, emergência e saúde na hora; identificação passa por aprovação; pagador acompanha.');
