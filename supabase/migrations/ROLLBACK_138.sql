-- Desfaz a 138 (Agenda do sistema). Só leitura: nada a restaurar além das funções.
drop function if exists public.ops_agenda(date, date);
drop function if exists private.ops_agenda_core(date, date);
