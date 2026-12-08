-- 093 · A bonificação dos técnicos começa em fevereiro de 2027.
--   O calendário da Apollo volta em 16/01/2027, então janeiro não fecha como um mês inteiro de treinos.
--   effective_from passa de 2027-01-01 para 2027-02-01: janeiro fica sem bônus, sem liga e sem pagamento de bônus.
--   A Avaliação Mensal já começava em 02/2027 (086), então o primeiro mês do programa tem os três critérios.
--   bonus_settings_save grava o conjunto inteiro de regras; por isso também se tira effective_from das regras já salvas,
--   para valer o padrão novo.
begin;

create or replace function private.bonus_defaults() returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'effective_from', '2027-02-01',
    'calls_pct', 5, 'call_grace_min', 30,
    'presence_threshold', 75, 'presence_pct_1', 5, 'presence_pct_2', 7, 'presence_pct_3', 10,
    'eval_low_from', 70, 'eval_high_above', 80, 'eval_low_pct', 2, 'eval_high_pct', 5,
    'eval_open_day', 20, 'eval_min_responses', 3, 'eval_first_month', '2027-02-01',
    'subs_limit', 2)
$$;

update public.v2_bonus_settings set settings = settings - 'effective_from' where settings ? 'effective_from';

revoke all on function private.bonus_defaults() from public, anon, authenticated;

commit;
