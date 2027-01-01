// Service worker de buscar-pubmed.html. Ámbito '/buscar-pubmed.html': no alcanza a MedCheck, al atlas POCUS ni al
// resto del sitio. Sigue el diseño de pocus-sw.js, que explica los fallos que evita cada regla:
//
// 1. PROPIOS (la página, sus hojas y sus scripts): se guardan al instalar, todos o ninguno, comprobando la huella
//    de cada uno. La página los pide con ?v=<huella>, así que la copia responde primero: su contenido no cambia.
// 2. COMUNES (hojas, cabecera e iconos de todo el sitio): cambian sin pasar por aquí. Red primero; la copia, sin red.
// 3. La página: red primero con plazo. Sin respuesta o con un 5xx, la copia. Un 404 se respeta.
// 4. Nada más. Ni los filtros, que los guarda la página cuando los tiene todos (una copia suelta mezclaría
//    ediciones), ni PubMed: una cifra vieja junto a una búsqueda nueva engañaría.
//
// `CONTRATO:` el bloque <nucleo> lo escribe `node scripts/buscar-pubmed-pwa.mjs --escribir`. No se edita a mano.
// `CONTRATO:` el prefijo 'buscar-pubmed-sw-' es la frontera con las otras apps, que comparten Cache Storage.

// <nucleo>
const VERSION = '93803ad5f0f3';
const PROPIOS = [
  { url: '/buscar-pubmed.html', sha256: 'c4c633b66aeef2e4fd8333b84ea48724fef1211e626e4d8ae5865d17c51d3a87' },
  { url: '/assets/js/tema-buscar-pubmed.js?v=2e9a676701', sha256: '2e9a6767018d9f9a8ed314b26315732161a7188cf93dd447d8bf71bde71358d2' },
  { url: '/assets/css/buscar-pubmed.css?v=a0999c5e46', sha256: 'a0999c5e46e4d2e65d25700a97a5ce2fbffd72927da00e6b7fb973e8cf8e1ac3' },
  { url: '/assets/css/analisis-buscar-pubmed.css?v=b66fc4055c', sha256: 'b66fc4055c7a431e59fc0b36f66acb5edc9d0bea9f4848de045afbfc6acfaed1' },
  { url: '/assets/js/enlace-buscar-pubmed.js?v=533025efa1', sha256: '533025efa1e9df509db3128d80bcdc02b1189d9b1facdfe66f79744dd13f57cb' },
  { url: '/assets/js/idioma-buscar-pubmed.js?v=c6ab74c704', sha256: 'c6ab74c70474c5c4abf54db063ffb234ee86f1af462857c5cf6f03c31b5e18a1' },
  { url: '/assets/js/api-key-manager.js?v=eae2b89646', sha256: 'eae2b89646a872a69985ee4c76ad0bc682adb8cc07b37168b1a59487c1bc817e' },
  { url: '/assets/js/counters-buscar-pubmed.js?v=854bcceb26', sha256: '854bcceb26528fd15f6a92c070399a1aed3ed98b9c405db9c04d59a1a6a88834' },
  { url: '/assets/js/atlas-buscar-pubmed.js?v=3c82a1cdad', sha256: '3c82a1cdad2bdc5e5c3a326feecd09b2d5b19aa961052d9cf8457d210ace79a5' },
  { url: '/assets/js/analisis-buscar-pubmed.js?v=3b79a3acc2', sha256: '3b79a3acc29f377d6625897338dbb054ad57eb6307fe9cc584276b5b92704eff' },
  { url: '/assets/js/frase-buscar-pubmed.js?v=1958b97059', sha256: '1958b97059302d99b370b41c9e6ff4bc0ed15d0291b2c99b77170e9d59aabe8f' },
  { url: '/assets/js/banco-datos-buscar-pubmed.js?v=7a2f1af738', sha256: '7a2f1af7385d260128435950e3d9dc31125dbd079b5350e689f1d301a0703b86' },
  { url: '/assets/js/banco-buscar-pubmed.js?v=733c35c303', sha256: '733c35c30372726eacbf1669f3a0f49e84910b4222ce3d57127c90078178e2d1' },
  { url: '/assets/js/historial-buscar-pubmed.js?v=3e1651d1c1', sha256: '3e1651d1c101b0a5be355f52d0512a029db2a5c0b05aa75e10eb26b8436d64ed' },
  { url: '/assets/js/disposicion-buscar-pubmed.js?v=4508e1b4cb', sha256: '4508e1b4cbe4c0f3f8cc9f2226614bfa1d1da8510ecc68c762378549997dba37' },
  { url: '/assets/js/guia-buscar-pubmed.js?v=d313db56fb', sha256: 'd313db56fbd91ea36ee5b4b94e2fdfa3f5af6950014f795ba4d332b3d6d3eccc' },
  { url: '/assets/js/app-buscar-pubmed.js?v=9b0a09bcd0', sha256: '9b0a09bcd08389c501afe29d8359658ed426d1adef1c0ff30f8cdcb90bc97c1c' },
  { url: '/buscar-pubmed-manifest.json', sha256: 'a228b050a9118a67b7082cff39d795c66cd1ec1175eef72d47296ed2b78120e2' },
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
  for (const n of await caches.keys()) if (n.startsWith(PREFIJO) && n !== CACHE) await caches.delete(n);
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
  if (PROPIOS.some((p) => p.url === ruta)) {
    event.respondWith(copia(ruta).then((r) => r ?? fetch(request)));
  } else if (COMUNES.includes(url.pathname)) { // La cabecera y el pie llevan detrás una marca de tiempo
    event.respondWith((async () => await redConPlazo(request) ?? await copia(url.pathname) ?? fetch(request))());
  }
});
