select 'identificador normalizado' item, pg_get_functiondef('public.reenroll_start(text,date,text)'::regprocedure) like '%''tel:'' || v_phone%' ok
union all select 'teto diário', pg_get_functiondef('public.reenroll_start(text,date,text)'::regprocedure) like '%interval ''1 day'') >= 10%'
union all select 'rascunhos por contato', pg_get_functiondef('public.reenroll_start_new(text,date,text,text,text)'::regprocedure) like '%no máximo 3 rascunhos%'
union all select 'anon ainda chama', has_function_privilege('anon', 'public.reenroll_start(text,date,text)', 'execute') and has_function_privilege('anon', 'public.reenroll_start_new(text,date,text,text,text)', 'execute');
