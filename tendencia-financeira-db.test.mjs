// Tendência financeira — migração 087 em PostgreSQL descartável (PGlite). Uso: node tendencia-financeira-db.test.mjs
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
await db.exec(`
create role anon; create role authenticated;
create schema private; create schema auth; create schema cron;
create table cron.job(jobid bigserial primary key, jobname text, schedule text, command text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job(jobname, schedule, command) values (n, s, c) returning jobid $$;
create function cron.unschedule(id bigint) returns boolean language sql as $$ delete from cron.job where jobid = id returning true $$;
create table public.app_user(uid uuid, role text); insert into public.app_user values (null, null);
create function auth.uid() returns uuid language sql stable as $$ select uid from public.app_user $$;
create function private.reenroll_staff_role() returns text language sql stable as $$ select case when role in ('admin','finance','coordination','attendance','coach') then role end from public.app_user $$;
create table public.billing_payments(id serial primary key, env text default 'production', athlete_id int, value_cents int, status text, due_date date, paid_at date, kind text);
`);
const today = (await db.query(`select (now() at time zone 'America/Sao_Paulo')::date d`)).rows[0].d.toISOString().slice(0, 10);
const day = n => `(date '${today}' + ${n})`;
const pay = (athlete, cents, status, due, paid, kind = 'mensalidade', env = 'production') =>
  db.query(`insert into public.billing_payments(env, athlete_id, value_cents, status, due_date, paid_at, kind) values ('${env}', ${athlete}, ${cents}, '${status}', ${day(due)}, ${paid === null ? 'null' : day(paid)}, '${kind}')`);
await pay(1, 10000, 'OVERDUE', -20, null);            // vencida há 20 dias, segue em aberto
await pay(1, 10000, 'OVERDUE', -3, null);             // mesma atleta, 2ª cobrança
await pay(2, 20000, 'RECEIVED', -30, -10);            // venceu e foi paga há 10 dias
await pay(3, 5000, 'PENDING', 5, null);               // ainda não venceu
await pay(4, 99900, 'OVERDUE', -9, null, 'rematricula'); // outro tipo: não conta
await pay(5, 88800, 'OVERDUE', -9, null, 'mensalidade', 'sandbox'); // teste: não conta
await pay(6, 7000, 'CANCELLED', -15, null);           // cancelada: não conta no passado estimado

await db.exec(readFileSync('supabase/migrations/087_tendencia_financeira.sql', 'utf8'));
const snap = async n => (await db.query(`select * from public.billing_daily_snapshot where day = ${day(n)}`)).rows[0];

const t0 = await snap(0);
assert.equal(t0.overdue_count, 2); assert.equal(t0.overdue_athletes, 1); assert.equal(Number(t0.overdue_cents), 20000);
assert.equal(t0.estimated, false, 'a foto de hoje é real');
assert.equal((await db.query('select count(*)::int n from public.billing_daily_snapshot')).rows[0].n, 71, '70 dias anteriores + hoje');

const t25 = await snap(-25);
assert.equal(t25.estimated, true); assert.equal(t25.overdue_count, 1); assert.equal(Number(t25.overdue_cents), 20000, 'a que foi paga depois ainda estava vencida');
const t15 = await snap(-15);
assert.equal(t15.overdue_count, 2); assert.equal(t15.overdue_athletes, 2); assert.equal(Number(t15.overdue_cents), 30000);
const t10 = await snap(-10);
assert.equal(Number(t10.received_cents), 20000, 'recebido no dia do pagamento');
const t5 = await snap(-5);
assert.equal(t5.overdue_count, 1); assert.equal(Number(t5.overdue_cents), 10000, 'paga em -10 já saiu do atraso; a de -3 ainda não vencera');

// Foto real não é trocada por estimativa; rodar de novo no mesmo dia atualiza a de hoje
await pay(7, 4000, 'OVERDUE', -1, null);
await db.query('select private.billing_snapshot_tick()');
assert.equal((await snap(0)).overdue_count, 3);
await db.query(`select private.billing_snapshot_day(${day(0)}, true)`);
assert.equal((await snap(0)).overdue_count, 3, 'estimativa não sobrescreve foto real'); assert.equal((await snap(0)).estimated, false);
// Reaplicar a migração não duplica nem perde
await db.exec(readFileSync('supabase/migrations/087_tendencia_financeira.sql', 'utf8'));
assert.equal((await db.query('select count(*)::int n from public.billing_daily_snapshot')).rows[0].n, 71);
assert.equal((await db.query(`select count(*)::int n from cron.job where jobname = 'billing-snapshot'`)).rows[0].n, 1, 'um único agendamento');
assert.match((await db.query(`select schedule from cron.job where jobname = 'billing-snapshot'`)).rows[0].schedule, /^30 12 \* \* \*$/);

// Quem vê: só administração e financeiro
const as = (uid, role) => db.query('update public.app_user set uid = $1, role = $2', [uid, role]);
const U = '00000000-0000-0000-0000-00000000000a';
await as(U, 'finance');
const rows = (await db.query('select public.billing_trend(70) r')).rows[0].r;
assert.equal(rows.length, 71); assert.equal(rows[0].estimated, true); assert.equal(rows.at(-1).estimated, false);
assert.ok(rows[0].day < rows.at(-1).day, 'em ordem de data');
assert.equal((await db.query('select jsonb_array_length(public.billing_trend(7)) n')).rows[0].n, 8, 'janela pedida');
await as(U, 'admin'); await db.query('select public.billing_trend()');
for (const role of ['coach', 'coordination', 'attendance', null]) {
  await as(U, role);
  await assert.rejects(() => db.query('select public.billing_trend()'), /Somente a administração e o financeiro/);
}
const priv = (await db.query(`select has_table_privilege('authenticated','public.billing_daily_snapshot','select') s, has_function_privilege('anon','public.billing_trend(integer)','execute') a, has_function_privilege('authenticated','public.billing_trend(integer)','execute') u, has_function_privilege('authenticated','private.billing_snapshot_tick()','execute') t`)).rows[0];
assert.deepEqual(priv, { s: false, a: false, u: true, t: false });

await db.exec(readFileSync('supabase/ROLLBACK_087.sql', 'utf8'));
assert.equal((await db.query(`select count(*)::int c from pg_proc where proname in ('billing_trend','billing_snapshot_tick','billing_snapshot_day')`)).rows[0].c, 0);
assert.equal((await db.query(`select count(*)::int c from cron.job where jobname = 'billing-snapshot'`)).rows[0].c, 0);
console.log('087 tendência financeira: ok');
