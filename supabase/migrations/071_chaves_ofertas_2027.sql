-- 071 · Chaves das ofertas de rematrícula 2027 com nome explícito: {equipe}-{N}x-2027
--
-- Todas as linhas de public.reenroll_offers são do ciclo 2027 (season = 2027); nada de 2026 é tocado
-- (teams, teams.training_schedule e team_season_schedules não mudam).
--   * key        : escolinha-b -> escolinha-b-1x-2027, armstrong (3x) -> armstrong-3x-2027 etc. (equipe + frequência + ano)
--   * slot_group : ganha o sufixo -2027 (armstrong -> armstrong-2027), para o grupo de vagas não colidir entre ciclos
--   * reenrollments.offer_key acompanha a chave nova; a FK passa a ter ON UPDATE CASCADE.
-- Nenhuma função do banco cita as chaves por nome (conferido em 03/12/2026): reenroll_* leem reenroll_offers.key / slot_group.
-- O arquivo js/contrato-2027.js (TURMAS_2027) precisa ser publicado junto, pois o Anexo I casa com o banco pela chave.
-- Reaplicar não faz nada (só renomeia o que ainda tem a chave antiga).
begin;

create temporary table _oferta_chave_2027 (antiga text primary key, nova text not null) on commit drop;
insert into _oferta_chave_2027 values
  ('escolinha-b',          'escolinha-b-1x-2027'),
  ('escolinha-c-1x',       'escolinha-c-1x-2027'),
  ('escolinha-c',          'escolinha-c-2x-2027'),
  ('escolinha-d',          'escolinha-d-2x-2027'),
  ('pre-equipe',           'pre-equipe-1x-2027'),
  ('pre-equipe-b',         'pre-equipe-b-2x-2027'),
  ('sub-17-18-m',          'sub-17-18-m-2x-2027'),
  ('sub-16-17-f',          'sub-16-17-f-3x-2027'),
  ('sub-15-16-f',          'sub-15-16-f-2x-2027'),
  ('sub-15-16-m',          'sub-15-16-m-2x-2027'),
  ('adulto-misto-sex',     'adulto-misto-1x-2027'),
  ('adulto-misto-seg-qua', 'adulto-misto-2x-2027'),
  ('johnson',              'johnson-1x-2027'),
  ('aldrin',               'aldrin-1x-2027'),
  ('borman',               'borman-1x-2027'),
  ('collins',              'collins-1x-2027'),
  ('hopper',               'hopper-1x-2027'),
  ('armstrong-1x',         'armstrong-1x-2027'),
  ('armstrong-2x',         'armstrong-2x-2027'),
  ('armstrong',            'armstrong-3x-2027');

-- A FK de reenrollments -> reenroll_offers é refeita com ON UPDATE CASCADE (mesmo nome); a chave muda uma vez, nas duas tabelas
do $$
declare v_name text;
begin
  select c.conname into v_name from pg_constraint c
   where c.contype = 'f' and c.conrelid = 'public.reenrollments'::regclass and c.confrelid = 'public.reenroll_offers'::regclass;
  if v_name is null then raise exception '071: FK reenrollments.offer_key -> reenroll_offers não encontrada'; end if;
  execute format('alter table public.reenrollments drop constraint %I', v_name);
  execute format('alter table public.reenrollments add constraint %I foreign key (offer_key) references public.reenroll_offers(key) on update cascade', v_name);
end $$;

update public.reenroll_offers o set key = m.nova from _oferta_chave_2027 m where o.key = m.antiga and o.season = 2027;
update public.reenroll_offers set slot_group = slot_group || '-2027' where season = 2027 and slot_group is not null and slot_group not like '%-2027';

-- Conferência: toda oferta de 2027 termina em -2027 e nenhuma reenrollment ficou apontando para chave inexistente
do $$
begin
  if exists (select 1 from public.reenroll_offers where season = 2027 and key not like '%-2027') then
    raise exception '071: há ofertas de 2027 sem a chave nova (chave fora da lista?)';
  end if;
  if exists (select 1 from public.reenrollments r where r.offer_key is not null and not exists (select 1 from public.reenroll_offers o where o.key = r.offer_key)) then
    raise exception '071: rematrícula apontando para oferta inexistente';
  end if;
end $$;

commit;
