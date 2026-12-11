// Prêmio de pódio nas competições — migração 118 em PostgreSQL descartável (PGlite). Uso: node podio-db.test.mjs
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
const ADMIN = 'bbbbbbbb-0000-4000-8000-000000000001', C1 = 'cccccccc-0000-4000-8000-000000000001', C2 = 'cccccccc-0000-4000-8000-000000000002';
const C3 = 'cccccccc-0000-4000-8000-000000000003', OFF = 'cccccccc-0000-4000-8000-000000000004';
await db.exec(`
create role anon; create role authenticated;
create schema private; create schema auth;
create table auth.users(id uuid primary key);
create table public.app_user(uid uuid); insert into public.app_user values (null);
create function auth.uid() returns uuid language sql stable as $$ select uid from public.app_user $$;
create table public.profiles(id uuid primary key, full_name text, role text, is_active boolean default true);
create function public.is_admin() returns boolean language sql stable as $$ select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin') $$;
create table public.teams(id uuid primary key default gen_random_uuid(), name text, is_active boolean default true);
create table public.team_coaches(team_id uuid, coach_id uuid);
create table public.competitions(id uuid primary key default gen_random_uuid(), team_id uuid not null references public.teams(id), name text not null,
  scheduled_at timestamptz not null, competition_type text default 'game', status text default 'upcoming');
create table public.v2_coach_payouts(coach_id uuid, month date, amount_cents int not null, primary key (coach_id, month));
create table public.v2_coach_items(id uuid primary key default gen_random_uuid(), coach_id uuid, team_id uuid, item_date date, kind text,
  description text, hours numeric default 0, amount_cents int, status text default 'pending', created_by uuid);
-- a trava da Folha (046): mês pago não recebe lançamento
create function public.guard() returns trigger language plpgsql as $$ begin
  if exists (select 1 from public.v2_coach_payouts p where p.coach_id = new.coach_id and p.month = date_trunc('month', new.item_date)::date)
    then raise exception 'O pagamento deste técnico neste mês já foi registrado.'; end if; return new; end $$;
create trigger guard before insert or update on public.v2_coach_items for each row execute function public.guard();
create table public.v2_bonus_settings(singleton boolean primary key default true, settings jsonb not null);
create function private.bonus_settings() returns jsonb language sql stable as $$
  select '{"effective_from":"2027-02-01"}'::jsonb || coalesce((select settings from public.v2_bonus_settings), '{}'::jsonb) $$;
create table public.stub_today(d date); insert into public.stub_today values ('2027-03-20');
create function private.v2_today() returns date language sql stable as $$ select d from public.stub_today $$;
create function private.v2_role() returns text language sql stable as $$ select role from public.profiles where id = auth.uid() and is_active $$;
insert into auth.users select id from (values ('${ADMIN}'::uuid), ('${C1}'), ('${C2}'), ('${C3}'), ('${OFF}')) v(id);
insert into public.profiles values ('${ADMIN}', 'Admin', 'admin', true), ('${C1}', 'Técnico Um', 'coach', true), ('${C2}', 'Técnico Dois', 'coach', true),
  ('${C3}', 'Técnico Três', 'coach', true), ('${OFF}', 'Técnico Inativo', 'coach', false);
`);
await db.exec(readFileSync(new URL('./supabase/migrations/118_premio_podio_competicoes.sql', import.meta.url), 'utf8'));

const as = uid => db.exec(`update public.app_user set uid = ${uid ? `'${uid}'` : 'null'}`);
const q = async (sql, ...p) => (await db.query(sql, p)).rows;
const fails = async (fn, re) => { try { await fn(); } catch (e) { assert.match(e.message, re); return; } assert.fail('deveria falhar: ' + re); };
const reg = async (uid, comp, place) => { await as(uid); return (await q(`select public.manager_register_podium($1, $2) r`, comp, place))[0].r; };
const items = podium => q(`select coach_id, item_date::text d, kind, amount_cents, status, description from public.v2_coach_items where podium_id = $1 order by coach_id`, podium);

async function team(name, coaches) {
  const [{ id }] = await q(`insert into public.teams(name) values ($1) returning id`, name);
  for (const c of coaches) await q(`insert into public.team_coaches values ($1, $2)`, id, c);
  return id;
}
// Jogos de uma competição: dias em horário de Brasília
async function comp(teamId, name, days, type = 'championship') {
  const ids = [];
  for (const d of days) ids.push((await q(`insert into public.competitions(team_id, name, scheduled_at, competition_type)
    values ($1, $2, ($3::date + time '09:00') at time zone 'America/Sao_Paulo', $4) returning id`, teamId, name, d, type))[0].id);
  return ids;
}

const T1 = await team('Johnson', [C1, C2, OFF]);
const T2 = await team('Aldrin', [C3]);

// 1. Campeão: cada técnico ativo da equipe recebe R$ 150 cheio, na data do último jogo, aguardando revisão
{
  const [g1, , g3] = await comp(T1, 'Copa Funcel', ['2027-03-05', '2027-03-06', '2027-03-07']);
  const r = await reg(C1, g1, 1);
  assert.equal(r.prize_cents, 15000); assert.equal(r.coaches, 2); assert.equal(r.ended_on, '2027-03-07'); assert.equal(r.status, 'pending');
  const it = await items(r.id);
  assert.deepEqual(it.map(i => [i.coach_id, i.d, i.kind, i.amount_cents, i.status]), [[C1, '2027-03-07', 'extra', 15000, 'pending'], [C2, '2027-03-07', 'extra', 15000, 'pending']]);
  assert.match(it[0].description, /^Pódio · 1º lugar · Copa Funcel \(Johnson\)$/);
  const [{ competition_id }] = await q(`select competition_id from public.v2_competition_podiums where id = $1`, r.id);
  assert.equal(competition_id, g3, 'aponta para o último jogo');
  // Uma vez por competição (mesmo nome, outra caixa e espaços)
  await q(`update public.competitions set name = ' copa funcel ' where id = $1`, g3);
  await fails(() => reg(C2, g3, 2), /já foi registrada/);
  // Renomear o último jogo depois do registro não abre um segundo prêmio
  await q(`update public.competitions set name = 'Copa Funcel Final' where id = $1`, g3);
  await fails(() => reg(C1, g3, 1), /já foi registrada/);
  await q(`update public.competitions set name = 'Copa Funcel' where id = $1`, g3);
  // A competição não pode ser excluída com colocação registrada
  await fails(() => q(`delete from public.competitions where id = $1`, g3), /foreign key|viol/i);
}

// 2. Valores do 2º e 3º lugar, e cada competição vale separadamente
{
  const [a] = await comp(T1, 'Liga Metropolitana', ['2027-03-10']);
  const [b] = await comp(T1, 'Torneio de Verão', ['2027-03-12'], 'tournament');
  assert.equal((await reg(C2, a, 2)).prize_cents, 10000);
  assert.equal((await reg(ADMIN, b, 3)).prize_cents, 5000);
  const [{ n }] = await q(`select count(*)::int n from public.v2_coach_items where coach_id = $1 and podium_id is not null`, C1);
  assert.equal(n, 3);
}

// 3. Regras de quem e quando
{
  const [g] = await comp(T2, 'Copa Aldrin', ['2027-03-15']);
  await fails(() => reg(C1, g, 1), /Apenas técnicos da equipe/);
  await fails(() => reg(C3, g, 4), /1º, 2º ou 3º/);
  const [jogo] = await comp(T2, 'Amistoso X', ['2027-03-01'], 'friendly');
  await fails(() => reg(C3, jogo, 1), /torneios e campeonatos/);
  const [f1] = await comp(T2, 'Copa Futura', ['2027-03-19', '2027-03-28']);
  await fails(() => reg(C3, f1, 1), /último jogo desta competição é em 28\/03/);
  const [canc] = await comp(T2, 'Copa Cancelada', ['2027-03-02']);
  await q(`update public.competitions set status = 'cancelled' where id = $1`, canc);
  await fails(() => reg(C3, canc, 1), /cancelada ou adiada/);
  await as(null); await fails(() => q(`select public.manager_register_podium($1, 1)`, g), /Acesso negado/);
}

// 4. Antes de 02/2027: fica registrada, sem prêmio
{
  const [g] = await comp(T2, 'Copa de Janeiro', ['2027-01-25']);
  const r = await reg(C3, g, 1);
  assert.equal(r.prize_cents, 0); assert.equal(r.applies, false); assert.equal(r.status, 'recorded'); assert.equal((await items(r.id)).length, 0);
}

// 5. Desfazer só enquanto ninguém revisou; reprovada pode ser registrada de novo; aprovada não
{
  const [g] = await comp(T2, 'Copa Desfaz', ['2027-03-16']);
  const r = await reg(C3, g, 2);
  await as(C1); await fails(() => q(`select public.manager_undo_podium($1)`, r.id), /Acesso negado/);
  await as(C3); await q(`select public.manager_undo_podium($1)`, r.id);
  assert.equal((await q(`select 1 from public.v2_competition_podiums where id = $1`, r.id)).length, 0);
  const r2 = await reg(C3, g, 3);
  await q(`update public.v2_coach_items set status = 'rejected' where podium_id = $1`, r2.id);
  await as(C3); await fails(() => q(`select public.manager_undo_podium($1)`, r2.id), /já foi revisada/);
  const r3 = await reg(C3, g, 1);
  assert.equal(r3.prize_cents, 15000);
  await q(`update public.v2_coach_items set status = 'approved' where podium_id = $1`, r3.id);
  await fails(() => reg(C3, g, 2), /já foi registrada/);
  await as(C3);
  const list = (await q(`select public.manager_podiums() l`))[0].l;
  const mine = list.filter(p => p.team_id === T2 && p.name_key === 'copa desfaz');
  assert.deepEqual(mine.map(p => p.status).sort(), ['approved', 'rejected']);
  assert.ok(mine.every(p => p.can_undo === false));
}

// 6. Folha do mês de encerramento já paga: entra na folha do mês corrente, com o mês original na descrição
{
  await q(`insert into public.v2_coach_payouts values ($1, '2027-02-01', 100)`, C3);
  const [g] = await comp(T2, 'Copa de Fevereiro', ['2027-02-20']);
  const r = await reg(C3, g, 1);
  const [it] = await items(r.id);
  assert.equal(it.d, '2027-03-20'); assert.match(it.description, /encerrada em 02\/2027$/);
}

// 7. Leitura: o técnico vê só as próprias equipes; a lista do mês traz os prêmios dele
{
  await as(C3);
  const l = (await q(`select public.manager_podiums() l`))[0].l;
  assert.ok(l.length && l.every(p => p.team_id === T2));
  const m = (await q(`select public.manager_my_podiums('2027-03-01') m`))[0].m;
  assert.equal(m.prizes['1'], 15000);
  assert.ok(m.items.some(i => i.competition === 'Copa de Fevereiro' && i.amount_cents === 15000 && i.status === 'pending'));
  await as(C1);
  const m1 = (await q(`select public.manager_my_podiums('2027-03-01') m`))[0].m;
  assert.deepEqual(m1.items.map(i => i.placement).sort(), [1, 2, 3]);
  assert.equal((await q(`select public.manager_podiums() l`))[0].l.filter(p => p.team_id === T2).length, 0);
}

console.log('podio-db: ok');
