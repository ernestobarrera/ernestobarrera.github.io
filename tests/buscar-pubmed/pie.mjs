#!/usr/bin/env node
/**
 * El pie dice la fecha de los filtros que la página ha descargado de verdad, y Novedades se abre y se lee.
 *
 *   node tests/buscar-pubmed/pie.mjs [carpeta para capturas]
 *
 * Requisitos: los de constructquery.mjs, y red: usa los filtros publicados. La fecha y la versión escritas en
 * el HTML las vigila novedades.mjs; aquí se comprueba lo que solo ocurre en el navegador.
 */
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CAPTURAS = process.argv[2];
const TIPOS = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const servidor = createServer((req, res) => {
  const fichero = join(ROOT, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!fichero.startsWith(ROOT) || !existsSync(fichero) || statSync(fichero).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TIPOS[extname(fichero)] ?? 'application/octet-stream' });
  res.end(readFileSync(fichero));
});
await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
const BASE = `http://127.0.0.1:${servidor.address().port}/`;

let fallos = 0;
const comprobar = (id, ok, texto) => { if (!ok) fallos++; console.log(`  ${ok ? 'pass' : 'FAIL'}  ${id}  ${texto}`); };
const browser = await chromium.launch();
const MOVIL = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

async function abrir(pagina, { opciones = {}, gpc } = {}) {
  const page = await (await browser.newContext(opciones)).newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  await page.route(/googletagmanager|google-analytics|eutils\.ncbi/, (r) => r.abort());
  if (gpc) await page.route('**/methodology/gpc.txt', (r) => r.fulfill({ headers: { 'access-control-allow-origin': '*' }, ...gpc }));
  await page.goto(BASE + pagina);
  return { page, errores };
}
async function pie(caso) {
  const { page, errores } = await abrir('buscar-pubmed.html', caso);
  await page.evaluate(() => window.filtrosCargados);
  await page.waitForTimeout(300);
  return { page, errores, texto: (await page.locator('#pieVersion').innerText()).replace(/\s+/g, ' ') };
}
const desborda = (page) => page.evaluate(() => {
  const m = document.querySelector('main').getBoundingClientRect();
  return [...document.querySelectorAll('main *')].filter((e) => e.getBoundingClientRect().right > Math.max(m.right, innerWidth) + 1).length;
});

const [igual, cambiado, roto, novedades, novedadesMovil] = await Promise.all([
  pie({ opciones: MOVIL }),
  pie({ gpc: { status: 200, body: '(guideline[pt])' } }),
  pie({ gpc: { status: 404, body: '' } }),
  abrir('buscar-pubmed-novedades.html', { opciones: { viewport: { width: 1280, height: 900 } } }),
  abrir('buscar-pubmed-novedades.html', { opciones: MOVIL }),
]);

comprobar('P1', /^Versión [\d.]+ · Filtros del \d\d\/\d\d\/\d{4} · Novedades$/.test(igual.texto), `filtros al día: «${igual.texto}»`);
comprobar('P2', /Filtros con cambios posteriores al \d\d\/\d\d\/\d{4}/.test(cambiado.texto), `un filtro cambiado: «${cambiado.texto}»`);
comprobar('P3', /Filtros del /.test(roto.texto), `un filtro sin descargar no se da por cambiado: «${roto.texto}»`);
comprobar('P4', await igual.page.locator('#pieVersion a').getAttribute('target') === '_blank', 'Novedades se abre aparte: no se pierde la búsqueda en curso');
const { page } = novedades;
comprobar('N1', await page.locator('article[data-version]').count() > 1 && await page.locator('footer.footer').count() === 1, 'Novedades se abre con su cabecera y su pie');
comprobar('N2', !(await desborda(novedadesMovil.page)), 'Novedades cabe en el móvil');
comprobar('N3', !novedades.errores.length && !novedadesMovil.errores.length, `Novedades sin errores ${novedades.errores.join(' | ')}`);
if (CAPTURAS) {
  await igual.page.locator('#pieVersion').scrollIntoViewIfNeeded();
  await igual.page.screenshot({ path: join(CAPTURAS, 'pie-movil.png') });
  await page.screenshot({ path: join(CAPTURAS, 'novedades.png'), fullPage: true });
  await novedadesMovil.page.screenshot({ path: join(CAPTURAS, 'novedades-movil.png') });
}
await browser.close();
servidor.close();
console.log(fallos ? `${fallos} fallos` : 'Todo pasa');
process.exit(fallos ? 1 : 0);
