// Mensalidades v3: regras puras (mens-core.js), paridade com a Área do atleta, exportação .xlsx e ligação na página.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const MC = require('./js/mens-core.js');
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8').split('\r\n').join('\n');

const TODAY = '2027-03-15';

// ─── Paridade: a função monthStatus da Área do atleta, extraída do próprio arquivo, contra MensCore.monthState ───
function portalMonthStatus(today) {
  const src = read('js/portal-billing.js');
  const start = src.indexOf('function monthStatus(');
  const end = src.indexOf('\n  }\n', start) + 4;
  assert.ok(start > 0 && end > start, 'monthStatus existe em portal-billing.js');
  const body = src.slice(start, end);
  const paid = new Set(['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH']);
  const canceled = new Set(['CANCELED', 'CANCELLED', 'DELETED', 'REFUNDED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL']);
  const payable = new Set(['PENDING', 'OVERDUE']);
  const todayKey = () => today;
  const up = row => String(row.status || '').toUpperCase();
  const monthKey = row => { const c = String(row.reference_month || row.due_date || '').slice(0, 7); return /^\d{4}-(0[1-9]|1[0-2])$/.test(c) ? c : 'unknown'; };
  const isOverdue = row => payable.has(up(row)) && (up(row) === 'OVERDUE' || (/^\d{4}-\d{2}-\d{2}$/.test(row.due_date || '') && row.due_date < todayKey()));
  const isFuture = row => monthKey(row) !== 'unknown' && monthKey(row) > todayKey().slice(0, 7) && !isOverdue(row);
  return new Function('paid', 'canceled', 'payable', 'todayKey', 'up', 'monthKey', 'isOverdue', 'isFuture', `${body}; return monthStatus;`)(paid, canceled, payable, todayKey, up, monthKey, isOverdue, isFuture);
}

test('o status de cada mês é idêntico ao da Área do atleta (função extraída de portal-billing.js)', () => {
  const portal = portalMonthStatus(TODAY);
  const statuses = ['PENDING', 'OVERDUE', 'RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH', 'REFUNDED', 'DELETED', 'CANCELED', 'REFUND_IN_PROGRESS', 'pending'];
  const dues = ['2027-01-10', '2027-02-10', '2027-03-10', '2027-03-20', '2027-04-10', '2027-05-10', ''];
  const pks = [{}, { '2027-03': 'covered' }, { '2027-03': 'wait' }, { '2027-03': 'refunded' }, { '2027-03': 'used' }, { '2027-04': 'covered' }];
  let seed = 7; const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  let compared = 0;
  for (let i = 0; i < 4000; i++) {
    const rows = Array.from({ length: rnd(4) }, () => { const d = dues[rnd(dues.length)]; return { status: statuses[rnd(statuses.length)], due_date: d, reference_month: rnd(3) ? (d ? `${d.slice(0, 7)}-01` : '') : null }; });
    const pk = pks[rnd(pks.length)];
    for (const key of ['2027-01', '2027-02', '2027-03', '2027-04', '2027-05']) {
      assert.equal(MC.monthState(rows, key, pk, TODAY), portal(rows, key, pk), JSON.stringify({ rows, key, pk }));
      compared++;
    }
  }
  assert.ok(compared === 20000);
});

test('ano do atleta: meses antes da entrada ficam "antes da entrada"; depois, sem cobrança', () => {
  const states = MC.yearStates([{ status: 'RECEIVED', due_date: '2027-03-10' }], {}, 2027, TODAY, '2027-03-02');
  assert.deepEqual(states.slice(0, 4).map(s => s.state), ['before', 'before', 'paid', 'soon']);
  assert.equal(states[0].key, '2027-01');
  assert.equal(MC.yearStates([], {}, 2027, TODAY, '2026-05-01')[0].state, 'none', 'quem entrou antes do ano não tem "antes da entrada"');
});

test('meses de pacote seguem a mesma leitura de portal-packages.js', () => {
  const pk = MC.packageMonths([
    { athlete_id: 'a', status: 'active', covered_months: [{ month: '2027-03-01', status: 'covered' }, { month: '2027-02-01', status: 'used' }] },
    { athlete_id: 'a', status: 'awaiting_payment', covered_months: [{ month: '2027-06-01', status: 'covered' }] },
    { athlete_id: 'b', status: 'active', covered_months: [{ month: '2027-03-01', status: 'covered' }] }], 'a');
  assert.deepEqual(pk, { '2027-03': 'covered', '2027-02': 'used', '2027-06': 'wait' });
  assert.equal(MC.monthState([], '2027-02', pk, TODAY), 'paid', 'mês de pacote já usado aparece como pago, como na Área do atleta');
});

test('débitos de 2026 viram cobranças; a cobrança Asaas do próprio débito não é contada duas vezes', () => {
  const list = MC.unifyCharges([
    { id: 'p1', status: 'PENDING', subscription_id: 's', due_date: '2027-03-10', value_cents: 100 },
    { id: 'p2', status: 'PENDING', kind: 'debito', due_date: '2027-03-01', value_cents: 300 },
    { id: 'p3', status: 'DELETED', due_date: '2027-03-01', value_cents: 300 },
    { id: 'p4', status: 'RECEIVED', package_id: 'k', due_date: '2027-01-02', value_cents: 900 }],
    [{ id: 9, athlete_id: 'a', ref_month: '2026-10-01', amount_cents: 15990, status: 'aberto' }]);
  assert.deepEqual(list.map(c => [c.id, c.kind]), [['p1', 'mensalidade'], ['p4', 'pacote'], ['debt-9', 'debito']]);
  const debt = list[2];
  assert.equal(debt.due_date, '2026-10-10'); assert.equal(debt.status, 'OVERDUE'); assert.equal(debt.source, 'tecnofit');
  assert.equal(MC.daysLate(debt, TODAY), 156);
});

test('resumo financeiro: previsto, recebido, em atraso e inadimplência', () => {
  const charges = [
    { athlete_id: 'a', status: 'RECEIVED', due_date: '2027-03-10', paid_at: '2027-03-09', value_cents: 10000 },
    { athlete_id: 'b', status: 'OVERDUE', due_date: '2027-03-10', value_cents: 20000 },
    { athlete_id: 'c', status: 'PENDING', due_date: '2027-03-20', value_cents: 30000 },
    { athlete_id: 'b', status: 'OVERDUE', due_date: '2027-02-10', value_cents: 20000 },
    { athlete_id: 'd', status: 'RECEIVED', due_date: '2027-02-10', paid_at: '2027-02-10', value_cents: 5000 },
    { athlete_id: 'e', status: 'DELETED', due_date: '2027-03-10', value_cents: 99999 }];
  const s = MC.summary({ charges, today: TODAY, year: 2027, expectedByMonth: { '2027-03': 7000, '2027-04': 40000 } });
  assert.equal(s.forecastMonth, 10000 + 20000 + 30000 + 7000);
  assert.equal(s.receivedMonth, 10000); assert.equal(s.openMonth, 30000);
  assert.equal(s.overdue, 40000); assert.equal(s.overdueAthletes, 1); assert.equal(s.overdueCount, 2);
  assert.equal(s.receivedYear, 15000); assert.equal(s.onTimeRate, 50);
  assert.equal(s.delinquencyRate, Math.round(40000 / 55000 * 1000) / 10);
  assert.equal(s.toReceiveYear, 30000 + 7000 + 40000);
});

test('envelhecimento da dívida e previsto × recebido por mês', () => {
  const charges = [{ athlete_id: 'a', status: 'OVERDUE', due_date: '2027-03-01', value_cents: 100 }, { athlete_id: 'a', status: 'OVERDUE', due_date: '2027-01-01', value_cents: 200 },
    { athlete_id: 'b', status: 'OVERDUE', due_date: '2026-10-01', value_cents: 400 }, { athlete_id: 'c', status: 'RECEIVED', due_date: '2027-01-10', paid_at: '2027-01-12', value_cents: 1000, net_cents: 950 }];
  assert.deepEqual(MC.aging(charges, TODAY).map(b => [b.cents, b.count, b.athletes]), [[100, 1, 1], [0, 0, 0], [200, 1, 1], [400, 1, 1]]);
  const jan = MC.monthly(charges, 2027, {}, TODAY)[0];
  assert.deepEqual([jan.forecast, jan.received, jan.net, jan.overdue], [1200, 1000, 950, 200]);
});

test('mensagem de WhatsApp do inadimplente segue o modelo da administração, com o Pix Copia e Cola', () => {
  const t = MC.whatsappText({ payer: 'Marcos Silva', athlete: 'Ana Silva', minor: true, months: ['2027-02'], due: '2027-02-10', today: TODAY, cents: 19569, pix: '000201PIX' });
  assert.equal(t, 'Olá, Marcos. A mensalidade de fevereiro de Ana venceu há 33 dias. O valor pendente é de R$ 195,69. Para pagar agora mesmo, utilize o código Pix Copia e Cola abaixo:\n000201PIX\nAdministração | Apollo Voleibol');
  assert.match(MC.whatsappText({ payer: 'Joana', minor: false, months: ['2027-03'], due: '2027-03-14', today: TODAY, cents: 100, pix: 'X' }), /^Olá, Joana\. A sua mensalidade de março venceu há 1 dia\./);
  assert.match(MC.whatsappText({ payer: 'Paulo', athlete: 'Bia', minor: true, kind: 'debito', months: ['2026-09', '2026-10'], due: '2026-09-10', today: TODAY, cents: 37980, pix: 'X' }),
    /^Olá, Paulo\. As mensalidades de setembro e outubro de Bia venceram há 186 dias\. O valor pendente é de R\$ 379,80\./, 'débito de vários meses: um Pix só, todos os meses citados');
  assert.match(MC.whatsappText({ payer: 'Joana', minor: false, kind: 'avulsa', description: 'Uniforme 2027', due: '2027-03-10', today: TODAY, cents: 12000, pix: 'X' }), /A sua cobrança “Uniforme 2027” venceu há 5 dias/);
  assert.match(MC.whatsappText({ payer: 'Joana', minor: false, months: ['2027-03'], due: '2027-03-20', today: TODAY, cents: 100, link: 'https://x' }), /vence em 5 dias \(20\/03\/2027\)\. O valor é de R\$ 1,00\. Para pagar, acesse: https:\/\/x/);
  assert.equal(MC.whatsappText({ payer: 'Jo', months: ['2027-03'], due: '2027-03-01', today: TODAY, cents: 1, pix: 'P' }, { overdue: '{nome}|{dias}|{pix}|{x}' }), 'Jo|14 dias|P|{x}', 'modelo editado em Configurações');
  assert.equal(MC.waUrl('(11) 98765-4321', 'a b'), 'https://wa.me/5511987654321?text=a%20b');
  assert.equal(MC.waUrl('5511987654321', 'x'), 'https://wa.me/5511987654321?text=x');
  assert.equal(MC.waUrl('', 'x'), 'https://wa.me/?text=x', 'sem telefone: o WhatsApp abre para escolher o contato');
});

test('o modelo padrão da página usa as variáveis certas e exige o {pix}', () => {
  const page = read('js/mens-page.js'), cfg = read('js/mens-config.js');
  assert.match(page, /wa_overdue: MensCore\.WA_OVERDUE/);
  assert.match(page, /MC\.whatsappText\(/, 'a página usa a mesma montagem testada aqui');
  assert.match(cfg, /includes\('\{pix\}'\)/, 'salvar recusa a mensagem de inadimplente sem o código Pix');
  assert.match(page, /new ClipboardItem\(\{ 'text\/plain': textP\.then/, 'a cópia é pedida no próprio clique, com a mensagem ainda sendo montada (o navegador não bloqueia)');
  assert.match(page, /navigator\.clipboard\.writeText\(text\)/, 'plano B quando o navegador não aceita ClipboardItem');
  assert.match(page, /onTime: !MC\.isOverdue\(ch, mensToday\(\)\)/, 'em dia pela regra do dia útil: lembrete, não cobrança de atraso');
  assert.match(page, /reminderPix: cfg\.wa_reminder_pix/);
  assert.match(cfg, /data-ms-cfg="wa_reminder_pix"/, 'o modelo do lembrete com Pix é editável em Configurações');
});

test('lembrete em dia leva o Pix Copia e Cola da própria cobrança', () => {
  const t = MC.whatsappText({ payer: 'Joana', minor: false, months: ['2027-03'], due: '2027-03-20', today: TODAY, cents: 18990, pix: '000201ABC' });
  assert.equal(t, 'Olá, Joana. A sua mensalidade de março vence em 5 dias (20/03/2027). O valor é de R$ 189,90. Para pagar agora mesmo, utilize o código Pix Copia e Cola abaixo:\n000201ABC\nAdministração | Apollo Voleibol');
  assert.match(MC.whatsappText({ payer: 'Joana', minor: false, months: ['2027-03'], due: '2027-03-20', today: TODAY, cents: 1, link: 'https://x' }), /Para pagar, acesse: https:\/\/x/, 'sem Pix (cartão): vai o link');
  assert.equal(MC.whatsappText({ payer: 'Jo', months: ['2027-03'], due: '2027-03-20', today: TODAY, cents: 1, pix: 'P' }, { reminderPix: '{nome}|{pix}' }), 'Jo|P', 'modelo editado em Configurações');
  // Vencimento num sábado, ainda em dia (paga até o 1º dia útil): a mensagem não fala em atraso
  const sat = MC.whatsappText({ payer: 'Jo', minor: false, months: ['2027-03'], due: '2027-03-13', today: '2027-03-14', cents: 100, pix: 'P', onTime: true });
  assert.match(sat, /vence hoje/); assert.doesNotMatch(sat, /venceu/);
});

test('CSV no padrão do Excel brasileiro e dias da semana', () => {
  assert.equal(MC.csv([['a;b', 'c"d', 1], ['x\ny', '', null]]), '﻿"a;b";"c""d";1\r\n"x\ny";;');
  assert.equal(MC.centsCell(18990), '189,90');
  assert.equal(MC.daysText([5, 2]), 'Terça e sexta');
  assert.equal(MC.daysText([6, 1, 3]), 'Segunda, quarta e sábado');
  assert.deepEqual(MC.parseDays('Terça e sexta'), [2, 5]);
  assert.deepEqual(MC.parseDays('Segunda, quarta e sábado'), [1, 3, 6]);
  assert.deepEqual(MC.parseDays(MC.daysText([0, 4])), [0, 4]);
});

// ─── Exportação .xlsx: mens-reports.js num contexto isolado, com JSZip de vendor/ ───
test('o .xlsx gerado é um pacote Office Open XML válido, com moeda numérica e uma planilha por relatório', async () => {
  const JSZip = require('./vendor/jszip.min.js');
  const ctx = { JSZip, MC, MensCore: MC, document: { addEventListener() { } }, console };
  vm.createContext(ctx);
  vm.runInContext(read('js/mens-reports.js') + '\n;this.mensXlsx = mensXlsx;', ctx);
  const reps = [
    { title: 'Inadimplência por atleta', cols: [['Atleta', 'text'], ['Dias', 'num'], ['Valor', 'money'], ['%', 'pct'], ['Jan', 'text']], rows: [['Ana & <Bia>', 12, { cents: 18990 }, 12.5, { state: 'late' }]], total: ['Total', 12, { cents: 18990 }, 100, ''] },
    { title: 'Inadimplência por atleta', cols: [['A', 'text']], rows: [] }];
  const buf = await ctx.mensXlsx(reps);
  const zip = await JSZip.loadAsync(buf);
  for (const part of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']) assert.ok(zip.file(part), part);
  const s1 = await zip.file('xl/worksheets/sheet1.xml').async('string'), wb = await zip.file('xl/workbook.xml').async('string');
  assert.match(s1, /<c r="A2" t="inlineStr" s="0"><is><t xml:space="preserve">Ana &amp; &lt;Bia&gt;<\/t><\/is><\/c>/);
  assert.match(s1, /<c r="C2" s="2"><v>189\.90<\/v><\/c>/, 'moeda vai como número com formato R$');
  assert.match(s1, /<c r="D2" s="3"><v>0\.1250<\/v><\/c>/, 'percentual vai como fração com formato %');
  assert.match(s1, />Atrasada</, 'o status do mês vira texto');
  assert.match(s1, /<autoFilter ref="A1:E2"\/>/);
  assert.equal((wb.match(/<sheet /g) || []).length, 2);
  assert.notEqual(wb.match(/name="([^"]+)" sheetId="1"/)[1], wb.match(/name="([^"]+)" sheetId="2"/)[1], 'planilhas com nomes únicos');
  if (process.env.MENS_XLSX_OUT) fs.writeFileSync(process.env.MENS_XLSX_OUT, buf);
});

test('a página nova está ligada no painel e substitui a antiga', () => {
  const html = read('index.html');
  const order = ['js/billing-page.js', 'js/billing-rules-ui.js', 'js/mens-core.js', 'js/mens-page.js', 'js/mens-config.js', 'js/mens-reports.js', 'js/main.js'].map(f => html.indexOf(f));
  assert.ok(order.every((v, i) => v > 0 && (i === 0 || v > order[i - 1])), 'mens-* carregam depois de billing-page.js (renderBilling novo vence) e antes de main.js');
  assert.match(html, /mensalidades\.css/);
  assert.doesNotMatch(html, /preview-mens-stub/, 'o stub da prévia nunca entra no painel de verdade');
  const legacy = read('js/billing-page.js');
  assert.match(legacy, /const BILL_SANDBOX = false/, 'o aviso de ambiente de testes não aparece mais em produção');
  assert.doesNotMatch(legacy, /^function renderBilling\(/m);
  assert.match(read('js/mens-page.js'), /^function renderBilling\(/m);
  const main = read('js/main.js');
  for (const a of ['ms-new-charge', 'ms-cancel-charge', 'ms-cfg-save', 'ms-plan-save']) assert.match(main, new RegExp(`'${a}'`), `${a} bloqueado no modo "Visualizar como"`);
});

test('o webhook grava o tipo de cada cobrança (rematrícula, débito, matrícula, pacote, avulsa, mensalidade)', async () => {
  const { paymentKind, debtAthlete, reenrollmentId } = await import('./supabase/functions/_shared/billing-kind.mjs');
  const id = '6f1c2d3e-4b5a-4c6d-8e7f-001122334455';
  assert.equal(paymentKind({ externalReference: `reenroll-debt:${id}` }), 'debito');
  assert.equal(paymentKind({ externalReference: `reenroll:${id}` }), 'rematricula');
  assert.equal(paymentKind({ externalReference: 'avulsa:x' }), 'avulsa');
  assert.equal(paymentKind({ externalReference: 'qualquer', ownEnrollment: { id: 1 } }), 'matricula');
  assert.equal(paymentKind({ ownPackage: { id: 1 }, subscription: { id: 2 } }), 'pacote');
  assert.equal(paymentKind({ subscription: { id: 2 } }), 'mensalidade');
  assert.equal(paymentKind({ externalReference: 'manual' }), null, 'desconhecida não grava tipo');
  assert.equal(debtAthlete(`reenroll-debt:${id}`), id); assert.equal(reenrollmentId(`reenroll:${id}`), id); assert.equal(debtAthlete(`reenroll:${id}`), null);
  const hook = read('supabase/functions/billing-webhook/index.ts');
  assert.match(hook, /\.\.\.\(kind \? \{ kind \} : \{\}\)/, 'só envia o tipo quando sabe (não apaga o tipo de uma linha já classificada)');
  assert.match(hook, /athlete_id: sub\?\.athlete_id \|\| ownEnrollment\?\.athlete_id \|\| refAthlete \|\| null/);
  // Sem tipo gravado, o débito pago some da lista (o débito já está em reenroll_debts): confere a deduplicação com o tipo do webhook
  const list = MC.unifyCharges([{ id: 'p', status: 'RECEIVED', kind: paymentKind({ externalReference: `reenroll-debt:${id}` }), value_cents: 100 }], [{ id: 1, athlete_id: id, ref_month: '2026-10-01', amount_cents: 100, status: 'pago' }]);
  assert.deepEqual(list.map(c => c.id), ['debt-1'], 'o débito quitado conta uma vez só');
});

test('hora do pagamento: instante do aviso do Asaas, em Brasília; o primeiro aviso de pago vale', async () => {
  const { eventInstant } = await import('./supabase/functions/_shared/billing-kind.mjs');
  assert.equal(eventInstant('2027-03-08 14:32:05', 'x'), '2027-03-08T17:32:05.000Z', 'dateCreated sem fuso = horário de Brasília');
  assert.equal(eventInstant('2027-03-08T14:32:05Z', 'x'), '2027-03-08T14:32:05.000Z');
  assert.equal(eventInstant('2027-03-08 14:32', 'x'), '2027-03-08T17:32:00.000Z');
  assert.equal(eventInstant('', 'chegada'), 'chegada'); assert.equal(eventInstant('08/03/2027', 'chegada'), 'chegada');
  const pp = MC.paidParts({ paid_at_ts: '2027-03-08T02:10:00.000Z' });
  assert.deepEqual(pp, { date: '2027-03-07', time: '23:10', hour: 23, weekday: 0 }, 'converte para Brasília (vira o dia)');
  assert.equal(MC.paidTime({ paid_at: '2027-03-08' }), '', 'sem instante, sem hora');
  const t = MC.timing([{ status: 'RECEIVED', paid_at_ts: '2027-03-08T22:00:00Z', value_cents: 100 }, { status: 'RECEIVED', paid_at_ts: '2027-03-09T12:30:00Z', value_cents: 50 },
    { status: 'RECEIVED', paid_at: '2027-03-09', value_cents: 7 }, { status: 'PENDING', paid_at_ts: '2027-03-09T12:30:00Z', value_cents: 999 }]);
  assert.deepEqual(t.rows.map(r => r.count), [0, 0, 1, 0, 0, 1, 0], '9h30 (manhã) e 19h (noite) em Brasília'); assert.equal(t.rows[5].byDay[1], 1, 'segunda, 19h');
  assert.equal(t.noTime, 1); assert.equal(t.noTimeCents, 7);
  // mergePayment grava a hora uma vez só e nunca em status não pago
  const { mergePayment } = await import('./supabase/functions/_shared/billing-webhook-merge.mjs');
  const rows = new Map();
  const admin = { from() { const q = { f: {}, op: 'select', v: null, select() { return q; }, eq(k, v) { q.f[k] = v; return q; }, in() { return q; }, is() { return q; }, or() { return q; }, maybeSingle() { return q; }, single() { return q; }, throwOnError() { return q; }, lte() { return q; }, order() { return q; }, limit() { return q; },
    upsert(v) { q.op = 'upsert'; q.v = v; return q; }, update(v) { q.op = 'update'; q.v = v; return q; },
    then(ok) { if (q.op === 'select') return Promise.resolve({ data: rows.get(q.f.asaas_payment_id) || null }).then(ok);
      const id = q.v.asaas_payment_id || q.f.asaas_payment_id; rows.set(id, { ...(rows.get(id) || {}), ...q.v }); return Promise.resolve({ data: [{ asaas_payment_id: id }] }).then(ok); } }; return q; } };
  const base = { env: 'production', asaas_payment_id: 'pay1', value_cents: 100 };
  await mergePayment(admin, { ...base, status: 'PENDING', paid_at_ts: '2027-01-01T00:00:00.000Z' });
  assert.equal(rows.get('pay1').paid_at_ts, undefined, 'pendente não ganha hora');
  await mergePayment(admin, { ...base, status: 'CONFIRMED', paid_at_ts: '2027-03-08T17:32:05.000Z' });
  await mergePayment(admin, { ...base, status: 'RECEIVED', paid_at_ts: '2027-04-08T10:00:00.000Z' });
  assert.equal(rows.get('pay1').paid_at_ts, '2027-03-08T17:32:05.000Z', 'cartão: a hora da confirmação, não a do repasse');
  const hook = read('supabase/functions/billing-webhook/index.ts');
  assert.match(hook, /paid_at_ts: eventInstant\(evt\?\.dateCreated, now\)/);
  assert.match(read('supabase/migrations/073_mensalidades_huddle.sql'), /add column if not exists paid_at_ts timestamptz/);
});

test('mensagem do inadimplente sem Pix leva o link, nunca "código Pix" seguido de um link', () => {
  const t = MC.whatsappText({ payer: 'Paulo', athlete: 'Bia', minor: true, months: ['2027-02'], due: '2027-02-10', today: TODAY, cents: 100, pix: null, link: 'https://pagar' });
  assert.match(t, /Para pagar agora mesmo, acesse: https:\/\/pagar/);
  assert.doesNotMatch(t, /Copia e Cola/);
});

test('a página lê só o ambiente em uso e mostra a matrícula no mês', () => {
  const page = read('js/mens-page.js');
  for (const t of ['billing_subscriptions', 'billing_payments', 'billing_customers', 'billing_packages']) assert.match(page, new RegExp(`from\\('${t}'\\)\\.select\\('[^']*'\\)\\.eq\\('env', MENS_ENV\\)`), t);
  assert.match(page, /\['mensalidade', 'debito', 'pacote', 'matricula'\]\.includes\(ch\.kind\)/);
});

test('ações que gravam pedem permissão de edição; o Asaas só é chamado pelo servidor', () => {
  const page = read('js/mens-page.js'), cfg = read('js/mens-config.js');
  for (const a of ['ms-new-charge', 'ms-new-sub', 'ms-cancel-charge']) assert.match(page, new RegExp(`data-act="${a}"[^>]*data-edit`), a);
  for (const a of ['ms-cfg-save', 'ms-plan-save', 'ms-plan-add']) assert.match(cfg, new RegExp(`data-act="${a}"[^>]*data-edit`), a);
  assert.doesNotMatch(page + cfg + read('js/mens-reports.js'), /asaas\.com\/v3|access_token/i);
  assert.match(page, /mensInvoke\(\{ action: 'pix', paymentId: ch\.id \}\)/);
});

// ─── Dia útil (contrato 2027, cláusula 4.2): Huddle e Área do atleta leem "em atraso" do mesmo jeito ───
test('vencimento no fim de semana ou feriado: em dia até o primeiro dia útil, igual na Área do atleta', () => {
  const src = read('js/portal-billing.js');
  const block = src.slice(src.indexOf('// <grace>'), src.indexOf('// </grace>'));
  assert.ok(block.includes('function isOverdue'), 'bloco <grace> existe em portal-billing.js');
  const payable = new Set(['PENDING', 'OVERDUE']), up = row => String(row.status || '').toUpperCase();
  const portalAt = today => new Function('payable', 'up', 'todayKey', `${block}; return isOverdue;`)(payable, up, () => today);
  const grace = { punctuality: 5 };
  // sábado 10/04/2027 → em dia até segunda 12/04; carnaval 08/02/2027 → em dia até quarta 10/02
  const cases = [
    [{ status: 'OVERDUE', due_date: '2027-04-10', policy_snapshot: grace }, '2027-04-12', false],
    [{ status: 'OVERDUE', due_date: '2027-04-10', policy_snapshot: grace }, '2027-04-13', true],
    [{ status: 'OVERDUE', due_date: '2027-02-08', forecast_terms: grace }, '2027-02-10', false],
    [{ status: 'PENDING', due_date: '2027-03-10', policy_snapshot: grace }, '2027-03-11', true],
    [{ status: 'OVERDUE', due_date: '2027-04-10', policy_snapshot: { punctuality: 0 } }, '2027-04-12', true], // sem o desconto: dias corridos
    [{ status: 'OVERDUE', due_date: '2026-10-31' }, '2026-11-02', true],
    [{ status: 'RECEIVED', due_date: '2027-04-10', policy_snapshot: grace }, '2027-04-20', false],
  ];
  for (const [row, today, late] of cases) {
    assert.equal(MC.isOverdue(row, today), late, JSON.stringify({ row, today }));
    assert.equal(portalAt(today)(row), late, `portal ${JSON.stringify({ row, today })}`);
  }
  assert.equal(MC.daysLate(cases[1][0], '2027-04-13'), 3); // passado o dia útil, conta desde o vencimento (como o servidor)
  // os feriados batem com o motor do servidor
  return import('./js/billing-rules.mjs').then(engine => {
    for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2029, 0, 1); t += 864e5) {
      const iso = new Date(t).toISOString().slice(0, 10);
      assert.equal(MC.businessDue(iso), engine.businessDue(iso), iso);
    }
  });
});
