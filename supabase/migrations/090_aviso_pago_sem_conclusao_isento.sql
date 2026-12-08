-- 090 · "Rematrícula paga sem conclusão" não vale para atleta isento (ver 088/089)
--
-- A taxa do isento entra como 'aprovada' sem ter sido paga (fee_path = 'isento'). O aviso da Central de avisos olha só
-- fee_status = 'aprovado' e dizia "a taxa foi paga" para quem ainda não terminou a rematrícula. Para o isento não há o que
-- cobrar; ele só precisa concluir as etapas. Quem gerou o Pix e não pagou continua fora do aviso (fee_status segue 'pendente').
-- A função é reescrita a partir da definição que está no banco (só acrescenta uma condição), para não perder mudanças anteriores.
begin;

do $$
declare v_def text; v_new text;
begin
  select pg_get_functiondef('private.ops_exceptions()'::regprocedure) into v_def;
  v_new := regexp_replace(v_def, 'and coalesce\(r\.fee_paid_at, r\.updated_at\) < now\(\)', 'and r.fee_path is distinct from ''isento'' and coalesce(r.fee_paid_at, r.updated_at) < now()');
  if v_new = v_def then raise exception 'ops_exceptions: ponto de inserção não encontrado'; end if;
  execute v_new;
end $$;

commit;
