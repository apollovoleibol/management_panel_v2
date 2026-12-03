-- Verificação da 070 (SOMENTE LEITURA). Esperado: todas as linhas com ok = true.
select 'débitos semeados (25 atletas, R$ 6.105,90)' as item, (select count(distinct athlete_id) = 25 and sum(amount_cents) = 610590 from public.reenroll_debts) as ok
union all select 'só junho a novembro de 2026 (dezembro de fora)', (select bool_and(ref_month between '2026-06-01' and '2026-11-01') from public.reenroll_debts)
union all select 'gatilho que bloqueia etapas com débito aberto', exists (select 1 from pg_trigger where tgname = 'reenroll_debt_guard' and not tgisinternal)
union all select 'funções do débito só com a chave de serviço', (select bool_and(not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute') and has_function_privilege('service_role', p.oid, 'execute'))
   from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('reenroll_debt_context', 'reenroll_debt_attach', 'reenroll_debt_cancel', 'reenroll_debt_paid'))
union all select 'tabelas sem acesso público', (select bool_and(c.relrowsecurity) from pg_class c where c.relnamespace = 'public'::regnamespace and c.relname in ('reenroll_debts', 'reenroll_debt_payments'))
union all select 'reenroll_get devolve o débito', (select prosrc like '%reenroll_debt_view%' from pg_proc where pronamespace = 'public'::regnamespace and proname = 'reenroll_get')
union all select 'taxa de R$ 40 recusada com débito aberto', (select prosrc like '%reenroll_debt_blocked%' from pg_proc where pronamespace = 'public'::regnamespace and proname = 'reenroll_pay_context');
-- Acompanhamento: select a.full_name, d.ref_month, d.amount_cents / 100.0 as valor, d.status, d.paid_at from public.reenroll_debts d join public.athletes a on a.id = d.athlete_id order by 1, 2;
