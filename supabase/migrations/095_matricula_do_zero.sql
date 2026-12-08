-- 095 · Matrícula do zero pelo formulário da rematrícula (atleta novo, sem cadastro de 2026)
--
-- Quem não é encontrado na identificação da rematrícula pode fazer a matrícula do zero no mesmo formulário: as mesmas etapas
-- (cadastro, endereço, saúde, turma, contrato e pagamento), começando em branco. Decisões do usuário (08/12/2026):
--   * vale para qualquer pessoa nova, sem aula experimental;
--   * sem taxa de rematrícula: a primeira mensalidade (janeiro de 2027, o valor do plano escolhido) é paga por Pix na matrícula
--     (contrato, item 2.7); antes do início dos treinos de 2027 a primeira mensalidade é a de janeiro inteira;
--   * paga a primeira mensalidade, o(a) atleta entra direto como ativo(a), na equipe da turma escolhida;
--   * equipes competitivas podem ser escolhidas, com a posição.
--
-- Como funciona:
--   * reenroll_start_new cria o(a) atleta em RASCUNHO (is_active = false) numa equipe técnica inativa, "Matrícula nova (rascunho)",
--     porque athletes.team_id é obrigatório e a turma só é escolhida depois; o Huddle esconde esses rascunhos.
--     Mesmo CPF ou WhatsApp + nascimento de um(a) atleta ativo(a): abre a rematrícula normal. Mesmo nome + nascimento de um(a)
--     atleta ativo(a): recusa e orienta a usar a rematrícula. Rascunho já existente: retoma.
--   * a rematrícula desse(a) atleta tem is_new = true e pendência de 2026 'liberado' (não há 2026).
--   * valor a pagar (private.reenroll_amount): plano da turma para is_new; R$ 40,00 de taxa para os demais.
--   * reenroll_finish_core ativa o(a) atleta, põe na equipe da turma e marca a entrada no início dos treinos de 2027.
--   * fee_due_cents guarda o valor pago: a geração da mensalidade 2027 (billing-reenroll) desconta esse valor de janeiro
--     (plano − plano = 0: janeiro não é cobrado de novo; recorrente a partir de fevereiro).
--   * rascunho abandonado (sem pagamento, parado há 30 dias) é apagado na próxima matrícula do zero.
begin;

alter table public.reenrollments
  add column if not exists is_new boolean not null default false,
  add column if not exists fee_due_cents integer;

-- Equipe técnica dos rascunhos (inativa: fora das listas, da agenda e do app do técnico)
insert into public.teams (id, name, category, is_active, available_for_booking, description)
values ('00000000-0000-4000-8000-000000002027', 'Matrícula nova (rascunho)', 'Interno', false, false,
        'Uso interno do formulário de matrícula do zero (095). Não usar.')
on conflict (id) do nothing;

create or replace function private.reenroll_new_team() returns uuid language sql immutable set search_path = '' as $$
  select '00000000-0000-4000-8000-000000002027'::uuid $$;

-- Valor a pagar na etapa de pagamento: taxa de rematrícula, ou a primeira mensalidade (plano da turma) na matrícula do zero
create or replace function private.reenroll_amount(r public.reenrollments) returns integer
language sql stable security definer set search_path = '' as $$
  select case when coalesce(r.is_new, false)
    then (select o.fee_cents from public.reenroll_offers o where o.key = r.offer_key)
    else private.reenroll_fee_cents() end $$;

-- ─── Início da matrícula do zero ───
create or replace function public.reenroll_start_new(p_name text, p_birth date, p_cpf text, p_phone text, p_session text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_name text := private.reenroll_title(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'));
  v_cpf text := private.reenroll_digits(p_cpf);
  v_phone text := private.reenroll_phone(p_phone);
  v_ip text := private.reenroll_client_ip();
  v_ident text := encode(extensions.digest('novo:' || coalesce(v_cpf, ''), 'sha256'), 'hex');
  v_minor boolean; v_ids uuid[]; v_id uuid; v_token text; v_prev uuid[]; v_from date; v_err text[] := '{}';
begin
  delete from private.reenroll_attempts where at < now() - interval '1 day';
  -- Limite: tentativas sem sucesso (como a identificação) e rascunhos criados pelo mesmo endereço
  if (select count(*) from private.reenroll_attempts a where a.ident = v_ident and not a.ok and a.at > now() - interval '30 minutes') >= 5
     or (v_ip is not null and (select count(*) from private.reenroll_attempts a where a.ip = v_ip and a.at > now() - interval '30 minutes') >= 30)
     or (v_ip is not null and (select count(*) from public.athletes x where x.raw_form_data ->> 'source' = 'matricula-do-zero'
           and x.raw_form_data ->> 'ip' = v_ip and x.created_at > now() - interval '1 day') >= 10) then
    return jsonb_build_object('ok', false, 'error', 'Muitas tentativas. Aguarde 30 minutos e tente de novo, ou fale com a secretaria da Apollo.');
  end if;

  select s.trainings_from into v_from from public.seasons s where s.year = private.reenroll_season();
  if v_from is not null and current_date >= v_from then
    return jsonb_build_object('ok', false, 'error', 'Os treinos de ' || private.reenroll_season() || ' já começaram: a matrícula de atleta novo é feita depois da aula experimental. Fale com a secretaria da Apollo.');
  end if;

  if v_name = '' or not private.reenroll_name_ok(v_name) then v_err := v_err || 'Nome do(a) atleta: informe nome e sobrenome completos, só com letras'::text; end if;
  if p_birth is null or p_birth not between '1930-01-01'::date and current_date - 3 * 365 then v_err := v_err || 'Data de nascimento inválida'::text; end if;
  if not private.reenroll_cpf_ok(v_cpf) then v_err := v_err || 'CPF inválido'::text; end if;
  if v_phone is null then v_err := v_err || 'WhatsApp inválido: use DDD + celular com 9 dígitos'::text; end if;
  if cardinality(v_err) > 0 then
    insert into private.reenroll_attempts(ident, ip, ok) values (v_ident, v_ip, false);
    return jsonb_build_object('ok', false, 'error', array_to_string(v_err, E'\n'));
  end if;
  v_minor := private.reenroll_is_minor(p_birth);

  -- 1) Já é atleta ativo(a) com esse CPF ou WhatsApp e nascimento: segue pela rematrícula normal (mesma checagem da identificação)
  select array_agg(a.id order by a.full_name) into v_ids from public.athletes a
   where a.is_active is true and a.birth_date = p_birth
     and (private.reenroll_digits(a.cpf) = v_cpf or private.reenroll_digits(a.parent_cpf) = v_cpf
          or private.reenroll_phone(a.phone) = v_phone or private.reenroll_phone(a.parent_phone) = v_phone);
  -- Mesmo nome e nascimento de um(a) atleta ativo(a), mas com outro CPF e WhatsApp: provavelmente já é atleta da Apollo.
  -- Não abre sessão (nome + nascimento não identificam ninguém) e não cria outro cadastro.
  if v_ids is null and exists (select 1 from public.athletes a where a.is_active is true and a.birth_date = p_birth
       and private.reenroll_norm_name(a.full_name) = private.reenroll_norm_name(v_name)) then
    insert into private.reenroll_attempts(ident, ip, ok) values (v_ident, v_ip, false);
    return jsonb_build_object('ok', false, 'already', true, 'error', 'Já existe um(a) atleta da Apollo com esse nome e essa data de nascimento. Faça a rematrícula acima com o CPF ou o WhatsApp do cadastro, ou fale com a secretaria da Apollo.');
  end if;
  -- 2) Rascunho já começado: retoma
  if v_ids is null then
    select array_agg(a.id) into v_ids from public.athletes a
      join public.reenrollments r on r.athlete_id = a.id and r.season = private.reenroll_season() and r.is_new
     where a.is_active is not true and a.birth_date = p_birth and r.status = 'em_andamento'
       and (private.reenroll_digits(a.cpf) = v_cpf or private.reenroll_digits(a.parent_cpf) = v_cpf);
  end if;

  if v_ids is null then
    -- Rascunhos abandonados (sem pagamento, parados há 30 dias) saem antes de criar outro
    delete from public.reenrollments r using public.athletes a
     where a.id = r.athlete_id and r.is_new and r.status = 'em_andamento' and r.fee_status <> 'aprovado' and r.asaas_payment_id is null
       and r.updated_at < now() - interval '30 days' and a.is_active is not true and a.team_id = private.reenroll_new_team();
    delete from public.athletes a
     where a.is_active is not true and a.team_id = private.reenroll_new_team() and a.raw_form_data ->> 'source' = 'matricula-do-zero'
       and a.created_at < now() - interval '30 days'
       and not exists (select 1 from public.reenrollments r where r.athlete_id = a.id);

    insert into public.athletes (team_id, full_name, birth_date, is_active, joined_at, cpf, phone, parent_cpf, parent_phone, raw_form_data)
    values (private.reenroll_new_team(), v_name, p_birth, false, coalesce(v_from, current_date),
            case when v_minor then null else private.reenroll_fmt_cpf(v_cpf) end,
            case when v_minor then null else private.reenroll_fmt_phone(v_phone) end,
            case when v_minor then private.reenroll_fmt_cpf(v_cpf) end,
            case when v_minor then private.reenroll_fmt_phone(v_phone) end,
            jsonb_build_object('source', 'matricula-do-zero', 'season', private.reenroll_season(), 'ip', v_ip, 'created', now()))
    returning id into v_id;
    insert into public.reenrollments (season, athlete_id, is_new, debt_status, debt_note)
    values (private.reenroll_season(), v_id, true, 'liberado', 'Matrícula de atleta novo: sem 2026');
    v_ids := array[v_id];
  end if;
  insert into private.reenroll_attempts(ident, ip, ok) values (v_ident, v_ip, true);

  v_prev := private.reenroll_session_ids(p_session);
  if cardinality(v_prev) > 0 then
    update private.reenroll_sessions set athlete_ids = (select array_agg(distinct x) from unnest(v_prev || v_ids) x),
      expires_at = greatest(expires_at, now() + interval '2 hours')
      where token_hash = private.reenroll_hash(p_session);
    v_token := p_session;
  else
    v_token := translate(encode(extensions.gen_random_bytes(32), 'base64'), '+/=', '-_');
    insert into private.reenroll_sessions(token_hash, athlete_ids, expires_at)
      values (private.reenroll_hash(v_token), v_ids, now() + interval '2 hours');
  end if;
  return jsonb_build_object('ok', true, 'token', v_token, 'others', 0,
    'existing', exists (select 1 from public.athletes a where a.id = any (v_ids) and a.is_active is true));
end $$;

revoke execute on function public.reenroll_start_new(text, date, text, text, text) from public;
grant execute on function public.reenroll_start_new(text, date, text, text, text) to anon, authenticated;
revoke execute on function private.reenroll_amount(public.reenrollments), private.reenroll_new_team() from public, anon, authenticated;

-- ─── Funções atuais com o caso do atleta novo (reescritas a partir da definição em uso, como na 089/092) ───
do $$
declare v_def text; v_new text;
begin
  -- reenroll_get: o formulário sabe que é matrícula do zero
  select pg_get_functiondef('public.reenroll_get(text)'::regprocedure) into v_def;
  v_new := replace(v_def, '''id'', a.id,', '''id'', a.id, ''is_new'', coalesce(r.is_new, false),');
  if v_new = v_def then raise exception '095 reenroll_get: trecho não encontrado'; end if;
  execute v_new;

  -- reenroll_save: no atleta novo não há dado anterior para "confirmar que está correto" (o que digitou no início é dele)
  select pg_get_functiondef('public.reenroll_save(text,uuid,text,jsonb)'::regprocedure) into v_def;
  v_new := replace(v_def, 'if nullif(btrim(coalesce(cur, '''')), '''') is not null and v is not null then',
                          'if nullif(btrim(coalesce(cur, '''')), '''') is not null and v is not null and not coalesce(r.is_new, false) then');
  if v_new = v_def then raise exception '095 reenroll_save: confirmação não encontrada'; end if;
  v_def := v_new;
  -- trocar de turma muda o valor da primeira mensalidade: um Pix gerado com o valor antigo deixa de valer
  v_new := replace(v_def, 'update public.reenrollments set offer_key = o.key, team_2027_id = o.team_id,',
    'update public.reenrollments set asaas_payment_id = case when coalesce(r.is_new, false) and r.fee_status <> ''aprovado'' and r.offer_key is distinct from o.key then null else asaas_payment_id end,
      offer_key = o.key, team_2027_id = o.team_id,');
  if v_new = v_def then raise exception '095 reenroll_save: etapa da turma não encontrada'; end if;
  execute v_new;

  -- reenroll_pay_context: valor a pagar e o tipo (a função reenroll-pay usa os dois na cobrança)
  select pg_get_functiondef('public.reenroll_pay_context(text,uuid)'::regprocedure) into v_def;
  v_new := replace(v_def, '''fee_cents'', private.reenroll_fee_cents(),', '''fee_cents'', private.reenroll_amount(r), ''is_new'', coalesce(r.is_new, false),');
  if v_new = v_def then raise exception '095 reenroll_pay_context: fee_cents não encontrado'; end if;
  execute v_new;

  -- reenroll_pay_paid: confere o valor pelo que era devido e guarda o valor pago (desconto de janeiro na mensalidade 2027)
  select pg_get_functiondef('public.reenroll_pay_paid(uuid,text,integer)'::regprocedure) into v_def;
  v_new := replace(v_def, 'if p_value_cents < private.reenroll_fee_cents() then', 'if p_value_cents < coalesce(private.reenroll_amount(r), private.reenroll_fee_cents()) then');
  if v_new = v_def then raise exception '095 reenroll_pay_paid: conferência do valor não encontrada'; end if;
  v_def := v_new;
  v_new := replace(v_def, 'fee_paid_at = now(),', 'fee_paid_at = now(), fee_due_cents = p_value_cents,');
  if v_new = v_def then raise exception '095 reenroll_pay_paid: baixa não encontrada'; end if;
  execute v_new;

  -- reenroll_contract_data: o contrato da matrícula do zero mostra a primeira mensalidade no lugar da taxa
  select pg_get_functiondef('private.reenroll_contract_data(public.reenrollments,boolean)'::regprocedure) into v_def;
  v_new := replace(v_def, '''isento'', v_exempt)', '''isento'', v_exempt, ''novo'', coalesce(r.is_new, false))');
  if v_new = v_def then raise exception '095 reenroll_contract_data: isento não encontrado'; end if;
  execute v_new;

  -- reenroll_finish_core: o(a) atleta novo(a) passa a ativo(a), na equipe da turma, com entrada no início dos treinos
  select pg_get_functiondef('private.reenroll_finish_core(uuid)'::regprocedure) into v_def;
  v_new := replace(v_def, '  update public.athletes set position = r.position where id = p_athlete and r.position is not null;',
    '  update public.athletes set position = r.position where id = p_athlete and r.position is not null;
  -- Matrícula do zero (095): ativo(a), na equipe da turma escolhida, com entrada no início dos treinos do ciclo
  if coalesce(r.is_new, false) then
    update public.athletes set is_active = true, team_id = coalesce(r.team_2027_id, team_id), terms_accepted = true,
      joined_at = coalesce((select s.trainings_from from public.seasons s where s.year = r.season), joined_at)
     where id = p_athlete;
  end if;');
  if v_new = v_def then raise exception '095 reenroll_finish_core: posição não encontrada'; end if;
  execute v_new;
end $$;

commit;
