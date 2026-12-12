-- Desfaz a 120. Convocações já gravadas no app (v2_competition_callups) continuam.
begin;
drop function if exists public.manager_callup_email_done(uuid, integer);
drop function if exists public.manager_callup_email_prepare(uuid, jsonb);
drop function if exists public.manager_callup_discard(uuid);
drop function if exists public.manager_callup_send_app(uuid, jsonb);
drop function if exists public.manager_callup_save(uuid, jsonb);
drop function if exists public.manager_callup_get(uuid);
drop function if exists private.callup_clean(uuid, jsonb);
drop function if exists private.callup_can(uuid);
-- record_callup volta à versão da 096 (sem a trava do e-mail)
create or replace function public.record_callup(p_competition uuid, p_athletes jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare c record; v_ids uuid[]; n integer;
begin
  select * into c from public.competitions where id = p_competition;
  if c.id is null then raise exception 'Competição não encontrada'; end if;
  if not (public.is_admin() or exists (select 1 from public.team_coaches where team_id = c.team_id and coach_id = (select auth.uid()))) then
    raise exception 'Sem permissão para convocar nesta equipe';
  end if;
  select coalesce(array_agg((e->>'id')::uuid), '{}') into v_ids from jsonb_array_elements(coalesce(p_athletes, '[]'::jsonb)) e;
  delete from public.v2_competition_callups where competition_id = p_competition and not (athlete_id = any(v_ids));
  insert into public.v2_competition_callups (competition_id, athlete_id, position, called_by)
  select p_competition, a.id, nullif(left(e->>'position', 40), ''), (select auth.uid())
    from jsonb_array_elements(coalesce(p_athletes, '[]'::jsonb)) e join public.athletes a on a.id = (e->>'id')::uuid and a.team_id = c.team_id
  on conflict (competition_id, athlete_id) do update set position = excluded.position;
  get diagnostics n = row_count;
  return n;
end $$;
drop table if exists public.v2_callup_lists;
commit;
