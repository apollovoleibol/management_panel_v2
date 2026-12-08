-- 089 · Rematrícula do atleta isento (técnico ou equipe administrativa; ver 088)
--
-- reenroll_get passa a informar 'exempt' por atleta, para a tela da rematrícula mostrar "você é um membro isento" no lugar da
-- cobrança dos R$ 40,00 e deixar finalizar. O servidor já trata a taxa como aprovada (gatilho a_reenroll_exempt, 088).
-- A função é reescrita a partir da definição que está no banco (só acrescenta o campo), para não perder nenhuma mudança anterior.
-- Linhas de rematrícula que já existiam para atletas isentos são tocadas para o gatilho valer também para elas.
begin;

do $$
declare v_def text; v_new text;
begin
  select pg_get_functiondef('public.reenroll_get(text)'::regprocedure) into v_def;
  v_new := replace(v_def, '''debt'', private.reenroll_debt_view(a.id),', '''debt'', private.reenroll_debt_view(a.id), ''exempt'', private.athlete_exempt(a.id),');
  if v_new = v_def then raise exception 'reenroll_get: ponto de inserção não encontrado'; end if;
  execute v_new;
end $$;

update public.reenrollments r set updated_at = now()
 where private.athlete_exempt(r.athlete_id) and (r.fee_status is distinct from 'aprovado' or r.fee_path is null);

commit;
