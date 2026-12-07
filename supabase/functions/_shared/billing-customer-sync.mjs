// Pagador alterado em "Meus dados" (migração 078): billing_customers recebe o nome, o e-mail e o WhatsApp novos e
// fica com sync_pending. Aqui o cadastro no Asaas acompanha (PUT /customers/{id}); cobranças já criadas não mudam,
// as próximas saem com os dados novos. Falha fica registrada na linha (sync_error) e tenta de novo na próxima rodada.
// Banco e Asaas entram por `store` e `provider` (billing-reenroll liga os reais; os testes, os falsos).
const digits = v => String(v || '').replace(/\D/g, '');

// Campo vazio fica de fora: no Asaas, campo omitido mantém o valor atual
export function customerPayload(c) {
  const out = { name: String(c.name || '').trim(), email: String(c.email || '').trim(), mobilePhone: digits(c.phone) };
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v));
}

export async function syncCustomers({ store, provider, limit = 5 }) {
  const rows = await store.pending(limit);
  const out = [];
  for (const c of rows) {
    try {
      await provider.put(`/customers/${encodeURIComponent(c.asaas_id)}`, customerPayload(c));
      await store.done(c.id);
      out.push({ id: c.id, ok: true });
    } catch (e) {
      await store.failed(c.id, String(e?.message || e).slice(0, 300));
      out.push({ id: c.id, ok: false });
    }
  }
  return out;
}
