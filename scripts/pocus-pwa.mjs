#!/usr/bin/env node
/**
 * pocus-pwa.mjs — guardián de la versión del núcleo de la app del atlas POCUS (pocus-sw.js).
 *
 * Nació el 07/12/2026 con la ronda 8 de Codex: el worker guardaba cada fichero del núcleo por
 * separado y podía acabar con la página de una revisión y las referencias de otra. Ahora el núcleo
 * se instala entero y comprobando la huella de cada fichero, y este script es quien las calcula:
 *
 *   1. Fija en pocus.html el `?v=<huella>` de la hoja compilada y del registro de fuentes, para que
 *      cada página pida exactamente los suyos.
 *   2. Escribe en pocus-sw.js, entre <nucleo> y </nucleo>, la lista del núcleo con la SHA-256 de
 *      cada fichero y una VERSION derivada de todas ellas. Cualquier cambio de contenido del núcleo
 *      cambia la VERSION, y con ella los bytes del worker: el navegador instala la versión nueva.
 *
 *   node scripts/pocus-pwa.mjs              comprueba; exit 1 si algo no corresponde (no publicar)
 *   node scripts/pocus-pwa.mjs --escribir   lo deja al día
 *
 * Orden al publicar un cambio del atlas: primero `pocus-tailwind.mjs --escribir` si cambian clases,
 * después este con --escribir. La huella de pocus.html se calcula con sus `?v=` ya fijados.
 *
 * Contrato de tres estados: 0 al día · 1 desfasado · 2 inconcluso (falta un fichero, marcas rotas).
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import process from 'process';

const RAIZ = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HTML = path.join(RAIZ, 'pocus.html');
const SW = path.join(RAIZ, 'pocus-sw.js');

// Recursos que pocus.html pide con ?v=. La huella corta va en la URL.
export const VERSIONADOS = ['/assets/css/pocus-tailwind.css', '/assets/data/pocus-refs.json'];
// El núcleo: lo mínimo para abrir el atlas sin red. pocus.html va primero.
export const NUCLEO_BASE = [
  '/pocus.html',
  ...VERSIONADOS,
  '/pocus-manifest.json',
  '/assets/icons/pocus-favicon.ico',
  '/assets/icons/pocus-apple-touch-icon-180.png',
  '/assets/icons/pocus-icon-192.png',
  '/assets/icons/pocus-icon-512.png',
  '/assets/icons/pocus-icon-maskable-512.png',
];

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const ABRE = '// <nucleo>';
const CIERRA = '// </nucleo>';

/**
 * Calcula el estado esperado a partir de los contenidos. `leer(ruta)` devuelve el Buffer de una
 * ruta del sitio; se inyecta para que el banco pueda construir revisiones en memoria.
 * Devuelve { html, sw } con los textos que corresponden.
 */
export function construir(htmlTexto, swTexto, leer) {
  let html = htmlTexto;
  // Cada recurso versionado se pide con su `?v=<huella corta>` y con `integrity` (SRI, ronda 9 de
  // Codex, P1): el navegador rechaza un contenido que no sea exactamente el de esa huella, venga de
  // la red, de la caché HTTP o del worker. Así la página nunca consume la hoja o el registro de
  // otra revisión: o los suyos, o el aviso de recurso no disponible.
  const sri = (buf) => 'sha256-' + crypto.createHash('sha256').update(buf).digest('base64');
  const PATRONES = {
    '/assets/css/pocus-tailwind.css': {
      re: /href="assets\/css\/pocus-tailwind\.css(?:\?v=[0-9a-f]*)?"(?: integrity="[^"]*")?/g,
      poner: (v, i) => `href="assets/css/pocus-tailwind.css?v=${v}" integrity="${i}"`,
    },
    '/assets/data/pocus-refs.json': {
      re: /fetch\("assets\/data\/pocus-refs\.json(?:\?v=[0-9a-f]*)?"(?:, \{ integrity: "[^"]*" \})?\)/g,
      poner: (v, i) => `fetch("assets/data/pocus-refs.json?v=${v}", { integrity: "${i}" })`,
    },
  };
  for (const ruta of VERSIONADOS) {
    const { re, poner } = PATRONES[ruta];
    const n = (html.match(re) || []).length;
    if (n !== 1) throw new Error(`pocus.html debe pedir ${ruta} exactamente una vez (veo ${n})`);
    const buf = leer(ruta);
    html = html.replace(re, poner(sha(buf).slice(0, 10), sri(buf)));
  }
  const entradas = NUCLEO_BASE.map((ruta) => {
    const buf = ruta === '/pocus.html' ? Buffer.from(html, 'utf8') : leer(ruta);
    const url = VERSIONADOS.includes(ruta) ? `${ruta}?v=${sha(buf).slice(0, 10)}` : ruta;
    return { url, sha256: sha(buf) };
  });
  const version = sha(entradas.map((e) => e.url + ' ' + e.sha256).join('\n')).slice(0, 12);
  const bloque = `${ABRE} — generado por scripts/pocus-pwa.mjs; no editar a mano\n` +
    `const VERSION = '${version}';\n` +
    `const NUCLEO = [\n${entradas.map((e) => `    { url: '${e.url}', sha256: '${e.sha256}' },`).join('\n')}\n];\n` +
    CIERRA;
  const i = swTexto.indexOf(ABRE);
  const j = swTexto.indexOf(CIERRA);
  if (i < 0 || j < i) throw new Error('pocus-sw.js no tiene las marcas <nucleo> … </nucleo>');
  const sw = swTexto.slice(0, i) + bloque + swTexto.slice(j + CIERRA.length);
  return { html, sw, version, entradas };
}

function principal() {
  const escribir = process.argv.includes('--escribir');
  const inconcluso = (m) => { console.log(`INCONCLUSO: ${m}`); process.exit(2); };
  const leer = (ruta) => {
    const f = path.join(RAIZ, '.' + ruta);
    if (!fs.existsSync(f)) inconcluso(`falta ${ruta}`);
    return fs.readFileSync(f);
  };
  let r;
  const html = fs.readFileSync(HTML, 'utf8');
  const sw = fs.readFileSync(SW, 'utf8');
  try { r = construir(html, sw, leer); } catch (e) { inconcluso(e.message); }
  const htmlOk = r.html === html;
  const swOk = r.sw === sw;
  if (escribir) {
    if (!htmlOk) fs.writeFileSync(HTML, r.html);
    if (!swOk) fs.writeFileSync(SW, r.sw);
    console.log(`${htmlOk && swOk ? 'Ya estaba al día' : 'Escrito'}: núcleo ${r.version} (${r.entradas.length} ficheros)`);
    process.exit(0);
  }
  console.log(`  ${htmlOk ? 'ok' : 'FALLA'}  pocus.html pide la hoja y el registro con la huella de su contenido`);
  console.log(`  ${swOk ? 'ok' : 'FALLA'}  pocus-sw.js lleva las huellas del núcleo actual (versión ${r.version})`);
  if (htmlOk && swOk) { console.log('Todas pasan.'); process.exit(0); }
  console.log('Desfasado: node scripts/pocus-pwa.mjs --escribir');
  process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) principal();
