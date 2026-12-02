-- 065 · Situação da rematrícula por atleta para o Manager App (só leitura)
--
-- Cria uma função; nenhuma tabela é alterada. A tabela reenrollments não é legível pelo app (RLS sem políticas), então o
-- Manager App pergunta por esta função quais atletas já concluíram ou recusaram a rematrícula do ciclo.
--   * Regra no app (ciclo 2027 em diante): atleta ativo sem rematrícula concluída aparece como "rematrícula pendente" até
--     seasons.grace_until (31/01); depois disso deixa as listas de ativos. Atleta cadastrado já dentro do ciclo conta como matriculado.
--   * Quem vê: perfil com permissão de ver atletas, só os atletas do seu escopo de equipes.
begin;

create or replace function public.manager_reenrollment_status(p_season smallint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_season smallint := coalesce(p_season, private.reenroll_season());
begin
  if (select auth.uid()) is null then raise exception 'Acesso restrito.' using errcode = '42501'; end if;
  if not private.v2_can('athletes', 'view') then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('athlete_id', r.athlete_id, 'status', r.status, 'team_id', r.team_2027_id))
      from public.reenrollments r
      join public.athletes a on a.id = r.athlete_id
     where r.season = v_season and r.status in ('concluida', 'declinada') and private.v2_team_scope(a.team_id)
  ), '[]'::jsonb);
end $$;
revoke all on function public.manager_reenrollment_status(smallint) from public, anon;
grant execute on function public.manager_reenrollment_status(smallint) to authenticated;

commit;
