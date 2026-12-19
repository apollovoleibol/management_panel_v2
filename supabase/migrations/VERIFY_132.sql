-- Confere a 132 depois de aplicar. Todas as linhas devem vir com ok = true.
select 'colunas categoria, gênero e nível' as check, (select count(*) = 3 from information_schema.columns where table_schema = 'public' and table_name = 'peneira_inscricoes' and column_name in ('category', 'gender', 'level')) as ok
union all select 'equipe deixou de ser obrigatória', (select is_nullable = 'YES' from information_schema.columns where table_schema = 'public' and table_name = 'peneira_inscricoes' and column_name = 'team_name')
union all select 'toda inscrição tem categoria', not exists (select 1 from public.peneira_inscricoes where category is null)
union all select 'equipe lê a categoria', has_column_privilege('authenticated', 'public.peneira_inscricoes', 'category', 'select') and has_column_privilege('authenticated', 'public.peneira_inscricoes', 'level', 'select')
union all select 'equipe segue sem CPF', not has_column_privilege('authenticated', 'public.peneira_inscricoes', 'cpf', 'select');
