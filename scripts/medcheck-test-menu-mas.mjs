#!/usr/bin/env node
/**
 * MedCheck — el menú principal: tres entradas y «Más» (mejora 11 de la revisión de claridad, 05/12/2026).
 *
 * Eran diez pestañas del mismo peso, y el uso real (analítica del 14/11) se concentra en Buscar e
 * Indicaciones. A 1280 px la barra se salía con una barra de desplazamiento; en tableta (820 px)
 * cuatro vistas, entre ellas Mi vademécum, quedaban fuera de la pantalla sin aviso; con una ficha
 * abierta ocupaba tres filas. Ahora la barra lleva Buscar, Indicaciones y Mi vademécum, y las otras
 * siete vistas van en el desplegable «Más», cada una con una línea que dice qué hace.
 *
 * Este banco fija lo que no se ve en una captura:
 *  - ninguna vista se pierde: las diez siguen en la navegación con su `data-view` (enlaces ?view=
 *    y analítica intactos);
 *  - quien marca la vista activa la busca en toda la navegación (`.app-nav [data-view]`), no solo
 *    en las pestañas de la barra: si no, al entrar en una vista de «Más» no se marcaría nada;
 *  - la guía señala las entradas de «Más» y lo abre ella; si señalara `.nav-tab[data-view=…]`,
 *    diría «Demostración no disponible» en siete pasos;
 *  - la barra no recorta el desplegable (`overflow: visible`).
 * El comportamiento en navegador (abrir, teclado, rótulo «Más · Utilización», guía) se probó en
 * Chrome sin interfaz; el guion está en la carpeta privada de la revisión de claridad (m11).
 *
 * Uso: node scripts/medcheck-test-menu-mas.mjs
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fuenteApp } from './lib/cargar-app.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const HTML = readFileSync(join(RAIZ, 'medcheck.html'), 'utf8');
const APP = fuenteApp(RAIZ);
const CSS = readFileSync(join(RAIZ, 'assets/css/cima-app.css'), 'utf8');

let fallos = 0;
const ok = (nombre, cond, detalle) => {
  if (cond) { console.log(`  ok    ${nombre}`); return; }
  fallos++;
  console.log(`  FALLO ${nombre}${detalle ? ` — ${detalle}` : ''}`);
};

const nav = (HTML.match(/<nav class="app-nav">([\s\S]*?)<\/nav>/) || [])[1] || '';
const barra = [...nav.matchAll(/<button class="nav-tab[^"]*" data-view="([a-z]+)"/g)].map(m => m[1]);
const menu = (nav.match(/<div class="nav-mas-menu"[^>]*>([\s\S]*)<\/div>\s*<\/div>\s*$/) || [])[1] || '';
const mas = [...menu.matchAll(/<button type="button" class="nav-mas-item" data-view="([a-z]+)" role="menuitem">\s*<i [^>]*><\/i>\s*<span class="nav-mas-n">([^<]+)<\/span>\s*<span class="nav-mas-d">([^<]*)<\/span>/g)]
  .map(m => ({ vista: m[1], nombre: m[2].trim(), desc: m[3].trim() }));

console.log('La barra y el desplegable');
ok('la barra lleva Buscar, Indicaciones y Mi vademécum, en ese orden',
  barra.join(',') === 'search,indications,profile', barra.join(','));
ok('«Más» es un botón de menú con su estado (aria-haspopup, aria-expanded, aria-controls)',
  /id="nav-mas-btn"[^>]*aria-haspopup="menu"[^>]*aria-expanded="false"[^>]*aria-controls="nav-mas-menu"/.test(nav));
ok('el desplegable empieza cerrado', /<div class="nav-mas-menu" id="nav-mas-menu" role="menu"[^>]*hidden>/.test(nav));
const ESPERADAS = ['combo', 'equivalences', 'pharmacogenomics', 'utilization', 'supply', 'alerts', 'materials'];
ok('«Más» recoge las siete vistas de consulta ocasional, Varias fichas la primera (la más usada de las siete)',
  mas.map(m => m.vista).join(',') === ESPERADAS.join(','), mas.map(m => m.vista).join(','));
ok('cada entrada de «Más» dice qué hace en una línea', mas.length === 7 && mas.every(m => m.desc.length >= 10),
  mas.filter(m => m.desc.length < 10).map(m => m.vista).join(','));
ok('ninguna vista se pierde: las diez siguen en la navegación', new Set([...barra, ...mas.map(m => m.vista)]).size === 10);
ok('cada vista sigue teniendo su render en el conmutador de vistas',
  [...barra, ...mas.map(m => m.vista)].every(v => new RegExp(`case '${v}'`).test(APP)),
  [...barra, ...mas.map(m => m.vista)].filter(v => !new RegExp(`case '${v}'`).test(APP)).join(','));

console.log('La vista activa se marca en toda la navegación');
ok('nadie marca la activa recorriendo solo las pestañas de la barra',
  !/querySelectorAll\('\.nav-tab'\)/.test(APP), (APP.match(/.*querySelectorAll\('\.nav-tab'\).*/) || [''])[0].trim());
ok('el conmutador de vistas sincroniza toda la navegación',
  /document\.querySelectorAll\('\.app-nav \[data-view\]'\)\.forEach\(t =>\s*t\.classList\.toggle\('active', t\.dataset\.view === navView\)\)/.test(APP));
ok('el botón dice en qué vista de «Más» estás, y lo vigila un observador de la clase activa',
  /new MutationObserver\(\(\) => this\._navMasSincronizar\(\)\)/.test(APP) && /actual\.textContent = nombre \? ` · \$\{nombre\}` : ''/.test(APP));
ok('elegir una vista cierra el desplegable', /tab\.addEventListener\('click', \(\) => \{\s*this\._navMasAbrir\(false\);/.test(APP));
ok('Esc cierra el desplegable y devuelve el foco a «Más»', /e\.key === 'Escape'\) \{[\s\S]{0,140}this\._navMasAbrir\(false\);\s*btn\.focus\(\);/.test(APP));

console.log('La guía');
const destinosGuia = [...APP.matchAll(/target: '([^']*)'/g)].map(m => m[1]);
ok('ningún paso de la guía señala una pestaña que ya no está en la barra',
  !destinosGuia.some(t => ESPERADAS.some(v => t.includes(`.nav-tab[data-view="${v}"]`))),
  destinosGuia.filter(t => ESPERADAS.some(v => t.includes(`.nav-tab[data-view="${v}"]`))).join(' | '));
ok('los siete pasos de las subguías señalan su entrada dentro de «Más»',
  ESPERADAS.every(v => destinosGuia.includes(`.nav-mas-item[data-view="${v}"]`)),
  ESPERADAS.filter(v => !destinosGuia.includes(`.nav-mas-item[data-view="${v}"]`)).join(','));
ok('la guía abre «Más» en esos pasos y lo cierra en los demás',
  /this\._navMasAbrir\(!!step\.target && step\.target\.includes\('\.nav-mas-item'\)\);/.test(APP));
ok('el clic fuera no cierra el desplegable mientras la guía está en marcha', /!caja\.contains\(e\.target\) && !this\.guideActive\)/.test(APP));
ok('al terminar la guía, el desplegable queda cerrado', /this\.guideActive = false;\s*this\._navMasAbrir\(false\);/.test(APP));
ok('el paso «Elegir la pregunta» nombra «Más»', /Elegir la pregunta[\s\S]{0,900}guide-key"><i class="fas fa-ellipsis"[^>]*><\/i> Más</.test(APP));

console.log('El atajo seguro y el CSS');
ok('la ventana del atajo seguro también se abre desde el menú del «?»',
  !/id="open-bookmarklet-modal"/.test(HTML) && /<button class="guide-btn guide-btn-ghost guide-menu-atajo-seguro" id="open-bookmarklet-modal"/.test(APP));
// Desde el 05/12/2026 (idea de Ernesto): la cabecera lleva el propio bookmarklet, arrastrable, sin ventana intermedia.
ok('la cabecera lleva el marcador arrastrable, rotulado como bookmarklet, y su «Cómo funciona»',
  /<a class="atajo-marcador" id="atajo-marcador" draggable="true"/.test(HTML) && /class="atajo-tipo">Bookmarklet</.test(HTML) && /id="atajo-ayuda"/.test(HTML));
ok('el marcador lleva el mismo código que la ventana, y pulsarlo abre la ayuda en vez de ejecutarlo',
  /marcador\.setAttribute\('href', this\.getBookmarkletCode\(\)\);/.test(APP) && /marcador\.addEventListener\('click', \(e\) => \{\s*e\.preventDefault\(\);\s*this\.openBookmarkletModal\(\);/.test(APP));
ok('usado una vez, el atajo se atenúa en ese navegador (huella local, solo una fecha)',
  /const CLAVE = 'medcheck_atajo_usado_v1';/.test(APP) && /\.atajo-cabecera\.instalado \.atajo-marcador \{/.test(CSS) && /Ya lo has usado en este navegador/.test(HTML));
ok('la huella solo la deja llegar desde el atajo nuevo (no el arrastre, que no prueba nada; no el atajo antiguo)',
  /this\._desdeAtajo = _urlSrc === 'bookmarklet';/.test(APP) && /this\._desdeAtajo && !this\._atajoAntiguo\) \{/.test(APP) && !/addEventListener\('dragend'/.test(APP));
ok('el atajo de la cabecera no sale en táctil ni con la ficha abierta',
  /\(hover: none\) and \(pointer: coarse\) \{\s*\.atajo-cabecera \{ display: none; \}/.test(CSS) && /body:has\(#med-modal:not\(\.hidden\)\) \.atajo-cabecera \{ display: none; \}/.test(CSS));
ok('el paso de la guía del atajo seguro señala el marcador de la cabecera',
  /target: '#atajo-marcador',\s*soloEscritorio: true,[^\n]*\n\s*title: 'Buscar desde cualquier página'/.test(APP));
ok('la ventana del atajo se puede cerrar aunque su botón de abrir no exista al arrancar',
  /if \(!closeBtn \|\| !this\.bookmarkletModal \|\| !this\.bookmarkletModalBody\) return;/.test(APP));
ok('la barra no recorta el desplegable (overflow visible, también con la ficha abierta)',
  /\.app-nav,\s*body:has\(#med-modal:not\(\.hidden\)\) \.app-nav \{\s*overflow: visible;\s*\}/.test(CSS));
ok('en el móvil la barra es una fila de cuatro', /@media \(max-width: 768px\) \{\s*\.app-nav \{\s*position: relative;\s*flex-wrap: nowrap;/.test(CSS));

// 24/12/2026: Farmacogenómica, Utilización y Suministro tenían cada una su caja, y la primera salía
// sin borde ni fondo porque sus variables de color no existían. Todas usan la pieza de Buscar.
console.log('La misma caja de búsqueda en todas las vistas');
const CAJAS = ['search-input', 'indication-input', 'combo-drug-search', 'equiv-input', 'pgx-search', 'util-buscar', 'supply-search', 'mat-busqueda'];
for (const id of CAJAS) {
  ok(`#${id} va en .search-input-wrapper, con icono y .search-input`,
    new RegExp(`<div class="search-input-wrapper[^>]*>\\s*<i class="fas fa-(?:search|plus-circle)"[^>]*></i>\\s*<input type="text" id="${id}" class="search-input"`).test(APP));
}
ok('las cajas que filtran al escribir llevan la × de la pieza común',
  ['pgx-search', 'util-buscar', 'supply-search', 'mat-busqueda'].every(id => APP.includes(`onclick="app._vaciarCaja('${id}')"`)));
ok('ninguna vista de «Más» vuelve a tener estilos de caja propios',
  !/\.(?:pgx-search-input|supply-search-input|util-search input)\b/.test(CSS));
ok('dentro de la caja el botón no ocupa la fila entera (en móvil dejaba el campo sin sitio)',
  /\.search-input-wrapper \.search-btn \{\s*width: auto;/.test(CSS));

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nmenú «Más»: todo en orden');
process.exit(fallos ? 1 : 0);
