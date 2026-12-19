-- Desfaz a 132. Só rode antes de publicar a função peneira nova (ela grava category/gender/level).
-- Inscrições feitas por categoria ficam com team_name = categoria para não quebrar a restrição antiga.
update public.peneira_inscricoes set team_name = category where team_name is null;
alter table public.peneira_inscricoes drop constraint if exists peneira_category;
alter table public.peneira_inscricoes drop column if exists level;
alter table public.peneira_inscricoes drop column if exists gender;
alter table public.peneira_inscricoes drop column if exists category;
alter table public.peneira_inscricoes alter column team_name set not null;
