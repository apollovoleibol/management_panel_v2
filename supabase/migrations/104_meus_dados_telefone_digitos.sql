-- 104 · "Meus dados" grava o telefone só com números (acompanha a 103)
-- Depois da 103 o cadastro guarda "41999990000". my_profile_save montava o valor novo formatado ("(41) 99999-0000") e
-- comparava com o gravado: toda gravação do contato acusaria troca de telefone sem ter mudado nada. Agora o valor novo
-- já vem só com números (private.reenroll_phone), igual ao que o banco guarda.
begin;
do $$
declare v_def text := pg_get_functiondef('public.my_profile_save'::regproc);
        v_old text := 'jsonb_build_object(k, private.reenroll_fmt_phone(f ->> k))';
        v_new text := 'jsonb_build_object(k, private.reenroll_phone(f ->> k)) /* 104 */';
begin
  if position(v_new in v_def) > 0 then return; end if;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception '104: trecho do telefone não encontrado em my_profile_save'; end if;
  execute replace(v_def, v_old, v_new);
end $$;
commit;
