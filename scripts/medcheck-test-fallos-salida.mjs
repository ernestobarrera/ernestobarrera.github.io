#!/usr/bin/env node
/**
 * MedCheck — un fallo de lectura se dice en palabras, no se cuenta como ausencia y tiene salida.
 *
 * QUÉ PASÓ (auditoría del 30/12/2026, 16 cortes): con CIMA caído la ficha decía «Error: API Error:
 * 503»; Posología, «Error al cargar…» sin botón; el diccionario sin cargar, «No encontramos "gota"»;
 * y Evidencia seguía en «cargando…». Este banco corta la red y mira lo que se lee.
 *
 * Uso: node scripts/medcheck-test-fallos-salida.mjs     Salida: exit 0 si todo pasa.
 */
import { fuenteApp } from './lib/cargar-app.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let red = async () => { throw new TypeError('Failed to fetch'); };
const estado = (status, body = '') => ({
    ok: status >= 200 && status < 300, status, statusText: '', headers: { get: () => 'application/json' },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)), json: async () => body,
});
const nodos = new Map();
const crearNodo = (id) => ({
    id, innerHTML: '', textContent: '', value: '', hidden: true, dataset: {}, isConnected: true, classList: { add() { }, remove() { }, contains: () => false },
    // El botón se conecta por código: se devuelve uno que guarda su manejador.
    querySelector(sel) { return sel === '[data-reintentar]' && /data-reintentar/.test(this.innerHTML) ? { addEventListener: (_, fn) => { this.pulsar = fn; } } : null; },
    querySelectorAll: () => [],
});
const nodo = (id) => { if (!nodos.has(id)) nodos.set(id, crearNodo(id)); return nodos.get(id); };
let celdasFallidas = 0;
const sandbox = {
    window: {},
    document: { addEventListener() { }, getElementById: nodo, querySelector: () => null, querySelectorAll: (s) => (s.includes('evidence-count-retry') ? Array(celdasFallidas).fill({}) : []) },
    console: { log() { }, warn() { }, error() { } },
    localStorage: { getItem: () => null, setItem() { }, removeItem() { } },
    sessionStorage: { getItem: () => null, setItem() { }, removeItem() { } },
    fetch: (u, o) => red(String(u), o),
    setTimeout, clearTimeout, setInterval, clearInterval, Date, Math, JSON, Promise, Map, Set, RegExp, URL, URLSearchParams, AbortSignal,
    navigator: { onLine: true }, location: { search: '', href: '' },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(`${readFileSync(join(ROOT, 'assets/js/cima-api.js'), 'utf8')}\n;window.__Api = CimaAPI;`, sandbox);
vm.runInContext(`${fuenteApp(ROOT)}\n;window.__App = MedCheckApp;`, sandbox);
const { __Api: CimaAPI, __App: MedCheckApp } = sandbox.window;

let fallos = 0;
const ok = (nombre, cond, detalle = '') => {
    if (cond) { console.log(`  ok     ${nombre}`); return; }
    fallos++; console.log(`  FALLO  ${nombre}${detalle ? `\n         ${String(detalle).replace(/\s+/g, ' ').slice(0, 400)}` : ''}`);
};
const TECNICO = /API Error|Failed to fetch|Load failed|NetworkError|undefined/;
const nuevaApp = () => {
    nodos.clear();
    const app = Object.create(MedCheckApp.prototype);
    app.api = new CimaAPI();
    app._enlaceSeccionCima = () => '<a href="https://cima.aemps.es">Ver sección en CIMA ↗</a>';
    return app;
};
const MED = { nregistro: '63355', nombre: 'ENALAPRIL' };

console.log('\n— Apartados de la ficha —');
const PESTANAS = [
    ['4.1', 'indications-tab-content', a => a.loadIndicationsContent('63355', 'ENALAPRIL', MED)],
    ['4.2', 'posology-tab-content', a => a.loadPosologyContent('63355', 'ENALAPRIL', MED)],
    ['4.5', 'interactions-tab-content', a => a.loadInteractionsContent('63355', MED)],
    ['4.8', 'adverse-tab-content', a => a.loadAdverseReactionsContent('63355', MED)],
];
for (const [sec, id, cargar] of PESTANAS) {
    for (const [corte, r] of [['503', async () => estado(503)], ['sin red', async () => { throw new TypeError('Failed to fetch'); }], ['sin red en Safari', async () => { throw new TypeError('Load failed'); }]]) {
        red = r;
        const app = nuevaApp();
        await cargar(app);
        const html = nodo(id).innerHTML;
        ok(`${sec}, ${corte}: lo dice, sin texto técnico y con Reintentar`,
            html.includes(`No se pudo cargar la sección ${sec}`) && !TECNICO.test(html) && typeof nodo(id).pulsar === 'function', html);
    }
    let pedidas = 0;
    red = async () => { pedidas++; return estado(503); };
    const app = nuevaApp();
    await cargar(app);
    const antes = pedidas;
    nodo(id).pulsar();
    await new Promise(r => setTimeout(r, 5));
    ok(`${sec}: Reintentar vuelve a pedirla`, pedidas > antes, `${antes} → ${pedidas}`);
    red = async () => estado(204);
    const app2 = nuevaApp();
    await cargar(app2);
    ok(`${sec}, 204: es respuesta de CIMA, no fallo; sin Reintentar`, /no disponible/.test(nodo(id).innerHTML) && !/Reintentar/.test(nodo(id).innerHTML), nodo(id).innerHTML);
}

console.log('\n— Abrir la ficha —');
{
    const app = nuevaApp();
    const caja = crearNodo('modal-body');
    let vueltas = 0;
    app._pintarFalloLectura(caja, 'No se pudo abrir la ficha', new Error('API Error: 503 '), { reintentar: () => vueltas++ });
    caja.pulsar();
    ok('aviso sin código HTTP y con Reintentar', /No se pudo abrir la ficha/.test(caja.innerHTML) && !TECNICO.test(caja.innerHTML) && vueltas === 1, caja.innerHTML);
    const fuente = MedCheckApp.prototype.openMedDetails.toString();
    ok('openMedDetails usa ese aviso y no pinta error.message', /_pintarFalloLectura\(this\.modalBody/.test(fuente) && !/\$\{error\.message\}/.test(fuente));
}

console.log('\n— Diccionario de indicaciones —');
{
    red = async () => estado(503);
    const app = nuevaApp();
    let err = null;
    try { await app.api.searchByIndication('gota'); } catch (e) { err = e; }
    ok('sin diccionario, «gota» es un fallo y no un «no reconocido»', err?.code === 'DICCIONARIO_SIN_CARGAR', err);
    const caja = nodo('indication-results');
    app.handleSearchError(caja, err || new Error('x'));
    ok('lo dice y ofrece Reintentar', /diccionario/.test(caja.innerHTML) && /_relanzarIndicacion/.test(caja.innerHTML), caja.innerHTML);
    red = async (u) => (u.includes('clinical-ontology') ? estado(200, { terms: { gota: { atc: ['M04AA'], label: 'Gota' } } }) : estado(503));
    await app.api._loadClinicalOntology();
    ok('al repetir se vuelve a pedir, y carga', app.api._clinicalOntologyLoaded === true && app.api._clinicalOntologyFallo === false);
    const evidencia = MedCheckApp.prototype.renderEvidenceTab.toString();
    ok('Evidencia no se queda repintando si el diccionario falló', /_clinicalOntologyLoaded && !this\.api\._clinicalOntologyFallo/.test(evidencia));
}

console.log('\n— Búsquedas —');
for (const [caja, repite] of [['search-results', 'performSearch'], ['indication-results', '_relanzarIndicacion']]) {
    const casos = { 'API Error: 503 ': {}, 'Failed to fetch': {}, 'Load failed': {}, lento: { code: 'TIMEOUT' }, grupos: { code: 'CONSULTA_FALLIDA' }, leer: { code: 'BUSQUEDA_SIN_LEER' } };
    for (const [msg, extra] of Object.entries(casos)) {
        const app = nuevaApp();
        app.handleSearchError(nodo(caja), Object.assign(new Error(msg), extra));
        const html = nodo(caja).innerHTML;
        ok(`${caja}, ${extra.code || msg.trim()}: en palabras y con Reintentar`, !TECNICO.test(html) && html.includes(repite), html);
    }
}

console.log('\n— Evidencia —');
{
    const app = nuevaApp();
    celdasFallidas = 3; app._evRevisarFallos();
    ok('faltan recuentos: aviso visible, con Reintentar y sin afirmar ausencia', !nodo('evidence-fallo').hidden && /Faltan 3 recuentos/.test(nodo('evidence-fallo').innerHTML) && /No significa que no haya artículos/.test(nodo('evidence-fallo').innerHTML));
    celdasFallidas = 0; app._evRevisarFallos();
    ok('cuando llegan todos, el aviso se va', nodo('evidence-fallo').hidden === true && nodo('evidence-fallo').innerHTML === '');
    app._fetchPubmedCount = async () => { throw new Error('ncbi'); };
    await app._loadEvidenceSparkline('enalapril');
    ok('gráfica sin ningún dato: deja de decir «cargando…»', nodo('evidence-sparkline-meta').textContent === 'sin respuesta de PubMed' && !nodo('evidence-fallo').hidden, nodo('evidence-sparkline-meta').textContent);
    app._fetchPubmedCount = async () => 12;
    app._evidenceCountCache = new Map();
    await app._loadEvidenceSparkline('enalapril');
    ok('al completarse se retira la marca de incompleta', nodo('evidence-sparkline').dataset.incompleta === undefined && /pico/.test(nodo('evidence-sparkline-meta').textContent), nodo('evidence-sparkline-meta').textContent);
    app.api.searchReecStudies = async () => null;
    await app._loadReecCount('enalapril');
    ok('REec no contesta: lo dice y se puede repetir', /sin respuesta/.test(nodo('evcount-reec').innerHTML) && !/>0</.test(nodo('evcount-reec').innerHTML), nodo('evcount-reec').innerHTML);
}

console.log('\n— Orden de los grupos —');
{
    const app = nuevaApp();
    const g = (...n) => n.map(x => ({ meds: Array(x) }));
    ok('dice el criterio real', /por número de medicamentos, de más a menos/.test(app._ordenGruposHtml(g(9, 4, 1))));
    ok('si lo buscado va primero, lo dice', /Primero, lo que has buscado/.test(app._ordenGruposHtml(g(23, 49, 5))));
    ok('con un solo grupo no hay nada que decir', app._ordenGruposHtml(g(9)) === '');
}

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTodo en verde.');
process.exit(fallos ? 1 : 0);
