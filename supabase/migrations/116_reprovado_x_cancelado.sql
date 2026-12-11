-- 116 · Reprovado (REJECTED) e Cancelado (CANCELLED) são coisas diferentes (11/12/2026)
--   * Reprovado: o técnico avaliou o atleta e não aprovou. Cancelado: o atleta ou o responsável desistiu do agendamento
--     (registrado à mão no Huddle). Os dois já são gravados com status próprios (REJECTED e CANCELLED).
--   * manager_lead_journey (jornada do Manager App): a data da avaliação passa a considerar REJECTED e ganha 'rejected_at'.
--     Antes, quem foi reprovado ficava sem data de avaliação e distorcia o tempo entre etapas.
--   * manager_team_composition: o interesse por posição ('agendados') continua sem contar quem desistiu e, agora, quem foi
--     reprovado (antes a reprovação era gravada como CANCELLED e já ficava de fora).
-- Só troca as duas funções; nenhuma tabela ou dado muda.
begin;

create or replace function public.manager_lead_journey(p_days integer default 90)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.is_admin() or coalesce(private.v2_can('bookings', 'view'), false)) then
    raise exception 'Administração requerida' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', t.id,
      'name', coalesce(nullif(trim(t.minor_name), ''), t.name),
      'team', t.target_team,
      'status', t.status,
      'phone', coalesce(t.whatsapp_phone, t.phone),
      'created_at', t.created_at,
      'contact_at', (select min(s.first_message_at) from public.v2_chat_sessions s where s.tryout_id = t.id),
      'scheduled_at', t.scheduled_at,
      'evaluated_at', (select min(e.changed_at) from public.tryout_status_events e where e.tryout_id = t.id and e.status in ('IN_EVALUATION','IN_REGISTRATION','REJECTED','TECNOFIT','MISSED','CANCELLED') and e.source = 'trigger'),
      'approved_at', coalesce(t.approved_at, (select min(e.changed_at) from public.tryout_status_events e where e.tryout_id = t.id and e.status = 'IN_REGISTRATION')),
      'tecnofit_at', (select min(e.changed_at) from public.tryout_status_events e where e.tryout_id = t.id and e.status = 'TECNOFIT'),
      'rejected_at', (select min(e.changed_at) from public.tryout_status_events e where e.tryout_id = t.id and e.status = 'REJECTED'),
      'closed_at', (select max(e.changed_at) from public.tryout_status_events e where e.tryout_id = t.id and e.status in ('MISSED','CANCELLED')),
      'archived', t.archived_at is not null
    ) order by t.created_at desc)
    from public.tryouts t
    where t.created_at >= now() - make_interval(days => greatest(1, least(p_days, 365)))
  ), '[]'::jsonb);
end;
$$;

create or replace function public.manager_team_composition() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_season smallint := private.reenroll_season(); v_pos constant text[] := array['Levantador','Oposto','Líbero','Central','Ponteiro'];
begin
  if (select auth.uid()) is null then raise exception 'Acesso restrito.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'season', v_season,
    'rows', coalesce((
      with ts as (
        select t.id from public.teams t
         where t.competitive is true and t.is_active is not false and private.can_manage_open_positions(t.id)),
      re as (
        select r.team_2027_id as team_id, r.position, count(*)::int as n
          from public.reenrollments r
         where r.season = v_season and r.status = 'concluida' and r.position is not null and r.team_2027_id in (select id from ts)
         group by 1, 2),
      nw as (
        select e.team_id, tr.position, count(*)::int as n
          from public.enrollments e join public.tryouts tr on tr.id = e.tryout_id
         where e.status = 'paid' and tr.position is not null and e.team_id in (select id from ts)
           and not exists (select 1 from public.reenrollments r2 where r2.athlete_id = e.athlete_id and r2.season = v_season and r2.status = 'concluida')
         group by 1, 2),
      tt as (
        select t.id as team_id, tr.position, count(*)::int as agendados,
               count(*) filter (where exists (select 1 from public.enrollments e where e.tryout_id = tr.id and e.status = 'paid'))::int as matriculados
          from public.tryouts tr
          join public.teams t on t.id in (select id from ts)
           and (t.id = tr.team_id or (tr.team_id is null and tr.target_team is not null and (t.name = tr.target_team or tr.target_team like t.name || ' - %')))
         where tr.position is not null and upper(coalesce(tr.status, '')) not in ('CANCELLED', 'CANCELED', 'REJECTED')
         group by 1, 2)
      select jsonb_agg(jsonb_build_object(
               'team_id', ts.id, 'position', p.position,
               'rematricula', coalesce(re.n, 0), 'novos', coalesce(nw.n, 0),
               'agendados', coalesce(tt.agendados, 0), 'matriculados', coalesce(tt.matriculados, 0))
             order by ts.id, array_position(v_pos, p.position))
        from ts cross join unnest(v_pos) as p(position)
        left join re on re.team_id = ts.id and re.position = p.position
        left join nw on nw.team_id = ts.id and nw.position = p.position
        left join tt on tt.team_id = ts.id and tt.position = p.position), '[]'::jsonb),
    'pending', coalesce((
      select jsonb_agg(jsonb_build_object('team_id', x.team_id, 'n', x.n))
        from (
          select r.team_2027_id as team_id, count(*)::int as n
            from public.reenrollments r join public.teams t on t.id = r.team_2027_id
           where r.season = v_season and r.status not in ('concluida', 'declinada') and r.position is not null
             and t.competitive is true and private.can_manage_open_positions(t.id)
           group by 1
          union all
          select e.team_id, count(*)::int
            from public.enrollments e join public.teams t on t.id = e.team_id
           where e.status = 'awaiting_payment' and t.competitive is true and private.can_manage_open_positions(t.id)
           group by 1) x), '[]'::jsonb));
end $$;

commit;
