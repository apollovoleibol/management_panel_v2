-- 092 · Contrato 2027, versão v2 (js/contrato-2027.js)
--
-- O texto do contrato passou a refletir o que o sistema faz (revisão de 08/12/2026):
--   * taxa de rematrícula pelo Pix do Asaas, com confirmação automática (069/076), e débitos de 2026 quitados antes (070);
--   * matrícula de atleta novo, sem taxa e com a primeira mensalidade proporcional (058, item 2.7);
--   * janeiro pago em atraso = (plano − taxa) + 5%, como no motor (billing-reenroll.mjs);
--   * Pix Automático só "quando disponível"; reposição sem abatimento (4.5); isenção (4.11, migração 088);
--   * suspensão por atraso como faculdade (5.3); equipes competitivas indicadas no Anexo I.
--
-- Efeitos:
--   * private.reenroll_contract() passa a devolver 'contrato-2027-v2' e private.reenroll_regulation(), 'regulamento-atleta-2027-v2'. Quem aceitou a v1 volta a ter a etapa "contrato"
--     pendente (private.reenroll_missing) e aceita de novo no formulário. Rematrícula já concluída não é reaberta.
--   * private.reenroll_contract_data() passa a informar 'isento' (atleta isento, 088), para o Quadro-Resumo mostrar
--     "Isento(a)" no lugar da mensalidade e da taxa. A consulta é dinâmica para a função valer também onde a 088 não existe
--     (testes antigos); em produção a 088 já está aplicada.
--   * Prazo da rematrícula e da quitação dos débitos de 2026 passa de 05/01/2027 para 10/01/2027 (decisão de 08/12/2026):
--     private.reenroll_debt_view (070) é reescrita a partir da definição do banco, trocando só a data.
begin;

create or replace function private.reenroll_contract() returns text
language sql immutable set search_path = '' as $$ select 'contrato-2027-v2'::text $$;

-- O resumo financeiro do Regulamento (art. 5º) acompanhou o contrato: Pix Automático "quando disponível" e suspensão como faculdade
create or replace function private.reenroll_regulation() returns text
language sql immutable set search_path = '' as $$ select 'regulamento-atleta-2027-v2'::text $$;

create or replace function private.reenroll_contract_data(r public.reenrollments, p_image boolean) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a public.athletes; c jsonb := r.submitted -> 'cadastro'; o public.reenroll_offers; v_minor boolean; v_exempt boolean := false;
begin
  select * into a from public.athletes where id = r.athlete_id;
  select * into o from public.reenroll_offers where key = r.offer_key;
  v_minor := private.reenroll_is_minor(coalesce(nullif(c ->> 'birth_date', '')::date, a.birth_date));
  if to_regprocedure('private.athlete_exempt(uuid)') is not null then
    execute 'select private.athlete_exempt($1)' into v_exempt using r.athlete_id;
  end if;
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
    'imagem', p_image,
    'isento', v_exempt);
end $$;
revoke all on function private.reenroll_contract_data(public.reenrollments, boolean) from public, anon, authenticated;

-- Prazo da rematrícula / débitos de 2026: 05/01/2027 -> 10/01/2027 (igual a DEBT_DEADLINE em reenroll-debt.mjs)
do $$
declare v_def text; v_new text;
begin
  if to_regprocedure('private.reenroll_debt_view(uuid)') is null then return; end if; -- banco sem a 070 (testes)
  select pg_get_functiondef('private.reenroll_debt_view(uuid)'::regprocedure) into v_def;
  v_new := replace(v_def, '''deadline'', ''2027-01-05''', '''deadline'', ''2027-01-10''');
  if v_new = v_def and position('''deadline'', ''2027-01-10''' in v_def) = 0 then
    raise exception 'reenroll_debt_view: prazo 2027-01-05 não encontrado';
  end if;
  execute v_new;
end $$;

commit;
