-- 063 · Composição das equipes competitivas em 2027 (Manager App) e métricas de interesse e conversão por posição
--
-- NÃO APLICADA EM PRODUÇÃO. Só leitura: cria uma função, não altera tabelas.
-- A composição de 2027 de uma equipe competitiva é formada por:
--   * rematrículas 2027 concluídas cuja turma escolhida é da equipe (posição informada na rematrícula, 062);
--   * matrículas novas do chatbot v2 pagas (agendamento aprovado, cadastro concluído e primeira mensalidade paga),
--     com a posição do agendamento (tryouts.position). Quem já tem rematrícula concluída não conta duas vezes.
-- Equipes não competitivas não entram. Rematrículas em andamento (com posição) e matrículas aguardando pagamento só aparecem
-- como contagem de "pendentes", sem entrar na composição.
-- Interesse e conversão por posição: agendamentos não cancelados da posição e quantos viraram matrícula paga.
-- Quem vê: quem pode abrir posições na equipe (técnico da equipe, ou perfil com edição em Equipes). Só números, nenhum dado pessoal.
create or replace function public.manager_team_composition() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_season smallint := private.reenroll_season(); v_pos constant text[] := array['Levantador','Oposto','Líbero','Central','Ponteiro'];
begin
  if (select auth.uid()) is null then raise exception 'Acesso restrito.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'season', v_season,
    'rows', coalesce((
      with ts as (
        select t.id from public.teams t
         where t.competitive is true and t.is_active is not false and private.can_manage_open_positions(t.id)),
      re as (
        select r.team_2027_id as team_id, r.position, count(*)::int as n
          from public.reenrollments r
         where r.season = v_season and r.status = 'concluida' and r.position is not null and r.team_2027_id in (select id from ts)
         group by 1, 2),
      nw as (
        select e.team_id, tr.position, count(*)::int as n
          from public.enrollments e join public.tryouts tr on tr.id = e.tryout_id
         where e.status = 'paid' and tr.position is not null and e.team_id in (select id from ts)
           and not exists (select 1 from public.reenrollments r2 where r2.athlete_id = e.athlete_id and r2.season = v_season and r2.status = 'concluida')
         group by 1, 2),
      tt as (
        select t.id as team_id, tr.position, count(*)::int as agendados,
               count(*) filter (where exists (select 1 from public.enrollments e where e.tryout_id = tr.id and e.status = 'paid'))::int as matriculados
          from public.tryouts tr
          join public.teams t on t.id in (select id from ts)
           and (t.id = tr.team_id or (tr.team_id is null and tr.target_team is not null and (t.name = tr.target_team or tr.target_team like t.name || ' - %')))
         where tr.position is not null and upper(coalesce(tr.status, '')) not in ('CANCELLED', 'CANCELED')
         group by 1, 2)
      select jsonb_agg(jsonb_build_object(
               'team_id', ts.id, 'position', p.position,
               'rematricula', coalesce(re.n, 0), 'novos', coalesce(nw.n, 0),
               'agendados', coalesce(tt.agendados, 0), 'matriculados', coalesce(tt.matriculados, 0))
             order by ts.id, array_position(v_pos, p.position))
        from ts cross join unnest(v_pos) as p(position)
        left join re on re.team_id = ts.id and re.position = p.position
        left join nw on nw.team_id = ts.id and nw.position = p.position
        left join tt on tt.team_id = ts.id and tt.position = p.position), '[]'::jsonb),
    'pending', coalesce((
      select jsonb_agg(jsonb_build_object('team_id', x.team_id, 'n', x.n))
        from (
          select r.team_2027_id as team_id, count(*)::int as n
            from public.reenrollments r join public.teams t on t.id = r.team_2027_id
           where r.season = v_season and r.status not in ('concluida', 'declinada') and r.position is not null
             and t.competitive is true and private.can_manage_open_positions(t.id)
           group by 1
          union all
          select e.team_id, count(*)::int
            from public.enrollments e join public.teams t on t.id = e.team_id
           where e.status = 'awaiting_payment' and t.competitive is true and private.can_manage_open_positions(t.id)
           group by 1) x), '[]'::jsonb));
end $$;
revoke all on function public.manager_team_composition() from public, anon;
grant execute on function public.manager_team_composition() to authenticated;
