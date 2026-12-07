// Meus dados (078): sincronização do pagador com o Asaas e ligações das telas
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { syncCustomers, customerPayload } from './supabase/functions/_shared/billing-customer-sync.mjs';

test('pagador alterado: PUT no cliente do Asaas, sem mandar campo vazio; falha fica registrada e tenta de novo', async () => {
  const rows = [{ id: 'c1', asaas_id: 'cus_1', name: 'Paula Lima ', email: 'paula@novo.com', phone: '(41) 98888-7777' },
    { id: 'c2', asaas_id: 'cus_2', name: 'Rosa Martins', email: null, phone: '' }];
  const calls = [], done = [], failed = [];
  const out = await syncCustomers({
    store: { pending: async n => rows.slice(0, n), done: async id => done.push(id), failed: async (id, e) => failed.push([id, e]) },
    provider: { put: async (path, body) => { calls.push([path, body]); if (path.endsWith('cus_2')) throw new Error('Asaas: 400'); } } });
  assert.deepEqual(calls[0], ['/customers/cus_1', { name: 'Paula Lima', email: 'paula@novo.com', mobilePhone: '41988887777' }]);
  assert.deepEqual(calls[1], ['/customers/cus_2', { name: 'Rosa Martins' }], 'e-mail e WhatsApp vazios ficam de fora');
  assert.deepEqual(done, ['c1']); assert.deepEqual(failed, [['c2', 'Asaas: 400']]);
  assert.deepEqual(out.map(x => x.ok), [true, false]);
  assert.deepEqual(customerPayload({ name: '', email: '', phone: null }), {});
});

test('billing-reenroll sincroniza o pagador antes de olhar o interruptor da geração', () => {
  const src = readFileSync('supabase/functions/billing-reenroll/index.ts', 'utf8');
  assert.ok(src.indexOf('syncCustomers(') < src.indexOf("auto_reenroll_billing !== true"), 'roda mesmo com a geração desligada');
  assert.match(src, /asaasSend\('PUT', p, b\)/);
  assert.match(src, /\.eq\('sync_pending', true\)/);
});

// Monta PortalProfile com o código real da página
import vm from 'node:vm';
const ctx = { window: {}, document: { addEventListener() {} } };
vm.runInNewContext(readFileSync('js/portal-profile.js', 'utf8'), ctx);
const PP = ctx.window.PortalProfile;

test('Área do Atleta lê os formatos gravados pela rematrícula e pelo servidor', () => {
  assert.deepEqual({ ...PP.parseEmergency('Maria Lima (avó) - (41) 999990000') }, { name: 'Maria Lima', relation: 'avó', phone: '(41) 999990000' });
  assert.deepEqual({ ...PP.parseEmergency('texto livre antigo') }, { name: '', relation: '', phone: '' });
  const h = PP.parseHealth({ q2: 'Sim: joelho', q1: 'Não', q3: 'Não', q13: 'Pai|Mãe|Outro', q9: 'Adequada', q9_1: '4' });
  assert.equal(h.q2_yn, 'Sim'); assert.equal(h.q2_text, 'joelho'); assert.equal(h.q1_yn, 'Não');
  assert.deepEqual([...h.q13], ['Pai', 'Mãe'], 'só opções conhecidas');
  assert.equal(h.q9, 'Adequada'); assert.equal(h.q9_1, '4');
  const rem = readFileSync('js/rematricula.js', 'utf8');
  for (const q of PP.QUESTIONS) assert.ok(rem.includes(`{ id: '${q.id}', t: '${q.t}'`), 'mesma pergunta da rematrícula: ' + q.id);
});

test('telas ligadas: aba Meus dados, aviso na Início e fila no Huddle', () => {
  const live = readFileSync('js/athlete-live.js', 'utf8'), html = readFileSync('area-do-atleta.html', 'utf8'), idx = readFileSync('index.html', 'utf8');
  assert.match(live, /\['cad','Meus dados'\]/);
  assert.match(live, /window\.PortalProfile \? window\.PortalProfile\.attention\(athlete\) : ''/);
  assert.ok(html.indexOf('js/portal-profile.js') < html.indexOf('js/athlete-live.js'), 'carrega antes do portal');
  assert.match(readFileSync('js/portal-profile.js', 'utf8'), /novalidate/, 'mensagens do servidor, não do navegador');
  assert.match(readFileSync('js/home.js', 'utf8'), /profileReviewTasks\(\)\.forEach\(add\)/);
  assert.ok(idx.indexOf('js/profile-review.js') > idx.indexOf('js/home.js') && idx.indexOf('js/profile-review.js') < idx.indexOf('js/main.js'));
  assert.match(readFileSync('js/profile-review.js', 'utf8'), /\['admin', 'coordination', 'attendance'\]\.includes/, 'mesmos perfis do servidor');
});

test('migração 078: regras que protegem o cadastro', () => {
  const sql = readFileSync('supabase/migrations/078_meus_dados.sql', 'utf8');
  assert.match(sql, /if private\.profile_busy\(p_athlete\) then/, 'rematrícula em andamento bloqueia a edição');
  assert.match(sql, /private\.v2_portal_link\(p_athlete\)/, 'só a família vinculada');
  assert.match(sql, /private\.v2_role\(\) in \('admin', 'coordination', 'attendance'\)/, 'técnico não aprova nem lê');
  assert.doesNotMatch(sql, /alter table public\.athletes/, 'sem colunas novas no atleta (061 concede coluna a coluna)');
});
