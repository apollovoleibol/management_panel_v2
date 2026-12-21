// 136 · painel antigo não troca os planos da equipe; função do Huddle (SECURITY DEFINER) continua trocando (PGlite).
// Uso: node trava-painel-antigo-db.test.mjs
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
await db.exec(`
create role anon; create role authenticated; create schema private;
create table public.teams(id int primary key, name text, available_payment_plans text[]);
create table public.athletes(id int primary key);
alter table public.athletes enable row level security;
create function private.v2_is_legacy_customer() returns boolean language sql as 'select true';
create policy athletes_customer_delete on public.athletes for delete to authenticated using (private.v2_is_legacy_customer());
insert into public.teams values (1, 'Borman', '{"2x por semana - R$ 200,00 - sem taxa de matrícula"}');
grant usage on schema public to authenticated; grant select, update on public.teams to authenticated;
create function private.sync(p text[]) returns void language sql security definer set search_path = '' as 'update public.teams set available_payment_plans = p where id = 1';
grant usage on schema private to authenticated; grant execute on function private.sync(text[]) to authenticated;`);
await db.exec(readFileSync('supabase/migrations/136_trava_painel_antigo.sql', 'utf8'));
const plans = async () => (await db.query(`select available_payment_plans p from public.teams where id = 1`)).rows[0].p;

await db.exec(`set role authenticated`);
await assert.rejects(db.exec(`update public.teams set available_payment_plans = '{}' where id = 1`), /Mensalidades/, 'PATCH do navegador recusado');
await assert.rejects(db.exec(`update public.teams set name = 'x', available_payment_plans = '{"2x por semana - R$ 176,90 + matrícula R$ 70,00"}' where id = 1`), /Mensalidades/);
await db.exec(`update public.teams set name = 'Borman B', available_payment_plans = available_payment_plans where id = 1`); // mesma lista: passa
await db.exec(`update public.teams set name = 'Borman' where id = 1`); // outros campos: passa
assert.deepEqual(await plans(), ['2x por semana - R$ 200,00 - sem taxa de matrícula']);
await db.exec(`select private.sync('{"2x por semana - R$ 210,00 - sem taxa de matrícula"}')`); // caminho do Huddle
assert.deepEqual(await plans(), ['2x por semana - R$ 210,00 - sem taxa de matrícula']);
await db.exec(`reset role`);
assert.equal((await db.query(`select count(*)::int n from pg_policies where policyname = 'athletes_customer_delete'`)).rows[0].n, 0);
await db.exec(readFileSync('supabase/migrations/ROLLBACK_136.sql', 'utf8'));
await db.exec(`set role authenticated; update public.teams set available_payment_plans = '{}' where id = 1; reset role`);
console.log('trava-painel-antigo-db: ok');
