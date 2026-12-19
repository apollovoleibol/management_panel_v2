/* Prévia local da peneira (preview-peneira.html): substitui o Supabase por dados fictícios. Nada sai do navegador (CSP connect-src 'none').
   O Pix "é pago" sozinho na terceira conferência, para ver a confirmação. A grade imita a de 2027 com nomes de equipe genéricos. */
'use strict';
(() => {
  const s = (day, start, end) => ({ day, start, end });
  const GRADE = [
    { name: 'Equipe Feminina A', gender: 'F', age_min: 18, age_max: null, location: 'Núcleo Apollo', grp: 'adulto', schedule: [s(6, '10:30', '12:30')] },
    { name: 'Equipe Feminina B', gender: 'F', age_min: 18, age_max: null, location: 'Núcleo PUC', grp: 'adulto', schedule: [s(3, '20:00', '22:00')] },
    { name: 'Equipe Masculina A', gender: 'M', age_min: 18, age_max: null, location: 'Núcleo PUC', grp: 'adulto', schedule: [s(6, '12:15', '14:15')] },
    { name: 'Equipe Masculina B', gender: 'M', age_min: 18, age_max: null, location: 'Núcleo PUC', grp: 'adulto', schedule: [s(5, '20:00', '22:00')] },
    { name: 'Base Feminina', gender: 'F', age_min: 13, age_max: 17, location: 'Núcleo Apollo', grp: 'base', schedule: [s(2, '15:00', '16:30'), s(4, '15:00', '16:30'), s(5, '15:00', '16:30')] },
    { name: 'Base Masculina', gender: 'M', age_min: 13, age_max: 18, location: 'Núcleo Apollo', grp: 'base', schedule: [s(2, '16:30', '18:00'), s(4, '16:30', '18:00')] },
    { name: 'Pré-equipe mista', gender: 'Misto', age_min: 13, age_max: 16, location: 'Núcleo Funcel', grp: 'base', schedule: [s(2, '17:00', '18:00'), s(4, '17:00', '18:00')] },
  ];
  const DAYS = [
    { grp: 'adulto', label: 'Adulto', event_date: '2027-01-16', deadline: '2027-01-15', time: null, location: null, open: true, closed_reason: null, slots_left: null },
    { grp: 'base', label: 'Categorias de base', event_date: '2027-01-18', deadline: '2027-01-17', time: '9h às 12h', location: 'Ginásio Apollo · Rua Canal Belém, 8027', open: true, closed_reason: null, slots_left: 40 },
  ];
  const G = { F: 'Feminino', M: 'Masculino' }, L = { bronze: 'Bronze', prata: 'Prata', ouro: 'Ouro' };
  let row = null, checks = 0;
  const day = grp => { const d = DAYS.find(x => x.grp === grp); return { label: d.label, event_date: d.event_date, time: d.time, location: d.location }; };
  const view = extra => ({ id: 'demo', code: 'PEN-0042', status: row.status, athlete_name: row.athlete, category: row.category, grp: row.grp, email: row.email,
    email_sent: row.status === 'paga', fee_cents: 1200, day: day(row.grp), state: row.status === 'paga' ? 'paid' : 'none', ...extra });
  const pix = { payload: '00020101021226820014br.gov.bcb.pix2560pix.asaas.com/qr/cobv/DEMONSTRACAO-PENEIRA520400005303986540512.005802BR5914APOLLO VOLEI6009CURITIBA6304DEMO', encodedImage: null };
  const ok = data => Promise.resolve({ data, error: null });
  const fail = msg => Promise.resolve({ data: null, error: { context: new Response(JSON.stringify({ error: msg })) } });
  window.supabase = { createClient: () => ({ functions: { invoke(name, { body }) {
    if (body.action === 'info') return ok({ fee_cents: 1200, season: 2027, positions: ['Levantador', 'Oposto', 'Central', 'Ponteiro', 'Líbero'], base_min_age: 13, days: DAYS, grade: GRADE });
    if (body.action === 'create') {
      const age = 2027 - Number(body.birthDate.slice(0, 4)), adult = age >= 18;
      if (!G[body.gender]) return fail('Diga se o atleta joga no feminino ou no masculino.');
      if (adult && !L[body.level]) return fail('Escolha o nível: Bronze, Prata ou Ouro.');
      row = { athlete: body.athleteName.trim().replace(/\s+/g, ' ').toLowerCase().replace(/(^|\s)(\S)/g, (m, a, b) => a + b.toUpperCase()).replace(/ (Da|De|Do|Das|Dos|E) /g, m => m.toLowerCase()),
        email: body.email.toLowerCase(), grp: adult ? 'adulto' : 'base', category: adult ? `Adulto ${G[body.gender]} ${L[body.level]}` : `Sub-${age + 1} ${G[body.gender]}`, status: 'pendente' };
      checks = 0;
      return ok({ ...view({ state: 'pending', paymentId: 'pay_demo', pix }), token: 'demo' });
    }
    if (body.action === 'state') {
      if (!row) return fail('Inscrição não encontrada.');
      if (++checks >= 3) row.status = 'paga';
      return ok(row.status === 'paga' ? view() : view({ state: 'pending', paymentId: 'pay_demo', pix }));
    }
    return Promise.resolve({ data: null, error: { context: new Response('{}') } });
  } } }) };
  // A prévia começa sem inscrição em aberto (o rascunho fica, para testar a volta de onde parou)
  try { localStorage.removeItem('apollo-peneira-2027'); } catch (e) { /* modo privado */ }
})();
