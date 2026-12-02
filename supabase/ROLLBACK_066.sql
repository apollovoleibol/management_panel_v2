-- Desfaz a 066 (ofertas da rematrícula 2027). Rode DEPOIS de desfazer a 067 e a 068 (ROLLBACK_067_068.sql).
-- Não apaga rematrículas. A equipe nova (Sub-15/16 Masculino) só é removida se não tiverem atletas, ofertas escolhidas nem treinos.
begin;
update public.reenroll_offers set is_active = true where key = 'escolinha-d';
update public.reenroll_offers set days = 'Terça e sexta', time_label = '16h–17h', day_options = '{ter,sex}' where key = 'pre-equipe-b';
update public.reenroll_offers set days = 'Terça e quinta', time_label = '15h–16h30', freq = '2x por semana', day_options = '{ter,qui}' where key = 'sub-16-17-f';
update public.reenroll_offers set time_label = '10h–12h' where key = 'aldrin';
update public.reenroll_offers set time_label = '12h–14h' where key = 'borman';
update public.reenroll_offers set is_active = false where key in ('sub-15-16-m', 'adulto-misto-seg-qua', 'adulto-misto-sex');
delete from public.reenroll_offers o where o.key in ('sub-15-16-m', 'adulto-misto-seg-qua', 'adulto-misto-sex')
  and not exists (select 1 from public.reenrollments r where r.offer_key = o.key);
delete from public.teams t where t.name = 'Sub-15/16 Masculino'
  and not exists (select 1 from public.athletes a where a.team_id = t.id)
  and not exists (select 1 from public.reenroll_offers o where o.team_id = t.id)
  and not exists (select 1 from public.reenrollments r where r.team_2027_id = t.id);
-- Ordem de exibição original (051/055)
update public.reenroll_offers o set sort = v.sort from (values ('escolinha-b', 1), ('escolinha-c-1x', 2), ('escolinha-c', 3), ('pre-equipe', 4), ('sub-17-18-m', 5),
  ('sub-16-17-f', 6), ('johnson', 7), ('escolinha-d', 8), ('pre-equipe-b', 9), ('sub-15-16-f', 10), ('aldrin', 11), ('borman', 12), ('collins', 13), ('hopper', 14),
  ('armstrong-1x', 15), ('armstrong-2x', 16), ('armstrong', 17)) as v(key, sort) where o.key = v.key;
commit;
