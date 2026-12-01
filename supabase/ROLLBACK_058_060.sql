-- DESFAZER as migrações 060, 059 e 058 (nessa ordem). NÃO RODAR sem decidir: apaga as tabelas novas e o que estiver nelas.
-- Antes de qualquer coisa, tire um backup (Supabase → Database → Backups).
begin;

-- 060
drop trigger if exists tryout_status_guard on public.tryouts;
drop trigger if exists tryout_position_guard on public.tryouts;
drop function if exists private.tryout_status_guard();
drop function if exists private.tryout_position_guard();
alter table public.tryouts drop constraint if exists tryouts_position_check;
alter table public.tryouts drop column if exists position;
drop table if exists public.team_open_positions;
drop function if exists private.can_manage_open_positions(uuid);
drop trigger if exists team_competitive_guard on public.teams;
drop function if exists private.team_competitive_guard();
alter table public.teams drop column if exists competitive;

-- 059: a coluna é opcional; remover é seguro se nenhuma assinatura de matrícula foi criada (conferir antes)
-- select count(*) from public.billing_subscriptions where not_before is not null;
-- alter table public.billing_subscriptions drop column if exists not_before;
-- (billing_portal_data volta à definição da migração 033: reaplicar o trecho de 033_billing_pix_automatic.sql)

-- 058 (só se NENHUMA matrícula foi concluída: conferir antes)
-- select count(*) from public.enrollments;
drop trigger if exists enrollment_mark_paid on public.billing_payments;
drop function if exists private.enrollment_mark_paid();
drop function if exists public.enroll_commit(jsonb, jsonb);
drop function if exists public.enroll_rollback(uuid);
drop function if exists public.enroll_failures(uuid, text);
drop function if exists public.enroll_record_attempt(uuid, text, boolean);
drop function if exists public.v2_claim_pending_access();
drop table if exists private.enroll_attempts;
drop table if exists public.enrollments;
alter table public.billing_audit_log drop constraint if exists billing_audit_log_action_check;
alter table public.billing_audit_log add constraint billing_audit_log_action_check check(action in
 ('create','cancel','sync','create_blocked','withdraw_refused','package_purchase','package_activate','package_exit_request','package_exit_approve','package_exit_reject','package_blocked'));

commit;
