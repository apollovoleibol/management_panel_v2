/* Server-authorized family billing. Provider confirmation is the only payment receipt. */
'use strict';
window.PortalBilling = (() => {
  const state = { loaded: false, subscriptions: [], payments: [], invoices: [], error: '', busy: false, loading: false, choice: null, delinquency: [], automaticConsent: null };
  const esc = value => portalEsc(value);
  const paid = new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH']);
  const canceled = new Set(['CANCELED', 'CANCELLED', 'DELETED', 'REFUNDED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL']);
  const payable = new Set(['PENDING', 'OVERDUE']);
  const statuses = { PENDING: 'Pendente', OVERDUE: 'Vencida', RECEIVED: 'Recebida', CONFIRMED: 'Confirmada', RECEIVED_IN_CASH: 'Recebida', CANCELED: 'Cancelada', CANCELLED: 'Cancelada', DELETED: 'Cancelada', REFUNDED: 'Estornada', REFUND_REQUESTED: 'Estorno solicitado', REFUND_IN_PROGRESS: 'Estorno em andamento', CHARGEBACK_REQUESTED: 'Contestação solicitada', CHARGEBACK_DISPUTE: 'Em contestação', AWAITING_CHARGEBACK_REVERSAL: 'Reversão em análise' };
  const methodName = value => ({ PIX: 'Pix mensal', CREDIT_CARD: 'Cartão', BOLETO: 'Boleto' }[value] || 'Forma de pagamento a confirmar');
  function safeUrl(value, checkout = false) {
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.username || url.password) return '';
      if (checkout && url.hostname !== 'asaas.com' && !url.hostname.endsWith('.asaas.com')) return '';
      return url.href;
    } catch { return ''; }
  }
  function amount(value) { return value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)); }
  function total(row) { return row.total_cents ?? row.value_cents; }
  function composition(row) {
    const knownTotal = total(row);
    if (String(row.quote_state || '').toLowerCase() === 'discrepancy') {
      return `<dl class="billing-composition"><div><dt>Total</dt><dd>${amount(knownTotal) ? portalMoney(knownTotal) : '—'}</dd></div></dl><p class="billing-warning">Pagamento confirmado com valor diferente do previsto. A administração vai conferir esta cobrança.</p>`;
    }
    const complete = ['base_cents', 'method_adjustment_cents', 'fine_cents', 'interest_cents'].every(key => amount(row[key]));
    const line = (label, value) => `<div><dt>${label}</dt><dd>${amount(value) ? portalMoney(value) : '—'}</dd></div>`;
    const adj = Number(row.method_adjustment_cents || 0);
    const pct = amount(row.method_adjustment_percent) && Number(row.method_adjustment_percent) ? ` (${esc(row.method_adjustment_percent)}%)` : '';
    const parts = complete ? [line('Mensalidade', row.base_cents),
      adj ? line(`${adj < 0 ? 'Desconto' : 'Acréscimo'} da forma de pagamento${pct}`, row.method_adjustment_cents) : '',
      Number(row.fine_cents) ? line('Multa por atraso', row.fine_cents) : '',
      Number(row.interest_cents) ? line('Juros por atraso', row.interest_cents) : '',
      amount(row.discount_cents) && Number(row.discount_cents) !== 0 ? line('Outros descontos', row.discount_cents) : ''].join('') : '';
    return `<dl class="billing-composition">${parts}${line('Total', knownTotal)}</dl>${!amount(knownTotal) ? '<p class="billing-note">Total ainda não disponível.</p>' : ''}`;
  }
  function invoiceCards(payment) {
    const rows = state.invoices.filter(i => i.asaas_payment_id === payment.asaas_payment_id && payment.asaas_payment_id);
    if (!rows.length) return `<p class="pb-doc-empty">${ico('file','pb-i pb-i-sm')}NFS-e: nenhuma nota disponível para esta cobrança ainda.</p>`;
    const names = { SCHEDULED: 'Pendente', PENDING: 'Pendente', SYNCHRONIZED: 'Em emissão', PROCESSING: 'Em emissão', AUTHORIZED: 'Emitida', ERROR: 'Falha na emissão', FAILED: 'Falha na emissão', CANCELED: 'Cancelada', CANCELLED: 'Cancelada', CANCELLATION_DENIED: 'Cancelamento negado', CANCELLATION_REQUESTED: 'Cancelamento solicitado' };
    // Cada nota é um "documento": ícone, número, data e situação numa linha; downloads logo abaixo
    return `<div class="billing-invoices pb-docs"><h5>${ico('file','pb-i pb-i-sm')}Nota fiscal</h5>${rows.map(i => {
      const status = String(i.status || '').toUpperCase(), authorized = status === 'AUTHORIZED';
      const pdf = authorized ? safeUrl(i.pdf_url) : '', xml = authorized ? safeUrl(i.xml_url) : '';
      const tone = authorized ? 'is-ok' : ['ERROR','FAILED'].includes(status) ? 'is-bad' : 'is-muted';
      return `<div class="pb-doc"><div class="pb-doc-row"><span class="pb-doc-ic">${ico('file')}</span><div class="pb-doc-main"><strong>NFS-e${i.number ? ` nº ${esc(i.number)}` : ''}</strong>${i.effective_date ? `<small>Emitida em ${portalDate(i.effective_date)}</small>` : ''}</div><span class="pb-chip ${tone}">${esc(names[status] || 'Situação a confirmar')}</span></div>${i.status_description ? `<p class="pb-doc-note">${esc(i.status_description)}</p>` : ''}${pdf || xml ? `<div class="pb-doc-actions">${pdf ? `<a class="btn sm" href="${esc(pdf)}" target="_blank" rel="noopener noreferrer" aria-label="Baixar PDF da NFS-e">${ico('download','pb-i pb-i-sm')}PDF</a>` : ''}${xml ? `<a class="btn sm" href="${esc(xml)}" target="_blank" rel="noopener noreferrer" aria-label="Baixar XML da NFS-e">${ico('download','pb-i pb-i-sm')}XML</a>` : ''}</div>` : ''}${authorized && !pdf && !xml ? '<p class="pb-doc-note">Arquivos ainda não disponíveis.</p>' : ''}</div>`;
    }).join('')}</div>`;
  }
  function monthKey(row) {
    const candidate=String(row.reference_month || row.due_date || '').slice(0,7);
    return /^\d{4}-(0[1-9]|1[0-2])$/.test(candidate) ? candidate : 'unknown';
  }
  function monthName(key) {
    if(key==='unknown') return 'Competência não informada';
    const months=['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
    return `${months[Number(key.slice(5))-1]} de ${key.slice(0,4)}`;
  }
  // ─── Microinterações ───
  const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const loading = (el, on) => { if (!el) return; el.classList.toggle('is-loading', on); el.setAttribute('aria-busy', on ? 'true' : 'false'); };
  let lastCounted = '';
  // Valor do destaque sobe em contagem quando o atleta muda ou a tela abre
  function countUp() {
    const els = [...document.querySelectorAll('.pb-hero-amount[data-count],.pb-sum-big b[data-count]')];
    if (!els.length) return;
    const key = `${PORTAL.selected}|${els.map(e => e.dataset.count).join(',')}`;
    if (key === lastCounted || calm()) { lastCounted = key; return; }
    lastCounted = key;
    const start = performance.now(), dur = 650;
    els.forEach(el => { const target = Number(el.dataset.count);
      const step = now => { const t = Math.min(1, (now - start) / dur), e = 1 - Math.pow(1 - t, 3);
        if (!el.isConnected) return; el.textContent = portalMoney(Math.round(target * e)); if (t < 1) requestAnimationFrame(step); };
      requestAnimationFrame(step); });
  }
  // Abre o diálogo com animação de entrada (folha que sobe no celular)
  function openSheet(dialog) { dialog.classList.remove('pbd-in'); if (!dialog.open) dialog.showModal(); void dialog.offsetWidth; dialog.classList.add('pbd-in'); }
  // Confirmação visual de pagamento recebido
  function celebrate(row) {
    const dialog = document.querySelector('#billingDialog');
    dialog.innerHTML = `<div class="billing-dialog-content pbd-success"><svg class="pbd-check" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24"/><path d="M15 27l7 7 15-16"/></svg><h2 id="billingDialogTitle">Pagamento confirmado!</h2><p>${row ? `${esc(monthName(monthKey(row)))} · ${amount(total(row)) ? portalMoney(total(row)) : ''}` : 'Mensalidade quitada.'}</p><p class="pbd-foot">Obrigado! O comprovante e a nota fiscal ficam no histórico.</p><button class="btn primary pb-cta" data-billing-close>Fechar</button></div>`;
    openSheet(dialog);
  }
  // Volta do checkout do Asaas (?pagamento=ok|cancelado|expirado): confirma uma única vez
  function returnNotice() {
    const params = new URLSearchParams(location.search), result = params.get('pagamento');
    if (!result) return;
    params.delete('pagamento'); history.replaceState(null, '', location.pathname + (params.toString() ? `?${params}` : '') + location.hash);
    if (result === 'ok') {
      const dialog = document.querySelector('#billingDialog'); if (!dialog) return;
      dialog.innerHTML = `<div class="billing-dialog-content pbd-success"><svg class="pbd-check" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24"/><path d="M15 27l7 7 15-16"/></svg><h2 id="billingDialogTitle">Cartão cadastrado!</h2><p>As próximas mensalidades serão cobradas automaticamente no cartão.</p><button class="btn primary pb-cta" data-billing-close>Ver mensalidades</button></div>`;
      openSheet(dialog);
    } else message(result === 'expirado' ? 'O link de cadastro do cartão expirou. Toque em "Cadastrar cartão" para gerar outro.' : 'O cadastro do cartão foi cancelado. Você pode tentar de novo quando quiser.');
  }
  const dialogHead = (title, sub='') => `<div class="pbd-head"><div><h2 id="billingDialogTitle">${title}</h2>${sub ? `<p>${sub}</p>` : ''}</div><button class="pbd-x" data-billing-close aria-label="Fechar">×</button></div>`;
  function paymentContext(row) {
    return `<p class="billing-payment-context">Competência: <strong>${esc(monthName(monthKey(row)))}</strong> · Vencimento: ${portalDate(row.due_date)}</p>`;
  }
  function automaticPayment(row) {
    const sub=state.subscriptions.find(s=>s.id===row.subscription_id);
    const type=row.billing_type || sub?.method;
    const instruction=!['REFUSED','CANCELLED'].includes(row.automatic_debit_status);
    const pix=type==='PIX' && sub?.pix_automatic_ready===true && instruction;
    const card=type==='CREDIT_CARD' && sub?.card_automatic_ready===true && row.status==='PENDING';
    return pix ? 'Pix Automático' : card ? 'Cartão de crédito' : '';
  }
  // secondary: atrasadas depois da primeira têm botão de contorno, para o olho ir direto à mais antiga
  function payButton(payment, compact=false, secondary=false) {
    const automatic=automaticPayment(payment);
    if(automatic){
      const pendingPix=automatic==='Pix Automático' && !(payment.automatic_debit_status==='SCHEDULED' && payment.automatic_debit_ready===true);
      return `<p class="pb-auto-line"><span class="pb-dot is-ok" aria-hidden="true"></span>${pendingPix ? 'Débito automático em preparação' : `Será cobrado automaticamente (${esc(automatic)})`}</p>`;
    }
    const pending=['pending','updating'].includes(String(payment.quote_state).toLowerCase());
    const failed=['REFUSED','CANCELLED'].includes(payment.automatic_debit_status);
    const future=isFuture(payment);
    // Mês futuro não se paga avulso: só a mensalidade do mês ou um pacote (seção "Pague adiantado")
    if(future) return compact ? '' : `<p class="pb-auto-line"><span class="pb-dot" aria-hidden="true"></span>Disponível para pagar em ${esc(monthName(monthKey(payment)))}.</p>`;
    const label=pending ? 'Atualizando valor…' : compact ? 'Pagar' : `Pagar ${amount(total(payment)) ? portalMoney(total(payment)) : 'mensalidade'}`;
    return `${failed ? '<p class="pb-auto-line is-bad">O débito automático não foi confirmado. Pague manualmente.</p>' : ''}<button class="btn ${compact ? 'sm' : secondary ? 'pb-cta pb-cta-2' : 'primary pb-cta'}" data-billing-pay="${esc(payment.id)}" ${state.busy || pending ? 'disabled' : ''}>${label}${compact || pending ? '' : ico('arrow','pb-i pb-i-sm pb-arrow')}</button>`;
  }
  function forecastBlock(row) {
    if(!payable.has(String(row.status).toUpperCase()))return '';
    if(!Array.isArray(row.forecast) || !row.forecast.length)return '<p class="billing-note">Previsão de atraso indisponível para esta cobrança. Consulte a administração.</p>';
    const days=d=>`${esc(d)} ${Number(d)===1 ? 'dia' : 'dias'} de atraso`;
    return `<section class="billing-forecast pb-fc"><h4>${ico('clock','pb-i pb-i-xs')}Previsão de atraso</h4><p class="pb-fc-lead">Quanto fica se pagar depois do vencimento:</p><ol class="billing-forecast-list pb-fc-list">${row.forecast.map(q=>`<li><span class="pb-fc-when"><small>Pagando em</small><strong>${portalDate(q.date)}</strong><small>${days(q.days)}</small></span><span class="pb-fc-total"><small>Total</small><strong>${portalMoney(q.totalCents)}</strong><small>Multa ${portalMoney(q.fineCents)} · juros ${portalMoney(q.interestCents)}</small></span></li>`).join('')}</ol><details class="pb-fc-rules"><summary>${ico('info','pb-i pb-i-xs')}Como o valor é calculado${ico('chevron','pb-i pb-i-xs pb-chev')}</summary><p class="billing-note">${esc(row.forecast_description || '')}</p><p class="billing-note">Estimativa automática na forma de pagamento atual, sem novos pagamentos ou descontos. O valor definitivo será atualizado ao pagar.</p></details></section>`;
  }
  function paymentDetail(payment) {
    const sub=state.subscriptions.find(s=>s.id===payment.subscription_id);
    // Dados em grade (rótulo pequeno em cima, valor embaixo) em vez de uma frase corrida
    const fact = (label, value, wide = false) => `<div${wide ? ' class="is-wide"' : ''}><dt>${label}</dt><dd>${value}</dd></div>`;
    return `<div class="billing-charge pb-receipt"><dl class="pb-facts">${fact('Competência', esc(monthName(monthKey(payment))))}${fact('Forma', esc(methodName(payment.billing_type || sub?.method)))}${fact('Vencimento', portalDate(payment.due_date))}${payment.paid_at ? fact('Pago em', portalDate(payment.paid_at)) : ''}${fact('Plano', esc(payment.package_name || sub?.package_name || 'Mensalidade'), true)}</dl>${composition(payment)}${['uncertain','updating'].includes(payment.quote_state) ? '<p class="billing-warning">O valor está sendo atualizado. Tente pagar novamente em instantes.</p>' : ''}${forecastBlock(payment)}</div>`;
  }
  const todayKey = () => new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const up = row => String(row.status || '').toUpperCase();
  const isFuture = row => monthKey(row) !== 'unknown' && monthKey(row) > todayKey().slice(0, 7) && !isOverdue(row);
  // <grace> Contrato 2027 (cláusula 4.2): vencimento em fim de semana ou feriado nacional → o primeiro dia útil seguinte ainda é em dia
  // (cobranças com desconto de pontualidade). Mesma regra de mens-core.js e do servidor (billing-payment.mjs → daysOverdue).
  const graceEaster = y => { const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451); return Date.UTC(y, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1); };
  const graceHoliday = iso => { const y = Number(iso.slice(0, 4)), e = graceEaster(y), d = n => new Date(e + n * 864e5).toISOString().slice(0, 10); return ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25'].some(md => iso === `${y}-${md}`) || [d(-48), d(-47), d(-2), d(60)].includes(iso); };
  const businessDue = due => { let t = Date.parse(`${due}T00:00:00Z`); for (let i = 0; i < 10; i++) { const iso = new Date(t).toISOString().slice(0, 10), w = new Date(t).getUTCDay(); if (w && w !== 6 && !graceHoliday(iso)) return iso; t += 864e5; } return new Date(t).toISOString().slice(0, 10); };
  const hasGrace = row => Number((row?.policy_snapshot || row?.forecast_terms || {}).punctuality) > 0;
  function isOverdue(row) { return payable.has(up(row)) && (/^\d{4}-\d{2}-\d{2}$/.test(row.due_date||'') && hasGrace(row) ? todayKey() > businessDue(row.due_date) : (up(row)==='OVERDUE' || (/^\d{4}-\d{2}-\d{2}$/.test(row.due_date||'') && row.due_date<todayKey()))); }
  // </grace>
  // ─── Ícones: mesmo traço do Huddle (24×24, contorno 1.8, pontas arredondadas, como o icon() do painel) ───
  const SVG = {
    check:'M5 12.5l4.5 4.5L19 7.5', alert:'M12 7v6 M12 16.8h.01', alertCircle:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z M12 7.5v5 M12 16h.01',
    clock:'M12 7v5l3 2 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z', calendar:'M5.5 5h13A1.5 1.5 0 0 1 20 6.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19.5v-13A1.5 1.5 0 0 1 5.5 5z M8 3v4 M16 3v4 M4 10h16',
    box:'M21 8 12 3 3 8v8l9 5 9-5z M3 8l9 5 9-5 M12 13v8', hourglass:'M6 3h12 M6 21h12 M7 3v3a5 5 0 0 0 10 0V3 M7 21v-3a5 5 0 0 1 10 0v3',
    undo:'M9 14 4 9l5-5 M4 9h10.5a5.5 5.5 0 0 1 0 11H11', ban:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z M4.9 4.9l14.2 14.2',
    arrow:'M5 12h14 M13 6l6 6-6 6', chevron:'M6 9l6 6 6-6', refresh:'M21 12a9 9 0 1 1-2.6-6.4L21 8 M21 3v5h-5',
    shield:'M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6z M9 12l2 2 4-4', sparkle:'M12 3v4 M12 17v4 M3 12h4 M17 12h4 M6 6l2 2 M16 16l2 2 M6 18l2-2 M16 8l2-2',
    receipt:'M6 3h12v18l-3-2-3 2-3-2-3 2z M9 8h6 M9 12h6 M9 16h3', info:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z M12 11v5.5 M12 7.5h.01', flag:'M5 21V4 M5 4h11l-2.5 4L16 12H5', card:'M3.5 6h17A1.5 1.5 0 0 1 22 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 2 16.5v-9A1.5 1.5 0 0 1 3.5 6z M2 10h20 M6 15h4',
    file:'M14 3H6.5A1.5 1.5 0 0 0 5 4.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8z M14 3v5h5 M9 13h6 M9 17h4', download:'M12 4v11 M7 10l5 5 5-5 M5 20h14'
  };
  const ico = (n, cls = 'pb-i') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${SVG[n]}"/></svg>`;
  function chip(row) {
    const st=up(row);
    if(paid.has(st)) return ['Paga','is-ok','check'];
    if(isOverdue(row)) return ['Em atraso','is-bad','alert'];
    if(payable.has(st)) return monthKey(row)>todayKey().slice(0,7) ? ['Prevista','is-muted','calendar'] : ['A vencer','is-warn','clock'];
    if(['REFUNDED','REFUND_REQUESTED','REFUND_IN_PROGRESS'].includes(st)) return [statuses[st] || 'Estornada','is-muted','undo'];
    if(canceled.has(st)) return [statuses[st] || 'Cancelada','is-muted','ban'];
    return [statuses[st] || 'Em análise','is-muted','clock'];
  }
  const chipHtml = row => { const [l,c,i]=chip(row); return `<span class="pb-chip ${c}">${ico(i,'pb-i pb-i-xs')}${esc(l)}</span>`; };
  function shortMonth(key) { if(key==='unknown') return 'Mensalidade'; const m=['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez']; return `${m[Number(key.slice(5))-1]}/${key.slice(2,4)}`; }
  // Selo de data (mês em cima, ano embaixo) usado nas listas
  const dateBadge = key => key==='unknown' ? '<span class="pb-date"><b>—</b></span>' : `<span class="pb-date" aria-label="${esc(monthName(key))}"><b>${esc(shortMonth(key).slice(0,3))}</b><small>${esc(key.slice(0,4))}</small></span>`;
  const monthOnly = key => key==='unknown' ? 'Mensalidade' : monthName(key).split(' de ')[0].toUpperCase();
  // "Vence em: 27/09/2026 - há 64 dias" (ou "em 5 dias" / "hoje")
  function dueNote(row) {
    const due=String(row.due_date||'').slice(0,10);
    if(!/^\d{4}-\d{2}-\d{2}$/.test(due)) return 'Vence em: —';
    const t=todayKey();
    const days=Math.round((Date.UTC(+due.slice(0,4),+due.slice(5,7)-1,+due.slice(8,10))-Date.UTC(+t.slice(0,4),+t.slice(5,7)-1,+t.slice(8,10)))/86400000);
    const n=Math.abs(days), unit=n===1?'dia':'dias';
    return `Vence em: ${portalDate(due)} - ${days===0?'hoje':days>0?`em ${n} ${unit}`:`há ${n} ${unit}`}`;
  }
  // Situação de cada mês do ano: [rótulo curto, ícone, descrição para leitor de tela]
  const MONTH_TILE = { late:['Atrasada','alert','Mensalidade em atraso'], open:['Em aberto','clock','Mensalidade em aberto, já disponível para pagar'], paid:['Paga','check','Mensalidade paga'], pkg:['Pacote','box','Mês coberto por pacote contratado'], pkgwait:['Pacote aguardando','hourglass','Pacote aguardando confirmação do pagamento'], refunded:['Estornada','undo','Mês estornado'], canceled:['Cancelada','ban','Cobrança cancelada'], soon:['Em breve','','Mês futuro: a cobrança ainda não está disponível'], exempt:['Isento','shield','Atleta isento: não há mensalidade a pagar neste mês'], before:['Antes da sua entrada','','Antes da sua entrada na Apollo: não havia mensalidade'], none:['—','','Sem cobrança neste mês'] };
  function monthStatus(rows, key, pk) {
    const inMonth=rows.filter(p=>monthKey(p)===key);
    if(inMonth.some(isOverdue)) return 'late';
    const v=pk[key];
    if(v) return v==='covered' ? 'pkg' : v==='wait' ? 'pkgwait' : v==='refunded' ? 'refunded' : 'paid';
    if(inMonth.some(p=>paid.has(up(p)))) return 'paid';
    if(inMonth.some(p=>['REFUNDED','REFUND_REQUESTED','REFUND_IN_PROGRESS'].includes(up(p)))) return 'refunded';
    const pay=inMonth.find(p=>payable.has(up(p)));
    if(pay) return isFuture(pay) ? 'soon' : 'open';
    if(inMonth.some(p=>canceled.has(up(p)))) return 'canceled';
    return key>todayKey().slice(0,7) ? 'soon' : 'none';
  }
  // Os 12 meses do ano: o mês e um ícone em cada quadradinho (cor + ícone dizem o status; a legenda explica)
  function yearStrip(rows, athlete) {
    const today=todayKey(), year=today.slice(0,4), now=today.slice(0,7), pk=window.PortalPackages?.monthsOf?.(athlete.id) || {};
    const names=['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'];
    // Entrada na Apollo durante o ano exibido: marca o mês e explica por que os anteriores estão vazios
    const joined=String(athlete.joined_at||'').slice(0,7), joinKey=/^\d{4}-(0[1-9]|1[0-2])$/.test(joined) && joined.slice(0,4)===year && joined>='2026-05' ? joined : '';
    const exempt=PORTAL.exempt?.has?.(athlete.id);
    const tiles=names.map((n,i)=>{ const key=`${year}-${String(i+1).padStart(2,'0')}`, raw=exempt ? (joinKey && key<joinKey ? 'none' : 'exempt') : monthStatus(rows,key,pk), st=joinKey && key<joinKey && raw==='none' ? 'before' : raw, [,glyph,desc]=MONTH_TILE[st];
      // Só vira botão o mês que tem algo a mostrar logo abaixo; mês de pacote não tem cobrança própria para abrir
      const jump=!['none','before','pkg','pkgwait'].includes(st) && rows.some(p=>monthKey(p)===key);
      const join=key===joinKey;
      const label=`${esc(monthName(key).split(' de ')[0])}: ${esc(desc)}${join?' (mês da sua entrada na Apollo)':''}${key===now?' (mês atual)':''}`;
      const inner=`<b>${n}</b>${glyph ? ico(glyph,'pb-i pb-mt-i') : '<span class="pb-mt-i"></span>'}${join ? `<span class="pb-join-pin" aria-hidden="true">${ico('flag','pb-i')}</span>` : ''}`, cls=`pb-mt is-${st}${key===now?' is-now':''}${join?' is-join':''}`, style=`style="--i:${i}"`;
      return {st,html: jump ? `<button type="button" class="${cls}" ${style} data-pb-jump="${key}" data-tip="${esc(MONTH_TILE[st][0])}" aria-label="${label}">${inner}</button>` : `<span class="${cls}" ${style} role="img" ${st!=='none' ? `data-tip="${esc(MONTH_TILE[st][0])}"` : ''} aria-label="${label}">${inner}</span>`}; });
    const used=[...new Set(tiles.map(t=>t.st))].filter(st=>st!=='none' && st!=='before');
    if(!used.length) return ''; // sem nenhuma cobrança no ano, a faixa só repetiria traços
    return `<div class="pb-year" role="group" aria-label="Mês a mês de ${year}">
      <div class="pb-year-head"><span>${ico('calendar','pb-i pb-i-xs')}Mês a mês · ${year}</span></div>
      <div class="pb-months">${tiles.map(t=>t.html).join('')}</div>
      ${joinKey ? (()=>{ const m=Number(joinKey.slice(5))-1; return `<div class="pb-join" style="--col6:${m%6};--col12:${m}"><span class="pb-join-ic" aria-hidden="true">${ico('flag','pb-i pb-i-sm')}</span><div><b>Você entrou aqui!</b><small>${m>0 ? `Antes de ${esc(monthOnly(joinKey).toLowerCase())} não havia mensalidade.` : `Sua entrada na Apollo foi em ${esc(monthName(joinKey).toLowerCase())}.`}</small></div></div>`; })() : ''}
      <ul class="pb-legend" aria-label="Legenda">${used.map(st=>`<li class="is-${st}" tabindex="0"><i aria-hidden="true">${MONTH_TILE[st][1] ? ico(MONTH_TILE[st][1],'pb-i') : ''}</i>${esc(MONTH_TILE[st][0])}</li>`).join('')}<li class="is-now-key"><i aria-hidden="true"></i>Mês atual</li></ul></div>`;
  }
  // Topo da tela, em três níveis: status (selo) → número que importa → o que fazer
  function summary(athlete, rows, overdue, open, choice) {
    const strip=yearStrip(rows, athlete), auto=autoState(athlete);
    let count=null, tone='ok', pill='Situação', pillIcon='check', big='Tudo em dia', bigLabel='', note=rows.length ? 'Nenhuma mensalidade para pagar agora.' : 'Nenhuma mensalidade lançada para este atleta ainda.', alert='', money=false;
    const next=open.find(p=>!isFuture(p));
    if(overdue.length) {
      const sum=overdue.reduce((n,p)=>n+Number(total(p)||0),0), manual=overdue.filter(p=>!automaticPayment(p));
      const info=state.delinquency.find(r=>r.athlete_id===athlete.id && r.overdue_count>0), restrict=info && (info.blocked || info.simulation);
      tone='bad'; pillIcon='alertCircle'; pill=overdue.length===1 ? '1 mensalidade em atraso' : `${overdue.length} mensalidades em atraso`; big=portalMoney(sum); money=true; count=sum; bigLabel='Total em atraso';
      note=!manual.length ? 'O débito automático ainda não foi confirmado pelo banco. Assim que confirmar, a mensalidade aparece como paga.'
        : manual.length>1 ? 'Comece pela mais antiga: ela é a primeira logo abaixo.' : 'Regularize pelo botão logo abaixo.';
      // Com restrição de treino, só ela: o selo "Pague primeiro" no cartão já diz por onde começar
      if(restrict && manual.length) note=`A participação nos treinos fica condicionada à regularização.${info.simulation ? ' <em>(Ambiente de testes: nenhum treino é bloqueado.)</em>' : ''}`;
      alert=' role="alert"';
    } else if(next) {
      tone='open'; pillIcon='clock'; pill=`Mensalidade de ${monthName(monthKey(next)).split(' de ')[0].toLowerCase()} disponível`; money=amount(total(next)); big=money ? portalMoney(total(next)) : 'Valor a confirmar'; if(money) count=Number(total(next)); bigLabel='Valor a pagar';
      note=automaticPayment(next) ? `Será cobrada automaticamente (${esc(automaticPayment(next))}). Você não precisa fazer nada.` : esc(dueNote(next).replace('Vence em: ','Vence em '));
    } else if(choice) {
      tone='open'; pillIcon='sparkle'; pill='Primeiro passo'; big='Escolha como pagar'; note='Defina a forma de pagamento para liberar a primeira mensalidade.';
    } else if(auto.on) note=`Pagamento automático ativo (${esc(auto.label)}). Você não precisa fazer nada.`;
    return `<section class="pb-sum is-${tone}">
      <div class="pb-sum-main"${alert}>
        <span class="pb-sum-pill">${ico(pillIcon,'pb-i pb-i-sm')}${esc(pill)}</span>
        <div class="pb-sum-big${money ? ' is-money' : ''}">${bigLabel ? `<small>${esc(bigLabel)}</small>` : ''}<b${count!==null && Number.isFinite(count) ? ` data-count="${count}"` : ''}>${esc(big)}</b></div>
        <p class="pb-sum-note">${note}</p>
      </div>
      ${strip}</section>`;
  }
  // Cartão grande de uma mensalidade (as atrasadas vêm primeiro e têm prioridade de pagamento)
  // step: posição entre as atrasadas que o responsável paga à mão (débito automático não entra na fila)
  function bigCard(row, step=0, count=1, order=0) {
    const late=isOverdue(row), first=step===0, manual=!automaticPayment(row);
    const badge=late && manual && count>1 ? `<span class="pb-step${first ? '' : ' is-later'}">${first ? `${ico('flag','pb-i pb-i-xs')}Pague primeiro` : `${step+1} de ${count}`}</span>` : '';
    return `<section class="pb-hero ${late ? 'is-bad' : 'is-open'}${late && manual && !first ? ' is-next' : ''}" style="--d:${order}" data-pb-month="${esc(monthKey(row))}"><div class="pb-hero-top"><span>${ico('calendar','pb-i pb-i-sm')}Mensalidade | ${esc(monthOnly(monthKey(row)))}</span>${badge || chipHtml(row)}</div><div class="pb-hero-amount" ${amount(total(row)) ? `data-count="${Number(total(row))}"` : ''}>${amount(total(row)) ? portalMoney(total(row)) : 'A confirmar'}</div><p class="pb-hero-sub">${ico(late ? 'alertCircle' : 'clock','pb-i pb-i-sm')}${esc(dueNote(row))}</p>${payButton(row, false, late && manual && !first)}<details class="pb-hero-more"><summary>Ver detalhes do valor${ico('chevron','pb-i pb-i-xs pb-chev')}</summary>${paymentDetail(row)}</details></section>`;
  }
  // Situação do pagamento automático do atleta (o que já foi ativado ou pode ser ativado)
  function autoState(athlete) {
    const subs=state.subscriptions.filter(s=>s.athlete_id===athlete.id && ['pending','active'].includes(s.status));
    const pix=subs.find(s=>s.automatic_mode==='PIX_AUTOMATIC');
    if(pix?.pix_automatic_ready===true) return {on:true,label:'Pix Automático',sub:pix,cancel:true};
    const card=subs.find(s=>s.method==='CREDIT_CARD' && s.status==='active');
    if(card) return {on:true,label:'Cartão de crédito',sub:card};
    if(pix && ['CREATED','ACTIVE'].includes(pix.pix_authorization_status)) return {waiting:true,label:'Pix Automático',sub:pix};
    return {on:false,pix:pix&&pix.pix_authorization_available?pix:null,card:subs.find(s=>s.card_activation_available===true)||null,any:subs.length>0};
  }
  function autoCard(athlete) {
    const choice=state.subscriptions.find(s=>s.athlete_id===athlete.id && s.status==='awaiting_choice');
    const hasOpen=state.payments.some(p=>p.athlete_id===athlete.id && payable.has(up(p)));
    if(choice && !hasOpen) return '';
    if(choice) return `<section class="pb-auto pb-choose"><span class="pb-auto-icon is-off">${ico('sparkle')}</span><div><strong>Escolha como pagar as mensalidades</strong><p>${portalMoney(choice.base_cents ?? choice.value_cents)} por mês, todo dia ${esc(choice.due_day)}. Com cartão ou Pix Automático, você não precisa entrar aqui todo mês.</p><div class="pb-auto-actions"><button class="btn primary" data-billing-choose="${esc(choice.id)}">Escolher forma de pagamento</button></div></div></section>`;
    if(state.subscriptions.some(s=>s.athlete_id===athlete.id && s.status==='choosing')) return `<section class="pb-auto"><span class="pb-auto-icon is-wait">${ico('hourglass')}</span><div><strong>Registrando sua escolha</strong><p>Isso leva só alguns segundos. Atualize em instantes.</p></div></section>`;
    const pendingCard=state.subscriptions.find(s=>s.athlete_id===athlete.id && s.method==='CREDIT_CARD' && s.status==='pending' && s.checkout_url);
    const activeSub=state.subscriptions.find(s=>s.athlete_id===athlete.id && s.status==='active');
    const changeBtn=activeSub ? `<button class="btn sm ghost" data-billing-change="${esc(activeSub.id)}">Trocar forma de pagamento</button>` : '';
    if(pendingCard) return `<section class="pb-auto"><span class="pb-auto-icon is-wait">${ico('hourglass')}</span><div><strong>Falta cadastrar o cartão</strong><p>Abra a página segura do Asaas e cadastre o cartão uma única vez. As próximas mensalidades serão cobradas automaticamente.${activeSub ? ' Até lá, continua valendo a forma atual.' : ''}</p><div class="pb-auto-actions"><a class="btn primary" href="${esc(safeUrl(pendingCard.checkout_url,true))}" target="_blank" rel="noopener noreferrer" data-billing-card-open>Cadastrar cartão</a>${changeBtn}</div></div></section>`;
    const a=autoState(athlete);
    if(a.on) return `<section class="pb-auto is-on"><span class="pb-auto-icon">${ico('shield')}</span><div><strong>Pagamento automático ativo</strong><p>${esc(a.label)}. As próximas mensalidades são cobradas sem você precisar entrar aqui.</p><div class="pb-auto-actions">${changeBtn}</div></div></section>`;
    if(a.waiting) return `<section class="pb-auto"><span class="pb-auto-icon is-wait">${ico('hourglass')}</span><div><strong>Aguardando confirmação do banco</strong><p>Você iniciou a autorização do Pix Automático. Assim que o banco confirmar, os débitos passam a ser automáticos.</p></div><button class="btn sm" data-billing-auto-status="${esc(a.sub.id)}">Consultar</button></section>`;
    if(!a.any) return '';
    const options=[a.pix ? `<button class="btn" data-billing-auto-prepare="${esc(a.pix.id)}">Ativar Pix Automático</button>` : '', a.card ? `<button class="btn" data-billing-card-activate="${esc(a.card.id)}">Cadastrar cartão de crédito</button>` : ''].filter(Boolean).join('');
    if(activeSub && !a.pix) return `<section class="pb-auto"><span class="pb-auto-icon is-off">${ico('refresh')}</span><div><strong>Forma atual: Pix mensal</strong><p>Todo mês a cobrança aparece aqui para você pagar. Prefere não precisar entrar todo mês? Troque para cartão${state.pixAutoOffered ? ' ou Pix Automático' : ''}.</p><div class="pb-auto-actions">${changeBtn}</div></div></section>`;
    return `<section class="pb-auto"><span class="pb-auto-icon is-off">${ico('card')}</span><div><strong>Pague sem precisar entrar todo mês</strong><p>${options ? 'Ative uma vez e as próximas mensalidades são cobradas automaticamente.' : 'O pagamento automático (cartão ou Pix Automático) será liberado pela administração em breve. Enquanto isso, pague cada mês por aqui.'}</p><div class="pb-auto-actions">${options}${changeBtn}</div></div></section>`;
  }
  // Histórico enxuto: as 3 mais recentes à vista, o resto sob "Ver histórico completo"
  function historyBlock(rest) {
    if(!rest.length) return '';
    const head=rest.slice(0,3), more=rest.slice(3);
    return `<h3 class="pb-title">${ico('receipt','pb-i pb-i-sm')}Histórico</h3><div class="pb-list">${head.map(historyRow).join('')}${more.length ? `<details class="pb-hist-more"><summary>Ver histórico completo <span>(${rest.length})</span>${ico('chevron','pb-i pb-i-xs pb-chev')}</summary>${more.map(historyRow).join('')}</details>` : ''}</div>`;
  }
  function historyRow(row) {
    const sub=state.subscriptions.find(s=>s.id===row.subscription_id);
    const st=up(row), when=row.paid_at ? `Paga em ${portalDate(row.paid_at)}` : `Vence ${portalDate(row.due_date)}`, [label,tone,icon]=chip(row);
    // Aberto, vira um recibo: faixa de situação no topo, dados em grade, total em destaque e a nota fiscal como documento
    const banner=paid.has(st) ? `Pagamento confirmado${row.paid_at ? ` em ${portalDate(row.paid_at)}` : ''}` : label;
    return `<details class="pb-row" data-pb-month="${esc(monthKey(row))}"><summary>${dateBadge(monthKey(row))}<span class="pb-row-main"><strong>${esc(row.package_name || sub?.package_name || 'Mensalidade')}</strong><small>${esc(when)}</small></span><span class="pb-row-end"><b>${amount(total(row)) ? portalMoney(total(row)) : '—'}</b>${chipHtml(row)}</span>${ico('chevron','pb-i pb-i-sm pb-chev')}</summary><div class="pb-row-body"><div class="pb-rcpt-status ${tone}">${ico(icon,'pb-i pb-i-sm')}${esc(banner)}</div>${paymentDetail(row)}${paid.has(st) ? invoiceCards(row) : ''}</div></details>`;
  }

  async function load() {
    state.loading = true;
    try {
      const { data, error } = await financeDbClient().rpc('billing_portal_data');
      if (error) throw error;
      if (!data || !Array.isArray(data.payments) || !Array.isArray(data.subscriptions) || !Array.isArray(data.invoices)) throw new Error('Resposta indisponível');
      state.payments = data.payments; state.subscriptions = data.subscriptions; state.invoices = data.invoices; state.error = '';
      if(state.payments.some(p=>p.forecast_terms)) {
        try { const {buildForecast}=await import('./billing-forecast.mjs?v=3'); const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
          for(const row of state.payments) { try { Object.assign(row,buildForecast(row,today)||{}); } catch { /* A malformed estimate cannot block invoices or payments. */ } }
        } catch { /* Estimates are optional; payment remains server-revalidated. */ }
      }
    } catch {
      state.payments = []; state.subscriptions = []; state.invoices = [];
      state.error = 'Não foi possível carregar as cobranças. Tente atualizar em instantes.';
    } finally { state.loading = false; state.loaded = true; }
    try {const {data,error}=await financeDbClient().rpc('billing_delinquency_state');state.delinquency=!error && Array.isArray(data)?data:[];}catch{state.delinquency=[];}
    try { await window.PortalPackages?.load(); } catch { /* Pacotes são opcionais: a mensalidade segue funcionando. */ }
    notify();
  }
  async function autoRequest(action,subscriptionId,extra={}) {
    const sub=state.subscriptions.find(row=>row.id===subscriptionId && row.athlete_id===PORTAL.selected && row.automatic_mode==='PIX_AUTOMATIC');
    if(!sub)throw new Error('Mensalidade não vinculada ao atleta selecionado.');
    const {data,error}=await financeDbClient().functions.invoke('billing-pix-automatic',{body:{action,subscriptionId,...extra}});
    if(error || !data || data.error)throw new Error(data?.error || 'Não foi possível consultar o Pix Automático. Tente atualizar.');
    return data;
  }
  function autoQr(result,id) {
    const dialog=document.querySelector('#billingDialog'),pix=result.pix;
    if(result.ready===true){state.automaticConsent=null;dialog.close();return;}
    if(!pix?.payload){message('A autorização ainda não foi confirmada. Atualize para consultar novamente.');return;}
    const qr=typeof pix.encodedImage==='string' && /^[A-Za-z0-9+/=\r\n]+$/.test(pix.encodedImage) && pix.encodedImage.length<1000000 ? pix.encodedImage.replace(/[\r\n]/g,'') : '';
    dialog.innerHTML=`<div class="billing-dialog-content">${dialogHead('Autorizar no seu banco')}<p>Este QR reúne o primeiro pagamento e o pedido de autorização para os próximos meses. Confira os valores e confirme a autorização no aplicativo do seu banco. Ela ainda não está ativa.</p><div class="billing-pix">${qr ? `<img src="data:image/png;base64,${qr}" alt="QR de primeiro pagamento e autorização Pix Automático" width="220" height="220">` : ''}<label for="billingPixCode">Pix copia e cola para autorização</label><textarea id="billingPixCode" readonly rows="3">${esc(pix.payload)}</textarea><button class="btn sm" data-billing-copy>Copiar código</button><p id="billingCopyStatus" role="status"></p></div><div id="billingDialogMessage" role="status"></div><button class="btn primary pb-cta" data-billing-auto-status="${esc(id)}">Já autorizei: consultar confirmação</button></div>`;
    openSheet(dialog);
  }
  async function automaticAction(target) {
    if(state.busy)return;
    state.busy=true;target.disabled=true;loading(target,true);
    try{
      if(target.hasAttribute('data-billing-auto-prepare')){
        const id=target.dataset.billingAutoPrepare,result=await autoRequest('prepare',id);
        if(!result.consentToken || !Number.isSafeInteger(result.firstPaymentCents) || !Number.isSafeInteger(result.recurringValueCents))throw new Error('Plano de autorização indisponível.');
        state.automaticConsent={id,athleteId:PORTAL.selected,token:result.consentToken};
        const dialog=document.querySelector('#billingDialog');
        dialog.innerHTML=`<div class="billing-dialog-content">${dialogHead('Pix Automático')}<p>Primeiro pagamento: <strong>${portalMoney(result.firstPaymentCents)}</strong> · competência ${esc(result.firstCompetence || '')}.</p><p>Próximos débitos mensais: <strong>${portalMoney(result.recurringValueCents)}</strong>, a partir de <strong>${portalDate(result.startDate)}</strong>.</p><p>${esc(result.description || '')}</p><p>A confirmação final será feita por você no aplicativo do banco. Você poderá cancelar a autorização. Nenhuma mensalidade é considerada paga antes da confirmação do Asaas.</p><label class="billing-consent-check"><input type="checkbox" id="billingAutoAccept"> Quero iniciar a autorização do primeiro pagamento e dos débitos mensais descritos acima.</label><div id="billingDialogMessage" role="status"></div><button class="btn primary pb-cta" data-billing-auto-consent="${esc(id)}">Gerar QR de autorização</button></div>`;
        openSheet(dialog);
      }else if(target.hasAttribute('data-billing-auto-consent')){
        const id=target.dataset.billingAutoConsent,plan=state.automaticConsent;
        if(!plan || plan.id!==id || plan.athleteId!==PORTAL.selected || !document.querySelector('#billingAutoAccept')?.checked)throw new Error('Marque a confirmação para iniciar a autorização.');
        const result=await autoRequest('consent',id,{consentToken:plan.token,confirm:true});state.automaticConsent=null;autoQr(result,id);
      }else if(target.hasAttribute('data-billing-auto-status')){
        const id=target.dataset.billingAutoStatus,result=await autoRequest('status',id);autoQr(result,id);if(result.ready){await load();portalRender();}
      }else if(target.hasAttribute('data-billing-auto-cancel')){
        const id=target.dataset.billingAutoCancel,dialog=document.querySelector('#billingDialog');
        dialog.innerHTML=`<div class="billing-dialog-content">${dialogHead('Cancelar Pix Automático?')}<p>Os próximos débitos automáticos deixarão de ser programados. Mensalidades já emitidas permanecem devidas e precisam ser acompanhadas. Esta ação não estorna pagamentos.</p><div class="pbd-actions"><button class="btn" data-billing-close>Manter autorização</button><button class="btn danger" data-billing-auto-cancel-confirm="${esc(id)}">Confirmar cancelamento</button></div><div id="billingDialogMessage" class="pbd-msg" role="status"></div></div>`;openSheet(dialog);
      }else if(target.hasAttribute('data-billing-auto-cancel-confirm')){
        await autoRequest('cancel',target.dataset.billingAutoCancelConfirm,{confirm:true});document.querySelector('#billingDialog').close();await load();portalRender();
      }
    }catch(error){message(error.message);}finally{state.busy=false;target.disabled=false;loading(target,false);}
  }
  // Atleta isento (v2_athlete_payment_settings.exempt, migração 096): mês a mês marcado como isento, sem cobranças
  function exemptView(athlete) {
    return `<section class="portal-billing pb" aria-labelledby="billingTitle">
      <div class="pb-head"><h2 id="billingTitle">Mensalidades</h2></div>
      <section class="pb-sum is-ok"><div class="pb-sum-main"><span class="pb-sum-pill">${ico('shield','pb-i pb-i-sm')}Atleta isento(a)</span>
        <div class="pb-sum-big"><b>Sem mensalidades</b></div><p class="pb-sum-note">Não há mensalidades a pagar enquanto a isenção estiver valendo. Despesas de competições, viagens e uniformes seguem à parte.</p></div>
      ${yearStrip([], athlete)}</section></section>`;
  }
  function render(athlete) {
    // Isento: a isenção cobre só mensalidades (contrato, 4.11); outra cobrança em aberto (competição, evento) segue na tela normal
    if (PORTAL.exempt?.has?.(athlete.id) && !state.payments.some(p=>p.athlete_id===athlete.id && payable.has(up(p)) && p.kind && p.kind!=='mensalidade')) return exemptView(athlete);
    // Cobranças removidas pelo sistema (ex.: troca de forma de pagamento) não fazem parte do histórico
    const rows=state.payments.filter(p=>p.athlete_id===athlete.id && up(p)!=='DELETED');
    const open=rows.filter(p=>payable.has(up(p))).sort((a,b)=>String(a.due_date||'').localeCompare(String(b.due_date||'')));
    const overdue=open.filter(isOverdue);
    const rest=rows.filter(p=>!payable.has(up(p))).sort((a,b)=>String(b.due_date||'').localeCompare(String(a.due_date||'')));
    // Atrasadas: um cartão grande para cada, da mais antiga à mais nova. Sem atraso, a próxima em aberto ganha o destaque.
    const focusList=overdue.length ? overdue : open.slice(0,1);
    const focus=focusList[0];
    const manualQueue=focusList.filter(p=>isOverdue(p) && !automaticPayment(p));
    const choice=state.subscriptions.find(s=>s.athlete_id===athlete.id && s.status==='awaiting_choice');
    // Sem cobrança ainda e com a forma por escolher: o próprio destaque convida a escolher
    const hero=!focus && choice
      ? (() => { const nb = choice.not_before && choice.not_before > todayKey() ? choice.not_before : '', firstDue = nb ? `${nb.slice(0, 7)}-${String(choice.due_day).padStart(2, '0')}` : ''; return `<section class="pb-hero is-open"><div class="pb-hero-top"><span>${nb ? 'Próximas mensalidades' : 'Primeira mensalidade'}</span><span class="pb-chip is-warn">Escolha a forma</span></div><div class="pb-hero-amount" data-count="${Number(choice.base_cents ?? choice.value_cents)}">${portalMoney(choice.base_cents ?? choice.value_cents)}</div><p class="pb-hero-sub">${nb ? `Sua primeira mensalidade já foi paga na matrícula. A próxima vence em ${portalDate(firstDue)} (todo dia ${esc(choice.due_day)}). Escolha como prefere pagar.` : `Todo dia ${esc(choice.due_day)} · escolha como prefere pagar para liberar a cobrança.`}</p><button class="btn primary pb-cta" data-billing-choose="${esc(choice.id)}">Escolher forma de pagamento</button><p class="pbd-foot">${nb ? 'Com cartão, você não precisa entrar aqui todo mês. O Pix Automático fica disponível a partir do mês seguinte à matrícula.' : 'Com cartão ou Pix Automático, você não precisa entrar aqui todo mês.'}</p></section>`; })()
      : focus
      ? `<div class="pb-paylist">${focusList.map((row,i)=>bigCard(row,manualQueue.indexOf(row),manualQueue.length,i)).join('')}</div>`
      : '';
    const others=open.filter(p=>!focusList.includes(p));
    setTimeout(countUp, 0);
    setTimeout(returnNotice, 0);
    return `<section class="portal-billing pb" aria-labelledby="billingTitle">
      <div class="pb-head"><h2 id="billingTitle">Mensalidades</h2><button class="btn sm ghost" data-billing-refresh ${state.busy || state.loading ? 'disabled' : ''} aria-label="Atualizar mensalidades">${ico('refresh','pb-i pb-i-sm')}Atualizar</button></div>
      <div id="billingMessage" class="pb-message" role="status" aria-live="polite">${state.error ? `<p class="billing-warning">${esc(state.error)}</p>` : ''}</div>
      ${state.error ? '' : summary(athlete, rows, overdue, open, choice)}
      ${state.error ? '' : hero}
      ${others.length ? `<h3 class="pb-title">${ico('clock','pb-i pb-i-sm')}Também em aberto</h3><div class="pb-list">${others.map(p=>`<div class="pb-open" data-pb-month="${esc(monthKey(p))}">${dateBadge(monthKey(p))}<span class="pb-row-main"><strong>${amount(total(p)) ? portalMoney(total(p)) : '—'}</strong><small>Vence ${portalDate(p.due_date)} · ${esc(chip(p)[0])}</small></span>${payButton(p,true)}</div>`).join('')}</div>` : ''}
      ${state.error ? '' : autoCard(athlete)}
      ${state.error ? '' : (window.PortalPackages?.render(athlete, { base: state.subscriptions.find(s => s.athlete_id === athlete.id && ['active', 'pending', 'awaiting_choice'].includes(s.status) && s.base_cents > 0)?.base_cents }) || '')}
      ${historyBlock(rest)}
    </section>`;
  }
  // Resumo para a Início: quantas mensalidades vencidas, quanto, e a próxima a vencer.
  function attention(athlete) {
    const rows=state.payments.filter(p=>p.athlete_id===athlete.id && payable.has(up(p)) && up(p)!=='DELETED');
    const overdue=rows.filter(isOverdue);
    const next=rows.filter(p=>!isOverdue(p)).sort((a,b)=>String(a.due_date||'').localeCompare(String(b.due_date||'')))[0];
    return { ready: state.loaded && !state.loading && !state.error, error: !!state.error, overdueCount: overdue.length,
      overdueCents: overdue.reduce((n,p)=>n+Number(total(p)||0),0), nextDue: next?.due_date || '', nextCents: next ? Number(total(next)||0) : 0 };
  }
  function notify() {
    // O aviso de atraso aparece no topo da aba Mensalidades; nada abre sobre a tela.
    const dialog=document.querySelector('#billingRestrictionDialog');
    if(dialog?.open) dialog.close();
  }
  function message(text) {
    const el = document.querySelector('#billingMessage');
    if (el) el.textContent = text;
    const dialogMessage = document.querySelector('#billingDialogMessage');
    if (dialogMessage) dialogMessage.textContent = text;
  }
  async function preview(id, trigger) {
    if (state.busy || state.error) return;
    const row = state.payments.find(p => p.id === id && p.athlete_id === PORTAL.selected);
    if (!row || isFuture(row) || automaticPayment(row) || !payable.has(String(row.status).toUpperCase()) || ['pending', 'updating'].includes(String(row.quote_state).toLowerCase())) return;
    state.busy = true; trigger.disabled = true; loading(trigger, true); state.choice = null;
    try {
      message('Consultando as formas de pagamento…');
      const { data, error } = await financeDbClient().functions.invoke('billing-portal', { body: { action: 'preview', paymentId: id } });
      if (error || !data || data.error) throw new Error('Não foi possível consultar as opções. Atualize as cobranças e tente novamente.');
      if (PORTAL.tab !== 'pay' || PORTAL.selected !== row.athlete_id) return;
      if (data.canChangeMethod !== true) {
        state.busy = false;
        await payment(id, trigger);
        return;
      }
      const quotes = Array.isArray(data.quotes) ? data.quotes.filter(q => ['PIX', 'CREDIT_CARD'].includes(q.method) && amount(total(q))) : [];
      if (!quotes.length) throw new Error('Os preços das formas de pagamento ainda não estão disponíveis.');
      state.choice = { id, athleteId: row.athlete_id, methods: quotes.map(q => q.method) };
      const dialog = document.querySelector('#billingDialog');
      const first = quotes[0].method;
      dialog.innerHTML = `<div class="billing-dialog-content">${dialogHead('Como você quer pagar?', `${esc(monthName(monthKey(row)))} · vence ${portalDate(row.due_date)}`)}<div class="pbd-options" role="radiogroup" aria-label="Forma de pagamento">${quotes.map(q => { const adj=Number(q.method_adjustment_cents||0); return `<label class="pbd-option"><input type="radio" name="pbdMethod" value="${esc(q.method)}" ${q.method===first ? 'checked' : ''}><span class="pbd-option-main"><strong>${q.method === 'PIX' ? 'Pix' : 'Cartão de crédito'}</strong><small>${adj ? `${adj < 0 ? 'Desconto' : 'Acréscimo'} de ${portalMoney(Math.abs(adj))}` : 'Sem acréscimo'}${Number(q.fine_cents)+Number(q.interest_cents) ? ' · inclui multa e juros' : ''}</small></span><b>${portalMoney(total(q))}</b></label>`; }).join('')}</div><details class="pbd-more"><summary>Ver composição do valor</summary>${quotes.map(q => `<div class="pbd-comp"><strong>${q.method === 'PIX' ? 'Pix' : 'Cartão de crédito'}</strong>${composition(q)}</div>`).join('')}</details><div id="billingDialogMessage" class="pbd-msg" role="status" aria-live="polite"></div><button class="btn primary pb-cta" data-billing-confirm="${esc(id)}" data-billing-method="${esc(first)}">Continuar</button><p class="pbd-foot">Vale só para esta cobrança. O valor é conferido no Asaas antes do pagamento.</p></div>`;
      dialog.querySelectorAll('input[name=pbdMethod]').forEach(r => r.onchange = () => { dialog.querySelector('[data-billing-confirm]').dataset.billingMethod = r.value; });
      openSheet(dialog);
      message('');
    } catch (error) { message(error.message); }
    finally { state.busy = false; trigger.disabled = false; loading(trigger, false); }
  }
  async function payment(id, trigger, method = null) {
    if (state.busy || state.error) return;
    if (method && (!state.choice || state.choice.id !== id || state.choice.athleteId !== PORTAL.selected || !state.choice.methods.includes(method))) return;
    const row = state.payments.find(p => p.id === id && p.athlete_id === PORTAL.selected);
    if (!row || isFuture(row) || automaticPayment(row) || !payable.has(String(row.status).toUpperCase()) || ['pending', 'updating'].includes(String(row.quote_state).toLowerCase())) return;
    state.busy = true; trigger.disabled = true; loading(trigger, true);
    let opened = false;
    try {
      message('Consultando o valor atualizado no Asaas…');
      const { data, error } = await financeDbClient().functions.invoke('billing-portal', { body: { action: 'payment', paymentId: id, ...(method ? { method } : {}) } });
      if (error || !data || data.error) throw new Error('Não foi possível revalidar a cobrança. Atualize os dados e tente novamente.');
      if (data.paid === true || paid.has(String(data.quote?.status).toUpperCase())) {
        state.choice = null;
        await load(); portalRender(); celebrate(state.payments.find(p => p.id === id) || row);
        return;
      }
      const quote = data.quote;
      if (!quote || !['current', 'legacy'].includes(String(quote.quote_state || '').toLowerCase()) || !amount(total(quote))) throw new Error('O valor ainda está em atualização. Aguarde e atualize as cobranças antes de pagar.');
      if (quote.status && !payable.has(String(quote.status).toUpperCase())) throw new Error('Esta cobrança não está disponível para pagamento. Atualize os dados.');
      if (PORTAL.tab !== 'pay' || PORTAL.selected !== row.athlete_id) return;
      if (method && !state.choice) return;
      const url = safeUrl(data.invoiceUrl, true);
      const pix = data.pix && typeof data.pix.payload === 'string' && data.pix.payload ? data.pix : null;
      if (!url && !pix) throw new Error('As opções de pagamento ainda não estão disponíveis.');
      const dialog = document.querySelector('#billingDialog');
      const qr = pix && typeof pix.encodedImage === 'string' && /^[A-Za-z0-9+/=\r\n]+$/.test(pix.encodedImage) && pix.encodedImage.length < 1000000 ? pix.encodedImage.replace(/[\r\n]/g, '') : '';
      const isCard = (method || row.billing_type || state.subscriptions.find(s => s.id === row.subscription_id)?.method) === 'CREDIT_CARD';
      dialog.innerHTML = `<div class="billing-dialog-content">${dialogHead(isCard ? 'Pagar com cartão' : 'Pagar com Pix', `${esc(monthName(monthKey(row)))} · <b>${amount(total(quote)) ? portalMoney(total(quote)) : ''}</b>`)}${pix && !isCard ? `<div class="billing-pix pbd-pix">${qr ? `<img src="data:image/png;base64,${qr}" alt="QR Code Pix desta cobrança" width="200" height="200">` : ''}<p class="pbd-hint">Abra o app do seu banco, escolha Pix e leia o QR Code, ou copie o código abaixo.</p><textarea id="billingPixCode" readonly rows="3">${esc(pix.payload)}</textarea><button class="btn primary pb-cta" data-billing-copy>Copiar código Pix</button><p id="billingCopyStatus" role="status" aria-live="polite"></p></div>` : ''}${url ? `<a class="btn ${isCard || !pix ? 'primary pb-cta' : 'ghost pbd-link'}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${isCard ? 'Abrir página segura de pagamento' : 'Abrir página do Asaas'}</a>` : ''}<details class="pbd-more"><summary>Ver composição do valor</summary>${composition(quote)}</details><button class="btn pbd-return" data-billing-return>Já paguei · atualizar</button><p class="pbd-foot">A mensalidade aparece como paga assim que o Asaas confirmar.</p></div>`;
      state.choice = null;
      state.watching = id; openSheet(dialog); opened = true; message('');
    } catch (error) { message(error.message); }
    finally { state.busy = false; loading(trigger, false); if (!opened) trigger.disabled = false; }
  }
  // ─── Escolha da forma de pagamento na Área do Atleta ───
  const choiceLabel = { PIX_AUTOMATIC: ['Pix Automático', 'Você autoriza uma vez no app do banco e o débito é automático todo mês.', 'Recomendado'],
    CREDIT_CARD: ['Cartão de crédito', 'Cadastre o cartão uma vez numa página segura. Cobrança automática todo mês.', ''],
    PIX: ['Pix mensal', 'Todo mês você recebe um Pix para pagar por aqui.', ''] };
  async function chooseOpen(id, trigger) {
    const dialog=document.querySelector('#billingDialog');
    loading(trigger,true); trigger.disabled=true;
    try {
      const {data,error}=await financeDbClient().functions.invoke('billing-asaas',{body:{action:'choice_quote',subscriptionId:id}});
      if(error || !data || data.error || !Array.isArray(data.options)) throw new Error(data?.error || 'Não foi possível carregar as opções agora. Tente atualizar.');
      const first=data.options[0]?.method;
      if(!first) throw new Error('Não há outra forma de pagamento disponível no momento.');
      const names={PIX_AUTOMATIC:'Pix Automático',CREDIT_CARD:'Cartão de crédito',PIX:'Pix mensal'};
      const changing=!!data.current;
      dialog.innerHTML=`<div class="billing-dialog-content">${dialogHead(changing ? 'Trocar forma de pagamento' : 'Como você quer pagar?', changing ? `Forma atual: <b>${names[data.current] || 'Pix mensal'}</b> · todo dia ${esc(data.dueDay)}` : `Mensalidade de ${esc(portalCurrent()?.full_name || '')} · todo dia ${esc(data.dueDay)}`)}<div class="pbd-options" role="radiogroup" aria-label="Forma de pagamento">${data.options.map(o=>{const [n,d,tag]=choiceLabel[o.method];return `<label class="pbd-option"><input type="radio" name="pbdChoice" value="${esc(o.method)}" ${o.method===first?'checked':''}><span class="pbd-option-main"><strong>${n}${tag?` <em class="pbd-tag">${tag}</em>`:''}</strong><small>${d}</small></span><b>${portalMoney(o.totalCents)}<small>/mês</small></b></label>`;}).join('')}</div><div id="billingDialogMessage" class="pbd-msg" role="status" aria-live="polite"></div><button class="btn primary pb-cta" data-billing-choose-confirm="${esc(id)}">${changing ? 'Trocar' : 'Confirmar'}</button><p class="pbd-foot">${changing ? 'A forma atual continua valendo até a nova ser confirmada. Nada é cobrado em dobro.' : 'Você pode trocar a forma de pagamento quando quiser.'}</p></div>`;
      openSheet(dialog);
    } catch(e) { message(e.message); }
    finally { loading(trigger,false); trigger.disabled=false; }
  }
  async function chooseConfirm(id, trigger) {
    const method=document.querySelector('input[name=pbdChoice]:checked')?.value;
    if(!method) return;
    loading(trigger,true); trigger.disabled=true; state.busy=true;
    try {
      const {data,error}=await financeDbClient().functions.invoke('billing-asaas',{body:{action:'choose',subscriptionId:id,method}});
      let body=data; if(error){ try{ body=await error.context.json(); }catch{ body=null; } }
      if(!body || body.error || !body.ok) throw new Error(body?.error || 'Não foi possível registrar a escolha. Tente novamente.');
      await load(); portalRender();
      const dialog=document.querySelector('#billingDialog');
      if(method==='CREDIT_CARD' && body.checkoutUrl){
        dialog.innerHTML=`<div class="billing-dialog-content pbd-success">${'<svg class="pbd-check" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24"/><path d="M15 27l7 7 15-16"/></svg>'}<h2 id="billingDialogTitle">Agora cadastre o cartão</h2><p>Abra a página segura do Asaas e cadastre o cartão uma única vez.</p><a class="btn primary pb-cta" href="${esc(safeUrl(body.checkoutUrl,true))}" target="_blank" rel="noopener noreferrer">Cadastrar cartão</a><button class="btn pbd-return" data-billing-return>Já cadastrei · atualizar</button></div>`;
        openSheet(dialog);
      } else if(method==='PIX_AUTOMATIC'){
        state.busy=false; dialog.close();
        const target=body.subscriptionId || id;
        const btn=document.querySelector(`[data-billing-auto-prepare="${CSS.escape(target)}"]`); if(btn) await automaticAction(btn);
      } else {
        dialog.innerHTML=`<div class="billing-dialog-content pbd-success"><svg class="pbd-check" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24"/><path d="M15 27l7 7 15-16"/></svg><h2 id="billingDialogTitle">${body.changed ? 'Forma de pagamento trocada!' : 'Tudo certo!'}</h2><p>Todo mês a mensalidade aparece aqui com o Pix pronto para pagar.${body.nextDueDate ? ` Primeiro vencimento: ${portalDate(body.nextDueDate)}.` : ''}</p><button class="btn primary pb-cta" data-billing-close>Ver mensalidade</button></div>`;
        openSheet(dialog);
      }
    } catch(e) { message(e.message); }
    finally { state.busy=false; loading(trigger,false); trigger.disabled=false; }
  }
  document.addEventListener('click', async event => {
    const choose=event.target.closest('[data-billing-choose],[data-billing-choose-confirm],[data-billing-change]');
    if(choose){ event.preventDefault(); if(choose.hasAttribute('data-billing-choose-confirm')) await chooseConfirm(choose.dataset.billingChooseConfirm, choose); else await chooseOpen(choose.dataset.billingChoose || choose.dataset.billingChange, choose); return; }
  });
  document.addEventListener('pointerdown', event => {
    const btn=event.target.closest('.pb .pb-cta:not(:disabled),.pb .pb-doc-actions .btn,.pb .pb-open .btn:not(:disabled),.pb-mt[data-pb-jump]');
    if(!btn || calm()) return;
    try { if(event.pointerType==='touch') navigator.vibrate?.(8); } catch { /* vibração é opcional */ }
    if(btn.classList.contains('pb-mt')) return; // o mês só afunda; a onda ficaria cortada
    const box=btn.getBoundingClientRect(), size=Math.max(box.width,box.height)*2.2, dot=document.createElement('span');
    dot.className='pb-ripple'; dot.style.cssText=`width:${size}px;height:${size}px;left:${event.clientX-box.left-size/2}px;top:${event.clientY-box.top-size/2}px`;
    btn.appendChild(dot); dot.addEventListener('animationend',()=>dot.remove(),{once:true});
  });
  document.addEventListener('click', event => {
    const jump=event.target.closest('[data-pb-jump]'); if(!jump) return;
    const el=document.querySelector(`[data-pb-month="${CSS.escape(jump.dataset.pbJump)}"]`); if(!el) return;
    const fold=el.closest?.('.pb-hist-more'); if(fold) fold.open=true;
    if(el.tagName==='DETAILS') el.open=true;
    el.scrollIntoView({behavior:calm()?'auto':'smooth',block:'center'}); el.classList.remove('pb-flash'); void el.offsetWidth; el.classList.add('pb-flash');
  });
  document.addEventListener('click', async event => {
    const target = event.target.closest('[data-billing-refresh],[data-billing-pay],[data-billing-confirm],[data-billing-close],[data-billing-copy],[data-billing-return],[data-billing-dismiss-notice],[data-billing-view-debts],[data-billing-auto-prepare],[data-billing-auto-consent],[data-billing-auto-status],[data-billing-auto-cancel],[data-billing-auto-cancel-confirm]');
    if (!target) return;
    if(['data-billing-auto-prepare','data-billing-auto-consent','data-billing-auto-status','data-billing-auto-cancel','data-billing-auto-cancel-confirm'].some(attr=>target.hasAttribute(attr))){await automaticAction(target);return;}
    if(target.hasAttribute('data-billing-dismiss-notice')){document.querySelector('#billingRestrictionDialog')?.close();return;}
    if(target.hasAttribute('data-billing-view-debts')){document.querySelector('#billingRestrictionDialog')?.close();PORTAL.tab='pay';portalRender();return;}
    if (target.hasAttribute('data-billing-pay')) { await preview(target.dataset.billingPay, target); return; }
    if (target.hasAttribute('data-billing-confirm')) { await payment(target.dataset.billingConfirm, target, target.dataset.billingMethod); return; }
    const dialog = document.querySelector('#billingDialog');
    if (target.hasAttribute('data-billing-close')) { state.choice = null;state.automaticConsent=null; dialog.close(); portalRender(); return; }
    if (target.hasAttribute('data-billing-copy')) {
      const code = document.querySelector('#billingPixCode'), result = document.querySelector('#billingCopyStatus');
      try { await navigator.clipboard.writeText(code.value); result.textContent = 'Agora é só colar no app do seu banco.';
        const label = target.textContent; target.classList.add('is-done'); target.textContent = '✓ Código copiado';
        setTimeout(() => { if (target.isConnected) { target.classList.remove('is-done'); target.textContent = label; } }, 2200); }
      catch { code.focus(); code.select(); result.textContent = 'Selecione e copie o código Pix acima.'; }
      return;
    }
    if (state.busy || state.loading) return;
    state.choice = null;
    if (dialog.open) dialog.close();
    const watched = target.hasAttribute('data-billing-return') ? state.watching : null;
    target.disabled = true; loading(target, true); message('Atualizando cobranças…'); await load(); portalRender(); message('');
    if (watched) { state.watching = null; const row = state.payments.find(p => p.id === watched);
      if (row && paid.has(up(row))) celebrate(row); else message('Ainda não recebemos a confirmação do Asaas. Se você já pagou, aguarde alguns instantes e atualize.'); }
  });
  document.addEventListener('close', event => { if (event.target.id === 'billingDialog') { state.choice = null; portalRender(); } }, true);
  // Para a tela de pacotes: cobranças do atleta (só leitura) e a data de hoje em Brasília
  const paymentsOf = athleteId => state.payments.filter(p => p.athlete_id === athleteId && up(p) !== 'DELETED').map(p => ({ status: up(p), due_date: p.due_date, reference_month: p.reference_month }));
  return { load, render, attention, safeUrl, notify, ui: { openSheet, dialogHead, loading, message, safeUrl, monthName, shortMonth, payments: paymentsOf, today: todayKey } };
})();
