#!/usr/bin/env node
/**
 * pocus-test-pwa.mjs — el atlas POCUS como app instalable (PWA), en un Chrome real.
 *
 * Nació el 06/12/2026 con la PWA del atlas (pocus-manifest.json + pocus-sw.js). Comprueba lo que
 * un usuario necesita de la app y lo que nadie vería hasta que fallase en su móvil:
 *   1. Pantalla de acceso con campo: un código erróneo no abre; el bueno abre y queda guardado.
 *      (En iPhone la app instalada no comparte localStorage con Safari: sin campo, no se entra.)
 *   2. Chrome no pone pegas de instalabilidad al manifiesto, y el worker del atlas controla
 *      la página con ámbito /pocus.html.
 *   3. El núcleo está precacheado.
 *   4. Registrar el worker de MedCheck (sw.js, mismo origen) NO vacía la caché del atlas. Hasta
 *      el 06/12 sw.js borraba al activarse toda caché que no fuera la suya.
 *   5. Con el servidor caído, un enlace profundo (?ficha=…) abre la ficha entera, con su
 *      registro de fuentes y la imagen que ya se había visto con red.
 *
 * Sirve el repo en local con el gate intacto, salvo un código de prueba (aleatorio, solo en
 * memoria) añadido a la lista de hashes válidos. «Sin red» se simula tirando el servidor: así
 * falla también el fetch del service worker, que la emulación de red de DevTools no alcanza.
 *
 * Contrato de tres estados, igual que pocus-test-ux.mjs:
 *   0  todas las aserciones pasan · 1  alguna falla · 2  inconcluso (sin Chrome, no arranca…)
 *
 *   node scripts/pocus-test-pwa.mjs
 *   CHROME_PATH=/ruta/a/chrome node scripts/pocus-test-pwa.mjs
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import crypto from 'crypto';
import process from 'process';
import { spawn } from 'child_process';

const RAIZ = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HTML = path.join(RAIZ, 'pocus.html');
const SW = path.join(RAIZ, 'pocus-sw.js');
const FICHA = 'aneurisma-de-aorta-abdominal-aaa';
const IMAGEN = '/assets/pocus/media/aaa-trombo-mural.webp';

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

async function main() {
  if (!fs.existsSync(HTML) || !fs.existsSync(SW)) inconcluso('falta pocus.html o pocus-sw.js');
  if (typeof WebSocket === 'undefined') inconcluso(`este Node (${process.version}) no trae WebSocket; hace falta Node 22 o superior`);
  if (!CHROME) inconcluso('no encuentro Chrome, Chromium ni Edge; indica la ruta con CHROME_PATH');

  const original = fs.readFileSync(HTML, 'utf8');
  if (!original.includes(LISTA_HASHES)) inconcluso(`no encuentro «${LISTA_HASHES}» en pocus.html`);
  const codigo = 'PRUEBA-PWA-' + crypto.randomBytes(6).toString('hex');
  const hashPrueba = crypto.createHash('sha256').update(codigo).digest('hex');
  const servida = original.replace(LISTA_HASHES, `${LISTA_HASHES}\n        "${hashPrueba}",`);

  // El NUCLEO se lee del propio worker: si alguien añade un fichero que no existe, cae aquí.
  const swTexto = fs.readFileSync(SW, 'utf8');
  const nucleo = [...(swTexto.match(/const NUCLEO = \[([\s\S]*?)\];/) || [, ''])[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const version = (swTexto.match(/const VERSION = '([^']+)'/) || [])[1];
  if (!nucleo.length || !version) inconcluso('no sé leer NUCLEO o VERSION de pocus-sw.js');
  nucleo.unshift('/pocus.html');
  for (const u of [...new Set(nucleo)]) comprobar(`el núcleo existe en el repo: ${u}`, fs.existsSync(path.join(RAIZ, '.' + u)));

  let caido = false;
  servidor = http.createServer((req, res) => {
    if (caido) return req.socket.destroy();
    const ruta = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const f = path.resolve(RAIZ, '.' + ruta);
    if (!f.startsWith(RAIZ) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
      res.writeHead(404);
      return res.end();
    }
    const cuerpo = ruta === '/pocus.html' ? servida : fs.readFileSync(f);
    res.writeHead(200, { 'content-type': TIPOS[path.extname(f)] || 'application/octet-stream' });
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
  const send = (method, params = {}) => new Promise((ok, ko) => {
    const i = ++id;
    pendientes.set(i, { ok, ko });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
    return r.result.value;
  };
  const hasta = async (expr, ms = 15000) => {
    for (let t = 0; t < ms; t += 200) {
      try { if (await ev(expr)) return true; } catch {}
      await espera(200);
    }
    return false;
  };
  const ATLAS = `!document.documentElement.classList.contains('pocus-gate-pending') && !!document.querySelector('header') && !document.getElementById('pocus-gate-form')`;
  const BLOQUEO = `!!document.getElementById('pocus-gate-form')`;

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });

  // ── 1. Pantalla de acceso con campo ──────────────────────────────────────────────────────
  console.log('\n1. Pantalla de acceso');
  await send('Page.navigate', { url: `${origen}/pocus.html` });
  if (!(await hasta(BLOQUEO))) inconcluso('sin código guardado, la pantalla de acceso no aparece');
  comprobar('sin código guardado se ve la pantalla de acceso con su campo', true);
  const enviar = (valor) => ev(`(() => { const c = document.getElementById('pocus-gate-codigo'); c.value = ${JSON.stringify(valor)}; document.getElementById('pocus-gate-form').requestSubmit(); return true; })()`);
  await enviar('');
  await hasta(`document.getElementById('pocus-gate-error').textContent.length > 0`, 3000);
  comprobar('vacío: pide el código y no abre', await ev(`document.getElementById('pocus-gate-error').textContent === 'Escribe el código de acceso.' && ${BLOQUEO}`));
  await enviar('NO-ES-EL-CODIGO');
  await hasta(`document.getElementById('pocus-gate-error').textContent === 'Código no válido.'`, 3000);
  comprobar('código erróneo: «Código no válido.» y sigue bloqueado', await ev(`document.getElementById('pocus-gate-error').textContent === 'Código no válido.' && ${BLOQUEO} && !localStorage.getItem('pocus_auth')`));
  await enviar(`  ${codigo} `);
  comprobar('código válido (con espacios alrededor): abre el atlas', await hasta(ATLAS));
  comprobar('…y lo deja guardado como hash, nunca en claro', await ev(`localStorage.getItem('pocus_auth') === ${JSON.stringify(hashPrueba)}`));
  comprobar('…sin dejar el código en la URL', await ev(`!location.href.includes('PRUEBA-PWA')`));

  // ── 2. Manifiesto e instalabilidad, worker del atlas ─────────────────────────────────────
  console.log('\n2. Instalable');
  const controla = await hasta(`!!navigator.serviceWorker.controller`, 20000);
  if (!controla) inconcluso('el service worker del atlas no llega a controlar la página');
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

  // ── 3. Núcleo precacheado ────────────────────────────────────────────────────────────────
  console.log('\n3. Precaché');
  const enCache = await ev(`caches.open('pocus-${version}').then(c => c.keys()).then(ks => ks.map(k => new URL(k.url).pathname))`);
  for (const u of [...new Set(nucleo)]) comprobar(`en caché: ${u}`, enCache.includes(u));
  // Una imagen vista con red se guarda para después.
  const vista = await ev(`fetch(${JSON.stringify(IMAGEN)}).then(r => r.ok)`);
  await espera(500);
  comprobar('una imagen vista con red queda en caché', vista && (await ev(`caches.open('pocus-${version}').then(c => c.match(${JSON.stringify(IMAGEN)})).then(r => !!r)`)));

  // ── 4. MedCheck no vacía la caché del atlas ──────────────────────────────────────────────
  console.log('\n4. Convivencia con MedCheck');
  const mcActivo = await ev(`navigator.serviceWorker.register('/sw.js', { scope: '/medcheck.html' }).then(r => new Promise(ok => {
    const w = r.installing || r.waiting || r.active;
    if (r.active && !r.installing && !r.waiting) return ok(true);
    w.addEventListener('statechange', () => { if (w.state === 'activated') ok(true); });
    setTimeout(() => ok(false), 15000);
  }))`);
  if (!mcActivo) inconcluso('el worker de MedCheck no llega a activarse');
  await espera(500);
  comprobar('tras activarse sw.js de MedCheck, la caché del atlas sigue ahí', await ev(`caches.has('pocus-${version}')`));
  comprobar('…y conserva el núcleo', await ev(`caches.open('pocus-${version}').then(c => c.match('/pocus.html')).then(r => !!r)`));
  comprobar('la página sigue bajo el worker del atlas, no el de MedCheck', await ev(`navigator.serviceWorker.controller.scriptURL.endsWith('/pocus-sw.js')`));

  // ── 5. Sin red ───────────────────────────────────────────────────────────────────────────
  console.log('\n5. Sin conexión');
  caido = true;
  comprobar('(control) el servidor está caído de verdad', await ev(`fetch('/no-existe-${Date.now()}.txt').then(r => r.status === 503, () => true)`));
  await send('Page.navigate', { url: `${origen}/pocus.html?ficha=${FICHA}` });
  comprobar('un enlace profundo abre el atlas sin red', await hasta(ATLAS + ` && document.querySelectorAll('.content-card').length > 0`, 20000));
  comprobar('…con la ficha pedida pintada', await hasta(`/Aneurisma de Aorta Abdominal/.test(document.getElementById('content-area').textContent)`, 8000));
  comprobar('…y la hoja de estilos compilada aplicada', await ev(`[...document.styleSheets].some(s => (s.href || '').endsWith('/assets/css/pocus-tailwind.css') && s.cssRules.length > 0)`));
  // Misma medida que el banco UX: lista con entradas, sin aviso de error, de faltan ni turno pendiente.
  await hasta(`(() => { const s = document.getElementById('references-section'); return s && !s.querySelector('[data-refs-turno]'); })()`, 8000);
  const refs = await ev(`(() => { const s = document.getElementById('references-section'); return s ? { items: s.querySelectorAll('li[id^="ref-"]').length,
    error: !!s.querySelector('[data-refs-error]'), faltan: !!s.querySelector('[data-refs-faltan]'), turno: !!s.querySelector('[data-refs-turno]') } : null; })()`);
  comprobar('…y el registro de fuentes servido desde caché, completo', !!refs && refs.items > 0 && !refs.error && !refs.faltan && !refs.turno, refs);
  comprobar('la imagen vista antes se sirve sin red', await ev(`fetch(${JSON.stringify(IMAGEN)}).then(r => r.ok && r.headers.get('content-type') === 'image/webp', () => false)`));

  limpiar();
  console.log(`\n${total - fallos.length}/${total} comprobaciones superadas`);
  if (fallos.length) {
    console.log('FALLAN:\n  - ' + fallos.join('\n  - '));
    process.exit(1);
  }
  process.exit(0);
}

main().catch((e) => inconcluso(e.stack || e.message));
