-- Confere a 123 (WhatsApp Arko) depois de aplicar. Todas as linhas devem vir com ok = true.
select 'modo começa desligado' as check, (select mode = 'off' from public.whatsapp_settings) as ok
union all select 'tabelas com RLS', (select bool_and(relrowsecurity) from pg_class
  where relnamespace = 'public'::regnamespace and relname in ('whatsapp_settings', 'whatsapp_outbox', 'whatsapp_optins', 'whatsapp_inbound', 'whatsapp_campaigns'))
union all select 'leitura pela permissão de Mensalidades e disparos desligados', (select count(*) = 5 from pg_policies
  where tablename like 'whatsapp\_%' and qual like '%v2_can%billing%') and (select count(*) = 4 from public.whatsapp_campaigns where not enabled)
union all select 'anon sem acesso', not exists (select 1 from information_schema.role_table_grants
  where grantee = 'anon' and table_name like 'whatsapp\_%')
union all select 'funções de gravação', (select count(*) = 4 from pg_proc
  where proname in ('whatsapp_settings_save', 'whatsapp_optin_set', 'whatsapp_campaign_save', 'whatsapp_campaign_run') and prosecdef)
union all select 'leitura dos contratos 2027', (select count(*) = 1 from pg_proc where proname = 'whatsapp_contract_signers' and prosecdef)
union all select 'contrato conta como aceite', (select contract_optin from public.whatsapp_settings)
union all select 'agenda criada', exists (select 1 from cron.job where jobname = 'whatsapp-send')
union all select 'token do agendamento no Vault', exists (select 1 from vault.decrypted_secrets where name = 'billing_job_token');
