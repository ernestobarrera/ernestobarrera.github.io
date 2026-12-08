#!/usr/bin/env node
/**
 * pocus-test-pwa.mjs — el atlas POCUS como app instalable (PWA), en un Chrome real.
 *
 * Nació el 06/12/2026 con la PWA (pocus-manifest.json + pocus-sw.js) y se rehízo el 07/12 tras la
 * ronda 8 de Codex, que reprodujo dos P1 y tres P2 que la primera versión dejaba pasar. Comprueba:
 *
 *   1. Acceso: un código erróneo no abre; el bueno abre SIN recargar ni pedir nada con `code` al
 *      servidor; con el almacenamiento bloqueado también, y sin poner el código en ninguna URL.
 *      Un enlace `?code=` con un hash ya guardado se limpia de la barra igualmente.
 *   2. Instalable: el manifiesto sin errores, sin pegas de instalabilidad, worker del atlas con
 *      ámbito /pocus.html.
 *   3. Núcleo: una lista mínima INDEPENDIENTE del worker (no derivada de él: así, quitar una
 *      entrada del worker hace fallar el banco), comprobada justo tras instalar y antes de pedir
 *      nada desde una página controlada. Nada en ninguna caché con `code` en su URL.
 *   4. Convivencia: activar sw.js de MedCheck no vacía la caché del atlas.
 *   5. Sin red (servidor caído): enlace profundo con la ficha, la hoja y el registro completo.
 *   6. Red degradada: un 503 y una respuesta que no llega sirven la copia; un 404 se respeta.
 *      Un 200 ajeno en una navegación no sustituye la copia.
 *   7. Transición: una revisión 2 con un fichero que falla NO se instala y sigue la 1 entera (HTML
 *      y registro de la misma revisión); cuando la 2 está completa, se instala entera.
 *
 * Sirve el repo en local con el gate intacto, salvo un código de prueba aleatorio añadido en
 * memoria a la lista de hashes. El worker servido se regenera en memoria con las huellas de lo que
 * se sirve (scripts/pocus-pwa.mjs), igual que en producción. «Sin red» se simula tirando el
 * servidor: la emulación de red de DevTools no alcanza al fetch del worker.
 *
 * Contrato de tres estados: 0 todo pasa · 1 algo falla · 2 inconcluso (sin Chrome, no arranca…)
 *
 *   node scripts/pocus-test-pwa.mjs
 *   CHROME_PATH=/ruta/a/chrome node scripts/pocus-test-pwa.mjs
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import zlib from 'zlib';
import crypto from 'crypto';
import process from 'process';
import { spawn, spawnSync } from 'child_process';
import { construir } from './pocus-pwa.mjs';

const RAIZ = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HTML = path.join(RAIZ, 'pocus.html');
const SW = path.join(RAIZ, 'pocus-sw.js');
const FICHA = 'aneurisma-de-aorta-abdominal-aaa';
const IMAGEN = '/assets/pocus/media/aaa-trombo-mural.webp';
// Lista mínima del núcleo, escrita aquí a mano a propósito (ronda 8, P2): si se deriva del worker,
// quitar una entrada del worker quita también su comprobación.
const NUCLEO_MINIMO = [
  '/pocus.html',
  '/assets/css/pocus-tailwind.css',
  '/assets/data/pocus-refs.json',
  '/pocus-manifest.json',
  '/assets/icons/pocus-apple-touch-icon-180.png',
  '/assets/icons/pocus-icon-192.png',
  '/assets/icons/pocus-icon-512.png',
  '/assets/icons/pocus-icon-maskable-512.png',
];
const TIEMPO_RED_MS = 4000; // el de pocus-sw.js

let servidor, chrome, perfil, ws;
function limpiar() {
  try { ws && ws.close(); } catch {}
  try { chrome && chrome.kill(); } catch {}
  try { servidor && servidor.close(); } catch {}
  try { perfil && fs.rmSync(perfil, { recursive: true, force: true, maxRetries: 3 }); } catch {}
}
const inconcluso = (msg) => {
  console.log(`INCONCLUSO: ${msg}`);
  limpiar();
  process.exit(2);
};
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

let total = 0;
const fallos = [];
function comprobar(nombre, ok, detalle) {
  total++;
  if (ok) console.log(`  ok  ${nombre}`);
  else {
    console.log(`  FALLA  ${nombre}${detalle !== undefined ? ' — ' + JSON.stringify(detalle) : ''}`);
    fallos.push(nombre);
  }
}

const candidatos = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const CHROME = candidatos.find((c) => fs.existsSync(c));

const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg' };
const LISTA_HASHES = 'const _POCUS_ACCESS_HASHES = new Set([';
const leerRepo = (ruta) => fs.readFileSync(path.join(RAIZ, '.' + ruta));

async function main() {
  if (!fs.existsSync(HTML) || !fs.existsSync(SW)) inconcluso('falta pocus.html o pocus-sw.js');
  if (typeof WebSocket === 'undefined') inconcluso(`este Node (${process.version}) no trae WebSocket; hace falta Node 22 o superior`);
  if (!CHROME) inconcluso('no encuentro Chrome, Chromium ni Edge; indica la ruta con CHROME_PATH');

  console.log('0. Guardián del núcleo');
  const guardian = spawnSync(process.execPath, [path.join(RAIZ, 'scripts', 'pocus-pwa.mjs')], { encoding: 'utf8' });
  comprobar('el repo lleva las huellas del núcleo al día (pocus-pwa.mjs)', guardian.status === 0, (guardian.stdout || '').trim());

  const original = fs.readFileSync(HTML, 'utf8');
  if (!original.includes(LISTA_HASHES)) inconcluso(`no encuentro «${LISTA_HASHES}» en pocus.html`);
  const codigo = 'PRUEBA-PWA-' + crypto.randomBytes(6).toString('hex');
  const hashPrueba = crypto.createHash('sha256').update(codigo).digest('hex');
  const swOriginal = fs.readFileSync(SW, 'utf8');

  // Una «revisión» es el conjunto que sirve el servidor: página, worker y contenidos. El worker
  // se regenera con las huellas de lo servido, como hace el guardián en el repo.
  const revision = (extraRefs) => {
    const contenidos = new Map();
    if (extraRefs) {
      const refs = JSON.parse(leerRepo('/assets/data/pocus-refs.json'));
      Object.assign(refs, extraRefs);
      contenidos.set('/assets/data/pocus-refs.json', Buffer.from(JSON.stringify(refs)));
    }
    const leer = (ruta) => contenidos.get(ruta) || leerRepo(ruta);
    const conCodigo = original.replace(LISTA_HASHES, `${LISTA_HASHES}\n        "${hashPrueba}",`);
    const r = construir(conCodigo, swOriginal, leer);
    contenidos.set('/pocus.html', Buffer.from(r.html, 'utf8'));
    contenidos.set('/pocus-sw.js', Buffer.from(r.sw, 'utf8'));
    return { contenidos, version: r.version, entradas: r.entradas };
  };
  const rev1 = revision(null);
  const rev2 = revision({ zz_prueba_rev2: { id: 'zz_prueba_rev2', citation: 'Revisión 2 de prueba', url: '', verified: false } });

  let actual = rev1;
  let caido = false;
  let modo = 'normal'; // 'normal' | '503' | 'cuelga' | 'cuerpo-colgado' | '404' | 'ajeno' | 'html500' | 'redirige' | 'mixto'
  // Caché HTTP de la página: 'no-cache' salvo en la prueba de revisita (ronda 9 de Codex, P1).
  let cacheHtml = 'no-cache';
  const pedidas = [];
  const colgadas = [];
  servidor = http.createServer((req, res) => {
    if (caido) return req.socket.destroy();
    pedidas.push(req.url);
    const ruta = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (ruta === '/pocus.html') {
      if (modo === '503') { res.writeHead(503, { 'content-type': 'text/html' }); return res.end('<h1>Servicio no disponible</h1>'); }
      if (modo === '404') { res.writeHead(404, { 'content-type': 'text/html' }); return res.end('<h1 id="retirada">No existe</h1>'); }
      if (modo === 'cuelga') { colgadas.push(res); return; }
      // Cabeceras 200 enseguida y un cuerpo que se detiene (ronda 9 de Codex, P2).
      if (modo === 'cuerpo-colgado') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.write('<!DOCTYPE html><html><head>'); colgadas.push(res); return; }
      if (modo === 'redirige') { res.writeHead(302, { location: '/index.html' }); return res.end(); }
      if (modo === 'html500') { res.writeHead(500); return res.end(); }
      if (modo === 'ajeno') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end('<!DOCTYPE html><title>Otra</title><h1 id="ajena">Página ajena</h1>'); }
    }
    const f = path.resolve(RAIZ, '.' + ruta);
    const enMemoria = actual.contenidos.get(ruta);
    if (!enMemoria && (!f.startsWith(RAIZ) || !fs.existsSync(f) || fs.statSync(f).isDirectory())) {
      res.writeHead(404);
      return res.end();
    }
    // Despliegue a medias: página y worker de la revisión 2, registro aún de la 1.
    let cuerpo = enMemoria || fs.readFileSync(f);
    if (modo === 'mixto' && ruta === '/assets/data/pocus-refs.json') cuerpo = leerRepo(ruta);
    // Hoja de otra revisión bajo la URL que pide la página (ronda 10 de Codex, P2).
    if (modo === 'cssDistinto' && ruta === '/assets/css/pocus-tailwind.css') cuerpo = Buffer.concat([leerRepo(ruta), Buffer.from(' /* otra revisión */ ')]);
    const cabeceras = { 'content-type': TIPOS[path.extname(ruta)] || 'application/octet-stream', 'cache-control': ruta === '/pocus.html' ? cacheHtml : 'no-cache' };
    // La página va comprimida, como en Pages: el worker reconstruye esa respuesta al leerla entera.
    if (ruta === '/pocus.html' && /gzip/.test(req.headers['accept-encoding'] || '')) {
      cabeceras['content-encoding'] = 'gzip';
      cuerpo = zlib.gzipSync(cuerpo);
    }
    res.writeHead(200, cabeceras);
    res.end(cuerpo);
  });
  // Chrome solo admite service workers en contextos seguros; localhost lo es.
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const origen = `http://localhost:${servidor.address().port}`;

  perfil = fs.mkdtempSync(path.join(os.tmpdir(), 'pocus-pwa-'));
  chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${perfil}`, 'about:blank'], { stdio: 'ignore' });
  let puerto;
  for (let i = 0; i < 60 && !puerto; i++) {
    try { puerto = fs.readFileSync(path.join(perfil, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim(); } catch {}
    if (!puerto) await espera(250);
  }
  if (!puerto) inconcluso('Chrome no ha abierto el puerto de depuración');
  let wsUrl;
  for (let i = 0; i < 20 && !wsUrl; i++) {
    try {
      const lista = await (await fetch(`http://127.0.0.1:${puerto}/json/list`)).json();
      wsUrl = (lista.find((t) => t.type === 'page') || {}).webSocketDebuggerUrl;
    } catch {}
    if (!wsUrl) await espera(250);
  }
  if (!wsUrl) inconcluso('Chrome no ofrece ninguna página por DevTools');

  let id = 0;
  const pendientes = new Map();
  ws = new WebSocket(wsUrl);
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pendientes.has(d.id)) {
      const p = pendientes.get(d.id);
      pendientes.delete(d.id);
      d.error ? p.ko(new Error(d.error.message)) : p.ok(d.result);
    }
  };
  await new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = () => ko(new Error('WebSocket')); });
  // Toda orden a Chrome con plazo: si la página se queda colgada (una navegación retenida), la
  // orden falla y la comprobación que la usa cae, en vez de colgar el banco entero.
  const send = (method, params = {}) => new Promise((ok, ko) => {
    const i = ++id;
    const reloj = setTimeout(() => { pendientes.delete(i); ko(new Error(`${method}: sin respuesta en 25 s`)); }, 25000);
    pendientes.set(i, { ok: (v) => { clearTimeout(reloj); ok(v); }, ko: (e) => { clearTimeout(reloj); ko(e); } });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
    return r.result.value;
  };
  // Por reloj, no por vueltas: con la página colgada, cada evaluación puede tardar hasta su plazo.
  const hasta = async (expr, ms = 15000) => {
    const fin = Date.now() + ms;
    while (Date.now() < fin) {
      try {
        const queda = Math.max(500, fin - Date.now());
        if (await Promise.race([ev(expr), espera(queda).then(() => false)])) return true;
      } catch {}
      await espera(200);
    }
    return false;
  };
  const ATLAS = `!document.documentElement.classList.contains('pocus-gate-pending') && !document.documentElement.classList.contains('pocus-bloqueado') && !!document.querySelector('header') && !document.getElementById('pocus-lock')`;
  const BLOQUEO = `!!document.getElementById('pocus-gate-form') && document.documentElement.classList.contains('pocus-bloqueado')`;
  const CON_FICHA = `${ATLAS} && /Aneurisma de Aorta Abdominal/.test((document.getElementById('content-area') || {}).textContent || '')`;
  // Con plazo: una navegación que no responde nunca debe hacer FALLAR el banco, no colgarlo.
  const navegar = (url) => Promise.race([send('Page.navigate', { url }).catch(() => null), espera(TIEMPO_RED_MS + 10000)]);
  const enviar = (valor) => ev(`(() => { const c = document.getElementById('pocus-gate-codigo'); c.value = ${JSON.stringify(valor)}; document.getElementById('pocus-gate-form').requestSubmit(); return true; })()`);
  const pidioCodigo = () => pedidas.some((u) => /[?&]code=/.test(u));
  const cachesConCodigo = () => ev(`(async () => { const malas = []; for (const n of await caches.keys()) { const c = await caches.open(n);
    for (const k of await c.keys()) { const r = await c.match(k); if (/[?&]code=/.test(k.url) || (r && /[?&]code=/.test(r.url))) malas.push(n + ' ' + k.url); } } return malas; })()`);
  const rutasEnCache = (version) => ev(`caches.open('pocus-${version}').then(c => c.keys()).then(ks => ks.map(k => new URL(k.url).pathname))`);
  // Sondea hasta que no quede nada instalándose ni esperando, y devuelve el estado del activo.
  // (Fiarse de un solo `statechange` fallaba: justo tras registrar, el registro existe y aún no
  // tiene `installing`.) Tras una instalación fallida, devuelve el del activo anterior.
  const esperarWorker = async () => {
    const fin = Date.now() + 25000;
    let ultimo = 'sin-registro';
    while (Date.now() < fin) {
      try {
        ultimo = await ev(`navigator.serviceWorker.getRegistration('/pocus.html').then(r => !r ? 'sin-registro'
          : (r.installing || r.waiting) ? 'pendiente' : r.active ? r.active.state : 'nada')`);
        if (ultimo === 'activated') return ultimo;
      } catch {}
      await espera(250);
    }
    return ultimo;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });

  // ── 1. Acceso ───────────────────────────────────────────────────────────────────────────
  console.log('\n1. Pantalla de acceso');
  await navegar(`${origen}/pocus.html?ficha=${FICHA}`);
  if (!(await hasta(BLOQUEO))) inconcluso('sin código guardado, la pantalla de acceso no aparece');
  comprobar('sin código guardado se ve la pantalla de acceso con su campo', true);

  // 3 (antes de tocar nada controlado). El worker se ha registrado con esta primera carga, que
  // aún no estaba controlada: lo que haya en su caché lo ha escrito la instalación.
  // El registro se hace en `load`: hay que esperar a que exista antes de preguntar por su estado.
  if (!(await hasta(`navigator.serviceWorker.getRegistration('/pocus.html').then(r => !!r)`, 15000))) inconcluso('pocus.html no registra su worker');
  const estadoInstalacion = await esperarWorker();
  if (estadoInstalacion !== 'activated') inconcluso(`el worker del atlas no llega a activarse (${estadoInstalacion})`);
  const trasInstalar = await rutasEnCache(rev1.version);
  console.log('\n3. Núcleo, justo tras instalar (antes de pedir nada controlado)');
  for (const u of NUCLEO_MINIMO) comprobar(`en caché: ${u}`, trasInstalar.includes(u), trasInstalar);

  console.log('\n1. Pantalla de acceso (sigue)');
  await enviar('');
  await hasta(`document.getElementById('pocus-gate-error').textContent.length > 0`, 3000);
  comprobar('vacío: pide el código y no abre', await ev(`document.getElementById('pocus-gate-error').textContent === 'Escribe el código de acceso.' && ${BLOQUEO}`));
  await enviar('NO-ES-EL-CODIGO');
  await hasta(`document.getElementById('pocus-gate-error').textContent === 'Código no válido.'`, 3000);
  comprobar('código erróneo: «Código no válido.» y sigue bloqueado', await ev(`document.getElementById('pocus-gate-error').textContent === 'Código no válido.' && ${BLOQUEO} && !localStorage.getItem('pocus_auth')`));
  await ev(`window.__sinRecargar = true`);
  await enviar(`  ${codigo} `);
  comprobar('código válido (con espacios alrededor): abre el atlas en la ficha del enlace', await hasta(CON_FICHA));
  comprobar('…sin recargar la página', await ev(`window.__sinRecargar === true`));
  comprobar('…guardando solo el hash', await ev(`localStorage.getItem('pocus_auth') === ${JSON.stringify(hashPrueba)}`));
  comprobar('…y sin pedir nada al servidor con `code`', !pidioCodigo(), pedidas.filter((u) => u.includes('code')));

  // Almacenamiento del acceso bloqueado: el formulario abre igual, sin poner el código en ninguna
  // URL. Se bloquea solo la clave `pocus_auth`, como en la reproducción de Codex: el panel Informe
  // usa sessionStorage sin protegerse y, con TODO el almacenamiento bloqueado, la ficha no se pinta
  // ni con el enlace de siempre. Ese fallo es previo a la app y va aparte.
  await ev(`localStorage.clear(), true`);
  const bloqueo = await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
    const P = Storage.prototype, g = P.getItem, s = P.setItem, r = P.removeItem;
    const err = () => { throw new DOMException('bloqueado', 'SecurityError'); };
    P.getItem = function (k) { return k === 'pocus_auth' ? err() : g.apply(this, arguments); };
    P.setItem = function (k) { return k === 'pocus_auth' ? err() : s.apply(this, arguments); };
    P.removeItem = function (k) { return k === 'pocus_auth' ? err() : r.apply(this, arguments); }; })();` });
  await navegar(`${origen}/pocus.html?ficha=${FICHA}`);
  if (!(await hasta(BLOQUEO))) inconcluso('con el almacenamiento bloqueado no aparece la pantalla de acceso');
  await ev(`window.__sinRecargar = true`);
  await enviar(codigo);
  comprobar('almacenamiento bloqueado: el código abre el atlas en la ficha', await hasta(CON_FICHA));
  comprobar('…sin recargar ni navegar', await ev(`window.__sinRecargar === true`));
  comprobar('…sin pedir nada con `code` al servidor', !pidioCodigo(), pedidas.filter((u) => u.includes('code')));
  comprobar('…y sin código en la barra de direcciones', await ev(`!location.href.includes('code')`));
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: bloqueo.identifier });

  // Enlace con ?code= cuando ya hay un hash válido guardado: la barra se limpia igual.
  await navegar(`${origen}/pocus.html`);
  await hasta(BLOQUEO);
  await enviar(codigo);
  await hasta(ATLAS);
  await navegar(`${origen}/pocus.html?code=${encodeURIComponent(codigo)}&ficha=${FICHA}`);
  comprobar('enlace ?code= con hash ya guardado: abre la ficha', await hasta(CON_FICHA));
  comprobar('…y el código sale de la barra de direcciones', await ev(`!location.search.includes('code') && location.search.includes('ficha=')`));
  comprobar('ninguna caché guarda una URL con `code`', (await cachesConCodigo()).length === 0, await cachesConCodigo());

  // ── 1b. Aviso de instalación en iPhone ───────────────────────────────────────────────────
  console.log('\n1b. Aviso de instalación en iPhone');
  const UA_ORIGINAL = await ev('navigator.userAgent');
  const UA_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
  const UA_IPHONE_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1';
  const UA_ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
  const AVISO_IOS = `document.getElementById('pocus-aviso-ios')`;
  const abrirCon = async (ua) => {
    await send('Emulation.setUserAgentOverride', { userAgent: ua });
    await navegar(`${origen}/pocus.html?ficha=${FICHA}`);
    await hasta(CON_FICHA);
    await espera(300);
  };
  await ev(`localStorage.removeItem('pocus_aviso_ios'), true`);
  await abrirCon(UA_IPHONE);
  comprobar('iPhone con Safari: sale el aviso «Compartir → Añadir a pantalla de inicio»', await ev(`!!${AVISO_IOS} && /Añadir a pantalla de inicio/.test(${AVISO_IOS}.textContent) && !/ábrelo en Safari/.test(${AVISO_IOS}.textContent)`));
  comprobar('…sin tapar la ficha entera (queda abajo y cabe en la pantalla)', await ev(`(() => { const a = ${AVISO_IOS}; if (!a) return false; const r = a.getBoundingClientRect(); return r.bottom <= innerHeight && r.height < innerHeight / 3; })()`));
  await abrirCon(UA_IPHONE_CHROME);
  comprobar('iPhone con Chrome: el aviso remite a Safari', await ev(`!!${AVISO_IOS} && /ábrelo en Safari/.test(${AVISO_IOS}.textContent)`));
  await ev(`(document.getElementById('pocus-aviso-ios-cerrar') || { click() {} }).click(), true`);
  comprobar('«Entendido» lo cierra', await ev(`!${AVISO_IOS} && localStorage.getItem('pocus_aviso_ios') === 'cerrado'`));
  await abrirCon(UA_IPHONE);
  comprobar('…y no vuelve a salir', await ev(`!${AVISO_IOS}`));
  await ev(`localStorage.removeItem('pocus_aviso_ios'), true`);
  const instalada = await send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true });` });
  await abrirCon(UA_IPHONE);
  comprobar('en la app ya instalada (standalone) no sale', await ev(`!${AVISO_IOS}`));
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: instalada.identifier });
  await abrirCon(UA_ANDROID);
  comprobar('en Android no sale (allí Chrome ofrece instalar)', await ev(`!${AVISO_IOS}`));
  await send('Emulation.setUserAgentOverride', { userAgent: UA_ORIGINAL });
  await abrirCon(UA_ORIGINAL);
  comprobar('en escritorio no sale', await ev(`!${AVISO_IOS}`));

  // ── 2. Instalable ────────────────────────────────────────────────────────────────────────
  console.log('\n2. Instalable');
  if (!(await hasta(`!!navigator.serviceWorker.controller`, 10000))) inconcluso('el worker del atlas no controla la página');
  comprobar('el worker que controla es pocus-sw.js', await ev(`navigator.serviceWorker.controller.scriptURL.endsWith('/pocus-sw.js')`));
  comprobar('con ámbito /pocus.html (no invade MedCheck ni el resto del sitio)', await ev(`navigator.serviceWorker.getRegistration().then(r => r && r.scope === location.origin + '/pocus.html')`));
  const man = await send('Page.getAppManifest');
  comprobar('el manifiesto se lee sin errores', man.url.endsWith('/pocus-manifest.json') && (man.errors || []).length === 0, man.errors);
  try {
    const inst = await send('Page.getInstallabilityErrors');
    const errores = (inst.installabilityErrors || []).map((e) => e.errorId);
    comprobar('Chrome no pone pegas de instalabilidad', errores.length === 0, errores);
  } catch (e) {
    inconcluso(`Page.getInstallabilityErrors no disponible en este Chrome (${e.message})`);
  }
  const vista = await ev(`fetch(${JSON.stringify(IMAGEN)}).then(r => r.ok)`);
  comprobar('una imagen vista con red queda en la caché de imágenes', vista && (await hasta(`caches.open('pocus-media').then(c => c.match(${JSON.stringify(IMAGEN)})).then(r => !!r)`, 5000)));

  // ── 4. MedCheck ──────────────────────────────────────────────────────────────────────────
  console.log('\n4. Convivencia con MedCheck');
  const mcActivo = await ev(`navigator.serviceWorker.register('/sw.js', { scope: '/medcheck.html' }).then(r => new Promise(ok => {
    const w = r.installing || r.waiting || r.active;
    if (r.active && !r.installing && !r.waiting) return ok(true);
    w.addEventListener('statechange', () => { if (w.state === 'activated') ok(true); });
    setTimeout(() => ok(false), 15000);
  }))`);
  if (!mcActivo) inconcluso('el worker de MedCheck no llega a activarse');
  await espera(500);
  const trasMedcheck = await rutasEnCache(rev1.version);
  comprobar('tras activarse sw.js de MedCheck, el núcleo del atlas sigue entero', NUCLEO_MINIMO.every((u) => trasMedcheck.includes(u)) && trasMedcheck.length === rev1.entradas.length, trasMedcheck);
  comprobar('…y la caché de imágenes también', await ev(`caches.has('pocus-media')`));
  comprobar('la página sigue bajo el worker del atlas', await ev(`navigator.serviceWorker.controller.scriptURL.endsWith('/pocus-sw.js')`));

  // ── 5. Sin red ───────────────────────────────────────────────────────────────────────────
  console.log('\n5. Sin conexión');
  caido = true;
  comprobar('(control) el servidor está caído de verdad', await ev(`fetch('/no-existe-${Date.now()}.txt').then(r => r.status === 503, () => true)`));
  await navegar(`${origen}/pocus.html?ficha=${FICHA}`);
  comprobar('un enlace profundo abre la ficha sin red', await hasta(CON_FICHA, 20000));
  comprobar('…con la hoja compilada aplicada', await ev(`[...document.styleSheets].some(s => (s.href || '').includes('/assets/css/pocus-tailwind.css') && s.cssRules.length > 0)`));
  await hasta(`(() => { const s = document.getElementById('references-section'); return s && !s.querySelector('[data-refs-turno]'); })()`, 8000);
  const refs = await ev(`(() => { const s = document.getElementById('references-section'); return s ? { items: s.querySelectorAll('li[id^="ref-"]').length,
    error: !!s.querySelector('[data-refs-error]'), faltan: !!s.querySelector('[data-refs-faltan]') } : null; })()`);
  comprobar('…y el registro de fuentes completo', !!refs && refs.items > 0 && !refs.error && !refs.faltan, refs);
  comprobar('la imagen vista antes se sirve sin red', await ev(`fetch(${JSON.stringify(IMAGEN)}).then(r => r.ok && r.headers.get('content-type') === 'image/webp', () => false)`));
  caido = false;

  // ── 6. Red degradada ─────────────────────────────────────────────────────────────────────
  console.log('\n6. Red degradada');
  modo = 'ajeno';
  await navegar(`${origen}/pocus.html?prueba=pagina-distinta`);
  await hasta(`!!document.getElementById('ajena')`, 5000);
  comprobar('(control) con red, la navegación recibe la página ajena', await ev(`!!document.getElementById('ajena')`));
  modo = 'normal';
  caido = true;
  await navegar(`${origen}/pocus.html?ficha=${FICHA}`);
  comprobar('un 200 ajeno no sustituye la copia: sin red sigue abriendo el atlas', await hasta(CON_FICHA, 15000));
  caido = false;

  modo = '503';
  await navegar(`${origen}/pocus.html?ficha=${FICHA}`);
  comprobar('un 503 del servidor sirve la copia del atlas', await hasta(CON_FICHA, 15000));

  modo = 'cuelga';
  const t0 = Date.now();
  await navegar(`${origen}/pocus.html?ficha=${FICHA}`);
  const abrioColgada = await hasta(CON_FICHA, TIEMPO_RED_MS + 8000);
  const tarda = Date.now() - t0;
  comprobar(`una respuesta que no llega: la copia entra tras el plazo (${tarda} ms)`, abrioColgada && tarda < TIEMPO_RED_MS + 8000, tarda);
  colgadas.splice(0).forEach((r) => { try { r.socket.destroy(); } catch {} });

  modo = 'cuerpo-colgado';
  const t1 = Date.now();
  await navegar(`${origen}/pocus.html?ficha=${FICHA}`);
  const abrioCuerpo = await hasta(CON_FICHA, TIEMPO_RED_MS + 8000);
  const tardaCuerpo = Date.now() - t1;
  comprobar(`cabeceras 200 y un cuerpo que no llega: la copia entra tras el plazo (${tardaCuerpo} ms)`, abrioCuerpo && tardaCuerpo < TIEMPO_RED_MS + 8000, tardaCuerpo);
  colgadas.splice(0).forEach((r) => { try { r.socket.destroy(); } catch {} });

  modo = '404';
  await navegar(`${origen}/pocus.html?ficha=${FICHA}`);
  comprobar('un 404 se respeta (retirada deliberada): no se sirve la copia', await hasta(`!!document.getElementById('retirada')`, 6000));

  modo = 'redirige';
  await navegar(`${origen}/pocus.html?ficha=${FICHA}`);
  comprobar('una redirección del servidor se sigue (no se sirve la copia)', await hasta(`location.pathname === '/index.html'`, 8000), await ev(`location.href`).catch(() => null));
  modo = 'normal';

  // Con red y la copia disponible, la página llega comprimida y el worker la reconstruye entera.
  await navegar(`${origen}/pocus.html?ficha=${FICHA}`);
  comprobar('con red, la página comprimida (gzip) se abre bien a través del worker', await hasta(CON_FICHA, 15000));
  comprobar('…sin aviso de diseño no disponible (control)', !(await ev(`!!document.getElementById('pocus-aviso-estilos')`)));

  // Ronda 10, P2: si el navegador rechaza SOLO la hoja (SRI de otra revisión), la ficha abre pero
  // debe avisar. Se esquiva el worker en esta prueba: él serviría la hoja correcta desde el núcleo,
  // y el caso es el de una página cuya hoja no está en el núcleo.
  await send('Network.enable');
  await send('Network.setBypassServiceWorker', { bypass: true });
  modo = 'cssDistinto';
  await navegar(`${origen}/pocus.html?ficha=${FICHA}&css=1`);
  comprobar('hoja de otra revisión: la ficha abre igualmente', await hasta(CON_FICHA, 15000));
  comprobar('…el navegador rechaza la hoja (SRI) y la página avisa de que falta el diseño', await hasta(`!!document.getElementById('pocus-aviso-estilos') && ![...document.styleSheets].some(s => (s.href || '').includes('pocus-tailwind'))`, 6000));
  modo = 'normal';
  await send('Network.setBypassServiceWorker', { bypass: false });

  // ── 7. Transición entre revisiones ───────────────────────────────────────────────────────
  console.log('\n7. Transición');
  // Lo que la página CONSUME, no lo que hay en caché: su registro en memoria y su estado.
  const refsCargadas = async () => {
    await hasta(`_refsEstado !== 'cargando'`, 10000);
    return ev(`_refsEstado === 'ok' ? (('zz_prueba_rev2' in references) ? 2 : 1) : _refsEstado`);
  };
  // Revisita (ronda 9, P1): una URL abierta en la revisión 1 con la página guardable en la caché
  // HTTP. Tras instalarse la 2, volver a ella debe revalidar y dar la 2, no la 1 desde la caché.
  const REVISITA = `${origen}/pocus.html?ficha=${FICHA}&revisita=1`;
  cacheHtml = 'max-age=300';
  await navegar(REVISITA);
  await hasta(CON_FICHA);
  cacheHtml = 'no-cache';
  const pedidasRevisita = () => pedidas.filter((u) => u.includes('revisita=1')).length;
  const antesRevisita = pedidasRevisita();

  // Despliegue a medias (ronda 9, P1): página y worker de la 2, registro aún de la 1. La página
  // nueva no puede consumir el registro viejo: o el suyo, o el aviso de no disponible.
  actual = rev2;
  modo = 'mixto';
  await navegar(`${origen}/pocus.html?ficha=${FICHA}&mixto=1`);
  comprobar('despliegue a medias: abre la ficha con la página nueva', await hasta(CON_FICHA, 15000));
  comprobar('…y NO consume el registro de la otra revisión: avisa de que no está disponible', (await refsCargadas()) === 'error' && (await ev(`Object.keys(references).length === 0 && !!document.querySelector('#references-section [data-refs-error]')`)), await refsCargadas());
  await esperarWorker();
  comprobar('…la revisión 2 no se instala con un fichero que no corresponde', !(await ev(`caches.has('pocus-${rev2.version}')`)));
  modo = 'normal';
  actual = rev1;
  await navegar(`${origen}/pocus.html?ficha=${FICHA}`);
  await hasta(CON_FICHA);
  actual = rev2;
  modo = 'html500';
  const intento = await ev(`navigator.serviceWorker.getRegistration('/pocus.html').then(r => r.update()).then(() => 'ok', e => 'rechazo: ' + e.message)`);
  const estado2 = await esperarWorker();
  comprobar('revisión 2 con la página fallando: la instalación no prospera', estado2 !== 'activated' || (await ev(`caches.has('pocus-${rev2.version}')`)) === false, { intento, estado2 });
  comprobar('…no queda caché a medias de la revisión 2', !(await ev(`caches.has('pocus-${rev2.version}')`)));
  comprobar('…y la revisión 1 sigue entera', (await rutasEnCache(rev1.version)).length === rev1.entradas.length);
  modo = 'normal';
  caido = true;
  await navegar(`${origen}/pocus.html?ficha=${FICHA}`);
  comprobar('sin red abre la revisión 1', await hasta(CON_FICHA, 15000));
  comprobar('…con el registro de la revisión 1, no el de la 2', (await refsCargadas()) === 1, await refsCargadas());
  caido = false;

  await navegar(`${origen}/pocus.html?ficha=${FICHA}`);
  await hasta(CON_FICHA);
  await ev(`navigator.serviceWorker.getRegistration('/pocus.html').then(r => r.update()).catch(() => null)`);
  const estado3 = await esperarWorker();
  comprobar('revisión 2 completa: se instala', (await hasta(`caches.has('pocus-${rev2.version}')`, 20000)), estado3);
  comprobar('…y la caché de la revisión 1 se retira', await hasta(`caches.has('pocus-${rev1.version}').then(x => !x)`, 10000));
  caido = true;
  await navegar(`${origen}/pocus.html?ficha=${FICHA}`);
  comprobar('sin red abre la revisión 2', await hasta(CON_FICHA, 15000));
  comprobar('…con el registro de la revisión 2', (await refsCargadas()) === 2, await refsCargadas());
  caido = false;
  await navegar(REVISITA);
  comprobar('revisita de una URL guardada en la caché HTTP: abre la ficha', await hasta(CON_FICHA, 15000));
  comprobar('…revalidada contra el servidor, no servida desde la caché HTTP', pedidasRevisita() > antesRevisita, { antes: antesRevisita, despues: pedidasRevisita() });
  comprobar('…y con el registro de la revisión 2, la misma que la página', (await refsCargadas()) === 2, await refsCargadas());
  caido = true;
  comprobar('ninguna caché guarda una URL con `code` (final)', (await cachesConCodigo()).length === 0, await cachesConCodigo());

  limpiar();
  console.log(`\n${total - fallos.length}/${total} comprobaciones superadas`);
  if (fallos.length) {
    console.log('FALLAN:\n  - ' + fallos.join('\n  - '));
    process.exit(1);
  }
  process.exit(0);
}

main().catch((e) => inconcluso(e.stack || e.message));
