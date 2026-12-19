// Peneira 2027 — migração 128 em PostgreSQL descartável (PGlite em .verification). Uso: node peneira-db.test.mjs
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
create role anon; create role authenticated; create role service_role;
create schema private; create schema auth;
create table public.app_user(uid uuid); insert into public.app_user values (null);
grant select on public.app_user to anon, authenticated;
create function auth.uid() returns uuid language sql stable as $$ select uid from public.app_user $$;
create table public.v2_staff_stub(uid uuid primary key, role text);
grant select on public.v2_staff_stub to anon, authenticated;
create function private.v2_role() returns text language sql stable security definer as $$ select s.role from public.v2_staff_stub s where s.uid = auth.uid() $$;
-- Atletas: técnico vê, administração edita
create function private.v2_can(p_page text, p_mode text default 'view') returns boolean language sql stable security definer as $$
  select coalesce(p_page = 'athletes' and (private.v2_role() = 'admin' or (p_mode = 'view' and private.v2_role() = 'coach')), false) $$;
grant usage on schema private to anon, authenticated;
grant execute on all functions in schema private to anon, authenticated;
create table public.teams(id uuid primary key default gen_random_uuid(), name text);
create table public.billing_payments(id uuid primary key default gen_random_uuid(), asaas_payment_id text unique, kind text);
alter table public.billing_payments add constraint billing_payments_kind_check check (kind is null or kind in ('mensalidade','pacote','avulsa','rematricula','debito','matricula'));
insert into public.app_user values ('00000000-0000-4000-8000-0000000000a1');
insert into public.v2_staff_stub values ('00000000-0000-4000-8000-0000000000a1', 'admin'), ('00000000-0000-4000-8000-0000000000c1', 'coach');
`);
await db.exec('delete from public.app_user where uid is not null');
// A 128 recria a conciliação da 105 (tabelas que este banco de teste não tem): o corpo da função não é conferido aqui
await db.exec('set check_function_bodies = off');
await db.exec(readFileSync('supabase/migrations/128_peneira_2027.sql', 'utf8'));
await db.exec(readFileSync('supabase/migrations/128_peneira_2027.sql', 'utf8')); // pode ser aplicada de novo

const one = async (sql, params) => (await db.query(sql, params)).rows[0];
const as = async (uid, role, fn) => {
  await db.exec(`update public.app_user set uid = ${uid ? `'${uid}'` : 'null'}`);
  await db.exec(`set role ${role}`);
  try { return await fn(); } finally { await db.exec('reset role'); await db.exec('update public.app_user set uid = null'); }
};
const ADMIN = '00000000-0000-4000-8000-0000000000a1', COACH = '00000000-0000-4000-8000-0000000000c1';

// Dias semeados: adulto 16/01 e base 18/01
assert.deepEqual((await db.query(`select grp, event_date::text d, deadline::text p, is_open from public.peneira_days order by grp`)).rows,
  [{ grp: 'adulto', d: '2027-01-16', p: '2027-01-15', is_open: true }, { grp: 'base', d: '2027-01-18', p: '2027-01-17', is_open: true }]);

// Inscrição (como a função peneira grava, com a chave de serviço)
const ins = (o = {}) => db.query(`insert into public.peneira_inscricoes (token_hash, respondent, guardian_name, athlete_name, birth_date, phone, cpf, email, team_name, grp, consent_at, asaas_payment_id, status)
  values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now(),$11,$12) returning id, code`,
  [o.token ?? 'h', o.respondent ?? 'responsavel', o.guardian ?? 'Carla de Souza', o.name ?? 'Pedro Souza Lima', o.birth ?? '2011-03-14', o.phone ?? '41999990000',
    o.cpf ?? '52998224725', o.email ?? 'carla@exemplo.com', 'Equipe Masculino', o.grp ?? 'base', o.pay ?? 'pay_1', o.status ?? 'pendente']);
const r1 = (await ins()).rows[0];
assert.equal(r1.code, 1);
await assert.rejects(ins({ pay: 'pay_2', name: 'PEDRO SOUZA LIMA' }), /peneira_inscricoes_unica/, 'mesmo atleta e pagador: uma inscrição só');
await assert.rejects(ins({ pay: 'pay_3', name: 'Ana Souza Lima', guardian: '' }), /peneira_guardian/, 'responsável obrigatório quando quem preenche é o responsável');
await assert.rejects(ins({ pay: 'pay_4', name: 'Ana Souza Lima', phone: '(41) 99999-0000' }), /phone_check/, 'WhatsApp só com números');
await assert.rejects(ins({ pay: 'pay_5', name: 'Ana Souza Lima', grp: 'escolinha' }), /violates/, 'escolinha não tem dia de peneira');
await db.query(`update public.peneira_inscricoes set status = 'paga', paid_at = now() where id = $1`, [r1.id]);

// Público (anon) não vê nem chama nada; técnico vê e não edita; administração edita presença e os dias
await as(null, 'anon', async () => {
  await assert.rejects(db.query('select * from public.peneira_inscricoes'), /permission denied/);
  await assert.rejects(db.query('select * from public.peneira_days'), /permission denied/);
  await assert.rejects(db.query(`select public.peneira_set_attendance('${r1.id}', 'presente')`), /permission denied/);
});
await as(COACH, 'authenticated', async () => {
  assert.equal((await db.query('select id from public.peneira_inscricoes')).rows.length, 1);
  await assert.rejects(db.query('select cpf from public.peneira_inscricoes'), /permission denied/, 'CPF de quem paga não sai para a equipe');
  await assert.rejects(db.query('select token_hash from public.peneira_inscricoes'), /permission denied/);
  await assert.rejects(db.query(`select public.peneira_set_attendance('${r1.id}', 'presente')`), /Sem permissão/);
  assert.equal((await db.query(`update public.peneira_days set is_open = false where grp = 'base' returning grp`)).rows.length, 0, 'técnico não altera os dias');
  await assert.rejects(db.query(`update public.peneira_inscricoes set status = 'paga'`), /permission denied/);
  assert.equal((await one('select public.peneira_can_edit() ok')).ok, false);
});
await as(ADMIN, 'authenticated', async () => {
  await db.query(`select public.peneira_set_attendance('${r1.id}', 'presente', ' chegou cedo ')`);
  assert.equal((await db.query(`update public.peneira_days set location_text = 'Ginásio Apollo', time_text = '9h' where grp = 'base' returning grp`)).rows.length, 1);
  await assert.rejects(db.query(`select public.peneira_set_attendance('${r1.id}', 'talvez')`), /Presença inválida/);
  await assert.rejects(db.query(`insert into public.peneira_days (grp, label, event_date, deadline) values ('adulto', 'x', '2027-01-01', '2027-01-01')`), /permission denied/);
  assert.equal((await one('select public.peneira_can_edit() ok')).ok, true);
});
assert.deepEqual(await one(`select attendance, notes from public.peneira_inscricoes where id = $1`, [r1.id]), { attendance: 'presente', notes: 'chegou cedo' });

// Tipo da cobrança no Financeiro
await db.query(`insert into public.billing_payments (asaas_payment_id, kind) values ('pay_x', 'peneira')`);
await assert.rejects(db.query(`insert into public.billing_payments (asaas_payment_id, kind) values ('pay_y', 'outra')`), /billing_payments_kind_check/);

// VERIFY_128 passa (menos as linhas que dependem do catálogo do Supabase que o PGlite não tem igual)
const verify = (await db.query(readFileSync('supabase/migrations/VERIFY_128.sql', 'utf8'))).rows;
assert.ok(verify.every(r => r.ok === true), JSON.stringify(verify));

// 132: categoria no lugar da equipe. A inscrição antiga ganha a categoria = nome da equipe; as novas gravam sem equipe
await db.exec(readFileSync('supabase/migrations/132_peneira_categorias.sql', 'utf8'));
await db.exec(readFileSync('supabase/migrations/132_peneira_categorias.sql', 'utf8')); // pode ser aplicada de novo
assert.equal((await one(`select category from public.peneira_inscricoes where id = $1`, [r1.id])).category, 'Equipe Masculino');
const novo = (o = {}) => db.query(`insert into public.peneira_inscricoes (token_hash, respondent, athlete_name, birth_date, phone, cpf, email, team_name, category, gender, level, grp, consent_at)
  values ('h', 'atleta', $1, '1995-05-05', '41988887777', '52998224725', 'ana@exemplo.com', null, $2, $3, $4, 'adulto', now()) returning id`,
  [o.name ?? 'Ana Lima', o.category === undefined ? 'Adulto Feminino Prata' : o.category, o.gender ?? 'F', o.level === undefined ? 'prata' : o.level]);
await novo();
await assert.rejects(novo({ name: 'Bia Lima', category: null }), /peneira_category/, 'toda inscrição tem categoria');
await assert.rejects(novo({ name: 'Bia Lima', level: 'diamante' }), /level_check/);
await assert.rejects(novo({ name: 'Bia Lima', gender: 'X' }), /gender_check/);
await as(COACH, 'authenticated', async () => {
  assert.equal((await db.query('select category, gender, level from public.peneira_inscricoes')).rows.length, 2, 'equipe lê a categoria');
  await assert.rejects(db.query('select cpf from public.peneira_inscricoes'), /permission denied/);
});
const verify132 = (await db.query(readFileSync('supabase/migrations/VERIFY_132.sql', 'utf8'))).rows;
assert.ok(verify132.every(r => r.ok === true), JSON.stringify(verify132));
console.log('peneira-db: ok');
