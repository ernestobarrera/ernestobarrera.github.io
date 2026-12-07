// MedCheck Service Worker v2.0
// Network-first strategy for active development + PWA support

// Auto-versioning: includes date for cache-busting on deploy
//
// IMPORTANTE: hay que subir esta VERSION en CADA release que cambie un recurso versionado con
// `?v=` (los que gestiona `scripts/medcheck-bump-version.mjs`). No es opcional ni cosmético.
//
// El motivo está en el fallback offline de abajo: `caches.match` se llama con
// `ignoreSearch: true`, así que ignora la query y considera equivalentes
// `cima-app.js?v=20260731c` y `cima-app.js?v=20260803a`. Como la estrategia network-first
// cachea la URL completa, el caché acumula ambas y `match` devuelve la primera insertada, que
// es la ANTIGUA. Resultado: sin red, el usuario ejecutaría el JavaScript viejo aunque el HTML
// pida el nuevo. Subir VERSION cambia CACHE_NAME, y entonces `activate` borra el caché anterior
// con la entrada rancia dentro.
//
// Es decir: subir el `?v=` del HTML garantiza la actualización ONLINE; subir esta VERSION
// garantiza la OFFLINE. Hacen falta las dos. Lo cazó la revisión de Codex al preparar el
// release 20260803a, cuando el `?v=` se había subido y esta VERSION seguía en 20260401a.
const VERSION = '20261207c';
const CACHE_NAME = `medcheck-${VERSION}`;

// Install event — sin precache: NETWORK-FIRST ya cachea dinámicamente.
// Precachear sin query string (?v=...) crearía entradas que nunca coinciden
// con las URLs versionadas que pide el HTML.
self.addEventListener('install', (event) => {
    console.log('[SW] Installing version:', VERSION);
    event.waitUntil(self.skipWaiting());
});

// Activate event - borra las cachés viejas DE MEDCHECK (prefijo 'medcheck-'), no las ajenas.
// `CONTRATO:` el origen es compartido con el atlas POCUS (pocus-sw.js, cachés 'pocus-'), y Cache
// Storage es por origen, no por service worker. Hasta el 06/12/2026 esto borraba toda caché que no
// fuera CACHE_NAME, y con ello habría vaciado la del atlas instalado cada vez que se publicara
// MedCheck. Cada worker toca solo su prefijo.
self.addEventListener('activate', (event) => {
    console.log('[SW] Activating version:', VERSION);
    event.waitUntil(
        caches.keys().then((cacheNames) => {
            return Promise.all(
                cacheNames
                    .filter((name) => name.startsWith('medcheck-') && name !== CACHE_NAME)
                    .map((name) => {
                        console.log('[SW] Deleting old cache:', name);
                        return caches.delete(name);
                    })
            );
        }).then(() => {
            console.log('[SW] Claiming all clients');
            return self.clients.claim(); // Take control immediately
        })
    );
});

// Fetch event - NETWORK-FIRST strategy (best for active development)
self.addEventListener('fetch', (event) => {
    const { request } = event;
    const url = new URL(request.url);

    // Skip non-GET requests
    if (request.method !== 'GET') {
        return;
    }

    // Skip API calls - always fresh, never cache
    // Includes CIMA direct, CORS proxy, and our Cloudflare Worker (analytics must reach it)
    if (url.origin.includes('cima.aemps.es') || url.hostname.includes('corsproxy') || url.hostname.includes('workers.dev')) {
        return;
    }

    // NETWORK-FIRST: Try network, fallback to cache for offline
    event.respondWith(
        fetch(request)
            .then((response) => {
                // Got network response - update cache and return
                if (response.ok && url.origin === self.location.origin) {
                    const clone = response.clone();
                    caches.open(CACHE_NAME).then((cache) => {
                        cache.put(request, clone);
                    });
                }
                return response;
            })
            .catch(() => {
                // Network failed - try cache (offline mode)
                console.log('[SW] Network failed, trying cache for:', request.url);
                return caches.match(request, { ignoreSearch: true }).then((cached) => {
                    if (cached) {
                        console.log('[SW] Serving from cache:', request.url);
                        return cached;
                    }
                    // Nothing in cache - return offline page or error
                    return new Response('Offline - contenido no disponible', {
                        status: 503,
                        statusText: 'Service Unavailable',
                        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
                    });
                });
            })
    );
});

// Listen for messages from main thread (for manual cache invalidation)
self.addEventListener('message', (event) => {
    if (event.data === 'skipWaiting') {
        self.skipWaiting();
    }
    if (event.data === 'clearCache') {
        caches.keys().then((names) => {
            names.filter((name) => name.startsWith('medcheck-')).forEach((name) => caches.delete(name));
        });
    }
});
