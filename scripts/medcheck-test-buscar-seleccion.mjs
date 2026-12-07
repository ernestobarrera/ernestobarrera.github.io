#!/usr/bin/env node
/**
 * MedCheck — test de «Buscar la selección» (prioridad 2b, sesión 123, 02-03/12/2026)
 *
 * Al seleccionar texto en la ficha aparece junto a la selección una barra con «Buscar «x» en
 * MedCheck» y «En esta ficha». Se eligió frente a enlazar automáticamente las sustancias de la 4.5
 * tras medirlo (ver CHANGELOG, sesión 123): el contextual no necesita detectar nada.
 *
 * Fija dos cosas:
 *  1. La función pura que convierte una selección en término (`selTermino`) y la URL del enlace
 *     (`selHref`). Si se relaja, la barra ofrece buscar párrafos, números o una sección entera; si
 *     se estrecha, deja de ofrecer «ácido acetilsalicílico» o lo que va entre comillas o paréntesis.
 *  2. Contratos que no se ven en pantalla:
 *     - el término no sale del navegador por la barra: ni analítica ni almacenamiento (la búsqueda
 *       que se lanza es la de siempre, con su URL `?q=`);
 *     - «Buscar en MedCheck» cierra la ficha SIN `closeModal`, que apilaría la lista de antes: así
 *       Atrás desde los resultados vuelve a la ficha;
 *     - con la barra a la vista, Esc la quita a ella y no cierra la ficha;
 *     - Ctrl/⌘, Mayús y clic central no se interceptan: el enlace se abre donde el navegador diga;
 *     - al soltar el ratón la barra sale ya: el `selectionchange` final no cancela esa evaluación
 *       (fallo real encontrado al probar: con un temporizador compartido llegaba 250 ms tarde);
 *     - no se ofrece dentro de campos de texto ni en la barra de «Buscar en esta ficha»;
 *     - cerrar la ficha la quita.
 *
 * La parte de DOM se probó en Chrome sobre la app real (enalapril 63355, «Litio»; clopidogrel
 * 72672, «Ácido acetilsalicílico» = 18 tarjetas; 1440 y 390 px). Ver CHANGELOG, sesión 123.
 *
 * Uso: node scripts/medcheck-test-buscar-seleccion.mjs
 */
import { paletaTema, color } from './medcheck-test-tema.mjs';
import { fuenteApp } from './lib/cargar-app.mjs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FUENTE = fuenteApp(ROOT);
const CSS = readFileSync(join(ROOT, 'assets', 'css', 'cima-app.css'), 'utf8');

const sandbox = {
    window: {},
    document: { addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] },
    console: { log() {}, warn() {}, error() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: () => Promise.reject(new Error('sin red en tests')),
    setTimeout, clearTimeout, setInterval, clearInterval,
    Date, Math, JSON, Promise, Map, Set, RegExp, URL, URLSearchParams, String,
    navigator: { onLine: true }, location: { search: '', href: '', pathname: '/medcheck.html' },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(`${FUENTE}\n;window.__MedCheckAppClass = MedCheckApp;`, sandbox);
const A = sandbox.window.__MedCheckAppClass;

let fallos = 0;
const ok = (cond, nombre, detalle = '') => {
    if (cond) { console.log(`✓ ${nombre}`); return; }
    fallos += 1;
    console.log(`✗ ${nombre}${detalle ? `\n    ${detalle}` : ''}`);
};
const igual = (entrada, esperado) => {
    const r = A.selTermino(entrada);
    ok(r === esperado, `selTermino(${JSON.stringify(entrada)}) → ${JSON.stringify(esperado)}`, `devolvió ${JSON.stringify(r)}`);
};

// ---------- Existen ----------
for (const f of ['selTermino', 'selHref']) ok(typeof A[f] === 'function', `existe MedCheckApp.${f}`);
for (const m of ['_selPreparar', '_selEvaluar', '_selColocar', '_selOcultar', 'buscarSeleccionEnMedcheck']) {
    ok(typeof A.prototype[m] === 'function', `existe MedCheckApp.prototype.${m}`);
}
if (fallos) { console.log(`\n${fallos} fallo(s)`); process.exit(1); }

// ---------- selTermino: lo que vale ----------
igual('litio', 'litio');
igual('  Litio, ', 'Litio');
igual('ácido acetilsalicílico.', 'ácido acetilsalicílico');
igual('Ácido   acetilsalicílico', 'Ácido acetilsalicílico');
igual('(ritonavir)', 'ritonavir');
igual('«Sintrom»', 'Sintrom');
igual('• warfarina;', 'warfarina');
igual('insulina (humana)', 'insulina (humana)');
igual('CYP3A4', 'CYP3A4');
igual('hierba de San Juan', 'hierba de San Juan');
igual('dabigatrán etexilato', 'dabigatrán etexilato');

// ---------- selTermino: lo que no se ofrece ----------
igual('', '');
igual('   ', '');
igual('ab', '');
igual('12,5 mg', '');           // dos letras: un número con su unidad no es algo que buscar
igual('1.000', '');
igual('litio\ny haloperidol', ''); // más de una línea: un párrafo, no un término
igual('se debe evitar el uso concomitante de estos dos', ''); // 9 palabras
igual('a'.repeat(61), '');
igual('—', '');

// ---------- selHref ----------
const href = A.selHref('ácido acetilsalicílico');
ok(href === '/medcheck.html?q=%C3%A1cido%20acetilsalic%C3%ADlico', 'selHref: la misma página con ?q= codificado', href);
ok(!/\s/.test(A.selHref('hierba de San Juan')), 'selHref: sin espacios sin codificar');

// ---------- Contratos ----------
const ini = FUENTE.indexOf('    static selTermino(');
const fin = FUENTE.indexOf('    /** Llega texto nuevo a una pestaña');
ok(ini > 0 && fin > ini, 'contrato: el bloque de la selección se localiza');
const BLOQUE = FUENTE.slice(ini, fin);
const metodo = (nombre) => {
    const i = BLOQUE.indexOf(`    ${nombre}(`) >= 0 ? BLOQUE.indexOf(`    ${nombre}(`) : BLOQUE.indexOf(`    async ${nombre}(`);
    const j = BLOQUE.indexOf('\n    }\n', i);
    return i >= 0 && j > i ? BLOQUE.slice(i, j) : '';
};

ok(!/track|analytic|gtag|_mcSource/i.test(BLOQUE), 'contrato: la barra no registra analítica propia');
ok(!/localStorage|sessionStorage|indexedDB/.test(BLOQUE), 'contrato: la barra no guarda nada');

const buscar = metodo('buscarSeleccionEnMedcheck');
ok(buscar && !/this\.closeModal\(/.test(buscar), 'contrato: buscar cierra la ficha SIN closeModal (Atrás vuelve a la ficha)');
ok(/this\.modal\.classList\.add\('hidden'\)/.test(buscar) && /performSearch\(/.test(buscar), 'contrato: buscar oculta la ficha y lanza la búsqueda de siempre');
ok(/loadView\('search', false\)/.test(buscar), 'contrato: el cambio de vista no apila URL propia (la apila la búsqueda)');

const preparar = metodo('_selPreparar');
ok(/e\.ctrlKey \|\| e\.metaKey \|\| e\.shiftKey \|\| e\.button === 1\) \{ this\._selOcultar\(\); return; \}/.test(preparar),
    'contrato: Ctrl/⌘, Mayús y clic central se dejan al navegador (otra pestaña)');
ok(/tempPuntero = setTimeout\(\(\) => this\._selEvaluar\(\), 10\)/.test(preparar), 'contrato: al soltar el ratón se evalúa en su propio temporizador');
const selChange = preparar.slice(preparar.indexOf("'selectionchange'"), preparar.indexOf("'selectionchange'") + 500);
ok(selChange && !/tempPuntero/.test(selChange), 'contrato: el selectionchange final no cancela la evaluación del ratón');
ok(/pointerdown', e => e\.preventDefault\(\)\)/.test(preparar), 'contrato: pulsar la barra no deshace la selección');

const actual = metodo('_selTerminoActual');
ok(/input, textarea, select, \[contenteditable="true"\], #bf-barra/.test(actual), 'contrato: no se ofrece en campos de texto ni en la barra del buscador de la ficha');
ok(/this\.modalBody\?\.contains\(el\)/.test(actual), 'contrato: solo con la selección dentro de la ficha');
ok(/this\.guideActive/.test(actual), 'contrato: no aparece durante la guía');

const iSetup = FUENTE.indexOf('    setupModal() {');
const setup = FUENTE.slice(iSetup, FUENTE.indexOf('\n    }\n', iSetup));
const iEsc = setup.indexOf('this._sel && !this._sel.barra.hidden');
const iCierra = setup.indexOf('this.closeModal();\n            }');
ok(iEsc > 0 && iCierra > iEsc && /this\._selOcultar\(\);\s*return;/.test(setup.slice(iEsc, iCierra)),
    'contrato: con la barra a la vista, Esc la quita y no cierra la ficha');
ok(/this\._selPreparar\(\)/.test(setup), 'contrato: la barra se prepara una sola vez, en setupModal');

const iCierre = FUENTE.indexOf('    closeModal() {');
ok(/this\._selOcultar\?\.\(\)/.test(FUENTE.slice(iCierre, iCierre + 1200)), 'contrato: cerrar la ficha quita la barra');

// ---------- CSS ----------
const css = CSS.slice(CSS.indexOf('.sel-barra {'), CSS.indexOf('.sel-barra {') + 600);
const z = Number((css.match(/z-index:\s*(\d+)/) || [])[1]);
ok(z > 1000 && z < 2000, `css: la barra queda sobre el panel y bajo los avisos (z-index ${z})`);
ok(/\.sel-barra\[hidden\]\s*\{\s*display:\s*none/.test(CSS), 'css: [hidden] oculta de verdad la barra');
ok(/prefers-reduced-motion: reduce\)\s*\{\s*\.sel-barra \{ animation: none; \}/.test(CSS), 'css: sin animación con movimiento reducido');
const rosaEnFicha = CSS.match(/\.sel-ficha i \{\s*color: var\(--bf\);/);
ok(!!rosaEnFicha, 'css: «En esta ficha» toma el rosa de la paleta aunque esté fuera del panel');
for (const tema of ['oscuro', 'claro']) {
    ok(!!color('bf', paletaTema(CSS, tema)), 'css: el rosa de «En esta ficha» se resuelve en ' + tema);
}

// ---------- Atajos de teclado: un solo sitio (03/12) ----------
ok(typeof A.ATAJOS === 'function' && typeof A.prototype.showAtajos === 'function' && typeof A.prototype.closeAtajos === 'function', 'atajos: existen ATAJOS, showAtajos y closeAtajos');
const grupos = A.ATAJOS('Ctrl');
const plano = grupos.flatMap(g => g.items.flatMap(it => it.teclas.map(t => t.join('+'))));
for (const t of ['?', 'Esc', 'Ctrl+F', 'F3', 'Ctrl+G', 'J', 'K', '→', '←', 'Intro', 'Mayús+Intro', 'Ctrl+clic']) {
    ok(plano.includes(t), `atajos: la lista incluye ${t}`);
}
ok(grupos.every(g => g.items.length >= 1 && g.items.length <= 5), 'atajos: cada grupo tiene de 1 a 5 (se leen de un vistazo)');
ok(A.ATAJOS('⌘').flatMap(g => g.items.flatMap(it => it.teclas.flat())).includes('⌘') && !A.ATAJOS('⌘').flatMap(g => g.items.flatMap(it => it.teclas.flat())).includes('Ctrl'),
    'atajos: en Mac dice ⌘, no Ctrl');
// Cada atajo listado tiene quien lo atienda: la lista no puede prometer lo que no hace.
ok(/e\.key === '\?'/.test(setup) && /e\.key\?\.toLowerCase\(\) === 'f'/.test(setup) && /e\.key === 'F3'/.test(setup) && /\{ j: 1, ArrowRight: 1, k: -1, ArrowLeft: -1 \}/.test(setup),
    'atajos: ?, Ctrl+F, F3 y J/K/flechas tienen su manejador');
const iAtajos = setup.indexOf('if (this._atajosAbierto)');
ok(iAtajos > 0 && iAtajos < setup.indexOf("e.key === 'Escape' && !this.modal.classList.contains('hidden')") && /return;\s*\}/.test(setup.slice(iAtajos, iAtajos + 900)),
    'atajos: con el panel abierto ninguna tecla llega a la ficha (Esc no la cierra, J/K no cambian de producto)');
const iInterrog = setup.indexOf("if (e.key === '?'");
ok(iInterrog > 0 && /input, textarea, select, \[contenteditable="true"\]/.test(setup.slice(iInterrog, iInterrog + 300)) && /this\.guideActive/.test(setup.slice(iInterrog, iInterrog + 300)),
    'atajos: «?» no salta mientras se escribe ni con la guía en marcha');
ok(/id="guide-menu-atajos"/.test(FUENTE) && /class="guide-btn guide-btn-ghost atajos-abrir"/.test(FUENTE), 'atajos: entrada visible al pie del menú del botón ?');
ok(/class="bf-atajos-todos" onclick="app\.showAtajos\(\)"/.test(FUENTE), 'atajos: la línea del buscador de la ficha enlaza a todos');
ok(/role="dialog" aria-modal="true" aria-labelledby="atajos-titulo"/.test(FUENTE), 'atajos: el panel es un diálogo con título');
ok(/@media \(hover: none\), \(pointer: coarse\) \{\s*\.atajos-abrir \{\s*display: none;/.test(CSS), 'atajos: en táctil no se ofrece');
const iCore = FUENTE.indexOf("title: '4. Abrir la ficha'");
ok(iCore > 0 && /seleccionar una palabra/.test(FUENTE.slice(iCore, iCore + 2500)), 'guía inicial: el paso de la ficha presenta la selección');
const iSub = FUENTE.indexOf("title: 'Subguías por área'");
ok(iSub > 0 && /guide-key">Atajos<\/span>/.test(FUENTE.slice(iSub, iSub + 1500)), 'guía inicial: el último paso dice dónde están los atajos');

console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo en verde');
process.exit(fallos ? 1 : 0);
