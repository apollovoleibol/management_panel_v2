/* Ciclo anual (base): o painel trabalha com um ciclo por vez, de 01/01 a 31/12, no fuso de Brasília.
 * Fonte da verdade: public.season_info() (migração 064). Se a chamada falhar, vale o ano de Brasília.
 * Eventos com data própria (presenças, treinos, tarefas, agendamentos...) pertencem ao ciclo do ano da sua data. */
'use strict';

const SEASON_TZ = 'America/Sao_Paulo';
const SEASON_OFFSET = '-03:00'; // Brasília não tem horário de verão desde 2019

function seasonBrazilYear(now = new Date()) {
  return Number(new Intl.DateTimeFormat('en-CA', { timeZone: SEASON_TZ, year: 'numeric' }).format(now));
}
function seasonWindow(year) {
  const y = Number(year);
  return { year: y, start: y + '-01-01', end: y + '-12-31', startTs: y + '-01-01T00:00:00' + SEASON_OFFSET, endTs: (y + 1) + '-01-01T00:00:00' + SEASON_OFFSET };
}
function seasonNormalize(info, now = new Date()) {
  const year = Number(info && info.year) || seasonBrazilYear(now);
  return Object.assign(seasonWindow(year), {
    graceUntil: (info && info.grace_until) || null,
    preview: !!(info && info.preview === true),
    currentYear: Number(info && info.current_year) || seasonBrazilYear(now),
    years: info && Array.isArray(info.years) && info.years.length ? info.years.map(Number) : [year],
    loaded: !!info
  });
}
// Um dia (AAAA-MM-DD) ou um instante (ISO com hora) pertence ao ciclo?
function seasonHas(season, value) {
  if (!value) return false;
  const s = String(value);
  if (s.length === 10) return s >= season.start && s <= season.end;
  const t = Date.parse(s);
  return Number.isFinite(t) && t >= Date.parse(season.startTs) && t < Date.parse(season.endTs);
}
// Recorta uma consulta do Supabase pela janela do ciclo (timestamp por padrão; isDate para colunas date)
function seasonApply(query, season, column, isDate = false) {
  return isDate ? query.gte(column, season.start).lte(column, season.end) : query.gte(column, season.startTs).lt(column, season.endTs);
}

let SEASON = seasonNormalize(null);

function seasonRenderChip() {
  const el = document.getElementById('seasonChip');
  if (!el) return;
  el.textContent = 'Ciclo ' + SEASON.year;
  el.hidden = false;
  el.classList.toggle('preview', SEASON.preview);
  el.title = SEASON.preview ? 'Pré-visualização: este não é o ciclo em andamento' : 'Ciclo em andamento';
}

async function seasonLoad(preview = null) {
  let info = null;
  try {
    const { data, error } = await financeDbClient().rpc('season_info', { p_preview: preview });
    if (!error) info = data;
  } catch (_) { /* sem sessão ou sem rede: vale o ano de Brasília */ }
  SEASON = seasonNormalize(info);
  seasonRenderChip();
  return SEASON;
}

if (typeof module !== 'undefined') module.exports = { seasonBrazilYear, seasonWindow, seasonNormalize, seasonHas, seasonApply };
else seasonRenderChip();
