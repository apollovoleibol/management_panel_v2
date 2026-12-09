const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function portalFixture(overrides = {}) {
  const listeners = {}, requests = [];
  const dialog = { classList:{add(){},remove(){},toggle(){},contains(){return false;}},setAttribute(){},offsetWidth:0,querySelectorAll:()=>[],querySelector:()=>null, open: false, innerHTML: '', showModal() { this.open = true; }, close() { this.open = false; } };
  const message = { textContent: '' };const autoAccept={checked:false};
  const notice={open:false,innerHTML:'',showModal(){this.open=true;},close(){this.open=false;}};
  const defaultPayment = { id: 'p', athlete_id: 'a', status: 'PENDING', value_cents: 10000, asaas_payment_id: 'pay1', billing_type: 'PIX' };
  const data = { payments: [defaultPayment], subscriptions: [], invoices: [], ...overrides };
  const quote = { status: 'PENDING', quote_state: 'current', base_cents: 10000, method_adjustment_cents: 0, principal_cents: 10000, fine_cents: 0, interest_cents: 0, total_cents: 10000 };
  let rpcError = null, rpcCalls = 0;
  const responses = { preview: { canChangeMethod: false, quotes: [] }, payment: { quote, invoiceUrl: 'https://sandbox.asaas.com/i/1', pix: null } };
  const context = {
    window: {}, URL, Intl, Date, Set, setTimeout: () => 0, requestAnimationFrame: () => 0, performance: { now: () => 0 }, CSS: { escape: v => String(v) },
    document: { addEventListener: (name, fn) => { listeners[name] = fn; }, querySelector: s => s === '#billingAutoAccept' ? autoAccept : s === '#billingRestrictionDialog' ? notice : s === '#billingDialog' ? dialog : s === '#billingMessage' ? message : s === '#billingDialogMessage' ? message : null },
    PORTAL: { athletes: [{ id: 'a', full_name: 'Ana' }], selected: 'a', tab: 'pay' },
    portalEsc: v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    portalDate: v => v || '—', portalMoney: v => `R$ ${v / 100}`, portalRender: () => {},
    financeDbClient: () => ({
      rpc: async name => { if(name==='billing_delinquency_state')return {data:overrides.delinquency || []}; rpcCalls++; return rpcError ? { error: rpcError } : { data }; },
      functions: { invoke: async (name, input) => { assert.ok(['billing-portal','billing-pix-automatic'].includes(name)); requests.push(JSON.parse(JSON.stringify(input.body))); return { data: responses[input.body.action] }; } }
    })
  };
  context.portalCurrent = () => context.PORTAL.athletes[0];
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'js/portal-billing.js'), 'utf8'), context);
  return {
    api: context.window.PortalBilling, context, data, quote, notice, autoAccept, responses, requests, dialog, message,
    rpcCalls: () => rpcCalls, failRpc: () => { rpcError = { message: 'missing RPC' }; },
    render: () => context.window.PortalBilling.render(context.PORTAL.athletes[0]),
    click: async (attribute, value = '', method = '') => {
      const target = { classList:{add(){},remove(){},toggle(){},contains(){return false;}},setAttribute(){},disabled: false, dataset: { billingPay: value, billingConfirm: value, billingMethod: method,billingAutoPrepare:value,billingAutoConsent:value,billingAutoStatus:value,billingAutoCancel:value,billingAutoCancelConfirm:value }, hasAttribute: name => name === attribute };
      await listeners.click({ target: { closest: () => target } });
    }
  };
}

test('payment links require HTTPS Asaas hosts and no embedded credentials', () => {
  const { api } = portalFixture();
  for (const url of ['javascript:alert(1)', 'http://asaas.com/pay', 'https://asaas.com.evil.test/pay', 'https://user:secret@asaas.com/pay']) assert.equal(api.safeUrl(url, true), '');
  assert.equal(api.safeUrl('https://sandbox.asaas.com/i/test', true), 'https://sandbox.asaas.com/i/test');
});

test('legacy totals retain unknown composition and family display is scoped', async () => {
  const f = portalFixture({ payments: [{ id: 'p', athlete_id: 'a', status: 'PENDING', value_cents: 12000 }, { id: 'other', athlete_id: 'b', status: 'PENDING', value_cents: 9000 }] });
  await f.api.load(); const html = f.render();
  assert.doesNotMatch(html, /<dt>Multa|<dt>Juros/);
  assert.match(html, /R\$ 120/); assert.doesNotMatch(html, /data-billing-pay="other"/);
  await f.click('data-billing-pay', 'other'); assert.equal(f.requests.length, 0);
});

test('invoice links appear only for authorized documents with safe URLs', async () => {
  for (const status of ['ERROR', 'PENDING', 'CANCELED', 'SYNCHRONIZED']) {
    const f = portalFixture({ payments: [{ id: 'p', athlete_id: 'a', status: 'RECEIVED', value_cents: 10000, asaas_payment_id: 'pay1' }], invoices: [{ asaas_payment_id: 'pay1', status, pdf_url: 'https://municipal.example/nf.pdf' }] });
    await f.api.load(); assert.doesNotMatch(f.render(), /href="https:\/\/municipal/);
  }
  const f = portalFixture({ payments: [{ id: 'p', athlete_id: 'a', status: 'RECEIVED', value_cents: 10000, asaas_payment_id: 'pay1' }], invoices: [{ asaas_payment_id: 'pay1', status: 'AUTHORIZED', pdf_url: 'https://municipal.example/nf.pdf', xml_url: 'javascript:alert(1)' }] });
  await f.api.load(); assert.match(f.render(), /href="https:\/\/municipal/); assert.doesNotMatch(f.render(), /javascript:/);
});

test('RPC failure stays section-scoped and discards previously usable payment actions', async () => {
  const f = portalFixture(); await f.api.load(); f.failRpc(); await f.api.load();
  assert.match(f.render(), /Não foi possível carregar as cobranças/); assert.doesNotMatch(f.render(), /data-billing-pay=/);
});

test('snapshot price chooser previews server totals before explicit method confirmation', async () => {
  const f = portalFixture(); f.responses.preview = { canChangeMethod: true, quotes: [{ ...f.quote, method: 'PIX', total_cents: 9500, method_adjustment_cents: -500 }, { ...f.quote, method: 'CREDIT_CARD', total_cents: 10100, method_adjustment_cents: 100 }] };
  await f.api.load(); await f.click('data-billing-pay', 'p');
  assert.deepEqual(f.requests, [{ action: 'preview', paymentId: 'p' }]);
  assert.equal(f.dialog.open, true); assert.match(f.dialog.innerHTML, /R\$ 95/); assert.match(f.dialog.innerHTML, /R\$ 101/);
  assert.match(f.dialog.innerHTML, /Vale só para esta cobrança/); assert.doesNotMatch(f.dialog.innerHTML, /href="https:\/\/sandbox/);
  await f.click('data-billing-confirm', 'p', 'CREDIT_CARD');
  assert.deepEqual(f.requests[1], { action: 'payment', paymentId: 'p', method: 'CREDIT_CARD' });
  assert.match(f.dialog.innerHTML, /Abrir página segura de pagamento/);
});

test('legacy checkout keeps current method and fails closed on uncertain server quote', async () => {
  const f = portalFixture(); f.responses.payment.quote = { ...f.quote, quote_state: 'uncertain' };
  await f.api.load(); await f.click('data-billing-pay', 'p');
  assert.deepEqual(f.requests, [{ action: 'preview', paymentId: 'p' }, { action: 'payment', paymentId: 'p' }]);
  assert.equal(f.dialog.open, false); assert.match(f.message.textContent, /atualização/);
});

test('provider paid response refreshes records without reopening checkout or inferring a receipt', async () => {
  const f = portalFixture(); f.responses.payment = { paid: true, quote: { ...f.quote, status: 'RECEIVED' }, invoiceUrl: 'https://sandbox.asaas.com/i/1' };
  await f.api.load(); await f.click('data-billing-pay', 'p');
  assert.equal(f.rpcCalls(), 2); assert.match(f.dialog.innerHTML, /Pagamento confirmado/); assert.doesNotMatch(f.dialog.innerHTML, /href=/);
});

test('Pix payload is escaped and checkout has no card data inputs', async () => {
  const f = portalFixture(); f.responses.payment.pix = { payload: '<script>evil</script>', encodedImage: 'aGVsbG8=' };
  await f.api.load(); await f.click('data-billing-pay', 'p');
  assert.match(f.dialog.innerHTML, /&lt;script&gt;evil/); assert.doesNotMatch(f.dialog.innerHTML, /<script>|type="(?:text|number)"/);
  assert.match(f.dialog.innerHTML, /assim que o Asaas confirmar/);
});

test('unknown quote readiness cannot expose a checkout even when total and link exist', async () => {
  const f = portalFixture(); f.responses.payment.quote = { ...f.quote, quote_state: 'failed' };
  await f.api.load(); await f.click('data-billing-pay', 'p');
  assert.equal(f.dialog.open, false); assert.match(f.message.textContent, /atualização/);
});

test('method confirmation requires a matching active preview choice', async () => {
  const f = portalFixture(); await f.api.load();
  await f.click('data-billing-confirm', 'p', 'CREDIT_CARD');
  assert.equal(f.requests.length, 0);
});

test('paid discrepancy displays provider total without a conflicting calculated breakdown', async () => {
  const f = portalFixture();
  f.data.payments = [{ ...f.data.payments[0], ...f.quote, status: 'RECEIVED', quote_state: 'discrepancy', value_cents: 10300, total_cents: 10300 }];
  await f.api.load(); const html = f.render();
  assert.match(html, /R\$ 103/);
  assert.match(html, /Pagamento confirmado com valor diferente do previsto\. A administração vai conferir esta cobrança\./);
  assert.doesNotMatch(html, /<dt>Mensalidade<|<dt>Multa|<dt>Juros/);
});
test('canceled titles never count as open and history lists each title separately', async () => {
 const f=portalFixture({payments:[{id:'paid',athlete_id:'a',reference_month:'2026-08',status:'RECEIVED',value_cents:20000},{id:'canceled',athlete_id:'a',reference_month:'2026-08',status:'CANCELED',value_cents:5000},{id:'pending',athlete_id:'a',reference_month:'2026-09',due_date:'2999-09-20',status:'PENDING',value_cents:20000}]});
 await f.api.load();const html=f.render();assert.equal((html.match(/class="pb-row"/g)||[]).length,2);assert.match(html,/data-billing-pay="pending"/);assert.doesNotMatch(html,/data-billing-pay="canceled"|R\$ 250/);
});
test('athlete billing has no configuration entry point and shows automatic read-only late forecast',async()=>{
 const f=portalFixture({payments:[{id:'p',athlete_id:'a',reference_month:'2026-10',status:'PENDING',value_cents:20000,forecast:[{date:'2026-10-27',days:7,totalCents:20500,fineCents:400,interestCents:100}],forecast_description:'Multa única de 2%. Juros simples proporcionais.'}]});
 await f.api.load();const html=f.render();assert.match(html,/Previsão de atraso/);assert.match(html,/R\$ 205/);assert.match(html,/Multa única de 2%/);assert.doesNotMatch(html,/data-billing-rules|Salvar nova versão|Ver regras e simulador/);
});
test('the oldest overdue charge is the highlighted one and a not-yet-due charge stays listed with its own action',async()=>{
 const f=portalFixture({payments:[{id:'one',athlete_id:'a',reference_month:'2999-10',due_date:'2999-10-20',status:'PENDING',value_cents:20000},{id:'two',athlete_id:'a',reference_month:'2026-09',due_date:'2026-09-20',status:'OVERDUE',value_cents:20800},{id:'three',athlete_id:'a',reference_month:'2026-08',due_date:'2026-08-20',status:'RECEIVED',value_cents:20000}]});await f.api.load();const html=f.render();
 const hero=html.slice(html.indexOf('class="pb-hero'),html.indexOf('</section>',html.indexOf('class="pb-hero')));assert.match(hero,/data-billing-pay="two"/);assert.match(hero,/Em atraso/);assert.match(html,/mensalidades? em atraso/);
 assert.match(html,/Também em aberto[^]*Prevista/);assert.match(html,/Histórico[^]*Paga/);
});
test('every overdue month gets its own big card, oldest first, titled "Mensalidade | MÊS" with days since the due date',async()=>{
 const f=portalFixture({payments:[{id:'oct',athlete_id:'a',reference_month:'2026-10',due_date:'2026-10-20',status:'OVERDUE',value_cents:20000},{id:'sep',athlete_id:'a',reference_month:'2026-09',due_date:'2026-09-27',status:'OVERDUE',value_cents:20800},{id:'future',athlete_id:'a',reference_month:'2999-01',due_date:'2999-01-20',status:'PENDING',value_cents:20000}]});await f.api.load();const html=f.render();
 const cards=html.match(/<section class="pb-hero is-bad/g)||[];assert.equal(cards.length,2);
 // Só a mais antiga tem o botão principal; a seguinte tem botão de contorno e a marcação "2 de 2"
 assert.match(html,/Pague primeiro[^]*class="btn primary pb-cta" data-billing-pay="sep"/);assert.match(html,/2 de 2[^]*class="btn pb-cta pb-cta-2" data-billing-pay="oct"/);
 // O alerta para leitor de tela cobre só a frase e o valor, não os 12 meses da faixa
 const alertBlock=/<div class="pb-sum-main" role="alert">([^]*?)<\/div>\s*<div class="pb-year"/.exec(html)?.[1]||'';
 assert.match(alertBlock,/2 mensalidades em atraso[^]*R\$ 408/);assert.doesNotMatch(alertBlock,/pb-mt/);
 assert.ok(html.indexOf('Mensalidade | SETEMBRO')>0 && html.indexOf('Mensalidade | SETEMBRO')<html.indexOf('Mensalidade | OUTUBRO'));
 assert.match(html,/Vence em: 2026-09-27 - há \d+ dias/);assert.doesNotMatch(html,/Mensalidade em aberto<|Setembro de 2026 · vence/);
 const afterCards=html.slice(html.indexOf('Mensalidade | OUTUBRO'));assert.match(afterCards,/Também em aberto[^]*Prevista/);
});
test('without overdue months the next open charge is the big card and says how many days are left',async()=>{
 const f=portalFixture({payments:[{id:'next',athlete_id:'a',reference_month:'2999-02',due_date:'2999-02-20',status:'PENDING',value_cents:20000}]});await f.api.load();const html=f.render();
 assert.match(html,/Mensalidade \| FEVEREIRO/);assert.match(html,/Vence em: 2999-02-20 - em \d+ dias/);assert.doesNotMatch(html,/pb-hero is-bad/);
});
test('the month-by-month strip shows the status of all twelve months at the top of the page',async()=>{
 const year=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric'}).format(new Date());
 const f=portalFixture({payments:[
  {id:'p1',athlete_id:'a',reference_month:`${year}-01`,due_date:`${year}-01-20`,status:'RECEIVED',value_cents:20000},
  {id:'p2',athlete_id:'a',reference_month:`${year}-02`,due_date:`${year}-02-20`,status:'OVERDUE',value_cents:20000},
  {id:'p3',athlete_id:'a',reference_month:`${year}-03`,due_date:`${year}-03-20`,status:'REFUNDED',value_cents:20000},
  {id:'p4',athlete_id:'a',reference_month:`${year}-04`,due_date:`${year}-04-20`,status:'CANCELED',value_cents:20000},
  {id:'p12',athlete_id:'a',reference_month:`${year}-12`,due_date:`${year}-12-31`,status:'PENDING',value_cents:20000}]});
 f.context.window.PortalPackages={render:()=>"",monthsOf:()=>({[`${year}-05`]:'covered',[`${year}-06`]:'wait',[`${year}-07`]:'refunded',[`${year}-08`]:'used'})};
 await f.api.load();const html=f.render();
 assert.equal((html.match(/class="pb-mt /g)||[]).length,12);
 assert.ok(html.indexOf('pb-sum')<html.indexOf('pb-year') && html.indexOf('pb-year')<html.indexOf('class="pb-hero'));
 const cls=m=>new RegExp(`class="pb-mt (is-\\w+)[^"]*"[^>]*><b>${m}</b>`).exec(html)?.[1];
 assert.equal(cls('jan'),'is-paid');assert.equal(cls('fev'),'is-late');assert.equal(cls('mar'),'is-refunded');assert.equal(cls('abr'),'is-canceled');
 assert.equal(cls('mai'),'is-pkg');assert.equal(cls('jun'),'is-pkgwait');assert.equal(cls('jul'),'is-refunded');assert.equal(cls('ago'),'is-paid');
 assert.match(html,/data-pb-jump="\d{4}-02"/);assert.doesNotMatch(html,/data-pb-jump="\d{4}-05"/);
 assert.match(html,/Mês coberto por pacote contratado/);assert.match(html,/Mês estornado/);
 // Mês sem nada para mostrar abaixo (pacote) não é botão; os demais são
 assert.match(html,/<span class="pb-mt is-pkg[^"]*"[^>]*role="img"/);assert.match(html,/<button type="button" class="pb-mt is-paid[^"]*"[^>]*data-pb-jump="\d{4}-01"/);
 assert.match(html,/<li class="is-pkg" tabindex="0">/);assert.doesNotMatch(html,/pb-progress|meses quitados/);
});
test('an athlete who joined during the shown year sees "Você entrou aqui!" and the earlier empty months explained',async()=>{
 const year=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric'}).format(new Date());
 const f=portalFixture({payments:[{id:'p7',athlete_id:'a',reference_month:`${year}-07`,due_date:`${year}-07-20`,status:'RECEIVED',value_cents:20000}]});
 f.context.PORTAL.athletes[0].joined_at=`${year}-07-05`;
 await f.api.load();const html=f.render();
 const cls=m=>new RegExp(`class="pb-mt (is-\\w+)([^"]*)"[^>]*><b>${m}</b>`).exec(html);
 for(const m of ['jan','fev','mar','abr','mai','jun']) assert.equal(cls(m)[1],'is-before',m);
 assert.equal(cls('jul')[1],'is-paid');assert.match(cls('jul')[2],/is-join/);
 assert.match(html,/julho: [^"]*\(mês da sua entrada na Apollo\)/i);
 assert.match(html,/<div class="pb-join" style="--col6:0;--col12:6">[\s\S]*Você entrou aqui![\s\S]*Antes de julho não havia mensalidade\./);
 assert.doesNotMatch(html,/<li class="is-before"/);
 // Entrou em janeiro: marca o mês, mas não fala de meses vazios (o marcador só vale para entradas a partir de maio de 2026)
 f.context.PORTAL.athletes[0].joined_at=`${year}-01-10`;
 if(`${year}-01`>='2026-05'){assert.match(f.render(),/Você entrou aqui!/);assert.doesNotMatch(f.render(),/não havia mensalidade/);assert.match(f.render(),/Sua entrada na Apollo foi em janeiro de \d{4}/);}
 else assert.doesNotMatch(f.render(),/pb-join|is-before/);
 // Entradas antes de maio de 2026 vieram da migração do Tecnofit: sem marcador
 if(year==='2026'){f.context.PORTAL.athletes[0].joined_at='2026-04-27';assert.doesNotMatch(f.render(),/pb-join|is-before/);f.context.PORTAL.athletes[0].joined_at='2026-05-06';assert.match(f.render(),/Você entrou aqui!/);}
 // Entrou em outro ano (ou sem data): sem marcador
 f.context.PORTAL.athletes[0].joined_at=`${Number(year)-1}-03-10`;
 assert.doesNotMatch(f.render(),/pb-join|is-before/);
 delete f.context.PORTAL.athletes[0].joined_at;
 assert.doesNotMatch(f.render(),/pb-join|is-before/);
});
test('history shows the three most recent charges and folds the rest under "Ver histórico completo"',async()=>{
 const f=portalFixture({payments:['01','02','03','04','05'].map(m=>({id:'h'+m,athlete_id:'a',reference_month:`2026-${m}`,due_date:`2026-${m}-20`,status:'RECEIVED',value_cents:20000}))});await f.api.load();const html=f.render();
 const [visible,folded]=html.split('<details class="pb-hist-more">');
 assert.equal((visible.match(/class="pb-row"/g)||[]).length,3);assert.equal((folded.match(/class="pb-row"/g)||[]).length,2);
 assert.match(folded,/Ver histórico completo <span>\(5\)<\/span>/);assert.match(visible,/data-pb-month="2026-05"/);
});
test('an overdue charge waiting for automatic debit is not told to "pay below" and joins no payment queue',async()=>{
 const f=portalFixture({subscriptions:[{id:'s',pix_automatic_ready:true}],payments:[{id:'auto',subscription_id:'s',athlete_id:'a',reference_month:'2026-10',due_date:'2026-10-20',status:'OVERDUE',value_cents:20000,billing_type:'PIX',automatic_debit_status:'SCHEDULED',automatic_debit_ready:true},{id:'manual',athlete_id:'a',reference_month:'2026-09',due_date:'2026-09-20',status:'OVERDUE',value_cents:20000,billing_type:'PIX'}]});
 await f.api.load();let html=f.render();
 assert.doesNotMatch(html,/Pague primeiro|2 de 2/);assert.match(html,/data-billing-pay="manual"/);assert.doesNotMatch(html,/data-billing-pay="auto"/);
 f.data.payments.splice(1,1);await f.api.load();html=f.render();
 assert.match(html,/débito automático ainda não foi confirmado pelo banco/);assert.doesNotMatch(html,/Regularize pelo botão/);
});
test('with nothing to pay the summary says everything is fine instead of an empty payment card',async()=>{
 const f=portalFixture({payments:[{id:'x',athlete_id:'a',reference_month:'2026-08',due_date:'2026-08-20',status:'RECEIVED',value_cents:20000}]});await f.api.load();const html=f.render();
 assert.match(html,/<section class="pb-sum is-ok">[^]*Tudo em dia/);assert.doesNotMatch(html,/class="pb-hero|role="alert"/);
});
test('a package month never hides an overdue charge and tiles are escaped, read-only buttons',async()=>{
 const year=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric'}).format(new Date());
 const f=portalFixture({payments:[{id:'late',athlete_id:'a',reference_month:`${year}-02`,due_date:`${year}-02-20`,status:'OVERDUE',value_cents:20000}]});
 f.context.window.PortalPackages={render:()=>"",monthsOf:()=>({[`${year}-02`]:'covered'})};await f.api.load();const html=f.render();
 assert.match(html,/class="pb-mt is-late"/);assert.doesNotMatch(html,/<button class="pb-mt[^>]*data-billing-pay/);
});
test('confirmed automatic debit replaces manual payment action but refusal keeps a recovery action',async()=>{
 const f=portalFixture({subscriptions:[{id:'s',pix_automatic_ready:true}],payments:[{id:'auto',subscription_id:'s',athlete_id:'a',status:'PENDING',value_cents:20000,billing_type:'PIX',automatic_debit_status:'SCHEDULED',automatic_debit_ready:true}]});await f.api.load();let html=f.render();assert.match(html,/cobrado automaticamente \(Pix Automático\)/);assert.doesNotMatch(html,/data-billing-pay="auto"/);
 f.data.payments[0].status='OVERDUE';f.data.payments[0].automatic_debit_status='REFUSED';await f.api.load();html=f.render();assert.match(html,/data-billing-pay="auto"/);assert.match(html,/não foi confirmado/);
});

test('late notice is inline, never opens over the screen and never invents staff delivery',async()=>{
 const f=portalFixture({payments:[{id:'p',athlete_id:'a',status:'OVERDUE',due_date:'2026-01-10',value_cents:20000}],delinquency:[{athlete_id:'a',overdue_count:1,blocked:true,coach_notified:false,admin_notified:false}]});await f.api.load();f.api.notify();
 assert.equal(f.notice.open,false);const html=f.render();assert.match(html,/condicionada à regularização/);assert.doesNotMatch(html,/já foram notificados/);
 f.context.PORTAL.selected='b';assert.doesNotMatch(f.api.render({id:'b',full_name:'B'}),/condicionada/);
});
test('automatic Pix QR requires explicit consent and stays pending until bank confirmation',async()=>{
 const f=portalFixture({subscriptions:[{id:'s',athlete_id:'a',automatic_mode:'PIX_AUTOMATIC',status:'pending',pix_authorization_available:true}]});
 f.responses.prepare={consentToken:'plan',firstPaymentCents:20000,recurringValueCents:20000,startDate:'2026-11-20',firstCompetence:'2026-10'};
 f.responses.consent={ready:false,authorizationStatus:'CREATED',pix:{payload:'demo code'}};
 await f.api.load();assert.match(f.render(),/Ativar Pix Automático/);await f.click('data-billing-auto-prepare','s');assert.match(f.dialog.innerHTML,/Primeiro pagamento/);
 await f.click('data-billing-auto-consent','s');assert.equal(f.requests.length,1);assert.match(f.message.textContent,/Marque/);
 f.autoAccept.checked=true;await f.click('data-billing-auto-consent','s');assert.equal(f.requests.length,2);assert.equal(f.requests[1].confirm,true);assert.equal(f.requests[1].consentToken,'plan');assert.match(f.dialog.innerHTML,/ainda não está ativa/);
});
test('changing athlete invalidates previous automatic Pix consent plan',async()=>{
 const f=portalFixture({subscriptions:[{id:'s',athlete_id:'a',automatic_mode:'PIX_AUTOMATIC',status:'pending',pix_authorization_available:true}]});f.responses.prepare={consentToken:'plan',firstPaymentCents:20000,recurringValueCents:20000,startDate:'2026-11-20'};await f.api.load();await f.click('data-billing-auto-prepare','s');f.context.PORTAL.selected='b';f.autoAccept.checked=true;await f.click('data-billing-auto-consent','s');assert.equal(f.requests.length,1);
});

test('automatic instruction awaiting scheduling suppresses manual action without claiming debit ready',async()=>{
 const f=portalFixture({subscriptions:[{id:'s',pix_automatic_ready:true}],payments:[{id:'auto',subscription_id:'s',athlete_id:'a',status:'PENDING',value_cents:20000,billing_type:'PIX',automatic_debit_status:'AWAITING_REQUEST',automatic_debit_ready:false}]});await f.api.load();const html=f.render();assert.match(html,/Débito automático em preparação/);assert.doesNotMatch(html,/Pagamento automático ativo|data-billing-pay="auto"/);
});

test('refused automatic Pix recovery opens existing fixed title without selecting a new method',async()=>{
 const f=portalFixture({subscriptions:[{id:'s',automatic_mode:'PIX_AUTOMATIC',pix_automatic_ready:true}],payments:[{id:'auto',athlete_id:'a',subscription_id:'s',status:'OVERDUE',billing_type:'PIX',value_cents:20000,automatic_debit_status:'REFUSED'}]});
 f.responses.preview={canChangeMethod:false,quotes:[]};f.responses.payment={quote:{...f.quote,total_cents:20000},invoiceUrl:'https://sandbox.asaas.com/i/existing',pix:null};
 await f.api.load();await f.click('data-billing-pay','auto');assert.deepEqual(f.requests,[{action:'preview',paymentId:'auto'},{action:'payment',paymentId:'auto'}]);assert.match(f.dialog.innerHTML,/sandbox\.asaas\.com\/i\/existing/);assert.doesNotMatch(f.dialog.innerHTML,/data-billing-confirm/);
});

test('future competence cannot be paid on its own and current month says pay',async()=>{
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),current=today.slice(0,7),d=new Date(today+'T00:00:00Z');d.setUTCMonth(d.getUTCMonth()+1,20);const next=d.toISOString().slice(0,7);
 const f=portalFixture({payments:[{id:'current',athlete_id:'a',status:'PENDING',reference_month:current,due_date:current+'-28',value_cents:20000},{id:'future',athlete_id:'a',status:'PENDING',reference_month:next,due_date:next+'-20',value_cents:20000}]});await f.api.load();const html=f.render();
 assert.match(html,/data-billing-pay="current"[^>]*>Pagar R\$ 200/);assert.doesNotMatch(html,/data-billing-pay="future"|Antecipar/);assert.match(html,/Prevista/);
 await f.click('data-billing-pay','future');assert.deepEqual(f.requests,[]);                       // nem pelo clique direto
 await f.click('data-billing-confirm','future','PIX');assert.deepEqual(f.requests,[]);
});

test('resumo da Início: não afirma "em dia" antes da primeira carga e soma atrasos e próximo vencimento', async () => {
  const f = portalFixture({ payments: [
    { id: 'o1', athlete_id: 'a', status: 'OVERDUE', value_cents: 10000, due_date: '2020-01-10' },
    { id: 'o2', athlete_id: 'a', status: 'OVERDUE', value_cents: 5000, due_date: '2020-02-10' },
    { id: 'n', athlete_id: 'a', status: 'PENDING', value_cents: 8000, due_date: '2999-01-10' },
    { id: 'x', athlete_id: 'b', status: 'OVERDUE', value_cents: 99900, due_date: '2020-01-10' }] });
  const athlete = f.context.PORTAL.athletes[0];
  assert.equal(f.api.attention(athlete).ready, false);
  await f.api.load();
  const a = f.api.attention(athlete);
  assert.equal(a.ready, true); assert.equal(a.overdueCount, 2); assert.equal(a.overdueCents, 15000);
  assert.equal(a.nextDue, '2999-01-10'); assert.equal(a.nextCents, 8000);
  f.failRpc(); await f.api.load();
  assert.deepEqual([f.api.attention(athlete).ready, f.api.attention(athlete).error], [false, true]);
});

test('assinatura da matrícula: explica que a primeira mensalidade já foi paga e quando começa a próxima', async () => {
  const future = '2999-03-01';
  const f = portalFixture({ payments: [], subscriptions: [{ id: 's1', athlete_id: 'a', status: 'awaiting_choice', base_cents: 10000, value_cents: 10000, due_day: 10, not_before: future }] });
  await f.api.load(); const html = f.render();
  assert.match(html, /Próximas mensalidades/); assert.match(html, /já foi paga na matrícula/); assert.match(html, /2999-03-10|10\/03\/2999|2999/);
  assert.match(html, /Pix Automático fica disponível a partir do mês seguinte/);
  const g = portalFixture({ payments: [], subscriptions: [{ id: 's1', athlete_id: 'a', status: 'awaiting_choice', base_cents: 10000, value_cents: 10000, due_day: 10, not_before: '2020-03-01' }] });
  await g.api.load(); assert.match(g.render(), /Primeira mensalidade/); assert.doesNotMatch(g.render(), /já foi paga na matrícula/);
});
