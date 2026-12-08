// Central de avisos — migração 083 em PostgreSQL descartável (PGlite). Uso: node central-avisos-db.test.mjs (PGlite em .verification).
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
create role anon; create role authenticated;
create schema private; create schema auth;
create table auth.users(id uuid primary key);
create table public.app_user(uid uuid, role text); insert into public.app_user values (null, null);
create function auth.uid() returns uuid language sql stable as $$ select uid from public.app_user $$;
create function private.reenroll_staff_role() returns text language sql stable as $$ select case when role in ('admin','finance','coordination','attendance','coach') then role end from public.app_user $$;
insert into auth.users values ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');
`);
await db.exec(readFileSync('supabase/migrations/083_central_de_avisos.sql', 'utf8'));
const as = async (uid, role) => { await db.query('update public.app_user set uid = $1, role = $2', [uid, role]); };
const A = '00000000-0000-0000-0000-00000000000a', B = '00000000-0000-0000-0000-00000000000b';
const rejects = async (sql, re) => assert.rejects(() => db.query(sql), re);
const inDays = d => `now() + interval '${d} days'`;

await as(A, 'coach');
await db.query(`select public.staff_inbox_state_set('pending:nocoach', 3, ${inDays(1)})`);
let list = (await db.query('select public.staff_inbox_state_list() r')).rows[0].r;
assert.deepEqual(list.map(x => [x.key, x.n]), [['pending:nocoach', 3]], 'a pessoa vê o que adiou');

await as(B, 'admin');
assert.deepEqual((await db.query('select public.staff_inbox_state_list() r')).rows[0].r, [], 'o adiamento é de cada pessoa');

await as(A, 'coach');
await db.query(`select public.staff_inbox_state_set('pending:nocoach', 5, ${inDays(7)})`);
list = (await db.query('select public.staff_inbox_state_list() r')).rows[0].r;
assert.equal(list.length, 1); assert.equal(list[0].n, 5, 'adiar de novo atualiza em vez de duplicar');

await rejects(`select public.staff_inbox_state_set('x', 1, ${inDays(31)})`, /Prazo inválido/);
await rejects(`select public.staff_inbox_state_set('x', 1, now() - interval '1 hour')`, /Prazo inválido/);
await rejects(`select public.staff_inbox_state_set('', 1, ${inDays(1)})`, /Aviso inválido/);

await db.query(`insert into public.staff_inbox_state (user_id, key, n, until) values ('${A}', 'velho', 1, now() - interval '1 day')`);
assert.deepEqual((await db.query('select public.staff_inbox_state_list() r')).rows[0].r.map(x => x.key), ['pending:nocoach'], 'vencido não volta na lista');

await db.query(`select public.staff_inbox_state_clear('pending:nocoach')`);
assert.deepEqual((await db.query('select public.staff_inbox_state_list() r')).rows[0].r, [], '"Voltar a mostrar" apaga o adiamento');

// Quem não é da equipe, ou não está logado, não entra
await as(A, 'athlete');
await rejects(`select public.staff_inbox_state_list()`, /Somente a equipe/);
await as(null, 'admin');
await rejects(`select public.staff_inbox_state_set('x', 1, ${inDays(1)})`, /Somente a equipe/);

// Tabela fechada: só pelas funções
const privs = (await db.query(`select has_table_privilege('authenticated','public.staff_inbox_state','select') s, has_table_privilege('anon','public.staff_inbox_state','insert') i`)).rows[0];
assert.deepEqual(privs, { s: false, i: false });
assert.equal((await db.query(`select has_function_privilege('anon','public.staff_inbox_state_list()','execute') x`)).rows[0].x, false);
assert.equal((await db.query(`select has_function_privilege('authenticated','public.staff_inbox_state_list()','execute') x`)).rows[0].x, true);
assert.equal((await db.query(`select relrowsecurity r from pg_class where relname = 'staff_inbox_state'`)).rows[0].r, true);

// Reaplicar não quebra, e o desfazer limpa tudo
await db.exec(readFileSync('supabase/migrations/083_central_de_avisos.sql', 'utf8'));
await db.exec(readFileSync('supabase/ROLLBACK_083.sql', 'utf8'));
assert.equal((await db.query(`select count(*)::int c from pg_proc where proname like 'staff_inbox%' or proname = 'inbox_uid'`)).rows[0].c, 0);
console.log('083 central de avisos: ok');
