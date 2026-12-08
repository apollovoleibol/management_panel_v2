-- Desfaz a 092: o servidor volta a exigir o contrato-2027-v1 e o Quadro-Resumo deixa de receber 'isento'.
-- Publicar junto o js/contrato-2027.js da v1, senão o formulário recusa o aceite ("O contrato foi atualizado").
begin;

create or replace function private.reenroll_contract() returns text
language sql immutable set search_path = '' as $$ select 'contrato-2027-v1'::text $$;

create or replace function private.reenroll_regulation() returns text
language sql immutable set search_path = '' as $$ select 'regulamento-atleta-2027-v1'::text $$;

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
revoke all on function private.reenroll_contract_data(public.reenrollments, boolean) from public, anon, authenticated;

-- Prazo da rematrícula / débitos de 2026: volta para 05/01/2027 (publicar junto o reenroll-debt.mjs antigo)
do $$
declare v_def text; v_new text;
begin
  if to_regprocedure('private.reenroll_debt_view(uuid)') is null then return; end if; -- banco sem a 070 (testes)
  select pg_get_functiondef('private.reenroll_debt_view(uuid)'::regprocedure) into v_def;
  v_new := replace(v_def, '''deadline'', ''2027-01-10''', '''deadline'', ''2027-01-05''');
  if v_new = v_def and position('''deadline'', ''2027-01-05''' in v_def) = 0 then
    raise exception 'reenroll_debt_view: prazo 2027-01-10 não encontrado';
  end if;
  execute v_new;
end $$;

commit;
