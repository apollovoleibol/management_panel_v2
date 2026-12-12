-- Desfaz a 119. Os nomes dos adversários continuam gravados em competitions.opponent.
begin;
drop function if exists public.manager_opponent_games(uuid, int);
drop function if exists public.manager_opponent_names();
drop trigger if exists competitions_set_opponent on public.competitions;
drop function if exists private.competitions_set_opponent();
drop function if exists private.opponent_key(text);
drop index if exists public.competitions_opponent_id;
alter table public.competitions drop column if exists opponent_id;
drop table if exists public.competition_opponents;
drop policy if exists competitions_coach_update on public.competitions;
drop policy if exists competitions_coach_insert on public.competitions;
commit;
