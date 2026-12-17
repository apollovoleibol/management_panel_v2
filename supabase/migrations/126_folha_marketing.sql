-- 126 · Folha de pagamento ampliada para o Marketing (fase 2 da proposta docs/2026-12-16-folha-funcionarios.md).
--   * v2_coach_rates.pay_model: 'coach' (técnico, como sempre) ou 'marketing'. As tabelas mantêm o nome
--     para não quebrar o Manager App; "coach_id" passa a ser a pessoa paga;
--   * lançamentos novos: 'piece' (peça aprovada com valor) e 'campaign' (valor combinado da campanha);
--   * peça aprovada com valor entra sozinha na folha de quem a criou, já aprovada (aprovar a peça aprova o valor);
--     cai no mês da aprovação ou, se esse mês já foi pago, no primeiro mês ainda em aberto;
--   * só recebe por peça quem é do Marketing (perfil Marketing ou cadastro 'marketing' na folha);
--   * campanha encerrada com responsável e valor combinado gera um lançamento pendente de revisão na folha,
--     no mês do encerramento (ou no primeiro mês em aberto).
--     Só a administração define responsável e valor da campanha;
--   * pagamento: a bonificação é só dos técnicos; a saída no Financeiro vai como "Folha técnica" ou "Folha marketing";
--   * v2_my_earnings: a pessoa do Marketing vê os próprios lançamentos ("Meus ganhos");
--   * peças aprovadas antes desta migração com valor entram na folha do mês da aprovação.
begin;

-- ─── Modelo de pagamento por pessoa ───
alter table public.v2_coach_rates add column if not exists pay_model text not null default 'coach';
alter table public.v2_coach_rates drop constraint if exists v2_coach_rates_pay_model_check;
alter table public.v2_coach_rates add constraint v2_coach_rates_pay_model_check check (pay_model in ('coach','marketing'));

-- ─── Tipos de lançamento ───
alter table public.v2_coach_items drop constraint if exists v2_coach_items_kind_check;
alter table public.v2_coach_items add constraint v2_coach_items_kind_check check (kind in ('training','competition','extra','piece','campaign'));
alter table public.v2_coach_items add column if not exists piece_id uuid references public.marketing_pieces(id) on delete set null;
alter table public.v2_coach_items add column if not exists campaign_id uuid references public.marketing_campaigns(id) on delete set null;
create unique index if not exists v2_coach_items_piece_uidx on public.v2_coach_items(piece_id) where piece_id is not null;
create unique index if not exists v2_coach_items_campaign_uidx on public.v2_coach_items(campaign_id) where campaign_id is not null;

-- ─── Campanha: responsável e valor combinado ───
alter table public.marketing_campaigns add column if not exists assignee_id uuid references public.profiles(id) on delete set null;
alter table public.marketing_campaigns add column if not exists fee_cents integer;
alter table public.marketing_campaigns drop constraint if exists marketing_campaigns_fee_check;
alter table public.marketing_campaigns add constraint marketing_campaigns_fee_check check (fee_cents is null or fee_cents between 0 and 10000000);

create or replace function private.marketing_campaign_fee_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if private.v2_role() = 'admin' or (select auth.uid()) is null then return new; end if;
  if tg_op = 'INSERT' then
    if new.assignee_id is not null or new.fee_cents is not null then
      raise exception 'Só a administração define o responsável e o valor combinado da campanha.' using errcode = '42501'; end if;
  elsif new.assignee_id is distinct from old.assignee_id or new.fee_cents is distinct from old.fee_cents then
    raise exception 'Só a administração define o responsável e o valor combinado da campanha.' using errcode = '42501';
  end if;
  return new;
end; $$;
drop trigger if exists marketing_campaign_fee_guard on public.marketing_campaigns;
create trigger marketing_campaign_fee_guard before insert or update on public.marketing_campaigns
  for each row execute function private.marketing_campaign_fee_guard();

-- ─── Trava dos lançamentos: peça e campanha precisam de valor ───
create or replace function public.v2_guard_coach_item()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_hourly integer; v_daily integer;
begin
  if tg_op = 'UPDATE' and old.status = 'approved' then
    raise exception 'Lançamento aprovado não pode ser alterado.';
  end if;
  select r.hourly_cents, r.daily_cents into v_hourly, v_daily
    from public.v2_coach_rates r where r.coach_id = new.coach_id for update;
  if exists (select 1 from public.v2_coach_payouts p where p.coach_id = new.coach_id
    and p.month = date_trunc('month', new.item_date)::date) then
    raise exception 'O pagamento desta pessoa neste mês já foi registrado.';
  end if;
  if new.kind in ('piece','campaign') and new.amount_cents is null then
    raise exception 'Lançamento de peça ou campanha precisa ter valor.';
  end if;
  if new.status = 'approved' then
    if v_hourly is null then raise exception 'Cadastre a pessoa em Valores e PIX antes de aprovar.'; end if;
    if new.kind = 'competition' and coalesce(v_daily, 0) <= 0 then
      raise exception 'Defina o valor da diária de competição do técnico antes de aprovar diárias.';
    end if;
    new.amount_cents := case new.kind
      when 'competition' then v_daily
      when 'training' then round(new.hours * v_hourly)::integer
      when 'piece' then new.amount_cents
      when 'campaign' then new.amount_cents
      else coalesce(new.amount_cents, round(new.hours * v_hourly)::integer)
    end;
  end if;
  return new;
end;
$$;

-- Primeiro mês ainda não pago da pessoa, a partir da data dada (mantém o dia quando não precisa mudar de mês)
create or replace function private.v2_pay_open_date(p_person uuid, p_date date) returns date
language plpgsql stable security definer set search_path = '' as $$
declare d date := p_date;
begin
  while exists (select 1 from public.v2_coach_payouts p where p.coach_id = p_person and p.month = date_trunc('month', d)::date) loop
    d := (date_trunc('month', d) + interval '1 month')::date;
  end loop;
  return d;
end; $$;

-- Peça aprovada com valor → lançamento aprovado na folha de quem criou a peça
create or replace function private.v2_piece_payroll(p_piece uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare p record; v_by uuid;
begin
  select * into p from public.marketing_pieces where id = p_piece;
  if not found or p.approval_status <> 'aprovada' or coalesce(p.price_cents, 0) <= 0 or p.in_campaign_fee
     or p.created_by is null or not exists (select 1 from public.profiles pr where pr.id = p.created_by) then
    return;
  end if;
  -- Só quem é do Marketing (perfil ou cadastro na folha) recebe por peça; peça com valor feita pela administração não entra
  if not exists (select 1 from public.v2_staff s where s.user_id = p.created_by and s.role = 'marketing')
     and not exists (select 1 from public.v2_coach_rates r where r.coach_id = p.created_by and r.pay_model = 'marketing') then
    return;
  end if;
  if exists (select 1 from public.v2_coach_items i where i.piece_id = p.id) then return; end if;
  v_by := coalesce(p.decided_by, (select auth.uid()), p.created_by);
  insert into public.v2_coach_rates(coach_id, pay_model) values (p.created_by, 'marketing') on conflict (coach_id) do nothing;
  insert into public.v2_coach_items(coach_id, item_date, kind, description, hours, amount_cents, status, created_by, piece_id)
  values (p.created_by,
          private.v2_pay_open_date(p.created_by, coalesce((p.decided_at at time zone 'America/Sao_Paulo')::date, private.v2_today())),
          'piece', left('Peça: ' || p.title, 200), 0, p.price_cents, 'approved', v_by, p.id);
end; $$;

create or replace function private.marketing_piece_payroll_trg() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.approval_status = 'aprovada' and old.approval_status is distinct from 'aprovada' then
    perform private.v2_piece_payroll(new.id);
  end if;
  return null;
end; $$;
drop trigger if exists marketing_piece_payroll on public.marketing_pieces;
create trigger marketing_piece_payroll after update of approval_status on public.marketing_pieces
  for each row execute function private.marketing_piece_payroll_trg();

-- Campanha encerrada com responsável e valor → lançamento pendente de revisão na folha do responsável
create or replace function private.marketing_campaign_payroll_trg() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_by uuid;
begin
  -- Ao encerrar, ou ao definir responsável/valor numa campanha já encerrada
  if new.status = 'encerrada' and (old.status is distinct from 'encerrada' or new.fee_cents is distinct from old.fee_cents
       or new.assignee_id is distinct from old.assignee_id) and coalesce(new.fee_cents, 0) > 0
     and new.assignee_id is not null and exists (select 1 from public.profiles pr where pr.id = new.assignee_id)
     and not exists (select 1 from public.v2_coach_items i where i.campaign_id = new.id) then
    v_by := coalesce((select auth.uid()), new.created_by, new.assignee_id);
    insert into public.v2_coach_rates(coach_id, pay_model) values (new.assignee_id, 'marketing') on conflict (coach_id) do nothing;
    insert into public.v2_coach_items(coach_id, item_date, kind, description, hours, amount_cents, status, created_by, campaign_id)
    values (new.assignee_id, private.v2_pay_open_date(new.assignee_id, private.v2_today()),
            'campaign', left('Campanha: ' || new.name, 200), 0, new.fee_cents, 'pending', v_by, new.id);
  end if;
  return null;
end; $$;
drop trigger if exists marketing_campaign_payroll on public.marketing_campaigns;
create trigger marketing_campaign_payroll after update of status, fee_cents, assignee_id on public.marketing_campaigns
  for each row execute function private.marketing_campaign_payroll_trg();

-- ─── Pagamento: bonificação só para técnicos; categoria por área ───
create or replace function public.v2_record_coach_payout(p_coach uuid, p_month date, p_expected_cents integer default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_total integer; v_pending integer; v_count integer; v_name text; v_bonus jsonb; v_bonus_cents integer := 0; v_model text;
begin
  if not private.v2_can('payments', 'edit') or not private.v2_can('finance', 'edit') then
    raise exception 'Seu perfil não pode registrar pagamentos (precisa editar Folha de pagamento e Financeiro).' using errcode = '42501';
  end if;
  if p_month is null or extract(day from p_month) <> 1 then
    raise exception 'Mês inválido.';
  end if;
  select r.pay_model into v_model from public.v2_coach_rates r where r.coach_id = p_coach for update;
  if not found then raise exception 'Cadastre a pessoa em Valores e PIX primeiro.'; end if;
  if exists (select 1 from public.v2_coach_payouts p where p.coach_id = p_coach and p.month = p_month) then
    raise exception 'O pagamento desta pessoa neste mês já foi registrado.';
  end if;
  select count(*) filter (where i.status = 'approved'),
         count(*) filter (where i.status = 'pending' or (i.status = 'approved' and i.amount_cents is null)),
         coalesce(sum(i.amount_cents) filter (where i.status = 'approved'), 0)
    into v_count, v_pending, v_total
    from public.v2_coach_items i
    where i.coach_id = p_coach and i.item_date >= p_month and i.item_date < (p_month + interval '1 month')::date;
  if v_pending > 0 then
    raise exception 'Ainda há % lançamento(s) aguardando revisão neste mês.', v_pending;
  end if;
  if v_count = 0 or v_total <= 0 then
    raise exception 'Não há valor aprovado para pagar neste mês.';
  end if;
  -- Bonificação (só técnicos): existe só com o mês encerrado; calculada agora e congelada junto com o pagamento.
  if v_model = 'coach' then
    v_bonus := private.v2_coach_bonus(p_coach, p_month);
    if (v_bonus->>'applies')::boolean and not (v_bonus->>'closed')::boolean then
      raise exception 'A bonificação só é calculada depois do último dia do mês. Registre o pagamento de % a partir de %.',
        to_char(p_month, 'MM/YYYY'), to_char((p_month + interval '1 month')::date, 'DD/MM');
    end if;
    if (v_bonus->>'applies')::boolean then
      v_bonus_cents := coalesce((v_bonus->>'bonus_cents')::int, 0);
      insert into public.v2_coach_bonus_snapshots(coach_id, month, snapshot, base_cents, bonus_cents, created_by)
        values (p_coach, p_month, v_bonus || jsonb_build_object('frozen_at', now()), (v_bonus->>'base_cents')::int, v_bonus_cents, auth.uid());
    end if;
  end if;
  v_total := v_total + v_bonus_cents;
  if p_expected_cents is not null and p_expected_cents <> v_total then
    raise exception 'O valor mudou: a tela mostrava R$ % e agora é R$ %. Atualize a folha e confirme de novo.',
      to_char(p_expected_cents / 100.0, 'FM999G990D00'), to_char(v_total / 100.0, 'FM999G990D00') using errcode = 'P0001';
  end if;
  select p.full_name into v_name from public.profiles p where p.id = p_coach;
  insert into public.v2_coach_payouts(coach_id, month, amount_cents, bonus_cents, paid_by)
    values (p_coach, p_month, v_total, v_bonus_cents, auth.uid());
  insert into public.v2_finance_manual(entry_date, description, category, direction, amount_cents, created_by)
    values (current_date,
      case when v_model = 'marketing' then 'Pagamento marketing ' else 'Pagamento técnico ' end || coalesce(v_name, p_coach::text)
        || ' — ' || to_char(p_month, 'MM/YYYY') || case when v_bonus_cents > 0 then ' (inclui bonificação)' else '' end,
      case when v_model = 'marketing' then 'Folha marketing' else 'Folha técnica' end, 'out', v_total, auth.uid());
  return v_total;
end;
$$;
revoke all on function public.v2_record_coach_payout(uuid, date, integer) from public, anon;
grant execute on function public.v2_record_coach_payout(uuid, date, integer) to authenticated;

-- ─── Quem pode entrar na folha do Marketing (perfil Marketing ativo, ainda sem cadastro na folha) ───
create or replace function public.v2_pay_staff_candidates() returns table(id uuid, full_name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.v2_can('payments', 'view') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  return query select p.id, p.full_name from public.profiles p
    join public.v2_staff s on s.user_id = p.id and s.role = 'marketing' and s.is_active is not false
    where p.is_active is not false and not exists (select 1 from public.v2_coach_rates r where r.coach_id = p.id)
    order by p.full_name;
end; $$;

-- ─── Meus ganhos: só os próprios lançamentos, o pagamento do mês e as peças ainda em aprovação ───
create or replace function public.v2_my_earnings(p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid()); v_start date := date_trunc('month', p_month)::date; v_end date;
begin
  if v_uid is null or p_month is null then raise exception 'Acesso negado' using errcode = '42501'; end if;
  v_end := (v_start + interval '1 month')::date;
  return jsonb_build_object(
    'month', v_start,
    'pix_set', exists (select 1 from public.v2_coach_rates r where r.coach_id = v_uid and coalesce(r.pix_key, '') <> ''),
    'paid', (select jsonb_build_object('amount_cents', p.amount_cents, 'paid_at', p.paid_at) from public.v2_coach_payouts p
             where p.coach_id = v_uid and p.month = v_start),
    'items', coalesce((select jsonb_agg(jsonb_build_object('date', i.item_date, 'kind', i.kind, 'description', i.description,
               'amount_cents', i.amount_cents, 'status', i.status, 'piece_id', i.piece_id, 'campaign_id', i.campaign_id) order by i.item_date, i.created_at)
             from public.v2_coach_items i where i.coach_id = v_uid and i.item_date >= v_start and i.item_date < v_end), '[]'::jsonb),
    'waiting', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title, 'price_cents', m.price_cents, 'submitted_at', m.submitted_at) order by m.submitted_at)
             from public.marketing_pieces m where m.created_by = v_uid and m.approval_status = 'em_aprovacao'
               and coalesce(m.price_cents, 0) > 0 and not m.in_campaign_fee), '[]'::jsonb));
end; $$;

revoke all on function private.marketing_campaign_fee_guard(), private.v2_pay_open_date(uuid, date), private.v2_piece_payroll(uuid),
  private.marketing_piece_payroll_trg(), private.marketing_campaign_payroll_trg() from public, anon;
revoke all on function public.v2_pay_staff_candidates(), public.v2_my_earnings(date) from public, anon;
grant execute on function public.v2_pay_staff_candidates(), public.v2_my_earnings(date) to authenticated;

-- ─── Peças já aprovadas com valor (desde a 125) ───
do $$ declare r record; begin
  for r in select id from public.marketing_pieces where approval_status = 'aprovada' and coalesce(price_cents, 0) > 0 and not in_campaign_fee order by decided_at loop
    perform private.v2_piece_payroll(r.id);
  end loop;
end $$;

commit;
