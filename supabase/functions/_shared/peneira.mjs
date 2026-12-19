// Peneira Apollo 2027 (migração 128). Regra pura e testável: a função peneira só traz CORS, banco (chave de serviço), Asaas e e-mail.
// Quem se inscreve não tem conta: a inscrição é identificada por id + token aleatório (só o hash fica no banco). Repetir a inscrição
// do mesmo atleta (mesmo CPF de quem paga, nome e nascimento) reaproveita a inscrição e o Pix, e gera um token novo.
// O pagamento é conferido no Asaas antes de dar a inscrição como paga; o e-mail de confirmação sai uma única vez (reserva no banco).
import { UserError } from './billing-guard.mjs';

export const FEE_CENTS = 1200;
export const SEASON = 2027;
export const POSITIONS = ['Levantador', 'Oposto', 'Central', 'Ponteiro', 'Líbero'];
const PAID = new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH']);
const CONTACT = '(41) 99914-7597';

export const digits = v => String(v ?? '').replace(/\D/g, '');
// Qualquer uuid no formato 8-4-4-4-12 (as equipes antigas têm ids fixos como d1100001-0000-0000-0000-000000000011, sem versão)
const uuid = v => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v || ''));
export function cpfOk(value) {
  const d = digits(value);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const check = n => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return check(9) === Number(d[9]) && check(10) === Number(d[10]);
}
// Celular com DDD: 11 dígitos, terceiro dígito 9 (aceita +55 e o número antigo de 8 dígitos)
export function phoneNorm(v) {
  let d = digits(v);
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  if (d.length === 10 && /[6-9]/.test(d[2])) d = d.slice(0, 2) + '9' + d.slice(2);
  return d.length === 11 && d[2] === '9' ? d : '';
}
export const emailOk = v => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(v || '').trim()) && String(v).trim().length <= 160;
const PARTICLES = ['da', 'de', 'do', 'das', 'dos', 'e', 'di', 'du', 'del', 'la'];
export const titleName = n => String(n || '').trim().replace(/\s+/g, ' ').split(' ').filter(Boolean).map((w, i) => {
  if (i > 0 && PARTICLES.includes(w.toLowerCase())) return w.toLowerCase();
  return w.split('-').map(p => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()).join('-');
}).join(' ');
// Nome completo: só letras, ao menos nome e sobrenome (mesma regra da rematrícula)
export const nameOk = n => { const v = String(n || '').trim().replace(/\s+/g, ' '); return v.length <= 120 && /^[A-Za-zÀ-ÖØ-öø-ÿ'’-]+( [A-Za-zÀ-ÖØ-öø-ÿ'’-]+)+$/.test(v) && v.split(' ').filter(w => w.length >= 2 && !['da', 'de', 'do', 'das', 'dos', 'e'].includes(w.toLowerCase())).length >= 2; };
const isoOk = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) && new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) === v;
const addDays = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

// Idade completa num dia (para saber se é menor de idade)
export function ageOn(birth, day) {
  const [y, m, d] = birth.split('-').map(Number), [Y, M, D] = day.split('-').map(Number);
  return Y - y - (M < m || (M === m && D < d) ? 1 : 0);
}
// Idade da categoria: a que o atleta faz em 2027 (como as categorias Sub-x contam)
export const seasonAge = birth => SEASON - Number(String(birth).slice(0, 4));
// Grupo da peneira: equipes Adulto vão no dia do adulto; todas as outras (Sub-x) no dia das categorias de base
export const groupOf = team => /^adult/i.test(String(team?.category || '').trim()) ? 'adulto' : 'base';
// Escolinha não tem seletiva (pela categoria ou pelo nome: a Escolinha D está como Sub-12); equipe sem categoria e a equipe de rascunho
// da matrícula do zero (095) também ficam de fora
const DRAFT_TEAM = '00000000-0000-4000-8000-000000002027';
export const eligibleTeam = t => !!t && t.is_active !== false && t.id !== DRAFT_TEAM && !!String(t.category || '').trim() && !/escolinha/i.test(`${t.category} ${t.name}`);
// Categoria da inscrição (decisão de 19/12/2026): o atleta não escolhe a equipe.
// Adulto (faz 18 anos ou mais em 2027): escolhe o nível do seu gênero (Bronze, Prata, Ouro).
// Base: classificada sozinha pelo ano de nascimento, como nas federações: Sub-N = faz até N-1 anos em 2027 (Sub-17 = nascido em 2011 ou depois).
// Quem faz menos de 13 anos em 2027 é escolinha: sem seletiva (aula experimental pelo chatbot).
export const GENDERS = { F: 'Feminino', M: 'Masculino' };
export const LEVELS = { bronze: 'Bronze', prata: 'Prata', ouro: 'Ouro' };
export const BASE_MIN_AGE = 13;
export function categoryOf(birth, gender, level) {
  const age = seasonAge(birth), g = GENDERS[gender];
  if (!g) return null;
  if (age >= 18) return LEVELS[level] ? { grp: 'adulto', gender, level, label: `Adulto ${g} ${LEVELS[level]}` } : null;
  if (age >= BASE_MIN_AGE) return { grp: 'base', gender, level: null, label: `Sub-${age + 1} ${g}` };
  return null;
}
// Grade 2027 mostrada ao tocar em cada dia: no adulto só as equipes (feminino e masculino, sem as turmas mistas); na base, as equipes
// de base (sem escolinha)
export const gradeTeam = t => eligibleTeam(t) && (groupOf(t) === 'base' || ['F', 'M'].includes(t.gender));
export function publicTeam(t) {
  const slots = (Array.isArray(t.training_schedule) ? t.training_schedule : []).filter(s => s && Number.isInteger(+s.day) && s.start)
    .map(s => ({ day: +s.day, start: String(s.start).slice(0, 5), end: s.end ? String(s.end).slice(0, 5) : null })).sort((a, b) => a.day - b.day || a.start.localeCompare(b.start));
  return { name: t.name, gender: t.gender || null, age_min: t.age_min ?? null, age_max: t.age_max ?? null, location: t.location || null, grp: groupOf(t), schedule: slots };
}

// Dia aberto para inscrição: interruptor ligado, dentro do prazo e com vaga
export function dayStatus(day, today, taken = 0) {
  if (!day) return { open: false, reason: 'Esta peneira não está disponível.' };
  if (!day.is_open) return { open: false, reason: `As inscrições para a peneira (${day.label.toLowerCase()}) estão fechadas.` };
  if (today > day.deadline) return { open: false, reason: `As inscrições para a peneira (${day.label.toLowerCase()}) terminaram em ${br(day.deadline)}.` };
  if (day.max_slots && taken >= day.max_slots) return { open: false, reason: `As vagas da peneira (${day.label.toLowerCase()}) acabaram.` };
  return { open: true, reason: null };
}
// Horário por naipe (decisão de 19/12/2026): feminino e masculino jogam em horários diferentes, no adulto e na base.
// time_text_f / time_text_m valem para o naipe; sem eles, vale o horário único (time_text).
export const timeFor = (day, gender) => (gender === 'F' ? day?.time_text_f : gender === 'M' ? day?.time_text_m : null) || day?.time_text || null;
export function publicDay(day, today, taken = 0) {
  const st = dayStatus(day, today, taken);
  return { grp: day.grp, label: day.label, event_date: day.event_date, deadline: day.deadline, time: day.time_text || null, time_f: timeFor(day, 'F'), time_m: timeFor(day, 'M'), location: day.location_text || null,
    open: st.open, closed_reason: st.reason, slots_left: day.max_slots ? Math.max(0, day.max_slots - taken) : null };
}

export function validate(input, today) {
  const respondent = input?.respondent === 'responsavel' ? 'responsavel' : input?.respondent === 'atleta' ? 'atleta' : null;
  if (!respondent) throw new UserError('Diga se quem preenche é o próprio atleta ou o responsável.');
  const athlete = String(input.athleteName || '').trim().replace(/\s+/g, ' ');
  if (!nameOk(athlete)) throw new UserError('Escreva o nome completo do atleta (nome e sobrenome, só letras).');
  const birth = String(input.birthDate || '');
  if (!isoOk(birth) || birth >= today || seasonAge(birth) > 80) throw new UserError('Confira a data de nascimento do atleta.');
  // A seletiva escolhida na página tem de bater com o ano de nascimento
  if (input.grp === 'adulto' && seasonAge(birth) < 18) throw new UserError(`Nascidos em ${birth.slice(0, 4)} são das categorias de base: troque a seletiva.`);
  if (input.grp === 'base' && seasonAge(birth) >= 18) throw new UserError(`Nascidos em ${birth.slice(0, 4)} são do adulto: troque a seletiva.`);
  const minor = ageOn(birth, today) < 18;
  if (minor && respondent === 'atleta') throw new UserError('Atleta menor de 18 anos: a inscrição é feita pelo responsável, com o nome e o CPF dele.');
  const guardian = respondent === 'responsavel' ? String(input.guardianName || '').trim().replace(/\s+/g, ' ') : '';
  if (respondent === 'responsavel' && !nameOk(guardian)) throw new UserError('Escreva o nome completo do responsável (nome e sobrenome, só letras).');
  const phone = phoneNorm(input.phone);
  if (!phone) throw new UserError('Confira o WhatsApp: celular com DDD, só números (ex.: 41999990000).');
  const cpf = digits(input.cpf);
  if (!cpfOk(cpf)) throw new UserError(respondent === 'responsavel' ? 'Confira o CPF do responsável.' : 'Confira o seu CPF.');
  const email = String(input.email || '').trim().toLowerCase();
  if (!emailOk(email)) throw new UserError('Confira o e-mail.');
  if (!GENDERS[input.gender]) throw new UserError('Diga se o atleta joga no feminino ou no masculino.');
  const category = categoryOf(birth, input.gender, input.level);
  if (!category && seasonAge(birth) < BASE_MIN_AGE) throw new UserError(`A seletiva é a partir de ${BASE_MIN_AGE} anos em ${SEASON}. Para atletas mais novos, a entrada é pela escolinha, com aula experimental agendada pelo nosso chatbot.`);
  if (!category) throw new UserError('Escolha o nível: Bronze, Prata ou Ouro.');
  const position = input.position ? String(input.position) : null;
  if (position && !POSITIONS.includes(position)) throw new UserError('Posição inválida.');
  if (input.consent !== true) throw new UserError('Para se inscrever, aceite o uso dos dados para a peneira e a declaração de aptidão.');
  return { respondent, athlete_name: titleName(athlete), guardian_name: guardian ? titleName(guardian) : null, birth_date: birth, phone, cpf, email, category, position, minor };
}

const br = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const WEEK = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const weekday = iso => WEEK[new Date(`${iso}T12:00:00Z`).getUTCDay()];
export const longDate = iso => `${weekday(iso).replace(/^./, c => c.toUpperCase())}, ${Number(iso.slice(8, 10))} de ${MONTHS[Number(iso.slice(5, 7)) - 1]} de ${iso.slice(0, 4)}`;
export const codeOf = row => `PEN-${String(row.code ?? 0).padStart(4, '0')}`;

function view(row, day, extra = {}) {
  return {
    id: row.id, code: codeOf(row), status: row.status, athlete_name: row.athlete_name, guardian_name: row.guardian_name || null,
    category: row.category || row.team_name, grp: row.grp, email: row.email, email_sent: !!row.email_sent_at, fee_cents: FEE_CENTS,
    day: day ? { label: day.label, event_date: day.event_date, time: timeFor(day, row.gender), location: day.location_text || null } : null,
    state: row.status === 'paga' ? 'paid' : 'none', ...extra
  };
}

async function pixOf(asaas, id) {
  const q = await asaas(`/payments/${encodeURIComponent(id)}/pixQrCode`).catch(() => null);
  return q ? { payload: q.payload, encodedImage: q.encodedImage, expirationDate: q.expirationDate } : null;
}

// E-mail de confirmação (enviado de apollovoleibol@gmail.com pelo Apps Script). Sem palavra sozinha na última linha: &nbsp; entre as duas últimas.
const escH = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const GRUPO_ADULTO = 'https://chat.whatsapp.com/EA2gixm7cWkK12qyHeMBrw?s=cl&p=i&iam=2';
const tie = s => s.replace(/ (\S+)$/, '&nbsp;$1');
export function confirmationEmail(row, day) {
  const who = (row.guardian_name || row.athlete_name).split(' ')[0];
  const when = longDate(day.event_date);
  const minor = ageOn(row.birth_date, day.event_date) < 18;
  const subject = `Inscrição confirmada · Peneira Apollo ${SEASON} · ${br(day.event_date)}`;
  const line = (k, v) => `<tr><td style="padding:6px 0;color:#686a7a;font-size:14px">${k}</td><td style="padding:6px 0;text-align:right;font-weight:700;font-size:14px;color:#0f1332">${escH(v)}</td></tr>`;
  const place = day.location_text ? escH(day.location_text) : null, time = timeFor(day, row.gender) ? escH(timeFor(day, row.gender)) : null;
  const p = t => `<p style="margin:0 0 14px">${t}</p>`;
  const grupo = row.grp === 'adulto';
  const html = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:#f4f5f8;font-family:Inter,Segoe UI,Arial,sans-serif;color:#393d5c;font-size:15px;line-height:1.55">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f8;padding:20px 10px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:540px;background:#fff;border-radius:14px;overflow:hidden;border:1px solid #e4e5eb">
<tr><td style="background:#0f1332;padding:20px 24px;color:#fff;font-weight:800;letter-spacing:.08em;font-size:17px">APOLL<span style="color:#ee4036">O</span> VOLEIBOL</td></tr>
<tr><td style="padding:24px">
<h1 style="margin:0 0 14px;font-size:22px;line-height:1.2;color:#0f1332">Inscrição confirmada na&nbsp;peneira</h1>
${p(`Olá, ${escH(who)}!`)}
${p(tie(`Recebemos o Pix de R$ 12,00 e a inscrição de <b>${escH(row.athlete_name)}</b> na Peneira Apollo ${SEASON} está confirmada.`))}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e4e5eb;border-radius:10px;padding:8px 14px;margin:0 0 16px">
${line('Categoria', row.category || row.team_name)}${line('Data', when)}${line('Horário', timeFor(day, row.gender) || 'a confirmar')}${line('Local', day.location_text || 'a confirmar')}${line('Inscrição', codeOf(row))}
</table>
${!place || !time ? p(tie('O local e o horário ainda vão ser confirmados: avisamos pelo WhatsApp e por e-mail antes da peneira.')) : ''}
${grupo ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f0faf4;border:1px solid #bfe6cd;border-radius:10px;margin:0 0 16px"><tr><td style="padding:14px 16px">
<p style="margin:0 0 10px;color:#0f1332"><b>Último passo: entre no grupo do WhatsApp da seletiva.</b> Todas as informações e atualizações da seletiva adulta (16 de janeiro) serão passadas lá.</p>
<a href="${GRUPO_ADULTO}" style="display:inline-block;background:#25d366;color:#0b2e16;font-weight:700;text-decoration:none;padding:10px 18px;border-radius:8px">Entrar no grupo da seletiva</a></td></tr></table>` : ''}
${p(tie('<b>O que levar:</b> documento com foto (físico ou digital), roupa de treino, tênis e garrafa de água só sua. Chegue 15 minutos antes para a conferência da inscrição.'))}
${minor ? p(tie('Atletas menores de 18 anos devem estar acompanhados do responsável ou levar a autorização assinada por ele.')) : ''}
${p(tie(`Dúvidas? Fale com a gente pelo WhatsApp ${CONTACT}.`))}
<p style="margin:0">Até lá!<br><b style="color:#0f1332">Comissão Técnica Apollo Voleibol</b></p>
</td></tr>
<tr><td style="background:#f9f9fb;padding:14px 24px;font-size:12px;color:#686a7a">${tie(`Você recebeu este e-mail porque fez uma inscrição na Peneira Apollo ${SEASON}. A taxa de inscrição não é devolvida em caso de falta.`)}</td></tr>
</table></td></tr></table></body></html>`;
  const text = [`Olá, ${who}!`, '', `Recebemos o Pix de R$ 12,00 e a inscrição de ${row.athlete_name} na Peneira Apollo ${SEASON} está confirmada.`, '',
    `Categoria: ${row.category || row.team_name}`, `Data: ${when}`, `Horário: ${timeFor(day, row.gender) || 'a confirmar'}`, `Local: ${day.location_text || 'a confirmar'}`, `Inscrição: ${codeOf(row)}`, '',
    ...(grupo ? [`Último passo: entre no grupo do WhatsApp da seletiva adulta (16 de janeiro). Todas as informações e atualizações serão passadas lá: ${GRUPO_ADULTO}`, ''] : []),
    'O que levar: documento com foto (físico ou digital), roupa de treino, tênis e garrafa de água só sua. Chegue 15 minutos antes para a conferência da inscrição.',
    ...(minor ? ['Atletas menores de 18 anos devem estar acompanhados do responsável ou levar a autorização assinada por ele.'] : []),
    `Dúvidas? WhatsApp ${CONTACT}.`, '', 'Comissão Técnica Apollo Voleibol'].join('\n');
  return { to: row.email, subject, html, text };
}

// Envia a confirmação uma única vez. Falha no e-mail não desfaz o pagamento: fica registrada para reenviar pelo Huddle.
export async function sendConfirmation({ store, mail, row, force = false }) {
  if (!row || row.status !== 'paga' || (row.email_sent_at && !force)) return row;
  if (!(await store.claimEmail(row.id, force))) return row;
  const day = (await store.days()).find(d => d.grp === row.grp);
  try {
    await mail(confirmationEmail(row, day));
    return await store.emailDone(row.id, null);
  } catch (e) {
    console.error('peneira email failed', String(e?.message || e).slice(0, 200));
    return await store.emailDone(row.id, String(e?.message || e).slice(0, 300));
  }
}

// Pagamento confirmado (aviso do Asaas ou conferência da tela): marca como paga e manda o e-mail
export async function settlePeneira({ store, mail, paymentId, cents }) {
  const row = await store.markPaid(paymentId, cents);
  return row ? await sendConfirmation({ store, mail, row }) : null;
}

async function payment({ store, asaas, mail, row, day, today }) {
  if (row.status === 'paga') return view(await sendConfirmation({ store, mail, row }), day);
  if (row.asaas_payment_id) {
    const p = await asaas(`/payments/${encodeURIComponent(row.asaas_payment_id)}`);
    if (PAID.has(String(p?.status))) {
      const done = await settlePeneira({ store, mail, paymentId: row.asaas_payment_id, cents: Math.round(Number(p.value) * 100) });
      return view(done || { ...row, status: 'paga' }, day);
    }
    if (String(p?.status) === 'PENDING' && String(p.dueDate || '') >= today && Math.round(Number(p.value) * 100) === FEE_CENTS)
      return view(row, day, { state: 'pending', paymentId: p.id, pix: await pixOf(asaas, p.id) });
  }
  return null;
}

export async function handlePeneira({ store, asaas, mail, input, today, newToken, hash }) {
  const action = String(input?.action || '');
  if (action === 'info') {
    const [days, teams] = await Promise.all([store.days(), store.teams()]);
    const out = [];
    // Base desligada no Huddle (interruptor do dia): some da página inteira, com a grade. O adulto fechado segue aparecendo como encerrado.
    const hidden = new Set(days.filter(d => d.grp === 'base' && !d.is_open).map(d => d.grp));
    for (const d of days.filter(x => !hidden.has(x.grp))) out.push(publicDay(d, today, d.max_slots ? await store.taken(d.grp, addDays(today, -2)) : 0));
    return { fee_cents: FEE_CENTS, season: SEASON, positions: POSITIONS, base_min_age: BASE_MIN_AGE, days: out,
      grade: teams.filter(gradeTeam).filter(t => !hidden.has(groupOf(t))).map(publicTeam).sort((a, b) => a.grp.localeCompare(b.grp) || String(a.gender).localeCompare(String(b.gender)) || a.name.localeCompare(b.name, 'pt-BR')) };
  }

  if (action === 'state') {
    if (!uuid(input.id) || !input.token) throw new UserError('Inscrição não encontrada. Preencha de novo: se já tiver pago, a confirmação aparece.');
    const row = await store.byId(input.id);
    if (!row || row.status === 'cancelada' || row.token_hash !== await hash(String(input.token))) throw new UserError('Inscrição não encontrada. Preencha de novo: se já tiver pago, a confirmação aparece.');
    const day = (await store.days()).find(d => d.grp === row.grp);
    const current = await payment({ store, asaas, mail, row, day, today });
    if (current || !input.renew) return current || view(row, day);
    // Pix vencido: gera outro, se as inscrições do dia ainda estiverem abertas
    const st = dayStatus(day, today, 0);
    if (!st.open) throw new UserError(st.reason);
    return await newPix({ store, asaas, row, day, today });
  }

  if (action !== 'create') throw new UserError('Ação desconhecida.');
  const clean = validate(input, today);
  const grp = clean.category.grp;
  const day = (await store.days()).find(d => d.grp === grp);
  const fields = { respondent: clean.respondent, guardian_name: clean.guardian_name, athlete_name: clean.athlete_name, birth_date: clean.birth_date, phone: clean.phone,
    cpf: clean.cpf, email: clean.email, team_id: null, team_name: null, category: clean.category.label, gender: clean.category.gender, level: clean.category.level, grp, position: clean.position };
  const token = newToken();
  let row = await store.findDup(clean.cpf, clean.birth_date, clean.athlete_name);
  if (row?.status === 'paga') {
    row = await store.update(row.id, { token_hash: await hash(token) });
    const d = (await store.days()).find(x => x.grp === row.grp);
    return { ...view(await sendConfirmation({ store, mail, row }), d), token, already: true };
  }
  const st = dayStatus(day, today, row ? 0 : (day?.max_slots ? await store.taken(grp, addDays(today, -2)) : 0));
  if (!st.open) throw new UserError(st.reason);
  row = row ? await store.update(row.id, { ...fields, token_hash: await hash(token) })
    : await store.insert({ ...fields, token_hash: await hash(token), consent_at: new Date().toISOString(), status: 'pendente' });

  const reused = await payment({ store, asaas, mail, row, day, today });
  if (reused) return { ...reused, token };
  return { ...(await newPix({ store, asaas, row, day, today })), token };
}

async function newPix({ store, asaas, row, day, today }) {
  const customer = await store.customer({ name: row.guardian_name || row.athlete_name, doc: row.cpf, email: row.email, phone: row.phone });
  const due = addDays(today, 1) > day.deadline ? today : addDays(today, 1);
  const pay = await asaas('/payments', 'POST', {
    customer: customer.asaas_id, billingType: 'PIX', value: FEE_CENTS / 100, dueDate: due,
    description: chargeText(row).slice(0, 500), externalReference: `peneira:${row.id}`,
    fine: { value: 0 }, interest: { value: 0 }
  });
  const saved = await store.attach(row.id, pay.id);
  return view(saved, day, { state: 'pending', paymentId: pay.id, pix: await pixOf(asaas, pay.id) });
}

// Descrição da cobrança no Asaas: diz o dia (adulto ou categorias de base) e a categoria
export const chargeText = row => `Inscrição na Peneira Apollo ${SEASON} - ${row.grp === 'base' ? `Categorias de base ${row.category || row.team_name}` : (row.category || row.team_name)} - ${row.athlete_name}`;

// "peneira:<id>" → id da inscrição (aviso do Asaas)
export const peneiraId = ref => /^peneira:([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i.exec(String(ref || ''))?.[1] || null;
