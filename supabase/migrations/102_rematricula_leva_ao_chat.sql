-- 102 · Quem está com a matrícula em andamento pelo chat é levado de volta ao chat ao entrar na rematrícula (09/12/2026)
--
-- Decisão do usuário: o chat é o lugar de concluir a matrícula de quem fez a aula experimental. Se a pessoa abre o formulário da
-- rematrícula e se identifica, o sistema reconhece o processo do chat e a tela a leva direto para lá (com o WhatsApp já preenchido).
--
-- Em andamento pelo chat é:
--   * agendamento aprovado pelo técnico (IN_REGISTRATION/APPROVED), sem ficha de atleta e não arquivado, com o mesmo WhatsApp.
--     Os agendamentos não guardam data de nascimento: na identificação (CPF ou WhatsApp + nascimento) vale o WhatsApp, quando
--     nenhum(a) atleta ativo(a) é encontrado(a); na matrícula do zero, o WhatsApp e o primeiro nome do(a) atleta
--     (para não desviar o irmão ou a irmã de quem está no chat);
--   * matrícula pelo chat aguardando pagamento (o(a) atleta já foi criado(a) ativo(a)).
-- Matrícula pelo chat já paga: a rematrícula não abre e explica que a matrícula 2027 já foi feita (como a trava da 101).
-- Com irmãos, só o(a) atleta do chat sai da sessão; os demais seguem na rematrícula.
--
-- Resposta para a tela: { ok: false, chat: 'continue' | 'done', whatsapp, error }.
begin;

create or replace function private.reenroll_chat_route(p_ids uuid[], p_phone text, p_name text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_chat uuid[]; v_rest uuid[]; v_wa text;
  -- WhatsApp no formato do campo do chat: (41) 99999-0000
  v_continue constant text := 'A matrícula deste(a) atleta está em andamento pelo chat da Apollo e é concluída por lá. Estamos levando você até o chat.';
  v_done constant text := 'A matrícula 2027 deste(a) atleta já foi feita pelo chat da Apollo. Não é preciso fazer a rematrícula nem pagar taxa: as próximas mensalidades aparecem na Área do Atleta.';
begin
  if p_ids is not null then
    select array_agg(x) into v_chat from unnest(p_ids) x
     where exists (select 1 from public.enrollments e where e.athlete_id = x and e.status in ('awaiting_payment', 'paid'));
  end if;
  if v_chat is not null then
    select array_agg(x) into v_rest from unnest(p_ids) x where not (x = any (v_chat));
    if v_rest is not null then return jsonb_build_object('ids', to_jsonb(v_rest)); end if;
    select t.whatsapp_phone into v_wa from public.enrollments e join public.tryouts t on t.id = e.tryout_id
     where e.athlete_id = any (v_chat) and e.status = 'awaiting_payment' order by e.created_at desc limit 1;
    if found then
      return jsonb_build_object('answer', jsonb_build_object('ok', false, 'chat', 'continue', 'error', v_continue,
        'whatsapp', (select case when d is not null then '(' || left(d, 2) || ') ' || substr(d, 3, 5) || '-' || substr(d, 8) end
                     from (select coalesce(private.reenroll_phone(v_wa), p_phone) d) w)));
    end if;
    return jsonb_build_object('answer', jsonb_build_object('ok', false, 'chat', 'done', 'error', v_done));
  end if;
  if p_ids is null and p_phone is not null and exists (
      select 1 from public.tryouts t
       where upper(coalesce(t.status, '')) in ('IN_REGISTRATION', 'APPROVED') and t.athlete_id is null and t.archived_at is null
         and (private.reenroll_phone(t.whatsapp_phone) = p_phone or private.reenroll_phone(t.phone) = p_phone)
         and (p_name is null or split_part(private.reenroll_norm_name(coalesce(nullif(btrim(t.minor_name), ''), t.name)), ' ', 1)
                                = split_part(private.reenroll_norm_name(p_name), ' ', 1))) then
    return jsonb_build_object('answer', jsonb_build_object('ok', false, 'chat', 'continue', 'error', v_continue,
      'whatsapp', '(' || left(p_phone, 2) || ') ' || substr(p_phone, 3, 5) || '-' || substr(p_phone, 8)));
  end if;
  return jsonb_strip_nulls(jsonb_build_object('ids', to_jsonb(p_ids)));
end $$;
revoke all on function private.reenroll_chat_route(uuid[], text, text) from public, anon, authenticated;

do $$
declare v_def text; v_new text;
  v_block constant text := '
  v_chat := private.reenroll_chat_route(v_ids, v_phone, %s); -- 102
  if v_chat ? ''answer'' then
    insert into private.reenroll_attempts(ident, ip, ok) values (v_ident, v_ip, true);
    return v_chat -> ''answer'';
  end if;
  select array_agg(x::uuid) into v_ids from jsonb_array_elements_text(coalesce(v_chat -> ''ids'', ''[]''::jsonb)) x;
';
begin
  -- Identificação (CPF ou WhatsApp + nascimento)
  select pg_get_functiondef('public.reenroll_start(text,date,text)'::regprocedure) into v_def;
  if position('reenroll_chat_route' in v_def) = 0 then
    v_new := replace(v_def, 'v_ids uuid[]; v_others int;', 'v_ids uuid[]; v_chat jsonb; v_others int;');
    if v_new = v_def then raise exception '102 reenroll_start: declarações não encontradas'; end if;
    v_def := v_new;
    v_new := replace(v_def, '  insert into private.reenroll_attempts(ident, ip, ok) values (v_ident, v_ip, v_ids is not null);',
      format(v_block, 'null') || '  insert into private.reenroll_attempts(ident, ip, ok) values (v_ident, v_ip, v_ids is not null);');
    if v_new = v_def then raise exception '102 reenroll_start: registro da tentativa não encontrado'; end if;
    execute v_new;
  end if;

  -- Matrícula do zero (nome, nascimento, CPF e WhatsApp): antes de procurar homônimos e de criar o rascunho
  select pg_get_functiondef('public.reenroll_start_new(text,date,text,text,text)'::regprocedure) into v_def;
  if position('reenroll_chat_route' in v_def) = 0 then
    v_new := replace(v_def, 'v_minor boolean; v_ids uuid[];', 'v_minor boolean; v_ids uuid[]; v_chat jsonb;');
    if v_new = v_def then raise exception '102 reenroll_start_new: declarações não encontradas'; end if;
    v_def := v_new;
    v_new := replace(v_def, '  -- Mesmo nome e nascimento de um(a) atleta ativo(a), mas com outro CPF e WhatsApp',
      format(v_block, 'v_name') || '  -- Mesmo nome e nascimento de um(a) atleta ativo(a), mas com outro CPF e WhatsApp');
    if v_new = v_def then raise exception '102 reenroll_start_new: ponto da busca por homônimos não encontrado'; end if;
    execute v_new;
  end if;
end $$;

commit;
