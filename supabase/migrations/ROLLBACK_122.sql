begin;
drop function if exists public.admin_last_seen();
drop function if exists public.touch_last_seen(text);
drop table if exists public.v2_last_seen;
commit;
