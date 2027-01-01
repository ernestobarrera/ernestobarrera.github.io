#!/usr/bin/env node
/**
 * Cada filtro se descarga una sola vez y todo lo que lo usa ve lo mismo.
 *
 *   node tests/buscar-pubmed/descargas.mjs
 *
 * Requisitos: los de constructquery.mjs.
 *
 * QUÉ PRUEBA, con la página real en Chromium:
 *   D. Una petición por fichero de filtro. Antes la página y los contadores los pedían por separado.
 *   F. Un fallo pasajero se reintenta una vez y el filtro entra. Uno permanente se pide dos veces y no más,
 *      queda marcado en su botón y no impide usar los contadores.
 *   C. Los contadores cuentan el mismo texto que entra en la consulta, también al cambiar S/E.
 *   T. Las fichas conservan sus avisos (nota de MBE, límite de fecha), también al cambiar S/E.
 *
 * QUÉ NO PRUEBA: el contenido de los filtros ni el tiempo de carga. Los filtros son cadenas ficticias,
 * tippy es un sustituto mínimo y ninguna llamada sale del equipo.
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

let pasan = 0, fallos = 0;
const comprobar = (id, ok, texto) => { ok ? pasan++ : fallos++; console.log(`  ${ok ? 'pass' : 'FAIL'}  ${id}  ${texto}`); };

const PASAJERO = 'gpc', PERMANENTE = 'nursing';
const pedidos = {}, contadas = [];
const browser = await chromium.launch();
const page = await browser.newPage();
await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
await page.route('**/pubmed-filters/filters/**', (r) => {
  const id = r.request().url().split('/').pop().replace(/\.txt$/, '');
  pedidos[id] = (pedidos[id] ?? 0) + 1;
  if (id === PERMANENTE || (id === PASAJERO && pedidos[id] === 1)) return r.fulfill({ status: 503, body: '' });
  const fecha = id === 'ai_especifico' ? ' AND ("2022/01/01"[PDAT] : "2090/12/31"[PDAT])' : '';
  r.fulfill({ status: 200, contentType: 'text/plain', body: `# comentario\n(${id}[tw]\n\nOR ${id}2[tw])${fecha}\n@@@FILTER_METADATA@@@\n{"validation":{"reference":"Ref ${id}"}}` });
});
await page.route('**/eutils.ncbi.nlm.nih.gov/**', (r) => {
  contadas.push(new URLSearchParams(r.request().postData() ?? new URL(r.request().url()).search).get('term'));
  r.fulfill({ status: 200, contentType: 'application/json', body: '{"esearchresult":{"count":"1"}}' });
});
await page.addInitScript(() => {
  localStorage.setItem('tutorial_visto_v3', 'true');
});
await page.goto(`http://127.0.0.1:${servidor.address().port}/buscar-pubmed.html`);
const listo = await page.waitForFunction(() => { const b = document.getElementById('toggleCountersBtn'); return b && !b.disabled; }, null, { timeout: 15000 }).then(() => true, () => false);
await page.waitForTimeout(500); // Una segunda tanda de peticiones, si la hubiera, ya habría salido

// Las fichas, como las abre una persona: con «Detalles de los filtros» puesto, pulsar un filtro
const ficha = async (s) => {
  await page.click(s);
  const r = await page.evaluate(() => ({ texto: document.getElementById('fichaTexto').innerHTML, activos: window.estadoBusqueda().activos.size }));
  await page.click('#fichaCerrar');
  return r;
};
await page.click('#infoModeToggle');
const fichas = { mbe: await ficha('[data-type="mbe"]'), aiS: await ficha('[data-base="ai"] .filtro-nombre') };
const { ids, malos, marcado, tras } = await page.evaluate(([PERMANENTE]) => {
  const $ = (s) => document.querySelector(s);
  const ids = Object.values(window.categories).flat();
  const malos = [];
  const limpio = (id) => `(${id}[tw] OR ${id}2[tw])`;
  document.querySelectorAll('.filter-button').forEach((b) => {
    const id = b.dataset.base ? window.idDeVersion(b, 'sensible') : b.dataset.type;
    if (id !== PERMANENTE && (b.dataset.query !== window.filterMap[id] || !b.dataset.query.startsWith(limpio(id)))) malos.push(id);
  });
  const e = $('[data-base="ai"] input[value="especifico"]');
  e.checked = true; e.dispatchEvent(new Event('change', { bubbles: true }));
  return { ids, malos, marcado: $(`[data-type="${PERMANENTE}"]`).classList.contains('filter-failed'),
    tras: { igual: $('[data-base="ai"]').dataset.query === window.filterMap.ai_especifico } };
}, [PERMANENTE]);

const repetidos = ids.filter((id) => ![PASAJERO, PERMANENTE].includes(id) && pedidos[id] !== 1);
comprobar('D1', ids.length === 121 && !repetidos.length, `${ids.length} filtros, ${repetidos.length} pedidos un número de veces distinto de una`);
comprobar('F1', pedidos[PASAJERO] === 2 && await page.evaluate((id) => !!window.filterMap[id] && !window.filtrosFallidos.has(id), PASAJERO), `fallo pasajero: ${pedidos[PASAJERO]} peticiones y el filtro entra`);
comprobar('F2', pedidos[PERMANENTE] === 2 && marcado && await page.evaluate((id) => window.filtrosFallidos.has(id), PERMANENTE), `fallo permanente: ${pedidos[PERMANENTE]} peticiones y botón marcado`);
comprobar('F3', listo, 'los contadores se habilitan aunque falte un filtro');
comprobar('C1', !malos.length, `botones cuyo texto a contar difiere del que entra en la consulta: ${malos.length}${malos.length ? ' (' + malos.slice(0, 3).join(', ') + '…)' : ''}`);
comprobar('C2', tras.igual, 'al pasar a E se cuenta la versión E');
fichas.aiE = await ficha('[data-base="ai"] .filtro-nombre');
comprobar('T0', Object.values(fichas).every((f) => f.activos === 0), 'leer una ficha no activa el filtro');
comprobar('T1', /mencionan la medicina/.test(fichas.mbe.texto), 'la ficha de MBE conserva su nota');
comprobar('T2', !/propio límite/.test(fichas.aiS.texto) && /propio límite de fecha/.test(fichas.aiE.texto), 'la ficha avisa del límite de fecha al pasar a E');

// Con los contadores a la vista y un término escrito, lo que se manda a contar es lo que se lanzaría.
await page.evaluate(() => {
  document.getElementById('toggleCountersBtn').click();
  const t = document.getElementById('searchTerm'); t.value = 'asthma'; t.dispatchEvent(new Event('input', { bubbles: true }));
});
const llega = async (texto) => { for (let i = 0; i < 60; i++) { if (contadas.some((q) => q?.includes(texto))) return true; await page.waitForTimeout(100); } return false; };
comprobar('C3', await llega('(mbe[tw] OR mbe2[tw])'), 'el recuento de un botón usa el filtro descargado por la página');

await browser.close();
servidor.close();
console.log(`\n  ${pasan} pasan, ${fallos} fallan`);
process.exit(fallos ? 1 : 0);
