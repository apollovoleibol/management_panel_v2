-- Verificação das migrações 066, 067 e 068 (SOMENTE LEITURA). Esperado: todas as linhas com ok = true.
select 'Escolinha D desativada nas ofertas' as item, exists (select 1 from public.reenroll_offers where key = 'escolinha-d-2x-2027' and not is_active) as ok
union all select 'ofertas ativas = 19 (Anexo I)', (select count(*) = 19 from public.reenroll_offers where is_active and season = 2027)
union all select 'Pré-equipe B: terça e quinta, 17h–18h', exists (select 1 from public.reenroll_offers where key = 'pre-equipe-b-2x-2027' and days = 'Terça e quinta' and time_label = '17h–18h')
union all select 'Sub-16/17 feminino: terça, quinta e sexta (3x)', exists (select 1 from public.reenroll_offers where key = 'sub-16-17-f-3x-2027' and days = 'Terça, quinta e sexta' and freq = '3x por semana')
union all select 'Aldrin 10h15–12h15 e Borman 12h15–14h15', (select count(*) = 2 from public.reenroll_offers where (key = 'aldrin-1x-2027' and time_label = '10h15–12h15') or (key = 'borman-1x-2027' and time_label = '12h15–14h15'))
union all select 'turmas novas ligadas a equipes', (select count(*) = 3 from public.reenroll_offers where key in ('sub-15-16-m-2x-2027', 'adulto-misto-2x-2027', 'adulto-misto-1x-2027') and team_id is not null)
union all select 'Sub-15/16 Masculino criada fora do agendamento (até a liberação)', (select count(*) = 1 from public.teams where name = 'Sub-15/16 Masculino' and available_for_booking is false)
union all select 'tabela team_season_schedules', to_regclass('public.team_season_schedules') is not null
union all select 'grade 2027 semeada (15 equipes ativas + Escolinha D inativa)', (select count(*) filter (where active) = 15 and count(*) filter (where not active) = 1 from public.team_season_schedules where season = 2027)
union all select 'toda oferta ativa tem grade 2027 na equipe', not exists (select 1 from public.reenroll_offers o where o.is_active and o.team_id is not null and not exists (select 1 from public.team_season_schedules s where s.team_id = o.team_id and s.season = 2027 and s.active))
union all select 'grade 2026 intocada (nenhuma linha de 2026 criada)', (select count(*) = 0 from public.team_season_schedules where season = 2026)
union all select 'private.team_grade existe', exists (select 1 from pg_proc where proname = 'team_grade' and pronamespace = 'private'::regnamespace)
union all select 'v2_trainings lê pela data', (select prosrc like '%team_grade%' from pg_proc where proname = 'v2_trainings' and pronamespace = 'private'::regnamespace)
union all select 'v2_grade_minutes lê pela data', (select prosrc like '%team_grade%' from pg_proc where proname = 'v2_grade_minutes' and pronamespace = 'private'::regnamespace)
union all select 'manager_pay_forecast lê pela data', (select prosrc like '%team_grade%' from pg_proc where proname = 'manager_pay_forecast' and pronamespace = 'public'::regnamespace)
union all select 'gatilho teams_grade_sync', exists (select 1 from pg_trigger where tgname = 'teams_grade_sync' and not tgisinternal)
union all select 'seasons: fim de 2026 e retorno de 2027', (select count(*) = 2 from public.seasons where (year = 2026 and trainings_until = '2026-12-12') or (year = 2027 and trainings_from = '2027-01-18'))
union all select 'season_rollover existe', exists (select 1 from pg_proc where proname = 'season_rollover' and pronamespace = 'public'::regnamespace)
union all select 'anon não executa season_rollover', not has_function_privilege('anon', 'public.season_rollover(smallint, boolean, boolean)', 'execute')
union all select 'toda equipe ativa tem oferta (quadro 2027 completo)', not exists (select 1 from public.teams t where t.is_active is true and not exists (select 1 from public.reenroll_offers o where o.team_id = t.id and o.is_active))
union all select 'anon lê as datas de treino do ciclo (chatbot)', has_column_privilege('anon', 'public.seasons', 'trainings_from', 'select') and not has_column_privilege('anon', 'public.seasons', 'grace_until', 'select')
union all select 'anon lê a grade (chatbot)', has_table_privilege('anon', 'public.team_season_schedules', 'select')
union all select 'anon não escreve a grade', not has_table_privilege('anon', 'public.team_season_schedules', 'insert');
-- Ensaio da virada (só lê; não aplica): select public.season_rollover(2027::smallint);
