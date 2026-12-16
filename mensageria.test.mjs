// Finanças → Mensageria: mesma regra no Huddle e no servidor, etapas pelo vencimento efetivo e disparos da administração
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from './supabase/functions/_shared/whatsapp.mjs';

const read = f => readFileSync(new URL(f, import.meta.url), 'utf8');
const base = { id: 'p1', status: 'PENDING', billing_type: 'UNDEFINED', kind: 'mensalidade', due_date: '2027-03-10', value_cents: 25000,
  invoice_url: 'https://www.asaas.com/i/x', policy_snapshot: { punctuality: 5 } };
const who = { phone: '5541999147597', rawPhone: '(41) 99914-7597', payerFirstName: 'Carla', athleteName: 'Ana' };
const live = { mode: 'live', require_optin: true, stages: E.STAGES, kinds: ['mensalidade'], test_numbers: [] };

test('Huddle e servidor usam a mesma regra (cópias idênticas)', () => {
  assert.equal(read('./js/whatsapp.mjs'), read('./supabase/functions/_shared/whatsapp.mjs'));
});

test('vencimento em domingo de Carnaval: etapas contam da quarta-feira de cinzas', () => {
  const p = { ...base, due_date: '2027-02-07' };
  assert.equal(E.effectiveDue(p), '2027-02-10');
  assert.deepEqual(E.scheduleOf(p, E.STAGES).map(s => s.date), ['2027-02-07', '2027-02-10', '2027-02-11', '2027-02-17']);
  // segunda de Carnaval: ninguém recebe alerta de atraso estando em dia
  assert.equal(E.plan({ payment: p, who, settings: live, consent: 'in', today: '2027-02-08' }).stage, null);
  // sem desconto de pontualidade não há prorrogação
  assert.equal(E.effectiveDue({ due_date: '2027-02-07' }), '2027-02-07');
});

test('quem não recebe aviso de cobrança, e por quê', () => {
  const r = (payment, w = who, settings = live, consent = 'in') => E.plan({ payment: { ...base, ...payment }, who: w, settings, consent, today: '2027-03-07' }).reason;
  assert.equal(r({ status: 'RECEIVED' }), 'paid');
  assert.equal(r({ billing_type: 'CREDIT_CARD' }), 'card');
  assert.equal(r({ automatic: true }), 'pixauto');
  assert.equal(r({ kind: 'pacote' }), 'kind');
  assert.equal(r({ invoice_url: null }), 'nolink');
  assert.equal(r({}, { ...who, phone: '', rawPhone: '(41) 3333-4444' }), 'landline');
  assert.equal(r({}, { ...who, phone: '', rawPhone: '' }), 'nophone');
  assert.equal(r({}, who, live, 'out'), 'out');
  assert.equal(r({}, who, live, null), 'noconsent');
  assert.equal(r({}, who, { ...live, mode: 'test', test_numbers: ['41 98888-7777'] }), 'testonly');
  const ok = E.plan({ payment: base, who, settings: live, consent: 'in', today: '2027-03-07' });
  assert.equal(ok.ok, true); assert.equal(ok.stage, 'd-3');
  for (const k of Object.keys(E.REASONS)) assert.ok(E.REASONS[k].length > 5, k);
});

test('disparos da administração: modelos válidos para a Meta', () => {
  for (const [kind, c] of Object.entries(E.CAMPAIGNS)) {
    assert.match(c.template, /^[a-z0-9_]+$/, kind);
    assert.doesNotMatch(c.text, /\}\}\s*\{\{/, `${kind}: parâmetros lado a lado`);
    assert.doesNotMatch(c.text.trim(), /^\{\{|\}\}[.!]?$/, `${kind}: começa ou termina com parâmetro`);
    const n = c.text.match(/\{\{\d+\}\}/g).length;
    const params = E.campaignParams(kind, { firstName: 'Carla' }, { today: '2027-03-01', period: { title: 'Uniformes\n2027', closes_on: '2027-03-15' }, digest: {} });
    assert.equal(params.length, n, kind);
    for (const p of params) { assert.doesNotMatch(p, /[\r\n]/); assert.ok(p.length > 0, kind); }
    assert.doesNotMatch(c.text, /fam[ií]lia/i);
  }
});

test('disparos da administração: quando saem', () => {
  const run = (c, today, hour = 10, periods = []) => E.campaignRuns({ enabled: true, day: 1, hour: 9, lead_days: 2, ...c }, { today, hour, periods });
  assert.deepEqual(run({ kind: 'admin_digest' }, '2027-03-01').map(r => r.key), ['2027-03']);
  assert.equal(run({ kind: 'admin_digest' }, '2027-03-01', 8).length, 0);          // antes da hora escolhida
  assert.equal(run({ kind: 'admin_digest' }, '2027-03-02').length, 0);
  assert.equal(run({ kind: 'coach_hours', day: 31 }, '2027-02-28').length, 1);       // dia 31 em fevereiro: último dia
  assert.equal(run({ kind: 'admin_digest', enabled: false }, '2027-03-01').length, 0);
  const open = { id: 'u1', status: 'aberto', opened_at: '2027-03-01T13:00:00Z', closes_on: '2027-03-10' };
  assert.deepEqual(run({ kind: 'uniform_open' }, '2027-03-02', 10, [open]).map(r => r.key), ['open:u1']);
  assert.equal(run({ kind: 'uniform_open' }, '2027-03-02', 10, [{ ...open, status: 'encerrado' }]).length, 0);
  assert.deepEqual(run({ kind: 'uniform_closing' }, '2027-03-08', 10, [open]).map(r => r.key), ['close:u1']);
  // "Disparar agora" vale mesmo desligado; uniformes só com período aberto
  assert.equal(run({ kind: 'admin_digest', enabled: false, run_requested_at: '2027-03-05T12:00:00Z' }, '2027-03-05')[0].manual, true);
  assert.equal(run({ kind: 'uniform_open', enabled: false, run_requested_at: '2027-03-05T12:00:00Z' }, '2027-03-05').length, 0);
});

test('disparos da administração: quem recebe', () => {
  const a = x => E.campaignAllowed({ phone: '5541999147597', settings: live, ...x });
  assert.equal(a({ consent: 'out', staff: true }), 'out');
  assert.equal(a({ staff: true }), null);                    // técnicos e administração não dependem de aceite
  assert.equal(a({ staff: false }), 'noconsent');
  assert.equal(a({ staff: false, consent: 'in' }), null);
  assert.equal(a({ staff: true, settings: { ...live, mode: 'test', test_numbers: [] } }), 'testonly');
  assert.equal(E.campaignAllowed({ phone: '', settings: live }), 'nophone');
});

test('contrato 2027 aceito conta como aceite; recusa registrada vence', () => {
  const today = '2027-01-05';
  const keys = E.contractConsentKeys({ today,
    reenrollments: [
      { athlete_id: 'a1', status: 'em_andamento', contract_version: 'contrato-2027-v2', contract_data: { contratante: { phone: '(41) 99914-7597' } } },
      { athlete_id: 'a2', status: 'declinada', contract_version: 'contrato-2027-v2', contract_data: { contratante: { phone: '(41) 98888-1111' } } },
      { athlete_id: 'a3', status: 'concluida', contract_version: 'contrato-2027-v1', contract_data: { contratante: { phone: '(41) 97777-2222' } } },
      { athlete_id: 'a6', status: 'concluida', contract_version: 'contrato-2027-v2', contract_phone: '(41) 95555-6666' }],   // formato do Huddle
    enrollments: [{ athlete_id: 'a4', status: 'paid', contract_version: 'contrato-2027-v2', accepted_at: '2026-12-10T12:00:00Z' },
      { athlete_id: 'a5', status: 'canceled', contract_version: 'contrato-2027-v2', accepted_at: '2026-12-10T12:00:00Z' }],
    athletes: [
      { id: 'a1', birth_date: '2012-03-01', phone: '41911112222', parent_phone: '41966665555' },  // menor: vale o WhatsApp do responsável
      { id: 'a4', birth_date: '2000-03-01', phone: '41933334444' },
      { id: 'a5', birth_date: '2000-03-01', phone: '41944445555' }] });
  const has = n => keys.has(E.phoneKey(n));
  assert.ok(has('41999147597')); assert.ok(has('41966665555')); assert.ok(has('41955556666')); assert.ok(has('41933334444'));
  assert.ok(!has('41911112222')); assert.ok(!has('41988881111')); assert.ok(!has('41977772222')); assert.ok(!has('41944445555'));
  const k = E.phoneKey('41999147597');
  assert.deepEqual(E.consentOf(k, { contract: keys, settings: live }), { status: 'in', source: 'contract' });
  assert.equal(E.consentOf(k, { contract: keys, settings: { ...live, contract_optin: false } }), null);
  assert.equal(E.consentOf(k, { optins: new Map([[k, 'out']]), contract: keys, settings: live }).status, 'out');
  assert.equal(E.consentOf(E.phoneKey('41922223333'), { contract: keys, settings: live }), null);
  // Com o contrato, o lembrete sai no modo ligado
  const who = { phone: '5541999147597' }, payment = { status: 'PENDING', due_date: '2027-01-08', value_cents: 10000, kind: 'mensalidade', invoice_url: 'https://x' };
  assert.equal(E.plan({ payment, who, settings: live, consent: E.consentOf(k, { contract: keys, settings: live })?.status, today }).ok, true);
});

test('migração 123: disparos começam desligados e gravação só pela permissão de Mensalidades', () => {
  const sql = read('./supabase/migrations/123_whatsapp_arko.sql');
  assert.match(sql, /create table if not exists public\.whatsapp_campaigns[\s\S]*enabled boolean not null default false/);
  assert.match(sql, /unique \(campaign, run_key, phone\)/);
  for (const fn of ['whatsapp_settings_save', 'whatsapp_optin_set', 'whatsapp_campaign_save', 'whatsapp_campaign_run']) {
    const body = sql.slice(sql.indexOf(`function public.${fn}(`));
    assert.match(body.slice(0, 900), /security definer set search_path = ''/, fn);
    assert.match(body.slice(0, 900), /private\.v2_can\('billing', 'edit'\)/, fn);
    assert.match(sql, new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public, anon`), fn);
  }
  assert.match(read('./supabase/migrations/ROLLBACK_123.sql'), /drop table if exists public\.whatsapp_campaigns/);
});

test('Huddle: Mensageria no menu de Finanças, com a mesma permissão de Mensalidades', () => {
  const core = read('./js/core.js'), main = read('./js/main.js'), html = read('./index.html'), page = read('./js/msg-page.js');
  assert.match(core, /\{ id: 'messaging', label: 'Mensageria', icon: 'whatsapp', group: 'FINANÇAS', derived: 'billing' \}/);
  assert.match(main, /messaging: renderMessaging/);
  assert.match(main, /PREVIEW_WRITE_ACTIONS = new Set\(\['msg-save','msg-optin','msg-camp-save','msg-camp-run',/);
  assert.match(html, /js\/msg-page\.js\?v=\d+/);
  assert.match(html, /mensageria\.css\?v=\d+/);
  assert.match(page, /import\('\.\/whatsapp\.mjs\?v=\d+'\)/);
  for (const rpc of ['whatsapp_settings_save', 'whatsapp_optin_set', 'whatsapp_campaign_save', 'whatsapp_campaign_run', 'whatsapp_contract_signers']) assert.match(page, new RegExp(`rpc\\('${rpc}'`));
  assert.doesNotMatch(page, /fam[ií]lia/i);
  // o editor das mensagens manuais saiu de Mensalidades → Configurações e foi para a Mensageria
  assert.match(read('./js/mens-config.js'), /data-act="ms-go-messaging"/);
  assert.match(page, /mensWaCard\(/);
});
