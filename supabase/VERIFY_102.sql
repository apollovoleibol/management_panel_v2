-- Conferência da 102: as duas entradas da rematrícula consultam o chat e a auxiliar não é pública
select
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('reenroll_start', 'reenroll_start_new')
      and pg_get_functiondef(p.oid) like '%reenroll_chat_route(v_ids, v_phone,%') as entradas_com_chat,          -- esperado: 2
  has_function_privilege('anon', 'private.reenroll_chat_route(uuid[],text,text)', 'execute') as anon_executa;     -- esperado: false
