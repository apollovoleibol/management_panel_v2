-- 082 · Uniformes: previsão de entrega é uma data
-- A administração informa a data prevista de entrega do período (não mais "dias depois do pagamento").
-- Ela aparece na Área do Atleta no lugar dos dias. A coluna production_days fica no banco, sem uso pelas telas,
-- porque uniform_order_prepare (079) ainda a devolve como productionDays; nenhum período existia quando ela deixou de ser usada.
-- Depende da 079. Pode rodar de novo.

begin;

alter table public.uniform_periods add column if not exists delivery_on date;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'uniform_periods_delivery_after_close') then
    alter table public.uniform_periods add constraint uniform_periods_delivery_after_close
      check (delivery_on is null or delivery_on >= closes_on);
  end if;
end $$;
comment on column public.uniform_periods.delivery_on is 'Data prevista de entrega dos uniformes do período (mostrada na Área do Atleta).';
comment on column public.uniform_periods.production_days is 'Sem uso desde a 082 (substituída por delivery_on).';

-- Área do Atleta: mesma função da 079, com delivery_on no lugar de production_days
create or replace function public.uniform_portal() returns jsonb language sql stable security definer set search_path = '' as $$
  with mine as (
    select a.id, a.team_id from public.athletes a where a.is_active is true and private.v2_portal_link(a.id)
  ), open_periods as (
    select p.* from public.uniform_periods p where private.uniform_period_open(p)
  )
  select jsonb_build_object(
    'today', private.uniform_today(),
    'periods', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'title', p.title, 'closes_on', p.closes_on, 'delivery_on', p.delivery_on, 'pickup_note', p.pickup_note,
        'athlete_ids', (select coalesce(jsonb_agg(m.id), '[]'::jsonb) from mine m where cardinality(p.team_ids) = 0 or m.team_id = any (p.team_ids)),
        'items', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'name', i.name, 'description', i.description,
            'photo_path', i.photo_path, 'sizes', to_jsonb(i.sizes), 'price_cents', i.price_cents, 'size_chart', i.size_chart) order by i.position, i.name), '[]'::jsonb)
          from public.uniform_items i where i.period_id = p.id and i.active)
      ) order by p.closes_on)
      from open_periods p
      where exists (select 1 from mine m where cardinality(p.team_ids) = 0 or m.team_id = any (p.team_ids))), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object(
        'id', o.id, 'period_id', o.period_id, 'period_title', p.title, 'athlete_id', o.athlete_id, 'status', o.status, 'method', o.method,
        'total_cents', o.total_cents, 'asaas_payment_id', o.asaas_payment_id, 'invoice_url', o.invoice_url, 'due_date', o.due_date,
        'created_at', o.created_at, 'paid_at', o.paid_at, 'production_at', o.production_at, 'ready_at', o.ready_at, 'delivered_at', o.delivered_at,
        'delivery_on', p.delivery_on, 'pickup_note', p.pickup_note,
        'items', (select coalesce(jsonb_agg(jsonb_build_object('name', l.name, 'kind', l.kind, 'size', l.size, 'quantity', l.quantity, 'unit_cents', l.unit_cents)
            order by l.name, l.size), '[]'::jsonb) from public.uniform_order_items l where l.order_id = o.id)
      ) order by o.created_at desc)
      from public.uniform_orders o join public.uniform_periods p on p.id = o.period_id
      where o.athlete_id in (select id from mine) and o.status <> 'cancelado'), '[]'::jsonb)
  ) $$;
revoke all on function public.uniform_portal() from public, anon;
grant execute on function public.uniform_portal() to authenticated;

commit;
