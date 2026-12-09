-- 103 · CPF e telefones do cadastro de atletas só com números (decisão do usuário, 09/12/2026)
--
-- Antes: a maior parte já estava só com números (matrícula pelo chat, Tecnofit, Huddle), mas a rematrícula e os "Meus dados"
-- gravavam formatado ("109.197.999-57", "(41) 99999-0000"). Agora o banco guarda um formato só e as telas formatam na exibição.
-- Todas as comparações do banco já usam os dígitos (reenroll_digits / reenroll_phone), então nada muda nelas.
--
--   * gatilho em public.athletes (antes de gravar): cpf e parent_cpf viram só dígitos; phone e parent_phone viram o celular
--     com DDD em 11 dígitos (tira o 55 e completa o 9, como private.reenroll_phone), ou só os dígitos quando não é celular.
--     Vale para qualquer origem (rematrícula, chat, Huddle, Manager, Meus dados, importações) sem mexer em cada uma.
--   * conversão dos registros atuais, com cópia dos valores antigos em private.athletes_docs_before_103 (reversão).
begin;

create or replace function private.athlete_doc_digits(p text) returns text
language sql immutable set search_path = '' as $$ select nullif(private.reenroll_digits(p), '') $$;

create or replace function private.athlete_phone_digits(p text) returns text
language sql immutable set search_path = '' as $$
  select coalesce(private.reenroll_phone(p), nullif(regexp_replace(private.reenroll_digits(p), '^55(\d{10,11})$', '\1'), '')) $$;

create or replace function private.normalize_athlete_docs() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.cpf := private.athlete_doc_digits(new.cpf);
  new.parent_cpf := private.athlete_doc_digits(new.parent_cpf);
  new.phone := private.athlete_phone_digits(new.phone);
  new.parent_phone := private.athlete_phone_digits(new.parent_phone);
  return new;
end $$;
revoke all on function private.athlete_doc_digits(text), private.athlete_phone_digits(text), private.normalize_athlete_docs() from public, anon, authenticated;

drop trigger if exists a_normalize_docs on public.athletes;
create trigger a_normalize_docs before insert or update of cpf, parent_cpf, phone, parent_phone on public.athletes
  for each row execute function private.normalize_athlete_docs();

create table if not exists private.athletes_docs_before_103 (
  athlete_id uuid primary key, cpf text, parent_cpf text, phone text, parent_phone text, saved_at timestamptz not null default now());
revoke all on private.athletes_docs_before_103 from public, anon, authenticated;

insert into private.athletes_docs_before_103 (athlete_id, cpf, parent_cpf, phone, parent_phone)
select a.id, a.cpf, a.parent_cpf, a.phone, a.parent_phone from public.athletes a
 where a.cpf is distinct from private.athlete_doc_digits(a.cpf) or a.parent_cpf is distinct from private.athlete_doc_digits(a.parent_cpf)
    or a.phone is distinct from private.athlete_phone_digits(a.phone) or a.parent_phone is distinct from private.athlete_phone_digits(a.parent_phone)
on conflict (athlete_id) do nothing;

update public.athletes a set cpf = a.cpf, parent_cpf = a.parent_cpf, phone = a.phone, parent_phone = a.parent_phone
 where a.id in (select athlete_id from private.athletes_docs_before_103);

commit;
