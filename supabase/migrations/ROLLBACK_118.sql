-- Desfaz a 118 (prêmio de pódio). Os lançamentos de pódio já criados ficam na Folha como extras comuns.
begin;

drop function if exists public.manager_register_podium(uuid, integer);
drop function if exists public.manager_undo_podium(uuid);
drop function if exists public.manager_podiums();
drop function if exists public.manager_my_podiums(date);
drop function if exists private.podium_can_register(uuid);
drop function if exists private.podium_status(uuid);
drop function if exists private.podium_prize_cents(int);
drop index if exists public.v2_coach_items_podium;
alter table public.v2_coach_items drop column if exists podium_id;
drop table if exists public.v2_competition_podiums;

commit;
