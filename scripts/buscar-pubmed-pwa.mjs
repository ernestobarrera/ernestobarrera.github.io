#!/usr/bin/env node
/**
 * Pone al día las huellas de la app buscar-pubmed.html.
 *
 *   node scripts/buscar-pubmed-pwa.mjs              comprueba
 *   node scripts/buscar-pubmed-pwa.mjs --escribir   las escribe
 *
 * 1. Cada hoja y cada script propio se pide con ?v=<huella de su contenido>, también desde los consejos y las
 *    novedades. Sustituye a las fechas a mano: ya no se puede olvidar una.
 * 2. buscar-pubmed-sw.js lleva entre <nucleo> y </nucleo> la lista de lo que guarda. Si algo propio cambia,
 *    cambia la versión y el navegador instala la nueva.
 * 3. La página y disposicion-buscar-pubmed.js llevan la misma edición, la huella de todo lo propio: así se nota si
 *    el navegador ha juntado una página guardada con scripts de otra versión.
 *
 * Lo común del sitio (main.css, cabecera, pie, iconos) va sin huella a propósito: lo cambian otras páginas, y no
 * deben poder romper esta ni tener que acordarse de ella.
 *
 * `novedades.mjs --sellar` ya lo ejecuta. Salida: 0 al día, 1 desfasado, 2 no se ha podido comprobar.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGINA = '/buscar-pubmed.html', SW = '/buscar-pubmed-sw.js';
const PAGINAS = [PAGINA, '/buscar-pubmed-tips.html', '/buscar-pubmed-novedades.html'];
const SUELTOS = ['/buscar-pubmed-manifest.json', '/assets/icons/buscar-pubmed-icon-192.png', '/assets/icons/buscar-pubmed-icon-512.png',
  '/assets/icons/buscar-pubmed-icon-maskable-512.png', '/assets/icons/buscar-pubmed-apple-touch-icon-180.png'];
const COMUNES_FIJOS = ['/assets/components/header.html', '/assets/components/footer.html', '/assets/images/avatar_cabecera.png',
  '/assets/fuentes/fontawesome-6.7.1/webfonts/fa-solid-900.woff2', '/assets/fuentes/fontawesome-6.7.1/webfonts/fa-brands-400.woff2'];
const PROPIO = /buscar-pubmed|api-key-manager/;
const CON_EDICION = '/assets/js/disposicion-buscar-pubmed.js', EDICION = /(const EDICION = "|data-edicion=")[^"]*"/;
const RECURSO = /((?:src|href)=")(\/assets\/(?:js|css|fuentes)\/[^"?]+)(?:\?v=[^"]*)?"/g;

// Con los finales de línea de git, que es como se publica
const texto = (ruta) => readFileSync(join(RAIZ, ruta), 'utf8').replace(/\r\n/g, '\n');
const enDisco = (ruta) => (/\.(png|woff2)$/.test(ruta) ? readFileSync(join(RAIZ, ruta)) : Buffer.from(texto(ruta)));
const sha = (d) => createHash('sha256').update(d).digest('hex');

export function calcular() {
  const nuevos = new Map();
  for (const r of [PAGINA, CON_EDICION]) if (!EDICION.test(texto(r))) throw new Error(`${r} no lleva la edición`);
  const suyos = [...new Set([...texto(PAGINA).matchAll(RECURSO)].map((m) => m[2]).filter((r) => PROPIO.test(r)))].sort();
  const edicion = sha(JSON.stringify(suyos.map((r) => [r, sha(texto(r).replace(EDICION, ''))]))).slice(0, 10);
  const conEdicion = (t) => t.replace(EDICION, (_, antes) => `${antes}${edicion}"`);
  nuevos.set(CON_EDICION, conEdicion(texto(CON_EDICION)));
  const datos = (ruta) => (nuevos.has(ruta) ? Buffer.from(nuevos.get(ruta)) : enDisco(ruta));
  const conVersion = (ruta) => `${ruta}?v=${sha(datos(ruta)).slice(0, 10)}`;
  for (const p of PAGINAS) {
    nuevos.set(p, (p === PAGINA ? conEdicion(texto(p)) : texto(p)).replace(RECURSO, (todo, antes, ruta) => (PROPIO.test(ruta) ? `${antes}${conVersion(ruta)}"` : todo)));
  }
  const recursos = [...new Set([...nuevos.get(PAGINA).matchAll(RECURSO)].map((m) => m[2]))];
  const propios = [{ url: PAGINA, sha256: sha(nuevos.get(PAGINA)) },
    ...recursos.filter((r) => PROPIO.test(r)).map((r) => ({ url: conVersion(r), sha256: sha(datos(r)) })),
    ...SUELTOS.map((r) => ({ url: r, sha256: sha(datos(r)) }))];
  const comunes = [...recursos.filter((r) => !PROPIO.test(r)), ...COMUNES_FIJOS];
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
export function escribir() {
  const r = calcular();
  for (const ruta of r.desfasados) writeFileSync(join(RAIZ, ruta), r.nuevos.get(ruta));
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
