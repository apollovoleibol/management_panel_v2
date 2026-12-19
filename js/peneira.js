/* Apollo · Peneira 2027 (peneira.html, migração 128)
   Formulário público: dados → categoria → Pix de R$ 12 → inscrição confirmada (na tela e por e-mail).
   Tudo passa pela função peneira (chave anon); o banco não é lido direto. A pedido (19/12/2026), o preenchimento fica guardado
   neste aparelho (localStorage) por 7 dias para não se perder se a pessoa sair no meio; some ao concluir a inscrição ou em
   "Recomeçar do zero". O id e o token da inscrição também ficam, para o Pix em aberto voltar ao reabrir a página. */
'use strict';

const SB_URL = 'https://hrakdydodcmllwnkmrkg.supabase.co';
const SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhyYWtkeWRvZGNtbGx3bmttcmtnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU1MDEwNTAsImV4cCI6MjA5MTA3NzA1MH0.LFDcJNf2_uWzmj6zRyc7xUSww7G7mIpgta-1ro4oPFc';
const KEEP = 'apollo-peneira-2027';
const SEASON = 2027;
const GRUPO_ADULTO = 'https://chat.whatsapp.com/EA2gixm7cWkK12qyHeMBrw?s=cl&p=i&iam=2';
const CHAT_URL = 'https://apollovoleibol.github.io/chatbot_v2/';

const ST = { info: null, form: { respondent: '' }, view: null, screen: '', resumed: false };
let sb = null;

/* ─── Utilitários (mesmas regras da rematrícula e da função peneira) ─── */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const digits = v => String(v || '').replace(/\D/g, '');
const nb = t => String(t).replace(/ (\S+)$/, '\u00a0$1'); // sem palavra sozinha na última linha
const nameOk = n => { const v = String(n || '').trim().replace(/\s+/g, ' '); return /^[A-Za-zÀ-ÖØ-öø-ÿ'’-]+( [A-Za-zÀ-ÖØ-öø-ÿ'’-]+)+$/.test(v) && v.split(' ').filter(w => w.length >= 2 && !['da', 'de', 'do', 'das', 'dos', 'e'].includes(w.toLowerCase())).length >= 2; };
function cpfOk(v) {
  const d = digits(v);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const calc = n => { let s = 0; for (let i = 0; i < n; i++) s += +d[i] * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return calc(9) === +d[9] && calc(10) === +d[10];
}
function phoneNorm(v) {
  let d = digits(v);
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  if (d.length === 10 && /[6-9]/.test(d[2])) d = d.slice(0, 2) + '9' + d.slice(2);
  return d.length === 11 && d[2] === '9' ? d : '';
}
const emailOk = v => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(v || '').trim());
const brToIso = br => { const m = String(br || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/); if (!m) return ''; const d = new Date(+m[3], +m[2] - 1, +m[1]); return d.getFullYear() === +m[3] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[1] ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
const fmtDateMask = v => { const d = digits(v).slice(0, 8); return d.replace(/(\d{2})(\d)/, '$1/$2').replace(/(\d{2})\/(\d{2})(\d)/, '$1/$2/$3'); };
const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const ageOn = (birth, day) => { const [y, m, d] = birth.split('-').map(Number), [Y, M, D] = day.split('-').map(Number); return Y - y - (M < m || (M === m && D < d) ? 1 : 0); };
const seasonAge = birth => SEASON - Number(String(birth).slice(0, 4));
const WEEK = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const weekday = iso => WEEK[new Date(`${iso}T12:00:00Z`).getUTCDay()];
const ddmm = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const longDate = iso => `${weekday(iso)}, ${Number(iso.slice(8, 10))} de ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
const money = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const firstName = n => { const w = String(n || '').trim().split(/\s+/)[0] || ''; return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(); };
const icon = name => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${{
  check: '<path d="M20 6L9 17l-5-5"/>', arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>', back: '<path d="M19 12H5M11 18l-6-6 6-6"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>', alert: '<path d="M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>', pin: '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>',
  user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>', mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M22 6l-10 7L2 6"/>',
  ball: '<circle cx="12" cy="12" r="10"/><path d="M12 2a15 15 0 0 1 4 10M2.5 9.5a15 15 0 0 1 13.5 2.5M5 19a15 15 0 0 1 7-7M21.5 14.5A15 15 0 0 1 8 12"/>', pix: '<path d="M12 2l4 4-4 4-4-4zM2 12l4-4 4 4-4 4zM14 12l4-4 4 4-4 4zM12 14l4 4-4 4-4-4z"/>',
}[name] || ''}</svg>`;

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => { t.hidden = true; }, 3200);
}
function setBusy(btn, busy) { if (btn) { btn.classList.toggle('busy', busy); btn.disabled = busy; } }
function showAlert(msg) {
  const el = $('#formAlert');
  if (!el) return msg && toast(msg);
  el.innerHTML = msg ? `<div class="alert" role="alert">${icon('alert')}<div>${esc(msg)}</div></div>` : '';
  if (msg) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function friendlyError(e) {
  const m = String(e?.message || e || '');
  if (/Failed to fetch|NetworkError|network/i.test(m)) return 'Sem conexão com a internet. Confira o sinal e tente de novo.';
  return m || 'Algo deu errado. Tente de novo em instantes.';
}
function keep(v) { try { v ? localStorage.setItem(KEEP, JSON.stringify(v)) : localStorage.removeItem(KEEP); } catch (e) { /* modo privado */ } }
function kept() { try { return JSON.parse(localStorage.getItem(KEEP) || 'null'); } catch (e) { return null; } }

async function call(action, extra = {}) {
  const { data, error } = await sb.functions.invoke('peneira', { body: { action, ...extra } });
  if (error) {
    let msg = 'Não foi possível falar com a inscrição agora. Tente de novo em instantes.';
    try { const b = await error.context.json(); if (b?.error) msg = b.error; } catch (e) { /* mensagem padrão */ }
    throw new Error(msg);
  }
  return data;
}

/* ─── Estrutura de tela ─── */
function setScreen(name, html, { progress = null, actions = '' } = {}) {
  stopPoll();
  ST.screen = name;
  const p = $('#progress');
  if (progress) {
    p.hidden = false;
    $('#progressTitle').textContent = progress.title;
    $('#progressCount').textContent = `${progress.n} de 3`;
    $('#progressBar i').style.width = `${Math.round(progress.n / 3 * 100)}%`;
    $('#progressBar').setAttribute('aria-valuenow', String(Math.round(progress.n / 3 * 100)));
  } else p.hidden = true;
  $('#app').innerHTML = `<section class="screen">${html}</section>`;
  $('#app').oninput = null; $('#app').onchange = null;
  $('#actions').hidden = !actions;
  $('#actionsIn').innerHTML = actions;
  window.scrollTo({ top: 0 });
}
const dayOf = grp => ST.info?.days.find(d => d.grp === grp);
// Base desligada no Huddle: a função não manda o dia da base e a página não mostra nada sobre ela
const baseOn = () => !!dayOf('base');
const placeText = d => d?.location ? esc(d.location) : 'local a confirmar';
// Horário por naipe: a página sabe o naipe da inscrição (g); sem horário do naipe, vale o horário único
const timeText = (d, g) => { const t = (g === 'F' ? d?.time_f : g === 'M' ? d?.time_m : null) || d?.time; return t ? esc(t) : 'horário a confirmar'; };

/* ─── Rascunho: o preenchimento fica guardado neste aparelho por 7 dias (sai ao concluir a inscrição ou ao recomeçar) ─── */
const DRAFT = 'apollo-peneira-2027-rascunho', DRAFT_MS = 7 * 86400000;
function saveDraft() {
  if (!['data', 'category'].includes(ST.screen)) return;
  try { localStorage.setItem(DRAFT, JSON.stringify({ at: Date.now(), screen: ST.screen, form: ST.form })); } catch (e) { /* modo privado */ }
}
function loadDraft() {
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT) || 'null');
    if (d && d.form && Date.now() - d.at < DRAFT_MS) return d;
    localStorage.removeItem(DRAFT);
  } catch (e) { /* sem rascunho */ }
  return null;
}
function clearDraft() { try { localStorage.removeItem(DRAFT); } catch (e) { /* modo privado */ } }

/* ─── Categoria (mesma regra da função peneira): adulto escolhe o nível; base é automática pelo ano de nascimento ─── */
const GENDERS = { F: 'Feminino', M: 'Masculino' };
const LEVELS = [['bronze', 'Bronze'], ['prata', 'Prata'], ['ouro', 'Ouro']];
function categoryLabel(f) {
  const age = seasonAge(f.birth), g = GENDERS[f.gender];
  if (!g) return '';
  if (age >= 18) { const l = LEVELS.find(x => x[0] === f.level); return l ? `Adulto ${g} ${l[1]}` : ''; }
  return age >= ST.info.base_min_age ? `Sub-${age + 1} ${g}` : '';
}

/* ─── Grade 2027 de cada dia (toque no cartão da data) ─── */
const WD = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const andList = a => a.length > 1 ? `${a.slice(0, -1).join(', ')} e ${a[a.length - 1]}` : a[0] || '';
function scheduleText(slots) {
  const by = new Map();
  for (const s of slots || []) { const k = `${s.start}${s.end ? `–${s.end}` : ''}`; if (!by.has(k)) by.set(k, []); by.get(k).push(WD[s.day]); }
  return [...by].map(([h, days]) => `${andList(days)} ${h}`).join(' · ').replace(/^./, c => c.toUpperCase()) || 'horário a confirmar';
}
function openGrade(grp) {
  const d = dayOf(grp); if (!d) return;
  const teams = ST.info.grade.filter(t => t.grp === grp);
  const groups = [['F', 'Feminino'], ['M', 'Masculino'], ['Misto', 'Misto']].map(([g, label]) => [label, teams.filter(t => (t.gender === 'F' || t.gender === 'M' ? t.gender : 'Misto') === g)]).filter(x => x[1].length);
  const born = t => t.age_min != null && t.age_max != null ? `nascidos de ${SEASON - t.age_max} a ${SEASON - t.age_min}` : '';
  const item = t => `<li><b>${esc(t.name)}</b><span>${icon('calendar')}${esc(scheduleText(t.schedule))}</span>
    <small>${[t.location, grp === 'base' ? born(t) : ''].filter(Boolean).map(esc).join(' · ')}</small></li>`;
  const m = document.createElement('div');
  m.className = 'pn-sheet'; m.id = 'gradeSheet';
  m.innerHTML = `<div class="pn-sheet-card" role="dialog" aria-modal="true" aria-labelledby="gradeT">
    <div class="pn-sheet-head"><div><span class="eyebrow">Grade ${SEASON}</span><h2 id="gradeT">${esc(d.label)}</h2></div>
      <button class="pn-x" type="button" aria-label="Fechar">×</button></div>
    <p class="small muted">${nb(`Seletiva em ${longDate(d.event_date)}. Quem for aprovado treina em uma destas equipes: confira dias, horários e locais antes de se inscrever.`)}</p>
    ${groups.length ? groups.map(([label, list]) => `<h3>${esc(label)}</h3><ul class="pn-grade">${list.map(item).join('')}</ul>`).join('') : `<p>${nb('A grade desta categoria ainda vai ser divulgada.')}</p>`}
    <button class="btn block" type="button" data-close>Fechar</button></div>`;
  const close = () => { m.remove(); document.body.classList.remove('modal-open'); document.removeEventListener('keydown', esc_); };
  const esc_ = e => { if (e.key === 'Escape') close(); };
  m.onclick = e => { if (e.target === m || e.target.closest('.pn-x,[data-close]')) close(); };
  document.addEventListener('keydown', esc_);
  document.body.append(m); document.body.classList.add('modal-open');
  $('.pn-x', m).focus();
}

/* ─── 1. Abertura ─── */
function renderStart() {
  const days = ST.info.days;
  const anyOpen = days.some(d => d.open);
  const card = d => `<button type="button" class="pn-day${d.open ? '' : ' off'}" data-grade="${esc(d.grp)}" aria-label="Ver a grade ${SEASON} de ${esc(d.label)}">
    <span>${esc(d.label)}</span><b>${ddmm(d.event_date)}</b><small>${weekday(d.event_date)}</small>
    ${d.open ? `<em>inscrições até ${ddmm(d.deadline)}</em>${d.slots_left != null ? `<em>${d.slots_left}\u00a0${d.slots_left === 1 ? 'vaga' : 'vagas'}</em>` : ''}` : `<em class="no">inscrições encerradas</em>`}
    <i class="pn-more">Ver grade ${SEASON} ${icon('arrow')}</i></button>`;
  setScreen('start', `
    <p class="lead pn-intro"><b>${nb('Seja bem-vindo(a) à seletiva da Apollo!')}</b><br>${nb('Sua inscrição demorará cerca de 2 minutos')}</p>
    <div class="pn-days${days.length === 1 ? ' one' : ''}">${days.map(card).join('')}</div>
    <div class="card"><h3>Você vai precisar de</h3>
      <ul class="checklist">
        <li>${icon('user')}<span>${nb('Nome completo, data de nascimento e naipe (feminino ou masculino) do atleta')}</span></li>
        <li>${icon('mail')}<span>${nb(`WhatsApp, CPF e e-mail de quem faz a inscrição${baseOn() ? ' (o responsável, se o atleta for menor de 18 anos)' : ''}`)}</span></li>
        <li>${icon('pix')}<span>${nb(`Pix de ${money(ST.info.fee_cents)} (somente Pix)`)}</span></li>
      </ul>
    </div>
    <div class="card"><h3>No dia da seletiva</h3>
      <ul class="checklist">
        <li>${icon('user')}<span>${nb('Documento com foto, físico ou digital (RG, CNH, entre outros)')}</span></li>
        <li>${icon('ball')}<span>${nb('Roupa de treino, tênis e garrafa de água só sua')}</span></li>
        <li>${icon('calendar')}<span>${nb('Chegue 15 minutos antes para a conferência da inscrição')}</span></li>
      </ul>
    </div>
    ${baseOn() ? `<div class="section-note warn">${icon('info')}<div>Turmas de escolinha não têm seletiva: a entrada é por aula experimental, agendada pelo nosso <a href="${CHAT_URL}" target="_blank" rel="noopener">chatbot</a>.</div></div>` : ''}
    ${anyOpen ? '' : `<div class="alert">${icon('alert')}<div>${nb('As inscrições da peneira estão encerradas.')}</div></div>`}`,
    { actions: anyOpen ? `<button class="btn primary" type="button" id="go">${ST.resumed ? 'Continuar inscrição' : 'Começar inscrição'} ${icon('arrow')}</button>` : '' });
  $$('[data-grade]').forEach(b => b.onclick = () => openGrade(b.dataset.grade));
  if (anyOpen) $('#go').onclick = () => renderData();
}

/* ─── 2. Dados ─── */
// Máscaras: o valor aparece formatado e a regra usa só os números
function maskPhone(v) {
  let d = digits(v);
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  d = d.slice(0, 11);
  return d.replace(/^(\d{2})(\d)/, '($1) $2').replace(/(\d{5})(\d)/, '$1-$2');
}
const maskCpf = v => digits(v).slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
const maskEmail = v => String(v || '').replace(/\s+/g, '').toLowerCase();
function field(id, label, { value = '', type = 'text', mode = '', hint = '', auto = '', max = '', ph = '' } = {}) {
  return `<div class="fld" id="f-${id}"><label for="${id}">${label}</label>
    <input class="in" id="${id}" type="${type}" value="${esc(value)}"${mode ? ` inputmode="${mode}"` : ''}${auto ? ` autocomplete="${auto}"` : ''}${max ? ` maxlength="${max}"` : ''}${ph ? ` placeholder="${ph}"` : ''}>
    ${hint ? `<span class="hint">${hint}</span>` : ''}<span class="err"></span></div>`;
}
// No adulto quem preenche é o atleta; quem ainda não fez 18 anos hoje precisa do responsável
const shortDay = d => d ? `${Number(d.event_date.slice(8, 10))}/${d.event_date.slice(5, 7)}` : '';
function adultRespondent() { const birth = brToIso(ST.form.birthBr); return birth && birth < todayIso() && ageOn(birth, todayIso()) < 18 ? 'responsavel' : 'atleta'; }
// Escolha da seletiva e de quem preenche: menor de 18 só com o responsável
function consentNote(self) {
  if (self === 'adulto') return `<div class="section-note pn-consent">${icon('info')}<div>${nb('O atleta joga no adulto, mas ainda não fez 18 anos: a inscrição precisa do consentimento do responsável. O nome, o CPF, o WhatsApp e o e-mail são dele, e é ele quem aceita os termos.')}</div></div>`;
  return `<div class="section-note pn-consent">${icon('info')}<div>${self
    ? nb('Atletas menores de 18 anos só podem se inscrever com o consentimento do responsável (pai, mãe ou responsável legal). Chame seu responsável: o nome, o CPF, o WhatsApp e o e-mail da inscrição são dele, e é ele quem aceita os termos.')
    : nb('Como o atleta é menor de 18 anos, a inscrição é feita por você: o CPF, o WhatsApp e o e-mail são do responsável, e o aceite dos termos também.')}</div></div>`;
}
function renderData() {
  const f = ST.form;
  if (!baseOn() && f.track !== 'adulto') { f.track = 'adulto'; f.respondent = adultRespondent(); }
  const track = f.track || '', guard = f.respondent === 'responsavel';
  const selfMinor = track === 'base' && f.respondent === 'atleta';
  const showCard = track === 'adulto' || (track === 'base' && guard);
  const opt = (grp, label) => { const d = dayOf(grp), off = d && !d.open;
    return `<label class="choice"><input type="radio" name="track" value="${grp}" ${track === grp ? 'checked' : ''} ${off ? 'disabled' : ''}><span class="pn-tr">${label}<small>${off ? 'Inscrições encerradas' : `Seletiva em ${esc(shortDay(d))}`}</small></span></label>`; };
  setScreen('data', `
    ${ST.resumed ? `<div class="section-note">${icon('info')}<div>${nb('Continuamos de onde você parou: o preenchimento fica guardado neste aparelho.')} <button class="pn-link" type="button" id="restart">Recomeçar do zero</button></div></div>` : ''}
    ${baseOn() ? `<h2>Para qual seletiva é a inscrição?</h2>
    <div class="seg pn-track" role="radiogroup" aria-label="Seletiva">
      ${opt('adulto', 'Adulto competitivo')}${opt('base', 'Categorias de base')}
    </div>` : ''}
    ${track === 'base' ? `
    <h2 style="margin-top:22px">Quem está preenchendo?</h2>
    <div class="seg" role="radiogroup" aria-label="Quem preenche">
      <label class="choice"><input type="radio" name="resp" value="atleta" ${f.respondent === 'atleta' ? 'checked' : ''}>Sou o atleta</label>
      <label class="choice"><input type="radio" name="resp" value="responsavel" ${guard ? 'checked' : ''}>Sou o pai, a mãe ou o responsável</label>
    </div>
    ${selfMinor ? `${consentNote(true)}<button class="btn primary block" type="button" id="withGuardian" style="margin-top:12px">Meu responsável vai preencher ${icon('arrow')}</button>` : ''}
    ${guard ? consentNote(false) : ''}` : ''}
    ${track === 'adulto' && guard ? consentNote('adulto') : ''}
    <div id="formAlert" style="margin-top:14px"></div>
    <div class="card" id="dataCard" style="margin-top:14px" ${showCard ? '' : 'hidden'}>
      ${field('birth', guard ? 'Data de nascimento do atleta' : 'Sua data de nascimento', { value: f.birthBr, mode: 'numeric', ph: 'dd/mm/aaaa', max: 10 })}
      ${guard ? field('guardian', 'Nome completo do responsável', { value: f.guardianName, auto: 'name', max: 120 }) : ''}
      ${field('athlete', guard ? 'Nome completo do atleta' : 'Seu nome completo', { value: f.athleteName, auto: guard ? 'off' : 'name', max: 120 })}
      <div class="fld" id="f-gender"><span class="lbl">${guard ? 'O atleta joga no' : 'Você joga no'}</span>
        <div class="seg" role="radiogroup" aria-label="Naipe">
          <label class="choice"><input type="radio" name="gender" value="F" ${f.gender === 'F' ? 'checked' : ''}>Feminino</label>
          <label class="choice"><input type="radio" name="gender" value="M" ${f.gender === 'M' ? 'checked' : ''}>Masculino</label>
        </div><span class="err"></span></div>
      ${field('phone', guard ? 'WhatsApp do responsável, com DDD' : 'WhatsApp com DDD', { value: maskPhone(f.phone), type: 'tel', mode: 'numeric', ph: '(41) 99999-9999', auto: 'tel', max: 20 })}
      ${field('cpf', guard ? 'CPF do responsável' : 'Seu CPF', { value: maskCpf(f.cpf), mode: 'numeric', ph: '000.000.000-00', hint: 'É usado no Pix.', max: 14 })}
      ${field('email', guard ? 'E-mail do responsável' : 'E-mail', { value: f.email, type: 'email', auto: 'email', max: 160, ph: 'nome@email.com', hint: 'A confirmação da inscrição chega neste e-mail.' })}
      ${field('email2', 'Confirme o e-mail', { value: f.email2, type: 'email', auto: 'off', max: 160 })}
    </div>`,
    { progress: { title: 'Dados', n: 1 }, actions: `<button class="btn back" type="button" id="back" aria-label="Voltar">${icon('back')}</button>${showCard ? `<button class="btn primary" type="button" id="next">Continuar ${icon('arrow')}</button>` : ''}` });
  $$('input[name="track"]').forEach(r => r.onchange = () => { saveData(); ST.form.track = r.value; ST.form.respondent = r.value === 'adulto' ? adultRespondent() : ''; renderData(); saveDraft(); });
  const wg = $('#withGuardian'); if (wg) wg.onclick = () => { ST.form.respondent = 'responsavel'; renderData(); saveDraft(); };
  const bd = $('#birth'); if (bd) bd.onchange = () => { if (ST.form.track !== 'adulto') return; saveData(); const r = adultRespondent(); if (r !== ST.form.respondent) { ST.form.respondent = r; renderData(); saveDraft(); $('#guardian')?.focus(); } };
  $$('input[name="resp"]').forEach(r => r.onchange = () => { saveData(); ST.form.respondent = r.value; renderData(); saveDraft(); });
  $$('input[name="gender"]').forEach(r => r.onchange = () => { saveData(); setErr('gender', ''); saveDraft(); });
  const masks = { phone: maskPhone, cpf: maskCpf, birth: fmtDateMask, email: maskEmail, email2: maskEmail };
  Object.entries(masks).forEach(([id, mask]) => {
    const el = $('#' + id); if (!el) return;
    el.oninput = () => { el.value = mask(el.value); if ($('#f-' + id).classList.contains('has-err') && !fieldErr(id)) setErr(id, ''); };
    el.onblur = () => { if (el.value) setErr(id, fieldErr(id)); };
  });
  $('#app').oninput = () => { saveData(); saveDraft(); };
  const r = $('#restart'); if (r) r.onclick = () => { clearDraft(); ST.resumed = false; ST.form = { respondent: '', track: '' }; renderData(); };
  $('#back').onclick = () => { saveData(); saveDraft(); renderStart(); };
  const nx = $('#next'); if (nx) nx.onclick = () => { saveData(); if (checkData()) { ST.resumed = false; renderCategory(); saveDraft(); } };
}
function saveData() {
  const v = id => $('#' + id)?.value ?? '';
  if (!$('#athlete')) return;
  Object.assign(ST.form, { guardianName: v('guardian'), athleteName: v('athlete'), birthBr: v('birth'), gender: $('input[name="gender"]:checked')?.value || ST.form.gender || '',
    phone: digits(v('phone')), cpf: digits(v('cpf')), email: maskEmail(v('email')), email2: maskEmail(v('email2')) });
}
function setErr(id, msg) {
  const box = $('#f-' + id); if (!box) return;
  box.classList.toggle('has-err', !!msg); $('.err', box).textContent = msg || '';
  $$('input', box).forEach(i => i.setAttribute('aria-invalid', msg ? 'true' : 'false'));
}
// Erro de um campo (o mesmo texto no blur e no Continuar)
function fieldErr(id) {
  const v = $('#' + id)?.value ?? '', guard = ST.form.respondent === 'responsavel';
  if (id === 'guardian') return nameOk(v) ? '' : 'Escreva nome e sobrenome do responsável.';
  if (id === 'athlete') return nameOk(v) ? '' : 'Escreva nome e sobrenome, só letras.';
  if (id === 'birth') {
    const birth = brToIso(v), today = todayIso();
    if (!birth || birth >= today || seasonAge(birth) > 80) return 'Data inválida. Use dd/mm/aaaa.';
    const track = ST.form.track, age = seasonAge(birth);
    if (track === 'adulto' && age < 18 && !baseOn()) return `A seletiva é para atletas nascidos em ${SEASON - 18} ou antes.`;
    if (track === 'adulto' && age < 18) return `Nascidos em ${birth.slice(0, 4)} são das categorias de base: troque a seletiva acima.`;
    if (track === 'base' && age >= 18) return `Nascidos em ${birth.slice(0, 4)} são do adulto: troque a seletiva acima.`;
    if (!guard && ageOn(birth, today) < 18) return 'Menor de 18 anos: a inscrição é feita pelo responsável.';
    return '';
  }
  if (id === 'phone') return phoneNorm(v) ? '' : 'Celular com DDD: (41) 99999-9999.';
  if (id === 'cpf') return cpfOk(v) ? '' : 'CPF inválido. Confira os 11 números.';
  if (id === 'email') return emailOk(v) ? '' : 'E-mail inválido. Ex.: nome@email.com';
  if (id === 'email2') return emailOk($('#email')?.value) && maskEmail(v) !== maskEmail($('#email')?.value) ? 'Os dois e-mails não são iguais.' : '';
  return '';
}
function checkData() {
  const f = ST.form, guard = f.respondent === 'responsavel', errs = {};
  if (!f.track) { showAlert('Escolha a seletiva: adulto ou categorias de base.'); return false; }
  if (f.track === 'adulto' && brToIso(f.birthBr) && f.respondent !== adultRespondent()) { f.respondent = adultRespondent(); renderData(); showAlert('Atleta menor de 18 anos: preencha também o nome do responsável. O CPF, o WhatsApp e o e-mail são dele.'); return false; }
  if (f.track === 'base' && f.respondent !== 'responsavel') { showAlert('Nas categorias de base, quem preenche é o responsável.'); return false; }
  for (const id of ['birth', ...(guard ? ['guardian'] : []), 'athlete', 'gender', 'phone', 'cpf', 'email', 'email2']) {
    const e = id === 'gender' ? (f.gender ? '' : 'Escolha feminino ou masculino.') : fieldErr(id);
    setErr(id, e); if (e) errs[id] = e;
  }
  const first = Object.keys(errs)[0];
  if (first) { (first === 'gender' ? $('input[name="gender"]') : $('#' + first))?.focus(); showAlert(''); return false; }
  f.birth = brToIso(f.birthBr);
  return true;
}

/* ─── 3. Categoria ─── */
function renderCategory() {
  const f = ST.form, age = seasonAge(f.birth), guard = f.respondent === 'responsavel', who = guard ? firstName(f.athleteName) : 'você';
  const back = `<button class="btn back" type="button" id="back" aria-label="Voltar">${icon('back')}</button>`;
  if (age < 18 && !baseOn()) {
    setScreen('category', `
      <h2>${nb('Seletiva só para adultos')}</h2>
      <div class="state no">${icon('info')}<div>${nb(`A seletiva é para atletas nascidos em ${SEASON - 18} ou antes.`)}</div></div>`,
      { progress: { title: 'Categoria', n: 2 }, actions: back });
    $('#back').onclick = () => renderData();
    return;
  }
  if (age < ST.info.base_min_age) {
    setScreen('category', `
      <h2>${nb('A seletiva é a partir dos 13 anos')}</h2>
      <div class="state no">${icon('info')}<div>${nb(`${guard ? `${esc(who)} faz` : 'Você faz'} ${age} anos em ${SEASON}. Nessa idade, a entrada é pela escolinha, sem seletiva: agende uma aula experimental pelo nosso chatbot.`)}</div></div>
      <a class="btn primary block" href="${CHAT_URL}" target="_blank" rel="noopener" style="margin-top:14px">Agendar aula experimental ${icon('arrow')}</a>`,
      { progress: { title: 'Categoria', n: 2 }, actions: back });
    $('#back').onclick = () => renderData();
    return;
  }
  const adult = age >= 18, g = GENDERS[f.gender], d = dayOf(adult ? 'adulto' : 'base'), off = !d?.open;
  if (!adult) f.level = '';
  const level = ([key, name]) => `<label class="team"><input type="radio" name="level" value="${key}" ${f.level === key ? 'checked' : ''}><span class="radio"></span>
    <span style="flex:1;min-width:0"><b>Adulto ${esc(g)} ${name}</b></span></label>`;
  setScreen('category', `
    <h2>${adult ? nb(guard ? `Em qual nível ${esc(who)} joga?` : 'Em qual nível você joga?') : nb(guard ? `Categoria de ${esc(who)}` : 'Sua categoria')}</h2>
    <p class="lead small">${adult ? nb(`Categoria Adulto ${g}. Escolha o nível que mais combina com o jogo de hoje: a comissão técnica confirma na seletiva.`)
      : nb(`Pelo ano de nascimento (${f.birth.slice(0, 4)}), como nas federações.`)}</p>
    <div id="formAlert"></div>
    ${adult ? LEVELS.map(level).join('') : `<div class="card pn-cat"><span>Categorias de base</span><b>${esc(categoryLabel(f))}</b></div>`}
    ${off ? `<div class="alert">${icon('alert')}<div>${esc(d?.closed_reason || 'Inscrições encerradas.')}</div></div>` : ''}
    <div class="card"><ul class="summary">
      <li>${icon('calendar')}<span>Seletiva: <b>${esc(longDate(d.event_date))}</b></span></li>
      <li>${icon('pin')}<span>${placeText(d)} · ${timeText(d, f.gender)}</span></li>
      <li>${icon('pix')}<span>Inscrição: <b>${money(ST.info.fee_cents)}</b>, por Pix</span></li></ul>
      <button class="btn block" type="button" id="grade" style="margin-top:12px">Ver a grade ${SEASON}</button></div>
    ${off ? '' : `
    <div class="fld"><label for="pos">Posição <span class="opt">(opcional)</span></label>
      <select class="in" id="pos"><option value="">Ainda não sei / prefiro não dizer</option>${ST.info.positions.map(p => `<option ${f.position === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></div>
    <div class="card" style="padding:0">
      <label class="term-check"><input type="checkbox" id="c1" ${f.c1 ? 'checked' : ''}><span class="box">${icon('check')}</span><span><span class="t">${nb(guard ? 'Sou o responsável legal pelo atleta e autorizo a participação dele na seletiva e o uso destes dados só para a organização da seletiva (LGPD). Declaro que ele está apto para atividade física.' : 'Autorizo o uso destes dados só para a organização da seletiva (LGPD) e declaro que estou apto para atividade física.')}</span></span></label>
      <label class="term-check" style="border-top:1px solid var(--line-2)"><input type="checkbox" id="c2" ${f.c2 ? 'checked' : ''}><span class="box">${icon('check')}</span><span><span class="t">${nb(`Sei que a taxa de ${money(ST.info.fee_cents)} não é devolvida em caso de falta.`)}</span></span></label>
    </div>`}`,
    { progress: { title: 'Categoria', n: 2 }, actions: `${back}${off ? '' : `<button class="btn primary" type="button" id="next">Ir para o pagamento ${icon('arrow')}</button>`}` });
  const keepTerms = () => { f.level = adult ? ($('input[name="level"]:checked')?.value || '') : ''; f.position = $('#pos')?.value || ''; f.c1 = !!$('#c1')?.checked; f.c2 = !!$('#c2')?.checked; saveDraft(); };
  $('#app').onchange = () => { keepTerms(); showAlert(''); };
  $('#grade').onclick = () => openGrade(d.grp);
  $('#back').onclick = () => { keepTerms(); renderData(); };
  const next = $('#next');
  if (next) next.onclick = async () => {
    keepTerms();
    if (adult && !f.level) return showAlert('Escolha o nível: Bronze, Prata ou Ouro.');
    if (!f.c1 || !f.c2) return showAlert('Para continuar, marque as duas confirmações.');
    setBusy(next, true); showAlert('');
    try {
      const v = await call('create', { grp: f.track, respondent: f.respondent, guardianName: guard ? f.guardianName : '', athleteName: f.athleteName, birthDate: f.birth,
        gender: f.gender, level: adult ? f.level : null, phone: phoneNorm(f.phone), cpf: digits(f.cpf), email: f.email, position: f.position || null, consent: true });
      keep({ id: v.id, token: v.token });
      show(v);
    } catch (e) { showAlert(friendlyError(e)); setBusy(next, false); }
  };
}

/* ─── 4. Pix ─── */
let TIMER = null, BUSY_AT = 0;
const EVERY = 4000, POLL_MAX = 30 * 60 * 1000;
function stopPoll() { if (TIMER) { clearInterval(TIMER); TIMER = null; } }
function startPoll() {
  if (TIMER) return;
  const from = Date.now();
  TIMER = setInterval(() => { if (Date.now() - from > POLL_MAX) stopPoll(); else refresh({ quiet: true }); }, EVERY);
}
async function refresh({ quiet = false, renew = false } = {}) {
  const k = kept(); if (!k) return;
  if (quiet && BUSY_AT && Date.now() - BUSY_AT < 15000) return;
  BUSY_AT = Date.now();
  try {
    const v = await call('state', { id: k.id, token: k.token, renew }); BUSY_AT = 0;
    // Mesmo Pix ainda em aberto: a tela fica como está (não fecha o QR Code aberto nem pisca)
    if (ST.screen === 'pix' && v.state === 'pending' && v.paymentId === ST.view?.paymentId) {
      if (!quiet) { toast('Ainda não recebemos o pagamento. Assim que o banco avisar, esta tela muda sozinha.'); setBusy($('#check'), false); }
      return;
    }
    if (ST.screen === 'pix' || !quiet) show(v);
  }
  catch (e) { BUSY_AT = 0; if (!quiet) { showAlert(friendlyError(e)); setBusy($('#check'), false); } }
}
function show(v) {
  ST.view = v;
  if (v.status === 'paga' || v.state === 'paid') return renderDone(v);
  if (v.state === 'pending' && v.pix) return renderPix(v);
  return renderExpired(v);
}
function renderPix(v) {
  const img = v.pix.encodedImage ? `<img alt="QR Code do Pix" src="data:image/png;base64,${esc(v.pix.encodedImage)}" class="pn-qr">` : '';
  const qr = !img ? '' : matchMedia('(min-width: 720px)').matches ? img : `<details class="pix-qr"><summary>Vai pagar por outro aparelho? Mostrar QR Code</summary>${img}</details>`;
  const same = ST.screen === 'pix';
  const html = `
    <h2>Pague ${money(v.fee_cents)} por Pix</h2>
    <p class="lead small">${nb(`Inscrição de ${esc(v.athlete_name)} · ${esc(v.category)}.`)}</p>
    <div id="formAlert"></div>
    <div class="card pix">
      <div class="pix-amount"><span>Valor</span><b>${money(v.fee_cents)}</b><small>Seletiva de ${esc(longDate(v.day.event_date))}</small></div>
      <div class="pix-row"><span>Pix copia e cola</span><button class="btn primary block" type="button" data-copy="${esc(v.pix.payload || '')}">Copiar código Pix</button><code class="pix-code">${esc(v.pix.payload || '')}</code></div>
      <p class="small muted" style="margin:0">${nb('No app do banco, escolha Pix copia e cola e cole o código. Favorecido: Apollo Voleibol. Esta tela confirma sozinha assim que o banco avisar.')}</p>
      ${qr}
      <div class="uploading"><i></i></div>
      <button class="btn block" type="button" id="check">Já paguei: conferir agora</button>
    </div>
    <div class="section-note">${icon('info')}<div>${nb('O Pix vale até o dia seguinte. Se fechar esta página antes de pagar, preencha de novo com os mesmos dados: o mesmo Pix reaparece.')}</div></div>`;
  if (same) { $('#app').innerHTML = `<section class="screen" style="animation:none">${html}</section>`; }
  else setScreen('pix', html, { progress: { title: 'Pagamento', n: 3 } });
  ST.screen = 'pix';
  bindCopy();
  $('#check').onclick = async e => { setBusy(e.currentTarget, true); await refresh(); };
  startPoll();
}
function renderExpired(v) {
  setScreen('expired', `
    <h2>${nb('Pix da inscrição vencido')}</h2>
    <p class="lead">${nb(`A inscrição de ${esc(v.athlete_name)} (${esc(v.category)}) ainda não foi paga e o Pix venceu.`)}</p>
    <div id="formAlert"></div>`,
    { progress: { title: 'Pagamento', n: 3 }, actions: `<button class="btn" type="button" id="other">Outra inscrição</button><button class="btn primary" type="button" id="renew">Gerar novo Pix</button>` });
  $('#renew').onclick = async e => { setBusy(e.currentTarget, true); await refresh({ renew: true }); setBusy(e.currentTarget, false); };
  $('#other').onclick = () => { keep(null); renderStart(); };
}
function bindCopy() {
  $$('[data-copy]').forEach(b => b.onclick = async () => {
    try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'Copiado ✓'; setTimeout(() => { b.textContent = 'Copiar código Pix'; }, 1800); } catch (e) { toast('Não foi possível copiar. Selecione o código e copie manualmente.'); }
  });
}

/* ─── 5. Confirmada ─── */
function renderDone(v) {
  const d = v.day || {};
  clearDraft();
  setScreen('done', `
    <div class="done">
      <div class="seal pop">${icon('check')}</div>
      <h1>${nb('Inscrição confirmada')}</h1>
      <p class="lead">${nb(v.email_sent ? `Pagamento recebido. A confirmação foi enviada para ${esc(v.email)}.` : `Pagamento recebido. A confirmação vai chegar em ${esc(v.email)}.`)}</p>
    </div>
    <div class="card"><ul class="summary">
      <li>${icon('user')}<span>Atleta: <b>${esc(v.athlete_name)}</b></span></li>
      <li>${icon('ball')}<span>Categoria: <b>${esc(v.category)}</b></span></li>
      <li>${icon('calendar')}<span>Seletiva: <b>${esc(longDate(d.event_date))}</b></span></li>
      <li>${icon('pin')}<span>${placeText(d)} · ${timeText(d)}</span></li>
      <li>${icon('check')}<span>Inscrição nº <b>${esc(v.code)}</b></span></li>
    </ul></div>
    ${!d.location || !d.time ? `<div class="section-note">${icon('info')}<div>${nb('O local e o horário ainda vão ser confirmados: avisamos pelo WhatsApp e por e-mail antes da peneira.')}</div></div>` : ''}
    ${d.grp === 'adulto' ? `<div class="card"><h3>${nb('Último passo: entre no grupo do WhatsApp')}</h3>
      <p class="small" style="margin:0 0 12px">${nb('Todas as informações e atualizações da seletiva adulta (16 de janeiro) serão passadas neste grupo. Entre agora para não perder nenhum aviso.')}</p>
      <a class="btn primary block" href="${GRUPO_ADULTO}" target="_blank" rel="noopener">Entrar no grupo da seletiva</a></div>` : ''}
    <div class="state ok">${icon('info')}<div>${nb('Leve documento com foto (físico ou digital), roupa de treino, tênis e garrafa de água, só sua. Chegue 15 minutos antes para a conferência da inscrição.')}</div></div>`,
    { actions: `<button class="btn" type="button" id="other">Inscrever outro atleta</button>` });
  $('#other').onclick = () => {
    keep(null);
    const f = ST.form;
    // Irmãos: mantém quem paga e os contatos; o atleta e a categoria começam em branco
    ST.form = { respondent: f.respondent || 'responsavel', guardianName: f.guardianName, phone: f.phone, cpf: f.cpf, email: f.email, email2: f.email2 };
    renderData(); saveDraft();
  };
}

/* ─── Início ─── */
async function boot() {
  sb = supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  $('#app').innerHTML = '<div class="uploading" style="margin-top:30px"><i></i></div>';
  try {
    const k = kept();
    const [info, v] = await Promise.all([call('info'), k ? call('state', { id: k.id, token: k.token }).catch(() => null) : null]);
    ST.info = info;
    if (k && !v) keep(null);
    if (v) return show(v);
    // Volta de onde parou: dados preenchidos ou a escolha da categoria
    const draft = loadDraft();
    if (draft) {
      ST.form = { respondent: '', ...draft.form }; ST.resumed = true;
      if (draft.screen === 'category' && ST.form.birth && ST.form.gender) { ST.resumed = false; return renderCategory(); }
      if (ST.form.track || ST.form.respondent) return renderData();
    }
    renderStart();
  } catch (e) {
    $('#app').innerHTML = `<div class="alert" role="alert">${icon('alert')}<div>${esc(friendlyError(e))}</div></div><button class="btn primary block" type="button" onclick="location.reload()">Tentar de novo</button>`;
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && ST.screen === 'pix') { refresh({ quiet: true }); startPoll(); } });
boot();
