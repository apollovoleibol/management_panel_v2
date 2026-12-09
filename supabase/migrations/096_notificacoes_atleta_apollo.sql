-- 096 · Notificações do app Atleta Apollo (antiga Área do Atleta), convocações gravadas e isenção visível para o atleta
--
-- Pedido do usuário (08/12/2026): o app do atleta passa a ter notificações, como o Manager App:
--   * treinos: aviso na véspera;
--   * competições: nova competição cadastrada para a equipe (todos os atletas da equipe), convocação, véspera da competição
--     (chegar 1h antes);
--   * mensalidades: cobrança disponível para pagar, vencimento próximo, atraso e pagamento confirmado;
--   * comunicados enviados pelo Huddle.
--
-- Como funciona:
--   * v2_portal_notifications: uma linha por conta (auth.users) e atleta. dedupe_key é única: gatilhos e a rotina diária podem
--     rodar de novo sem repetir aviso. Cada linha nova chama a Edge Function portal-push, que envia ao celular
--     (v2_portal_push_subscriptions; mesma chave VAPID do Manager App). Fica separada de public.notifications (Manager App):
--     lá a conta precisa de profiles e o toque abre telas do Manager.
--   * Quem recebe: a mesma regra de private.v2_portal_link → atleta maior de idade recebe na própria conta (relation 'self');
--     menor (ou sem nascimento) recebe na conta do responsável (relation 'guardian').
--   * Convocações: o Manager App grava a convocação (v2_competition_callups, pela função record_callup) ao enviar a lista.
--     Antes, a convocação só gerava o PDF por e-mail (Apps Script) e não ficava no banco.
--   * Rotina diária (cron, 21h UTC = 18h de Brasília): treino e competição de amanhã. Mensalidades às 12h UTC (9h de Brasília).
--   * Mensalidades: só ambiente de produção; atleta isento não recebe aviso de cobrança. Os gatilhos de pagamento nunca
--     interrompem a gravação da cobrança (qualquer erro é ignorado).
--   * my_payment_exemptions(): o app mostra "atleta isento" no mês a mês (a isenção ficava só no Huddle).
begin;

-- ─── Avisos do app ───
create table if not exists public.v2_portal_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  athlete_id uuid references public.athletes(id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null default '',
  url text not null default './',
  dedupe_key text not null unique,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  pushed_at timestamptz
);
create index if not exists v2_portal_notifications_user_idx on public.v2_portal_notifications (user_id, created_at desc);
alter table public.v2_portal_notifications enable row level security;
revoke all on public.v2_portal_notifications from public, anon, authenticated;
grant select on public.v2_portal_notifications to authenticated;
drop policy if exists v2_portal_notifications_own on public.v2_portal_notifications;
create policy v2_portal_notifications_own on public.v2_portal_notifications
  for select to authenticated using (user_id = (select auth.uid()));

-- Marca como lido (todos, ou só os informados)
create or replace function public.portal_notifications_read(p_ids uuid[] default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  update public.v2_portal_notifications set read_at = now()
   where user_id = (select auth.uid()) and read_at is null and (p_ids is null or id = any(p_ids));
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.portal_notifications_read(uuid[]) from public, anon;
grant execute on function public.portal_notifications_read(uuid[]) to authenticated;

-- ─── Aparelhos inscritos (Web Push) ───
create table if not exists public.v2_portal_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  subscription jsonb not null,
  user_agent text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
alter table public.v2_portal_push_subscriptions enable row level security;
revoke all on public.v2_portal_push_subscriptions from public, anon, authenticated;
grant select, delete on public.v2_portal_push_subscriptions to authenticated;
drop policy if exists v2_portal_push_own_read on public.v2_portal_push_subscriptions;
create policy v2_portal_push_own_read on public.v2_portal_push_subscriptions
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists v2_portal_push_own_delete on public.v2_portal_push_subscriptions;
create policy v2_portal_push_own_delete on public.v2_portal_push_subscriptions
  for delete to authenticated using (user_id = (select auth.uid()));

create or replace function public.portal_register_push(p_subscription jsonb, p_user_agent text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if v_uid is null or coalesce(p_subscription->>'endpoint', '') !~ '^https://' then raise exception 'Invalid subscription'; end if;
  insert into public.v2_portal_push_subscriptions (user_id, endpoint, subscription, user_agent)
    values (v_uid, p_subscription->>'endpoint', p_subscription, left(p_user_agent, 300))
    on conflict (endpoint) do update
      set user_id = excluded.user_id, subscription = excluded.subscription, user_agent = excluded.user_agent, last_seen_at = now();
end $$;
revoke all on function public.portal_register_push(jsonb, text) from public, anon;
grant execute on function public.portal_register_push(jsonb, text) to authenticated;

-- Envio ao celular: cada aviso novo chama a Edge Function portal-push (sem JWT; ela só envia aviso recente e ainda não enviado)
create or replace function private.portal_push_dispatch()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform net.http_post(
      url := 'https://hrakdydodcmllwnkmrkg.supabase.co/functions/v1/portal-push',
      body := jsonb_build_object('id', new.id),
      headers := '{"Content-Type": "application/json"}'::jsonb);
  exception when others then null;
  end;
  return new;
end $$;
drop trigger if exists portal_push_dispatch on public.v2_portal_notifications;
create trigger portal_push_dispatch after insert on public.v2_portal_notifications
  for each row execute function private.portal_push_dispatch();

-- ─── Quem recebe e o envio ───
-- Mesma regra de private.v2_portal_link: maior de idade → a própria conta; menor ou sem nascimento → responsável
create or replace function private.portal_recipients(p_athlete uuid)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select distinct x.user_id from public.v2_athlete_access x join public.athletes a on a.id = x.athlete_id
   where x.athlete_id = p_athlete and a.is_active is true
     and ((a.birth_date is not null and a.birth_date <= current_date - interval '18 years' and x.relation = 'self')
       or ((a.birth_date is null or a.birth_date > current_date - interval '18 years') and x.relation = 'guardian'));
$$;

create or replace function private.portal_notify(p_athlete uuid, p_kind text, p_title text, p_body text, p_url text, p_key text)
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  insert into public.v2_portal_notifications (user_id, athlete_id, kind, title, body, url, dedupe_key)
  select u, p_athlete, p_kind, left(p_title, 120), left(coalesce(p_body, ''), 400), coalesce(p_url, './'), p_key || ':' || u
    from private.portal_recipients(p_athlete) u
  on conflict (dedupe_key) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function private.portal_notify(uuid, text, text, text, text, text) from public, anon, authenticated;

-- Textos: primeiro nome com inicial maiúscula; data e hora de Brasília
create or replace function private.portal_first(p_name text) returns text language sql immutable set search_path = '' as $$
  select initcap(lower(split_part(btrim(coalesce(p_name, '')), ' ', 1)));
$$;
create or replace function private.portal_when(p_at timestamptz) returns text language sql stable set search_path = '' as $$
  select to_char(p_at at time zone 'America/Sao_Paulo', 'DD/MM') || ' às ' || to_char(p_at at time zone 'America/Sao_Paulo', 'HH24:MI');
$$;

-- ─── Competição nova: todos os atletas ativos da equipe (não só os convocados) ───
-- O Manager App grava uma linha por jogo: jogos da mesma equipe, no mesmo dia (Brasília) e com o mesmo nome são um evento só.
-- O aviso sai uma vez por evento, com o horário do primeiro jogo (o gatilho roda no fim do comando, com todas as linhas gravadas).
create or replace function private.portal_comp_key(p_team uuid, p_at timestamptz, p_name text) returns text language sql stable set search_path = '' as $$
  select p_team || ':' || to_char(p_at at time zone 'America/Sao_Paulo', 'YYYY-MM-DD') || ':' || md5(lower(btrim(coalesce(p_name, ''))));
$$;
create or replace function private.portal_on_competition()
returns trigger language plpgsql security definer set search_path = '' as $$
declare a record; v_team text; v_first timestamptz; v_games integer; v_opp text;
begin
  begin
    if new.scheduled_at is null or new.scheduled_at < now() then return new; end if;
    select name into v_team from public.teams where id = new.team_id;
    select min(c.scheduled_at), count(*), string_agg(distinct nullif(btrim(c.opponent), ''), ', ')
      into v_first, v_games, v_opp
      from public.competitions c
     where c.team_id = new.team_id and private.portal_comp_key(c.team_id, c.scheduled_at, c.name) = private.portal_comp_key(new.team_id, new.scheduled_at, new.name);
    for a in select id from public.athletes where team_id = new.team_id and is_active loop
      perform private.portal_notify(a.id, 'competition_new', 'Nova competição: ' || btrim(new.name),
        concat_ws(' · ', v_team, private.portal_when(v_first) || case when v_games > 1 then ' (' || v_games || ' jogos)' else '' end,
                  case when v_opp is not null then 'vs ' || v_opp end) || '. Confirme se está disponível.',
        './?aba=inicio', 'comp_new:' || private.portal_comp_key(new.team_id, new.scheduled_at, new.name) || ':' || a.id);
    end loop;
  exception when others then null;
  end;
  return new;
end $$;
drop trigger if exists portal_on_competition on public.competitions;
create trigger portal_on_competition after insert on public.competitions
  for each row execute function private.portal_on_competition();

-- ─── Convocações (gravadas pelo Manager App ao enviar a convocação) ───
create table if not exists public.v2_competition_callups (
  competition_id uuid not null references public.competitions(id) on delete cascade,
  athlete_id uuid not null references public.athletes(id) on delete cascade,
  position text,
  called_by uuid,
  called_at timestamptz not null default now(),
  primary key (competition_id, athlete_id)
);
alter table public.v2_competition_callups enable row level security;
revoke all on public.v2_competition_callups from public, anon, authenticated;
grant select on public.v2_competition_callups to authenticated;
drop policy if exists v2_callups_read on public.v2_competition_callups;
create policy v2_callups_read on public.v2_competition_callups for select to authenticated using (
  private.v2_portal_link(athlete_id) or (select is_admin())
  or exists (select 1 from public.competitions c join public.team_coaches tc on tc.team_id = c.team_id
              where c.id = competition_id and tc.coach_id = (select auth.uid())));

-- Grava a lista enviada: [{ "id": "<athlete uuid>", "position": "Levantador" }, ...]. Quem saiu da lista é removido.
create or replace function public.record_callup(p_competition uuid, p_athletes jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare c record; v_ids uuid[]; n integer;
begin
  select * into c from public.competitions where id = p_competition;
  if c.id is null then raise exception 'Competição não encontrada'; end if;
  if not (public.is_admin() or exists (select 1 from public.team_coaches where team_id = c.team_id and coach_id = (select auth.uid()))) then
    raise exception 'Sem permissão para convocar nesta equipe';
  end if;
  select coalesce(array_agg((e->>'id')::uuid), '{}') into v_ids from jsonb_array_elements(coalesce(p_athletes, '[]'::jsonb)) e;
  delete from public.v2_competition_callups where competition_id = p_competition and not (athlete_id = any(v_ids));
  insert into public.v2_competition_callups (competition_id, athlete_id, position, called_by)
  select p_competition, a.id, nullif(left(e->>'position', 40), ''), (select auth.uid())
    from jsonb_array_elements(coalesce(p_athletes, '[]'::jsonb)) e join public.athletes a on a.id = (e->>'id')::uuid and a.team_id = c.team_id
  on conflict (competition_id, athlete_id) do update set position = excluded.position;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.record_callup(uuid, jsonb) from public, anon;
grant execute on function public.record_callup(uuid, jsonb) to authenticated;

-- Disponibilidade informada pelo atleta no app (v2_portal_notices, kind 'event_response'), para o técnico ao convocar.
-- Vale a última resposta dada a qualquer jogo do mesmo evento (equipe, dia e nome). O Manager App só alerta: não impede convocar.
create or replace function public.competition_availability(p_competition uuid)
returns table(athlete_id uuid, available boolean, answered_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare c record;
begin
  select * into c from public.competitions where id = p_competition;
  if c.id is null then return; end if;
  if not (public.is_admin() or exists (select 1 from public.team_coaches where team_id = c.team_id and coach_id = (select auth.uid()))) then
    raise exception 'Sem permissão para esta equipe';
  end if;
  return query
    select distinct on (n.athlete_id) n.athlete_id, (n.value->>'attending')::boolean, n.created_at
      from public.v2_portal_notices n join public.competitions x on x.id::text = n.value->>'competitionId'
     where n.kind = 'event_response' and x.team_id = c.team_id
       and private.portal_comp_key(x.team_id, x.scheduled_at, x.name) = private.portal_comp_key(c.team_id, c.scheduled_at, c.name)
     order by n.athlete_id, n.created_at desc;
end $$;
revoke all on function public.competition_availability(uuid) from public, anon;
grant execute on function public.competition_availability(uuid) to authenticated;

create or replace function private.portal_on_callup()
returns trigger language plpgsql security definer set search_path = '' as $$
declare c record; v_name text; v_first timestamptz; v_gender text; v_pos text;
begin
  begin
    select * into c from public.competitions where id = new.competition_id;
    if c.scheduled_at is null or c.scheduled_at < now() then return new; end if;
    select min(x.scheduled_at) into v_first from public.competitions x
     where x.team_id = c.team_id and private.portal_comp_key(x.team_id, x.scheduled_at, x.name) = private.portal_comp_key(c.team_id, c.scheduled_at, c.name);
    -- Gênero pela equipe (teams.gender 'F'/'M'; 'Misto' fica na forma neutra) e posição no feminino para equipes femininas
    select private.portal_first(a.full_name), t.gender into v_name, v_gender
      from public.athletes a left join public.teams t on t.id = a.team_id where a.id = new.athlete_id;
    v_pos := case when v_gender = 'F' then coalesce(('{"Levantador":"Levantadora","Oposto":"Oposta","Ponteiro":"Ponteira"}'::jsonb)->>new.position, new.position) else new.position end;
    perform private.portal_notify(new.athlete_id, 'callup',
      v_name || ' foi ' || case v_gender when 'F' then 'convocada' when 'M' then 'convocado' else 'convocado(a)' end || '!',
      btrim(c.name) || coalesce(' (' || v_pos || ')', '') || ' · ' || private.portal_when(v_first) || '. Chegue às '
        || to_char((v_first - interval '1 hour') at time zone 'America/Sao_Paulo', 'HH24:MI') || ', 1h antes.',
      './?aba=inicio', 'callup:' || private.portal_comp_key(c.team_id, c.scheduled_at, c.name) || ':' || new.athlete_id);
  exception when others then null;
  end;
  return new;
end $$;
drop trigger if exists portal_on_callup on public.v2_competition_callups;
create trigger portal_on_callup after insert on public.v2_competition_callups
  for each row execute function private.portal_on_callup();

-- ─── Comunicados do Huddle ───
create or replace function private.portal_on_announcement()
returns trigger language plpgsql security definer set search_path = '' as $$
declare an record;
begin
  begin
    select * into an from public.v2_announcements where id = new.announcement_id;
    if an.id is null or an.archived_at is not null then return new; end if;
    perform private.portal_notify(new.athlete_id, 'announcement', 'Comunicado: ' || an.title,
      left(regexp_replace(an.body, '\s+', ' ', 'g'), 160), './?aba=inicio', 'ann:' || an.id || ':' || new.athlete_id);
  exception when others then null;
  end;
  return new;
end $$;
drop trigger if exists portal_on_announcement on public.v2_announcement_recipients;
create trigger portal_on_announcement after insert on public.v2_announcement_recipients
  for each row execute function private.portal_on_announcement();

-- ─── Mensalidades ───
create or replace function private.portal_exempt(p_athlete uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select exempt from public.v2_athlete_payment_settings where athlete_id = p_athlete), false);
$$;
-- Nome da cobrança no aviso
create or replace function private.portal_charge_label(p public.billing_payments) returns text language sql stable set search_path = '' as $$
  select case p.kind
    when 'mensalidade' then 'Mensalidade de ' || (array['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'])
      [case when p.reference_month ~ '^\d{4}-\d{2}' then substr(p.reference_month, 6, 2)::int else extract(month from p.due_date)::int end]
    when 'rematricula' then 'Rematrícula' when 'matricula' then 'Matrícula' when 'pacote' then 'Pacote de mensalidades'
    else coalesce(nullif(btrim(p.description), ''), 'Cobrança') end;
$$;
create or replace function private.portal_money(p_cents bigint) returns text language sql immutable set search_path = '' as $$
  select 'R$ ' || replace(replace(replace(to_char(coalesce(p_cents, 0) / 100.0, 'FM999G999G990D00'), ',', '#'), '.', ','), '#', '.');
$$;

-- Pagamento confirmado: na hora
create or replace function private.portal_on_payment()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    if new.env = 'production' and new.athlete_id is not null and new.status in ('RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH')
       and (tg_op = 'INSERT' or old.status is distinct from new.status)
       and (tg_op = 'INSERT' or old.status not in ('RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH')) then
      perform private.portal_notify(new.athlete_id, 'payment_ok', 'Pagamento confirmado',
        private.portal_charge_label(new) || ' · ' || private.portal_money(new.value_cents) || '. Obrigado!',
        './?aba=mensalidades', 'pay_ok:' || new.id);
    end if;
  exception when others then null;
  end;
  return new;
end $$;
drop trigger if exists portal_on_payment on public.billing_payments;
create trigger portal_on_payment after insert or update of status on public.billing_payments
  for each row execute function private.portal_on_payment();

-- Contrato 2027, cláusula 4.2: vencimento em fim de semana ou feriado nacional → o primeiro dia útil seguinte ainda é em dia
-- (cobranças com desconto de pontualidade). Mesma regra de js/portal-billing.js (businessDue) e de billing-payment.mjs.
create or replace function private.portal_easter(y integer) returns date language plpgsql immutable set search_path = '' as $$
declare a int := y % 19; b int := y / 100; c int := y % 100; d int := b / 4; e int := b % 4; f int := (b + 8) / 25; g int := (b - f + 1) / 3;
  h int := (19 * a + b - d - g + 15) % 30; i int := c / 4; k int := c % 4; l int := (32 + 2 * e + 2 * i - h - k) % 7; m int := (a + 11 * h + 22 * l) / 451;
begin
  return make_date(y, (h + l - 7 * m + 114) / 31, ((h + l - 7 * m + 114) % 31) + 1);
end $$;
create or replace function private.portal_business_due(p_due date) returns date language plpgsql immutable set search_path = '' as $$
declare d date := p_due; e date;
begin
  for i in 1 .. 10 loop
    e := private.portal_easter(extract(year from d)::int);
    if extract(isodow from d) < 6 and to_char(d, 'MM-DD') <> all (array['01-01','04-21','05-01','09-07','10-12','11-02','11-15','11-20','12-25'])
       and d <> all (array[e - 48, e - 47, e - 2, e + 60]) then return d; end if;
    d := d + 1;
  end loop;
  return d;
end $$;

-- Rotina das mensalidades (uma vez por dia). Cada aviso tem a própria chave, então vale uma vez por cobrança:
-- disponível (mês já chegou), vence em 3 dias e em atraso. Isento não recebe aviso de mensalidade (outras cobranças, sim).
create or replace function private.portal_billing_tick()
returns integer language plpgsql security definer set search_path = '' as $$
declare p public.billing_payments; v_today date := (now() at time zone 'America/Sao_Paulo')::date; n integer := 0; v_auto boolean; v_late boolean;
begin
  for p in select * from public.billing_payments
            where env = 'production' and athlete_id is not null and status in ('PENDING', 'OVERDUE')
              and due_date is not null and due_date >= v_today - 60 loop
    if p.kind = 'mensalidade' and private.portal_exempt(p.athlete_id) then continue; end if;
    v_auto := false;
    select coalesce(s.method = 'CREDIT_CARD' or s.automatic_mode = 'PIX_AUTOMATIC', false) into v_auto
      from public.billing_subscriptions s where s.id = p.subscription_id;
    v_auto := coalesce(v_auto, false);
    v_late := case when coalesce(case when p.policy_snapshot->>'punctuality' ~ '^[0-9]+(\.[0-9]+)?$' then (p.policy_snapshot->>'punctuality')::numeric end, 0) > 0 then v_today > private.portal_business_due(p.due_date)
                   else p.status = 'OVERDUE' or p.due_date < v_today end;
    if v_late then
      if not v_auto then
        n := n + private.portal_notify(p.athlete_id, 'payment_late', 'Mensalidade em atraso',
          private.portal_charge_label(p) || ' venceu em ' || to_char(p.due_date, 'DD/MM') || '. Pague pelo app para evitar novos encargos.',
          './?aba=mensalidades', 'pay_late:' || p.id);
      end if;
      continue;
    end if;
    if not v_auto and coalesce(case when p.reference_month ~ '^\d{4}-\d{2}' then left(p.reference_month, 7) end, to_char(p.due_date, 'YYYY-MM')) <= to_char(v_today, 'YYYY-MM') then
      -- Disponível: a cobrança do mês já pode ser paga (meses futuros aparecem como "prevista" no app)
      n := n + private.portal_notify(p.athlete_id, 'payment_open', private.portal_charge_label(p) || ' disponível',
        private.portal_money(p.value_cents) || ', vence em ' || to_char(p.due_date, 'DD/MM') || '. Já dá para pagar pelo app.',
        './?aba=mensalidades', 'pay_open:' || p.id);
    end if;
    if p.due_date between v_today + 1 and v_today + 3 then
      n := n + private.portal_notify(p.athlete_id, 'payment_due', 'Vencimento em ' || (p.due_date - v_today) || case when p.due_date - v_today = 1 then ' dia' else ' dias' end,
        private.portal_charge_label(p) || ' · ' || private.portal_money(p.value_cents) || ', vence em ' || to_char(p.due_date, 'DD/MM') || '.'
          || case when v_auto then ' Será cobrada automaticamente.' else '' end,
        './?aba=mensalidades', 'pay_due:' || p.id);
    end if;
  end loop;
  return n;
end $$;

-- ─── Véspera: treino e competição de amanhã (rotina às 18h de Brasília) ───
-- Mesma montagem da agenda do app (js/athlete-live.js → portalSchedule): grade do ciclo (team_season_schedules) ou da equipe,
-- mudanças de horário e treinos extras do dia (v2_training_changes) e cancelamentos (v2_training_cancellations).
create or replace function private.portal_team_slots(p_team uuid, p_day date)
returns table(start_time text, end_time text) language plpgsql stable security definer set search_path = '' as $$
declare v_grade jsonb; v_active boolean; v_found boolean; ch record;
begin
  if exists (select 1 from public.v2_training_cancellations where team_id = p_team and training_date = p_day) then return; end if;
  select schedule, active, true into v_grade, v_active, v_found from public.team_season_schedules where team_id = p_team and season = extract(year from p_day)::int;
  if coalesce(v_found, false) then
    if not v_active then v_grade := '[]'::jsonb; end if;
  else
    select training_schedule into v_grade from public.teams where id = p_team;
  end if;
  if jsonb_typeof(v_grade) = 'object' then
    select coalesce(jsonb_agg(value || jsonb_build_object('day', key::int)), '[]'::jsonb) into v_grade from jsonb_each(v_grade);
  end if;
  select * into ch from public.v2_training_changes where team_id = p_team and training_date = p_day and kind = 'change' limit 1;
  return query
    select case when ch.id is not null then to_char(ch.start_time, 'HH24:MI') else s->>'start' end,
           case when ch.id is not null then to_char(ch.end_time, 'HH24:MI') else s->>'end' end
      from jsonb_array_elements(coalesce(v_grade, '[]'::jsonb)) s
     where (s->>'day')::int = extract(dow from p_day)::int
    union all
    select to_char(x.start_time, 'HH24:MI'), to_char(x.end_time, 'HH24:MI')
      from public.v2_training_changes x where x.team_id = p_team and x.training_date = p_day and x.kind = 'extra'
    order by 1;
end $$;

create or replace function private.portal_eve_tick()
returns integer language plpgsql security definer set search_path = '' as $$
declare v_day date := (now() at time zone 'America/Sao_Paulo')::date + 1; t record; a record; c record; v_slots text; n integer := 0;
begin
  -- Treino amanhã: equipes ativas com treino no dia; quem já avisou ausência não recebe
  for t in select tm.id, tm.name, coalesce(l.venue, l.name) as place from public.teams tm left join public.training_locations l on l.id = tm.location_id
            where tm.is_active loop
    select string_agg(start_time || ' às ' || end_time, ' e ') into v_slots from private.portal_team_slots(t.id, v_day);
    if v_slots is null then continue; end if;
    for a in select id from public.athletes where team_id = t.id and is_active
              and not exists (select 1 from public.v2_portal_notices pn where pn.athlete_id = athletes.id and pn.kind = 'absence' and pn.subject_date = v_day) loop
      n := n + private.portal_notify(a.id, 'training_tomorrow', 'Amanhã tem treino',
        t.name || ' · ' || v_slots || coalesce(' · ' || t.place, '') || '. Não vai? Avise a ausência pelo app.',
        './?aba=agenda', 'train:' || v_day || ':' || a.id);
    end loop;
  end loop;
  -- Competição amanhã (um aviso por evento: jogos da equipe no mesmo dia e com o mesmo nome; horário do primeiro jogo).
  -- Recebem os convocados; sem convocação gravada, toda a equipe, menos quem respondeu que não vai e não confirmou nenhum jogo.
  for c in select private.portal_comp_key(team_id, scheduled_at, name) as gkey, team_id, min(btrim(name)) as name, min(scheduled_at) as first_at,
                  array_agg(id) as ids, min(nullif(btrim(coalesce(venue_name, '')), '')) as place
             from public.competitions
            where (scheduled_at at time zone 'America/Sao_Paulo')::date = v_day and coalesce(status, '') not in ('cancelled', 'canceled', 'finished', 'completed')
            group by 1, 2 loop
    for a in select ath.id from public.athletes ath
              where ath.team_id = c.team_id and ath.is_active
                and (not exists (select 1 from public.v2_competition_callups k where k.competition_id = any(c.ids))
                     or exists (select 1 from public.v2_competition_callups k where k.competition_id = any(c.ids) and k.athlete_id = ath.id))
                and not (
                  exists (select 1 from (select distinct on (pn.value->>'competitionId') pn.value->>'attending' as att from public.v2_portal_notices pn
                                          where pn.athlete_id = ath.id and pn.kind = 'event_response' and pn.value->>'competitionId' = any(c.ids::text[])
                                          order by pn.value->>'competitionId', pn.created_at desc) r where r.att = 'false')
                  and not exists (select 1 from (select distinct on (pn.value->>'competitionId') pn.value->>'attending' as att from public.v2_portal_notices pn
                                          where pn.athlete_id = ath.id and pn.kind = 'event_response' and pn.value->>'competitionId' = any(c.ids::text[])
                                          order by pn.value->>'competitionId', pn.created_at desc) r where r.att = 'true')) loop
      n := n + private.portal_notify(a.id, 'competition_tomorrow', 'Amanhã é dia de competição!',
        c.name || ' às ' || to_char(c.first_at at time zone 'America/Sao_Paulo', 'HH24:MI') || coalesce(' · ' || c.place, '')
          || '. Chegue com 1h de antecedência, às ' || to_char((c.first_at - interval '1 hour') at time zone 'America/Sao_Paulo', 'HH24:MI') || '.',
        './?aba=inicio', 'comp_eve:' || c.gkey || ':' || a.id);
    end loop;
  end loop;
  return n;
end $$;

-- Execução manual ou pelo cron (só o servidor)
revoke all on function private.portal_eve_tick() from public, anon, authenticated;
revoke all on function private.portal_billing_tick() from public, anon, authenticated;
revoke all on function private.portal_team_slots(uuid, date) from public, anon, authenticated;

do $$ begin
  perform cron.unschedule('portal-eve') where exists (select 1 from cron.job where jobname = 'portal-eve');
  perform cron.unschedule('portal-billing') where exists (select 1 from cron.job where jobname = 'portal-billing');
end $$;
select cron.schedule('portal-eve', '0 21 * * *', $$ select private.portal_eve_tick(); $$);
select cron.schedule('portal-billing', '0 12 * * *', $$ select private.portal_billing_tick(); $$);

-- ─── Confirmação de presença no treino (app: botão ✓; o ✕ continua sendo a ausência justificada, kind 'absence') ───
alter table public.v2_portal_notices drop constraint if exists v2_portal_notices_kind_check;
alter table public.v2_portal_notices add constraint v2_portal_notices_kind_check
  check (kind = any (array['absence', 'event_response', 'image_consent', 'health_update', 'presence']));

-- ─── Isenção visível no app ───
create or replace function public.my_payment_exemptions()
returns setof uuid language sql stable security definer set search_path = '' as $$
  select s.athlete_id from public.v2_athlete_payment_settings s where s.exempt is true and private.v2_portal_link(s.athlete_id);
$$;
revoke all on function public.my_payment_exemptions() from public, anon;
grant execute on function public.my_payment_exemptions() to authenticated;

commit;
