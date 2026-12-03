-- Antes da 070 (SOMENTE LEITURA): confere se cada nome da planilha de inadimplentes bate com UM atleta ativo.
-- Esperado: nenhuma linha com situação diferente de 'ok'. Quem aparecer como 'sem correspondência' ou 'duplicado' precisa ter o cadastro
-- corrigido (ou ser ligado na lista debt_alias da migração) ANTES de aplicar: um inadimplente sem vínculo não seria bloqueado.
-- (A lista de nomes abaixo é a mesma semeada pela 070.)
create function pg_temp.nn(p text) returns text language sql immutable as $$
  select btrim(regexp_replace(lower(translate(coalesce(p, ''), 'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñ', 'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNn')), '\s+', ' ', 'g')) $$;
with lista(nome) as (values
  ('Angelo Thomazi'), ('Anna Beatriz Crestani Wognski'), ('Camila Ramos Pampuch'), ('Christine Mafuz de Souza'),
  ('David Ruan Canani Dantas de Paula'), ('Gabriel dos Santos e Silva'), ('Gabriel Toledo da Silva'), ('Giovanna Gabrielli Alberguini'),
  ('Gustavo Henrique dos Santos de Melo Miranda'), ('Gustavo Rocco Cordeiro'), ('Iago Brandon Maciel da Silva'), ('João Francisco'),
  ('Julia Gabrielle da Silva'), ('Leandro Freitas Pires'), ('Luana Corbani Pracz'), ('Luis Felipe Magno Moreira'),
  ('Maria Vitória Pires da Silva'), ('Mariah Hecke Martins'), ('Matheus Almeida da Luz'), ('Maycon Alexandre Lagos de Oliveira'),
  ('Nathalia Calegalim Rocha'), ('Nicolas Assman'), ('Rafael Arcanjo'), ('Samuel da Silva de Oliveira Junior'), ('Sophia da Silva Sene'))
select l.nome,
  case (select count(*) from public.athletes a where a.is_active is true and pg_temp.nn(a.full_name) = pg_temp.nn(l.nome))
    when 1 then 'ok' when 0 then 'sem correspondência' else 'duplicado' end as situacao,
  (select string_agg(a.full_name, ' | ') from public.athletes a
    where a.is_active is true and split_part(pg_temp.nn(a.full_name), ' ', 1) = split_part(pg_temp.nn(l.nome), ' ', 1)
      and pg_temp.nn(a.full_name) <> pg_temp.nn(l.nome)) as parecidos_pelo_primeiro_nome
from lista l order by 2 desc, 1;
