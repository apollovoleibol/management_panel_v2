-- 072 · Registro dos ajustes feitos direto em produção em 03 e 04/12/2026 (JÁ APLICADOS em produção; reaplicar não muda nada)
--   * Armstrong 2027: 1x R$ 119,90 · 2x R$ 169,90 · 3x R$ 199,90 (antes 109,90 · 159,90 · 190,00)
--   * Equipe Borman treina no Núcleo PUC (mesmo local de Aldrin, Collins e Hopper; a oferta já dizia "Núcleo PUC – Prado Velho")
--   * Sub-15/16 Masculino (Funcel) com técnico principal Jean Carlos Baptista Scrok
-- As chaves das ofertas vêm da 071.
begin;

update public.reenroll_offers set fee_cents = 11990 where key = 'armstrong-1x-2027';
update public.reenroll_offers set fee_cents = 16990 where key = 'armstrong-2x-2027';
update public.reenroll_offers set fee_cents = 19990 where key = 'armstrong-3x-2027';

update public.teams set location_id = (select a.location_id from public.teams a where a.name = 'Equipe Aldrin')
 where name = 'Equipe Borman' and exists (select 1 from public.teams a where a.name = 'Equipe Aldrin' and a.location_id is not null);

insert into public.team_coaches (team_id, coach_id, is_head)
select t.id, p.id, true
  from public.teams t, public.profiles p
 where t.name = 'Sub-15/16 Masculino' and p.full_name = 'Jean Carlos Baptista Scrok'
   and not exists (select 1 from public.team_coaches c where c.team_id = t.id and c.coach_id = p.id);

commit;
