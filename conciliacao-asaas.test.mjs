// Conciliação com o Asaas (105) e caminho no topo do Huddle: garantias que não podem se perder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = f => readFileSync(new URL(f, import.meta.url), 'utf8');

test('a conciliação só LÊ o Asaas: nenhuma chamada de escrita sai da função', () => {
  const src = read('supabase/functions/asaas-reconcile/index.ts');
  assert.doesNotMatch(src, /method:\s*['"](POST|PUT|DELETE|PATCH)['"]/);
  assert.match(src, /\/financialTransactions\?/);
  assert.match(src, /\/payments\?dateCreated\[ge\]=/);
  assert.match(src, /\/finance\/balance/);
  assert.match(src, /\/webhooks/);
});

test('migração 105: tabelas fechadas ao público, divergências na Saúde do sistema e cópia diária', () => {
  const sql = read('supabase/migrations/105_conciliacao_asaas.sql');
  assert.match(sql, /revoke all on public\.asaas_ledger, public\.asaas_charges, public\.asaas_recon_runs, public\.asaas_recon_findings from anon, authenticated/);
  assert.match(sql, /private\.ops_exceptions\(\) \|\| private\.asaas_recon_exceptions\(\)/);
  for (const k of ['charge_unknown', 'charge_missing', 'status_diff', 'value_diff', 'duplicate', 'no_athlete', "'ledger'", "'balance'", "'webhook'"]) assert.ok(sql.includes(k), k);
  assert.match(sql, /cron\.schedule\('asaas-reconcile', '0 9 \* \* \*'/);
  assert.match(sql, /grant execute on function public\.asaas_recon_apply_job\(text, bigint\) to service_role/);
  assert.doesNotMatch(sql, /grant execute on function public\.asaas_recon_apply_job\(text, bigint\) to authenticated/);
});

test('Huddle: caminho no topo segue o grupo do menu, e os títulos das páginas saem da tela', () => {
  assert.match(read('index.html'), /<span id="crumbGroup">/);
  assert.match(read('js/main.js'), /\$\('#crumbGroup'\)\.textContent = cur\.group\.charAt\(0\) \+ cur\.group\.slice\(1\)\.toLowerCase\(\)/);
  assert.match(read('ux.css'), /\.content \.page-head > div:first-child > \.eyebrow\{display:none\}/);
  assert.match(read('ux.css'), /\.content \.page-head > div:first-child > p:not\(\.ph-keep\)\{display:none\}/);
  assert.match(read('js/pages-ops.js'), /<p class="ph-keep">\$\{ovGreeting\(tasks\)\}<\/p>/);
});

test('Financeiro: aba Asaas e o sino levam à conciliação', () => {
  assert.match(read('js/finance-page.js'), /\['asaas', 'Asaas'\]/);
  assert.match(read('js/inbox.js'), /\/\^asaas_recon\/\.test\(e\.key\) \? 'data-act="ar-open"'/);
  assert.match(read('index.html'), /js\/asaas-recon\.js\?v=/);
});

test('Huddle: aba do navegador com o nome da página, ajuda com a explicação e Mensalidades com abas no alto', () => {
  assert.match(read('js/main.js'), /document\.title = `\$\{cur\.label\} · Huddle`/);
  assert.match(read('js/onboarding.js'), /const GUIDE_INTRO = \{/);
  const mens = read('js/mens-page.js');
  assert.match(mens, /<div class="ms-topbar">\$\{tabs\}\$\{actions\}<\/div>/);
  assert.match(mens, /\$\{MV\.tab === 'overview' \? mensKpis\(m\) : ''\}/);
  assert.match(mens, /case 'ms-more-filters'/);
  assert.match(read('js/mens-reports.js'), /collapsible: false/);
});
