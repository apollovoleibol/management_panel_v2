-- Desfaz a migração 064 (ciclos anuais). Nenhum dado de outras tabelas é tocado.
begin;
drop function if exists public.season_info(smallint);
drop function if exists private.current_season_year();
drop table if exists public.seasons;
commit;
