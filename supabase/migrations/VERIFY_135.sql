-- Conferência da 135 (só leitura). Esperado: ok = true nas 2 linhas.
select 'conta a partir de hoje (fuso de Brasília)' as item,
       pg_get_functiondef('private.reenroll_new_quote(public.reenrollments)'::regprocedure) like '%America/Sao_Paulo%' as ok
union all
select 'devolve treinos que já passaram (past)',
       pg_get_functiondef('private.reenroll_new_quote(public.reenrollments)'::regprocedure) like '%''past''%';
