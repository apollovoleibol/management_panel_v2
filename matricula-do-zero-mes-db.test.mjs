// 135 · matrícula do zero: 1ª mensalidade proporcional no mês em que o(a) atleta entra, em qualquer mês (PGlite).
// Uso: node matricula-do-zero-mes-db.test.mjs
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite();
await db.exec(`
create role anon; create role authenticated; create schema private;
create table public.seasons(year smallint primary key, trainings_from date, trainings_until date);
create table public.team_cycles(team_id uuid, season smallint, starts_on date, ends_on date);
create table public.reenroll_offers(key text primary key, team_id uuid, fee_cents int, weekdays int[], day_pick int, day_options text[]);
create table public.v2_training_cancellations(team_id uuid, training_date date);
create table public.reenrollments(id uuid primary key default gen_random_uuid(), offer_key text, train_days text[], season smallint);`);
await db.exec(readFileSync('supabase/migrations/107_matricula_do_zero_proporcional.sql', 'utf8').match(/create or replace function private\.team_cycle_bounds[\s\S]*?\$\$;/)[0]);
await db.exec(readFileSync('supabase/migrations/135_matricula_do_zero_mes_da_entrada.sql', 'utf8'));

const T = '11111111-0000-4000-8000-000000000001';
const today = (await db.query(`select to_char((now() at time zone 'America/Sao_Paulo')::date, 'YYYY-MM-DD') d`)).rows[0].d;
const add = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const wd = iso => new Date(iso + 'T12:00:00Z').getUTCDay();
const monthDays = (ym, day) => { const out = []; for (let d = 1; d <= 31; d++) { const iso = `${ym}-${String(d).padStart(2, '0')}`; if (new Date(iso + 'T12:00:00Z').toISOString().slice(0, 10) !== iso) break; if (wd(iso) === day) out.push(iso); } return out; };
const season = Number(today.slice(0, 4));
const quote = async () => (await db.query(`select private.reenroll_new_quote(r) q from public.reenrollments r limit 1`)).rows[0].q;
const setup = async (from, until = null, day = wd(today)) => {
  await db.exec(`delete from public.team_cycles; delete from public.reenroll_offers; delete from public.reenrollments; delete from public.v2_training_cancellations;`);
  await db.query(`insert into public.team_cycles values ($1, $2, $3, $4)`, [T, season, from, until]);
  await db.query(`insert into public.reenroll_offers values ('o', $1, 20000, $2, null, null)`, [T, [day]]);
  await db.query(`insert into public.reenrollments(offer_key, season) values ('o', $1)`, [season]);
};

// 1) Equipe que ainda não voltou: conta no mês da volta, a partir do 1º treino (igual à 107)
const back = add(today, 30), day1 = wd(add(back, 2));
await setup(back, null, day1);
let q = await quote(); const ym1 = back.slice(0, 7), grid1 = monthDays(ym1, day1), mine1 = grid1.filter(d => d >= back);
assert.equal(q.month, ym1); assert.equal(q.start, mine1[0]); assert.equal(q.remaining, mine1.length); assert.equal(q.held, grid1.length);
assert.equal(q.recess, grid1.length - mine1.length, 'antes da volta: recesso'); assert.equal(q.past, 0);
assert.equal(q.cents, Math.round(20000 * mine1.length / grid1.length));

// 2) Equipe já treinando há semanas (ex.: matrícula em abril): conta no mês de HOJE, a partir do 1º treino de hoje em diante
const ymNow = today.slice(0, 7), dayT = wd(today), gridT = monthDays(ymNow, dayT), mineT = gridT.filter(d => d >= today);
await setup(add(today, -60), null, dayT);
q = await quote();
assert.equal(q.month, ymNow, 'o mês é o de hoje, não o da volta da equipe'); assert.equal(q.start, today, 'treino hoje conta');
assert.equal(q.remaining, mineT.length); assert.equal(q.recess, 0); assert.equal(q.past, gridT.length - mineT.length);
assert.equal(q.cents, Math.round(20000 * mineT.length / gridT.length));

// 3) Sem treino restante no mês (o que sobra está cancelado): a conta vai para o mês seguinte
for (const d of mineT) await db.query(`insert into public.v2_training_cancellations values ($1, $2)`, [T, d]);
q = await quote();
const ymNext = add(`${ymNow}-28`, 7).slice(0, 7), gridN = monthDays(ymNext, dayT);
assert.equal(q.month, ymNext); assert.equal(q.start, gridN[0]); assert.equal(q.full, true); assert.equal(q.cents, 20000);

console.log('135 matrícula do zero no mês da entrada: ok');
