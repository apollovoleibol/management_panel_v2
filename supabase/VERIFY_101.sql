-- Conferência da 101: as três funções chamam a trava, a auxiliar não é pública e quem tem matrícula pelo chat aparece bloqueado
select
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname, p.proname) in (('public','reenroll_save'), ('public','reenroll_pay_context'), ('private','reenroll_finish_core'))
      and pg_get_functiondef(p.oid) like '%reenroll_block_chat_enrolled(p_athlete)%') as funcoes_com_trava,          -- esperado: 3
  has_function_privilege('anon', 'private.reenroll_block_chat_enrolled(uuid)', 'execute') as anon_executa,            -- esperado: false
  (select count(*) from public.enrollments e where e.status in ('awaiting_payment','paid')) as atletas_bloqueados;
