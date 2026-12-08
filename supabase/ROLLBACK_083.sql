-- Desfaz a 083 (central de avisos). O Huddle volta a guardar o adiamento no navegador.
begin;
drop function if exists public.staff_inbox_state_list(), public.staff_inbox_state_set(text, integer, timestamptz), public.staff_inbox_state_clear(text);
drop function if exists private.inbox_uid();
drop table if exists public.staff_inbox_state;
commit;
