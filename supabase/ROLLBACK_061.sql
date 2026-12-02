-- DESFAZER a 061: devolve ao papel authenticated o acesso de tabela inteira a athletes (como antes).
grant select, insert, update on public.athletes to authenticated;
