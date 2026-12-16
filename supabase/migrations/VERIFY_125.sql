-- Confere a 125 (peça pronta e valor do trabalho) depois de aplicar. Todas as linhas devem vir com ok = true.
select 'colunas novas' as check, (select count(*) = 3 from information_schema.columns
  where table_schema = 'public' and table_name = 'marketing_pieces' and column_name in ('source', 'price_cents', 'in_campaign_fee')) as ok
union all select 'peças antigas ficaram como Estúdio', not exists (select 1 from public.marketing_pieces where source <> 'estudio')
union all select 'layout opcional', (select is_nullable = 'YES' from information_schema.columns
  where table_schema = 'public' and table_name = 'marketing_pieces' and column_name = 'template_id')
union all select 'regras novas', (select count(*) = 5 from pg_constraint where conrelid = 'public.marketing_pieces'::regclass
  and conname in ('marketing_pieces_source_check', 'marketing_pieces_price_check', 'marketing_pieces_campaign_fee_check', 'marketing_pieces_template_check', 'marketing_pieces_format_check'))
union all select 'trava exige valor', (select prosrc like '%Informe o valor do trabalho%' and prosrc like '%price_cents is distinct from old.price_cents%'
  from pg_proc where proname = 'marketing_piece_guard')
union all select 'bucket com 50 MB e .mov', (select file_size_limit = 52428800 and 'video/quicktime' = any(allowed_mime_types)
  from storage.buckets where id = 'marketing');
