// Migração 064 (ciclos anuais) em PostgreSQL descartável (PGlite).
// Uso: instalar @electric-sql/pglite em .verification e rodar `node ciclos-anuais.test.mjs`.
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
const U = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ADMIN = U(1), COACH = U(2);
await db.exec(`
create role anon; create role authenticated; create schema private; create schema auth;
create table public.app_user(uid uuid); insert into public.app_user values (null);
create function auth.uid() returns uuid language sql stable as $$ select uid from public.app_user $$;
create table public.roles(uid uuid, role text); insert into public.roles values ('${ADMIN}', 'admin'), ('${COACH}', 'coach');
create function private.v2_role() returns text language sql stable as $$ select role from public.roles where uid = auth.uid() $$;
`);
await db.exec(readFileSync('supabase/migrations/064_ciclos_anuais.sql', 'utf8'));
const q = async (sql, p = []) => (await db.query(sql, p)).rows;
const as = uid => db.query('update public.app_user set uid = $1', [uid]);
const info = async prev => (await q('select public.season_info($1) as r', [prev ?? null]))[0].r;

// Ciclo atual = ano de hoje em Brasília
const year = (await q(`select private.current_season_year() as y`))[0].y;
const expected = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric' }).format(new Date()));
assert.equal(year, expected, 'o ciclo atual é o ano em Brasília');

// A virada acontece à 0h de Brasília, não à 0h UTC
const turn = async ts => (await q(`select extract(year from ($1::timestamptz at time zone 'America/Sao_Paulo'))::int as y`, [ts]))[0].y;
assert.equal(await turn('2027-01-01T02:59:59Z'), 2026, '23h59 de 31/12 em Brasília ainda é 2026');
assert.equal(await turn('2027-01-01T03:00:00Z'), 2027, '0h de 01/01 em Brasília já é 2027');

await assert.rejects(info(), /Acesso restrito/, 'sem login não vê');

await as(COACH);
let r = await info();
assert.equal(r.year, year); assert.equal(r.preview, false); assert.equal(r.current_year, year);
r = await info(2027 === year ? 2026 : 2027);
assert.equal(r.year, year, 'técnico não consegue pedir outro ciclo: o parâmetro é ignorado');
assert.equal(r.preview, false);

await as(ADMIN);
const other = year === 2027 ? 2026 : 2027;
r = await info(other);
assert.equal(r.year, other, 'administrador pode pré-visualizar outro ciclo'); assert.equal(r.preview, true);
assert.equal(r.starts_on, `${other}-01-01`); assert.equal(r.ends_on, `${other}-12-31`);
assert.equal((await info(year)).preview, false, 'pedir o ciclo atual não é pré-visualização');
r = await info(2030);
assert.equal(r.year, 2030); assert.equal(r.starts_on, '2030-01-01'); assert.equal(r.ends_on, '2030-12-31', 'ano sem cadastro usa o ano civil');

const s27 = await info(2027);
assert.equal(s27.grace_until, '2027-01-31', 'tolerância da rematrícula de 2027 até 31/01');
assert.deepEqual((await info()).years.slice(0, 2), [2026, 2027]);

// Segurança: anônimo não executa nem lê; autenticado só lê a tabela
const g = (await q(`select has_function_privilege('anon','public.season_info(smallint)','execute') as a, has_function_privilege('authenticated','public.season_info(smallint)','execute') as b,
  has_table_privilege('anon','public.seasons','select') as c, has_table_privilege('authenticated','public.seasons','select') as d,
  has_table_privilege('authenticated','public.seasons','insert') as e, has_table_privilege('authenticated','public.seasons','update') as f`))[0];
assert.deepEqual([g.a, g.b, g.c, g.d, g.e, g.f], [false, true, false, true, false, false]);

// A migração é repetível
await db.exec(readFileSync('supabase/migrations/064_ciclos_anuais.sql', 'utf8'));
assert.equal((await q('select count(*)::int n from public.seasons'))[0].n, 2);

console.log('Ciclos anuais 064: ciclo atual por Brasília, pré-visualização só para administrador, tabela só de leitura.');
