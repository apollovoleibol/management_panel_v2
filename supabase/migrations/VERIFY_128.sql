-- Confere a 128 (peneira 2027) depois de aplicar. Todas as linhas devem vir com ok = true.
select 'tabelas da peneira' as check, (select count(*) = 2 from information_schema.tables where table_schema = 'public' and table_name in ('peneira_days', 'peneira_inscricoes')) as ok
union all select 'dias 16/01 (adulto) e 18/01 (base)', (select count(*) = 2 from public.peneira_days where (grp, event_date) in (('adulto', date '2027-01-16'), ('base', date '2027-01-18')))
union all select 'RLS ligada', (select bool_and(relrowsecurity) from pg_class where relname in ('peneira_days', 'peneira_inscricoes') and relnamespace = 'public'::regnamespace)
union all select 'anônimo não lê inscrições', not has_table_privilege('anon', 'public.peneira_inscricoes', 'select') and not has_table_privilege('anon', 'public.peneira_days', 'select')
union all select 'anônimo não chama as funções', not has_function_privilege('anon', 'public.peneira_set_attendance(uuid, text, text)', 'execute') and not has_function_privilege('anon', 'public.peneira_can_edit()', 'execute')
union all select 'tipo peneira nas cobranças', (select pg_get_constraintdef(oid) like '%peneira%' from pg_constraint where conname = 'billing_payments_kind_check')
union all select 'conciliação ignora a peneira', (select prosrc like '%''peneira''%' from pg_proc where proname = 'asaas_recon_apply' and pronamespace = 'private'::regnamespace)
union all select 'equipe não lê CPF nem token', not has_column_privilege('authenticated', 'public.peneira_inscricoes', 'cpf', 'select') and not has_column_privilege('authenticated', 'public.peneira_inscricoes', 'token_hash', 'select');
