#!/usr/bin/env node
/**
 * MedCheck — Suministro se pinta de 50 en 50 y su orden dice lo que ordena (A10, 14/12/2026).
 *
 * QUÉ PASABA (medido en Chrome el 14/12/2026 contra CIMA): la vista pintaba los 948 problemas de
 * golpe —138.616 px de página en escritorio, 251.551 en móvil— y cambiar el orden tardaba ~1 s en
 * un PC rápido, porque reordenaba tarjetas ya pintadas buscando cada una con `find`. El desplegable
 * decía «Más recientes primero» y la lista salía en el orden de CIMA. Y la opción «Por urgencia»
 * —palabra de juez— tenía un primer escalón para «sin alternativas» que CIMA no usa nunca (0 de 948).
 *
 * LO QUE FIJA ESTE BANCO:
 *   - se pintan 50, con «Mostrar 50 más · quedan N», y el contador dice el total;
 *   - el orden inicial es el que anuncia el desplegable (más recientes primero);
 *   - el buscador y los chips miran la lista ENTERA, no lo pintado (el último de 948 se encuentra);
 *   - con filtro, el contador dice cuántos cumplen y cuántos hay en total;
 *   - «Mostrar más» añade sin repintar, deja el foco en la primera nueva y desaparece al final;
 *   - cambiar texto, chip u orden vuelve a las primeras 50;
 *   - «Sin fecha fin primero» ordena exactamente así (luego fin en 30 días, luego el resto);
 *   - ningún rótulo de la vista dice «urgencia»;
 *   - «Hay alternativas» sale del código de CIMA (5 y 6), así que las asociaciones lo llevan, y
 *     «se puede solicitar como extranjero» solo se dice cuando lo dice la AEMPS (COLA 42);
 *   - los 257 inhaladores de la lista de no sustituibles lo dicen en tarjeta y Equivalencias;
 *   - una lista incompleta conserva «CIMA declara M»; un filtro sin resultados lo dice.
 *
 * CÓMO: `renderSupply` y compañía reales, sobre un DOM mínimo de cuatro nodos.
 *
 * Uso: node scripts/medcheck-test-suministro.mjs     Salida: exit 0 si todo pasa.
 */
import { fuenteApp } from './lib/cargar-app.mjs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FUENTE = fuenteApp(ROOT);

// ── DOM mínimo: la lista, el botón, el contador y la caja de texto ──────────────────────────
let nodos = new Map();
let foco = null;
const tarjetasDe = (html) => [...html.matchAll(/data-nombre="([^"]*)"/g)].map(m => m[1]);
const nodo = (id) => {
    if (!nodos.has(id)) {
        const n = {
            id, innerHTML: '', value: '', dataset: {},
            classList: { add() { }, remove() { } },
            insertAdjacentHTML(_pos, html) { this.innerHTML += html; },
            querySelectorAll(sel) {
                if (sel !== '.supply-card') return [];
                return tarjetasDe(this.innerHTML).map((nombre, i) => ({
                    nombre, i, attrs: {},
                    setAttribute(k, v) { this.attrs[k] = v; },
                    focus() { foco = this; },
                }));
            },
        };
        nodos.set(id, n);
    }
    return nodos.get(id);
};
const sandbox = {
    window: {},
    document: { addEventListener() { }, getElementById: (id) => nodo(id), querySelectorAll: () => [], querySelector: () => null },
    console: { log() { }, warn() { }, error() { } },
    localStorage: { getItem: () => null, setItem() { }, removeItem() { } },
    sessionStorage: { getItem: () => null, setItem() { }, removeItem() { } },
    setTimeout, clearTimeout, setInterval, clearInterval,
    Date, Math, JSON, Promise, Map, Set, RegExp, URL, URLSearchParams, TextEncoder,
    navigator: { onLine: true }, location: { search: '', href: '' },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(`${FUENTE}\n;window.__MedCheckAppClass = MedCheckApp;`, sandbox, { filename: 'cima-app.js' });
const MedCheckApp = sandbox.window.__MedCheckAppClass;
if (typeof MedCheckApp !== 'function') { console.error('No se pudo cargar MedCheckApp'); process.exit(1); }

let fallos = 0;
const ok = (nombre, cond, detalle = '') => {
    if (cond) { console.log(`  ok     ${nombre}`); return; }
    fallos++; console.log(`  FALLO  ${nombre}${detalle ? `\n         ${detalle}` : ''}`);
};
const lista = () => tarjetasDe(nodo('supply-list').innerHTML);
const contador = () => nodo('supply-count-bar').innerHTML.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const boton = () => nodo('supply-mas-wrap').innerHTML.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

// ── 948 problemas, con la forma de CIMA del 14/12/2026 ───────────────────────────────────────
// 264 sin fecha de fin; 259 con fin en 30 días; el resto, con fin más lejano. Las observaciones
// son las frases reales más frecuentes. El índice va en el nombre para leer el orden.
const DIA = 24 * 60 * 60 * 1000;
const hoy = Date.now();
const OBS = [
    'Existe/n otro/s medicamento/s con el mismo principio activo y para la misma vía de administración.',
    'El médico prescriptor deberá determinar la posibilidad de utilizar otros tratamientos comercializados.',
    'Se puede solicitar como medicamento extranjero.',
];
const nombre = (i) => `MED ${String(i).padStart(3, '0')} 10 MG COMPRIMIDOS`;
const DATOS = Array.from({ length: 948 }, (_, i) => ({
    nombre: nombre(i),
    cn: String(600000 + i),
    // fini desordenado a propósito: la lista NO llega ordenada de CIMA.
    fini: hoy - ((i * 37) % 948 + 1) * DIA,
    ffin: i < 264 ? null : i < 523 ? hoy + ((i % 30) + 1) * DIA : hoy + (40 + (i % 200)) * DIA,
    observ: OBS[i % 3],
}));
const masReciente = DATOS.reduce((a, b) => (b.fini > a.fini ? b : a));

const pintar = async (datos) => {
    nodos = new Map(); foco = null;
    const app = Object.create(MedCheckApp.prototype);
    app.content = { innerHTML: '' };
    app.api = { getSuministro: async () => datos };
    app.handleSearchError = (_c, e) => { throw e; };
    await app.renderSupply();
    return app;
};

console.log('\n— Se pintan 50, no 948 —');
let app = await pintar(DATOS);
ok('la lista lleva 50 tarjetas', lista().length === 50, String(lista().length));
ok('el contador dice «Mostrando 50 de 948 problemas»', contador() === 'Mostrando 50 de 948 problemas', contador());
ok('el botón dice «Mostrar 50 más · quedan 898»', boton() === 'Mostrar 50 más · quedan 898', boton());
ok('el orden inicial es el anunciado: el más reciente primero',
    lista()[0] === masReciente.nombre.toLowerCase(), `${lista()[0]} frente a ${masReciente.nombre}`);

console.log('\n— El buscador y los chips miran la lista entera —');
app.filterSupplyList('med 947');
ok('el último de los 948 se encuentra aunque no estaba pintado', lista().length === 1 && lista()[0] === nombre(947).toLowerCase(), lista().join(' | '));
ok('el contador dice cuántos cumplen y el total', contador() === 'Mostrando 1 de 1 que cumplen el filtro · 948 problemas en total', contador());
ok('sin más que mostrar, no hay botón', boton() === '', boton());
app.filterSupplyList('extranjero');
ok('busca también en las observaciones (316 con «extranjero»)', /de 316 que cumplen/.test(contador()), contador());
nodo('supply-search').value = '';
app.setSupplyFilter('no-end', null);
ok('chip «Sin fecha fin»: 264 cumplen, 50 pintados', lista().length === 50 && /^Mostrando 50 de 264 que cumplen el filtro · 948 problemas en total$/.test(contador()), contador());

console.log('\n— «Mostrar más» —');
app.mostrarMasSupply();
ok('añade 50: 100 tarjetas', lista().length === 100, String(lista().length));
ok('el foco va a la primera nueva (la 51)', foco?.i === 50 && foco?.attrs.tabindex === '-1', JSON.stringify(foco));
ok('el botón cuenta lo que queda', boton() === 'Mostrar 50 más · quedan 164', boton());
app.mostrarMasSupply(); app.mostrarMasSupply(); app.mostrarMasSupply();
ok('la última tanda dice cuántas trae (14), no 50', boton() === 'Mostrar 14 más · quedan 14', boton());
app.mostrarMasSupply();
ok('al final: 264 pintadas y sin botón', lista().length === 264 && boton() === '', `${lista().length} · ${boton()}`);
ok('sin duplicados al ir añadiendo', new Set(lista()).size === lista().length);
app.setSupplyFilter('all', null);
ok('cambiar de chip vuelve a las primeras 50', lista().length === 50 && boton() === 'Mostrar 50 más · quedan 898', `${lista().length} · ${boton()}`);

console.log('\n— «Sin fecha fin primero» ordena lo que dice —');
app.mostrarMasSupply();
app.sortSupplyList('urgency');
ok('cambiar el orden vuelve a las primeras 50', lista().length === 50, String(lista().length));
{
    const orden = app._supplyItemsVisibles();
    const grupo = (it) => (!it.ffin ? 0 : (it.ffin - hoy) <= 30 * DIA ? 1 : 2);
    const grupos = orden.map(grupo);
    ok('primero los 264 sin fecha fin, luego los 259 con fin en 30 días, luego el resto',
        grupos.slice(0, 264).every(g => g === 0) && grupos.slice(264, 523).every(g => g === 1) && grupos.slice(523).every(g => g === 2),
        grupos.join('').slice(0, 80));
    const dentro = orden.slice(0, 264).every((it, i, a) => i === 0 || a[i - 1].fini >= it.fini);
    ok('dentro de cada grupo, los más recientes primero', dentro);
    const conFrase = { ...DATOS[600], observ: 'Sin alternativas terapéuticas.' };
    ok('la frase «sin alternativas» ya no adelanta a nadie (CIMA no la usa y el rótulo no la nombra)',
        app._supplyUrgencyScore(conFrase) === app._supplyUrgencyScore(DATOS[600]));
}
app.sortSupplyList('ffin-asc');
{
    const o = app._supplyItemsVisibles();
    ok('«Próximos a resolverse»: fin más cercano primero y los sin fecha al final',
        o[0].ffin && o.slice(-264).every(it => !it.ffin) && o.slice(0, 684).every((it, i, a) => i === 0 || a[i - 1].ffin <= it.ffin));
}

console.log('\n— Rótulos —');
{
    const m = FUENTE.match(/<select id="supply-sort"[\s\S]*?<\/select>/);
    const opciones = m ? [...m[0].matchAll(/<option value="([^"]+)">([^<]+)<\/option>/g)].map(x => [x[1], x[2].trim()]) : [];
    ok('el desplegable ofrece «Sin fecha fin primero»', opciones.some(([v, t]) => v === 'urgency' && t === 'Sin fecha fin primero'), JSON.stringify(opciones));
    const cuerpoVista = FUENTE.slice(FUENTE.indexOf('async renderSupply()'), FUENTE.indexOf('async showSupplyAlternativesByCNOrName('));
    const visibles = cuerpoVista.replace(/class="[^"]*"/g, '').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    ok('ningún rótulo de la vista dice «urgencia» ni «crítico»', !/\burgencia\b|\bcr[ií]tic[oa]s?\b/i.test(visibles),
        (visibles.match(/.{0,40}(\burgencia\b|\bcr[ií]tic[oa]s?\b).{0,40}/i) || [''])[0]);
}

console.log('\n— Código de la AEMPS, no redacción (COLA 42) —');
{
    // Observaciones literales de CIMA del 24/12/2026.
    const caso = (tipo, observ, ffin = hoy + 90 * DIA) => ({ nombre: 'X', cn: '1', fini: hoy - DIA, ffin, tipoProblemaSuministro: tipo, observ });
    const ASOC = caso(6, 'Existe/n otro/s medicamento/s con los mismos principios activos y para la misma vía de administración.');
    const MONO = caso(5, 'Existe/n otro/s medicamento/s con el mismo principio activo y para la misma vía de administración.');
    const MEDICO = caso(3, 'El médico prescriptor deberá determinar la posibilidad de utilizar otros tratamientos comercializados.');
    const EXTR = caso(7, 'Se puede solicitar como medicamento extranjero.');
    const GESTION = caso(4, 'Desabastecimiento temporal. Se está gestionando la importación de medicamento extranjero.');
    const UNIDADES = caso(9, 'El titular de autorización de comercialización está realizando una distribución controlada al existir unidades limitadas. Hay unidades extranjeras disponibles a través del Servicio de medicamentos en situaciones especiales para aquellos pacientes que no lo encuentren en las oficinas de farmacia');
    const LONITEN = caso(9, 'Además, se puede solicitar como medicamento extranjero únicamente para aquellos pacientes que cumplan la indicación autorizada');
    const app2 = await pintar([ASOC, MONO, MEDICO, EXTR, GESTION, UNIDADES, LONITEN]);
    const t = (it) => app2.renderSupplyCard(it);
    ok('una asociación (código 6) lleva «Hay alternativas» y su botón', /Hay alternativas/.test(t(ASOC)) && /Ver alternativas disponibles/.test(t(ASOC)));
    ok('un solo principio activo (código 5), también', /Hay alternativas/.test(t(MONO)) && /Ver alternativas disponibles/.test(t(MONO)));
    ok('«el médico deberá determinar» (código 3) no promete alternativas', !/Hay alternativas|Ver alternativas/.test(t(MEDICO)));
    ok('manda el código aunque la frase cambie', app2._supplyExisteOtro({ tipoProblemaSuministro: 6, observ: '' }) && !app2._supplyExisteOtro({ tipoProblemaSuministro: 3, observ: 'mismo principio activo' }));
    ok('sin código, la frase sirve de respaldo, en singular y en plural',
        app2._supplyExisteOtro({ observ: ASOC.observ }) && app2._supplyExisteOtro({ observ: MONO.observ }) && !app2._supplyExisteOtro({ observ: MEDICO.observ }) && !app2._supplyExisteOtro({}));
    const nota = /Se puede solicitar como medicamento extranjero<\/span>/;
    ok('código 7: dice que se puede solicitar como extranjero', nota.test(t(EXTR)));
    ok('la misma frase en otro código (Loniten), también', nota.test(t(LONITEN)));
    ok('«se está gestionando la importación» (Ikervis) no se da por disponible', !nota.test(t(GESTION)) && !/Disponible como/.test(t(GESTION)));
    app2.setSupplyFilter('alternatives', null);
    ok('el chip «Con alternativas» trae las dos', app2._supplyItemsVisibles().length === 2);
    app2.setSupplyFilter('foreign', null);
    ok('el chip «Med. extranjero» trae toda mención, «unidades extranjeras» incluida (4)', app2._supplyItemsVisibles().length === 4, String(app2._supplyItemsVisibles().length));
    ok('la cabecera cuenta las mismas que el chip', /<span class="supply-stat-value">2<\/span>\s*<span class="supply-stat-label">Con alternativas/.test(app2.content.innerHTML));
}

console.log('\n— Inhaladores de la lista de no sustituibles (COLA 42) —');
{
    const CAT4 = { id: 4, nombre: 'Medicamentos para el aparato respiratorio administrados por vía inhalatoria' };
    const app3 = Object.create(MedCheckApp.prototype);
    const insignias = (m) => app3._renderProductTypeBadges(m).join('');
    const ventolin = { nregistro: '1', nombre: 'VENTOLIN', nosustituible: CAT4 };
    ok('Ventolin dice «No sustituible · vía inhalatoria» y el nombre literal de la categoría',
        /No sustituible · vía inhalatoria/.test(insignias(ventolin)) && insignias(ventolin).includes(CAT4.nombre), insignias(ventolin));
    ok('un inhalador genérico lleva las dos insignias', /Genérico/.test(insignias({ ...ventolin, generico: true })) && /No sustituible/.test(insignias({ ...ventolin, generico: true })));
    ok('un gas con vía inhalatoria fuera de la categoría no la lleva',
        !/No sustituible/.test(insignias({ nosustituible: { id: 0, nombre: 'N/A' }, viasAdministracion: [{ nombre: 'VÍA INHALATORIA' }] })));
    ok('un biológico sigue diciendo «Biológico» y no esto', /Biológico/.test(insignias({ nosustituible: { id: 1, nombre: 'Biológicos' } })) && !/No sustituible ·/.test(insignias({ nosustituible: { id: 1, nombre: 'Biológicos' } })));
    nodos = new Map();
    app3.equivAllResults = [ventolin, { nregistro: '2', nombre: 'OTRO', nosustituible: { id: 0 } }];
    app3.applyEquivFilters();
    const tabla = nodo('equiv-filtered-results').innerHTML;
    ok('en Equivalencias la lleva su fila, y solo la suya', (tabla.match(/No sustituible · vía inhalatoria/g) || []).length === 1);
}

console.log('\n— El cursor entra en la caja al abrir la vista (24/12/2026) —');
{
    const mapa = (FUENTE.match(/const focusTargets = \{([\s\S]*?)\};/) || [])[1] || '';
    for (const [vista, caja] of [['supply', 'supply-search'], ['utilization', 'util-buscar'], ['materials', 'mat-busqueda']]) {
        ok(`${vista} pone el foco en #${caja}, que existe`, mapa.includes(`${vista}: '${caja}'`) && FUENTE.includes(`id="${caja}"`), mapa);
    }
}

console.log('\n— Bordes —');
app.filterSupplyList('no existe nada así');
ok('un filtro sin resultados lo dice', /Ningún problema de suministro coincide/.test(nodo('supply-list').innerHTML) && boton() === '', nodo('supply-list').innerHTML.slice(0, 80));
{
    const incompleta = DATOS.slice(0, 900);
    incompleta.completo = false; incompleta.declaradas = 948; incompleta.recibidas = 900;
    await pintar(incompleta);
    ok('una lista incompleta conserva «CIMA declara 948»', contador() === 'Mostrando 50 de 900 problemas recibidos (CIMA declara 948)', contador());
}
{
    const pocas = DATOS.slice(0, 30);
    await pintar(pocas);
    ok('con 30 problemas se pintan los 30 y no hay botón', lista().length === 30 && boton() === '', `${lista().length} · ${boton()}`);
}

console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo en verde');
process.exit(fallos ? 1 : 0);
