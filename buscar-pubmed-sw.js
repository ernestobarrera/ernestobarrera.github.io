// Service worker de buscar-pubmed.html. Ámbito '/buscar-pubmed.html': no alcanza a MedCheck, al atlas POCUS ni al
// resto del sitio. Sigue el diseño de pocus-sw.js, que explica los fallos que evita cada regla:
//
// 1. PROPIOS (la página, sus hojas y sus scripts): se guardan al instalar, todos o ninguno, comprobando la huella
//    de cada uno. Llevan la huella en el nombre, así que la copia responde primero: su contenido no cambia.
// 2. COMUNES (hojas, cabecera e iconos de todo el sitio): cambian sin pasar por aquí. Red primero; la copia, sin red.
// 3. La página: red primero con plazo. Sin respuesta o con un 5xx, la copia. Un 404 se respeta.
// 4. Nada más. Ni los filtros, que los guarda la página cuando los tiene todos (una copia suelta mezclaría
//    ediciones), ni PubMed: una cifra vieja junto a una búsqueda nueva engañaría.
//
// `CONTRATO:` el bloque <nucleo> lo escribe `node scripts/buscar-pubmed-pwa.mjs --escribir`. No se edita a mano.
// `CONTRATO:` el prefijo 'buscar-pubmed-sw-' es la frontera con las otras apps, que comparten Cache Storage.

// <nucleo>
const VERSION = '5a03e7d2789c';
const PROPIOS = [
  { url: '/buscar-pubmed.html', sha256: '9b130e6dae2c7e58b46b2fa9454698565831224e16f0854f7c40839470bba053' },
  { url: '/assets/buscar-pubmed/tema-buscar-pubmed.2b5d97af28.js', sha256: '2b5d97af28036748919d1af9e3f32387ab84a707d1f2530367319391c8e91dc2' },
  { url: '/assets/buscar-pubmed/buscar-pubmed.eb08f4defb.css', sha256: 'eb08f4defbb381ebcdeab2387d4439d57ff4cea12dc4b33336c22647d85fb988' },
  { url: '/assets/buscar-pubmed/analisis-buscar-pubmed.b66fc4055c.css', sha256: 'b66fc4055c7a431e59fc0b36f66acb5edc9d0bea9f4848de045afbfc6acfaed1' },
  { url: '/assets/buscar-pubmed/enlace-buscar-pubmed.533025efa1.js', sha256: '533025efa1e9df509db3128d80bcdc02b1189d9b1facdfe66f79744dd13f57cb' },
  { url: '/assets/buscar-pubmed/idioma-buscar-pubmed.c6ab74c704.js', sha256: 'c6ab74c70474c5c4abf54db063ffb234ee86f1af462857c5cf6f03c31b5e18a1' },
  { url: '/assets/buscar-pubmed/api-key-manager.512fd6e9b9.js', sha256: '512fd6e9b9e765e15f2d2934d99a6821e71b500275c570a6b2a52b7eff2e3689' },
  { url: '/assets/buscar-pubmed/counters-buscar-pubmed.05efb09040.js', sha256: '05efb09040ce5ed029ad22e1d5463d0d2f53e693ae438a801197b8df014cb94a' },
  { url: '/assets/buscar-pubmed/atlas-buscar-pubmed.3c82a1cdad.js', sha256: '3c82a1cdad2bdc5e5c3a326feecd09b2d5b19aa961052d9cf8457d210ace79a5' },
  { url: '/assets/buscar-pubmed/analisis-buscar-pubmed.265a02672f.js', sha256: '265a02672f894ffd9258355d4c9ecdfff039786196749484b7373fb3c5b6ad12' },
  { url: '/assets/buscar-pubmed/frase-buscar-pubmed.1958b97059.js', sha256: '1958b97059302d99b370b41c9e6ff4bc0ed15d0291b2c99b77170e9d59aabe8f' },
  { url: '/assets/buscar-pubmed/banco-datos-buscar-pubmed.e8e7d71bd5.js', sha256: 'e8e7d71bd5e7657e087dbf178f955262d98f61386233a35c7d8105b71d70acc8' },
  { url: '/assets/buscar-pubmed/banco-buscar-pubmed.0bbdacde99.js', sha256: '0bbdacde99a1f13884a373c7533b4b2c719cdd3026467ff6ed7c5a4d7d9ba0d3' },
  { url: '/assets/buscar-pubmed/historial-buscar-pubmed.3e1651d1c1.js', sha256: '3e1651d1c101b0a5be355f52d0512a029db2a5c0b05aa75e10eb26b8436d64ed' },
  { url: '/assets/buscar-pubmed/disposicion-buscar-pubmed.b4ac8edcb7.js', sha256: 'b4ac8edcb7ff0181ff3249fc976803051e5b611ef8bb380577d42776a13bba67' },
  { url: '/assets/buscar-pubmed/guia-buscar-pubmed.eaa7b70497.js', sha256: 'eaa7b70497d1793170f50e095d96f13df0f603239c16ac04296326500436c255' },
  { url: '/assets/buscar-pubmed/app-buscar-pubmed.643f8cee09.js', sha256: '643f8cee095ecab881b795d10a5807738bf6ec4512524bcd350ebd501ecd182b' },
  { url: '/buscar-pubmed-manifest.json', sha256: '897a03ffdb7e26830c15cf3b6d26e579a29bd932212b4ffd19f5f020fdbc6881' },
  { url: '/assets/icons/buscar-pubmed-icon-192.png', sha256: '44fef83086750ff81d5deae2eb2775f415251eaf5791ea9a544d09ad495dc454' },
  { url: '/assets/icons/buscar-pubmed-icon-512.png', sha256: '483a26bbc5c359884d34777c3108a1f29e213c6ae29e4c17e80880bb45057248' },
  { url: '/assets/icons/buscar-pubmed-icon-maskable-512.png', sha256: '321cf3a957156f575cb0a3c7bf128edcbc62754f1684b43419551085ba6bc04b' },
  { url: '/assets/icons/buscar-pubmed-apple-touch-icon-180.png', sha256: '7d1a354b21a28ff2ea7c4a9cfd2eb226649b5abb5a20119687485d672d9bc4f5' },
];
const COMUNES = [
  '/assets/css/main.css',
  '/assets/css/header.css',
  '/assets/css/components.css',
  '/assets/css/footer.css',
  '/assets/fuentes/fontawesome-6.7.1/css/all.min.css',
  '/assets/js/include.js',
  '/assets/components/header.html',
  '/assets/components/footer.html',
  '/assets/images/avatar_cabecera.png',
  '/assets/fuentes/fontawesome-6.7.1/webfonts/fa-solid-900.woff2',
  '/assets/fuentes/fontawesome-6.7.1/webfonts/fa-brands-400.woff2',
];
// </nucleo>

const PREFIJO = 'buscar-pubmed-sw-';
const CACHE = PREFIJO + VERSION;
const PAGINA = '/buscar-pubmed.html';
const PLAZO_MS = 4000;
const CON_HUELLA = /^\/assets\/buscar-pubmed\/[\w-]+\.[0-9a-f]{10}\.(js|css)$/; // Ese nombre solo puede tener un contenido, sea de la versión que sea

const hex = (b) => Array.from(new Uint8Array(b)).map((n) => n.toString(16).padStart(2, '0')).join('');

self.addEventListener('install', (event) => event.waitUntil((async () => {
  // Primero se descarga y se comprueba todo; solo después se escribe: no llega a existir una copia a medias
  const listos = await Promise.all([...PROPIOS, ...COMUNES.map((url) => ({ url }))].map(async ({ url, sha256 }) => {
    const r = await fetch(new Request(url, { cache: 'reload' }));
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    if (sha256 && hex(await crypto.subtle.digest('SHA-256', await r.clone().arrayBuffer())) !== sha256) throw new Error(`${url}: no es el de esta versión`);
    return [url, r];
  }));
  try {
    const cache = await caches.open(CACHE);
    for (const [url, r] of listos) await cache.put(url, r);
  } catch (e) {
    await caches.delete(CACHE);
    throw e;
  }
  await self.skipWaiting();
})()));

self.addEventListener('activate', (event) => event.waitUntil((async () => {
  // La anterior se queda: puede haber una página suya a medio cargar, y sin red no tendría otro sitio de donde salir
  const viejas = (await caches.keys()).filter((n) => n.startsWith(PREFIJO) && n !== CACHE); // En orden de creación
  for (const n of viejas.slice(0, -1)) await caches.delete(n);
  await self.clients.claim();
})()));

// La respuesta entera, o null si la red falla, da 5xx o no termina a tiempo. El plazo cubre también el cuerpo.
async function redConPlazo(request) {
  try {
    const r = await fetch(request, { signal: AbortSignal.timeout(PLAZO_MS) });
    if (r.status >= 500) return null;
    if (r.type === 'opaqueredirect') return r;
    const cuerpo = await r.arrayBuffer(), cabeceras = new Headers(r.headers);
    cabeceras.delete('content-encoding'); // El cuerpo leído ya está descomprimido
    cabeceras.delete('content-length');
    return new Response(cuerpo, { status: r.status, statusText: r.statusText, headers: cabeceras });
  } catch {
    return null;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  const copia = async (clave) => (await caches.open(CACHE)).match(clave);

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const guardada = await copia(PAGINA);
      if (!guardada) return fetch(request);
      return await redConPlazo(new Request(request, { cache: 'no-cache' })) ?? guardada;
    })());
    return;
  }
  const ruta = url.pathname + url.search;
  if (CON_HUELLA.test(ruta)) {
    event.respondWith((async () => {
      for (const n of [CACHE, ...(await caches.keys()).filter((k) => k.startsWith(PREFIJO) && k !== CACHE)]) {
        const r = await (await caches.open(n)).match(ruta);
        if (r) return r;
      }
      return fetch(request);
    })());
  } else if (PROPIOS.some((p) => p.url === ruta)) {
    event.respondWith(copia(ruta).then((r) => r ?? fetch(request)));
  } else if (COMUNES.includes(url.pathname)) { // La cabecera y el pie llevan detrás una marca de tiempo
    event.respondWith((async () => await redConPlazo(request) ?? await copia(url.pathname) ?? fetch(request))());
  }
});
