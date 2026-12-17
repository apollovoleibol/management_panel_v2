/* Meus ganhos (migração 126): a pessoa do Marketing vê só os próprios lançamentos da Folha de pagamento,
   o pagamento do mês e as peças com valor que ainda aguardam aprovação. Dados por v2_my_earnings (só o próprio usuário). */
'use strict';

const EARN = { month: '', data: null, loading: false, error: '', key: '' };
const EARN_KIND = { piece: 'Peça', campaign: 'Campanha', extra: 'Extra', training: 'Treino', competition: 'Diária' };
const EARN_ST = { approved: ['Aprovado', 'st-ok'], pending: ['Em revisão', 'st-warn'], rejected: ['Reprovado', 'st-bad'] };

async function earnLoad(key) {
  if (EARN.loading) return;
  EARN.loading = true; EARN.error = '';
  try {
    const { data, error } = await financeDbClient().rpc('v2_my_earnings', { p_month: `${key}-01` });
    if (error) throw error;
    Object.assign(EARN, { data, key });
  } catch (e) { EARN.error = e?.message || 'Não foi possível carregar seus ganhos.'; EARN.key = key; }
  EARN.loading = false;
  if (S.page === 'earnings') render();
}

function renderEarnings() {
  if (!EARN.month) EARN.month = CUR_MONTH;
  const key = EARN.month;
  if (EARN.key !== key && !EARN.loading) earnLoad(key);
  const d = EARN.key === key ? EARN.data : null;
  const items = d?.items || [], live = items.filter(i => i.status !== 'rejected');
  const approved = live.filter(i => i.status === 'approved').reduce((n, i) => n + (i.amount_cents || 0), 0);
  const review = live.filter(i => i.status === 'pending').reduce((n, i) => n + (i.amount_cents || 0), 0);
  const waiting = d?.waiting || [], waitingSum = waiting.reduce((n, p) => n + (p.price_cents || 0), 0);
  const name = monthLabel(key), Name = name[0].toUpperCase() + name.slice(1);
  const kpi = (label, value, foot) => `<div class="kpi"><div class="kpi-label">${label}</div><div class="kpi-value">${value}</div><div class="kpi-foot">${foot}</div></div>`;
  const row = i => {
    const [st, tone] = EARN_ST[i.status] || EARN_ST.pending;
    return `<tr${i.status === 'rejected' ? ' class="muted"' : ''}><td>${fmtDate(parseYmd(String(i.date).slice(0, 10)))}</td><td>${EARN_KIND[i.kind] || i.kind}</td>
      <td>${esc(String(i.description || '').replace(/^(Peça|Campanha): /, ''))}</td><td><span class="tag nodot ${tone}">${st}</span></td><td class="num">${money(i.amount_cents || 0)}</td></tr>`;
  };
  return `<div class="page-head"><div><div class="eyebrow">Marketing · pagamento</div><h1>Meus ganhos</h1><p>Peças aprovadas com valor e campanhas encerradas entram na Folha de pagamento da Apollo. Aqui você acompanha o que já foi aprovado e pago.</p></div>
    <div class="head-actions"><select class="select ph-context" id="earnMonth" aria-label="Mês">${monthOptions(key, 12)}</select></div></div>
  ${EARN.error ? `<div class="banner warn">${icon('alert')}<span>${esc(EARN.error)}</span></div>` : ''}
  ${d && !d.pix_set ? `<div class="banner note">${icon('info')}<span>Sua chave PIX ainda não está cadastrada na folha. Envie a chave para a administração antes do fechamento do mês.</span></div>` : ''}
  <div class="grid g3 kpis mb">${kpi(`Aprovado em ${name}`, money(approved), d?.paid ? `Pago em ${fmtDate(new Date(d.paid.paid_at))}` : approved ? 'A receber no fechamento do mês' : 'Nada aprovado ainda')}
    ${kpi('Em revisão na folha', money(review), review ? 'Campanhas aguardando a administração' : 'Nada em revisão')}
    ${kpi('Peças aguardando aprovação', money(waitingSum), waiting.length ? `${waiting.length} peça(s) no Estúdio` : 'Nenhuma peça aguardando')}</div>
  <section class="panel mb"><div class="panel-head"><div><h2>Lançamentos de ${Name}</h2><div class="sub">Peça aprovada entra no mês da aprovação. Se esse mês já foi pago, vai para o mês seguinte.</div></div></div>
    ${!d ? '<div class="panel-pad muted">Carregando…</div>' : items.length ? `<div class="table-wrap"><table class="mk-tbl earn-tbl"><thead><tr><th>Data</th><th>Tipo</th><th>Descrição</th><th>Situação</th><th class="num">Valor</th></tr></thead><tbody>${items.map(row).join('')}</tbody>
      <tfoot><tr><td colspan="4"><b>${d.paid ? 'Pago' : 'Total aprovado'}</b></td><td class="num"><b>${money(d.paid ? d.paid.amount_cents : approved)}</b></td></tr></tfoot></table></div>`
      : `<div class="panel-pad">${emptyState(`Nenhum lançamento em ${name}`, 'Quando uma peça sua for aprovada com valor, ela aparece aqui.')}</div>`}</section>
  ${waiting.length ? `<section class="panel"><div class="panel-head"><div><h2>Aguardando aprovação no Estúdio</h2><div class="sub">Entram na folha quando a administração aprovar.</div></div></div>
    <div class="table-wrap"><table class="mk-tbl earn-tbl"><thead><tr><th>Enviada em</th><th>Peça</th><th class="num">Valor</th></tr></thead><tbody>${waiting.map(p => `<tr><td>${p.submitted_at ? fmtDate(new Date(p.submitted_at)) : '—'}</td><td>${esc(p.title)}</td><td class="num">${money(p.price_cents || 0)}</td></tr>`).join('')}</tbody></table></div></section>` : ''}`;
}
document.addEventListener('change', e => { if (e.target.id === 'earnMonth') { EARN.month = e.target.value; render(); } });
