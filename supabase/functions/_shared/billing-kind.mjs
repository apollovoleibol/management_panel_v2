// Tipo de uma cobrança do Asaas (billing_payments.kind, migração 073), decidido pelo webhook a partir dos vínculos que ele já conhece.
// Sem isso, a taxa e o débito da rematrícula e a matrícula chegariam sem tipo e a página de Mensalidades os mostraria como
// "avulsas" (e o débito de 2026 contaria duas vezes: em reenroll_debts e na cobrança que o quitou).
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const DEBT = new RegExp(`^reenroll-debt:(${UUID})$`, 'i');
const REENROLL = new RegExp(`^reenroll:(${UUID})$`, 'i');
const JANUARY = new RegExp(`^jan:(${UUID})$`, 'i');
const UNIFORM = new RegExp(`^uniforme:(${UUID})$`, 'i');
const PENEIRA = new RegExp(`^peneira:(${UUID})$`, 'i');

export function paymentKind({ externalReference, subscription = null, ownPackage = null, ownEnrollment = null } = {}) {
  const ref = String(externalReference || '');
  if (ownPackage) return 'pacote';
  if (ownEnrollment) return 'matricula';
  if (DEBT.test(ref)) return 'debito';
  if (REENROLL.test(ref)) return 'rematricula';
  if (JANUARY.test(ref)) return 'mensalidade'; // janeiro gerado pela rematrícula (plano − taxa), fora da assinatura do Asaas
  if (/^avulsa:/.test(ref)) return 'avulsa';
  if (UNIFORM.test(ref)) return 'avulsa'; // pedido de uniforme pela Área do Atleta (migração 079): cobrança avulsa
  if (PENEIRA.test(ref)) return 'peneira'; // inscrição na peneira (migração 128): sem atleta cadastrado, fora das mensalidades
  if (subscription) return 'mensalidade';
  return null; // desconhecida: não grava tipo (não sobrescreve o que já houver)
}
// Instante de um aviso do Asaas. dateCreated vem como "AAAA-MM-DD HH:MM:SS" no horário de Brasília (sem fuso); com fuso, vale o fuso.
// Inválido ou ausente: o instante em que o aviso chegou (fallback, sempre ISO).
export function eventInstant(dateCreated, fallback) {
  const s = String(dateCreated || '').trim();
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.exec(s);
  if (!m) return fallback;
  const t = Date.parse(`${m[1]}T${m[2].length === 5 ? m[2] + ':00' : m[2]}${m[4] ? (m[4] === 'Z' ? 'Z' : m[4].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2')) : '-03:00'}`);
  return Number.isFinite(t) ? new Date(t).toISOString() : fallback;
}
// Atleta do débito de 2026 ("reenroll-debt:<atleta>") e id da rematrícula ("reenroll:<id>")
export const debtAthlete = ref => DEBT.exec(String(ref || ''))?.[1] || null;
export const reenrollmentId = ref => REENROLL.exec(String(ref || ''))?.[1] || null;
export const januaryReenrollmentId = ref => JANUARY.exec(String(ref || ''))?.[1] || null;
// Pedido de uniforme ("uniforme:<pedido>", função uniform-order)
export const uniformOrderId = ref => UNIFORM.exec(String(ref || ''))?.[1] || null;
// Inscrição na peneira ("peneira:<inscrição>", função peneira, migração 128)
export const peneiraRef = ref => PENEIRA.exec(String(ref || ''))?.[1] || null;
