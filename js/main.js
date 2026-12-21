/* Navegação, permissões e eventos */
'use strict';

const RENDER = { earnings: () => renderEarnings(), overview: renderOverview, agenda: renderAgenda, bookings: renderBookings, athletes: renderAthletes, rematricula: renderReenroll, comunicados: renderAnnouncements, teams: renderTeams, feeder: renderFeeder, billing: renderBilling, messaging: renderMessaging, uniformes: renderUniforms, peneira: renderPeneira, payments: renderPayments, finance: renderFinanceV3, costs: renderCosts, marketing: renderMarketing, studio: renderStudio, settings: renderSettings };

let navLastPage = '';
function renderNav() {
  let html = '', group = '';
  // Configurações fica no rodapé, ao lado de Sair: o menu cabe na tela sem rolagem
  PAGES.filter(p => canView(p.id) && !p.footer).forEach((p, i) => {
    if (p.group !== group) { group = p.group; if (group) html += `<div class="nav-label" style="--i:${i}">${group}</div>`; }
    const badge = p.id === 'bookings' ? BOOKINGS.filter(b => !b.archived && b.status === 'Agendado' && parseLocal(b.date) > NOW && parseLocal(b.date) - NOW <= 48 * 36e5).length : p.id === 'finance' ? (FIN_REPORTS.open ? new Set(finAlertRows().map(r => r.clientId)).size : 0) : 0;
    const urgent = p.id === 'finance' && FIN_REPORTS.open && finAlertRows().some(r => r.days > 60);
    const badgeLabel = p.id === 'bookings' ? `${badge} teste(s) nas próximas 48 horas` : `${badge} atleta(s) com mensalidade vencida${urgent ? ', alguns há mais de 60 dias' : ''}`;
    html += `<button data-page="${p.id}" style="--i:${i}" class="${S.page === p.id ? `active${navLastPage !== S.page ? ' enter' : ''}` : ''}" ${S.page === p.id ? 'aria-current="page"' : ''}>${icon(p.icon)}<span class="nav-text">${p.label}</span>${!canEdit(p.id) && p.id !== 'comunicados' ? `<span class="lock" title="Somente visualização">${icon('eye')}</span>` : badge ? `<span class="count ${urgent ? 'urgent' : ''}" title="${badgeLabel}" aria-label="${badgeLabel}">${badge}</span>` : ''}</button>`;
  });
  const nav = $('#nav');
  nav.innerHTML = html;
  navLastPage = S.page;
  navFadeBind(nav);
  nav.querySelector('button.active')?.scrollIntoView({ block: 'nearest' });
  navFade();
  const u = me();
  const onSettings = S.page === 'settings';
  $('#sideUser').innerHTML = `<span class="avatar">${initials(u.name)}</span><div class="side-who"><strong>${esc(displayName(u.name))}</strong><small>${esc(u.role)}</small></div><div class="side-actions">${!S.previewRole && apolloHasAthleteAccess() ? `<a class="side-act" href="${APOLLO_SITE.athlete}" title="Ir para a Área do atleta" aria-label="Ir para a Área do atleta">${icon('users')}</a>` : ''}${canView('settings') ? `<button class="side-act ${onSettings ? 'active' : ''}" data-page="settings" title="Configurações" aria-label="Configurações" ${onSettings ? 'aria-current="page"' : ''}>${icon('settings')}</button>` : ''}<button class="side-act" data-act="logout" title="Sair" aria-label="Sair">${icon('logout')}</button></div>`;
  const cur = PAGES.find(p => p.id === S.page);
  // O caminho no topo segue o menu: grupo / página (os títulos das páginas saíram para não repetir esta informação)
  $('#crumbGroup').textContent = cur.group.charAt(0) + cur.group.slice(1).toLowerCase();
  $('#crumbGroup').hidden = $('#crumbGroup').nextElementSibling.hidden = !cur.group; // Visão geral não tem grupo
  $('#crumb').textContent = cur.label;
  document.title = `${cur.label} · Huddle`; // aba do navegador e leitores de tela dizem a página
}
// Menu sem altura para todos os itens: a lista rola por dentro e esmaece a borda onde há mais itens
function navFade() {
  const nav = $('#nav'); if (!nav) return;
  const over = nav.scrollHeight - nav.clientHeight > 1;
  nav.classList.toggle('more-up', over && nav.scrollTop > 1);
  nav.classList.toggle('more-down', over && nav.scrollTop + nav.clientHeight < nav.scrollHeight - 1);
}
function navFadeBind(nav) {
  if (nav.dataset.fade) return;
  nav.dataset.fade = '1';
  nav.addEventListener('scroll', navFade, { passive: true });
  addEventListener('resize', navFade);
}
function render() {
  document.body.classList.toggle('season-archive', archiveActive());
  if (archiveActive()) return archiveRender();
  if (!canView(S.page)) S.page = (PAGES.find(p => canView(p.id)) || PAGES[0]).id;
  renderNav();
  $('#content').innerHTML = `${S.previewRole ? `<div class="preview-banner">${icon('eye')} Prévia do perfil <b>${esc(S.previewRole)}</b> · somente leitura. Dados e permissões reais continuam vinculados à sua conta.</div>` : ''}${RENDER[S.page]()}<footer class="foot"><span>Apollo · Huddle</span><span>Dados atualizados ao abrir o painel</span></footer>`;
  if (!canEdit(S.page)) $$('#content [data-edit]').forEach(b => { b.classList.add('locked'); b.setAttribute('aria-disabled', 'true'); b.title = 'Somente visualização para o seu perfil'; });
  guideSync();
  if (typeof inboxSchedule === 'function') inboxSchedule();
}
function go(page) { S.page = page; closeSidebar(); render(); window.scrollTo(0, 0); $('#content').focus({ preventScroll: true }); }
function closeSidebar() { const sb = $('#sidebar'); sideSet(false); sb.classList.remove('open'); sb.classList.add('picked'); clearTimeout(sideTimer); $('#menuBtn').setAttribute('aria-expanded', 'false'); }
/* Menu compacto (computador com mouse): só os ícones; ao passar o mouse ele se abre por cima da página e,
   ao escolher um item ou tirar o mouse, volta a fechar. "picked" segura fechado até o mouse sair do menu. */
let sideTimer = 0, sideAnimTimer = 0;
// Abre ou fecha o menu; "side-anim" dura o tempo das entradas animadas e sai depois, para não repetir a cada clique na página
function sideSet(open) {
  const sb = $('#sidebar'); if (sb.classList.contains('expanded') === open) return;
  sb.classList.toggle('expanded', open); sb.classList.add('side-anim');
  clearTimeout(sideAnimTimer); sideAnimTimer = setTimeout(() => sb.classList.remove('side-anim'), 700);
}
function sideBind() {
  const sb = $('#sidebar');
  sb.addEventListener('mouseenter', () => { clearTimeout(sideTimer); if (!sb.classList.contains('picked')) sideTimer = setTimeout(() => sideSet(true), 130); });
  sb.addEventListener('mouseleave', () => {
    clearTimeout(sideTimer); sb.classList.remove('picked');
    if (document.getElementById('seasonMenu')) return; // com o menu de ciclos aberto, fecha junto com ele
    sideSet(false);
  });
  // Teclado: Tab entra no menu e ele abre; sai do menu e ele fecha
  sb.addEventListener('focusin', e => { if (e.target.matches(':focus-visible')) sideSet(true); });
  sb.addEventListener('focusout', e => { if (!sb.contains(e.relatedTarget) && !sb.matches(':hover') && !document.getElementById('seasonMenu')) sideSet(false); });
}
sideBind();
function fillViewAs() {
  const allowed = APOLLO_AUTH.access?.role === 'admin';
  const label = $('#viewAs').closest('.viewas');
  label.hidden = !allowed;
  if (!allowed) return;
  $('#viewAs').innerHTML = `<option value="">Minha conta</option>${Object.keys(ROLE_PRESETS).filter(role => role !== 'Administrador').map(role => `<option value="${esc(role)}">${esc(role)}</option>`).join('')}`;
  $('#viewAs').value = S.previewRole;
}
async function guardClose() {
  const d = $('#dlg');
  if (d.dataset.dirty !== '1') return closeDialog();
  const r = await confirmBox({ title: 'Atenção', text: 'Há alterações não salvas. Deseja salvar antes de sair?', ok: 'Salvar', cancel: 'Continuar editando', third: 'Descartar' });
  if (r === 'third') { d.dataset.dirty = '0'; closeDialog(); }
  else if (r === true) { const save = d.querySelector('.d-foot [data-act$="-save"]'); if (save) save.click(); }
}
const pageOfAction = el => (el.closest('[data-need]') || {}).dataset?.need || S.page;

/* ─── Cliques ─── */
document.addEventListener('click', async e => {
  if (e.target.closest('[data-stop]')) { e.stopPropagation(); return; }
  const nav = e.target.closest('[data-page]');
  if (nav) return go(nav.dataset.page);
  const el = e.target.closest('[data-act]');
  if (!el || el.matches('input[type=checkbox][data-act="cal-tests"],input[type=checkbox][data-act="cal-comps"]')) return;
  const a = el.dataset.act, id = el.dataset.id;
  if (a === 'metric-info') {
    const dialog = $('#dlg2');
    dialog.innerHTML = `<div class="d-head"><div><div class="eyebrow">Entenda o indicador</div><h2 id="dlg2Title">${esc(el.dataset.label)}</h2></div></div><div class="d-body"><p>${esc(el.dataset.info)}</p></div><div class="d-foot"><button class="btn" type="button" id="metricInfoClose">Entendi</button></div>`;
    dialog.querySelector('#metricInfoClose').onclick = () => dialog.close();
    dialog.showModal(); return;
  }
  if (archiveActive() && !['archive-exit', 'archive-payroll', 'logout'].includes(a)) return toast('O arquivo do ciclo é somente leitura.', true);
  if (a === 'archive-exit') return seasonSwitch(null);
  if (a === 'archive-payroll') { S.page = 'payments'; S.pay.auto = true; return seasonSwitch(null); }
  if (S.previewRole && PREVIEW_WRITE_ACTIONS.has(a)) return toast('A prévia permite apenas consultar. Volte para Minha conta para alterar dados.', true);
  if (el.hasAttribute('data-edit') && !canEdit(pageOfAction(el))) { e.preventDefault(); e.stopPropagation(); return toast('Seu perfil tem acesso somente de visualização nesta página.', true); }
  if (el.dataset.need && !canEdit(el.dataset.need)) { e.preventDefault(); return toast('Seu perfil não pode editar ' + PAGES.find(p => p.id === el.dataset.need).label + '.', true); }
  if (el.tagName === 'INPUT' && el.type === 'checkbox' && !a.startsWith('fd-visible')) return;
  switch (a) {
    case 'bl-new': case 'bl-tab': case 'bl-reload': case 'bl-goto-payroll': case 'bl-copy': case 'bl-wa': case 'bl-sync': case 'bl-cancel': e.preventDefault(); return billingAction(a, el);
    case 'pk-review': e.preventDefault(); return billingPackageAction(a, el);
    case 'service-queue': return openServiceQueue();
    case 'service-replied': return serviceRecordReply(id);
    case 'service-refresh': await serviceMetricsLoad(); return render();
    case 'ov-month': S.ov.month = Number(el.dataset.v) || 0; render(); await serviceMetricsLoad(); return render();
    case 'logout': return apolloSignOut();
    case 'close-dialog': return closeDialog();
    case 'try-close': return guardClose();
    case 'export-overview': {
      const rows = [['Indicador', 'Valor'], ['Atletas ativos', ATHLETES.filter(x => x.active && myTeamIds().includes(x.teamId)).length], ['Agendamentos ativos', BOOKINGS.filter(b => !b.archived && myTeamIds().includes(b.teamId)).length]];
      if (seesFinance() && finHasImports()) { const r = finSummary(CUR_MONTH); rows.push(['Recebido bruto', FIN_REPORTS.receivables ? money(r.gross) : 'Sem arquivo'], ['Recebido líquido', FIN_REPORTS.receivables ? money(r.net) : 'Sem arquivo'], ['Mensalidades vencidas', FIN_REPORTS.open ? money(finAlertRows().reduce((s, d) => s + d.alertAmount, 0)) : 'Sem arquivo']); }
      else if (seesFinance()) rows.push(['Dados financeiros', 'Aguardando importação do Tecnofit']);
      return download(`apollo-resumo-${CUR_MONTH}.csv`, csv(rows));
    }
    /* calendário */
    case 'cal-today': S.cal.cursor = TODAY; return render();
    case 'cal-nav': S.cal.cursor = addDays(S.cal.cursor, 7 * Number(el.dataset.dir)); return render();
    case 'cal-nucleus': { const n = el.dataset.n; S.cal.nuclei.has(n) ? S.cal.nuclei.delete(n) : S.cal.nuclei.add(n); return render(); }
    case 'cal-event': return openCalEvent(el.dataset.team, el.dataset.date);
    case 'cal-day': return openCalDay(el.dataset.date);
    case 'comp-open': return openCompetition(id);
    case 'pending-go': return pendingGo(el.dataset.k);
    case 'ov-tab': { S.ov.tab = el.dataset.v; render(); if ('scroll' in el.dataset) $('#ovInsights')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    case 'ov-risk': { S.ov.riskOpen = !S.ov.riskOpen; render(); if (S.ov.riskOpen) $('#ovRisk')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    case 'ov-health': return ovHealthDialog(el.dataset.k || '');
    case 'ops-resolve': return opsResolve(el.dataset.id);
    case 'cmdk': return cmdkOpen();
    case 'ov-finance': S.fin.tab = el.dataset.tab; S.fin.alertFilter = ''; return go('finance');
    case 'booking-status': return bookingQuickStatus(id, el.dataset.status);
    case 'jt-node': return journeyNodeClick(el);
    case 'bk-bulk-status': return bookingsBulk('status');
    case 'bk-bulk-archive': return bookingsBulk('archive');
    case 'bk-bulk-clear': S.bk.sel.clear(); return bookingsTableRefresh();
    case 'at-clear': S.at.pending = ''; return render();
    case 'at-kpi': Object.assign(S.at, { status: el.dataset.v, pending: '' }); return render();
    case 'at-sort': { const c = el.dataset.col; S.at.sort = { col: c, dir: S.at.sort.col === c && S.at.sort.dir === 'asc' ? 'desc' : 'asc' }; return liveTable('atTable', athletesTable); }
    case 'at-more': S.at.limit += LIST_STEP; return liveTable('atTable', athletesTable);
    case 'bk-more': S.bk.limit += LIST_STEP; return bookingsTableRefresh();
    case 'fin-alert-filter': S.fin.alertFilter = el.dataset.v; return render();
    case 'fin-series': S.fin.series = el.dataset.v; return render();
    case 'fin-month-step': return fyMonthStep(Number(el.dataset.d));
    case 'fin-scope': if (S.fin.scope !== el.dataset.v) { S.fin.scope = el.dataset.v; S.fin.scopeAnim = true; } return render();
    case 'fy-month': S.fin.scope = 'month'; S.fin.month = el.dataset.k; S.fin.scopeAnim = true; S.fin.tab = 'summary'; render(); return window.scrollTo({ top: 0, behavior: 'smooth' });
    case 'ag-view': case 'ag-step': case 'ag-month': case 'ag-today': case 'ag-goday': case 'ag-reload': case 'ag-open': case 'ag-go': return agendaAction(a, el);
    case 'cost-tab': case 'cost-new': case 'cost-edit': case 'cost-kind': case 'cost-save': case 'cost-delete': case 'go-payroll': case 'go-costs': return costsAction(a, el);
    case 'fin-link-quick': return finLinkQuick(el.dataset.client, el.dataset.athlete);
    case 'fin-link-exact': return finLinkExactMatches();
    // Exceções de treino: cancelar com motivo, restaurar e reposições (training-exceptions.js)
    case 'training-cancel-open': case 'training-cancel-save': case 'training-restore': case 'makeup-waive': case 'ov-makeups':
      return trainingExAction(a, el);
    case 'goto-team': closeDialog(); S.page = 'teams'; render(); return teamEditor(id);
    /* agendamentos */
    case 'bk-kpi': S.bk.kpi = S.bk.kpi === el.dataset.k ? '' : el.dataset.k; if (S.bk.kpi) S.bk.status = ''; return render();
    case 'bk-arch': S.bk.archived = el.dataset.v === 'all' ? 'all' : el.dataset.v === '1'; return render();
    case 'bk-sort': { const c = el.dataset.col; S.bk.sort = { col: c, dir: S.bk.sort.col === c && S.bk.sort.dir === 'asc' ? 'desc' : 'asc' }; return render(); }
    case 'bk-clear': Object.assign(S.bk, { q: '', status: '', team: '', kpi: '', pending: '' }); S.bk.sel.clear(); return render();
    case 'booking-open': return openBooking(id);
    case 'booking-new': if (S.page !== 'bookings' && el.dataset.team) { S.page = 'bookings'; render(); } return bookingForm(null, { team: el.dataset.team, date: el.dataset.date });
    case 'booking-edit': return bookingForm(id);
    case 'booking-save': return saveBooking(id || null);
    case 'booking-chat': return openChat(id);
    case 'booking-wa': e.stopPropagation(); return waMessage(id);
    case 'booking-archive': {
      e.stopPropagation();
      if (!(await confirmBox({ title: 'Arquivar agendamento?', text: 'Ele deixará de aparecer na lista principal, mas continua acessível na visão de arquivados.', ok: 'Arquivar', danger: true }))) return;
      try { await liveWrite('tryouts', { archived_at: new Date().toISOString() }, id); closeDialog(); await liveReload(); toast('Agendamento arquivado.'); }
      catch (error) { toast(error.message, true); } return;
    }
    case 'booking-unarchive': e.stopPropagation(); try { await liveWrite('tryouts', { archived_at: null }, id); closeDialog(); await liveReload(); toast('Agendamento restaurado.'); } catch (error) { toast(error.message, true); } return;
    case 'booking-delete': if (await confirmBox({ title: 'Excluir agendamento?', text: 'Esta ação remove o agendamento definitivamente. Para apenas tirá-lo da lista, use Arquivar.', ok: 'Excluir', danger: true })) { try { await liveDelete('tryouts', id); $('#dlg').dataset.dirty = '0'; closeDialog(); await liveReload(); toast('Agendamento excluído.'); } catch (error) { toast(error.message, true); } } return;
    /* atletas */
    case 'athlete-new': return athleteForm(null);
    case 'athlete-open': return athleteForm(id);
    case 'dropout-deactivate': return dropoutDeactivate(id);
    case 'athlete-save': return saveAthlete(id || null);
    case 'athlete-delete': if (await confirmBox({ title: 'Excluir atleta?', text: 'O cadastro será removido. Prefira marcar como Inativo para preservar o histórico.', ok: 'Excluir', danger: true })) { try { await liveDelete('athletes', id); $('#dlg').dataset.dirty = '0'; closeDialog(); await liveReload(); toast('Atleta excluído.'); } catch (error) { toast(error.message, true); } } return;
    /* equipes e núcleos */
    case 'team-filter': S.tm.n = el.dataset.n; render(); if (el.closest('.ncard')) document.querySelector('.divider-band')?.scrollIntoView({ behavior: 'smooth' }); return;
    case 'team-open': return teamEditor(id);
    case 'team-new': return teamEditor(null, 'dados', el.dataset.n || null);
    case 'te-tab': collectTE(); { const dirty = $('#dlg').dataset.dirty; TE.tab = el.dataset.tab; drawTeamEditor(); $('#dlg').dataset.dirty = dirty; } return;
    case 'te-day': { const d = Number(el.dataset.day); TE.schedule = TE.schedule.some(s => s.day === d) ? TE.schedule.filter(s => s.day !== d) : [...TE.schedule, { day: d, start: TE.schedule[0]?.start || '18:00', end: TE.schedule[0]?.end || '19:30' }]; drawTeamEditor(); $('#dlg').dataset.dirty = '1'; return; }
    case 'te-plan-add': { collectTE(); const used = new Set(TE.planRows.map(r => Number(r.days))); let d = 1; while (used.has(d) && d < PlanComp.PLAN_MAX_DAYS) d++; TE.planRows.push(PlanComp.newRow(used.has(d) ? '' : d)); drawTeamEditor(); $('#dlg').dataset.dirty = '1'; return; }
    case 'te-plan-del': { collectTE(); TE.planRows.splice(Number(el.dataset.i), 1); drawTeamEditor(); $('#dlg').dataset.dirty = '1'; return; }
    case 'te-pos': { collectTE(); const p = el.dataset.pos; TE.openPositions = TE.openPositions.includes(p) ? TE.openPositions.filter(x => x !== p) : [...TE.openPositions, p]; drawTeamEditor(); $('#dlg').dataset.dirty = '1'; return; }
    case 'team-save': return saveTeam();
    case 'team-toggle-active': collectTE(); TE.active = !TE.active; if (!TE.active) TE.available = false; drawTeamEditor(); $('#dlg').dataset.dirty = '1'; return toast(TE.active ? 'Equipe será reativada ao salvar.' : 'Equipe será desativada ao salvar: sai da agenda e do assistente.');
    case 'team-delete': {
      const n = ATHLETES.filter(x => x.teamId === TE.id).length, b = BOOKINGS.filter(x => x.teamId === TE.id).length;
      if (n || b) return toast(`Esta equipe tem ${n} atleta(s) e ${b} agendamento(s). Desative-a para preservar os dados.`, true);
      if (!(await confirmBox({ title: `Excluir ${TE.name}?`, text: 'A equipe vazia, seus horários e datas indisponíveis serão removidos.', ok: 'Excluir equipe', danger: true }))) return;
      try { await liveDelete('teams', TE.id); $('#dlg').dataset.dirty = '0'; closeDialog(); await liveReload(); toast('Equipe excluída.'); }
      catch (error) { toast(error.message, true); } return;
    }
    case 'goto-billing-plans': $('#dlg').dataset.dirty = '0'; closeDialog(); MV.tab = 'plans'; return go('billing');
    case 'goto-packages': $('#dlg').dataset.dirty = '0'; closeDialog(); MV.tab = 'plans'; return go('billing');
    case 'nucleus-new': return nucleusForm(null);
    case 'nucleus-edit': return nucleusForm(id);
    case 'nucleus-save': return saveNucleus(id || null);
    case 'nucleus-delete': {
      if (TEAMS.some(t => t.n === id)) return toast('Este núcleo tem equipes. Mova ou exclua as equipes antes.', true);
      if (await confirmBox({ title: 'Excluir núcleo?', text: 'O local será removido do painel e do assistente.', ok: 'Excluir', danger: true })) { try { await liveDelete('training_locations', id); closeDialog(); await liveReload(); toast('Núcleo excluído.'); } catch (error) { toast(error.message, true); } }
      return;
    }
    /* planos */
    case 'pkg-n': S.pk.n = el.dataset.n; return render();
    case 'pkg-open': return packageDrawer(Number(id));
    case 'pkg-links': return toast('Alterações de planos aguardam a operação transacional no Supabase.', true);
    case 'pkg-new': return packageMoved();
    case 'pkg-create': return toast('Criação de planos ainda não está conectada ao Supabase.', true);
    case 'pkg-reprice': return packageMoved();
    case 'pkg-review': return packageReview(Number(id));
    case 'pkg-commit': return toast('O reajuste ainda não está conectado ao Supabase. Nenhum valor foi alterado.', true);
    /* chatbot feeder */
    case 'fd-tab': S.fd.tab = el.dataset.tab; return render();
    case 'fd-expand': { const all = feederTeams().map(t => t.id); S.fd.open = S.fd.open.size >= all.length ? new Set() : new Set(all); return render(); }
    case 'fd-visible': {
      if (!canEdit('feeder')) return;
      try {
        await liveWrite('teams', { available_for_booking: el.checked }, id);
        await liveReload(); toast('Disponibilidade da equipe atualizada no banco.');
      } catch (error) { el.checked = !el.checked; toast(error.message, true); }
      return;
    }
    case 'fd-goto-team': if (!canView('teams')) return toast('Seu perfil não acessa Equipes e núcleos.', true); S.page = 'teams'; render(); return teamEditor(id, el.dataset.tab);
    case 'fd-desc': return feederDescEdit(id);
    case 'fd-desc-save': {
      if (!canEdit('feeder')) return;
      try { await liveWrite('teams', { description: $('#fdDescTxt').value.trim() }, id); closeDialog(); await liveReload(); toast('Descrição salva no banco.'); }
      catch (error) { toast(error.message, true); }
      return;
    }
    case 'fd-sync': return toast('Este quadro é uma prévia local. A sincronização com o Apps Script ainda não foi configurada.', true);
    case 'fd-copy': navigator.clipboard?.writeText(quadroText()).catch(() => { }); return toast('Texto do quadro copiado.');
    case 'fd-rule-add': return feederRuleEdit(el.dataset.g, null);
    case 'fd-rule-edit': return feederRuleEdit(el.dataset.g, Number(el.dataset.i));
    case 'fd-rule-del': return toast('As regras ainda estão no Apps Script; altere-as na integração antes de habilitar esta ação.', true);
    case 'fd-rule-save': return toast('As regras ainda estão no Apps Script; altere-as na integração antes de habilitar esta ação.', true);
    /* folha de pagamento */
    case 'pay-review': case 'pay-review-save': case 'pay-pay': case 'pay-pay-save': case 'pay-rates-open': case 'pay-rates-save':
    case 'pay-add': case 'pay-add-save': case 'pay-export': case 'pay-copy-pix': case 'pay-month': case 'pay-next': case 'pay-bonus-open': case 'pay-bonus-save': case 'pay-staff-list': case 'pay-staff-add': return payrollAction(a, el);
    /* financeiro */
    case 'fin-tab': S.fin.tab = el.dataset.tab; return render();
    case 'payment-contacts': return openPaymentContacts();
    case 'fin-link-athlete': return finLinkAthleteForm(el.dataset.client, el.dataset.name);
    case 'fin-link-save': return finLinkAthleteSave(el.dataset.client);
    case 'fin-import': return financeImportWizard(el.dataset.report);
    case 'finance-import-commit': return financeImportCommit();
    case 'fin-asaas-sync': return finAsaasSync();
    case 'fin-db-refresh': return financeDbRefresh().catch(e => toast(e.message, true));
    case 'finance-manual-new': return financeManualForm();
    case 'finance-manual-save': return financeManualSave();
    case 'fin-goto': S.fin.tab = el.dataset.tab; closeDialog(); return render();
    /* configurações */
    case 'st-tab': S.st.tab = el.dataset.tab; return render();
    case 'user-open': return userDrawer(id);
    case 'user-new': return userDrawer(null);
    case 'user-save': return saveUser();
    case 'portal-invite': return portalInviteForm();
    case 'portal-invite-save': return portalInviteSave();
    case 'portal-link': return portalLinkForm();
    case 'portal-link-save': return portalLinkSave();
    case 'portal-unlink': return portalUnlink(el.dataset.user, el.dataset.athlete);
  }
});

/* Lembra quais equipes do Feeder estão abertas */
document.addEventListener('toggle', e => { const d = e.target; if (d.matches && d.matches('details.fd-team')) d.open ? S.fd.open.add(d.dataset.team) : S.fd.open.delete(d.dataset.team); }, true);

/* Linhas de tabela acessíveis por teclado */
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeSidebar();
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('tr[data-act], .rowlink[data-act]')) { e.preventDefault(); e.target.click(); }
});

/* ─── Filtros e campos ─── */
const debounce = (fn, ms = 160) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const liveTable = debounce((id, html) => { const el = $('#' + id); if (el) el.innerHTML = html(); if (!canEdit(S.page)) $$('#' + id + ' [data-edit]').forEach(b => b.classList.add('locked')); });
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'bkQ') { S.bk.q = t.value; liveTable('bkTable', bookingsTable); }
  if (t.id === 'atQ') { S.at.q = t.value; liveTable('atTable', athletesTable); }
  if (t.id === 'pkQ') { S.pk.q = t.value; liveTable('pkTable', packagesTable); }
  if (t.id === 'tmQ') { S.tm.q = t.value; debounce(() => { render(); const i = $('#tmQ'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250)(); }
  if (t.id === 'finQ') { S.fin.q = t.value; clearTimeout(window._fq); window._fq = setTimeout(() => { render(); const i = $('#finQ'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 300); }
  if (t.id === 'simAge') { S.fd.simAge = t.value; clearTimeout(window._sq); window._sq = setTimeout(() => { render(); const i = $('#simAge'); i.focus(); }, 350); }
});
document.addEventListener('change', e => {
  if (e.target.id === 'dropoutTeam') { dropoutTeam = e.target.value; render(); return; }
  const t = e.target;
  const map = { bkStatus: () => { S.bk.status = t.value; S.bk.kpi = ''; }, bkTeam: () => { S.bk.team = t.value; }, bkPos: () => { S.bk.position = t.value; }, atStatus: () => { S.at.status = t.value; }, atTeam: () => { S.at.team = t.value; }, pkFreq: () => { S.pk.freq = t.value; }, payMonth: () => { S.pay.month = t.value; S.pay.auto = false; }, finMonth: () => { S.fin.month = t.value; }, simGender: () => { S.fd.simGender = t.value; } };
  if (map[t.id]) { map[t.id](); return render(); }
  if (t.dataset.bkSel) { t.checked ? S.bk.sel.add(t.dataset.bkSel) : S.bk.sel.delete(t.dataset.bkSel); return bookingsTableRefresh(); }
  if ('bkAll' in t.dataset) { bookingsFiltered().forEach(b => t.checked ? S.bk.sel.add(b.id) : S.bk.sel.delete(b.id)); return bookingsTableRefresh(); }
  if (t.dataset.act === 'cal-tests') { S.cal.showTests = t.checked; return render(); }
  if (t.dataset.act === 'cal-comps') { S.cal.showComps = t.checked; return render(); }
  const fd = { fdDates: () => { FEEDER.datesCount = Number(t.value); }, fdAhead: () => { FEEDER.minHoursAhead = Number(t.value); }, fdCache: () => { FEEDER.cacheMin = Number(t.value); }, fdAge: () => { FEEDER.includeAge = t.checked; }, fdGender: () => { FEEDER.includeGender = t.checked; }, fdPhone: () => { FEEDER.includeCoachPhone = t.checked; } };
  if (fd[t.id]) { render(); toast('Os parâmetros do assistente ainda precisam ser conectados ao Apps Script.', true); }
});

/* ─── Topo ─── */
const PREVIEW_WRITE_ACTIONS = new Set(['msg-save','msg-optin','msg-camp-save','msg-camp-run','dropout-deactivate','pk-review','bl-new','bl-cancel','bl-sync','ms-new-charge','ms-new-sub','ms-cancel-charge','ms-cfg-save','ms-plan-save','ms-plan-cap-save','ms-plan-add','ms-plan-new','ms-plan-sync','ms-shortfall-charge','ms-shortfall-waive','ms-rb-retry','ms-rb-resolve','booking-new','booking-edit','booking-save','booking-archive','booking-unarchive','booking-delete','booking-status','bk-bulk-status','bk-bulk-archive','fin-link-quick','fin-link-exact','athlete-new','athlete-save','athlete-delete','team-new','team-save','team-delete','nucleus-new','nucleus-save','nucleus-delete','pkg-new','pkg-commit','fd-visible','fd-desc-save','pay-add-save','pay-review-save','pay-pay-save','pay-rates-save','fin-import','finance-import-commit','finance-manual-new','finance-manual-save','cost-new','cost-save','cost-delete','user-new','user-save','portal-invite','portal-invite-save','portal-link','portal-link-save','portal-unlink']);
$('#viewAs').addEventListener('change', event => {
  if (APOLLO_AUTH.access?.role !== 'admin') return;
  S.previewRole = event.target.value in ROLE_PRESETS && event.target.value !== 'Administrador' ? event.target.value : '';
  closeDialog();
  if (!canView(S.page)) S.page = 'overview';
  render(); history.replaceState(null, '', '#' + S.page);
});
$('#menuBtn').addEventListener('click', () => { const o = $('#sidebar').classList.toggle('open'); $('#menuBtn').setAttribute('aria-expanded', String(o)); });
$('#themeBtn').addEventListener('click', () => { S.theme = S.theme === 'dark' ? 'light' : 'dark'; document.documentElement.dataset.theme = S.theme; try { localStorage.setItem('apollo-v2-theme', S.theme); } catch { } });
try { const th = localStorage.getItem('apollo-v2-theme'); if (th) { S.theme = th; document.documentElement.dataset.theme = th; } } catch { }

/* Âncora na URL (#bookings, #finance...) abre a página diretamente */
const fromHash = () => { const h = location.hash.slice(1); if (PAGES.some(p => p.id === h)) { S.page = h; render(); } };
window.addEventListener('hashchange', fromHash);
const _go = go; go = page => { _go(page); history.replaceState(null, '', '#' + page); };

async function bootstrapPanel() {
  const startup = $('#startup');
  try {
    const auth = await apolloRequireArea('panel');
    if (!auth.ok) {
      if (auth.error) {
        startup.classList.add('load-error');
        startup.setAttribute('aria-busy', 'false');
        startup.textContent = `Não foi possível verificar o acesso: ${auth.error}`;
      }
      return;
    }
    await liveLoadPanel();
    fillViewAs();
    if (seesFinance()) {
      await financeDbInit();
      try { await financeManualRefresh(); } catch (error) { FIN_DB.error = error.message; }
    }
    document.body.classList.add('app-ready');
    startup.setAttribute('aria-busy', 'false');
    render(); fromHash();
  } catch (error) {
    startup.classList.add('load-error');
    startup.setAttribute('aria-busy', 'false');
    startup.textContent = `Não foi possível carregar os dados: ${error.message}`;
  }
}
// Resultados de teste chegam do Manager App sem o painel saber: ao voltar à aba depois de 2 min,
// recarrega os dados (sem diálogo aberto, para não atropelar edição em andamento).
let panelHiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { panelHiddenAt = Date.now(); return; }
  if (panelHiddenAt && Date.now() - panelHiddenAt > 120000 && LIVE.ready && !$('#dlg')?.open) liveReload().catch(() => {});
  panelHiddenAt = 0;
});
bootstrapPanel();
