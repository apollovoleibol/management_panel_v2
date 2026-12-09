-- 098 · Isento "bolsista": terceiro motivo de isenção (além de técnico e equipe administrativa)
-- Bolsista não paga mensalidade, pacote nem taxa de rematrícula, igual aos demais isentos. Só muda o motivo aceito:
-- a trava da tabela e a função billing_athlete_exempt_set passam a aceitar 'bolsista'. Tudo o mais (gatilhos, rematrícula) já vale para qualquer isento.
begin;

alter table public.v2_athlete_payment_settings drop constraint if exists v2_athlete_payment_exempt_check;
alter table public.v2_athlete_payment_settings add constraint v2_athlete_payment_exempt_check
  check ((exempt and exempt_reason in ('tecnico', 'administrativo', 'bolsista')) or (not exempt and exempt_reason is null));

create or replace function public.billing_athlete_exempt_set(p_athlete uuid, p_exempt boolean, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_open_subs int; v_open_pkgs int;
begin
  if not private.v2_can('billing', 'edit') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  if not exists (select 1 from public.athletes where id = p_athlete) then raise exception 'Atleta não encontrado.' using errcode = 'P0002'; end if;
  if p_exempt and coalesce(p_reason, '') not in ('tecnico', 'administrativo', 'bolsista') then
    raise exception 'Informe se é técnico, equipe administrativa ou bolsista.' using errcode = '22023';
  end if;
  insert into public.v2_athlete_payment_settings(athlete_id, exempt, exempt_reason, exempt_at, exempt_by)
    values (p_athlete, p_exempt, case when p_exempt then p_reason end, case when p_exempt then now() end, case when p_exempt then auth.uid() end)
    on conflict (athlete_id) do update set exempt = excluded.exempt, exempt_reason = excluded.exempt_reason,
      exempt_at = excluded.exempt_at, exempt_by = excluded.exempt_by, updated_at = now();
  select count(*) into v_open_subs from public.billing_subscriptions where athlete_id = p_athlete and status in ('pending', 'active', 'awaiting_choice', 'choosing');
  select count(*) into v_open_pkgs from public.billing_packages where athlete_id = p_athlete and status in ('awaiting_payment', 'active', 'exit_requested');
  insert into public.billing_audit_log(env, actor, action, athlete_id, detail)
    values ('production', auth.uid(), 'settings', p_athlete, jsonb_build_object('exempt', p_exempt, 'reason', p_reason, 'open_subscriptions', v_open_subs, 'open_packages', v_open_pkgs));
  return jsonb_build_object('ok', true, 'exempt', p_exempt, 'open_subscriptions', v_open_subs, 'open_packages', v_open_pkgs);
end $$;
revoke all on function public.billing_athlete_exempt_set(uuid, boolean, text) from public, anon;
grant execute on function public.billing_athlete_exempt_set(uuid, boolean, text) to authenticated;

commit;
