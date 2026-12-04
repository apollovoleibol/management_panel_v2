/* Mensalidades · abas Configurações e Planos.
   Configurações: vencimento padrão, bonificação por pagamento em dia, mensagens de WhatsApp (billing_settings, migração 073)
   e o resumo de multa, juros e ajustes por forma (política versionada já existente: billing_policy_versions → billing-rules-ui.js).
   Planos: por equipe e ciclo, cada opção de frequência semanal com os dias, o horário e a mensalidade (reenroll_offers, a mesma
   tabela que a rematrícula e o contrato 2027 já leem; ao salvar, o servidor também atualiza teams.available_payment_plans). */
'use strict';

const MENS_CFG = { draft: null, saving: false, policy: null, policyLoading: false, policyError: '', season: null, plans: {}, plansLoading: false, plansError: '', open: new Set() };
const MENS_WD = [1, 2, 3, 4, 5, 6, 0]; // segunda → domingo
const MENS_WD_SHORT = { 0: 'Dom', 1: 'Seg', 2: 'Ter', 3: 'Qua', 4: 'Qui', 5: 'Sex', 6: 'Sáb' };

/* ─── Configurações ─── */
function mensCfgDraft() { if (!MENS_CFG.draft) MENS_CFG.draft = structuredClone(mensSettings()); return MENS_CFG.draft; }
async function mensPolicyLoad() {
  if (MENS_CFG.policyLoading || MENS_CFG.policy) return;
  MENS_CFG.policyLoading = true;
  try { MENS_CFG.policy = await billingRulesLoad(); MENS_CFG.policyError = ''; } catch (e) { MENS_CFG.policyError = e.message; }
  MENS_CFG.policyLoading = false;
  if (S.page === 'billing' && MV.tab === 'settings') render();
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
function mensBonusExample(d) {
  const base = 18990, b = d.bonus;
  if (!b.enabled || !(b.value > 0)) return 'Sem bonificação: o valor é o mesmo até o vencimento.';
  const off = b.type === 'FIXED' ? Math.round(b.value) : Math.round(base * b.value / 100);
  const last = Number(d.due_day) - Number(b.days_before || 0);
  return `Exemplo: mensalidade de ${money(base)} com vencimento no dia ${d.due_day} → paga <b>${money(base - off)}</b> se pagar até o dia ${last}${b.days_before ? ` (${b.days_before} dia(s) antes do vencimento)` : ''}. Depois disso, o valor cheio.`;
}
function mensSettingsTab() {
  mensPolicyLoad();
  const d = mensCfgDraft(), edit = canEdit('billing'), dis = edit ? '' : 'disabled';
  const vars = ['{nome}', '{assunto}', '{venceu}', '{dias}', '{valor}', '{pix}', '{mes}', '{atleta}', '{vencimento}', '{quando}', '{link}'];
  const demoRow = { a: { name: 'Ana Exemplo' }, minor: true, payer: 'Marcos Exemplo' };
  const demoLate = { kind: 'mensalidade', reference_month: '2027-03-01', due_date: (() => { const t = new Date(Date.parse(`${mensToday()}T12:00:00Z`) - 12 * 864e5); return t.toISOString().slice(0, 10); })(), value_cents: 18990, status: 'OVERDUE' };
  const preview = tpl => { const keep = MENS.settings; MENS.settings = { ...d, wa_overdue: tpl, wa_reminder: tpl }; const t = mensMessage(demoLate, demoRow, { payload: '00020101021226…(código Pix)…6304ABCD', valueCents: 19569 }); MENS.settings = keep; return t; };
  return `<section class="ms-cfg">
    <div class="ms-cfg-grid">
      <article class="panel ms-card"><div class="ms-card-head"><span class="ms-ic">${icon('calendar')}</span><div><h2>Vencimento padrão</h2><p>Dia sugerido para as novas mensalidades. Cada mensalidade guarda o próprio dia.</p></div></div>
        <div class="field"><label for="msDue">Vence todo dia</label><div class="br-input-unit"><input class="input" id="msDue" type="number" min="1" max="28" value="${esc(d.due_day)}" data-ms-cfg="due_day" ${dis}><span>do mês</span></div><span class="hint">Entre 1 e 28, para existir em todos os meses.</span></div></article>

      <article class="panel ms-card"><div class="ms-card-head"><span class="ms-ic is-good">${icon('star')}</span><div><h2>Bonificação por pagamento em dia</h2><p>Desconto para quem paga até o vencimento (ou alguns dias antes).</p></div></div>
        <div class="banner note ms-pending">${icon('info')}<span><b>Ainda não entra nas cobranças.</b> A regra fica salva, mas só passa a valer depois de definirmos como ela convive com o ajuste do cartão e com a multa e os juros (o cálculo de hoje zera descontos no Asaas).</span></div>
        <label class="br-toggle"><span><strong>Conceder bonificação</strong><small>Fica registrada para quando a regra for ativada.</small></span><input type="checkbox" data-ms-cfg="bonus.enabled" ${d.bonus.enabled ? 'checked' : ''} ${dis}></label>
        <div class="row3 ${d.bonus.enabled ? '' : 'is-off'}"><div class="field"><label for="msBType">Tipo</label><select class="select" id="msBType" data-ms-cfg="bonus.type" ${dis}><option value="PERCENTAGE" ${d.bonus.type === 'PERCENTAGE' ? 'selected' : ''}>Percentual (%)</option><option value="FIXED" ${d.bonus.type === 'FIXED' ? 'selected' : ''}>Valor fixo (R$)</option></select></div>
          <div class="field"><label for="msBValue">${d.bonus.type === 'FIXED' ? 'Desconto (R$)' : 'Desconto (%)'}</label><input class="input" id="msBValue" inputmode="decimal" value="${esc(d.bonus.type === 'FIXED' ? (d.bonus.value / 100).toFixed(2).replace('.', ',') : String(d.bonus.value).replace('.', ','))}" data-ms-cfg="bonus.value" ${dis}></div>
          <div class="field"><label for="msBDays">Válida até</label><select class="select" id="msBDays" data-ms-cfg="bonus.days_before" ${dis}>${[0, 1, 2, 3, 5, 7, 10].map(n => `<option value="${n}" ${Number(d.bonus.days_before) === n ? 'selected' : ''}>${n ? `${n} dia(s) antes do vencimento` : 'o dia do vencimento'}</option>`).join('')}</select></div></div>
        <p class="hint ms-bonus-ex" id="msBonusEx">${mensBonusExample(d)}</p></article>

      <article class="panel ms-card ms-card-wide"><div class="ms-card-head"><span class="ms-ic is-bad">${icon('alert')}</span><div><h2>Multa, juros e ajuste por forma de pagamento</h2><p>Regras versionadas: cada mensalidade guarda a versão de quando foi criada.</p></div>
          <button class="btn sm" data-billing-rules data-edit>${icon('edit')} Editar regras e simular</button></div>
        ${mensPolicySummary()}</article>

      <article class="panel ms-card ms-card-wide"><div class="ms-card-head"><span class="ms-ic">${icon('whatsapp')}</span><div><h2>Mensagens de WhatsApp</h2><p>Texto do botão “WhatsApp” em Cobranças. Use as variáveis: ${vars.map(v => `<code>${v}</code>`).join(' ')}</p></div></div>
        <div class="ms-msg-grid">
          <div class="field"><label for="msWaLate">Inadimplente (com Pix Copia e Cola)</label><textarea class="input" id="msWaLate" rows="6" data-ms-cfg="wa_overdue" ${dis}>${esc(d.wa_overdue)}</textarea></div>
          <div class="ms-wa-preview"><span>Prévia</span><div class="ms-bubble" id="msWaLatePrev">${esc(preview(d.wa_overdue)).replace(/\n/g, '<br>')}</div></div>
          <div class="field"><label for="msWaLink">Inadimplente sem Pix disponível (vai o link de pagamento)</label><textarea class="input" id="msWaLink" rows="4" data-ms-cfg="wa_overdue_link" ${dis}>${esc(d.wa_overdue_link)}</textarea></div>
          <div class="ms-wa-preview"><span>Quando acontece</span><div class="hint">Cartão recorrente que falhou (o Asaas não gera Pix para cobrança de cartão) e débito de 2026 cuja família ainda não gerou o Pix na rematrícula: a mensagem leva o link.</div></div>
          <div class="field"><label for="msWaSoon">A vencer (lembrete)</label><textarea class="input" id="msWaSoon" rows="4" data-ms-cfg="wa_reminder" ${dis}>${esc(d.wa_reminder)}</textarea></div>
          <div class="ms-wa-preview"><span>Prévia</span><div class="ms-bubble" id="msWaSoonPrev">${esc(mensMessage({ ...demoLate, status: 'PENDING', due_date: new Date(Date.parse(`${mensToday()}T12:00:00Z`) + 3 * 864e5).toISOString().slice(0, 10) }, demoRow, null)).replace(/\n/g, '<br>')}</div></div>
        </div></article>
    </div>
    <div class="ms-savebar"><span class="hint" id="msCfgState">${MENS.settings ? 'Configurações salvas no Huddle.' : 'Ainda não salvas: valem os padrões acima.'}</span>
      <button class="btn" data-act="ms-cfg-reset" ${dis}>Desfazer alterações</button><button class="btn primary" data-act="ms-cfg-save" data-edit ${dis}>${icon('check')} Salvar configurações</button></div>
  </section>`;
}
function mensCfgRead() {
  const d = mensCfgDraft(), num = v => Number(String(v).replace(/\./g, '').replace(',', '.'));
  const errors = [];
  if (!(Number.isInteger(Number(d.due_day)) && d.due_day >= 1 && d.due_day <= 28)) errors.push('O vencimento padrão deve ser um dia entre 1 e 28.');
  if (d.bonus.enabled) {
    if (d.bonus.type === 'PERCENTAGE' && !(d.bonus.value > 0 && d.bonus.value <= 50)) errors.push('A bonificação percentual deve ficar entre 0,01% e 50%.');
    if (d.bonus.type === 'FIXED' && !(d.bonus.value >= 1 && d.bonus.value <= 100000)) errors.push('A bonificação em reais deve ficar entre R$ 0,01 e R$ 1.000,00.');
    if (Number(d.bonus.days_before) >= Number(d.due_day)) errors.push('A bonificação não pode terminar antes do dia 1: reduza os dias de antecedência.');
  }
  if (!d.wa_overdue.includes('{pix}')) errors.push('A mensagem de inadimplente precisa da variável {pix} (o código Pix Copia e Cola).');
  return { d, errors, num };
}
document.addEventListener('input', e => {
  const k = e.target.dataset?.msCfg; if (!k || S.page !== 'billing') return;
  const d = mensCfgDraft(), t = e.target, val = t.type === 'checkbox' ? t.checked : t.value;
  const num = v => Number(String(v).replace(/\./g, '').replace(',', '.'));
  if (k === 'due_day') d.due_day = Number(val);
  else if (k === 'bonus.enabled') d.bonus.enabled = val;
  else if (k === 'bonus.type') { d.bonus.type = val; d.bonus.value = 0; }
  else if (k === 'bonus.value') d.bonus.value = d.bonus.type === 'FIXED' ? Math.round(num(val) * 100) || 0 : Math.round(num(val) * 100) / 100 || 0;
  else if (k === 'bonus.days_before') d.bonus.days_before = Number(val);
  else d[k] = val;
  if (k === 'bonus.enabled' || k === 'bonus.type') return render();
  const ex = $('#msBonusEx'); if (ex) ex.innerHTML = mensBonusExample(d);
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
    const { data, error } = await financeDbClient().rpc('billing_plans_list', { p_season: season });
    if (error) throw error;
    MENS_CFG.plans[season] = (data || []).map(mensPlanFromRow);
  } catch (e) { MENS_CFG.plansError = e.message; MENS_CFG.plans[season] = mensPlansFromTeams(); }
  MENS_CFG.plansLoading = false;
  if (S.page === 'billing' && MV.tab === 'plans') render();
}
function mensPlanFromRow(o) {
  const freq = Number(String(o.freq || '').match(/\d/)?.[0]) || MensCore.parseDays(o.days).length || 1;
  return { key: o.key, team_id: o.team_id, label: o.label, freq, days: Array.isArray(o.weekdays) && o.weekdays.length ? o.weekdays.map(Number) : MensCore.parseDays(o.days), time: o.time_label || '', cents: o.fee_cents, active: o.is_active !== false, location: o.location || '', note: o.note || '', athletes: o.athletes ?? null,
    locked: !!o.locked, reenrollSeason: !!o.reenroll_season, _orig: { freq, cents: o.fee_cents }, _dirty: false };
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
  if (p.days.length !== p.freq) errs.push(`escolha ${p.freq} dia(s) da semana (marcados: ${p.days.length})`);
  if (!(p.cents >= 500)) errs.push('informe a mensalidade');
  const teamDays = new Set((team?.schedule || []).map(s => s.day));
  const off = p.days.filter(d => teamDays.size && !teamDays.has(d));
  return { errs, warn: off.length ? `${off.map(d => MENS_WD_SHORT[d]).join(', ')} fora da grade de treinos da equipe` : '' };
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
    return `<article class="panel ms-plan ${open ? 'is-open' : ''}">
      <button type="button" class="ms-plan-head" data-act="ms-plan-toggle" data-team="${esc(t.id)}" aria-expanded="${open}">
        <div><h3>${esc(t.name)}${dirty ? ' <span class="tag nodot st-warn">Não salvo</span>' : ''}</h3><small>${t.n ? nTag(t.n) : ''} ${esc(mensCoachIds(t).map(mensCoachName).filter(Boolean).join(', ') || 'Sem técnico')} · Grade: ${esc(grade)}</small></div>
        <span class="ms-plan-sum">${prices || '<span class="muted">Sem planos</span>'}</span>${icon('right')}</button>
      ${open ? `<div class="ms-plan-body"><div class="table-wrap"><table class="ms-plan-table"><thead><tr><th>Frequência</th><th>Dias de treino</th><th>Horário</th><th class="num">Mensalidade</th><th>Ativo</th><th></th></tr></thead><tbody>
        ${list.map(({ p, i }) => { const v = mensPlanErrors(p, t), lk = p.locked ? 'disabled' : dis; return `<tr class="${v.errs.length ? 'has-err' : ''} ${p.locked ? 'is-locked' : ''}">
          <td><select class="select" data-ms-plan="${i}" data-k="freq" ${lk}>${[1, 2, 3, 4, 5].map(n => `<option value="${n}" ${p.freq === n ? 'selected' : ''}>${n}x por semana</option>`).join('')}</select></td>
          <td><div class="ms-days" role="group" aria-label="Dias de treino">${MENS_WD.map(d => `<button type="button" class="${p.days.includes(d) ? 'on' : ''} ${(t.schedule || []).some(s => s.day === d) ? 'in-grade' : ''}" data-act="ms-plan-day" data-i="${i}" data-d="${d}" aria-pressed="${p.days.includes(d)}" ${lk}>${MENS_WD_SHORT[d]}</button>`).join('')}</div>
            ${p.locked ? '<small class="ms-warn">Escolhido na rematrícula: preço, dias e frequência travados.</small>' : ''}
            ${v.errs.length ? `<small class="ms-err">${esc(v.errs.join(' · '))}</small>` : v.warn ? `<small class="ms-warn">${esc(v.warn)}</small>` : `<small class="hint">${esc(MensCore.daysText(p.days))}${p.athletes != null ? ` · ${p.athletes} atleta(s)` : ''}</small>`}</td>
          <td><input class="input" data-ms-plan="${i}" data-k="time" value="${esc(p.time)}" placeholder="18h–19h30" ${dis}></td>
          <td class="num"><div class="br-input-unit ms-money"><span>R$</span><input class="input" inputmode="decimal" data-ms-plan="${i}" data-k="cents" value="${esc(p.cents ? (p.cents / 100).toFixed(2).replace('.', ',') : '')}" ${lk}></div></td>
          <td><input type="checkbox" data-ms-plan="${i}" data-k="active" ${p.active ? 'checked' : ''} ${dis} aria-label="Plano ativo"></td>
          <td class="row-actions">${p.key && p.athletes ? '' : `<button class="btn sm ghost" data-act="ms-plan-del" data-i="${i}" title="Remover opção" ${dis}>${icon('trash')}</button>`}</td></tr>`; }).join('') || '<tr><td colspan="6" class="muted">Nenhuma opção cadastrada para esta equipe.</td></tr>'}
        </tbody></table></div>
        <div class="ms-plan-foot">${plans.some(p => p.reenrollSeason) ? `<small class="hint">Ciclo em rematrícula: novas opções entram depois do fim da rematrícula.</small>` : `<button class="btn sm" data-act="ms-plan-add" data-team="${esc(t.id)}" data-edit ${dis}>${icon('plus')} Adicionar opção</button>`}<span class="spacer"></span>
          ${dirty ? `<button class="btn sm ghost" data-act="ms-plan-undo" data-team="${esc(t.id)}">Desfazer</button>` : ''}<button class="btn sm primary" data-act="ms-plan-save" data-team="${esc(t.id)}" data-edit ${dirty ? '' : 'disabled'}>${icon('check')} Salvar ${esc(t.name)}</button></div></div>` : ''}
    </article>`;
  };
  const total = plans.filter(p => p.active).length;
  return `<section class="ms-plans">
    <div class="panel ms-plans-head"><div><h2>Planos ${season}</h2><p>Para cada equipe: quantas vezes por semana, em quais dias, em que horário e por quanto. É o que aparece na matrícula, na rematrícula, no contrato e no cálculo das mensalidades.</p></div>
      <div class="seg" role="group" aria-label="Ciclo">${seasons.map(y => `<button class="${y === season ? 'on' : ''}" data-act="ms-plan-season" data-y="${y}">${y}</button>`).join('')}</div></div>
    ${MENS_CFG.plansError ? `<div class="banner note">${icon('info')}<span>Planos montados a partir das equipes (${esc(MENS_CFG.plansError)}). Salvar fica disponível depois da migração 073.</span></div>` : ''}
    <div class="ms-plans-meta"><span>${teams.length} equipe(s) · ${total} opção(ões) ativa(s)</span>
      <label class="check-row ms-sync"><input type="checkbox" data-ms-sync ${MENS_CFG.sync ? 'checked' : ''} ${dis}> Ao salvar, usar estes planos também na matrícula de novos atletas</label><button class="btn sm ghost" data-act="ms-plan-expand">${MENS_CFG.open.size ? 'Recolher todas' : 'Expandir todas'}</button></div>
    ${teams.map(card).join('')}
  </section>`;
}
document.addEventListener('change', e => { if (e.target.matches?.('[data-ms-sync]')) MENS_CFG.sync = e.target.checked; });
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
  const freqs = list.filter(p => p.active).map(p => `${p.freq}-${[...p.days].sort().join('')}`);
  if (new Set(freqs).size !== freqs.length) return toast('Há duas opções ativas iguais (mesma frequência e mesmos dias).', true);
  loadingBtn(el, true);
  try {
    const payload = list.map(p => ({ key: p.key, freq: p.freq, days: MensCore.daysText(p.days), weekdays: p.days, time_label: p.time.trim(), fee_cents: p.cents, is_active: p.active }));
    const { data, error } = await financeDbClient().rpc('billing_plans_save', { p_season: season, p_team: teamId, p_plans: payload, p_sync_enrollment: !!MENS_CFG.sync });
    if (error) throw error;
    MENS_CFG.plans[season] = [...all.filter(p => p.team_id !== teamId), ...(data || []).map(mensPlanFromRow)];
    toast(`Planos de ${team?.name || 'equipe'} salvos.`); render();
  } catch (e) { toast(`Não foi possível salvar: ${e.message}`, true); }
  loadingBtn(el, false);
}

/* ─── Ações das duas abas (chamadas pelo roteador de mens-page.js) ─── */
function mensConfigAction(a, el) {
  const season = mensPlanSeason(), plans = MENS_CFG.plans[season] || [];
  switch (a) {
    case 'ms-cfg-save': return mensCfgSave(el);
    case 'ms-cfg-reset': MENS_CFG.draft = null; return render();
    case 'ms-plan-season': MENS_CFG.season = Number(el.dataset.y); return render();
    case 'ms-plan-toggle': { const id = el.dataset.team; MENS_CFG.open.has(id) ? MENS_CFG.open.delete(id) : MENS_CFG.open.add(id); return render(); }
    case 'ms-plan-expand': if (MENS_CFG.open.size) MENS_CFG.open.clear(); else TEAMS.forEach(t => MENS_CFG.open.add(t.id)); return render();
    case 'ms-plan-day': { const p = plans[Number(el.dataset.i)], d = Number(el.dataset.d); p.days = p.days.includes(d) ? p.days.filter(x => x !== d) : [...p.days, d]; p._dirty = true; return render(); }
    case 'ms-plan-add': { const t = teamOf(el.dataset.team), used = plans.filter(p => p.team_id === t.id).map(p => p.freq); const freq = [1, 2, 3, 4, 5].find(n => !used.includes(n)) || 1;
      plans.push({ key: null, team_id: t.id, label: t.name, freq, days: (t.schedule || []).map(s => s.day).slice(0, freq), time: '', cents: 0, active: true, location: nucleusOf(t.n)?.venue || '', note: '', athletes: 0, _dirty: true });
      MENS_CFG.open.add(t.id); return render(); }
    case 'ms-plan-del': { const p = plans[Number(el.dataset.i)]; if (p.key) { p.active = false; p._dirty = true; toast('Opção desativada. Salve para confirmar.'); } else { plans.splice(Number(el.dataset.i), 1); const t = p.team_id; if (plans.some(x => x.team_id === t)) plans.find(x => x.team_id === t)._dirty = true; } return render(); }
    case 'ms-plan-undo': delete MENS_CFG.plans[season]; return render(); // recarrega do banco (ou das equipes)
    case 'ms-plan-save': return mensPlanSave(el.dataset.team, el);
    default: if (typeof mensReportsAction === 'function') return mensReportsAction(a, el);
  }
}
