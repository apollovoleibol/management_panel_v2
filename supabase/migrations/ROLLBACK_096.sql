-- Reversão da 096 (notificações do Atleta Apollo, convocações gravadas e isenção visível no app).
-- Apaga os avisos já gerados, os aparelhos inscritos no app do atleta e as convocações gravadas pelo Manager App.
begin;

do $$ begin
  perform cron.unschedule('portal-eve') where exists (select 1 from cron.job where jobname = 'portal-eve');
  perform cron.unschedule('portal-billing') where exists (select 1 from cron.job where jobname = 'portal-billing');
end $$;

drop trigger if exists portal_on_competition on public.competitions;
drop trigger if exists portal_on_announcement on public.v2_announcement_recipients;
drop trigger if exists portal_on_payment on public.billing_payments;

delete from public.v2_portal_notices where kind = 'presence';
alter table public.v2_portal_notices drop constraint if exists v2_portal_notices_kind_check;
alter table public.v2_portal_notices add constraint v2_portal_notices_kind_check
  check (kind = any (array['absence', 'event_response', 'image_consent', 'health_update']));
drop function if exists public.my_payment_exemptions();
drop function if exists public.record_callup(uuid, jsonb);
drop function if exists public.competition_availability(uuid);
drop function if exists public.portal_register_push(jsonb, text);
drop function if exists public.portal_notifications_read(uuid[]);
drop table if exists public.v2_competition_callups;
drop table if exists public.v2_portal_push_subscriptions;
drop table if exists public.v2_portal_notifications;

drop function if exists private.portal_eve_tick();
drop function if exists private.portal_billing_tick();
drop function if exists private.portal_team_slots(uuid, date);
drop function if exists private.portal_on_competition();
drop function if exists private.portal_on_callup();
drop function if exists private.portal_on_announcement();
drop function if exists private.portal_on_payment();
drop function if exists private.portal_push_dispatch();
drop function if exists private.portal_notify(uuid, text, text, text, text, text);
drop function if exists private.portal_recipients(uuid);
drop function if exists private.portal_charge_label(public.billing_payments);
drop function if exists private.portal_money(bigint);
drop function if exists private.portal_exempt(uuid);
drop function if exists private.portal_when(timestamptz);
drop function if exists private.portal_first(text);
drop function if exists private.portal_comp_key(uuid, timestamptz, text);
drop function if exists private.portal_business_due(date);
drop function if exists private.portal_easter(integer);

commit;
