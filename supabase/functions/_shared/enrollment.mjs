// Matrícula v2: opções de início, conclusão e primeira cobrança (proporcional).
// Toda a regra fica aqui; a função `enroll` só fornece o banco (`store`), o Asaas e a origem permitida.
// Quem chama é o chatbot (sem login): o agendamento aprovado + o WhatsApp dele são a identificação,
// com limite de tentativas. O preço nunca vem do navegador.
import { UserError, assertPayer, assertValueWithinLimits } from './billing-guard.mjs';
import { startOptions, quoteEnrollment, explainProration, MONTH_NAMES, firstChargeDescription } from './enrollment-proration.mjs';
import { monthDueDay } from './billing-due.mjs';

export const CONTRACT_VERSION = 'contrato-2027-v2'; // igual a CONTRATO_VERSION em js/contrato-2027.js
// Ciclo da matrícula (o do contrato): desde 10/12/2026 toda matrícula pelo chat é para o ciclo 2027, mesmo feita em 2026.
export const ENROLL_SEASON = 2027;
const DUE_DAY = 10; // a primeira mensalidade vence no dia 10 do mês do primeiro treino (ou hoje, se esse dia já passou)
export const APPROVED = new Set(['IN_REGISTRATION', 'APPROVED']);
const MAX_FAILURES = 5;            // por agendamento, em 30 minutos
const MAX_FAILURES_IP = 30;
const MIN_CHARGE_CENTS = 500;      // mínimo de uma cobrança no Asaas
const POSITIONS = new Set(['Levantador', 'Oposto', 'Líbero', 'Central', 'Ponteiro']); // as mesmas da rematrícula

const digits = v => String(v ?? '').replace(/\D/g, '');
const txt = (v, max = 300) => { const s = String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max); return s || null; };
const maskEmail = e => (e ? String(e).replace(/^(.).*(@.*)$/, '$1•••$2') : null);
const uuid = v => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));
const phone11 = v => { let d = digits(v); if (d.length > 11 && d.startsWith('55')) d = d.slice(2); return d.length === 11 ? d : d.length === 10 ? d.slice(0, 2) + '9' + d.slice(2) : ''; };

export function cpfOk(value) {
  const d = digits(value);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const check = n => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return check(9) === Number(d[9]) && check(10) === Number(d[10]);
}
const emailOk = v => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(v || ''));
export const isMinor = (birth, today) => {
  const [y, m, d] = String(birth).split('-').map(Number);
  const limit = Number(today.slice(0, 4)) - 18, md = today.slice(5, 10);
  return y > limit || (y === limit && `${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` > md);
};

// ---- Padrão do cadastro (o mesmo da rematrícula 2027: reenroll_save / reenroll_finish_core) ----
// Nome: só letras, nome e sobrenome, iniciais maiúsculas ("da", "de", "dos"... em minúsculas). E-mail em minúsculas.
// RG em maiúsculas, sem espaços. CPF e telefone só com números (o banco também garante, migração 103).
// Endereço "Rua, nº - complemento - Bairro - Cidade/UF - CEP 00000-000". Emergência "Nome (parentesco) - (41) 99999-0000".
const PARTICLES = new Set(['da', 'de', 'do', 'das', 'dos', 'e', 'di', 'du', 'del', 'la']);
export function titleName(v) {
  const words = String(v ?? '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  return words.map((w, i) => (i > 0 && PARTICLES.has(w.toLowerCase())) ? w.toLowerCase()
    : w.split('-').map(part => /^d'/i.test(part) && part.length > 2 ? `d'${part[2].toUpperCase()}${part.slice(3).toLowerCase()}`
      : part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()).join('-')).join(' ') || null;
}
export function nameOk(v) {
  const s = String(v ?? '').trim();
  if (!/^[A-Za-zÀ-ÖØ-öø-ÿ'’-]+( [A-Za-zÀ-ÖØ-öø-ÿ'’-]+)+$/.test(s) || /[0-9_]/.test(s)) return false;
  return s.split(/\s+/).filter(w => w.length >= 2 && !['da', 'de', 'do', 'das', 'dos', 'e'].includes(w.toLowerCase())).length >= 2;
}
const fmtTel = d => (d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d);
const rgOf = v => { const s = String(v ?? '').replace(/\s+/g, '').toUpperCase(); return s || null; };
const emailOf = v => { const s = String(v ?? '').trim().toLowerCase(); return s || null; };
const birthOk = (iso, today) => { const y = Number(String(iso).slice(0, 4)); return iso >= '1930-01-01' && y <= Number(today.slice(0, 4)) - 3; };

// Valida o formulário e devolve a ficha para a tabela athletes, sem aceitar nada fora da lista.
// Endereço com bairro/cidade/UF e emergência separada em nome, parentesco e telefone vêm da tela nova do chat;
// a tela antiga (sem esses campos) ainda é aceita durante a troca, no formato de antes.
export function buildAthleteRow(input, today) {
  const a = input.athlete || {}, p = a.parent || {}, addr = a.address || {}, q = a.anamnesis || {}, em = a.emergency || null;
  const errors = [];
  const need = (value, label) => { if (!txt(value)) errors.push(`Preencha: ${label}`); };
  need(a.full_name, 'nome do atleta'); need(a.birth_date, 'data de nascimento');
  if (!em) need(a.emergency_contact, 'contato de emergência');
  need(addr.rua, 'rua'); need(addr.numero, 'número'); need(addr.cep, 'CEP');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(a.birth_date || '')) || Number.isNaN(Date.parse(a.birth_date)) || !birthOk(String(a.birth_date), today)) errors.push('Data de nascimento inválida');
  const minor = /^\d{4}-\d{2}-\d{2}$/.test(String(a.birth_date || '')) && isMinor(a.birth_date, today);
  const fullName = titleName(txt(a.full_name)), parentName = titleName(txt(p.name));
  if (fullName && !nameOk(fullName)) errors.push('Nome do(a) atleta: informe nome e sobrenome completos, só com letras');
  const email = emailOf(a.email), parentEmail = emailOf(p.email);
  for (const [v, label] of [[email, 'E-mail'], [parentEmail, 'E-mail do(a) responsável']]) if (v && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) errors.push(`${label} inválido`);
  if (minor) {
    need(p.name, 'nome do responsável'); need(p.phone, 'WhatsApp do responsável');
    if (parentName && !nameOk(parentName)) errors.push('Nome do(a) responsável: informe nome e sobrenome completos, só com letras');
    if (!cpfOk(p.cpf)) errors.push('CPF do responsável inválido');
    if (txt(a.cpf) && !cpfOk(a.cpf)) errors.push('CPF do atleta inválido');
    if (txt(a.cpf) && digits(a.cpf) === digits(p.cpf)) errors.push('O CPF do atleta e o do responsável não podem ser iguais');
    if (!phone11(p.phone)) errors.push('WhatsApp do responsável inválido: use DDD + número');
  } else {
    if (!cpfOk(a.cpf)) errors.push('CPF do atleta inválido');
    if (!phone11(a.phone)) errors.push('WhatsApp do atleta inválido: use DDD + número');
    need(a.rg, 'RG');
  }
  // Endereço: número só com dígitos (e uma letra) ou S/N; CEP com 8 dígitos; com bairro, cidade e UF quando a tela manda
  let numero = String(addr.numero ?? '').replace(/\s+/g, '').toUpperCase();
  if (['SN', 'S/N', 'S.N', 'S.N.', 'SEMNUMERO', 'SEMNÚMERO'].includes(numero)) numero = 'S/N';
  if (numero && numero !== 'S/N' && !/^\d{1,6}[A-Z]?$/.test(numero)) errors.push('Número inválido: use só o número (ex.: 120 ou 120A) ou S/N');
  const cep = digits(addr.cep);
  if (txt(addr.cep) && cep.length !== 8) errors.push('CEP inválido');
  const full = addr.bairro !== undefined || addr.cidade !== undefined || addr.uf !== undefined;
  if (full) {
    need(addr.bairro, 'bairro'); need(addr.cidade, 'cidade');
    if (!/^[a-z]{2}$/i.test(String(addr.uf || ''))) errors.push('UF inválida');
  }
  // Contato de emergência em três partes, como na rematrícula
  let emergency = txt(a.emergency_contact);
  if (em) {
    const en = titleName(txt(em.name)), rel = txt(em.relation, 40), ep = phone11(em.phone);
    if (!en || !rel || !txt(em.phone)) errors.push('Contato de emergência: informe nome, parentesco e telefone');
    else if (!ep) errors.push('Telefone do contato de emergência inválido: use DDD + celular com 9 dígitos');
    else if (!nameOk(en)) errors.push('Nome do contato de emergência: informe nome e sobrenome completos, só com letras');
    else emergency = `${en} (${rel.toLowerCase()}) - ${fmtTel(ep)}`;
  }
  // Estatura e peso, nas mesmas faixas da rematrícula
  const h = String(a.height ?? '').trim(), w = String(a.weight ?? '').trim().replace(',', '.');
  if (h && (!/^\d{2,3}$/.test(h) || +h < 50 || +h > 250)) errors.push('Estatura inválida (em centímetros, só números)');
  if (w && (!/^\d{1,3}(\.\d)?$/.test(w) || +w < 10 || +w > 250)) errors.push('Peso inválido (em quilos)');
  for (const [k, v] of Object.entries({ q1: q.q1, q2: q.q2, q3: q.q3 })) if (v === undefined || v === null || v === '') errors.push(`Responda a pergunta de saúde ${k.slice(1)}`);
  if (errors.length) throw new UserError(errors.join('\n'));
  const cepFmt = `${cep.slice(0, 5)}-${cep.slice(5)}`;
  const address = full
    ? [`${titleName(txt(addr.rua))}, ${numero}`, txt(addr.complemento), titleName(txt(addr.bairro)), `${titleName(txt(addr.cidade))}/${String(addr.uf).toUpperCase()}`, `CEP ${cepFmt}`].filter(Boolean).join(' - ')
    : [`${titleName(txt(addr.rua))}, ${numero}`, txt(addr.complemento), `CEP ${cepFmt}`].filter(Boolean).join(' - ');
  const row = {
    full_name: fullName, cpf: digits(a.cpf) || null, rg: rgOf(a.rg), birth_date: a.birth_date, email, address,
    phone: phone11(a.phone) || null, emergency_contact: emergency,
    parent_name: minor ? parentName : null, parent_cpf: minor ? digits(p.cpf) : null, parent_rg: minor ? rgOf(p.rg) : null,
    parent_phone: minor ? phone11(p.phone) : null, parent_email: minor ? parentEmail : null,
    training_days: txt(input.trainingDays), height: h || null, weight: w || null, terms_accepted: true,
    raw_form_data: { source: 'chatbot-v2', respondent: minor ? 'guardian' : 'self' }
  };
  const keys = ['restrictions', 'pain', 'fainting', 'posture', 'lesion', 'surgery', 'deficiency', 'other_activities', 'eating_habits', 'meals_per_day',
    'personal_history', 'continuous_illness', 'diagnostics', 'family_history', 'medications', 'observations'];
  const map = ['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8', 'q9', 'q9_1', 'q10', 'q11', 'q12', 'q13', 'q14', 'q15'];
  keys.forEach((k, i) => { row[`anamnesis_${k}`] = txt(q[map[i]], 1000); });
  // Pergunta 10 é sobre o histórico do próprio atleta: o texto certo da opção é "Não tenho histórico" (como na rematrícula)
  if (row.anamnesis_personal_history) row.anamnesis_personal_history = row.anamnesis_personal_history.replace(/Não tenho histórico familiar/g, 'Não tenho histórico');
  return { row, minor };
}

// Planos da equipe vêm como texto: "2x por semana - R$ 189,90 - sem taxa de matrícula".
export function parsePlans(labels) {
  const out = [];
  for (const label of labels || []) {
    const m = /(\d)\s*x\s*por\s*semana\D+?R\$\s*([\d.]+,\d{2})/i.exec(String(label));
    if (m) out.push({ days: Number(m[1]), cents: Math.round(Number(m[2].replace(/\./g, '').replace(',', '.')) * 100), label: String(label) });
  }
  return out.filter(p => p.days >= 1 && p.cents > 0);
}
const WEEKDAYS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const slotsOf = raw => (Array.isArray(raw) ? raw : Object.entries(raw || {}).map(([day, t]) => ({ day: Number(day), ...t })));
// Grade da equipe numa data: a do ciclo do ano da data (team.grades, vinda de team_season_schedules; ciclo inativo = []),
// senão teams.training_schedule (como sempre foi).
const gridOf = (team, date) => {
  const year = date ? Number(String(date).slice(0, 4)) : null;
  return slotsOf(year && team.grades && Object.prototype.hasOwnProperty.call(team.grades, year) ? team.grades[year] : team.training_schedule);
};
const teamDays = (team, date) => [...new Set(gridOf(team, date).map(s => Number(s.day)))].sort();

// Período de treinos de cada ciclo para esta equipe: o primeiro e o último treino da equipe (team_cycles, migração 106);
// vazio = a data geral do ciclo (seasons). Formato aceito por enrollment-proration: [{ year, trainings_from, trainings_until }].
export function teamSeasons(seasons = [], cycles = []) {
  const years = new Set([...(seasons || []).map(x => Number(x.year)), ...(cycles || []).map(x => Number(x.season))]);
  return [...years].sort().map(year => {
    const s = (seasons || []).find(x => Number(x.year) === year) || {}, c = (cycles || []).find(x => Number(x.season) === year) || {};
    return { year, trainings_from: c.starts_on || s.trainings_from || null, trainings_until: c.ends_on || s.trainings_until || null };
  });
}

// Primeira data possível da matrícula: o primeiro treino da equipe no ciclo da matrícula, ou hoje se o ciclo já começou.
// Nada antes do ciclo da matrícula: quem se matricula em dezembro de 2026 começa em 2027, sem cobrança de dezembro.
export function enrollWindow(seasons, today) {
  const year = Math.max(ENROLL_SEASON, Number(String(today).slice(0, 4)));
  const c = (seasons || []).find(x => Number(x.year) === year) || {};
  const floor = c.trainings_from || `${year}-01-01`;
  return { year, fromDate: floor > today ? floor : today, until: c.trainings_until || `${year}-12-31` };
}

// Vencimento da primeira mensalidade: dia 10 do mês do primeiro treino (ou a exceção do mês, ex.: 18/01/2027);
// se esse dia já passou, hoje.
export function firstDueDate(startDate, today) {
  const month = String(startDate).slice(0, 7);
  const due = `${month}-${String(monthDueDay(month, DUE_DAY)).padStart(2, '0')}`;
  return due > today ? due : today;
}
const monthLabel = iso => `${MONTH_NAMES[Number(String(iso).slice(5, 7)) - 1]}/${String(iso).slice(0, 4)}`;

// ---- Identificação e limites -------------------------------------------------------
async function identify({ store, input, ip }) {
  if (!uuid(input.tryoutId)) throw new UserError('Não encontramos o seu agendamento. Volte ao chat e tente de novo.');
  const failed = await store.failures({ tryoutId: input.tryoutId, ip });
  if (failed.byTryout >= MAX_FAILURES || (ip && failed.byIp >= MAX_FAILURES_IP))
    throw new UserError('Muitas tentativas sem sucesso. Aguarde 30 minutos ou fale com a secretaria da Apollo.');
  const t = await store.tryout(input.tryoutId);
  const given = phone11(input.whatsapp);
  const ok = t && given && [t.whatsapp_phone, t.guardian_phone].some(n => phone11(n) === given);
  await store.recordAttempt({ tryoutId: input.tryoutId, ip, ok: !!ok });
  if (!ok) throw new UserError('Não encontramos o seu agendamento. Confira o WhatsApp usado no chat.');
  return t;
}

// Vagas por dia de treino: 25 atletas por treino da equipe (migração 110). Sem a informação, não limita.
const isFull = (vagas, d) => !!vagas && Number(vagas.free?.[String(d)] ?? vagas.capacity ?? 1) <= 0;
// Para cada plano da equipe (n treinos por semana): em quais dias pode treinar e se ainda cabe.
// Os dias vêm do plano em Mensalidades → Planos (reenroll_offers do ciclo): tantos dias quanto treinos = dias fixos;
// mais dias = o atleta escolhe (pick). Sem o plano no ciclo, valem todos os dias da grade (como antes).
// Dias fixos com um dia lotado: plano indisponível. À escolha: precisa de pelo menos n dias com vaga.
export function planSlots({ plans, offers = [], days, vagas }) {
  return plans.map(p => {
    const o = (offers || []).find(x => Number(x.freq) === p.days && x.is_active !== false && Array.isArray(x.weekdays) && x.weekdays.length);
    let options = o ? o.weekdays.map(Number).filter(d => days.includes(d)) : days.slice();
    if (options.length < p.days) options = days.slice(); // plano desencontrado da grade: não trava a matrícula por isso
    const pick = p.days < options.length;
    const open = options.filter(d => !isFull(vagas, d));
    const available = pick ? open.length >= p.days : open.length === options.length;
    return { ...p, options: options.sort((a, b) => a - b), pick, available };
  });
}

async function plan({ store, tryout, today, input }) {
  if (!APPROVED.has(String(tryout.status || '').toUpperCase())) throw new UserError('Sua matrícula ainda não foi liberada pelo técnico da equipe. Assim que for aprovada, você continua por aqui.');
  if (tryout.athlete_id) throw new UserError('Este agendamento já tem uma matrícula. Entre na área do atleta com o seu Google.');
  const team = await store.team(tryout.team_id);
  if (!team) throw new UserError('Não conseguimos identificar a equipe. Fale com a secretaria da Apollo.');
  const plans = parsePlans(team.plans);
  if (!plans.length) throw new UserError('Os planos desta equipe ainda não foram cadastrados. Fale com a secretaria da Apollo.');
  const cycles = store.teamCycles ? await store.teamCycles(team.id) : [];
  const seasons = teamSeasons(store.seasons ? await store.seasons() : [], cycles);
  const win = enrollWindow(seasons, today), fromDate = win.fromDate;
  const days = teamDays(team, fromDate);
  // Dias de cada plano e vagas (Mensalidades → Planos e migração 110): ver planSlots.
  const offers = store.offers ? await store.offers(team.id, win.year) : [];
  const vagas = store.dayVagas ? await store.dayVagas(team.id, win.year) : null;
  const slots = planSlots({ plans, offers, days, vagas });
  const chosen0 = plans.find(p => p.days === Number(input.planDays)) || (plans.length === 1 ? plans[0] : null);
  const chosen = chosen0 ? slots.find(x => x.days === chosen0.days) : null;
  const base = { team, plans: slots, seasons, season: win.year, weekdays: days.map(d => ({ day: d, name: WEEKDAYS[d], full: isFull(vagas, d) })), chosen };
  if (!slots.some(x => x.available)) throw new UserError('A equipe está sem vagas no momento (25 atletas por treino). Fale com a secretaria da Apollo.');
  if (!chosen) return { ...base, needs: 'plan' };
  if (!chosen.available) throw new UserError(`O plano de ${chosen.days}x por semana está sem vagas no momento. Escolha outra opção ou fale com a secretaria da Apollo.`);
  // Plano com mais dias possíveis que treinos por semana: o atleta escolhe em quais dias vai treinar, só entre os que têm vaga.
  let weekdays = chosen.options;
  if (chosen.pick) {
    const picked = [...new Set((input.weekdays || []).map(Number))].filter(d => chosen.options.includes(d));
    if (picked.length !== chosen.days) return { ...base, needs: 'weekdays' };
    const lotado = picked.filter(d => isFull(vagas, d));
    if (lotado.length) throw new UserError(`${lotado.map(d => WEEKDAYS[d]).join(' e ')} já ${lotado.length > 1 ? 'estão lotados' : 'está lotado'} (25 atletas). Escolha outro dia de treino.`);
    weekdays = picked.sort();
  }
  const schedule = gridOf(team, fromDate).filter(s => weekdays.includes(Number(s.day)));
  const to = new Date(Date.UTC(Number(fromDate.slice(0, 4)), Number(fromDate.slice(5, 7)) + 2, 0)).toISOString().slice(0, 10);
  const cancelled = await store.cancellations(team.id, fromDate.slice(0, 8) + '01', to);
  // Só datas dentro do ciclo da equipe; os treinos do recesso não são cobrados (ver enrollment-proration).
  const opts = startOptions({ monthlyCents: chosen.cents, schedule, cancelled, seasons, fromDate }).filter(o => o.startDate <= win.until);
  if (!opts.length) throw new UserError('A equipe não tem treinos marcados nas próximas semanas. Fale com a secretaria da Apollo.');
  if (!opts.some(o => o.soonest)) opts[0].soonest = true;
  return { ...base, schedule, weekdays: weekdays.map(d => ({ day: d, name: WEEKDAYS[d] })), cancelled, opts, needs: null };
}

const hm = v => String(v || '').slice(0, 5);
function sessionAt(p, date) {
  const wd = new Date(`${date}T12:00:00Z`).getUTCDay();
  return p.schedule.find(s => Number(s.day) === wd) || {};
}

const PAID = new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH']);
async function resume({ store, asaas, tryout, existing }) {
  const team = await store.team(tryout.team_id);
  const payment = await asaas(`/payments/${encodeURIComponent(existing.asaas_payment_id)}`);
  const paid = existing.status === 'paid' || PAID.has(String(payment?.status));
  const method = payment?.billingType === 'CREDIT_CARD' ? 'CREDIT_CARD' : 'PIX';
  const pix = !paid && method === 'PIX' ? await asaas(`/payments/${encodeURIComponent(existing.asaas_payment_id)}/pixQrCode`).catch(() => null) : null;
  const days = new Set((existing.form?.weekdays || []).map(Number));
  const schedule = gridOf(team, existing.start_date).filter(s => !days.size || days.has(Number(s.day)));
  const session = sessionAt({ schedule }, existing.start_date);
  const plan = parsePlans(team.plans).find(p => p.days === Number(existing.form?.planDays));
  return {
    resumed: true, paid, enrollmentId: existing.id, athleteId: existing.athlete_id, athleteName: existing.athlete_name || null, googleEmail: maskEmail(existing.google_email),
    welcome: { startDate: existing.start_date, start: hm(session.start), end: hm(session.end), nucleus: team.location?.name || null, address: team.location?.address || null,
      coach: team.coach_name || null, planName: `${team.name}${plan ? ` - ${plan.days}x por semana` : ''}`, monthlyCents: plan?.cents ?? null,
      season: Number(String(existing.start_date).slice(0, 4)), firstMonth: existing.quote?.month || String(existing.start_date).slice(0, 7), dueDate: payment?.dueDate || null,
      firstPaymentCents: existing.first_cents, explanation: existing.quote ? explainProration(existing.quote) : [] },
    payment: { method, status: payment?.status || null, invoiceUrl: payment?.invoiceUrl || null, pix: pix ? { payload: pix.payload, encodedImage: pix.encodedImage, expirationDate: pix.expirationDate } : null }
  };
}

export async function handleEnrollment(ctx) {
  const { store, asaas, input, today, ip = null } = ctx;
  const tryout = await identify({ store, input, ip });
  // Andamento do cadastro no chat (migração 115): só o código da página e a hora, para o painel mostrar onde a pessoa parou.
  if (input.action === 'progress') {
    const page = String(input.page || ''), index = Number(input.pageIndex), total = Number(input.pageTotal);
    if (!/^[a-z0-9-]{1,40}$/.test(page) || !Number.isInteger(index) || !Number.isInteger(total) || index < 0 || total < 1 || index >= total || total > 40) throw new UserError('Solicitação inválida.');
    await store.saveProgress(tryout.id, page, index, total);
    return { ok: true };
  }
  // Já existe matrícula com cobrança (pagou ou fechou o chat antes de pagar): devolve a mesma cobrança e as boas-vindas.
  const existing = await store.openEnrollment(tryout.id);
  if (existing?.asaas_payment_id) return resume({ store, asaas, tryout, existing });
  if (existing) {
    // Matrícula sem cobrança: ou outra chamada ainda está em andamento, ou a função caiu no meio. Passados 2 minutos, desfaz e recomeça.
    const age = (ctx.nowMs ?? Date.now()) - Date.parse(existing.created_at || 0);
    if (!(age > 120000)) throw new UserError('Sua matrícula está sendo processada. Aguarde um instante e tente de novo.');
    await store.rollback(existing.id);
    tryout.athlete_id = null; tryout.status = 'IN_REGISTRATION';
  }

  if (input.action === 'options') {
    const p = await plan({ store, tryout, today, input });
    const head = { team: { name: p.team.name, location: p.team.location?.name || null, address: p.team.location?.address || null, coach: p.team.coach_name || null },
      contractVersion: CONTRACT_VERSION, plans: p.plans.map(x => ({ days: x.days, monthlyCents: x.cents, label: `${x.days}x por semana`, options: x.options, pick: x.pick, available: x.available })), weekdays: p.weekdays, needs: p.needs };
    if (p.needs) return { ...head, options: [] };
    return { ...head, planDays: p.chosen.days, monthlyCents: p.chosen.cents,
      options: p.opts.map(o => ({ startDate: o.startDate, start: hm(sessionAt(p, o.startDate).start), end: hm(sessionAt(p, o.startDate).end), cents: o.cents,
        full: o.full, soonest: o.soonest, available: o.cents >= MIN_CHARGE_CENTS, explanation: explainProration(o) })) };
  }

  if (input.action !== 'finish') throw new UserError('Solicitação inválida.');

  const pl = await plan({ store, tryout, today, input });
  if (pl.needs === 'plan') throw new UserError('Escolha o plano (quantas vezes por semana).');
  if (pl.needs === 'weekdays') throw new UserError(`Escolha ${pl.chosen.days === 1 ? 'o dia' : 'os dias'} de treino.`);
  const { team, cancelled, opts } = pl, monthly = pl.chosen.cents;

  const chosen = opts.find(o => o.startDate === input.startDate);
  if (!chosen) throw new UserError('Escolha uma das datas de início oferecidas.');
  const quote = quoteEnrollment({ monthlyCents: monthly, schedule: pl.schedule, cancelled, seasons: pl.seasons, startDate: chosen.startDate });
  if (quote.cents < MIN_CHARGE_CENTS) throw new UserError('O valor desta data é menor que o mínimo de R$ 5,00 do pagamento. Escolha outra data de início.');
  if (input.acceptedCents !== undefined && Number(input.acceptedCents) !== quote.cents) throw new UserError('O valor mudou. Confira o novo valor e confirme de novo.');
  assertValueWithinLimits({ valueCents: quote.cents, baseCents: monthly });

  const { row, minor } = buildAthleteRow(input, today);
  const due = firstDueDate(chosen.startDate, today);
  const method = input.method === 'CREDIT_CARD' ? 'CREDIT_CARD' : 'PIX';
  const email = String(input.googleEmail || '').trim().toLowerCase();
  if (!emailOk(email)) throw new UserError('Informe o e-mail da conta Google que vai usar para entrar na área do atleta.');
  if (!cpfOk(input.payerCpf)) throw new UserError('CPF de quem paga inválido.');
  assertPayer({ payerDoc: input.payerCpf, athlete: { cpf: row.cpf, parent_cpf: row.parent_cpf } });
  // Já é atleta da Apollo (ativo ou com cobrança da rematrícula/matrícula do zero gerada): não cria outro cadastro nem cobra de novo.
  if (store.existingAthlete && await store.existingAthlete({ cpf: digits(row.cpf), parentCpf: digits(row.parent_cpf), birthDate: row.birth_date }))
    throw new UserError('Este(a) atleta já tem matrícula na Apollo, então não é preciso pagar de novo por aqui. Fale com a secretaria da Apollo.');
  const contract = input.contract || {};
  if (contract.version !== CONTRACT_VERSION || !/^[0-9a-f]{64}$/.test(String(contract.hash || ''))) throw new UserError('Leia e aceite o contrato 2027 para continuar.');
  const consents = { contract: input.consents?.contract === true, health: input.consents?.health === true, image: input.consents?.image === true };
  if (!consents.contract || !consents.health) throw new UserError('É preciso aceitar o contrato e a declaração de saúde para continuar.');

  const { enrollmentId, athleteId } = await store.commit(
    { ...row, team_id: team.id, joined_at: chosen.startDate, training_days: pl.weekdays.map(d => d.name).join(', ') },
    { tryout_id: tryout.id, respondent: minor ? 'guardian' : 'self', google_email: email, payer_cpf: digits(input.payerCpf), start_date: chosen.startDate,
      quote, first_cents: quote.cents, form: { method, planDays: pl.chosen.days, weekdays: pl.weekdays.map(d => d.day), consents },
      contract_version: CONTRACT_VERSION, contract_hash: contract.hash, accepted_meta: { ip, userAgent: String(input.userAgent || '').slice(0, 200) } });

  let payment;
  try {
    const payer = { name: minor ? row.parent_name : row.full_name, doc: digits(input.payerCpf), email, phone: minor ? row.parent_phone : row.phone };
    const customer = await store.customer(payer);
    payment = await asaas('/payments', 'POST', { customer: customer.asaas_id, billingType: method, value: quote.cents / 100, dueDate: due,
      description: firstChargeDescription({ name: row.full_name, startDate: chosen.startDate, remaining: quote.remaining, held: quote.held, full: quote.full }),
      externalReference: enrollmentId, fine: { value: 0 }, interest: { value: 0 } });
    await store.attachPayment(enrollmentId, payment.id);
  } catch (error) {
    await store.rollback(enrollmentId).catch(() => {});
    throw error;
  }
  const pix = method === 'PIX' ? await asaas(`/payments/${encodeURIComponent(payment.id)}/pixQrCode`).catch(() => null) : null;
  // Posição avaliada no agendamento (equipe competitiva) vai para a ficha, como a rematrícula faz. Falha aqui não desfaz a matrícula.
  const position = POSITIONS.has(String(tryout.position || '')) ? tryout.position : null;
  if (position && store.setPosition) {
    try { await store.setPosition(athleteId, position); }
    catch (error) { await store.audit({ action: 'enroll', athleteId, detail: { tipo: 'posicao_falhou', message: String(error?.message || error).slice(0, 200) } }); }
  }
  // Mensalidades seguintes: a família escolhe a forma na área do atleta (mesmo fluxo das demais famílias). Falha aqui não desfaz a matrícula.
  try { await store.subscription({ athleteId, payerDoc: digits(input.payerCpf), baseCents: monthly, planDays: pl.chosen.days, startDate: chosen.startDate, teamName: team.name }); }
  catch (error) { await store.audit({ action: 'enroll_subscription_failed', athleteId, detail: { message: String(error?.message || error).slice(0, 200) } }); }
  await store.audit({ action: 'enroll', athleteId, valueCents: quote.cents, detail: { startDate: chosen.startDate, dueDate: due, method, remaining: quote.remaining, held: quote.held, recess: quote.recess } });

  const session = sessionAt(pl, chosen.startDate);
  const result = {
    enrollmentId, athleteId, athleteName: row.full_name, minor, googleEmail: email,
    welcome: { startDate: chosen.startDate, start: hm(session.start), end: hm(session.end), nucleus: team.location?.name || null, address: team.location?.address || null,
      coach: team.coach_name || null, planName: `${team.name} - ${pl.chosen.days}x por semana`, monthlyCents: monthly, season: pl.season, firstMonth: quote.month, dueDate: due,
      firstPaymentCents: quote.cents, explanation: explainProration(quote) },
    payment: { method, invoiceUrl: payment.invoiceUrl || null, pix: pix ? { payload: pix.payload, encodedImage: pix.encodedImage, expirationDate: pix.expirationDate } : null }
  };
  return result;
}
