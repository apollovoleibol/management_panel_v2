-- 125 · Estúdio de peças: peça pronta (feita fora do Estúdio) e valor do trabalho.
--   * marketing_pieces.source: 'estudio' (criada no editor) ou 'externa' (arquivos enviados prontos);
--     peça externa não tem layout, pode ser vídeo e a origem não muda depois de criada;
--   * price_cents: valor do trabalho informado por quem fez a peça, em centavos (0 = sem cobrança);
--     in_campaign_fee: a peça está incluída no valor combinado da campanha e não tem valor próprio;
--   * para enviar à aprovação é preciso informar o valor ou marcar "incluída na campanha";
--   * valor e arquivos ficam travados em aprovação e depois de aprovada, como os demais campos;
--   * bucket 'marketing': até 50 MB e vídeo .mov (celular), para receber reels prontos.
-- Fase 1 da proposta docs/2026-12-16-folha-funcionarios.md. A folha de pagamento lê estes campos na fase 2.
begin;

alter table public.marketing_pieces
  add column if not exists source text not null default 'estudio',
  add column if not exists price_cents integer,
  add column if not exists in_campaign_fee boolean not null default false;

alter table public.marketing_pieces drop constraint if exists marketing_pieces_source_check;
alter table public.marketing_pieces add constraint marketing_pieces_source_check check (source in ('estudio','externa'));
alter table public.marketing_pieces drop constraint if exists marketing_pieces_price_check;
alter table public.marketing_pieces add constraint marketing_pieces_price_check check (price_cents is null or price_cents between 0 and 10000000);
alter table public.marketing_pieces drop constraint if exists marketing_pieces_campaign_fee_check;
-- (a campanha é conferida no envio pela tela e pela trava; aqui não, porque excluir a campanha zera campaign_id)
alter table public.marketing_pieces add constraint marketing_pieces_campaign_fee_check
  check (not in_campaign_fee or price_cents is null);

-- Layout obrigatório só para peças do Estúdio
alter table public.marketing_pieces alter column template_id drop not null;
alter table public.marketing_pieces drop constraint if exists marketing_pieces_template_check;
alter table public.marketing_pieces add constraint marketing_pieces_template_check check (source = 'externa' or template_id is not null);

-- Formato vídeo (somente peça pronta)
alter table public.marketing_pieces drop constraint if exists marketing_pieces_format_check;
alter table public.marketing_pieces add constraint marketing_pieces_format_check
  check (format in ('feed','story','square','carousel','video') and (format <> 'video' or source = 'externa'));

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
  new.source := old.source;
  if new.approval_status is not distinct from old.approval_status then
    if old.approval_status in ('em_aprovacao','aprovada') and (
        new.title is distinct from old.title or new.template_id is distinct from old.template_id
        or new.format is distinct from old.format or new.slides is distinct from old.slides
        or new.meta is distinct from old.meta
        or new.campaign_id is distinct from old.campaign_id or new.export_paths is distinct from old.export_paths
        or new.price_cents is distinct from old.price_cents or new.in_campaign_fee is distinct from old.in_campaign_fee) then
      raise exception 'Peça em aprovação ou aprovada não pode ser editada. Crie uma nova versão.' using errcode = '23514';
    end if;
    new.review_note := old.review_note; new.submitted_at := old.submitted_at;
    new.decided_by := old.decided_by; new.decided_at := old.decided_at;
    return new;
  end if;
  if old.approval_status in ('rascunho','reprovada') and new.approval_status = 'em_aprovacao' then
    if v_role not in ('admin','marketing') then raise exception 'Sem permissão para enviar peças.' using errcode = '42501'; end if;
    if coalesce(array_length(new.export_paths, 1), 0) = 0 then
      raise exception 'Envie os arquivos da peça antes de mandar para aprovação.' using errcode = '23514'; end if;
    if new.in_campaign_fee and new.campaign_id is null then
      raise exception 'Peça incluída no valor da campanha precisa estar ligada a uma campanha.' using errcode = '23514'; end if;
    if new.price_cents is null and not new.in_campaign_fee then
      raise exception 'Informe o valor do trabalho (ou marque que a peça está incluída no valor da campanha).' using errcode = '23514'; end if;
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
    -- A decisão não altera o conteúdo nem o valor enviados
    if new.price_cents is distinct from old.price_cents or new.in_campaign_fee is distinct from old.in_campaign_fee
       or new.export_paths is distinct from old.export_paths then
      raise exception 'A aprovação não altera o valor nem os arquivos da peça.' using errcode = '23514'; end if;
    new.decided_by := (select auth.uid()); new.decided_at := now();
    return new;
  end if;
  raise exception 'Mudança de status da peça não permitida (% → %).', old.approval_status, new.approval_status using errcode = '23514';
end; $$;
revoke all on function private.marketing_piece_guard() from public, anon;

update storage.buckets
   set file_size_limit = 52428800,
       allowed_mime_types = array['image/png','image/jpeg','image/webp','video/mp4','video/quicktime']
 where id = 'marketing';

commit;
