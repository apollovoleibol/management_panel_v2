-- 055 · Rematrícula 2027: vagas por dia de treino, escolha dos dias, Escolinha C 1x/2x, novos valores e rascunho da anamnese
--   * Cada turma tem 25 vagas POR DIA DE TREINO. Ocupa a vaga quem concluiu a rematrícula (status 'concluida').
--     Turmas com variações de frequência (Armstrong 1x/2x/3x, Escolinha C 1x/2x) dividem as vagas pelo slot_group.
--     O contador é só informativo: turma sem vaga continua podendo ser escolhida (a secretaria resolve caso a caso).
--   * Turmas com escolha de dias (day_pick): Armstrong 1x e 2x (segunda, quarta, sábado) e Escolinha C 1x (terça ou sexta).
--     Os dias escolhidos ficam em reenrollments.train_days, entram no contrato e aparecem no Huddle.
--   * Escolinha C passa a ter 1x (R$ 110,90) e 2x (R$ 179,90). Mensalidades de R$ 103,90 passam a R$ 104,90.
--   * Rascunho da anamnese: reenrollments.drafts guarda o que foi digitado e ainda não salvo (sem validação, não conta
--     como etapa feita). Some ao salvar a etapa, ao concluir e ao recusar a rematrícula. As respostas já salvas
--     voltam ao formulário (só para quem tem a sessão da família).
--   Os rótulos, dias e horários precisam bater com TURMAS_2027 em js/contrato-2027.js (o teste confere).
begin;

-- ─── Estrutura ─────────────────────────────────────────────────────────────
alter table public.reenroll_offers
  add column if not exists slot_group text,
  add column if not exists capacity smallint not null default 25 check (capacity > 0),
  add column if not exists day_options text[],
  add column if not exists day_pick smallint;
alter table public.reenrollments
  add column if not exists train_days text[],
  add column if not exists drafts jsonb;

-- ─── Escolinha C 1x e novos valores ────────────────────────────────────────
update public.reenroll_offers set sort = sort + 1 where sort >= 2 and key <> 'escolinha-c-1x'
  and not exists (select 1 from public.reenroll_offers where key = 'escolinha-c-1x');
insert into public.reenroll_offers (key, team_id, label, location, days, time_label, freq, fee_cents, sort)
select 'escolinha-c-1x', team_id, 'Escolinha C (1x por semana)', location, '1 dia à escolha: terça ou sexta', time_label, '1x por semana', 11090, 2
  from public.reenroll_offers where key = 'escolinha-c'
on conflict (key) do update set team_id = excluded.team_id, label = excluded.label, location = excluded.location, days = excluded.days,
  time_label = excluded.time_label, freq = excluded.freq, fee_cents = excluded.fee_cents, sort = excluded.sort, is_active = true;
update public.reenroll_offers set label = 'Escolinha C (2x por semana)', days = 'Terça e sexta', freq = '2x por semana', fee_cents = 17990, sort = 3
 where key = 'escolinha-c';
update public.reenroll_offers set fee_cents = 10490 where key in ('johnson', 'aldrin', 'borman', 'collins', 'hopper');

-- ─── Dias de treino, grupos de vagas e escolha de dias ─────────────────────
update public.reenroll_offers o set slot_group = v.grp, day_options = v.opts, day_pick = v.pick
from (values
  ('escolinha-b', 'escolinha-b', '{sab}'::text[], null::smallint),
  ('escolinha-c-1x', 'escolinha-c', '{ter,sex}', 1),
  ('escolinha-c', 'escolinha-c', '{ter,sex}', null),
  ('pre-equipe', 'pre-equipe', '{sab}', null),
  ('sub-17-18-m', 'sub-17-18-m', '{ter,qui}', null),
  ('sub-16-17-f', 'sub-16-17-f', '{ter,qui}', null),
  ('johnson', 'johnson', '{sab}', null),
  ('escolinha-d', 'escolinha-d', '{ter,sex}', null),
  ('pre-equipe-b', 'pre-equipe-b', '{ter,sex}', null),
  ('sub-15-16-f', 'sub-15-16-f', '{seg,qua}', null),
  ('aldrin', 'aldrin', '{sab}', null),
  ('borman', 'borman', '{sab}', null),
  ('collins', 'collins', '{sex}', null),
  ('hopper', 'hopper', '{qua}', null),
  ('armstrong-1x', 'armstrong', '{seg,qua,sab}', 1),
  ('armstrong-2x', 'armstrong', '{seg,qua,sab}', 2),
  ('armstrong', 'armstrong', '{seg,qua,sab}', null)
) as v(key, grp, opts, pick)
where o.key = v.key;
update public.reenroll_offers set slot_group = key where slot_group is null;

-- Dias que o(a) atleta ocupa: os escolhidos, ou todos os dias da turma
create or replace function private.reenroll_days_of(r public.reenrollments) returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(r.train_days, (select o.day_options from public.reenroll_offers o where o.key = r.offer_key), '{}') $$;

-- Vagas restantes por dia de cada turma: capacidade menos rematrículas concluídas do mesmo grupo naquele dia
create or replace function private.reenroll_vagas(o public.reenroll_offers) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(d, greatest(o.capacity - (
      select count(*) from public.reenrollments r join public.reenroll_offers ro on ro.key = r.offer_key
       where r.season = o.season and r.status = 'concluida' and ro.slot_group = o.slot_group
         and d = any (private.reenroll_days_of(r))), 0)), '{}'::jsonb)
  from unnest(coalesce(o.day_options, '{}')) d $$;

-- Dias escritos por extenso para o contrato e o Huddle
create or replace function private.reenroll_days_label(p text[]) returns text
language sql immutable set search_path = '' as $$
  select string_agg(case d when 'seg' then 'segunda' when 'ter' then 'terça' when 'qua' then 'quarta'
    when 'qui' then 'quinta' when 'sex' then 'sexta' when 'sab' then 'sábado' else d end, ', '
    order by array_position(array['seg','ter','qua','qui','sex','sab'], d))
  from unnest(p) d $$;

-- Itens que faltam: turma com escolha de dias (salva antes desta migração, por exemplo) só conta com os dias escolhidos
create or replace function private.reenroll_missing(r public.reenrollments) returns text[]
language sql stable set search_path = '' as $$
  select array_remove(array[
    case when r.id is null or not (r.steps ? 'cadastro') then 'cadastro' end,
    case when r.id is null or not (r.steps ? 'endereco') then 'endereco' end,
    case when r.id is null or not (r.steps ? 'saude') then 'saude' end,
    case when r.id is null or not (r.steps ? 'equipe') or r.offer_key is null
      or (r.train_days is null and exists (select 1 from public.reenroll_offers o where o.key = r.offer_key and o.day_pick is not null)) then 'equipe' end,
    case when r.id is null or not (r.steps ? 'termos') or r.contract_version is distinct from private.reenroll_contract() then 'termos' end,
    case when r.id is null or r.fee_path is null then 'pagamento' end
  ], null) $$;

-- Rascunho: some quando a etapa é salva ou quando a rematrícula é concluída ou recusada
create or replace function private.reenroll_drafts_cleanup() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status in ('concluida', 'declinada') then new.drafts := null;
  elsif new.drafts is not null and (new.steps ->> 'saude') is distinct from (old.steps ->> 'saude') then
    new.drafts := nullif(new.drafts - 'saude', '{}'::jsonb);
  end if;
  return new;
end $$;
drop trigger if exists reenroll_drafts_cleanup on public.reenrollments;
create trigger reenroll_drafts_cleanup before update on public.reenrollments
  for each row execute function private.reenroll_drafts_cleanup();

-- Guarda o rascunho de uma etapa (hoje, só a anamnese). Não valida nem marca a etapa como feita.
create or replace function public.reenroll_save_draft(p_token text, p_athlete uuid, p_step text, p_data jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare r public.reenrollments;
begin
  perform private.reenroll_require(p_token, p_athlete);
  if p_step is distinct from 'saude' then raise exception 'Etapa sem rascunho.' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text) > 20000 then
    raise exception 'Rascunho inválido.' using errcode = 'P0001';
  end if;
  r := private.reenroll_row(p_athlete);
  if r.status in ('concluida', 'declinada') then return jsonb_build_object('ok', false); end if;
  update public.reenrollments set drafts = coalesce(drafts, '{}'::jsonb) || jsonb_build_object(p_step, p_data) where id = r.id;
  return jsonb_build_object('ok', true);
end $$;

-- Dados que preenchem o contrato. Montados só no servidor, a partir do que foi salvo nesta rematrícula.
create or replace function private.reenroll_contract_data(r public.reenrollments, p_image boolean) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a public.athletes; c jsonb := r.submitted -> 'cadastro'; o public.reenroll_offers; v_minor boolean;
begin
  select * into a from public.athletes where id = r.athlete_id;
  select * into o from public.reenroll_offers where key = r.offer_key;
  v_minor := private.reenroll_is_minor(coalesce(nullif(c ->> 'birth_date', '')::date, a.birth_date));
  return jsonb_build_object(
    'minor', v_minor,
    'atleta', jsonb_strip_nulls(jsonb_build_object('name', private.reenroll_txt(c, 'full_name'), 'cpf', private.reenroll_fmt_cpf(nullif(c ->> 'cpf', '')),
      'rg', private.reenroll_txt(c, 'rg'), 'birth', private.reenroll_birth_br(c ->> 'birth_date'))),
    'contratante', jsonb_strip_nulls(case when v_minor
      then jsonb_build_object('name', private.reenroll_txt(c, 'parent_name'), 'cpf', private.reenroll_fmt_cpf(c ->> 'parent_cpf'), 'rg', private.reenroll_txt(c, 'parent_rg'),
        'email', lower(coalesce(private.reenroll_txt(c, 'parent_email'), private.reenroll_txt(c, 'email'))), 'phone', private.reenroll_fmt_phone(c ->> 'parent_phone'))
      else jsonb_build_object('name', private.reenroll_txt(c, 'full_name'), 'cpf', private.reenroll_fmt_cpf(c ->> 'cpf'), 'rg', private.reenroll_txt(c, 'rg'),
        'email', lower(private.reenroll_txt(c, 'email')), 'phone', private.reenroll_fmt_phone(c ->> 'phone')) end),
    'endereco', private.reenroll_addr(r.submitted -> 'endereco'),
    'turma', case when o.key is null then null else jsonb_build_object('key', o.key, 'label', o.label, 'location', o.location,
      'days', case when r.train_days is not null and o.day_pick is not null
        then initcap(left(private.reenroll_days_label(r.train_days), 1)) || substr(private.reenroll_days_label(r.train_days), 2) else o.days end,
      'time', o.time_label, 'freq', o.freq, 'fee_cents', o.fee_cents) end,
    'imagem', p_image);
end $$;

-- ─── Leitura para o formulário ─────────────────────────────────────────────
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
        'parent_phone', private.reenroll_fmt_phone(a.parent_phone), 'parent_email', a.parent_email),
      'reenrollment', case when r.id is null then null else jsonb_build_object(
        'status', r.status, 'steps', r.steps, 'team_2027_id', r.team_2027_id, 'team_note', r.team_note, 'offer_key', r.offer_key,
        'train_days', to_jsonb(r.train_days),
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
        'day_options', to_jsonb(o.day_options), 'day_pick', o.day_pick, 'vagas', private.reenroll_vagas(o)) order by o.sort)
      from public.reenroll_offers o where o.is_active and o.season = private.reenroll_season())
  );
end $$;

-- ─── Gravação de cada etapa ────────────────────────────────────────────────
create or replace function public.reenroll_save(p_token text, p_athlete uuid, p_step text, p_data jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  a public.athletes; r public.reenrollments; v_minor boolean; f jsonb; k text; v text; cur text;
  v_conf text[] := '{}'; v_changed text[] := '{}'; v_req text[]; v_err text[] := '{}';
  v_labels constant jsonb := '{"full_name":"Nome do(a) atleta","cpf":"CPF do(a) atleta","rg":"RG do(a) atleta","birth_date":"Data de nascimento","email":"E-mail","phone":"WhatsApp do(a) atleta","emergency_contact":"Contato de emergência","parent_name":"Nome do(a) responsável","parent_cpf":"CPF do(a) responsável","parent_rg":"RG do(a) responsável","parent_phone":"WhatsApp do(a) responsável","parent_email":"E-mail do(a) responsável"}';
  v_keys constant text[] := array['full_name','cpf','rg','birth_date','email','phone','parent_name','parent_cpf','parent_rg','parent_phone','parent_email'];
  q int; yn text; arr jsonb; n numeric; v_birth date; e jsonb; o public.reenroll_offers; v_em text; v_num text; v_days text[];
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
    update public.reenrollments set offer_key = o.key, team_2027_id = o.team_id, train_days = v_days,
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

-- ─── Huddle ────────────────────────────────────────────────────────────────
create or replace function public.reenroll_panel(p_season smallint default 2027) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_role text := private.reenroll_staff_role(); v_money boolean := private.reenroll_staff_role() in ('admin','finance');
begin
  if v_role is null then raise exception 'Sem permissão para acompanhar rematrículas.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', a.id, 'name', a.full_name, 'birth_date', a.birth_date, 'minor', private.reenroll_is_minor(a.birth_date),
      'team_id', a.team_id, 'team_2027_id', r.team_2027_id, 'team_note', r.team_note,
      'offer_key', r.offer_key, 'offer_label', o.label, 'train_days', private.reenroll_days_label(r.train_days),
      'contact_name', case when private.reenroll_is_minor(a.birth_date) then coalesce(a.parent_name, 'Responsável') else a.full_name end,
      'contact_phone', private.reenroll_fmt_phone(coalesce(case when private.reenroll_is_minor(a.birth_date) then a.parent_phone end, a.phone, a.parent_phone)),
      'status', coalesce(r.status, 'pendente'),
      'missing', to_jsonb(private.reenroll_missing(r)),
      'steps', coalesce(r.steps, '{}'::jsonb),
      'changed_fields', to_jsonb(coalesce(r.changed_fields, '{}')),
      'respondent', r.respondent_name,
      'image_consent', r.image_consent,
      'contract_version', r.contract_version, 'contract_at', r.consents ->> 'contrato',
      'fee_status', coalesce(r.fee_status, 'pendente'), 'fee_note', r.fee_note, 'fee_at', r.fee_uploaded_at,
      'fee_reviewed_at', r.fee_reviewed_at, 'fee_reviewed_by', r.fee_reviewed_by,
      'fee_path', case when v_money then r.fee_path end, 'fee_name', case when v_money then r.fee_name end,
      'atestado_path', case when v_role <> 'finance' then r.atestado_path end,
      'decline_reason', r.decline_reason, 'decline_note', r.decline_note, 'delete_requested', coalesce(r.delete_data_requested, false),
      'declined_at', r.declined_at, 'declined_by', r.declined_by, 'completed_at', r.completed_at, 'updated_at', r.updated_at
    ) order by a.full_name)
    from public.athletes a
    left join public.reenrollments r on r.athlete_id = a.id and r.season = p_season
    left join public.reenroll_offers o on o.key = r.offer_key
    where a.is_active is true
      and (private.v2_team_scope(a.team_id) or (r.team_2027_id is not null and private.v2_team_scope(r.team_2027_id)))), '[]'::jsonb);
end $$;

-- ─── Permissões ────────────────────────────────────────────────────────────
revoke execute on function public.reenroll_save_draft(text, uuid, text, jsonb) from public;
grant execute on function public.reenroll_save_draft(text, uuid, text, jsonb) to anon, authenticated;
revoke execute on function private.reenroll_days_of(public.reenrollments), private.reenroll_vagas(public.reenroll_offers) from public;

commit;
