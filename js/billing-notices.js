/* Avisos internos de mensalidade para técnicos e administração (dados). A tela é a Central de avisos (inbox.js / inbox-ui.js).
 * Os avisos nunca disparam mensagem externa. */
'use strict';
const BILLING_NOTICES = { rows: [], loading: false, pending: null, error: '', user: null };

function billingNoticesEligible() {
  return !!APOLLO_AUTH.user && ['coach', 'admin'].includes(APOLLO_AUTH.access?.role);
}
async function billingNoticesLoad() {
  if (!billingNoticesEligible()) { BILLING_NOTICES.rows = []; BILLING_NOTICES.user = null; billingNoticesChanged(); return; }
  if (BILLING_NOTICES.loading) {
    await BILLING_NOTICES.pending;
    if (billingNoticesEligible() && BILLING_NOTICES.user !== APOLLO_AUTH.user.id) return billingNoticesLoad();
    return;
  }
  const user = APOLLO_AUTH.user.id;
  if (BILLING_NOTICES.user !== user) { BILLING_NOTICES.rows = []; BILLING_NOTICES.user = user; }
  BILLING_NOTICES.loading = true; BILLING_NOTICES.error = '';
  BILLING_NOTICES.pending = (async () => { try {
    const { data, error } = await financeDbClient().rpc('billing_staff_notices');
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('O servidor não retornou os avisos.');
    if (APOLLO_AUTH.user?.id === user) BILLING_NOTICES.rows = data;
  } catch (e) { if (APOLLO_AUTH.user?.id === user) BILLING_NOTICES.error = e.message || 'Não foi possível carregar os avisos.'; }
  finally { BILLING_NOTICES.loading = false; billingNoticesChanged(); }
  })();
  return BILLING_NOTICES.pending;
}
// Avisa a central de avisos que os dados mudaram (o sino e a lista se redesenham)
function billingNoticesChanged() { if (typeof inboxSchedule === 'function') inboxSchedule(); }
