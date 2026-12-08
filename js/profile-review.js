/* Huddle · Dados para aprovar (migração 078).
   O atleta ou o responsável pede correção de nome, nascimento ou CPF na Área do Atleta; administração, coordenação e atendimento
   aprovam ou recusam aqui. O que muda na hora (contato, endereço, emergência, saúde) aparece só como registro. */
'use strict';
const PR = { data: null, at: 0, loading: false, missing: false };
const PR_LABELS = { full_name: 'Nome do(a) atleta', birth_date: 'Data de nascimento', cpf: 'CPF do(a) atleta', parent_name: 'Nome do(a) responsável', parent_cpf: 'CPF do(a) responsável',
  phone: 'WhatsApp do(a) atleta', email: 'E-mail', parent_phone: 'WhatsApp do(a) responsável', parent_email: 'E-mail do(a) responsável', address: 'Endereço',
  emergency_contact: 'Contato de emergência', height: 'Altura', weight: 'Peso' };
const PR_SECTIONS = { contato: 'Contato', endereco: 'Endereço', emergencia: 'Emergência', saude: 'Ficha de saúde', identificacao: 'Correção' };
const prSees = () => !S.previewRole && typeof APOLLO_AUTH !== 'undefined' && ['admin', 'coordination', 'attendance'].includes(APOLLO_AUTH.access?.role);
const prLabel = k => PR_LABELS[k] || (k.startsWith('anamnesis_') ? 'Ficha de saúde' : k);
const prVal = (k, v) => v == null || v === '' ? '—' : k === 'birth_date' ? fmtDate(parseYmd(String(v).slice(0, 10))) : String(v);

function prLoad(force = false) {
  if (!prSees() || PR.loading || PR.missing || typeof financeDbClient !== 'function') return;
  if (!force && PR.at && Date.now() - PR.at < 60000) return;
  PR.loading = true;
  Promise.resolve().then(() => financeDbClient().rpc('profile_changes_panel'))
    .then(({ data, error }) => {
      if (error) { PR.missing = /Could not find the function|PGRST202/i.test(error.message || ''); PR.data = PR.missing ? null : { error: error.message }; }
      else PR.data = data;
    }, e => { PR.data = { error: e?.message || 'Falha ao consultar' }; })
    .finally(() => { PR.loading = false; PR.at = Date.now(); if (S.page === 'overview') render(); if (document.getElementById('prDialog')) prDialog(); });
}

// Tarefa em "O que fazer agora": um pedido de correção por linha, o mais antigo primeiro
function profileReviewTasks() {
  if (!prSees()) return [];
  prLoad();
  const list = PR.data?.pending || [];
  if (!list.length) return [];
  const days = Math.floor((Date.now() - new Date(list[0].at)) / 864e5);
  return [{ n: list.length, title: 'Dados para aprovar', hint: `Correções de nome, nascimento ou CPF pedidas na Área do Atleta${days ? ` · a mais antiga há ${days} dia${days === 1 ? '' : 's'}` : ''} · Atendimento`,
    tone: days >= 3 ? 'bad' : 'warn', btn: 'Conferir', attrs: 'data-act="pr-open"' }];
}

function prWarnings(c) {
  const out = [];
  if (c.changes?.parent_name || c.changes?.parent_cpf) out.push('O acesso à Área do Atleta não muda sozinho: quem já tinha acesso continua com ele, e o(a) novo(a) responsável precisa ser convidado(a).');
  if (c.flips_age) out.push('A data nova muda a maioridade: o acesso à Área do Atleta passa do responsável para o próprio atleta (ou o contrário). Confira o vínculo da conta depois de aprovar.');
  if (c.payer_doc && c.open_subscription) out.push('Troca o CPF de quem paga e há mensalidade ativa: depois de aprovar, troque o pagador em Mensalidades (fica registrado em Falhas do servidor).');
  else if (c.payer_doc) out.push('Troca o CPF de quem paga: as próximas cobranças saem no CPF novo.');
  return out;
}
function prDialog() {
  const d = PR.data;
  if (!d || d.error) { toast(d?.error ? `Não foi possível consultar: ${d.error}` : 'Carregando…', !!d?.error); return; }
  const pend = d.pending || [], recent = (d.recent || []).filter(r => r.status !== 'pendente').slice(0, 15);
  const card = c => `<section class="pr-card"><div class="pr-top"><div><b>${esc(displayName(c.name))}</b><small class="muted">${esc(c.team || '')} · pedido por ${esc(c.by || 'Área do Atleta')} em ${esc(new Date(c.at).toLocaleDateString('pt-BR'))}</small></div></div>
    <table class="pr-table"><thead><tr><th>Campo</th><th>Hoje</th><th>Pedido</th></tr></thead><tbody>${Object.entries(c.changes || {}).map(([k, v]) => `<tr><td>${esc(prLabel(k))}</td><td>${esc(prVal(k, c.current && k in c.current ? c.current[k] : v.de))}</td><td><b>${esc(prVal(k, v.para))}</b></td></tr>`).join('')}</tbody></table>
    ${c.stale ? `<div class="banner bad">O cadastro mudou desde o pedido (${esc(c.stale)}), provavelmente pela rematrícula. Recuse e peça para enviar de novo.</div>` : prWarnings(c).map(w => `<div class="banner warn">${esc(w)}</div>`).join('')}
    <div class="field"><label for="prNote${c.id}">Resposta para o atleta ou responsável (obrigatória para recusar)</label><textarea class="input" id="prNote${c.id}" rows="2" maxlength="300" placeholder="Ex.: envie a certidão de nascimento pelo WhatsApp da secretaria"></textarea></div>
    <div class="pr-actions"><button class="btn" data-act="pr-reject" data-id="${c.id}">Recusar</button>${c.stale ? '' : `<button class="btn primary" data-act="pr-approve" data-id="${c.id}">Aprovar e atualizar o cadastro</button>`}</div></section>`;
  const body = `${pend.length ? pend.map(card).join('') : '<p class="muted">Nenhuma correção aguardando.</p>'}
    ${recent.length ? `<h3 class="mt">Últimos 30 dias</h3><ul class="health-list">${recent.map(r => `<li><b>${esc(displayName(r.name))}</b> · ${esc(PR_SECTIONS[r.section] || r.section)}${r.status === 'aplicado' ? ' atualizado na Área do Atleta' : r.status === 'aprovado' ? ' aprovado' : ' recusado'}
      <span class="muted small">· ${esc([...new Set((r.fields || []).map(prLabel))].join(', '))} · ${esc(r.by || '')} · ${esc(new Date(r.at).toLocaleDateString('pt-BR'))}</span></li>`).join('')}</ul>` : ''}`;
  openDialog(`<div id="prDialog">${dHead('Cadastro', 'Dados para aprovar', 'Pedido feito na Área do Atleta; o cadastro só muda quando alguém aprova')}<div class="d-body">${body}</div></div>`);
}
async function prReview(id, approve) {
  const note = (document.getElementById('prNote' + id)?.value || '').trim();
  if (!approve && !note) { toast('Escreva o motivo da recusa: o atleta ou o responsável vê esta resposta.', true); document.getElementById('prNote' + id)?.focus(); return; }
  if (approve && !(await confirmBox({ title: 'Aprovar a correção?', text: 'O cadastro do atleta muda agora. Confira os dados com um documento antes de aprovar.', ok: 'Aprovar' }))) return;
  try {
    const { data, error } = await financeDbClient().rpc('profile_change_review', { p_id: Number(id), p_approve: approve, p_note: note || null });
    if (error) throw error;
    toast(approve ? (data?.open_subscription ? 'Aprovado. Troque o pagador da mensalidade em Mensalidades.' : 'Aprovado e cadastro atualizado.') : 'Recusado. O motivo aparece na Área do Atleta.', !!data?.open_subscription);
    prLoad(true);
  } catch (e) { toast(`Não foi possível ${approve ? 'aprovar' : 'recusar'}: ${e.message || e}`, true); }
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act^="pr-"]');
  if (!el) return;
  if (el.dataset.act === 'pr-open') { prLoad(true); return prDialog(); }
  if (el.dataset.act === 'pr-approve') return prReview(el.dataset.id, true);
  if (el.dataset.act === 'pr-reject') return prReview(el.dataset.id, false);
});
