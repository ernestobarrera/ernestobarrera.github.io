#!/usr/bin/env node
/**
 * MedCheck — «Alternativas de suministro» solo ofrece el MISMO principio activo.
 *
 * QUÉ PASÓ (calibración forense, sesión 125, 04/12/2026; verificado contra CIMA ese día):
 *   El modal tomaba `atcs[0]`, que en CIMA es el nivel 3 (`A10A`), y su «filtro estricto» exigía
 *   un código de 7 caracteres, así que no corría nunca; además dejaba pasar todo resultado sin
 *   `atcs`, que son todos los de un listado. La búsqueda era `practiv1=<VTM>`, que CIMA casa por
 *   subcadena. Resultado: FIASP PUMPCART (desabastecido) ofrecía NOVOMIX 30 —insulina asparta
 *   BIFÁSICA, A10AD05, una mezcla— en el mismo grupo «100 U/ml» que las insulinas rápidas
 *   A10AB05; amlodipino ofrecía 289 asociaciones de 337; omeprazol, ~90 esomeprazol.
 *
 * LA REGLA QUE FIJA ESTE BANCO:
 *   1. Con ATC de nivel 5 se busca por ese código (`atc=A10AB05`), nunca por el de nivel 3.
 *   2. Lo que vuelve se queda solo si su VTM es el del medicamento de partida (sin acentos ni
 *      mayúsculas). Sin VTM de partida, la lista va tal cual.
 *   3. Sin ATC 5 se busca por nombre del principio activo, como antes (y el filtro del VTM limpia).
 *   4. De punta a punta: el modal real de FIASP PUMPCART no pinta NOVOMIX.
 *
 * Mutantes que debe matar: volver a `atcs[0]`; quitar el filtro del VTM.
 *
 * Uso: node scripts/medcheck-test-alternativas-suministro.mjs     Salida: exit 0 si todo pasa.
 */
import { fuenteApp } from './lib/cargar-app.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const sandbox = {
    window: {}, document: { addEventListener() {} },
    console: { log() {}, warn() {}, error() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: () => Promise.reject(new Error('sin red en tests')),
    setTimeout, clearTimeout, setInterval, clearInterval,
    Date, Math, JSON, Promise, Map, Set, RegExp, URL, URLSearchParams,
    navigator: { onLine: true }, location: { search: '', href: '' },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(readFileSync(join(ROOT, 'assets/js/cima-api.js'), 'utf8'), sandbox, { filename: 'cima-api.js' });
vm.runInContext(`${fuenteApp(ROOT)}\n;window.__C = MedCheckApp;`, sandbox, { filename: 'cima-app.js' });
const C = sandbox.window.__C;

let fallos = 0;
const ok = (nombre, cond, detalle) => {
    if (cond) console.log(`✓ ${nombre}`);
    else { fallos += 1; console.log(`✗ ${nombre}${detalle !== undefined ? ` — ${detalle}` : ''}`); }
};
const eq = (nombre, got, exp) => ok(nombre, JSON.stringify(got) === JSON.stringify(exp),
    `esperado ${JSON.stringify(exp)}, obtenido ${JSON.stringify(got)}`);

// ── Datos reales de CIMA (04/12/2026), recortados a lo que usa la regla ──────────────────────
const atcs = (c3, c4, c5) => [
    { codigo: c3, nivel: 3 }, { codigo: c4, nivel: 4 }, { codigo: c5, nivel: 5 },
];
const FIASP_PUMPCART = {
    nregistro: '1161160006', nombre: 'FIASP 100 UNIDADES/ML PUMPCART SOLUCION INYECTABLE EN CARTUCHO',
    vtm: { nombre: 'insulina asparta' }, principiosActivos: [{ nombre: 'INSULINA ASPARTA' }],
    atcs: atcs('A10A', 'A10AB', 'A10AB05'),
};
const fila = (nregistro, nombre, vtm, psum = false) => ({
    nregistro, nombre, vtm: { nombre: vtm }, psum, dosis: '100 U/ml',
    formaFarmaceuticaSimplificada: { nombre: 'SOLUCION INYECTABLE' }, labtitular: 'Novo Nordisk A/S',
});
// Lo que devuelve `practiv1=insulina asparta&comerc=1`: 9 filas, NOVOMIX entre ellas.
const LISTADO_PRACTIV1 = [
    fila('1', 'FIASP 100 UNIDADES/ML FLEXTOUCH', 'insulina asparta'),
    fila('2', 'FIASP 100 UNIDADES/ML PENFILL', 'insulina asparta'),
    fila('1161160006', 'FIASP 100 UNIDADES/ML PUMPCART', 'insulina asparta', true),
    fila('4', 'FIASP 100 UNIDADES/ML VIAL', 'insulina asparta'),
    fila('5', 'NOVOMIX 30 FLEXPEN 100 U/ML SUSPENSION INYECTABLE', 'insulina asparta bifásica'),
    fila('6', 'NOVORAPID FLEXPEN 100 U/ML', 'insulina asparta'),
    fila('7', 'NOVORAPID PENFILL 100 U/ML', 'insulina asparta'),
    fila('8', 'NOVORAPID PUMPCART 100 U/ML', 'insulina asparta'),
    fila('9', 'NOVORAPID 100 U/ML VIAL', 'insulina asparta'),
];

const app = Object.create(C.prototype);

// ── 1. Plan: con ATC 5, se busca por él ─────────────────────────────────────────────────────
const plan = app._planAlternativasSuministro(FIASP_PUMPCART);
eq('FIASP: se busca por el ATC de nivel 5', plan.params, { atc: 'A10AB05', comerc: 1 });
ok('FIASP: nunca por el de nivel 3', plan.atc5 !== 'A10A', plan.atc5);
eq('FIASP: VTM de partida', plan.vtm, 'insulina asparta');

// El orden de `atcs` no importa: se elige por `nivel`, no por posición.
const desordenado = { ...FIASP_PUMPCART, atcs: [...FIASP_PUMPCART.atcs].reverse() };
eq('ATC 5 aunque CIMA cambie el orden', app._planAlternativasSuministro(desordenado).atc5, 'A10AB05');

// ── 2. Filtro por VTM ───────────────────────────────────────────────────────────────────────
const filtrados = app._filtrarAlternativasSuministro(LISTADO_PRACTIV1, plan);
eq('el filtro deja las 8 asparta y quita NOVOMIX', filtrados.length, 8);
ok('NOVOMIX fuera', !filtrados.some(m => /NOVOMIX/.test(m.nombre)));

const omeprazol = [fila('a', 'OMEPRAZOL CINFA 20 MG', 'omeprazol'), fila('b', 'ESOMEPRAZOL NORMON 20 MG', 'esomeprazol'),
    fila('c', 'AMLODIPINO/VALSARTAN', 'amlodipino + valsartán')];
eq('omeprazol no arrastra esomeprazol', app._filtrarAlternativasSuministro(omeprazol, { vtm: 'omeprazol' }).map(m => m.nregistro), ['a']);

const aas = [fila('x', 'ADIRO 100 MG', 'Ácido acetilsalicílico'), fila('y', 'AAS 100', 'acido  acetilsalicilico')];
eq('VTM igual sin acentos, mayúsculas ni espacios dobles',
    app._filtrarAlternativasSuministro(aas, { vtm: 'ácido acetilsalicílico' }).length, 2);
eq('sin VTM de partida, la lista va tal cual', app._filtrarAlternativasSuministro(omeprazol, { vtm: '' }).length, 3);
eq('una fila sin VTM no pasa como alternativa', app._filtrarAlternativasSuministro([{ nregistro: 'z', nombre: 'X' }], { vtm: 'omeprazol' }).length, 0);

// ── 3. Sin ATC 5: por nombre, como antes ────────────────────────────────────────────────────
eq('sin ATC 5, monocomponente: practiv1 = VTM',
    app._planAlternativasSuministro({ vtm: { nombre: 'omeprazol' }, atcs: [{ codigo: 'A02B', nivel: 3 }] }).params,
    { comerc: 1, practiv1: 'omeprazol' });
eq('sin ATC 5, asociación: practiv1 y practiv2 sin la sal',
    app._planAlternativasSuministro({ principiosActivos: [{ nombre: 'TRAMADOL HIDROCLORURO' }, { nombre: 'PARACETAMOL' }] }).params,
    { comerc: 1, practiv1: 'tramadol', practiv2: 'paracetamol' });

// ── 4. De punta a punta: el modal real ──────────────────────────────────────────────────────
// La red simulada responde como CIMA: por ATC 5 da solo las rápidas; por practiv1 incluye NOVOMIX.
const pedidas = [];
app.api = {
    getMedicamento: async () => FIASP_PUMPCART,
    searchMedicamentosAll: async (params) => {
        pedidas.push(params);
        const resultados = params.atc === 'A10AB05'
            ? LISTADO_PRACTIV1.filter(m => !/NOVOMIX/.test(m.nombre))
            : LISTADO_PRACTIV1;
        return { resultados, totalFilas: resultados.length, totalDeclarado: resultados.length };
    },
    getATCCategoryName: () => null,
};
app.modal = { classList: { remove() {}, add() {} } };
app.modalBody = { innerHTML: '', querySelectorAll: () => [], querySelector: () => null };
app.renderAlternativeCard = (med) => `<div class="alternative-card">${med.nombre}</div>`;
await app.showSupplyAlternativesByNregistro('1161160006', 'FIASP PUMPCART');
const html = app.modalBody.innerHTML;
ok('el modal se pinta sin error', !/Error al buscar alternativas/.test(html), html.slice(0, 300));
eq('pide a CIMA el ATC 5', pedidas[0], { atc: 'A10AB05', comerc: 1 });
ok('el modal no ofrece NOVOMIX', !/NOVOMIX/.test(html));
ok('el modal ofrece NOVORAPID', /NOVORAPID/.test(html));
ok('la cabecera dice el ATC 5', /A10AB05/.test(html));

// Aunque CIMA devolviera NOVOMIX por el código (no lo hace hoy), el filtro del VTM lo para.
pedidas.length = 0;
app.api.searchMedicamentosAll = async () => ({ resultados: LISTADO_PRACTIV1, totalFilas: 9, totalDeclarado: 9 });
await app.showSupplyAlternativesByNregistro('1161160006', 'FIASP PUMPCART');
ok('segunda barrera: con NOVOMIX en la respuesta, el modal no lo pinta', !/NOVOMIX/.test(app.modalBody.innerHTML));

console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo en verde');
process.exit(fallos ? 1 : 0);
