-- Desfaz a 097 (Liga da Equipe). Nada de pontos é gravado: só funções e a configuração de início.
begin;
drop function if exists public.team_league(uuid, date);
drop function if exists public.my_league(uuid);
drop function if exists private.league_medals(uuid);
drop function if exists private.league_table(uuid[], date, date, boolean);
drop function if exists private.league_roster(uuid);
drop function if exists private.league_ledger(uuid[], date, date, boolean);
drop function if exists private.league_trainings(uuid[], date, date);
drop function if exists private.league_name(text);
drop function if exists private.league_today();
drop function if exists private.league_start();
drop table if exists public.v2_league_settings;
commit;
