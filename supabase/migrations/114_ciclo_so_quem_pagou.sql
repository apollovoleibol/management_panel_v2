-- 114 · Ciclo 2027 só com quem pagou (11/12/2026)
--
-- Decisão de 11/12/2026: a lista de atletas do ciclo 2027 mostra apenas
--   * quem concluiu a rematrícula (com o pagamento feito), e
--   * quem agendou, foi aprovado e pagou a 1ª mensalidade proporcional pela matrícula do chat.
-- Antes o painel contava como ativo todo atleta de 2026 até 31/01 ("rematrícula pendente") e todo cadastro novo, pago ou não.
-- Aqui só se estende manager_reenrollment_status: além das rematrículas, devolve as matrículas do chat já pagas
-- (enrollments.status = 'paid', primeiro treino de 1º/12 do ano anterior ao fim do ciclo, mesma regra da 113) como 'concluida'.
-- Nada é gravado; o painel decide a lista (js/season.js).
begin;

create or replace function public.manager_reenrollment_status(p_season smallint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_season smallint := coalesce(p_season, private.reenroll_season());
begin
  if (select auth.uid()) is null then raise exception 'Acesso restrito.' using errcode = '42501'; end if;
  if not private.v2_can('athletes', 'view') then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('athlete_id', x.athlete_id, 'status', x.status, 'team_id', x.team_id))
      from (
        select r.athlete_id, r.status, r.team_2027_id as team_id
          from public.reenrollments r
          join public.athletes a on a.id = r.athlete_id
         where r.season = v_season and r.status in ('concluida', 'declinada') and private.v2_team_scope(a.team_id)
        union all
        select e.athlete_id, 'concluida', e.team_id
          from public.enrollments e
          join public.athletes a on a.id = e.athlete_id
         where e.status = 'paid'
           and e.start_date between make_date(v_season - 1, 12, 1) and make_date(v_season, 12, 31)
           and private.v2_team_scope(a.team_id)
           and not exists (select 1 from public.reenrollments r
                            where r.athlete_id = e.athlete_id and r.season = v_season and r.status in ('concluida', 'declinada'))
      ) x
  ), '[]'::jsonb);
end $$;
revoke all on function public.manager_reenrollment_status(smallint) from public, anon;
grant execute on function public.manager_reenrollment_status(smallint) to authenticated;

commit;
