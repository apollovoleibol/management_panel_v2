-- Desfaz a 088 (plano Isento). Atletas marcados como isentos voltam a ser cobrados normalmente.
begin;
drop trigger if exists a_reenroll_exempt on public.reenrollments;
drop trigger if exists billing_subscriptions_exempt on public.billing_subscriptions;
drop trigger if exists billing_packages_exempt on public.billing_packages;
drop function if exists private.reenroll_exempt();
drop function if exists private.exempt_block_charge();
drop function if exists public.billing_athlete_exempt_set(uuid, boolean, text);
drop function if exists private.athlete_exempt(uuid);
alter table public.v2_athlete_payment_settings drop constraint if exists v2_athlete_payment_exempt_check;
alter table public.v2_athlete_payment_settings drop column if exists exempt, drop column if exists exempt_reason,
  drop column if exists exempt_at, drop column if exists exempt_by;
commit;
