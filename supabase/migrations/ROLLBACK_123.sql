-- Desfaz a 123 (WhatsApp Arko). Apaga a fila, os aceites e as mensagens recebidas.
begin;
select cron.unschedule(jobid) from cron.job where jobname = 'whatsapp-send';
drop table if exists public.whatsapp_inbound;
drop table if exists public.whatsapp_optins;
drop table if exists public.whatsapp_outbox;
drop table if exists public.whatsapp_settings;
commit;
