/* Huddle · Peneira 2027 (migração 128)
   Inscrições da página pública peneira.html: quem se inscreveu, quem pagou o Pix de R$ 12, se o e-mail de confirmação saiu e,
   no dia, quem compareceu. A administração ajusta data, prazo, local, horário, vagas e abre/fecha as inscrições de cada dia.
   Mesma permissão de Atletas (ver: técnicos e administração; editar: quem edita Atletas). */
'use strict';

const PEN = { days: null, rows: [], grp: 'todos', status: 'paga', loading: false, error: '' };
const PEN_STATUS = { paga: ['Paga', 'st-ok'], pendente: ['Aguardando Pix', 'st-warn'], cancelada: ['Cancelada', 'st-bad'] };
const penDb = () => financeDbClient();
const penEdit = () => canEdit('peneira');
const penDate = d => d ? new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR') : '—';
const penWhen = ts => ts ? new Date(ts).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
const penCode = r => `PEN-${String(r.code).padStart(4, '0')}`;
// Categoria da inscrição (132); as primeiras inscrições guardavam só a equipe
const penCat = r => r.category || r.team_name || '';
const penAge = r => 2027 - Number(String(r.birth_date).slice(0, 4));
const penPhone = p => p ? `(${p.slice(0, 2)}) ${p.slice(2, 7)}-${p.slice(7)}` : '';
const penPublicUrl = () => new URL('peneira.html', location.href).href;
const penWeek = iso => ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'][new Date(`${iso}T12:00:00Z`).getUTCDay()];

async function penLoad() {
  if (PEN.loading) return;
  PEN.loading = true; PEN.error = '';
  try {
    const [d, r] = await Promise.all([
      penDb().from('peneira_days').select('*').order('event_date'),
      penDb().from('peneira_inscricoes').select('id,code,created_at,respondent,guardian_name,athlete_name,birth_date,phone,email,team_name,category,gender,level,grp,position,status,value_cents,paid_at,email_sent_at,email_error,attendance,notes').order('created_at', { ascending: false })
    ]);
    if (d.error) throw d.error; if (r.error) throw r.error;
    PEN.days = d.data || []; PEN.rows = r.data || [];
  } catch (e) { PEN.error = e?.message || 'Não foi possível carregar a peneira.'; }
  finally { PEN.loading = false; if (S.page === 'peneira') render(); }
}

function renderPeneira() {
  if (!PEN.days && !PEN.loading && !PEN.error) setTimeout(() => penLoad(), 0);
  const paid = PEN.rows.filter(r => r.status === 'paga');
  const head = `<div class="page-head"><div><div class="eyebrow">Operação · seletiva</div><h1>Peneira 2027</h1>
      <p>Inscrições da página pública: o Pix de R$ 12 confirma a inscrição e o e-mail sai sozinho de apollovoleibol@gmail.com.</p></div>
    <div class="head-actions"><a class="btn" href="${esc(penPublicUrl())}" target="_blank" rel="noopener">${icon('external')} Página de inscrição</a>
      <button class="btn" data-pen="copy">${icon('copy')} Copiar link</button>
      <button class="btn" data-pen="export" ${paid.length ? '' : 'disabled'}>${icon('download')} Lista de inscritos</button></div></div>`;
  if (PEN.error) return `${head}<section class="panel">${emptyState('Peneira indisponível', esc(PEN.error), `<button class="btn sm" data-pen="reload">${icon('refresh')} Tentar de novo</button>`)}</section>`;
  if (!PEN.days) return `${head}<section class="panel"><div class="empty">${icon('refresh')}<h3>Carregando a peneira…</h3></div></section>`;
  return `${head}${penDaysPanel()}${penKpis()}${penList()}`;
}

function penDaysPanel() {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const card = d => {
    const n = PEN.rows.filter(r => r.grp === d.grp && r.status === 'paga').length;
    const open = d.is_open && today <= d.deadline && (!d.max_slots || n < d.max_slots);
    const why = !d.is_open ? 'Fechada pela administração' : today > d.deadline ? 'Prazo encerrado' : d.max_slots && n >= d.max_slots ? 'Vagas esgotadas' : 'Inscrições abertas';
    return `<section class="panel panel-pad"><div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start">
        <div><div class="eyebrow">${esc(d.label)}</div><h2 style="margin:2px 0">${penDate(d.event_date)} <span class="muted small" style="font-weight:500">${penWeek(d.event_date)}</span></h2>
        <span class="tag ${open ? 'st-ok' : 'st-bad'}">${d.grp === 'base' && !d.is_open ? 'Desligada: não aparece na página' : why}</span></div>
        ${penEdit() ? `<button class="btn sm" data-pen="day-edit" data-grp="${esc(d.grp)}">${icon('edit')} Editar</button>` : ''}</div>
      <dl class="uni-facts" style="margin-top:12px"><div><dt>Inscrições até</dt><dd>${penDate(d.deadline)}</dd></div><div><dt>Local</dt><dd>${esc(d.location_text || 'a confirmar')}</dd></div>
        <div><dt>Horário</dt><dd>${penTimes(d)}</dd></div><div><dt>Pagas</dt><dd>${n}${d.max_slots ? ` de ${d.max_slots} vagas` : ' (sem limite)'}</dd></div></dl></section>`;
  };
  return `<div class="grid g2 mb">${PEN.days.map(card).join('')}</div>`;
}

function penKpis() {
  const paid = PEN.rows.filter(r => r.status === 'paga'), pend = PEN.rows.filter(r => r.status === 'pendente');
  const failed = paid.filter(r => !r.email_sent_at);
  const kpi = (label, value, key, foot) => `<div class="kpi click ${PEN.status === key ? 'on' : ''}"><button class="kpi-activate" data-pen="status" data-v="${key}" aria-pressed="${PEN.status === key}"><span class="kpi-label">${label}</span><span class="kpi-value">${value}</span><span class="kpi-foot">${foot}</span></button></div>`;
  return `<div class="grid g4 mb">${kpi('Inscrições pagas', paid.length, 'paga', `${money(paid.reduce((t, r) => t + (r.value_cents || 0), 0))} recebidos`)}
    ${kpi('Aguardando Pix', pend.length, 'pendente', 'preencheram e ainda não pagaram')}
    ${kpi('E-mail não enviado', failed.length, 'email', failed.length ? 'reenvie pela lista' : 'todas confirmadas por e-mail')}
    ${kpi('Presentes', paid.filter(r => r.attendance === 'presente').length, 'presente', `${paid.filter(r => r.attendance === 'faltou').length} faltaram`)}</div>`;
}

function penFiltered() {
  return PEN.rows.filter(r => (PEN.grp === 'todos' || r.grp === PEN.grp) && (
    PEN.status === 'todas' ? true : PEN.status === 'email' ? r.status === 'paga' && !r.email_sent_at : PEN.status === 'presente' ? r.attendance === 'presente' : r.status === PEN.status));
}

function penList() {
  const list = penFiltered(), edit = penEdit();
  const chip = (k, v, label) => `<button class="chip ${PEN[k] === v ? 'on' : ''}" data-pen="${k}" data-v="${v}">${label}</button>`;
  const rows = list.map(r => {
    const [label, cls] = PEN_STATUS[r.status] || [r.status, ''];
    const mail = r.status !== 'paga' ? '<span class="muted">—</span>'
      : r.email_sent_at ? `<span class="tag st-ok">enviado</span><small class="ms-sub">${penWhen(r.email_sent_at)}</small>${edit ? `<button class="btn sm ghost" data-pen="resend" data-id="${esc(r.id)}">Reenviar</button>` : ''}`
        : `<span class="tag st-bad">não enviado</span>${r.email_error ? `<small class="ms-sub">${esc(r.email_error)}</small>` : ''}${edit ? `<button class="btn sm" data-pen="resend" data-id="${esc(r.id)}">${icon('send')} Enviar</button>` : ''}`;
    const att = r.status !== 'paga' ? '' : edit
      ? `<select class="input sm" data-pen-att="${esc(r.id)}" aria-label="Presença de ${esc(r.athlete_name)}"><option value="">—</option><option value="presente" ${r.attendance === 'presente' ? 'selected' : ''}>Presente</option><option value="faltou" ${r.attendance === 'faltou' ? 'selected' : ''}>Faltou</option></select>`
      : esc(r.attendance === 'presente' ? 'Presente' : r.attendance === 'faltou' ? 'Faltou' : '—');
    return `<tr><td><b>${penCode(r)}</b><small class="ms-sub">${penWhen(r.created_at)}</small></td>
      <td><b>${esc(r.athlete_name)}</b><small class="ms-sub">${penAge(r)} anos em 2027${r.position ? ` · ${esc(r.position)}` : ''}</small></td>
      <td>${esc(penCat(r))}<small class="ms-sub">${r.grp === 'adulto' ? 'Adulto' : 'Base'}</small></td>
      <td>${r.guardian_name ? `${esc(r.guardian_name)}<small class="ms-sub">responsável</small>` : '<span class="muted">o próprio atleta</span>'}<small class="ms-sub">${esc(penPhone(r.phone))} · ${esc(r.email)}</small></td>
      <td><span class="tag ${cls}">${label}</span>${r.paid_at ? `<small class="ms-sub">${penWhen(r.paid_at)}</small>` : ''}</td><td>${mail}</td><td>${att}</td></tr>`;
  }).join('');
  return `<section class="panel"><div class="panel-pad" style="display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between">
      <div class="chips">${chip('grp', 'todos', 'Os dois dias')}${PEN.days.map(d => chip('grp', d.grp, `${esc(d.label)} · ${penDate(d.event_date).slice(0, 5)}`)).join('')}</div>
      <div class="chips">${chip('status', 'paga', 'Pagas')}${chip('status', 'pendente', 'Aguardando Pix')}${chip('status', 'todas', 'Todas')}</div></div>
    ${list.length ? `<div class="table-wrap"><table><thead><tr><th>Nº</th><th>Atleta</th><th>Categoria</th><th>Contato</th><th>Situação</th><th>E-mail</th><th>Presença</th></tr></thead><tbody>${rows}</tbody></table></div>`
      : emptyState('Nenhuma inscrição aqui', PEN.rows.length ? 'Mude os filtros para ver as outras inscrições.' : 'Compartilhe o link da página de inscrição para começar.')}</section>`;
}

// Horário por naipe: mostra feminino e masculino; sem horário do naipe, vale o horário único
const penTimes = d => {
  const f = d.time_text_f || d.time_text, m = d.time_text_m || d.time_text;
  if (!f && !m) return 'a confirmar';
  return f === m ? esc(f) : `Feminino: ${esc(f || 'a confirmar')}<br>Masculino: ${esc(m || 'a confirmar')}`;
};
function penDayDialog(d) {
  openDialog(dHead('Peneira 2027', `${esc(d.label)}: data, prazo e local`, 'Local e horário aparecem na página de inscrição e no e-mail de confirmação de quem pagar depois da mudança.') + `<form id="penDForm" class="d-body" novalidate>
    <div class="row2"><div class="field"><label for="penDate">Data da peneira *</label><input class="input" id="penDate" type="date" value="${esc(d.event_date)}"></div>
      <div class="field"><label for="penDeadline">Inscrições até *</label><input class="input" id="penDeadline" type="date" value="${esc(d.deadline)}"><span class="hint">Último dia para pagar o Pix.</span></div></div>
    <div class="field"><label for="penLocation">Local</label><input class="input" id="penLocation" maxlength="240" value="${esc(d.location_text || '')}" placeholder="Ex.: Ginásio Apollo · Rua Canal Belém, 8027, Uberaba"></div>
    <div class="row2"><div class="field"><label for="penTimeF">Horário feminino</label><input class="input" id="penTimeF" maxlength="120" value="${esc(d.time_text_f || '')}" placeholder="Ex.: 11h30"></div>
      <div class="field"><label for="penTimeM">Horário masculino</label><input class="input" id="penTimeM" maxlength="120" value="${esc(d.time_text_m || '')}" placeholder="Ex.: 10h30"></div></div>
    <div class="row2"><div class="field"><label for="penTime">Horário único <span class="opt">(opcional)</span></label><input class="input" id="penTime" maxlength="120" value="${esc(d.time_text || '')}" placeholder="Vale para o naipe sem horário próprio"></div>
      <div class="field"><label for="penSlots">Vagas</label><input class="input" id="penSlots" type="number" min="1" inputmode="numeric" value="${esc(d.max_slots ?? '')}"><span class="hint">Vazio = sem limite.</span></div></div>
    <label class="check-row"><input type="checkbox" id="penOpen" ${d.is_open ? 'checked' : ''}> ${d.grp === 'base' ? 'Seletiva da base ligada (aparece na página de inscrição)' : 'Inscrições abertas para este dia'}</label>
    ${d.grp === 'base' ? '<span class="hint">Desligada: a base some da página por completo (cartão, pergunta, grade e textos). Ligue de novo a qualquer momento: o mesmo link passa a mostrar as duas seletivas.</span>' : ''}
    <div class="err" id="penDErr" role="alert"></div></form>
    <div class="d-foot"><span class="spacer"></span><button class="btn" data-act="close-dialog">Cancelar</button><button class="btn primary" data-pen="day-save" data-grp="${esc(d.grp)}" data-edit>${icon('check')} Salvar</button></div>`, 'drawer');
}
async function penDaySave(grp) {
  const v = id => $('#' + id)?.value.trim() || '';
  const date = v('penDate'), deadline = v('penDeadline'), slots = v('penSlots');
  const err = m => { $('#penDErr').textContent = m; };
  if (!date || !deadline) return err('Preencha a data da peneira e o prazo das inscrições.');
  if (deadline > date) return err('O prazo das inscrições não pode passar da data da peneira.');
  if (slots && !(Number(slots) >= 1)) return err('Vagas: um número a partir de 1, ou vazio para sem limite.');
  const { error } = await penDb().from('peneira_days').update({ event_date: date, deadline, location_text: v('penLocation') || null, time_text: v('penTime') || null, time_text_f: v('penTimeF') || null, time_text_m: v('penTimeM') || null,
    max_slots: slots ? Math.round(Number(slots)) : null, is_open: $('#penOpen').checked, updated_at: new Date().toISOString() }).eq('grp', grp);
  if (error) return err(error.message);
  closeDialog(); toast('Peneira atualizada.'); await penLoad();
}
async function penResend(id, btn) {
  btn.disabled = true;
  const { data, error } = await penDb().functions.invoke('peneira', { body: { action: 'resend', id } });
  if (error) { let m = 'Não foi possível enviar agora.'; try { const b = await error.context.json(); if (b?.error) m = b.error; } catch { /* padrão */ } btn.disabled = false; throw new Error(m); }
  toast(data?.email_sent_at ? 'E-mail de confirmação enviado.' : 'Envio pedido.'); await penLoad();
}
function penExport() {
  const list = PEN.rows.filter(r => r.status === 'paga' && (PEN.grp === 'todos' || r.grp === PEN.grp)).sort((a, b) => a.grp.localeCompare(b.grp) || penCat(a).localeCompare(penCat(b), 'pt-BR') || a.athlete_name.localeCompare(b.athlete_name));
  const day = g => PEN.days.find(d => d.grp === g);
  const rows = list.map(r => [penCode(r), penDate(day(r.grp)?.event_date), penCat(r), r.athlete_name, penDate(r.birth_date), penAge(r), r.position || '', r.guardian_name || '', penPhone(r.phone), r.email,
    penWhen(r.paid_at), r.attendance === 'presente' ? 'Presente' : r.attendance === 'faltou' ? 'Faltou' : '', r.notes || '']);
  download(`peneira-2027-inscritos${PEN.grp === 'todos' ? '' : '-' + PEN.grp}.csv`, csv([['Nº', 'Data da peneira', 'Categoria', 'Atleta', 'Nascimento', 'Idade em 2027', 'Posição', 'Responsável', 'WhatsApp', 'E-mail', 'Pago em', 'Presença', 'Observação'], ...rows]));
}

document.addEventListener('change', async e => {
  const s = e.target.closest?.('[data-pen-att]'); if (!s) return;
  if (!penEdit()) { toast('Somente visualização para o seu perfil.', true); return; }
  const id = s.dataset.penAtt, row = PEN.rows.find(r => r.id === id);
  const { error } = await penDb().rpc('peneira_set_attendance', { p_id: id, p_attendance: s.value || null, p_notes: row?.notes || null });
  if (error) { toast(error.message, true); s.value = row?.attendance || ''; return; }
  if (row) row.attendance = s.value || null;
  toast('Presença registrada.'); render();
});
document.addEventListener('click', async e => {
  const b = e.target.closest?.('[data-pen]'); if (!b || b.disabled || b.getAttribute('aria-disabled') === 'true') return;
  const act = b.dataset.pen;
  if (['day-edit', 'day-save', 'resend'].includes(act) && !penEdit()) { toast('Somente visualização para o seu perfil.', true); return; }
  e.preventDefault();
  try {
    if (act === 'reload') await penLoad();
    else if (act === 'grp' || act === 'status') { PEN[act] = b.dataset.v; render(); }
    else if (act === 'copy') { await navigator.clipboard.writeText(penPublicUrl()); toast('Link da página de inscrição copiado.'); }
    else if (act === 'export') penExport();
    else if (act === 'day-edit') penDayDialog(PEN.days.find(d => d.grp === b.dataset.grp));
    else if (act === 'day-save') await penDaySave(b.dataset.grp);
    else if (act === 'resend') await penResend(b.dataset.id, b);
  } catch (err) { toast(err?.message || 'Não foi possível concluir.', true); }
});
