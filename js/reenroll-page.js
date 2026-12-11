/* Huddle · Rematrículas 2027
   Lê public.reenroll_panel (migrações 049 e 051): status, itens pendentes e decisão de cada atleta ativo.
   Técnicos veem só as próprias equipes. A rematrícula concluída só fica confirmada quando a administração
   ou o financeiro valida o comprovante Pix (reenroll_staff_fee); o contrato aceito é remontado e conferido pelo hash. */
'use strict';

const REENROLL_URL = 'https://apollovoleibol.github.io/management_panel_v2/rematricula.html';
const RE = { rows: null, loading: false, error: '', loadedAt: 0, failedAt: 0, q: '', status: 'pendentes', team: '', missing: '', limit: LIST_STEP };
const RE_MISSING = { cadastro: 'Dados', endereco: 'Endereço', saude: 'Anamnese', equipe: 'Turma 2027', termos: 'Contrato', pagamento: 'Taxa (Pix)' };
const RE_STATUS = {
  pendente: ['Não iniciada', 'st-pendente'],
  em_andamento: ['Em andamento', 'st-warn'],
  concluida: ['Concluída', 'st-ok'],
  declinada: ['Não vai continuar', 'st-bad'],
};
// Concluída = formulário enviado. "Confirmada" = taxa paga por Pix no Asaas E pendências de 2026 liberadas pela administração ou pelo financeiro.
const RE_FEE = {
  pendente: ['Sem comprovante', 'st-pendente'],
  enviado: ['Aguardando validação do Pix', 'st-warn'],
  aprovado: ['Confirmada', 'st-ok'],
  recusado: ['Comprovante recusado', 'st-bad'],
};
const reMiss = m => RE_MISSING[m] || m;
const reRole = () => S.previewRole ? null : APOLLO_AUTH.access?.role;
const reCanFee = () => ['admin', 'finance'].includes(reRole());
const reCanContract = () => ['admin', 'finance', 'coordination', 'attendance'].includes(reRole());
const reState = r => r.status === 'concluida'
  ? (r.confirmed_at ? ['Confirmada', 'st-ok'] : r.fee_status === 'aprovado' ? ['Taxa paga · pendência de 2026', 'st-warn'] : r.fee_status === 'pendente' ? ['Falta pagar a taxa', 'st-pendente'] : (RE_FEE[r.fee_status] || RE_FEE.enviado))
  : (RE_STATUS[r.status] || RE_STATUS.pendente);
const reStatusIs = (r, s) => s === 'todos' || (s === 'pendentes' ? reIsPending(r)
  : s === 'validar' ? r.status === 'concluida' && r.fee_status === 'aprovado' && !r.confirmed_at
  : s === 'confirmada' ? r.status === 'concluida' && !!r.confirmed_at
  : s === 'pix_recusado' ? r.status === 'concluida' && r.fee_status === 'pendente'
  : s === 'sem_whats' ? reIsPending(r) && !rePhone(r)
  : r.status === s);
const RE_FIELD_LABEL = { full_name: 'nome', cpf: 'CPF', rg: 'RG', birth_date: 'nascimento', email: 'e-mail', phone: 'WhatsApp', emergency_contact: 'emergência', parent_name: 'nome do responsável', parent_cpf: 'CPF do responsável', parent_rg: 'RG do responsável', parent_phone: 'WhatsApp do responsável', parent_email: 'e-mail do responsável' };

async function reenrollLoad(force = false) {
  if (RE.loading || (!force && RE.rows && Date.now() - RE.loadedAt < 60000)) return;
  // Depois de uma falha (sessão caída, sem permissão), espera 1 minuto: a caixa de avisos pedia de novo a cada render, sem pausa
  if (!force && RE.error && Date.now() - RE.failedAt < 60000) return;
  RE.loading = true; RE.error = '';
  try {
    const { data, error } = await financeDbClient().rpc('reenroll_panel', { p_season: 2027 });
    if (error) throw error;
    RE.rows = data || []; RE.loadedAt = Date.now();
    // Taxa paga no Asaas e pendências de 2026 (migração 069): só administração e financeiro
    if (reCanFee()) {
      const conf = await financeDbClient().rpc('reenroll_confirmation_panel', { p_season: 2027 });
      RE.confOk = !conf.error;
      if (!conf.error) {
        const byId = new Map((conf.data || []).map(c => [c.athlete_id, c]));
        RE.rows.forEach(r => { const c = byId.get(r.id); if (c) Object.assign(r, { confirmed_at: c.confirmed_at, debt_status: c.debt_status, debt_note: c.debt_note, debt_by: c.debt_reviewed_by, debt_at: c.debt_reviewed_at, fee_paid_at: c.fee_paid_at, asaas_payment_id: c.asaas_payment_id }); });
      }
    }
    // Lembretes já enviados (migração 077). Sem a migração, a página segue como antes, sem o registro.
    try {
      const rem = await financeDbClient().rpc('reenroll_reminder_panel', { p_season: 2027 });
      RE.remindOk = !rem.error;
      if (!rem.error) {
        const byId = new Map((rem.data || []).map(x => [x.athlete_id, x]));
        RE.rows.forEach(r => { const x = byId.get(r.id); Object.assign(r, { rem_at: x?.last_at || null, rem_by: x?.last_by || '', rem_n: x?.count || 0 }); });
      }
    } catch { RE.remindOk = false; }
  } catch (e) {
    RE.failedAt = Date.now();
    RE.error = /reenroll_panel|function/i.test(e.message || '') ? 'A rematrícula ainda não foi ativada no banco de dados.' : (e.message || 'Não foi possível carregar as rematrículas.');
  } finally {
    RE.loading = false;
    if (S.page === 'rematricula') render();
    if (typeof inboxSchedule === 'function') inboxSchedule();
  }
}

const reTeamName = id => (typeof teamOf === 'function' && teamOf(id)?.name) || '—';
const reIsPending = r => r.status === 'pendente' || r.status === 'em_andamento';

/* Fila de lembretes: uma linha por contato (irmãos com o mesmo WhatsApp recebem uma mensagem só).
   Sai da fila quem foi lembrado nos últimos 3 dias e quem mexeu no formulário nos últimos 2 dias. */
const RE_REMIND_DAYS = 3, RE_STALL_DAYS = 2;
const rePhone = r => { const d = digits(r.contact_phone || ''); return d.length >= 11 ? d.slice(-11) : ''; };
const reDays = ts => ts ? (Date.now() - new Date(ts)) / 864e5 : Infinity;
const reByName = (a, b) => displayName(a.name).localeCompare(displayName(b.name), 'pt-BR');
const reFamily = r => { const p = rePhone(r); return p ? (RE.rows || []).filter(x => reIsPending(x) && rePhone(x) === p).sort(reByName) : [r]; };
const reDue = r => reIsPending(r) && !!rePhone(r) && !(r.status === 'em_andamento' && reDays(r.updated_at) < RE_STALL_DAYS);
const reRecent = fam => fam.some(x => reDays(x.rem_at) < RE_REMIND_DAYS);
function reQueue() {
  const seen = new Set(), out = [];
  (RE.rows || []).filter(reDue).forEach(r => {
    const p = rePhone(r); if (seen.has(p)) return; seen.add(p);
    const fam = reFamily(r);
    if (reRecent(fam)) return;
    // Quem começou vem antes (está mais perto de concluir), do parado há mais tempo para o mais recente
    const lead = fam.filter(reDue).sort((a, b) => (a.status === 'em_andamento' ? 0 : 1) - (b.status === 'em_andamento' ? 0 : 1) || reByName(a, b))[0];
    out.push(lead);
  });
  const going = x => x.status === 'em_andamento';
  return out.sort((a, b) => (going(a) ? 0 : 1) - (going(b) ? 0 : 1)
    || (going(a) ? new Date(a.updated_at || 0) - new Date(b.updated_at || 0) : 0) || reByName(a, b));
}
const reToday = ts => ts && new Date(ts).toDateString() === new Date().toDateString();
const reIdle = ts => { const n = Math.floor(reDays(ts)); return n < 1 ? 'mexeu hoje' : `parada há ${n} dia${n > 1 ? 's' : ''}`; };

function reFiltered() {
  const q = RE.q.toLowerCase().trim(), qd = digits(q);
  return (RE.status === 'lembrar' ? reQueue() : (RE.rows || [])).filter(r =>
    (!RE.team || r.team_id === RE.team || r.team_2027_id === RE.team)
    && (RE.status === 'lembrar' || reStatusIs(r, RE.status))
    && (!RE.missing || (r.status === 'em_andamento' && r.missing.includes(RE.missing)))
    && (!q || displayName(r.name).toLowerCase().includes(q) || String(r.contact_name || '').toLowerCase().includes(q) || (qd.length >= 4 && digits(r.contact_phone).includes(qd))));
}

function renderReenroll() {
  if (!RE.rows && !RE.loading && !RE.error) setTimeout(() => reenrollLoad(), 0);
  const head = `<div class="page-head"><div><div class="eyebrow">Operação · temporada 2027</div><h1>Rematrículas 2027</h1>
      <p>Quem já renovou, quem está no meio do caminho, o que falta para cada um e quem não vai continuar.</p></div>
    <div class="head-actions"><button class="btn" data-act="re-copy">${icon('copy')} Copiar link do formulário</button>
      <button class="btn" data-act="re-export" ${RE.rows?.length ? '' : 'disabled'}>${icon('download')} Exportar</button></div></div>`;
  if (RE.error) return `${head}<section class="panel">${emptyState('Rematrículas indisponíveis', esc(RE.error), `<button class="btn sm" data-act="re-reload">${icon('refresh')} Tentar de novo</button>`)}</section>`;
  if (!RE.rows) return `${head}<section class="panel"><div class="empty">${icon('refresh')}<h3>Carregando rematrículas…</h3></div></section>`;

  const rows = RE.rows;
  const count = s => rows.filter(r => r.status === s).length;
  const total = rows.length, done = count('concluida'), declined = count('declinada'), going = count('em_andamento'), notStarted = count('pendente');
  const pct = total ? Math.round(((done + declined) / total) * 100) : 0;
  const delReq = rows.filter(r => r.delete_requested).length;
  const toValidate = rows.filter(r => reStatusIs(r, 'validar')).length, confirmed = rows.filter(r => reStatusIs(r, 'confirmada')).length;
  const kpi = (label, value, ic, key, foot) => `<div class="kpi click ${RE.status === key ? 'on' : ''}"><button class="kpi-activate" data-act="re-kpi" data-v="${key}" aria-pressed="${RE.status === key}">${kpiIcon(ic)}<span class="kpi-label">${label}</span><span class="kpi-value">${value}</span><span class="kpi-foot">${foot}</span></button></div>`;
  const teams = [...new Set(rows.map(r => r.team_id))].map(id => {
    const list = rows.filter(r => r.team_id === id);
    return { id, name: reTeamName(id), total: list.length, done: list.filter(r => r.status === 'concluida').length, declined: list.filter(r => r.status === 'declinada').length };
  }).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  // Só quem começou: quem não abriu o formulário falta tudo e distorceria a leitura
  const missCounts = Object.keys(RE_MISSING).map(k => [k, rows.filter(r => r.status === 'em_andamento' && r.missing.includes(k)).length]);

  return `${head}
  <div class="grid g4 mb">
    ${kpi('Concluídas', done, 'check', 'concluida', `${confirmed} ${confirmed === 1 ? 'confirmada' : 'confirmadas'} · ${toValidate} ${toValidate === 1 ? 'aguarda' : 'aguardam'} conferência das pendências de 2026`)}
    ${kpi('Em andamento', going, 'clock', 'em_andamento', 'começaram e ainda falta algo')}
    ${kpi('Não iniciadas', notStarted, 'users', 'pendente', 'ainda não abriram o formulário')}
    ${kpi('Não vão continuar', declined, 'x', 'declinada', delReq ? `${delReq} ${delReq === 1 ? 'pediu' : 'pediram'} exclusão dos dados` : 'decisão registrada')}
  </div>
  <section class="panel mb re-progress">
    <div class="re-progress-head"><div><b>${done + declined} de ${total}</b> atletas já responderam <span class="muted">(${pct}%)</span></div>
      <div class="re-legend"><span><i class="re-ok"></i>Concluída</span><span><i class="re-go"></i>Em andamento</span><span><i class="re-no"></i>Não vai continuar</span><span><i></i>Não iniciada</span></div></div>
    <div class="re-bar" role="img" aria-label="${done} concluídas, ${going} em andamento, ${declined} não vão continuar, ${notStarted} não iniciadas">
      <i class="re-ok" style="width:${total ? done / total * 100 : 0}%"></i><i class="re-go" style="width:${total ? going / total * 100 : 0}%"></i><i class="re-no" style="width:${total ? declined / total * 100 : 0}%"></i></div>
    ${teams.length > 1 ? `<details class="re-teams" ${RE.team ? '' : ''}><summary>Progresso por equipe</summary><div class="re-team-grid">${teams.map(t => `<button class="re-team ${RE.team === t.id ? 'on' : ''}" data-act="re-team" data-id="${t.id}" aria-pressed="${RE.team === t.id}">
      <span class="re-team-name">${esc(t.name)}</span><span class="re-team-num">${t.done + t.declined}/${t.total}</span>
      <span class="re-bar sm"><i class="re-ok" style="width:${t.done / t.total * 100}%"></i><i class="re-no" style="width:${t.declined / t.total * 100}%"></i></span></button>`).join('')}</div></details>` : ''}
    ${missCounts.some(([, n]) => n) ? `<div class="re-missing"><span class="muted small">Começaram e ainda falta:</span>${missCounts.filter(([, n]) => n).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<button class="re-chip ${RE.missing === k ? 'on' : ''}" data-act="re-missing" data-v="${k}" aria-pressed="${RE.missing === k}">${RE_MISSING[k]} <b>${n}</b></button>`).join('')}</div>` : ''}
  </section>
  ${reRemindBanner(rows)}
  ${toValidate && reCanFee() && RE.status !== 'validar' ? `<div class="banner mb">${icon('alert')}<span><b>${toValidate} ${toValidate === 1 ? 'rematrícula com taxa paga aguarda' : 'rematrículas com taxa paga aguardam'} a conferência das pendências de 2026.</b> Só é confirmada quem não tem débito em aberto.</span><button class="btn sm" data-act="re-kpi" data-v="validar">Conferir agora</button></div>` : ''}
  <section class="panel">
    <div class="toolbar">
      <div class="search">${icon('search')}<input class="input" id="reQ" type="search" placeholder="Buscar atleta, responsável ou WhatsApp..." value="${esc(RE.q)}" aria-label="Buscar atleta"></div>
      <select class="select" id="reStatus" aria-label="Filtrar situação">${[['pendentes', 'Pendentes (todas)'], ['lembrar', 'A lembrar (um por contato)'], ['sem_whats', 'Pendentes sem WhatsApp'], ['pendente', 'Não iniciadas'], ['em_andamento', 'Em andamento'],['concluida', 'Concluídas (todas)'], ['validar', 'Taxa paga · conferir pendência de 2026'], ['confirmada', 'Confirmadas'], ['pix_recusado', 'Falta pagar a taxa'], ['declinada', 'Não vão continuar'], ['todos', 'Todas as situações']].map(([v, l]) => `<option value="${v}" ${RE.status === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <select class="select" id="reTeam" aria-label="Filtrar equipe"><option value="">Todas as equipes</option>${teams.map(t => `<option value="${t.id}" ${RE.team === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
      <button class="btn sm" data-act="re-reload" title="Atualizar" aria-label="Atualizar lista">${icon('refresh')}</button>
    </div>
    <div id="reTable">${reTable()}</div>
  </section>`;
}

// Fila do dia: quantos contatos faltam lembrar, quantos foram lembrados hoje e quantos não têm WhatsApp
function reRemindBanner(rows) {
  const pending = rows.filter(reIsPending);
  if (!pending.length) return '';
  const queue = reQueue().length;
  const today = new Set(pending.filter(r => reToday(r.rem_at)).map(r => rePhone(r) || r.id)).size;
  const noWa = pending.filter(r => !rePhone(r)).length;
  const on = RE.status === 'lembrar';
  return `<div class="banner note mb re-remind">${icon('whatsapp')}<span><b>${queue} ${queue === 1 ? 'contato para lembrar' : 'contatos para lembrar'}</b>${RE.remindOk ? ` · ${today} ${today === 1 ? 'lembrada' : 'lembradas'} hoje` : ''}${noWa ? ` · <button class="linkish" data-act="re-kpi" data-v="sem_whats">${noWa} sem WhatsApp</button>` : ''}
    <br><span class="hint">Irmãos com o mesmo WhatsApp recebem uma mensagem só. Quem foi lembrado sai da fila por ${RE_REMIND_DAYS} dias, e quem mexeu no formulário há menos de ${RE_STALL_DAYS} dias também espera. Prefira lotes de até 30 por dia: muitas mensagens iguais de uma vez podem bloquear o número.</span></span>
    <button class="btn sm ${on ? '' : 'primary'}" data-act="re-kpi" data-v="lembrar" aria-pressed="${on}">${on ? 'Ver todas' : 'Abrir fila'}</button></div>`;
}
const reRemHint = r => r.rem_at ? `<div class="hint re-rem">${icon('whatsapp')} Lembrete em ${new Date(r.rem_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} por ${esc(displayName(r.rem_by || 'Equipe'))}${r.rem_n > 1 ? ` · ${r.rem_n} lembretes` : ''}</div>` : '';

function reTable() {
  const list = RE.status === 'lembrar' ? reFiltered() : reFiltered().sort(reByName);
  const filters = [RE.missing && `falta ${RE_MISSING[RE.missing].toLowerCase()}`, RE.team && reTeamName(RE.team)].filter(Boolean);
  const banner = filters.length ? `<div class="filter-banner">${icon('alert')}<span>Mostrando: <b>${esc(filters.join(' · '))}</b> (${list.length})</span><button class="btn sm" data-act="re-clear">Limpar filtros</button></div>` : '';
  if (!list.length) return banner + emptyState(RE.status === 'lembrar' ? 'Ninguém para lembrar agora' : 'Nenhum atleta aqui', RE.status === 'lembrar' && !filters.length ? 'Todos os contatos pendentes foram lembrados nos últimos dias ou estão preenchendo agora.' : RE.status === 'pendentes' && !filters.length ? 'Todos já responderam. 🎉' : 'Tente outra busca ou filtro.');
  const page = list.slice(0, RE.limit);
  return `${banner}<div class="table-wrap"><table class="cards"><thead><tr><th>Atleta / Responsável</th><th>Equipe atual → 2027</th><th>Situação</th><th><span class="sr">Ações</span></th></tr></thead><tbody>${page.map(r => {
    const name = displayName(r.name), [label, cls] = reState(r);
    const moved = r.team_2027_id && r.team_2027_id !== r.team_id;
    const detail = r.status === 'concluida' ? `Enviada em ${fmtTs(r.completed_at)}${r.fee_status === 'recusado' && r.fee_note ? ` · ${esc(r.fee_note)}` : r.fee_status === 'aprovado' && r.fee_reviewed_at ? ` · Pix validado em ${fmtTs(r.fee_reviewed_at)}` : ''}`
      : r.status === 'declinada' ? esc(r.decline_reason || 'Sem motivo informado')
      : r.status === 'em_andamento' ? `Falta: ${r.missing.map(m => reMiss(m).toLowerCase()).join(', ')}${r.updated_at ? ` · ${reIdle(r.updated_at)}` : ''}` : 'Ainda não abriu o formulário';
    const sibs = RE.status === 'lembrar' ? reFamily(r).filter(x => x.id !== r.id) : [];
    return `<tr class="rowlink" data-act="re-open" data-id="${r.id}" tabindex="0">
      <td class="c-main"><div class="person"><span class="avatar ${r.minor ? 'kid' : ''}">${r.minor ? icon('child') : initials(name)}</span><div><strong>${esc(name)}</strong><small>${r.minor ? `Resp.: ${esc(displayName(r.contact_name))}` : esc(r.contact_phone || 'Sem WhatsApp')}</small>${sibs.length ? `<small class="re-sibs">+ ${sibs.map(x => esc(displayName(x.name))).join(', ')} (mesma mensagem)</small>` : ''}</div></div></td>
      <td class="c-sub" data-label="Equipe"><strong style="font-size:13px">${esc(reTeamName(r.team_id))}</strong>${r.offer_label || r.team_2027_id ? `<div class="hint">${moved || (r.offer_label && !r.team_2027_id) ? `→ <b style="color:var(--info)">${esc(reOffer(r) || reTeamName(r.team_2027_id))}</b> <span class="tag st-info nodot">troca</span>` : `→ ${r.offer_label ? esc(reOffer(r)) : 'mesma equipe'}`}</div>` : ''}</td>
      <td class="c-status"><span class="tag ${cls}">${label}</span>${r.delete_requested ? ' <span class="tag st-bad nodot" title="Pediu exclusão dos dados">LGPD</span>' : ''}<div class="hint" style="white-space:normal;max-width:260px;margin-top:4px">${detail}</div>${reIsPending(r) ? reRemHint(r) : ''}</td>
      <td class="c-act"><div class="cell-actions">${reIsPending(r) && r.contact_phone ? `<a class="btn sq wa-ghost" data-stop data-act="re-wa" data-id="${r.id}" href="#" title="Enviar lembrete por WhatsApp" aria-label="Enviar lembrete por WhatsApp para ${esc(displayName(r.contact_name))}">${icon('whatsapp')}</a>` : ''}${r.fee_path ? `<button class="btn sq" data-stop data-act="re-fee-file" data-id="${r.id}" title="Abrir comprovante Pix" aria-label="Abrir comprovante Pix de ${esc(name)}">${icon('file')}</button>` : ''}${r.fee_path && r.fee_status === 'enviado' && reCanFee() ? `<button class="btn sq" data-stop data-act="re-fee-ok" data-id="${r.id}" title="Validar comprovante" aria-label="Validar comprovante de ${esc(name)}">${icon('check')}</button>` : ''}</div></td></tr>`;
  }).join('')}</tbody></table></div>${listMore('re-more', page.length, list.length)}<div class="panel-foot"><span>${list.length} de ${RE.rows.length} atletas ativos</span><span>Clique em um atleta para ver o detalhe.</span></div>`;
}
const fmtTs = ts => ts ? new Date(ts).toLocaleDateString('pt-BR') : '—';

/* Texto do lembrete. Uma mensagem por contato; o que falta vem em linguagem simples.
   A entrada no formulário é por atleta (contato + data de nascimento de cada um), então irmãos entram uma vez para cada. */
const RE_MISS_FAMILY = { cadastro: 'confirmar os dados', endereco: 'informar o endereço', saude: 'preencher a ficha de saúde', equipe: 'escolher a turma', termos: 'aceitar o contrato', pagamento: 'pagar a taxa' };
const reJoin = l => l.length < 2 ? (l[0] || '') : `${l.slice(0, -1).join(', ')} e ${l.at(-1)}`;
const reFirst = n => displayName(n || '').split(' ')[0];
function reMessage(fam) {
  const lead = fam[0];
  const contact = displayName(lead.contact_name || '');
  // Menor sem responsável no cadastro: o painel devolve "Responsável" e o número pode ser do próprio atleta
  const generic = !contact || /^respons[aá]vel$/i.test(contact) || (lead.minor && fam.every(x => displayName(x.name) === contact));
  const hello = generic ? 'Olá!' : `Olá, ${reFirst(contact)}!`;
  const self = fam.length === 1 && !lead.minor && !generic;
  const missing = x => x.status === 'em_andamento' && x.missing.length ? reJoin(x.missing.map(m => RE_MISS_FAMILY[m] || reMiss(m).toLowerCase())) : '';
  let body;
  if (fam.length > 1) {
    const lines = fam.map(x => `• ${reFirst(x.name)}: ${missing(x) ? `falta ${missing(x)}` : 'ainda não começou'}`).join('\n');
    body = `A rematrícula 2027 de ${reJoin(fam.map(x => reFirst(x.name)))} na Apollo Voleibol já está aberta 🏐\n\n${lines}\n\nÉ tudo pelo celular. Faça uma rematrícula para cada atleta: entre com o seu CPF ou este WhatsApp e a data de nascimento de cada um. O que já foi preenchido fica salvo.`;
  } else if (missing(lead)) {
    body = `${self ? 'A sua rematrícula 2027' : `A rematrícula 2027 de ${reFirst(lead.name)}`} na Apollo Voleibol está quase pronta 🏐 Falta ${missing(lead)}. O que já foi preenchido ficou salvo.\n\nPara concluir, entre com ${self ? 'o seu CPF ou este WhatsApp e a sua data de nascimento' : `o seu CPF ou este WhatsApp e a data de nascimento de ${reFirst(lead.name)}`}.`;
  } else {
    body = `${self ? 'A sua rematrícula 2027' : `A rematrícula 2027 de ${reFirst(lead.name)}`} na Apollo Voleibol já está aberta 🏐 É tudo pelo celular e leva cerca de 10 minutos: dados, turma e contrato.\n\nPara entrar, use ${self ? 'o seu CPF ou este WhatsApp e a sua data de nascimento' : `o seu CPF ou este WhatsApp e a data de nascimento de ${reFirst(lead.name)}`}.`;
  }
  return `${hello} ${body}\n\n${REENROLL_URL}\n\nQualquer dúvida, é só responder esta mensagem.`;
}

// Registra o lembrete antes de abrir o WhatsApp (a janela é aberta já no clique, para o navegador não bloquear)
async function reWhatsApp(r, force = false) {
  const tel = rePhone(r);
  if (!tel) return toast('Este atleta não tem WhatsApp válido no cadastro.', true);
  const fam = reFamily(r);
  const win = window.open('', '_blank');
  try {
    if (RE.remindOk) {
      await liveRequireSession();
      const { data, error } = await financeDbClient().rpc('reenroll_remind', { p_season: 2027, p_athletes: fam.map(x => x.id), p_force: force });
      if (error) throw error;
      if (data && data.ok === false) {
        if (win) win.close();
        const when = new Date(data.recent_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        const again = await confirmBox({ title: 'Contato lembrado há pouco', text: `${esc(reJoin(fam.map(x => displayName(x.name))))} ${fam.length > 1 ? 'foram lembrados' : 'foi lembrado(a)'} em <b>${when}</b> por <b>${esc(displayName(data.recent_by || 'Equipe'))}</b>. Mandar de novo?`, ok: 'Mandar mesmo assim' });
        if (again) return reWhatsApp(r, true);
        await reenrollLoad(true);
        return;
      }
    }
    const url = `https://wa.me/55${tel}?text=${encodeURIComponent(reMessage(fam))}`;
    if (win) win.location = url; else window.location.href = url;
    const now = new Date().toISOString(), by = (typeof me === 'function' && me()?.name) || 'Você';
    if (RE.remindOk) fam.forEach(x => Object.assign(x, { rem_at: now, rem_by: by, rem_n: (x.rem_n || 0) + 1 }));
    else toast('WhatsApp aberto. O registro de lembretes ainda não está ativo no banco.');
    closeDialog();
    render();
  } catch (e) {
    if (win) win.close();
    toast(e.message || 'Não foi possível registrar o lembrete.', true);
  }
}

async function reOpenFile(path, what = 'o arquivo') {
  const win = window.open('', '_blank');
  try {
    const { data, error } = await financeDbClient().storage.from('rematricula').createSignedUrl(path, 300);
    if (error) throw error;
    if (win) win.location = data.signedUrl; else window.location.href = data.signedUrl;
  } catch (e) {
    if (win) win.close();
    toast(`Não foi possível abrir ${what}. Confira sua permissão.`, true);
  }
}

// Contrato aceito: remonta o texto com os dados congelados e confere o código de integridade
async function reOpenContract(r) {
  const win = window.open('', '_blank');
  if (!win) return toast('Permita a abertura de nova janela para ver o contrato.', true);
  win.document.write('<p style="font:14px system-ui;padding:24px">Carregando contrato…</p>');
  try {
    if (typeof contratoHtml !== 'function') throw new Error('Recarregue a página para ver o contrato.');
    const { data: c, error } = await financeDbClient().rpc('reenroll_staff_contract', { p_athlete: r.id });
    if (error) throw error;
    const base = contratoHtml(c.data);
    const ok = c.version === CONTRATO_VERSION && (await contratoHash(base)) === c.hash;
    const html = contratoHtml({ ...c.data, assinatura: { name: displayName(c.name || c.data?.contratante?.name || ''), at: c.accepted_at ? new Date(c.accepted_at).toLocaleString('pt-BR') : '—', ip: c.ip, hash: c.hash } });
    const check = ok
      ? `<div class="ct-check ok">✓ Texto conferido: o código de integridade bate com o contrato aceito (${esc(c.version)}).</div>`
      : `<div class="ct-check bad">⚠ Não foi possível conferir o texto: ${c.version !== CONTRATO_VERSION ? `o contrato aceito é a versão ${esc(c.version || '—')} e esta página exibe a ${CONTRATO_VERSION}` : 'o código de integridade não bate com o texto atual'}. Os dados do aceite continuam registrados.</div>`;
    win.document.open();
    win.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Contrato 2027 – ${esc(displayName(r.name))}</title>
      <link rel="stylesheet" href="${new URL('rematricula.css?v=3', location.href)}">
      <style>.ct-check{max-width:820px;margin:16px auto;padding:10px 14px;border-radius:10px;font:14px Inter,system-ui,sans-serif}.ct-check.ok{background:#e7f6ec;color:#17603a}.ct-check.bad{background:#fdecec;color:#8a1f1f}@media print{.ct-check{display:none}}</style>
      </head><body class="ct-print">${check}${html}</body></html>`);
    win.document.close();
  } catch (e) {
    win.close();
    toast(e.message || 'Não foi possível abrir o contrato.', true);
  }
}

async function reDebtSet(r, action) {
  if (!reCanFee()) return toast('Somente a administração e o financeiro controlam as pendências de 2026.', true);
  let note = null;
  if (action === 'block') {
    const d = $('#dlg2');
    note = await new Promise(res => {
      d.innerHTML = `<div class="d-head"><div><h2 id="dlg2Title">Registrar pendência de 2026</h2></div></div><div class="d-body">
        <p class="muted small" style="margin-top:0">A rematrícula só é confirmada depois da quitação. O texto aparece para o atleta ou o responsável na tela final do formulário.</p>
        <div class="field"><label for="reDebtNote">O que está em aberto</label><textarea class="input" id="reDebtNote" rows="3" placeholder="Ex.: mensalidades de outubro e novembro" maxlength="300"></textarea></div><div class="err" id="reDebtErr" role="alert"></div></div>
        <div class="d-foot"><button class="btn" data-r="no">Cancelar</button><button class="btn danger" data-r="yes">Registrar pendência</button></div>`;
      d.onclick = e => { const b = e.target.closest('[data-r]'); if (!b) return; const v = b.dataset.r === 'yes' ? $('#reDebtNote').value.trim() : null; if (b.dataset.r === 'yes' && !v) { $('#reDebtErr').textContent = 'Descreva a pendência.'; return; } d.close(); res(v); };
      d.oncancel = () => res(null);
      d.showModal();
    });
    if (!note) return;
  } else if (action === 'clear' && !(await confirmBox({ title: 'Liberar a pendência de 2026?', text: `Confirme que <b>${esc(displayName(r.name))}</b> não tem nenhum débito de 2026 em aberto. ${r.fee_status === 'aprovado' ? 'A rematrícula passa a constar como <b>confirmada</b>.' : 'A rematrícula será confirmada quando a taxa for paga.'}`, ok: 'Sem pendências' }))) return;
  try {
    await liveRequireSession();
    const { error } = await financeDbClient().rpc('reenroll_staff_debt', { p_athlete: r.id, p_action: action, p_note: note });
    if (error) throw error;
    closeDialog();
    toast(action === 'clear' ? 'Pendência liberada.' : 'Pendência registrada. A confirmação fica retida até a quitação.');
    await reenrollLoad(true);
  } catch (e) { toast(e.message || 'Não foi possível salvar.', true); }
}

function reDetail(r) {
  const name = displayName(r.name), [label, cls] = reState(r);
  const steps = Object.keys(RE_MISSING);
  const stepAt = k => r.steps?.[k];
  const edit = canEdit('rematricula');
  const paid = r.fee_status === 'aprovado', legacy = r.fee_path && !String(r.fee_path).startsWith('asaas:');
  const feeBox = `<div class="banner ${paid && r.confirmed_at ? 'note' : ''}" style="margin:0 0 12px">${icon(r.confirmed_at ? 'check' : 'clock')}<div>
      <b>Taxa de rematrícula (Pix R$ 40,00):</b> <span class="tag ${paid ? 'st-ok' : 'st-pendente'}">${paid ? 'Paga' : 'Falta pagar'}</span>
      ${paid && r.fee_paid_at ? `<br><span class="hint">Pix do Asaas confirmado em ${fmtTs(r.fee_paid_at)}${r.asaas_payment_id ? ` · ${esc(r.asaas_payment_id)}` : ''}</span>` : ''}
      ${paid && legacy ? `<br><span class="hint">Comprovante enviado antes da mudança para o Asaas${r.fee_reviewed_by ? `; validado por ${esc(r.fee_reviewed_by)}` : ''}.</span>` : ''}
      <br><b>Pendências de 2026:</b> <span class="tag ${r.debt_status === 'liberado' ? 'st-ok' : 'st-warn'}">${r.debt_status === 'liberado' ? 'Liberada' : 'A conferir'}</span>
      ${r.debt_at ? `<br><span class="hint">${r.debt_status === 'liberado' ? 'Liberada' : 'Registrada'} em ${fmtTs(r.debt_at)} por ${esc(r.debt_by || '—')}</span>` : ''}
      ${r.debt_note ? `<br><b>${r.debt_status === 'liberado' ? 'Observação' : 'Em aberto'}:</b> ${esc(r.debt_note)}` : ''}
      <br><b>Situação:</b> ${r.confirmed_at ? `confirmada em ${fmtTs(r.confirmed_at)}` : 'ainda não confirmada (precisa de taxa paga e pendências liberadas)'}</div></div>`;
  openDialog(dHead('Rematrícula 2027', esc(name), `${esc(reTeamName(r.team_id))}${r.minor ? ` · responsável: ${esc(displayName(r.contact_name))}` : ''}`) + `<div class="d-body">
    <div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 14px"><span class="tag ${cls}">${label}</span>${r.updated_at ? `<span class="hint">atualizada em ${fmtTs(r.updated_at)}</span>` : ''}</div>
    ${reIsPending(r) ? reRemHint(r) : ''}
    ${r.status === 'declinada' ? `<div class="banner">${icon('info')}<div><b>Motivo:</b> ${esc(r.decline_reason || '—')}${r.decline_note ? `<br><b>Mensagem:</b> ${esc(r.decline_note)}` : ''}<br><span class="hint">Registrado em ${fmtTs(r.declined_at)} por ${r.declined_by === 'familia' ? 'atleta ou responsável' : esc(r.declined_by || '—')}.</span>${r.delete_requested ? `<br><b style="color:var(--brand-ink)">Pediu a exclusão dos dados pessoais (LGPD).</b> Avalie o que precisa ser mantido por obrigação legal antes de excluir.` : ''}</div></div>` : ''}
    <ul class="re-steps">${steps.map(k => `<li class="${stepAt(k) ? 'ok' : ''}">${icon(stepAt(k) ? 'check' : 'clock')}<span>${RE_MISSING[k]}</span><span class="hint">${stepAt(k) ? fmtTs(stepAt(k)) : 'pendente'}</span></li>`).join('')}</ul>
    ${r.status === 'concluida' ? feeBox : ''}
    ${r.offer_label || r.team_2027_id ? `<p class="small"><b>Turma 2027:</b> ${esc(reOffer(r) || reTeamName(r.team_2027_id))}${r.team_2027_id && r.team_2027_id !== r.team_id || (r.offer_label && !r.team_2027_id) ? ' <span class="tag st-info nodot">troca de equipe</span>' : ''}</p>` : ''}
    ${r.contract_version ? `<p class="small"><b>Contrato:</b> aceito em ${fmtTs(r.contract_at)} (${esc(r.contract_version)}) · <b>Uso de imagem:</b> ${r.image_consent === true ? 'autorizado' : r.image_consent === false ? '<span style="color:var(--brand-ink)">não autorizado</span>' : '—'}</p>` : ''}
    ${r.team_note ? `<p class="small"><b>Observação enviada no formulário:</b> ${esc(r.team_note)}</p>` : ''}
    ${r.changed_fields?.length ? `<p class="small"><b>Dados alterados na revisão:</b> ${r.changed_fields.map(f => RE_FIELD_LABEL[f] || f).join(', ')}</p>` : ''}
    ${r.respondent ? `<p class="small muted">Preenchido por ${esc(displayName(r.respondent))}.</p>` : ''}
  </div>
  <div class="d-foot">
    ${edit && r.status !== 'declinada' && r.status !== 'concluida' ? `<button class="btn left" data-act="re-decline" data-id="${r.id}">Registrar que não vai continuar</button>` : ''}
    ${edit && (r.status === 'declinada' || r.status === 'concluida') ? `<button class="btn left" data-act="re-reopen" data-id="${r.id}">Reabrir rematrícula</button>` : ''}
    ${r.atestado_path ? `<button class="btn" data-act="re-file" data-id="${r.id}">${icon('file')} Atestado</button>` : ''}
    ${r.contract_version && reCanContract() ? `<button class="btn" data-act="re-contract" data-id="${r.id}">${icon('file')} Contrato</button>` : ''}
    ${legacy ? `<button class="btn" data-act="re-fee-file" data-id="${r.id}">${icon('file')} Comprovante (antigo)</button>` : ''}
    ${r.status === 'concluida' && reCanFee() && r.debt_status !== 'liberado' ? `<button class="btn primary" data-act="re-debt-clear" data-id="${r.id}">${icon('check')} Sem pendências de 2026</button>` : ''}
    ${r.status === 'concluida' && reCanFee() ? `<button class="btn" data-act="re-debt-block" data-id="${r.id}">${r.debt_status === 'liberado' ? 'Registrar pendência' : 'Atualizar pendência'}</button>` : ''}
    ${reIsPending(r) && r.contact_phone ? `<button class="btn wa" data-act="re-wa" data-id="${r.id}">${icon('whatsapp')} Lembrete</button>` : ''}
    <button class="btn" data-act="close-dialog">Fechar</button>
  </div>`);
}

async function reStaffSet(r, action) {
  if (!canEdit('rematricula')) return toast('Seu perfil só pode consultar as rematrículas.', true);
  let reason = null;
  if (action === 'decline') {
    const d = $('#dlg2');
    reason = await new Promise(res => {
      d.innerHTML = `<div class="d-head"><div><h2 id="dlg2Title">Não vai continuar em 2027</h2></div></div><div class="d-body">
        <p class="muted small" style="margin-top:0">Use quando o atleta ou o responsável avisou por telefone ou pessoalmente. Ela ainda pode reabrir pelo formulário.</p>
        <div class="field"><label for="reReason">Motivo</label><select class="select" id="reReason">${['Mudança de cidade', 'Horários ou dias de treino', 'Valor da mensalidade', 'Vai praticar outro esporte ou atividade', 'Saúde ou lesão', 'Insatisfação com o projeto', 'Outro motivo'].map(o => `<option>${o}</option>`).join('')}</select></div>
        <div class="field"><label for="reNote">Observação (opcional)</label><textarea class="input" id="reNote" rows="3"></textarea></div></div>
        <div class="d-foot"><button class="btn" data-r="no">Cancelar</button><button class="btn primary" data-r="yes">Registrar</button></div>`;
      d.onclick = e => { const b = e.target.closest('[data-r]'); if (!b) return; const v = b.dataset.r === 'yes' ? { reason: $('#reReason').value, note: $('#reNote').value.trim() } : null; d.close(); res(v); };
      d.oncancel = () => res(null);
      d.showModal();
    });
    if (!reason) return;
  } else if (!(await confirmBox({ title: 'Reabrir rematrícula?', text: `A rematrícula de <b>${esc(displayName(r.name))}</b> volta para “em andamento”. As etapas já preenchidas continuam salvas.`, ok: 'Reabrir' }))) return;
  try {
    await liveRequireSession();
    const { error } = await financeDbClient().rpc('reenroll_staff_set', { p_athlete: r.id, p_action: action, p_reason: reason?.reason || null, p_note: reason?.note || null });
    if (error) throw error;
    closeDialog();
    toast(action === 'decline' ? 'Decisão registrada.' : 'Rematrícula reaberta.');
    await reenrollLoad(true);
  } catch (e) { toast(e.message || 'Não foi possível salvar.', true); }
}

// Turma 2027 com os dias escolhidos (Armstrong 1x/2x, Escolinha C 1x)
const reOffer = r => r.offer_label ? r.offer_label + (r.train_days ? ` · ${r.train_days}` : "") : "";

function reExport() {
  const rows = [['Atleta', 'Menor', 'Responsável/Contato', 'WhatsApp', 'Equipe atual', 'Turma 2027', 'Situação', 'Falta', 'Enviada em', 'Pix', 'Pix analisado em', 'Motivo da recusa do Pix', 'Contrato aceito em', 'Uso de imagem', 'Motivo (não continua)', 'Mensagem', 'Pediu exclusão de dados', 'Observação enviada no formulário', 'Último lembrete', 'Lembrado por', 'Lembretes']];
  reFiltered().forEach(r => rows.push([displayName(r.name), r.minor ? 'Sim' : 'Não', displayName(r.contact_name), r.contact_phone || '', reTeamName(r.team_id), reOffer(r) || (r.team_2027_id ? reTeamName(r.team_2027_id) : ''),
    reState(r)[0], reIsPending(r) ? r.missing.map(m => reMiss(m)).join(', ') : '', r.completed_at ? fmtTs(r.completed_at) : '',
    r.fee_at || r.fee_status !== 'pendente' ? (RE_FEE[r.fee_status] || RE_FEE.pendente)[0] : '', r.fee_reviewed_at ? fmtTs(r.fee_reviewed_at) : '', r.fee_status === 'recusado' ? r.fee_note || '' : '',
    r.contract_at ? fmtTs(r.contract_at) : '', r.image_consent === true ? 'Autorizado' : r.image_consent === false ? 'Não autorizado' : '',
    r.decline_reason || '', r.decline_note || '', r.delete_requested ? 'Sim' : '', r.team_note || '',
    r.rem_at ? fmtTs(r.rem_at) : '', r.rem_by ? displayName(r.rem_by) : '', r.rem_n || '']));
  download(`rematriculas-2027-${ymd(TODAY)}.csv`, '﻿' + csv(rows));
}

/* Eventos da página (data-act re-*) */
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act^="re-"]');
  if (!el || S.page !== 'rematricula' && !el.closest('dialog')) return;
  const a = el.dataset.act, r = (RE.rows || []).find(x => x.id === el.dataset.id);
  switch (a) {
    case 're-kpi': RE.status = RE.status === el.dataset.v ? 'pendentes' : el.dataset.v; RE.limit = LIST_STEP; return render();
    case 're-team': RE.team = RE.team === el.dataset.id ? '' : el.dataset.id; RE.limit = LIST_STEP; return render();
    case 're-missing': RE.missing = RE.missing === el.dataset.v ? '' : el.dataset.v; if (RE.missing) RE.status = 'em_andamento'; RE.limit = LIST_STEP; return render();
    case 're-clear': Object.assign(RE, { missing: '', team: '', q: '', status: 'pendentes' }); return render();
    case 're-more': RE.limit += LIST_STEP; return liveTable('reTable', reTable);
    case 're-reload': RE.rows = null; RE.error = ''; render(); return reenrollLoad(true);
    case 're-copy': navigator.clipboard?.writeText(REENROLL_URL).then(() => toast('Link do formulário copiado.'), () => toast(REENROLL_URL)); return;
    case 're-export': return reExport();
    case 're-open': return r && reDetail(r);
    case 're-wa': e.preventDefault(); return r && reWhatsApp(r);
    case 're-file': return r && reOpenFile(r.atestado_path, 'o atestado');
    case 're-fee-file': return r && reOpenFile(r.fee_path, 'o comprovante');
    case 're-debt-clear': return r && reDebtSet(r, 'clear');
    case 're-debt-block': return r && reDebtSet(r, 'block');
    case 're-contract': return r && reOpenContract(r);
    case 're-decline': return r && reStaffSet(r, 'decline');
    case 're-reopen': return r && reStaffSet(r, 'reopen');
  }
});
document.addEventListener('input', e => { if (e.target.id === 'reQ') { RE.q = e.target.value; RE.limit = LIST_STEP; liveTable('reTable', reTable); } });
document.addEventListener('change', e => {
  if (e.target.id === 'reStatus') { RE.status = e.target.value; RE.limit = LIST_STEP; render(); }
  if (e.target.id === 'reTeam') { RE.team = e.target.value; RE.limit = LIST_STEP; render(); }
});
// Ao voltar para a aba, atualiza (os formulários são preenchidos durante o dia)
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.page === 'rematricula' && Date.now() - RE.loadedAt > 120000) reenrollLoad(true); });
