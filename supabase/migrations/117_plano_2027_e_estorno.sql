-- 117 · Plano de 2027 gravado a partir da rematrícula e estorno que reabre a matrícula (11/12/2026)
--   1. Quem concluiu a rematrícula 2027 mas ficou com o plano de 2026 no cadastro (Alifer e Maycon, Collins, R$ 98,90 → R$ 104,90)
--      passa ao plano de 2027 da oferta escolhida (rótulo do catálogo da equipe, mesma frequência).
--   2. Dandara Gomes (Armstrong, atleta nova): remove a rematrícula 2027 enviada por engano depois da matrícula pelo chat
--      e grava o plano da matrícula (1x por semana). Os dados do rascunho removido estão no ROLLBACK_117.
--   3. Pagamento estornado (REFUNDED) volta a matrícula do chat para "aguardando pagamento"; hoje ela seguia "paga".
begin;

-- 1. Plano de 2027 da oferta escolhida
update public.v2_athlete_payment_settings s
   set payment_plan = (select l from public.teams t, unnest(t.available_payment_plans) l
                        where t.id = o.team_id
                          and (regexp_match(l, '^\s*(\d)\s*x', 'i'))[1]::int = split_part(o.freq, 'x', 1)::int
                          and replace(replace((regexp_match(l, 'R\$\s*([\d.]+,\d{2})'))[1], '.', ''), ',', '')::int = o.fee_cents limit 1),
       updated_at = now()
  from public.reenrollments r join public.reenroll_offers o on o.key = r.offer_key
 where r.athlete_id = s.athlete_id and r.season = 2027 and r.status = 'concluida'
   and exists (select 1 from public.teams t, unnest(t.available_payment_plans) l
                where t.id = o.team_id
                  and (regexp_match(l, '^\s*(\d)\s*x', 'i'))[1]::int = split_part(o.freq, 'x', 1)::int
                  and replace(replace((regexp_match(l, 'R\$\s*([\d.]+,\d{2})'))[1], '.', ''), ',', '')::int = o.fee_cents)
   and s.payment_plan not like '%' || translate(to_char(o.fee_cents / 100.0, 'FM999,990.00'), ',.', '.,') || '%';

-- 2. Dandara Gomes
delete from public.reenrollments
 where id = '35b840ca-1179-4a45-8fdd-16044bbe49ee' and athlete_id = '3c2c71f3-7f46-4143-8cae-b7addfc59c6a' and status = 'em_andamento';
insert into public.v2_athlete_payment_settings (athlete_id, payment_plan)
select '3c2c71f3-7f46-4143-8cae-b7addfc59c6a', l from public.teams t, unnest(t.available_payment_plans) l
 where t.name = 'Equipe Armstrong' and l like '1x por semana%'
on conflict (athlete_id) do update set payment_plan = excluded.payment_plan, updated_at = now();

-- 3. Estorno reabre a matrícula do chat
create or replace function private.enrollment_mark_paid() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('RECEIVED','CONFIRMED','RECEIVED_IN_CASH') then
    update public.enrollments set status = 'paid', updated_at = now()
      where asaas_payment_id = new.asaas_payment_id and status = 'awaiting_payment';
  elsif new.status in ('REFUNDED','REFUND_REQUESTED','CHARGEBACK_REQUESTED') then
    update public.enrollments set status = 'awaiting_payment', updated_at = now()
      where asaas_payment_id = new.asaas_payment_id and status = 'paid';
  end if;
  return new;
end $$;
update public.enrollments e set status = 'awaiting_payment', updated_at = now()
 where e.status = 'paid' and exists (select 1 from public.billing_payments b where b.asaas_payment_id = e.asaas_payment_id
                                       and b.status in ('REFUNDED','REFUND_REQUESTED','CHARGEBACK_REQUESTED'));

commit;
