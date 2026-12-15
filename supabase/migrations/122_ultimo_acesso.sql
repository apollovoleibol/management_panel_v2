-- 122 · Último acesso de cada usuário (15/12/2026)
--   · Cada vez que alguém abre o Manager App, o Huddle ou o Atleta Apollo, o app avisa o banco (no máximo a cada 5 minutos).
--   · Só a administração lê a lista (Huddle: Configurações → Usuários; Manager App: Técnicos).
--   · O primeiro registro de cada pessoa vem do último login conhecido (auth.users.last_sign_in_at), sem app definido.
begin;

create table if not exists public.v2_last_seen (
  user_id uuid primary key references auth.users(id) on delete cascade,
  last_seen_at timestamptz not null default now(),
  app text check (app in ('manager', 'huddle', 'atleta'))
);
alter table public.v2_last_seen enable row level security;
revoke all on public.v2_last_seen from public, anon, authenticated;

-- Marca o acesso da própria pessoa; repetições dentro de 5 minutos não gravam nada
create or replace function public.touch_last_seen(p_app text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null then return; end if;
  insert into public.v2_last_seen (user_id, last_seen_at, app)
    values (v_uid, now(), case when p_app in ('manager', 'huddle', 'atleta') then p_app end)
  on conflict (user_id) do update set last_seen_at = now(), app = excluded.app
    where public.v2_last_seen.last_seen_at < now() - interval '5 minutes';
end $$;

-- Lista para a administração
create or replace function public.admin_last_seen() returns table (user_id uuid, last_seen_at timestamptz, app text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.is_admin(), false) then raise exception 'Somente a administração' using errcode = '42501'; end if;
  return query select s.user_id, s.last_seen_at, s.app from public.v2_last_seen s;
end $$;

revoke all on function public.touch_last_seen(text), public.admin_last_seen() from public, anon;
grant execute on function public.touch_last_seen(text), public.admin_last_seen() to authenticated;

insert into public.v2_last_seen (user_id, last_seen_at)
  select u.id, u.last_sign_in_at from auth.users u where u.last_sign_in_at is not null
on conflict (user_id) do nothing;

commit;
