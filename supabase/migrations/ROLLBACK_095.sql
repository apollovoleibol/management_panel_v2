-- Reversão da 095 (matrícula do zero). Desfaz as trocas feitas nas funções em uso, apaga rascunhos não concluídos e remove
-- as colunas. Matrículas do zero já concluídas ficam como atletas comuns (ativos, na equipe da turma).
begin;

do $$
declare v_def text; v_new text;
  pairs constant text[][] := array[
    array['public.reenroll_get(text)', '''id'', a.id, ''is_new'', coalesce(r.is_new, false),', '''id'', a.id,'],
    array['public.reenroll_save(text,uuid,text,jsonb)', ' and v is not null and not coalesce(r.is_new, false) then', ' and v is not null then'],
    array['public.reenroll_pay_context(text,uuid)', '''fee_cents'', private.reenroll_amount(r), ''is_new'', coalesce(r.is_new, false),', '''fee_cents'', private.reenroll_fee_cents(),'],
    array['public.reenroll_pay_paid(uuid,text,integer)', 'if p_value_cents < coalesce(private.reenroll_amount(r), private.reenroll_fee_cents()) then', 'if p_value_cents < private.reenroll_fee_cents() then'],
    array['public.reenroll_pay_paid(uuid,text,integer)', 'fee_paid_at = now(), fee_due_cents = p_value_cents,', 'fee_paid_at = now(),'],
    array['private.reenroll_contract_data(public.reenrollments,boolean)', '''isento'', v_exempt, ''novo'', coalesce(r.is_new, false))', '''isento'', v_exempt)']];
  i int;
begin
  for i in 1 .. array_length(pairs, 1) loop
    select pg_get_functiondef(pairs[i][1]::regprocedure) into v_def;
    v_new := replace(v_def, pairs[i][2], pairs[i][3]);
    if v_new <> v_def then execute v_new; end if;
  end loop;

  -- trechos de várias linhas
  select pg_get_functiondef('public.reenroll_save(text,uuid,text,jsonb)'::regprocedure) into v_def;
  v_new := regexp_replace(v_def, 'update public\.reenrollments set asaas_payment_id = case when coalesce\(r\.is_new, false\).*?end,\s*offer_key = o\.key',
                          'update public.reenrollments set offer_key = o.key');
  if v_new <> v_def then execute v_new; end if;

  select pg_get_functiondef('private.reenroll_finish_core(uuid)'::regprocedure) into v_def;
  v_new := regexp_replace(v_def, '\s*-- Matrícula do zero \(095\).*?end if;', '');
  if v_new <> v_def then execute v_new; end if;
end $$;

delete from public.reenrollments r using public.athletes a
 where a.id = r.athlete_id and r.is_new and r.status <> 'concluida' and a.team_id = '00000000-0000-4000-8000-000000002027';
delete from public.athletes a where a.team_id = '00000000-0000-4000-8000-000000002027' and a.is_active is not true
  and not exists (select 1 from public.reenrollments r where r.athlete_id = a.id);
drop function if exists public.reenroll_start_new(text, date, text, text, text);
drop function if exists private.reenroll_amount(public.reenrollments);
drop function if exists private.reenroll_new_team();
delete from public.teams t where t.id = '00000000-0000-4000-8000-000000002027'
  and not exists (select 1 from public.athletes a where a.team_id = t.id);
alter table public.reenrollments drop column if exists is_new, drop column if exists fee_due_cents;
commit;
