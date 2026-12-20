-- Conferência da 134 (só leitura). Esperado: as 3 linhas com ok = true.
select 'tryouts sem política aberta' as item,
       not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'tryouts'
                   and (qual = 'true' or with_check = 'true')) as ok
union all
select 'match_scouts sem política aberta',
       not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'match_scouts'
                   and (qual = 'true' or with_check = 'true'))
union all
select 'match_scouts com política da equipe',
       exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'match_scouts'
               and policyname = 'v2_staff_match_scouts');
