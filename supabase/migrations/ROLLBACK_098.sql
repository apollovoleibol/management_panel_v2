-- Desfaz a 098: volta a aceitar só técnico e administrativo. Falha se ainda houver atleta bolsista (troque o motivo antes).
begin;
alter table public.v2_athlete_payment_settings drop constraint if exists v2_athlete_payment_exempt_check;
alter table public.v2_athlete_payment_settings add constraint v2_athlete_payment_exempt_check
  check ((exempt and exempt_reason in ('tecnico', 'administrativo')) or (not exempt and exempt_reason is null));
-- A função volta ao texto da 088 (reaplique o trecho de billing_athlete_exempt_set de 088_plano_isento.sql).
commit;
