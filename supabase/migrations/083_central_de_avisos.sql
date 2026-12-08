-- 083 · Central de avisos: adiar pendências, por pessoa
--
-- O sino do Huddle junta urgências, pendências e tendências numa lista só (js/inbox.js). As fontes já existem
-- (cobranças, saúde do sistema, correções de cadastro, testes, reposições, risco de evasão): esta migração guarda só
-- o que é de cada pessoa: "adiar esta pendência até tal data". Urgente nunca é adiado (a regra está no Huddle).
-- Sem esta migração o Huddle guarda o adiamento no próprio navegador; com ela, vale em qualquer aparelho.
--
-- Não mexe em public.notifications (o gatilho dela dispara push externo): a central é interna.
begin;

create table if not exists public.staff_inbox_state (
  user_id uuid not null references auth.users (id) on delete cascade,
  key text not null check (char_length(key) between 1 and 120),
  n integer not null default 1 check (n >= 0),        -- quantos casos havia quando foi adiada: se crescer, volta na hora
  until timestamptz not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table public.staff_inbox_state enable row level security;
revoke all on public.staff_inbox_state from public, anon, authenticated;

-- Só a própria pessoa, e só equipe interna (mesmo critério da rematrícula)
create or replace function private.inbox_uid() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v uuid := auth.uid();
begin
  if v is null or private.reenroll_staff_role() is null then
    raise exception 'Somente a equipe do Huddle usa a central de avisos.' using errcode = '42501';
  end if;
  return v;
end $$;

create or replace function public.staff_inbox_state_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v uuid := private.inbox_uid();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('key', s.key, 'n', s.n, 'until', s.until) order by s.until)
                     from public.staff_inbox_state s where s.user_id = v and s.until > now()), '[]'::jsonb);
end $$;

create or replace function public.staff_inbox_state_set(p_key text, p_n integer, p_until timestamptz) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare v uuid := private.inbox_uid();
begin
  if coalesce(btrim(p_key), '') = '' or char_length(p_key) > 120 then raise exception 'Aviso inválido.' using errcode = 'P0001'; end if;
  -- No máximo 30 dias: pendência adiada não vira esquecida
  if p_until is null or p_until <= now() or p_until > now() + interval '30 days' then
    raise exception 'Prazo inválido: escolha de 1 a 30 dias.' using errcode = 'P0001';
  end if;
  delete from public.staff_inbox_state where user_id = v and until <= now();
  insert into public.staff_inbox_state (user_id, key, n, until) values (v, p_key, greatest(coalesce(p_n, 1), 0), p_until)
    on conflict (user_id, key) do update set n = excluded.n, until = excluded.until, updated_at = now();
end $$;

create or replace function public.staff_inbox_state_clear(p_key text) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare v uuid := private.inbox_uid();
begin
  delete from public.staff_inbox_state where user_id = v and key = p_key;
end $$;

revoke all on function private.inbox_uid() from public, anon, authenticated;
revoke all on function public.staff_inbox_state_list(), public.staff_inbox_state_set(text, integer, timestamptz), public.staff_inbox_state_clear(text) from public, anon;
grant execute on function public.staff_inbox_state_list(), public.staff_inbox_state_set(text, integer, timestamptz), public.staff_inbox_state_clear(text) to authenticated;

commit;
