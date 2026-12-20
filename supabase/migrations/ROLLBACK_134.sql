-- Desfaz a 134: recria as duas políticas abertas como estavam em 19/12/2026.
-- ATENÇÃO: isso reabre os agendamentos e os scouts para qualquer conta logada. Use só em emergência.
begin;
drop policy if exists v2_staff_match_scouts on public.match_scouts;
create policy "authenticated can manage scouts" on public.match_scouts
  for all to authenticated using (true) with check (true);
create policy "Painel admin tem acesso total aos agendamentos" on public.tryouts
  for all to authenticated using (true) with check (true);
commit;
