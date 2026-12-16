-- Desfaz a 123 (WhatsApp Arko). Apaga a fila, os aceites, as mensagens recebidas e os disparos da administração.
begin;
select cron.unschedule(jobid) from cron.job where jobname = 'whatsapp-send';
drop function if exists public.whatsapp_campaign_run(text);
drop function if exists public.whatsapp_campaign_save(text, jsonb);
drop function if exists public.whatsapp_optin_set(text, text, text);
drop function if exists public.whatsapp_contract_signers();
drop function if exists public.whatsapp_settings_save(jsonb);
drop table if exists public.whatsapp_inbound;
drop table if exists public.whatsapp_optins;
drop table if exists public.whatsapp_outbox;
drop table if exists public.whatsapp_campaigns;
drop table if exists public.whatsapp_settings;
commit;
