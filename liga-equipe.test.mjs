// Liga da Equipe (097): pontos calculados na leitura, top 5 + própria posição, técnico só vê totais.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = f => readFileSync(f, 'utf8');
const sql = read('supabase/migrations/097_liga_da_equipe.sql');
const league = read('js/portal-league.js');
const live = read('js/athlete-live.js');
const fn = name => sql.slice(sql.indexOf(`function ${name}`), sql.indexOf('end $$;', sql.indexOf(`function ${name}`)));

test('097: começa em 01/02/2027, tudo calculado na leitura (sem pontos gravados nem cron)', () => {
  assert.match(sql, /effective_from date not null default date '2027-02-01'/);
  assert.doesNotMatch(sql, /cron\.schedule/);
  assert.doesNotMatch(sql, /create table if not exists public\.v2_league_(points|awards|months)/);
});

test('097: regras de pontos combinadas', () => {
  const led = fn('private.league_ledger');
  assert.match(led, /r\.mins \/ 10\.0 \* v_mult/, '1 ponto a cada 10 min');
  assert.match(led, /when v_streak >= 10 then 1\.5 when v_streak >= 6 then 1\.25 when v_streak >= 3 then 1\.1/);
  assert.match(led, /least\(2\.0,/, 'teto ×2');
  assert.match(led, /then -5 else -3/);
  assert.match(led, /group by k\.athlete_id, private\.portal_comp_key/, 'convocação conta uma vez por evento');
  assert.match(led, /r\.answered <= r\.first_at - interval '48 hours'/);
  assert.match(led, /least\(p_to, v_today - 1\)/, 'mês e semana só fechados');
  assert.match(fn('private.league_table'), /greatest\(0,/, 'total do mês nunca negativo');
});

test('097: atleta vê só o top 5 e a própria linha; técnico só posição e total', () => {
  const mine = fn('public.my_league');
  assert.match(mine, /private\.v2_portal_link\(p_athlete\)/);
  assert.match(mine, /limit 5/);
  assert.match(mine, /private\.league_ledger\(array\[p_athlete\]/, 'composição só do próprio atleta');
  const team = fn('public.team_league');
  assert.match(team, /public\.is_admin\(\) or exists \(select 1 from public\.team_coaches/);
  assert.doesNotMatch(team, /league_ledger|parts|voice|recent/, 'nada que revele quem comentou na avaliação');
  assert.equal((team.match(/league_table\([^)]*\), false\)|, false\) t\)/g) || []).length, 2, 'ranking do técnico sem os bônus da Avaliação Mensal');
  assert.match(fn('private.league_ledger'), /v_voice := p_eval and/);
  assert.match(fn('private.league_ledger'), /where p_eval and e\.athlete_id/);
  assert.match(fn('public.my_league'), /case when v_preview then v_today - 60 else greatest\(v_today - 60, v_start\) end/, 'prévia não vaza para a temporada');
  assert.match(sql, /grant execute on function public\.my_league\(uuid\) to authenticated/);
  assert.match(sql, /revoke all on function public\.team_league\(uuid, date\) from public, anon/);
});

test('097: medalhas de scout por partida: saldo +3 (feitos − erros) e 2 aces', () => {
  const med = fn('private.league_medals');
  assert.match(med, /'attack_point', 'block_point', 'serve_point'/);
  assert.match(med, /'attack_blocked', 'serve_error', 'reception_error', 'generic_error'/);
  assert.match(med, /x\.feitos - x\.erros >= 3/);
  assert.match(med, /x\.aces >= 2/);
  assert.doesNotMatch(med, /muralha/i);
});

test('app: Liga na Evolução (padrão) e cartão na Início; recarrega depois de responder', () => {
  assert.match(league, /rpc\('my_league', \{ p_athlete: athlete\.id \}\)/);
  assert.match(league, /Todos veem só os 5 primeiros/);
  assert.match(live, /const view = PORTAL\.evo \|\| 'liga'/);
  assert.match(live, /window\.PortalLeague\.home\(athlete\)/);
  assert.equal((live.match(/window\.PortalLeague\?\.reset\(\)/g) || []).length, 3);
  assert.match(read('app-atleta/index.html'), /portal-league\.js\?v=\d+/);
});
