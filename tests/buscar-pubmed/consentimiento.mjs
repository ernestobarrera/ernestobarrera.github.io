#!/usr/bin/env node
/**
 * Google Analytics solo se carga en buscar-pubmed.html si se aceptan las cookies.
 *
 *   node tests/buscar-pubmed/consentimiento.mjs
 *
 * Requisitos: los de constructquery.mjs (Node 18+ y Playwright con Chromium; con Playwright global,
 * NODE_PATH="$(npm root -g)").
 *
 * QUÉ PRUEBA, con la página real en Chromium y un Google simulado que cuenta visitas y deja cookie:
 *   C1. Sin decidir: el aviso se ve y no se pide nada a Google.
 *   C2. Con el rechazo ya guardado: nada, y el aviso no vuelve.
 *   C3. Con la aceptación ya guardada: una visita, ni cero ni dos.
 *   C4. Pulsar «Rechazar»: nada, tampoco al recargar.
 *   C5. Pulsar «Aceptar»: una visita en el momento y otra al recargar.
 *   C6. Retirar la aceptación desde otra pestaña: la abierta se queda sin cookies y recargarla no cuenta.
 *
 * QUÉ NO PRUEBA: el Google de verdad (ninguna llamada sale del equipo) ni las demás páginas del sitio.
 */

import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TIPOS = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const servidor = createServer((req, res) => {
  const fichero = join(ROOT, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!fichero.startsWith(ROOT) || !existsSync(fichero) || statSync(fichero).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TIPOS[extname(fichero)] ?? 'application/octet-stream' });
  res.end(readFileSync(fichero));
});
await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
const PAGINA = `http://127.0.0.1:${servidor.address().port}/buscar-pubmed.html`;

let pasan = 0, fallos = 0;
const comprobar = (id, ok, texto) => { ok ? pasan++ : fallos++; console.log(`  ${ok ? 'pass' : 'FAIL'}  ${id}  ${texto}`); };

// Hace lo que gtag.js: atiende lo encolado y lo que se encole después, deja cookie y envía la visita.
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

const browser = await chromium.launch();

async function visitante(decision) {
  const contexto = await browser.newContext();
  const v = { contexto, scripts: 0, visitas: 0 };
  await contexto.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => {
    const { hostname } = new URL(r.request().url());
    if (hostname.endsWith('googletagmanager.com')) {
      v.scripts++;
      return r.fulfill({ status: 200, contentType: 'text/javascript', body: GOOGLE });
    }
    if (hostname.endsWith('google-analytics.com')) v.visitas++;
    return r.abort();
  });
  await contexto.addInitScript(() => localStorage.setItem('tutorial_visto_v3', 'true'));
  if (decision) {
    await contexto.addInitScript((d) => { localStorage.getItem('cookie_consent') ?? localStorage.setItem('cookie_consent', d); }, decision);
  }
  v.page = await contexto.newPage();
  v.asentar = async () => {
    // El script de consentimiento es el último en llegar: hasta que aplica la decisión no hay nada que medir.
    await v.page.waitForFunction(() => document.getElementById('banner_cookies')
      && (document.getElementById('banner_cookies').classList.contains('show') || document.getElementById('cookie-consent-hide')), null, { timeout: 15000 });
    await v.page.waitForTimeout(800);
  };
  v.cookies = async () => (await contexto.cookies()).filter((c) => c.name.startsWith('_ga')).length;
  v.aviso = () => v.page.evaluate(() => {
    const b = document.getElementById('banner_cookies');
    return !!b && getComputedStyle(b).display !== 'none' && getComputedStyle(b).visibility === 'visible';
  });
  v.resumen = async () => `peticiones ${v.scripts}, visitas ${v.visitas}, cookies ${await v.cookies()}, aviso ${await v.aviso() ? 'visible' : 'oculto'}`;
  v.nada = async () => v.scripts === 0 && v.visitas === 0 && await v.cookies() === 0;
  await v.page.goto(PAGINA);
  await v.asentar();
  return v;
}

{
  const v = await visitante(null);
  comprobar('C1', await v.nada() && await v.aviso(), `sin decidir: ${await v.resumen()}`);
  await v.contexto.close();
}
{
  const v = await visitante('rechazado');
  comprobar('C2', await v.nada() && !await v.aviso(), `rechazo guardado: ${await v.resumen()}`);
  await v.contexto.close();
}
{
  const v = await visitante('aceptado');
  comprobar('C3', v.visitas === 1 && await v.cookies() === 1 && !await v.aviso(), `aceptación guardada: ${await v.resumen()}`);
  await v.contexto.close();
}
{
  const v = await visitante(null);
  await v.page.click('#btn_cookies_rechazar');
  await v.page.waitForTimeout(800);
  comprobar('C4a', await v.nada() && !await v.aviso(), `al pulsar Rechazar: ${await v.resumen()}`);
  await v.page.reload();
  await v.asentar();
  comprobar('C4b', await v.nada() && !await v.aviso(), `y al recargar: ${await v.resumen()}`);
  await v.contexto.close();
}
{
  const v = await visitante(null);
  await v.page.click('#btn_cookies_aceptar');
  await v.page.waitForTimeout(800);
  comprobar('C5a', v.visitas === 1 && await v.cookies() === 1 && !await v.aviso(), `al pulsar Aceptar: ${await v.resumen()}`);
  await v.page.reload();
  await v.asentar();
  comprobar('C5b', v.visitas === 2 && !await v.aviso(), `y al recargar, una más: ${await v.resumen()}`);

  // C6 sigue con el mismo visitante, que ya aceptó.
  const otra = await v.contexto.newPage();
  await otra.goto(new URL('/politica-cookies.html', PAGINA).href);
  // Esa pestaña también cuenta su visita: si llegara después de retirar, volvería a dejar la cookie y no se mediría esto
  for (let i = 0; i < 50 && v.visitas < 3; i++) await otra.waitForTimeout(100);
  await otra.evaluate(() => localStorage.setItem('cookie_consent', 'rechazado'));
  // El aviso entre pestañas no tiene plazo: se espera a que ocurra, no un tiempo fijo que con el equipo cargado no basta
  for (let i = 0; i < 50 && await v.cookies(); i++) await v.page.waitForTimeout(100);
  const trasRetirar = await v.cookies();
  await otra.close();
  const antes = v.visitas;
  await v.page.reload();
  await v.asentar();
  comprobar('C6', trasRetirar === 0 && v.visitas === antes && await v.cookies() === 0,
    `retirada desde otra pestaña: cookies ${trasRetirar}; al recargar, ${v.visitas - antes} visitas`);
  await v.contexto.close();
}

await browser.close();
servidor.close();
console.log(`\n${pasan} pass / ${fallos} fail`);
process.exit(fallos ? 1 : 0);
