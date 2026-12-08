-- Desfaz a 093: a bonificação volta a valer a partir de janeiro de 2027.
begin;

create or replace function private.bonus_defaults() returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'effective_from', '2027-01-01',
    'calls_pct', 5, 'call_grace_min', 30,
    'presence_threshold', 75, 'presence_pct_1', 5, 'presence_pct_2', 7, 'presence_pct_3', 10,
    'eval_low_from', 70, 'eval_high_above', 80, 'eval_low_pct', 2, 'eval_high_pct', 5,
    'eval_open_day', 20, 'eval_min_responses', 3, 'eval_first_month', '2027-02-01',
    'subs_limit', 2)
$$;

revoke all on function private.bonus_defaults() from public, anon, authenticated;

commit;
