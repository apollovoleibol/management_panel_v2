-- 115 · Linha do tempo do agendamento no ciclo 2027 (11/12/2026)
--
-- O painel passa a mostrar, em cada agendamento, a jornada agendou > teste > aprovação > matrícula > pagamento, sem Tecnofit.
-- Duas peças:
--   1. enroll_progress: em qual página da matrícula do chat a pessoa está e quando editou pela última vez. A função `enroll`
--      grava a cada página aberta (só o código da página e a hora, nenhum dado pessoal). Sem leitura direta: só a função abaixo.
--   2. manager_booking_journey(p_tryouts): por agendamento, os horários de cada mudança de status, a matrícula, a página do
--      cadastro e a cobrança da 1ª mensalidade como o Asaas informou (billing_payments, alimentada pelo aviso do Asaas).
--      Não devolve CPF nem e-mail. Vale para todo perfil que vê agendamentos, dentro do seu escopo de equipes.
-- Nada de cobrança muda.
begin;

create table if not exists public.enroll_progress (
  tryout_id uuid primary key references public.tryouts(id) on delete cascade,
  page text not null check (page ~ '^[a-z0-9-]{1,40}$'),
  page_index smallint not null check (page_index between 0 and 40),
  page_total smallint not null check (page_total between 1 and 40),
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.enroll_progress enable row level security;
revoke all on public.enroll_progress from public, anon, authenticated;

create or replace function public.enroll_progress_save(p_tryout uuid, p_page text, p_index int, p_total int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.enroll_progress as p (tryout_id, page, page_index, page_total)
    values (p_tryout, p_page, p_index, p_total)
  on conflict (tryout_id) do update set page = excluded.page, page_index = excluded.page_index,
    page_total = excluded.page_total, updated_at = now();
end $$;
revoke all on function public.enroll_progress_save(uuid, text, int, int) from public, anon, authenticated;
grant execute on function public.enroll_progress_save(uuid, text, int, int) to service_role;

create or replace function public.manager_booking_journey(p_tryouts uuid[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Acesso restrito.' using errcode = '42501'; end if;
  if not coalesce(private.v2_can('bookings', 'view'), false) then return '[]'::jsonb; end if;
  if coalesce(cardinality(p_tryouts), 0) = 0 then return '[]'::jsonb; end if;
  if cardinality(p_tryouts) > 2000 then raise exception 'Pedido grande demais.' using errcode = '22023'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'tryout_id', t.id,
      'events', coalesce((select jsonb_agg(jsonb_build_object('status', e.status, 'at', e.changed_at) order by e.changed_at)
                            from public.tryout_status_events e where e.tryout_id = t.id), '[]'::jsonb),
      'progress', (select jsonb_build_object('page', p.page, 'index', p.page_index, 'total', p.page_total,
                                             'started_at', p.started_at, 'updated_at', p.updated_at)
                     from public.enroll_progress p where p.tryout_id = t.id),
      'enrollment', (select jsonb_build_object('status', e.status, 'created_at', e.created_at, 'updated_at', e.updated_at,
                                               'first_cents', e.first_cents, 'start_date', e.start_date)
                       from public.enrollments e where e.tryout_id = t.id
                      order by (e.status = 'paid') desc, (e.status = 'awaiting_payment') desc, e.created_at desc limit 1),
      'payment', (select jsonb_build_object('status', bp.status, 'due_date', bp.due_date, 'paid_at', bp.paid_at,
                                            'value_cents', bp.value_cents, 'type', bp.billing_type)
                    from public.enrollments e join public.billing_payments bp on bp.asaas_payment_id = e.asaas_payment_id
                   where e.tryout_id = t.id order by e.created_at desc limit 1)
    ))
      from public.tryouts t
     where t.id = any (p_tryouts) and private.v2_tryout_team_scope(t.team_id, t.target_team)
  ), '[]'::jsonb);
end $$;
revoke all on function public.manager_booking_journey(uuid[]) from public, anon;
grant execute on function public.manager_booking_journey(uuid[]) to authenticated;

commit;
