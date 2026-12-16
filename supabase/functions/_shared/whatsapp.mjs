// Regras do WhatsApp (app "Arko", API oficial da Meta) sem dependência do Deno, para os testes em Node.
// Usado por whatsapp-send (fila de lembretes) e whatsapp-webhook (status e mensagens recebidas).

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

// ─── Quem recebe ───
// Mesma ordem do Huddle (mens-page.js): telefone do cliente no Asaas; senão o do responsável quando o atleta é menor;
// senão o do próprio atleta. Menor: data de nascimento com menos de 18 anos ou, sem data, responsável cadastrado.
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
  const raw = customerPhone || (minor ? athlete?.parent_phone || athlete?.phone : athlete?.phone);
  const payer = (minor ? athlete?.parent_name : athlete?.full_name) || athlete?.full_name || '';
  return { phone: normalizePhone(raw), minor, payerFirstName: firstName(payer), athleteName: cleanName(athlete?.full_name) };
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
export const withinSendingHours = (now = new Date()) => { const h = spNow(now).hour; return h >= 8 && h < 20; };

const dayDiff = (from, to) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000);
const br = ymd => { const [, m, d] = String(ymd).split('-'); return `${d}/${m}`; };

// ─── Etapas ───
// d-3 e d0 só para cobrança em aberto; d+1 e d+7 para cobrança vencida. Cada etapa vale só no próprio dia:
// se a agenda falhar um dia inteiro, a etapa é pulada (melhor que mandar lembrete fora de hora).
const OPEN = new Set(['PENDING', 'OVERDUE']);
const OFFSET = { 'd-3': -3, 'd0': 0, 'd+1': 1, 'd+7': 7 };
export function stageFor(payment, today, enabled = Object.keys(OFFSET)) {
  if (!payment?.due_date || !OPEN.has(String(payment.status || '').toUpperCase())) return null;
  if (String(payment.billing_type || '').toUpperCase() === 'CREDIT_CARD') return null;   // cartão é cobrado sozinho
  const diff = dayDiff(payment.due_date, today);
  const stage = Object.keys(OFFSET).find(k => OFFSET[k] === diff);
  return stage && enabled.includes(stage) ? stage : null;
}

// ─── Modelos da Meta ───
// Parâmetros não podem ter quebra de linha, ficar lado a lado nem começar ou terminar o texto. Textos em docs/WHATSAPP_ARKO.md:
//  reminder: "Olá, {{1}}! A mensalidade de {{2}} vence em {{3}}. O valor é {{4}}. Para pagar com Pix ou boleto, acesse {{5}} e, se já pagou, desconsidere esta mensagem. Administração | Apollo Voleibol"
//  overdue:  "Olá, {{1}}. A mensalidade de {{2}} venceu em {{3}} e ainda está em aberto. O valor atualizado é {{4}}. Para pagar com Pix ou boleto, acesse {{5}} e, se já pagou, desconsidere esta mensagem. Administração | Apollo Voleibol"
export const money = cents => 'R$ ' + (Math.round(Number(cents) || 0) / 100).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const oneLine = s => String(s ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {4,}/g, '   ').trim();
export const isOverdueStage = stage => stage === 'd+1' || stage === 'd+7';

export function buildMessage({ stage, payment, who, templates }) {
  const params = [
    who.payerFirstName || 'tudo bem',
    who.athleteName,
    br(payment.due_date),
    money(payment.value_cents),
    payment.invoice_url
  ].map(oneLine);
  return { template: isOverdueStage(stage) ? templates.overdue : templates.reminder, params };
}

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
