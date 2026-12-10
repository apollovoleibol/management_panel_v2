-- 106 · Início e término do ciclo de treinos de cada equipe (10/12/2026)
--
-- Até aqui só havia o período de treinos do ciclo inteiro (seasons.trainings_from/until, migração 067), igual para todas as equipes.
-- Técnicos e administradores marcavam o recesso como "sem novos testes" (team_unavailable_dates), que só tira a data do
-- agendamento e não diz que não haverá treino. Agora cada equipe tem o seu primeiro e o seu último treino em cada ciclo:
--   * public.team_cycles(team_id, season, starts_on, ends_on): vazio = vale a data geral do ciclo (seasons).
--   * Tudo o que fica entre o último treino de um ciclo e o primeiro do ciclo seguinte é recesso: não conta para a mensalidade
--     (função enroll) e não é oferecido para agendamento (chatbot, Apps Script).
--   * O ciclo 2027 começa em 16/01/2027 (sábado), não em 18/01 (decisão de 10/12/2026).
-- Não altera team_unavailable_dates, a grade (team_season_schedules / teams.training_schedule) nem a folha dos técnicos.
begin;

create table if not exists public.team_cycles (
  team_id uuid not null references public.teams(id) on delete cascade,
  season smallint not null references public.seasons(year),
  starts_on date,
  ends_on date,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (team_id, season),
  constraint team_cycles_start_year check (starts_on is null or extract(year from starts_on)::smallint = season),
  constraint team_cycles_end_year check (ends_on is null or extract(year from ends_on)::smallint = season),
  constraint team_cycles_order check (starts_on is null or ends_on is null or starts_on <= ends_on)
);
comment on table public.team_cycles is 'Primeiro (starts_on) e último (ends_on) treino de cada equipe em cada ciclo. Vazio = data geral do ciclo (seasons.trainings_from/until). Entre o último treino de um ciclo e o primeiro do seguinte é recesso: sem mensalidade e sem agendamento.';

alter table public.team_cycles enable row level security;
revoke all on public.team_cycles from anon, authenticated;
grant select on public.team_cycles to anon, authenticated;            -- o chatbot (anon) lê para não oferecer data no recesso
grant insert, update, delete on public.team_cycles to authenticated;
drop policy if exists team_cycles_read on public.team_cycles;
create policy team_cycles_read on public.team_cycles for select to anon, authenticated using (true);
drop policy if exists team_cycles_write on public.team_cycles;
create policy team_cycles_write on public.team_cycles for all to authenticated
  using (public.is_admin() or (private.v2_role() = 'coordination' and private.v2_can('teams', 'edit')))
  with check (public.is_admin() or (private.v2_role() = 'coordination' and private.v2_can('teams', 'edit')));

drop trigger if exists team_cycles_touch on public.team_cycles;
create trigger team_cycles_touch before insert or update on public.team_cycles
  for each row execute function private.team_season_touch();

-- O ciclo 2027 começa no sábado, 16/01/2027
update public.seasons set trainings_from = '2027-01-16' where year = 2027;

commit;
