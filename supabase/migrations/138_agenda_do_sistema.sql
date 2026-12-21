-- 138 · Agenda do sistema (Huddle): o que os sistemas fizeram e vão fazer, dia a dia, só leitura.
-- private.ops_agenda_core(p_from, p_to): fatos por dia (contagens e listas curtas) + robôs agendados e configurações.
--   NÃO chama os *_tick (eles gravam avisos): copia só a seleção que cada robô usa para decidir quem avisar.
--   "Aviso criado" (created_at) e "chegou ao celular" (pushed_at) vêm separados.
-- public.ops_agenda(p_from, p_to): mesma trava da Saúde do sistema (administração e financeiro).
-- Datas e horas no fuso de São Paulo. Até 45 dias por consulta.
create or replace function private.ops_agenda_core(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_tz constant text := 'America/Sao_Paulo';
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_to date := least(p_to, p_from + 44);
  v_days jsonb; v_cron jsonb; v_settings jsonb; v_reenroll jsonb; v_portal jsonb; v_http jsonb;
begin
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Período inválido.'; end if;

  with app as materialized ( -- quem tem o Atleta Apollo (conta de atleta ou de responsável ligada)
    select a.id as athlete_id from public.athletes a where a.is_active and exists (select 1 from private.portal_recipients(a.id))),
  d as (select g::date as day from generate_series(p_from, v_to, interval '1 day') g),
  tr as (select * from public.v2_service_trainings(p_from - 1, v_to + 1)),
  pay as (select p.*, (p.paid_at_ts at time zone v_tz)::date as paid_day,
                 exists (select 1 from app x where x.athlete_id = p.athlete_id) as app,
                 coalesce((select s.method = 'CREDIT_CARD' or s.automatic_mode = 'PIX_AUTOMATIC' from public.billing_subscriptions s where s.id = p.subscription_id), false) as auto
            from public.billing_payments p where p.env = 'production' and p.athlete_id is not null and p.status not in ('DELETED', 'REFUNDED'))
  select coalesce(jsonb_agg(jsonb_build_object(
    'day', d.day,
    -- Treinos do dia (equipes, sessões, horário do fim do último) e quem receberia o "treino amanhã" na véspera
    'trainings', (select jsonb_build_object('teams', count(distinct t.team_id), 'sessions', count(*), 'last_end', max(t.end_time)::text,
                    'athletes', (select count(*) from public.athletes a where a.is_active and a.team_id in (select t2.team_id from tr t2 where t2.training_date = d.day)),
                    'athletes_app', (select count(*) from public.athletes a join app x on x.athlete_id = a.id where a.team_id in (select t2.team_id from tr t2 where t2.training_date = d.day)),
                    'list', coalesce((select jsonb_agg(jsonb_build_object('team', z.team_name, 'start', z.start_time::text, 'end', z.end_time::text) order by z.start_time, z.team_name)
                                      from (select distinct t3.team_name, t3.start_time, t3.end_time from tr t3 where t3.training_date = d.day) z), '[]'))
                  from tr t where t.training_date = d.day),
    'competitions', (select count(*) from public.competitions c where (c.scheduled_at at time zone v_tz)::date = d.day
                       and coalesce(c.status, '') not in ('cancelled', 'canceled')),
    -- Cobranças que vencem no dia
    'due', (select jsonb_build_object('total', count(*), 'paid', count(*) filter (where p.status in ('RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH')),
                     'open', count(*) filter (where p.status in ('PENDING', 'OVERDUE')), 'app', count(*) filter (where p.app and p.status in ('PENDING', 'OVERDUE')),
                     'auto', count(*) filter (where p.auto), 'cents', coalesce(sum(p.value_cents), 0),
                     'list', coalesce((select jsonb_agg(jsonb_build_object('name', a.full_name, 'team', tm.name, 'status', q.status, 'app', q.app) order by a.full_name)
                                       from (select * from pay q0 where q0.due_date = d.day limit 40) q join public.athletes a on a.id = q.athlete_id left join public.teams tm on tm.id = a.team_id), '[]'))
              from pay p where p.due_date = d.day),
    -- O que o aviso de cobrança das 9h (portal_billing_tick) olha nesse dia: vence em 1 a 3 dias, ou atrasada
    'due_soon', (select jsonb_build_object('total', count(*), 'app', count(*) filter (where p.app and not p.auto))
                   from pay p where p.status in ('PENDING', 'OVERDUE') and p.due_date between d.day + 1 and d.day + 3),
    'late', (select jsonb_build_object('total', count(*), 'app', count(*) filter (where p.app and not p.auto))
               from pay p where p.status in ('PENDING', 'OVERDUE') and p.due_date < d.day and p.due_date >= d.day - 60),
    'paid', (select count(*) from pay p where p.paid_day = d.day),
    'subs_created', (select count(*) from public.billing_subscriptions s where s.env = 'production' and (s.created_at at time zone v_tz)::date = d.day),
    'reenroll_billed', (select jsonb_build_object('ok', count(*) filter (where r.billing_status = 'criada'),
                                                  'other', count(*) filter (where r.billing_status is distinct from 'criada'))
                          from public.reenrollments r where (r.billing_at at time zone v_tz)::date = d.day),
    -- Agendamentos (aula experimental, teste, seletiva) marcados para o dia e os que chegaram no dia
    'tryouts', (select jsonb_build_object('total', count(*),
                   'list', coalesce(jsonb_agg(jsonb_build_object('name', coalesce(nullif(btrim(t.minor_name), ''), t.name), 'team', coalesce(tm.name, t.target_team),
                                     'time', to_char(t.scheduled_at at time zone v_tz, 'HH24:MI'), 'status', t.status) order by t.scheduled_at) filter (where t.id is not null), '[]'))
                from public.tryouts t left join public.teams tm on tm.id = t.team_id
               where t.archived_at is null and (t.scheduled_at at time zone v_tz)::date = d.day and upper(coalesce(t.status, '')) not in ('CANCELLED', 'CANCELED')),
    'tryouts_new', (select count(*) from public.tryouts t where (t.created_at at time zone v_tz)::date = d.day),
    -- Avisos de verdade: criados e entregues ao celular
    'staff_push', (select coalesce(jsonb_object_agg(type, jsonb_build_object('created', n, 'pushed', p)), '{}') from (
                     select nf.type, count(*) n, count(nf.pushed_at) p from public.notifications nf where (nf.sent_at at time zone v_tz)::date = d.day group by 1) x),
    'portal_push', (select coalesce(jsonb_object_agg(kind, jsonb_build_object('created', n, 'pushed', p)), '{}') from (
                      select pn.kind, count(*) n, count(pn.pushed_at) p from public.v2_portal_notifications pn where (pn.created_at at time zone v_tz)::date = d.day group by 1) x),
    'whatsapp', (select coalesce(jsonb_object_agg(status, n), '{}') from (
                   select w.status, count(*) n from public.whatsapp_outbox w where (w.created_at at time zone v_tz)::date = d.day group by 1) x),
    'announcements', (select count(*) from public.v2_announcements an where (an.created_at at time zone v_tz)::date = d.day)
  ) order by d.day), '[]') into v_days from d;

  select coalesce(jsonb_agg(jsonb_build_object('name', j.jobname, 'schedule', j.schedule, 'active', j.active,
      'last_start', r.start_time, 'last_status', r.status,
      'failures_24h', (select count(*) from cron.job_run_details f where f.jobid = j.jobid and f.status = 'failed' and f.start_time > now() - interval '24 hours'))
      order by j.jobname), '[]')
    into v_cron from cron.job j
    left join lateral (select x.start_time, x.status from cron.job_run_details x where x.jobid = j.jobid order by x.start_time desc limit 1) r on true;

  -- Chamadas dos robôs às funções (o "succeeded" do agendador não vê a resposta): só as últimas horas ficam guardadas
  select jsonb_build_object('total', count(*), 'failed', count(*) filter (where h.status_code is null or h.status_code >= 400), 'timeout', count(*) filter (where h.timed_out), 'since', min(h.created))
    into v_http from net._http_response h where h.created > now() - interval '6 hours';

  select jsonb_build_object(
      'auto_reenroll_billing', coalesce((select (b.settings->>'auto_reenroll_billing')::boolean from public.billing_settings b limit 1), false),
      'due_day', (select (b.settings->>'due_day')::int from public.billing_settings b limit 1),
      'whatsapp_mode', (select w.mode from public.whatsapp_settings w limit 1),
      'whatsapp_campaigns', (select coalesce(jsonb_agg(jsonb_build_object('kind', c.kind, 'enabled', c.enabled, 'day', c.day, 'hour', c.hour)), '[]') from public.whatsapp_campaigns c),
      'season', (select jsonb_build_object('year', s.year, 'trainings_from', s.trainings_from, 'grace_until', s.grace_until)
                   from public.seasons s order by s.year desc limit 1))
    into v_settings;

  select jsonb_build_object('athletes', count(*), 'with_app', count(*) filter (where exists (select 1 from private.portal_recipients(a.id))))
    into v_portal from public.athletes a where a.is_active;

  select jsonb_build_object('season', s.year, 'active', count(a.id),
      'done', count(a.id) filter (where r.status = 'concluida'),
      'declined', count(a.id) filter (where r.status = 'declinada'),
      'pending', count(a.id) filter (where r.status is null or r.status not in ('concluida', 'declinada')),
      -- "manual": a mensalidade é lançada à mão em Mensalidades; o robô não gera
      'done_unbilled', count(a.id) filter (where r.status = 'concluida' and r.billing_subscription_id is null and r.billing_status is distinct from 'manual'),
      'done_manual', count(a.id) filter (where r.status = 'concluida' and r.billing_status = 'manual'))
    into v_reenroll
    from (select max(year) as year from public.seasons) s
    cross join public.athletes a
    left join public.reenrollments r on r.athlete_id = a.id and r.season = s.year
   where a.is_active and coalesce(r.is_new, false) is false
   group by s.year;

  return jsonb_build_object('generated_at', now(), 'today', v_today, 'from', p_from, 'to', v_to,
    'days', v_days, 'cron', v_cron, 'http', v_http, 'settings', v_settings, 'portal', v_portal, 'reenroll', v_reenroll);
end $$;

create or replace function public.ops_agenda(p_from date, p_to date)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
begin
  if coalesce(private.reenroll_staff_role(), '') not in ('admin', 'finance') then
    raise exception 'Somente a administração e o financeiro veem a agenda do sistema.' using errcode = '42501';
  end if;
  return private.ops_agenda_core(p_from, p_to);
end $$;

revoke all on function private.ops_agenda_core(date, date) from public, anon, authenticated;
revoke all on function public.ops_agenda(date, date) from public, anon;
grant execute on function public.ops_agenda(date, date) to authenticated;
