import test from 'node:test';
import assert from 'node:assert/strict';
import { handleEnrollment, planSlots, parsePlans, buildAthleteRow, cpfOk, isMinor, teamSeasons, enrollWindow, firstDueDate, CONTRACT_VERSION } from './supabase/functions/_shared/enrollment.mjs';

const TRY = '11111111-1111-4111-8111-111111111111', TEAM = '22222222-2222-4222-8222-222222222222';
const schedule = [{ day: 2, start: '19:00:00', end: '20:30:00' }, { day: 6, start: '09:00:00', end: '10:30:00' }];
const HASH = 'b'.repeat(64);

function world(over = {}) {
  const calls = { asaas: [], audit: [], rolledBack: [], attempts: [], committed: [], subs: [], attached: [] };
  const state = { fails: { byTryout: 0, byIp: 0 }, open: null, tryout: { id: TRY, status: 'IN_REGISTRATION', athlete_id: null, team_id: TEAM, whatsapp_phone: '(41) 99999-0000' }, ...over };
  const store = {
    failures: async () => state.fails,
    recordAttempt: async a => calls.attempts.push(a),
    tryout: async () => state.tryout,
    team: async () => ({ id: TEAM, name: 'ABCD', training_schedule: schedule, plans: ['2x por semana - R$ 100,00 - sem taxa de matrícula'], location: { name: 'Núcleo Centro', address: 'Rua X, 123' }, coach_name: 'Fulano', ...(over.team || {}) }),
    seasons: async () => over.seasons || [],
    cancellations: async () => ['2027-02-23'],
    openEnrollment: async () => state.open,
    // (para o teste de retomada, state.open traz os dados da matrícula já criada)
    commit: async (athlete, enrollment) => { calls.committed.push({ athlete, enrollment }); return { enrollmentId: 'enr-1', athleteId: 'ath-1' }; },
    customer: async payer => ({ asaas_id: 'cus_1', ...payer }),
    attachPayment: async (id, pay) => calls.attached.push([id, pay]),
    rollback: async id => calls.rolledBack.push(id),
    subscription: async s => { if (over.subFails) throw new Error('boom'); calls.subs.push(s); },
    audit: async a => calls.audit.push(a)
  };
  const asaas = async (path, method, body) => {
    calls.asaas.push({ path, method, body });
    if (over.asaasFails && path === '/payments') throw new Error('Asaas fora do ar');
    if (path.endsWith('pixQrCode')) return { payload: 'PIX-COPIA', encodedImage: 'img', expirationDate: '2027-02-19' };
    if (method === undefined) return { id: 'pay_9', status: 'PENDING', billingType: 'PIX', invoiceUrl: 'https://sandbox.asaas.com/i/9' };
    return path.endsWith('pixQrCode') ? { payload: 'PIX-COPIA', encodedImage: 'img', expirationDate: '2027-02-19' } : { id: 'pay_1', invoiceUrl: 'https://sandbox.asaas.com/i/1' };
  };
  return { store, asaas, calls, state };
}
const adultForm = (o = {}) => ({
  tryoutId: TRY, whatsapp: '41999990000', startDate: '2027-02-20', method: 'PIX', googleEmail: 'Ana@Gmail.com', payerCpf: '529.982.247-25',
  athlete: { full_name: 'Ana Souza', birth_date: '1990-05-20', cpf: '52998224725', rg: '123456', email: 'ana@exemplo.com', phone: '41999990000', emergency_contact: 'Mãe 41 98888-0000',
    address: { rua: 'Rua A', numero: '10', cep: '80000-000' }, anamnesis: { q1: 'Não', q2: 'Não', q3: 'Não' } },
  contract: { version: CONTRACT_VERSION, hash: HASH }, consents: { contract: true, health: true }, acceptedCents: 2857, ...o
});
const run = (w, input, today = '2027-02-17') => handleEnrollment({ store: w.store, asaas: w.asaas, input, today, ip: '9.9.9.9' });

test('opções: datas, valores e a conta explicada (exemplo do produto: R$ 28,57)', async () => {
  const w = world();
  const r = await run(w, { action: 'options', tryoutId: TRY, whatsapp: '(41) 9 9999-0000' });
  assert.equal(r.team.coach, 'Fulano'); assert.equal(r.monthlyCents, 10000); assert.equal(r.planDays, 2);
  assert.deepEqual(r.options.map(o => [o.startDate, o.cents, o.full]), [['2027-02-20', 2857, false], ['2027-02-27', 1429, false], ['2027-03-02', 10000, true]]);
  assert.equal(r.options[0].start, '09:00'); assert.match(r.options[0].explanation.join(' '), /×\s2\s÷\s7\s=\sR\$\s?28,57/);
});

test('identificação: WhatsApp errado, agendamento inexistente e excesso de tentativas', async () => {
  let w = world();
  await assert.rejects(run(w, { action: 'options', tryoutId: TRY, whatsapp: '41988887777' }), /Confira o WhatsApp/);
  assert.equal(w.calls.attempts[0].ok, false);
  await assert.rejects(run(w, { action: 'options', tryoutId: 'x', whatsapp: '41999990000' }), /Não encontramos/);
  w = world({ fails: { byTryout: 5, byIp: 0 } });
  await assert.rejects(run(w, { action: 'options', tryoutId: TRY, whatsapp: '41999990000' }), /Muitas tentativas/);
  assert.equal(w.calls.attempts.length, 0);
});

test('só quem foi aprovado e ainda não tem ficha continua', async () => {
  await assert.rejects(run(world({ tryout: { id: TRY, status: 'CONFIRMED', team_id: TEAM, whatsapp_phone: '41999990000' } }), { action: 'options', tryoutId: TRY, whatsapp: '41999990000' }), /ainda não foi liberada/);
  await assert.rejects(run(world({ tryout: { id: TRY, status: 'IN_REGISTRATION', athlete_id: 'a1', team_id: TEAM, whatsapp_phone: '41999990000' } }), { action: 'options', tryoutId: TRY, whatsapp: '41999990000' }), /já tem uma matrícula/);
  await assert.rejects(run(world({ team: { plans: [] } }), { action: 'options', tryoutId: TRY, whatsapp: '41999990000' }), /planos desta equipe/);
});

test('concluir: cobra o proporcional calculado no servidor, grava o aceite e devolve as boas-vindas', async () => {
  const w = world();
  const r = await run(w, { action: 'finish', ...adultForm() });
  const pay = w.calls.asaas.find(c => c.path === '/payments').body;
  assert.equal(pay.value, 28.57); assert.equal(pay.billingType, 'PIX'); assert.equal(pay.externalReference, 'enr-1');
  const { athlete, enrollment } = w.calls.committed[0];
  assert.equal(enrollment.google_email, 'ana@gmail.com'); assert.equal(enrollment.first_cents, 2857); assert.equal(enrollment.start_date, '2027-02-20');
  assert.equal(enrollment.contract_hash, HASH); assert.equal(athlete.team_id, TEAM); assert.equal(athlete.joined_at, '2027-02-20');
  assert.match(athlete.address, /Rua A, 10 - CEP 80000-000/); assert.equal(athlete.cpf, '52998224725');
  assert.deepEqual(w.calls.attached, [['enr-1', 'pay_1']]); assert.equal(w.calls.subs[0].baseCents, 10000);
  assert.equal(r.welcome.start, '09:00'); assert.equal(r.welcome.coach, 'Fulano'); assert.equal(r.welcome.firstPaymentCents, 2857);
  assert.equal(r.payment.pix.payload, 'PIX-COPIA'); assert.equal(r.minor, false);
});

test('o navegador não decide o preço nem a data: valor diferente e data não oferecida são recusados', async () => {
  const w = world();
  await assert.rejects(run(w, { action: 'finish', ...adultForm({ acceptedCents: 1 }) }), /valor mudou/);
  await assert.rejects(run(w, { action: 'finish', ...adultForm({ startDate: '2027-02-23' }) }), /datas de início oferecidas/);
  assert.equal(w.calls.committed.length, 0); assert.equal(w.calls.asaas.length, 0);
});

test('valor abaixo do mínimo do Asaas pede outra data', async () => {
  const w = world({ team: { plans: ['2x por semana - R$ 30,00 - sem taxa'] } });
  await assert.rejects(run(w, { action: 'finish', ...adultForm({ startDate: '2027-02-27', acceptedCents: undefined }) }), /mínimo de R\$ 5,00/);
});

test('contrato, saúde, e-mail e CPF de quem paga são obrigatórios', async () => {
  const w = world();
  await assert.rejects(run(w, { action: 'finish', ...adultForm({ contract: { version: 'outro', hash: HASH } }) }), /contrato 2027/);
  await assert.rejects(run(w, { action: 'finish', ...adultForm({ contract: { version: CONTRACT_VERSION, hash: 'curto' } }) }), /contrato 2027/);
  await assert.rejects(run(w, { action: 'finish', ...adultForm({ consents: { contract: true } }) }), /declaração de saúde/);
  await assert.rejects(run(w, { action: 'finish', ...adultForm({ googleEmail: 'sem-arroba' }) }), /conta Google/);
  await assert.rejects(run(w, { action: 'finish', ...adultForm({ payerCpf: '111.111.111-11' }) }), /CPF de quem paga/);
  await assert.rejects(run(w, { action: 'finish', ...adultForm({ payerCpf: '935.411.347-80' }) }), /motivo/);
  assert.equal(w.calls.committed.length, 0);
});

test('menor: exige responsável, o responsável paga e o acesso é dele', async () => {
  const w = world();
  const kid = adultForm({ payerCpf: '935.411.347-80', athlete: { full_name: 'Lucas Lima', birth_date: '2015-04-10', emergency_contact: 'Paula 41 97777-1111',
    address: { rua: 'Rua B', numero: '5', cep: '80000-000' }, anamnesis: { q1: 'Não', q2: 'Não', q3: 'Não' }, parent: { name: 'Paula Lima', cpf: '935.411.347-80', phone: '41977771111', email: 'paula@gmail.com' } } });
  const r = await run(w, { action: 'finish', ...kid });
  assert.equal(r.minor, true); assert.equal(w.calls.committed[0].enrollment.respondent, 'guardian');
  assert.equal(w.calls.committed[0].athlete.parent_cpf, '93541134780'); assert.equal(w.calls.committed[0].athlete.parent_name, 'Paula Lima');
  const noParent = structuredClone(kid); delete noParent.athlete.parent;
  await assert.rejects(run(world(), { action: 'finish', ...noParent }), /responsável/);
});

test('Asaas fora do ar: a matrícula é desfeita e o erro chega; falha na assinatura não desfaz', async () => {
  let w = world({ asaasFails: true });
  await assert.rejects(run(w, { action: 'finish', ...adultForm() }), /Asaas fora do ar/);
  assert.deepEqual(w.calls.rolledBack, ['enr-1']);
  w = world({ subFails: true });
  const r = await run(w, { action: 'finish', ...adultForm() });
  assert.equal(r.enrollmentId, 'enr-1'); assert.equal(w.calls.rolledBack.length, 0);
  assert.ok(w.calls.audit.some(a => a.action === 'enroll_subscription_failed'));
});

test('fechou o chat antes de pagar: volta, vê a mesma cobrança (Pix) e as boas-vindas, sem criar outra', async () => {
  const open = { id: 'enr-9', status: 'awaiting_payment', asaas_payment_id: 'pay_9', athlete_id: 'ath-9', athlete_name: 'Ana Souza', google_email: 'ana@gmail.com',
    start_date: '2027-02-20', first_cents: 2857, quote: { monthlyCents: 10000, held: 7, remaining: 2, planned: 8, cancelled: 1, cents: 2857, startDate: '2027-02-20', full: false }, form: { planDays: 2, weekdays: [2, 6] } };
  for (const action of ['options', 'finish']) {
    const w = world({ open, tryout: { id: TRY, status: 'ENROLLED', athlete_id: 'ath-9', team_id: TEAM, whatsapp_phone: '41999990000' } });
    const r = await run(w, { action, ...adultForm() });
    assert.equal(r.resumed, true); assert.equal(r.paid, false); assert.equal(r.athleteName, 'Ana Souza');
    assert.equal(r.welcome.start, '09:00'); assert.equal(r.welcome.firstPaymentCents, 2857); assert.equal(r.welcome.planName, 'ABCD - 2x por semana');
    assert.equal(r.payment.pix.payload, 'PIX-COPIA'); assert.equal(w.calls.committed.length, 0);
    assert.ok(!w.calls.asaas.some(c => c.method === 'POST' && c.path === '/payments'), 'não cria outra cobrança');
  }
  const w = world({ open: { ...open, status: 'paid' }, tryout: { id: TRY, status: 'ENROLLED', athlete_id: 'ath-9', team_id: TEAM, whatsapp_phone: '41999990000' } });
  const r = await run(w, { action: 'options', ...adultForm() });
  assert.equal(r.paid, true); assert.equal(r.payment.pix, null);
});

test('equipe com 1x e 2x por semana: a família escolhe o plano e, no 1x, o dia; a cobrança usa só esse dia', async () => {
  const over = { team: { plans: ['1x por semana - R$ 60,00 - sem taxa de matrícula', '2x por semana - R$ 100,00 - sem taxa de matrícula'] } };
  let w = world(over);
  let r = await run(w, { action: 'options', tryoutId: TRY, whatsapp: '41999990000' });
  assert.equal(r.needs, 'plan'); assert.deepEqual(r.plans.map(p => p.days), [1, 2]); assert.deepEqual(r.weekdays.map(d => d.name), ['terça', 'sábado']);
  r = await run(w, { action: 'options', tryoutId: TRY, whatsapp: '41999990000', planDays: 1 });
  assert.equal(r.needs, 'weekdays');
  r = await run(w, { action: 'options', tryoutId: TRY, whatsapp: '41999990000', planDays: 1, weekdays: [6] });
  assert.equal(r.needs, null);
  const done = await run(w, { action: 'finish', ...adultForm({ planDays: 1, weekdays: [6], acceptedCents: r.options[0].cents }) });
  assert.equal(w.calls.asaas.find(c => c.path === '/payments').body.value, r.options[0].cents / 100);
  assert.equal(w.calls.committed[0].athlete.training_days, 'sábado'); assert.equal(done.welcome.planName, 'ABCD - 1x por semana');
  w = world(over);
  await assert.rejects(run(w, { action: 'finish', ...adultForm({ acceptedCents: undefined }) }), /Escolha o plano/);
  await assert.rejects(run(w, { action: 'finish', ...adultForm({ planDays: 1, acceptedCents: undefined }) }), /Escolha o dia/);
});

test('planos: lê o texto cadastrado nas equipes', () => {
  assert.deepEqual(parsePlans(['2x por semana - R$ 1.189,90 - com taxa de matrícula de R$ 50,00', 'texto sem plano']).map(p => [p.days, p.cents]), [[2, 118990]]);
});

test('utilitários: CPF e maioridade', () => {
  assert.ok(cpfOk('529.982.247-25')); assert.ok(!cpfOk('529.982.247-24')); assert.ok(!cpfOk('00000000000'));
  assert.ok(isMinor('2009-03-01', '2027-02-17')); assert.ok(!isMinor('2009-02-17', '2027-02-17')); assert.ok(isMinor('2009-02-18', '2027-02-17'));
  assert.throws(() => buildAthleteRow({ athlete: {} }, '2027-02-17'), /Preencha/);
});

test('função caiu depois de criar a ficha: em 2 minutos a matrícula órfã é desfeita e a família recomeça; antes disso, espera', async () => {
  const orphan = { id: 'enr-old', status: 'awaiting_payment', asaas_payment_id: null, athlete_id: 'ath-old', created_at: '2027-02-17T10:00:00Z' };
  const tryout = { id: TRY, status: 'ENROLLED', athlete_id: 'ath-old', team_id: TEAM, whatsapp_phone: '41999990000' };
  let w = world({ open: orphan, tryout });
  await assert.rejects(handleEnrollment({ store: w.store, asaas: w.asaas, input: { action: 'finish', ...adultForm() }, today: '2027-02-17', ip: '9.9.9.9', dueDate: '2027-02-17', nowMs: Date.parse('2027-02-17T10:00:30Z') }), /sendo processada/);
  assert.equal(w.calls.rolledBack.length, 0); assert.equal(w.calls.committed.length, 0);
  w = world({ open: orphan, tryout });
  const r = await handleEnrollment({ store: w.store, asaas: w.asaas, input: { action: 'finish', ...adultForm() }, today: '2027-02-17', ip: '9.9.9.9', dueDate: '2027-02-17', nowMs: Date.parse('2027-02-17T10:05:00Z') });
  assert.deepEqual(w.calls.rolledBack, ['enr-old']); assert.equal(r.enrollmentId, 'enr-1');
});

test('retomada não entrega o e-mail inteiro a quem só sabe o WhatsApp', async () => {
  const open = { id: 'e', status: 'awaiting_payment', asaas_payment_id: 'pay_9', athlete_id: 'a', athlete_name: 'Ana', google_email: 'ana.souza@gmail.com', start_date: '2027-02-20', first_cents: 2857, quote: null, form: { planDays: 2, weekdays: [2, 6] } };
  const w = world({ open, tryout: { id: TRY, status: 'ENROLLED', athlete_id: 'a', team_id: TEAM, whatsapp_phone: '41999990000' } });
  const r = await run(w, { action: 'options', ...adultForm() });
  assert.equal(r.googleEmail, 'a•••@gmail.com'); assert.doesNotMatch(JSON.stringify(r), /ana\.souza/);
});

test('o que é gravado vem limitado: consentimentos viram verdadeiro/falso e textos têm tamanho máximo', async () => {
  const w = world();
  const huge = 'x'.repeat(50000);
  await run(w, { action: 'finish', ...adultForm({ consents: { contract: true, health: true, image: false, lixo: huge }, athlete: { ...adultForm().athlete, full_name: 'Ana ' + huge, address: { rua: huge, numero: '1', cep: '80000-000' }, anamnesis: { q1: huge, q2: 'Não', q3: 'Não' } } }) });
  const { athlete, enrollment } = w.calls.committed[0];
  assert.equal(JSON.stringify(Object.keys(enrollment.form.consents)), JSON.stringify(['contract', 'health', 'image']));
  assert.ok(athlete.full_name.length <= 300 && athlete.address.length <= 1000 && athlete.anamnesis_restrictions.length <= 1000);
  assert.ok(JSON.stringify(enrollment).length < 6000);
});

// ── Grade por ciclo (067), ciclo por equipe (106) e matrícula sempre no ciclo 2027 (10/12/2026) ──
const SEASONS = [{ year: 2026, trainings_from: null, trainings_until: '2026-12-12' }, { year: 2027, trainings_from: '2027-01-16', trainings_until: null }];
test('teamSeasons: a data da equipe vale; vazia, a data geral do ciclo', () => {
  const s = teamSeasons(SEASONS, [{ season: 2027, starts_on: '2027-01-23', ends_on: null }, { season: 2026, starts_on: null, ends_on: '2026-12-05' }]);
  assert.deepEqual(s, [{ year: 2026, trainings_from: null, trainings_until: '2026-12-05' }, { year: 2027, trainings_from: '2027-01-23', trainings_until: null }]);
  assert.deepEqual(teamSeasons(SEASONS, []), SEASONS);
});
test('enrollWindow: em 2026 a matrícula é para 2027, a partir do primeiro treino da equipe', () => {
  assert.equal(enrollWindow(SEASONS, '2026-12-10').fromDate, '2027-01-16', 'antes do fim de 2026: já é 2027');
  assert.equal(enrollWindow(SEASONS, '2026-12-20').fromDate, '2027-01-16', 'no recesso');
  assert.equal(enrollWindow(SEASONS, '2027-03-01').fromDate, '2027-03-01', 'ciclo em andamento: hoje');
  assert.equal(enrollWindow([], '2026-12-10').fromDate, '2027-01-01', 'sem datas: nada antes de 2027');
});
test('firstDueDate: dia 10 do mês do primeiro treino (janeiro/2027: dia 18); se já passou, hoje', () => {
  assert.equal(firstDueDate('2027-01-16', '2026-12-10'), '2027-01-18');
  assert.equal(firstDueDate('2027-01-30', '2027-01-19'), '2027-01-19');
  assert.equal(firstDueDate('2027-02-06', '2027-01-20'), '2027-02-10', 'fora de janeiro/2027: dia 10');
  assert.equal(firstDueDate('2027-02-20', '2027-02-17'), '2027-02-17');
  assert.equal(firstDueDate('2027-03-02', '2027-02-17'), '2027-03-10');
});
const grades27 = { 2027: [{ day: 2, start: '17:00', end: '18:00' }, { day: 4, start: '17:00', end: '18:00' }] };
const mk27 = (over = {}) => {
  const w = world({ seasons: SEASONS });
  const team = w.store.team;
  w.store.team = async () => ({ ...(await team()), training_schedule: [{ day: 1, start: '18:00', end: '19:00' }, { day: 3, start: '18:00', end: '19:00' }], grades: grades27 });
  w.store.cancellations = async () => [];
  if (over.cycles) w.store.teamCycles = async () => over.cycles;
  return w;
};
const datesOf = r => (r.options || []).map(o => o.startDate);
test('matrícula em 10/12/2026: nenhuma data em dezembro, só o ciclo 2027 na grade de 2027', async () => {
  for (const today of ['2026-12-05', '2026-12-10', '2026-12-20']) {
    const d = datesOf(await run(mk27(), { action: 'options', tryoutId: TRY, whatsapp: '41999990000', planDays: 2 }, today));
    assert.ok(d.length && d.every(x => x >= '2027-01-16'), `${today}: ${d}`);
    assert.ok(d.every(x => [2, 4].includes(new Date(`${x}T12:00:00Z`).getUTCDay())), `grade 2027 (terça e quinta): ${d}`);
  }
});
test('primeiro treino da equipe (team_cycles) vale no lugar da data geral', async () => {
  const r = await run(mk27({ cycles: [{ season: 2027, starts_on: '2027-01-26', ends_on: null }] }), { action: 'options', tryoutId: TRY, whatsapp: '41999990000', planDays: 2 }, '2026-12-10');
  assert.equal(r.options[0].startDate, '2027-01-26');
  assert.equal(r.options[0].cents, 2500, 'terça e quinta: 26 e 28/01 = 2 de 8 treinos de janeiro'); // 2 × 10000 ÷ 8
  assert.match(r.options[0].explanation.join(' '), /6 desses treinos ficam no recesso/);
});
test('conclusão em 10/12/2026: matrícula para 2027, janeiro proporcional, vence em 18/01/2027', async () => {
  const w = mk27();
  const r = await run(w, { action: 'finish', ...adultForm({ startDate: '2027-01-19', planDays: 2, acceptedCents: 5000 }) }, '2026-12-10');
  const pay = w.calls.asaas.find(c => c.path === '/payments' && c.method === 'POST');
  assert.equal(pay.body.value, 50); assert.equal(pay.body.dueDate, '2027-01-18');
  assert.match(pay.body.description, /^1ª MENSALIDADE PROPORCIONAL · .+ · janeiro\/2027: cobra só os treinos a partir da entrada em \d\d\/01 \(4 de 8 treinos previstos na grade do mês, sem os cancelados\)$/);
  assert.equal(r.welcome.season, 2027); assert.equal(r.welcome.dueDate, '2027-01-18'); assert.equal(r.welcome.firstMonth, '2027-01');
  assert.equal(w.calls.committed[0].athlete.joined_at, '2027-01-19');
  assert.equal(w.calls.subs[0].startDate, '2027-01-19', 'a recorrência começa no mês seguinte (not_before = 01/02/2027)');
  await assert.rejects(run(mk27(), { action: 'finish', ...adultForm({ startDate: '2026-12-10', planDays: 2, acceptedCents: 5000 }) }, '2026-12-10'), /datas de início oferecidas/);
});

test('já é atleta (rematrícula ou matrícula do zero feita): o chat não cria outro cadastro nem cobra de novo', async () => {
  const w = world();
  const seen = [];
  w.store.existingAthlete = async q => { seen.push(q); return true; };
  await assert.rejects(run(w, { action: 'finish', ...adultForm() }), /já tem matrícula na Apollo/);
  assert.deepEqual(seen[0], { cpf: '52998224725', parentCpf: '', birthDate: '1990-05-20' });
  assert.equal(w.calls.committed.length, 0); assert.equal(w.calls.asaas.filter(c => c.method === 'POST').length, 0);
  const ok = world(); ok.store.existingAthlete = async () => false;
  await run(ok, { action: 'finish', ...adultForm() });
  assert.equal(ok.calls.committed.length, 1);
});

test('padrão da rematrícula: nome, e-mail, RG, endereço completo, emergência em três partes, posição do agendamento', async () => {
  const w = world({ tryout: { id: TRY, status: 'IN_REGISTRATION', athlete_id: null, team_id: TEAM, whatsapp_phone: '(41) 99999-0000', position: 'Líbero' } });
  const pos = []; w.store.setPosition = async (id, p) => pos.push([id, p]);
  const base = adultForm().athlete;
  await run(w, { action: 'finish', ...adultForm({ athlete: { ...base, full_name: '  ana  MARIA da silva ', email: ' Ana@Exemplo.COM ', rg: '12 345 678-x',
    address: { rua: 'rua das flores', numero: ' 10 ', complemento: 'Apto 2', bairro: 'centro', cidade: 'curitiba', uf: 'pr', cep: '80000000' },
    emergency: { name: 'josé da silva', relation: 'Pai', phone: '41 98888-7777' }, emergency_contact: undefined,
    anamnesis: { ...base.anamnesis, q10: 'Não tenho histórico familiar' } } }) });
  const row = w.calls.committed[0].athlete;
  assert.equal(row.full_name, 'Ana Maria da Silva'); assert.equal(row.email, 'ana@exemplo.com'); assert.equal(row.rg, '12345678-X');
  assert.equal(row.address, 'Rua das Flores, 10 - Apto 2 - Centro - Curitiba/PR - CEP 80000-000');
  assert.equal(row.emergency_contact, 'José da Silva (pai) - (41) 98888-7777');
  assert.equal(row.cpf, '52998224725'); assert.equal(row.phone, '41999990000');
  assert.equal(row.anamnesis_personal_history, 'Não tenho histórico');
  assert.deepEqual(pos, [['ath-1', 'Líbero']]);
});

test('padrão da rematrícula: recusa nome sem sobrenome, emergência incompleta, número e UF inválidos', async () => {
  const base = adultForm().athlete;
  const bad = { ...base, full_name: 'Ana', address: { rua: 'Rua A', numero: '10 fundos', bairro: 'Centro', cidade: 'Curitiba', uf: 'Paraná', cep: '800' },
    emergency: { name: 'José', relation: '', phone: '123' }, emergency_contact: undefined };
  await assert.rejects(run(world(), { action: 'finish', ...adultForm({ athlete: bad }) }), e =>
    /Nome do\(a\) atleta/.test(e.message) && /Número inválido/.test(e.message) && /UF inválida/.test(e.message) && /CEP inválido/.test(e.message) && /Contato de emergência/.test(e.message));
});

test('turma que só volta em fevereiro, aprovada em dezembro de 2026: nada em janeiro; 1ª mensalidade proporcional de fevereiro, vence 10/02; integral a partir de março', async () => {
  const w = world({ seasons: SEASONS });
  w.store.teamCycles = async () => [{ season: 2027, starts_on: '2027-02-13', ends_on: null }];
  const r = await run(w, { action: 'options', tryoutId: TRY, whatsapp: '(41) 9 9999-0000' }, '2026-12-10');
  assert.ok(r.options.length && r.options.every(o => o.startDate >= '2027-02-13'), 'nenhuma data antes do primeiro treino da turma');
  const first = r.options[0];
  await run(w, { action: "finish", ...adultForm({ startDate: first.startDate, acceptedCents: first.cents }) }, "2026-12-10");
  const pay = w.calls.asaas.find(c => c.path === '/payments');
  assert.equal(pay.body.dueDate, '2027-02-10');
  assert.equal(pay.body.value * 100, first.cents);
  assert.match(pay.body.description, /^1ª MENSALIDADE PROPORCIONAL · Ana Souza · fevereiro\/2027: cobra só os treinos a partir da entrada em 13\/02 /);
  assert.equal(w.calls.subs[0].startDate, first.startDate);
});

// ─── Vagas por dia (10/12/2026): 25 por treino; o chat só oferece o que cabe ───
test('planSlots: dias do plano vêm de Mensalidades → Planos; dia fixo lotado tira o plano; à escolha precisa de n dias livres', () => {
  const plans = [{ days: 1, cents: 11990 }, { days: 2, cents: 16990 }, { days: 3, cents: 19990 }];
  const offers = [{ freq: 1, weekdays: [1, 3, 6] }, { freq: 2, weekdays: [1, 3, 6] }, { freq: 3, weekdays: [1, 3, 6] }];
  const free = slots => Object.fromEntries(slots.map(x => [x.days, [x.available, x.pick, x.options.join('')]]));
  // Armstrong com vaga em tudo: 1x e 2x à escolha, 3x fixo
  assert.deepEqual(free(planSlots({ plans, offers, days: [1, 3, 6], vagas: { capacity: 25, free: { 1: 3, 3: 10, 6: 2 } } })),
    { 1: [true, true, '136'], 2: [true, true, '136'], 3: [true, false, '136'] });
  // Sábado lotado: 3x some; 1x e 2x continuam (segunda e quarta)
  assert.deepEqual(free(planSlots({ plans, offers, days: [1, 3, 6], vagas: { capacity: 25, free: { 1: 3, 3: 10, 6: 0 } } })),
    { 1: [true, true, '136'], 2: [true, true, '136'], 3: [false, false, '136'] });
  // Só a segunda com vaga: 1x ainda dá; 2x não
  assert.deepEqual(free(planSlots({ plans, offers, days: [1, 3, 6], vagas: { capacity: 25, free: { 1: 1, 3: 0, 6: 0 } } })),
    { 1: [true, true, '136'], 2: [false, true, '136'], 3: [false, false, '136'] });
  // Adulto Misto: 1x = sexta fixa, 2x = segunda e quarta fixas (não escolhe entre os 3 dias da grade)
  const misto = planSlots({ plans: plans.slice(0, 2), offers: [{ freq: 1, weekdays: [5] }, { freq: 2, weekdays: [1, 3] }], days: [1, 3, 5], vagas: null });
  assert.deepEqual(free(misto), { 1: [true, false, '5'], 2: [true, false, '13'] });
  // Sem planos do ciclo nem vagas: como antes (todos os dias da grade, escolhe quem treina menos que a grade)
  assert.deepEqual(free(planSlots({ plans: plans.slice(0, 2), days: [2, 6] })), { 1: [true, true, '26'], 2: [true, false, '26'] });
});

test('chat com vagas: dia lotado aparece marcado, não pode ser escolhido, e a cobrança com vaga não muda', async () => {
  const over = { team: { plans: ['1x por semana - R$ 60,00 - sem taxa de matrícula', '2x por semana - R$ 100,00 - sem taxa de matrícula'] } };
  // Referência: o mesmo pedido sem a informação de vagas (comportamento anterior)
  const ref = await run(world(over), { action: 'options', tryoutId: TRY, whatsapp: '41999990000', planDays: 1, weekdays: [2] });
  const w = world(over);
  w.store.offers = async () => [{ freq: 1, weekdays: [2, 6], is_active: true }, { freq: 2, weekdays: [2, 6], is_active: true }];
  w.store.dayVagas = async () => ({ capacity: 25, free: { 2: 4, 6: 0 } });
  let r = await run(w, { action: 'options', tryoutId: TRY, whatsapp: '41999990000' });
  assert.deepEqual(r.weekdays.map(d => [d.day, d.full]), [[2, false], [6, true]]);
  assert.deepEqual(r.plans.map(p => [p.days, p.available, p.pick]), [[1, true, true], [2, false, false]]);
  await assert.rejects(run(w, { action: 'options', tryoutId: TRY, whatsapp: '41999990000', planDays: 2 }), /2x por semana está sem vagas/);
  await assert.rejects(run(w, { action: 'options', tryoutId: TRY, whatsapp: '41999990000', planDays: 1, weekdays: [6] }), /sábado já está lotado/);
  r = await run(w, { action: 'options', tryoutId: TRY, whatsapp: '41999990000', planDays: 1, weekdays: [2] });
  assert.deepEqual(r.options.map(o => [o.startDate, o.cents]), ref.options.map(o => [o.startDate, o.cents]), 'com vaga, mesmas datas e mesmos valores de antes');
  await assert.rejects(run(w, { action: 'finish', ...adultForm({ planDays: 1, weekdays: [6], acceptedCents: undefined }) }), /lotado/);
  assert.equal(w.calls.committed.length, 0, 'nada gravado nem cobrado');
  // Equipe inteira lotada
  w.store.dayVagas = async () => ({ capacity: 25, free: { 2: 0, 6: 0 } });
  await assert.rejects(run(w, { action: 'options', tryoutId: TRY, whatsapp: '41999990000' }), /sem vagas no momento/);
});
