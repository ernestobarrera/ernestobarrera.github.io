#!/usr/bin/env node
/**
 * MedCheck — lista de resultados con un solo código para Buscar e Indicaciones (B2, 06/12/2026).
 *
 * Hasta B2 cada vista tenía su copia de la preparación, el pintado y el enganche de la lista, y
 * los bancos comprobaban «Buscar hace X» e «Indicaciones hace X» buscando texto en cada copia.
 * Ahora hay un solo enganche (`_wireControlesLista`, dentro de `_engancharLista`) y cada vista le
 * pasa dos cosas: `repintar` y `relanzarComerc`. Este banco lo EJECUTA, no lo lee:
 *
 *   1. cada control de la lista cambia el estado que le toca y repinta con lo que la vista pasó;
 *   2. «Comercializado» NO repinta: relanza la consulta (los no comercializados no están en el
 *      universo); y nada más que él relanza;
 *   3. Buscar y Indicaciones pasan, cada una, SU repintado y SU relanzamiento (Buscar copia la
 *      casilla a la de arriba y llama a `performSearch` conservando facetas; Indicaciones escribe
 *      `lastSearchFilters.comerc` y llama a `_relanzarIndicacion`, nunca a la faceta de cliente);
 *   4. la tarjeta abre la ficha salvo cuando se pulsa algo suyo que hace otra cosa (dosis, icono…);
 *   5. las dos vistas pintan la misma barra, bandas y lista; Indicaciones con subgrupos de PA.
 *
 * DOM de mentira: lo justo para registrar manejadores y dispararlos. Mutaciones comprobadas a mano
 * al escribirlo (06/12): quitar el manejador de `receta-filter`, cambiar `repintar` por nada en la
 * vía, hacer que Indicaciones llame a `_applyIndicationFacet` desde «Comercializado» y quitar
 * `.med-dose-filter` del selector de la tarjeta: cada una tumba al menos una comprobación.
 *
 * Uso: node scripts/medcheck-test-lista-unica.mjs
 */
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import { fuenteApp } from './lib/cargar-app.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = fuenteApp(RAIZ);

let fallos = 0;
const ok = (nombre, cond, detalle = '') => {
    if (cond) console.log(`  ok     ${nombre}`);
    else { fallos++; console.log(`  FALLO  ${nombre}${detalle ? ` — ${detalle}` : ''}`); }
};

// ── DOM de mentira ───────────────────────────────────────────────────────────────────────────
class El {
    constructor({ id = '', dataset = {}, value = '', checked = false } = {}) {
        Object.assign(this, { id, dataset, value, checked });
        this.manejadores = {};
    }
    addEventListener(tipo, f) { (this.manejadores[tipo] ||= []).push(f); }
    disparar(tipo, ev = {}) { (this.manejadores[tipo] || []).forEach(f => f({ target: this, ...ev })); }
    get nManejadores() { return Object.values(this.manejadores).flat().length; }
}

function montarDom() {
    const porId = {};
    const ids = ['comerc-filter', 'group-by-select', 'sort-by-select', 'form-filter', 'lab-filter',
        'efg-filter', 'receta-filter', 'sin-receta-filter', 'biosimilar-filter', 'paralelas-filter',
        'exc-vista-filter', 'mostrar-h-filter', 'mostrar-dh-filter', 'clear-filters-btn', 'filter-comerc'];
    for (const id of ids) porId[id] = new El({ id });
    const listas = {
        '.financiacion-filter': [new El({ value: 'financiado' }), new El({ value: 'no-financiado' })],
        '.route-chip': [new El({ dataset: { route: '' } }), new El({ dataset: { route: 'VÍA ORAL' } }), new El({ dataset: { route: 'VÍA TÓPICA' } })],
        '.pa-chip[data-pa]': [new El({ dataset: { pa: '' } }), new El({ dataset: { pa: 'enalapril' } }), new El({ dataset: { pa: 'ramipril' } })],
    };
    return {
        porId, listas,
        getElementById: (id) => porId[id] || null,
        querySelectorAll: (sel) => listas[sel] || [],
        addEventListener() {},
    };
}

const sandbox = {
    window: {}, document: montarDom(),
    console: { log() {}, warn() {}, error() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: () => Promise.reject(new Error('sin red en tests')),
    setTimeout, clearTimeout, setInterval, clearInterval,
    Date, Math, JSON, Promise, Map, Set, RegExp, URL, URLSearchParams,
    navigator: { onLine: true }, location: { search: '', href: '' },
    CimaAPI: { ATC_CATEGORIES: [] },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(`${SRC}\n;window.__MedCheckAppClass = MedCheckApp;`, sandbox, { filename: 'cima-app.js' });
const MedCheckApp = sandbox.window.__MedCheckAppClass;
if (typeof MedCheckApp !== 'function') { console.error('No se pudo cargar MedCheckApp'); process.exit(1); }

/** Una app desnuda con el estado de filtros y espías en lo que el enganche delega. */
function appDePrueba() {
    const app = Object.create(MedCheckApp.prototype);
    app.filterState = { form: null, lab: null, doses: new Set(), efgOnly: false, recetaOnly: false,
        sinRecetaOnly: false, biosimilarOnly: false, paralelas: false, mostrarH: false, mostrarDH: false };
    app.groupingState = { groupBy: 'activeIngredient', sortBy: 'name', routeFilters: new Set(),
        activeIngredientFilters: new Set(), collapsedGroups: new Set(['g1']), expandedGroups: new Set(['g2']) };
    app.llamadas = [];
    const espia = (nombre, f = () => {}) => { app[nombre] = (...a) => { app.llamadas.push([nombre, ...a]); return f(...a); }; };
    espia('showToast'); espia('_hospPrefWrite'); espia('_toggleVistaExcipientes');
    espia('_toggleFinanciacion'); espia('_wireDoseChips'); espia('_wireFiltrosPuestos');
    espia('_wireListaCero'); espia('_limpiarConDeshacer');
    return app;
}

function enganchar() {
    sandbox.document = montarDom();
    const app = appDePrueba();
    const cuenta = { repintar: 0, relanzar: [] };
    const repintar = () => { cuenta.repintar++; };
    const relanzarComerc = (m) => { cuenta.relanzar.push(m); };
    const contenedor = new El({ id: 'lista' });
    app._wireControlesLista(contenedor, { repintar, relanzarComerc });
    return { app, cuenta, repintar, contenedor, dom: sandbox.document };
}

// ── 1. Cada control cambia su estado y repinta ───────────────────────────────────────────────
console.log('— 1. Cada control cambia su estado y repinta —');
{
    const casos = [
        ['group-by-select', 'change', { value: 'atc' }, (a) => a.groupingState.groupBy === 'atc'
            && a.groupingState.collapsedGroups.size === 0 && a.groupingState.expandedGroups.size === 0],
        ['sort-by-select', 'change', { value: 'nameDesc' }, (a) => a.groupingState.sortBy === 'nameDesc'],
        ['form-filter', 'change', { value: 'COMPRIMIDO' }, (a) => a.filterState.form === 'COMPRIMIDO'],
        ['lab-filter', 'change', { value: '' }, (a) => a.filterState.lab === null],
        ['efg-filter', 'change', { checked: true }, (a) => a.filterState.efgOnly === true],
        ['receta-filter', 'change', { checked: true }, (a) => a.filterState.recetaOnly === true],
        ['sin-receta-filter', 'change', { checked: true }, (a) => a.filterState.sinRecetaOnly === true],
        ['biosimilar-filter', 'change', { checked: true }, (a) => a.filterState.biosimilarOnly === true],
        ['paralelas-filter', 'change', { checked: true }, (a) => a.filterState.paralelas === true],
        ['mostrar-h-filter', 'change', { checked: true }, (a) => a.filterState.mostrarH === true
            && a.llamadas.some(l => l[0] === '_hospPrefWrite')],
        ['mostrar-dh-filter', 'change', { checked: true }, (a) => a.filterState.mostrarDH === true],
    ];
    for (const [id, tipo, props, estadoBien] of casos) {
        const { app, cuenta, dom } = enganchar();
        const el = dom.porId[id];
        Object.assign(el, props);
        el.disparar(tipo);
        ok(`${id}: cambia su estado y repinta una vez, sin relanzar`,
            estadoBien(app) && cuenta.repintar === 1 && cuenta.relanzar.length === 0,
            JSON.stringify({ repintar: cuenta.repintar, relanzar: cuenta.relanzar }));
    }
    {
        const { app, cuenta, dom } = enganchar();
        dom.listas['.financiacion-filter'][1].checked = true;
        dom.listas['.financiacion-filter'][1].disparar('change');
        ok('financiación: pasa valor y casilla a `_toggleFinanciacion` y repinta',
            app.llamadas.some(l => l[0] === '_toggleFinanciacion' && l[1] === 'no-financiado' && l[2] === true) && cuenta.repintar === 1);
    }
    {
        const { app, cuenta, dom } = enganchar();
        dom.porId['exc-vista-filter'].checked = true;
        dom.porId['exc-vista-filter'].disparar('change');
        ok('excipientes: es modo de vista, no faceta — no repinta',
            app.llamadas.some(l => l[0] === '_toggleVistaExcipientes' && l[1] === true) && cuenta.repintar === 0);
    }
    {
        const { app, repintar, contenedor } = enganchar();
        const conRepintar = (n) => app.llamadas.find(l => l[0] === n);
        ok('dosis, × de filtros puestos y lista a cero reciben el repintado de la vista',
            conRepintar('_wireDoseChips')?.[2] === repintar && conRepintar('_wireFiltrosPuestos')?.[1] === repintar
            && conRepintar('_wireListaCero')?.[1] === contenedor && conRepintar('_wireListaCero')?.[2] === repintar);
    }
    {
        const { app, repintar, dom } = enganchar();
        dom.porId['clear-filters-btn'].disparar('click');
        ok('«Limpiar N» pasa por `_limpiarConDeshacer` con el repintado de la vista',
            app.llamadas.some(l => l[0] === '_limpiarConDeshacer' && l[1] === repintar));
    }
}

// ── 1b. Chips de vía y de principio activo: patrón canónico ─────────────────────────────────
console.log('— 1b. Chips de vía y de principio activo —');
for (const [sel, conjunto, a, b] of [['.route-chip', 'routeFilters', 'VÍA ORAL', 'VÍA TÓPICA'],
                                      ['.pa-chip[data-pa]', 'activeIngredientFilters', 'enalapril', 'ramipril']]) {
    const { app, cuenta, dom } = enganchar();
    const [todos, c1, c2] = dom.listas[sel];
    const s = () => [...app.groupingState[conjunto]].join('|');
    c1.disparar('click');
    const tras1 = s();
    c2.disparar('click', { ctrlKey: true });
    const tras2 = s();
    c2.disparar('click', { ctrlKey: true });
    const tras3 = s();
    c2.disparar('click');
    const tras4 = s();
    c2.disparar('click');
    const tras5 = s();
    c1.disparar('click'); todos.disparar('click');
    ok(`${conjunto}: clic elige uno, Ctrl+clic añade y quita, clic sobre el único lo quita, «Todos» limpia`,
        [tras1, tras2, tras3, tras4, tras5, s()].join(' / ') === `${a} / ${a}|${b} / ${a} / ${b} /  / `,
        [tras1, tras2, tras3, tras4, tras5, s()].join(' / '));
    ok(`${conjunto}: cada clic repinta`, cuenta.repintar === 7, String(cuenta.repintar));
}

// ── 2. «Comercializado» relanza, y es el único que relanza ──────────────────────────────────
console.log('— 2. «Comercializado» relanza la consulta —');
{
    const { app, cuenta, dom } = enganchar();
    dom.porId['comerc-filter'].checked = false;
    dom.porId['comerc-filter'].disparar('change');
    ok('desmarcarlo relanza con `false`, avisa de que tarda más y no repinta en cliente',
        cuenta.relanzar.join() === 'false' && cuenta.repintar === 0
        && app.llamadas.some(l => l[0] === 'showToast' && /tarda más/.test(l[1])));
    dom.porId['comerc-filter'].checked = true;
    dom.porId['comerc-filter'].disparar('change');
    ok('marcarlo relanza con `true` y sin aviso',
        cuenta.relanzar.join() === 'false,true' && app.llamadas.filter(l => l[0] === 'showToast').length === 1);
    const quienes = Object.entries(dom.porId).filter(([id, el]) => id !== 'comerc-filter' && el.nManejadores)
        .map(([id]) => id);
    for (const id of quienes) dom.porId[id].disparar(id === 'clear-filters-btn' ? 'click' : 'change');
    ok('ningún otro control relanza la consulta', cuenta.relanzar.length === 2, String(cuenta.relanzar.length));
    ok('la casilla de arriba (`filter-comerc`) no la engancha la lista', dom.porId['filter-comerc'].nManejadores === 0);
}

// ── 3. Cada vista pasa SU repintado y SU relanzamiento ──────────────────────────────────────
console.log('— 3. Lo que pasa cada vista —');
function vistaDe(pintar) {
    sandbox.document = montarDom();
    const contenedor = new El({ id: 'contenedor' });
    contenedor.innerHTML = '';
    sandbox.document.porId['search-results'] = contenedor;
    sandbox.document.porId['indication-results'] = contenedor;
    const app = appDePrueba();
    let vista = null;
    Object.assign(app, {
        _engancharLista: (c, d, v) => { vista = v; },
        _cuerpoListaHtml: (lista, data, o) => { app.cuerpo = o; app.lista = lista; return '<CUERPO/>'; },
        _prepararLista: (data, o) => { app.preparar = o; return { universe: data.resultados, snap: {}, filteredResults: data.resultados }; },
        _updateTopFilterCounts() {}, _syncTopFilterCheckboxes() {}, _casillasBuscador() {},
        _franjaBusquedaAmpliada: () => '', updateURLWithCurrentState: (o) => app.llamadas.push(['url', o]),
        performSearch: (o) => app.llamadas.push(['performSearch', o]),
        _relanzarIndicacion: () => app.llamadas.push(['_relanzarIndicacion']),
        _indicacionFallidos: () => [], _plegarSelectorIndicacion() {}, _indicacionSinVerificar: () => new Map(),
        renderResultsBreadcrumb: () => '', _indicacionParcialHtml: () => '', _criba41AvisoHtml: () => '',
        _consultScopeFromResults: () => ({}),
        lastSearchFilters: { comerc: true }, lastSearchQuery: 'enalapril', _selectorIndAbierto: false,
    });
    pintar(app);
    return { app, vista, contenedor, dom: sandbox.document };
}
{
    const datos = { resultados: [{ nregistro: '1' }] };
    const { app, vista, dom } = vistaDe((a) => a.displaySearchResults(datos));
    ok('Buscar: prepara con su consulta y sin subgrupos', app.preparar?.consulta === 'enalapril' && !app.preparar?.subgrupos);
    ok('Buscar: barra con genérico/receta/biosimilar; la consulta resalta y nombra la lista a cero',
        app.cuerpo?.barra?.showEFG === true && app.cuerpo?.consulta === 'enalapril' && app.cuerpo?.etiquetaCero === 'enalapril');
    app.displaySearchResults = (d) => app.llamadas.push(['displaySearchResults', d]);
    vista.repintar();
    ok('Buscar: repintar = repintar Buscar con sus datos + URL reemplazando',
        app.llamadas.some(l => l[0] === 'displaySearchResults' && l[1] === datos)
        && app.llamadas.some(l => l[0] === 'url' && l[1]?.replace === true));
    vista.relanzarComerc(false);
    ok('Buscar: «Comercializado» copia a la casilla de arriba y repite la búsqueda conservando facetas',
        dom.porId['filter-comerc'].checked === false
        && app.llamadas.some(l => l[0] === 'performSearch' && l[1]?.preserveFilters === true));
}
{
    const datos = { resultados: [{ nregistro: '1' }], matchedIndication: { label: 'Hipertensión', atc: ['C09'] } };
    const { app, vista } = vistaDe((a) => a.displayGroupedIndicationResults(datos, 'hipertensión'));
    ok('Indicaciones: prepara con subgrupos de PA y SIN consulta (no ordena por lo escrito)',
        app.preparar?.subgrupos === true && app.preparar?.consulta === undefined);
    ok('Indicaciones: barra sin dosis y con aviso de parcial; dosis solo con un PA; lista a cero con la etiqueta',
        app.cuerpo?.barra?.showDoses === false && app.cuerpo?.barra?.showEFG === true && app.cuerpo?.barra?.parcial === false
        && app.cuerpo?.dosis?.requireSinglePA === true && app.cuerpo?.consulta === 'hipertensión'
        && app.cuerpo?.etiquetaCero === 'Hipertensión');
    app._applyIndicationFacet = (d, q) => app.llamadas.push(['_applyIndicationFacet', d, q]);
    vista.repintar();
    ok('Indicaciones: repintar = `_applyIndicationFacet` con sus datos y su consulta',
        app.llamadas.some(l => l[0] === '_applyIndicationFacet' && l[1] === datos && l[2] === 'hipertensión'));
    const antes = app.llamadas.filter(l => l[0] === '_applyIndicationFacet').length;
    vista.relanzarComerc(false);
    ok('Indicaciones: «Comercializado» escribe el estado compartido y relanza la indicación, sin faceta de cliente',
        app.lastSearchFilters.comerc === false && app.llamadas.some(l => l[0] === '_relanzarIndicacion')
        && app.llamadas.filter(l => l[0] === '_applyIndicationFacet').length === antes);
}

// ── 4. La tarjeta y lo que se engancha tras pintar ──────────────────────────────────────────
console.log('— 4. Tras pintar —');
{
    sandbox.document = montarDom();
    const app = appDePrueba();
    const tarjeta = new El({ dataset: { nregistro: '78940' } });
    const contenedor = new El({ id: 'c' });
    contenedor.querySelectorAll = (sel) => (sel === '.result-card' ? [tarjeta] : []);
    const hecho = [];
    for (const n of ['setupGroupedResultsEventListeners', '_wirePASubgrupos', '_hydratePackTags',
        '_hydrateFinancingTags', '_consultarExcipientesVisibles', '_wireGalenicIcons']) {
        app[n] = (...a) => hecho.push([n, ...a]);
    }
    app.openMedDetails = (...a) => hecho.push(['abrir', ...a]);
    let repintados = 0;
    const repintar = () => { repintados++; };
    const datos = { resultados: [{}] };
    app._engancharLista(contenedor, datos, { repintar, relanzarComerc() {} });
    ok('engancha grupos, subgrupos, envases, financiación y excipientes sobre el contenedor',
        ['setupGroupedResultsEventListeners', '_wirePASubgrupos', '_hydratePackTags', '_consultarExcipientesVisibles']
            .every(n => hecho.some(h => h[0] === n && h[1] === contenedor))
        && hecho.some(h => h[0] === '_hydrateFinancingTags' && h[2] === datos.resultados));
    ok('el icono galénico filtra con el repintado de la vista',
        // Desde la COLA 34 llega ENVUELTO para conservar el foco: se comprueba que repinta la vista.
        hecho.some(h => h[0] === '_wireGalenicIcons' && h[1] === contenedor && typeof h[2] === 'function'
            && (h[2](), repintados === 1)));
    const pulsar = (cierra) => tarjeta.disparar('click', { target: { closest: (sel) => cierra(sel) } });
    pulsar(() => null);
    ok('pulsar la tarjeta abre su ficha', hecho.some(h => h[0] === 'abrir' && h[1] === '78940' && h[2] === undefined));
    pulsar((sel) => (sel === '[data-open-tab]' ? { dataset: { openTab: 'seguridad' } } : null));
    ok('un elemento con pestaña abre la ficha en esa pestaña', hecho.some(h => h[0] === 'abrir' && h[2] === 'seguridad'));
    const n = hecho.filter(h => h[0] === 'abrir').length;
    for (const cl of ['.med-dose-filter', '.med-icon-wrapper--filter', '.badge-clickable', '.card-act', '.btn']) {
        pulsar((sel) => (sel !== '[data-open-tab]' && sel.split(', ').includes(cl) ? {} : null));
    }
    ok('la dosis, el icono galénico, las insignias, las acciones y los botones NO abren la ficha',
        hecho.filter(h => h[0] === 'abrir').length === n);
}

// ── 5. Lo que se pinta: igual en las dos vistas ─────────────────────────────────────────────
console.log('— 5. Lo que se pinta —');
{
    const app = appDePrueba();
    const vistos = {};
    Object.assign(app, {
        renderResultsControlBar: (n, f, d, o) => { vistos.barra = o; return '<BARRA/>'; },
        renderRouteFilterChips: (r) => `<VIAS ${r.join()}/>`,
        renderPAFilterChips: (l, o) => { vistos.pa = o; return '<PA/>'; },
        renderDoseFilterChips: (u, s, o) => { vistos.dosis = o; return '<DOSIS/>'; },
        renderGroupedResults: (g, q) => `<LISTA ${q}/>`,
        _listaCeroHtml: (u, s, e) => `<CERO ${e}/>`,
    });
    const lista = { universe: [1, 2], snap: {}, routes: ['VÍA ORAL'], paList: [], paSubgrupos: null, filteredResults: [1], groups: [] };
    const html = app._cuerpoListaHtml(lista, {}, { barra: { showEFG: true }, consulta: 'q', etiquetaCero: 'Etiqueta' });
    ok('orden: barra (con las vías en su panel), principios activos, dosis y lista',
        /<BARRA\/>\s*<PA\/>\s*<DOSIS\/>\s*<div id="grouped-results">\s*<LISTA q\/>/.test(html)
        && vistos.barra?.panelExtra === '<VIAS VÍA ORAL/>' && vistos.barra?.showEFG === true, html.replace(/\s+/g, ' '));
    const cero = app._cuerpoListaHtml({ ...lista, filteredResults: [] }, {}, { etiquetaCero: 'Etiqueta' });
    ok('lista vacía por filtros: el aviso de lista a cero, con la etiqueta de la vista', /<CERO Etiqueta\/>/.test(cero) && !/<LISTA/.test(cero));
    ok('sin banda «Forma:» propia (la familia galénica va en su etiqueta)', !/Forma:/.test(html));
}

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTodo en verde');
process.exit(fallos ? 1 : 0);
