-- Desfaz a 105 (conciliação com o Asaas). A cópia do extrato é apagada; nada no Asaas muda.
begin;
do $$ begin perform cron.unschedule('asaas-reconcile') where exists (select 1 from cron.job where jobname = 'asaas-reconcile'); end $$;
do $$
declare v_def text := pg_get_functiondef('private.ops_snapshot'::regproc);
begin
  if position(' || private.asaas_recon_exceptions() /* 105 */' in v_def) > 0 then
    execute replace(v_def, ' || private.asaas_recon_exceptions() /* 105 */', '');
  end if;
end $$;
drop function if exists public.asaas_recon_overview(date), public.asaas_recon_review(text, text), public.asaas_recon_reopen(text),
  public.asaas_recon_can_run(), public.asaas_recon_apply_job(text, bigint), private.asaas_recon_apply(text, bigint),
  private.asaas_recon_exceptions(), private.asaas_recon_guard(), private.asaas_recon_since(), private.brl(bigint), private.asaas_status_pt(text), private.asaas_method_pt(text);
drop table if exists public.asaas_recon_findings, public.asaas_recon_runs, public.asaas_charges, public.asaas_ledger;
commit;
