-- Verificação da 069 (SOMENTE LEITURA). Esperado: todas as linhas com ok = true.
select 'colunas da taxa e das pendências' as item, (select count(*) = 7 from information_schema.columns where table_schema = 'public' and table_name = 'reenrollments'
   and column_name in ('asaas_payment_id', 'fee_paid_at', 'debt_status', 'debt_note', 'debt_reviewed_at', 'debt_reviewed_by', 'confirmed_at')) as ok
union all select 'gatilho da confirmação', exists (select 1 from pg_trigger where tgname = 'reenroll_confirm_sync' and not tgisinternal)
union all select 'taxa de R$ 40,00', private.reenroll_fee_cents() = 4000
union all select 'funções do pagamento só com a chave de serviço', (select bool_and(not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute') and has_function_privilege('service_role', p.oid, 'execute'))
   from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('reenroll_pay_context', 'reenroll_pay_attach', 'reenroll_pay_paid'))
union all select 'pendências só para equipe autenticada', (select bool_and(not has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute'))
   from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('reenroll_staff_debt', 'reenroll_confirmation_panel'))
union all select 'comprovante desligado', (select bool_and(prosrc like '%paga por Pix do Asaas%') from pg_proc where pronamespace = 'public'::regnamespace and proname in ('reenroll_upload_slot', 'reenroll_attach_fee'))
union all select 'reenroll_get devolve confirmação e pendência', (select prosrc like '%enrollment_confirmed%' from pg_proc where pronamespace = 'public'::regnamespace and proname = 'reenroll_get')
union all select 'virada só move rematrícula confirmada', (select prosrc like '%confirmed_at is not null%' from pg_proc where pronamespace = 'public'::regnamespace and proname = 'season_rollover');
