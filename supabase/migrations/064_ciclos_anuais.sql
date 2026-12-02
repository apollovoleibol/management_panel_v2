-- 064 · Ciclos anuais (base): tabela de ciclos e função do ciclo atual
--
-- APLICADA EM PRODUÇÃO em 02/12/2026 e verificada. Só cria uma tabela nova e duas funções; nenhum dado existente é alterado.
-- Regra (02/12/2026): a partir de 01/01/2027 os apps mostram só o ciclo 2027. Os dados de 2026 não são apagados: ficam
-- associados ao ciclo 2026. Eventos com data própria (presenças, treinos, tarefas, agendamentos...) pertencem ao ciclo do ano
-- da própria data, no fuso de Brasília; por isso esta migração não cria coluna de ciclo nas tabelas de eventos.
--   * public.seasons: um ciclo por ano, com janela (início e fim) e, quando houver, o prazo de tolerância da rematrícula.
--   * private.current_season_year(): o ano do ciclo atual. Muda sozinho à 0h de 01/01, sem ninguém apertar nada.
--   * public.season_info(p_preview): devolve o ciclo que os apps devem usar. Só administrador pode pedir outro ciclo
--     (pré-visualização); para os demais o parâmetro é ignorado.
begin;

create table if not exists public.seasons (
  year smallint primary key check (year between 2020 and 2100),
  starts_on date not null,
  ends_on date not null,
  grace_until date,
  created_at timestamptz not null default now(),
  check (ends_on > starts_on),
  check (grace_until is null or (grace_until >= starts_on and grace_until <= ends_on))
);
comment on table public.seasons is 'Ciclos anuais. Eventos com data pertencem ao ciclo do ano da sua data (fuso America/Sao_Paulo).';
comment on column public.seasons.grace_until is 'Prazo de tolerância da rematrícula: até esta data o atleta aparece como rematrícula pendente.';

alter table public.seasons enable row level security;
revoke all on public.seasons from anon, authenticated;
grant select on public.seasons to authenticated;
drop policy if exists seasons_read on public.seasons;
create policy seasons_read on public.seasons for select to authenticated using (true);

insert into public.seasons(year, starts_on, ends_on, grace_until) values
  (2026, '2026-01-01', '2026-12-31', null),
  (2027, '2027-01-01', '2027-12-31', '2027-01-31')
on conflict (year) do nothing;

create or replace function private.current_season_year() returns smallint
language sql stable set search_path = '' as $$
  select extract(year from (now() at time zone 'America/Sao_Paulo'))::smallint $$;
revoke all on function private.current_season_year() from public, anon;
grant execute on function private.current_season_year() to authenticated;

create or replace function public.season_info(p_preview smallint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_current smallint := private.current_season_year();
  v_year smallint := v_current;
  v_preview boolean := false;
  r public.seasons;
begin
  if (select auth.uid()) is null then raise exception 'Acesso restrito.' using errcode = '42501'; end if;
  if p_preview is not null and p_preview <> v_current and private.v2_role() = 'admin' then
    v_year := p_preview; v_preview := true;
  end if;
  select * into r from public.seasons where year = v_year;
  return jsonb_build_object(
    'year', v_year,
    'starts_on', coalesce(r.starts_on, make_date(v_year, 1, 1)),
    'ends_on', coalesce(r.ends_on, make_date(v_year, 12, 31)),
    'grace_until', r.grace_until,
    'preview', v_preview,
    'current_year', v_current,
    'years', coalesce((select jsonb_agg(s.year order by s.year) from public.seasons s), '[]'::jsonb));
end $$;
revoke all on function public.season_info(smallint) from public, anon;
grant execute on function public.season_info(smallint) to authenticated;

commit;
