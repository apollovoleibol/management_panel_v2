-- Desfaz a 125 (peça pronta e valor do trabalho). Apaga as peças prontas (sem layout) e os valores informados.
-- Os arquivos das peças prontas ficam no bucket; remova pelo painel do Storage se quiser.
begin;
delete from public.marketing_pieces where source = 'externa';
alter table public.marketing_pieces drop constraint if exists marketing_pieces_format_check;
alter table public.marketing_pieces add constraint marketing_pieces_format_check check (format in ('feed','story','square','carousel'));
alter table public.marketing_pieces drop constraint if exists marketing_pieces_template_check;
alter table public.marketing_pieces alter column template_id set not null;
alter table public.marketing_pieces drop constraint if exists marketing_pieces_campaign_fee_check;
alter table public.marketing_pieces drop constraint if exists marketing_pieces_price_check;
alter table public.marketing_pieces drop constraint if exists marketing_pieces_source_check;
alter table public.marketing_pieces drop column if exists in_campaign_fee, drop column if exists price_cents, drop column if exists source;

create or replace function private.marketing_piece_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_role text := private.v2_role();
begin
  if tg_op = 'INSERT' then
    new.approval_status := 'rascunho'; new.review_note := null;
    new.submitted_at := null; new.decided_by := null; new.decided_at := null;
    new.created_by := coalesce((select auth.uid()), new.created_by);
    return new;
  end if;
  new.updated_at := now();
  if new.approval_status is not distinct from old.approval_status then
    if old.approval_status in ('em_aprovacao','aprovada') and (
        new.title is distinct from old.title or new.template_id is distinct from old.template_id
        or new.format is distinct from old.format or new.slides is distinct from old.slides
        or new.meta is distinct from old.meta
        or new.campaign_id is distinct from old.campaign_id or new.export_paths is distinct from old.export_paths) then
      raise exception 'Peça em aprovação ou aprovada não pode ser editada. Crie uma nova versão.' using errcode = '23514';
    end if;
    new.review_note := old.review_note; new.submitted_at := old.submitted_at;
    new.decided_by := old.decided_by; new.decided_at := old.decided_at;
    return new;
  end if;
  if old.approval_status in ('rascunho','reprovada') and new.approval_status = 'em_aprovacao' then
    if v_role not in ('admin','marketing') then raise exception 'Sem permissão para enviar peças.' using errcode = '42501'; end if;
    if coalesce(array_length(new.export_paths, 1), 0) = 0 then
      raise exception 'Exporte as imagens da peça antes de enviar para aprovação.' using errcode = '23514'; end if;
    new.submitted_at := now(); new.review_note := null; new.decided_by := null; new.decided_at := null;
    insert into public.notifications (user_id, type, title, body, data)
    select a.id, 'marketing_review', 'Peça de marketing para aprovar',
           left(new.title, 100), jsonb_build_object('url', '/#/dashboard')
    from public.profiles a where a.role = 'admin' and a.is_active is true;
    return new;
  end if;
  if old.approval_status = 'em_aprovacao' and new.approval_status in ('aprovada','reprovada') then
    if v_role <> 'admin' then raise exception 'Somente administradores aprovam ou reprovam peças.' using errcode = '42501'; end if;
    if new.approval_status = 'reprovada' and length(trim(coalesce(new.review_note, ''))) < 3 then
      raise exception 'Informe o motivo da reprovação.' using errcode = '23514'; end if;
    new.decided_by := (select auth.uid()); new.decided_at := now();
    return new;
  end if;
  raise exception 'Mudança de status da peça não permitida (% → %).', old.approval_status, new.approval_status using errcode = '23514';
end; $$;
revoke all on function private.marketing_piece_guard() from public, anon;

update storage.buckets set file_size_limit = 15728640, allowed_mime_types = array['image/png','image/jpeg','image/webp','video/mp4']
 where id = 'marketing';
commit;
