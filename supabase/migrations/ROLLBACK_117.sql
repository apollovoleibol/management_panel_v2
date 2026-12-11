-- Desfaz a 117 (parcial). Os dados apagados e os planos antigos não voltam sozinhos:
--   * planos de Alifer e Maycon eram "1x semana - R$ 98,90 (Equipe Collins)"
--   * rematrícula apagada da Dandara: id 35b840ca-1179-4a45-8fdd-16044bbe49ee, em_andamento, sem oferta, só cadastro e endereço enviados (cópia da matrícula pelo chat)
begin;
create or replace function private.enrollment_mark_paid() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('RECEIVED','CONFIRMED','RECEIVED_IN_CASH') then
    update public.enrollments set status = 'paid', updated_at = now()
      where asaas_payment_id = new.asaas_payment_id and status = 'awaiting_payment';
  end if;
  return new;
end $$;
commit;
