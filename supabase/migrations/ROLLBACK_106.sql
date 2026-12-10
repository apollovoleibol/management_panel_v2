-- Desfaz a 106: apaga as datas por equipe e volta o início do ciclo 2027 para 18/01/2027.
begin;
drop table if exists public.team_cycles;
update public.seasons set trainings_from = '2027-01-18' where year = 2027;
commit;
