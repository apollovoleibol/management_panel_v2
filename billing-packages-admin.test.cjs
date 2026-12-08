// Aba "Pacotes" da equipe: lista, análise do pedido de saída, aprovação com segundo fator e recusa.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const pkg = { id: 'k1', athlete_id: 'a1', status: 'exit_requested', method: 'PIX', start_month: '2027-02-01', months: 6, total_cents: 79650, discount_percent: 11.5, paid_at: '2027-02-01T10:00:00Z', policy_snapshot: { exitFeePercent: 20 } };
const exit = (over = {}) => ({ id: 'e1', package_id: 'k1', status: 'requested', requested_at: '2027-03-10T12:00:00Z', exemption: null, reason: 'Mudei de planos', months_used: 2, used_cents: 30000, balance_cents: 49650, fee_percent: 20, fee_cents: 9930, refund_cents: 39720, ...over });

function fixture({ exits = [exit()], packages = [pkg], invoke } = {}) {
  const els = {}, toasts = [], calls = [], state = { dialog: '', mfa: 0, confirm: [] };
  const el = sel => els[sel] || (els[sel] = { innerHTML: '', textContent: '', checked: false, disabled: false, lastChild: { textContent: '' }, addEventListener(_, fn) { this.change = fn; }, onclick: null });
  const context = {
    S: { page: 'billing' }, render() {}, esc: v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    money: c => `R$ ${(c / 100).toFixed(2).replace('.', ',')}`, billDate: d => String(d).slice(0, 10), billMatches: () => true,
    ATHLETES: [{ id: 'a1', name: 'Ana Souza' }], emptyState: t => `<div class="empty">${t}</div>`, icon: n => `<i>${n}</i>`, toast: (m, bad) => toasts.push([m, !!bad]),
    openDialog: html => { state.dialog = html; for (const k of Object.keys(els)) delete els[k]; }, closeDialog() { state.closed = true; }, dHead: (a, b, c = '') => `<h2>${a} ${b} ${c}</h2>`, $: el,
    confirmBox: async o => { state.confirm.push(o); return true; }, billingErrorCode: async e => e.code || null, apolloEnsureMfa: async () => { state.mfa++; return true; },
    financeDbClient: () => ({
      from: t => ({ select: () => ({ order: async () => ({ data: t === 'billing_packages' ? packages : exits, error: null }) }) }),
      functions: { invoke: async (name, { body }) => { assert.equal(name, 'billing-package'); calls.push(JSON.parse(JSON.stringify(body))); return invoke ? invoke(body, calls.length) : { data: { ok: true } }; } }
    })
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync('js/billing-packages-admin.js', 'utf8') + '\nthis.api={billPackagesLoad,billPackagesBody,billPkPending,billPkReview,billingPackageAction,packageInvoke};', context);
  return { api: context.api, context, els, el, toasts, calls, state };
}

test('the tab lists exit requests first, with the real numbers, then every package', async () => {
  const f = fixture(); await f.api.billPackagesLoad(true);
  const html = f.api.billPackagesBody();
  assert.equal(f.api.billPkPending().length, 1);
  assert.match(html, /Pedidos de saída para decidir[\s\S]*Ana Souza[\s\S]*fev\/27 a jul\/27/); assert.match(html, /R\$ 397,20/); assert.match(html, /data-act="pk-review" data-id="e1"/);
  assert.match(html, /Todos os pacotes[\s\S]*R\$ 796,50[\s\S]*11,5% de desconto[\s\S]*Saída pedida/);
  const empty = fixture({ exits: [], packages: [] }); await empty.api.billPackagesLoad(true); assert.match(empty.api.billPackagesBody(), /Nenhum pacote contratado/); assert.equal(empty.api.billPkPending().length, 0);
});

test('approved refunds wait visibly for the Asaas and disappear once refunded', async () => {
  const f = fixture({ exits: [exit({ status: 'approved', decided_at: '2027-03-11T10:00:00Z' })] }); await f.api.billPackagesLoad(true);
  const html = f.api.billPackagesBody(); assert.match(html, /Devoluções aguardando o Asaas[\s\S]*Ana Souza[\s\S]*R\$ 397,20/); assert.doesNotMatch(html, /Pedidos de saída para decidir/);
  const done = fixture({ exits: [exit({ status: 'refunded' })] }); await done.api.billPackagesLoad(true); assert.doesNotMatch(done.api.billPackagesBody(), /aguardando o Asaas/);
});

test('reviewing a plain request shows the fee and approving sends only the exit id', async () => {
  const f = fixture(); await f.api.billPackagesLoad(true); f.api.billPkReview('e1');
  assert.match(f.state.dialog, /Taxa de saída \(20%\)/); assert.match(f.state.dialog, /R\$ 99,30/); assert.match(f.state.dialog, /Devolver a quem pagou[\s\S]*R\$ 397,20/); assert.doesNotMatch(f.state.dialog, /pkExempt/);
  await f.el('#pkApprove').onclick();
  assert.match(f.state.confirm[0].text, /R\$ 397,20/); assert.match(f.state.confirm[0].text, /não pode ser desfeita/);
  assert.deepEqual(f.calls, [{ action: 'exit_approve', exitId: 'e1', exemptionAccepted: false }]);
  assert.match(f.toasts.at(-1)[0], /Saída aprovada/);
});

test('a claimed exemption only waives the fee after the staff confirms the document', async () => {
  const f = fixture({ exits: [exit({ exemption: 'atestado', fee_percent: 0, fee_cents: 0, refund_cents: 49650 })] }); await f.api.billPackagesLoad(true); f.api.billPkReview('e1');
  assert.match(f.state.dialog, /Atestado/); assert.match(f.state.dialog, /pkExempt/);
  assert.match(f.el('#pkTotals').innerHTML, /R\$ 99,30/); assert.match(f.el('#pkTotals').innerHTML, /R\$ 397,20/);     // sem conferir: taxa de 20% aplicada
  f.el('#pkExempt').checked = true; f.el('#pkExempt').change();
  assert.match(f.el('#pkTotals').innerHTML, /R\$ 0,00/); assert.match(f.el('#pkTotals').innerHTML, /R\$ 496,50/);
  assert.match(f.el('#pkApprove').lastChild.textContent, /R\$ 496,50/);
  await f.el('#pkApprove').onclick(); assert.deepEqual(f.calls, [{ action: 'exit_approve', exitId: 'e1', exemptionAccepted: true }]);
  const unchecked = fixture({ exits: [exit({ exemption: 'atestado' })] }); await unchecked.api.billPackagesLoad(true); unchecked.api.billPkReview('e1');
  await unchecked.el('#pkApprove').onclick(); assert.equal(unchecked.calls[0].exemptionAccepted, false);
});

test('regret within seven days is a full refund without a fee line to discuss', async () => {
  const f = fixture({ exits: [exit({ exemption: 'arrependimento', months_used: 0, used_cents: 0, balance_cents: 79650, fee_percent: 0, fee_cents: 0, refund_cents: 79650 })] }); await f.api.billPackagesLoad(true); f.api.billPkReview('e1');
  assert.match(f.state.dialog, /devolução integral, sem taxa/); assert.doesNotMatch(f.state.dialog, /pkExempt/); assert.match(f.state.dialog, /Devolver a quem pagou[\s\S]*R\$ 796,50/);
});

test('the second factor is asked once and the call repeats; a refusal stays on screen', async () => {
  let n = 0;
  const f = fixture({ invoke: async () => (++n === 1 ? { error: { code: 'MFA_REQUIRED', message: 'x', context: {} } } : { data: { ok: true } }) });
  await f.api.billPackagesLoad(true); f.api.billPkReview('e1'); await f.el('#pkApprove').onclick();
  assert.equal(f.state.mfa, 1); assert.equal(f.calls.length, 2); assert.match(f.toasts.at(-1)[0], /Saída aprovada/);
  const bad = fixture({ invoke: async () => ({ data: { error: 'Pedido de saída não encontrado ou já decidido.' } }) }); await bad.api.billPackagesLoad(true); bad.api.billPkReview('e1'); await bad.el('#pkApprove').onclick();
  assert.match(bad.el('#pkErr').textContent, /já decidido/); assert.ok(!bad.state.closed);
  const declined = fixture({ invoke: async () => ({ error: { code: 'MFA_REQUIRED', message: 'x', context: {} } }) }); declined.context.apolloEnsureMfa = async () => false;
  await declined.api.billPackagesLoad(true); declined.api.billPkReview('e1'); await declined.el('#pkApprove').onclick(); assert.match(declined.el('#pkErr').textContent, /segundo fator/);
});

test('rejecting keeps the package and does not touch the refund', async () => {
  const f = fixture(); await f.api.billPackagesLoad(true); f.api.billPkReview('e1'); await f.el('#pkReject').onclick();
  assert.deepEqual(f.calls, [{ action: 'exit_reject', exitId: 'e1' }]); assert.match(f.state.confirm[0].text, /continua ativo/); assert.match(f.toasts.at(-1)[0], /Pedido recusado/);
  const gone = fixture({ exits: [exit({ status: 'refunded' })] }); await gone.api.billPackagesLoad(true); gone.api.billPkReview('e1'); assert.match(gone.toasts.at(-1)[0], /já foi decidido/);
});
