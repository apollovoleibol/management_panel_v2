-- 077 · Lembretes de rematrícula: quem foi lembrado, quando e por quem
--
-- O Huddle já abria o WhatsApp com a mensagem pronta, mas nada ficava registrado: duas pessoas da equipe podiam lembrar a
-- mesma família no mesmo dia, e ninguém sabia quem ainda não tinha sido lembrado. Agora cada lembrete é registrado antes de
-- o WhatsApp abrir. Irmãos com o mesmo contato recebem uma mensagem só e ficam registrados juntos.
begin;

create table if not exists public.reenroll_reminders (
  id bigserial primary key,
  athlete_id uuid not null references public.athletes(id) on delete cascade,
  season smallint not null,
  sent_by uuid,
  sent_by_name text,
  sent_at timestamptz not null default now()
);
create index if not exists reenroll_reminders_athlete on public.reenroll_reminders (athlete_id, season, sent_at desc);
alter table public.reenroll_reminders enable row level security;
revoke all on public.reenroll_reminders from public, anon, authenticated;

-- Atleta que a pessoa da equipe pode ver no painel de rematrícula (mesma regra de public.reenroll_panel)
create or replace function private.reenroll_in_scope(p_athlete uuid, p_season smallint) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.athletes a
    left join public.reenrollments r on r.athlete_id = a.id and r.season = p_season
   where a.id = p_athlete and a.is_active is true
     and (private.v2_team_scope(a.team_id) or (r.team_2027_id is not null and private.v2_team_scope(r.team_2027_id)))) $$;

-- Registra o lembrete (um por atleta da família). Se alguém lembrou nos últimos 3 dias, devolve quem e quando, sem registrar;
-- p_force = true registra mesmo assim (a pessoa viu o aviso e decidiu mandar de novo).
create or replace function public.reenroll_remind(p_season smallint, p_athletes uuid[], p_force boolean default false) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_role text := private.reenroll_staff_role(); v_name text; v_last record; v_id uuid;
begin
  if v_role is null then raise exception 'Sem permissão para lembrar famílias.' using errcode = '42501'; end if;
  if p_athletes is null or cardinality(p_athletes) = 0 or cardinality(p_athletes) > 10 then
    raise exception 'Informe de 1 a 10 atletas da mesma família.' using errcode = 'P0001';
  end if;
  foreach v_id in array p_athletes loop
    if not private.reenroll_in_scope(v_id, p_season) then
      raise exception 'Atleta fora do seu acesso.' using errcode = '42501';
    end if;
  end loop;
  if not coalesce(p_force, false) then
    select rr.sent_at, rr.sent_by_name into v_last from public.reenroll_reminders rr
     where rr.athlete_id = any (p_athletes) and rr.season = p_season and rr.sent_at > now() - interval '3 days'
     order by rr.sent_at desc limit 1;
    if v_last.sent_at is not null then
      return jsonb_build_object('ok', false, 'recent_at', v_last.sent_at, 'recent_by', v_last.sent_by_name);
    end if;
  end if;
  select p.full_name into v_name from public.profiles p where p.id = auth.uid();
  insert into public.reenroll_reminders (athlete_id, season, sent_by, sent_by_name)
    select distinct x, p_season, auth.uid(), coalesce(v_name, 'Equipe') from unnest(p_athletes) x;
  return jsonb_build_object('ok', true, 'count', (select count(distinct x) from unnest(p_athletes) x));
end $$;

-- Último lembrete e quantidade por atleta, só dos atletas que a pessoa vê
create or replace function public.reenroll_reminder_panel(p_season smallint default 2027) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if private.reenroll_staff_role() is null then raise exception 'Sem permissão para acompanhar rematrículas.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('athlete_id', x.athlete_id, 'last_at', x.last_at, 'last_by', x.last_by, 'count', x.n))
    from (select rr.athlete_id, max(rr.sent_at) as last_at, count(*) as n,
                 (array_agg(rr.sent_by_name order by rr.sent_at desc))[1] as last_by
            from public.reenroll_reminders rr
           where rr.season = p_season and private.reenroll_in_scope(rr.athlete_id, p_season)
           group by rr.athlete_id) x), '[]'::jsonb);
end $$;

revoke all on function private.reenroll_in_scope(uuid, smallint) from public, anon, authenticated;
revoke all on function public.reenroll_remind(smallint, uuid[], boolean), public.reenroll_reminder_panel(smallint) from public, anon;
grant execute on function public.reenroll_remind(smallint, uuid[], boolean), public.reenroll_reminder_panel(smallint) to authenticated;

commit;
