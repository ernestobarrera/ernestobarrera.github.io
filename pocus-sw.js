// Service worker del atlas POCUS (pocus.html), separado del de MedCheck (sw.js).
//
// Ámbito: '/pocus.html', igual que MedCheck usa '/medcheck.html'. Ninguno de los dos invade al
// otro, y el resto del sitio no queda bajo ninguno.
//
// Estrategia: NETWORK-FIRST, como MedCheck. El atlas cambia a menudo y con red siempre se sirve
// lo publicado; la caché solo responde cuando no hay red.
//   - Núcleo precacheado al instalar: lo que hace falta para abrir el atlas sin conexión.
//   - Imágenes de «Cómo se ve» (assets/pocus/media, ~33 MB): NO se precachean; se guardan al
//     verlas con red. Sin conexión se ven las que ya se abrieron.
//   - Fuera del dominio (fuente Inter, YouTube): no se tocan. Sin red, la fuente cae a la del
//     sistema y los vídeos no cargan.
//
// Todas las navegaciones se guardan bajo la clave '/pocus.html', sin query: los enlaces
// profundos (?ficha=…, ?zona=…) son la misma página, y guardarlos por separado acumularía una
// copia de 1 MB por enlace.
//
// Subir VERSION cuando cambie NUCLEO. Con contenido nuevo no hace falta: network-first lo
// renueva con red, y el cambio de bytes de este fichero ya fuerza la actualización del worker.
//
// `CONTRATO:` el prefijo 'pocus-' es la frontera con MedCheck. Las dos apps comparten origen y,
// por tanto, Cache Storage: cada worker borra SOLO las cachés de su prefijo. Hasta el 06/12/2026
// sw.js borraba todas las ajenas al activarse; eso habría vaciado esta.
const VERSION = '20261206a';
const PREFIJO = 'pocus-';
const CACHE_NAME = `${PREFIJO}${VERSION}`;
const PAGINA = '/pocus.html';
const NUCLEO = [
    PAGINA,
    '/assets/css/pocus-tailwind.css',
    '/assets/data/pocus-refs.json',
    '/pocus-manifest.json',
    '/assets/icons/pocus-favicon.ico',
    '/assets/icons/pocus-apple-touch-icon-180.png',
    '/assets/icons/pocus-icon-192.png',
    '/assets/icons/pocus-icon-512.png',
    '/assets/icons/pocus-icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            // cache: 'reload' salta la caché HTTP: se precachea lo publicado, no una copia vieja.
            .then((cache) => cache.addAll(NUCLEO.map((u) => new Request(u, { cache: 'reload' }))))
            .then(() => self.skipWaiting())
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys()
            .then((nombres) => Promise.all(
                nombres
                    .filter((n) => n.startsWith(PREFIJO) && n !== CACHE_NAME)
                    .map((n) => caches.delete(n))
            ))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const { request } = event;
    if (request.method !== 'GET') return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;

    const navegacion = request.mode === 'navigate';
    const clave = navegacion ? PAGINA : request;

    event.respondWith(
        fetch(request)
            .then((respuesta) => {
                if (respuesta.ok) {
                    const copia = respuesta.clone();
                    caches.open(CACHE_NAME).then((cache) => cache.put(clave, copia));
                }
                return respuesta;
            })
            .catch(() => caches.open(CACHE_NAME)
                .then((cache) => cache.match(clave))
                .then((guardada) => guardada || new Response('Sin conexión: este recurso del atlas aún no se había abierto con red.', {
                    status: 503,
                    statusText: 'Service Unavailable',
                    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
                })))
    );
});
