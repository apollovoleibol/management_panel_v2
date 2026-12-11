// Financeiro anual (v2.38.0): seletor Anual/Mensal, receita prevista pela regra de 10/12/2026, custos e menu
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const fy = readFileSync('js/finance-year.js', 'utf8');
const costs = readFileSync('js/costs-page.js', 'utf8');
const css = readFileSync('financeiro.css', 'utf8');
const mig = readFileSync('supabase/migrations/112_custos_e_receita_prevista.sql', 'utf8');
const core = readFileSync('js/core.js', 'utf8');
const html = readFileSync('index.html', 'utf8');

test('Anual é o padrão; Mensal mostra o mês com setas < >, saindo de trás do seletor', () => {
  assert.match(core, /fin: \{ scope: 'year',/);
  assert.match(fy, /data-act="fin-month-step" data-d="-1"[\s\S]*id="finMonth"[\s\S]*data-act="fin-month-step" data-d="1"/);
  assert.match(css, /\.fy-scope \.fy-toggle\{position:relative;z-index:2\}/);
  assert.match(css, /\.fy-month\{position:relative;z-index:1;[^}]*margin-left:-16px/);
});

test('receita prevista (113): matrículas pagas desde 1º/12 do ano anterior entram no ciclo; o pago é o 1º mês', () => {
  const m113 = readFileSync('supabase/migrations/113_receita_prevista_matricula_dezembro.sql', 'utf8');
  assert.match(m113, /e\.start_date between make_date\(p_year - 1, 12, 1\) and make_date\(p_year, 12, 31\)/);
  assert.match(m113, /date_trunc\('month', d0\)::date = m and first_cents is not null then first_cents/);
  assert.match(fy, /p\.kind === 'matricula' && faMonth\(p\.paid\) < `\$\{year\}-01` \? `\$\{year\}-01`/);
});

test('receita prevista (112): só rematrículas concluídas e matrículas pagas', () => {
  assert.match(mig, /r\.season = p_year and r\.status = 'concluida'/);
  assert.match(mig, /e\.status = 'paid' and e\.start_date between make_date\(p_year, 1, 1\) and make_date\(p_year, 12, 31\)/);
  assert.match(mig, /then first_cents/, 'a 1ª mensalidade da matrícula é a proporcional paga');
  assert.match(mig, /team_cycles tc on tc\.team_id = c\.team_id/, 'início e fim do ciclo por equipe');
});

test('folha conta uma vez só: os lançamentos "Folha técnica" não somam de novo nos custos', () => {
  assert.match(fy, /r\.type === 'out' && r\.cat !== 'Folha técnica'/);
});

test('hover dos cards não muda o tamanho (não empurra os vizinhos)', () => {
  assert.match(css, /\.fy-card:hover \.fy-card-bar\{transform:scaleY\(1\.5\)\}/);
  assert.doesNotMatch(css, /\.fy-card:hover \.fy-card-bar\{height/);
});

test('Custos grava no banco e entra no menu de Finanças com permissão do Financeiro', () => {
  assert.match(costs, /from\('finance_costs'\)\.insert\(row\)/);
  assert.match(core, /\{ id: 'costs', label: 'Custos', icon: 'receipt', group: 'FINANÇAS', derived: 'finance' \}/);
  assert.match(mig, /create policy finance_costs_write on public\.finance_costs for all to authenticated\s+using \(private\.v2_can\('finance', 'edit'\)\)/);
  assert.match(html, /js\/finance-year\.js\?v=2"><\/script>\r?\n<script src="js\/finance-asaas\.js\?v=3"><\/script>\r?\n<script src="js\/costs-page\.js\?v=1"/);
});

test('rematrícula: depois de uma falha, espera 1 minuto antes de pedir de novo (sem laço no banco)', () => {
  const re = readFileSync('js/reenroll-page.js', 'utf8'), inbox = readFileSync('js/inbox.js', 'utf8');
  assert.match(re, /if \(!force && RE\.error && Date\.now\(\) - RE\.failedAt < 60000\) return;/);
  assert.match(re, /RE\.failedAt = Date\.now\(\);/);
  assert.ok(inbox.indexOf('if (RE.error) return [];') < inbox.indexOf('if (!RE.rows) { reenrollLoad(); return []; }'));
});
