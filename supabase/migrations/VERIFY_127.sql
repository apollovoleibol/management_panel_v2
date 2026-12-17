-- Confere a 127 (arquivos leves) depois de aplicar. Todas as linhas devem vir com ok = true.
select 'colunas da prévia e do prazo' as check, (select count(*) = 3 from information_schema.columns where table_schema = 'public' and table_name = 'marketing_pieces' and column_name in ('preview_paths', 'originals_expire_at', 'originals_purged_at')) as ok
union all select 'gatilhos', (select count(*) = 2 from pg_trigger where tgname in ('marketing_piece_media_guard', 'marketing_post_publish'))
union all select 'funções da administração', (select count(*) = 2 from pg_proc where proname in ('marketing_set_preview', 'marketing_mark_purged') and prosecdef)
union all select 'anônimo não chama as funções', not has_function_privilege('anon', 'public.marketing_set_preview(uuid, text[])', 'execute') and not has_function_privilege('anon', 'public.marketing_mark_purged(uuid)', 'execute')
union all select 'bucket com até 20 MB', (select file_size_limit = 20971520 from storage.buckets where id = 'marketing')
union all select 'nenhuma peça com original apagado sem prévia', not exists (select 1 from public.marketing_pieces where originals_purged_at is not null and coalesce(array_length(preview_paths, 1), 0) = 0);
