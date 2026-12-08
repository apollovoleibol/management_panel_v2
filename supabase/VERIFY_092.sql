-- Verificação da 092 (SOMENTE LEITURA). Esperado: todas as linhas com ok = true.
select 'servidor exige o contrato-2027-v2' as item, private.reenroll_contract() = 'contrato-2027-v2' as ok
union all select 'regulamento registrado como v2', private.reenroll_regulation() = 'regulamento-atleta-2027-v2'
union all select 'Quadro-Resumo recebe isento = true para atleta isento', coalesce((select bool_and((private.reenroll_contract_data(r, true) ->> 'isento')::boolean)
   from public.reenrollments r join public.v2_athlete_payment_settings s on s.athlete_id = r.athlete_id and s.exempt), true)
union all select 'Quadro-Resumo recebe isento = false para quem paga', coalesce((select bool_and(not (private.reenroll_contract_data(r, true) ->> 'isento')::boolean)
   from public.reenrollments r where not private.athlete_exempt(r.athlete_id)), true)
union all select 'prazo dos débitos de 2026 em 10/01/2027', position('''deadline'', ''2027-01-10''' in pg_get_functiondef('private.reenroll_debt_view(uuid)'::regprocedure)) > 0
union all select 'função interna fechada para anon e conta logada', not has_function_privilege('anon', 'private.reenroll_contract_data(public.reenrollments,boolean)', 'execute')
   and not has_function_privilege('authenticated', 'private.reenroll_contract_data(public.reenrollments,boolean)', 'execute');
-- Quem ainda está na v1 (aceitou antes da 092 e precisa aceitar de novo; concluída não reabre pelo formulário):
-- select r.status, r.contract_version, r.steps->>'termos' as aceite, a.full_name from public.reenrollments r join public.athletes a on a.id = r.athlete_id where r.contract_version is distinct from private.reenroll_contract() and r.contract_version is not null;
