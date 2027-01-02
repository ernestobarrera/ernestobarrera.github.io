#!/usr/bin/env node
/**
 * buscar-pubmed.html como aplicación instalable, con su service worker de verdad en Chromium.
 *
 *   node tests/buscar-pubmed/app.mjs
 *
 * Requisitos: los de constructquery.mjs.
 *
 *   H. Huellas: las de la página y del service worker son las de los ficheros (scripts/buscar-pubmed-pwa.mjs), y el
 *      manifiesto lleva a iconos que existen con el tamaño que dice.
 *   S. Sin servidor ni red se abre, compone la misma consulta que con red y dice qué no funciona.
 *   F. La copia de los filtros entra entera o no entra: nunca se mezclan dos ediciones.
 *   V. Si un fichero no es el de la versión, no se instala. Un 5xx se cubre con la copia y un 404 se respeta. Las
 *      cachés de las otras apps del sitio no se tocan, y nada de PubMed se guarda.
 *   E. Quien tenga aún la página publicada antes sigue recibiendo sus ficheros, no los nuevos.
 *   R. Al llegar otra versión, las páginas abiertas de la anterior conservan lo suyo.
 *   I. Instalar se ofrece a la vista en el ordenador y en el teléfono, se puede rechazar y, si el navegador no lo ofrece,
 *      se explica. El tema se cambia en el teléfono sin entrar en «Más».
 *   M. Al pegar el enlace en WhatsApp o X hay título, texto e imagen, y la imagen existe, mide lo que dice y no pesa
 *      más de lo que WhatsApp admite. Las capturas del manifiesto cumplen lo que pide Chrome.
 *
 *   X. Lo que traen los filtros de su repositorio se enseña como texto, aunque lleve HTML.
 *
 * QUÉ NO PRUEBA: la instalación en un teléfono, Safari de verdad ni lo que WhatsApp y X acaban pintando.
 */
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { calcular } from '../../scripts/buscar-pubmed-pwa.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TIPOS = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png' };

let pasan = 0, fallos = 0;
const comprobar = (id, ok, texto) => { ok ? pasan++ : fallos++; console.log(`  ${ok ? 'pass' : 'FAIL'}  ${id}  ${texto}`); };
const browser = await chromium.launch();

// Cada caso, con su servidor: unos lo tiran y otros cambian lo que sirve
async function sitio() {
  const s = { caido: false, estado: 200, alterado: null };
  const servidor = createServer((req, res) => {
    if (s.caido) return req.socket.destroy();
    const ruta = decodeURIComponent(new URL(req.url, 'http://x').pathname), fichero = join(ROOT, normalize(ruta));
    if (ruta === '/buscar-pubmed.html' && s.estado !== 200) { res.writeHead(s.estado, { 'content-type': 'text/html' }); return res.end(`estado ${s.estado}`); }
    if (!fichero.startsWith(ROOT) || !existsSync(fichero) || statSync(fichero).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TIPOS[extname(fichero)] ?? 'application/octet-stream', 'cache-control': 'max-age=600' }); // Como GitHub Pages. Con no-store, Chromium 156 se cierra al instalar el service worker
    // Como lo publica git, con saltos LF: es lo que miden las huellas
    const cuerpo = /\.(png|woff2)$/.test(ruta) ? readFileSync(fichero) : readFileSync(fichero, 'utf8').replace(/\r\n/g, '\n');
    if (ruta === '/buscar-pubmed-sw.js' && s.sw) return res.end(s.sw(cuerpo));
    res.end(s.alterado === ruta ? cuerpo + '\n/* otra edición */' : cuerpo);
  });
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  s.url = `http://127.0.0.1:${servidor.address().port}/buscar-pubmed.html`;
  s.filtros = { edicion: 'uno', rotos: () => false };
  s.contexto = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  await s.contexto.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  await s.contexto.route('**/pubmed-filters/filters/**', (r) => {
    const id = r.request().url().split('/').pop().replace('.txt', '');
    return s.caido || s.filtros.rotos(id) ? r.abort() : r.fulfill({ contentType: 'text/plain', body: `(${id}_${s.filtros.edicion}[tw])` });
  });
  await s.contexto.route('**/eutils.ncbi.nlm.nih.gov/**', (r) => (s.caido ? r.abort()
    : r.fulfill({ contentType: 'application/json', body: JSON.stringify({ esearchresult: { count: '1234', querytranslation: '' } }) })));
  await s.contexto.addInitScript(() => {
    if (location.protocol === 'about:') return; // Ahí no hay almacenamiento
    localStorage.setItem('cookie_consent', 'rechazado');
    localStorage.setItem('buscar-pubmed:sw', '1');
  });
  s.page = await s.contexto.newPage();
  s.page.setDefaultTimeout(10000);
  s.page.errores = [];
  s.page.on('pageerror', (e) => s.page.errores.push(e.message));
  s.abrir = async (hash = '') => {
    await s.page.goto('about:blank');
    const r = await s.page.goto(s.url + hash);
    await s.page.evaluate(() => window.filtrosCargados);
    return r;
  };
  s.instalada = () => s.page.evaluate(async () => { await navigator.serviceWorker.ready; return true; });
  s.cerrar = async () => { await s.contexto.close(); servidor.closeAllConnections(); servidor.close(); };
  return s;
}
const consulta = (p) => p.evaluate(() => document.getElementById('finalQuery').textContent);
const BUSQUEDA = '#v=1&q=asthma&f=metaanalysis,primary_especifico';

const casos = {
  async H() {
    const { desfasados, version } = calcular();
    comprobar('H1', !desfasados.length, `huellas al día (${version})${desfasados.length ? `: ejecuta scripts/buscar-pubmed-pwa.mjs --escribir; ${desfasados}` : ''}`);
    const m = JSON.parse(readFileSync(join(ROOT, 'buscar-pubmed-manifest.json'), 'utf8'));
    const mal = m.icons.filter((i) => {
      const f = join(ROOT, i.src);
      if (!existsSync(f)) return true;
      const b = readFileSync(f);
      return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}` !== i.sizes;
    });
    comprobar('H2', !mal.length && m.icons.some((i) => i.purpose === 'maskable') && m.start_url.startsWith(m.scope), 'el manifiesto lleva a iconos que existen, del tamaño que dice');
  },

  async S() {
    const s = await sitio();
    await s.abrir();
    await s.page.evaluate(async () => { for (const n of ['pocus-abc', 'medcheck-v1', 'buscar-pubmed-sw-vieja', 'buscar-pubmed-sw-anterior']) await (await caches.open(n)).put('/x', new Response('x')); });
    await s.instalada();
    await s.page.evaluate(async () => { for (let i = 0; i < 80 && (await caches.keys()).includes('buscar-pubmed-sw-vieja'); i++) await new Promise((ok) => setTimeout(ok, 100)); });
    await s.abrir(BUSQUEDA);
    const conRed = await consulta(s.page);
    const cachés = await s.page.evaluate(async () => {
      const r = {};
      for (const n of await caches.keys()) r[n] = (await (await caches.open(n)).keys()).map((k) => new URL(k.url).pathname);
      return r;
    });
    comprobar('V1', 'pocus-abc' in cachés && 'medcheck-v1' in cachés && !('buscar-pubmed-sw-vieja' in cachés) && 'buscar-pubmed-sw-anterior' in cachés, `las cachés de las otras apps siguen, y de las suyas queda la anterior (${Object.keys(cachés)})`);
    comprobar('V2', !Object.values(cachés).flat().some((u) => /esearch|eutils/.test(u)), 'nada de PubMed se guarda');

    const delBanco = () => s.page.locator('#bancoLista .banco-texto').allInnerTexts().then((t) => t.join(' | '));
    await s.page.click('#btn_banco');
    const preguntasConRed = await delBanco();

    s.caido = true;
    await s.contexto.setOffline(true);
    await s.abrir(BUSQUEDA);
    await s.page.waitForFunction(() => document.getElementById('finalQuery').textContent !== '');
    const aviso = await s.page.innerText('#sinRed');
    comprobar('S1', conRed.includes('metaanalysis_uno') && await consulta(s.page) === conRed, 'sin red se abre y compone la misma consulta');
    comprobar('S2', /Sin conexión/.test(aviso) && /Filtros guardados el \d/.test(aviso), `y dice qué falta y de cuándo son los filtros (${aviso})`);
    await s.page.click('#btn_banco');
    const sinRed = await delBanco();
    comprobar('S3', sinRed.length > 5 && sinRed === preguntasConRed, `el banco enseña lo mismo que con red (${sinRed.slice(0, 60)}…)`);
    await s.page.click('#bancoCerrar');
    comprobar('S4', await s.page.evaluate(() => getComputedStyle(document.querySelector('.paso')).borderRadius !== '0px' && document.fonts.check('900 16px "Font Awesome 6 Free"')), 'con su aspecto y sus iconos');
    comprobar('S5', s.page.errores.length === 0, `sin errores de JavaScript${s.page.errores.length ? ': ' + s.page.errores[0] : ''}`);
    await s.cerrar();
  },

  async F() {
    const s = await sitio();
    await s.abrir();
    s.filtros = { edicion: 'dos', rotos: (id) => id === 'metaanalysis' };
    await s.abrir(BUSQUEDA);
    const q = await consulta(s.page);
    comprobar('F1', q.includes('primary_especifico_dos') && !q.includes('metaanalysis') && await s.page.isVisible('#filtrosNoAplicados'), `si falla uno, no se rellena con el de otra fecha: se dice (${q})`);
    s.filtros = { edicion: 'tres', rotos: () => true };
    await s.abrir(BUSQUEDA);
    await s.page.waitForFunction(() => document.getElementById('finalQuery').textContent !== '');
    const copia = await consulta(s.page);
    comprobar('F2', copia.includes('metaanalysis_uno') && copia.includes('primary_especifico_uno') && /Recarga/.test(await s.page.innerText('#sinRed')), `si fallan todos entra la última copia completa, no la que quedó a medias (${copia})`);
    s.filtros = { edicion: 'uno', rotos: (id) => id === 'metaanalysis' };
    await s.abrir(BUSQUEDA);
    const completada = await consulta(s.page);
    comprobar('F4', completada.includes('metaanalysis_uno') && !(await s.page.isVisible('#filtrosNoAplicados')) && /Filtros guardados/.test(await s.page.innerText('#sinRed')), `si lo que llega es igual que la copia, se completa con ella (${completada})`);
    s.filtros = { edicion: 'dos', rotos: (id) => id !== 'metaanalysis' };
    await s.page.goto('about:blank');
    await s.page.addInitScript(() => Object.defineProperty(navigator, 'onLine', { get: () => false }));
    await s.abrir(BUSQUEDA);
    const avion = await consulta(s.page);
    comprobar('F5', avion.includes('metaanalysis_uno') && avion.includes('primary_especifico_uno'), `sin conexión entra la copia entera, aunque el navegador conserve un filtro de otra fecha (${avion})`);
    await s.cerrar();
    const n = await sitio();
    n.filtros.rotos = () => true;
    await n.abrir(BUSQUEDA);
    comprobar('F3', await consulta(n.page) === 'asthma' && await n.page.isVisible('#filtrosNoAplicados') && !(await n.page.isVisible('#sinRed')), 'sin copia, avisa de que faltan como siempre');
    await n.cerrar();
  },

  async V() {
    const s = await sitio();
    s.alterado = readFileSync(join(ROOT, 'buscar-pubmed.html'), 'utf8').match(/\/assets\/buscar-pubmed\/buscar-pubmed\.\w+\.css/)[0];
    await s.abrir();
    const r = await s.page.evaluate(async () => {
      const reg = await navigator.serviceWorker.register('/buscar-pubmed-sw.js', { scope: '/buscar-pubmed.html' });
      const sw = reg.installing ?? reg.waiting ?? reg.active;
      if (sw && !['activated', 'redundant'].includes(sw.state)) await new Promise((ok) => sw.addEventListener('statechange', () => ['activated', 'redundant'].includes(sw.state) && ok()));
      return [sw?.state ?? 'redundant', (await caches.keys()).some((n) => n.startsWith('buscar-pubmed-sw-'))].join();
    }).catch((e) => 'redundant,false ' + e.message.slice(0, 40));
    comprobar('V3', r.startsWith('redundant,false'), `con un fichero que no es el de la versión no se instala nada (${r})`);
    s.alterado = null;
    await s.abrir();
    await s.instalada();
    s.estado = 503;
    await s.abrir();
    const con503 = await s.page.isVisible('#pasoTema');
    s.estado = 404;
    await s.page.goto('about:blank');
    const con404 = await s.page.goto(s.url);
    comprobar('V4', con503 && con404.status() === 404, `un 503 se cubre con la copia y un 404 se respeta (${con503}, ${con404.status()})`);
    await s.cerrar();
  },

  // La caché de GitHub Pages va fichero a fichero: durante un rato llega la página de antes con lo nuevo ya publicado
  async E() {
    const deGit = (f) => execFileSync('git', ['show', 'origin/main:' + f], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'ignore'] });
    let html;
    try { html = deGit('buscar-pubmed.html'); } catch { return console.log('  INCONCLUSO: E1  sin origin/main no se puede comparar con lo publicado'); }
    const suyos = [...new Set([...html.matchAll(/(?:src|href)="\/(assets\/[^"?]*(?:buscar-pubmed|api-key-manager)[^"?]*\.(?:js|css))/g)].map((m) => m[1]))];
    const cambiados = suyos.filter((f) => !existsSync(join(ROOT, f)) || readFileSync(join(ROOT, f), 'utf8').replace(/\r\n/g, '\n') !== deGit(f));
    comprobar('E1', suyos.length > 10 && !cambiados.length, `la página publicada sigue encontrando sus ${suyos.length} ficheros, iguales${cambiados.length ? `; no: ${cambiados}` : ''}`);
  },

  // Relevo: otra versión se activa mientras una página de la anterior está a medio cargar
  async R() {
    const s = await sitio();
    await s.abrir();
    await s.instalada();
    await s.page.reload(); // Ya la sirve el service worker
    await s.page.evaluate(() => window.filtrosCargados);
    const guion = await s.page.evaluate(() => new URL(document.querySelector('script[src*="guia-buscar-pubmed"]').src).pathname);
    s.sw = (t) => t.replace(/const VERSION = '\w+'/, "const VERSION = 'siguiente'").split('\n').filter((l) => !l.includes(guion)).join('\n');
    const relevo = await s.page.evaluate(async () => {
      const r = await navigator.serviceWorker.getRegistration('/buscar-pubmed.html'), antes = r.active;
      await r.update();
      for (let i = 0; i < 80 && (r.active === antes || r.active.state !== 'activated'); i++) await new Promise((ok) => setTimeout(ok, 100));
      return r.active !== antes && (await caches.keys()).includes('buscar-pubmed-sw-siguiente');
    });
    s.caido = true;
    const r = await s.page.evaluate((u) => fetch(u, { cache: 'no-store' }).then((x) => x.status, () => 'sin respuesta'), guion); // Sin la caché del navegador, que lo taparía
    comprobar('R1', relevo && r === 200, `al activarse la siguiente versión, una página de esta sigue encontrando sus ficheros, también sin servidor (${relevo}, ${r})`);
    await s.cerrar();
  },

  async I() {
    const s = await sitio();
    await s.abrir();
    const antes = await s.page.isVisible('.app-acciones [data-instalar]');
    await s.page.evaluate(() => {
      const e = new Event('beforeinstallprompt', { cancelable: true });
      Object.assign(e, { prompt: () => { window.pedida = true; }, userChoice: Promise.resolve({ outcome: 'accepted' }) });
      dispatchEvent(e);
    });
    const ofrecida = await s.page.isVisible('.app-acciones [data-instalar]');
    await s.page.click('.app-acciones [data-instalar]');
    await s.page.waitForTimeout(100);
    comprobar('I1', !antes && ofrecida && await s.page.evaluate(() => window.pedida) && !(await s.page.isVisible('.app-acciones [data-instalar]')), 'el botón de instalar sale solo si el navegador lo ofrece, y se retira al aceptar');
    await s.cerrar();
  },
};

// Un teléfono: con «oferta», el navegador ofrece instalar, como Chrome en Android
async function telefono(userAgent, { oferta, resultado = 'dismissed', ruta = '', ancho = 390 } = {}) {
  const s = await sitio();
  const c = await browser.newContext({ viewport: { width: ancho, height: 800 }, isMobile: true, hasTouch: true, userAgent, colorScheme: 'dark', serviceWorkers: 'block' });
  await c.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  await c.addInitScript(() => localStorage.setItem('cookie_consent', 'rechazado'));
  const page = await c.newPage();
  page.setDefaultTimeout(8000);
  const cargar = async () => {
    await page.goto(s.url + ruta);
    await page.evaluate(() => window.filtrosCargados);
    if (oferta) await page.evaluate((r) => {
      const e = new Event('beforeinstallprompt', { cancelable: true });
      Object.assign(e, { prompt: () => { window.pedida = true; }, userChoice: Promise.resolve({ outcome: r }) });
      dispatchEvent(e);
    }, resultado);
  };
  await cargar();
  return { page, cargar, cerrar: async () => { await c.close(); await s.cerrar(); } };
}
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Mobile Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';

Object.assign(casos, {
  async I2() {
    const t = await telefono(ANDROID, { oferta: true }), p = t.page;
    const alEntrar = await p.isVisible('#invitaInstalar .invita-si');
    await p.click('#invitaInstalar .invita-si');
    await p.waitForSelector('#invitaInstalar', { state: 'hidden' });
    const pedida = await p.evaluate(() => window.pedida === true);
    await t.cargar();
    const insiste = await p.isVisible('#invitaInstalar');
    await p.click('#vistas [data-ir=mas]');
    comprobar('I2', alEntrar && pedida && !insiste && await p.isVisible('#ajusteInstalar'), 'Android: se ofrece al entrar, abre la ventana del navegador y, si se rechaza, no insiste pero sigue en «Más»');
    await t.cerrar();
  },
  async I3() {
    const t = await telefono(IPHONE), p = t.page;
    const alEntrar = await p.isVisible('#invitaInstalar');
    await p.click('#invitaInstalar .invita-si');
    const pasos = await p.textContent('#comoInstalar[open]');
    await p.click('#comoInstalarCerrar');
    await p.click('#invitaNo');
    await t.cargar();
    comprobar('I3', alEntrar && /Añadir a pantalla de inicio/.test(pasos) && !(await p.isVisible('#invitaInstalar')), 'iPhone: se ofrece, explica los pasos y «Ahora no» se recuerda');
    await t.cerrar();
  },
  async I4() {
    const t = await telefono(ANDROID), p = t.page;
    const alEntrar = await p.isVisible('#invitaInstalar');
    await p.click('#vistas [data-ir=mas]');
    await p.click('#ajusteInstalar');
    comprobar('I4', !alEntrar && /Chrome/.test(await p.textContent('#comoInstalar[open]')), 'sin oferta del navegador (el que llevan dentro otras apps), «Más» explica cómo');
    await t.cerrar();
  },
  async I5() {
    const t = await telefono(ANDROID, { ancho: 320 }), p = t.page, tema = () => p.evaluate(() => document.documentElement.dataset.tema);
    const antes = await tema();
    await p.click('#temaRapido');
    const despues = await tema(), rotulo = await p.getAttribute('#temaRapido', 'aria-label');
    await t.cargar();
    // También con letra ancha: la de Linux y la de quien la amplía en el teléfono no son la de Windows
    const cabe = await p.evaluate(() => ['', 'Verdana, "DejaVu Sans", sans-serif'].every((letra) => {
      const h = document.querySelector('.main-title'), barra = document.querySelector('.app-cabecera');
      h.style.fontFamily = letra;
      return h.scrollWidth <= h.clientWidth && barra.offsetHeight <= 64;
    }));
    comprobar('I5', antes === 'oscuro' && despues === 'claro' && /oscuro/.test(rotulo) && await tema() === 'claro' && cabe, 'el tema cambia de un toque en la cabecera del teléfono y se recuerda; a 320 px el nombre cabe');
    await t.cerrar();
  },
  async I6() {
    const t = await telefono(ANDROID, { ruta: '?abrir=banco' }), p = t.page;
    comprobar('I6', await p.isVisible('dialog.banco[open]') && !(await p.evaluate(() => location.search)), 'el acceso directo de la app abre el banco, una sola vez');
    await t.cerrar();
  },
  async X() {
    const s = await sitio(), p = s.page;
    await s.contexto.route('**/filters/**/metaanalysis.txt', (r) => r.fulfill({ contentType: 'text/plain', body: '(meta[tw])\n@@@FILTER_METADATA@@@\n' + JSON.stringify({ validation: { reference: 'Ana & Luis <img src=x onerror="window.colado=1">' } }) }));
    await s.abrir();
    await p.click('#infoModeToggle');
    await p.click('[data-type="metaanalysis"]');
    await p.waitForTimeout(200);
    comprobar('X1', /Ana & Luis <img/.test(await p.innerText('#fichaTexto')) && !(await p.evaluate(() => window.colado || document.querySelector('#fichaTexto img'))), 'el HTML que llegue dentro de un filtro no se ejecuta: se lee');
    await s.cerrar();
  },
  async M() {
    const html = readFileSync(join(ROOT, 'buscar-pubmed.html'), 'utf8');
    const meta = (n) => new RegExp(`<meta (?:property|name)="${n}"\\s+content="([^"]*)"`).exec(html)?.[1] ?? '';
    const jpeg = (ruta) => { // Ancho y alto están en la marca SOF
      const b = readFileSync(join(ROOT, ruta));
      for (let i = 2; i < b.length;) { if (b[i + 1] >= 0xc0 && b[i + 1] <= 0xc2) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5), b.length]; i += 2 + b.readUInt16BE(i + 2); }
      return [0, 0, b.length];
    };
    const WEB = 'https://ernestobarrera.github.io/', imagen = meta('og:image'), [ancho, alto, peso] = jpeg(imagen.replace(WEB, ''));
    comprobar('M1', imagen.startsWith(WEB) && imagen === meta('twitter:image') && String(ancho) === meta('og:image:width') && String(alto) === meta('og:image:height') && peso < 300_000,
      `la imagen de compartir existe, mide ${ancho}×${alto} y pesa ${Math.round(peso / 1000)} KB (máximo 300)`);
    const textos = ['og:title', 'og:description', 'og:url', 'og:image:alt', 'twitter:card', 'twitter:title', 'twitter:description'];
    const ficha = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)[1]);
    comprobar('M2', textos.every(meta) && meta('og:description').length <= 170 && meta('og:title').length <= 65 && ficha['@type'] === 'WebApplication' && ficha.image === imagen, 'título, texto y ficha para los buscadores, sin que se corten');
    const { screenshots } = JSON.parse(readFileSync(join(ROOT, 'buscar-pubmed-manifest.json'), 'utf8'));
    const bien = screenshots.every((c) => { const [x, y] = jpeg(c.src); return c.sizes === `${x}x${y}` && Math.min(x, y) >= 320 && Math.max(x, y) <= 3840 && Math.max(x, y) <= 2.3 * Math.min(x, y); });
    comprobar('M3', bien && ['narrow', 'wide'].every((f) => screenshots.some((c) => c.form_factor === f)), 'las capturas de la ventana de instalar miden lo que dice el manifiesto y lo que admite Chrome');
  },
});

const pedidos = process.argv.slice(2); // Un caso suelto: node app.mjs S
// En dos tandas: con todas las páginas a la vez, a algunas no les daba tiempo a cargar
const lista = Object.entries(casos).filter(([id]) => !pedidos.length || pedidos.includes(id));
for (const tanda of [lista.slice(0, 8), lista.slice(8)]) await Promise.all(tanda.map(async ([id, f]) => {
  try { await f(); } catch (e) { comprobar(id, false, `no se ha podido probar: ${e.message.split('\n').slice(0, 3).join(' ')}`); }
}));
await browser.close();
console.log(`\n${pasan} pasan, ${fallos} fallan`);
process.exitCode = fallos ? 1 : 0;
