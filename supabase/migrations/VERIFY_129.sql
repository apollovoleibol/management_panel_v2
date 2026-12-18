-- Confere a 129 (virada antecipada para 2027) depois de aplicar. Todas as linhas devem vir com ok = true.
select 'ciclo 2027 abre em 17/12/2026' as check, (select opens_on = date '2026-12-17' from public.seasons where year = 2027) as ok
union all select 'ciclo em andamento é 2027', private.current_season_year() = 2027
union all select 'treinos de 2026 até 16/12', (select trainings_until = date '2026-12-16' from public.seasons where year = 2026)
union all select 'sem treino da grade no recesso (17/12 a 15/01)', not exists (select 1 from private.v2_trainings('2026-12-17', '2027-01-15') where source = 'grade')
union all select 'treinos de 14 a 16/12 continuam', exists (select 1 from private.v2_trainings('2026-12-14', '2026-12-16'))
union all select 'treinos voltam em 16/01/2027', exists (select 1 from private.v2_trainings('2027-01-16', '2027-01-31'))
union all select 'sem aviso de véspera no recesso', not exists (select 1 from public.teams t, private.portal_team_slots(t.id, date '2026-12-19') where t.is_active)
union all select 'nenhuma tarefa aberta', not exists (select 1 from public.tasks where status in ('pending', 'in_progress'))
union all select 'tarefas canceladas guardadas para o rollback', (select count(*) >= 8 from private.virada_2027_tasks)
union all select 'chamadas liberadas a partir de 17/12', (select prosrc like '%opens_on%' from pg_proc where proname = 'manager_open_trainings' and pronamespace = 'public'::regnamespace);
