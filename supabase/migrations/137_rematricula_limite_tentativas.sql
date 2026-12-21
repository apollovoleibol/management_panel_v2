-- 137 · Rematrícula: limite de tentativas que não se contorna (SAP-04, SDB-05).
-- reenroll_start: o identificador do limite passa a ser o CPF/WhatsApp normalizado (os 4 formatos do mesmo celular contam como um),
--   teto de 10 erros por dia por identificador, 30 erros em 30 min por IP (como antes), e o desvio ao chat só pelo WhatsApp conta como erro.
-- reenroll_start_new: no máximo 3 rascunhos por dia com o mesmo CPF ou WhatsApp (cada palpite errado de data criava um rascunho).
-- Base: texto em produção em 21/12/2026 (ROLLBACK_137 guarda esse texto).
CREATE OR REPLACE FUNCTION public.reenroll_start(p_identifier text, p_birth date, p_session text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_d text := private.reenroll_digits(p_identifier);
  v_phone text := private.reenroll_phone(p_identifier);
  -- 137: o mesmo telefone em qualquer formato (com/sem 55, com/sem o 9) e o mesmo CPF contam como UM identificador
  v_ident text := encode(extensions.digest(coalesce('tel:' || v_phone, case when length(v_d) = 11 then 'cpf:' || v_d end, nullif(v_d, ''), lower(btrim(coalesce(p_identifier,'')))), 'sha256'), 'hex');
  v_ip text := private.reenroll_client_ip();
  v_ids uuid[]; v_chat jsonb; v_others int; v_token text; v_prev uuid[];
  v_generic constant text := 'Não encontramos uma matrícula ativa com esses dados. Confira o CPF ou WhatsApp e a data de nascimento do(a) atleta.';
begin
  delete from private.reenroll_attempts where at < now() - interval '1 day';
  delete from private.reenroll_sessions where expires_at < now() - interval '1 day';
  -- 137: além de 5 erros em 30 min, no máximo 10 erros por dia para o mesmo CPF/WhatsApp (adivinhar a data de nascimento leva mais de um mês)
  if (select count(*) from private.reenroll_attempts a where a.ident = v_ident and not a.ok and a.at > now() - interval '30 minutes') >= 5
     or (select count(*) from private.reenroll_attempts a where a.ident = v_ident and not a.ok and a.at > now() - interval '1 day') >= 10
     or (v_ip is not null and (select count(*) from private.reenroll_attempts a where a.ip = v_ip and not a.ok and a.at > now() - interval '30 minutes') >= 30) then
    return jsonb_build_object('ok', false, 'error', 'Muitas tentativas sem sucesso. Tente de novo mais tarde ou fale com a secretaria da Apollo.');
  end if;
  if p_birth is null or (length(v_d) <> 11 and v_phone is null) then
    insert into private.reenroll_attempts(ident, ip, ok) values (v_ident, v_ip, false);
    return jsonb_build_object('ok', false, 'error', v_generic);
  end if;

  select array_agg(a.id order by a.full_name) into v_ids from public.athletes a
  where a.is_active is true and a.birth_date = p_birth and (
    (length(v_d) = 11 and (private.reenroll_digits(a.cpf) = v_d or private.reenroll_digits(a.parent_cpf) = v_d))
    or (v_phone is not null and (private.reenroll_phone(a.phone) = v_phone or private.reenroll_phone(a.parent_phone) = v_phone)));


  v_chat := private.reenroll_chat_route(v_ids, v_phone, null); -- 102
  if v_chat ? 'answer' then
    -- 137: desvio ao chat só pelo WhatsApp (sem atleta com essa data) conta como tentativa sem sucesso
    insert into private.reenroll_attempts(ident, ip, ok) values (v_ident, v_ip, v_ids is not null);
    return v_chat -> 'answer';
  end if;
  select array_agg(x::uuid) into v_ids from jsonb_array_elements_text(coalesce(v_chat -> 'ids', '[]'::jsonb)) x;
  insert into private.reenroll_attempts(ident, ip, ok) values (v_ident, v_ip, v_ids is not null);
  if v_ids is null then return jsonb_build_object('ok', false, 'error', v_generic); end if;

  -- Outro atleta ligado ao mesmo contato (irmãos): só informa a quantidade, depois de verificado
  select count(*) into v_others from public.athletes a
  where a.is_active is true and not (a.id = any (v_ids)) and (
    (length(v_d) = 11 and (private.reenroll_digits(a.cpf) = v_d or private.reenroll_digits(a.parent_cpf) = v_d))
    or (v_phone is not null and (private.reenroll_phone(a.phone) = v_phone or private.reenroll_phone(a.parent_phone) = v_phone)));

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
  return jsonb_build_object('ok', true, 'token', v_token, 'others', v_others);
end $function$;

CREATE OR REPLACE FUNCTION public.reenroll_start_new(p_name text, p_birth date, p_cpf text, p_phone text, p_session text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_name text := private.reenroll_title(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'));
  v_cpf text := private.reenroll_digits(p_cpf);
  v_phone text := private.reenroll_phone(p_phone);
  v_ip text := private.reenroll_client_ip();
  v_ident text := encode(extensions.digest('novo:' || coalesce(v_cpf, ''), 'sha256'), 'hex');
  v_minor boolean; v_ids uuid[]; v_chat jsonb; v_id uuid; v_token text; v_prev uuid[]; v_from date; v_err text[] := '{}';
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

  v_chat := private.reenroll_chat_route(v_ids, v_phone, v_name); -- 102
  if v_chat ? 'answer' then
    insert into private.reenroll_attempts(ident, ip, ok) values (v_ident, v_ip, true);
    return v_chat -> 'answer';
  end if;
  select array_agg(x::uuid) into v_ids from jsonb_array_elements_text(coalesce(v_chat -> 'ids', '[]'::jsonb)) x;
  -- Mesmo nome e nascimento de um(a) atleta ativo(a), mas com outro CPF e WhatsApp: provavelmente já é atleta da Apollo.
  -- Não abre sessão (nome + nascimento não identificam ninguém) e não cria outro cadastro.
  if v_ids is null and exists (select 1 from public.athletes a where a.is_active is true and a.birth_date = p_birth
       and private.reenroll_norm_name(a.full_name) = private.reenroll_norm_name(v_name)) then
    insert into private.reenroll_attempts(ident, ip, ok) values (v_ident, v_ip, false);
    return jsonb_build_object('ok', false, 'already', true, 'error', 'Já existe um(a) atleta da Apollo com esse nome e essa data de nascimento. Faça a rematrícula acima com o CPF ou o WhatsApp do cadastro, ou fale com a secretaria da Apollo.');
  end if;
  -- 131: já foi atleta da Apollo (cadastro inativo, ou o mesmo CPF do atleta em qualquer cadastro): não cria outro cadastro.
  -- A secretaria reativa o cadastro antigo e a volta segue pela rematrícula, com o histórico de 2026.
  if v_ids is null and exists (select 1 from public.athletes a
       where a.team_id is distinct from private.reenroll_new_team()
         and ((private.reenroll_digits(a.cpf) = v_cpf and (a.birth_date = p_birth or not v_minor)) -- menor: v_cpf é do responsável
              or (a.is_active is not true and a.birth_date = p_birth
                  and (private.reenroll_norm_name(a.full_name) = private.reenroll_norm_name(v_name)
                       or private.reenroll_digits(a.parent_cpf) = v_cpf
                       or private.reenroll_phone(a.phone) = v_phone or private.reenroll_phone(a.parent_phone) = v_phone)))) then
    insert into private.reenroll_attempts(ident, ip, ok) values (v_ident, v_ip, false);
    return jsonb_build_object('ok', false, 'already', true, 'error', 'Encontramos um cadastro anterior deste(a) atleta na Apollo. Para voltar, fale com a secretaria da Apollo: ela reativa o cadastro e a matrícula segue pela rematrícula, sem criar outro cadastro.');
  end if;
  -- 137: cada data errada com o CPF/WhatsApp de alguém criaria um rascunho; no máximo 3 rascunhos por dia para o mesmo CPF ou WhatsApp
  if (select count(*) from public.athletes x where x.raw_form_data ->> 'source' = 'matricula-do-zero' and x.created_at > now() - interval '1 day'
        and (private.reenroll_digits(coalesce(x.cpf, x.parent_cpf)) = v_cpf or private.reenroll_phone(coalesce(x.phone, x.parent_phone)) = v_phone)
        and not (x.birth_date = p_birth and private.reenroll_digits(coalesce(x.cpf, x.parent_cpf)) = v_cpf)) >= 3 then
    insert into private.reenroll_attempts(ident, ip, ok) values (v_ident, v_ip, false);
    return jsonb_build_object('ok', false, 'error', 'Muitas tentativas. Tente de novo amanhã ou fale com a secretaria da Apollo.');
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
end $function$;
