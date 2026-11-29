-- 054 · Desempenho: políticas de leitura de public.attendance.
-- Já aplicada no Supabase de produção em 29/11/2026 (testada em transação desfeita: mesmas linhas visíveis
-- para admin, atendimento, coordenação, técnico e cliente).
--
-- Problema: a política v2_staff_attendance_read chamava private.v2_can(...) (plpgsql) e
-- private.v2_team_scope(team_id) para CADA linha. Ler ~5.200 presenças custava ~3 s por usuário e
-- o painel levava ~30 s para abrir.
-- Correção, sem mudar quem vê o quê:
--  * private.v2_can('overview','view') não depende da linha: embrulhado em (select ...), roda uma vez;
--  * v2_team_scope(team_id) = (papel <> 'coach') OR (time do técnico): vira a mesma condição, com o papel
--    calculado uma vez e os times do técnico em um subselect resolvido uma vez;
--  * em attendance_all, auth.uid() e is_admin() também viram (select ...).
-- Resultado medido: admin ~3.200 ms -> ~2 ms; técnico ~3.600 ms -> ~70 ms.
alter policy v2_staff_attendance_read on public.attendance
  using ((select private.v2_can('overview'::text, 'view'::text))
    and ((select private.v2_role()) <> 'coach'
      or team_id in (select tc.team_id from public.team_coaches tc where tc.coach_id = (select auth.uid()))));

alter policy attendance_all on public.attendance
  using (exists (select 1 from public.team_coaches tc where tc.team_id = attendance.team_id and tc.coach_id = (select auth.uid()))
    or (select public.is_admin()));
