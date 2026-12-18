-- Desfaz a 130 (o cadastro direto pelo Huddle volta a dar "permission denied for function athlete_doc_digits").
begin;
alter function private.normalize_athlete_docs() security invoker;
commit;
