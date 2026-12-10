-- Desfaz a 111: volta a contagem por dia e a visão por equipe da 110; tira a edição de vagas.
begin;
drop trigger if exists reenroll_offers_capacity on public.reenroll_offers;
drop function if exists private.offer_inherit_capacity();
drop function if exists public.billing_team_capacity_save(int, uuid, int);
create or replace function private.team_day_load(p_team uuid, p_season int, p_skip_reenroll uuid default null, p_skip_enroll uuid default null)
returns table(wd smallint, n int) language sql stable security definer set search_path = '' as $$
  with occ as (
    select private.wd_num(d) as wd
      from public.reenrollments r
      join public.reenroll_offers o on o.key = r.offer_key
      left join public.athletes a on a.id = r.athlete_id
      cross join lateral unnest(private.reenroll_days_of(r)) d
     where o.team_id = p_team and o.season = p_season and r.id is distinct from p_skip_reenroll
       and (coalesce(a.is_active, true) or r.status = 'em_andamento') -- matrícula do zero: atleta fica inativo até concluir (095)
       and (r.status = 'concluida'
            or (r.status = 'em_andamento' and r.steps ? 'equipe'
                and case when coalesce(r.is_new, false) then r.updated_at > now() - interval '7 days'
                         else current_date <= coalesce((select s.grace_until from public.seasons s where s.year = p_season), current_date) end))
    union all
    select w::smallint
      from public.enrollments e
      join public.athletes a on a.id = e.athlete_id
      cross join lateral jsonb_array_elements_text(case when jsonb_typeof(e.form -> 'weekdays') = 'array' then e.form -> 'weekdays' else '[]'::jsonb end) w
     where e.team_id = p_team and e.id is distinct from p_skip_enroll
       and extract(year from coalesce(a.joined_at, e.start_date))::int = p_season
       and (e.status = 'paid' or (e.status = 'awaiting_payment' and e.created_at > now() - interval '3 days'))
  )
  select wd, count(*)::int from occ where wd is not null group by wd $$;

create or replace function public.billing_team_day_load(p_season int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.v2_can('billing','view') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  return coalesce((select jsonb_object_agg(t.team_id::text, jsonb_build_object('capacity', private.team_capacity(t.team_id, p_season), 'free', private.team_day_free(t.team_id, p_season)))
    from (select distinct team_id from public.reenroll_offers where season = p_season) t), '{}'::jsonb);
end $$;

drop function if exists private.team_seats(uuid, int, uuid, uuid);
commit;
