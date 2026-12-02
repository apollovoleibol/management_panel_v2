-- VERIFICAÇÃO da 061. SOMENTE LEITURA. Esperado: ok = true em todas as linhas.
-- Rode como postgres (SQL Editor); has_column_privilege consulta os privilégios do papel informado.
select 'authenticated não lê payment_plan' as item, not has_column_privilege('authenticated', 'public.athletes', 'payment_plan', 'select') as ok
union all select 'authenticated não lê payment_bank', not has_column_privilege('authenticated', 'public.athletes', 'payment_bank', 'select')
union all select 'authenticated não grava payment_plan', not has_column_privilege('authenticated', 'public.athletes', 'payment_plan', 'insert') and not has_column_privilege('authenticated', 'public.athletes', 'payment_plan', 'update')
union all select 'authenticated não grava payment_bank', not has_column_privilege('authenticated', 'public.athletes', 'payment_bank', 'insert') and not has_column_privilege('authenticated', 'public.athletes', 'payment_bank', 'update')
union all select 'authenticated ainda lê as demais colunas (45)',
  (select count(*) from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'athletes'
     and c.column_name not in ('payment_plan', 'payment_bank')
     and has_column_privilege('authenticated', 'public.athletes', c.column_name, 'select')) = 45
union all select 'authenticated ainda grava as demais colunas (45)',
  (select count(*) from information_schema.columns c where c.table_schema = 'public' and c.table_name = 'athletes'
     and c.column_name not in ('payment_plan', 'payment_bank')
     and has_column_privilege('authenticated', 'public.athletes', c.column_name, 'insert')
     and has_column_privilege('authenticated', 'public.athletes', c.column_name, 'update')) = 45
union all select 'anon sem leitura das colunas financeiras', not has_column_privilege('anon', 'public.athletes', 'payment_plan', 'select') and not has_column_privilege('anon', 'public.athletes', 'payment_bank', 'select')
union all select 'cópia privada sem divergência',
  (select count(*) from public.athletes a left join public.v2_athlete_payment_settings s on s.athlete_id = a.id
    where s.athlete_id is null or s.payment_plan is distinct from a.payment_plan or s.payment_bank is distinct from a.payment_bank) = 0;
