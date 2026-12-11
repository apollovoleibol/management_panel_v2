/* Linha do tempo do agendamento (ciclo 2027 em diante, sem Tecnofit).
 * agendou > teste (compareceu, faltou ou cancelou) > aprovação (aprovado ou reprovado) > matrícula (feita ou em cadastro) > pagamento.
 * Cada ponto tem um estado: ok (verde, como esperado), wait (amarelo, em andamento), bad (vermelho, deu errado) ou idle (cinza, ainda não chegou).
 * Dados: o agendamento (tryouts), a jornada devolvida por manager_booking_journey (migração 115: horários de cada status, página
 * do cadastro no chat, matrícula e a cobrança da 1ª mensalidade como o Asaas informou). Sem a migração, o painel cai para o status. */

const JOURNEY_ABANDON_DAYS = 7; // cadastro parado há mais que isso, ou aprovado que nunca começou: abandono
const JOURNEY_PAGES = {
  'dados-atleta': 'Dados do atleta', responsavel: 'Dados do responsável', 'v2-plano': 'Escolha do plano', inicio: 'Data do primeiro treino',
  'anamnese-1': 'Anamnese, parte 1', 'anamnese-2': 'Anamnese, parte 2', 'anamnese-3': 'Anamnese, parte 3', declaracao: 'Declaração de responsabilidade',
  acesso: 'Acesso e forma de pagamento', contrato: 'Contrato', revisao: 'Conferência e pagamento'
};
const JOURNEYS = new Map(); // tryout_id → jornada do servidor
// Cobrança do Asaas que não vai mais ser paga
const JOURNEY_DEAD = new Set(['REFUNDED', 'DELETED', 'CANCELED', 'CANCELLED', 'REFUND_REQUESTED', 'CHARGEBACK_REQUESTED']);
const JOURNEY_PAID = new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH']);

const journeyOn = () => typeof SEASON !== 'undefined' && SEASON.year >= 2027;

// Pura: monta os 5 pontos a partir do agendamento b, da jornada j (ou null) e do instante now (ms).
function journeySteps(b, j, now = Date.now()) {
  j = j || {};
  const at = status => { const e = (j.events || []).find(x => x.status === status); return e ? e.at : null; };
  const enr = j.enrollment || null, pay = j.payment || null, prog = j.progress || null;
  const st = b.status;
  const matricula = enr && (enr.status === 'awaiting_payment' || enr.status === 'paid');
  const legacyDone = st === 'Tecnofit'; // cadastro marcado como concluído antes do Asaas
  const approved = ['Em cadastro', 'Tecnofit'].includes(st) || !!matricula;
  const attended = approved || st === 'Em avaliação' || st === 'Reprovado';
  const days = iso => iso ? (now - Date.parse(iso)) / 864e5 : 0;
  const steps = [];

  // 1 · Agendou
  steps.push({ key: 'agendou', label: 'Agendou', state: 'ok', text: 'Agendado', at: b.createdAt || null, atDay: true, action: 'chat',
    lines: ['Clique para ver a conversa com o assistente.'].concat(b.reag ? [b.reag + ' reagendamento(s)'] : []) });

  // 2 · Teste
  const t0 = Date.parse(String(b.date).replace(' ', 'T'));
  if (st === 'Ausente') steps.push({ key: 'teste', label: 'Teste', state: 'bad', text: 'Faltou', at: at('MISSED'), action: 'result', lines: ['Não compareceu ao teste.'] });
  else if (st === 'Cancelado') steps.push({ key: 'teste', label: 'Teste', state: 'bad', text: 'Cancelou', at: at('CANCELLED'), action: 'result', lines: ['O agendamento foi cancelado.'] });
  else if (attended) steps.push({ key: 'teste', label: 'Teste', state: 'ok', text: 'Compareceu', at: at('IN_EVALUATION') || at('IN_REGISTRATION') || b.approvedAt || null, action: 'result', lines: [] });
  else steps.push({ key: 'teste', label: 'Teste', state: 'wait', text: t0 && t0 < now ? 'Sem resultado' : 'Teste marcado', at: null, action: 'result',
    lines: [t0 && t0 < now ? 'O teste já passou e o resultado ainda não foi registrado.' : 'Aguardando o dia do teste.'], dateLine: b.date });
  const s2 = steps[1].state;

  // 3 · Aprovação
  if (s2 !== 'ok') steps.push({ key: 'aprovacao', label: 'Aprovação', state: 'idle', text: '—', action: null, lines: ['Depende do teste.'] });
  else if (st === 'Reprovado') steps.push({ key: 'aprovacao', label: 'Aprovação', state: 'bad', text: 'Reprovado', at: at('REJECTED'), action: 'approval', lines: [] });
  else if (approved) steps.push({ key: 'aprovacao', label: 'Aprovação', state: 'ok', text: 'Aprovado', at: b.approvedAt || at('IN_REGISTRATION') || null, action: 'approval', lines: [] });
  else steps.push({ key: 'aprovacao', label: 'Aprovação', state: 'wait', text: 'Em avaliação', at: null, action: 'approval', lines: ['Compareceu. Falta registrar se foi aprovado.'] });
  const s3 = steps[2].state;

  // 4 · Matrícula (o cadastro é feito pelo assistente)
  if (s3 !== 'ok') steps.push({ key: 'matricula', label: 'Matrícula', state: 'idle', text: '—', action: null, lines: ['Depende da aprovação.'] });
  else if (matricula || legacyDone) steps.push({ key: 'matricula', label: 'Matrícula', state: 'ok', text: 'Matriculado', at: enr ? enr.created_at : at('TECNOFIT'), action: null, lines: ['Cadastro concluído pelo assistente.'] });
  else if (enr && enr.status === 'canceled') steps.push({ key: 'matricula', label: 'Matrícula', state: 'bad', text: 'Cancelada', at: enr.updated_at, action: null, lines: ['A matrícula foi cancelada.'] });
  else {
    const last = prog ? prog.updated_at : (b.approvedAt || at('IN_REGISTRATION') || null);
    const stale = days(last) > JOURNEY_ABANDON_DAYS;
    const where = prog ? (JOURNEY_PAGES[prog.page] || 'Etapa ' + (prog.index + 1)) : null;
    const lines = prog ? ['Etapa ' + (prog.index + 1) + ' de ' + prog.total + ': ' + where] : ['Ainda não abriu o cadastro no assistente.'];
    steps.push({ key: 'matricula', label: 'Matrícula', state: stale ? 'bad' : 'wait', spin: !stale, text: stale ? 'Abandonou' : 'Em cadastro', sub: prog ? 'Etapa ' + (prog.index + 1) + ' de ' + prog.total : 'Não iniciou',
      at: prog ? prog.updated_at : null, atLabel: prog ? 'Última edição' : null, action: null, lines, since: !prog ? last : null });
  }
  const s4 = steps[3].state;

  // 5 · Pagamento (Asaas)
  const payStatus = pay ? String(pay.status || '').toUpperCase() : '';
  if (s4 !== 'ok') steps.push({ key: 'pagamento', label: 'Pagamento', state: 'idle', text: '—', action: null, lines: ['Depende da matrícula.'] });
  else if (enr && enr.status === 'paid' || JOURNEY_PAID.has(payStatus)) steps.push({ key: 'pagamento', label: 'Pagamento', state: 'ok', text: 'Pago', at: pay && pay.paid_at || (enr && enr.updated_at) || null, atDay: !!(pay && pay.paid_at),
    action: null, lines: ['1ª mensalidade proporcional confirmada no Asaas.'], cents: pay ? pay.value_cents : enr && enr.first_cents });
  else if (JOURNEY_DEAD.has(payStatus)) steps.push({ key: 'pagamento', label: 'Pagamento', state: 'bad', text: 'Cobrança cancelada', at: pay.paid_at || null, action: null, lines: ['O Asaas encerrou esta cobrança sem pagamento.'] });
  else if (payStatus === 'OVERDUE') steps.push({ key: 'pagamento', label: 'Pagamento', state: 'bad', text: 'Vencido', at: pay.due_date, atDay: true, atLabel: 'Venceu em', action: null, lines: ['A cobrança venceu sem pagamento.'], cents: pay.value_cents });
  else if (enr && enr.status === 'awaiting_payment') steps.push({ key: 'pagamento', label: 'Pagamento', state: 'wait', spin: true, text: 'Aguardando pagamento', at: pay && pay.due_date || null, atDay: true, atLabel: 'Vence em',
    action: null, lines: ['Cobrança da 1ª mensalidade gerada no Asaas.'], cents: pay ? pay.value_cents : enr.first_cents });
  else steps.push({ key: 'pagamento', label: 'Pagamento', state: 'idle', text: '—', action: null, lines: ['Sem cobrança no Asaas para este agendamento.'] });
  return steps;
}

// ---------- tela ----------
const jtDate = (iso, dayOnly) => {
  if (!iso) return '';
  const s = String(iso), d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T12:00:00') : new Date(s);
  if (isNaN(d)) return '';
  const day = `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  return dayOnly || /^\d{4}-\d{2}-\d{2}$/.test(s) ? day : `${day} às ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const jtShort = iso => { if (!iso) return ''; const s = String(iso), d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(s + 'T12:00:00') : new Date(s); return isNaN(d) ? '' : `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`; };
const JT_ICON = {
  ok: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="jt-draw" d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  bad: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path class="jt-draw" d="M6 6l12 12M18 6L6 18"/></svg>',
  wait: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  idle: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M7 12h10"/></svg>'
};
const JT_STATE_WORD = { ok: 'Concluído', wait: 'Em andamento', bad: 'Parou aqui', idle: 'Ainda não chegou' };
const jtMoney = c => c ? 'R$ ' + (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';

function journeyNodeHtml(s, i, id, canAct) {
  const clickable = !!s.action && (s.action === 'chat' || canAct);
  const when = s.at ? jtDate(s.at, s.atDay) : '', short = s.at ? jtShort(s.at) : (s.dateLine ? jtShort(s.dateLine.slice(0, 10)) : '');
  const pop = [`<b>${esc(s.label)} · ${esc(s.text)}</b>`, `<em>${JT_STATE_WORD[s.state]}</em>`].concat((s.lines || []).filter(Boolean).map(esc));
  if (when) pop.push(`${esc(s.atLabel || 'Em')}: <b>${esc(when)}</b>`);
  else if (s.dateLine) pop.push(`Teste em <b>${esc(jtDate(s.dateLine.replace(' ', 'T')))}</b>`);
  else if (s.since) pop.push(`Aprovado em <b>${esc(jtDate(s.since))}</b>, sem abrir o cadastro`);
  if (s.cents) pop.push(`Valor: <b>${esc(jtMoney(s.cents))}</b>`);
  if (clickable && s.action === 'chat') pop.push('<span class="jt-tip">Abrir conversa</span>');
  else if (clickable) pop.push('<span class="jt-tip">Registrar resultado</span>');
  const inner = `<span class="jt-dot">${s.spin ? '<svg class="jt-ring" viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="19"/></svg>' : ''}<span class="jt-ico">${JT_ICON[s.state]}</span></span>
    <span class="jt-label">${esc(s.label)}</span><span class="jt-text">${esc(s.text)}</span><span class="jt-date">${esc(s.sub || short || ' ')}</span>
    <span class="jt-pop" role="tooltip">${pop.map(l => `<span>${l}</span>`).join('')}</span>`;
  const attrs = `class="jt-node is-${s.state}${s.spin ? ' is-spin' : ''}${clickable ? ' is-click' : ''}" style="--i:${i}" aria-label="${esc(s.label + ': ' + s.text + '. ' + JT_STATE_WORD[s.state])}"`;
  return clickable
    ? `<li><button type="button" ${attrs} data-act="jt-node" data-k="${s.action}" data-id="${esc(id)}">${inner}</button></li>`
    : `<li><div ${attrs} tabindex="0">${inner}</div></li>`;
}
const journeyChooseHtml = (id, steps) => {
  const btn = (st, label, cur) => `<button type="button" class="${cur ? 'on' : ''}" aria-pressed="${!!cur}" data-act="booking-status" data-id="${esc(id)}" data-status="${st}">${label}</button>`;
  const b = BOOKINGS.find(x => x.id === id) || {};
  return `<div class="jt-choose quick-status" id="jtChoose" data-for="" hidden role="group" aria-label="Registrar resultado">
    <span data-k="result" hidden>${btn('Em avaliação', 'Compareceu', b.status === 'Em avaliação')}${btn('Ausente', 'Faltou', b.status === 'Ausente')}${btn('Cancelado', 'Cancelou', b.status === 'Cancelado')}</span>
    <span data-k="approval" hidden>${btn('Em cadastro', 'Aprovado', b.status === 'Em cadastro')}${btn('Reprovado', 'Reprovado', b.status === 'Reprovado')}</span></div>`;
};
function journeyHtml(b) {
  const steps = journeySteps(b, JOURNEYS.get(b.id));
  const canAct = canEdit('bookings') && !b.archived;
  return `<div class="jt-wrap"><ol class="jt" role="list">${steps.map((s, i) => journeyNodeHtml(s, i, b.id, canAct)).join('')}</ol>${canAct ? journeyChooseHtml(b.id, steps) : ''}</div>`;
}
// Clique num ponto clicável: conversa (agendou) ou escolha do resultado (teste e aprovação)
function journeyNodeClick(el) {
  const k = el.dataset.k;
  if (k === 'chat') return openChat(el.dataset.id);
  const box = $('#jtChoose'); if (!box) return;
  const same = !box.hidden && box.dataset.for === k;
  box.querySelectorAll('[data-k]').forEach(x => { x.hidden = x.dataset.k !== k; });
  box.dataset.for = k; box.hidden = same;
}
async function journeyLoad(ids) {
  ids = (ids || []).filter(Boolean);
  if (!ids.length) return;
  try {
    for (let i = 0; i < ids.length; i += 500) {
      const { data, error } = await financeDbClient().rpc('manager_booking_journey', { p_tryouts: ids.slice(i, i + 500) });
      if (error) throw error;
      for (const j of data || []) JOURNEYS.set(j.tryout_id, j);
    }
  } catch (_) { /* migração 115 ainda não aplicada ou sem permissão: a linha do tempo usa só o status */ }
}
// Abre a linha do tempo no painel do agendamento: desenha já com o status e refaz quando a jornada chega
function journeyMount(id) {
  const box = $('#jtMount'); if (!box) return;
  journeyLoad([id]).then(() => { const b = BOOKINGS.find(x => x.id === id), m = $('#jtMount'); if (b && m && m.dataset.id === id) m.innerHTML = journeyHtml(b); });
}

if (typeof module !== 'undefined') module.exports = { journeySteps, JOURNEY_PAGES, JOURNEY_ABANDON_DAYS };
