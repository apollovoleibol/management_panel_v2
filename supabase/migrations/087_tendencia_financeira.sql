-- 087 · Tendência financeira: foto diária do atraso de mensalidades
--
-- A Central de avisos (sino do Huddle) mostra tendências, e o atraso de mensalidades só faz sentido ao longo do tempo:
-- o banco guarda o retrato de hoje, não o de ontem. Esta migração guarda uma linha por dia (mensalidades e pacotes em produção):
-- quantas cobranças estão vencidas, de quantos atletas, quanto vale e quanto foi recebido no dia.
--
-- 1. public.billing_daily_snapshot: uma linha por dia, fechada (só as funções abaixo leem e gravam).
-- 2. Os 70 dias anteriores são reconstruídos com o que existe hoje (vencimento e data do pagamento) e ficam marcados
--    "estimated": cobrança cancelada ou criada depois pode distorcer o passado; do dia da migração em diante a foto é real.
-- 3. private.billing_snapshot_tick(): foto de hoje (dia de Brasília), todo dia às 09:30 em Brasília (12:30 UTC).
-- 4. public.billing_trend(): devolve as fotos para administração e financeiro.
--
-- Não toca em public.notifications (o gatilho dela dispara push externo).
begin;

create table if not exists public.billing_daily_snapshot (
  day date primary key,
  overdue_count integer not null check (overdue_count >= 0),
  overdue_athletes integer not null check (overdue_athletes >= 0),
  overdue_cents bigint not null check (overdue_cents >= 0),
  received_cents bigint not null default 0 check (received_cents >= 0),
  estimated boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.billing_daily_snapshot enable row level security;
revoke all on public.billing_daily_snapshot from public, anon, authenticated;

-- Vencida = venceu antes do dia e ainda não foi paga. Estimativa do passado: paga depois do dia ainda contava como vencida.
create or replace function private.billing_snapshot_day(p_day date, p_estimated boolean) returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  insert into public.billing_daily_snapshot (day, overdue_count, overdue_athletes, overdue_cents, received_cents, estimated)
  select p_day,
    count(*) filter (where o.is_overdue)::int,
    count(distinct o.athlete_id) filter (where o.is_overdue)::int,
    coalesce(sum(o.value_cents) filter (where o.is_overdue), 0)::bigint,
    coalesce(sum(o.value_cents) filter (where o.is_received), 0)::bigint,
    p_estimated
  from (
    select p.athlete_id, coalesce(p.value_cents, 0) as value_cents,
      p.due_date < p_day and case when p_estimated
          then (p.paid_at is null or p.paid_at >= p_day) and coalesce(p.status, '') not in ('REFUNDED', 'DELETED', 'CANCELLED')
          else p.status in ('PENDING', 'OVERDUE') end as is_overdue,
      p.paid_at = p_day and p.status in ('RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH') as is_received
    from public.billing_payments p
    where p.env = 'production' and p.kind in ('mensalidade', 'pacote') and p.due_date is not null
  ) o
  on conflict (day) do update set overdue_count = excluded.overdue_count, overdue_athletes = excluded.overdue_athletes,
    overdue_cents = excluded.overdue_cents, received_cents = excluded.received_cents, estimated = excluded.estimated, created_at = now()
    -- uma foto real nunca é trocada por estimativa
    where public.billing_daily_snapshot.estimated or not excluded.estimated;
end $$;

create or replace function private.billing_snapshot_tick() returns void
language plpgsql volatile security definer set search_path = '' as $$
begin
  perform private.billing_snapshot_day((now() at time zone 'America/Sao_Paulo')::date, false);
end $$;

-- Reconstrução dos 70 dias anteriores (só onde ainda não há foto) e foto de hoje
do $$
declare v_today date := (now() at time zone 'America/Sao_Paulo')::date; d date;
begin
  for d in select generate_series(v_today - 70, v_today - 1, interval '1 day')::date loop
    if not exists (select 1 from public.billing_daily_snapshot where day = d) then
      perform private.billing_snapshot_day(d, true);
    end if;
  end loop;
  perform private.billing_snapshot_tick();
end $$;

select cron.unschedule(jobid) from cron.job where jobname = 'billing-snapshot';
select cron.schedule('billing-snapshot', '30 12 * * *', $cron$ select private.billing_snapshot_tick(); $cron$);

create or replace function public.billing_trend(p_days integer default 70) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(private.reenroll_staff_role(), '') not in ('admin', 'finance') then
    raise exception 'Somente a administração e o financeiro veem a tendência financeira.' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('day', s.day, 'overdue_count', s.overdue_count, 'overdue_athletes', s.overdue_athletes,
      'overdue_cents', s.overdue_cents, 'received_cents', s.received_cents, 'estimated', s.estimated) order by s.day)
    from public.billing_daily_snapshot s where s.day >= (now() at time zone 'America/Sao_Paulo')::date - least(greatest(coalesce(p_days, 70), 1), 365)), '[]'::jsonb);
end $$;

revoke all on function private.billing_snapshot_day(date, boolean), private.billing_snapshot_tick() from public, anon, authenticated;
revoke all on function public.billing_trend(integer) from public, anon;
grant execute on function public.billing_trend(integer) to authenticated;

commit;
