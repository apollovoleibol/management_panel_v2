-- Desfaz a 087 (tendência financeira): a tendência some do sino, o resto do Huddle não muda.
begin;
select cron.unschedule(jobid) from cron.job where jobname = 'billing-snapshot';
drop function if exists public.billing_trend(integer);
drop function if exists private.billing_snapshot_tick();
drop function if exists private.billing_snapshot_day(date, boolean);
drop table if exists public.billing_daily_snapshot;
commit;
