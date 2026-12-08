-- Desfaz a 091: o contato de emergência volta a aceitar só o primeiro nome.
begin;
do $$
declare v_def text; v_new text;
begin
  select pg_get_functiondef(p.oid) into v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'reenroll_save';
  v_new := replace(v_def, 'elsif not private.reenroll_name_ok(f ->> ''emergency_name'') then
      v_err := v_err || ''Nome do contato de emergência: informe nome e sobrenome completos''::text;
    ', '');
  execute v_new;
end $$;
commit;
