-- 061: sigilo financeiro dos atletas.
-- Tira do papel `authenticated` a leitura e a escrita de athletes.payment_plan e athletes.payment_bank.
-- Os valores continuam em public.v2_athlete_payment_settings (migração 018), protegida por RLS
-- (private.v2_can('packages', ...)). Os valores legados ficam parados na tabela, sem apagar nada.
--
-- Por que reconceder coluna a coluna: no Postgres, um GRANT de tabela inteira prevalece sobre
-- um REVOKE de coluna. É preciso revogar a tabela inteira e conceder de volta tudo, menos as duas colunas.
--
-- Efeitos:
--   * `select *` (e `.select()` sem colunas, inclusive depois de insert/update) passa a dar erro para `authenticated`.
--     Os clientes precisam listar as colunas. Já foram adaptados: Huddle e Manager App.
--   * Colunas NOVAS de athletes não recebem concessão automática: toda migração que adicionar coluna
--     precisa conceder select/insert/update dela a `authenticated`.
--   * `anon` e `service_role` não mudam. Gatilhos 018 continuam copiando escritas legadas do anon (chatbot v1).
-- Desfazer: supabase/ROLLBACK_061.sql.
begin;

do $$
declare cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'athletes'
     and column_name not in ('payment_plan', 'payment_bank');

  revoke select, insert, update on public.athletes from authenticated;
  revoke select (payment_plan, payment_bank), insert (payment_plan, payment_bank), update (payment_plan, payment_bank)
    on public.athletes from authenticated;

  execute format('grant select (%1$s), insert (%1$s), update (%1$s) on public.athletes to authenticated', cols);
end $$;

commit;
