-- Desfaz a 090: o aviso volta a contar também os isentos.
begin;
do $$
declare v_def text; v_new text;
begin
  select pg_get_functiondef('private.ops_exceptions()'::regprocedure) into v_def;
  v_new := replace(v_def, 'and r.fee_path is distinct from ''isento'' and coalesce(r.fee_paid_at, r.updated_at) < now()', 'and coalesce(r.fee_paid_at, r.updated_at) < now()');
  execute v_new;
end $$;
commit;
