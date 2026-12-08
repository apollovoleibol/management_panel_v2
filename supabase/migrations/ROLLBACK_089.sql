-- Desfaz a 089: reenroll_get volta a não informar 'exempt'.
begin;
do $$
declare v_def text; v_new text;
begin
  select pg_get_functiondef('public.reenroll_get(text)'::regprocedure) into v_def;
  v_new := replace(v_def, '''debt'', private.reenroll_debt_view(a.id), ''exempt'', private.athlete_exempt(a.id),', '''debt'', private.reenroll_debt_view(a.id),');
  execute v_new;
end $$;
commit;
