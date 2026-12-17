/* Prévia local da peneira (preview-peneira.html): substitui o Supabase por dados fictícios. Nada sai do navegador (CSP connect-src 'none').
   O Pix "é pago" sozinho na terceira conferência, para ver a confirmação. */
'use strict';
(() => {
  const TEAMS = [
    { id: 't1', name: 'Equipe Johnson', category: 'Adulto', gender: 'F', age_min: 18, age_max: null, location: 'Ginásio Apollo', grp: 'adulto' },
    { id: 't2', name: 'Equipe Borman', category: 'Adulto', gender: 'M', age_min: 18, age_max: null, location: 'Ginásio Apollo', grp: 'adulto' },
    { id: 't3', name: 'Equipe Masculino (Sub-17/18)', category: 'Sub-18', gender: 'M', age_min: 13, age_max: 18, location: 'Ginásio Apollo', grp: 'base' },
    { id: 't4', name: 'Sub-15/16 Masculino', category: 'Sub-16', gender: 'M', age_min: 13, age_max: 16, location: 'Núcleo Funcel', grp: 'base' },
    { id: 't5', name: 'Pré-equipe B', category: 'Sub-16', gender: 'Misto', age_min: 13, age_max: 16, location: 'Núcleo Funcel', grp: 'base' },
  ];
  const DAYS = [
    { grp: 'adulto', label: 'Adulto', event_date: '2027-01-16', deadline: '2027-01-15', time: null, location: null, open: true, closed_reason: null, slots_left: null },
    { grp: 'base', label: 'Categorias de base', event_date: '2027-01-18', deadline: '2027-01-17', time: '9h às 12h', location: 'Ginásio Apollo · Rua Canal Belém, 8027', open: true, closed_reason: null, slots_left: 40 },
  ];
  let row = null, checks = 0;
  const day = grp => { const d = DAYS.find(x => x.grp === grp); return { label: d.label, event_date: d.event_date, time: d.time, location: d.location }; };
  const view = extra => ({ id: 'demo', code: 'PEN-0042', status: row.status, athlete_name: row.athlete, team_name: row.team.name, grp: row.team.grp, email: row.email,
    email_sent: row.status === 'paga', fee_cents: 1200, day: day(row.team.grp), state: row.status === 'paga' ? 'paid' : 'none', ...extra });
  const pix = { payload: '00020101021226820014br.gov.bcb.pix2560pix.asaas.com/qr/cobv/DEMONSTRACAO-PENEIRA520400005303986540512.005802BR5914APOLLO VOLEI6009CURITIBA6304DEMO', encodedImage: null };
  const ok = data => Promise.resolve({ data, error: null });
  window.supabase = { createClient: () => ({ functions: { invoke(name, { body }) {
    if (body.action === 'info') return ok({ fee_cents: 1200, season: 2027, positions: ['Levantador', 'Oposto', 'Central', 'Ponteiro', 'Líbero'], days: DAYS, teams: TEAMS });
    if (body.action === 'create') {
      const team = TEAMS.find(t => t.id === body.teamId);
      row = { athlete: body.athleteName.trim().replace(/\s+/g, ' ').toLowerCase().replace(/(^|\s)(\S)/g, (m, a, b) => a + b.toUpperCase()).replace(/ (Da|De|Do|Das|Dos|E) /g, m => m.toLowerCase()), email: body.email.toLowerCase(), team, status: 'pendente' }; checks = 0;
      return ok({ ...view({ state: 'pending', paymentId: 'pay_demo', pix }), token: 'demo' });
    }
    if (body.action === 'state') {
      if (!row) return Promise.resolve({ data: null, error: { context: new Response(JSON.stringify({ error: 'Inscrição não encontrada.' })) } });
      if (++checks >= 3) row.status = 'paga';
      return ok(row.status === 'paga' ? view() : view({ state: 'pending', paymentId: 'pay_demo', pix }));
    }
    return Promise.resolve({ data: null, error: { context: new Response('{}') } });
  } } }) };
  try { sessionStorage.removeItem('apollo-peneira-2027'); } catch (e) { /* modo privado */ }
})();
