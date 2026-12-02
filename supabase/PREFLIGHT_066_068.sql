-- Pré-verificação das migrações 066, 067 e 068 (SOMENTE LEITURA). Rode no SQL Editor antes de aplicar e confira cada resultado.

-- 1. Equipes que as ofertas de 2027 esperam (pelo nome da 051). Esperado: uma linha por nome; nenhuma faltando.
select o.name, (select count(*) from public.teams t where t.name = o.name) as equipes_com_este_nome, (select t.is_active from public.teams t where t.name = o.name order by t.is_active desc limit 1) as ativa
from (values ('Escolinha B'), ('Escolinha C'), ('Pré-equipe'), ('Equipe Masculino'), ('Equipe Feminino'), ('Equipe Johnson'), ('Escolinha D'),
  ('Pré-equipe B (Núcleo Funcel)'), ('Sub-15/16/17 Feminino'), ('Equipe Aldrin'), ('Equipe Borman'), ('Equipe Collins'), ('Equipe Hopper'), ('Equipe Armstrong'), ('Adulto Iniciante B (Núcleo Funcel)')) as o(name);

-- 2. A Sub-15/16 Masculino NÃO pode existir ainda (a 066 a cria). Esperado: 0 linhas. (O Adulto Misto usa a equipe 'Adulto Iniciante B (Núcleo Funcel)'.)
select id, name, is_active, available_for_booking from public.teams where name = 'Sub-15/16 Masculino';

-- 3. Local do Funcel (a 066 procura por nome). Esperado: ao menos 1 linha.
select id, name from public.training_locations where name ilike '%funcel%';

-- 4. Colunas obrigatórias de teams que a 066 não preenche. Esperado: nenhuma linha além de id e name.
select column_name, data_type, column_default from information_schema.columns
 where table_schema = 'public' and table_name = 'teams' and is_nullable = 'NO' and column_default is null order by ordinal_position;

-- 5. Valores usados em teams.category e teams.gender hoje (a 066 usa Base/Adulto e M/Misto). Confira o padrão.
select category, gender, count(*) from public.teams group by 1, 2 order by 1, 2;

-- 6. Rematrículas já feitas: quem escolheu turmas que mudaram (viu o Anexo I antigo). Esperado: 0, ou decidir caso a caso.
select offer_key, status, count(*) from public.reenrollments
 where season = 2027 and offer_key in ('escolinha-d', 'pre-equipe-b', 'sub-16-17-f', 'aldrin', 'borman') group by 1, 2;

-- 7. Ciclos e forma da grade. Esperado: 2026 e 2027 em seasons; training_schedule como lista [{day, start, end}] (day 0 a 6).
select year, starts_on, ends_on, grace_until from public.seasons order by year;
select jsonb_typeof(training_schedule) as tipo, count(*) from public.teams group by 1;

-- 8. As funções que a 067 reescreve precisam estar como nas migrações 048 e 026 (md5 do corpo calculado a partir do repositório).
--    Esperado: igual = true nas três. Se alguma vier false, alguém a alterou depois: NÃO aplique a 067 sem revisar o corpo atual.
select e.nome, e.esquema, md5(p.prosrc) = e.md5_esperado as igual
from (values
  ('v2_grade_minutes', 'private', '8d01c455aed01f6d17d23a7cf3a78ea1', 467),
  ('v2_trainings', 'private', '991a5ab15dba6fec16ce8aa0f59c52da', 1536),
  ('manager_pay_forecast', 'public', '2abe08405abe3fe1881f43e029e1136f', 3150)
) as e(nome, esquema, md5_esperado, tamanho)
left join pg_proc p on p.proname = e.nome and p.pronamespace = e.esquema::regnamespace;

-- 9. Equipes ativas que NÃO estão no quadro 2027 (sem oferta): continuam com a grade de 2026 em 2027 e no chatbot. Esperado: nenhuma,
--    ou decidir cada uma (linha do ciclo inativa ou grade real). Rode depois da 066.
select t.id, t.name, t.training_schedule from public.teams t
 where t.is_active is true and not exists (select 1 from public.reenroll_offers o where o.team_id = t.id and o.is_active);
