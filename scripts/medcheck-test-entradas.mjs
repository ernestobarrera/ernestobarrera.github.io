#!/usr/bin/env node
/**
 * MedCheck — la misma pregunta da la misma lista por las tres puertas: tecleada, atajo y enlace.
 *
 * QUÉ PASÓ (auditoría del 30/12/2026): el atajo desde la historia clínica no trae `comerc`, y leer su
 * falta como «desmarcado» abría 276 metforminas donde teclear daba 129. Ningún banco comparaba puertas.
 *
 * Uso: node scripts/medcheck-test-entradas.mjs     Salida: exit 0 si todo pasa.
 */
import { fuenteApp } from './lib/cargar-app.mjs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const nodos = new Map();
const nodo = (id) => {
    if (!nodos.has(id)) nodos.set(id, { id, value: '', checked: false, hidden: false, innerHTML: '', dataset: {}, focus() { }, select() { }, classList: { add() { }, remove() { }, contains: () => true } });
    return nodos.get(id);
};
const sandbox = {
    window: { location: { search: '', pathname: '/medcheck.html' }, history: { replaceState() { }, pushState() { } } },
    document: { addEventListener() { }, getElementById: nodo, querySelector: () => null, querySelectorAll: () => [] },
    console: { log() { }, warn() { }, error() { } },
    localStorage: { getItem: () => null, setItem() { }, removeItem() { } },
    sessionStorage: { getItem: () => null, setItem() { }, removeItem() { } },
    setTimeout, clearTimeout, Date, Math, JSON, Promise, Map, Set, RegExp, URL, URLSearchParams, navigator: {},
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(`${fuenteApp(ROOT)}\n;window.__App = MedCheckApp;`, sandbox, { filename: 'cima-app.js' });
const MedCheckApp = sandbox.window.__App;

let fallos = 0;
const ok = (nombre, cond, detalle = '') => {
    if (cond) { console.log(`  ok     ${nombre}`); return; }
    fallos++; console.log(`  FALLO  ${nombre}${detalle ? `\n         ${detalle}` : ''}`);
};

/** App real con la red y el pintado sustituidos: apunta el ámbito con el que se lanza cada búsqueda. */
const montar = (params, seleccion = null, comercPrevio = true) => {
    nodos.clear();
    const app = Object.create(MedCheckApp.prototype);
    Object.assign(app, {
        modal: { classList: { contains: () => true, add() { } } },
        groupingState: { routeFilters: new Set(), activeIngredientFilters: new Set(), groupBy: 'activeIngredient', sortBy: 'nameAsc' },
        filterState: null, lastSearchFilters: { comerc: comercPrevio }, lastSearchQuery: '', _seleccionAtajo: seleccion,
        getURLParams: () => ({ ...params }), showToast() { }, findStaticATCCategory: () => null, _atcBreadcrumbFromCode: () => [], _resetSearchScopeToMeds() { }, _syncTopFilterCheckboxes() { },
        // Lo que hace `renderSearch`: la casilla nace del estado de la sesión.
        loadView: async () => { nodo('filter-comerc').checked = !!app.lastSearchFilters.comerc; },
    });
    app.ambito = [];
    app.performSearch = () => app.ambito.push(nodo('filter-comerc').checked);
    app.performIndicationSearch = () => app.ambito.push(app._soloComercializados());
    app.searchByATCCode = () => app.ambito.push(app._soloComercializados());
    return app;
};
const entra = async (...a) => { const app = montar(...a); await app.processURLParams(); return app.ambito; };
const es = (a, v) => a.length === 1 && a[0] === v;

console.log('\n— Leer: sin el dato, solo comercializados —');
ok('atajo de la historia clínica', es(await entra({ view: 'search', source: 'bookmarklet' }, 'metformina'), true));
ok('enlace a mano (?q=metformina)', es(await entra({ view: 'search', q: 'metformina' }), true));
ok('enlace copiado con la casilla marcada (comerc=1)', es(await entra({ view: 'search', q: 'metformina', comerc: '1' }), true));
ok('enlace copiado con la casilla desmarcada (comerc=0)', es(await entra({ view: 'search', q: 'metformina', comerc: '0' }), false));
ok('indicación sin el dato, aunque la sesión lo tuviera desmarcado', es(await entra({ view: 'indications', indication: 'gota' }, null, false), true));
ok('indicación con comerc=0', es(await entra({ view: 'indications', indication: 'gota', comerc: '0' }), false));
ok('grupo ATC sin el dato', es(await entra({ view: 'indications', atc: 'M04AA' }, null, false), true));
ok('grupo ATC con comerc=0', es(await entra({ view: 'indications', atc: 'M04AA', comerc: '0' }), false));

console.log('\n— Escribir: el enlace dice el ámbito, y al abrirlo sale el mismo —');
for (const comerc of [true, false]) {
    const app = montar({}, null, comerc);
    app.lastSearchQuery = 'metformina';
    const enlace = app._searchURLParams();
    ok(`Buscar, ${comerc ? 'marcada' : 'desmarcada'}: ida y vuelta`, es(await entra(enlace, null, !comerc), comerc), JSON.stringify(enlace));
    app.lastIndicationQuery = 'gota';
    const ind = app._indicationURLParams();
    ok(`Indicaciones, ${comerc ? 'marcada' : 'desmarcada'}: ida y vuelta`, es(await entra(ind, null, !comerc), comerc), JSON.stringify(ind));
}

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTodo en verde.');
process.exit(fallos ? 1 : 0);
