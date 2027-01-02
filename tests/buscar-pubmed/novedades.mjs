#!/usr/bin/env node
/**
 * Ningún cambio de buscar-pubmed se publica sin subir la versión y decirlo en Novedades.
 *
 *   node tests/buscar-pubmed/novedades.mjs                   versión, pie y sello (sin red)
 *   node tests/buscar-pubmed/novedades.mjs --filtros         los filtros publicados son los que constan en Novedades
 *   node tests/buscar-pubmed/novedades.mjs --sellar          tras añadir la versión en buscar-pubmed-novedades.html
 *   node tests/buscar-pubmed/novedades.mjs --sellar-filtros  tras añadir el cambio de filtros en esa página
 *
 * buscar-pubmed-novedades.html es la fuente: de ella salen la versión y la fecha del pie. novedades-sello.json
 * guarda la huella de los ficheros propios de la página; si cambian, la prueba falla hasta que se selle, y
 * no se deja sellar otro contenido con un número que ya está en origin/main.
 *
 * Qué cifra sube:
 *   X  la misma selección compone otra consulta, o deja de abrirse un enlace o una búsqueda guardada
 *   Y  algo nuevo o distinto a la vista
 *   Z  arreglo que no cambia lo que se busca (4.2.1)
 *
 * QUÉ NO PRUEBA: que la nota diga la verdad ni que el número elegido sea el que toca (X, Y o Z). Tampoco
 * vigila lo común a todo el sitio (main.css, include.js, cabecera y pie generales).
 *
 * Salida: 0 pasa, 1 falla, 2 no se ha podido comprobar.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { calcular, escribir as escribirHuellas } from '../../scripts/buscar-pubmed-pwa.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PAGINA = 'buscar-pubmed.html';
const NOVEDADES = 'buscar-pubmed-novedades.html';
const SELLO = 'tests/buscar-pubmed/novedades-sello.json';
const PIE = /<p class="pie-version"[\s\S]*?<\/p>/;
const leerDisco = (f) => readFileSync(join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');

// La misma cuenta que enlace-buscar-pubmed.js: la página compara con ella los filtros que descarga.
function huella(texto) {
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) h = Math.imul(h ^ texto.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

const compara = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number));
  return x[0] - y[0] || x[1] - y[1] || (x[2] ?? 0) - (y[2] ?? 0);
};
const fechaCorta = (iso) => iso.split('-').reverse().join('/');

// Ficheros que solo usa esta página: los que carga y no son comunes al sitio.
function propios(leer) {
  const copias = [...leer(PAGINA).matchAll(/\/assets\/buscar-pubmed\/([\w-]+)\.[0-9a-f]{10}\.(js|css)"/g)];
  return [...new Set(copias.map((m) => `assets/buscar-pubmed/fuente/${m[1]}.${m[2]}`))].sort();
}
// El pie queda fuera: lleva la versión y la fecha de los filtros, que tienen su propia comprobación.
const huellaPagina = (leer) =>
  huella([PAGINA, ...propios(leer)].map((f) => f + '\n' + leer(f).replace(PIE, '')).join('\n'));

const versiones = (leer) =>
  [...leer(NOVEDADES).matchAll(/<article data-version="([^"]*)" data-fecha="([^"]*)">([\s\S]*?)<\/article>/g)]
    .map(([, version, fecha, texto]) => ({ version, fecha, texto }));
const fechasFiltros = (leer) => [...leer(NOVEDADES).matchAll(/<article data-filtros="([^"]*)">/g)].map((m) => m[1]);

function revisar(leer) {
  const fallos = [];
  const sello = JSON.parse(leer(SELLO));
  const v = versiones(leer);
  const f = fechasFiltros(leer);
  const pie = PIE.exec(leer(PAGINA))?.[0] ?? '';
  const fechaValida = (x) => /^\d{4}-\d{2}-\d{2}$/.test(x) && !Number.isNaN(Date.parse(x));

  if (v.length < 2 || f.length < 2) return [`${NOVEDADES}: no se leen las versiones o los cambios de filtros`];
  if (v.length !== (leer(NOVEDADES).match(/<article data-version/g) ?? []).length) fallos.push('hay un <article data-version> mal formado');
  v.forEach((x, i) => {
    if (!/^\d+\.\d+(\.[1-9]\d*)?$/.test(x.version)) fallos.push(`versión «${x.version}»: formato X.Y o X.Y.Z`);
    if (!fechaValida(x.fecha)) fallos.push(`versión ${x.version}: fecha «${x.fecha}»`);
    if (!x.texto.includes(`<h3>${x.version} · `)) fallos.push(`versión ${x.version}: su título dice otro número`);
    if (i < v.length - 1 && !x.texto.includes('¿Cambian tus búsquedas anteriores?')) fallos.push(`versión ${x.version}: falta «¿Cambian tus búsquedas anteriores?»`);
    if (i && compara(v[i - 1].version, x.version) <= 0) fallos.push(`versión ${x.version}: debe ir en orden, la más nueva arriba`);
    if (i && v[i - 1].fecha < x.fecha) fallos.push(`versión ${v[i - 1].version}: fecha anterior a la de ${x.version}`);
  });
  f.forEach((x, i) => {
    if (!fechaValida(x) || (i && f[i - 1] <= x)) fallos.push(`cambio de filtros «${x}»: fecha no válida o fuera de orden`);
  });
  if (!pie.includes(`Versión ${v[0].version} ·`)) fallos.push(`el pie no dice «Versión ${v[0].version}»`);
  if (!pie.includes(`Filtros del ${fechaCorta(f[0])}`)) fallos.push(`el pie no dice «Filtros del ${fechaCorta(f[0])}»`);
  if (!pie.includes(`href="${NOVEDADES}"`)) fallos.push(`el pie no enlaza a ${NOVEDADES}`);
  if (!pie.includes(`data-filtros="${sello.filtros.huella}"`)) fallos.push('la huella de filtros del pie no es la del sello');
  if (sello.filtros.fecha !== f[0]) fallos.push('los filtros sellados son de otra fecha: usa --sellar-filtros');
  if (sello.version !== v[0].version) fallos.push(`sellada la ${sello.version} y Novedades va por la ${v[0].version}: usa --sellar`);
  if (sello.pagina !== huellaPagina(leer)) fallos.push(`${PAGINA} o sus ficheros han cambiado: añade la versión en ${NOVEDADES} y usa --sellar`);
  return fallos;
}

// Los filtros tal como los compone la página (cargarFiltros). Lanza si falta alguno: con un hueco no se concluye.
async function filtrosPublicados(html) {
  const bloque = /var categories = \{([\s\S]*?)\n\s*\};/.exec(html)?.[1];
  if (!bloque) throw new Error('no se encuentran las categorías en la página');
  const rutas = [...bloque.matchAll(/(\w+):\s*\[([\s\S]*?)\]/g)]
    .flatMap(([, cat, ids]) => [...ids.matchAll(/"([^"]+)"/g)].map((m) => [m[1], cat]));
  const pares = await Promise.all(rutas.map(async ([id, cat]) => {
    const r = await fetch(`https://ernestobarrera.github.io/pubmed-filters/filters/${cat}/${id}.txt`);
    if (!r.ok) throw new Error(`${id}: HTTP ${r.status}`);
    const texto = (await r.text()).split('@@@FILTER_METADATA@@@')[0]
      .split('\n').filter((l) => l.trim() && !l.trim().startsWith('#')).join(' ').trim();
    return [id, huella(texto)];
  }));
  if (pares.length < 100) throw new Error(`solo se han encontrado ${pares.length} filtros`);
  return Object.fromEntries(pares.sort(([a], [b]) => (a < b ? -1 : 1)));
}
const huellaFiltros = (cada) => huella(Object.entries(cada).map(([id, h]) => id + ':' + h).join('\n'));

const escribirSello = (s) => writeFileSync(join(ROOT, SELLO), JSON.stringify(s, null, 1) + '\n');
const escribirPagina = (html) => writeFileSync(join(ROOT, PAGINA), html);
const modo = process.argv[2];

if (modo === '--sellar') {
  escribirHuellas(); // Los nombres con huella forman parte de la página que se sella
  const nueva = versiones(leerDisco)[0].version;
  const pagina = huellaPagina(leerDisco);
  let publicado = null;
  try {
    publicado = JSON.parse(execFileSync('git', ['show', `origin/main:${SELLO}`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  } catch { /* la primera vez no hay sello publicado */ }
  if (publicado && publicado.pagina !== pagina && compara(nueva, publicado.version) <= 0) {
    console.error(`La ${publicado.version} ya está publicada con otro contenido: añade en ${NOVEDADES} una versión posterior.`);
    process.exit(1);
  }
  const sello = JSON.parse(leerDisco(SELLO));
  escribirPagina(leerDisco(PAGINA).replace(PIE, (p) => p.replace(/Versión [\d.]+/, `Versión ${nueva}`)));
  escribirSello({ ...sello, version: nueva, pagina });
  escribirHuellas(); // Y el service worker lleva la huella de la página, que acaba de cambiar de pie
  console.log(`Sellada la versión ${nueva}.`);
} else if (modo === '--sellar-filtros') {
  const fecha = fechasFiltros(leerDisco)[0];
  const cada = await filtrosPublicados(leerDisco(PAGINA));
  const h = huellaFiltros(cada);
  const sello = JSON.parse(leerDisco(SELLO));
  if (sello.filtros.huella && sello.filtros.huella !== h && sello.filtros.fecha === fecha) {
    console.error(`Los filtros han cambiado y Novedades sigue en ${fecha}: añade antes el cambio.`);
    process.exit(1);
  }
  escribirPagina(leerDisco(PAGINA).replace(PIE, (p) => p
    .replace(/data-filtros="[^"]*"/, `data-filtros="${h}"`)
    .replace(/Filtros del [\d/]+/, `Filtros del ${fechaCorta(fecha)}`)));
  escribirSello({ ...sello, filtros: { fecha, huella: h, cada } });
  escribirHuellas();
  console.log(`Sellados ${Object.keys(cada).length} filtros con fecha ${fecha}.`);
} else if (modo === '--filtros') {
  const sello = JSON.parse(leerDisco(SELLO)).filtros;
  let cada;
  try { cada = await filtrosPublicados(leerDisco(PAGINA)); } catch (e) {
    console.error(`INCONCLUSO: ${e.message}`);
    process.exit(2);
  }
  const distintos = [...new Set([...Object.keys(cada), ...Object.keys(sello.cada)])].filter((id) => cada[id] !== sello.cada[id]);
  if (distintos.length) {
    console.error(`FALLO: ${distintos.length} filtros han cambiado desde ${sello.fecha} y no constan en ${NOVEDADES}: ${distintos.join(', ')}`);
    process.exit(1);
  }
  console.log(`OK: los ${Object.keys(cada).length} filtros publicados son los de ${sello.fecha}.`);
} else if (modo) {
  console.error(`Opción desconocida: ${modo}`);
  process.exit(2);
} else {
  const fallos = revisar(leerDisco);
  const { desfasados } = calcular();
  if (desfasados.length) fallos.push(`huellas de la app sin poner al día (${desfasados.join(', ')}): usa --sellar`);

  // El vigilante tiene que ver los fallos que vigila; si no, su verde no significa nada.
  const con = (cual, cambio) => (f) => (f === cual ? cambio(leerDisco(f)) : leerDisco(f));
  const actual = versiones(leerDisco)[0].version;
  const trampas = {
    'cambio en la página sin sellar': con(PAGINA, (t) => t.replace('</main>', '<p>x</p></main>')),
    'cambio en un script propio': con('assets/buscar-pubmed/fuente/enlace-buscar-pubmed.js', (t) => t + ' '),
    'cambio en la hoja de estilo propia': con('assets/buscar-pubmed/fuente/buscar-pubmed.css', (t) => t + ' '),
    'pie con otra versión': con(PAGINA, (t) => t.replace(`Versión ${actual} ·`, 'Versión 0.9 ·')),
    'versión nueva sin sellar': con(NOVEDADES, (t) => t.replaceAll(actual, '99.0')),
    'versión sin decir si cambia lo anterior': con(NOVEDADES, (t) => t.replace('¿Cambian tus búsquedas anteriores?', '')),
    'versiones desordenadas': con(NOVEDADES, (t) => t.replaceAll('"2.0"', '"9.0"').replace('<h3>2.0', '<h3>9.0')),
    'cambio de filtros sin sellar': con(NOVEDADES, (t) => t.replace(/data-filtros="[^"]*"/, 'data-filtros="2099-01-01"')),
  };
  for (const [nombre, leer] of Object.entries(trampas)) {
    if (!revisar(leer).length) fallos.push(`la prueba no detecta: ${nombre}`);
  }
  if (fallos.length) {
    console.error(fallos.map((x) => 'FALLO: ' + x).join('\n'));
    process.exit(1);
  }
  console.log(`OK: versión ${actual}, ${propios(leerDisco).length + 1} ficheros sellados y ${Object.keys(trampas).length} trampas detectadas.`);
}
