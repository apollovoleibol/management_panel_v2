-- PRÉ-VERIFICAÇÃO da 061. SOMENTE LEITURA.
-- 1) Quantas colunas tem athletes (esperado 47; a VERIFY_061 assume 45 fora as duas financeiras)
select count(*) as colunas from information_schema.columns where table_schema = 'public' and table_name = 'athletes';
-- 2) Visões que dependem de athletes (esperado: nenhuma; visão com security_invoker quebraria)
select distinct v.relname from pg_depend d join pg_rewrite r on r.oid = d.objid join pg_class v on v.oid = r.ev_class
 where d.refobjid = 'public.athletes'::regclass and v.relkind in ('v', 'm') and v.oid <> d.refobjid;
-- 3) Cópia privada igual aos valores legados (esperado 0)
select count(*) as divergencias from public.athletes a left join public.v2_athlete_payment_settings s on s.athlete_id = a.id
 where s.athlete_id is null or s.payment_plan is distinct from a.payment_plan or s.payment_bank is distinct from a.payment_bank;
