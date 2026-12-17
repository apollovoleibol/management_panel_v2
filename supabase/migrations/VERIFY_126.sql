-- Confere a 126 (folha do Marketing) depois de aplicar. Todas as linhas devem vir com ok = true.
select 'modelo de pagamento' as check, (select count(*) = 0 from public.v2_coach_rates where pay_model not in ('coach','marketing')) as ok
union all select 'técnicos continuam como coach', not exists (select 1 from public.v2_coach_rates r join public.profiles p on p.id = r.coach_id where p.role = 'coach' and r.pay_model <> 'coach')
union all select 'tipos peça e campanha', (select pg_get_constraintdef(oid) like '%piece%campaign%' from pg_constraint where conname = 'v2_coach_items_kind_check')
union all select 'uma peça, um lançamento', (select count(*) = 2 from pg_indexes where indexname in ('v2_coach_items_piece_uidx', 'v2_coach_items_campaign_uidx'))
union all select 'campanha com responsável e valor', (select count(*) = 2 from information_schema.columns where table_schema = 'public' and table_name = 'marketing_campaigns' and column_name in ('assignee_id', 'fee_cents'))
union all select 'gatilhos', (select count(*) = 3 from pg_trigger where tgname in ('marketing_piece_payroll', 'marketing_campaign_payroll', 'marketing_campaign_fee_guard'))
union all select 'pagamento separa bônus e categoria', (select prosrc like '%Folha marketing%' and prosrc like '%v_model = ''coach''%' from pg_proc where proname = 'v2_record_coach_payout')
union all select 'uma só versão do pagamento', (select count(*) = 1 from pg_proc where proname = 'v2_record_coach_payout')
union all select 'funções novas', (select count(*) = 2 from pg_proc where proname in ('v2_pay_staff_candidates', 'v2_my_earnings') and prosecdef)
union all select 'uma única regra de tipo', (select count(*) = 1 from pg_constraint where conrelid = 'public.v2_coach_items'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%kind%')
union all select 'peças do Marketing aprovadas com valor estão na folha', not exists (select 1 from public.marketing_pieces m
  join public.v2_staff s on s.user_id = m.created_by and s.role = 'marketing'
  where m.approval_status = 'aprovada' and coalesce(m.price_cents, 0) > 0 and not m.in_campaign_fee
    and not exists (select 1 from public.v2_coach_items i where i.piece_id = m.id));
