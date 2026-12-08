// Bonificação dos técnicos — migração 085 em PostgreSQL descartável (PGlite). Uso: node bonificacao-db.test.mjs
const { PGlite } = await import(process.env.PGLITE_MODULE || './.verification/node_modules/@electric-sql/pglite/dist/index.js');
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new PGlite();
const ADMIN = 'bbbbbbbb-0000-4000-8000-000000000001', C1 = 'cccccccc-0000-4000-8000-000000000001', C2 = 'cccccccc-0000-4000-8000-000000000002';
const PARENT = 'dddddddd-0000-4000-8000-000000000001';
await db.exec(`
create role anon; create role authenticated;
create schema private; create schema auth;
create table auth.users(id uuid primary key);
create table public.app_user(uid uuid); insert into public.app_user values (null);
create function auth.uid() returns uuid language sql stable as $$ select uid from public.app_user $$;
create table public.profiles(id uuid primary key, full_name text, role text, is_active boolean default true);
create table public.teams(id uuid primary key default gen_random_uuid(), name text, is_active boolean default true);
create table public.team_coaches(team_id uuid, coach_id uuid);
create table public.athletes(id uuid primary key default gen_random_uuid(), team_id uuid, full_name text, is_active boolean default true);
create table public.training_logs(id uuid primary key default gen_random_uuid(), team_id uuid, coach_id uuid, conducted_by uuid,
  started_at timestamptz not null, offline_created boolean default false, created_at timestamptz default now());
create table public.attendance(id uuid primary key default gen_random_uuid(), log_id uuid references public.training_logs(id) on delete cascade,
  athlete_id uuid, team_id uuid, status text, created_at timestamptz default now());
create table public.v2_coach_rates(coach_id uuid primary key, hourly_cents int default 3000, daily_cents int default 0);
create table public.v2_coach_items(id uuid primary key default gen_random_uuid(), coach_id uuid, team_id uuid, item_date date, kind text,
  description text default 'x', hours numeric default 0, amount_cents int, status text default 'approved');
create table public.v2_coach_payouts(coach_id uuid, month date, amount_cents int not null, paid_at timestamptz default now(), paid_by uuid, primary key (coach_id, month));
create table public.v2_finance_manual(entry_date date, description text, category text, direction text, amount_cents int, created_by uuid);
create table public.v2_training_substitutes(team_id uuid, training_date date, substitute_id uuid, assigned_by uuid, primary key (team_id, training_date));
create table public.stub_trainings(team_id uuid, training_date date, start_time time, end_time time, cancelled boolean default false);
create table public.stub_today(d date); insert into public.stub_today values ('2026-12-01');
create table public.stub_links(uid uuid, athlete_id uuid);
create function private.v2_today() returns date language sql stable as $$ select d from public.stub_today $$;
create function private.v2_role() returns text language sql stable as $$ select role from public.profiles where id = auth.uid() $$;
create function private.v2_can(p_page text, p_mode text default 'view') returns boolean language sql stable as $$
  select coalesce((select role = 'admin' from public.profiles where id = auth.uid()), false) $$;
create function private.v2_can_call(p_team uuid, p_date date) returns boolean language sql stable as $$ select true $$;
create function private.v2_portal_link(p_athlete uuid) returns boolean language sql stable as $$
  select exists (select 1 from public.stub_links l where l.uid = auth.uid() and l.athlete_id = p_athlete) $$;
create function private.v2_trainings(p_from date, p_to date) returns table (team_id uuid, training_date date, start_time time, end_time time,
  minutes integer, source text, change_id uuid, makeup_for date, cancelled boolean) language sql stable as $$
  select t.team_id, t.training_date, t.start_time, t.end_time, 90, 'grade', null::uuid, null::date, t.cancelled
  from public.stub_trainings t where t.training_date between p_from and p_to $$;
create function private.v2_main_log(p_team uuid, p_date date) returns uuid language sql stable as $$
  select l.id from public.training_logs l where l.team_id = p_team
    and l.started_at >= (p_date::timestamp at time zone 'America/Sao_Paulo') and l.started_at < ((p_date + 1)::timestamp at time zone 'America/Sao_Paulo')
  order by exists (select 1 from public.attendance a where a.log_id = l.id) desc, l.created_at desc limit 1 $$;
grant usage on schema private, auth to authenticated;
insert into auth.users select id from (values ('${ADMIN}'::uuid), ('${C1}'), ('${C2}'), ('${PARENT}')) v(id);
insert into public.profiles values ('${ADMIN}', 'Admin', 'admin'), ('${C1}', 'Técnico Um', 'coach'), ('${C2}', 'Técnico Dois', 'coach');
`);
await db.exec(readFileSync(new URL('./supabase/migrations/085_bonificacao_tecnicos.sql', import.meta.url), 'utf8'));
// Antes do período de 2027, para testar com meses de 2026
await db.exec(readFileSync(new URL('./supabase/migrations/086_avaliacao_mensal_fevereiro.sql', import.meta.url), 'utf8'));
await db.exec(`insert into public.v2_bonus_settings(singleton, settings) values (true, '{"effective_from":"2026-01-01","eval_first_month":"2026-01-01"}')`);

const as = uid => db.exec(`update public.app_user set uid = ${uid ? `'${uid}'` : 'null'}`);
const q = async (sql, ...p) => (await db.query(sql, p)).rows;
const bonus = async (coach, month = '2026-10-01') => { await as(ADMIN); return (await q(`select public.coach_bonus($1, $2) b`, coach, month))[0].b; };
const fails = async (fn, re) => { try { await fn(); } catch (e) { assert.match(e.message, re); return; } assert.fail('deveria falhar: ' + re); };

let n = 0;
async function team(name, coaches) {
  const [{ id }] = await q(`insert into public.teams(name) values ($1) returning id`, name);
  for (const c of coaches) await q(`insert into public.team_coaches values ($1, $2)`, id, c);
  return id;
}
// Treino às 19:00-20:30 (deadline 21:00 em SP). calledAt: hora local SP da chamada (null = sem chamada).
// pres/falt: presenças e faltas na chamada (atletas descartáveis).
async function training(teamId, day, { calledAt = '20:40', pres = 8, falt = 2, offline = false, source = undefined, cancelled = false } = {}) {
  await q(`insert into public.stub_trainings values ($1, $2, '19:00', '20:30', $3)`, teamId, day, cancelled);
  if (calledAt === null || cancelled) return;
  const [{ id }] = await q(`insert into public.training_logs(team_id, coach_id, started_at, offline_created, call_recorded_at, call_time_source)
    values ($1, $2, ($3::date + time '19:00') at time zone 'America/Sao_Paulo', $4, (($3::date + $5::time) at time zone 'America/Sao_Paulo'), $6) returning id`,
    teamId, C1, day, offline, calledAt, source ?? (offline ? 'server' : 'server'));
  const stat = [...Array(pres).fill('present'), ...Array(falt).fill('absent')];
  for (const s of stat) await q(`insert into public.attendance(log_id, athlete_id, team_id, status) values ($1, gen_random_uuid(), $2, $3)`, id, teamId, s);
}
async function evals(teamId, scores, month = '2026-10-01') {
  for (const [p, qu, c, text] of scores) {
    const [{ id }] = await q(`insert into public.athletes(team_id, full_name) values ($1, 'Atleta') returning id`, teamId);
    await q(`insert into public.v2_coach_evals(month, team_id, athlete_id, professionalism, training_quality, communication, comment) values ($1,$2,$3,$4,$5,$6,$7)`,
      month, teamId, id, p, qu, c, text ?? null);
  }
}
const days = ['2026-10-05', '2026-10-12', '2026-10-19', '2026-10-26'];
const item = (coach, cents) => q(`insert into public.v2_coach_items(coach_id, item_date, kind, amount_cents, hours) values ($1, '2026-10-05', 'training', $2, 1)`, coach, cents);

// ── 1. Técnico perfeito: 5% + 5% + 5% sobre as horas aprovadas ──
{
  const t = await team('Aldrin', [C1]);
  for (const d of days) await training(t, d, { pres: 8, falt: 2 }); // 80% de presença
  await evals(t, Array(6).fill([5, 4, 4]));                          // 86,7
  await item(C1, 100000);
  const b = await bonus(C1);
  assert.equal(b.calls.met, true); assert.equal(b.calls.expected, 4); assert.equal(b.calls.pct, 5);
  assert.equal(b.presence.percent, 80); assert.equal(b.presence.pct, 5); assert.equal(b.presence.teams, 1);
  assert.equal(b.evaluation.score, 86.7); assert.equal(b.evaluation.pct, 5);
  assert.equal(b.final_pct, 15); assert.equal(b.base_cents, 100000); assert.equal(b.bonus_cents, 15000);
  assert.equal(b.closed, true); assert.equal(b.applies, true); assert.equal(b.frozen, false);
  console.log('ok 1 · 15% e R$ 150,00 sobre R$ 1.000,00 de treinos');
}

// ── 2. Uma chamada fora do prazo derruba só o critério das chamadas ──
{
  const t = await team('Collins', [C2]);
  await training(t, days[0], { calledAt: '20:59' });  // dentro: 30 min depois de 20:30 = 21:00
  await training(t, days[1], { calledAt: '21:01' });  // 1 minuto atrasada
  await training(t, days[2], { calledAt: '20:45' });
  await training(t, days[3], { calledAt: null });     // sem chamada
  await item(C2, 50000);
  const b = await bonus(C2);
  assert.equal(b.calls.expected, 4); assert.equal(b.calls.late, 1); assert.equal(b.calls.missing, 1); assert.equal(b.calls.met, false); assert.equal(b.calls.pct, 0);
  assert.ok(b.calls.items.some(i => i.state === 'late') && b.calls.items.some(i => i.state === 'missing'));
  console.log('ok 2 · 21:00 conta, 21:01 não; treino sem chamada é falha');
}

// ── 3. Presença: exatamente 75% não basta (precisa passar); faixa por nº de equipes ──
{
  const [a, b2, c3] = [await team('Hopper', [C1, C2]), await team('Borman', [C1, C2]), await team('Johnson', [C1, C2])];
  // C1 já tem Aldrin (80%). Cada nova equipe com 75% puxa a média para baixo; conferimos o arredondado
  const fresh = '77777777-0000-4000-8000-000000000001'; await q(`insert into public.profiles values ($1, 'Novo', 'coach')`, fresh);
  const solo = await team('Solo', [fresh]); const duo1 = await team('Duo1', [fresh]); const duo2 = await team('Duo2', [fresh]);
  await training(solo, days[0], { pres: 3, falt: 1 }); // 75,0%
  let r = await bonus(fresh);
  assert.equal(r.presence.percent, 75); assert.equal(r.presence.met, false); assert.equal(r.presence.pct, 0);
  await training(duo1, days[0], { pres: 9, falt: 1 }); // total 12/14 = 85,7%, 2 equipes → 7%
  r = await bonus(fresh);
  assert.equal(r.presence.teams, 2); assert.equal(r.presence.percent, 85.7); assert.equal(r.presence.pct, 7);
  await training(duo2, days[0], { pres: 9, falt: 1 }); // 3 equipes → 10%
  r = await bonus(fresh);
  assert.equal(r.presence.teams, 3); assert.equal(r.presence.pct, 10);
  // falta justificada e lesão ficam fora da conta
  const [{ id: lg }] = await q(`select id from public.training_logs where team_id = $1`, solo);
  await q(`insert into public.attendance(log_id, athlete_id, team_id, status) values ($1, gen_random_uuid(), $2, 'excused'), ($1, gen_random_uuid(), $2, 'injured')`, lg, solo);
  r = await bonus(fresh);
  assert.equal(r.presence.per_team.find(x => x.team === 'Solo').percent, 75);
  console.log('ok 3 · 75% não passa; 1/2/3+ equipes = 5/7/10%; justificadas fora da conta');
}

// ── 4. Nota: 70 a 80 = 2%, acima de 80 = 5%; abaixo de 70 e poucas respostas = nada ──
const mkCoach = async (name, scores, extra = {}) => {
  const u = crypto.randomUUID(); await q(`insert into public.profiles values ($1, $2, 'coach')`, u, name);
  const t = await team(name + ' eq', [u]); await evals(t, scores); await training(t, days[0], extra); return { u, t };
};
{
  const ev = async (name, scores) => (await bonus((await mkCoach(name, scores)).u)).evaluation;
  assert.equal((await ev('N80', Array(5).fill([4, 4, 4]))).pct, 2);                               // 80,0 → faixa de 2%
  assert.equal((await ev('N81', [...Array(4).fill([4, 4, 4]), [5, 4, 4]])).pct, 5);               // 81,3
  const e70 = await ev('N70', [...Array(3).fill([3, 4, 3]), ...Array(3).fill([4, 4, 3])]);
  assert.equal(e70.score, 70); assert.equal(e70.pct, 2);                                          // 70,0 conta
  const e66 = await ev('N66', Array(5).fill([3, 4, 3]));
  assert.equal(e66.score, 66.7); assert.equal(e66.pct, 0);
  const few = await ev('Few', Array(2).fill([5, 5, 5]));                                          // 2 respostas < 3
  assert.equal(few.status, 'insufficient'); assert.equal(few.pct, 0);
  console.log('ok 4 · 80,0 = 2%; 81,3 = 5%; 70,0 = 2%; 66,7 = 0; menos de 3 respostas = sem nota');
}

// ── 5. Comentários: sem identificar o autor e só com 3 respostas ou mais ──
{
  const r = await mkCoach('Coment', [[5, 5, 5, 'Treino ótimo'], [5, 5, 5], [5, 5, 5, 'Comunicação clara'], [5, 5, 5], [5, 5, 5]]);
  const ev = (await bonus(r.u)).evaluation;
  assert.deepEqual(ev.comments.map(c => c.text).sort(), ['Comunicação clara', 'Treino ótimo']);
  assert.ok(!JSON.stringify(ev).includes('athlete'), 'a resposta do técnico não carrega o id do atleta');
  const two = await mkCoach('Coment2', [[5, 5, 5, 'Só dois'], [5, 5, 5]]);
  assert.deepEqual((await bonus(two.u)).evaluation.comments, []);
  console.log('ok 5 · comentários anônimos e protegidos');
}

// ── 6. Penalidade: 2 substituições pedidas pelo próprio técnico zeram o bônus ──
{
  const sub = await mkCoach('Sub', Array(5).fill([5, 5, 5]));
  await item(sub.u, 100000);
  let b = await bonus(sub.u);
  assert.equal(b.final_pct, 15); // chamadas 5 + presença 80% (5) + nota 100 (5)
  await q(`insert into public.v2_training_substitutes values ($1, '2026-10-12', $2, $3)`, sub.t, C2, sub.u);
  b = await bonus(sub.u);
  assert.equal(b.substitutions.count, 1); assert.equal(b.substitutions.warning, true); assert.equal(b.substitutions.penalty, false);
  await q(`insert into public.v2_training_substitutes values ($1, '2026-10-19', $2, $3)`, sub.t, C2, ADMIN);   // lançada pela administração: não conta
  b = await bonus(sub.u); assert.equal(b.substitutions.count, 1);
  await q(`insert into public.v2_training_substitutes values ($1, '2026-10-26', $2, $2)`, sub.t, sub.u);       // não é ele que pede (e nem é substituto de si)
  await q(`delete from public.v2_training_substitutes where team_id = $1 and training_date = '2026-10-26'`, sub.t);
  await q(`insert into public.v2_training_substitutes values ($1, '2026-10-26', $2, $3)`, sub.t, C2, sub.u);
  b = await bonus(sub.u);
  assert.equal(b.substitutions.count, 2); assert.equal(b.substitutions.penalty, true); assert.equal(b.final_pct, 0);
  assert.ok(b.lost_pct > 0); assert.equal(b.bonus_cents, 0);
  // sem critério atingido a penalidade não "perde" nada
  const none = await mkCoach('SemNada', [], { calledAt: null }); await q(`insert into public.v2_training_substitutes values ($1, '2026-10-12', $2, $3), ($1, '2026-10-19', $2, $3)`, none.t, C2, none.u);
  b = await bonus(none.u); assert.equal(b.substitutions.penalty, false); assert.equal(b.lost_pct, 0);
  console.log('ok 6 · 2 pedidas = perde tudo; da administração não contam; aviso em 1');
}

// ── 7. Chamada offline: sem horário do aparelho fica "não verificada" (conta como no prazo, sinalizada) ──
{
  const off = await mkCoach('Offline', [], { calledAt: '23:50', offline: true, source: 'server' }); // sincronizou tarde, horário real desconhecido
  let b = await bonus(off.u);
  assert.equal(b.calls.unverified, 1); assert.equal(b.calls.late, 0); assert.equal(b.calls.met, true);
  await as(C1);
  const log = (await q(`select id from public.training_logs where team_id = $1`, off.t))[0].id;
  // horário do aparelho às 21:30 (atrasada): só vale para chamada offline e dentro do período
  await as(off.u); await q(`update public.profiles set role = 'coach' where id = $1`, off.u);
  const ok = (await q(`select public.manager_call_device_time($1, '2026-10-05', '2026-10-05T21:30:00-03:00') r`, off.t))[0].r;
  assert.equal(ok.ok, true);
  b = await bonus(off.u); assert.equal(b.calls.late, 1); assert.equal(b.calls.unverified, 0); assert.equal(b.calls.met, false);
  const again = (await q(`select public.manager_call_device_time($1, '2026-10-05', '2026-10-05T19:30:00-03:00') r`, off.t))[0].r;
  assert.equal(again.ok, false, 'o horário do aparelho só vale uma vez');
  const fut = await mkCoach('Futuro', [], { calledAt: '23:50', offline: true, source: 'server' });
  await as(fut.u);
  assert.equal((await q(`select public.manager_call_device_time($1, '2026-10-05', '2030-01-01T10:00:00-03:00') r`, fut.t))[0].r.ok, false);
  assert.equal((await q(`select public.manager_call_device_time($1, '2026-10-05', '2026-10-05T10:00:00-03:00') r`, fut.t))[0].r.ok, false, 'antes do treino não vale');
  console.log('ok 7 · chamada offline: não verificada → horário do aparelho decide, uma vez, dentro dos limites');
}

// ── 8. Pagamento congela e soma a bonificação; mudança depois não altera ──
{
  const pay = await mkCoach('Pago', Array(5).fill([5, 5, 5]));
  await q(`update public.v2_coach_items set status = 'approved'`);
  await item(pay.u, 200000);
  await q(`insert into public.v2_coach_rates(coach_id) values ($1)`, pay.u);
  await as(ADMIN);
  const before = await bonus(pay.u);
  await fails(() => q(`select public.v2_record_coach_payout($1, '2026-10-01', $2)`, pay.u, 200000), /O valor mudou/);   // a tela não incluía o bônus
  assert.equal((await q(`select count(*)::int n from public.v2_coach_payouts where coach_id = $1`, pay.u))[0].n, 0, 'nada gravado quando o valor mudou');
  const total = (await q(`select public.v2_record_coach_payout($1, '2026-10-01', $2) t`, pay.u, 200000 + before.bonus_cents))[0].t;
  assert.equal(total, 200000 + before.bonus_cents); assert.ok(before.bonus_cents > 0);
  const p = (await q(`select * from public.v2_coach_payouts where coach_id = $1`, pay.u))[0];
  assert.equal(p.bonus_cents, before.bonus_cents); assert.equal(p.amount_cents, total);
  assert.match((await q(`select description from public.v2_finance_manual order by entry_date desc limit 1`))[0].description, /inclui bonificação/);
  await q(`update public.v2_bonus_settings set settings = settings || '{"calls_pct":20}'`);
  await q(`delete from public.v2_coach_evals where team_id = $1`, pay.t);
  const after = await bonus(pay.u);
  assert.equal(after.frozen, true); assert.equal(after.bonus_cents, before.bonus_cents); assert.equal(after.final_pct, before.final_pct);
  await q(`update public.v2_bonus_settings set settings = settings || '{"calls_pct":5}'`);
  console.log('ok 8 · pagamento = base + bônus, congelado');
}

// ── 9. Antes de 2027 nada muda; mês aberto é provisório ──
{
  await q(`update public.v2_bonus_settings set settings = '{"effective_from":"2027-01-01"}'`);
  const t = await team('Antiga', [C2]); await training(t, days[0]); await item(C2, 10000);
  const b = await bonus(C2, '2026-10-01'); assert.equal(b.applies, false); assert.equal(b.final_pct, 0); assert.equal(b.bonus_cents, 0);
  await q(`update public.v2_bonus_settings set settings = '{"effective_from":"2026-01-01","eval_first_month":"2026-01-01"}'`);
  await q(`update public.stub_today set d = '2026-10-20'`);
  const open = await bonus(C2, '2026-10-01'); assert.equal(open.closed, false); assert.equal(open.bonus_cents, 0);
  await q(`update public.stub_today set d = '2026-12-01'`);
  console.log('ok 9 · regra vale só de 2027; mês aberto não paga');
}

// ── 10. Avaliação Mensal: janela, elegibilidade, duplicidade e privacidade ──
{
  await q(`update public.v2_bonus_settings set settings = '{"effective_from":"2026-01-01","eval_first_month":"2026-01-01"}'`);
  const t = await team('Avaliada', [C1]);
  const [{ id: ath }] = await q(`insert into public.athletes(team_id, full_name) values ($1, 'Maria') returning id`, t);
  const [{ id: other }] = await q(`insert into public.athletes(team_id, full_name) values ($1, 'Faltosa') returning id`, t);
  await q(`insert into public.stub_links values ($1, $2), ($1, $3)`, PARENT, ath, other);
  await q(`update public.stub_today set d = '2026-12-15'`);
  const [{ id: lg }] = await q(`insert into public.training_logs(team_id, coach_id, started_at) values ($1, $2, '2026-12-03T22:00:00Z') returning id`, t, C1);
  await q(`insert into public.attendance(log_id, athlete_id, team_id, status) values ($1, $2, $4, 'present'), ($1, $3, $4, 'absent')`, lg, ath, other, t);
  await as(PARENT);
  let st = (await q(`select public.my_eval_status() s`))[0].s;
  assert.equal(st.open, false); assert.equal(st.items.length, 1, 'só quem treinou no mês aparece'); assert.equal(st.items[0].athlete_name, 'Maria');
  await fails(() => q(`select public.eval_submit($1, 5, 5, 5, null)`, ath), /abre no dia 20/);
  await q(`update public.stub_today set d = '2026-12-20'`);
  st = (await q(`select public.my_eval_status() s`))[0].s;
  assert.equal(st.open, true); assert.equal(st.days_left, 11); assert.equal(st.closes_on, '2026-12-31');
  await q(`update public.stub_today set d = '2026-12-31'`);
  assert.equal((await q(`select public.my_eval_status() s`))[0].s.days_left, 0, 'no último dia: 0 dias, ainda aberta');
  await fails(() => q(`select public.eval_submit($1, 6, 5, 5, null)`, ath), /nota de 0 a 5/);
  await fails(() => q(`select public.eval_submit($1, 5, 5, 5, null)`, other), /quem treinou/);
  await q(`select public.eval_submit($1, 5, 4, 3, '  Gosto muito  ')`, ath);
  await fails(() => q(`select public.eval_submit($1, 5, 5, 5, null)`, ath), /já foi enviada/);
  assert.equal((await q(`select comment from public.v2_coach_evals where athlete_id = $1`, ath))[0].comment, 'Gosto muito');
  st = (await q(`select public.my_eval_status() s`))[0].s; assert.equal(st.items[0].done, true);
  await q(`update public.stub_today set d = '2027-01-01'`); // nova janela: mês seguinte, ainda fechada
  assert.equal((await q(`select public.my_eval_status() s`))[0].s.open, false);
  await as(C1);
  await db.exec('set role authenticated');
  for (const tb of ['v2_coach_evals', 'v2_coach_bonus_snapshots', 'v2_bonus_settings']) await fails(() => q(`select * from public.${tb}`), /permission denied/);
  await db.exec('reset role');
  await fails(() => q(`select public.bonus_settings_save('{"eval_open_day":10}')`), /Acesso negado/);
  await as(ADMIN);
  const saved = (await q(`select public.bonus_settings_save('{"eval_open_day":15}') s`))[0].s;
  assert.equal(saved.eval_open_day, 15); assert.equal(saved.calls_pct, 5);
  await fails(() => q(`select public.bonus_settings_save('{"eval_open_day":30}')`), /1 a 28/);
  await fails(() => q(`select public.bonus_settings_save('{"calls_pct":80}')`), /50%/);
  console.log('ok 10 · janela (abre no dia 20, vale até o último dia), elegibilidade, duplicidade, privacidade, config');
}

// ── 11. Anonimato: o técnico não vê média com menos de 3 respostas; a administração vê ──
{
  const few = await mkCoach('Poucas', [[5, 5, 5, 'Segredo'], [4, 4, 4]]);
  await as(few.u);
  let b = (await q(`select public.coach_bonus($1, '2026-10-01') b`, few.u))[0].b;
  assert.equal(b.evaluation.score, null); assert.equal(b.evaluation.score_hidden, true); assert.equal(b.evaluation.per_team[0].hidden, true);
  assert.equal(b.evaluation.per_team[0].responses, 2); assert.ok(!('professionalism' in b.evaluation.per_team[0]));
  b = (await q(`select public.manager_my_bonus('2026-10-01') b`))[0].b.bonus;
  assert.equal(b.evaluation.score, null);
  const enough = await mkCoach('Tres', [[5, 5, 5], [4, 4, 4], [3, 3, 3]]);
  await as(enough.u);
  b = (await q(`select public.coach_bonus($1, '2026-10-01') b`, enough.u))[0].b;
  assert.equal(b.evaluation.score, 80); assert.equal(b.evaluation.per_team[0].professionalism, 4);
  await as(ADMIN);
  b = (await q(`select public.coach_bonus($1, '2026-10-01') b`, few.u))[0].b;
  assert.equal(b.evaluation.score, 90); assert.equal(b.evaluation.per_team[0].professionalism, 4.5);
  await as(C2); await fails(() => q(`select public.coach_bonus($1, '2026-10-01')`, few.u), /Acesso negado/);
  console.log('ok 11 · média só aparece para o técnico com 3 respostas ou mais');
}

// ── 12. Mês aberto a partir de 2027 não pode ser pago (fecharia sem bônus para sempre) ──
{
  await q(`update public.v2_bonus_settings set settings = '{"effective_from":"2026-01-01","eval_first_month":"2026-01-01"}'`);
  const t = await team('Aberta', [C1]); const u = (await q(`select id from public.profiles where full_name = 'Pago'`))[0].id;
  await q(`update public.stub_today set d = '2026-11-20'`);
  await q(`insert into public.v2_coach_items(coach_id, item_date, kind, amount_cents, hours) values ($1, '2026-11-05', 'training', 5000, 1)`, C1);
  await q(`insert into public.v2_coach_rates(coach_id) values ($1) on conflict do nothing`, C1);
  await as(ADMIN);
  await fails(() => q(`select public.v2_record_coach_payout($1, '2026-11-01')`, C1), /só é calculada depois do último dia do mês/);
  // antes do início da bonificação, o pagamento do mês corrente segue como sempre
  await q(`update public.v2_bonus_settings set settings = '{"effective_from":"2027-01-01"}'`);
  assert.equal((await q(`select public.v2_record_coach_payout($1, '2026-11-01') t`, C1))[0].t, 5000);
  assert.equal((await q(`select count(*)::int n from public.v2_coach_bonus_snapshots where coach_id = $1 and month = '2026-11-01'`, C1))[0].n, 0);
  console.log('ok 12 · pagar mês aberto é recusado só quando a bonificação vale');
}
// ── 13. A primeira Avaliação Mensal é a de fevereiro de 2027 (padrão): janeiro só vale chamadas e presença ──
{
  await db.exec('reset role');
  await q(`delete from public.v2_bonus_settings`);
  const t = await team('Janeiro', [C2]);
  const [{ id: ath }] = await q(`insert into public.athletes(team_id, full_name) values ($1, 'Joana') returning id`, t);
  await q(`insert into public.stub_links values ($1, $2)`, PARENT, ath);
  const [{ id: lg }] = await q(`insert into public.training_logs(team_id, coach_id, started_at) values ($1, $2, '2027-01-20T22:00:00Z') returning id`, t, C2);
  await q(`insert into public.attendance(log_id, athlete_id, team_id, status) values ($1, $2, $3, 'present')`, lg, ath, t);
  await q(`update public.stub_today set d = '2027-01-25'`);
  const jan = await bonus(C2, '2027-01-01');
  assert.equal(jan.applies, true); assert.equal(jan.evaluation.status, 'off'); assert.equal(jan.evaluation.met, false);
  assert.equal(jan.rules.eval_first_month, '2027-02-01'); assert.equal(jan.potential_pct, 15, 'janeiro: máximo sem a avaliação');
  await as(PARENT);
  const w = (await q(`select public.my_eval_status() s`))[0].s;
  assert.equal(w.enabled, false); assert.equal(w.open, false); assert.equal(w.items.length, 0, 'nada para avaliar em janeiro');
  await fails(() => q(`select public.eval_submit($1, 5, 5, 5, null)`, ath), /começa em 02\/2027/);
  await q(`update public.stub_today set d = '2027-02-21'`);
  const fw = (await q(`select public.my_eval_status() s`))[0].s;
  assert.equal(fw.enabled, true); assert.equal(fw.open, true);
  const feb = await bonus(C2, '2027-02-01'); assert.equal(feb.evaluation.status, 'insufficient'); assert.equal(feb.potential_pct, 20);
  console.log('ok 13 · avaliação só a partir de fevereiro de 2027; janeiro não abre nem conta');
}
// ── 14. Ranking em pontos com apelidos: sem dinheiro, sem nomes para os técnicos ──
{
  await db.exec(readFileSync(new URL('./supabase/migrations/087_ranking_tecnicos.sql', import.meta.url), 'utf8'));
  const C3 = '00000000-0000-0000-0000-0000000000c3';
  await db.exec(`insert into auth.users values ('${C3}'); insert into public.profiles values ('${C3}', 'Técnico Três', 'coach')`);
  const t1 = await team('Rank1', [C1]), t2 = await team('Rank2', [C2]); await team('Rank3', [C3]);
  await training(t1, '2027-01-18', { calledAt: '20:40', pres: 9, falt: 1 }); await training(t1, '2027-01-19', { calledAt: '20:50', pres: 9, falt: 1 });
  await training(t2, '2027-01-18', { calledAt: '22:00', pres: 5, falt: 5 }); await training(t2, '2027-01-19', { calledAt: '20:50', pres: 5, falt: 5 });
  await q(`update public.profiles set is_active = false where id not in ('${C1}', '${C2}', '${C3}')`);
  await q(`update public.stub_today set d = '2027-02-05'`);
  await as(C1);
  const r = (await q(`select public.manager_bonus_ranking('2027-01-01') r`))[0].r;
  assert.equal(r.applies, true); assert.equal(r.count, 3);
  assert.deepEqual(r.ranking.map(x => x.points), [190, 100, 0], 'C1 100+90; C2 50+50; C3 sem treinos');
  assert.deepEqual(r.ranking.map(x => x.rank), [1, 2, 3]);
  assert.equal(r.ranking.filter(x => x.me).length, 1); assert.equal(r.ranking[0].me, true);
  assert.equal(r.me.points, 190); assert.equal(r.me.calls, 100); assert.equal(r.me.presence, 90); assert.equal(r.me.eval_on, false); assert.equal(r.me.max, 200);
  const alias = r.ranking[0].alias; assert.ok(alias && !/Técnico (Um|Dois|Três)/.test(JSON.stringify(r)), 'sem nome real para o técnico');
  assert.ok(!/cents|R\$|valor|amount/i.test(JSON.stringify(r)), 'sem valores financeiros');
  assert.equal(new Set(r.ranking.map(x => x.alias)).size, 3, 'apelidos únicos');
  const again = (await q(`select public.manager_bonus_ranking('2027-01-01') r`))[0].r; assert.equal(again.ranking[0].alias, alias, 'apelido estável');
  await as(ADMIN);
  const ra = (await q(`select public.manager_bonus_ranking('2027-01-01') r`))[0].r; assert.equal(ra.ranking[0].name, 'Técnico Um'); assert.equal(ra.me, null);
  const sim = (await q(`select public.manager_bonus_ranking('2027-01-01', $1) r`, C2))[0].r; assert.equal(sim.me.points, 100); assert.equal(sim.ranking.find(x => x.me).points, 100); assert.ok(!('name' in sim.ranking[0]), 'simulação não mostra nomes');
  await as(C2);
  const spy = (await q(`select public.manager_bonus_ranking('2027-01-01', $1) r`, C1))[0].r; assert.equal(spy.me.points, 100, 'técnico não simula outro');
  await as(PARENT); await fails(() => q(`select public.manager_bonus_ranking('2027-01-01')`), /Acesso negado/);
  await fails(() => q(`select public.manager_my_bonus('2027-01-01')`), /Acesso negado/); await fails(() => q(`select public.coach_bonus($1, '2027-01-01')`, PARENT), /Acesso negado/);
  await as(C1); const before = (await q(`select public.manager_bonus_ranking('2026-12-01') r`))[0].r; assert.equal(before.applies, false);
  console.log('ok 14 · ranking: pontos, apelidos estáveis e únicos, sem valores e sem nomes');
}
// ── 15. Migração 093: o programa começa em fevereiro de 2027 (o calendário volta em 16/01) ──
{
  await db.exec('reset role');
  // regras salvas pelo Huddle guardam o conjunto inteiro, com o início antigo
  await q(`insert into public.v2_bonus_settings(singleton, settings) values (true, '{"effective_from":"2027-01-01","subs_limit":2}') on conflict (singleton) do update set settings = excluded.settings`);
  await db.exec(readFileSync(new URL('./supabase/migrations/093_bonificacao_comeca_fevereiro.sql', import.meta.url), 'utf8'));
  const st = (await q(`select settings from public.v2_bonus_settings`))[0].settings;
  assert.ok(!('effective_from' in st), 'início antigo sai das regras salvas'); assert.equal(st.subs_limit, 2, 'as outras regras ficam');
  assert.equal((await q(`select private.bonus_settings()->>'effective_from' f`))[0].f, '2027-02-01');
  await q(`update public.stub_today set d = '2027-02-05'`);
  const jan = await bonus(C1, '2027-01-01'); assert.equal(jan.applies, false, 'janeiro de 2027 fica sem bônus');
  const feb = await bonus(C1, '2027-02-01'); assert.equal(feb.applies, true); assert.equal(feb.potential_pct, 20, 'fevereiro já com os três critérios');
  await as(C1);
  assert.equal((await q(`select public.manager_bonus_ranking('2027-01-01') r`))[0].r.applies, false, 'sem liga em janeiro');
  assert.equal((await q(`select public.manager_bonus_ranking('2027-02-01') r`))[0].r.applies, true);
  console.log('ok 15 · programa começa em fevereiro de 2027; janeiro sem bônus nem liga');
}
console.log('bonificação: tudo certo');
