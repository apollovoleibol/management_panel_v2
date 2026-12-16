// Regras do WhatsApp (app "Arko", API oficial da Meta): navegador, Node e Deno.
// Cópia IDÊNTICA em js/whatsapp.mjs (Huddle → Finanças → Mensageria) e supabase/functions/_shared/whatsapp.mjs
// (whatsapp-send e whatsapp-webhook); o teste whatsapp.test.mjs confere. Quem recebe, quando e por que não recebe é
// decidido aqui, uma vez só, para o Huddle mostrar exatamente o que o servidor vai fazer.
import { businessDue } from './billing-rules.mjs';

// ─── Telefone ───
// Formato de envio: 55 + DDD + 9 dígitos. Celular antigo de 8 dígitos (começa com 6–9) ganha o 9.
// Fixo (começa com 2–5) não tem WhatsApp confiável: devolve ''.
export function normalizePhone(raw) {
  let d = String(raw ?? '').replace(/\D/g, '');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  if (d.length === 11 && d[2] === '0') return '';
  if (d.length === 10) {
    if (!/[6-9]/.test(d[2])) return '';
    d = d.slice(0, 2) + '9' + d.slice(2);
  }
  if (d.length !== 11 || d[2] !== '9' || d[0] === '0') return '';
  return '55' + d;
}

// Chave para comparar números: o WhatsApp às vezes informa o número sem o 9 (wa_id 55DD + 8 dígitos)
export function phoneKey(raw) {
  const d = String(raw ?? '').replace(/\D/g, '');
  const full = normalizePhone(d) || (d.length === 12 && d.startsWith('55') ? d : '');
  return full ? full.slice(0, 4) + full.slice(-8) : '';
}
export const formatPhone = p => { const n = normalizePhone(p); return n ? `(${n.slice(2, 4)}) ${n.slice(4, 9)}-${n.slice(9)}` : ''; };

// ─── Quem recebe ───
// Mesma ordem do Huddle (mens-page.js → mensModel): telefone do cliente no Asaas; senão o do responsável quando o atleta
// é menor; senão o do próprio atleta. Menor: menos de 18 anos ou, sem data, responsável cadastrado.
export function isMinor(athlete, today) {
  if (athlete?.birth_date) {
    const [y, m, d] = String(today).split('-').map(Number);
    const limit = `${y - 18}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    return String(athlete.birth_date).slice(0, 10) > limit;
  }
  return !!String(athlete?.parent_name ?? '').trim();
}

export function recipient({ athlete, customerPhone, today }) {
  const minor = isMinor(athlete, today);
  const raw = customerPhone || (minor ? athlete?.parent_phone || athlete?.phone : athlete?.phone) || '';
  const payer = (minor ? athlete?.parent_name : athlete?.full_name) || athlete?.full_name || '';
  return { phone: normalizePhone(raw), rawPhone: String(raw), minor, payerFirstName: firstName(payer), payerName: cleanName(payer),
    athleteName: cleanName(athlete?.full_name) };
}

const cleanName = s => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
  .replace(/(^|[\s'-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase())
  .replace(/\b(Da|De|Do|Das|Dos|E)\b/g, w => w.toLowerCase());
const firstName = s => cleanName(s).split(' ')[0] || '';

// ─── Datas (São Paulo) ───
export function spNow(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(now).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24 };
}
export const withinSendingHours = (now = new Date(), from = 8, to = 20) => { const h = spNow(now).hour; return h >= from && h < to; };
const shiftDay = (ymd, n) => { const d = new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const br = ymd => { const [, m, d] = String(ymd).split('-'); return `${d}/${m}`; };

// ─── Etapas ───
// Contrato 2027 (cláusula 4.2): com desconto de pontualidade, vencimento em sábado, domingo ou feriado pode ser pago no
// primeiro dia útil seguinte sem atraso — mesma regra de mens-core.js (isOverdue) e billing-payment.mjs (daysOverdue).
// Por isso as etapas contam a partir do vencimento efetivo: ninguém recebe "em atraso" estando em dia.
export const STAGES = Object.freeze(['d-3', 'd0', 'd+1', 'd+7']);
export const STAGE_LABEL = Object.freeze({ 'd-3': '3 dias antes', 'd0': 'No vencimento', 'd+1': '1 dia depois', 'd+7': '7 dias depois' });
const OFFSET = { 'd-3': -3, 'd0': 0, 'd+1': 1, 'd+7': 7 };
export const isOverdueStage = stage => stage === 'd+1' || stage === 'd+7';
export const hasGrace = p => Number((p?.policy_snapshot || p?.forecast_terms || {}).punctuality) > 0;
export const effectiveDue = p => (p?.due_date && hasGrace(p) ? businessDue(String(p.due_date).slice(0, 10)) : String(p?.due_date || '').slice(0, 10));
export const scheduleOf = (p, enabled = STAGES) => !p?.due_date ? []
  : STAGES.filter(s => enabled.includes(s)).map(stage => ({ stage, date: shiftDay(effectiveDue(p), OFFSET[stage]) }));

const OPEN = new Set(['PENDING', 'OVERDUE']);
const PAID = new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH']);
export function stageFor(payment, today, enabled = STAGES) {
  if (!payment?.due_date || !OPEN.has(String(payment.status || '').toUpperCase())) return null;
  if (String(payment.billing_type || '').toUpperCase() === 'CREDIT_CARD') return null;
  return scheduleOf(payment, enabled).find(s => s.date === today)?.stage || null;
}

// ─── Quem recebe e por que não (uma regra para o servidor e para o Huddle) ───
export const REASONS = Object.freeze({
  paid: 'Cobrança paga',
  closed: 'Cobrança cancelada ou estornada',
  card: 'Cartão recorrente: cobrado sozinho',
  pixauto: 'Pix Automático: debitado sozinho',
  kind: 'Tipo de cobrança fora dos avisos',
  nolink: 'Cobrança sem link de pagamento',
  nophone: 'Sem WhatsApp cadastrado',
  landline: 'Telefone fixo, sem WhatsApp',
  out: 'Recusou pelo WhatsApp',
  noconsent: 'Sem aceite nem contrato 2027',
  testonly: 'Modo teste: número fora da lista',
});
// payment: status, billing_type, kind, invoice_url, due_date, policy_snapshot, automatic (Pix Automático)
// settings: mode, test_numbers, require_optin, stages, kinds · consent: 'in' | 'out' | undefined
export function plan({ payment, who, settings, consent, today }) {
  const st = String(payment?.status || '').toUpperCase();
  const schedule = scheduleOf(payment, settings?.stages || STAGES);
  const no = reason => ({ ok: false, reason, stage: null, schedule });
  if (PAID.has(st)) return no('paid');
  if (!OPEN.has(st)) return no('closed');
  if (String(payment.billing_type || '').toUpperCase() === 'CREDIT_CARD') return no('card');
  if (payment.automatic) return no('pixauto');
  if (!(settings?.kinds || ['mensalidade']).includes(payment.kind || 'mensalidade')) return no('kind');
  if (!payment.invoice_url) return no('nolink');
  if (!who?.phone) return no(String(who?.rawPhone || '').replace(/\D/g, '').length >= 10 ? 'landline' : 'nophone');
  if (consent === 'out') return no('out');
  if (settings?.mode === 'test' && !(settings.test_numbers || []).map(normalizePhone).includes(who.phone)) return no('testonly');
  if (settings?.mode !== 'test' && settings?.require_optin !== false && consent !== 'in') return no('noconsent');
  return { ok: true, reason: null, stage: stageFor(payment, today, settings?.stages || STAGES), schedule };
}

// ─── Modelos da Meta ───
// Parâmetros não podem ter quebra de linha, ficar lado a lado nem começar ou terminar o texto. Textos em docs/WHATSAPP_ARKO.md:
//  reminder: "Olá, {{1}}! A mensalidade de {{2}} vence em {{3}}. O valor é {{4}}. Para pagar com Pix ou boleto, acesse {{5}} e, se já pagou, desconsidere esta mensagem. Administração | Apollo Voleibol"
//  overdue:  "Olá, {{1}}. A mensalidade de {{2}} venceu em {{3}} e ainda está em aberto. O valor atualizado é {{4}}. Para pagar com Pix ou boleto, acesse {{5}} e, se já pagou, desconsidere esta mensagem. Administração | Apollo Voleibol"
export const money = cents => 'R$ ' + (Math.round(Number(cents) || 0) / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const oneLine = s => String(s ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim();

export function buildMessage({ stage, payment, who, templates }) {
  const params = [
    who.payerFirstName || 'tudo bem',
    who.athleteName,
    br(effectiveDue(payment)),
    money(payment.value_cents),
    payment.invoice_url
  ].map(oneLine);
  return { template: isOverdueStage(stage) ? templates.overdue : templates.reminder, params };
}
// Texto como o responsável vai ler (prévia no Huddle)
export const TEMPLATE_TEXT = Object.freeze({
  reminder: 'Olá, {{1}}! A mensalidade de {{2}} vence em {{3}}. O valor é {{4}}. Para pagar com Pix ou boleto, acesse {{5}} e, se já pagou, desconsidere esta mensagem. Administração | Apollo Voleibol',
  overdue: 'Olá, {{1}}. A mensalidade de {{2}} venceu em {{3}} e ainda está em aberto. O valor atualizado é {{4}}. Para pagar com Pix ou boleto, acesse {{5}} e, se já pagou, desconsidere esta mensagem. Administração | Apollo Voleibol',
  footer: 'Responda SAIR para não receber estes avisos.',
});
export const renderTemplate = (kind, params) => TEMPLATE_TEXT[kind].replace(/\{\{(\d)\}\}/g, (_, i) => params[Number(i) - 1] ?? '');

// Valor do dia: depois do vencimento o billing-reprice recalcula multa, juros e perda do desconto (value_cents) ao longo do dia.
// Alerta de atraso só sai quando a cobrança já foi recalculada hoje; senão espera a próxima rodada.
export function priceReady(payment, stage, today) {
  if (!isOverdueStage(stage) || payment?.policy_snapshot == null) return true;   // sem política: valor fixo
  return payment.quote_state !== 'uncertain' && String(payment.quote_date || '') >= today;
}

export function templatePayload({ to, template, language, params }) {
  return {
    messaging_product: 'whatsapp', to, type: 'template',
    template: { name: template, language: { code: language || 'pt_BR' },
      components: [{ type: 'body', parameters: params.map(text => ({ type: 'text', text })) }] }
  };
}

// ─── Webhook ───
// Assinatura: X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(corpo bruto, chave secreta do app)
export async function validSignature(rawBody, header, appSecret) {
  if (!appSecret || !/^sha256=[0-9a-f]{64}$/i.test(String(header || ''))) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(appSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(rawBody)));
  const hex = [...mac].map(b => b.toString(16).padStart(2, '0')).join('');
  const got = String(header).slice(7).toLowerCase();
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= hex.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

// Os status chegam fora de ordem: nunca volta (lida não vira entregue); falha só conta antes da entrega
const RANK = { queued: 0, sending: 0, sent: 1, delivered: 2, read: 3 };
export function mergeStatus(current, incoming) {
  if (current === 'canceled' || current === 'failed') return current;
  if (incoming === 'failed') return (RANK[current] ?? 0) < 2 ? 'failed' : current;
  if (!(incoming in RANK)) return current;
  return RANK[incoming] > (RANK[current] ?? 0) ? incoming : current;
}

// "SAIR" e parecidos gravam a recusa; "VOLTAR" desfaz
const OUT = new Set(['sair', 'parar', 'pare', 'stop', 'cancelar', 'descadastrar', 'nao quero', 'não quero']);
const BACK = new Set(['voltar', 'receber', 'aceito']);
export function optinIntent(text) {
  const t = String(text ?? '').trim().toLowerCase().replace(/[.!]+$/, '');
  return OUT.has(t) ? 'out' : BACK.has(t) ? 'in' : null;
}

// Extrai status e mensagens do corpo do webhook (entry[].changes[].value)
export function parseWebhook(body) {
  const statuses = [], messages = [];
  for (const entry of body?.entry || []) for (const ch of entry?.changes || []) {
    const v = ch?.value || {};
    const names = Object.fromEntries((v.contacts || []).map(c => [c.wa_id, c.profile?.name || null]));
    for (const s of v.statuses || []) statuses.push({
      wamid: s.id, status: s.status, at: s.timestamp ? new Date(Number(s.timestamp) * 1000).toISOString() : null,
      error: s.errors?.[0] ? `${s.errors[0].code} ${s.errors[0].title || ''}`.trim() : null
    });
    for (const m of v.messages || []) messages.push({
      wamid: m.id, phone: m.from, name: names[m.from] || null, type: m.type,
      body: m.text?.body ?? m.button?.text ?? m.interactive?.button_reply?.title ?? null, raw: m
    });
  }
  return { statuses, messages };
}

// ─── Disparos escolhidos pela administração (além das cobranças) ───
// Cada tipo tem modelo próprio na Meta, público e momento de disparo. "Disparar agora" no Huddle grava run_requested_at;
// o whatsapp-send dispara na rodada seguinte (dentro do horário de envio). Cada número recebe no máximo uma vez por rodada
// (chave única campaign + run_key + phone na fila).
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const monthLabel = ym => MONTHS[Number(String(ym).slice(5, 7)) - 1] || '';
export const prevMonth = ymd => { const d = new Date(`${String(ymd).slice(0, 7)}-15T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); };
export const PORTAL_URL = 'https://apollovoleibol.github.io/area-do-atleta/';

export const CAMPAIGNS = Object.freeze({
  uniform_open: {
    label: 'Abertura do pedido de uniformes', audience: 'payers', trigger: 'event', category: 'Marketing',
    when: 'Quando um período de uniformes é aberto em Cadastros → Uniformes',
    template: 'apollo_uniformes_abertos',
    text: 'Olá, {{1}}! A Apollo abriu os pedidos de {{2}}, que vão até {{3}}. Para escolher os itens e os tamanhos, acesse {{4}} e, se tiver dúvidas, fale com a secretaria. Administração | Apollo Voleibol',
  },
  uniform_closing: {
    label: 'Último aviso do pedido de uniformes', audience: 'payers', trigger: 'event', category: 'Utilidade',
    when: 'Alguns dias antes de o período de uniformes fechar, só para quem ainda não pediu',
    template: 'apollo_uniformes_fechando',
    text: 'Olá, {{1}}. Último aviso: os pedidos de {{2}} fecham em {{3}}. Se ainda quiser pedir, acesse {{4}} e conclua o pedido até lá. Administração | Apollo Voleibol',
  },
  coach_hours: {
    label: 'Fechamento das horas dos técnicos', audience: 'coaches', trigger: 'monthly', category: 'Utilidade',
    when: 'Todo mês, no dia escolhido, sobre as horas do mês anterior',
    template: 'apollo_fechamento_horas',
    text: 'Olá, {{1}}! Estamos fechando as horas de treino de {{2}} para o pagamento. Confira as chamadas e os treinos no Manager App até {{3}}, quando a folha do mês é fechada. Administração | Apollo Voleibol',
  },
  admin_digest: {
    label: 'Resumo mensal para a administração', audience: 'admins', trigger: 'monthly', category: 'Utilidade',
    when: 'Todo mês, no dia escolhido, com os números do mês anterior',
    template: 'apollo_resumo_mensal',
    text: 'Resumo de {{1}} da Apollo. Financeiro: recebido {{2}}; em atraso {{3}}, de {{4}} atleta(s); a receber neste mês {{5}}. Equipes: {{6}} atletas ativos em {{7}} equipes, com {{8}} entrada(s) e {{9}} saída(s). Folha dos técnicos: {{10}}. Detalhes no Huddle.',
  },
});
export const CAMPAIGN_DEFAULT = Object.freeze({ enabled: false, day: 1, hour: 9, lead_days: 2, numbers: [] });
export const renderCampaign = (kind, params) => CAMPAIGNS[kind].text.replace(/\{\{(\d+)\}\}/g, (_, i) => params[Number(i) - 1] ?? '');

// Rodadas que vencem agora. c: linha de whatsapp_campaigns; periods: uniform_periods (status, opened_at, closes_on)
export function campaignRuns(c, { today, hour, periods = [] }) {
  const def = CAMPAIGNS[c?.kind]; if (!def) return [];
  const runs = [];
  if (c.run_requested_at) {
    const open = periods.filter(p => p.status === 'aberto').sort((a, b) => String(b.opened_at || '').localeCompare(String(a.opened_at || '')))[0];
    if (def.trigger !== 'event' || open) runs.push({ key: `manual:${c.run_requested_at}`, period: def.trigger === 'event' ? open : null, manual: true });
  }
  if (!c.enabled) return runs;
  if (def.trigger === 'monthly') {
    const last = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).getUTCDate();
    if (Number(today.slice(8, 10)) === Math.min(c.day || 1, last) && hour >= (c.hour ?? 9)) runs.push({ key: today.slice(0, 7), period: null });
  } else if (c.kind === 'uniform_open') {
    for (const p of periods) if (p.status === 'aberto' && p.opened_at && spNow(new Date(p.opened_at)).date >= shiftDay(today, -2)) runs.push({ key: `open:${p.id}`, period: p });
  } else if (c.kind === 'uniform_closing') {
    for (const p of periods) if (p.status === 'aberto' && p.closes_on && shiftDay(String(p.closes_on).slice(0, 10), -(c.lead_days ?? 2)) === today) runs.push({ key: `close:${p.id}`, period: p });
  }
  return runs;
}

// ─── Aceite pelo contrato 2027 ───
// Cláusula 14.1: as comunicações são feitas pelo WhatsApp informado pelo CONTRATANTE, e mensagens aos contatos cadastrados
// valem como recebidas. Por isso, com whatsapp_settings.contract_optin ligado, o contrato 2027 aceito (rematrícula, matrícula
// do zero ou matrícula pelo chat) conta como aceite para o WhatsApp do contrato e para o WhatsApp de quem paga, no cadastro atual.
// Registro em whatsapp_optins sempre vence: quem respondeu SAIR (ou teve a recusa registrada) não recebe.
export const CONTRACT_VERSION = 'contrato-2027-v2';
export function contractConsentKeys({ reenrollments = [], enrollments = [], athletes = [], today }) {
  const keys = new Set(), signed = new Set();
  for (const r of reenrollments || []) {
    if (r?.contract_version !== CONTRACT_VERSION || r.status === 'declinada') continue;
    signed.add(r.athlete_id);
    const k = phoneKey(r.contract_phone ?? r.contract_data?.contratante?.phone); if (k) keys.add(k);   // Huddle: whatsapp_contract_signers
  }
  for (const e of enrollments || []) if (e?.contract_version === CONTRACT_VERSION && e.accepted_at && e.status !== 'canceled') signed.add(e.athlete_id);
  for (const a of athletes || []) if (a && signed.has(a.id)) { const k = phoneKey(recipient({ athlete: a, today }).phone); if (k) keys.add(k); }
  return keys;
}
// Aceite de um número: { status: 'in' | 'out', source } ou null. optins: Map phone_key → status ou linha de whatsapp_optins.
export function consentOf(key, { optins, contract, settings } = {}) {
  if (!key) return null;
  const o = optins?.get(key);
  if (o) return typeof o === 'string' ? { status: o } : o;
  return settings?.contract_optin !== false && contract?.has(key) ? { status: 'in', source: 'contract' } : null;
}

// Quem pode receber um disparo: quem recusou nunca; modo teste só os números de teste; responsáveis precisam de aceite
// no modo ligado (como nas cobranças); técnicos e administração são da equipe e não dependem de aceite.
export function campaignAllowed({ phone, consent, settings, staff }) {
  if (!phone) return 'nophone';
  if (consent === 'out') return 'out';
  if (settings?.mode === 'test') return (settings.test_numbers || []).map(normalizePhone).includes(phone) ? null : 'testonly';
  if (!staff && settings?.require_optin !== false && consent !== 'in') return 'noconsent';
  return null;
}

// Parâmetros de cada modelo. ctx: { today, period, digest }
export function campaignParams(kind, who, ctx) {
  const p = ctx.period, ref = prevMonth(ctx.today);
  if (kind === 'uniform_open' || kind === 'uniform_closing') return [who.firstName || 'tudo bem', p?.title || 'Uniformes', br(String(p?.closes_on || '').slice(0, 10)), PORTAL_URL].map(oneLine);
  if (kind === 'coach_hours') return [who.firstName || 'tudo bem', monthLabel(ref), br(shiftDay(ctx.today, ctx.lead_days ?? 2))].map(oneLine);
  const d = ctx.digest || {};
  return [`${monthLabel(ref)}/${ref.slice(0, 4)}`, money(d.received), money(d.overdue), String(d.overdueAthletes ?? 0), money(d.toReceive),
    String(d.athletes ?? 0), String(d.teams ?? 0), String(d.joined ?? 0), String(d.left ?? 0), d.payroll || 'sem dados'].map(oneLine);
}
