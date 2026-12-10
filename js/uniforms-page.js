/* Huddle · Uniformes (migração 079)
   A administração abre um período de encomenda (peças, tamanhos, preços, foto, tabela de medidas, encerramento e equipes),
   acompanha os pedidos (pedido → pago → em produção → pronto para retirada → entregue) e exporta para o fornecedor a grade
   de tamanhos e a lista de quem pagou. Mesma permissão de Mensalidades (administração e financeiro): o técnico não vê.
   Nada de valor fixo aqui: tudo vem do que a administração cadastra. */
'use strict';

const UNI = { periods: null, items: [], orders: [], sel: null, filter: 'todos', checked: new Set(), loading: false, error: '' };
const UNI_STATUS = {
  pedido: ['Aguardando pagamento', 'st-pendente'], pago: ['Pago', 'st-warn'], em_producao: ['Em produção', 'st-warn'],
  pronto: ['Pronto para retirada', 'st-ok'], entregue: ['Entregue', 'st-ok'], cancelado: ['Cancelado', 'st-bad'],
};
const UNI_PERIOD = { rascunho: ['Rascunho', 'st-pendente'], aberto: ['Encomendas abertas', 'st-ok'], encerrado: ['Encerrado', 'st-bad'] };
const UNI_KIND = { treino: 'Treino', jogo: 'Jogo' };
const UNI_PAID = ['pago', 'em_producao', 'pronto', 'entregue'];
const uniDb = () => financeDbClient();
const uniToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const uniDate = d => d ? new Date(`${String(d).slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR') : '—';
const uniPeriod = () => (UNI.periods || []).find(p => p.id === UNI.sel) || null;
const uniEdit = () => canEdit('uniformes');
const uniOpenNow = p => p?.status === 'aberto' && p.closes_on >= uniToday();
const uniPhoto = path => { if (!path) return ''; try { return uniDb().storage.from('uniformes').getPublicUrl(path).data.publicUrl || ''; } catch { return ''; } };
// Nome padrão "Uniformes Apollo | JAN 2027": mês (de Brasília) em que as encomendas abrem; se o mês já tiver período, ganha "(2)", "(3)"…
const UNI_MONTHS = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];
function uniAutoTitle(exceptId = null, day = uniToday()) {
  const base = `Uniformes Apollo | ${UNI_MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;
  const taken = new Set((UNI.periods || []).filter(p => p.id !== exceptId).map(p => p.title));
  let title = base;
  for (let n = 2; taken.has(title); n++) title = `${base} (${n})`;
  return title;
}
const uniTeams = ids => !ids?.length ? 'Todas as equipes' : ids.map(id => TEAMS.find(t => t.id === id)?.name || 'Equipe removida').join(', ');

async function uniLoad(keepSel = true) {
  if (UNI.loading) return;
  UNI.loading = true; UNI.error = '';
  try {
    const { data: periods, error } = await uniDb().from('uniform_periods').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    UNI.periods = periods || [];
    if (!keepSel || !UNI.periods.some(p => p.id === UNI.sel)) UNI.sel = UNI.periods[0]?.id || null;
    await uniLoadPeriod();
  } catch (e) {
    UNI.error = /uniform_periods|does not exist|schema cache/i.test(e?.message || '') ? 'A migração 079 (uniformes) ainda não foi aplicada no banco.' : (e?.message || 'Não foi possível carregar.');
  } finally { UNI.loading = false; if (S.page === 'uniformes') render(); }
}
async function uniLoadPeriod() {
  UNI.items = []; UNI.orders = []; UNI.checked.clear();
  if (!UNI.sel) return;
  const [items, orders] = await Promise.all([
    uniDb().from('uniform_items').select('*').eq('period_id', UNI.sel).order('position').order('name'),
    uniDb().rpc('uniform_panel', { p_period: UNI.sel })]);
  if (items.error) throw items.error;
  if (orders.error) throw orders.error;
  UNI.items = items.data || []; UNI.orders = orders.data || [];
}

function renderUniforms() {
  if (!UNI.periods && !UNI.loading && !UNI.error) setTimeout(() => uniLoad(), 0);
  const p = uniPeriod();
  const head = `<div class="page-head"><div><div class="eyebrow">Operação · encomendas</div><h1>Uniformes</h1>
      <p>Abra um período de encomenda, acompanhe os pedidos e envie ao fornecedor a grade de tamanhos e a lista de quem pagou.</p></div>
    <div class="head-actions">${p ? `<button class="btn" data-uni="grid" ${UNI.orders.some(o => UNI_PAID.includes(o.status)) ? '' : 'disabled'}>${icon('download')} Grade de tamanhos</button>
      <button class="btn" data-uni="paid" ${UNI.orders.some(o => UNI_PAID.includes(o.status)) ? '' : 'disabled'}>${icon('download')} Lista de quem pagou</button>` : ''}
      ${uniEdit() ? `<button class="btn primary" data-uni="period-new">${icon('plus')} Novo período</button>` : ''}</div></div>`;
  if (UNI.error) return `${head}<section class="panel">${emptyState('Uniformes indisponíveis', esc(UNI.error), `<button class="btn sm" data-uni="reload">${icon('refresh')} Tentar de novo</button>`)}</section>`;
  if (!UNI.periods) return `${head}<section class="panel"><div class="empty">${icon('refresh')}<h3>Carregando uniformes…</h3></div></section>`;
  if (!p) return `${head}<section class="panel">${emptyState('Nenhum período de encomenda', 'Enquanto não houver período aberto, a Área do Atleta mostra: “Aguarde a abertura das encomendas pela administração para fazer a compra do seu uniforme”.', uniEdit() ? `<button class="btn sm primary" data-uni="period-new">${icon('plus')} Novo período</button>` : '')}</section>`;
  return `${head}${uniPeriodTabs()}${uniPeriodPanel(p)}${uniKpis()}${uniItemsPanel(p)}${uniOrdersPanel()}`;
}
function uniPeriodTabs() {
  if (UNI.periods.length < 2) return '';
  return `<div class="chips mb" role="tablist" aria-label="Períodos de encomenda">${UNI.periods.map(p => `<button class="chip ${p.id === UNI.sel ? 'on' : ''}" role="tab" aria-selected="${p.id === UNI.sel}" data-uni="sel" data-id="${esc(p.id)}">${esc(p.title)}</button>`).join('')}</div>`;
}
function uniPeriodPanel(p) {
  const [label, cls] = uniOpenNow(p) ? UNI_PERIOD.aberto : p.status === 'aberto' ? ['Encerramento vencido', 'st-bad'] : UNI_PERIOD[p.status];
  const actions = !uniEdit() ? '' : `<button class="btn sm" data-uni="period-edit">${icon('edit')} Editar</button>${p.status === 'aberto'
    ? `<button class="btn sm danger" data-uni="period-status" data-v="encerrado">${icon('lock')} Encerrar encomendas</button>`
    : `<button class="btn sm primary" data-uni="period-status" data-v="aberto">${icon('check')} ${p.status === 'encerrado' ? 'Reabrir' : 'Abrir'} encomendas</button>`}`;
  return `<section class="panel panel-pad mb uni-period"><div class="uni-period-head"><div><h2>${esc(p.title)} <span class="tag ${cls}">${esc(label)}</span></h2>
      <p class="muted small">Encerramento em ${uniDate(p.closes_on)} · ${esc(uniTeams(p.team_ids))}</p></div><div class="uni-actions">${actions}</div></div>
    <dl class="uni-facts"><div><dt>Fornecedor</dt><dd>${esc(p.supplier || '—')}</dd></div><div><dt>Previsão de entrega</dt><dd>${p.delivery_on ? uniDate(p.delivery_on) : '—'}</dd></div>
      <div><dt>Retirada</dt><dd>${esc(p.pickup_note || 'No clube')}</dd></div></dl></section>`;
}
function uniKpis() {
  const n = s => UNI.orders.filter(o => o.status === s).length;
  const received = UNI.orders.filter(o => UNI_PAID.includes(o.status)).reduce((t, o) => t + Number(o.paid_cents ?? o.total_cents ?? 0), 0);
  const kpi = (label, value, key, foot) => `<div class="kpi click ${UNI.filter === key ? 'on' : ''}"><button class="kpi-activate" data-uni="filter" data-v="${key}" aria-pressed="${UNI.filter === key}"><span class="kpi-label">${label}</span><span class="kpi-value">${value}</span><span class="kpi-foot">${foot}</span></button></div>`;
  return `<div class="grid g4 mb">${kpi('Pagos', UNI.orders.filter(o => UNI_PAID.includes(o.status)).length, 'pagos', `${money(received)} recebidos`)}
    ${kpi('Aguardando pagamento', n('pedido'), 'pedido', 'pedido feito, Pix ou cartão em aberto')}
    ${kpi('Em produção', n('em_producao'), 'em_producao', `${n('pago')} pagos ainda não enviados`)}
    ${kpi('Prontos para retirada', n('pronto'), 'pronto', `${n('entregue')} já entregues`)}</div>`;
}
function uniItemsPanel(p) {
  const rows = UNI.items.map(it => { const src = uniPhoto(it.photo_path);
    return `<tr class="${it.active ? '' : 'muted'}"><td>${src ? `<img class="uni-thumb" src="${esc(src)}" alt="" loading="lazy" width="44" height="44">` : `<span class="uni-thumb">${icon('layers')}</span>`}</td>
      <td><b>${esc(it.name)}</b>${it.description ? `<small class="ms-sub">${esc(it.description)}</small>` : ''}</td><td>${esc(UNI_KIND[it.kind] || it.kind)}</td>
      <td>${esc((it.sizes || []).join(', '))}${it.size_chart?.rows?.length ? ' <span class="tag">medidas</span>' : ''}</td><td class="num">${money(it.price_cents)}</td>
      <td>${it.active ? '<span class="tag st-ok">À venda</span>' : '<span class="tag">Fora de venda</span>'}</td>
      <td>${uniEdit() ? `<button class="btn sm ghost" data-uni="item-edit" data-id="${esc(it.id)}">${icon('edit')} Editar</button>` : ''}</td></tr>`; }).join('');
  return `<section class="panel mb"><div class="panel-head"><h2>Peças</h2>${uniEdit() ? `<button class="btn sm" data-uni="item-new">${icon('plus')} Nova peça</button>` : ''}</div>
    ${UNI.items.length ? `<div class="table-wrap"><table><thead><tr><th></th><th>Peça</th><th>Tipo</th><th>Tamanhos</th><th class="num">Preço</th><th>Situação</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
      : emptyState('Nenhuma peça cadastrada', 'Cadastre as peças (treino ou jogo, foto, tamanhos e preço) antes de abrir as encomendas.')}</section>`;
}
function uniOrdersPanel() {
  const list = UNI.orders.filter(o => UNI.filter === 'todos' ? o.status !== 'cancelado' : UNI.filter === 'pagos' ? UNI_PAID.includes(o.status) : o.status === UNI.filter);
  const sel = list.filter(o => UNI.checked.has(o.id)), anyPaid = sel.some(o => UNI_PAID.includes(o.status));
  const filters = [['todos', 'Ativos'], ['pagos', 'Pagos'], ['pedido', 'Aguardando pagamento'], ['pago', 'Pagos, não enviados'], ['em_producao', 'Em produção'], ['pronto', 'Prontos'], ['entregue', 'Entregues'], ['cancelado', 'Cancelados']];
  const rows = list.map(o => { const [label, cls] = UNI_STATUS[o.status] || [o.status, ''];
    const when = o.delivered_at ? `entregue ${uniDate(o.delivered_at)}` : o.ready_at && o.status === 'pronto' ? `pronto ${uniDate(o.ready_at)}` : o.paid_at ? `pago ${uniDate(o.paid_at)}` : `pedido ${uniDate(o.created_at)}`;
    const diff = UNI_PAID.includes(o.status) && o.paid_cents != null && o.paid_cents !== o.total_cents ? `<small class="ms-sub">Pago ${money(o.paid_cents)}: conferir</small>` : '';
    return `<tr><td>${UNI_PAID.includes(o.status) && uniEdit() ? `<input type="checkbox" data-uni-check="${esc(o.id)}" ${UNI.checked.has(o.id) ? 'checked' : ''} aria-label="Selecionar pedido de ${esc(o.athlete_name)}">` : ''}</td>
      <td><b>${esc(displayName(o.athlete_name))}</b><small class="ms-sub">${esc(o.team_name || '')}</small></td>
      <td>${(o.items || []).map(l => `${l.quantity}× ${esc(l.name)} <b>${esc(l.size)}</b>`).join('<br>')}</td>
      <td class="num">${money(o.total_cents)}${diff}</td><td><span class="tag ${cls}">${esc(label)}</span><small class="ms-sub">${esc(when)}${o.cancel_reason ? ` · ${esc(o.cancel_reason)}` : ''}</small></td>
      <td>${o.status === 'pedido' && uniEdit() ? `<button class="btn sm ghost" data-uni="cancel" data-id="${esc(o.id)}">${icon('x')} Cancelar</button>` : ''}</td></tr>`; }).join('');
  const bulk = uniEdit() ? `<div class="uni-bulk" role="group" aria-label="Mudar situação dos pedidos selecionados"><span class="muted small">${sel.length ? `${sel.length} selecionado(s)` : 'Selecione pedidos pagos para mudar a situação'}</span>
    ${[['em_producao', 'Em produção'], ['pronto', 'Pronto para retirada'], ['entregue', 'Entregue']].map(([v, l]) => `<button class="btn sm" data-uni="status" data-v="${v}" ${anyPaid ? '' : 'disabled'}>${l}</button>`).join('')}</div>` : '';
  return `<section class="panel"><div class="panel-head"><h2>Pedidos</h2><button class="btn sm ghost" data-uni="reload">${icon('refresh')} Atualizar</button></div>
    <div class="chips mb" role="group" aria-label="Filtrar pedidos">${filters.map(([k, l]) => `<button class="chip ${UNI.filter === k ? 'on' : ''}" data-uni="filter" data-v="${k}" aria-pressed="${UNI.filter === k}">${l}</button>`).join('')}</div>${bulk}
    ${list.length ? `<div class="table-wrap"><table><thead><tr><th>${uniEdit() && list.some(o => UNI_PAID.includes(o.status)) ? `<input type="checkbox" data-uni-all aria-label="Selecionar todos os pedidos pagos da lista">` : ''}</th><th>Atleta</th><th>Peças</th><th class="num">Total</th><th>Situação</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
      : emptyState('Nenhum pedido aqui', UNI.filter === 'todos' ? 'Os pedidos feitos pela Área do Atleta aparecem aqui.' : 'Nenhum pedido nesta situação.')}</section>`;
}

/* ─── Diálogos ─── */
function uniPeriodDialog(p = null) {
  const teams = TEAMS.filter(t => t.active !== false || p?.team_ids?.includes(t.id)).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  openDialog(dHead('Uniformes', p ? 'Editar período' : 'Novo período de encomenda', 'O atleta ou responsável só compra enquanto o período estiver aberto e antes da data de encerramento.') + `<form id="uniPForm" class="d-body" novalidate>
    <div class="field"><label for="uniPTitle">Nome do período</label><input class="input" id="uniPTitle" value="${esc(p?.title || uniAutoTitle())}" readonly aria-describedby="uniPTitleHint"><span class="hint" id="uniPTitleHint">Automático, pelo mês em que as encomendas abrem.</span></div>
    <div class="row2"><div class="field"><label for="uniPClose">Encerramento das encomendas *</label><input class="input" id="uniPClose" type="date" value="${esc(p?.closes_on || '')}"></div>
      <div class="field"><label for="uniPDelivery">Previsão de entrega</label><input class="input" id="uniPDelivery" type="date" value="${esc(p?.delivery_on || '')}"><span class="hint">Data prevista para a entrega. Aparece na Área do Atleta.</span></div></div>
    <div class="field"><label for="uniPSupplier">Fornecedor</label><input class="input" id="uniPSupplier" maxlength="120" value="${esc(p?.supplier || '')}"><span class="hint">Só a administração vê.</span></div>
    <div class="field"><label for="uniPPickup">Retirada</label><input class="input" id="uniPPickup" maxlength="300" value="${esc(p?.pickup_note || '')}" placeholder="Ex.: na secretaria do núcleo, de segunda a sexta"></div>
    <fieldset class="uni-teams"><legend>Equipes que podem comprar</legend><p class="hint">Nenhuma marcada = todos os atletas ativos.</p>
      <div class="uni-team-list">${teams.map(t => `<label class="check-row"><input type="checkbox" value="${esc(t.id)}" ${p?.team_ids?.includes(t.id) ? 'checked' : ''}> ${esc(t.name)}${t.competitive ? ' <span class="tag">competitiva</span>' : ''}</label>`).join('')}</div></fieldset>
    <div class="err" id="uniPErr" role="alert"></div></form>
    <div class="d-foot"><span class="spacer"></span><button class="btn" data-act="close-dialog">Cancelar</button><button class="btn primary" data-uni="period-save" data-id="${esc(p?.id || '')}" data-edit>${icon('check')} Salvar</button></div>`, 'drawer');
}
async function uniPeriodSave(id) {
  const err = $('#uniPErr'), closes = $('#uniPClose').value, delivery = $('#uniPDelivery').value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(closes)) { err.textContent = 'Informe a data de encerramento.'; return; }
  if (delivery && !/^\d{4}-\d{2}-\d{2}$/.test(delivery)) { err.textContent = 'Data de previsão de entrega inválida.'; return; }
  if (delivery && delivery < closes) { err.textContent = 'A previsão de entrega não pode ser antes do encerramento das encomendas.'; return; }
  const row = { closes_on: closes, delivery_on: delivery || null, supplier: $('#uniPSupplier').value.trim() || null,
    pickup_note: $('#uniPPickup').value.trim() || null, team_ids: [...document.querySelectorAll('.uni-teams input:checked')].map(i => i.value) };
  if (!id) row.title = uniAutoTitle();
  const q = id ? uniDb().from('uniform_periods').update(row).eq('id', id).select('id').single() : uniDb().from('uniform_periods').insert(row).select('id').single();
  const { data, error } = await q;
  if (error) { err.textContent = error.message; return; }
  UNI.sel = data.id; closeDialog(); toast(id ? 'Período atualizado.' : 'Período criado como rascunho. Cadastre as peças e abra as encomendas.'); await uniLoad();
}
// "89,90", "1.089,90", "89.90" ou "89" → centavos (com vírgula, o ponto é de milhar; sem vírgula, ponto seguido de 1 ou 2 dígitos é decimal)
const uniCents = v => { let t = String(v || '').trim().replace(/^R\$\s*/i, '').replace(/\s/g, '');
  t = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : /^\d+\.\d{1,2}$/.test(t) ? t : t.replace(/\./g, '');
  return /^\d+(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : NaN; };
// Tabela de medidas: uma linha por tamanho, colunas separadas por ";" e a primeira linha é o cabeçalho
const uniChartText = c => c?.rows?.length ? [c.columns || [], ...c.rows].map(r => r.join('; ')).join('\n') : '';
function uniChartParse(text) {
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(l => l.split(';').map(c => c.trim().slice(0, 40)).slice(0, 8));
  if (lines.length < 2) return lines.length ? undefined : null;
  return { columns: lines[0], rows: lines.slice(1, 31) };
}
function uniItemDialog(it = null) {
  openDialog(dHead('Uniformes', it ? 'Editar peça' : 'Nova peça', 'Preço e tamanhos valem para os próximos pedidos; os já feitos guardam o preço da compra.') + `<form id="uniIForm" class="d-body" novalidate>
    <div class="row2"><div class="field"><label for="uniIName">Nome *</label><input class="input" id="uniIName" maxlength="80" value="${esc(it?.name || '')}" placeholder="Ex.: Camiseta de treino"></div>
      <div class="field"><label for="uniIKind">Tipo *</label><select class="select" id="uniIKind"><option value="treino" ${it?.kind === 'jogo' ? '' : 'selected'}>Treino</option><option value="jogo" ${it?.kind === 'jogo' ? 'selected' : ''}>Jogo</option></select></div></div>
    <div class="field"><label for="uniIDesc">Descrição</label><input class="input" id="uniIDesc" maxlength="300" value="${esc(it?.description || '')}"></div>
    <div class="row2"><div class="field"><label for="uniISizes">Tamanhos *</label><input class="input" id="uniISizes" value="${esc((it?.sizes || []).join(', '))}" placeholder="Separados por vírgula, na ordem da grade"></div>
      <div class="field"><label for="uniIPrice">Preço (R$) *</label><input class="input" id="uniIPrice" inputmode="decimal" value="${it ? (it.price_cents / 100).toFixed(2).replace('.', ',') : ''}" placeholder="0,00"></div></div>
    <div class="field"><label for="uniIChart">Tabela de medidas</label><textarea class="input" id="uniIChart" rows="5" placeholder="Tamanho; Largura (cm); Altura (cm)&#10;P; 48; 68&#10;M; 51; 71">${esc(uniChartText(it?.size_chart))}</textarea><span class="hint">Primeira linha é o cabeçalho; uma linha por tamanho, colunas separadas por “;”.</span></div>
    <div class="row2"><div class="field"><label for="uniIPhoto">Foto</label><input class="input" id="uniIPhoto" type="file" accept="image/png,image/jpeg,image/webp">${it?.photo_path ? `<span class="hint">Já tem foto. Envie outra para trocar.</span>` : '<span class="hint">PNG, JPG ou WebP, até 5 MB.</span>'}</div>
      <div class="field"><label for="uniIPos">Ordem</label><input class="input" id="uniIPos" type="number" min="0" max="999" value="${esc(it?.position ?? UNI.items.length + 1)}"></div></div>
    <label class="check-row"><input type="checkbox" id="uniIActive" ${it?.active === false ? '' : 'checked'}> À venda (desmarque para tirar da Área do Atleta)</label>
    <div class="err" id="uniIErr" role="alert"></div></form>
    <div class="d-foot"><span class="spacer"></span><button class="btn" data-act="close-dialog">Cancelar</button><button class="btn primary" data-uni="item-save" data-id="${esc(it?.id || '')}" data-edit>${icon('check')} Salvar</button></div>`, 'drawer');
}
async function uniItemSave(id, btn) {
  const err = $('#uniIErr'), name = $('#uniIName').value.trim();
  const sizes = [...new Set($('#uniISizes').value.split(',').map(s => s.trim().slice(0, 20)).filter(Boolean))];
  const price = uniCents($('#uniIPrice').value);
  const chart = uniChartParse($('#uniIChart').value), file = $('#uniIPhoto').files?.[0];
  if (name.length < 2) { err.textContent = 'Informe o nome da peça.'; return; }
  if (!sizes.length || sizes.length > 20) { err.textContent = 'Informe de 1 a 20 tamanhos, separados por vírgula.'; return; }
  if (!Number.isSafeInteger(price) || price < 100 || price > 200000) { err.textContent = 'Preço entre R$ 1,00 e R$ 2.000,00.'; return; }
  if (chart === undefined) { err.textContent = 'A tabela de medidas precisa do cabeçalho e de pelo menos uma linha de tamanho.'; return; }
  if (file && (file.size > 5242880 || !/^image\/(png|jpeg|webp)$/.test(file.type))) { err.textContent = 'Foto em PNG, JPG ou WebP, até 5 MB.'; return; }
  btn.disabled = true;
  try {
    const row = { period_id: UNI.sel, name, kind: $('#uniIKind').value === 'jogo' ? 'jogo' : 'treino', description: $('#uniIDesc').value.trim() || null, sizes, price_cents: price,
      size_chart: chart, position: Math.max(0, Math.min(999, Number($('#uniIPos').value) || 0)), active: $('#uniIActive').checked };
    if (file) {
      const path = `${UNI.sel}/${crypto.randomUUID()}.${file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg'}`;
      const up = await uniDb().storage.from('uniformes').upload(path, file, { contentType: file.type, upsert: false });
      if (up.error) throw up.error;
      row.photo_path = path;
    }
    const { error } = id ? await uniDb().from('uniform_items').update(row).eq('id', id) : await uniDb().from('uniform_items').insert(row);
    if (error) throw error;
    closeDialog(); toast('Peça salva.'); await uniLoad();
  } catch (e) { err.textContent = e.message || 'Não foi possível salvar.'; btn.disabled = false; }
}

/* ─── Ações ─── */
async function uniSetPeriodStatus(v) {
  const p = uniPeriod(); if (!p) return;
  const opening = v === 'aberto';
  const ok = await confirmBox({ title: opening ? 'Abrir as encomendas?' : 'Encerrar as encomendas?', danger: !opening, ok: opening ? 'Abrir' : 'Encerrar',
    text: opening ? `Atletas e responsáveis de ${esc(uniTeams(p.team_ids).toLowerCase())} passam a ver as peças na Área do Atleta e podem comprar até ${uniDate(p.closes_on)}.`
      : 'A Área do Atleta volta a mostrar “Aguarde a abertura das encomendas”. Pedidos já feitos continuam valendo; os não pagos podem ser cancelados aqui.' });
  if (!ok) return;
  // Primeira abertura: o nome passa a ser o do mês em que as encomendas abriram (o rascunho pode ter sido criado antes)
  const change = opening && !p.opened_at ? { status: v, title: uniAutoTitle(p.id) } : { status: v };
  const { error } = await uniDb().from('uniform_periods').update(change).eq('id', p.id);
  if (error) { toast(error.message, true); return; }
  toast(opening ? 'Encomendas abertas.' : 'Encomendas encerradas.'); await uniLoad();
}
async function uniSetOrders(v) {
  const ids = UNI.orders.filter(o => UNI.checked.has(o.id) && UNI_PAID.includes(o.status)).map(o => o.id);
  if (!ids.length) return;
  const { data, error } = await uniDb().rpc('uniform_order_set_status', { p_orders: ids, p_status: v });
  if (error) { toast(error.message, true); return; }
  toast(`${data || 0} pedido(s) marcados como “${UNI_STATUS[v][0].toLowerCase()}”.`); UNI.checked.clear(); await uniLoad();
}
async function uniCancel(id) {
  const o = UNI.orders.find(x => x.id === id); if (!o) return;
  if (!(await confirmBox({ title: 'Cancelar este pedido?', danger: true, ok: 'Cancelar pedido', cancel: 'Voltar',
    text: `${esc(displayName(o.athlete_name))} · ${money(o.total_cents)}. A cobrança é removida no Asaas e não pode mais ser paga.` }))) return;
  const { data, error } = await uniDb().functions.invoke('uniform-order', { body: { action: 'cancel', orderId: id } });
  let out = data; if (error) { try { out = await error.context.json(); } catch { out = null; } }
  if (!out || out.error) { toast(out?.error || 'Não foi possível cancelar.', true); return; }
  toast('Pedido cancelado.'); await uniLoad();
}
// Para o fornecedor: só nome, equipe, peça, tamanho e quantidade (sem documento, contato nem valores)
async function uniExport(kind) {
  const p = uniPeriod(); if (!p) return;
  const paid = UNI.orders.filter(o => UNI_PAID.includes(o.status));
  const slug = p.title.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
  if (kind === 'grid') {
    // Soma feita no banco (public.uniform_size_grid): só pedidos pagos ou adiante, na ordem dos tamanhos cadastrados
    const { data, error } = await uniDb().rpc('uniform_size_grid', { p_period: p.id });
    if (error) { toast(error.message, true); return; }
    const rows = [];
    (data || []).forEach((g, i, all) => {
      rows.push([g.item_name, UNI_KIND[g.kind] || g.kind, g.size, Number(g.quantity)]);
      if (all[i + 1]?.item_id !== g.item_id) rows.push([g.item_name, UNI_KIND[g.kind] || g.kind, 'Total', all.filter(x => x.item_id === g.item_id).reduce((n, x) => n + Number(x.quantity), 0)]);
    });
    download(`grade-tamanhos-${slug}.csv`, csv([['Peça', 'Tipo', 'Tamanho', 'Quantidade'], ...rows]));
  } else {
    const rows = paid.flatMap(o => (o.items || []).map(l => [displayName(o.athlete_name), o.team_name || '', l.name, l.size, l.quantity, uniDate(o.paid_at), UNI_STATUS[o.status][0]]));
    download(`quem-pagou-${slug}.csv`, csv([['Atleta', 'Equipe', 'Peça', 'Tamanho', 'Quantidade', 'Pago em', 'Situação'], ...rows]));
  }
}

document.addEventListener('change', e => {
  const c = e.target.closest?.('[data-uni-check]');
  if (c) { c.checked ? UNI.checked.add(c.dataset.uniCheck) : UNI.checked.delete(c.dataset.uniCheck); render(); return; }
  if (e.target.closest?.('[data-uni-all]')) {
    const list = UNI.orders.filter(o => UNI_PAID.includes(o.status) && (UNI.filter === 'todos' || (UNI.filter === 'pagos' ? true : o.status === UNI.filter)));
    list.forEach(o => e.target.checked ? UNI.checked.add(o.id) : UNI.checked.delete(o.id)); render();
  }
});
document.addEventListener('click', async e => {
  const b = e.target.closest?.('[data-uni]'); if (!b || b.disabled || b.getAttribute('aria-disabled') === 'true') return;
  const act = b.dataset.uni, editing = ['period-new', 'period-edit', 'period-save', 'period-status', 'item-new', 'item-edit', 'item-save', 'status', 'cancel'].includes(act);
  if (editing && !uniEdit()) { toast('Somente visualização para o seu perfil.', true); return; }
  e.preventDefault();
  try {
    if (act === 'reload') await uniLoad();
    else if (act === 'sel') { UNI.sel = b.dataset.id; UNI.filter = 'todos'; UNI.periods && render(); await uniLoad(); }
    else if (act === 'filter') { UNI.filter = b.dataset.v; UNI.checked.clear(); render(); }
    else if (act === 'period-new') uniPeriodDialog();
    else if (act === 'period-edit') uniPeriodDialog(uniPeriod());
    else if (act === 'period-save') await uniPeriodSave(b.dataset.id);
    else if (act === 'period-status') await uniSetPeriodStatus(b.dataset.v);
    else if (act === 'item-new') uniItemDialog();
    else if (act === 'item-edit') uniItemDialog(UNI.items.find(i => i.id === b.dataset.id));
    else if (act === 'item-save') await uniItemSave(b.dataset.id, b);
    else if (act === 'status') await uniSetOrders(b.dataset.v);
    else if (act === 'cancel') await uniCancel(b.dataset.id);
    else if (act === 'grid' || act === 'paid') await uniExport(act);
  } catch (err) { toast(err?.message || 'Não foi possível concluir.', true); }
});
