-- 066 · Quadro de turmas 2027 conforme o Comunicado 15/2026 (01/12/2026) e o Consolidado Adulto 2026
-- APLICADA EM PRODUÇÃO em 02/12/2026 (valores das turmas novas copiados de turmas parecidas; Adulto misto usa a equipe existente "Adulto Iniciante B (Núcleo Funcel)").
--   * Escolinha D sai do quadro (não consta no comunicado): desativada, sem apagar rematrículas já feitas nela.
--   * Pré-equipe B (Funcel) passa para terça e quinta, 17h–18h.
--   * Sub-16/17 feminino ganha a sexta (terça, quinta e sexta, 15h–16h30, 3x por semana); mensalidade mantida.
--   * Sub-15/16 masculino (Funcel, terça e quinta, 15h30–17h): turma nova.
--   * Adulto misto (Funcel): duas ofertas (segunda e quarta 10h–11h; sexta 15h–16h) ligadas à equipe que já existe em produção com essa grade,
--     "Adulto Misto" (antes "Adulto Iniciante B (Núcleo Funcel)", renomeada em 02/12/2026; adulto, misto, Funcel). Nenhuma equipe nova é criada para ela.
--   * Aldrin passa para 10h15–12h15 e Borman para 12h15–14h15 (sábado).
-- Valores das turmas novas COPIADOS de turmas parecidas, a confirmar antes de abrir ao público:
--   sub-15-16-m = R$ 100,00 (igual à Sub-15/16 feminino); adulto-misto-seg-qua = R$ 159,90 e adulto-misto-sex = R$ 109,90 (iguais a Armstrong 2x e 1x).
-- Os rótulos, dias e horários precisam bater com TURMAS_2027 em js/contrato-2027.js (o teste confere).
-- Não mexe na grade de treinos de 2026 (teams.training_schedule): ela segue valendo até o fim da temporada.
begin;

-- Equipe nova (só a Sub-15/16 Masculino): nasce FORA do agendamento do chatbot (available_for_booking = false) e sem classificação competitiva.
-- Só passam a valer em 2027; o administrador libera o agendamento quando o ciclo começar.
-- Local: o do núcleo Funcel (training_locations), ou o da Sub-15/16/17 Feminino se o nome do local não for achado.
insert into public.teams (name, category, gender, age_min, age_max, location_id, is_active, available_for_booking)
select v.name, v.category, v.gender, v.age_min, v.age_max,
  coalesce((select l.id from public.training_locations l where l.name ilike '%funcel%' order by l.name limit 1),
           (select t.location_id from public.teams t where t.name = 'Sub-15/16/17 Feminino' order by t.is_active desc limit 1)),
  true, false
from (values ('Sub-15/16 Masculino', 'Sub-16', 'M', 13, 16)) as v(name, category, gender, age_min, age_max)
where not exists (select 1 from public.teams t where t.name = v.name);

-- Turmas que mudam de dia ou horário
update public.reenroll_offers set days = 'Terça e quinta', time_label = '17h–18h', day_options = '{ter,qui}' where key = 'pre-equipe-b';
update public.reenroll_offers set days = 'Terça, quinta e sexta', time_label = '15h–16h30', freq = '3x por semana', day_options = '{ter,qui,sex}' where key = 'sub-16-17-f';
update public.reenroll_offers set time_label = '10h15–12h15' where key = 'aldrin';
update public.reenroll_offers set time_label = '12h15–14h15' where key = 'borman';

-- Escolinha D: fora do quadro de 2027
update public.reenroll_offers set is_active = false where key = 'escolinha-d';

-- Turmas novas
insert into public.reenroll_offers (key, team_id, label, location, days, time_label, freq, fee_cents, slot_group, day_options, sort)
select o.key, (select t.id from public.teams t where t.name = o.team_name or (o.team_name = 'Adulto Misto' and t.name = 'Adulto Iniciante B (Núcleo Funcel)') order by t.is_active desc limit 1),
  o.label, 'Núcleo Funcel – São Francisco / Bom Retiro', o.days, o.time_label, o.freq, o.fee_cents, o.grp, o.opts, o.sort
from (values
  ('sub-15-16-m', 'Sub-15/16 Masculino', 'Sub-15/16 masculino', 'Terça e quinta', '15h30–17h', '2x por semana', 10000, 'sub-15-16-m', '{ter,qui}'::text[], 10),
  ('adulto-misto-seg-qua', 'Adulto Misto', 'Adulto misto (segunda e quarta)', 'Segunda e quarta', '10h–11h', '2x por semana', 15990, 'adulto-misto', '{seg,qua}', 11),
  ('adulto-misto-sex', 'Adulto Misto', 'Adulto misto (sexta)', 'Sexta', '15h–16h', '1x por semana', 10990, 'adulto-misto', '{sex}', 12)
) as o(key, team_name, label, days, time_label, freq, fee_cents, grp, opts, sort)
on conflict (key) do update set team_id = excluded.team_id, label = excluded.label, location = excluded.location, days = excluded.days,
  time_label = excluded.time_label, freq = excluded.freq, fee_cents = excluded.fee_cents, slot_group = excluded.slot_group,
  day_options = excluded.day_options, sort = excluded.sort, is_active = true;

-- Ordem de exibição (a mesma do Anexo I do contrato, agrupada por núcleo)
update public.reenroll_offers o set sort = v.sort
from (values
  ('escolinha-b', 1), ('escolinha-c-1x', 2), ('escolinha-c', 3), ('pre-equipe', 4), ('sub-17-18-m', 5), ('sub-16-17-f', 6), ('johnson', 7),
  ('pre-equipe-b', 8), ('sub-15-16-f', 9), ('sub-15-16-m', 10), ('adulto-misto-seg-qua', 11), ('adulto-misto-sex', 12),
  ('aldrin', 13), ('borman', 14), ('collins', 15), ('hopper', 16), ('armstrong-1x', 17), ('armstrong-2x', 18), ('armstrong', 19),
  ('escolinha-d', 99)
) as v(key, sort)
where o.key = v.key;

commit;
