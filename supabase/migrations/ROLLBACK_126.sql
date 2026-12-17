-- Desfaz a 126 (folha do Marketing). Só funciona se nenhum pagamento do Marketing foi registrado
-- (lançamentos de peça/campanha e cadastros 'marketing' são apagados; pagamentos e saídas no Financeiro ficam).
begin;
drop trigger if exists marketing_piece_payroll on public.marketing_pieces;
drop trigger if exists marketing_campaign_payroll on public.marketing_campaigns;
drop trigger if exists marketing_campaign_fee_guard on public.marketing_campaigns;
drop function if exists private.marketing_piece_payroll_trg();
drop function if exists private.marketing_campaign_payroll_trg();
drop function if exists private.marketing_campaign_fee_guard();
drop function if exists private.v2_piece_payroll(uuid);
drop function if exists private.v2_pay_open_date(uuid, date);
drop function if exists public.v2_pay_staff_candidates();
drop function if exists public.v2_my_earnings(date);
delete from public.v2_coach_items where kind in ('piece','campaign');
delete from public.v2_coach_rates r where r.pay_model = 'marketing'
  and not exists (select 1 from public.v2_coach_items i where i.coach_id = r.coach_id)
  and not exists (select 1 from public.v2_coach_payouts p where p.coach_id = r.coach_id);
drop index if exists public.v2_coach_items_piece_uidx;
drop index if exists public.v2_coach_items_campaign_uidx;
alter table public.v2_coach_items drop column if exists piece_id, drop column if exists campaign_id;
alter table public.v2_coach_items drop constraint if exists v2_coach_items_kind_check;
alter table public.v2_coach_items add constraint v2_coach_items_kind_check check (kind in ('training','competition','extra'));
alter table public.v2_coach_rates drop constraint if exists v2_coach_rates_pay_model_check;
alter table public.v2_coach_rates drop column if exists pay_model;
alter table public.marketing_campaigns drop constraint if exists marketing_campaigns_fee_check;
alter table public.marketing_campaigns drop column if exists assignee_id, drop column if exists fee_cents;
-- Versões anteriores da trava (046) e do pagamento (085): a da 126 lê pay_model, que deixa de existir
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
    raise exception 'O pagamento deste técnico neste mês já foi registrado.';
  end if;
  if new.status = 'approved' then
    if v_hourly is null then raise exception 'Defina a hora-aula do técnico antes de aprovar.'; end if;
    if new.kind = 'competition' and coalesce(v_daily, 0) <= 0 then
      raise exception 'Defina o valor da diária de competição do técnico antes de aprovar diárias.';
    end if;
    new.amount_cents := case new.kind
      when 'competition' then v_daily
      when 'training' then round(new.hours * v_hourly)::integer
      else coalesce(new.amount_cents, round(new.hours * v_hourly)::integer)
    end;
  end if;
  return new;
end;
$$;

create or replace function public.v2_record_coach_payout(p_coach uuid, p_month date, p_expected_cents integer default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_total integer; v_pending integer; v_count integer; v_name text; v_bonus jsonb; v_bonus_cents integer := 0;
begin
  if not private.v2_can('payments', 'edit') or not private.v2_can('finance', 'edit') then
    raise exception 'Seu perfil não pode registrar pagamentos (precisa editar Folha dos técnicos e Financeiro).' using errcode = '42501';
  end if;
  if p_month is null or extract(day from p_month) <> 1 then
    raise exception 'Mês inválido.';
  end if;
  perform 1 from public.v2_coach_rates r where r.coach_id = p_coach for update;
  if not found then raise exception 'Defina a hora-aula do técnico primeiro.'; end if;
  if exists (select 1 from public.v2_coach_payouts p where p.coach_id = p_coach and p.month = p_month) then
    raise exception 'O pagamento deste técnico neste mês já foi registrado.';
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
  -- Bonificação: só existe com o mês encerrado; calculada agora e congelada junto com o pagamento.
  -- Pagar antes do fim do mês fecharia o mês sem bônus para sempre, então a partir de 2027 é recusado.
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
  v_total := v_total + v_bonus_cents;
  if p_expected_cents is not null and p_expected_cents <> v_total then
    raise exception 'O valor mudou: a tela mostrava R$ % e agora é R$ %. Atualize a folha e confirme de novo.',
      to_char(p_expected_cents / 100.0, 'FM999G990D00'), to_char(v_total / 100.0, 'FM999G990D00') using errcode = 'P0001';
  end if;
  select p.full_name into v_name from public.profiles p where p.id = p_coach;
  insert into public.v2_coach_payouts(coach_id, month, amount_cents, bonus_cents, paid_by)
    values (p_coach, p_month, v_total, v_bonus_cents, auth.uid());
  insert into public.v2_finance_manual(entry_date, description, category, direction, amount_cents, created_by)
    values (current_date, 'Pagamento técnico ' || coalesce(v_name, p_coach::text) || ' — ' || to_char(p_month, 'MM/YYYY')
      || case when v_bonus_cents > 0 then ' (inclui bonificação)' else '' end, 'Folha técnica', 'out', v_total, auth.uid());
  return v_total;
end;
$$;
revoke all on function public.v2_record_coach_payout(uuid, date, integer) from public, anon;
grant execute on function public.v2_record_coach_payout(uuid, date, integer) to authenticated;
commit;
