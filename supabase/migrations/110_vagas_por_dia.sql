-- 110 · Vagas por dia de treino (10/12/2026)
--   Cada equipe tem 25 vagas por dia de treino (reenroll_offers.capacity). Ocupam a vaga, no ciclo:
--     * rematrícula concluída (atleta ativo);
--     * rematrícula em andamento que já escolheu a turma: reserva a vaga até o fim do prazo do ciclo (seasons.grace_until).
--       Matrícula do zero (is_new) acontece o ano todo: a reserva vale 7 dias desde a última alteração;
--     * matrícula pelo chat paga, ou aguardando pagamento há até 3 dias.
--   Os dias de cada um: os escolhidos (train_days, form.weekdays) ou, nos planos de dias fixos, todos os do plano.
--   Decisões do usuário (10/12): a vaga conta ao escolher o dia; plano de dias fixos com um dia lotado fica indisponível.
--   O limite passa a valer de verdade: reenroll_save (etapa da turma) e enroll_commit recusam dia lotado, com trava por equipe
--   (pg_advisory_xact_lock), para duas pessoas não levarem a última vaga ao mesmo tempo. Quem já tem a vaga pode salvar de novo.
begin;

-- Quantos atletas ocupam cada dia da semana (0 = domingo … 6 = sábado) de uma equipe no ciclo
create or replace function private.team_day_load(p_team uuid, p_season int, p_skip_reenroll uuid default null, p_skip_enroll uuid default null)
returns table(wd smallint, n int) language sql stable security definer set search_path = '' as $$
  with occ as (
    select private.wd_num(d) as wd
      from public.reenrollments r
      join public.reenroll_offers o on o.key = r.offer_key
      left join public.athletes a on a.id = r.athlete_id
      cross join lateral unnest(private.reenroll_days_of(r)) d
     where o.team_id = p_team and o.season = p_season and r.id is distinct from p_skip_reenroll
       and (coalesce(a.is_active, true) or r.status = 'em_andamento') -- matrícula do zero: atleta fica inativo até concluir (095)
       and (r.status = 'concluida'
            or (r.status = 'em_andamento' and r.steps ? 'equipe'
                and case when coalesce(r.is_new, false) then r.updated_at > now() - interval '7 days'
                         else current_date <= coalesce((select s.grace_until from public.seasons s where s.year = p_season), current_date) end))
    union all
    select w::smallint
      from public.enrollments e
      join public.athletes a on a.id = e.athlete_id
      cross join lateral jsonb_array_elements_text(case when jsonb_typeof(e.form -> 'weekdays') = 'array' then e.form -> 'weekdays' else '[]'::jsonb end) w
     where e.team_id = p_team and e.id is distinct from p_skip_enroll
       and extract(year from coalesce(a.joined_at, e.start_date))::int = p_season
       and (e.status = 'paid' or (e.status = 'awaiting_payment' and e.created_at > now() - interval '3 days'))
  )
  select wd, count(*)::int from occ where wd is not null group by wd $$;

create or replace function private.team_capacity(p_team uuid, p_season int) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(max(capacity), 25)::int from public.reenroll_offers where team_id = p_team and season = p_season $$;

-- Vagas restantes por dia da equipe: { "1": 12, "6": 0 } (dias de algum plano ativo do ciclo)
create or replace function private.team_day_free(p_team uuid, p_season int, p_skip_reenroll uuid default null, p_skip_enroll uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(d::text, greatest(private.team_capacity(p_team, p_season) - coalesce(l.n, 0), 0)), '{}'::jsonb)
    from (select distinct unnest(weekdays) d from public.reenroll_offers where team_id = p_team and season = p_season and is_active) ds
    left join private.team_day_load(p_team, p_season, p_skip_reenroll, p_skip_enroll) l on l.wd = ds.d $$;

-- Vagas de uma oferta da rematrícula (a tela lê pelos dias em texto): agora pela equipe inteira, com reservas e matrículas do chat
create or replace function private.reenroll_vagas(o public.reenroll_offers) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(d, coalesce((private.team_day_free(o.team_id, o.season) ->> private.wd_num(d)::text)::int, private.team_capacity(o.team_id, o.season))), '{}'::jsonb)
    from unnest(coalesce(o.day_options, '{}')) d $$;

-- Trava: os dias pedidos precisam de vaga (sem contar a própria rematrícula / matrícula)
create or replace function private.team_days_guard(p_team uuid, p_season int, p_days smallint[], p_skip_reenroll uuid default null, p_skip_enroll uuid default null, p_fixed boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare v_full smallint[]; v_cap int;
begin
  if p_team is null or coalesce(cardinality(p_days), 0) = 0 then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('vagas:' || p_team::text || ':' || p_season, 0));
  v_cap := private.team_capacity(p_team, p_season);
  select array_agg(d order by (d + 6) % 7) into v_full from unnest(p_days) d
   where v_cap <= coalesce((select l.n from private.team_day_load(p_team, p_season, p_skip_reenroll, p_skip_enroll) l where l.wd = d), 0);
  if coalesce(cardinality(v_full), 0) > 0 then
    raise exception '%', case when p_fixed
        then 'Esta opção está sem vagas: o treino de ' || private.reenroll_days_label(array(select private.wd_txt(x) from unnest(v_full) x)) || ' já tem ' || v_cap || ' atletas. Escolha outra opção ou fale com a secretaria.'
        else 'O treino de ' || private.reenroll_days_label(array(select private.wd_txt(x) from unnest(v_full) x)) || ' já tem ' || v_cap || ' atletas. Escolha outro dia.' end
      using errcode = 'P0001', hint = 'validation';
  end if;
end $$;

create or replace function private.reenroll_days_guard(o public.reenroll_offers, p_days text[], p_skip uuid)
returns void language sql security definer set search_path = '' as $$
  select private.team_days_guard(o.team_id, o.season, array(select private.wd_num(d) from unnest(coalesce(p_days, o.day_options)) d), p_skip, null, p_days is null) $$;

-- Para a função enroll (chave de serviço): vagas por dia da equipe no ciclo
create or replace function public.enroll_day_vagas(p_team uuid, p_season int) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('capacity', private.team_capacity(p_team, p_season), 'free', private.team_day_free(p_team, p_season)) $$;

-- Para a tela de Planos: ocupação por dia de cada equipe no ciclo
create or replace function public.billing_team_day_load(p_season int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.v2_can('billing','view') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  return coalesce((select jsonb_object_agg(t.team_id::text, jsonb_build_object('capacity', private.team_capacity(t.team_id, p_season), 'free', private.team_day_free(t.team_id, p_season)))
    from (select distinct team_id from public.reenroll_offers where season = p_season) t), '{}'::jsonb);
end $$;

revoke all on function private.team_day_load(uuid, int, uuid, uuid), private.team_capacity(uuid, int), private.team_day_free(uuid, int, uuid, uuid),
  private.team_days_guard(uuid, int, smallint[], uuid, uuid, boolean), private.reenroll_days_guard(public.reenroll_offers, text[], uuid) from public, anon, authenticated;
revoke all on function public.enroll_day_vagas(uuid, int) from public, anon, authenticated;
grant execute on function public.enroll_day_vagas(uuid, int) to service_role;
revoke all on function public.billing_team_day_load(int) from public, anon;
grant execute on function public.billing_team_day_load(int) to authenticated;

CREATE OR REPLACE FUNCTION public.reenroll_save(p_token text, p_athlete uuid, p_step text, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  perform private.reenroll_block_chat_enrolled(p_athlete); -- 101
  if r.status = 'concluida' then raise exception 'Esta rematrícula já foi concluída. Para alterar algum dado, fale com a secretaria.' using errcode = 'P0001'; end if;
  if r.status = 'declinada' then raise exception 'Você informou que não vai continuar em 2027. Reabra a rematrícula para continuar.' using errcode = 'P0001'; end if;
  p_data := coalesce(p_data, '{}'::jsonb);

  if p_step = 'cadastro' then
    f := coalesce(p_data -> 'fields', '{}'::jsonb);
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
      if nullif(btrim(coalesce(cur, '')), '') is not null and v is not null and not coalesce(r.is_new, false) then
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
    if private.reenroll_txt(f, 'emergency_name') is null or private.reenroll_txt(f, 'emergency_relation') is null or private.reenroll_txt(f, 'emergency_phone') is null then
      v_err := v_err || 'Contato de emergência: informe nome, parentesco e telefone'::text;
    elsif private.reenroll_phone(f ->> 'emergency_phone') is null then
      v_err := v_err || 'Telefone do contato de emergência inválido: use DDD + celular com 9 dígitos'::text;
    elsif not private.reenroll_name_ok(f ->> 'emergency_name') then
      v_err := v_err || 'Nome do contato de emergência: informe nome e sobrenome completos'::text;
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
    -- Vagas (110): 25 por treino da equipe. Mesma escolha que o atleta já tem: não confere de novo (a vaga é dele).
    if not (r.offer_key is not distinct from o.key and r.train_days is not distinct from v_days) then
      perform private.reenroll_days_guard(o, v_days, r.id);
    end if;
    v_pos := null;
    if exists (select 1 from public.teams t where t.id = o.team_id and t.competitive is true) then
      v_pos := nullif(btrim(p_data ->> 'position'), '');
      if v_pos is null or v_pos not in ('Levantador','Oposto','Líbero','Central','Ponteiro') then
        raise exception 'Escolha a posição em que joga: levantador, oposto, central, ponteiro ou líbero.' using errcode = 'P0001', hint = 'validation';
      end if;
    end if;
    update public.reenrollments set asaas_payment_id = case when coalesce(r.is_new, false) and r.fee_status <> 'aprovado' and r.offer_key is distinct from o.key then null else asaas_payment_id end,
      offer_key = o.key, team_2027_id = o.team_id, train_days = v_days, position = v_pos,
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
end $function$;

CREATE OR REPLACE FUNCTION public.enroll_commit(p_athlete jsonb, p_enrollment jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tryout uuid := nullif(p_enrollment ->> 'tryout_id', '')::uuid;
  v_allowed constant text[] := array['team_id','full_name','cpf','rg','birth_date','email','address','phone','emergency_contact',
    'parent_name','parent_cpf','parent_rg','parent_phone','parent_email','training_days','height','weight','joined_at','terms_accepted','raw_form_data',
    'anamnesis_restrictions','anamnesis_pain','anamnesis_fainting','anamnesis_posture','anamnesis_lesion','anamnesis_surgery',
    'anamnesis_deficiency','anamnesis_other_activities','anamnesis_eating_habits','anamnesis_meals_per_day','anamnesis_personal_history',
    'anamnesis_continuous_illness','anamnesis_diagnostics','anamnesis_family_history','anamnesis_medications','anamnesis_observations'];
  v_clean jsonb; v_athlete uuid; v_enrollment uuid;
begin
  if v_tryout is null then raise exception 'Agendamento obrigatório.' using errcode = 'P0001'; end if;
  perform 1 from public.tryouts where id = v_tryout and athlete_id is null for update;
  if not found then raise exception 'Este agendamento já tem cadastro ou não existe.' using errcode = 'P0001'; end if;
  select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) into v_clean from jsonb_each(p_athlete) as e(k, v) where k = any (v_allowed);
  -- Vagas (110): confere de novo na hora de gravar, com a trava da equipe (duas matrículas ao mesmo tempo não passam de 25)
  perform private.team_days_guard((v_clean ->> 'team_id')::uuid,
    coalesce(extract(year from (v_clean ->> 'joined_at')::date)::int, private.billing_enroll_season()),
    array(select x::smallint from jsonb_array_elements_text(case when jsonb_typeof(p_enrollment -> 'form' -> 'weekdays') = 'array' then p_enrollment -> 'form' -> 'weekdays' else '[]'::jsonb end) x));
  -- Colunas explícitas: o que não vem no JSON usa o padrão da tabela (id, created_at, is_active...), nunca NULL.
  insert into public.athletes(team_id, full_name, cpf, rg, birth_date, email, address, phone, emergency_contact, parent_name, parent_cpf, parent_rg, parent_phone, parent_email, training_days, height, weight, joined_at, terms_accepted, raw_form_data, anamnesis_restrictions, anamnesis_pain, anamnesis_fainting, anamnesis_posture, anamnesis_lesion, anamnesis_surgery, anamnesis_deficiency, anamnesis_other_activities, anamnesis_eating_habits, anamnesis_meals_per_day, anamnesis_personal_history, anamnesis_continuous_illness, anamnesis_diagnostics, anamnesis_family_history, anamnesis_medications, anamnesis_observations)
    select r.team_id, r.full_name, r.cpf, r.rg, r.birth_date, r.email, r.address, r.phone, r.emergency_contact, r.parent_name, r.parent_cpf, r.parent_rg, r.parent_phone, r.parent_email, r.training_days, r.height, r.weight, r.joined_at, r.terms_accepted, r.raw_form_data, r.anamnesis_restrictions, r.anamnesis_pain, r.anamnesis_fainting, r.anamnesis_posture, r.anamnesis_lesion, r.anamnesis_surgery, r.anamnesis_deficiency, r.anamnesis_other_activities, r.anamnesis_eating_habits, r.anamnesis_meals_per_day, r.anamnesis_personal_history, r.anamnesis_continuous_illness, r.anamnesis_diagnostics, r.anamnesis_family_history, r.anamnesis_medications, r.anamnesis_observations
    from jsonb_populate_record(null::public.athletes, v_clean) r
    returning id into v_athlete;
  insert into public.enrollments(tryout_id, athlete_id, team_id, status, respondent, google_email, payer_cpf, start_date, quote, first_cents,
      form, contract_version, contract_hash, accepted_at, accepted_meta)
    values (v_tryout, v_athlete, (v_clean ->> 'team_id')::uuid, 'awaiting_payment', p_enrollment ->> 'respondent', lower(p_enrollment ->> 'google_email'),
      p_enrollment ->> 'payer_cpf', (p_enrollment ->> 'start_date')::date, p_enrollment -> 'quote', (p_enrollment ->> 'first_cents')::integer,
      coalesce(p_enrollment -> 'form', '{}'::jsonb), p_enrollment ->> 'contract_version', p_enrollment ->> 'contract_hash', now(), p_enrollment -> 'accepted_meta')
    returning id into v_enrollment;
  -- Status próprio: não dispara a passagem manual da migração 039 (TECNOFIT).
  update public.tryouts set athlete_id = v_athlete, status = 'ENROLLED', updated_at = now() where id = v_tryout;
  return jsonb_build_object('enrollment_id', v_enrollment, 'athlete_id', v_athlete);
end $function$;

commit;
