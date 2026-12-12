-- 121 · O e-mail de convocação passa a levar o gênero da equipe (teams.gender: F, M ou Misto)
--       para a mensagem concordar (convocada/convocado, Prezada/Prezado).
begin;

create or replace function public.manager_callup_email_prepare(p_competition uuid, p_selection jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare c record; l record; v_sel jsonb; v_day date; v_first timestamptz;
begin
  select c0.*, t.name as team_name, t.gender as team_gender into c from public.competitions c0 join public.teams t on t.id = c0.team_id where c0.id = p_competition;
  if c.id is null then raise exception 'Competição não encontrada'; end if;
  if not private.callup_can(c.team_id) then raise exception 'Sem permissão para esta equipe' using errcode = '42501'; end if;
  select * into l from public.v2_callup_lists where competition_id = p_competition for update;
  if l.emailed_at is not null then raise exception 'Esta convocação já foi enviada por e-mail' using errcode = 'P0001'; end if;
  v_sel := private.callup_clean(c.team_id, coalesce(p_selection, l.selection));
  if jsonb_array_length(v_sel) = 0 then raise exception 'Selecione pelo menos um atleta' using errcode = 'P0001'; end if;
  insert into public.v2_callup_lists (competition_id, team_id, selection, locked, updated_by)
    values (p_competition, c.team_id, v_sel, true, (select auth.uid()))
  on conflict (competition_id) do update set selection = excluded.selection, locked = true, updated_by = excluded.updated_by, updated_at = now();
  v_day := (c.scheduled_at at time zone 'America/Sao_Paulo')::date;
  select min(x.scheduled_at) into v_first from public.competitions x
   where x.team_id = c.team_id and btrim(lower(x.name)) = btrim(lower(c.name)) and x.status <> 'cancelled'
     and (x.scheduled_at at time zone 'America/Sao_Paulo')::date = v_day;
  return jsonb_build_object(
    'coach', (select jsonb_build_object('name', pr.full_name, 'phone', nullif(btrim(pr.phone), ''), 'email', pr.email)
                from public.profiles pr where pr.id = (select auth.uid())),
    'event', jsonb_build_object('name', c.name, 'team', c.team_name, 'team_gender', c.team_gender, 'type', c.competition_type, 'scheduled_at', c.scheduled_at,
       'first_game_at', v_first, 'venue_name', c.venue_name, 'venue_address', c.venue_address),
    'games', coalesce((select jsonb_agg(jsonb_build_object('opponent', x.opponent, 'scheduled_at', x.scheduled_at, 'round', x.round) order by x.scheduled_at)
        from public.competitions x
       where x.team_id = c.team_id and btrim(lower(x.name)) = btrim(lower(c.name)) and x.status <> 'cancelled'
         and (x.scheduled_at at time zone 'America/Sao_Paulo')::date = v_day), '[]'::jsonb),
    'recipients', coalesce((select jsonb_agg(jsonb_build_object('athlete_id', a.id, 'name', a.full_name, 'position', s.pos,
          'emails', (select coalesce(jsonb_agg(distinct lower(btrim(m))), '[]'::jsonb) from unnest(array[a.email, a.parent_email]) m
                      where m is not null and btrim(m) ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')) order by a.full_name)
        from (select (e->>'id')::uuid id, e->>'position' pos from jsonb_array_elements(v_sel) e) s join public.athletes a on a.id = s.id), '[]'::jsonb));
end $$;

commit;
