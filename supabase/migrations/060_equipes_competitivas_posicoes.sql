-- 060 · Equipes competitivas e agendamento por posição aberta
--
-- NÃO APLICADA EM PRODUÇÃO. Regra (01/12/2026): no chatbot v2, equipes competitivas (adulto competitivo e categorias de base)
-- só recebem agendamento de teste para uma POSIÇÃO ABERTA pelo técnico responsável; a pessoa é avaliada só para essa posição.
-- Equipes não competitivas (escolinhas, adulto recreativo) continuam como hoje.
--   * `teams.competitive`: classificação feita por administradores no quadro de turmas do Huddle.
--   * `team_open_positions`: uma linha = posição aberta (levantador, oposto, líbero, central ou ponteiro). O técnico abre e fecha no
--     Manager App; a equipe com permissão em Equipes também pode, no Huddle. Fechar só impede novos agendamentos (os marcados ficam).
--   * `tryouts.position`: a posição para a qual a pessoa foi agendada.
--   * O banco recusa o agendamento sem posição aberta, mesmo que o chatbot (ou qualquer cliente anônimo) tente.
begin;

alter table public.teams add column if not exists competitive boolean not null default false;
comment on column public.teams.competitive is 'Equipe competitiva (adulto competitivo ou categoria de base): agendamento só por posição aberta.';

-- Só administradores classificam. Chamadas sem usuário (migrações, funções de servidor) passam.
create or replace function private.team_competitive_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then return new; end if;
  if (tg_op = 'INSERT' and new.competitive) or (tg_op = 'UPDATE' and new.competitive is distinct from old.competitive) then
    if private.v2_role() is distinct from 'admin' then
      raise exception 'Somente administradores classificam equipes como competitivas.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists team_competitive_guard on public.teams;
create trigger team_competitive_guard before insert or update of competitive on public.teams
  for each row execute function private.team_competitive_guard();

create table if not exists public.team_open_positions (
  team_id uuid not null references public.teams(id) on delete cascade,
  position text not null check (position in ('Levantador','Oposto','Líbero','Central','Ponteiro')),
  opened_by uuid default auth.uid(),
  opened_at timestamptz not null default now(),
  primary key (team_id, position)
);
alter table public.team_open_positions enable row level security;
revoke all on public.team_open_positions from anon, authenticated;
-- O chatbot (anônimo) precisa saber quais posições estão abertas para oferecer; não há dado pessoal aqui.
grant select on public.team_open_positions to anon, authenticated;
grant insert, delete on public.team_open_positions to authenticated;

drop policy if exists open_positions_read on public.team_open_positions;
create policy open_positions_read on public.team_open_positions for select to anon, authenticated using (true);

-- Quem abre/fecha: técnico da própria equipe (Manager App) ou perfil com edição em Equipes (Huddle).
create or replace function private.can_manage_open_positions(p_team uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.team_coaches tc where tc.team_id = p_team and tc.coach_id = (select auth.uid()))
      or coalesce(private.v2_can('teams', 'edit'), false) $$;
revoke all on function private.can_manage_open_positions(uuid) from public, anon;
grant execute on function private.can_manage_open_positions(uuid) to authenticated;

drop policy if exists open_positions_insert on public.team_open_positions;
create policy open_positions_insert on public.team_open_positions for insert to authenticated
  with check (private.can_manage_open_positions(team_id) and opened_by is not distinct from (select auth.uid()));
drop policy if exists open_positions_delete on public.team_open_positions;
create policy open_positions_delete on public.team_open_positions for delete to authenticated
  using (private.can_manage_open_positions(team_id));

alter table public.tryouts add column if not exists position text;
alter table public.tryouts drop constraint if exists tryouts_position_check;
alter table public.tryouts add constraint tryouts_position_check
  check (position is null or position in ('Levantador','Oposto','Líbero','Central','Ponteiro'));
comment on column public.tryouts.position is 'Posição aberta para a qual a pessoa foi agendada (equipes competitivas).';

-- Agendamento em equipe competitiva exige posição aberta. A equipe do Huddle com edição em Agendamentos pode registrar
-- manualmente (atendimento); qualquer outro cliente, inclusive o chatbot, não.
create or replace function private.tryout_position_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_team uuid := new.team_id; v_competitive boolean;
begin
  if upper(coalesce(new.status, '')) in ('CANCELLED', 'CANCELED') then return new; end if;
  if tg_op = 'UPDATE' and new.team_id is not distinct from old.team_id and new.position is not distinct from old.position
     and new.target_team is not distinct from old.target_team then return new; end if;
  -- Agendamento sem team_id ainda aponta a equipe pelo nome (como o Huddle faz): não é um jeito de escapar da regra.
  if v_team is null and new.target_team is not null then
    select t.id into v_team from public.teams t where t.name = new.target_team or new.target_team like t.name || ' - %' order by length(t.name) desc limit 1;
  end if;
  if v_team is null then return new; end if;
  select t.competitive into v_competitive from public.teams t where t.id = v_team;
  if not coalesce(v_competitive, false) then return new; end if;
  if (select auth.uid()) is not null and coalesce(private.v2_can('bookings', 'edit'), false) then return new; end if;
  if new.position is null then
    raise exception 'Esta equipe é competitiva: o agendamento exige uma posição aberta pelo técnico.' using errcode = '23514';
  end if;
  if not exists (select 1 from public.team_open_positions p where p.team_id = v_team and p.position = new.position) then
    raise exception 'A posição % não está aberta nesta equipe no momento.', new.position using errcode = '23514';
  end if;
  return new;
end $$;
drop trigger if exists tryout_position_guard on public.tryouts;
create trigger tryout_position_guard before insert or update of team_id, position, target_team on public.tryouts
  for each row execute function private.tryout_position_guard();

-- A matrícula v2 só aceita agendamento "aprovado" (IN_REGISTRATION ou APPROVED). Cliente anônimo (chave pública) nunca define
-- esses status nem o de matrícula concluída: quem aprova é a equipe. Função sem SECURITY DEFINER para enxergar o papel real da chamada.
create or replace function private.tryout_status_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user = 'anon' and upper(coalesce(new.status, '')) in ('IN_REGISTRATION', 'APPROVED', 'ENROLLED', 'TECNOFIT')
     and (tg_op = 'INSERT' or new.status is distinct from old.status) then
    raise exception 'Este status só pode ser definido pela equipe.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists tryout_status_guard on public.tryouts;
create trigger tryout_status_guard before insert or update of status on public.tryouts
  for each row execute function private.tryout_status_guard();

commit;
