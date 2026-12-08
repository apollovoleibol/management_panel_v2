import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = f => readFileSync(f, 'utf8');
const fn = read('supabase/functions/enroll/index.ts');
const core = read('supabase/functions/_shared/enrollment.mjs');
const config = read('supabase/config.toml');

test('enroll: só a origem do site, sem chave embutida e com erros genéricos', () => {
  assert.match(fn, /request\.headers\.get\('Origin'\) !== ORIGIN/);
  assert.doesNotMatch(fn, /eyJ[A-Za-z0-9_-]{20,}|sk_|service_role['"]?\s*[:=]/);
  assert.match(fn, /publicMessage\(e\)/);
});

test('enroll mantém a verificação de JWT da plataforma (não está na lista de funções abertas)', () => {
  assert.doesNotMatch(config, /\[functions\.enroll\]/);
});

test('o preço e a data nunca vêm do navegador: o núcleo recalcula e compara', () => {
  assert.match(core, /quoteEnrollment\(\{ monthlyCents: monthly/);
  assert.match(core, /Number\(input\.acceptedCents\) !== quote\.cents/);
  assert.doesNotMatch(core, /input\.(cents|valueCents|firstCents|monthlyCents)\b/);
});

test('a ficha só aceita as colunas permitidas e a identificação tem limite de tentativas', () => {
  const sql = read('supabase/migrations/058_matricula_v2.sql');
  assert.match(sql, /v_allowed constant text\[\]/);
  assert.match(sql, /grant execute on function public\.enroll_commit\(jsonb, jsonb\), public\.enroll_rollback\(uuid\) to service_role/);
  assert.doesNotMatch(sql, /grant execute on function public\.enroll_(commit|rollback|failures|record_attempt)[^;]*to (anon|authenticated)/);
  assert.match(core, /MAX_FAILURES/);
});

test('o aviso de pagamento do Asaas reconhece a primeira mensalidade da matrícula', () => {
  const hook = read('supabase/functions/billing-webhook/index.ts');
  assert.match(hook, /from\('enrollments'\)\.select\('id,athlete_id'\)\.eq\('asaas_payment_id',p\.id\)/);
  assert.match(hook, /!ownEnrollment && !ownReenroll && p\.pixTransaction/);
  assert.match(hook, /ownEnrollment\?\.athlete_id/);
});

test('Huddle: classificação só por administrador, enviada só quando muda, e posições gravadas pela diferença', () => {
  const ui = read('js/pages-config.js'), main = read('js/main.js'), live = read('js/live-data.js');
  assert.match(ui, /isAdminUser\(\) && !!before\?\.competitive !== !!data\.competitive\) payload\.competitive/);
  assert.match(ui, /from\('team_open_positions'\)\.delete\(\)/); assert.match(ui, /from\('team_open_positions'\)\.insert\(/);
  assert.match(main, /case 'te-pos'/);
  assert.match(live, /liveAll\('team_open_positions'[^)]*\)\.catch\(\(\) => \[\]\)/);   // não quebra antes da migração
  const html = read('index.html');
  for (const f of ['pages-config.js?v=2.25.0', 'live-data.js?v=2.26.0', 'main.js?v=2.29.2']) assert.ok(html.includes(f), f);
});

test('a assinatura da matrícula nunca cobra o mês já pago: data mínima respeitada em todos os caminhos', () => {
  const asaas = read('supabase/functions/billing-asaas/index.ts');
  assert.match(asaas, /import \{ firstDue, seasonNotBefore, todayBrt \} from '\.\.\/_shared\/billing-due\.mjs'/);
  assert.match(asaas, /nextDue\(sub\.due_day, sub\.not_before\)/g);
  assert.equal((asaas.match(/nextDue\(sub\.due_day, sub\.not_before\)/g) || []).length, 2, 'Pix e cartão');
  assert.match(asaas, /nextDue\(old\.due_day, old\.not_before\)/);
  assert.match(asaas, /not_before: sub\.not_before/);
  assert.match(asaas, /pixAuto && !\(sub\.not_before && sub\.not_before > today\)/);
  assert.match(read('supabase/functions/_shared/billing-pix-automatic.mjs'), /sub\.not_before && String\(sub\.not_before\)>today/);
  assert.match(read('supabase/functions/enroll/index.ts'), /not_before: firstOfNextMonth\(startDate\)/);
  assert.doesNotMatch(read('supabase/functions/enroll/index.ts'), /enroll_subscription_deferred/);
  const sql = read('supabase/migrations/059_subscription_not_before.sql');
  assert.match(sql, /add column if not exists not_before date/); assert.match(sql, /'not_before',s\.not_before/);
});

test('Huddle, Agendamentos: mostra e filtra a posição; equipe competitiva exige posição no formulário manual', () => {
  const ops = read('js/pages-ops.js'), live = read('js/live-data.js'), main = read('js/main.js'), html = read('index.html');
  assert.match(live, /liveAll\('tryouts', 'id,position'\)\.catch\(\(\) => \[\]\)/);       // não quebra antes da migração 060
  assert.match(live, /position: positionOfTryout\.get\(b\.id\) \|\| ''/);
  assert.match(ops, /id="bkPos"/); assert.match(ops, /\(!S\.bk\.position \|\| b\.position === S\.bk\.position\)/);
  assert.match(main, /bkPos: \(\) => \{ S\.bk\.position = t\.value; \}/);
  assert.match(ops, /Sem posição/);
  assert.match(ops, /Escolha a posição avaliada: a equipe é competitiva\./);
  assert.match(ops, /if \(t\.competitive\) payload\.position = position;/);
  assert.match(read('js/core.js'), /bk: \{ q: '', status: '', team: '', position: ''/);
  for (const f of ['pages-ops.js?v=2.23.2', 'live-data.js?v=2.26.0', 'main.js?v=2.29.2']) assert.ok(html.includes(f), f);
});

test('enroll: pedido limitado, pagador existente não é sobrescrito, e o aceite não vai ao técnico', () => {
  const fn = read('supabase/functions/enroll/index.ts');
  assert.match(fn, /raw\.length > 65536/);
  assert.doesNotMatch(fn, /upsert\(\{ env: ENV, asaas_id/);
  assert.match(fn, /update\(\{ asaas_id: created\.id \}\)/);
  assert.match(read('supabase/migrations/058_matricula_v2.sql'), /in \('admin', 'finance', 'coordination', 'attendance'\)/);
  assert.match(read('supabase/migrations/060_equipes_competitivas_posicoes.sql'), /create trigger tryout_status_guard/);
});
