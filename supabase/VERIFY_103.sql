-- Conferência da 103: gatilho ativo e nenhum CPF ou telefone formatado no cadastro de atletas
select
  (select count(*) from pg_trigger where tgname = 'a_normalize_docs' and tgrelid = 'public.athletes'::regclass) as gatilho,          -- esperado: 1
  (select count(*) from public.athletes where cpf ~ '\D' or parent_cpf ~ '\D' or phone ~ '\D' or parent_phone ~ '\D') as formatados, -- esperado: 0
  (select count(*) from private.athletes_docs_before_103) as convertidos;
