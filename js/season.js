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

// Situação do atleta no ciclo: 'active' | 'out'. ('pending' não existe mais: rematrícula não paga fica fora do ciclo.)
// Ciclo sem rematrícula (2026) vale só is_active. reenroll: { [athlete_id]: 'concluida' | 'declinada' }.
function seasonAthleteState(season, athlete, reenroll, today) {
  reenroll = reenroll || {};
  today = today || new Date().toLocaleDateString('en-CA', { timeZone: SEASON_TZ });
  if (!athlete || athlete.is_active === false) return 'out';
  if (!season.graceUntil) return 'active';
  // Ciclo com rematrícula (2027 em diante): só entra quem pagou. 'concluida' vem da rematrícula concluída (paga) ou da
  // matrícula nova com a 1ª mensalidade proporcional paga (migração 114). Pendente, declinado ou sem pagamento fica fora.
  return reenroll[athlete.id] === 'concluida' ? 'active' : 'out';
}

// Fechamento do ciclo anterior: no ciclo em andamento (não no arquivo nem na prévia), até 31/01 a Folha de pagamento
// ainda mostra e fecha dezembro do ciclo anterior. Devolve a janela desse mês ou null.
function seasonCarryWindow(season = SEASON, today = new Date().toLocaleDateString('en-CA', { timeZone: SEASON_TZ })) {
  if (!season || season.preview || today > season.year + '-01-31') return null;
  const y = season.year - 1;
  return { month: y + '-12', start: y + '-12-01', end: y + '-12-31', startTs: y + '-12-01T00:00:00' + SEASON_OFFSET, endTs: season.year + '-01-01T00:00:00' + SEASON_OFFSET };
}

// Temporário (pedido de 21/12/2026): a Folha mostra 2026 inteiro para o administrativo conferir horas. Fecha sozinha
// depois desta data; para fechar antes, basta voltar a data. Só dados da Folha: o resto do Huddle segue no ciclo 2027.
const PAYROLL_2026_UNTIL = '2027-01-31';
function seasonPayrollWindow(season = SEASON, today = new Date().toLocaleDateString('en-CA', { timeZone: SEASON_TZ })) {
  const carry = seasonCarryWindow(season, today);
  if (!carry || season.year !== 2027 || today > PAYROLL_2026_UNTIL) return carry;
  return Object.assign({}, carry, { start: '2026-01-01', startTs: '2026-01-01T00:00:00' + SEASON_OFFSET });
}

let SEASON = seasonNormalize(null);
let SEASON_REENROLL = {};

function seasonRenderChip() {
  const el = document.getElementById('seasonChip');
  if (!el) return;
  el.textContent = 'Ciclo ' + SEASON.year;
  el.hidden = false;
  el.classList.toggle('is-preview', SEASON.preview); // não usar 'preview': é a classe das caixas de valor (padding e fonte grandes)
  const admin = typeof APOLLO_AUTH !== 'undefined' && APOLLO_AUTH.access && APOLLO_AUTH.access.role === 'admin' && SEASON.years.length > 1;
  const archived = SEASON.preview && SEASON.year < SEASON.currentYear;
  el.textContent = (archived ? 'Arquivo · ' : '') + 'Ciclo ' + SEASON.year + (SEASON.preview && !archived ? ' (prévia)' : '') + (admin ? ' ▾' : '');
  el.dataset.short = String(SEASON.year) + (admin ? ' ▾' : ''); // menu compacto mostra só o ano
  el.onclick = admin ? seasonToggleMenu : null; el.style.cursor = admin ? 'pointer' : '';
  if (admin) { el.setAttribute('role', 'button'); el.tabIndex = 0; el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); seasonToggleMenu(e); } }; }
  document.body.classList.toggle('season-preview', SEASON.preview);
  el.title = SEASON.preview ? 'Pré-visualização: este não é o ciclo em andamento' : 'Ciclo em andamento';
}

// Mês de referência do ciclo exibido: o mês de hoje no ciclo em andamento; dezembro num ciclo encerrado; janeiro num ciclo futuro (prévia).
function seasonAnchorMonth() {
  const y = SEASON.year, ty = TODAY.getFullYear();
  return y === ty ? y + '-' + pad(TODAY.getMonth() + 1) : y < ty ? y + '-12' : y + '-01';
}
const seasonClampMonth = key => (typeof key === 'string' && key.slice(0, 4) === String(SEASON.year)) ? key : seasonAnchorMonth();
// Mantém os seletores de mês dentro do ciclo (financeiro e visão geral)
function seasonSyncMonths() {
  CUR_MONTH = seasonAnchorMonth();
  S.fin.month = seasonClampMonth(S.fin.month);
  if (S.ov && S.ov.month) S.ov.month = 0;
}
// Relatórios do Tecnofit pelo ciclo. Recebimentos, extrato e fluxo valem pela própria data.
// Vendas em Aberto: parcelas vencidas ANTES do ciclo continuam (a dívida atravessa a virada, como saldo de abertura);
// parcelas que vencem DEPOIS do fim do ciclo ficam de fora.
function seasonLensReport(type, rows, season = SEASON) {
  if (type === 'receivables' || type === 'statement') return rows.filter(r => seasonHas(season, r.date));
  if (type === 'flow') return rows.filter(r => r.month && seasonHas(season, r.month + '-01'));
  if (type === 'open') {
    return rows.map(r => {
      const parts = r.installments || [];
      if (!parts.length) return r.due && r.due <= season.end ? r : null;
      const kept = parts.filter(x => x.date <= season.end);
      if (!kept.length) return null;
      return kept.length === parts.length ? r : Object.assign({}, r, { installments: kept, dueDates: kept.map(x => x.date), open: kept.reduce((s, x) => s + x.amount, 0) });
    }).filter(Boolean);
  }
  return rows;
}

const SEASON_PREVIEW_KEY = 'apollo.season.preview';
// Pré-visualização de outro ciclo: só administrador, só nesta aba (sessionStorage); nunca fica gravada no banco.
function seasonStoredPreview() {
  try { const v = Number(sessionStorage.getItem(SEASON_PREVIEW_KEY)); return v && typeof APOLLO_AUTH !== 'undefined' && APOLLO_AUTH.access && APOLLO_AUTH.access.role === 'admin' ? v : null; } catch (_) { return null; }
}
async function seasonSwitch(year) {
  try { if (year && Number(year) !== SEASON.currentYear) sessionStorage.setItem(SEASON_PREVIEW_KEY, String(year)); else sessionStorage.removeItem(SEASON_PREVIEW_KEY); } catch (_) {}
  seasonCloseMenu();
  await liveReload();
}
function seasonCloseMenu() { const m = document.getElementById('seasonMenu'); if (m) m.remove(); const sb = document.getElementById('sidebar'); if (sb && !sb.matches(':hover') && typeof sideSet === 'function') sideSet(false); }
function seasonToggleMenu(ev) {
  if (ev) ev.stopPropagation();
  if (document.getElementById('seasonMenu')) return seasonCloseMenu();
  const chip = document.getElementById('seasonChip'); if (!chip || SEASON.years.length < 2) return;
  const menu = document.createElement('div'); menu.id = 'seasonMenu'; menu.className = 'season-menu'; menu.setAttribute('role', 'menu');
  SEASON.years.forEach(y => {
    const b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'menuitemradio'); b.setAttribute('aria-checked', String(y === SEASON.year));
    b.textContent = 'Ciclo ' + y + (y === SEASON.currentYear ? ' · em andamento' : y < SEASON.currentYear ? ' · arquivo (somente leitura)' : ' · pré-visualização');
    b.onclick = () => seasonSwitch(y); menu.appendChild(b);
  });
  chip.parentNode.appendChild(menu);
  setTimeout(() => document.addEventListener('click', seasonCloseMenu, { once: true }), 0);
}

async function seasonLoad(preview) {
  if (preview === undefined) preview = seasonStoredPreview();
  let info = null;
  try {
    const { data, error } = await financeDbClient().rpc('season_info', { p_preview: preview });
    if (!error) info = data;
  } catch (_) { /* sem sessão ou sem rede: vale o ano de Brasília */ }
  SEASON = seasonNormalize(info);
  SEASON_REENROLL = {};
  if (SEASON.graceUntil) {
    try {
      const { data } = await financeDbClient().rpc('manager_reenrollment_status', { p_season: SEASON.year });
      for (const r of data || []) SEASON_REENROLL[r.athlete_id] = r.status;
    } catch (_) { /* sem a função: ninguém conta como rematriculado */ }
  }
  seasonRenderChip();
  return SEASON;
}

if (typeof module !== 'undefined') module.exports = { seasonBrazilYear, seasonWindow, seasonNormalize, seasonHas, seasonApply, seasonAthleteState, seasonLensReport };
else seasonRenderChip();
