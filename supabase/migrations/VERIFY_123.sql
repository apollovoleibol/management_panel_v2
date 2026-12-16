-- Confere a 123 (WhatsApp Arko) depois de aplicar. Todas as linhas devem vir com ok = true.
select 'modo começa desligado' as check, (select mode = 'off' from public.whatsapp_settings) as ok
union all select 'tabelas com RLS', (select bool_and(relrowsecurity) from pg_class
  where relnamespace = 'public'::regnamespace and relname in ('whatsapp_settings', 'whatsapp_outbox', 'whatsapp_optins', 'whatsapp_inbound'))
union all select 'anon sem acesso', not exists (select 1 from information_schema.role_table_grants
  where grantee = 'anon' and table_name like 'whatsapp\_%')
union all select 'agenda criada', exists (select 1 from cron.job where jobname = 'whatsapp-send')
union all select 'token do agendamento no Vault', exists (select 1 from vault.decrypted_secrets where name = 'billing_job_token');
