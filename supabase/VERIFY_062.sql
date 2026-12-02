-- Verificação da 062 (somente leitura). Esperado: todas as linhas com ok = true.
select 'coluna reenrollments.position' as item, exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'reenrollments' and column_name = 'position') as ok
union all select 'restrição das cinco posições', exists (select 1 from pg_constraint where conname = 'reenrollments_position_check')
union all select 'reenroll_save exige a posição', (select prosrc like '%Escolha a posição em que joga%' from pg_proc where proname = 'reenroll_save' and pronamespace = 'public'::regnamespace)
union all select 'reenroll_missing considera a posição', (select prosrc like '%r.position is null%' from pg_proc where proname = 'reenroll_missing' and pronamespace = 'private'::regnamespace)
union all select 'reenroll_get devolve competitive', (select prosrc like '%''competitive''%' from pg_proc where proname = 'reenroll_get' and pronamespace = 'public'::regnamespace)
union all select 'reenroll_finish grava athletes.position', (select prosrc like '%update public.athletes set position%' from pg_proc where proname = 'reenroll_finish' and pronamespace = 'public'::regnamespace);
