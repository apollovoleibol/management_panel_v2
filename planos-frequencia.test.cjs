// Planos: só uma opção ligada por número de treinos semanais na mesma equipe (mesma regra do servidor, 073/109).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const src = fs.readFileSync(`${__dirname}/js/mens-config.js`, 'utf8');
const pick = name => src.slice(src.indexOf(name), src.indexOf('\n', src.indexOf(name.startsWith('const') ? name : '\n}', src.indexOf(name)) + 1));
// eslint-disable-next-line no-new-func
const { clash, text } = new Function(`${pick('function mensPlanFreqClash')}\n${pick('const mensPlanClashText')}\nreturn { clash: mensPlanFreqClash, text: mensPlanClashText };`)();

test('três opções ligadas de 1x (dias à escolha, segunda fixa, quarta fixa) entram em conflito', () => {
  const on = (freq, days) => ({ freq, days, active: true });
  assert.deepEqual(clash([on(1, [1, 3]), on(1, [1]), on(1, [3]), on(2, [1, 3])]), { 1: 3 });
  assert.deepEqual(clash([on(1, [1, 3]), { ...on(1, [1]), active: false }, { ...on(1, [3]), active: false }]), {}, 'só uma ligada');
  assert.match(text(1, 3), /^3 opções ligadas de 1x por semana\. Deixe só uma ligada/);
});

test('a tela avisa na linha e recusa ao salvar, antes de chamar o servidor', () => {
  assert.match(src, /if \(p\.active && clash\[p\.freq\]\) v\.errs\.push\(mensPlanClashText/);
  assert.ok(src.indexOf('mensPlanFreqClash(list))[0]') < src.indexOf("rpc('billing_plans_save'"));
});
