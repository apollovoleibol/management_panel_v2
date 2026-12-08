-- 091 · Rematrícula: o contato de emergência também exige nome completo (nome e sobrenome)
--
-- Atleta e responsável já exigiam (private.reenroll_name_ok, 051). O contato de emergência só conferia "só letras", então
-- "Maria" passava. Agora precisa de nome e sobrenome, como os demais.
-- A função é reescrita a partir da definição que está no banco (só acrescenta uma condição), para não perder mudanças anteriores.
begin;

do $$
declare v_def text; v_new text; v_anchor constant text := 'elsif (f ->> ''emergency_name'') !~ ';
begin
  select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'reenroll_save';
  if v_def is null then raise exception 'reenroll_save não encontrada'; end if;
  if (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 then
    raise exception 'reenroll_save: ponto de inserção não encontrado (ou repetido)';
  end if;
  v_new := replace(v_def, v_anchor,
    'elsif not private.reenroll_name_ok(f ->> ''emergency_name'') then
      v_err := v_err || ''Nome do contato de emergência: informe nome e sobrenome completos''::text;
    ' || v_anchor);
  execute v_new;
end $$;

commit;
