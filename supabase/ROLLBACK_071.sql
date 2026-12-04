-- ROLLBACK 071 · volta as chaves das ofertas de 2027 para as antigas (e tira o sufixo -2027 do slot_group)
-- reenrollments.offer_key acompanha pelo ON UPDATE CASCADE criado na 071. Publique o js/contrato-2027.js antigo junto.
begin;

create temporary table _oferta_chave_2027 (antiga text primary key, nova text not null) on commit drop;
insert into _oferta_chave_2027 values
  ('escolinha-b', 'escolinha-b-1x-2027'), ('escolinha-c-1x', 'escolinha-c-1x-2027'), ('escolinha-c', 'escolinha-c-2x-2027'),
  ('escolinha-d', 'escolinha-d-2x-2027'), ('pre-equipe', 'pre-equipe-1x-2027'), ('pre-equipe-b', 'pre-equipe-b-2x-2027'),
  ('sub-17-18-m', 'sub-17-18-m-2x-2027'), ('sub-16-17-f', 'sub-16-17-f-3x-2027'), ('sub-15-16-f', 'sub-15-16-f-2x-2027'),
  ('sub-15-16-m', 'sub-15-16-m-2x-2027'), ('adulto-misto-sex', 'adulto-misto-1x-2027'), ('adulto-misto-seg-qua', 'adulto-misto-2x-2027'),
  ('johnson', 'johnson-1x-2027'), ('aldrin', 'aldrin-1x-2027'), ('borman', 'borman-1x-2027'), ('collins', 'collins-1x-2027'),
  ('hopper', 'hopper-1x-2027'), ('armstrong-1x', 'armstrong-1x-2027'), ('armstrong-2x', 'armstrong-2x-2027'), ('armstrong', 'armstrong-3x-2027');

update public.reenroll_offers o set key = m.antiga from _oferta_chave_2027 m where o.key = m.nova and o.season = 2027;
update public.reenroll_offers set slot_group = regexp_replace(slot_group, '-2027$', '') where season = 2027 and slot_group like '%-2027';

commit;
