-- 078 · Meus dados: atleta ou responsável mantém o cadastro pela Área do Atleta.
--   * Muda na hora, com histórico: contato (WhatsApp e e-mail), endereço, contato de emergência e ficha de saúde.
--   * Vai para aprovação no Huddle: nome, data de nascimento, CPF do atleta, nome e CPF do responsável (troca de responsável).
--   * Mesmas regras e formatos da rematrícula (funções private.reenroll_*), sempre no servidor.
--   * Enquanto a rematrícula 2027 está em andamento, o cadastro muda só por ela: a conclusão (reenroll_finish_core)
--     grava no atleta o que foi enviado no formulário e apagaria uma edição feita aqui no meio do caminho.
--   * Pagador alterado: billing_customers acompanha (nome, e-mail, WhatsApp) e fica marcado para o Asaas
--     (billing-reenroll envia a atualização). CPF de quem paga trocado com mensalidade ativa vira falha registrada.
--   * O técnico não lê o histórico (tem CPF e saúde). A Área do Atleta lê só o próprio, sem os valores.
begin;

alter table public.billing_customers
  add column if not exists sync_pending boolean not null default false,
  add column if not exists sync_error text,
  add column if not exists synced_at timestamptz;

create table if not exists public.v2_profile_changes (
  id bigserial primary key,
  athlete_id uuid not null references public.athletes(id) on delete cascade,
  section text not null check (section in ('contato', 'endereco', 'emergencia', 'saude', 'identificacao')),
  status text not null check (status in ('aplicado', 'pendente', 'aprovado', 'recusado', 'cancelado')),
  -- {campo: {"de": valor anterior, "para": valor novo}}
  changes jsonb not null default '{}'::jsonb check (jsonb_typeof(changes) = 'object'),
  requested_by uuid references auth.users(id) on delete set null,
  requested_name text,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_name text,
  reviewed_at timestamptz,
  review_note text,
  created_at timestamptz not null default now()
);
create index if not exists v2_profile_changes_athlete_idx on public.v2_profile_changes(athlete_id, created_at desc);
-- Um pedido de correção aberto por atleta: um novo substitui o anterior
create unique index if not exists v2_profile_changes_one_pending on public.v2_profile_changes(athlete_id) where status = 'pendente';
alter table public.v2_profile_changes enable row level security;
revoke all on public.v2_profile_changes from public, anon, authenticated;
revoke all on sequence public.v2_profile_changes_id_seq from public, anon, authenticated;

-- Quem aprova: administração, coordenação e atendimento (o técnico não vê CPF nem saúde)
create or replace function private.profile_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(private.v2_role() in ('admin', 'coordination', 'attendance'), false) $$;

-- Rematrícula 2027 em andamento: o cadastro muda só por ela
create or replace function private.profile_busy(p_athlete uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.reenrollments r where r.athlete_id = p_athlete
    and r.season = private.reenroll_season() and r.status = 'em_andamento') $$;

-- Quem paga, como em billing-reenroll (payerOf): o responsável quando há; senão o próprio atleta
create or replace function private.profile_payer(a public.athletes) returns jsonb
language sql immutable set search_path = '' as $$
  select case when btrim(coalesce(a.parent_name, '')) <> ''
    then jsonb_build_object('name', btrim(a.parent_name), 'doc', private.reenroll_digits(a.parent_cpf),
      'email', nullif(btrim(coalesce(a.parent_email, '')), ''), 'phone', nullif(private.reenroll_digits(a.parent_phone), ''))
    else jsonb_build_object('name', btrim(coalesce(a.full_name, '')), 'doc', private.reenroll_digits(a.cpf),
      'email', nullif(btrim(coalesce(a.email, '')), ''), 'phone', nullif(private.reenroll_digits(a.phone), '')) end $$;

-- Atualiza o cadastro do pagador (mesmo CPF) e marca para o Asaas quando já existe lá
create or replace function private.profile_payer_sync(p_payer jsonb) returns integer
language plpgsql volatile security definer set search_path = '' as $$
declare n integer;
begin
  if length(coalesce(p_payer ->> 'doc', '')) <> 11 then return 0; end if;
  update public.billing_customers c set name = p_payer ->> 'name', email = p_payer ->> 'email', phone = p_payer ->> 'phone',
      sync_pending = c.asaas_id is not null, sync_error = null
   where c.cpf_cnpj = p_payer ->> 'doc'
     and (c.name is distinct from p_payer ->> 'name' or c.email is distinct from p_payer ->> 'email' or c.phone is distinct from p_payer ->> 'phone');
  get diagnostics n = row_count;
  return n;
end $$;

-- Depois de mudar o atleta: acompanha o pagador; CPF de quem paga trocado com mensalidade ativa no CPF anterior vira falha registrada
create or replace function private.profile_after(p_before public.athletes, p_athlete uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare a public.athletes; v_old jsonb := private.profile_payer(p_before); v_new jsonb; v_open boolean := false;
begin
  select * into a from public.athletes where id = p_athlete;
  v_new := private.profile_payer(a);
  if v_new = v_old then return jsonb_build_object('payer_changed', false); end if;
  perform private.profile_payer_sync(v_new);
  if v_new ->> 'doc' is distinct from v_old ->> 'doc' then
    select exists (select 1 from public.billing_subscriptions s join public.billing_customers c on c.id = s.customer_id
      where s.athlete_id = p_athlete and s.status in ('pending', 'active', 'awaiting_choice', 'choosing')
        and c.cpf_cnpj is distinct from v_new ->> 'doc') into v_open;
    if v_open then
      insert into public.ops_events (kind, ref, detail)
        values ('payer_changed', a.full_name, 'Quem paga mudou de CPF, mas a mensalidade ativa continua no CPF anterior: troque o pagador em Mensalidades');
    end if;
  end if;
  return jsonb_build_object('payer_changed', true, 'doc_changed', v_new ->> 'doc' is distinct from v_old ->> 'doc', 'open_subscription', v_open);
end $$;

-- CPF mascarado na Área do Atleta: só os 2 últimos dígitos
create or replace function private.profile_mask_cpf(p text) returns text
language sql immutable set search_path = '' as $$
  select case when length(private.reenroll_digits(p)) = 11 then '***.***.***-' || right(private.reenroll_digits(p), 2) end $$;

create or replace function private.profile_requester() returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), nullif(btrim(u.raw_user_meta_data ->> 'name'), ''), u.email)
    from auth.users u where u.id = (select auth.uid()) $$;

-- Data da última revisão da ficha de saúde: Meus dados ou rematrícula concluída
create or replace function private.profile_health_at(p_athlete uuid) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select greatest(
    (select max(c.created_at) from public.v2_profile_changes c where c.athlete_id = p_athlete and c.section = 'saude' and c.status = 'aplicado'),
    (select max(r.completed_at) from public.reenrollments r where r.athlete_id = p_athlete and r.status = 'concluida')) $$;

-- ─── Área do Atleta: leitura ───
create or replace function public.my_profile(p_athlete uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a public.athletes; p public.v2_profile_changes; v_health timestamptz;
begin
  if not private.v2_portal_link(p_athlete) then raise exception 'Sem acesso a este cadastro.' using errcode = '42501'; end if;
  select * into a from public.athletes where id = p_athlete;
  select * into p from public.v2_profile_changes where athlete_id = p_athlete and status = 'pendente';
  v_health := private.profile_health_at(p_athlete);
  return jsonb_build_object(
    'minor', private.reenroll_is_minor(a.birth_date),
    'busy', private.profile_busy(p_athlete),
    'full_name', a.full_name, 'birth_date', a.birth_date, 'cpf', private.profile_mask_cpf(a.cpf),
    'parent_name', a.parent_name, 'parent_cpf', private.profile_mask_cpf(a.parent_cpf),
    'phone', a.phone, 'email', a.email, 'parent_phone', a.parent_phone, 'parent_email', a.parent_email,
    'address', a.address, 'emergency_contact', a.emergency_contact, 'height', a.height, 'weight', a.weight,
    'anamnesis', jsonb_build_object('q1', a.anamnesis_restrictions, 'q2', a.anamnesis_pain, 'q3', a.anamnesis_fainting,
      'q4', a.anamnesis_posture, 'q5', a.anamnesis_lesion, 'q6', a.anamnesis_surgery, 'q7', a.anamnesis_deficiency,
      'q8', a.anamnesis_other_activities, 'q9', a.anamnesis_eating_habits, 'q9_1', a.anamnesis_meals_per_day,
      'q10', a.anamnesis_personal_history, 'q11', a.anamnesis_continuous_illness, 'q12', a.anamnesis_diagnostics,
      'q13', a.anamnesis_family_history, 'q14', a.anamnesis_medications, 'q15', a.anamnesis_observations),
    'health_at', v_health,
    'health_due', v_health is not null and v_health < now() - interval '12 months',
    'pending', case when p.id is null then null else jsonb_build_object('created_at', p.created_at,
      'fields', (select jsonb_agg(k order by k) from jsonb_object_keys(p.changes) k)) end,
    'history', coalesce((select jsonb_agg(jsonb_build_object('section', c.section, 'status', c.status, 'at', c.created_at,
        'by', c.requested_name, 'fields', (select jsonb_agg(k order by k) from jsonb_object_keys(c.changes) k),
        'note', case when c.status = 'recusado' then c.review_note end) order by c.created_at desc)
      from (select * from public.v2_profile_changes where athlete_id = p_athlete and status <> 'cancelado' order by created_at desc limit 12) c), '[]'::jsonb));
end $$;

-- ─── Área do Atleta: gravação ───
create or replace function public.my_profile_save(p_athlete uuid, p_section text, p_data jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  a public.athletes; v_minor boolean; f jsonb := coalesce(p_data, '{}'::jsonb); v_err text[] := '{}'; v_new jsonb := '{}'::jsonb;
  v_changes jsonb := '{}'::jsonb; k text; v_cur text; v_val text; v_num text; v_birth date; q int; yn text; arr jsonb; n numeric;
  v_row bigint; v_after jsonb := '{}'::jsonb;
  v_lbl constant jsonb := '{"full_name":"Nome do(a) atleta","cpf":"CPF do(a) atleta","birth_date":"Data de nascimento","email":"E-mail","phone":"WhatsApp do(a) atleta","parent_name":"Nome do(a) responsável","parent_cpf":"CPF do(a) responsável","parent_phone":"WhatsApp do(a) responsável","parent_email":"E-mail do(a) responsável"}';
begin
  if not private.v2_portal_link(p_athlete) then raise exception 'Sem acesso a este cadastro.' using errcode = '42501'; end if;
  if private.profile_busy(p_athlete) then
    raise exception 'A rematrícula 2027 está em andamento: os dados mudam por ela. Conclua a rematrícula e, depois, atualize aqui.' using errcode = 'P0001', hint = 'busy';
  end if;
  select * into a from public.athletes where id = p_athlete for update;
  v_minor := private.reenroll_is_minor(a.birth_date);

  if p_section = 'contato' then
    -- Mesmos obrigatórios da rematrícula: e-mail sempre; WhatsApp do responsável (menor) ou do atleta (adulto).
    -- Sem responsável no cadastro, os campos do responsável não são gravados.
    foreach k in array array['phone', 'parent_phone'] loop
      if k = 'parent_phone' and btrim(coalesce(a.parent_name, '')) = '' then continue; end if;
      if private.reenroll_txt(f, k) is null then
        if (k = 'phone' and not v_minor) or (k = 'parent_phone' and v_minor) then v_err := v_err || ('Preencha: ' || (v_lbl ->> k)); end if;
        v_new := v_new || jsonb_build_object(k, null);
      elsif private.reenroll_phone(f ->> k) is null then v_err := v_err || ((v_lbl ->> k) || ' inválido: use DDD + celular com 9 dígitos');
      else v_new := v_new || jsonb_build_object(k, private.reenroll_fmt_phone(f ->> k)); end if;
    end loop;
    foreach k in array array['email', 'parent_email'] loop
      if k = 'parent_email' and btrim(coalesce(a.parent_name, '')) = '' then continue; end if;
      v_val := lower(private.reenroll_txt(f, k));
      if v_val is null and k = 'email' then v_err := v_err || 'Preencha: E-mail'::text;
      elsif v_val is not null and v_val !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_err := v_err || ((v_lbl ->> k) || ' inválido'); end if;
      v_new := v_new || jsonb_build_object(k, v_val);
    end loop;

  elsif p_section = 'endereco' then
    v_num := upper(regexp_replace(coalesce(f ->> 'numero', ''), '\s+', '', 'g'));
    if v_num in ('SN', 'S/N', 'S.N', 'S.N.', 'SEMNUMERO', 'SEMNÚMERO') then v_num := 'S/N'; end if;
    foreach k in array array['cep', 'rua', 'bairro', 'cidade', 'uf'] loop
      if private.reenroll_txt(f, k) is null then v_err := v_err || ('Preencha o endereço: ' || k); end if;
    end loop;
    if v_num = '' then v_err := v_err || 'Preencha o número (ou S/N se não houver)'::text;
    elsif v_num <> 'S/N' and v_num !~ '^\d{1,6}[A-Z]?$' then v_err := v_err || 'Número inválido: use só o número (ex.: 120 ou 120A) ou S/N'::text; end if;
    if length(private.reenroll_digits(f ->> 'cep')) <> 8 then v_err := v_err || 'CEP inválido'::text; end if;
    if coalesce(f ->> 'uf', '') !~* '^[a-z]{2}$' then v_err := v_err || 'UF inválida'::text; end if;
    if cardinality(v_err) = 0 then
      v_new := jsonb_build_object('address', private.reenroll_addr(jsonb_build_object(
        'cep', private.reenroll_digits(f ->> 'cep'), 'rua', private.reenroll_title(f ->> 'rua'), 'numero', v_num,
        'complemento', coalesce(btrim(f ->> 'complemento'), ''), 'bairro', private.reenroll_title(f ->> 'bairro'),
        'cidade', private.reenroll_title(f ->> 'cidade'), 'uf', upper(f ->> 'uf'))));
    end if;

  elsif p_section = 'emergencia' then
    if private.reenroll_txt(f, 'emergency_name') is null or private.reenroll_txt(f, 'emergency_relation') is null or private.reenroll_txt(f, 'emergency_phone') is null then
      v_err := v_err || 'Contato de emergência: informe nome, parentesco e telefone'::text;
    elsif private.reenroll_phone(f ->> 'emergency_phone') is null then
      v_err := v_err || 'Telefone do contato de emergência inválido: use DDD + celular com 9 dígitos'::text;
    elsif (f ->> 'emergency_name') !~ '^[A-Za-zÀ-ÖØ-öø-ÿ''’ -]+$' then
      v_err := v_err || 'Nome do contato de emergência: use só letras'::text;
    else
      v_new := jsonb_build_object('emergency_contact', private.reenroll_title(f ->> 'emergency_name') || ' (' || lower(btrim(f ->> 'emergency_relation')) || ') - '
        || private.reenroll_fmt_phone(f ->> 'emergency_phone'));
    end if;

  elsif p_section = 'saude' then
    -- Mesmas perguntas e validação da rematrícula (062); a gravação segue reenroll_finish_core (076)
    n := case when (f ->> 'estatura') ~ '^\d{2,3}$' then (f ->> 'estatura')::numeric end;
    if n is null or n not between 50 and 250 then v_err := v_err || 'Estatura inválida (em centímetros, só números)'::text; end if;
    n := case when (f ->> 'peso') ~ '^\d{1,3}([.,]\d)?$' then replace(f ->> 'peso', ',', '.')::numeric end;
    if n is null or n not between 10 and 250 then v_err := v_err || 'Peso inválido (em quilos)'::text; end if;
    foreach q in array array[1, 2, 5, 6, 7, 8, 11, 14] loop
      yn := f ->> ('q' || q || '_yn');
      if yn is null or yn not in ('Sim', 'Não') then v_err := v_err || ('Responda a pergunta ' || q);
      elsif yn = 'Sim' and private.reenroll_txt(f, 'q' || q || '_text') is null then v_err := v_err || ('Detalhe a resposta da pergunta ' || q); end if;
    end loop;
    if coalesce(f ->> 'q3', '') not in ('Sim', 'Não') then v_err := v_err || 'Responda a pergunta 3'::text; end if;
    foreach q in array array[4, 10, 12, 13] loop
      arr := f -> ('q' || q);
      if jsonb_typeof(arr) is distinct from 'array' or jsonb_array_length(arr) = 0 then v_err := v_err || ('Responda a pergunta ' || q); end if;
    end loop;
    if coalesce(f ->> 'q9', '') not in ('Adequada', 'Regular', 'Inadequada') then v_err := v_err || 'Responda a pergunta 9'::text; end if;
    if private.reenroll_txt(f, 'q9_1') is null then v_err := v_err || 'Responda a pergunta 9.1'::text; end if;
    if cardinality(v_err) = 0 then
      v_new := jsonb_build_object(
        'height', f ->> 'estatura', 'weight', replace(f ->> 'peso', ',', '.'),
        'anamnesis_restrictions', (f ->> 'q1_yn') || case when f ->> 'q1_yn' = 'Sim' then ': ' || btrim(f ->> 'q1_text') else '' end,
        'anamnesis_pain', (f ->> 'q2_yn') || case when f ->> 'q2_yn' = 'Sim' then ': ' || btrim(f ->> 'q2_text') else '' end,
        'anamnesis_fainting', f ->> 'q3',
        'anamnesis_posture', (select string_agg(x, '|') from jsonb_array_elements_text(f -> 'q4') x),
        'anamnesis_lesion', (f ->> 'q5_yn') || case when f ->> 'q5_yn' = 'Sim' then ': ' || btrim(f ->> 'q5_text') else '' end,
        'anamnesis_surgery', (f ->> 'q6_yn') || case when f ->> 'q6_yn' = 'Sim' then ': ' || btrim(f ->> 'q6_text') else '' end,
        'anamnesis_deficiency', (f ->> 'q7_yn') || case when f ->> 'q7_yn' = 'Sim' then ': ' || btrim(f ->> 'q7_text') else '' end,
        'anamnesis_other_activities', (f ->> 'q8_yn') || case when f ->> 'q8_yn' = 'Sim' then ': ' || btrim(f ->> 'q8_text') else '' end,
        'anamnesis_eating_habits', f ->> 'q9',
        'anamnesis_meals_per_day', btrim(f ->> 'q9_1'),
        'anamnesis_personal_history', (select string_agg(x, '|') from jsonb_array_elements_text(f -> 'q10') x),
        'anamnesis_continuous_illness', (f ->> 'q11_yn') || case when f ->> 'q11_yn' = 'Sim' then ': ' || btrim(f ->> 'q11_text') else '' end,
        'anamnesis_diagnostics', (select string_agg(x, '|') from jsonb_array_elements_text(f -> 'q12') x),
        'anamnesis_family_history', (select string_agg(x, '|') from jsonb_array_elements_text(f -> 'q13') x),
        'anamnesis_medications', (f ->> 'q14_yn') || case when f ->> 'q14_yn' = 'Sim' then ': ' || btrim(f ->> 'q14_text') else '' end,
        'anamnesis_observations', private.reenroll_txt(f, 'q15'));
    end if;

  elsif p_section = 'identificacao' then
    -- Pedido de correção: só os campos enviados; nada muda no cadastro até a aprovação
    if private.reenroll_txt(f, 'full_name') is not null then
      v_val := private.reenroll_title(f ->> 'full_name');
      if not private.reenroll_name_ok(v_val) then v_err := v_err || 'Nome do(a) atleta: informe nome e sobrenome completos, só com letras'::text;
      elsif v_val is distinct from a.full_name then v_changes := v_changes || jsonb_build_object('full_name', jsonb_build_object('de', a.full_name, 'para', v_val)); end if;
    end if;
    if private.reenroll_txt(f, 'birth_date') is not null then
      begin v_birth := (f ->> 'birth_date')::date; exception when others then v_birth := null; end;
      if v_birth is null or v_birth not between '1930-01-01'::date and current_date - 3 * 365 then v_err := v_err || 'Data de nascimento inválida'::text;
      elsif v_birth is distinct from a.birth_date then v_changes := v_changes || jsonb_build_object('birth_date', jsonb_build_object('de', a.birth_date, 'para', v_birth)); end if;
    end if;
    if private.reenroll_txt(f, 'cpf') is not null then
      if not private.reenroll_cpf_ok(f ->> 'cpf') then v_err := v_err || 'CPF do(a) atleta inválido'::text;
      elsif private.reenroll_digits(f ->> 'cpf') is distinct from private.reenroll_digits(a.cpf) then
        v_changes := v_changes || jsonb_build_object('cpf', jsonb_build_object('de', a.cpf, 'para', private.reenroll_fmt_cpf(f ->> 'cpf'))); end if;
    end if;
    if private.reenroll_txt(f, 'parent_name') is not null then
      v_val := private.reenroll_title(f ->> 'parent_name');
      if not private.reenroll_name_ok(v_val) then v_err := v_err || 'Nome do(a) responsável: informe nome e sobrenome completos, só com letras'::text;
      elsif v_val is distinct from a.parent_name then v_changes := v_changes || jsonb_build_object('parent_name', jsonb_build_object('de', a.parent_name, 'para', v_val)); end if;
    end if;
    if private.reenroll_txt(f, 'parent_cpf') is not null then
      if not private.reenroll_cpf_ok(f ->> 'parent_cpf') then v_err := v_err || 'CPF do(a) responsável inválido'::text;
      elsif private.reenroll_digits(f ->> 'parent_cpf') is distinct from private.reenroll_digits(a.parent_cpf) then
        v_changes := v_changes || jsonb_build_object('parent_cpf', jsonb_build_object('de', a.parent_cpf, 'para', private.reenroll_fmt_cpf(f ->> 'parent_cpf'))); end if;
    end if;
    -- Como ficaria o cadastro: menor sempre com responsável (nome e CPF); CPFs diferentes
    if cardinality(v_err) = 0 then
      v_birth := coalesce((v_changes -> 'birth_date' ->> 'para')::date, a.birth_date);
      if private.reenroll_is_minor(v_birth) and (btrim(coalesce(v_changes -> 'parent_name' ->> 'para', a.parent_name, '')) = ''
          or not private.reenroll_cpf_ok(coalesce(v_changes -> 'parent_cpf' ->> 'para', a.parent_cpf))) then
        v_err := v_err || 'Atleta menor de idade precisa de responsável com nome e CPF válidos'::text;
      end if;
      if private.reenroll_digits(coalesce(v_changes -> 'cpf' ->> 'para', a.cpf)) <> ''
         and private.reenroll_digits(coalesce(v_changes -> 'cpf' ->> 'para', a.cpf)) = private.reenroll_digits(coalesce(v_changes -> 'parent_cpf' ->> 'para', a.parent_cpf)) then
        v_err := v_err || 'O CPF do(a) atleta e o do(a) responsável não podem ser iguais'::text;
      end if;
    end if;
    if cardinality(v_err) = 0 and v_changes = '{}'::jsonb then v_err := v_err || 'Nenhum dado diferente do cadastro atual'::text; end if;
    if cardinality(v_err) > 0 then raise exception '%', array_to_string(v_err, E'\n') using errcode = 'P0001', hint = 'validation'; end if;
    update public.v2_profile_changes set status = 'cancelado' where athlete_id = p_athlete and status = 'pendente';
    insert into public.v2_profile_changes (athlete_id, section, status, changes, requested_by, requested_name)
      values (p_athlete, 'identificacao', 'pendente', v_changes, (select auth.uid()), private.profile_requester()) returning id into v_row;
    return jsonb_build_object('ok', true, 'pending', true, 'id', v_row, 'fields', (select jsonb_agg(x.key order by x.key) from jsonb_object_keys(v_changes) as x(key)));

  else
    raise exception 'Seção inválida.' using errcode = 'P0001';
  end if;

  if cardinality(v_err) > 0 then raise exception '%', array_to_string(v_err, E'\n') using errcode = 'P0001', hint = 'validation'; end if;

  -- Só o que mudou entra no histórico, com o valor anterior
  for k in select jsonb_object_keys(v_new) loop
    v_cur := to_jsonb(a) ->> k; v_val := v_new ->> k;
    if v_cur is distinct from v_val then v_changes := v_changes || jsonb_build_object(k, jsonb_build_object('de', v_cur, 'para', v_val)); end if;
  end loop;
  -- Ficha de saúde revisada sem mudança também conta como revisão (zera o prazo de 12 meses)
  if v_changes = '{}'::jsonb and p_section <> 'saude' then return jsonb_build_object('ok', true, 'changed', 0); end if;

  update public.athletes t set
    phone = case when v_changes ? 'phone' then v_new ->> 'phone' else t.phone end,
    email = case when v_changes ? 'email' then v_new ->> 'email' else t.email end,
    parent_phone = case when v_changes ? 'parent_phone' then v_new ->> 'parent_phone' else t.parent_phone end,
    parent_email = case when v_changes ? 'parent_email' then v_new ->> 'parent_email' else t.parent_email end,
    address = case when v_changes ? 'address' then v_new ->> 'address' else t.address end,
    emergency_contact = case when v_changes ? 'emergency_contact' then v_new ->> 'emergency_contact' else t.emergency_contact end,
    height = case when v_changes ? 'height' then v_new ->> 'height' else t.height end,
    weight = case when v_changes ? 'weight' then v_new ->> 'weight' else t.weight end,
    anamnesis_restrictions = case when v_changes ? 'anamnesis_restrictions' then v_new ->> 'anamnesis_restrictions' else t.anamnesis_restrictions end,
    anamnesis_pain = case when v_changes ? 'anamnesis_pain' then v_new ->> 'anamnesis_pain' else t.anamnesis_pain end,
    anamnesis_fainting = case when v_changes ? 'anamnesis_fainting' then v_new ->> 'anamnesis_fainting' else t.anamnesis_fainting end,
    anamnesis_posture = case when v_changes ? 'anamnesis_posture' then v_new ->> 'anamnesis_posture' else t.anamnesis_posture end,
    anamnesis_lesion = case when v_changes ? 'anamnesis_lesion' then v_new ->> 'anamnesis_lesion' else t.anamnesis_lesion end,
    anamnesis_surgery = case when v_changes ? 'anamnesis_surgery' then v_new ->> 'anamnesis_surgery' else t.anamnesis_surgery end,
    anamnesis_deficiency = case when v_changes ? 'anamnesis_deficiency' then v_new ->> 'anamnesis_deficiency' else t.anamnesis_deficiency end,
    anamnesis_other_activities = case when v_changes ? 'anamnesis_other_activities' then v_new ->> 'anamnesis_other_activities' else t.anamnesis_other_activities end,
    anamnesis_eating_habits = case when v_changes ? 'anamnesis_eating_habits' then v_new ->> 'anamnesis_eating_habits' else t.anamnesis_eating_habits end,
    anamnesis_meals_per_day = case when v_changes ? 'anamnesis_meals_per_day' then v_new ->> 'anamnesis_meals_per_day' else t.anamnesis_meals_per_day end,
    anamnesis_personal_history = case when v_changes ? 'anamnesis_personal_history' then v_new ->> 'anamnesis_personal_history' else t.anamnesis_personal_history end,
    anamnesis_continuous_illness = case when v_changes ? 'anamnesis_continuous_illness' then v_new ->> 'anamnesis_continuous_illness' else t.anamnesis_continuous_illness end,
    anamnesis_diagnostics = case when v_changes ? 'anamnesis_diagnostics' then v_new ->> 'anamnesis_diagnostics' else t.anamnesis_diagnostics end,
    anamnesis_family_history = case when v_changes ? 'anamnesis_family_history' then v_new ->> 'anamnesis_family_history' else t.anamnesis_family_history end,
    anamnesis_medications = case when v_changes ? 'anamnesis_medications' then v_new ->> 'anamnesis_medications' else t.anamnesis_medications end,
    anamnesis_observations = case when v_changes ? 'anamnesis_observations' then v_new ->> 'anamnesis_observations' else t.anamnesis_observations end
  where t.id = p_athlete;
  insert into public.v2_profile_changes (athlete_id, section, status, changes, requested_by, requested_name)
    values (p_athlete, p_section, 'aplicado', v_changes, (select auth.uid()), private.profile_requester());
  v_after := private.profile_after(a, p_athlete);
  return jsonb_build_object('ok', true, 'changed', (select count(*) from jsonb_object_keys(v_changes))) || v_after;
end $$;

-- Pedido antigo: o cadastro mudou depois do pedido (ex.: a rematrícula gravou dados novos)?
-- Devolve o nome do primeiro campo que não bate mais com o "de" do pedido, ou null.
create or replace function private.profile_stale(p_changes jsonb, a public.athletes) returns text
language sql immutable set search_path = '' as $$
  select case x.key when 'full_name' then 'nome do(a) atleta' when 'birth_date' then 'data de nascimento' when 'cpf' then 'CPF do(a) atleta'
           when 'parent_name' then 'nome do(a) responsável' when 'parent_cpf' then 'CPF do(a) responsável' else x.key end
  from jsonb_each(p_changes) x
  where case x.key
    when 'full_name' then lower(btrim(coalesce(x.value ->> 'de', ''))) <> lower(btrim(coalesce(a.full_name, '')))
    when 'parent_name' then lower(btrim(coalesce(x.value ->> 'de', ''))) <> lower(btrim(coalesce(a.parent_name, '')))
    when 'cpf' then private.reenroll_digits(x.value ->> 'de') <> private.reenroll_digits(a.cpf)
    when 'parent_cpf' then private.reenroll_digits(x.value ->> 'de') <> private.reenroll_digits(a.parent_cpf)
    when 'birth_date' then (x.value ->> 'de')::date is distinct from a.birth_date
    else false end
  order by x.key limit 1
$$;

-- ─── Huddle: pedidos para aprovar e mudanças recentes ───
create or replace function public.profile_changes_panel() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.profile_staff() then raise exception 'Somente administração, coordenação e atendimento aprovam dados.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'pending', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'athlete_id', a.id, 'name', a.full_name, 'team', t.name,
        'changes', c.changes, 'by', c.requested_name, 'at', c.created_at,
        -- "Hoje" é o cadastro de agora, não o do momento do pedido; stale = campo que mudou desde então
        'current', (select jsonb_object_agg(x.key, to_jsonb(a) -> x.key) from jsonb_object_keys(c.changes) as x(key)),
        'stale', private.profile_stale(c.changes, a),
        -- Data nova que muda a maioridade: o acesso de quem pediu pode mudar (responsável ↔ próprio atleta)
        'flips_age', c.changes ? 'birth_date' and private.reenroll_is_minor(a.birth_date) is distinct from private.reenroll_is_minor((c.changes -> 'birth_date' ->> 'para')::date),
        'payer_doc', (c.changes ? 'parent_cpf' and btrim(coalesce(a.parent_name, '')) <> '') or (c.changes ? 'cpf' and btrim(coalesce(a.parent_name, '')) = ''),
        'open_subscription', exists (select 1 from public.billing_subscriptions s where s.athlete_id = a.id and s.status in ('pending', 'active', 'awaiting_choice', 'choosing')))
        order by c.created_at)
      from public.v2_profile_changes c join public.athletes a on a.id = c.athlete_id left join public.teams t on t.id = a.team_id
      where c.status = 'pendente'), '[]'::jsonb),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', a.full_name, 'section', c.section, 'status', c.status,
        'fields', (select jsonb_agg(k order by k) from jsonb_object_keys(c.changes) k), 'by', coalesce(c.reviewed_name, c.requested_name), 'at', coalesce(c.reviewed_at, c.created_at))
        order by coalesce(c.reviewed_at, c.created_at) desc)
      from (select * from public.v2_profile_changes where status in ('aplicado', 'aprovado', 'recusado') and coalesce(reviewed_at, created_at) > now() - interval '30 days'
            order by coalesce(reviewed_at, created_at) desc limit 40) c join public.athletes a on a.id = c.athlete_id), '[]'::jsonb));
end $$;

create or replace function public.profile_change_review(p_id bigint, p_approve boolean, p_note text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare c public.v2_profile_changes; a public.athletes; v_name text; v_after jsonb := '{}'::jsonb; v_birth date; v_stale text;
begin
  if not private.profile_staff() then raise exception 'Somente administração, coordenação e atendimento aprovam dados.' using errcode = '42501'; end if;
  select * into c from public.v2_profile_changes where id = p_id for update;
  if c.id is null or c.status <> 'pendente' then raise exception 'Este pedido já foi tratado.' using errcode = 'P0001'; end if;
  select coalesce(nullif(btrim(full_name), ''), 'Equipe') into v_name from public.profiles where id = (select auth.uid());
  v_name := coalesce(v_name, 'Equipe');
  if not p_approve then
    if nullif(btrim(coalesce(p_note, '')), '') is null then raise exception 'Informe o motivo da recusa: a família vê esta resposta.' using errcode = 'P0001'; end if;
    update public.v2_profile_changes set status = 'recusado', reviewed_by = (select auth.uid()), reviewed_name = v_name, reviewed_at = now(),
      review_note = left(btrim(p_note), 300) where id = c.id;
    return jsonb_build_object('ok', true, 'status', 'recusado');
  end if;
  if private.profile_busy(c.athlete_id) then
    raise exception 'A rematrícula 2027 deste atleta está em andamento: ela gravaria por cima. Aprove depois que ela for concluída.' using errcode = 'P0001';
  end if;
  select * into a from public.athletes where id = c.athlete_id for update;
  -- Pedido feito sobre dados que já mudaram (ex.: a rematrícula gravou depois): aprovar desfaria a mudança mais nova
  v_stale := private.profile_stale(c.changes, a);
  if v_stale is not null then
    raise exception 'O cadastro mudou desde o pedido (%): recuse e peça para a família enviar de novo.', v_stale using errcode = 'P0001', hint = 'stale';
  end if;
  -- Revalida contra o cadastro de agora: menor com responsável, CPFs válidos e diferentes
  v_birth := coalesce((c.changes -> 'birth_date' ->> 'para')::date, a.birth_date);
  if private.reenroll_is_minor(v_birth) and (btrim(coalesce(c.changes -> 'parent_name' ->> 'para', a.parent_name, '')) = ''
      or not private.reenroll_cpf_ok(coalesce(c.changes -> 'parent_cpf' ->> 'para', a.parent_cpf))) then
    raise exception 'Atleta menor de idade precisa de responsável com nome e CPF válidos.' using errcode = 'P0001';
  end if;
  update public.athletes t set
    full_name = coalesce(c.changes -> 'full_name' ->> 'para', t.full_name),
    birth_date = coalesce((c.changes -> 'birth_date' ->> 'para')::date, t.birth_date),
    cpf = case when c.changes ? 'cpf' then c.changes -> 'cpf' ->> 'para' else t.cpf end,
    parent_name = case when c.changes ? 'parent_name' then c.changes -> 'parent_name' ->> 'para' else t.parent_name end,
    parent_cpf = case when c.changes ? 'parent_cpf' then c.changes -> 'parent_cpf' ->> 'para' else t.parent_cpf end
  where t.id = c.athlete_id;
  update public.v2_profile_changes set status = 'aprovado', reviewed_by = (select auth.uid()), reviewed_name = v_name, reviewed_at = now(),
    review_note = nullif(left(btrim(coalesce(p_note, '')), 300), '') where id = c.id;
  v_after := private.profile_after(a, c.athlete_id);
  return jsonb_build_object('ok', true, 'status', 'aprovado') || v_after;
end $$;

-- ─── Permissões ───
revoke all on function private.profile_staff(), private.profile_busy(uuid), private.profile_payer(public.athletes), private.profile_payer_sync(jsonb),
  private.profile_after(public.athletes, uuid), private.profile_mask_cpf(text), private.profile_requester(), private.profile_health_at(uuid),
  private.profile_stale(jsonb, public.athletes)
  from public, anon, authenticated;
revoke all on function public.my_profile(uuid), public.my_profile_save(uuid, text, jsonb), public.profile_changes_panel(),
  public.profile_change_review(bigint, boolean, text) from public, anon;
grant execute on function public.my_profile(uuid), public.my_profile_save(uuid, text, jsonb), public.profile_changes_panel(),
  public.profile_change_review(bigint, boolean, text) to authenticated;

commit;
