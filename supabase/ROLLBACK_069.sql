-- Desfaz a 069. Antes: salve o que ela gravou (select id, athlete_id, fee_status, asaas_payment_id, fee_paid_at, debt_status, debt_note, confirmed_at from public.reenrollments;).
-- Depois de desfazer, publique de novo a versão anterior do formulário (o formulário v2.24 usa o envio de comprovante) e apague a função reenroll-pay.
-- As funções reenroll_get, reenroll_upload_slot, reenroll_attach_fee e season_rollover voltam ao texto das migrações 062, 051 e 068:
-- rode, nesta ordem, os blocos create or replace dessas funções a partir dos arquivos originais.
begin;
drop trigger if exists reenroll_confirm_sync on public.reenrollments;
drop function if exists private.reenroll_confirm_sync();
drop function if exists public.reenroll_pay_context(text, uuid);
drop function if exists public.reenroll_pay_attach(uuid, text);
drop function if exists public.reenroll_pay_paid(uuid, text, integer);
drop function if exists public.reenroll_staff_debt(uuid, text, text);
drop function if exists public.reenroll_confirmation_panel(smallint);
drop function if exists private.reenroll_fee_cents();
alter table public.reenrollments drop constraint if exists reenrollments_debt_status_check;
-- As colunas ficam (não apagam dados). Para removê-las: alter table public.reenrollments drop column asaas_payment_id, drop column fee_paid_at, drop column debt_status, drop column debt_note, drop column debt_reviewed_at, drop column debt_reviewed_by, drop column confirmed_at;
commit;
