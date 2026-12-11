/* Folha dos técnicos · Bonificação (migração 085).
   Mostra, no fechamento do mês, cada critério com a regra, o resultado e o percentual, para ninguém ter dúvida.
   O cálculo é do servidor (coach_bonus); aqui só se lê e se mostra. Mês pago mostra o que foi congelado no pagamento. */
'use strict';
const PAY_BONUS = {}; // `${coach}|${yyyy-mm}` → resposta de coach_bonus
const PAY_BONUS_LOADING = new Set();
const pbPct = n => `${Number(n || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
const pbNum = n => Number(n || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const pbDate = s => String(s).split('-').reverse().slice(0, 2).join('/');

// Bônus de um técnico no mês, para a lista e o total (base = horas de treino aprovadas da tela)
function payBonusOf(cid, key, trainBase, paid) {
  const b = PAY_BONUS[`${cid}|${key}`];
  if (!b) return null;
  const cents = paid ? Number(b.bonus_cents || 0) : (b.applies && b.closed ? Math.round(trainBase * Number(b.final_pct || 0) / 100) : 0);
  return { b, cents, pct: Number(b.final_pct || 0) };
}

const PAY_BONUS_FAIL = new Set(); // falhou uma vez: não tenta de novo sozinho (evita laço), só depois de "Bonificação" salva ou recarregar

async function payBonusFetch(cid, key) {
  const k = `${cid}|${key}`;
  try {
    const { data, error } = await financeDbClient().rpc('coach_bonus', { p_coach: cid, p_month: `${key}-01` });
    if (error || !data) throw error || new Error('sem resposta');
    PAY_BONUS[k] = data; PAY_BONUS_FAIL.delete(k); return true;
  } catch (e) { PAY_BONUS_FAIL.add(k); console.warn('Bonificação indisponível', e?.message || e); return false; }
}

// Busca o mês de todos os técnicos uma vez. Só repinta quando chega dado novo; com janela aberta, atualiza só o painel da bonificação
async function payBonusEnsure(key) {
  if (typeof financeDbClient !== 'function' || !Array.isArray(COACHES)) return;
  const missing = COACHES.filter(c => { const k = `${c.id}|${key}`; return !PAY_BONUS[k] && !PAY_BONUS_FAIL.has(k) && !PAY_BONUS_LOADING.has(k); });
  if (!missing.length) return;
  missing.forEach(c => PAY_BONUS_LOADING.add(`${c.id}|${key}`));
  const results = await Promise.all(missing.map(async c => { const ok = await payBonusFetch(c.id, key); PAY_BONUS_LOADING.delete(`${c.id}|${key}`); return ok; }));
  if (!results.some(Boolean) || S.page !== 'payments' || S.pay.month !== key) return;
  const slot = document.getElementById('pbSlot'), dlg = document.getElementById('dlg');
  if (slot && dlg?._pr) slot.innerHTML = payBonusPanel(payCoach(dlg._pr.cid, key));   // janela de revisão aberta: sem perder as marcações
  else if (!document.querySelector('dialog[open]')) render();
}
const payBonusReset = () => { Object.keys(PAY_BONUS).forEach(k => delete PAY_BONUS[k]); PAY_BONUS_FAIL.clear(); };

function payBonusStatus(b) {
  if (!b.applies) return ['Vale a partir de ' + String(b.effective_from).split('-').reverse().join('/'), ''];
  if (b.frozen) return ['Congelado no pagamento', 'st-ok'];
  if (!b.closed) return ['Provisório: o mês ainda não terminou', 'st-info'];
  return ['Provisório até registrar o pagamento', 'st-warn'];
}

function payBonusPanel(r) {
  const b = PAY_BONUS[`${r.c.id}|${r.key}`];
  if (!b) return `<h3 class="pr-sec">Bonificação</h3><p class="hint">${PAY_BONUS_FAIL.has(`${r.c.id}|${r.key}`) ? 'Bonificação indisponível agora. Recarregue a página para tentar de novo; o pagamento de meses a partir de fevereiro de 2027 fica bloqueado até a bonificação carregar.' : 'Carregando a bonificação do mês…'}</p>`;
  const [status, tone] = payBonusStatus(b), ru = b.rules, ca = b.calls, pr = b.presence, ev = b.evaluation, su = b.substitutions;
  const base = r.sum(r.trainings), cents = r.paid ? b.bonus_cents : (b.applies && b.closed ? Math.round(base * b.final_pct / 100) : 0);
  const head = `<h3 class="pr-sec">Bonificação do mês <span class="tag ${tone} nodot">${status}</span></h3>`;
  if (!b.applies) return `${head}<p class="hint">A bonificação dos técnicos vale para os meses a partir de ${String(b.effective_from).split('-').reverse().join('/')}.</p>`;
  const row = (title, rule, result, pct, met, extra = '') => `<div class="pb-row ${met ? 'is-met' : ''}">
    <div class="pb-main"><b>${title}</b><small>${rule}</small>${extra}</div>
    <div class="pb-res">${result}</div><div class="pb-pct ${met ? 'ok' : ''}">${met ? '+' + pbPct(pct) : '—'}</div></div>`;
  const lates = (ca.items || []).filter(i => i.state !== 'pending');
  const stl = { late: 'chamada às', missing: 'sem chamada', unverified: 'chamada sem internet: horário não confirmado' };
  const callsExtra = lates.length ? `<details class="pb-det"><summary>Ver ${lates.length} ${lates.length === 1 ? 'treino' : 'treinos'} fora do prazo</summary><ul>${lates.map(i =>
    `<li>${pbDate(i.date)} · ${esc(i.team)} (fim ${esc(i.end)}) · ${i.state === 'late' ? `${stl.late} ${esc(i.called_at)}` : stl[i.state]}</li>`).join('')}</ul></details>` : '';
  const evOff = ev.status === 'off', evFrom = String(ru.eval_first_month || '').slice(0, 7).split('-').reverse().join('/');
  const evRes = evOff ? `Começa em ${evFrom}: não vale neste mês` : ev.status === 'insufficient' ? `${ev.responses} ${ev.responses === 1 ? 'resposta' : 'respostas'}: sem nota (mínimo ${ru.eval_min_responses})`
    : `Nota ${pbNum(ev.score)} · ${ev.responses} respostas`;
  const subItems = (su.items || []).length ? `<details class="pb-det"><summary>Ver as ${su.items.length} substituições</summary><ul>${su.items.map(i => `<li>${pbDate(i.date)} · ${esc(i.team)} · ${esc(i.substitute || 'outro técnico')}</li>`).join('')}</ul></details>` : '';
  return `${head}<div class="pb">
    ${row('1 · Chamadas no prazo', `Todas as chamadas do mês feitas até ${ru.call_grace_min} min depois do fim de cada treino. Chamada feita sem internet sem horário confirmado conta como no prazo e fica sinalizada.`,
      ca.expected ? `${ca.on_time} de ${ca.expected} no prazo${ca.late ? ` · ${ca.late} atrasada(s)` : ''}${ca.missing ? ` · ${ca.missing} sem chamada` : ''}${ca.unverified ? ` · ${ca.unverified} não confirmada(s)` : ''}` : 'Nenhum treino no mês',
      ca.pct, ca.met, callsExtra)}
    ${row('2 · Presença da equipe', `Presença média do mês acima de ${ru.presence_threshold}%: +${ru.presence_pct_1}% com 1 equipe, +${ru.presence_pct_2}% com 2, +${ru.presence_pct_3}% com 3 ou mais. Conta: presentes ÷ (presentes + faltas); falta justificada e lesão ficam fora.`,
      pr.percent === null ? 'Sem chamadas no mês' : `${pbPct(pr.percent)} em ${pr.teams} ${pr.teams === 1 ? 'equipe' : 'equipes'}${pr.percent <= ru.presence_threshold ? ` (precisa passar de ${ru.presence_threshold}%)` : ''}`,
      pr.pct, pr.met, (pr.per_team || []).length > 1 ? `<small class="pb-sub">${pr.per_team.map(t => `${esc(t.team)} ${pbPct(t.percent)}`).join(' · ')}</small>` : '')}
    ${row('3 · Avaliação Mensal', `Nota de 0 a 100 (média dos 3 itens, de 0 a 5, sobre 5), de todas as respostas das equipes. De ${ru.eval_low_from} a ${ru.eval_high_above}: +${ru.eval_low_pct}%. Acima de ${ru.eval_high_above}: +${ru.eval_high_pct}%. Mínimo de ${ru.eval_min_responses} respostas.${evOff ? ` A primeira avaliação é a de ${evFrom}.` : ''}`,
      evRes, ev.pct, ev.met)}
    ${payBonusPodiumRow(r)}
    <div class="pb-row ${su.penalty ? 'is-bad' : ''}"><div class="pb-main"><b>Substituições pedidas</b><small>${su.limit} ou mais substituições pedidas pelo próprio técnico no mês fazem perder toda a bonificação, qualquer que seja o critério. Substituição lançada pela administração não conta.</small>${subItems}</div>
      <div class="pb-res">${su.count} de ${su.limit}${su.penalty ? ' · perdeu' : su.warning ? ' · atenção' : ''}</div><div class="pb-pct ${su.penalty ? 'bad' : ''}">${su.penalty ? '−' + pbPct(b.lost_pct) : '—'}</div></div>
    <div class="pb-total"><div><small>Percentual conquistado</small><strong>${pbPct(b.earned_pct)}</strong></div>${su.penalty ? `<div><small>Perdido pelas substituições</small><strong>−${pbPct(b.lost_pct)}</strong></div>` : ''}
      <div><small>Percentual final</small><strong>${pbPct(b.final_pct)}</strong></div><div><small>Base (treinos aprovados)</small><strong>${money(base)}</strong></div>
      <div class="tot"><small>Bonificação</small><strong>${b.closed || r.paid ? money(cents) : '—'}</strong></div></div></div>
    ${!b.closed && !r.paid ? `<p class="hint">A bonificação só é calculada depois do último dia do mês. Pagar antes disso fecha o mês sem bonificação.</p>` : ''}
    <details class="pb-det"><summary>Regras em vigor neste fechamento</summary><ul>
      <li>Chamada: até ${ru.call_grace_min} min depois do fim do treino · +${ru.calls_pct}%</li>
      <li>Presença: acima de ${ru.presence_threshold}% · ${ru.presence_pct_1}% / ${ru.presence_pct_2}% / ${ru.presence_pct_3}% (1 / 2 / 3+ equipes)</li>
      <li>Avaliação: de ${ru.eval_low_from} a ${ru.eval_high_above} = +${ru.eval_low_pct}%; acima de ${ru.eval_high_above} = +${ru.eval_high_pct}%; mínimo de ${ru.eval_min_responses} respostas; vale a partir de ${evFrom}; abre no dia ${ru.eval_open_day} e fecha no último dia do mês</li>
      <li>Perda: ${ru.subs_limit} ou mais substituições pedidas no mês</li>
      <li>Pódio: R$ 150 (1º), R$ 100 (2º) e R$ 50 (3º) por competição, para cada técnico da equipe, no mês em que a competição se encerra. Não depende das substituições.</li>
      <li>Base: horas de treino aprovadas × hora-aula. Diárias e extras não entram.</li></ul></details>
    ${ev.comments?.length ? `<details class="pb-det"><summary>Comentários da Avaliação Mensal (sem identificar quem escreveu)</summary><ul>${ev.comments.map(c => `<li><b>${esc(c.team)}:</b> ${esc(c.text)}</li>`).join('')}</ul></details>` : ''}`;
}

// Pódio em competições (migração 118): valor fixo, pago como lançamento da folha (revisado na lista abaixo)
function payBonusPodiumRow(r) {
  const list = r.podiums || [], val = r.sum(list), wait = list.filter(i => i.status === 'pendente').length;
  return `<div class="pb-row ${val > 0 ? 'is-met' : ''}"><div class="pb-main"><b>4 · Pódio em competições</b><small>1º, 2º ou 3º lugar na classificação geral de um torneio ou campeonato registrado no Manager App: R$ 150, R$ 100 ou R$ 50 para cada técnico da equipe, por competição. Valor fixo, fora do percentual e das substituições; entra como lançamento “Pódio” na lista abaixo.</small></div>
    <div class="pb-res">${list.length ? `${payPlural(list.length, 'pódio', 'pódios')}${wait ? ` · ${wait} para revisar` : ''}` : 'Nenhum pódio no mês'}</div><div class="pb-pct ${val > 0 ? 'ok' : ''}">${val > 0 ? '+' + money(val) : '—'}</div></div>`;
}

/* ─── Parâmetros (Huddle): dia de abertura da Avaliação Mensal e valores das regras ─── */
const PB_FIELDS = [
  ['eval_open_day', 'Avaliação Mensal abre no dia', 'Do dia 1 ao 28. Fecha sozinha no último dia do mês.', 1, 28],
  ['eval_min_responses', 'Mínimo de respostas por técnico', 'Abaixo disso o critério fica sem nota e sem bônus.', 1, 200],
  ['calls_pct', 'Chamadas no prazo (%)', '', 0, 50], ['call_grace_min', 'Prazo da chamada (min após o fim do treino)', '', 0, 180],
  ['presence_threshold', 'Presença mínima (%)', 'A média precisa passar deste valor.', 0, 100],
  ['presence_pct_1', 'Presença · 1 equipe (%)', '', 0, 50], ['presence_pct_2', 'Presença · 2 equipes (%)', '', 0, 50], ['presence_pct_3', 'Presença · 3 ou mais equipes (%)', '', 0, 50],
  ['eval_low_from', 'Nota da faixa inferior, a partir de', '', 0, 100], ['eval_low_pct', 'Faixa inferior (%)', '', 0, 50],
  ['eval_high_above', 'Nota da faixa superior, acima de', '', 0, 100], ['eval_high_pct', 'Faixa superior (%)', '', 0, 50],
  ['subs_limit', 'Substituições que zeram o bônus', 'Pedidas pelo próprio técnico, no mês.', 1, 10]
];
async function payBonusSettings() {
  const ed = canEdit('settings');
  let s; try { const { data, error } = await financeDbClient().rpc('bonus_settings_get'); if (error) throw error; s = data; } catch (e) { return toast('Não foi possível ler as regras agora.', true); }
  openDialog(dHead('Folha dos técnicos', 'Bonificação e Avaliação Mensal', 'Vale para os meses a partir de ' + String(s.effective_from).split('-').reverse().join('/') + '. Mês já pago não muda.') + `<div class="d-body"><fieldset class="plain" id="pbFields" ${ed ? '' : 'disabled'}>
    ${PB_FIELDS.map(([k, label, hint, min, max]) => `<div class="field"><label for="pb_${k}">${label}</label><input class="input" type="number" id="pb_${k}" data-k="${k}" min="${min}" max="${max}" step="1" value="${Number(s[k])}">${hint ? `<span class="hint">${hint}</span>` : ''}</div>`).join('')}
    <div class="err" id="pbErr" role="alert"></div></fieldset>${ed ? '' : '<p class="hint">Só quem edita as Configurações altera estas regras.</p>'}</div>
    <div class="d-foot"><button class="btn" data-act="close-dialog">${ed ? 'Cancelar' : 'Fechar'}</button>${ed ? '<button class="btn primary" data-act="pay-bonus-save">Salvar regras</button>' : ''}</div>`, 'drawer');
  $('#pbFields').addEventListener('input', () => { $('#dlg').dataset.dirty = '1'; });
}
async function payBonusSettingsSave() {
  if (!canEdit('settings')) return;
  const body = {}; $$('#pbFields [data-k]').forEach(i => { body[i.dataset.k] = Number(i.value); });
  const { error } = await financeDbClient().rpc('bonus_settings_save', { p_settings: body });
  if (error) { $('#pbErr').textContent = /Acesso negado/.test(error.message) ? 'Seu perfil não pode alterar as regras.' : error.message; return; }
  $('#dlg').dataset.dirty = '0'; payBonusReset(); closeDialog(); toast('Regras salvas. Valem para os próximos fechamentos.'); render();
}

// Antes de pagar: lê o bônus de novo (regra ou dado pode ter mudado). Devolve se pode seguir.
// Mês anterior a fevereiro de 2027 segue sem bônus mesmo se a leitura falhar (a migração 085 pode não estar aplicada ainda).
async function payBonusFresh(cid, key) {
  const ok = await payBonusFetch(cid, key);
  if (ok) return { ok: true, known: true };
  return key < '2027-02' ? { ok: true, known: false } : { ok: false, known: false };
}
