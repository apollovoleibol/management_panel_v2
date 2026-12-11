-- Desfaz a 112: remove a receita prevista do Financeiro anual e a tabela de custos (apaga os custos cadastrados).
begin;
drop function if exists public.finance_year_plan(int);
drop trigger if exists finance_costs_touch on public.finance_costs;
drop table if exists public.finance_costs;
drop function if exists private.finance_costs_touch();
commit;
