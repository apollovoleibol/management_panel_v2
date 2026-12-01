/* PWA da Área do atleta: registra o service worker e convida a instalar o aplicativo.
 * Convite só aparece depois que a pessoa já está dentro (nunca na frente do login),
 * uma vez por aparelho a cada 14 dias se for dispensado, e nunca dentro do app instalado. */
'use strict';
window.ApolloPwa = (() => {
  const DISMISS_KEY = 'apollo.pwa.dispensado';
  const DISMISS_DAYS = 14;
  let deferred = null;

  const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ios = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const dismissed = () => { try { return Date.now() - Number(localStorage.getItem(DISMISS_KEY) || 0) < DISMISS_DAYS * 864e5; } catch (_) { return false; } };
  const remember = () => { try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch (_) {} };

  function register() {
    if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js', { scope: './area-do-atleta.html' }).catch(() => {}));
  }

  window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); deferred = event; });
  window.addEventListener('appinstalled', () => { deferred = null; document.getElementById('pwaInvite')?.remove(); });

  function canInvite() { return !standalone() && !dismissed() && (deferred || ios()); }

  function invite() {
    if (!canInvite() || document.getElementById('pwaInvite')) return;
    const box = document.createElement('aside');
    box.id = 'pwaInvite';
    box.className = 'pwa-invite';
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', 'Instalar o aplicativo Apollo');
    const steps = ios()
      ? '<p>No iPhone: toque em <b>Compartilhar</b> <span aria-hidden="true">⎙</span> e depois em <b>Adicionar à Tela de Início</b>. Ao abrir pelo ícone, entre com o Google mais uma vez.</p>'
      : '<p>Fique com o ícone na tela inicial e receba avisos de mensalidade e de treino.</p>';
    box.innerHTML = `<img src="assets/icon-192.png" alt="" width="44" height="44">
      <div><strong>Instale o app da Apollo</strong>${steps}</div>
      <div class="pwa-invite-actions">${deferred ? '<button type="button" class="btn primary sm" data-pwa="install">Instalar</button>' : ''}<button type="button" class="btn sm" data-pwa="later">Agora não</button></div>`;
    box.addEventListener('click', async event => {
      const action = event.target.closest('[data-pwa]')?.dataset.pwa;
      if (action === 'install' && deferred) { deferred.prompt(); await deferred.userChoice.catch(() => {}); deferred = null; box.remove(); }
      if (action === 'later') { remember(); box.remove(); }
    });
    document.body.appendChild(box);
  }

  register();
  return { invite, standalone };
})();
