-- Desfaz a 127. Os arquivos de prévia (previews/...) ficam no bucket; originais já apagados não voltam.
begin;
drop trigger if exists marketing_post_publish on public.marketing_posts;
drop trigger if exists marketing_piece_media_guard on public.marketing_pieces;
drop function if exists private.marketing_post_publish_trg();
drop function if exists private.marketing_piece_media_guard();
drop function if exists public.marketing_set_preview(uuid, text[]);
drop function if exists public.marketing_mark_purged(uuid);
alter table public.marketing_pieces drop column if exists preview_paths, drop column if exists originals_expire_at, drop column if exists originals_purged_at;
update storage.buckets set file_size_limit = 52428800 where id = 'marketing';
commit;
