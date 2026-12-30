#!/usr/bin/env node
/**
 * Ninguna página con aviso de cookies cuenta visitas en Google Analytics sin permiso.
 *
 *   node tests/sitio/consentimiento.mjs [--solo=texto] [--json=salida.json]
 *
 * Requisitos: Node 18+ y Playwright con Chromium; con Playwright fuera del repo, NODE_PATH a su node_modules.
 *
 * Recorre TODAS las páginas del repositorio que cargan include.js, y además el 404 servido en una ruta
 * profunda. En cada una, con la página real en Chromium y un Google simulado que cuenta visitas:
 *   nuevo      sin decidir: el aviso se ve y no se pide nada a Google; al pulsar «Rechazar», tampoco.
 *   rechazado  con el rechazo ya guardado: nada, y el aviso no vuelve.
 *   aceptado   con la aceptación ya guardada: una visita, ni cero ni dos.
 *   aceptar    al pulsar «Aceptar»: una visita.
 *
 * QUÉ NO PRUEBA: el Google de verdad (ninguna llamada sale del equipo), las páginas sin include.js
 * (las vigila scripts/medcheck-test-analitica-consentida.mjs) ni el resto del funcionamiento de cada página:
 * las librerías externas están cortadas.
 */

import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const opcion = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3);
// Dos navegadores con cuatro visitas cada uno. Con 12 en uno solo tardaba más, no menos.
const NAVEGADORES = 2, EN_PARALELO = 4;

const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
// Como GitHub Pages: lo que no existe devuelve 404.html con código 404.
const servidor = createServer((req, res) => {
  const fichero = join(ROOT, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  const hay = fichero.startsWith(ROOT) && existsSync(fichero) && !statSync(fichero).isDirectory();
  res.writeHead(hay ? 200 : 404, { 'content-type': hay ? TIPOS[extname(fichero)] ?? 'application/octet-stream' : TIPOS['.html'] });
  res.end(readFileSync(hay ? fichero : join(ROOT, '404.html')));
});
await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
const BASE = `http://127.0.0.1:${servidor.address().port}/`;

const paginas = execFileSync('git', ['ls-files', '*.html'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n')
  .filter((f) => /<script[^>]*include\.js/.test(readFileSync(join(ROOT, f), 'utf8')))
  .concat('ruta/profunda/que-no-existe')
  .filter((f) => f.includes(opcion('solo') ?? ''));

// Hace lo que gtag.js: atiende lo encolado y lo que se encole después, y envía la visita.
const GOOGLE = `(() => {
  const atender = (a) => {
    if (a[0] !== 'config' || window['ga-disable-' + a[1]]) return;
    document.cookie = '_ga=simulada; path=/; max-age=9999';
    fetch('https://www.google-analytics.com/g/collect?en=page_view&tid=' + a[1], { mode: 'no-cors' }).catch(() => {});
  };
  const cola = (window.dataLayer = window.dataLayer || []);
  cola.forEach(atender);
  cola.push = (...x) => { x.forEach(atender); return Array.prototype.push.apply(cola, x); };
})();`;

const navegadores = await Promise.all(Array.from({ length: NAVEGADORES }, () => chromium.launch()));

async function visita(browser, pagina, decision, boton) {
  const contexto = await browser.newContext();
  const v = { scripts: 0, visitas: 0, errores: [], notas: [] };
  await contexto.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => {
    const { hostname } = new URL(r.request().url());
    if (hostname.endsWith('googletagmanager.com')) {
      v.scripts++;
      return r.fulfill({ status: 200, contentType: 'text/javascript', body: GOOGLE });
    }
    if (hostname.endsWith('google-analytics.com')) v.visitas++;
    return r.abort();
  });
  await contexto.route(/\.(png|jpe?g|webp|gif|svg|ico|mp4|woff2?)(\?|$)/, (r) => r.abort());
  if (decision) await contexto.addInitScript((d) => localStorage.setItem('cookie_consent', d), decision);
  try {
    const page = await contexto.newPage();
    page.on('pageerror', (e) => v.errores.push(e.message.split('\n')[0]));
    page.on('dialog', (d) => d.dismiss().catch(() => {}));
    await page.goto(BASE + pagina, { waitUntil: 'domcontentloaded' });
    // Sin esto, un cero no dice nada: hay que saber que el script de consentimiento ya actuó.
    await page.waitForFunction(() => document.querySelector('#banner_cookies.show') || document.getElementById('cookie-consent-hide'),
      null, { timeout: 6000 }).catch(() => v.notas.push('el script de consentimiento no actúa'));
    const aviso = () => page.evaluate(() => [...document.querySelectorAll('#banner_cookies')]
      .some((b) => { const e = getComputedStyle(b); return e.display !== 'none' && e.visibility === 'visible' && b.classList.contains('show'); }));
    await page.waitForTimeout(500);
    v.aviso = await aviso();
    v.antes = v.scripts + v.visitas;
    if (boton && v.aviso) {
      await page.click(boton, { timeout: 3000 }).catch(async () => {
        v.notas.push('el aviso está tapado: se pulsa por código');
        await page.evaluate((b) => document.querySelector(b).click(), boton);
      });
      await page.waitForTimeout(600);
      v.avisoDespues = await aviso();
    }
    v.cookies = (await contexto.cookies()).filter((c) => c.name.startsWith('_ga')).length;
  } catch (e) {
    v.notas.push('no se pudo medir: ' + e.message.split('\n')[0]);
  }
  await contexto.close();
  return v;
}

const nada = (v) => v.scripts === 0 && v.visitas === 0 && v.cookies === 0;
const CASOS = {
  nuevo: { args: [null, '#btn_cookies_rechazar'], bien: (v) => nada(v) && v.aviso && !v.avisoDespues },
  rechazado: { args: ['rechazado'], bien: (v) => nada(v) && !v.aviso },
  aceptado: { args: ['aceptado'], bien: (v) => v.visitas === 1 && v.cookies === 1 && !v.aviso },
  aceptar: { args: [null, '#btn_cookies_aceptar'], bien: (v) => v.aviso && v.antes === 0 && v.visitas === 1 && v.cookies === 1 && !v.avisoDespues },
};

const tareas = paginas.flatMap((p) => Object.keys(CASOS).map((caso) => ({ p, caso })));
const resultado = {};
await Promise.all(Array.from({ length: NAVEGADORES * EN_PARALELO }, async (_, i) => {
  for (let t; (t = tareas.shift());) {
    const v = await visita(navegadores[i % NAVEGADORES], t.p, ...CASOS[t.caso].args);
    const grave = v.notas.some((n) => !n.startsWith('el aviso está tapado'));
    (resultado[t.p] ??= {})[t.caso] = { ok: !grave && CASOS[t.caso].bien(v), ...v };
  }
}));
await Promise.all(navegadores.map((b) => b.close()));
servidor.close();

let fallan = 0;
for (const p of paginas) {
  const malos = Object.keys(CASOS).filter((c) => !resultado[p][c].ok);
  const notas = [...new Set(Object.values(resultado[p]).flatMap((v) => v.notas))];
  if (malos.length) fallan++;
  console.log(`  ${malos.length ? 'FAIL' : 'pass'}  ${p}` + malos.map((c) => {
    const v = resultado[p][c];
    return `\n          ${c}: visitas ${v.visitas}, peticiones ${v.scripts}, cookies ${v.cookies}, aviso ${v.aviso}`;
  }).join('') + (notas.length ? `\n          nota: ${notas.join('; ')}` : ''));
}
if (opcion('json')) writeFileSync(opcion('json'), JSON.stringify(resultado, null, 1));
console.log(`\n${paginas.length} páginas x ${Object.keys(CASOS).length} casos: ${paginas.length - fallan} bien / ${fallan} con fallos`);
// Una lista vacía o corta no es un aprobado.
if (!opcion('solo') && paginas.length < 60) { console.log(`FAIL: se esperaban al menos 60 páginas`); fallan++; }
process.exit(fallan ? 1 : 0);
