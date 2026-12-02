// plan-composition.js — Composição de planos de uma equipe (quantas vezes por semana o atleta pode treinar e a mensalidade-base de cada opção)
//
// Regra (02/12/2026): "pacote" passou a ser a composição que o próprio atleta adulto (ou o responsável) faz na gestão das mensalidades
// (pagamento adiantado). O que o administrador define por equipe são os PLANOS: uma opção por frequência semanal, cada uma com a sua
// mensalidade-base (ex.: Armstrong 1x, 2x ou 3x por semana, cada uma com um preço).
// Armazenamento: teams.available_payment_plans, uma linha de texto por plano, no mesmo formato de sempre
// ("2x por semana - R$ 189,90 - sem taxa de matrícula"), lido pelo Huddle, pela função enroll e pelo chatbot.
// O rótulo existente é preservado enquanto o plano não muda (atletas já ligados a ele continuam ligados).
// Este arquivo é a versão em script comum do js/plans.js do Manager App (lá, módulo); mantenha os dois em sincronia.

var PlanComp = (() => {
const SUFFIX_DEFAULT = 'sem taxa de matrícula';

const PLAN_MAX_DAYS = 7;

// "189,90", "1.234,50", "189.90", "189" → centavos (0 se inválido)
function priceToCents(text) {
  let s = String(text ?? '').replace(/[R$\s]/g, '');
  if (!s) return 0;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return 0;
  return Math.round(Number(s) * 100);
}

function centsToPrice(cents) {
  const v = Math.round(Number(cents) || 0);
  return `${Math.floor(v / 100).toLocaleString('pt-BR')},${String(v % 100).padStart(2, '0')}`;
}

// Lê um rótulo de plano. Devolve null se não for "Nx por semana - R$ ...".
function parsePlanLabel(label) {
  const raw = String(label ?? '');
  const m = /^\s*(\d)\s*x\s*por\s*semana\s*[-–—]\s*R\$\s*([\d.]+,\d{2})\s*(?:[-–—]\s*(.*))?$/i.exec(raw);
  if (!m) return null;
  const days = Number(m[1]), cents = priceToCents(m[2]);
  return days >= 1 && cents > 0 ? { days, cents, suffix: (m[3] || '').trim(), raw } : null;
}

function planLabel(days, cents, suffix = SUFFIX_DEFAULT) {
  return `${days}x por semana - R$ ${centsToPrice(cents)}${suffix ? ' - ' + suffix : ''}`;
}

// Linhas do compositor a partir dos rótulos da equipe. Rótulos fora do formato ficam em `others` e voltam como estão.
function rowsFromLabels(labels) {
  const rows = [], others = [];
  for (const label of labels || []) {
    const p = parsePlanLabel(label);
    if (p) rows.push({ days: p.days, price: centsToPrice(p.cents), raw: p.raw, suffix: p.suffix, _days: p.days, _cents: p.cents });
    else if (String(label || '').trim()) others.push(String(label));
  }
  rows.sort((a, b) => a.days - b.days);
  return { rows, others };
}

function newRow(days = '') { return { days, price: '', raw: null, suffix: SUFFIX_DEFAULT }; }

// Rótulos finais: linha inalterada mantém o rótulo original; linha nova ou alterada ganha um rótulo novo.
function labelsFromRows(rows, others = []) {
  const out = (rows || []).filter(r => r.days !== '' || r.price !== '').map(r => {
    const days = Number(r.days), cents = priceToCents(r.price);
    if (r.raw && r._days === days && r._cents === cents) return r.raw;
    return planLabel(days, cents, r.raw ? r.suffix : SUFFIX_DEFAULT);
  });
  const sorted = out.map(l => ({ l, d: parsePlanLabel(l)?.days ?? 99 })).sort((a, b) => a.d - b.d).map(x => x.l);
  return [...sorted, ...others];
}

// Erro de validação ('' se estiver tudo certo)
function validateRows(rows) {
  const used = new Set();
  for (const r of rows || []) {
    if (r.days === '' && r.price === '') continue;
    const days = Number(r.days);
    if (!Number.isInteger(days) || days < 1 || days > PLAN_MAX_DAYS) return `Escolha de 1 a ${PLAN_MAX_DAYS} treinos por semana em cada plano.`;
    if (used.has(days)) return `O plano de ${days}x por semana aparece mais de uma vez.`;
    used.add(days);
    const cents = priceToCents(r.price);
    if (!(cents > 0)) return `Informe a mensalidade do plano de ${days}x por semana.`;
    if (cents > 9999999) return `A mensalidade do plano de ${days}x por semana está acima do limite.`;
  }
  return '';
}

// Aviso (não bloqueia): plano com mais treinos por semana do que a grade da equipe tem
function planWarning(rows, weeklySessions) {
  const n = Number(weeklySessions) || 0;
  if (!n) return '';
  const over = (rows || []).map(r => Number(r.days)).filter(d => d > n).sort((a, b) => a - b);
  return over.length ? `${over.map(d => d + 'x').join(', ')} por semana excede os ${n} treino(s) semanais da grade desta equipe.` : '';
}

return { priceToCents, centsToPrice, parsePlanLabel, planLabel, rowsFromLabels, newRow, labelsFromRows, validateRows, planWarning, PLAN_MAX_DAYS };
})();
if (typeof module !== 'undefined') module.exports = PlanComp;
