#!/usr/bin/env node
/**
 * Sitio — Google Analytics solo lo carga assets/js/cookie-consent.js, cuando se aceptan las cookies
 *
 * Origen (2026-12-30): el fragmento de Google se pegaba a mano en cada página desde 2021. El aviso de
 * cookies llegó en junio de 2025 con su propia carga al aceptar, pero los fragmentos siguieron puestos:
 * se contaba también a quien rechazaba. No se notaba porque, al aceptar, todo cuadraba.
 *
 * Esto impide que vuelva: una página nueva copiada de una plantilla vieja sale en rojo.
 * Va con el prefijo `medcheck-test-` porque es el que recorre el CI; cubre todo el sitio.
 *
 * QUÉ NO PRUEBA: que el aviso funcione. Eso, en navegador real y página a página, lo hace
 * tests/sitio/consentimiento.mjs, que no está en el CI porque necesita Playwright.
 *
 * Uso: node scripts/medcheck-test-analitica-consentida.mjs
 * Salida: exit 0 si pasa; exit 1 con cada fichero que falla.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GOOGLE = /googletagmanager\.com|google-analytics\.com|\bgtag\s*\(|\bdataLayer\b/;
const CARGADOR = 'assets/js/cookie-consent.js';

// DEUDA: no cargan include.js, así que no tienen aviso y siguen contando sin permiso. La lista solo
// puede menguar: quien arregle una la quita de aquí, y ninguna página nueva entra.
const SIN_AVISO = [
  'buscar/8-cosas-importantes-para-buscar-informacion-sanitaria.html',
  'buscar/Archivadas/interfaces-pubmed.html',
  'buscar/algoritmo-guia-busqueda.html',
  'buscar/comparacion-pubmed-embase-wos.html',
  'buscar/criterios-evaluacion-calidad-informacion-sanitaria.html',
  'buscar/presentacion-recursos-busqueda-y-gestion-informacion.html',
  'marcople/ple.html',
  'productividad/atajos-del-teclado.html',
  'productividad/complementos-navegador.html',
];

function revisar(ficheros, leer) {
  const fallos = [];
  const conGoogle = ficheros.filter((f) => f !== CARGADOR && GOOGLE.test(leer(f)));
  for (const f of conGoogle) {
    if (!SIN_AVISO.includes(f)) fallos.push(`${f}: lleva Google Analytics escrito a mano; quítalo, lo carga ${CARGADOR} al aceptar`);
  }
  for (const f of SIN_AVISO) {
    if (!conGoogle.includes(f)) fallos.push(`${f}: ya no lleva Google Analytics; quítala de SIN_AVISO`);
  }
  if (!GOOGLE.test(leer(CARGADOR))) fallos.push(`${CARGADOR}: ya no carga Google Analytics; nadie contaría visitas`);
  const include = leer('assets/js/include.js');
  for (const ruta of ["'/assets/components/cookie-banner.html'", "'/assets/js/cookie-consent.js'"]) {
    if (!include.includes(ruta)) fallos.push(`assets/js/include.js: falta ${ruta}; con ruta relativa el aviso no funciona en las subcarpetas`);
  }
  return fallos;
}

const ficheros = execFileSync('git', ['ls-files', '*.html', 'assets/js/*.js'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n');
const leer = (f) => readFileSync(join(ROOT, f), 'utf8');
const fallos = revisar(ficheros, leer);

// El vigilante tiene que ver los fallos que vigila; si no, su verde no significa nada.
const con = (cual, cambio) => (f) => (f === cual ? cambio(leer(f)) : leer(f));
const PEGADO = '<script async src="https://www.googletagmanager.com/gtag/js?id=G-X"></script>';
const trampas = {
  'fragmento pegado en index.html': con('index.html', (t) => t + PEGADO),
  'medio fragmento, sin la descarga': con('index.html', (t) => t + '<script>gtag("config", "G-X")</script>'),
  'página de la deuda ya arreglada': con(SIN_AVISO[0], () => '<html></html>'),
  'cargador vacío': con(CARGADOR, () => ''),
  'aviso con ruta relativa': con('assets/js/include.js', (t) => t.replace("'/assets/js/cookie-consent.js'", "'./assets/js/cookie-consent.js'")),
};
for (const [nombre, lector] of Object.entries(trampas)) {
  if (revisar(ficheros, lector).length <= fallos.length) fallos.push(`el vigilante no detecta: ${nombre}`);
}
if (ficheros.length < 100) fallos.push(`solo se han encontrado ${ficheros.length} ficheros: la lista no es fiable`);

for (const f of fallos) console.log(`  FAIL  ${f}`);
console.log(`${ficheros.length} ficheros, ${Object.keys(trampas).length} trampas, ${SIN_AVISO.length} páginas en la deuda: ${fallos.length ? `${fallos.length} fallo(s)` : 'todo bien'}`);
process.exit(fallos.length ? 1 : 0);
