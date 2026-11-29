-- 054 · Desempenho: o painel lê presenças ordenadas por (log_id, athlete_id) em páginas de 500.
-- Só existiam índices separados por coluna, então cada página reordenava a tabela inteira.
-- O índice composto permite percorrer já na ordem pedida e deixa cada página barata.
create index if not exists idx_attendance_log_athlete on public.attendance (log_id, athlete_id);
analyze public.attendance;
