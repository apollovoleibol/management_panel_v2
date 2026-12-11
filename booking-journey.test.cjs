const assert = require('node:assert/strict');
const fs = require('node:fs');
const { journeySteps, JOURNEY_PAGES } = require('./js/booking-journey.js');
const now = Date.parse('2027-01-20T12:00:00Z');
const base = { id: 'b', status: 'Agendado', date: '2027-01-25 10:00', createdAt: '2027-01-10', reag: 0 };
const st = (b, j) => journeySteps(b, j, now).map(s => s.state + ':' + s.text).join(' | ');

// recém agendado: o teste ainda vai acontecer, o resto não chegou
assert.equal(st(base, null), 'ok:Agendado | wait:Teste marcado | idle:— | idle:— | idle:—');
// teste passou sem resultado
assert.equal(st({ ...base, date: '2027-01-15 10:00' }, null).split(' | ')[1], 'wait:Sem resultado');
// faltou e cancelou são vermelhos e cortam o resto
assert.equal(st({ ...base, status: 'Ausente' }, null), 'ok:Agendado | bad:Faltou | idle:— | idle:— | idle:—');
assert.equal(st({ ...base, status: 'Cancelado' }, null).split(' | ')[1], 'bad:Cancelou');
// compareceu, aguardando aprovação; reprovado
assert.equal(st({ ...base, status: 'Em avaliação' }, null), 'ok:Agendado | ok:Compareceu | wait:Em avaliação | idle:— | idle:—');
assert.equal(st({ ...base, status: 'Reprovado' }, null), 'ok:Agendado | ok:Compareceu | bad:Reprovado | idle:— | idle:—');
// aprovado, cadastro em andamento no chat: etapa e última edição
const prog = { page: 'anamnese-2', index: 5, total: 11, updated_at: '2027-01-19T15:32:00Z' };
let s = journeySteps({ ...base, status: 'Em cadastro', approvedAt: '2027-01-18T10:00:00Z' }, { progress: prog }, now);
assert.equal(s[3].state, 'wait'); assert.ok(s[3].spin); assert.equal(s[3].sub, 'Etapa 6 de 11');
assert.ok(s[3].lines.join(' ').includes(JOURNEY_PAGES['anamnese-2'])); assert.equal(s[3].at, prog.updated_at); assert.equal(s[3].atLabel, 'Última edição');
assert.equal(s[4].state, 'idle');
// aprovado que nunca abriu o cadastro: espera; passados 7 dias, abandono
s = journeySteps({ ...base, status: 'Em cadastro', approvedAt: '2027-01-19T10:00:00Z' }, null, now);
assert.equal(s[3].state, 'wait'); assert.equal(s[3].sub, 'Não iniciou');
s = journeySteps({ ...base, status: 'Em cadastro', approvedAt: '2027-01-05T10:00:00Z' }, null, now);
assert.equal(s[3].state, 'bad'); assert.equal(s[3].text, 'Abandonou'); assert.ok(!s[3].spin);
s = journeySteps({ ...base, status: 'Em cadastro', approvedAt: '2027-01-05T10:00:00Z' }, { progress: { ...prog, updated_at: '2027-01-19T10:00:00Z' } }, now);
assert.equal(s[3].state, 'wait'); // editou ontem: não é abandono
// matriculado aguardando o Asaas (amarelo, com anel) / pago (verde) / vencido (vermelho) / cobrança encerrada
const enr = { status: 'awaiting_payment', created_at: '2027-01-19T16:00:00Z', first_cents: 5000 };
s = journeySteps({ ...base, status: 'Em cadastro' }, { enrollment: enr, payment: { status: 'PENDING', due_date: '2027-01-23', value_cents: 5000 } }, now);
assert.equal(s[3].state, 'ok'); assert.equal(s[4].state, 'wait'); assert.ok(s[4].spin); assert.equal(s[4].text, 'Aguardando pagamento');
s = journeySteps(base, { enrollment: { ...enr, status: 'paid' }, payment: { status: 'RECEIVED', paid_at: '2027-01-19', value_cents: 5000 } }, now);
assert.equal(s.map(x => x.state).join(), 'ok,ok,ok,ok,ok'); assert.equal(s[4].text, 'Pago');
s = journeySteps(base, { enrollment: enr, payment: { status: 'OVERDUE', due_date: '2027-01-15', value_cents: 5000 } }, now);
assert.equal(s[4].state, 'bad'); assert.equal(s[4].text, 'Vencido');
s = journeySteps(base, { enrollment: enr, payment: { status: 'REFUNDED' } }, now);
assert.equal(s[4].state, 'bad');
// histórico marcado como cadastro concluído (sem Asaas): matriculado, pagamento sem cobrança
s = journeySteps({ ...base, status: 'Tecnofit' }, null, now);
assert.equal(s[3].text, 'Matriculado'); assert.equal(s[4].state, 'idle');

// nenhuma palavra proibida nos textos da linha do tempo, e sem Tecnofit na tela de 2027
const src = fs.readFileSync('js/booking-journey.js', 'utf8');
assert.ok(!/fam[ií]lia/i.test(src), 'sem a palavra família');
assert.ok(!/tecnofit/i.test(src.replace(/\/\*[\s\S]*?\*\//, '').replace(/\/\/.*$/gm, '').replace(/'(Tecnofit|TECNOFIT)'/g, '')), 'sem Tecnofit na linha do tempo');
const ops = fs.readFileSync('js/pages-ops.js', 'utf8'), main = fs.readFileSync('js/main.js', 'utf8'), live = fs.readFileSync('js/live-data.js', 'utf8');
for (const t of ['journeyOn() ? `<h3 class="mt">Linha do tempo</h3>', 'journeyMount(id)', 'bookingQuick()', "'Reprovado': 'REJECTED'"]) assert.ok(ops.includes(t), 'falta: ' + t);
assert.ok(main.includes("case 'jt-node'")); assert.ok(live.includes('REJECTED') && live.includes('journeyLoad('));
const mig = fs.readFileSync('supabase/migrations/115_jornada_do_agendamento.sql', 'utf8');
assert.ok(mig.includes('enroll_progress_save') && mig.includes('manager_booking_journey') && !/cpf|email/i.test(mig.replace(/Não devolve CPF nem e-mail\./, '')), 'migração não devolve dado pessoal');
console.log('Linha do tempo do agendamento: estados, abandono, Asaas, migração e fiação.');
