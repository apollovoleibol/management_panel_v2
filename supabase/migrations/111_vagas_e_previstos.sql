-- 111 · Vagas por treino editáveis e atletas previstos (10/12/2026)
--   Em Mensalidades → Planos, duas visões diferentes:
--     * por equipe: vagas por treino (editável, 25 de partida) e quantos atletas a equipe tem previstos no ciclo,
--       com a ocupação de cada dia de treino;
--     * por plano: quantos atletas estão previstos nele (confirmados + reservados).
--   As duas saem da mesma lista de "quem ocupa vaga" (private.team_seats), a mesma que a trava da 110 usa,
--   para os números da tela nunca divergirem do que a matrícula e a rematrícula deixam escolher.
begin;

-- Quem ocupa vaga na equipe no ciclo (regras da 110), um por atleta, com o plano e os dias
create or replace function private.team_seats(p_team uuid, p_season int, p_skip_reenroll uuid default null, p_skip_enroll uuid default null)
returns table(offer_key text, confirmed boolean, days smallint[]) language sql stable security definer set search_path = '' as $$
  select o.key, r.status = 'concluida', array(select private.wd_num(d) from unnest(private.reenroll_days_of(r)) d)
    from public.reenrollments r
    join public.reenroll_offers o on o.key = r.offer_key
    left join public.athletes a on a.id = r.athlete_id
   where o.team_id = p_team and o.season = p_season and r.id is distinct from p_skip_reenroll
     and (coalesce(a.is_active, true) or r.status = 'em_andamento') -- matrícula do zero: atleta fica inativo até concluir (095)
     and (r.status = 'concluida'
          or (r.status = 'em_andamento' and r.steps ? 'equipe'
              and case when coalesce(r.is_new, false) then r.updated_at > now() - interval '7 days'
                       else current_date <= coalesce((select s.grace_until from public.seasons s where s.year = p_season), current_date) end))
  union all
  -- Matrícula pelo chat: o plano é o da equipe com a mesma frequência
  select (select o.key from public.reenroll_offers o where o.team_id = p_team and o.season = p_season
             and o.freq ~ ('^' || (e.form ->> 'planDays') || 'x') order by o.is_active desc, o.key limit 1),
         e.status = 'paid',
         array(select w::smallint from jsonb_array_elements_text(case when jsonb_typeof(e.form -> 'weekdays') = 'array' then e.form -> 'weekdays' else '[]'::jsonb end) w)
    from public.enrollments e
    join public.athletes a on a.id = e.athlete_id
   where e.team_id = p_team and e.id is distinct from p_skip_enroll
     and extract(year from coalesce(a.joined_at, e.start_date))::int = p_season
     and (e.status = 'paid' or (e.status = 'awaiting_payment' and e.created_at > now() - interval '3 days')) $$;

-- A contagem por dia da 110, agora a partir da mesma lista
create or replace function private.team_day_load(p_team uuid, p_season int, p_skip_reenroll uuid default null, p_skip_enroll uuid default null)
returns table(wd smallint, n int) language sql stable security definer set search_path = '' as $$
  select d, count(*)::int from private.team_seats(p_team, p_season, p_skip_reenroll, p_skip_enroll) s cross join lateral unnest(s.days) d
   where d is not null group by d $$;

-- Plano novo nasce com as vagas que a equipe já tem no ciclo (senão o padrão de 25 desfaria um limite menor)
create or replace function private.offer_inherit_capacity() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  select o.capacity into new.capacity from public.reenroll_offers o
   where o.team_id = new.team_id and o.season = new.season and o.key <> new.key order by o.capacity desc limit 1;
  new.capacity := coalesce(new.capacity, 25);
  return new;
end $$;
drop trigger if exists reenroll_offers_capacity on public.reenroll_offers;
create trigger reenroll_offers_capacity before insert on public.reenroll_offers for each row execute function private.offer_inherit_capacity();

-- Por equipe: vagas por treino, vagas livres por dia e atletas previstos (confirmados + reservados)
create or replace function public.billing_team_day_load(p_season int) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.v2_can('billing','view') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  return coalesce((select jsonb_object_agg(t.team_id::text, jsonb_build_object(
      'capacity', private.team_capacity(t.team_id, p_season),
      'free', private.team_day_free(t.team_id, p_season),
      'confirmed', (select count(*) from private.team_seats(t.team_id, p_season) s where s.confirmed),
      'reserved', (select count(*) from private.team_seats(t.team_id, p_season) s where not s.confirmed),
      'plans', coalesce((select jsonb_object_agg(k, jsonb_build_object('confirmed', c, 'reserved', r)) from (
          select s.offer_key k, count(*) filter (where s.confirmed) c, count(*) filter (where not s.confirmed) r
            from private.team_seats(t.team_id, p_season) s where s.offer_key is not null group by s.offer_key) x), '{}'::jsonb)))
    from (select distinct team_id from public.reenroll_offers where season = p_season and team_id is not null) t), '{}'::jsonb);
end $$;

-- Vagas por treino da equipe no ciclo (todas as opções dela)
create or replace function public.billing_team_capacity_save(p_season int, p_team uuid, p_capacity int) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_old int;
begin
  if not private.v2_can('billing','edit') then raise exception 'Acesso negado' using errcode = '42501'; end if;
  if p_capacity is null or p_capacity not between 1 and 200 then
    raise exception 'Informe as vagas por treino (de 1 a 200).' using errcode = '22023'; end if;
  if not exists (select 1 from public.reenroll_offers where team_id = p_team and season = p_season) then
    raise exception 'Cadastre os planos da equipe antes de definir as vagas.' using errcode = '22023'; end if;
  v_old := private.team_capacity(p_team, p_season);
  update public.reenroll_offers set capacity = p_capacity where team_id = p_team and season = p_season;
  insert into public.billing_audit_log(env, actor, action, detail) values ('production', auth.uid(), 'plans',
    jsonb_build_object('what', 'capacity', 'season', p_season, 'team', p_team, 'from', v_old, 'to', p_capacity));
  return public.billing_team_day_load(p_season) -> p_team::text;
end $$;

revoke all on function private.team_seats(uuid, int, uuid, uuid), private.offer_inherit_capacity() from public, anon, authenticated;
revoke all on function public.billing_team_capacity_save(int, uuid, int) from public, anon;
grant execute on function public.billing_team_capacity_save(int, uuid, int) to authenticated;

commit;
