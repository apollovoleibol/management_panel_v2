select 'isentos separados' item, (private.ops_agenda_core(current_date, current_date) -> 'reenroll') ? 'done_exempt' ok
union all select 'núcleo segue fechado', not has_function_privilege('authenticated', 'private.ops_agenda_core(date,date)', 'execute')
union all select 'agenda segue só para a equipe', not has_function_privilege('anon', 'public.ops_agenda(date,date)', 'execute');
