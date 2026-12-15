/* Aviso de versão nova (Huddle e App Atleta Apollo).
 * Sempre que algo é publicado, js/version.js muda. Este arquivo compara a versão da tela aberta com a do servidor:
 *  - ao voltar para o app e a cada 15 minutos;
 *  - se mudou e a pessoa acabou de chegar (até 8 s) e não digitou nada, atualiza sozinho, antes de ela mexer;
 *  - senão mostra a faixa "Nova versão disponível" e atualiza sozinho na próxima vez em que ela voltar ao app;
 *  - com algo digitado e não salvo, nunca recarrega sozinho: só a faixa.
 * Cada versão nova é tentada sozinha uma única vez por aba (evita laço se o navegador ainda servir o arquivo antigo). */
'use strict';
(function (root) {
  const FRESH_MS = 8000;
  const EVERY_MS = 15 * 60 * 1000;

  const parseVersion = text => { const m = /APOLLO_VERSION\s*=\s*['"]([^'"]+)['"]/.exec(String(text || '')); return m ? m[1] : null; };
  // 'now' = recarregar já · 'banner' = só avisar · 'none' = nada a fazer
  const decide = ({ current, latest, sinceVisibleMs, dirty, alreadyTried }) => {
    if (!current || !latest || current === latest) return 'none';
    if (dirty || alreadyTried) return 'banner';
    return sinceVisibleMs <= FRESH_MS ? 'now' : 'banner';
  };

  if (typeof document === 'undefined') { root.ApolloUpdate = { parseVersion, decide, FRESH_MS }; return; }

  const script = document.currentScript;
  const versionUrl = script && script.src ? script.src.replace(/update-check\.js[^/]*$/, 'version.js') : 'js/version.js';
  let visibleSince = Date.now(), dirty = false, latest = null, banner = null;
  const key = v => 'apollo.update.tentou.' + v;
  const tried = v => { try { return sessionStorage.getItem(key(v)) === '1'; } catch (_) { return false; } };

  ['input', 'change'].forEach(ev => document.addEventListener(ev, e => {
    if (e.target && e.target.matches && e.target.matches('input:not([type=search]):not([type=checkbox]):not([type=radio]), textarea')) dirty = true;
  }, true));

  function reload(v) {
    try { sessionStorage.setItem(key(v), '1'); } catch (_) {}
    location.reload();
  }

  function showBanner() {
    if (banner || !document.body) return;
    banner = document.createElement('div');
    banner.setAttribute('role', 'status');
    banner.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));z-index:2147483000;max-width:460px;margin:0 auto;display:flex;align-items:center;gap:12px;padding:12px 14px;border-radius:14px;background:#0F1332;color:#fff;border:1px solid rgba(255,255,255,.18);box-shadow:0 10px 30px rgba(0,0,0,.35);font:600 14px/1.3 system-ui,-apple-system,Segoe UI,sans-serif';
    banner.innerHTML = '<span style="flex:1">Nova versão disponível.</span><button type="button" style="border:0;border-radius:10px;padding:9px 14px;background:#EE4036;color:#fff;font:700 13px system-ui,sans-serif;cursor:pointer">Atualizar</button>';
    banner.querySelector('button').addEventListener('click', () => reload(latest));
    document.body.appendChild(banner);
  }

  async function check() {
    if (document.hidden) return;
    try {
      const res = await fetch(versionUrl + (versionUrl.includes('?') ? '&' : '?') + '_=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) return;
      latest = parseVersion(await res.text());
      const current = typeof APOLLO_VERSION === 'string' ? APOLLO_VERSION : null;
      const action = decide({ current, latest, sinceVisibleMs: Date.now() - visibleSince, dirty, alreadyTried: tried(latest) });
      if (action === 'now') reload(latest);
      else if (action === 'banner') showBanner();
    } catch (_) { /* sem rede: tenta de novo na próxima vez */ }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    // Voltou ao app com a faixa já à mostra e nada digitado: atualiza antes de a pessoa mexer
    if (banner && !dirty && latest && !tried(latest)) { reload(latest); return; }
    visibleSince = Date.now();
    check();
  });
  setInterval(check, EVERY_MS);
  if (document.readyState === 'complete') setTimeout(check, 3000); else window.addEventListener('load', () => setTimeout(check, 3000));
  root.ApolloUpdate = { parseVersion, decide, FRESH_MS };
})(typeof window !== 'undefined' ? window : globalThis);
