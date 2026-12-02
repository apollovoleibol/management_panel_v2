-- 062 · Rematrícula 2027: posição obrigatória nas equipes competitivas
--
-- NÃO APLICADA EM PRODUÇÃO. Quem se rematricula em uma equipe competitiva (teams.competitive) precisa informar a posição
-- (levantador, oposto, central, ponteiro ou líbero). Com ela, o técnico vê a composição da equipe no Manager App:
-- concentração, falta de atletas por posição e quais posições abrir para agendamento.
--   * reenrollments.position: posição escolhida na etapa "Turma 2027". Só é exigida (e guardada) quando a turma escolhida é de equipe competitiva.
--   * reenroll_save('equipe'): recusa a gravação sem posição válida. Equipe não competitiva continua sem posição.
--   * reenroll_missing: a etapa "equipe" fica pendente enquanto faltar a posição (rematrículas já feitas em equipe competitiva voltam a pedir).
--   * reenroll_get: devolve a posição da rematrícula, a posição atual do(a) atleta (preenche o formulário) e offers[].competitive.
--   * reenroll_finish: ao concluir, grava a posição em athletes.position.
-- As quatro funções abaixo são as versões atuais (055 e 051) com só essas mudanças. Ordem de publicação: formulário novo primeiro, esta migração depois.
begin;

alter table public.reenrollments add column if not exists position text;
alter table public.reenrollments drop constraint if exists reenrollments_position_check;
alter table public.reenrollments add constraint reenrollments_position_check check (position is null or position in ('Levantador','Oposto','Líbero','Central','Ponteiro'));

create or replace function private.reenroll_missing(r public.reenrollments) returns text[]
language sql stable set search_path = '' as $$
  select array_remove(array[
    case when r.id is null or not (r.steps ? 'cadastro') then 'cadastro' end,
    case when r.id is null or not (r.steps ? 'endereco') then 'endereco' end,
    case when r.id is null or not (r.steps ? 'saude') then 'saude' end,
    case when r.id is null or not (r.steps ? 'equipe') or r.offer_key is null
      or (r.train_days is null and exists (select 1 from public.reenroll_offers o where o.key = r.offer_key and o.day_pick is not null))
      or (r.position is null and exists (select 1 from public.reenroll_offers o join public.teams t on t.id = o.team_id where o.key = r.offer_key and t.competitive is true)) then 'equipe' end,
    case when r.id is null or not (r.steps ? 'termos') or r.contract_version is distinct from private.reenroll_contract() then 'termos' end,
    case when r.id is null or r.fee_path is null then 'pagamento' end
  ], null) $$;

create or replace function public.reenroll_get(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_ids uuid[] := private.reenroll_session_ids(p_token);
begin
  if cardinality(v_ids) = 0 then
    raise exception 'Sua sessão expirou. Identifique-se novamente para continuar.' using errcode = 'P0001', hint = 'session';
  end if;
  return jsonb_build_object(
    'season', private.reenroll_season(),
    'regulation', private.reenroll_regulation(),
    'contract', private.reenroll_contract(),
    'expires_at', (select s.expires_at from private.reenroll_sessions s where s.token_hash = private.reenroll_hash(p_token)),
    'athletes', (select jsonb_agg(jsonb_build_object(
      'id', a.id,
      'minor', private.reenroll_is_minor(a.birth_date),
      'team', jsonb_build_object('id', t.id, 'name', t.name),
      'data', jsonb_build_object('full_name', a.full_name, 'cpf', private.reenroll_fmt_cpf(a.cpf), 'rg', a.rg,
        'birth_date', a.birth_date, 'email', a.email, 'phone', private.reenroll_fmt_phone(a.phone),
        'emergency_contact', a.emergency_contact, 'parent_name', a.parent_name,
        'parent_cpf', private.reenroll_fmt_cpf(a.parent_cpf), 'parent_rg', a.parent_rg,
        'parent_phone', private.reenroll_fmt_phone(a.parent_phone), 'parent_email', a.parent_email, 'position', a.position),
      'reenrollment', case when r.id is null then null else jsonb_build_object(
        'status', r.status, 'steps', r.steps, 'team_2027_id', r.team_2027_id, 'team_note', r.team_note, 'offer_key', r.offer_key,
        'train_days', to_jsonb(r.train_days), 'position', r.position,
        'cadastro', r.submitted -> 'cadastro', 'confirmed', to_jsonb(r.confirmed_fields),
        -- Anamnese salva e rascunho voltam ao formulário só para a família (sessão validada acima)
        'saude', r.submitted -> 'saude', 'saude_draft', r.drafts -> 'saude',
        -- Endereço digitado NESTA rematrícula (o antigo, da ficha, nunca volta ao navegador)
        'endereco', private.reenroll_addr(r.submitted -> 'endereco'),
        'contract_version', r.contract_version, 'contract_hash', r.contract_hash, 'image_consent', r.image_consent,
        'contract_at', r.consents ->> 'contrato',
        'fee', jsonb_build_object('status', r.fee_status, 'name', r.fee_name, 'uploaded_at', r.fee_uploaded_at, 'note', r.fee_note, 'reviewed_at', r.fee_reviewed_at),
        'completed_at', r.completed_at, 'declined_at', r.declined_at, 'decline_reason', r.decline_reason) end
    ) order by a.full_name)
      from public.athletes a
      left join public.teams t on t.id = a.team_id
      left join public.reenrollments r on r.athlete_id = a.id and r.season = private.reenroll_season()
      where a.id = any (v_ids)),
    'teams', (select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name) order by t.name) from public.teams t where t.is_active is true),
    'offers', (select jsonb_agg(jsonb_build_object('key', o.key, 'team_id', o.team_id, 'label', o.label, 'location', o.location, 'days', o.days,
        'time', o.time_label, 'freq', o.freq, 'fee_cents', o.fee_cents, 'note', o.note,
        'day_options', to_jsonb(o.day_options), 'day_pick', o.day_pick, 'vagas', private.reenroll_vagas(o),
        'competitive', coalesce(t.competitive, false)) order by o.sort)
      from public.reenroll_offers o left join public.teams t on t.id = o.team_id where o.is_active and o.season = private.reenroll_season())
  );
end $$;

create or replace function public.reenroll_save(p_token text, p_athlete uuid, p_step text, p_data jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  a public.athletes; r public.reenrollments; v_minor boolean; f jsonb; k text; v text; cur text;
  v_conf text[] := '{}'; v_changed text[] := '{}'; v_req text[]; v_err text[] := '{}';
  v_labels constant jsonb := '{"full_name":"Nome do(a) atleta","cpf":"CPF do(a) atleta","rg":"RG do(a) atleta","birth_date":"Data de nascimento","email":"E-mail","phone":"WhatsApp do(a) atleta","emergency_contact":"Contato de emergência","parent_name":"Nome do(a) responsável","parent_cpf":"CPF do(a) responsável","parent_rg":"RG do(a) responsável","parent_phone":"WhatsApp do(a) responsável","parent_email":"E-mail do(a) responsável"}';
  v_keys constant text[] := array['full_name','cpf','rg','birth_date','email','phone','parent_name','parent_cpf','parent_rg','parent_phone','parent_email'];
  q int; yn text; arr jsonb; n numeric; v_birth date; e jsonb; o public.reenroll_offers; v_em text; v_num text; v_days text[]; v_pos text;
begin
  perform private.reenroll_require(p_token, p_athlete);
  select * into a from public.athletes where id = p_athlete;
  r := private.reenroll_row(p_athlete);
  if r.status = 'concluida' then raise exception 'Esta rematrícula já foi concluída. Para alterar algum dado, fale com a secretaria.' using errcode = 'P0001'; end if;
  if r.status = 'declinada' then raise exception 'Você informou que não vai continuar em 2027. Reabra a rematrícula para continuar.' using errcode = 'P0001'; end if;
  p_data := coalesce(p_data, '{}'::jsonb);

  if p_step = 'cadastro' then
    f := coalesce(p_data -> 'fields', '{}'::jsonb);
    -- Padroniza antes de comparar e validar
    foreach k in array array['full_name','parent_name','emergency_name'] loop
      if private.reenroll_txt(f, k) is not null then f := f || jsonb_build_object(k, private.reenroll_title(f ->> k)); end if;
    end loop;
    foreach k in array array['cpf','parent_cpf'] loop
      if private.reenroll_txt(f, k) is not null then f := f || jsonb_build_object(k, private.reenroll_fmt_cpf(f ->> k)); end if;
    end loop;
    foreach k in array array['phone','parent_phone','emergency_phone'] loop
      if private.reenroll_txt(f, k) is not null and private.reenroll_phone(f ->> k) is not null then f := f || jsonb_build_object(k, private.reenroll_fmt_phone(f ->> k)); end if;
    end loop;
    foreach k in array array['rg','parent_rg'] loop
      if private.reenroll_txt(f, k) is not null then f := f || jsonb_build_object(k, upper(regexp_replace(btrim(f ->> k), '\s+', '', 'g'))); end if;
    end loop;
    foreach k in array array['email','parent_email'] loop
      if private.reenroll_txt(f, k) is not null then f := f || jsonb_build_object(k, lower(btrim(f ->> k))); end if;
    end loop;
    begin
      v_birth := nullif(f ->> 'birth_date', '')::date;
    exception when others then v_birth := null; v_err := v_err || 'Data de nascimento inválida'::text;
    end;
    if v_birth is not null and v_birth not between '1930-01-01'::date and current_date - 3 * 365 then
      v_err := v_err || 'Data de nascimento inválida'::text;
    end if;
    v_minor := private.reenroll_is_minor(coalesce(v_birth, a.birth_date));
    -- Menor de idade pode não ter CPF nem RG: os documentos do responsável identificam o contrato
    v_req := case when v_minor
      then array['full_name','birth_date','email','parent_name','parent_cpf','parent_phone']
      else array['full_name','cpf','rg','birth_date','email','phone'] end;
    foreach k in array v_keys loop
      v := private.reenroll_txt(f, k);
      cur := case k when 'full_name' then a.full_name when 'cpf' then a.cpf when 'rg' then a.rg
        when 'birth_date' then a.birth_date::text when 'email' then a.email when 'phone' then a.phone
        when 'parent_name' then a.parent_name when 'parent_cpf' then a.parent_cpf when 'parent_rg' then a.parent_rg
        when 'parent_phone' then a.parent_phone when 'parent_email' then a.parent_email end;
      if v is null and k = any (v_req) then v_err := v_err || ('Preencha: ' || (v_labels ->> k)); continue; end if;
      if nullif(btrim(coalesce(cur, '')), '') is not null and v is not null then
        if private.reenroll_same(k, v, cur) or (k in ('full_name','parent_name') and lower(v) = lower(regexp_replace(btrim(cur), '\s+', ' ', 'g'))) then
          if not coalesce((p_data -> 'confirmed') ? k, false) then v_err := v_err || ('Confirme que está correto: ' || (v_labels ->> k)); end if;
          v_conf := v_conf || k;
        else v_changed := v_changed || k; end if;
      end if;
    end loop;
    if private.reenroll_txt(f, 'full_name') is not null and not private.reenroll_name_ok(f ->> 'full_name') then
      v_err := v_err || 'Nome do(a) atleta: informe nome e sobrenome completos, só com letras'::text; end if;
    if private.reenroll_txt(f, 'parent_name') is not null and not private.reenroll_name_ok(f ->> 'parent_name') then
      v_err := v_err || 'Nome do(a) responsável: informe nome e sobrenome completos, só com letras'::text; end if;
    if private.reenroll_txt(f, 'cpf') is not null and not private.reenroll_cpf_ok(f ->> 'cpf') then v_err := v_err || 'CPF do(a) atleta inválido'::text; end if;
    if private.reenroll_txt(f, 'parent_cpf') is not null and not private.reenroll_cpf_ok(f ->> 'parent_cpf') then v_err := v_err || 'CPF do(a) responsável inválido'::text; end if;
    if v_minor and private.reenroll_txt(f, 'cpf') is not null and private.reenroll_digits(f ->> 'cpf') = private.reenroll_digits(f ->> 'parent_cpf') then
      v_err := v_err || 'O CPF do(a) atleta e o do(a) responsável não podem ser iguais'::text; end if;
    foreach k in array array['phone','parent_phone'] loop
      if private.reenroll_txt(f, k) is not null and private.reenroll_phone(f ->> k) is null then v_err := v_err || ((v_labels ->> k) || ' inválido: use DDD + celular com 9 dígitos'); end if;
    end loop;
    foreach k in array array['email','parent_email'] loop
      if private.reenroll_txt(f, k) is not null and (f ->> k) !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_err := v_err || ((v_labels ->> k) || ' inválido'); end if;
    end loop;
    -- Contato de emergência: nome, parentesco e telefone
    if private.reenroll_txt(f, 'emergency_name') is null or private.reenroll_txt(f, 'emergency_relation') is null or private.reenroll_txt(f, 'emergency_phone') is null then
      v_err := v_err || 'Contato de emergência: informe nome, parentesco e telefone'::text;
    elsif private.reenroll_phone(f ->> 'emergency_phone') is null then
      v_err := v_err || 'Telefone do contato de emergência inválido: use DDD + celular com 9 dígitos'::text;
    elsif (f ->> 'emergency_name') !~ '^[A-Za-zÀ-ÖØ-öø-ÿ''’ -]+$' then
      v_err := v_err || 'Nome do contato de emergência: use só letras'::text;
    else
      v_em := (f ->> 'emergency_name') || ' (' || lower(btrim(f ->> 'emergency_relation')) || ') - ' || private.reenroll_fmt_phone(f ->> 'emergency_phone');
      f := f || jsonb_build_object('emergency_contact', v_em);
    end if;
    if cardinality(v_err) > 0 then raise exception '%', array_to_string(v_err, E'\n') using errcode = 'P0001', hint = 'validation'; end if;
    update public.reenrollments set submitted = submitted || jsonb_build_object('cadastro', f),
      confirmed_fields = v_conf, changed_fields = v_changed,
      respondent_relation = case when v_minor then 'responsavel' else 'atleta' end,
      respondent_name = case when v_minor then private.reenroll_txt(f, 'parent_name') else private.reenroll_txt(f, 'full_name') end,
      steps = (steps - 'termos') || jsonb_build_object('cadastro', now()), contract_version = null, updated_at = now() where id = r.id;

  elsif p_step = 'endereco' then
    e := p_data;
    v_num := upper(regexp_replace(coalesce(e ->> 'numero', ''), '\s+', '', 'g'));
    if v_num in ('SN', 'S/N', 'S.N', 'S.N.', 'SEMNUMERO', 'SEMNÚMERO') then v_num := 'S/N'; end if;
    foreach k in array array['cep','rua','bairro','cidade','uf'] loop
      if private.reenroll_txt(e, k) is null then v_err := v_err || ('Preencha o endereço: ' || k); end if;
    end loop;
    if v_num = '' then v_err := v_err || 'Preencha o número (ou S/N se não houver)'::text;
    elsif v_num <> 'S/N' and v_num !~ '^\d{1,6}[A-Z]?$' then v_err := v_err || 'Número inválido: use só o número (ex.: 120 ou 120A) ou S/N'::text; end if;
    if length(private.reenroll_digits(e ->> 'cep')) <> 8 then v_err := v_err || 'CEP inválido'::text; end if;
    if coalesce(e ->> 'uf', '') !~* '^[a-z]{2}$' then v_err := v_err || 'UF inválida'::text; end if;
    if cardinality(v_err) > 0 then raise exception '%', array_to_string(v_err, E'\n') using errcode = 'P0001', hint = 'validation'; end if;
    e := jsonb_build_object('cep', substr(private.reenroll_digits(e ->> 'cep'), 1, 5) || '-' || substr(private.reenroll_digits(e ->> 'cep'), 6, 3),
      'rua', private.reenroll_title(e ->> 'rua'), 'numero', v_num, 'complemento', coalesce(btrim(e ->> 'complemento'), ''),
      'bairro', private.reenroll_title(e ->> 'bairro'), 'cidade', private.reenroll_title(e ->> 'cidade'), 'uf', upper(e ->> 'uf'));
    update public.reenrollments set submitted = submitted || jsonb_build_object('endereco', e),
      steps = (steps - 'termos') || jsonb_build_object('endereco', now()), contract_version = null, updated_at = now() where id = r.id;

  elsif p_step = 'saude' then
    n := case when (p_data ->> 'estatura') ~ '^\d{2,3}$' then (p_data ->> 'estatura')::numeric end;
    if n is null or n not between 50 and 250 then v_err := v_err || 'Estatura inválida (em centímetros, só números)'::text; end if;
    n := case when (p_data ->> 'peso') ~ '^\d{1,3}([.,]\d)?$' then replace(p_data ->> 'peso', ',', '.')::numeric end;
    if n is null or n not between 10 and 250 then v_err := v_err || 'Peso inválido (em quilos)'::text; end if;
    foreach q in array array[1,2,5,6,7,8,11,14] loop
      yn := p_data ->> ('q' || q || '_yn');
      if yn is null or yn not in ('Sim','Não') then v_err := v_err || ('Responda a pergunta ' || q);
      elsif yn = 'Sim' and private.reenroll_txt(p_data, 'q' || q || '_text') is null then v_err := v_err || ('Detalhe a resposta da pergunta ' || q); end if;
    end loop;
    if coalesce(p_data ->> 'q3', '') not in ('Sim','Não') then v_err := v_err || 'Responda a pergunta 3'::text; end if;
    foreach q in array array[4,10,12,13] loop
      arr := p_data -> ('q' || q);
      if jsonb_typeof(arr) is distinct from 'array' or jsonb_array_length(arr) = 0 then v_err := v_err || ('Responda a pergunta ' || q); end if;
    end loop;
    if coalesce(p_data ->> 'q9', '') not in ('Adequada','Regular','Inadequada') then v_err := v_err || 'Responda a pergunta 9'::text; end if;
    if private.reenroll_txt(p_data, 'q9_1') is null then v_err := v_err || 'Responda a pergunta 9.1'::text; end if;
    if cardinality(v_err) > 0 then raise exception '%', array_to_string(v_err, E'\n') using errcode = 'P0001', hint = 'validation'; end if;
    update public.reenrollments set submitted = submitted || jsonb_build_object('saude', p_data || jsonb_build_object('peso', replace(p_data ->> 'peso', ',', '.'))),
      steps = steps || jsonb_build_object('saude', now()), updated_at = now() where id = r.id;

  elsif p_step = 'equipe' then
    select * into o from public.reenroll_offers where key = p_data ->> 'offer_key' and is_active and season = private.reenroll_season();
    if o.key is null then raise exception 'Escolha a turma para 2027.' using errcode = 'P0001', hint = 'validation'; end if;
    -- Dias de treino: obrigatórios só nas turmas com escolha (day_pick), exatamente day_pick dias diferentes da lista
    v_days := null;
    if o.day_pick is not null then
      if jsonb_typeof(p_data -> 'days') is distinct from 'array' then v_days := '{}';
      else select coalesce(array_agg(distinct d), '{}') into v_days from jsonb_array_elements_text(p_data -> 'days') d; end if;
      if cardinality(v_days) <> o.day_pick or not (v_days <@ o.day_options) then
        raise exception '%', case when o.day_pick = 1 then 'Escolha o dia de treino.' else 'Escolha ' || o.day_pick || ' dias de treino.' end
          using errcode = 'P0001', hint = 'validation';
      end if;
      v_days := array(select d from unnest(o.day_options) with ordinality t(d, i) where d = any (v_days) order by i);
    end if;
    -- Equipe competitiva: a posição é obrigatória (a comissão técnica monta a composição da equipe com ela)
    v_pos := null;
    if exists (select 1 from public.teams t where t.id = o.team_id and t.competitive is true) then
      v_pos := nullif(btrim(p_data ->> 'position'), '');
      if v_pos is null or v_pos not in ('Levantador','Oposto','Líbero','Central','Ponteiro') then
        raise exception 'Escolha a posição em que joga: levantador, oposto, central, ponteiro ou líbero.' using errcode = 'P0001', hint = 'validation';
      end if;
    end if;
    update public.reenrollments set offer_key = o.key, team_2027_id = o.team_id, train_days = v_days, position = v_pos,
      team_note = left(private.reenroll_txt(p_data, 'note'), 500),
      steps = (steps - 'termos') || jsonb_build_object('equipe', now()), contract_version = null, updated_at = now() where id = r.id;

  elsif p_step = 'termos' then
    foreach k in array array['contrato','dados','declaracao'] loop
      if coalesce((p_data ->> k)::boolean, false) is not true then v_err := v_err || ('Aceite necessário: ' || k); end if;
    end loop;
    if jsonb_typeof(p_data -> 'imagem') is distinct from 'boolean' then v_err := v_err || 'Escolha se autoriza ou não o uso de imagem'::text; end if;
    if coalesce(p_data ->> 'hash', '') !~ '^[0-9a-f]{64}$' then v_err := v_err || 'Abra o contrato antes de aceitar'::text; end if;
    if p_data ->> 'version' is distinct from private.reenroll_contract() then v_err := v_err || 'O contrato foi atualizado. Recarregue a página e leia a nova versão'::text; end if;
    if not (r.steps ? 'cadastro') or not (r.steps ? 'endereco') or r.offer_key is null then v_err := v_err || 'Complete os dados cadastrais, o endereço e a turma antes do contrato'::text; end if;
    if cardinality(v_err) > 0 then raise exception '%', array_to_string(v_err, E'\n') using errcode = 'P0001', hint = 'validation'; end if;
    update public.reenrollments set regulation_version = private.reenroll_regulation(), contract_version = private.reenroll_contract(),
      contract_hash = p_data ->> 'hash', image_consent = (p_data ->> 'imagem')::boolean,
      contract_data = private.reenroll_contract_data(r, (p_data ->> 'imagem')::boolean),
      consents = jsonb_build_object('contrato', now(), 'regulamento', now(), 'dados', now(), 'declaracao', now(),
        'imagem', jsonb_build_object('autoriza', (p_data ->> 'imagem')::boolean, 'em', now())),
      consent_meta = jsonb_build_object('ip', private.reenroll_client_ip(), 'ua', left(p_data ->> 'ua', 300)),
      steps = steps || jsonb_build_object('termos', now()), updated_at = now() where id = r.id;
  else
    raise exception 'Etapa desconhecida.' using errcode = 'P0001';
  end if;

  select * into r from public.reenrollments where id = r.id;
  return jsonb_build_object('ok', true, 'steps', r.steps, 'missing', to_jsonb(private.reenroll_missing(r)));
end $$;

create or replace function public.reenroll_finish(p_token text, p_athlete uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare r public.reenrollments; a public.athletes; c jsonb; h jsonb; v_missing text[];
begin
  perform private.reenroll_require(p_token, p_athlete);
  r := private.reenroll_row(p_athlete);
  if r.status = 'concluida' then return jsonb_build_object('ok', true, 'completed_at', r.completed_at); end if;
  if r.status = 'declinada' then raise exception 'Reabra a rematrícula para concluir.' using errcode = 'P0001'; end if;
  v_missing := private.reenroll_missing(r);
  if cardinality(v_missing) > 0 then
    raise exception 'Ainda falta: %', array_to_string(v_missing, ', ') using errcode = 'P0001', hint = 'missing';
  end if;
  select * into a from public.athletes where id = p_athlete;
  c := r.submitted -> 'cadastro'; h := r.submitted -> 'saude';

  update public.reenrollments set previous_data = jsonb_build_object(
      'full_name', a.full_name, 'cpf', a.cpf, 'rg', a.rg, 'birth_date', a.birth_date, 'email', a.email, 'phone', a.phone,
      'emergency_contact', a.emergency_contact, 'parent_name', a.parent_name, 'parent_cpf', a.parent_cpf, 'parent_rg', a.parent_rg,
      'parent_phone', a.parent_phone, 'parent_email', a.parent_email, 'address', a.address, 'height', a.height, 'weight', a.weight,
      'anamnesis', jsonb_build_object('restrictions', a.anamnesis_restrictions, 'pain', a.anamnesis_pain, 'fainting', a.anamnesis_fainting,
        'posture', a.anamnesis_posture, 'lesion', a.anamnesis_lesion, 'surgery', a.anamnesis_surgery, 'deficiency', a.anamnesis_deficiency,
        'other_activities', a.anamnesis_other_activities, 'eating_habits', a.anamnesis_eating_habits, 'meals_per_day', a.anamnesis_meals_per_day,
        'personal_history', a.anamnesis_personal_history, 'continuous_illness', a.anamnesis_continuous_illness,
        'diagnostics', a.anamnesis_diagnostics, 'family_history', a.anamnesis_family_history,
        'medications', a.anamnesis_medications, 'observations', a.anamnesis_observations))
    where id = r.id;

  update public.athletes set
    full_name = coalesce(private.reenroll_txt(c, 'full_name'), full_name),
    cpf = private.reenroll_fmt_cpf(nullif(c ->> 'cpf', '')),
    rg = private.reenroll_txt(c, 'rg'),
    birth_date = coalesce(nullif(c ->> 'birth_date', '')::date, birth_date),
    email = lower(private.reenroll_txt(c, 'email')),
    phone = private.reenroll_fmt_phone(c ->> 'phone'),
    emergency_contact = private.reenroll_txt(c, 'emergency_contact'),
    parent_name = private.reenroll_txt(c, 'parent_name'),
    parent_cpf = private.reenroll_fmt_cpf(c ->> 'parent_cpf'),
    parent_rg = private.reenroll_txt(c, 'parent_rg'),
    parent_phone = private.reenroll_fmt_phone(c ->> 'parent_phone'),
    parent_email = lower(private.reenroll_txt(c, 'parent_email')),
    address = private.reenroll_addr(r.submitted -> 'endereco'),
    height = h ->> 'estatura',
    weight = replace(h ->> 'peso', ',', '.'),
    anamnesis_restrictions = (h ->> 'q1_yn') || case when h ->> 'q1_yn' = 'Sim' then ': ' || (h ->> 'q1_text') else '' end,
    anamnesis_pain = (h ->> 'q2_yn') || case when h ->> 'q2_yn' = 'Sim' then ': ' || (h ->> 'q2_text') else '' end,
    anamnesis_fainting = h ->> 'q3',
    anamnesis_posture = (select string_agg(x, '|') from jsonb_array_elements_text(h -> 'q4') x),
    anamnesis_lesion = (h ->> 'q5_yn') || case when h ->> 'q5_yn' = 'Sim' then ': ' || (h ->> 'q5_text') else '' end,
    anamnesis_surgery = (h ->> 'q6_yn') || case when h ->> 'q6_yn' = 'Sim' then ': ' || (h ->> 'q6_text') else '' end,
    anamnesis_deficiency = (h ->> 'q7_yn') || case when h ->> 'q7_yn' = 'Sim' then ': ' || (h ->> 'q7_text') else '' end,
    anamnesis_other_activities = (h ->> 'q8_yn') || case when h ->> 'q8_yn' = 'Sim' then ': ' || (h ->> 'q8_text') else '' end,
    anamnesis_eating_habits = h ->> 'q9',
    anamnesis_meals_per_day = h ->> 'q9_1',
    anamnesis_personal_history = (select string_agg(x, '|') from jsonb_array_elements_text(h -> 'q10') x),
    anamnesis_continuous_illness = (h ->> 'q11_yn') || case when h ->> 'q11_yn' = 'Sim' then ': ' || (h ->> 'q11_text') else '' end,
    anamnesis_diagnostics = (select string_agg(x, '|') from jsonb_array_elements_text(h -> 'q12') x),
    anamnesis_family_history = (select string_agg(x, '|') from jsonb_array_elements_text(h -> 'q13') x),
    anamnesis_medications = (h ->> 'q14_yn') || case when h ->> 'q14_yn' = 'Sim' then ': ' || (h ->> 'q14_text') else '' end,
    anamnesis_observations = private.reenroll_txt(h, 'q15')
  where id = p_athlete;

  -- A posição informada fica na ficha do(a) atleta (base da composição da equipe no app do técnico)
  update public.athletes set position = r.position where id = p_athlete and r.position is not null;

  update public.reenrollments set status = 'concluida', completed_at = now(), updated_at = now() where id = r.id returning * into r;
  return jsonb_build_object('ok', true, 'completed_at', r.completed_at);
end $$;

commit;
