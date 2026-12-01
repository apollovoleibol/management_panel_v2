-- VERIFICAÇÃO PÓS-APLICAÇÃO das migrações 058, 059 e 060. SOMENTE LEITURA. Esperado: todas as linhas com ok = true.

select 'enrollments com RLS e sem acesso anônimo' as item,
  (select relrowsecurity from pg_class where oid = 'public.enrollments'::regclass)
  and not has_table_privilege('anon', 'public.enrollments', 'select')
  and not has_table_privilege('authenticated', 'public.enrollments', 'insert') as ok
union all select 'enroll_commit só para a chave de serviço',
  has_function_privilege('service_role', 'public.enroll_commit(jsonb,jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.enroll_commit(jsonb,jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.enroll_commit(jsonb,jsonb)', 'execute')
union all select 'enroll_rollback só para a chave de serviço',
  has_function_privilege('service_role', 'public.enroll_rollback(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.enroll_rollback(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.enroll_rollback(uuid)', 'execute')
union all select 'v2_claim_pending_access só para quem está logado',
  has_function_privilege('authenticated', 'public.v2_claim_pending_access()', 'execute')
  and not has_function_privilege('anon', 'public.v2_claim_pending_access()', 'execute')
union all select 'gatilho do pagamento da matrícula existe',
  exists (select 1 from pg_trigger where tgname = 'enrollment_mark_paid' and tgrelid = 'public.billing_payments'::regclass)
union all select 'auditoria aceita as ações da matrícula',
  (select pg_get_constraintdef(oid) from pg_constraint where conname = 'billing_audit_log_action_check') like '%enroll_subscription_deferred%'
union all select 'assinatura tem not_before',
  exists (select 1 from information_schema.columns where table_name = 'billing_subscriptions' and column_name = 'not_before')
union all select 'billing_portal_data devolve not_before',
  pg_get_functiondef('public.billing_portal_data()'::regprocedure) like '%not_before%'
union all select 'teams.competitive existe e começa falso para todas',
  exists (select 1 from information_schema.columns where table_name = 'teams' and column_name = 'competitive')
  and not exists (select 1 from public.teams where competitive)
union all select 'posições abertas: RLS ligada, anônimo só lê',
  (select relrowsecurity from pg_class where oid = 'public.team_open_positions'::regclass)
  and has_table_privilege('anon', 'public.team_open_positions', 'select')
  and not has_table_privilege('anon', 'public.team_open_positions', 'insert')
union all select 'gatilhos de agendamento (posição e status) existem',
  (select count(*) from pg_trigger where tgrelid = 'public.tryouts'::regclass and tgname in ('tryout_position_guard', 'tryout_status_guard')) = 2
union all select 'só administrador classifica equipe (gatilho)',
  exists (select 1 from pg_trigger where tgname = 'team_competitive_guard' and tgrelid = 'public.teams'::regclass);

-- Estado inicial esperado: nenhuma matrícula e nenhuma posição aberta
select (select count(*) from public.enrollments) as matriculas, (select count(*) from public.team_open_positions) as posicoes_abertas;
