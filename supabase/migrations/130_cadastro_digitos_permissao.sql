-- 130 · Cadastro de atleta pelo Huddle voltava "permission denied for function athlete_doc_digits" (17/12/2026)
--
-- O gatilho da 103 (private.normalize_athlete_docs) rodava com a permissão de quem grava e chamava funções private sem
-- permissão para o perfil logado. Quem grava direto na tabela athletes (cadastro manual, edição de telefone ou CPF no Huddle
-- e no Manager) recebia o erro. O gatilho passa a rodar com a permissão do dono (security definer); ele só ajusta os
-- campos da própria linha (cpf, parent_cpf, phone, parent_phone). Quem pode gravar na tabela continua decidido pela RLS.
begin;
alter function private.normalize_athlete_docs() security definer;
commit;
