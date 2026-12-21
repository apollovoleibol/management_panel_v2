select 'gatilho dos planos' item, exists (select 1 from pg_trigger where tgname = 'teams_plans_guard' and tgrelid = 'public.teams'::regclass and not tgisinternal) ok
union all select 'gatilho sem security definer', not (select prosecdef from pg_proc where oid = 'private.teams_plans_guard'::regproc)
union all select 'sem exclusão pelo cliente legado', not exists (select 1 from pg_policies where tablename = 'athletes' and policyname = 'athletes_customer_delete');
