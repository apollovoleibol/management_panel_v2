select 'agenda existe' item, to_regprocedure('public.ops_agenda(date,date)') is not null ok
union all select 'anon não chama', not has_function_privilege('anon', 'public.ops_agenda(date,date)', 'execute')
union all select 'núcleo fechado', not has_function_privilege('authenticated', 'private.ops_agenda_core(date,date)', 'execute')
union all select 'trava admin/financeiro', pg_get_functiondef('public.ops_agenda(date,date)'::regprocedure) like '%(''admin'', ''finance'')%'
union all select 'núcleo devolve 3 dias', jsonb_array_length(private.ops_agenda_core(current_date, current_date + 2) -> 'days') = 3;
