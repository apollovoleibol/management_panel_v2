-- Desfaz a 101: tira a trava da matrícula pelo chat das três funções da rematrícula e apaga a auxiliar
begin;
do $$
declare
  v_guard constant text := '
  perform private.reenroll_block_chat_enrolled(p_athlete); -- 101';
  v_sig text; v_def text;
begin
  foreach v_sig in array array['public.reenroll_save(text,uuid,text,jsonb)', 'public.reenroll_pay_context(text,uuid)', 'private.reenroll_finish_core(uuid)'] loop
    select pg_get_functiondef(v_sig::regprocedure) into v_def;
    if position(v_guard in v_def) > 0 then execute replace(v_def, v_guard, ''); end if;
  end loop;
end $$;
drop function if exists private.reenroll_block_chat_enrolled(uuid);
commit;
