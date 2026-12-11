-- Desfaz a 115: remove a leitura da jornada e o registro da página da matrícula
begin;
drop function if exists public.manager_booking_journey(uuid[]);
drop function if exists public.enroll_progress_save(uuid, text, int, int);
drop table if exists public.enroll_progress;
commit;
