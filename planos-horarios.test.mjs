// Horário por dia na tela de Planos (v2.36.0): início e término em cada dia marcado, lidos e gravados no texto que a
// rematrícula e o contrato já mostram (time_label). Os textos abaixo são os 17 distintos dos planos 2027 em 10/12/2026.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const MensCore = createRequire(import.meta.url)('./js/mens-core.js');

const REAL = [['15h–16h', [5]], ['10h–11h', [1, 3]], ['10h15–12h15', [6]], ['19h–20h (seg. e qua.); 9h–10h15 (sáb.)', [1, 3, 6]], ['12h15–14h15', [6]],
  ['20h–22h', [5]], ['13h30–14h30', [6]], ['18h–19h', [2, 5]], ['17h–18h', [2, 5]], ['20h–22h', [3]], ['10h30–12h30', [6]], ['12h30–13h30', [6]],
  ['17h–18h', [2, 4]], ['14h–15h30', [1, 3]], ['15h30–17h', [2, 4]], ['15h–16h30', [2, 4, 5]], ['16h30–18h', [2, 4]]];

test('os horários salvos hoje voltam idênticos: salvar sem mexer não muda a rematrícula nem o contrato', () => {
  for (const [label, days] of REAL) assert.equal(MensCore.formatTimes(MensCore.parseTimes(label, days), days), label);
});

test('lê e escreve início e término por dia', () => {
  assert.deepEqual(MensCore.parseTimes('19h–20h (seg. e qua.); 9h–10h15 (sáb.)', [1, 3, 6]), { 1: ['19:00', '20:00'], 3: ['19:00', '20:00'], 6: ['09:00', '10:15'] });
  assert.deepEqual(MensCore.parseTimes('18h–19h', [2, 5]), { 2: ['18:00', '19:00'], 5: ['18:00', '19:00'] });
  assert.deepEqual(MensCore.parseTimes('texto livre', [1]), {}, 'fora do formato: a tela usa a grade da equipe');
  assert.equal(MensCore.formatTimes({ 1: ['19:00', '20:00'], 3: ['19:00', '20:00'], 5: ['19:00', '20:30'] }, [5, 1, 3]), '19h–20h (seg. e qua.); 19h–20h30 (sex.)');
  assert.equal(MensCore.formatTimes({ 1: ['07:00', '08:30'], 2: ['07:00', '08:30'], 4: ['07:00', '08:30'], 6: ['09:00', '10:00'] }, [1, 2, 4, 6]), '7h–8h30 (seg., ter. e qui.); 9h–10h (sáb.)');
});

test('tela: horário dentro do seletor de dias, sem o campo de texto; lixeira alinhada ao botão de ativo', () => {
  const cfg = readFileSync('./js/mens-config.js', 'utf8'), css = readFileSync('./mensalidades.css', 'utf8');
  assert.doesNotMatch(cfg, /data-k="time"/, 'sem o campo de texto do horário');
  assert.match(cfg, /<th>Dias e horários<\/th>/);
  assert.match(cfg, /<div class="ms-dx\$\{on \? ' on' : ''\}/, 'o dia marcado se expande num bloco');
  assert.match(cfg, /\$\{on \? `<div class="ms-dx-time">/, 'início e término só no dia marcado, logo abaixo dele');
  assert.match(cfg, /type="time" step="300" data-ms-time="\$\{i\}" data-d="\$\{d\}" data-w="0"/);
  assert.match(cfg, /time_label: MensCore\.formatTimes\(mensPlanTimes\(p, team\), p\.days\)/);
  assert.match(cfg, /término antes do início/); assert.match(cfg, /informe início e término/);
  assert.match(css, /\.ms-plan-table \.ms-col-active,\.ms-plan-table \.row-actions\{vertical-align:top\}/);
  assert.match(css, /\.ms-plan-table \.ms-col-active \.toggle\{margin-top:9px\}/, '(40 - 22) / 2: centro do toggle no centro dos campos');
  assert.match(css, /\.ms-plan-table \.row-actions \.btn\{margin-top:4px\}/, '(40 - 32) / 2');
  assert.match(css, /\.ms-days \.ms-dx \.ms-dx-day\{width:100%;min-width:44px;height:38px;/, '38 + 2 de borda = 40, a altura dos campos');
});

test('cartão da equipe: atletas ativos à esquerda; vagas por dia em pílulas visíveis fechado, vermelhas a 2 vagas de fechar', () => {
  const cfg = readFileSync('./js/mens-config.js', 'utf8'), css = readFileSync('./mensalidades.css', 'utf8');
  assert.match(cfg, /class="ms-plan-count\$\{n \? '' : ' zero'\}"/);
  assert.match(cfg, /ATHLETES\.filter\(a => a\.active && a\.teamId === t\.id\)\.length/);
  assert.match(cfg, /<span class="ms-plan-right"><span class="ms-plan-sum">[\s\S]*?\$\{mensCapDays\(t\)\}<\/span>\$\{icon\('right'\)\}<\/button>/, 'no cabeçalho, fora do corpo que abre');
  assert.match(cfg, /tone = f <= 2 \? 'full' : f <= 5 \? 'low' : ''/);
  assert.match(css, /\.ms-cap-day\.full\{border-color:var\(--brand-btn\);background:var\(--brand-btn\);color:#fff\}/);
});

test('microinteração: o horário desce ao marcar o dia e se recolhe ao desmarcar, só no dia clicado e sem movimento para quem pediu menos', () => {
  const cfg = readFileSync('./js/mens-config.js', 'utf8'), css = readFileSync('./mensalidades.css', 'utf8');
  assert.match(cfg, /MENS_CFG\.dayAnim = opening \? `\$\{el\.dataset\.i\}-\$\{d\}` : null; render\(\); MENS_CFG\.dayAnim = null;/, 'anima uma vez, no dia clicado');
  assert.match(cfg, /box\.classList\.add\('closing'\); el\.disabled = true; return setTimeout\(apply, 190\);/);
  assert.match(cfg, /prefers-reduced-motion: reduce/);
  assert.match(css, /\.ms-dx\.opening \.ms-dx-time\{animation:ms-dx-unfold/);
  assert.match(css, /\.ms-dx\.opening \.ms-dx-time label:nth-child\(2\)\{animation-delay:\.17s\}/, 'início e término entram em sequência');
  assert.match(css, /\.ms-dx\.closing \.ms-dx-time\{animation:ms-dx-fold \.19s/);
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\.ms-dx\.opening,/);
  assert.doesNotMatch(css, /^\.ms-dx-time\{[^}]*animation/m, 'o retângulo não anima a cada redesenho');
});
