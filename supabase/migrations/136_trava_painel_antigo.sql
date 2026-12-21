-- 136 · Painel antigo (management_panel v1) sem poder sobre planos e atletas.
-- 1) Os planos da equipe (teams.available_payment_plans) só mudam por Huddle → Mensalidades → Planos
--    (billing_plans_save → private.billing_sync_team_plans, SECURITY DEFINER). Um PATCH direto vindo do
--    navegador (anon/authenticated), como o "salvar equipe" do painel antigo, passa a ser recusado.
--    O gatilho NÃO é SECURITY DEFINER: assim current_user é o papel de quem chamou.
-- 2) A conta legada de recepção (cliente legado) deixa de poder APAGAR atletas; o Huddle não apaga atletas.
create or replace function private.teams_plans_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.available_payment_plans is distinct from old.available_payment_plans
     and current_user in ('anon', 'authenticated') then
    raise exception 'Os planos da equipe só mudam no Huddle, em Mensalidades → Planos.' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists teams_plans_guard on public.teams;
create trigger teams_plans_guard before update of available_payment_plans on public.teams
  for each row execute function private.teams_plans_guard();

drop policy if exists athletes_customer_delete on public.athletes;
