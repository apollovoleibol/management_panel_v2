/* Apollo · Peneira 2027 (peneira.html, migração 128)
   Formulário público: dados → equipe → Pix de R$ 12 → inscrição confirmada (na tela e por e-mail).
   Tudo passa pela função peneira (chave anon); o banco não é lido direto. No aparelho fica só o id e o token da inscrição
   (sessionStorage, some ao fechar a aba, como na rematrícula); nenhum dado pessoal é guardado. Fechou a aba: preencher de
   novo com os mesmos dados traz de volta a mesma inscrição e o mesmo Pix. */
'use strict';

const SB_URL = 'https://hrakdydodcmllwnkmrkg.supabase.co';
const SB_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhyYWtkeWRvZGNtbGx3bmttcmtnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU1MDEwNTAsImV4cCI6MjA5MTA3NzA1MH0.LFDcJNf2_uWzmj6zRyc7xUSww7G7mIpgta-1ro4oPFc';
const KEEP = 'apollo-peneira-2027';
const SEASON = 2027;
const CONTACT = '(41)\u00a099914-7597';

const ST = { info: null, form: { respondent: '' }, view: null, screen: '' };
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
function keep(v) { try { v ? sessionStorage.setItem(KEEP, JSON.stringify(v)) : sessionStorage.removeItem(KEEP); } catch (e) { /* modo privado */ } }
function kept() { try { return JSON.parse(sessionStorage.getItem(KEEP) || 'null'); } catch (e) { return null; } }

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
  $('#actions').hidden = !actions;
  $('#actionsIn').innerHTML = actions;
  window.scrollTo({ top: 0 });
}
const dayOf = grp => ST.info?.days.find(d => d.grp === grp);
const placeText = d => d?.location ? esc(d.location) : 'local a confirmar';
const timeText = d => d?.time ? esc(d.time) : 'horário a confirmar';

/* ─── 1. Abertura ─── */
function renderStart() {
  const days = ST.info.days;
  const anyOpen = days.some(d => d.open);
  const card = d => `<div class="pn-day${d.open ? '' : ' off'}"><span>${esc(d.label)}</span><b>${ddmm(d.event_date)}</b><small>${weekday(d.event_date)}</small>
    ${d.open ? `<em>inscrições até ${ddmm(d.deadline)}</em>${d.slots_left != null ? `<em>${d.slots_left}\u00a0${d.slots_left === 1 ? 'vaga' : 'vagas'}</em>` : ''}` : `<em class="no">inscrições encerradas</em>`}</div>`;
  setScreen('start', `
    <span class="eyebrow">Seletiva aberta</span>
    <h1>${nb('Peneira para todas as equipes da Apollo')}</h1>
    <p class="lead">${nb(`Faça a inscrição em 2 minutos. Ela é confirmada assim que o Pix de ${money(ST.info.fee_cents)} é pago.`)}</p>
    <div class="pn-days">${days.map(card).join('')}</div>
    <div class="card"><h3>Você vai precisar de</h3>
      <ul class="checklist">
        <li>${icon('user')}<span>${nb('Nome completo e data de nascimento do atleta')}</span></li>
        <li>${icon('mail')}<span>${nb('WhatsApp, CPF e e-mail de quem faz a inscrição (o responsável, se o atleta for menor de 18 anos)')}</span></li>
        <li>${icon('pix')}<span>${nb(`Pix de ${money(ST.info.fee_cents)} (somente Pix)`)}</span></li>
      </ul>
    </div>
    <div class="section-note warn">${icon('info')}<div>${nb('Turmas de escolinha não têm seletiva: a matrícula nelas é direta, pelo WhatsApp ' + CONTACT + '.')}</div></div>
    ${anyOpen ? '' : `<div class="alert">${icon('alert')}<div>${nb('As inscrições da peneira estão encerradas.')}</div></div>`}`,
    { actions: anyOpen ? `<button class="btn primary" type="button" id="go">Começar inscrição ${icon('arrow')}</button>` : '' });
  if (anyOpen) $('#go').onclick = () => renderData();
}

/* ─── 2. Dados ─── */
function field(id, label, { value = '', type = 'text', mode = '', hint = '', auto = '', max = '' } = {}) {
  return `<div class="fld" id="f-${id}"><label for="${id}">${label}</label>
    <input class="in" id="${id}" type="${type}" value="${esc(value)}"${mode ? ` inputmode="${mode}"` : ''}${auto ? ` autocomplete="${auto}"` : ''}${max ? ` maxlength="${max}"` : ''}>
    ${hint ? `<span class="hint">${hint}</span>` : ''}<span class="err"></span></div>`;
}
function renderData() {
  const f = ST.form, guard = f.respondent === 'responsavel';
  setScreen('data', `
    <h2>Quem está fazendo a inscrição?</h2>
    <p class="lead small">Atleta menor de 18 anos: quem preenche é o responsável.</p>
    <div class="seg" role="radiogroup" aria-label="Quem preenche">
      <label class="choice"><input type="radio" name="resp" value="atleta" ${f.respondent === 'atleta' ? 'checked' : ''}>Sou o atleta (18+)</label>
      <label class="choice"><input type="radio" name="resp" value="responsavel" ${guard ? 'checked' : ''}>Sou o responsável</label>
    </div>
    <div id="formAlert" style="margin-top:14px"></div>
    <div class="card" id="dataCard" style="margin-top:14px" ${f.respondent ? '' : 'hidden'}>
      ${guard ? field('guardian', 'Nome completo do responsável', { value: f.guardianName, auto: 'name', max: 120 }) : ''}
      ${field('athlete', guard ? 'Nome completo do atleta' : 'Seu nome completo', { value: f.athleteName, auto: guard ? 'off' : 'name', max: 120 })}
      ${field('birth', guard ? 'Data de nascimento do atleta' : 'Sua data de nascimento', { value: f.birthBr, mode: 'numeric', hint: 'dd/mm/aaaa', max: 10 })}
      ${field('phone', 'WhatsApp com DDD', { value: f.phone, mode: 'numeric', hint: 'Só números. Ex.: 41999990000', auto: 'tel', max: 13 })}
      ${field('cpf', guard ? 'CPF do responsável' : 'Seu CPF', { value: f.cpf, mode: 'numeric', hint: 'Só números. É usado no Pix.', max: 11 })}
      ${field('email', 'E-mail', { value: f.email, type: 'email', auto: 'email', max: 160, hint: 'A confirmação da inscrição chega neste e-mail.' })}
      ${field('email2', 'Confirme o e-mail', { value: f.email2, type: 'email', auto: 'off', max: 160 })}
    </div>`,
    { progress: { title: 'Dados', n: 1 }, actions: `<button class="btn back" type="button" id="back" aria-label="Voltar">${icon('back')}</button><button class="btn primary" type="button" id="next">Continuar ${icon('arrow')}</button>` });
  $$('input[name="resp"]').forEach(r => r.onchange = () => { saveData(); ST.form.respondent = r.value; renderData(); });
  ['phone', 'cpf'].forEach(id => { const el = $('#' + id); if (el) el.oninput = () => { el.value = digits(el.value); }; });
  const b = $('#birth'); if (b) b.oninput = () => { b.value = fmtDateMask(b.value); };
  $('#back').onclick = () => { saveData(); renderStart(); };
  $('#next').onclick = () => { saveData(); if (checkData()) renderTeam(); };
}
function saveData() {
  const v = id => $('#' + id)?.value ?? '';
  if (!$('#athlete')) return;
  Object.assign(ST.form, { guardianName: v('guardian'), athleteName: v('athlete'), birthBr: v('birth'), phone: v('phone'), cpf: v('cpf'), email: v('email').trim(), email2: v('email2').trim() });
}
function setErr(id, msg) {
  const box = $('#f-' + id); if (!box) return;
  box.classList.toggle('has-err', !!msg); $('.err', box).textContent = msg || '';
  $('input', box).setAttribute('aria-invalid', msg ? 'true' : 'false');
}
function checkData() {
  const f = ST.form, guard = f.respondent === 'responsavel', errs = {};
  if (!f.respondent) { showAlert('Escolha quem está fazendo a inscrição.'); return false; }
  if (guard && !nameOk(f.guardianName)) errs.guardian = 'Escreva nome e sobrenome do responsável.';
  if (!nameOk(f.athleteName)) errs.athlete = 'Escreva nome e sobrenome, só letras.';
  const birth = brToIso(f.birthBr), today = todayIso();
  if (!birth || birth >= today || seasonAge(birth) > 80) errs.birth = 'Data inválida. Use dd/mm/aaaa.';
  else if (!guard && ageOn(birth, today) < 18) errs.birth = 'Menor de 18 anos: a inscrição é feita pelo responsável. Escolha "Sou o responsável" acima.';
  if (!phoneNorm(f.phone)) errs.phone = 'Celular com DDD, só números (11 dígitos).';
  if (!cpfOk(f.cpf)) errs.cpf = 'CPF inválido. Confira os 11 números.';
  if (!emailOk(f.email)) errs.email = 'E-mail inválido.';
  else if (f.email.toLowerCase() !== String(f.email2).toLowerCase()) errs.email2 = 'Os dois e-mails não são iguais.';
  ['guardian', 'athlete', 'birth', 'phone', 'cpf', 'email', 'email2'].forEach(id => setErr(id, errs[id]));
  const first = Object.keys(errs)[0];
  if (first) { $('#' + first)?.focus(); showAlert(''); return false; }
  f.birth = birth;
  return true;
}

/* ─── 3. Equipe ─── */
function renderTeam() {
  const f = ST.form, age = seasonAge(f.birth), who = f.respondent === 'responsavel' ? firstName(f.athleteName) : 'você';
  const fits = ST.info.teams.filter(t => age >= (t.age_min ?? 0) && age <= (t.age_max ?? 120));
  if (!fits.some(t => t.id === f.teamId)) f.teamId = '';
  const gender = g => g === 'F' ? 'Feminino' : g === 'M' ? 'Masculino' : g ? 'Misto' : '';
  const teamHtml = t => {
    const d = dayOf(t.grp), off = !d?.open;
    return `<label class="team${off ? ' off' : ''}"><input type="radio" name="team" value="${esc(t.id)}" ${f.teamId === t.id ? 'checked' : ''} ${off ? 'disabled' : ''}><span class="radio"></span>
      <span style="flex:1;min-width:0"><b>${esc(t.name)}</b><small>${[gender(t.gender), t.location].filter(Boolean).map(esc).join(' · ')}</small>
      ${off ? `<small class="vagas none">${esc(d?.closed_reason || 'Inscrições encerradas')}</small>` : ''}</span>
      <span class="pn-pill">${d ? ddmm(d.event_date) : ''}</span></label>`;
  };
  setScreen('team', `
    <h2>Para qual equipe é a peneira?</h2>
    <p class="lead small">${nb(`Mostramos as equipes da idade de ${esc(who)} (${age} anos em ${SEASON}).`)}</p>
    <div id="formAlert"></div>
    ${fits.length ? fits.map(teamHtml).join('') : `<div class="state no">${icon('info')}<div>${nb(`Não há equipe com peneira para ${age} anos em ${SEASON}. Para atletas mais novos, a entrada é pela escolinha, sem seletiva: fale com a gente pelo WhatsApp ${CONTACT}.`)}</div></div>`}
    ${fits.length ? `
    <div class="fld" style="margin-top:14px"><label for="pos">Posição <span class="opt">(opcional)</span></label>
      <select class="in" id="pos"><option value="">Ainda não sei / prefiro não dizer</option>${ST.info.positions.map(p => `<option ${f.position === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></div>
    <div class="card" id="sumCard" ${f.teamId ? '' : 'hidden'}></div>
    <div class="card" style="padding:0">
      <label class="term-check"><input type="checkbox" id="c1" ${f.c1 ? 'checked' : ''}><span class="box">${icon('check')}</span><span><span class="t">${nb('Autorizo o uso destes dados só para a organização da peneira (LGPD) e declaro que o atleta está apto para atividade física.')}</span></span></label>
      <label class="term-check" style="border-top:1px solid var(--line-2)"><input type="checkbox" id="c2" ${f.c2 ? 'checked' : ''}><span class="box">${icon('check')}</span><span><span class="t">${nb(`Sei que a taxa de ${money(ST.info.fee_cents)} não é devolvida em caso de falta.`)}</span></span></label>
    </div>` : ''}`,
    { progress: { title: 'Equipe', n: 2 }, actions: `<button class="btn back" type="button" id="back" aria-label="Voltar">${icon('back')}</button>${fits.length ? `<button class="btn primary" type="button" id="next">Ir para o pagamento ${icon('arrow')}</button>` : ''}` });
  const sum = () => {
    const t = fits.find(x => x.id === f.teamId), d = t && dayOf(t.grp), box = $('#sumCard');
    if (!box) return;
    box.hidden = !t;
    if (t) box.innerHTML = `<ul class="summary">
      <li>${icon('calendar')}<span>Peneira: <b>${esc(longDate(d.event_date))}</b></span></li>
      <li>${icon('pin')}<span>${placeText(d)} · ${timeText(d)}</span></li>
      <li>${icon('pix')}<span>Inscrição: <b>${money(ST.info.fee_cents)}</b>, por Pix</span></li></ul>`;
  };
  sum();
  $$('input[name="team"]').forEach(r => r.onchange = () => { f.teamId = r.value; sum(); showAlert(''); });
  const keepTerms = () => { f.position = $('#pos')?.value || ''; f.c1 = !!$('#c1')?.checked; f.c2 = !!$('#c2')?.checked; };
  $('#back').onclick = () => { keepTerms(); renderData(); };
  const next = $('#next');
  if (next) next.onclick = async () => {
    keepTerms();
    if (!f.teamId) return showAlert('Escolha a equipe da peneira.');
    if (!f.c1 || !f.c2) return showAlert('Para continuar, marque as duas confirmações.');
    setBusy(next, true); showAlert('');
    try {
      const v = await call('create', { respondent: f.respondent, guardianName: f.respondent === 'responsavel' ? f.guardianName : '', athleteName: f.athleteName, birthDate: f.birth,
        phone: phoneNorm(f.phone), cpf: digits(f.cpf), email: f.email, teamId: f.teamId, position: f.position || null, consent: true });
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
    <p class="lead small">${nb(`Inscrição de ${esc(v.athlete_name)} · ${esc(v.team_name)}.`)}</p>
    <div id="formAlert"></div>
    <div class="card pix">
      <div class="pix-amount"><span>Valor</span><b>${money(v.fee_cents)}</b><small>Peneira de ${esc(longDate(v.day.event_date))}</small></div>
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
    <p class="lead">${nb(`A inscrição de ${esc(v.athlete_name)} (${esc(v.team_name)}) ainda não foi paga e o Pix venceu.`)}</p>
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
  setScreen('done', `
    <div class="done">
      <div class="seal pop">${icon('check')}</div>
      <h1>${nb('Inscrição confirmada')}</h1>
      <p class="lead">${nb(v.email_sent ? `Pagamento recebido. A confirmação foi enviada para ${esc(v.email)}.` : `Pagamento recebido. A confirmação vai chegar em ${esc(v.email)}.`)}</p>
    </div>
    <div class="card"><ul class="summary">
      <li>${icon('user')}<span>Atleta: <b>${esc(v.athlete_name)}</b></span></li>
      <li>${icon('ball')}<span>Equipe: <b>${esc(v.team_name)}</b></span></li>
      <li>${icon('calendar')}<span>Peneira: <b>${esc(longDate(d.event_date))}</b></span></li>
      <li>${icon('pin')}<span>${placeText(d)} · ${timeText(d)}</span></li>
      <li>${icon('check')}<span>Inscrição nº <b>${esc(v.code)}</b></span></li>
    </ul></div>
    ${!d.location || !d.time ? `<div class="section-note">${icon('info')}<div>${nb('O local e o horário ainda vão ser confirmados: avisamos pelo WhatsApp e por e-mail antes da peneira.')}</div></div>` : ''}
    <div class="state ok">${icon('info')}<div>${nb('Leve documento com foto, roupa de treino, tênis e garrafa de água. Chegue 20 minutos antes.')}</div></div>`,
    { actions: `<button class="btn" type="button" id="other">Inscrever outro atleta</button>` });
  $('#other').onclick = () => {
    keep(null);
    const f = ST.form;
    // Irmãos: mantém quem paga e os contatos; o atleta e a equipe começam em branco
    ST.form = { respondent: f.respondent || 'responsavel', guardianName: f.guardianName, phone: f.phone, cpf: f.cpf, email: f.email, email2: f.email2 };
    renderData();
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
    if (v) show(v); else renderStart();
  } catch (e) {
    $('#app').innerHTML = `<div class="alert" role="alert">${icon('alert')}<div>${esc(friendlyError(e))}</div></div><button class="btn primary block" type="button" onclick="location.reload()">Tentar de novo</button>`;
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && ST.screen === 'pix') { refresh({ quiet: true }); startPoll(); } });
boot();
