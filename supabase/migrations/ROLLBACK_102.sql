-- Desfaz a 102: a identificação e a matrícula do zero voltam a não olhar o chat
begin;
do $$
declare v_def text; v_start int; v_end int;
begin
  foreach v_def in array array[pg_get_functiondef('public.reenroll_start(text,date,text)'::regprocedure),
                               pg_get_functiondef('public.reenroll_start_new(text,date,text,text,text)'::regprocedure)] loop
    v_start := position(E'\n  v_chat := private.reenroll_chat_route(' in v_def);
    if v_start = 0 then continue; end if;
    v_end := position(E'jsonb_array_elements_text(coalesce(v_chat -> ''ids'', ''[]''::jsonb)) x;\n' in v_def);
    v_def := left(v_def, v_start - 1) || substr(v_def, v_end + length(E'jsonb_array_elements_text(coalesce(v_chat -> ''ids'', ''[]''::jsonb)) x;\n'));
    v_def := replace(replace(v_def, 'v_ids uuid[]; v_chat jsonb; v_others int;', 'v_ids uuid[]; v_others int;'), 'v_minor boolean; v_ids uuid[]; v_chat jsonb;', 'v_minor boolean; v_ids uuid[];');
    execute v_def;
  end loop;
end $$;
drop function if exists private.reenroll_chat_route(uuid[], text, text);
commit;
