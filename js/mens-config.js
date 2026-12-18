/* Mensalidades · abas Configurações e Planos.
   Configurações: vencimento padrão e mensagens de WhatsApp (billing_settings, migração 073), o desconto de pontualidade do contrato
   (só leitura; vive na política versionada como "punctuality")
   e o resumo de multa, juros e ajustes por forma (política versionada já existente: billing_policy_versions → billing-rules-ui.js).
   Planos: por equipe e ciclo, cada opção de frequência semanal com os dias, o horário e a mensalidade (reenroll_offers, a mesma
   tabela que a rematrícula e o contrato 2027 já leem; ao salvar, o servidor também atualiza teams.available_payment_plans). */
'use strict';

const MENS_CFG = { draft: null, saving: false, reenroll: null, reenrollLoading: false, reenrollError: '', policy: null, policyLoading: false, policyError: '', season: null, plans: {}, load: {}, plansLoading: false, plansError: '', open: new Set() };
const MENS_WD = [1, 2, 3, 4, 5, 6, 0]; // segunda → domingo
const MENS_WD_SHORT = { 0: 'Dom', 1: 'Seg', 2: 'Ter', 3: 'Qua', 4: 'Qui', 5: 'Sex', 6: 'Sáb' };

/* ─── Configurações ─── */
function mensCfgDraft() { if (!MENS_CFG.draft) MENS_CFG.draft = structuredClone(mensSettings()); return MENS_CFG.draft; }
async function mensPolicyLoad() {
  if (MENS_CFG.policyLoading || MENS_CFG.policy) return;
  MENS_CFG.policyLoading = true;
  try { MENS_CFG.policy = await billingRulesLoad(); MENS_CFG.policyError = ''; } catch (e) { MENS_CFG.policyError = e.message; }
  MENS_CFG.policyLoading = false;
  if ((S.page === 'billing' && MV.tab === 'settings') || S.page === 'messaging') render();
}
function mensPolicySummary() {
  const p = MENS_CFG.policy;
  if (!p) return `<p class="muted">${MENS_CFG.policyError ? esc(MENS_CFG.policyError) : 'Carregando as regras em vigor…'}</p>`;
  const pct = v => `${String(v).replace('.', ',')}%`;
  const fine = p.fine.type === 'FIXED' ? money(p.fine.value) : pct(p.fine.value);
  const tiers = p.tiers.map(t => `<li>a partir do ${t.fromDay}º dia: <b>${pct(t.rate)}</b> ${t.period === 'month' ? 'ao mês' : t.period === 'week' ? 'por semana' : 'ao dia'}</li>`).join('');
  return `<div class="ms-rule-grid">
    <div><span>Encargos por atraso</span><b>${p.enabled ? 'Ativos' : 'Desligados'}</b></div>
    <div><span>Tolerância</span><b>${p.graceDays} dia(s)</b></div>
    <div><span>Multa única</span><b>${fine}</b></div>
    <div><span>Pix</span><b>${p.methods.PIX > 0 ? '+' : ''}${pct(p.methods.PIX)}</b></div>
    <div><span>Cartão</span><b>${p.methods.CREDIT_CARD > 0 ? '+' : ''}${pct(p.methods.CREDIT_CARD)}</b></div>
    <div><span>Versão</span><b>${esc(BILL_RULES?.record?.version ?? '—')}</b></div></div>
    <h4 class="ms-h4">Juros progressivos</h4><ul class="ms-tiers">${tiers}</ul>`;
}
// Desconto de pontualidade: regra do contrato 2027 (cláusulas 4.2 e 5.1), não editável. O valor do plano já é o valor com desconto.
const MENS_PUNCTUALITY = 5;
function mensPunctualityCard() {
  const p = MENS_CFG.policy, live = !!p?.punctuality, pct = p?.punctuality || MENS_PUNCTUALITY;
  const base = 15990, full = Math.round(base * (100 + pct) / 100);
  let late = null;
  try { if (p && BILL_RULES?.engine) late = BILL_RULES.engine.calculateQuote(base, 'PIX', { ...p, punctuality: pct }, 30); } catch { late = null; }
  return `<article class="panel ms-card"><div class="ms-card-head"><span class="ms-ic is-good">${icon('star')}</span><div><h2>Desconto de pontualidade</h2><p>Regra do contrato 2027 (cláusula 4.2). Não pode ser reduzida durante a temporada.</p></div></div>
    ${p && !live ? `<div class="banner note ms-pending">${icon('info')}<span><b>Ainda não está nas regras em vigor.</b> Passa a valer quando a migração 073 for aplicada: ela publica uma nova versão das regras com o desconto e os encargos do contrato (multa de 2% e juros de 1% ao mês, ligados).</span></div>` : ''}
    <div class="ms-rule-grid"><div><span>Desconto</span><b>${String(pct).replace('.', ',')}%</b></div><div><span>Vale até</span><b>o vencimento</b></div><div><span>Em atraso</span><b>valor do plano + ${String(pct).replace('.', ',')}%</b></div></div>
    <ul class="ms-tiers ms-punct">
      <li>O valor de cada plano (aba Planos) <b>já é o valor com desconto</b>: é o que paga quem paga até o vencimento.</li>
      <li>Vencimento em sábado, domingo ou feriado: pagar no primeiro dia útil seguinte ainda conta como em dia.</li>
      <li>Pago depois disso: vale o valor integral (plano + ${String(pct).replace('.', ',')}%), e multa e juros incidem sobre o integral (cláusula 5.1). A perda vale só para a mensalidade atrasada.</li>
    </ul>
    <p class="hint ms-bonus-ex">Exemplo: plano de ${money(base)} → integral ${money(full)}.${late ? ` Paga com 30 dias de atraso: ${money(full)} + multa ${money(late.fineCents)} + juros ${money(late.interestCents)} = <b>${money(late.totalCents)}</b>${p.enabled ? '' : ' (se os encargos estiverem ativos)'}.` : ''}</p></article>`;
}
// Mensalidade gerada pela rematrícula confirmada (migração 075, função billing-reenroll): situação de cada rematrícula do ciclo
async function mensReenrollLoad(force = false) {
  if (MENS_CFG.reenrollLoading || (MENS_CFG.reenroll && !force)) return;
  MENS_CFG.reenrollLoading = true;
  try { const { data, error } = await financeDbClient().rpc('billing_reenroll_billing_list'); if (error) throw error; MENS_CFG.reenroll = data || []; MENS_CFG.reenrollError = ''; }
  catch (e) { MENS_CFG.reenroll = MENS_CFG.reenroll || []; MENS_CFG.reenrollError = /billing_reenroll_billing_list|function/.test(e.message) ? 'Disponível depois que a migração 075 for aplicada.' : e.message; }
  MENS_CFG.reenrollLoading = false;
  if (S.page === 'billing' && MV.tab === 'settings') render();
}
const MENS_RB = { null: ['Aguardando', 'st-warn'], processando: ['Gerando…', 'st-warn'], criada: ['Gerada', 'st-ok'], erro: ['Erro', 'st-bad'], incerto: ['Conferir no Asaas', 'st-bad'], manual: ['Resolvida à mão', 'st-muted'] };
function mensReenrollCard(d, dis) {
  mensReenrollLoad();
  const rows = MENS_CFG.reenroll || [], confirmed = rows.filter(r => r.confirmed), waiting = rows.filter(r => !r.confirmed);
  const count = s => confirmed.filter(r => (r.billing_status ?? null) === s).length;
  const issues = confirmed.filter(r => ['erro', 'incerto'].includes(r.billing_status));
  const edit = canEdit('billing');
  return `<article class="panel ms-card ms-card-wide"><div class="ms-card-head"><span class="ms-ic is-good">${icon('refresh')}</span><div><h2>Mensalidade gerada pela rematrícula</h2>
      <p>Quando a rematrícula é confirmada (taxa paga e pendência de 2026 liberada), o sistema cria sozinho a mensalidade no <b>Pix mensal a partir de fevereiro</b>, pelo plano escolhido, e a cobrança de <b>janeiro = plano − R$ 40,00</b> da taxa de rematrícula (contrato, item 2.2).</p></div>
      <label class="toggle ms-rb-toggle" title="Ligar a geração automática"><input type="checkbox" data-ms-cfg="auto_reenroll_billing" ${d.auto_reenroll_billing ? 'checked' : ''} ${dis} aria-label="Gerar a mensalidade automaticamente"><span></span></label></div>
    ${d.auto_reenroll_billing ? '' : `<div class="banner note">${icon('info')}<span><b>Desligada.</b> Ligue e salve as configurações para o sistema começar a gerar (verifica a cada 5 minutos). As rematrículas já confirmadas entram na primeira passada.</span></div>`}
    ${MENS_CFG.reenrollError ? `<p class="hint">${esc(MENS_CFG.reenrollError)}</p>` : ''}
    <div class="ms-rule-grid"><div><span>Confirmadas</span><b>${confirmed.length}</b></div><div><span>Geradas</span><b>${count('criada') + count('manual')}</b></div><div><span>Aguardando</span><b>${count(null) + count('processando')}</b></div>
      <div><span>Com problema</span><b>${issues.length}</b></div><div><span>Ainda não confirmadas</span><b>${waiting.length}</b></div></div>
    ${issues.length ? `<table class="tbl ms-rb-table"><thead><tr><th>Atleta</th><th>Plano</th><th>Situação</th><th>Motivo</th><th></th></tr></thead><tbody>${issues.map(r => `<tr>
      <td>${esc(r.athlete)}</td><td>${esc(r.team || '')} · ${esc(r.freq || '')}${r.fee_cents ? ` · ${money(r.fee_cents)}` : ''}</td>
      <td><span class="tag ${MENS_RB[r.billing_status][1]}">${MENS_RB[r.billing_status][0]}</span></td><td class="hint">${esc(r.billing_error || '')}</td>
      <td class="ms-rb-acts">${edit && r.billing_status === 'erro' ? `<button class="btn sm" data-act="ms-rb-retry" data-id="${esc(r.id)}" data-edit>Tentar de novo</button>` : ''}${edit ? `<button class="btn sm" data-act="ms-rb-resolve" data-id="${esc(r.id)}" data-edit>Marcar resolvida</button>` : ''}</td></tr>`).join('')}</tbody></table>
      <p class="hint">Erro: corrija o cadastro (ex.: CPF de quem paga) e tente de novo. “Conferir no Asaas”: o Asaas pode ter criado algo; confira lá antes de marcar como resolvida, para não cobrar em dobro.</p>` : ''}
  </article>`;
}
async function mensReenrollSet(id, action, note, el) {
  loadingBtn(el, true);
  try { const { error } = await financeDbClient().rpc('billing_reenroll_billing_set', { p_reenrollment: id, p_action: action, p_note: note || null }); if (error) throw error;
    toast(action === 'retry' ? 'Na fila: o sistema tenta de novo em até 5 minutos.' : 'Marcada como resolvida.'); closeDialog(); await mensReenrollLoad(true); }
  catch (e) { toast(e.message, true); }
  loadingBtn(el, false);
}
function mensReenrollResolve(id) {
  const r = (MENS_CFG.reenroll || []).find(x => x.id === id); if (!r) return;
  openDialog(dHead('Mensalidade da rematrícula', 'Marcar como resolvida', esc(r.athlete)) + `<div class="d-body">
    <div class="field"><label for="msRbNote">Como foi resolvida? *</label><textarea class="input" id="msRbNote" rows="3" maxlength="300" placeholder="Ex.: conferido no Asaas, mensalidade criada à mão em Nova mensalidade"></textarea></div></div>
    <div class="d-foot"><button class="btn" data-act="close-dialog">Cancelar</button><button class="btn primary" id="msRbOk">${icon('check')} Marcar resolvida</button></div>`);
  $('#msRbOk').onclick = e => mensReenrollSet(id, 'resolve', $('#msRbNote').value.trim(), e.currentTarget);
}
function mensSettingsTab() {
  mensPolicyLoad();
  const d = mensCfgDraft(), edit = canEdit('billing'), dis = edit ? '' : 'disabled';
  return `<section class="ms-cfg">
    <div class="ms-cfg-grid">
      <article class="panel ms-card"><div class="ms-card-head"><span class="ms-ic">${icon('calendar')}</span><div><h2>Vencimento padrão</h2><p>Dia sugerido para as novas mensalidades. Cada mensalidade guarda o próprio dia.</p></div></div>
        <div class="field"><label for="msDue">Vence todo dia</label><div class="br-input-unit"><input class="input" id="msDue" type="number" min="1" max="28" value="${esc(d.due_day)}" data-ms-cfg="due_day" ${dis}><span>do mês</span></div><span class="hint">Entre 1 e 28, para existir em todos os meses.</span></div></article>

      ${mensPunctualityCard()}

      ${mensReenrollCard(d, dis)}

      <article class="panel ms-card ms-card-wide"><div class="ms-card-head"><span class="ms-ic is-bad">${icon('alert')}</span><div><h2>Multa, juros e ajuste por forma de pagamento</h2><p>Regras versionadas: cada mensalidade guarda a versão de quando foi criada.</p></div>
          <button class="btn sm" data-billing-rules data-edit>${icon('edit')} Editar regras e simular</button></div>
        ${mensPolicySummary()}</article>

      <article class="panel ms-card ms-card-wide"><div class="ms-card-head"><span class="ms-ic">${icon('whatsapp')}</span><div><h2>Mensagens de WhatsApp</h2><p>Lembretes automáticos (Arko), mensagens do botão WhatsApp em Cobranças e aceites agora ficam em <b>Finanças → Mensageria</b>.</p></div>
          <button class="btn sm" data-act="ms-go-messaging">${icon('whatsapp')} Abrir Mensageria</button></div></article>
    </div>
    <div class="ms-savebar"><span class="hint" id="msCfgState">${MENS.settings ? 'Configurações salvas no Huddle.' : 'Ainda não salvas: valem os padrões acima.'}</span>
      <button class="btn" data-act="ms-cfg-reset" ${dis}>Desfazer alterações</button><button class="btn primary" data-act="ms-cfg-save" data-edit ${dis}>${icon('check')} Salvar configurações</button></div>
  </section>`;
}
// Mensagens do botão WhatsApp em Cobranças (envio manual). Editadas em Finanças → Mensageria; gravadas em billing_settings.
function mensWaCard(d, dis) {
  const vars = ['{nome}', '{assunto}', '{venceu}', '{dias}', '{valor}', '{pix}', '{mes}', '{atleta}', '{vencimento}', '{quando}', '{link}'];
  const demoRow = { a: { name: 'Ana Exemplo' }, minor: true, payer: 'Marcos Exemplo' };
  const demoLate = { kind: 'mensalidade', reference_month: '2027-03-01', due_date: (() => { const t = new Date(Date.parse(`${mensToday()}T12:00:00Z`) - 12 * 864e5); return t.toISOString().slice(0, 10); })(), value_cents: 18990, status: 'OVERDUE' };
  const preview = tpl => { const keep = MENS.settings; MENS.settings = { ...d, wa_overdue: tpl, wa_reminder: tpl }; const t = mensMessage(demoLate, demoRow, { payload: '00020101021226…(código Pix)…6304ABCD', valueCents: 19569 }); MENS.settings = keep; return t; };
  return `<article class="panel ms-card ms-card-wide"><div class="ms-card-head"><span class="ms-ic">${icon('whatsapp')}</span><div><h2>Mensagens manuais de WhatsApp</h2><p>Texto do botão “WhatsApp” em Mensalidades → Cobranças. Use as variáveis: ${vars.map(v => `<code>${v}</code>`).join(' ')}</p></div></div>
        <div class="ms-msg-grid">
          <div class="field"><label for="msWaLate">Inadimplente (com Pix Copia e Cola)</label><textarea class="input" id="msWaLate" rows="6" data-ms-cfg="wa_overdue" ${dis}>${esc(d.wa_overdue)}</textarea></div>
          <div class="ms-wa-preview"><span>Prévia</span><div class="ms-bubble" id="msWaLatePrev">${esc(preview(d.wa_overdue)).replace(/\n/g, '<br>')}</div></div>
          <div class="field"><label for="msWaLink">Inadimplente sem Pix disponível (vai o link de pagamento)</label><textarea class="input" id="msWaLink" rows="4" data-ms-cfg="wa_overdue_link" ${dis}>${esc(d.wa_overdue_link)}</textarea></div>
          <div class="ms-wa-preview"><span>Quando acontece</span><div class="hint">Cartão recorrente que falhou (o Asaas não gera Pix para cobrança de cartão) e débito de 2026 cujo Pix ainda não foi gerado na rematrícula: a mensagem leva o link.</div></div>
          <div class="field"><label for="msWaSoonPix">A vencer, com o Pix Copia e Cola (mensalidade por Pix)</label><textarea class="input" id="msWaSoonPix" rows="5" data-ms-cfg="wa_reminder_pix" ${dis}>${esc(d.wa_reminder_pix)}</textarea></div>
          <div class="ms-wa-preview"><span>Quando acontece</span><div class="hint">Mensalidade ainda em dia paga por Pix: o código é o mesmo que o Asaas gerou na criação da cobrança.</div></div>
          <div class="field"><label for="msWaSoon">A vencer, sem Pix (cartão ou Pix indisponível: vai o link)</label><textarea class="input" id="msWaSoon" rows="4" data-ms-cfg="wa_reminder" ${dis}>${esc(d.wa_reminder)}</textarea></div>
          <div class="ms-wa-preview"><span>Prévia</span><div class="ms-bubble" id="msWaSoonPrev">${esc(mensMessage({ ...demoLate, status: 'PENDING', due_date: new Date(Date.parse(`${mensToday()}T12:00:00Z`) + 3 * 864e5).toISOString().slice(0, 10) }, demoRow, null)).replace(/\n/g, '<br>')}</div></div>
        </div></article>`;
}
function mensCfgRead() {
  const d = mensCfgDraft(), num = v => Number(String(v).replace(/\./g, '').replace(',', '.'));
  const errors = [];
  if (!(Number.isInteger(Number(d.due_day)) && d.due_day >= 1 && d.due_day <= 28)) errors.push('O vencimento padrão deve ser um dia entre 1 e 28.');
  if (!d.wa_overdue.includes('{pix}')) errors.push('A mensagem de inadimplente precisa da variável {pix} (o código Pix Copia e Cola).');
  return { d, errors, num };
}
document.addEventListener('input', e => {
  const k = e.target.dataset?.msCfg; if (!k || !['billing', 'messaging'].includes(S.page)) return;
  const d = mensCfgDraft(), t = e.target, val = t.type === 'checkbox' ? t.checked : t.value;
  const num = v => Number(String(v).replace(/\./g, '').replace(',', '.'));
  if (k === 'due_day') d.due_day = Number(val);
  else d[k] = val;
  if (k === 'wa_overdue' || k === 'wa_reminder') {
    const keep = MENS.settings; MENS.settings = { ...d };
    const row = { a: { name: 'Ana Exemplo' }, minor: true, payer: 'Marcos Exemplo' };
    const late = { kind: 'mensalidade', reference_month: '2027-03-01', due_date: new Date(Date.parse(`${mensToday()}T12:00:00Z`) - 12 * 864e5).toISOString().slice(0, 10), value_cents: 18990, status: 'OVERDUE' };
    const soon = { ...late, status: 'PENDING', due_date: new Date(Date.parse(`${mensToday()}T12:00:00Z`) + 3 * 864e5).toISOString().slice(0, 10) };
    $('#msWaLatePrev').innerHTML = esc(mensMessage(late, row, { payload: '00020101021226…(código Pix)…6304ABCD', valueCents: 19569 })).replace(/\n/g, '<br>');
    $('#msWaSoonPrev').innerHTML = esc(mensMessage(soon, row, null)).replace(/\n/g, '<br>');
    MENS.settings = keep;
  }
});
async function mensCfgSave(el) {
  const { d, errors } = mensCfgRead();
  if (errors.length) return toast(errors[0], true);
  loadingBtn(el, true);
  try {
    const { data, error } = await financeDbClient().rpc('billing_settings_save', { p_settings: d });
    if (error) throw error;
    MENS.settings = data || structuredClone(d); MENS_CFG.draft = null; toast('Configurações salvas.'); render();
  } catch (e) { toast(`Não foi possível salvar: ${e.message}`, true); }
  loadingBtn(el, false);
}

/* ─── Planos (por equipe) ─── */
const mensPlanSeason = () => MENS_CFG.season || Math.max(SEASON.year, SEASON.currentYear || 0, 2027);
async function mensPlansLoad(season, force = false) {
  if (MENS_CFG.plansLoading || (MENS_CFG.plans[season] && !force)) return;
  MENS_CFG.plansLoading = true; MENS_CFG.plansError = '';
  try {
    const [{ data, error }, occ] = await Promise.all([financeDbClient().rpc('billing_plans_list', { p_season: season }),
      financeDbClient().rpc('billing_team_day_load', { p_season: season }).then(r => r, () => ({}))]);
    if (error) throw error;
    MENS_CFG.plans[season] = (data || []).map(mensPlanFromRow);
    MENS_CFG.load[season] = occ?.error ? null : occ?.data || null; // vagas e previstos (migração 111); sem ela, a tela segue sem os números
  } catch (e) { MENS_CFG.plansError = e.message; MENS_CFG.plans[season] = mensPlansFromTeams(); }
  MENS_CFG.plansLoading = false;
  if (S.page === 'billing' && MV.tab === 'plans') render();
}
function mensPlanFromRow(o) {
  const freq = Number(String(o.freq || '').match(/\d/)?.[0]) || MensCore.parseDays(o.days).length || 1;
  return { key: o.key, team_id: o.team_id, label: o.label, freq, days: Array.isArray(o.weekdays) && o.weekdays.length ? o.weekdays.map(Number) : MensCore.parseDays(o.days), time: o.time_label || '', cents: o.fee_cents, active: o.is_active !== false, location: o.location || '', note: o.note || '', athletes: o.athletes ?? null,
    locked: !!o.locked, reenrollSeason: !!o.reenroll_season, enrollSeason: !!o.enroll_season, _orig: { freq, cents: o.fee_cents }, _dirty: false };
}
// Sem a tabela de planos (prévia, ou antes da migração): monta a partir dos planos e da grade de cada equipe
function mensPlansFromTeams() {
  return TEAMS.filter(t => t.active !== false).flatMap(t => plansOfTeam(t.id).map(p => {
    const days = (t.schedule || []).map(s => s.day).slice(0, p.days);
    const s0 = (t.schedule || [])[0];
    return { key: null, team_id: t.id, label: t.name, freq: p.days, days, time: s0 ? `${s0.start.replace(':00', 'h').replace(':', 'h')}–${s0.end.replace(':00', 'h').replace(':', 'h')}` : '', cents: p.value, active: true, location: nucleusOf(t.n)?.venue || '', note: '', athletes: athletesOnPlan(p.id).filter(a => a.teamId === t.id).length, _dirty: false };
  }));
}
function mensPlanErrors(p, team) {
  const errs = [];
  if (!(p.freq >= 1 && p.freq <= 7)) errs.push('frequência entre 1 e 7');
  // Dias marcados = dias em que o plano pode treinar; com mais dias que a frequência, o atleta escolhe quais na matrícula
  if (p.days.length < p.freq) errs.push(`marque pelo menos ${p.freq} ${p.freq === 1 ? 'dia' : 'dias'} (marcados: ${p.days.length})`);
  if (!(p.cents >= 500)) errs.push('informe a mensalidade');
  const times = mensPlanTimes(p, team);
  const noTime = p.days.filter(d => !(times[d]?.[0] && times[d]?.[1])), badTime = p.days.filter(d => times[d]?.[0] && times[d]?.[1] && times[d][1] <= times[d][0]);
  if (noTime.length) errs.push(`informe início e término de ${noTime.map(d => MENS_WD_SHORT[d]).join(', ')}`);
  if (badTime.length) errs.push(`término antes do início em ${badTime.map(d => MENS_WD_SHORT[d]).join(', ')}`);
  const teamDays = new Set((team?.schedule || []).map(s => s.day));
  const off = p.days.filter(d => teamDays.size && !teamDays.has(d));
  return { errs, warn: off.length ? `${off.map(d => MENS_WD_SHORT[d]).join(', ')} fora da grade de treinos da equipe` : '' };
}
// Na mesma equipe, só uma opção ativa para cada número de treinos por semana: a matrícula, o chatbot, o Manager e a
// cobrança identificam o plano do atleta só por "Nx por semana" (o servidor recusa o contrário, migração 073/109).
// Para o atleta escolher o dia, marca-se mais de um dia numa opção só. Devolve { [freq]: quantas opções ativas }.
function mensPlanFreqClash(list) {
  const n = {}; list.filter(p => p.active).forEach(p => { n[p.freq] = (n[p.freq] || 0) + 1; });
  return Object.fromEntries(Object.entries(n).filter(([, c]) => c > 1));
}
const mensPlanClashText = (freq, n) => `${n} opções ligadas de ${freq}x por semana. Deixe só uma ligada: para o atleta escolher o dia, marque os dias numa opção só.`;
// Vagas e previstos (migração 111): por equipe e por plano, da mesma conta que a matrícula e a rematrícula usam
const mensTeamLoad = teamId => MENS_CFG.load[mensPlanSeason()]?.[teamId] || null;
const mensCount = (n, one, many) => `${n} ${n === 1 ? one : many}`;
function mensPrevistos(c, r) {
  const n = c + r;
  if (!n) return 'nenhum atleta previsto';
  return `${mensCount(n, 'atleta previsto', 'atletas previstos')}${r ? ` (${mensCount(c, 'confirmado', 'confirmados')}, ${mensCount(r, 'reservado', 'reservados')})` : ''}`;
}
function mensPlanCount(p) {
  const L = p.key && mensTeamLoad(p.team_id);
  if (!L) return p.athletes != null ? ` · ${mensCount(p.athletes, 'atleta', 'atletas').replace(/ /g, ' ')}` : '';
  const x = L.plans?.[p.key] || {};
  return ` · ${mensPrevistos(x.confirmed || 0, x.reserved || 0).replace(/ /g, ' ')}`; // contagem nunca quebra no meio (sem palavra sozinha na última linha)
}
// Ocupação de cada dia de treino (no canto direito do cartão, visível mesmo fechado)
function mensCapDays(t) {
  const L = mensTeamLoad(t.id);
  if (!L) return '';
  const cap = L.capacity;
  const days = Object.entries(L.free || {}).sort(([a], [b]) => ((+a + 6) % 7) - ((+b + 6) % 7)).map(([d, f]) => {
    // Pílula que se enche com a ocupação: verde; amarela com 5 vagas ou menos; vermelha com 2 ou menos (perto de fechar)
    const used = cap - f, tone = f <= 2 ? 'full' : f <= 5 ? 'low' : '';
    return `<span class="ms-cap-day ${tone}" title="${MensCore.daysText([+d])}: ${used} de ${cap} vagas ocupadas (confirmados e reservados)${f <= 0 ? ' · lotado' : ` · ${f === 1 ? '1 vaga livre' : `${f} vagas livres`}`}"><i style="width:${Math.min(100, Math.round(used / cap * 100))}%"></i><b>${MENS_WD_SHORT[d]}</b><span>${used}/${cap}</span></span>`;
  }).join('');
  return days ? `<span class="ms-cap-days">${days}</span>` : '';
}
function mensCapBar(t) {
  const L = mensTeamLoad(t.id);
  if (!L) return '';
  const cap = L.capacity, edit = canEdit('billing');
  return `<div class="ms-cap"><label class="ms-cap-in"><span>Vagas por treino</span><input class="input" type="number" min="1" max="200" inputmode="numeric" data-ms-cap="${esc(t.id)}" value="${cap}" ${edit ? '' : 'disabled'}></label>
    <button class="btn sm" data-act="ms-plan-cap-save" data-team="${esc(t.id)}" data-edit ${edit ? '' : 'disabled'}>Salvar vagas</button>
    <small class="hint">Vale para cada dia de treino da equipe. Baixar o número não tira ninguém: só deixa de entrar gente nova no treino lotado.</small></div>`;
}
async function mensCapSave(teamId, el) {
  const season = mensPlanSeason(), n = Number(document.querySelector(`[data-ms-cap="${CSS.escape(teamId)}"]`)?.value);
  if (!(n >= 1 && n <= 200)) return toast('Informe as vagas por treino (de 1 a 200).', true);
  loadingBtn(el, true);
  try {
    const { data, error } = await financeDbClient().rpc('billing_team_capacity_save', { p_season: season, p_team: teamId, p_capacity: n });
    if (error) throw error;
    MENS_CFG.load[season] = { ...(MENS_CFG.load[season] || {}), [teamId]: data };
    const full = Object.values(data?.free || {}).filter(f => f <= 0).length;
    toast(`${teamOf(teamId)?.name || 'Equipe'}: ${n} vagas por treino.${full ? ' Há treino lotado: ninguém sai, só não entra ninguém novo nele.' : ''}`);
    render();
  } catch (e) { toast(`Não foi possível salvar as vagas: ${e.message}`, true); }
  loadingBtn(el, false);
}
// Horário de cada dia marcado: início e término, no próprio seletor de dias. Lido do texto salvo (o da rematrícula e do contrato);
// dia sem horário no texto vem da grade da equipe; ao salvar, o texto é refeito no mesmo formato.
function mensPlanTimes(p, team) {
  if (!p.times) {
    p.times = MensCore.parseTimes(p.time, p.days);
    p.days.forEach(d => { if (!p.times[d]) p.times[d] = mensGradeTime(team, d, p.times); });
  }
  return p.times;
}
function mensGradeTime(team, d, times = {}) {
  const s = (team?.schedule || []).find(x => x.day === d);
  if (s?.start && s?.end) return [String(s.start).slice(0, 5), String(s.end).slice(0, 5)];
  const other = Object.values(times).find(x => x?.[0] && x?.[1]);
  return other ? other.slice() : ['', ''];
}
// Seletor de dias: o dia marcado se expande num retângulo logo abaixo, com início e término (digitar ou escolher)
function mensDaySelector(p, i, team, lk, dis) {
  const times = mensPlanTimes(p, team);
  return `<div class="ms-days" role="group" aria-label="Dias e horários de treino">${MENS_WD.map(d => {
    const on = p.days.includes(d), [a, b] = times[d] || ['', ''], name = MensCore.daysText([d]);
    const grade = (team?.schedule || []).some(s => s.day === d);
    return `<div class="ms-dx${on ? ' on' : ''}${grade ? ' in-grade' : ''}${on && MENS_CFG.dayAnim === `${i}-${d}` ? ' opening' : ''}">
      <button type="button" class="ms-dx-day" data-act="ms-plan-day" data-i="${i}" data-d="${d}" aria-pressed="${on}" ${lk}>${MENS_WD_SHORT[d]}</button>
      ${on ? `<div class="ms-dx-time">
        <label><span>Início</span><input type="time" step="300" data-ms-time="${i}" data-d="${d}" data-w="0" value="${esc(a)}" aria-label="Início do treino de ${name}" ${dis}></label>
        <label><span>Término</span><input type="time" step="300" data-ms-time="${i}" data-d="${d}" data-w="1" value="${esc(b)}" aria-label="Término do treino de ${name}" ${dis}></label>
      </div>` : ''}</div>`;
  }).join('')}</div>`;
}
// Linha de ajuda do plano: dias fixos ou "o atleta escolhe N entre ..."


function mensPlanHint(p) {
  if (p.days.length <= p.freq) return `Dias fixos: ${MensCore.daysText(p.days).toLowerCase()}`;
  return `O atleta escolhe ${p.freq} entre ${MensCore.daysText(p.days).toLowerCase().replace(/ e ([^ ]+)$/, ' ou $1')}`;
}
function mensPlansTab() {
  const season = mensPlanSeason(); mensPlansLoad(season);
  const plans = MENS_CFG.plans[season], edit = canEdit('billing'), dis = edit ? '' : 'disabled';
  const seasons = [...new Set([SEASON.year, SEASON.currentYear, ...(SEASON.years || []), season, SEASON.year + 1])].filter(Boolean).sort();
  if (!plans) return '<div class="panel panel-pad muted">Carregando os planos…</div>';
  const teams = TEAMS.filter(t => t.active !== false || plans.some(p => p.team_id === t.id)).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const card = t => {
    const list = plans.map((p, i) => ({ p, i })).filter(x => x.p.team_id === t.id).sort((a, b) => a.p.freq - b.p.freq);
    const grade = (t.schedule || []).map(s => `${MENS_WD_SHORT[s.day]} ${s.start}`).join(' · ') || 'Sem grade cadastrada';
    const dirty = list.some(x => x.p._dirty), open = MENS_CFG.open.has(t.id) || dirty;
    const prices = list.filter(x => x.p.active).map(x => `${x.p.freq}x ${money(x.p.cents)}`).join(' · ');
    const clash = mensPlanFreqClash(list.map(x => x.p));
    return `<article class="panel ms-plan ${open ? 'is-open' : ''}">
      <button type="button" class="ms-plan-head" data-act="ms-plan-toggle" data-team="${esc(t.id)}" aria-expanded="${open}">
        ${(n => `<span class="ms-plan-count${n ? '' : ' zero'}" title="${n === 1 ? '1 atleta ativo' : `${n} atletas ativos`} na equipe">${n}</span>`)(ATHLETES.filter(a => a.active && a.teamId === t.id).length)}
        <div><h3>${esc(t.name)}${dirty ? ' <span class="tag nodot st-warn">Não salvo</span>' : ''}</h3><small>${t.n ? nTag(t.n) : ''} ${esc(mensCoachIds(t).map(mensCoachName).filter(Boolean).join(', ') || 'Sem técnico')} · Grade: ${esc(grade)}</small>${(L => L ? `<small class="ms-plan-occ">${esc(mensPrevistos(L.confirmed || 0, L.reserved || 0))} · ${L.capacity} vagas por treino${Object.values(L.free || {}).some(f => f <= 0) ? ' · <b class="ms-occ-full">treino lotado</b>' : ''}</small>` : '')(mensTeamLoad(t.id))}</div>
        <span class="ms-plan-right"><span class="ms-plan-sum">${prices || '<span class="muted">Sem planos</span>'}</span>${mensCapDays(t)}</span>${icon('right')}</button>
      ${open ? `<div class="ms-plan-body">${mensCapBar(t)}<div class="table-wrap"><table class="ms-plan-table"><thead><tr><th>Frequência</th><th>Dias e horários</th><th class="num" title="Valor com desconto de pontualidade (pago até o vencimento)">Mensalidade em dia</th><th>Ativo</th><th></th></tr></thead><tbody>
        ${list.map(({ p, i }) => { const v = mensPlanErrors(p, t), lk = p.locked ? 'disabled' : dis;
          if (p.active && clash[p.freq]) v.errs.push(mensPlanClashText(p.freq, clash[p.freq])); return `<tr class="${v.errs.length ? 'has-err' : ''} ${p.locked ? 'is-locked' : ''} ${p.active ? '' : 'is-inactive'}">
          <td><select class="select" data-ms-plan="${i}" data-k="freq" ${lk}>${[1, 2, 3, 4, 5].map(n => `<option value="${n}" ${p.freq === n ? 'selected' : ''}>${n}x por semana</option>`).join('')}</select></td>
          <td>${mensDaySelector(p, i, t, lk, dis)}
            ${p.locked ? '<small class="ms-warn">Escolhido na rematrícula: preço, dias e frequência travados.</small>' : ''}
            ${v.errs.length ? `<small class="ms-err">${esc(v.errs.join(' · '))}</small>` : v.warn ? `<small class="ms-warn">${esc(v.warn)}</small>` : `<small class="hint">${esc(mensPlanHint(p) + mensPlanCount(p))}</small>`}</td>
          <td class="num"><div class="br-input-unit ms-money"><span>R$</span><input class="input" inputmode="decimal" data-ms-plan="${i}" data-k="cents" value="${esc(p.cents ? (p.cents / 100).toFixed(2).replace('.', ',') : '')}" ${lk}></div>${p.cents ? `<small class="hint ms-full" title="Valor integral, cobrado de quem paga depois do vencimento (contrato, cláusula 4.2)">em atraso: ${money(Math.round(p.cents * (100 + (MENS_CFG.policy?.punctuality || MENS_PUNCTUALITY)) / 100))}</small>` : ''}</td>
          <td class="ms-col-active"><label class="toggle" title="${p.active ? 'Plano ativo: aparece na matrícula e na rematrícula' : 'Plano desativado: não aparece para novas escolhas'}"><input type="checkbox" data-ms-plan="${i}" data-k="active" ${p.active ? 'checked' : ''} ${dis} aria-label="Plano ativo"><span></span></label></td>
          <td class="row-actions">${p.key && p.athletes ? '' : `<button class="btn sm ghost" data-act="ms-plan-del" data-i="${i}" title="Remover opção" ${dis}>${icon('trash')}</button>`}</td></tr>`; }).join('') || '<tr><td colspan="5" class="muted">Nenhuma opção cadastrada para esta equipe.</td></tr>'}
        </tbody></table></div>
        <div class="ms-plan-foot"><button class="btn sm" data-act="ms-plan-add" data-team="${esc(t.id)}" data-edit ${dis}>${icon('plus')} Adicionar opção</button>${list.some(x => x.p.isNew && !x.p.active) ? '<small class="hint">Opção nova criada desativada (ciclo em rematrícula): ligue o toggle quando quiser que ela apareça para atletas e responsáveis.</small>' : ''}<span class="spacer"></span>
          ${dirty ? `<button class="btn sm ghost" data-act="ms-plan-undo" data-team="${esc(t.id)}">Desfazer</button>` : ''}<button class="btn sm primary" data-act="ms-plan-save" data-team="${esc(t.id)}" data-edit ${dirty ? '' : 'disabled'}>${icon('check')} Salvar ${esc(t.name)}</button></div></div>` : ''}
    </article>`;
  };
  const total = plans.filter(p => p.active).length;
  return `<section class="ms-plans">
    <div class="panel ms-plans-head"><div><h2>Planos ${season}</h2><p>Para cada equipe: quantas vezes por semana, em quais dias, em que horário e por quanto. É o que aparece na matrícula, na rematrícula, no contrato e no cálculo das mensalidades. Marque mais dias que a frequência para o atleta escolher em quais vai treinar (ex.: 1x com segunda, quarta e sábado marcados).</p></div>
      <div class="ms-head-actions"><div class="seg" role="group" aria-label="Ciclo">${seasons.map(y => `<button class="${y === season ? 'on' : ''}" data-act="ms-plan-season" data-y="${y}">${y}</button>`).join('')}</div>
      <button class="btn primary" data-act="ms-plan-new" data-edit ${dis}>${icon('plus')} Novo plano</button></div></div>
    ${MENS_CFG.plansError ? `<div class="banner note">${icon('info')}<span>Planos montados a partir das equipes (${esc(MENS_CFG.plansError)}). Salvar fica disponível depois da migração 073.</span></div>` : ''}
    <div class="ms-plans-meta"><span>${teams.length} equipe(s) · ${total} opção(ões) ativa(s)</span>
      <span class="hint ms-sync">${plans.some(p => p.enrollSeason) ? `Planos de ${season} = os da matrícula de novos atletas: salvar atualiza o Manager App, o chatbot, a matrícula e o plano dos atletas da equipe.` : `Planos de ${season}: valem para a matrícula a partir da virada do ciclo (use “Sincronizar” em 1º de dezembro).`}</span>
      <button class="btn sm" data-act="ms-plan-sync" data-edit ${dis} title="Reaplica os planos do ciclo da matrícula em todas as equipes (Manager App, chatbot, matrícula e atletas)">${icon('refresh')} Sincronizar</button><button class="btn sm ghost" data-act="ms-plan-expand">${MENS_CFG.open.size ? 'Recolher todas' : 'Expandir todas'}</button></div>
    ${teams.map(card).join('')}
  </section>`;
}
// Horário: guarda sem redesenhar (não perde o foco no meio da digitação) e libera o botão Salvar da equipe
document.addEventListener('input', e => {
  const i = e.target.dataset?.msTime; if (i == null || S.page !== 'billing') return;
  const p = MENS_CFG.plans[mensPlanSeason()][Number(i)], d = Number(e.target.dataset.d), team = teamOf(p.team_id);
  const tm = mensPlanTimes(p, team); tm[d] = tm[d] || ['', '']; tm[d][Number(e.target.dataset.w)] = e.target.value; p._dirty = true;
  const btn = document.querySelector(`[data-act="ms-plan-save"][data-team="${CSS.escape(p.team_id)}"]`); if (btn && canEdit('billing')) btn.disabled = false;
});
// Ao sair dos campos de horário (e não para outro deles), redesenha para mostrar erros e o aviso de não salvo
document.addEventListener('focusout', e => { if (e.target.dataset?.msTime != null && S.page === 'billing' && !e.relatedTarget?.dataset?.msTime) setTimeout(render); });
document.addEventListener('input', e => {
  const i = e.target.dataset?.msPlan; if (i == null || S.page !== 'billing') return;
  const p = MENS_CFG.plans[mensPlanSeason()][Number(i)], k = e.target.dataset.k;
  if (k === 'freq') p.freq = Number(e.target.value);
  else if (k === 'time') p.time = e.target.value;
  else if (k === 'cents') p.cents = PlanComp.priceToCents(e.target.value);
  else if (k === 'active') p.active = e.target.checked;
  p._dirty = true;
  if (k === 'freq' || k === 'active') render();
});
document.addEventListener('change', e => { if (e.target.dataset?.msPlan != null && (e.target.dataset.k === 'freq' || e.target.dataset.k === 'cents')) { MENS_CFG.plans[mensPlanSeason()][Number(e.target.dataset.msPlan)]._dirty = true; render(); } });

async function mensPlanSave(teamId, el) {
  const season = mensPlanSeason(), all = MENS_CFG.plans[season], team = teamOf(teamId), list = all.filter(p => p.team_id === teamId);
  const bad = list.map(p => [p, mensPlanErrors(p, team).errs]).find(([, errs]) => errs.length);
  if (bad) return toast(`${bad[0].freq}x por semana: ${bad[1].join(', ')}.`, true);
  const clash = Object.entries(mensPlanFreqClash(list))[0];
  if (clash) return toast(`${team?.name || 'Equipe'}: ${mensPlanClashText(clash[0], clash[1])}`, true);
  loadingBtn(el, true);
  try {
    const payload = list.map(p => ({ key: p.key, freq: p.freq, days: MensCore.planDaysText(p.days, p.freq), weekdays: p.days, time_label: MensCore.formatTimes(mensPlanTimes(p, team), p.days), fee_cents: p.cents, is_active: p.active }));
    const { data, error } = await financeDbClient().rpc('billing_plans_save', { p_season: season, p_team: teamId, p_plans: payload, p_sync_enrollment: true });
    if (error) throw error;
    MENS_CFG.plans[season] = [...all.filter(p => p.team_id !== teamId), ...(data || []).map(mensPlanFromRow)];
    toast(`Planos de ${team?.name || 'equipe'} salvos.`); render();
  } catch (e) { toast(`Não foi possível salvar: ${e.message}`, true); }
  loadingBtn(el, false);
}

// Nova opção de plano para uma equipe. No ciclo em rematrícula ela nasce desativada (não aparece para atletas e responsáveis até ligar o toggle).
function mensPlanAdd(teamId, freqWanted = 0) {
  const season = mensPlanSeason(), plans = MENS_CFG.plans[season] || [], t = teamOf(teamId); if (!t) return;
  const used = plans.filter(p => p.team_id === t.id).map(p => p.freq), freq = freqWanted || [1, 2, 3, 4, 5].find(n => !used.includes(n)) || 1;
  const inSeason = plans.some(p => p.reenrollSeason);
  plans.push({ key: null, team_id: t.id, label: t.name, freq, days: (t.schedule || []).map(s => s.day).slice(0, freq), time: '', cents: 0, active: !inSeason, isNew: true, reenrollSeason: inSeason, location: nucleusOf(t.n)?.venue || '', note: '', athletes: 0, _dirty: true });
  MENS_CFG.open.add(t.id); render();
  requestAnimationFrame(() => { const rows = document.querySelectorAll(`[data-act="ms-plan-toggle"][data-team="${t.id}"]`); rows[0]?.closest('.ms-plan')?.scrollIntoView({ block: 'center', behavior: 'smooth' }); });
}
async function mensPlanSync(el) {
  loadingBtn(el, true);
  try { const { data, error } = await financeDbClient().rpc('billing_plans_sync'); if (error) throw error;
    toast(`Planos de ${data.season} aplicados em ${data.teams} equipe(s)${data.athletes ? `; ${data.athletes} atleta(s) passaram ao novo valor` : ''}.`); delete MENS_CFG.plans[mensPlanSeason()]; render(); }
  catch (e) { toast(`Não foi possível sincronizar: ${e.message}`, true); }
  loadingBtn(el, false);
}
function mensPlanNew() {
  const teams = TEAMS.filter(t => t.active !== false).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  openDialog(dHead('Planos', 'Novo plano', `Escolha a equipe e a frequência. Os dias, o horário e o valor você completa na linha que vai aparecer na equipe, e então salva.`) + `<div class="d-body">
    <div class="field"><label for="msPnTeam">Equipe *</label><select class="select" id="msPnTeam"><option value="">Escolha a equipe…</option>${teams.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join('')}</select></div>
    <div class="field"><label for="msPnFreq">Frequência</label><select class="select" id="msPnFreq">${[1, 2, 3, 4, 5].map(n => `<option value="${n}">${n}x por semana</option>`).join('')}</select></div>
    ${(MENS_CFG.plans[mensPlanSeason()] || []).some(p => p.reenrollSeason) ? `<div class="banner note">${icon('info')}<span>O ciclo ${mensPlanSeason()} está em rematrícula: o plano novo é criado <b>desativado</b>. Ligue o toggle "Ativo" quando ele puder aparecer para atletas e responsáveis.</span></div>` : ''}
    <div class="err" id="msPnErr" role="alert"></div></div>
    <div class="d-foot"><span class="spacer"></span><button class="btn" data-act="close-dialog">Cancelar</button><button class="btn primary" id="msPnGo">${icon('plus')} Adicionar à equipe</button></div>`);
  $('#msPnGo').onclick = () => { const id = $('#msPnTeam').value; if (!id) return $('#msPnErr').textContent = 'Escolha a equipe.'; closeDialog(); mensPlanAdd(id, Number($('#msPnFreq').value)); };
}

/* ─── Ações das duas abas (chamadas pelo roteador de mens-page.js) ─── */
function mensConfigAction(a, el) {
  const season = mensPlanSeason(), plans = MENS_CFG.plans[season] || [];
  switch (a) {
    case 'ms-cfg-save': return mensCfgSave(el);
    case 'ms-cfg-reset': MENS_CFG.draft = null; return render();
    case 'ms-go-messaging': MSG.tab = 'settings'; return go('messaging');
    case 'ms-rb-retry': return mensReenrollSet(el.dataset.id, 'retry', null, el);
    case 'ms-rb-resolve': return mensReenrollResolve(el.dataset.id);
    case 'ms-plan-season': MENS_CFG.season = Number(el.dataset.y); return render();
    case 'ms-plan-toggle': { const id = el.dataset.team; MENS_CFG.open.has(id) ? MENS_CFG.open.delete(id) : MENS_CFG.open.add(id); return render(); }
    case 'ms-plan-expand': if (MENS_CFG.open.size) MENS_CFG.open.clear(); else TEAMS.forEach(t => MENS_CFG.open.add(t.id)); return render();
    case 'ms-plan-day': {
      const p = plans[Number(el.dataset.i)], d = Number(el.dataset.d), opening = !p.days.includes(d);
      const apply = () => {
        p.days = opening ? [...p.days, d] : p.days.filter(x => x !== d); p._dirty = true;
        const tm = mensPlanTimes(p, teamOf(p.team_id)); if (opening && !(tm[d]?.[0] && tm[d]?.[1])) tm[d] = mensGradeTime(teamOf(p.team_id), d, tm);
        MENS_CFG.dayAnim = opening ? `${el.dataset.i}-${d}` : null; render(); MENS_CFG.dayAnim = null; // anima só o dia que acabou de abrir
      };
      // Fechar: o horário se recolhe antes de o dia voltar a ser só o botão
      const box = el.closest('.ms-dx');
      if (!opening && box?.querySelector('.ms-dx-time') && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { box.classList.add('closing'); el.disabled = true; return setTimeout(apply, 190); }
      return apply();
    }
    case 'ms-plan-new': return mensPlanNew();
    case 'ms-plan-sync': return mensPlanSync(el);
    case 'ms-plan-add': return mensPlanAdd(el.dataset.team);
    case 'ms-plan-del': { const p = plans[Number(el.dataset.i)]; if (p.key) { p.active = false; p._dirty = true; toast('Opção desativada. Salve para confirmar.'); } else { plans.splice(Number(el.dataset.i), 1); const t = p.team_id; if (plans.some(x => x.team_id === t)) plans.find(x => x.team_id === t)._dirty = true; } return render(); }
    case 'ms-plan-undo': delete MENS_CFG.plans[season]; return render(); // recarrega do banco (ou das equipes)
    case 'ms-plan-save': return mensPlanSave(el.dataset.team, el);
    case 'ms-plan-cap-save': return mensCapSave(el.dataset.team, el);
    default: if (typeof mensReportsAction === 'function') return mensReportsAction(a, el);
  }
}
