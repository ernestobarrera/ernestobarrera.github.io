#!/usr/bin/env node
/**
 * Lanza las pruebas de buscar-pubmed. Es lo que ejecuta el CI (.github/workflows/buscar-pubmed.yml) en cada
 * publicación, y lo mismo que se pasa en casa antes de publicar.
 *
 *   node tests/buscar-pubmed/todas.mjs                 todas las que no dependen de PubMed
 *   node tests/buscar-pubmed/todas.mjs --tanda 1/2     la mitad, para repartirlas entre dos equipos
 *   node tests/buscar-pubmed/todas.mjs banco enlace    solo esas
 *
 * Van de dos en dos: con tres a la vez, las que esperan un tiempo fijo fallaban sin motivo. No se repite la
 * que falla: un fallo que se arregla solo también hay que mirarlo.
 *
 * Toda prueba de esta carpeta tiene que estar en una de las dos listas. Si aparece una sin apuntar, esto falla:
 * así una prueba nueva no se queda sin ejecutar sin que nadie se entere.
 *
 * Salida: 0 pasan todas, 1 falla alguna, 2 falta Playwright u otra cosa para poder probar.
 */
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = dirname(fileURLToPath(import.meta.url));

// De más a menos larga, para que el reparto salga equilibrado.
const AUTOMATICAS = [
  'banco', 'analisis', 'frase', 'historial', 'constructquery', 'cifras', 'primer-minuto', 'enlace',
  'panorama', 'rediseno', 'app', 'consentimiento', 'pantalla', 'descargas', 'idioma',
];
const APARTE = {
  'novedades': 'tiene su propio trabajo en el CI: compara con la versión publicada',
  'composicion-real': 'descarga los filtros publicados: va en el trabajo «filtros» del CI',
  'banco-real': 'cuenta en PubMed real: a mano, al cambiar preguntas del banco',
  'limite-enlace': 'mide el límite de PubMed en vivo: a mano',
  'pie': 'compara con los filtros publicados: va en el trabajo «filtros» del CI',
  'todas': 'es este lanzador',
};
const MAXIMO_MS = 5 * 60 * 1000;

const argumentos = process.argv.slice(2);
const tanda = argumentos.includes('--tanda') ? argumentos[argumentos.indexOf('--tanda') + 1] : '1/1';
const pedidas = argumentos.filter((a, i) => !a.startsWith('--') && argumentos[i - 1] !== '--tanda');
const reparto = /^([1-9]\d*)\/([1-9]\d*)$/.exec(tanda ?? '');
if (!reparto || Number(reparto[1]) > Number(reparto[2])) {
  console.error(`--tanda tiene que ser como 1/2 (ha llegado «${tanda}»)`);
  process.exit(2);
}

const enDisco = readdirSync(AQUI).filter((f) => f.endsWith('.mjs')).map((f) => f.slice(0, -4));
const sinApuntar = enDisco.filter((t) => !AUTOMATICAS.includes(t) && !(t in APARTE));
const sinFichero = [...AUTOMATICAS, ...Object.keys(APARTE), ...pedidas].filter((t) => !enDisco.includes(t));
if (sinApuntar.length || sinFichero.length) {
  if (sinApuntar.length) console.error(`Sin apuntar en todas.mjs: ${sinApuntar.join(', ')}`);
  if (sinFichero.length) console.error(`No existe: ${sinFichero.join(', ')}`);
  process.exit(1);
}
try {
  createRequire(import.meta.url).resolve('playwright');
} catch {
  console.error('Falta Playwright: npm install --no-save playwright, o NODE_PATH a un node_modules que lo tenga.');
  process.exit(2);
}

const [, parte, partes] = reparto.map(Number);
const cola = pedidas.length ? pedidas : AUTOMATICAS.filter((_, i) => i % partes === parte - 1);
const fallidas = [];

function lanzar(prueba) {
  return new Promise((ok) => {
    const inicio = Date.now();
    const hijo = spawn(process.execPath, [join(AQUI, prueba + '.mjs')], { env: process.env });
    let salida = '', agotada = false;
    hijo.stdout.on('data', (d) => { salida += d; });
    hijo.stderr.on('data', (d) => { salida += d; });
    const tope = setTimeout(() => { agotada = true; hijo.kill(); }, MAXIMO_MS);
    hijo.on('error', (e) => { salida += e.message; });
    hijo.on('close', (codigo) => {
      clearTimeout(tope);
      const bien = codigo === 0 && !agotada;
      const resumen = salida.trim().split('\n').at(-1).trim();
      console.log(`${bien ? 'pasa ' : 'FALLA'}  ${prueba} · ${Math.round((Date.now() - inicio) / 1000)} s · ${agotada ? 'no ha terminado a tiempo' : resumen}`);
      if (!bien) {
        fallidas.push(prueba);
        console.log(salida.trim().split('\n').map((l) => '       ' + l).join('\n'));
      }
      ok();
    });
  });
}
async function carril() {
  while (cola.length) await lanzar(cola.shift());
}
await Promise.all([carril(), carril()]);

console.log(fallidas.length ? `\nFallan: ${fallidas.join(', ')}` : '\nPasan todas.');
process.exit(fallidas.length ? 1 : 0);
