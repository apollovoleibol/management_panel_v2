const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const P = require('./js/plan-composition.js');

test('composição de planos: Armstrong com 1x, 2x e 3x, cada um com seu preço', () => {
  const rows = [P.newRow(3), P.newRow(1), P.newRow(2)];
  rows[0].price = '190'; rows[1].price = '109,90'; rows[2].price = '159,90';
  assert.equal(P.validateRows(rows), '');
  assert.deepEqual(P.labelsFromRows(rows), [
    '1x por semana - R$ 109,90 - sem taxa de matrícula',
    '2x por semana - R$ 159,90 - sem taxa de matrícula',
    '3x por semana - R$ 190,00 - sem taxa de matrícula']);
});

test('rótulos existentes são preservados enquanto o plano não muda; o que não segue o formato volta como está', () => {
  const { rows, others } = P.rowsFromLabels(['2x por semana - R$ 189,90 - com taxa de matrícula de R$ 50,00', 'Plano especial']);
  assert.deepEqual(P.labelsFromRows(rows, others), ['2x por semana - R$ 189,90 - com taxa de matrícula de R$ 50,00', 'Plano especial']);
  rows[0].price = '199,90';
  assert.equal(P.labelsFromRows(rows, others)[0], '2x por semana - R$ 199,90 - com taxa de matrícula de R$ 50,00');
});

test('validação e aviso', () => {
  const r = (d, p) => ({ ...P.newRow(d), price: p });
  assert.match(P.validateRows([r(2, '1'), r(2, '2')]), /mais de uma vez/);
  assert.match(P.validateRows([r(1, '')]), /Informe a mensalidade/);
  assert.match(P.validateRows([r(9, '1')]), /de 1 a 7/);
  assert.equal(P.planWarning([{ days: 3 }], 2), '3x por semana excede os 2 treino(s) semanais da grade desta equipe.');
});

test('o rótulo gerado é lido pelo Huddle (livePlan), pelo enroll e pelo chatbot', () => {
  const label = P.planLabel(2, 15990);
  assert.equal(Number((label.match(/(\d+)\s*x\s*por\s*semana/i) || [])[1]), 2);
  assert.equal((label.match(/R\$\s*([\d.]+,\d{2})/) || [])[1], '159,90');
  const enroll = fs.readFileSync(`${__dirname}/supabase/functions/_shared/enrollment.mjs`, 'utf8');
  assert.ok(enroll.includes(String.raw`por\s*semana\D+?R\$\s*([\d.]+,\d{2})`));
});

test('o editor da equipe só mostra os planos: a única fonte é Mensalidades → Planos', () => {
  const cfg = fs.readFileSync(`${__dirname}/js/pages-config.js`, 'utf8'), html = fs.readFileSync(`${__dirname}/index.html`, 'utf8');
  assert.ok(cfg.includes("['planos', 'Composição de planos']"));
  assert.equal(cfg.includes('PlanComp.labelsFromRows(planRows, planOthers)'), false, 'o editor da equipe não grava mais os rótulos');
  assert.equal(/available_payment_plans\s*[:=]/.test(cfg), false, 'nenhum payload grava teams.available_payment_plans');
  assert.ok(cfg.includes('data-act="goto-billing-plans"'), 'leva para a tela que edita');
  assert.equal(cfg.includes('Pacotes oferecidos'), false);
  assert.ok(html.indexOf('js/plan-composition.js') < html.indexOf('js/pages-config.js'), 'carregado antes do editor (leitura dos rótulos)');
  const main = fs.readFileSync(`${__dirname}/js/main.js`, 'utf8');
  assert.match(main, /case 'goto-billing-plans':.*MV\.tab = 'plans'; return go\('billing'\)/);
  assert.match(main, /case 'pkg-new': return packageMoved\(\)/, 'a página antiga de pacotes manda para Mensalidades → Planos');
});
