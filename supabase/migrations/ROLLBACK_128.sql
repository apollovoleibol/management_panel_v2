-- Desfaz a 128 (peneira 2027). Apaga as inscrições: exporte a lista antes pelo Huddle se já houver inscritos.
-- As cobranças no Asaas continuam lá; em billing_payments elas voltam a ficar sem tipo.
-- A conciliação (private.asaas_recon_apply) fica com o filtro do tipo peneira, que deixa de ter efeito; nada a desfazer nela.
begin;
update public.billing_payments set kind = null where kind = 'peneira';
alter table public.billing_payments drop constraint if exists billing_payments_kind_check;
alter table public.billing_payments add constraint billing_payments_kind_check
  check (kind is null or kind in ('mensalidade', 'pacote', 'avulsa', 'rematricula', 'debito', 'matricula'));
drop function if exists public.peneira_set_attendance(uuid, text, text);
drop function if exists public.peneira_can_edit();
drop table if exists public.peneira_inscricoes;
drop table if exists public.peneira_days;
commit;
