/* Segundo fator (aplicativo autenticador) para ações de cobrança da administração.
   O login continua sendo o Google; aqui só se confirma um código de 6 números quando o servidor pede. */
'use strict';

// Decide o próximo passo: nada, confirmar com o fator já cadastrado ou cadastrar um novo.
async function apolloMfaPlan(client) {
  const { data: level, error: levelError } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
  if (levelError) throw levelError;
  if (level?.currentLevel === 'aal2') return { step: 'none' };
  const { data: list, error: listError } = await client.auth.mfa.listFactors();
  if (listError) throw listError;
  const verified = (list?.totp || []).find(factor => factor.status === 'verified');
  if (verified) return { step: 'verify', factorId: verified.id };
  const stale = (list?.all || []).filter(factor => factor.factor_type === 'totp' && factor.status !== 'verified').map(factor => factor.id);
  return { step: 'enroll', stale };
}

async function apolloMfaEnroll(client, stale = []) {
  // Cadastros iniciados e nunca confirmados atrapalham um novo (mesmo nome); removem-se antes.
  for (const factorId of stale) await client.auth.mfa.unenroll({ factorId }).catch(() => {});
  const friendlyName = `Huddle ${new Date().toISOString().slice(0, 10)} ${Math.random().toString(36).slice(2, 6)}`;
  const { data, error } = await client.auth.mfa.enroll({ factorType: 'totp', friendlyName });
  if (error) throw error;
  return { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
}

async function apolloMfaVerify(client, factorId, code) {
  const clean = String(code || '').replace(/\D/g, '');
  if (clean.length !== 6) throw new Error('Digite os 6 números do aplicativo autenticador.');
  const { error } = await client.auth.mfa.challengeAndVerify({ factorId, code: clean });
  if (error) throw new Error('Código incorreto ou expirado. Confira o aplicativo e tente de novo.');
  const { data } = await client.auth.getSession(); // o token renovado já declara o nível aal2
  return data?.session?.access_token || null;
}

let apolloMfaPending = null;
// Abre a janela de confirmação. Resolve true se o segundo fator foi confirmado, false se a pessoa desistiu.
function apolloEnsureMfa() {
  if (apolloMfaPending) return apolloMfaPending;
  apolloMfaPending = (async () => {
    const client = financeDbClient();
    const plan = await apolloMfaPlan(client);
    if (plan.step === 'none') return true;
    const setup = plan.step === 'enroll' ? await apolloMfaEnroll(client, plan.stale) : null;
    const factorId = setup ? setup.factorId : plan.factorId;
    return new Promise(resolve => {
      const dialog = document.createElement('dialog');
      dialog.className = 'mfa-dialog';
      dialog.style.cssText = 'max-width:420px;width:calc(100% - 32px);padding:20px;border-radius:12px;border:1px solid #2a2f3a;background:#14171f;color:#f2f4f8';
      const title = document.createElement('h3');
      title.textContent = setup ? 'Ative a verificação em duas etapas' : 'Confirme sua identidade';
      const text = document.createElement('p');
      text.style.cssText = 'font-size:14px;line-height:1.5;margin:8px 0 12px';
      text.textContent = setup
        ? 'Para criar ou alterar mensalidades, leia o código abaixo no Google Authenticator, Microsoft Authenticator ou 1Password e digite os 6 números que aparecerem.'
        : 'Para gerenciar mensalidades, digite os 6 números do seu aplicativo autenticador.';
      dialog.append(title, text);
      if (setup) {
        const qr = document.createElement('img');
        qr.alt = 'Código para o aplicativo autenticador';
        qr.style.cssText = 'display:block;margin:0 auto 8px;width:180px;height:180px;background:#fff;padding:6px;border-radius:8px';
        qr.src = setup.qr; // imagem SVG entregue pelo Supabase
        const secret = document.createElement('p');
        secret.style.cssText = 'font-size:12px;word-break:break-all;text-align:center;margin:0 0 12px';
        secret.textContent = `Ou digite a chave: ${setup.secret}`;
        dialog.append(qr, secret);
      }
      const input = document.createElement('input');
      input.className = 'input'; input.inputMode = 'numeric'; input.maxLength = 7; input.autocomplete = 'one-time-code';
      input.placeholder = '000000'; input.setAttribute('aria-label', 'Código de 6 números');
      const message = document.createElement('p');
      message.style.cssText = 'color:#ff9b94;font-size:13px;min-height:18px;margin:8px 0 0'; message.setAttribute('role', 'alert');
      const row = document.createElement('div'); row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;margin-top:12px';
      const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'btn ghost'; cancel.textContent = 'Cancelar';
      const confirm = document.createElement('button'); confirm.type = 'button'; confirm.className = 'btn'; confirm.textContent = 'Confirmar';
      row.append(cancel, confirm); dialog.append(input, message, row);
      const finish = ok => { dialog.close(); dialog.remove(); resolve(ok); };
      const submit = async () => {
        message.textContent = ''; confirm.disabled = true;
        try { await apolloMfaVerify(client, factorId, input.value); finish(true); }
        catch (error) { message.textContent = error.message; confirm.disabled = false; input.select(); }
      };
      confirm.addEventListener('click', submit);
      input.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); submit(); } });
      cancel.addEventListener('click', () => finish(false));
      dialog.addEventListener('cancel', event => { event.preventDefault(); finish(false); });
      document.body.append(dialog); dialog.showModal(); input.focus();
    });
  })().finally(() => { apolloMfaPending = null; });
  return apolloMfaPending;
}
