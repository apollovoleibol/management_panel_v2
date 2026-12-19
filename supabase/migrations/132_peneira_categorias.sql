-- 132: peneira por categoria (19/12/2026). O atleta não escolhe mais a equipe:
--   adulto = gênero + nível (Bronze, Prata, Ouro); base = Sub-N automático pelo ano de nascimento.
-- A inscrição guarda o nome da categoria (ex.: "Adulto Feminino Prata", "Sub-16 Masculino"), o gênero e o nível.
-- Inscrições antigas (com equipe) continuam válidas: a categoria delas vira o nome da equipe.
alter table public.peneira_inscricoes alter column team_name drop not null;
alter table public.peneira_inscricoes add column if not exists category text check (category is null or length(category) between 3 and 60);
alter table public.peneira_inscricoes add column if not exists gender text check (gender is null or gender in ('F', 'M'));
alter table public.peneira_inscricoes add column if not exists level text check (level is null or level in ('bronze', 'prata', 'ouro'));
update public.peneira_inscricoes set category = team_name where category is null and team_name is not null;
alter table public.peneira_inscricoes drop constraint if exists peneira_category;
alter table public.peneira_inscricoes add constraint peneira_category check (category is not null);

grant select (category, gender, level) on public.peneira_inscricoes to authenticated;
