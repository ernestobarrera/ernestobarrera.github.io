#!/usr/bin/env node
/**
 * pocus-tailwind.mjs — genera y vigila el CSS de Tailwind compilado del atlas POCUS.
 *
 * Nació el 05/12/2026. Hasta entonces el atlas cargaba Tailwind con el Play CDN
 * (cdn.tailwindcss.com): 123 KB gzip de JavaScript que cada visitante descargaba y ejecutaba en
 * cada carga, y que Tailwind reserva para desarrollo («not intended for production»). Ahora la
 * hoja se compila una vez con el ejecutable autónomo oficial, FIJADO en v3.4.17 (la versión que
 * servía el CDN, para que el CSS sea el mismo), y se sirve como assets/css/pocus-tailwind.css.
 *
 * El riesgo que deja: que pocus.html use una clase de Tailwind que la hoja compilada no tiene, y
 * se vea mal sin que nada falle. Este script lo vigila recompilando y comparando byte a byte.
 *
 * Contrato de tres estados, igual que los demás bancos del atlas:
 *   0  la hoja publicada es exactamente la que sale de compilar pocus.html hoy
 *   1  difiere: falta regenerarla (node scripts/pocus-tailwind.mjs --escribir)
 *   2  inconcluso: no hay ejecutable de Tailwind v3.4.17, o no compila. No poder mirar no aprueba.
 *
 *   node scripts/pocus-tailwind.mjs              comprueba
 *   node scripts/pocus-tailwind.mjs --escribir   regenera la hoja
 *
 * El ejecutable no va en el repo (40 MB). Se busca en TAILWIND_BIN o en
 * %LOCALAPPDATA%/tailwindcss/3.4.17/tailwindcss.exe. Se descarga de la release oficial:
 *   https://github.com/tailwindlabs/tailwindcss/releases/download/v3.4.17/tailwindcss-windows-x64.exe
 * (40.023.844 bytes; SHA-256 67f1c5e3f5a03406a7bf5badf5ada09b79f3ae78ec43450c15f7e983068da346,
 * medido el 05/12/2026: la release de 2024 no publica huella ni el binario va firmado).
 *
 * La lista de clases forzadas (safelist) sale de los `color: "…"` de pocusData, porque la
 * tarjeta de cada ficha construye `text-${app.color}-600` en tiempo de ejecución y Tailwind no
 * puede verla al leer el HTML. Un color nuevo en una ficha entra solo al regenerar.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import process from 'process';
import { spawnSync } from 'child_process';

const VERSION = '3.4.17';
const RAIZ = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HTML = path.join(RAIZ, 'pocus.html');
const SALIDA = path.join(RAIZ, 'assets', 'css', 'pocus-tailwind.css');
const CABECERA = `/* Tailwind CSS v${VERSION} (MIT) compilado para pocus.html por scripts/pocus-tailwind.mjs. No editar a mano: regenerar con «node scripts/pocus-tailwind.mjs --escribir». */\n`;
const ESCRIBIR = process.argv.includes('--escribir');

const inconcluso = (msg) => { console.log(`INCONCLUSO: ${msg}`); process.exit(2); };

const candidatos = [
  process.env.TAILWIND_BIN,
  process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'tailwindcss', VERSION, 'tailwindcss.exe'),
].filter(Boolean);
const BIN = candidatos.find((c) => fs.existsSync(c));
if (!BIN) inconcluso(`no encuentro el ejecutable de Tailwind v${VERSION} (TAILWIND_BIN o %LOCALAPPDATA%/tailwindcss/${VERSION}/tailwindcss.exe)`);

const version = spawnSync(BIN, ['--help'], { encoding: 'utf8' });
if (!String(version.stdout).includes(`tailwindcss v${VERSION}`)) inconcluso(`${BIN} no es Tailwind v${VERSION}`);

const html = fs.readFileSync(HTML, 'utf8');
const colores = [...new Set([...html.matchAll(/\bcolor:\s*"([a-z]+)"/g)].map((m) => m[1]))].sort();
if (!colores.length) inconcluso('no encuentro ningún `color: "…"` en pocus.html: la safelist saldría vacía');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pocus-tw-'));
const config = path.join(tmp, 'tailwind.config.js');
const entrada = path.join(tmp, 'in.css');
const compilado = path.join(tmp, 'out.css');
fs.writeFileSync(entrada, '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n');
fs.writeFileSync(config, `module.exports = {
  content: [${JSON.stringify(HTML)}],
  safelist: ${JSON.stringify(colores.map((c) => `text-${c}-600`))},
};\n`);
const r = spawnSync(BIN, ['-c', config, '-i', entrada, '-o', compilado, '--minify'], { encoding: 'utf8' });
if (r.status !== 0 || !fs.existsSync(compilado)) inconcluso(`Tailwind no compila: ${r.stderr || r.stdout}`);
const nuevo = CABECERA + fs.readFileSync(compilado, 'utf8').trim() + '\n';
fs.rmSync(tmp, { recursive: true, force: true });

if (ESCRIBIR) {
  fs.writeFileSync(SALIDA, nuevo);
  console.log(`Escrita ${path.relative(RAIZ, SALIDA)} (${nuevo.length} bytes, ${colores.length} colores en la safelist).`);
  process.exit(0);
}

const actual = fs.existsSync(SALIDA) ? fs.readFileSync(SALIDA, 'utf8') : '';
if (actual === nuevo) {
  console.log(`  ok  ${path.relative(RAIZ, SALIDA)} coincide con la compilación de pocus.html (${nuevo.length} bytes)`);
  console.log('Todas pasan.');
  process.exit(0);
}
console.log(`  FALLA  ${path.relative(RAIZ, SALIDA)} no es la que sale de compilar pocus.html hoy (${actual.length} → ${nuevo.length} bytes).`);
console.log('  Regenera con: node scripts/pocus-tailwind.mjs --escribir');
process.exit(1);
