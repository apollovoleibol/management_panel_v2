-- Desfaz a 103: tira o gatilho e devolve CPF e telefones como estavam antes da conversão
begin;
drop trigger if exists a_normalize_docs on public.athletes;
update public.athletes a set cpf = b.cpf, parent_cpf = b.parent_cpf, phone = b.phone, parent_phone = b.parent_phone
  from private.athletes_docs_before_103 b where b.athlete_id = a.id;
drop function if exists private.normalize_athlete_docs();
drop function if exists private.athlete_phone_digits(text);
drop function if exists private.athlete_doc_digits(text);
drop table if exists private.athletes_docs_before_103;
commit;
