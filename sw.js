// Prótons OS — service worker
// Objetivo: o app abrir e funcionar mesmo sem internet.
// - Página (index.html): tenta a rede (com limite de tempo) e, se falhar, usa a cópia guardada.
// - Bibliotecas (Firebase, Chart.js, Leaflet, fontes, ícones): usa a cópia guardada e atualiza em segundo plano.
// - Dados do Firebase, mapas e IA: não passam pelo cache (o próprio Firebase cuida do modo offline).

const CACHE_NAME = 'protons-os-v3';
const BASE = self.location.pathname.replace(/sw\.js$/, '');   // "/protons-app/"
const INDEX = BASE + 'index.html';
const FB = 'https://www.gstatic.com/firebasejs/12.19.0/';

const PRECACHE = [
  BASE,
  INDEX,
  BASE + 'manifest.json',
  BASE + 'icon-192.png',
  BASE + 'icon-512.png',
  FB + 'firebase-app.js',
  FB + 'firebase-firestore.js',
  FB + 'firebase-auth.js',
  'https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  'https://fonts.googleapis.com/css2?family=Syne:wght@400;600;700;800&family=JetBrains+Mono:wght@400;700&display=swap'
];

// Endereços externos que podem ser guardados (bibliotecas e fontes)
function ehBibliotecaExterna(url) {
  return url.startsWith(FB) ||
         url.startsWith('https://cdnjs.cloudflare.com/') ||
         url.startsWith('https://unpkg.com/') ||
         url.startsWith('https://fonts.googleapis.com/') ||
         url.startsWith('https://fonts.gstatic.com/');
}

// Uma resposta que veio de redirecionamento não pode ser usada para abrir a página
async function limparRedirecionamento(resp) {
  if (!resp || !resp.redirected) return resp;
  const corpo = await resp.blob();
  return new Response(corpo, { status: resp.status, statusText: resp.statusText, headers: resp.headers });
}

self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Um por um: se algum falhar, os outros continuam sendo guardados
    await Promise.all(PRECACHE.map(async url => {
      try {
        // Bibliotecas externas em modo CORS: o Firebase é carregado como módulo e exige isso
        const req = new Request(new URL(url, self.location.href).href, { mode: 'cors' });
        const resp = await fetch(req, { cache: 'reload' });
        if (resp && resp.ok) {
          await cache.put(req, await limparRedirecionamento(resp));
        }
      } catch (e) { /* sem internet na instalação: tenta de novo no próximo acesso */ }
    }));
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

// Página: rede primeiro (até 5 s), depois a cópia guardada
async function abrirPagina(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const resp = await Promise.race([
      fetch(request),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000))
    ]);
    if (resp && resp.ok) {
      const limpa = await limparRedirecionamento(resp);
      cache.put(INDEX, limpa.clone()).catch(() => {});
      return limpa;
    }
    if (resp) return resp;
  } catch (e) { /* sem rede ou rede lenta: usa a cópia */ }
  const guardada =
    (await cache.match(INDEX, { ignoreSearch: true })) ||
    (await cache.match(BASE, { ignoreSearch: true })) ||
    (await cache.match(request, { ignoreSearch: true }));
  if (guardada) return guardada;
  return new Response(
    '<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<body style="font-family:sans-serif;text-align:center;padding:40px 20px;color:#1A2C7A">' +
    '<h2>Prótons OS</h2><p>Sem internet e o app ainda não foi guardado neste aparelho.</p>' +
    '<p>Abra o app uma vez com internet para poder usá-lo offline.</p>' +
    '<button onclick="location.reload()" style="padding:10px 18px;border-radius:8px;border:0;background:#1A2C7A;color:#fff;font-size:15px">Tentar de novo</button></body>',
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
  );
}

// Arquivos estáticos e bibliotecas: cópia guardada na hora, atualiza em segundo plano
async function arquivoEstatico(event) {
  const request = event.request;
  const cache = await caches.open(CACHE_NAME);
  const guardada = await cache.match(request, { ignoreSearch: request.url.startsWith(self.location.origin) });
  const buscar = fetch(request).then(async resp => {
    if (resp && (resp.ok || resp.type === 'opaque')) {
      await cache.put(request, await limparRedirecionamento(resp.clone()));
    }
    return resp;
  }).catch(() => null);
  if (guardada) {
    event.waitUntil(buscar);
    return guardada;
  }
  const nova = await buscar;
  return nova || Response.error();
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;           // gravações do Firebase etc.: direto para a rede
  const url = req.url;

  if (req.mode === 'navigate') {
    if (url.startsWith(self.location.origin + BASE) || url === self.location.origin + BASE.slice(0, -1)) {
      event.respondWith(abrirPagina(req));
    }
    return;
  }

  const mesmoSite = url.startsWith(self.location.origin + BASE);
  if (url.includes('generate_204')) return;   // teste de conexão: nunca do cache
  if (mesmoSite || ehBibliotecaExterna(url)) {
    event.respondWith(arquivoEstatico(event));
  }
  // Todo o resto (Firestore, login, mapas, IA) segue direto, sem passar pelo cache
});
