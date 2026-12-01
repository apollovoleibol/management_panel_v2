-- PRÉ-VERIFICAÇÃO das migrações 058, 059 e 060. SOMENTE LEITURA: pode ser colada no SQL Editor do Supabase de produção.
-- Cole o resultado de cada bloco; ele responde as dúvidas que não dá para resolver só com o código.

-- 1. Valores de status dos agendamentos em uso (confirma o que significa "aprovado": IN_REGISTRATION? APPROVED?)
select status, count(*) from public.tryouts group by 1 order by 2 desc;

-- 2. A coluna tryouts.status tem restrição de valores? (se tiver, 'ENROLLED' precisa ser incluído antes da 058)
select conname, pg_get_constraintdef(oid) from pg_constraint
 where conrelid = 'public.tryouts'::regclass and contype = 'c';

-- 3. Gatilhos atuais de tryouts (a migração 039 ainda passa o agendamento para TECNOFIT?)
select tgname, pg_get_triggerdef(oid) from pg_trigger where tgrelid = 'public.tryouts'::regclass and not tgisinternal order by 1;

-- 4. O que o papel anônimo pode fazer em tryouts, athletes e teams (define qual chave o Apps Script usa na prática)
select table_name, privilege_type, grantee from information_schema.role_table_grants
 where table_schema = 'public' and table_name in ('tryouts', 'athletes', 'teams', 'team_open_positions') and grantee in ('anon', 'authenticated')
 order by 1, 3, 2;
select schemaname, tablename, policyname, roles, cmd from pg_policies where tablename in ('tryouts', 'teams') order by 2, 3;

-- 5. Sigilo financeiro: quem lê payment_plan e payment_bank em athletes?
select grantee, privilege_type, column_name from information_schema.column_privileges
 where table_schema = 'public' and table_name = 'athletes' and column_name in ('payment_plan', 'payment_bank', 'cpf') and grantee in ('anon', 'authenticated')
 order by 3, 1;

-- 6. Formato dos planos das equipes (a matrícula lê "2x por semana - R$ 189,90 - ..." deste texto)
select t.name, p.available_payment_plans from public.v2_team_payment_plans p join public.teams t on t.id = p.team_id order by t.name;

-- 7. A restrição da auditoria de cobrança (a 058 a recria com 3 ações novas)
select conname, pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.billing_audit_log'::regclass and contype = 'c';

-- 8. Pré-requisitos já existentes: colunas e funções que a 058 e a 059 usam
select to_regclass('public.v2_athlete_access') as v2_athlete_access, to_regclass('public.billing_subscriptions') as billing_subscriptions,
       to_regclass('public.billing_payments') as billing_payments, to_regclass('public.team_coaches') as team_coaches,
       to_regprocedure('private.v2_role()') as v2_role, to_regprocedure('private.v2_can(text,text)') as v2_can,
       to_regprocedure('private.v2_team_scope(uuid)') as v2_team_scope, to_regprocedure('public.billing_portal_base_data()') as portal_base;
select column_name from information_schema.columns where table_schema = 'public' and table_name = 'athletes' and column_name in ('joined_at', 'created_at', 'is_active', 'training_days') order by 1;

-- 9. As migrações já estão aplicadas? (esperado: nada)
select to_regclass('public.enrollments') as enrollments, to_regclass('public.team_open_positions') as team_open_positions,
       (select count(*) from information_schema.columns where table_name = 'teams' and column_name = 'competitive') as teams_competitive,
       (select count(*) from information_schema.columns where table_name = 'billing_subscriptions' and column_name = 'not_before') as not_before;
