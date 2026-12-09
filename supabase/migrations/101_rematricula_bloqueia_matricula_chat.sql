-- 101 · Quem já se matriculou pelo chat não passa pela rematrícula 2027 (correção de 09/12/2026)
--
-- O problema: a matrícula pelo chat (função `enroll`, tabela public.enrollments) já cria o(a) atleta ativo(a), com o contrato 2027
-- aceito e a mensalidade recorrente a partir de janeiro. Como o(a) atleta fica ativo(a), a identificação da rematrícula também
-- o(a) encontra, e o formulário cobraria a "Taxa de rematrícula 2027" (R$ 40,00) e, depois de confirmado, poderia gerar uma
-- segunda mensalidade 2027. Caso real: atleta matriculada pelo chat em 09/12 abriu a rematrícula no mesmo dia.
--
-- A correção: com matrícula pelo chat aguardando pagamento ou paga, salvar etapas, gerar a cobrança da rematrícula e concluir são
-- recusados, com uma mensagem clara. Matrícula desfeita (enroll_rollback apaga a linha) ou cancelada não bloqueia.
-- As três funções são alteradas no ponto em que carregam a rematrícula (`r := private.reenroll_row(p_athlete);`), sem reescrever o resto.
begin;

create or replace function private.reenroll_block_chat_enrolled(p_athlete uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if exists (select 1 from public.enrollments e where e.athlete_id = p_athlete and e.status in ('awaiting_payment', 'paid')) then
    raise exception 'A matrícula 2027 deste(a) atleta já foi feita pelo chat da Apollo. Não é preciso fazer a rematrícula nem pagar taxa: as próximas mensalidades aparecem na Área do Atleta.'
      using errcode = 'P0001', hint = 'chat_enrolled';
  end if;
end $$;
revoke all on function private.reenroll_block_chat_enrolled(uuid) from public, anon, authenticated;

do $$
declare
  v_anchor constant text := 'r := private.reenroll_row(p_athlete);';
  v_guard constant text := 'r := private.reenroll_row(p_athlete);
  perform private.reenroll_block_chat_enrolled(p_athlete); -- 101';
  v_sig text; v_def text; v_new text;
begin
  foreach v_sig in array array['public.reenroll_save(text,uuid,text,jsonb)', 'public.reenroll_pay_context(text,uuid)', 'private.reenroll_finish_core(uuid)'] loop
    select pg_get_functiondef(v_sig::regprocedure) into v_def;
    if position('reenroll_block_chat_enrolled' in v_def) > 0 then continue; end if; -- já aplicada
    if (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 then
      raise exception '101 %: ponto de carga da rematrícula não encontrado (ou repetido)', v_sig;
    end if;
    v_new := replace(v_def, v_anchor, v_guard);
    execute v_new;
  end loop;
end $$;

commit;
