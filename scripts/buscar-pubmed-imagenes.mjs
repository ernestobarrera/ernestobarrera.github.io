#!/usr/bin/env node
/**
 * Hace las imágenes que enseñan buscar-pubmed.html fuera de la propia página, con la página de verdad:
 *
 *   node scripts/buscar-pubmed-imagenes.mjs
 *
 *   compartir-X.Y.jpg         la de WhatsApp, X y demás al pegar el enlace (og:image)
 *   movil-N.jpg, ordenador.jpg   las de la ventana de instalar de Android y del ordenador (manifiesto)
 *
 * Se lanza a mano cuando cambia el aspecto de la página. Las redes guardan la imagen por su dirección: si cambia la
 * de compartir, súbele el número en NOMBRE y en las etiquetas de la página. Necesita red (filtros y cifras reales) y
 * Playwright, como las pruebas. tests/buscar-pubmed/app.mjs comprueba tamaños y pesos.
 */
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { escribir } from './buscar-pubmed-pwa.mjs';

const NOMBRE = 'compartir-4.14.jpg';
const { chromium } = createRequire(import.meta.url)('playwright');
const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..'), SALIDA = join(RAIZ, 'assets/buscar-pubmed/imagenes');
const TIPOS = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png' };
const INTER = '/assets/fuentes/inter-v21/inter.css';

escribir(); // La página pide las copias con huella
const servidor = createServer((req, res) => {
  const ruta = decodeURIComponent(new URL(req.url, 'http://x').pathname), fichero = join(RAIZ, normalize(ruta));
  if (ruta === '/vacia.html') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!DOCTYPE html>'); }
  if (!fichero.startsWith(RAIZ) || !existsSync(fichero) || statSync(fichero).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TIPOS[extname(fichero)] ?? 'application/octet-stream' });
  res.end(readFileSync(fichero));
});
await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
const BASE = `http://127.0.0.1:${servidor.address().port}`;
const navegador = await chromium.launch();

async function abrir(opciones) {
  const contexto = await navegador.newContext({ serviceWorkers: 'block', colorScheme: 'light', ...opciones });
  await contexto.route(/google/, (r) => r.abort());
  await contexto.addInitScript(() => localStorage.setItem('cookie_consent', 'rechazado'));
  const page = await contexto.newPage();
  await page.goto(BASE + '/buscar-pubmed.html');
  await page.evaluate(() => window.filtrosCargados);
  await page.addStyleTag({ content: '*{caret-color:transparent!important} .kofi-fab,#toastContainer{display:none!important}' });
  return page;
}
const conCifra = (page) => page.waitForFunction(() => /^[\d.]+ (resultado|artículo)/.test(document.getElementById('persistentSearchCountText').textContent), null, { timeout: 10000 }).catch(async (e) => { throw new Error('sin cifra: ' + await page.textContent('#persistentSearchCountText'), { cause: e }); });
const foto = (page, nombre) => page.screenshot({ path: join(SALIDA, nombre), type: 'jpeg', quality: 82 });

try {
  const movil = await abrir({ viewport: { width: 412, height: 824 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await foto(movil, 'movil-1.jpg');
  await movil.click('#vistas #vistasBanco');
  await movil.waitForSelector('dialog.banco[open]');
  await movil.waitForTimeout(3500); // Las cifras llegan poco a poco
  await foto(movil, 'movil-4.jpg');
  await movil.click('#bancoCerrar');
  await movil.click('#ejemplos button');
  await conCifra(movil);
  await movil.waitForTimeout(600);
  await foto(movil, 'movil-3.jpg');
  const telefono = (await movil.screenshot({ type: 'png' })).toString('base64');
  await movil.click('#vistas [data-ir=filtros]');
  await movil.waitForTimeout(400);
  await foto(movil, 'movil-2.jpg');

  const ancha = await abrir({ viewport: { width: 1280, height: 800 } });
  await ancha.click('#ejemplos button');
  await conCifra(ancha);
  await ancha.evaluate(() => scrollTo({ top: document.querySelector('.app-cabecera').offsetTop - 12, behavior: 'instant' }));
  await ancha.waitForTimeout(2500);
  await foto(ancha, 'ordenador.jpg');

  const cartel = await (await navegador.newContext({ viewport: { width: 1200, height: 630 } })).newPage();
  await cartel.goto(BASE + '/vacia.html');
  await cartel.setContent(`<!DOCTYPE html><link rel="stylesheet" href="${INTER}"><style>
    body { position: relative; box-sizing: border-box; width: 1200px; height: 630px; margin: 0; padding: 62px 64px; overflow: hidden; background: linear-gradient(120deg, #0c2f4a, #0369a1); color: #fff; font-family: Inter, sans-serif; }
    header { display: flex; align-items: center; gap: 22px; font-size: 34px; font-weight: 600; }
    header img { width: 84px; border-radius: 20px; box-shadow: 0 0 0 2px #ffffff40; }
    h1 { width: 660px; margin: 42px 0 30px; font-size: 68px; line-height: 1.08; letter-spacing: -0.025em; }
    ul { margin: 0; padding: 0; list-style: none; font-size: 31px; line-height: 1.55; }
    li::before { content: ""; display: inline-block; width: 12px; height: 12px; margin-right: 18px; background: #fbbf24; border-radius: 50%; vertical-align: 4px; }
    .telefono { position: absolute; top: 46px; right: 76px; width: 340px; border: 10px solid #0b1626; border-radius: 42px; box-shadow: 0 24px 60px #0008; }
  </style><header><img src="/assets/icons/buscar-pubmed-icon-192.png">Filtros PubMed</header>
  <h1>De la duda en consulta a PubMed</h1>
  <ul><li>Más de 250 preguntas ya preparadas</li><li>Más de 100 filtros y especialidades</li><li>Gratis, sin registro y en español</li></ul>
  <img class="telefono" src="data:image/png;base64,${telefono}">`);
  await cartel.evaluate(() => Promise.all([document.fonts.load('600 34px Inter'), document.fonts.load('700 68px Inter'), ...[...document.images].map((i) => i.decode())]));
  await foto(cartel, NOMBRE);
} finally {
  await navegador.close();
  servidor.close();
}
escribir();
