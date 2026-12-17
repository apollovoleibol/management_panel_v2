// Peneira 2027 (migração 128): regra da inscrição, do Pix e do e-mail (supabase/functions/_shared/peneira.mjs). Uso: node --test peneira.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handlePeneira, settlePeneira, confirmationEmail, groupOf, eligibleTeam, seasonAge, validate, longDate, FEE_CENTS } from './supabase/functions/_shared/peneira.mjs';
import { paymentKind, peneiraRef } from './supabase/functions/_shared/billing-kind.mjs';

const ADULT = 'aaaaaaaa-0000-4000-8000-000000000001', SUB = 'aaaaaaaa-0000-4000-8000-000000000002', KIDS = 'aaaaaaaa-0000-4000-8000-000000000003';
const TEAMS = [
  { id: ADULT, name: 'Equipe Johnson', category: 'Adulto', gender: 'F', age_min: 18, age_max: null, is_active: true, location: 'Ginásio Apollo' },
  { id: SUB, name: 'Equipe Masculino (Sub-17/18)', category: 'Sub-18', gender: 'M', age_min: 13, age_max: 18, is_active: true, location: 'Ginásio Apollo' },
  { id: KIDS, name: 'Escolinha B', category: 'Escolinha', gender: 'Misto', age_min: 9, age_max: 14, is_active: true, location: 'Ginásio Apollo' },
];
const DAYS = () => [
  { grp: 'adulto', label: 'Adulto', event_date: '2027-01-16', deadline: '2027-01-15', time_text: null, location_text: null, max_slots: null, is_open: true },
  { grp: 'base', label: 'Categorias de base', event_date: '2027-01-18', deadline: '2027-01-17', time_text: '9h às 12h', location_text: 'Ginásio Apollo', max_slots: null, is_open: true },
];
// CPF de exemplo válido (fictício)
const minorInput = (o = {}) => ({ action: 'create', respondent: 'responsavel', guardianName: 'carla de souza', athleteName: 'pedro  souza lima', birthDate: '2011-03-14',
  phone: '41999990000', cpf: '529.982.247-25', email: 'Carla@Exemplo.com', teamId: SUB, position: 'Ponteiro', consent: true, ...o });

function world({ days = DAYS(), taken = 0 } = {}) {
  const rows = new Map(); let seq = 0;
  const calls = { asaas: [], mail: [], customers: [] };
  const remote = {};
  const store = {
    days: async () => days, teams: async () => TEAMS, taken: async () => taken,
    findDup: async (cpf, birth, name) => [...rows.values()].find(r => r.cpf === cpf && r.birth_date === birth && r.athlete_name.toLowerCase() === name.toLowerCase() && r.status !== 'cancelada') || null,
    byId: async id => rows.get(id) || null,
    insert: async r => { const row = { id: `bbbbbbbb-0000-4000-8000-00000000000${++seq}`, code: seq, email_sent_at: null, email_claimed_at: null, asaas_payment_id: null, ...r }; rows.set(row.id, row); return row; },
    update: async (id, cols) => Object.assign(rows.get(id), cols),
    attach: async (id, pay) => Object.assign(rows.get(id), { asaas_payment_id: pay }),
    markPaid: async (pay, cents) => { const r = [...rows.values()].find(x => x.asaas_payment_id === pay); if (!r) return null; if (r.status === 'pendente') Object.assign(r, { status: 'paga', value_cents: cents, paid_at: 'now' }); return r; },
    // Mesma regra do store real: reserva em andamento bloqueia até com force; sem force, e-mail já enviado também bloqueia
    claimEmail: async (id, force) => { const r = rows.get(id); if (r.status !== 'paga' || r.email_claimed_at || (r.email_sent_at && !force)) return false; r.email_claimed_at = 'now'; return true; },
    emailDone: async (id, err) => Object.assign(rows.get(id), err ? { email_error: err, email_claimed_at: null } : { email_sent_at: 'now', email_error: null, email_claimed_at: null }),
    customer: async p => { calls.customers.push(p); return { asaas_id: 'cus_1' }; },
  };
  const asaas = async (path, method, body) => {
    calls.asaas.push([method || 'GET', path, body]);
    if (path === '/payments' && method === 'POST') { const id = `pay_${calls.asaas.length}`; remote[id] = { id, status: 'PENDING', value: body.value, dueDate: body.dueDate }; return remote[id]; }
    const m = /^\/payments\/([^/]+)(\/pixQrCode)?$/.exec(path);
    if (m && m[2]) return { payload: 'PIX-COPIA-E-COLA', encodedImage: 'base64', expirationDate: '2026-12-19 23:59:59' };
    if (m) return remote[m[1]];
    throw new Error('rota inesperada ' + path);
  };
  const mail = async msg => { calls.mail.push(msg); };
  let n = 0;
  const env = { store, asaas, mail, today: '2026-12-17', newToken: () => `tok${++n}`, hash: async t => `h:${t}` };
  return { env, rows, calls, remote, run: input => handlePeneira({ ...env, input }) };
}

test('equipes: escolinha fica de fora; Adulto vai para 16/01 e Sub-x para 18/01', () => {
  assert.equal(eligibleTeam(TEAMS[2]), false);
  assert.equal(eligibleTeam({ ...TEAMS[0], category: null }), false);
  assert.equal(eligibleTeam({ ...TEAMS[1], name: 'Escolinha D', category: 'Sub-12' }), false, 'escolinha cadastrada como Sub-12');
  assert.equal(eligibleTeam({ ...TEAMS[1], id: '00000000-0000-4000-8000-000000002027' }), false, 'equipe de rascunho da matrícula do zero');
  assert.equal(groupOf(TEAMS[0]), 'adulto'); assert.equal(groupOf(TEAMS[1]), 'base');
  assert.equal(seasonAge('2011-03-14'), 16);
  assert.equal(longDate('2027-01-16'), 'Sábado, 16 de janeiro de 2027');
  assert.equal(longDate('2027-01-18'), 'Segunda-feira, 18 de janeiro de 2027');
});

test('info mostra só equipes com peneira e os dois dias abertos', async () => {
  const w = world();
  const info = await w.run({ action: 'info' });
  assert.deepEqual(info.teams.map(t => t.name), ['Equipe Johnson', 'Equipe Masculino (Sub-17/18)']);
  assert.equal(info.fee_cents, 1200);
  assert.deepEqual(info.days.map(d => [d.grp, d.event_date, d.open]), [['adulto', '2027-01-16', true], ['base', '2027-01-18', true]]);
  assert.ok(!JSON.stringify(info).includes('age_min":null,"location":null,"grp":"base"'));
});

test('validação: menor de idade só pelo responsável; CPF, WhatsApp, e-mail e aceite', () => {
  const t = '2026-12-17';
  assert.throws(() => validate(minorInput({ respondent: 'atleta' }), t), /menor de 18 anos/);
  assert.throws(() => validate(minorInput({ guardianName: 'Carla' }), t), /responsável/);
  assert.throws(() => validate(minorInput({ cpf: '111.111.111-11' }), t), /CPF/);
  assert.throws(() => validate(minorInput({ phone: '4133334444' }), t), /WhatsApp/);
  assert.throws(() => validate(minorInput({ email: 'sem-arroba' }), t), /e-mail/);
  assert.throws(() => validate(minorInput({ consent: false }), t), /aceite/);
  assert.throws(() => validate(minorInput({ birthDate: '2027-02-30' }), t), /nascimento/);
  const ok = validate(minorInput(), t);
  assert.equal(ok.athlete_name, 'Pedro Souza Lima'); assert.equal(ok.guardian_name, 'Carla de Souza');
  assert.equal(ok.cpf, '52998224725'); assert.equal(ok.email, 'carla@exemplo.com');
});

test('inscrição cria Pix de R$ 12 do Asaas com referência peneira:<id>, sem multa nem juros', async () => {
  const w = world();
  const v = await w.run(minorInput());
  assert.equal(v.state, 'pending'); assert.equal(v.token, 'tok1'); assert.equal(v.code, 'PEN-0001');
  assert.equal(v.pix.payload, 'PIX-COPIA-E-COLA'); assert.equal(v.day.event_date, '2027-01-18');
  const post = w.calls.asaas.find(c => c[0] === 'POST')[2];
  assert.equal(post.value, FEE_CENTS / 100); assert.equal(post.billingType, 'PIX'); assert.equal(post.dueDate, '2026-12-18');
  assert.equal(post.externalReference, `peneira:${v.id}`); assert.deepEqual(post.fine, { value: 0 });
  assert.deepEqual(w.calls.customers[0], { name: 'Carla de Souza', doc: '52998224725', email: 'carla@exemplo.com', phone: '41999990000' });
  const row = w.rows.get(v.id);
  assert.equal(row.grp, 'base'); assert.equal(row.token_hash, 'h:tok1'); assert.equal(row.status, 'pendente');
});

test('equipe fora da idade ou escolinha é recusada', async () => {
  const w = world();
  await assert.rejects(w.run(minorInput({ teamId: ADULT })), /não é da idade/);
  await assert.rejects(w.run(minorInput({ teamId: KIDS })), /não participa da peneira/);
});

test('repetir a mesma inscrição reaproveita a inscrição e o Pix (e troca o token)', async () => {
  const w = world();
  const a = await w.run(minorInput());
  const b = await w.run(minorInput({ athleteName: 'PEDRO SOUZA LIMA', email: 'novo@exemplo.com' }));
  assert.equal(b.id, a.id); assert.equal(b.paymentId, a.paymentId); assert.equal(b.token, 'tok2');
  assert.equal(w.calls.asaas.filter(c => c[0] === 'POST').length, 1);
  assert.equal(w.rows.get(a.id).email, 'novo@exemplo.com');
  await assert.rejects(w.run({ action: 'state', id: a.id, token: 'tok1' }), /não encontrada/); // token antigo deixa de valer
});

test('pagamento conferido no Asaas confirma e manda o e-mail uma vez só (tela e aviso do Asaas)', async () => {
  const w = world();
  const a = await w.run(minorInput());
  w.remote[a.paymentId].status = 'RECEIVED';
  const s1 = await w.run({ action: 'state', id: a.id, token: 'tok1' });
  assert.equal(s1.state, 'paid'); assert.equal(s1.email_sent, true);
  await settlePeneira({ store: w.env.store, mail: w.env.mail, paymentId: a.paymentId, cents: 1200 }); // aviso do Asaas depois
  await w.run({ action: 'state', id: a.id, token: 'tok1' });
  assert.equal(w.calls.mail.length, 1);
  const m = w.calls.mail[0];
  assert.equal(m.to, 'carla@exemplo.com'); assert.match(m.subject, /Inscrição confirmada · Peneira Apollo 2027 · 18\/01/);
  assert.match(m.html, /Segunda-feira, 18 de janeiro de 2027/); assert.match(m.html, /Ginásio Apollo/); assert.match(m.html, /9h às 12h/);
  assert.match(m.html, /acompanhados do responsável/); assert.match(m.text, /PEN-0001/);
});

test('e-mail que falha não desfaz o pagamento e fica registrado para reenviar', async () => {
  const w = world();
  const a = await w.run(minorInput());
  w.remote[a.paymentId].status = 'CONFIRMED';
  w.env.mail = async () => { throw new Error('Cota diária de e-mails do Google esgotada.'); };
  const s = await handlePeneira({ ...w.env, input: { action: 'state', id: a.id, token: 'tok1' } });
  assert.equal(s.state, 'paid'); assert.equal(s.email_sent, false);
  assert.match(w.rows.get(a.id).email_error, /Cota diária/); assert.equal(w.rows.get(a.id).email_claimed_at, null);
});

test('prazo encerrado, dia fechado e vagas esgotadas bloqueiam novas inscrições', async () => {
  const late = world(); late.env.today = '2027-01-18';
  await assert.rejects(late.run(minorInput()), /terminaram em 17\/01/);
  const days = DAYS(); days[1].is_open = false;
  await assert.rejects(world({ days }).run(minorInput()), /fechadas/);
  const full = DAYS(); full[1].max_slots = 10;
  await assert.rejects(world({ days: full, taken: 10 }).run(minorInput()), /vagas/);
});

test('Pix vencido: state com renew gera outro Pix', async () => {
  const w = world();
  const a = await w.run(minorInput());
  w.remote[a.paymentId].dueDate = '2026-12-16';
  const s = await w.run({ action: 'state', id: a.id, token: 'tok1' });
  assert.equal(s.state, 'none');
  const r = await w.run({ action: 'state', id: a.id, token: 'tok1', renew: true });
  assert.equal(r.state, 'pending'); assert.notEqual(r.paymentId, a.paymentId);
});

test('adulto sem local nem horário: e-mail diz que serão confirmados; sem aviso de menor', () => {
  const row = { athlete_name: 'Ana Lima', guardian_name: null, birth_date: '1995-05-05', email: 'ana@exemplo.com', team_name: 'Equipe Johnson', code: 7 };
  const m = confirmationEmail(row, DAYS()[0]);
  assert.match(m.subject, /16\/01/); assert.match(m.html, /Sábado, 16 de janeiro de 2027/); assert.match(m.html, /a confirmar/);
  assert.doesNotMatch(m.html, /acompanhados do responsável/); assert.match(m.html, /Olá, Ana!/); assert.doesNotMatch(m.html, /fam[ií]lia/i);
});

test('cobrança peneira:<id> tem tipo próprio e o aviso do Asaas confirma a inscrição', () => {
  const id = 'bbbbbbbb-0000-4000-8000-000000000001';
  assert.equal(paymentKind({ externalReference: `peneira:${id}` }), 'peneira');
  assert.equal(peneiraRef(`peneira:${id}`), id); assert.equal(peneiraRef('reenroll:x'), null);
  const wh = readFileSync('supabase/functions/billing-webhook/index.ts', 'utf8');
  assert.match(wh, /uniforme\|peneira\):/, 'peneira não consulta o Pix Automático (403 em produção)');
  assert.match(wh, /if \(peneiraRef\(p\.externalReference\) && \['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'\]/);
  assert.match(wh, /catch \(e\) \{ console\.error\('peneira paid failed'/, 'falha da peneira não derruba o aviso');
});

test('página pública, Huddle e Financeiro', () => {
  const html = readFileSync('peneira.html', 'utf8'), js = readFileSync('js/peneira.js', 'utf8');
  assert.match(html, /rematricula\.css/); assert.match(html, /js\/peneira\.js/);
  assert.match(js, /functions\.invoke\('peneira'/); assert.doesNotMatch(js, /\.from\(|\.rpc\(/, 'a página pública não lê o banco direto');
  assert.doesNotMatch(js + html, /fam[ií]lia/i);
  assert.match(js, /sessionStorage\.setItem\(KEEP, JSON\.stringify\(v\)\)/); assert.doesNotMatch(js, /localStorage/, 'aparelho compartilhado: some ao fechar a aba');
  const core = readFileSync('js/core.js', 'utf8'), main = readFileSync('js/main.js', 'utf8'), idx = readFileSync('index.html', 'utf8');
  assert.match(core, /\{ id: 'peneira', label: 'Peneira 2027', icon: 'checks', group: 'OPERAÇÃO', derived: 'athletes' \}/);
  assert.match(main, /peneira: renderPeneira/);
  assert.ok(idx.indexOf('js/peneira-page.js') > 0 && idx.indexOf('js/peneira-page.js') < idx.indexOf('js/main.js'));
  assert.match(readFileSync('js/finance-asaas.js', 'utf8'), /if \(p\.kind === 'peneira'\) return 'Inscrições na peneira';/);
  assert.match(readFileSync('js/mens-page.js', 'utf8'), /\.or\('kind\.is\.null,kind\.neq\.peneira'\)/);
  const gas = readFileSync('supabase/apps-script/peneira-email.gs', 'utf8');
  assert.match(gas, /getProperty\('PENEIRA_SECRET'\)/); assert.match(gas, /getRemainingDailyQuota\(\) < 1/);
});

test('Huddle: a página Peneira 2027 desenha dias, totais e a lista (sem banco)', async () => {
  const vm = await import('node:vm');
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ctx = { esc, icon: n => `[${n}]`, money: c => `R$ ${(c / 100).toFixed(2)}`, emptyState: (t, x) => `<empty>${t}: ${x}</empty>`, canEdit: () => true, S: { page: 'peneira' }, render() {},
    financeDbClient: () => ({}), toast() {}, document: { addEventListener() {} }, location: { href: 'https://apollovoleibol.github.io/management_panel_v2/' }, URL, Intl, Date, setTimeout };
  vm.createContext(ctx);
  vm.runInContext(readFileSync('js/peneira-page.js', 'utf8') + '\n;globalThis.PEN = PEN; globalThis.renderPeneira = renderPeneira;', ctx);
  ctx.PEN.days = DAYS().map(d => ({ ...d, max_slots: d.grp === 'base' ? 40 : null }));
  ctx.PEN.rows = [
    { id: 'r1', code: 42, created_at: '2026-12-17T12:00:00Z', respondent: 'responsavel', guardian_name: 'Carla de Souza', athlete_name: 'Pedro Souza Lima', birth_date: '2011-03-14', phone: '41999990000', email: 'carla@exemplo.com', team_name: 'Equipe Masculino', grp: 'base', position: 'Ponteiro', status: 'paga', value_cents: 1200, paid_at: '2026-12-17T12:05:00Z', email_sent_at: null, email_error: 'Cota diária esgotada', attendance: null },
    { id: 'r2', code: 43, created_at: '2026-12-17T13:00:00Z', respondent: 'atleta', guardian_name: null, athlete_name: 'Ana Lima', birth_date: '1995-05-05', phone: '41988887777', email: 'ana@exemplo.com', team_name: 'Equipe Johnson', grp: 'adulto', status: 'pendente', value_cents: null, paid_at: null, email_sent_at: null, attendance: null },
  ];
  const html = ctx.renderPeneira();
  assert.match(html, /<h1>Peneira 2027<\/h1>/); assert.match(html, /16\/01\/2027/); assert.match(html, /18\/01\/2027/);
  assert.match(html, /1 de 40 vagas/); assert.match(html, /R\$ 12\.00 recebidos/);
  assert.match(html, /PEN-0042/); assert.match(html, /16 anos em 2027 · Ponteiro/); assert.match(html, /\(41\) 99999-0000/);
  assert.match(html, /não enviado/); assert.match(html, /Cota diária esgotada/); assert.match(html, /data-pen="resend"/);
  assert.doesNotMatch(html, /Ana Lima/, 'o filtro padrão mostra só as pagas');
  ctx.PEN.status = 'todas';
  assert.match(ctx.renderPeneira(), /Ana Lima/);
});

test('a 128 recria a conciliação da 105 só com o filtro da peneira', () => {
  const lines = readFileSync('supabase/migrations/105_conciliacao_asaas.sql', 'utf8').split('\n');
  const original = lines.slice(lines.findIndex(l => l.startsWith('create or replace function private.asaas_recon_apply')), lines.findIndex((l, i) => i > 101 && l === 'end $$;') + 1).join('\n');
  const m128 = readFileSync('supabase/migrations/128_peneira_2027.sql', 'utf8');
  const copy = m128.slice(m128.indexOf('create or replace function private.asaas_recon_apply'), m128.lastIndexOf('end $$;') + 'end $$;'.length);
  assert.equal(copy.replace(/\n {5}and coalesce\(bp\.kind, ''\) <> 'peneira' --[^\n]*/, ''), original);
});
