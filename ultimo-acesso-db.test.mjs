// Último acesso — migração 122 em PostgreSQL descartável (PGlite). Uso: node ultimo-acesso-db.test.mjs
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
const ADMIN = 'bbbbbbbb-0000-4000-8000-000000000001', C1 = 'cccccccc-0000-4000-8000-000000000001', C2 = 'cccccccc-0000-4000-8000-000000000002';
await db.exec(`
create role anon; create role authenticated; create schema auth;
create table auth.users(id uuid primary key, last_sign_in_at timestamptz);
create table public.app_user(uid uuid); insert into public.app_user values (null);
create function auth.uid() returns uuid language sql stable as $$ select uid from public.app_user $$;
create table public.profiles(id uuid primary key, role text);
create function public.is_admin() returns boolean language sql stable as $$ select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') $$;
insert into auth.users values ('${ADMIN}', '2026-12-01T10:00:00Z'), ('${C1}', '2026-12-02T10:00:00Z'), ('${C2}', null);
insert into public.profiles values ('${ADMIN}', 'admin'), ('${C1}', 'coach'), ('${C2}', 'coach');`);
await db.exec(readFileSync(new URL('./supabase/migrations/122_ultimo_acesso.sql', import.meta.url), 'utf8'));
await db.exec(`grant usage on schema public to authenticated, anon`);
const q = async (sql, ...p) => (await db.query(sql, p)).rows;
const as = async (uid, fn) => { await db.exec(`reset role; update public.app_user set uid = ${uid ? `'${uid}'` : 'null'}`); await db.exec(`set role ${uid ? 'authenticated' : 'anon'}`); try { return await fn(); } finally { await db.exec('reset role'); } };

// primeiro registro vem do último login; quem nunca entrou fica de fora
assert.deepEqual((await q(`select user_id from public.v2_last_seen order by 1`)).map(r => r.user_id), [ADMIN, C1]);
// abrir o app grava; abrir de novo logo em seguida não mexe; passados 5 minutos, atualiza
await as(C1, () => q(`select public.touch_last_seen('manager')`));
let r = (await q(`select last_seen_at, app from public.v2_last_seen where user_id = $1`, C1))[0];
assert.equal(r.app, 'manager'); assert.ok(Date.now() - new Date(r.last_seen_at) < 60000);
const first = r.last_seen_at;
await as(C1, () => q(`select public.touch_last_seen('huddle')`));
r = (await q(`select last_seen_at, app from public.v2_last_seen where user_id = $1`, C1))[0];
assert.equal(+new Date(r.last_seen_at), +new Date(first)); assert.equal(r.app, 'manager', 'dentro de 5 min nada muda');
await db.exec(`update public.v2_last_seen set last_seen_at = now() - interval '6 minutes' where user_id = '${C1}'`);
await as(C1, () => q(`select public.touch_last_seen('huddle')`));
assert.equal((await q(`select app from public.v2_last_seen where user_id = $1`, C1))[0].app, 'huddle');
// quem nunca tinha entrado passa a constar; app inválido não vira app
await as(C2, () => q(`select public.touch_last_seen('qualquer')`));
assert.equal((await q(`select app from public.v2_last_seen where user_id = $1`, C2))[0].app, null);
// sem login não grava
await as(null, async () => { try { await q(`select public.touch_last_seen('manager')`); } catch (e) { assert.match(e.message, /permission denied/); } });
// só a administração lê; ninguém lê a tabela direto
assert.equal((await as(ADMIN, () => q(`select * from public.admin_last_seen()`))).length, 3);
await assert.rejects(as(C1, () => q(`select * from public.admin_last_seen()`)), /Somente a administração/);
await assert.rejects(as(C1, () => q(`select * from public.v2_last_seen`)), /permission denied/);
console.log('ultimo-acesso-db: ok');
