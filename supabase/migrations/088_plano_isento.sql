-- 088 · Plano "Isento": técnicos e equipe administrativa que também são atletas da Apollo não pagam mensalidade
--
-- A isenção é um atributo próprio do atleta (não um plano com preço): o atleta continua com a frequência e os dias de treino
-- do plano que tem, e por isso a sincronização de planos (073) nunca a desfaz.
--   * v2_athlete_payment_settings ganha exempt / exempt_reason (tecnico | administrativo) / exempt_at / exempt_by.
--   * billing_athlete_exempt_set(): a administração (edição de Mensalidades) liga ou desliga; fica no registro de auditoria.
--     Não cancela nada sozinho: devolve quantas mensalidades e pacotes abertos o atleta ainda tem, para a administração decidir.
--   * Travas no banco (valem para qualquer função do servidor): nenhuma mensalidade recorrente nem pacote nasce para atleta isento.
--   * Rematrícula: a taxa de rematrícula do isento entra como aprovada ("Isento"), a rematrícula confirma sem cobrança e a
--     mensalidade automática (075) é marcada como resolvida à mão, sem tentar o Asaas.
-- Cobranças avulsas lançadas pela administração continuam possíveis (decisão consciente de quem lança).
begin;

alter table public.v2_athlete_payment_settings
  add column if not exists exempt boolean not null default false,
  add column if not exists exempt_reason text,
  add column if not exists exempt_at timestamptz,
  add column if not exists exempt_by uuid references auth.users(id) on delete set null;
alter table public.v2_athlete_payment_settings drop constraint if exists v2_athlete_payment_exempt_check;
alter table public.v2_athlete_payment_settings add constraint v2_athlete_payment_exempt_check
  check ((exempt and exempt_reason in ('tecnico', 'administrativo')) or (not exempt and exempt_reason is null));

create or replace function private.athlete_exempt(p_athlete uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select s.exempt from public.v2_athlete_payment_settings s where s.athlete_id = p_athlete), false)
$$;
revoke all on function private.athlete_exempt(uuid) from public, anon, authenticated;

-- Liga/desliga a isenção. p_reason: 'tecnico' ou 'administrativo' (obrigatório ao ligar).
create or replace function public.billing_athlete_exempt_set(p_athlete uuid, p_exempt boolean, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_open_subs int; v_open_pkgs int;
begin
  if not private.v2_can('billing', 'edit') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  if not exists (select 1 from public.athletes where id = p_athlete) then raise exception 'Atleta não encontrado.' using errcode = 'P0002'; end if;
  if p_exempt and coalesce(p_reason, '') not in ('tecnico', 'administrativo') then
    raise exception 'Informe se é técnico ou equipe administrativa.' using errcode = '22023';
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

-- Trava: sem mensalidade recorrente nem pacote para atleta isento
create or replace function private.exempt_block_charge() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if private.athlete_exempt(new.athlete_id) then
    raise exception 'Atleta isento (técnico ou equipe administrativa): não há mensalidade nem pacote a cobrar.' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists billing_subscriptions_exempt on public.billing_subscriptions;
create trigger billing_subscriptions_exempt before insert on public.billing_subscriptions for each row execute function private.exempt_block_charge();
drop trigger if exists billing_packages_exempt on public.billing_packages;
create trigger billing_packages_exempt before insert on public.billing_packages for each row execute function private.exempt_block_charge();

-- Rematrícula do isento: taxa aprovada como "Isento" e mensalidade automática dispensada.
-- O nome do gatilho começa com "a_" para rodar antes de reenroll_confirm_sync (que calcula confirmed_at).
create or replace function private.reenroll_exempt() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if private.athlete_exempt(new.athlete_id) then
    if new.fee_status is distinct from 'aprovado' then
      new.fee_status := 'aprovado'; new.fee_name := 'Isento (equipe Apollo)'; new.fee_path := 'isento'; new.fee_note := null;
      new.fee_reviewed_at := now(); new.fee_reviewed_by := 'Isento';
    end if;
    if new.billing_status is null then new.billing_status := 'manual'; new.billing_error := 'Isento (técnico ou equipe administrativa)'; new.billing_at := now(); end if;
  end if;
  return new;
end $$;
drop trigger if exists a_reenroll_exempt on public.reenrollments;
create trigger a_reenroll_exempt before insert or update on public.reenrollments for each row execute function private.reenroll_exempt();

commit;
