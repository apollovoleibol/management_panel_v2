-- Confere a 133 depois de aplicar. Todas as linhas devem vir com ok = true.
select 'colunas de horário feminino e masculino' as check, (select count(*) = 2 from information_schema.columns where table_schema = 'public' and table_name = 'peneira_days' and column_name in ('time_text_f', 'time_text_m')) as ok
union all select 'equipe edita os horários', has_table_privilege('authenticated', 'public.peneira_days', 'update')
union all select 'horário único antigo preservado', (select count(*) = 1 from information_schema.columns where table_schema = 'public' and table_name = 'peneira_days' and column_name = 'time_text');
