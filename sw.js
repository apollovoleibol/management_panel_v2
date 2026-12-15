/* Service worker da Área do atleta (PWA).
 *
 * Regras que não podem ser quebradas:
 *  - Só intercepta requisições do mesmo domínio. Supabase, Asaas, Google e CDNs passam direto:
 *    nunca guardamos token, resposta de API, cobrança nem dado pessoal em cache.
 *  - Páginas (navegação): rede primeiro; sem rede, a última cópia da casca ou a tela "sem conexão".
 *  - CSS/JS/imagens: usa o cache e atualiza em segundo plano. Os arquivos levam ?v= na URL,
 *    então uma versão nova nunca fica presa atrás de uma antiga.
 */
'use strict';
importScripts('js/version.js');
const VERSION = typeof APOLLO_VERSION === 'string' ? APOLLO_VERSION : 'dev';
const SHELL = `apollo-atleta-shell-${VERSION}`;
const STATIC = `apollo-atleta-static-${VERSION}`;
const OFFLINE_URL = 'offline.html';
const PRECACHE = [OFFLINE_URL, 'assets/apollo-logo.svg', 'assets/apollo-huddle.svg', 'assets/icon-192.png'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL).then(cache => cache.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL, STATIC]);
    for (const key of await caches.keys()) if (key.startsWith('apollo-atleta-') && !keep.has(key)) await caches.delete(key);
    await self.clients.claim();
  })());
});

const STATIC_EXT = /\.(?:css|js|svg|png|jpg|jpeg|webp|woff2?)$/i;
// Páginas guardadas sem a query: o retorno do login traz ?code=... que não pode virar chave de cache.
const pageKey = url => { const u = new URL(url); u.search = ''; u.hash = ''; return u.toString(); };

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/sw.js') || url.pathname.endsWith('/version.js')) return; // a checagem de versão nunca pode ver cópia velha

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(request);
        if (fresh.ok && /\/$|index\.html$|login\.html$/.test(url.pathname)) {
          (await caches.open(SHELL)).put(pageKey(request.url), fresh.clone());
        }
        return fresh;
      } catch (_) {
        return (await caches.match(pageKey(request.url))) || (await caches.match(OFFLINE_URL))
          || new Response('Sem conexão', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
    })());
    return;
  }

  if (STATIC_EXT.test(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(STATIC);
      const cached = await cache.match(request);
      const refresh = fetch(request).then(res => { if (res.ok) cache.put(request, res.clone()); return res; }).catch(() => null);
      return cached || (await refresh) || Response.error();
    })());
  }
});

/* Avisos (mensalidade perto do vencimento, atraso, treino cancelado).
 * O envio ainda depende da Edge Function de push (docs/PWA_E_NOTIFICACOES.md);
 * estes tratadores já deixam o aplicativo pronto para receber. */
self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (_) { data = { body: event.data && event.data.text() }; }
  const title = data.title || 'Apollo';
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || '',
    icon: 'assets/icon-192.png',
    badge: 'assets/favicon-32.png',
    tag: data.tag || 'apollo',
    data: { url: data.url || './?origem=push' }
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || './', self.registration.scope).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (client.url.startsWith(self.registration.scope) && 'focus' in client) { await client.focus(); if ('navigate' in client) await client.navigate(target); return; }
    }
    await self.clients.openWindow(target);
  })());
});
