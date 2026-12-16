import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  normalizePhone, phoneKey, isMinor, recipient, spNow, withinSendingHours, stageFor, buildMessage, templatePayload,
  validSignature, mergeStatus, optinIntent, parseWebhook, money, priceReady
} from './supabase/functions/_shared/whatsapp.mjs';

test('telefone: formatos do cadastro viram 55 + DDD + 9 dígitos', () => {
  assert.equal(normalizePhone('(41) 99914-7597'), '5541999147597');
  assert.equal(normalizePhone('+55 41 99914-7597'), '5541999147597');
  assert.equal(normalizePhone('41999147597'), '5541999147597');
  assert.equal(normalizePhone('4199147597'), '5541999147597', 'celular antigo de 8 dígitos ganha o 9');
  assert.equal(normalizePhone('554199147597'), '5541999147597', 'wa_id sem o 9');
  assert.equal(normalizePhone('4133334444'), '', 'fixo não recebe');
  assert.equal(normalizePhone('999'), '');
  assert.equal(normalizePhone(null), '');
});

test('telefone: chave igual com e sem o 9 (o WhatsApp às vezes manda sem)', () => {
  assert.equal(phoneKey('5541999147597'), phoneKey('554199147597'));
  assert.equal(phoneKey('(41) 99914-7597'), '554199147597');
  assert.equal(phoneKey(''), '');
});

test('quem recebe: mesma ordem do Huddle (cliente Asaas, responsável do menor, atleta)', () => {
  const today = '2026-12-16';
  const minor = { full_name: 'ANA  souza', birth_date: '2012-03-01', phone: '41988887777', parent_name: 'carla de souza', parent_phone: '41977776666' };
  const adult = { full_name: 'Bruno Lima', birth_date: '1995-05-05', phone: '41966665555', parent_name: '', parent_phone: '' };
  assert.equal(isMinor(minor, today), true);
  assert.equal(isMinor(adult, today), false);
  assert.equal(isMinor({ full_name: 'X', birth_date: '2008-12-16' }, today), false, 'faz 18 hoje');
  assert.equal(isMinor({ full_name: 'X', birth_date: '2008-12-17' }, today), true);
  assert.equal(isMinor({ full_name: 'X', parent_name: 'Mãe' }, today), true, 'sem data: responsável indica menor');

  const r1 = recipient({ athlete: minor, customerPhone: '', today });
  assert.deepEqual(r1, { phone: '5541977776666', rawPhone: '41977776666', minor: true, payerFirstName: 'Carla', payerName: 'Carla de Souza', athleteName: 'Ana Souza' });
  assert.equal(recipient({ athlete: minor, customerPhone: '41955554444', today }).phone, '5541955554444', 'cliente Asaas primeiro');
  assert.equal(recipient({ athlete: adult, customerPhone: null, today }).phone, '5541966665555');
  assert.equal(recipient({ athlete: adult, today }).payerFirstName, 'Bruno');
  assert.equal(recipient({ athlete: { ...minor, parent_phone: '' }, today }).phone, '5541988887777', 'sem telefone do responsável, usa o do atleta');
});

test('horário de São Paulo: envia só das 08h às 20h', () => {
  assert.equal(spNow(new Date('2026-12-16T02:30:00Z')).date, '2026-12-15', '02h30 UTC ainda é dia 15 no Brasil');
  assert.equal(withinSendingHours(new Date('2026-12-16T10:59:00Z')), false, '07h59');
  assert.equal(withinSendingHours(new Date('2026-12-16T11:00:00Z')), true, '08h00');
  assert.equal(withinSendingHours(new Date('2026-12-16T22:59:00Z')), true, '19h59');
  assert.equal(withinSendingHours(new Date('2026-12-16T23:00:00Z')), false, '20h00');
});

test('etapas: 3 dias antes, no dia, 1 e 7 dias depois; nada fora disso', () => {
  const p = (due, status = 'PENDING', billing_type = 'PIX') => ({ due_date: due, status, billing_type });
  const today = '2027-02-10';
  assert.equal(stageFor(p('2027-02-13'), today), 'd-3');
  assert.equal(stageFor(p('2027-02-10'), today), 'd0');
  assert.equal(stageFor(p('2027-02-09', 'OVERDUE'), today), 'd+1');
  assert.equal(stageFor(p('2027-02-03', 'OVERDUE'), today), 'd+7');
  assert.equal(stageFor(p('2027-02-12'), today), null, '2 dias antes');
  assert.equal(stageFor(p('2027-02-05', 'OVERDUE'), today), null, '5 dias depois');
  assert.equal(stageFor(p('2027-02-10', 'RECEIVED'), today), null, 'paga');
  assert.equal(stageFor(p('2027-02-10', 'CONFIRMED'), today), null);
  assert.equal(stageFor(p('2027-02-10', 'PENDING', 'CREDIT_CARD'), today), null, 'cartão recorrente é cobrado sozinho');
  assert.equal(stageFor(p('2027-02-13'), today, ['d0']), null, 'etapa desligada');
  assert.equal(stageFor(p('2027-03-03'), '2027-02-28'), 'd-3', 'virada de mês');
});

test('mensagem: modelo certo, parâmetros sem quebra de linha e valor em reais', () => {
  const templates = { reminder: 'apollo_lembrete_mensalidade', overdue: 'apollo_mensalidade_atraso' };
  const who = { payerFirstName: 'Carla', athleteName: 'Ana Souza' };
  const payment = { due_date: '2027-02-10', value_cents: 123456, invoice_url: 'https://www.asaas.com/i/abc' };
  assert.deepEqual(buildMessage({ stage: 'd-3', payment, who, templates }),
    { template: 'apollo_lembrete_mensalidade', params: ['Carla', 'Ana Souza', '10/02', 'R$ 1.234,56', 'https://www.asaas.com/i/abc'] });
  assert.equal(buildMessage({ stage: 'd0', payment, who, templates }).template, 'apollo_lembrete_mensalidade');
  const late = buildMessage({ stage: 'd+7', payment, who, templates });
  assert.equal(late.template, 'apollo_mensalidade_atraso');
  assert.equal(late.params[2], '10/02');
  assert.equal(buildMessage({ stage: 'd+1', payment, who, templates }).template, 'apollo_mensalidade_atraso');
  const odd = buildMessage({ stage: 'd0', payment, who: { payerFirstName: '', athleteName: 'Ana\nSouza' }, templates });
  assert.ok(odd.params.every(x => x && !/[\n\r\t]/.test(x)), 'nenhum parâmetro vazio ou com quebra de linha');
  assert.equal(money(500), 'R$ 5,00');
  assert.equal(money(0), 'R$ 0,00');
});

test('valor do dia: alerta de atraso espera o billing-reprice recalcular hoje', () => {
  const today = '2027-02-11';
  const policy = { policy_snapshot: { v: 1 } };
  assert.equal(priceReady({ ...policy, quote_date: '2027-02-10' }, 'd+1', today), false, 'recalculada ontem');
  assert.equal(priceReady({ ...policy, quote_date: null }, 'd+1', today), false, 'nunca recalculada');
  assert.equal(priceReady({ ...policy, quote_date: today, quote_state: 'uncertain' }, 'd+1', today), false, 'cálculo incerto');
  assert.equal(priceReady({ ...policy, quote_date: today }, 'd+7', today), true);
  assert.equal(priceReady({ policy_snapshot: null, quote_date: null }, 'd+1', today), true, 'sem política, valor fixo');
  assert.equal(priceReady({ ...policy, quote_date: null }, 'd-3', today), true, 'antes do vencimento o valor não muda');
  assert.equal(priceReady({ ...policy, quote_date: null }, 'd0', today), true);
});

test('corpo enviado à Meta segue o formato de modelo', () => {
  assert.deepEqual(templatePayload({ to: '5541999147597', template: 't', language: 'pt_BR', params: ['a', 'b'] }), {
    messaging_product: 'whatsapp', to: '5541999147597', type: 'template',
    template: { name: 't', language: { code: 'pt_BR' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] }] }
  });
});

test('webhook: só aceita corpo assinado com a chave do app', async () => {
  const body = '{"entry":[]}', secret = 's3gredo';
  const sig = 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
  assert.equal(await validSignature(body, sig, secret), true);
  assert.equal(await validSignature(body + ' ', sig, secret), false, 'corpo alterado');
  assert.equal(await validSignature(body, sig, 'outra'), false, 'chave errada');
  assert.equal(await validSignature(body, '', secret), false);
  assert.equal(await validSignature(body, sig, ''), false, 'sem chave configurada');
  assert.equal(await validSignature(body, sig.toUpperCase().replace('SHA256', 'sha256'), secret), true, 'hex maiúsculo');
});

test('status: nunca volta e falha só conta antes da entrega', () => {
  assert.equal(mergeStatus('sent', 'delivered'), 'delivered');
  assert.equal(mergeStatus('read', 'delivered'), 'read', 'fora de ordem');
  assert.equal(mergeStatus('delivered', 'sent'), 'delivered');
  assert.equal(mergeStatus('sending', 'sent'), 'sent');
  assert.equal(mergeStatus('sent', 'failed'), 'failed');
  assert.equal(mergeStatus('delivered', 'failed'), 'delivered');
  assert.equal(mergeStatus('failed', 'read'), 'failed');
  assert.equal(mergeStatus('canceled', 'sent'), 'canceled');
  assert.equal(mergeStatus('sent', 'qualquer'), 'sent');
});

test('recusa e volta pelo WhatsApp', () => {
  for (const t of ['SAIR', 'sair', ' Parar ', 'STOP', 'Não quero', 'sair.']) assert.equal(optinIntent(t), 'out', t);
  for (const t of ['VOLTAR', 'aceito']) assert.equal(optinIntent(t), 'in', t);
  for (const t of ['oi', 'já paguei, pode sair do sistema?', '', null]) assert.equal(optinIntent(t), null, String(t));
});

test('webhook: lê status e mensagens do formato da Meta', () => {
  const body = { entry: [{ changes: [{ value: {
    contacts: [{ wa_id: '554199147597', profile: { name: 'Carla' } }],
    messages: [{ id: 'wamid.IN', from: '554199147597', type: 'text', text: { body: 'SAIR' } }],
    statuses: [{ id: 'wamid.OUT', status: 'failed', timestamp: '1797393533', errors: [{ code: 131026, title: 'Message undeliverable' }] }]
  } }] }] };
  const { statuses, messages } = parseWebhook(body);
  assert.deepEqual(statuses, [{ wamid: 'wamid.OUT', status: 'failed', at: new Date(1797393533000).toISOString(), error: '131026 Message undeliverable' }]);
  assert.equal(messages[0].name, 'Carla');
  assert.equal(messages[0].body, 'SAIR');
  assert.deepEqual(parseWebhook({}), { statuses: [], messages: [] });
});

test('migração 123: começa desligada, fechada para anon e sem segredo no arquivo', () => {
  const sql = readFileSync(new URL('./supabase/migrations/123_whatsapp_arko.sql', import.meta.url), 'utf8');
  assert.match(sql, /mode text not null default 'off'/);
  assert.match(sql, /unique \(payment_id, stage\)/);
  assert.match(sql, /revoke all on public\.whatsapp_settings, public\.whatsapp_outbox, public\.whatsapp_optins, public\.whatsapp_inbound, public\.whatsapp_campaigns\s+from public, anon, authenticated/);
  for (const t of ['settings', 'outbox', 'optins', 'inbound']) assert.match(sql, new RegExp(`alter table public\\.whatsapp_${t} enable row level security`));
  assert.match(sql, /vault\.decrypted_secrets where name = 'billing_job_token'/);
  assert.doesNotMatch(sql, /EAA[A-Za-z0-9]{20,}/, 'nenhum token da Meta');
  const cfg = readFileSync(new URL('./supabase/config.toml', import.meta.url), 'utf8');
  assert.match(cfg, /\[functions\.whatsapp-webhook\]\nverify_jwt = false/);
  assert.match(cfg, /\[functions\.whatsapp-send\]\nverify_jwt = false/);
});

test('funções: segredos só por variável de ambiente e envio protegido por token', () => {
  const send = readFileSync(new URL('./supabase/functions/whatsapp-send/index.ts', import.meta.url), 'utf8');
  const hook = readFileSync(new URL('./supabase/functions/whatsapp-webhook/index.ts', import.meta.url), 'utf8');
  assert.match(send, /Deno\.env\.get\('BILLING_JOB_TOKEN'\)/);
  assert.match(send, /safeEqual\(/);
  assert.match(send, /\.eq\('status', 'queued'\)\s*\n?\s*\.select\(/, 'reserva a linha antes de enviar');
  assert.match(send, /if \(cfg\.mode === 'off'\)/);
  assert.match(send, /priceReady\(pay, row\.stage, today\)/, 'valor do dia antes do alerta de atraso');
  assert.match(send, /\.eq\('status', 'sending'\)\.lt\('updated_at'/, 'linha presa volta para a fila');
  assert.match(hook, /safeEqual\(url\.searchParams\.get\('hub\.verify_token'\)/);
  assert.match(hook, /validSignature\(raw, req\.headers\.get\('X-Hub-Signature-256'\)/);
  for (const src of [send, hook]) assert.doesNotMatch(src, /EAA[A-Za-z0-9]{20,}/);
});
