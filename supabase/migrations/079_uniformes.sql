-- 079 · Pedido de uniformes
--
-- A administração abre um período de encomenda no Huddle (página Uniformes): peças (treino ou jogo, foto, tamanhos, preço,
-- tabela de medidas), data de encerramento, equipes que podem comprar, fornecedor, prazo de produção e onde retirar.
-- O atleta ou responsável compra pela Área do Atleta e paga por Pix ou cartão numa cobrança avulsa do Asaas (função uniform-order,
-- externalReference "uniforme:<pedido>"). O aviso do Asaas (billing-webhook) marca o pedido como pago. Depois a
-- administração acompanha: pago → em produção → pronto para retirada → entregue.
--
-- Acesso:
--   * equipe: só quem tem a página Mensalidades (private.v2_can('billing', ...), migração 047: administração e financeiro).
--     O técnico não vê preços nem pedidos (migração 061). A página Uniformes do Huddle deriva dessa permissão.
--   * atleta ou responsável: só pelas funções public.uniform_portal() (leitura, filtrada por private.v2_portal_link) e uniform-order (escrita).
--   * criação do pedido e baixa do pagamento: só a chave de serviço (funções do servidor).
-- Nada de preço fixo no código: peças, tamanhos e preços são cadastrados a cada período.
begin;

-- Hoje em Brasília (encerramento e vencimento)
create or replace function private.uniform_today() returns date language sql stable set search_path = '' as $$
  select (now() at time zone 'America/Sao_Paulo')::date $$;

-- ─── Períodos de encomenda ───
create table if not exists public.uniform_periods (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(btrim(title)) between 3 and 80),
  status text not null default 'rascunho' check (status in ('rascunho', 'aberto', 'encerrado')),
  closes_on date not null,
  team_ids uuid[] not null default '{}',             -- vazio = todos os atletas ativos
  supplier text check (supplier is null or length(supplier) <= 120),
  production_days integer check (production_days is null or production_days between 1 and 365),
  pickup_note text check (pickup_note is null or length(pickup_note) <= 300),
  opened_at timestamptz,
  closed_at timestamptz,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ─── Peças do período ───
create table if not exists public.uniform_items (
  id uuid primary key default gen_random_uuid(),
  period_id uuid not null references public.uniform_periods(id) on delete cascade,
  kind text not null check (kind in ('treino', 'jogo')),
  name text not null check (length(btrim(name)) between 2 and 80),
  description text check (description is null or length(description) <= 300),
  photo_path text check (photo_path is null or photo_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,80}$'),
  sizes text[] not null check (cardinality(sizes) between 1 and 20),
  price_cents integer not null check (price_cents between 100 and 200000),
  -- Tabela de medidas: {"columns": ["Tamanho", "Largura (cm)", ...], "rows": [["P", "48", ...], ...]}
  size_chart jsonb check (size_chart is null or (jsonb_typeof(size_chart) = 'object' and jsonb_typeof(size_chart->'rows') = 'array')),
  position integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists uniform_items_period on public.uniform_items (period_id, position);

-- ─── Pedidos ───
create table if not exists public.uniform_orders (
  id uuid primary key default gen_random_uuid(),
  period_id uuid not null references public.uniform_periods(id) on delete restrict,
  athlete_id uuid not null references public.athletes(id) on delete restrict,
  status text not null default 'pedido' check (status in ('pedido', 'pago', 'em_producao', 'pronto', 'entregue', 'cancelado')),
  method text not null check (method in ('PIX', 'CREDIT_CARD')),
  total_cents integer not null check (total_cents between 500 and 2000000),
  env text check (env is null or env in ('sandbox', 'production')),
  asaas_payment_id text unique,
  invoice_url text,
  due_date date,
  created_by uuid,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  paid_cents integer,
  production_at timestamptz,
  ready_at timestamptz,
  delivered_at timestamptz,
  canceled_at timestamptz,
  cancel_reason text,
  updated_at timestamptz not null default now()
);
create index if not exists uniform_orders_period on public.uniform_orders (period_id, status);
create index if not exists uniform_orders_athlete on public.uniform_orders (athlete_id);
-- Um pedido aguardando pagamento por atleta e período: pagar ou cancelar antes de fazer outro
create unique index if not exists uniform_one_unpaid on public.uniform_orders (period_id, athlete_id) where status = 'pedido';

create table if not exists public.uniform_order_items (
  order_id uuid not null references public.uniform_orders(id) on delete cascade,
  item_id uuid not null references public.uniform_items(id) on delete restrict,
  size text not null,
  quantity integer not null check (quantity between 1 and 10),
  unit_cents integer not null check (unit_cents > 0),
  name text not null,
  kind text not null,
  primary key (order_id, item_id, size)
);

-- updated_at e datas de abertura/encerramento; abrir exige peça ativa e encerramento a partir de hoje
create or replace function private.uniform_touch() returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if tg_table_name <> 'uniform_periods' then return new; end if;
  if new.status is distinct from old.status then
    if new.status = 'aberto' then
      if new.closes_on < private.uniform_today() then
        raise exception 'A data de encerramento já passou. Escolha uma data a partir de hoje.' using errcode = '22023';
      end if;
      if not exists (select 1 from public.uniform_items i where i.period_id = new.id and i.active) then
        raise exception 'Cadastre pelo menos uma peça antes de abrir as encomendas.' using errcode = '22023';
      end if;
      new.opened_at := coalesce(new.opened_at, now());
      new.closed_at := null;
    elsif new.status = 'encerrado' then
      new.closed_at := now();
    end if;
  end if;
  return new;
end $$;
drop trigger if exists uniform_periods_touch on public.uniform_periods;
create trigger uniform_periods_touch before update on public.uniform_periods for each row execute function private.uniform_touch();
drop trigger if exists uniform_items_touch on public.uniform_items;
create trigger uniform_items_touch before update on public.uniform_items for each row execute function private.uniform_touch();
drop trigger if exists uniform_orders_touch on public.uniform_orders;
create trigger uniform_orders_touch before update on public.uniform_orders for each row execute function private.uniform_touch();

-- Período aberto de fato: status "aberto" e encerramento ainda não passou (Brasília)
create or replace function private.uniform_period_open(p_period public.uniform_periods) returns boolean language sql stable set search_path = '' as $$
  select p_period.status = 'aberto' and p_period.closes_on >= private.uniform_today() $$;

-- ─── RLS ───
alter table public.uniform_periods enable row level security;
alter table public.uniform_items enable row level security;
alter table public.uniform_orders enable row level security;
alter table public.uniform_order_items enable row level security;
revoke all on public.uniform_periods, public.uniform_items, public.uniform_orders, public.uniform_order_items from public, anon, authenticated;
grant select, insert, update, delete on public.uniform_periods, public.uniform_items to authenticated;
grant select on public.uniform_orders, public.uniform_order_items to authenticated;

drop policy if exists uniform_periods_read on public.uniform_periods;
create policy uniform_periods_read on public.uniform_periods for select to authenticated using (private.v2_can('billing', 'view'));
drop policy if exists uniform_periods_write on public.uniform_periods;
create policy uniform_periods_write on public.uniform_periods for all to authenticated
  using (private.v2_can('billing', 'edit')) with check (private.v2_can('billing', 'edit'));
drop policy if exists uniform_items_read on public.uniform_items;
create policy uniform_items_read on public.uniform_items for select to authenticated using (private.v2_can('billing', 'view'));
drop policy if exists uniform_items_write on public.uniform_items;
create policy uniform_items_write on public.uniform_items for all to authenticated
  using (private.v2_can('billing', 'edit')) with check (private.v2_can('billing', 'edit'));
-- Pedidos: leitura da equipe de Mensalidades; escrita só pelas funções abaixo e pela chave de serviço
drop policy if exists uniform_orders_read on public.uniform_orders;
create policy uniform_orders_read on public.uniform_orders for select to authenticated using (private.v2_can('billing', 'view'));
drop policy if exists uniform_order_items_read on public.uniform_order_items;
create policy uniform_order_items_read on public.uniform_order_items for select to authenticated using (private.v2_can('billing', 'view'));

-- ─── Fotos das peças: públicas para aparecer na Área do Atleta; só a equipe de Mensalidades envia ───
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('uniformes', 'uniformes', true, 5242880, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists uniformes_files_read on storage.objects;
create policy uniformes_files_read on storage.objects for select to authenticated
  using (bucket_id = 'uniformes' and private.v2_can('billing', 'view'));
drop policy if exists uniformes_files_write on storage.objects;
create policy uniformes_files_write on storage.objects for insert to authenticated
  with check (bucket_id = 'uniformes' and private.v2_can('billing', 'edit'));
drop policy if exists uniformes_files_update on storage.objects;
create policy uniformes_files_update on storage.objects for update to authenticated
  using (bucket_id = 'uniformes' and private.v2_can('billing', 'edit')) with check (bucket_id = 'uniformes');
drop policy if exists uniformes_files_delete on storage.objects;
create policy uniformes_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'uniformes' and private.v2_can('billing', 'edit'));

-- ─── Área do Atleta: o que pode comprar e os próprios pedidos ───
-- Só atletas ativos ligados à conta (private.v2_portal_link). Fornecedor não aparece na Área do Atleta.
create or replace function public.uniform_portal() returns jsonb language sql stable security definer set search_path = '' as $$
  with mine as (
    select a.id, a.team_id from public.athletes a where a.is_active is true and private.v2_portal_link(a.id)
  ), open_periods as (
    select p.* from public.uniform_periods p where private.uniform_period_open(p)
  )
  select jsonb_build_object(
    'today', private.uniform_today(),
    'periods', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'title', p.title, 'closes_on', p.closes_on, 'production_days', p.production_days, 'pickup_note', p.pickup_note,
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
        'production_days', p.production_days, 'pickup_note', p.pickup_note,
        'items', (select coalesce(jsonb_agg(jsonb_build_object('name', l.name, 'kind', l.kind, 'size', l.size, 'quantity', l.quantity, 'unit_cents', l.unit_cents)
            order by l.name, l.size), '[]'::jsonb) from public.uniform_order_items l where l.order_id = o.id)
      ) order by o.created_at desc)
      from public.uniform_orders o join public.uniform_periods p on p.id = o.period_id
      where o.athlete_id in (select id from mine) and o.status <> 'cancelado'), '[]'::jsonb)
  ) $$;
revoke all on function public.uniform_portal() from public, anon;
grant execute on function public.uniform_portal() to authenticated;

-- ─── Servidor: cria o pedido com o preço do banco (nunca do navegador) ───
-- p_items: [{"itemId": uuid, "size": "M", "quantity": 1}, ...]. Erros com código 22023 são mostrados ao atleta ou responsável.
create or replace function public.uniform_order_prepare(p_athlete uuid, p_period uuid, p_items jsonb, p_method text, p_user uuid, p_env text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_period public.uniform_periods; v_team uuid; v_active boolean; v_order uuid; v_total bigint := 0; v_line jsonb; v_item public.uniform_items;
  v_qty integer; v_size text; v_today date := private.uniform_today(); v_seen text[] := '{}';
begin
  if p_method is null or p_method not in ('PIX', 'CREDIT_CARD') then raise exception 'Escolha Pix ou cartão.' using errcode = '22023'; end if;
  if p_env is null or p_env not in ('sandbox', 'production') then raise exception 'Ambiente inválido.' using errcode = '22023'; end if;
  select a.team_id, a.is_active into v_team, v_active from public.athletes a where a.id = p_athlete;
  if v_active is not true then raise exception 'Atleta não encontrado ou inativo.' using errcode = '22023'; end if;
  select * into v_period from public.uniform_periods p where p.id = p_period for share;
  if v_period.id is null or not private.uniform_period_open(v_period) then
    raise exception 'As encomendas deste período estão fechadas.' using errcode = '22023';
  end if;
  if cardinality(v_period.team_ids) > 0 and not (v_team = any (v_period.team_ids)) then
    raise exception 'Esta encomenda não está aberta para a equipe deste atleta.' using errcode = '22023';
  end if;
  if exists (select 1 from public.uniform_orders o where o.period_id = p_period and o.athlete_id = p_athlete and o.status = 'pedido') then
    raise exception 'Já existe um pedido aguardando pagamento. Pague ou cancele esse pedido antes de fazer outro.' using errcode = '22023';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 20 then
    raise exception 'Escolha pelo menos uma peça.' using errcode = '22023';
  end if;
  insert into public.uniform_orders (period_id, athlete_id, method, total_cents, env, created_by, due_date)
    values (p_period, p_athlete, p_method, 500, p_env, p_user, least(v_today + 3, v_period.closes_on)) returning id into v_order;
  for v_line in select value from jsonb_array_elements(p_items) loop
    select * into v_item from public.uniform_items i
      where i.id = case when coalesce(v_line->>'itemId', '') ~ '^[0-9a-fA-F-]{36}$' then (v_line->>'itemId')::uuid end
        and i.period_id = p_period and i.active;
    if v_item.id is null then raise exception 'Uma das peças não está mais disponível. Atualize a página.' using errcode = '22023'; end if;
    v_size := v_line->>'size';
    if v_size is null or not (v_size = any (v_item.sizes)) then raise exception 'Escolha um tamanho de %.', v_item.name using errcode = '22023'; end if;
    v_qty := case when coalesce(v_line->>'quantity', '1') ~ '^\d{1,2}$' then coalesce(v_line->>'quantity', '1')::integer end;
    if v_qty is null or v_qty not between 1 and 10 then raise exception 'Quantidade inválida para %.', v_item.name using errcode = '22023'; end if;
    if (v_item.id::text || '|' || v_size) = any (v_seen) then raise exception 'A mesma peça e tamanho aparecem duas vezes.' using errcode = '22023'; end if;
    v_seen := v_seen || (v_item.id::text || '|' || v_size);
    insert into public.uniform_order_items (order_id, item_id, size, quantity, unit_cents, name, kind)
      values (v_order, v_item.id, v_size, v_qty, v_item.price_cents, v_item.name, v_item.kind);
    v_total := v_total + v_qty::bigint * v_item.price_cents;
  end loop;
  if v_total < 500 then raise exception 'O valor mínimo de um pedido é R$ 5,00.' using errcode = '22023'; end if;
  if v_total > 2000000 then raise exception 'Pedido acima do limite. Fale com a administração.' using errcode = '22023'; end if;
  update public.uniform_orders set total_cents = v_total where id = v_order;
  return jsonb_build_object('orderId', v_order, 'totalCents', v_total, 'title', v_period.title,
    'dueDate', least(v_today + 3, v_period.closes_on), 'productionDays', v_period.production_days);
end $$;
revoke all on function public.uniform_order_prepare(uuid, uuid, jsonb, text, uuid, text) from public, anon, authenticated;
grant execute on function public.uniform_order_prepare(uuid, uuid, jsonb, text, uuid, text) to service_role;

-- ─── Servidor (aviso do Asaas): pagamento confirmado, removido ou estornado. Idempotente. ───
create or replace function public.uniform_order_sync(p_payment text, p_status text, p_value_cents integer)
returns text language plpgsql security definer set search_path = '' as $$
declare v_order public.uniform_orders;
begin
  select * into v_order from public.uniform_orders o where o.asaas_payment_id = p_payment for update;
  if v_order.id is null then return 'unknown'; end if;
  if p_status in ('RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH') then
    if v_order.status in ('pedido', 'cancelado') then
      -- Pago depois de cancelado (raro: a cobrança é removida no Asaas ao cancelar): o dinheiro entrou, o pedido volta a valer
      update public.uniform_orders set status = 'pago', paid_at = coalesce(paid_at, now()), paid_cents = p_value_cents,
        canceled_at = null, cancel_reason = case when v_order.status = 'cancelado' then 'Pago depois de cancelado: conferir' end
        where id = v_order.id;
      return 'paid';
    end if;
    return 'already';
  end if;
  if p_status in ('DELETED', 'REFUNDED') then
    if v_order.status = 'pedido' or (p_status = 'REFUNDED' and v_order.status <> 'cancelado') then
      update public.uniform_orders set status = 'cancelado', canceled_at = now(),
        cancel_reason = case when p_status = 'REFUNDED' then 'Pagamento estornado no Asaas' else 'Cobrança removida no Asaas' end
        where id = v_order.id;
      return 'canceled';
    end if;
  end if;
  return 'ignored';
end $$;
revoke all on function public.uniform_order_sync(text, text, integer) from public, anon, authenticated;
grant execute on function public.uniform_order_sync(text, text, integer) to service_role;

-- ─── Equipe: acompanhamento (pago → em produção → pronto para retirada → entregue) ───
-- Só pedidos pagos andam. Voltar um passo é permitido (clique errado). Devolve quantos pedidos mudaram.
create or replace function public.uniform_order_set_status(p_orders uuid[], p_status text) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  if not private.v2_can('billing', 'edit') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  if p_status is null or p_status not in ('pago', 'em_producao', 'pronto', 'entregue') then
    raise exception 'Situação inválida.' using errcode = '22023';
  end if;
  update public.uniform_orders o set status = p_status,
    production_at = case when p_status = 'em_producao' then coalesce(o.production_at, now()) else o.production_at end,
    ready_at = case when p_status = 'pronto' then coalesce(o.ready_at, now()) else o.ready_at end,
    delivered_at = case when p_status = 'entregue' then now() when p_status <> 'entregue' then null else o.delivered_at end
  where o.id = any (coalesce(p_orders, '{}')) and o.status in ('pago', 'em_producao', 'pronto', 'entregue') and o.status <> p_status;
  get diagnostics v_count = row_count;
  return v_count;
end $$;
revoke all on function public.uniform_order_set_status(uuid[], text) from public, anon;
grant execute on function public.uniform_order_set_status(uuid[], text) to authenticated;

-- Pedidos do período com nome do atleta e equipe (sem CPF nem telefone)
create or replace function public.uniform_panel(p_period uuid) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.v2_can('billing', 'view') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', o.id, 'athlete_id', o.athlete_id, 'athlete_name', a.full_name, 'team_name', t.name, 'status', o.status, 'method', o.method,
      'total_cents', o.total_cents, 'paid_cents', o.paid_cents, 'created_at', o.created_at, 'paid_at', o.paid_at, 'production_at', o.production_at,
      'ready_at', o.ready_at, 'delivered_at', o.delivered_at, 'canceled_at', o.canceled_at, 'cancel_reason', o.cancel_reason, 'invoice_url', o.invoice_url,
      'items', (select coalesce(jsonb_agg(jsonb_build_object('item_id', l.item_id, 'name', l.name, 'kind', l.kind, 'size', l.size, 'quantity', l.quantity, 'unit_cents', l.unit_cents)
          order by l.name, l.size), '[]'::jsonb) from public.uniform_order_items l where l.order_id = o.id)
    ) order by a.full_name, o.created_at)
    from public.uniform_orders o join public.athletes a on a.id = o.athlete_id left join public.teams t on t.id = a.team_id
    where o.period_id = p_period), '[]'::jsonb);
end $$;
revoke all on function public.uniform_panel(uuid) from public, anon;
grant execute on function public.uniform_panel(uuid) to authenticated;

-- Grade de tamanhos para o fornecedor: só pedidos pagos (ou adiante), por peça e tamanho, na ordem cadastrada dos tamanhos
create or replace function public.uniform_size_grid(p_period uuid)
returns table (item_id uuid, item_name text, kind text, size text, quantity bigint) language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.v2_can('billing', 'view') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  return query
    select i.id, i.name, i.kind, l.size, sum(l.quantity)::bigint
      from public.uniform_order_items l
      join public.uniform_orders o on o.id = l.order_id
      join public.uniform_items i on i.id = l.item_id
     where o.period_id = p_period and o.status in ('pago', 'em_producao', 'pronto', 'entregue')
     group by i.id, i.name, i.kind, i.position, i.sizes, l.size
     order by i.position, i.name, coalesce(array_position(i.sizes, l.size), 999), l.size;
end $$;
revoke all on function public.uniform_size_grid(uuid) from public, anon;
grant execute on function public.uniform_size_grid(uuid) to authenticated;

-- ─── Registro de auditoria: pedido criado e cancelado (mantém TODAS as ações da 073) ───
do $$ declare v_name text; begin
  if to_regclass('public.billing_audit_log') is null then return; end if;
  select conname into v_name from pg_constraint where conrelid = 'public.billing_audit_log'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%action%';
  if v_name is not null then execute format('alter table public.billing_audit_log drop constraint %I', v_name); end if;
  alter table public.billing_audit_log add constraint billing_audit_log_action_check check (action in
    ('create','cancel','sync','create_blocked','withdraw_refused','package_purchase','package_activate','package_exit_request','package_exit_approve',
     'package_exit_reject','package_blocked','enroll','enroll_subscription_failed','enroll_subscription_deferred',
     'pix','charge','charge_cancel','settings','plans','shortfall','reenroll_billing','uniform_order','uniform_cancel'));
end $$;

commit;
