-- Desfaz a 104: "Meus dados" volta a montar o telefone formatado
begin;
do $$
declare v_def text := pg_get_functiondef('public.my_profile_save'::regproc);
begin
  if position('/* 104 */' in v_def) = 0 then return; end if;
  execute replace(v_def, 'jsonb_build_object(k, private.reenroll_phone(f ->> k)) /* 104 */', 'jsonb_build_object(k, private.reenroll_fmt_phone(f ->> k))');
end $$;
commit;
