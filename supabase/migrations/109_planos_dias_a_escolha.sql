-- 109 · Planos com dias à escolha (10/12/2026)
--   Na tela Mensalidades → Planos, os dias marcados passam a ser os dias em que o plano PODE treinar:
--     * tantos dias quanto a frequência = dias fixos (ex.: Armstrong 3x = segunda, quarta e sábado);
--     * mais dias que a frequência = o atleta escolhe quais, na matrícula e na rematrícula (ex.: Armstrong 1x = 1 entre
--       segunda, quarta e sábado). Grava day_options e day_pick, o mesmo formato que a rematrícula já usa desde a 055.
--   Antes, a tela exigia exatamente N dias e recusava salvar a Armstrong 1x e 2x, que já eram "à escolha" no banco.
--   Nada muda em preço, frequência ou atleta: a sincronização com a matrícula só troca rótulos quando o preço muda.
begin;

create or replace function private.wd_txt(d integer) returns text language sql immutable set search_path = '' as $$
  select (array['dom','seg','ter','qua','qui','sex','sab'])[d + 1] $$;
create or replace function private.wd_num(d text) returns smallint language sql immutable set search_path = '' as $$
  select (array_position(array['dom','seg','ter','qua','qui','sex','sab'], d) - 1)::smallint $$;

CREATE OR REPLACE FUNCTION public.billing_plans_save(p_season integer, p_team uuid, p_plans jsonb, p_sync_enrollment boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t public.teams; p jsonb; v_key text; v_freq int; v_days smallint[]; v_opts text[]; v_pick smallint; v_fee int; v_slug text; v_n int := 0; v_sort int;
begin
  if not private.v2_can('billing','edit') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  select * into t from public.teams where id = p_team;
  if t.id is null then raise exception 'Equipe não encontrada.' using errcode = '22023'; end if;
  if p_season not between 2026 and 2100 then raise exception 'Ciclo inválido.' using errcode = '22023'; end if;
  if jsonb_typeof(p_plans) is distinct from 'array' or jsonb_array_length(p_plans) > 12 then raise exception 'Lista de planos inválida.' using errcode = '22023'; end if;
  v_slug := trim(both '-' from regexp_replace(lower(translate(t.name, 'áàâãéêíóôõúüçÁÀÂÃÉÊÍÓÔÕÚÜÇ', 'aaaaeeiooouucAAAAEEIOOOUUC')), '[^a-z0-9]+', '-', 'g'));
  select coalesce(max(sort), 0) into v_sort from public.reenroll_offers where season = p_season;
  for p in select * from jsonb_array_elements(p_plans) loop
    v_freq := (p->>'freq')::int; v_fee := (p->>'fee_cents')::int;
    v_days := array(select distinct x::smallint from jsonb_array_elements_text(coalesce(p->'weekdays', '[]'::jsonb)) x order by 1);
    if v_freq is null or v_freq not between 1 and 7 then raise exception 'Frequência inválida.' using errcode = '22023'; end if;
    -- Dias marcados = dias em que o plano pode treinar. Igual à frequência: dias fixos. Mais dias que a frequência:
    -- o atleta escolhe quais (day_pick), na matrícula e na rematrícula. Menos dias que a frequência não fecha a conta.
    if cardinality(v_days) < v_freq or exists (select 1 from unnest(v_days) d where d not between 0 and 6) then
      raise exception 'O plano de %x por semana precisa de pelo menos % dia(s) da semana marcados.', v_freq, v_freq using errcode = '22023'; end if;
    v_opts := array(select private.wd_txt(d) from unnest(v_days) d order by (d + 6) % 7);
    v_pick := case when cardinality(v_days) > v_freq then v_freq end;
    if v_fee is null or v_fee < 500 or v_fee > 9999999 then raise exception 'Mensalidade inválida no plano de %x por semana.', v_freq using errcode = '22023'; end if;
    v_key := nullif(p->>'key', '');
    -- Proteção da rematrícula: a oferta já escolhida por alguma família (contrato assinado sobre ela) não muda de preço,
    -- dias nem frequência. Opção nova no ciclo da rematrícula é permitida: o Huddle a cria desativada, e a administração liga
    -- quando quiser que ela apareça para as famílias (o Anexo I do contrato é uma lista fixa; o quadro-resumo mostra a turma escolhida).
    if v_key is not null and exists (select 1 from public.reenrollments r where r.offer_key = v_key)
       and exists (select 1 from public.reenroll_offers o where o.key = v_key and (o.fee_cents <> v_fee or split_part(o.freq, 'x', 1)::int <> v_freq
         or coalesce(o.weekdays, '{}') <> v_days)) then
      raise exception 'O plano % já foi escolhido na rematrícula: preço, dias e frequência não podem mudar.', v_key using errcode = '22023'; end if;
    if v_key is not null then
      update public.reenroll_offers set freq = v_freq || 'x por semana', days = coalesce(nullif(p->>'days', ''), days), weekdays = v_days, day_options = v_opts, day_pick = v_pick,
        time_label = coalesce(nullif(trim(p->>'time_label'), ''), time_label), fee_cents = v_fee, is_active = coalesce((p->>'is_active')::boolean, true)
       where key = v_key and season = p_season and team_id = p_team;
      if not found then raise exception 'Plano % não pertence a esta equipe neste ciclo.', v_key using errcode = '22023'; end if;
    else
      v_key := v_slug || '-' || v_freq || 'x-' || p_season;
      while exists (select 1 from public.reenroll_offers where key = v_key) loop v_n := v_n + 1; v_key := v_slug || '-' || v_freq || 'x-' || p_season || '-' || v_n; end loop;
      v_sort := v_sort + 1;
      insert into public.reenroll_offers(key, season, team_id, label, location, days, weekdays, day_options, day_pick, slot_group, time_label, freq, fee_cents, sort, is_active)
      values (v_key, p_season, p_team, t.name, coalesce((select o.location from public.reenroll_offers o where o.team_id = p_team order by o.season desc limit 1), ''),
        coalesce(nullif(p->>'days', ''), ''), v_days, v_opts, v_pick,
        coalesce((select o.slot_group from public.reenroll_offers o where o.team_id = p_team and o.season = p_season and o.slot_group is not null limit 1), v_slug || '-' || p_season),
        coalesce(nullif(trim(p->>'time_label'), ''), 'A definir'), v_freq || 'x por semana', v_fee, v_sort, coalesce((p->>'is_active')::boolean, true));
    end if;
  end loop;
  -- Planos do ciclo da matrícula = os planos da equipe em todo o ecossistema (Manager App, chatbot, matrícula, cadastro de atletas):
  -- sempre sincroniza (p_sync_enrollment ficou só por compatibilidade da assinatura).
  if p_season = private.billing_enroll_season() then
    -- A matrícula escolhe pelo número de treinos: duas opções ativas com a mesma frequência na equipe deixariam o preço ambíguo
    if exists (select 1 from public.reenroll_offers where team_id = p_team and season = p_season and is_active group by split_part(freq, 'x', 1) having count(*) > 1) then
      raise exception 'Há duas opções ativas com a mesma frequência nesta equipe. A matrícula escolhe pelo número de treinos: desative uma delas.' using errcode = '22023'; end if;
    perform private.billing_sync_team_plans(p_team, p_season);
  end if;
  insert into public.billing_audit_log(env, actor, action, detail) values ('production', auth.uid(), 'plans', jsonb_build_object('season', p_season, 'team', p_team, 'plans', p_plans, 'sync', p_season = private.billing_enroll_season()));
  return (select coalesce(jsonb_agg(x), '[]'::jsonb) from jsonb_array_elements(public.billing_plans_list(p_season)) x where x->>'team_id' = p_team::text);
end $function$;

commit;
