// Guarda o app no celular para abrir sem internet. Mudou algum arquivo? Suba o número da versão.
const VERSAO = 'postes-v11'
const ARQUIVOS = ['./', 'index.html', 'estilo.css', 'app.js', 'core.js', 'modelo.js', 'mapa.js', 'rede3d.js', 'projeto.js', 'maplibre-gl.js', 'maplibre-gl.css', 'logo.svg', 'manifest.webmanifest', 'icone-192.png', 'icone-512.png']
self.addEventListener('install', (e) => e.waitUntil(caches.open(VERSAO).then((c) => c.addAll(ARQUIVOS.map((a) => new Request(a, { cache: 'reload' })))).then(() => self.skipWaiting())))
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n.startsWith('postes-') && n !== VERSAO).map((n) => caches.delete(n)))).then(() => self.clients.claim())))
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((r) => r || fetch(e.request)))
})
