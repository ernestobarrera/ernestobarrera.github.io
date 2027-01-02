#!/usr/bin/env node
/**
 * Genera los ficheros que publica la app buscar-pubmed.html y pone al día sus huellas.
 *
 *   node scripts/buscar-pubmed-pwa.mjs              comprueba
 *   node scripts/buscar-pubmed-pwa.mjs --escribir   los escribe (hace falta para ver en local un cambio)
 *
 * 1. Las hojas y los scripts se editan en assets/buscar-pubmed/fuente/. De cada uno sale una copia con la huella de su
 *    contenido en el nombre, y las páginas piden esa. GitHub Pages no mira lo que va detrás de «?» y guarda cada
 *    fichero diez minutos: con «?v=», recién publicada una versión podían juntarse la página de una y el script de otra.
 * 2. Se conservan las copias que pide la versión publicada (origin/main): quien tenga aún esa página las necesita.
 * 3. buscar-pubmed-sw.js lleva entre <nucleo> y </nucleo> la lista de lo que guarda. Si algo propio cambia,
 *    cambia la versión y el navegador instala la nueva.
 *
 * Lo común del sitio (main.css, cabecera, pie, iconos) va sin huella a propósito: lo cambian otras páginas, y no
 * deben poder romper esta ni tener que acordarse de ella.
 *
 * `novedades.mjs --sellar` ya lo ejecuta. Salida: 0 al día, 1 desfasado, 2 no se ha podido comprobar.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGINA = '/buscar-pubmed.html', SW = '/buscar-pubmed-sw.js', CARPETA = '/assets/buscar-pubmed/';
const PAGINAS = [PAGINA, '/buscar-pubmed-tips.html', '/buscar-pubmed-novedades.html'];
const SUELTOS = ['/buscar-pubmed-manifest.json', '/assets/icons/buscar-pubmed-icon-192.png', '/assets/icons/buscar-pubmed-icon-512.png',
  '/assets/icons/buscar-pubmed-icon-maskable-512.png', '/assets/icons/buscar-pubmed-apple-touch-icon-180.png'];
const COMUNES_FIJOS = ['/assets/components/header.html', '/assets/components/footer.html', '/assets/images/avatar_cabecera.png',
  '/assets/fuentes/fontawesome-6.7.1/webfonts/fa-solid-900.woff2', '/assets/fuentes/fontawesome-6.7.1/webfonts/fa-brands-400.woff2'];
const COMUN = /(?:src|href)="(\/assets\/(?:js|css|fuentes)\/[^"?]+)"/g;
const COPIA = /\/assets\/buscar-pubmed\/([\w-]+)\.[0-9a-f]{10}\.(js|css)/g;

// Con los finales de línea de git, que es como se publica
const texto = (ruta) => (existsSync(join(RAIZ, ruta)) ? readFileSync(join(RAIZ, ruta), 'utf8').replace(/\r\n/g, '\n') : null);
const datos = (ruta) => (/\.(png|woff2)$/.test(ruta) ? readFileSync(join(RAIZ, ruta)) : Buffer.from(texto(ruta)));
const sha = (d) => createHash('sha256').update(d).digest('hex');

export function calcular() {
  const nuevos = new Map();
  const copiaDe = (nombre, ext) => {
    const fuente = `${CARPETA}fuente/${nombre}.${ext}`, t = texto(fuente);
    if (t === null) throw new Error('No existe: ' + fuente);
    const ruta = `${CARPETA}${nombre}.${sha(t).slice(0, 10)}.${ext}`;
    nuevos.set(ruta, t);
    return ruta;
  };
  const paginas = PAGINAS.map((p) => [p, texto(p).replace(COPIA, (_, nombre, ext) => copiaDe(nombre, ext))]);
  for (const [p, t] of paginas) {
    if (/(?:src|href)="[^"]*buscar-pubmed\/fuente\//.test(t)) throw new Error(`${p} pide un fichero de fuente/ y no su copia con huella`);
    nuevos.set(p, t);
  }
  const html = nuevos.get(PAGINA);
  const propios = [{ url: PAGINA, sha256: sha(html) },
    ...[...new Set([...html.matchAll(COPIA)].map((m) => m[0]))].map((r) => ({ url: r, sha256: sha(nuevos.get(r)) })),
    ...SUELTOS.map((r) => ({ url: r, sha256: sha(datos(r)) }))];
  const comunes = [...new Set([...html.matchAll(COMUN)].map((m) => m[1])), ...COMUNES_FIJOS];
  const faltan = comunes.filter((r) => !existsSync(join(RAIZ, r)));
  if (faltan.length) throw new Error('No existe: ' + faltan.join(', '));
  const version = sha(JSON.stringify([propios, comunes])).slice(0, 12);
  const sw = texto(SW), marcas = /\/\/ <nucleo>[\s\S]*?\/\/ <\/nucleo>/;
  if (!marcas.test(sw)) throw new Error(`${SW} no tiene las marcas <nucleo> … </nucleo>`);
  nuevos.set(SW, sw.replace(marcas, () => `// <nucleo>
const VERSION = '${version}';
const PROPIOS = [
${propios.map((p) => `  { url: '${p.url}', sha256: '${p.sha256}' },`).join('\n')}
];
const COMUNES = [
${comunes.map((c) => `  '${c}',`).join('\n')}
];
// </nucleo>`));
  return { version, nuevos, desfasados: [...nuevos].filter(([r, t]) => t !== texto(r)).map(([r]) => r) };
}

// Las copias que pide la versión publicada, o null si no se puede saber
export function publicadas() {
  try {
    return PAGINAS.flatMap((p) => execFileSync('git', ['show', 'origin/main:' + p.slice(1)], { cwd: RAIZ, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).match(COPIA) ?? []);
  } catch {
    return null;
  }
}
export function escribir() {
  const r = calcular();
  for (const ruta of r.desfasados) writeFileSync(join(RAIZ, ruta), r.nuevos.get(ruta));
  const antes = publicadas();
  if (antes) {
    for (const f of readdirSync(join(RAIZ, CARPETA))) {
      const ruta = CARPETA + f;
      if (ruta.replace(COPIA, '') === '' && !r.nuevos.has(ruta) && !antes.includes(ruta)) rmSync(join(RAIZ, ruta));
    }
  }
  return r;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { version, desfasados } = process.argv.includes('--escribir') ? { ...escribir(), desfasados: [] } : calcular();
    console.log(desfasados.length ? `Desfasado: ${desfasados.join(', ')}. Ejecuta node scripts/buscar-pubmed-pwa.mjs --escribir` : `Al día: ${version}`);
    process.exitCode = desfasados.length ? 1 : 0;
  } catch (e) {
    console.log(`INCONCLUSO: ${e.message}`);
    process.exitCode = 2;
  }
}
