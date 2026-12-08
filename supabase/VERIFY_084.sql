-- Verificação da 084 (SOMENTE LEITURA). Esperado: todas as linhas com ok = true.
select 'cinco funções públicas do acesso com CPF' as item, (select count(*) = 5 from pg_proc where pronamespace = 'public'::regnamespace
   and proname in ('access_status', 'access_confirm', 'access_link_create', 'access_panel', 'access_undo')) as ok
union all select 'anônimo não executa; conta logada executa', (select bool_and(not has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute'))
   from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('access_status', 'access_confirm', 'access_link_create', 'access_panel', 'access_undo'))
union all select 'funções internas fechadas para a conta logada', (select bool_and(not has_function_privilege('authenticated', p.oid, 'execute'))
   from pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname in ('access_google_email', 'access_locked', 'access_staff', 'access_candidates', 'access_cpf_ok'))
union all select 'tabelas sem leitura direta', (select bool_and(not has_table_privilege('authenticated', t, 'select') and not has_table_privilege('anon', t, 'select'))
   from unnest(array['public.v2_access_log', 'private.access_links', 'private.access_attempts', 'private.access_blocks']) t)
union all select 'registro com RLS ligado', (select relrowsecurity from pg_class where oid = 'public.v2_access_log'::regclass)
union all select 'só o hash do link fica guardado (sem coluna de token)', not exists (select 1 from information_schema.columns where table_schema = 'private' and table_name = 'access_links' and column_name = 'token');
-- Acompanhamento: select a.full_name, g.method, g.email, g.sent_by_name, g.created_at, g.undone_at from public.v2_access_log g join public.athletes a on a.id = g.athlete_id order by g.created_at desc;
