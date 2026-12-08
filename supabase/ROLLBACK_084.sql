-- Desfaz a 084. Os acessos já liberados (v2_athlete_access) continuam; só some o registro, os links e os bloqueios.
begin;
drop function if exists public.access_status(text), public.access_confirm(text, text), public.access_link_create(uuid[]),
  public.access_panel(), public.access_undo(bigint);
drop function if exists private.access_candidates(private.access_links), private.access_link_state(private.access_links),
  private.access_cpf_ok(public.athletes, text), private.access_contact(public.athletes), private.access_minor(date),
  private.access_google_email(), private.access_link_hash(text), private.access_locked(), private.access_staff();
drop table if exists public.v2_access_log, private.access_links, private.access_attempts, private.access_blocks;
commit;
