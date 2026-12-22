const V = 'quites-__VERSAO__', FILES = __ARQUIVOS__;
self.addEventListener('install', (e) => e.waitUntil(caches.open(V).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('quites-') && k !== V && k !== 'quites-ocr' && k !== 'quites-recebido').map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  // Comprovante vindo do "compartilhar" do Android: fica no aparelho e a tela pergunta a qual dívida pertence.
  if (e.request.method === 'POST' && u.origin === location.origin && u.pathname === '/compartilhar') return e.respondWith((async () => {
    try { const f = (await e.request.formData()).get('file'); if (f && f.size) await (await caches.open('quites-recebido')).put('/recebido', new Response(f, { headers: { 'content-type': f.type, 'x-nome': encodeURIComponent(f.name || 'comprovante') } })); } catch {}
    return Response.redirect('/comprovante', 303);
  })());
  // Dados e anexos nunca passam pelo cache daqui: quem guarda dados é o app, separados por pessoa.
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  if (e.request.mode === 'navigate') return e.respondWith(caches.match('/index.html').then((r) => r || fetch(e.request)));
  const name = u.pathname.startsWith('/ocr/') ? 'quites-ocr' : V;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request).then((r) => { if (r.ok && name === 'quites-ocr') { const c = r.clone(); caches.open(name).then((k) => k.put(e.request, c)); } return r; })));
});
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data.json(); } catch {}
  e.waitUntil(self.registration.showNotification(d.title || 'Quites', { body: d.body || '', tag: d.tag, icon: '/icone-192.png', badge: '/icone-192.png', data: { link: d.link || '/' }, lang: 'pt-BR' }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close(); const link = e.notification.data.link;
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((cs) => { const c = cs[0]; if (!c) return self.clients.openWindow(link); c.postMessage({ link }); return c.focus(); }));
});
