// mens-core.js — Regras puras do módulo de Mensalidades do Huddle (sem DOM, sem banco): status de cada mês,
// cobranças unificadas, resumo financeiro, envelhecimento da dívida, agrupamentos, mensagem de WhatsApp e CSV.
// Script comum no painel (window.MensCore) e módulo CommonJS nos testes (node --test).
//
// O status mês a mês segue EXATAMENTE a mesma regra da Área do atleta (portal-billing.js → monthStatus), para que
// a Área do Atleta e a administração vejam a mesma cor no mesmo mês. O teste mens-core.test.cjs confere a equivalência.

var MensCore = (() => {
const PAID = new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH']);
const PAYABLE = new Set(['PENDING', 'OVERDUE']);
const CANCELED = new Set(['CANCELED', 'CANCELLED', 'DELETED', 'REFUNDED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL']);
const REFUNDED = new Set(['REFUNDED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS']);
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const MONTHS_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

// Mesmos rótulos e ícones da Área do atleta (MONTH_TILE), mais os dois estados que só a administração vê
const TILE = {
  late: ['Atrasada', 'alert', 'Mensalidade em atraso'],
  open: ['Em aberto', 'clock', 'Mensalidade em aberto, já disponível para pagar'],
  paid: ['Paga', 'check', 'Mensalidade paga'],
  pkg: ['Pacote', 'box', 'Mês coberto por pacote contratado'],
  pkgwait: ['Pacote aguardando', 'hourglass', 'Pacote aguardando confirmação do pagamento'],
  refunded: ['Estornada', 'undo', 'Mês estornado'],
  canceled: ['Cancelada', 'ban', 'Cobrança cancelada'],
  soon: ['Em breve', '', 'Mês futuro: a cobrança ainda não está disponível'],
  before: ['Antes da entrada', '', 'Antes da entrada na Apollo: não havia mensalidade'],
  none: ['Sem cobrança', '', 'Sem cobrança neste mês'],
};

const up = row => String(row?.status || '').toUpperCase();
const ym = v => { const s = String(v || '').slice(0, 7); return /^\d{4}-(0[1-9]|1[0-2])$/.test(s) ? s : 'unknown'; };
const monthKey = row => ym(row?.reference_month || row?.due_date);
// <grace> Contrato 2027 (cláusula 4.2): vencimento em sábado, domingo ou feriado nacional → pagar no primeiro dia útil seguinte
// ainda é em dia. Vale para cobranças com o desconto de pontualidade (policy_snapshot / forecast_terms com "punctuality"),
// igual ao servidor (billing-payment.mjs → daysOverdue). Mesma regra em portal-billing.js (entre as marcas <grace>).
const graceEaster = y => { const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451); return Date.UTC(y, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1); };
const graceHoliday = iso => { const y = Number(iso.slice(0, 4)), e = graceEaster(y), d = n => new Date(e + n * 864e5).toISOString().slice(0, 10); return ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25'].some(md => iso === `${y}-${md}`) || [d(-48), d(-47), d(-2), d(60)].includes(iso); };
const businessDue = due => { let t = Date.parse(`${due}T00:00:00Z`); for (let i = 0; i < 10; i++) { const iso = new Date(t).toISOString().slice(0, 10), w = new Date(t).getUTCDay(); if (w && w !== 6 && !graceHoliday(iso)) return iso; t += 864e5; } return new Date(t).toISOString().slice(0, 10); };
const hasGrace = row => Number((row?.policy_snapshot || row?.forecast_terms || {}).punctuality) > 0;
const isOverdue = (row, today) => PAYABLE.has(up(row)) && (/^\d{4}-\d{2}-\d{2}$/.test(row?.due_date || '') && hasGrace(row)
  ? today > businessDue(row.due_date)
  : (up(row) === 'OVERDUE' || (/^\d{4}-\d{2}-\d{2}$/.test(row?.due_date || '') && row.due_date < today)));
// </grace>
const isFuture = (row, today) => monthKey(row) !== 'unknown' && monthKey(row) > today.slice(0, 7) && !isOverdue(row, today);
const isPaid = row => PAID.has(up(row));
const isOpen = row => PAYABLE.has(up(row));

// Status de um mês: cópia fiel de portal-billing.js → monthStatus (pk = { 'AAAA-MM': 'covered'|'wait'|'refunded'|'used' })
function monthState(rows, key, pk, today) {
  const inMonth = (rows || []).filter(p => monthKey(p) === key);
  if (inMonth.some(p => isOverdue(p, today))) return 'late';
  const v = (pk || {})[key];
  if (v) return v === 'covered' ? 'pkg' : v === 'wait' ? 'pkgwait' : v === 'refunded' ? 'refunded' : 'paid';
  if (inMonth.some(isPaid)) return 'paid';
  if (inMonth.some(p => REFUNDED.has(up(p)))) return 'refunded';
  const pay = inMonth.find(isOpen);
  if (pay) return isFuture(pay, today) ? 'soon' : 'open';
  if (inMonth.some(p => CANCELED.has(up(p)))) return 'canceled';
  return key > today.slice(0, 7) ? 'soon' : 'none';
}

// Os 12 meses de um ano para um atleta. joined (AAAA-MM-DD) marca "antes da entrada" nos meses vazios anteriores.
function yearStates(rows, pk, year, today, joined) {
  const joinKey = ym(joined), y = String(year);
  return MONTHS_SHORT.map((n, i) => {
    const key = `${y}-${String(i + 1).padStart(2, '0')}`;
    const raw = monthState(rows, key, pk, today);
    const st = joinKey !== 'unknown' && joinKey.slice(0, 4) <= y && key < joinKey && raw === 'none' ? 'before' : raw;
    return { key, short: n, state: st };
  });
}

// Meses de pacote por atleta: mesma leitura de portal-packages.js → monthsOf
const PKG_OPEN = ['active', 'exit_requested', 'completed'];
function packageMonths(packages, athleteId) {
  const out = {};
  for (const p of packages || []) {
    if (p.athlete_id !== athleteId) continue;
    for (const m of p.covered_months || []) {
      const k = String(m.month).slice(0, 7);
      out[k] = m.status === 'refunded' ? 'refunded' : m.status === 'used' ? 'used' : p.status === 'awaiting_payment' ? 'wait' : PKG_OPEN.includes(p.status) ? 'covered' : out[k];
    }
  }
  return out;
}

const daysBetween = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 864e5);
const daysLate = (row, today) => isOverdue(row, today) && row.due_date ? Math.max(0, daysBetween(row.due_date, today)) : 0;

// Tipo da cobrança: coluna kind (migração 073) ou dedução pelos vínculos
const KIND = { mensalidade: 'Mensalidade', pacote: 'Pacote', avulsa: 'Cobrança avulsa', rematricula: 'Taxa de rematrícula', debito: 'Débito 2026 (Tecnofit)', matricula: 'Matrícula', peneira: 'Inscrição na peneira' };
const kindOf = p => p.kind || (p.subscription_id ? 'mensalidade' : p.package_id ? 'pacote' : 'avulsa');

// Débito de 2026 (reenroll_debts) no mesmo formato de uma cobrança. Vencimento de referência: dia 10 da competência.
function debtAsCharge(d) {
  const ref = String(d.ref_month).slice(0, 10);
  return { id: `debt-${d.id}`, debt_id: d.id, source: 'tecnofit', kind: 'debito', athlete_id: d.athlete_id, reference_month: ref,
    due_date: `${ref.slice(0, 7)}-10`, value_cents: d.amount_cents, status: d.status === 'pago' ? 'RECEIVED' : 'OVERDUE',
    paid_at: d.paid_at ? String(d.paid_at).slice(0, 10) : null, paid_at_ts: d.paid_at && String(d.paid_at).length > 10 ? d.paid_at : null, billing_type: d.status === 'pago' ? 'PIX' : null, description: 'Mensalidade de 2026 (Tecnofit)' };
}

// Todas as cobranças num só formato. Cobranças Asaas do próprio débito (kind = 'debito') não entram: o débito já está na lista.
function unifyCharges(payments, debts) {
  const out = [];
  for (const p of payments || []) {
    if (up(p) === 'DELETED') continue;
    const kind = kindOf(p);
    if (kind === 'debito') continue;
    out.push({ ...p, kind, source: 'asaas' });
  }
  for (const d of debts || []) out.push(debtAsCharge(d));
  return out;
}

// Resumo financeiro (centavos). forecast: cobranças com vencimento no mês + mensalidades ativas ainda sem cobrança gerada no mês.
function summary({ charges, today, year, expectedByMonth = {} }) {
  const month = today.slice(0, 7), y = String(year);
  const sum = list => list.reduce((n, p) => n + (Number(p.value_cents) || 0), 0);
  const valid = charges.filter(p => !CANCELED.has(up(p)));
  const dueMonth = valid.filter(p => String(p.due_date || '').startsWith(month));
  const paidMonth = valid.filter(p => isPaid(p) && String(p.paid_at || '').startsWith(month));
  const overdue = valid.filter(p => isOverdue(p, today));
  const paidYear = valid.filter(p => isPaid(p) && String(p.paid_at || '').startsWith(y));
  const dueYear = valid.filter(p => String(p.due_date || '').startsWith(y));
  const dueSoFar = dueMonth.filter(p => p.due_date <= today);
  const forecastMonth = sum(dueMonth) + (expectedByMonth[month] || 0);
  const forecastYear = sum(dueYear) + Object.entries(expectedByMonth).filter(([k]) => k.startsWith(y)).reduce((n, [, v]) => n + v, 0);
  return {
    forecastMonth, receivedMonth: sum(paidMonth), receivedMonthCount: paidMonth.length,
    openMonth: sum(dueMonth.filter(p => isOpen(p) && !isOverdue(p, today))),
    overdue: sum(overdue), overdueCount: overdue.length, overdueAthletes: new Set(overdue.map(p => p.athlete_id)).size,
    receivedYear: sum(paidYear), forecastYear,
    toReceiveYear: sum(dueYear.filter(p => isOpen(p) && !isOverdue(p, today))) + Object.entries(expectedByMonth).filter(([k]) => k.startsWith(y) && k >= month).reduce((n, [, v]) => n + v, 0),
    onTimeRate: dueSoFar.length ? Math.round(dueSoFar.filter(isPaid).length / dueSoFar.length * 100) : null,
    // Inadimplência do ano: valor vencido e não pago ÷ valor que já venceu no ano (em %, uma casa)
    delinquencyRate: dueYear.some(p => p.due_date <= today) ? Math.round(sum(overdue.filter(p => String(p.due_date).startsWith(y))) / Math.max(1, sum(dueYear.filter(p => p.due_date <= today))) * 1000) / 10 : 0,
  };
}

// Envelhecimento da dívida (aging): faixas de dias em atraso
const AGING = [[1, 30, '1 a 30 dias'], [31, 60, '31 a 60 dias'], [61, 90, '61 a 90 dias'], [91, Infinity, 'Mais de 90 dias']];
function aging(charges, today) {
  const buckets = AGING.map(([from, to, label]) => ({ from, to, label, cents: 0, count: 0, athletes: new Set() }));
  for (const p of charges) {
    const d = daysLate(p, today);
    if (!d) continue;
    const b = buckets.find(x => d >= x.from && d <= x.to);
    b.cents += Number(p.value_cents) || 0; b.count++; b.athletes.add(p.athlete_id);
  }
  return buckets.map(b => ({ ...b, athletes: b.athletes.size }));
}

// Previsto × recebido por mês do ano (para o gráfico e o relatório mensal)
function monthly(charges, year, expectedByMonth = {}, today = '') {
  return MONTHS_SHORT.map((short, i) => {
    const key = `${year}-${String(i + 1).padStart(2, '0')}`;
    const due = charges.filter(p => !CANCELED.has(up(p)) && String(p.due_date || '').startsWith(key));
    const sum = list => list.reduce((n, p) => n + (Number(p.value_cents) || 0), 0);
    const received = charges.filter(p => isPaid(p) && String(p.paid_at || '').startsWith(key));
    return { key, short, label: MONTHS[i], forecast: sum(due) + (expectedByMonth[key] || 0), received: sum(received), net: received.reduce((n, p) => n + (Number(p.net_cents ?? p.value_cents) || 0), 0),
      overdue: sum(due.filter(p => today && isOverdue(p, today))), count: due.length };
  });
}

// Agrupa linhas por uma chave; devolve [{ key, label, rows }] em ordem alfabética do rótulo
function groupBy(rows, keyFn, labelFn) {
  const map = new Map();
  for (const r of rows) { const k = keyFn(r) ?? ''; if (!map.has(k)) map.set(k, []); map.get(k).push(r); }
  return [...map.entries()].map(([key, list]) => ({ key, label: labelFn(key, list) || 'Sem informação', rows: list }))
    .sort((a, b) => a.label.localeCompare(b.label, 'pt-BR'));
}

// Hora do pagamento (paid_at_ts, migração 073) no horário de Brasília. Sem o instante (pagamento antigo sem aviso): ''.
const BR_PARTS = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
function paidParts(row) {
  const t = Date.parse(row?.paid_at_ts || '');
  if (!Number.isFinite(t)) return null;
  const p = Object.fromEntries(BR_PARTS.formatToParts(new Date(t)).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, hour: Number(p.hour), weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}
const paidTime = row => paidParts(row)?.time || '';
// Faixas de horário do relatório "Horário dos pagamentos"
const HOUR_BANDS = [[0, 6, 'Madrugada (0h–6h)'], [6, 9, 'Início da manhã (6h–9h)'], [9, 12, 'Manhã (9h–12h)'], [12, 15, 'Início da tarde (12h–15h)'], [15, 18, 'Fim da tarde (15h–18h)'], [18, 21, 'Noite (18h–21h)'], [21, 24, 'Fim da noite (21h–24h)']];
function timing(charges) {
  const rows = HOUR_BANDS.map(([from, to, label]) => ({ label, from, to, byDay: [0, 0, 0, 0, 0, 0, 0], count: 0, cents: 0 }));
  let noTime = 0, noTimeCents = 0;
  for (const ch of charges) {
    if (!isPaid(ch)) continue;
    const p = paidParts(ch);
    if (!p) { noTime++; noTimeCents += Number(ch.value_cents) || 0; continue; }
    const r = rows.find(b => p.hour >= b.from && p.hour < b.to);
    r.byDay[p.weekday]++; r.count++; r.cents += Number(ch.value_cents) || 0;
  }
  return { rows, noTime, noTimeCents };
}

const brl = cents => 'R$ ' + (Math.round(Number(cents) || 0) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const monthName = key => { const m = Number(String(key).slice(5, 7)); return m >= 1 && m <= 12 ? MONTHS[m - 1] : ''; };
const firstName = name => String(name || '').trim().split(/\s+/)[0] || '';

// Mensagens de WhatsApp: modelos editáveis em Configurações, com variáveis entre chaves.
const WA_OVERDUE = 'Olá, {nome}. {assunto} {venceu} há {dias}. O valor pendente é de {valor}. Para pagar agora mesmo, utilize o código Pix Copia e Cola abaixo:\n{pix}\nAdministração | Apollo Voleibol';
// Inadimplente sem código Pix disponível (cartão recorrente que falhou, débito de 2026 sem Pix gerado): vai o link de pagamento
const WA_OVERDUE_LINK = 'Olá, {nome}. {assunto} {venceu} há {dias}. O valor pendente é de {valor}. Para pagar agora mesmo, acesse: {link}\nAdministração | Apollo Voleibol';
const WA_REMINDER ='Olá, {nome}. {assunto} {quando}. O valor é de {valor}. Para pagar, acesse: {link}\nAdministração | Apollo Voleibol';
// Lembrete com o Pix Copia e Cola da própria cobrança (em dia: o mesmo código que o Asaas gerou na criação)
const WA_REMINDER_PIX = 'Olá, {nome}. {assunto} {quando}. O valor é de {valor}. Para pagar agora mesmo, utilize o código Pix Copia e Cola abaixo:\n{pix}\nAdministração | Apollo Voleibol';
const fillTemplate = (template, vars) => String(template).replace(/\{(\w+)\}/g, (all, k) => vars[k] ?? all);
const listJoin = n => n.length > 1 ? `${n.slice(0, -1).join(', ')} e ${n[n.length - 1]}` : n[0] || '';
// Variáveis da mensagem. payer = quem recebe (o atleta adulto ou o responsável); months = competências cobradas (o Pix do
// débito de 2026 quita todos os meses de uma vez); due = vencimento mais antigo; cents = valor do código Pix (multa e juros do dia).
// onTime: a cobrança ainda está em dia pela regra do primeiro dia útil (isOverdue) mesmo com o vencimento no passado.
function messageVars({ payer, athlete, minor, kind = 'mensalidade', months = [], due, today, cents, pix, link, description, onTime = false }) {
  const many = months.length > 1, late = !onTime && due && due < today ? daysBetween(due, today) : 0;
  const what = kind === 'mensalidade' || kind === 'debito' ? `${many ? 'mensalidades' : 'mensalidade'} de ${listJoin(months.map(monthName))}` : `cobrança “${String(description || KIND[kind] || 'avulsa').trim()}”`;
  const until = due ? daysBetween(today, due) : null;
  return { nome: firstName(payer), atleta: firstName(athlete), assunto: minor ? `${many ? 'As' : 'A'} ${what} de ${firstName(athlete)}` : `${many ? 'As suas' : 'A sua'} ${what}`,
    venceu: many ? 'venceram' : 'venceu', dias: `${late} ${late === 1 ? 'dia' : 'dias'}`, valor: brl(cents), mes: monthName(months[0] || due), pix: pix || '', link: link || '',
    vencimento: due ? due.split('-').reverse().join('/') : '', quando: until === 0 || (until < 0 && onTime) ? 'vence hoje' : until > 0 ? `vence em ${until} ${until === 1 ? 'dia' : 'dias'} (${due.split('-').reverse().join('/')})` : 'está disponível', late };
}
function whatsappText(opts, templates = {}) {
  const vars = messageVars(opts);
  const tpl = !vars.late ? (opts.pix ? templates.reminderPix || WA_REMINDER_PIX : templates.reminder || WA_REMINDER) : opts.pix ? templates.overdue || WA_OVERDUE : templates.overdueLink || WA_OVERDUE_LINK;
  return fillTemplate(tpl, vars);
}
const waUrl = (phone, text) => { const d = String(phone || '').replace(/\D/g, ''); const n = d.length >= 12 && d.startsWith('55') ? d.slice(2) : d;
  return `https://wa.me/${n.length >= 10 ? '55' + n.slice(-11) : ''}?text=${encodeURIComponent(text)}`; };

// CSV no padrão do Excel brasileiro: separador ";" e BOM (acentos certos ao abrir)
function csv(rows) {
  const cell = v => { const s = v == null ? '' : String(v); return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return '﻿' + rows.map(r => r.map(cell).join(';')).join('\r\n');
}
const centsCell = c => c == null || c === '' ? '' : (Math.round(Number(c)) / 100).toFixed(2).replace('.', ',');

// Dias da semana (0 = domingo) ⇄ texto usado nas ofertas ("Terça e sexta")
const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
function daysText(days) {
  const names = [...new Set(days)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map(d => WEEKDAYS[d]);
  if (!names.length) return '';
  const lower = names.map((n, i) => i ? n.toLowerCase() : n);
  return lower.length === 1 ? lower[0] : `${lower.slice(0, -1).join(', ')} e ${lower[lower.length - 1]}`;
}
// Texto do plano para a rematrícula, o contrato e o chat: dias fixos ("Segunda, quarta e sábado") ou dias à escolha,
// quando há mais dias marcados que a frequência ("1 dia à escolha: segunda, quarta ou sábado", o formato da migração 055).
function planDaysText(days, freq) {
  const set = [...new Set(days)];
  if (!(freq > 0) || set.length <= freq) return daysText(set);
  const names = set.sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map(d => WEEKDAYS[d].toLowerCase());
  return `${freq} ${freq === 1 ? 'dia' : 'dias'} à escolha: ${names.slice(0, -1).join(', ')} ou ${names[names.length - 1]}`;
}
// Horário de cada dia do plano. O texto (time_label) é o que a rematrícula e o contrato mostram:
// "19h–20h" (todos os dias iguais) ou "19h–20h (seg. e qua.); 9h–10h15 (sáb.)". Na tela vira início e término por dia.
const DAY_ABBR = ['dom.', 'seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.'];
const hmOf = (h, m) => `${String(Number(h)).padStart(2, '0')}:${m || '00'}`;
const hText = hm => { const [h, m] = String(hm).split(':'); return `${Number(h)}h${m && m !== '00' ? m : ''}`; };
const monFirst = (a, b) => ((a + 6) % 7) - ((b + 6) % 7);
function abbrDay(w) {
  const k = String(w).normalize('NFD').replace(/[̀-ͯ.]/g, '').trim().toLowerCase().slice(0, 3);
  return ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'].indexOf(k);
}
// "19h–20h (seg. e qua.); 9h–10h15 (sáb.)" → { 1: ['19:00','20:00'], 3: [...], 6: ['09:00','10:15'] }. Texto fora do formato: {}.
function parseTimes(label, days) {
  const out = {};
  for (const part of String(label || '').split(';')) {
    const m = part.trim().match(/^(\d{1,2})h(\d{2})?\s*[–-]\s*(\d{1,2})h(\d{2})?\s*(?:\((.+)\))?$/);
    if (!m) { if (part.trim()) return {}; continue; }
    const range = [hmOf(m[1], m[2]), hmOf(m[3], m[4])];
    const which = m[5] ? m[5].split(/,|\se\s/).map(abbrDay).filter(d => d >= 0) : days;
    which.forEach(d => { out[d] = range.slice(); });
  }
  return out;
}
// Volta para o texto, agrupando os dias com o mesmo horário (segunda primeiro)
function formatTimes(times, days) {
  const ds = [...new Set(days)].sort(monFirst).filter(d => times?.[d]?.[0] && times[d][1]);
  const groups = [];
  ds.forEach(d => { const k = times[d].join('-'), g = groups.find(x => x.k === k); if (g) g.days.push(d); else groups.push({ k, t: times[d], days: [d] }); });
  const rng = t => `${hText(t[0])}–${hText(t[1])}`;
  if (groups.length === 1) return rng(groups[0].t);
  const list = a => a.length === 1 ? a[0] : `${a.slice(0, -1).join(', ')} e ${a[a.length - 1]}`;
  return groups.map(g => `${rng(g.t)} (${list(g.days.map(d => DAY_ABBR[d]))})`).join('; ');
}
function parseDays(text) {
  const t = String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const keys = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];
  return keys.map((k, i) => (new RegExp(`\\b${k}`).test(t) ? i : -1)).filter(i => i >= 0);
}

return { PAID, PAYABLE, CANCELED, TILE, MONTHS, MONTHS_SHORT, KIND, AGING, WEEKDAYS, monthKey, isOverdue, businessDue, hasGrace, isPaid, isOpen, monthState, yearStates, packageMonths,
  daysLate, daysBetween, kindOf, debtAsCharge, unifyCharges, summary, aging, monthly, groupBy, brl, monthName, firstName, paidParts, paidTime, HOUR_BANDS, timing,
  WA_OVERDUE, WA_OVERDUE_LINK, WA_REMINDER, WA_REMINDER_PIX, fillTemplate, messageVars, whatsappText, waUrl, csv, centsCell, daysText, planDaysText, parseDays, parseTimes, formatTimes };
})();
if (typeof module !== 'undefined') module.exports = MensCore;
