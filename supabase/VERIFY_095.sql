-- Conferência da 095 (matrícula do zero), só leitura
select 'coluna is_new' as item, exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'reenrollments' and column_name = 'is_new') as ok
union all select 'coluna fee_due_cents', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'reenrollments' and column_name = 'fee_due_cents')
union all select 'equipe dos rascunhos inativa', exists (select 1 from public.teams where id = '00000000-0000-4000-8000-000000002027' and is_active is false)
union all select 'reenroll_start_new para o formulário', has_function_privilege('anon', 'public.reenroll_start_new(text,date,text,text,text)', 'execute')
union all select 'reenroll_get informa is_new', position('''is_new''' in pg_get_functiondef('public.reenroll_get(text)'::regprocedure)) > 0
union all select 'reenroll_save sem confirmação no atleta novo', position('not coalesce(r.is_new, false)' in pg_get_functiondef('public.reenroll_save(text,uuid,text,jsonb)'::regprocedure)) > 0
union all select 'reenroll_pay_context usa o valor devido', position('reenroll_amount(r)' in pg_get_functiondef('public.reenroll_pay_context(text,uuid)'::regprocedure)) > 0
union all select 'reenroll_pay_paid confere e guarda o valor', position('fee_due_cents = p_value_cents' in pg_get_functiondef('public.reenroll_pay_paid(uuid,text,integer)'::regprocedure)) > 0
union all select 'contrato com a variante novo', position('''novo''' in pg_get_functiondef('private.reenroll_contract_data(public.reenrollments,boolean)'::regprocedure)) > 0
union all select 'conclusão ativa o atleta novo', position('Matrícula do zero (095)' in pg_get_functiondef('private.reenroll_finish_core(uuid)'::regprocedure)) > 0;
