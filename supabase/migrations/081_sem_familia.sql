-- 081 · Mensagens do servidor falam de atleta ou responsável (quem acessa), nunca de "família".
-- Troca só o texto das mensagens, no corpo atual de cada função (pg_get_functiondef), sem copiar os corpos:
--   profile_change_review (078), reenroll_remind (077) e reenroll_staff_fee (051).
-- Função que não existe ou já foi trocada é ignorada; pode rodar de novo.
-- O valor interno reenrollments.declined_by = 'familia' continua: a tela mostra "atleta ou responsável".
begin;

do $mig$
declare
  r record; v_def text; v_new text;
  v_pairs constant text[][] := array[
    ['Informe o motivo da recusa: a família vê esta resposta.', 'Informe o motivo da recusa: o atleta ou o responsável vê esta resposta.'],
    ['recuse e peça para a família enviar de novo.', 'recuse e peça para enviar de novo.'],
    ['Sem permissão para lembrar famílias.', 'Sem permissão para registrar lembretes.'],
    ['Informe de 1 a 10 atletas da mesma família.', 'Informe de 1 a 10 atletas do mesmo contato.'],
    ['Informe o motivo da recusa: ele aparece para a família.', 'Informe o motivo da recusa: ele aparece para o atleta ou o responsável.']];
begin
  for r in select p2.oid from pg_proc p2 join pg_namespace n on n.oid = p2.pronamespace
           where n.nspname = 'public' and p2.proname in ('profile_change_review', 'reenroll_remind', 'reenroll_staff_fee') loop
    v_def := pg_get_functiondef(r.oid); v_new := v_def;
    for i in 1 .. array_length(v_pairs, 1) loop v_new := replace(v_new, v_pairs[i][1], v_pairs[i][2]); end loop;
    if v_new <> v_def then execute v_new; end if;
  end loop;
  -- Nenhuma mensagem antiga pode ter ficado
  for i in 1 .. array_length(v_pairs, 1) loop
    if exists (select 1 from pg_proc p3 join pg_namespace n on n.oid = p3.pronamespace
               where n.nspname = 'public' and position(v_pairs[i][1] in p3.prosrc) > 0) then
      raise exception 'Mensagem antiga ainda presente: %', v_pairs[i][1];
    end if;
  end loop;
end
$mig$;

commit;
