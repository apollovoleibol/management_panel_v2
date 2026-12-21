// Agenda do sistema (138): regras que transformam os fatos do banco em itens por sistema. Dados fictícios.
// Uso: node agenda-rules.test.cjs
const assert = require('assert/strict');
const R = require('./js/agenda-rules.js');
const day = (d, o = {}) => ({ day: d, trainings: null, competitions: 0, due: null, due_soon: { total: 0, app: 0 }, late: { total: 0, app: 0 }, paid: 0, subs_created: 0,
  reenroll_billed: { ok: 0, other: 0 }, tryouts: { total: 0, list: [] }, tryouts_new: 0, staff_push: {}, portal_push: {}, whatsapp: {}, announcements: 0, ...o });
const cron = [['portal-billing', '0 12 * * *'], ['portal-eve', '0 21 * * *'], ['billing-reenroll', '*/5 * * * *'], ['call-reminder', '*/10 * * * *'], ['whatsapp-send', '*/10 * * * *']]
  .map(([name, schedule]) => ({ name, schedule, active: true, last_status: 'succeeded', failures_24h: 0 }));
const base = (days, extra = {}) => ({ today: '2027-01-15', now: '10:00', from: days[0].day, to: days[days.length - 1].day, days, cron, http: { total: 10, failed: 0 },
  settings: { auto_reenroll_billing: true, whatsapp_mode: 'off', season: { year: 2027, trainings_from: '2027-01-16' } }, portal: { athletes: 100, with_app: 4 },
  reenroll: { active: 100, done: 60, pending: 40, done_unbilled: 0 }, ...extra });
const ids = evs => evs.map(e => e.id);

assert.equal(R.cronTime('0 12 * * *'), '09:00'); assert.equal(R.cronTime('30 2 * * *'), '23:30'); assert.equal(R.cronTime('*/5 * * * *'), null);

// 15/01, véspera da volta: aviso de cobrança às 9h (já passou), véspera às 18h (vai), lembrete manual do agendamento de amanhã
let D = base([day('2027-01-15', { due_soon: { total: 28, app: 3 } }),
  day('2027-01-16', { trainings: { teams: 5, sessions: 5, last_end: '20:30:00', athletes: 80, athletes_app: 4, list: [] }, tryouts: { total: 2, list: [{ time: '09:00', name: 'Pessoa A', team: 'Equipe X' }] } })]);
let ev = R.buildDay(D, '2027-01-15'), by = Object.fromEntries(ev.map(e => [e.id, e]));
assert.equal(by.bill.t, '09:00'); assert.equal(by.bill.st, 'done', '9h já passou às 10h');
assert.deepEqual(by.bill.to, ['bill-app', 'bill-arko', 'bill-mail'], 'sem o app: liga ao Arko e ao e-mail');
assert.equal(by['bill-arko'].st, 'off'); assert.match(by['bill-arko'].action.text, /25 pagadores não recebem/);
assert.equal(by.eve.st, 'next'); assert.match(by.eve.who, /5 equipes treinam amanhã/); assert.match(by['eve-app'].who, /4 de 80/);
assert.equal(by.remind.st, 'action'); assert.match(by.remind.action.text, /Nenhum sistema envia/); assert.equal(by['remind-arko'].st, 'off'); assert.equal(by['remind-arko'].who, 'Não existe ainda');
assert.equal(by.call.st, 'idle', 'ainda em recesso: sem treinos'); assert.match(by.call.who, /Recesso até 15\/01/);
assert.ok(!by.reen, 'depois de 10/01 o lembrete do prazo some');
assert.ok(by['arko-off'], 'hoje: Arko desligado aparece como pendência');

// Arko ligado: cobrança pelo WhatsApp vai acontecer, sem pendência
D.settings.whatsapp_mode = 'live';
by = Object.fromEntries(R.buildDay(D, '2027-01-15').map(e => [e.id, e]));
assert.equal(by['bill-arko'].st, 'next'); assert.equal(by['bill-arko'].action, null); assert.ok(!by['arko-off']);

// 16/01: lembrete de chamada depois do último treino; agendamentos do dia
by = Object.fromEntries(R.buildDay(D, '2027-01-16').map(e => [e.id, e]));
assert.equal(by.call.t, '20:30'); assert.equal(by.call.st, 'next'); assert.equal(by['book-day'].who, '2 pessoas');
assert.ok(!by.reen, 'prazo da rematrícula só aparece no dia de hoje');

// Passado: o que de fato saiu (criado x no celular); robô com falha e chamadas sem resposta
D = base([day('2027-01-14', { portal_push: { payment_due: { created: 3, pushed: 2 } }, due_soon: { total: 10, app: 3 }, staff_push: { call_reminder: { created: 4, pushed: 4 } } }),
  day('2027-01-15')], { http: { total: 100, failed: 7 } });
D.cron = cron.map(j => j.name === 'portal-eve' ? { ...j, failures_24h: 2 } : j);
by = Object.fromEntries(R.buildDay(D, '2027-01-14').map(e => [e.id, e]));
assert.match(by['bill-app'].who, /3 avisos criados · 2 no celular/); assert.equal(by['bill-app'].st, 'done');
assert.ok(!by['http-bad'], 'falhas dos robôs só no dia de hoje');
by = Object.fromEntries(R.buildDay(D, '2027-01-15').map(e => [e.id, e]));
assert.equal(by['http-bad'].st, 'bad'); assert.match(by['http-bad'].who, /7 de 100/); assert.match(by['cron-bad'].who, /portal-eve/);

// Robô desligado no agendador: o item vira "desligado"; interruptor da mensalidade desligado vira pendência
D = base([day('2027-01-15', { due_soon: { total: 5, app: 5 } }), day('2027-01-16')]);
D.cron = cron.map(j => j.name === 'portal-billing' ? { ...j, active: false } : j);
D.settings.auto_reenroll_billing = false;
by = Object.fromEntries(R.buildDay(D, '2027-01-15').map(e => [e.id, e]));
assert.equal(by.bill.st, 'off'); assert.equal(by['gen-off'].st, 'off'); assert.ok(!by['bill-arko'], 'todos têm o app: sem item no Arko');
assert.ok(!('billing-reenroll' in R.pulses(D)) && !R.pulses(D).robo.includes('valores'), 'ritmo só dos robôs que existem');

// Folha: "Revise suas horas" só de janeiro/2027 em diante, 3 dias antes do fim do mês
assert.ok(!ids(R.buildDay(base([day('2026-12-28')], { today: '2026-12-21' }), '2026-12-28')).includes('payroll'), 'dezembro/2026 já foi pago');
assert.ok(ids(R.buildDay(base([day('2027-01-28')], { today: '2027-01-20' }), '2027-01-28')).includes('payroll'));
assert.ok(ids(R.buildDay(base([day('2027-02-25')], { today: '2027-02-01' }), '2027-02-25')).includes('payroll'), 'fevereiro tem 28 dias');

// Dia seguinte ao prazo da rematrícula e marcos do mês
by = Object.fromEntries(R.buildDay(base([day('2027-01-11')], { today: '2027-01-05' }), '2027-01-11').map(e => [e.id, e]));
assert.equal(by['reen-after'].st, 'action');
by = Object.fromEntries(R.buildDay(base([day('2027-01-05')], { today: '2027-01-05' }), '2027-01-05').map(e => [e.id, e]));
assert.equal(by.reen.st, 'action'); assert.equal(by.reen.title, 'Rematrícula: faltam 5 dias'); assert.match(by.reen.who, /40 de 100/);
const ms = R.milestones(base([day('2027-01-10'), day('2027-01-16'), day('2027-01-18', { due: { total: 28, paid: 0, open: 28, app: 0, auto: 0, cents: 100, list: [] } })], { from: '2027-01-01', to: '2027-01-31' }));
assert.deepEqual(ms.map(m => m[0]), ['2027-01-10', '2027-01-11', '2027-01-16', '2027-01-18']);
// Isentos (088) não são "lançar à mão": item próprio, sem pendência
by = Object.fromEntries(R.buildDay(base([day('2027-01-15')], { reenroll: { active: 100, done: 60, pending: 40, done_unbilled: 0, done_exempt: 3, done_manual: 0 } }), '2027-01-15').map(e => [e.id, e]));
assert.ok(!by['gen-manual']); assert.equal(by['gen-exempt'].who, '3 atletas isentos'); assert.equal(by['gen-exempt'].action, undefined);
by = Object.fromEntries(R.buildDay(base([day('2027-01-15')], { reenroll: { active: 100, done: 60, pending: 40, done_unbilled: 0, done_exempt: 0, done_manual: 1 } }), '2027-01-15').map(e => [e.id, e]));
assert.equal(by['gen-manual'].who, '1 rematrícula'); assert.ok(!by['gen-exempt']);
console.log('agenda-rules: ok');
