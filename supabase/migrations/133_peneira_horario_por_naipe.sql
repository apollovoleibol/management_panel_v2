-- 133: horário da seletiva por naipe (19/12/2026). Feminino e masculino têm horários diferentes, no adulto e na base.
-- time_text_f e time_text_m valem para cada naipe; o time_text antigo segue como horário único (vale quando o do naipe está vazio).
alter table public.peneira_days add column if not exists time_text_f text check (time_text_f is null or length(time_text_f) <= 120);
alter table public.peneira_days add column if not exists time_text_m text check (time_text_m is null or length(time_text_m) <= 120);
