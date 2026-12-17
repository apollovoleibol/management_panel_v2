-- 127 · Arquivos leves no Estúdio de peças (plano gratuito do Supabase).
--   * o navegador reduz e comprime as imagens para até 5 MB antes de enviar; vídeo vai até 20 MB
--     (limite do bucket, que também barra qualquer arquivo maior que 20 MB);
--   * na aprovação, a administração gera uma prévia de até 500 KB de cada arquivo (vídeo: um quadro do vídeo);
--   * quando a peça é publicada (post ligado com status "publicado"), o original passa a ter prazo:
--     30 dias depois ele é apagado e fica só a prévia. Peça nunca publicada mantém o original;
--   * as colunas da prévia e do prazo só mudam pelas funções abaixo (marketing_set_preview e
--     marketing_mark_purged) ou pelo gatilho dos posts. Os arquivos em si são apagados pelo navegador
--     da administração (API do Storage), e a função só marca a peça como "original apagado".
begin;

alter table public.marketing_pieces add column if not exists preview_paths text[] not null default '{}';
alter table public.marketing_pieces add column if not exists originals_expire_at timestamptz;
alter table public.marketing_pieces add column if not exists originals_purged_at timestamptz;

-- ─── Trava das colunas de mídia: só pelas funções desta migração ───
create or replace function private.marketing_piece_media_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('apollo.mk_media', true), '') = '1' then return new; end if;
  if tg_op = 'INSERT' then
    new.preview_paths := '{}'; new.originals_expire_at := null; new.originals_purged_at := null;
    return new;
  end if;
  new.preview_paths := old.preview_paths;
  new.originals_expire_at := old.originals_expire_at;
  new.originals_purged_at := old.originals_purged_at;
  return new;
end; $$;
drop trigger if exists marketing_piece_media_guard on public.marketing_pieces;
create trigger marketing_piece_media_guard before insert or update on public.marketing_pieces
  for each row execute function private.marketing_piece_media_guard();

-- ─── Prévia gerada pela administração depois de aprovar ───
create or replace function public.marketing_set_preview(p_piece uuid, p_paths text[]) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.marketing_pieces%rowtype; x text;
begin
  if private.v2_role() <> 'admin' then raise exception 'Somente administradores geram a prévia.' using errcode = '42501'; end if;
  select * into p from public.marketing_pieces where id = p_piece for update;
  if not found or p.approval_status <> 'aprovada' then raise exception 'A prévia é só para peça aprovada.' using errcode = '23514'; end if;
  if p.originals_purged_at is not null then raise exception 'O original desta peça já foi apagado.' using errcode = '23514'; end if;
  if coalesce(array_length(p_paths, 1), 0) = 0 or array_length(p_paths, 1) > 10 then
    raise exception 'Prévia inválida.' using errcode = '23514'; end if;
  foreach x in array p_paths loop
    if x not like 'previews/' || p_piece::text || '/%' then raise exception 'Prévia inválida.' using errcode = '23514'; end if;
  end loop;
  perform set_config('apollo.mk_media', '1', true);
  update public.marketing_pieces set preview_paths = p_paths where id = p_piece;
  perform set_config('apollo.mk_media', '', true);
end; $$;

-- ─── Depois que o navegador apaga os originais, a peça fica só com a prévia ───
create or replace function public.marketing_mark_purged(p_piece uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.marketing_pieces%rowtype;
begin
  if private.v2_role() <> 'admin' then raise exception 'Somente administradores apagam originais.' using errcode = '42501'; end if;
  select * into p from public.marketing_pieces where id = p_piece for update;
  if not found or p.originals_purged_at is not null then return; end if;
  if p.originals_expire_at is null or p.originals_expire_at > now() or coalesce(array_length(p.preview_paths, 1), 0) = 0 then
    raise exception 'O original desta peça ainda não pode ser apagado.' using errcode = '23514'; end if;
  perform set_config('apollo.mk_media', '1', true);
  update public.marketing_pieces set originals_purged_at = now() where id = p_piece;
  perform set_config('apollo.mk_media', '', true);
end; $$;

-- ─── Prazo do original: 30 dias depois de publicada; volta a não ter prazo se nenhum post continuar publicado ───
create or replace function private.marketing_post_publish_trg() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_piece uuid;
begin
  foreach v_piece in array array_remove(array[new.piece_id, case when tg_op = 'UPDATE' then old.piece_id end], null) loop
    perform set_config('apollo.mk_media', '1', true);
    if exists (select 1 from public.marketing_posts m where m.piece_id = v_piece and m.status = 'publicado') then
      update public.marketing_pieces set originals_expire_at = now() + interval '30 days'
       where id = v_piece and approval_status = 'aprovada' and originals_expire_at is null and originals_purged_at is null;
    else
      update public.marketing_pieces set originals_expire_at = null
       where id = v_piece and originals_purged_at is null and originals_expire_at is not null;
    end if;
    perform set_config('apollo.mk_media', '', true);
  end loop;
  return null;
end; $$;
drop trigger if exists marketing_post_publish on public.marketing_posts;
create trigger marketing_post_publish after insert or update of status, piece_id on public.marketing_posts
  for each row execute function private.marketing_post_publish_trg();

revoke all on function private.marketing_piece_media_guard(), private.marketing_post_publish_trg() from public, anon;
revoke all on function public.marketing_set_preview(uuid, text[]), public.marketing_mark_purged(uuid) from public, anon;
grant execute on function public.marketing_set_preview(uuid, text[]), public.marketing_mark_purged(uuid) to authenticated;

-- ─── Bucket: nenhum arquivo acima de 20 MB (vídeo); imagens o navegador já reduz para até 5 MB ───
update storage.buckets set file_size_limit = 20971520 where id = 'marketing';

commit;
