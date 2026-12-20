-- 134: fecha os agendamentos (tryouts) e os scouts para quem não é da equipe da Apollo.
--
-- Problema (auditoria de 19/12/2026): duas políticas criadas à mão, fora do git, liberavam tudo para
-- qualquer conta logada ("authenticated"). Como qualquer e-mail cria conta no login do Atleta Apollo
-- (código por e-mail ou Google), na prática qualquer pessoa podia ler, alterar e apagar todos os
-- agendamentos (nome, nascimento, WhatsApp e e-mail, inclusive de menores) e os scouts das partidas.
--   public.tryouts       "Painel admin tem acesso total aos agendamentos"  ALL using true / check true
--   public.match_scouts  "authenticated can manage scouts"                 ALL using true / check true
-- Políticas permissivas se somam (OR): essas duas anulavam as regras por papel e por equipe.
--
-- Depois desta migração (134):
--   tryouts      → valem só v2_tryouts_select e v2_staff_tryouts_insert/update/delete (papel + equipe),
--                  que já cobrem administração, atendimento, coordenação, técnico e recepção antiga.
--   match_scouts → só administração, coordenação e técnicos (Manager App, tela Scout).
-- O chatbot grava agendamentos pelo servidor (Apps Script) e não depende destas políticas.

begin;

drop policy if exists "Painel admin tem acesso total aos agendamentos" on public.tryouts;

drop policy if exists "authenticated can manage scouts" on public.match_scouts;
drop policy if exists v2_staff_match_scouts on public.match_scouts;
create policy v2_staff_match_scouts on public.match_scouts
  for all to authenticated
  using ((select private.v2_role()) in ('admin', 'coordination', 'coach'))
  with check ((select private.v2_role()) in ('admin', 'coordination', 'coach'));

commit;
