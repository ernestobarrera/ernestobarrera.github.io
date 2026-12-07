// Service worker del atlas POCUS (pocus.html), separado del de MedCheck (sw.js).
//
// Ámbito: '/pocus.html', igual que MedCheck usa '/medcheck.html'. Ninguno de los dos invade al
// otro, y el resto del sitio no queda bajo ninguno.
//
// DISEÑO (rehecho el 07/12/2026 tras la ronda 8 de Codex, que reprodujo dos fallos del primero:
// un núcleo con la página de una revisión y las referencias de otra, y una respuesta guardada cuya
// URL conservaba el código de acceso):
//
// 1. NÚCLEO ATÓMICO. Página, hoja, registro de fuentes, manifiesto e iconos se guardan SOLO al
//    instalar, todos juntos y comprobando la huella SHA-256 de cada uno contra la de este fichero.
//    Si uno no llega o no coincide (un despliegue a medias, una caché intermedia vieja), la
//    instalación falla y sigue en servicio la versión anterior, entera. Nada del núcleo se
//    escribe al navegar: ni un 200 ajeno ni una URL con `?code=` pueden acabar en la caché.
// 2. VERSIONES FIJADAS. pocus.html pide la hoja y el registro con `?v=<huella>`, de modo que cada
//    página pide exactamente los suyos. Con esas URLs, la caché responde primero (su contenido no
//    cambia nunca); si la página es más nueva que el núcleo guardado, sus recursos no están y van
//    a la red, sin mezclarse con los de otra revisión.
// 3. NAVEGACIÓN: red primero con tiempo límite. Si la red no responde en TIEMPO_RED_MS, o
//    responde con 5xx, se sirve la página del núcleo. Un 404 se respeta: es una retirada
//    deliberada, no una avería.
// 4. IMÁGENES de «Cómo se ve» (assets/pocus/media, ~33 MB): no se precachean; se guardan al verlas
//    con red, en una caché aparte que no se borra al cambiar de versión. Sin red se ven las ya vistas.
// 5. Fuera del dominio (fuente Inter, YouTube) no se toca.
//
// `CONTRATO:` el bloque entre <nucleo> y </nucleo> lo escribe `node scripts/pocus-pwa.mjs
// --escribir`, que también fija los `?v=` de pocus.html. No se edita a mano: el guardián
// (`node scripts/pocus-pwa.mjs`, sin argumentos) falla si una huella no corresponde al fichero.
//
// `CONTRATO:` el prefijo 'pocus-' es la frontera con MedCheck. Las dos apps comparten origen y,
// por tanto, Cache Storage: cada worker borra SOLO las cachés de su prefijo.

// <nucleo> — generado por scripts/pocus-pwa.mjs; no editar a mano
const VERSION = '9de8cad74851';
const NUCLEO = [
    { url: '/pocus.html', sha256: '259bbf3b82f0744e4fe84e86479d0324bedeb25b8e304be93d25859565d717fc' },
    { url: '/assets/css/pocus-tailwind.css?v=b433cd02ec', sha256: 'b433cd02ec20c3a646d2c6a0ccd7e1b9dd47e3e145e8965e91665f031592534d' },
    { url: '/assets/data/pocus-refs.json?v=3f4dfc9e41', sha256: '3f4dfc9e415d14e1889342049df4ad0bf80aefc01c0628c71f5c24e1a7003311' },
    { url: '/pocus-manifest.json', sha256: '553d6adcf686ca62e17c7a8e8325325dbaab94e273e8c7bdd05e16b8aab4f0fb' },
    { url: '/assets/icons/pocus-favicon.ico', sha256: 'e8cc496d7b4fb719d233c34b15f180bfcc6f6545aa0b29969f04a7560a41e876' },
    { url: '/assets/icons/pocus-apple-touch-icon-180.png', sha256: 'f4c1a8641a5a4cc981941a9381a8e2eea7210b82ad738c403e085b3e6bfe8f5b' },
    { url: '/assets/icons/pocus-icon-192.png', sha256: '30b4c20a762ff4702411dc92a75256deeb01cab357ff0704239c5972ebb4eff2' },
    { url: '/assets/icons/pocus-icon-512.png', sha256: '867d135cf343827ac2a58deb62630a510bae0edcca871c5e49b004a32c7d26cf' },
    { url: '/assets/icons/pocus-icon-maskable-512.png', sha256: '9a1403b3cccb1cb56a28a0ec8959a4b6ebb27c075a86b097303ab56538c9d54b' },
];
// </nucleo>

const PREFIJO = 'pocus-';
const CACHE_NUCLEO = `${PREFIJO}${VERSION}`;
const CACHE_MEDIA = `${PREFIJO}media`;
const PAGINA = '/pocus.html';
const MEDIA = '/assets/pocus/media/';
const TIEMPO_RED_MS = 4000;

const hex = (buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');

self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        // Primero se descarga y se comprueba TODO; solo después se escribe. Así una caché a medias
        // no llega a existir con el nombre de esta versión.
        const verificadas = await Promise.all(NUCLEO.map(async ({ url, sha256 }) => {
            const r = await fetch(new Request(url, { cache: 'reload' }));
            if (!r.ok) throw new Error(`[pocus-sw] ${url}: HTTP ${r.status}`);
            const huella = hex(await crypto.subtle.digest('SHA-256', await r.clone().arrayBuffer()));
            if (huella !== sha256) throw new Error(`[pocus-sw] ${url}: la huella no coincide con esta versión`);
            return [url, r];
        }));
        try {
            const cache = await caches.open(CACHE_NUCLEO);
            for (const [url, r] of verificadas) await cache.put(url, r);
        } catch (e) {
            await caches.delete(CACHE_NUCLEO);
            throw e;
        }
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((nombres) => Promise.all(
                nombres
                    .filter((n) => n.startsWith(PREFIJO) && n !== CACHE_NUCLEO && n !== CACHE_MEDIA)
                    .map((n) => caches.delete(n))
            ))
            .then(() => self.clients.claim())
    );
});

function sinConexion() {
    return new Response('Sin conexión: este recurso del atlas aún no se había abierto con red.', {
        status: 503,
        statusText: 'Service Unavailable',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
}

// Red con plazo: resuelve con la respuesta, o con null si la red falla, tarda más de `ms` o da 5xx.
function redConPlazo(request, ms) {
    return new Promise((resolver) => {
        const reloj = setTimeout(() => resolver(null), ms);
        fetch(request).then(
            (r) => { clearTimeout(reloj); resolver(r.status >= 500 ? null : r); },
            () => { clearTimeout(reloj); resolver(null); }
        );
    });
}

self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;

    // Navegación al atlas (también con ?ficha=…, ?zona=… o ?code=…): red con plazo; si no, el núcleo.
    if (request.mode === 'navigate') {
        event.respondWith((async () => {
            const red = await redConPlazo(request, TIEMPO_RED_MS);
            if (red) return red;
            const guardada = await caches.open(CACHE_NUCLEO).then((c) => c.match(PAGINA));
            return guardada || fetch(request).catch(sinConexion);
        })());
        return;
    }

    // Recursos del núcleo, por su URL exacta (con su ?v=): la caché primero; su contenido es fijo.
    const ruta = url.pathname + url.search;
    if (NUCLEO.some((n) => n.url === ruta)) {
        event.respondWith(
            caches.open(CACHE_NUCLEO)
                .then((c) => c.match(ruta))
                .then((guardada) => guardada || fetch(request).catch(sinConexion))
        );
        return;
    }

    // Imágenes del atlas: red primero y se guardan al verlas; sin red, las ya vistas.
    if (url.pathname.startsWith(MEDIA)) {
        event.respondWith(
            fetch(request)
                .then((r) => {
                    if (r.ok) {
                        const copia = r.clone();
                        // waitUntil: que el worker no termine antes de acabar de escribir.
                        event.waitUntil(caches.open(CACHE_MEDIA).then((c) => c.put(request, copia)));
                    }
                    return r;
                })
                .catch(() => caches.open(CACHE_MEDIA)
                    .then((c) => c.match(request))
                    .then((guardada) => guardada || sinConexion()))
        );
    }
    // Cualquier otra cosa del dominio: el navegador, sin intervenir.
});
