-- Desfaz a 070. Antes: salve os débitos e os pagamentos (select * from public.reenroll_debts; select * from public.reenroll_debt_payments;).
-- reenroll_get e reenroll_pay_context voltam ao texto da 069: rode de novo os dois blocos create or replace da 069.
-- Cobranças pendentes no Asaas (externalReference 'reenroll-debt:<atleta>') precisam ser canceladas por lá.
begin;
drop trigger if exists reenroll_debt_guard on public.reenrollments;
drop function if exists private.reenroll_debt_guard();
drop function if exists public.reenroll_debt_context(text, uuid);
drop function if exists public.reenroll_debt_attach(uuid, text, text, integer, integer);
drop function if exists public.reenroll_debt_cancel(uuid, text);
drop function if exists public.reenroll_debt_paid(uuid, text, integer);
drop function if exists private.reenroll_debt_view(uuid);
drop function if exists private.reenroll_debt_blocked(uuid);
drop function if exists private.reenroll_debt_open_cents(uuid);
-- Para apagar os dados: drop table public.reenroll_debt_payments; drop table public.reenroll_debts;
commit;
