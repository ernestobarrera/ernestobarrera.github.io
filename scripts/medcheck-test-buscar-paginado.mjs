#!/usr/bin/env node
/**
 * MedCheck — Buscar trae cada consulta ENTERA, o dice que no la ha traído (COLA 21, 12/12/2026).
 *
 * QUÉ PASABA: la fase 1 de `_performSmartSearch` pedía UNA página por consulta y CIMA sirve 200.
 * Medido contra CIMA el 12/12/2026 con «Comercializado»: `practiv1=atorvastatina` declara 297 y
 * entrega 200; unido a `nombre=atorvastatina` (179), la pantalla decía «207 resultados» como si
 * fueran todos, y faltaban las asociaciones con ezetimiba y la polipíldora. Igual paracetamol
 * (265 → 200), valsartán (268 → 200, se perdía sacubitrilo + valsartán) o sodio (465 → 200).
 *
 * LO QUE FIJA ESTE BANCO:
 *   - cada consulta de la fase 1 se pagina hasta lo que CIMA declara (atorvastatina = 297);
 *   - una búsqueda cuenta una vez en la analítica: solo la página 1 de `nombre` va sin marca;
 *   - una consulta que cabe en una página sigue siendo UNA petición;
 *   - si no llega todo (tope de páginas, recuento cambiado a mitad), la lista lo dice con sus
 *     cifras («declara M y se han traído N»); una lista entera no lleva aviso;
 *   - una página caída deja la lista marcada como incompleta, nunca pintada como completa;
 *   - la fase 2 con un solo principio activo (p. ej. «atorvastatina con») también trae el total;
 *   - acotar a la sustancia elegida conserva el aviso.
 *
 * CÓMO: `_request` y `searchMedicamentosAll` reales sobre un `fetch` falso que pagina de 200.
 *
 * Uso: node scripts/medcheck-test-buscar-paginado.mjs     Salida: exit 0 si todo pasa.
 */
import { fuenteApp } from './lib/cargar-app.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// ── Red paginada: `conjuntos['practiv1=x']` = { meds, total?, paginas?: { n: 'CORTE' | { totalFilas } } }
let conjuntos = {};
let pedidas = [];
const respuesta = ({ status = 200, body = '' }) => ({
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    headers: { get: (h) => (h.toLowerCase() === 'content-type' ? 'application/json' : null) },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
});
const fetchFalso = async (url, opts = {}) => {
    const u = new URL(String(url));
    const p = Number(u.searchParams.get('pagina') || 1);
    const clave = [...u.searchParams].filter(([k]) => !['comerc', 'tamanioPagina', 'pagina'].includes(k))
        .map(([k, v]) => `${k}=${v}`).sort().join('&');
    pedidas.push({ clave, pagina: p, secundaria: opts?.headers?.['X-MC-Autocomplete'] === '1' });
    const c = conjuntos[clave];
    if (!c || !c.meds.length) return respuesta({ status: 204, body: '' });
    const cambio = c.paginas?.[p];
    if (cambio === 'CORTE') throw new TypeError('Failed to fetch');
    const desde = (p - 1) * 200;
    return respuesta({ status: 200, body: {
        totalFilas: cambio?.totalFilas ?? c.total ?? c.meds.length,
        pagina: p, tamanioPagina: 200,
        resultados: c.meds.slice(desde, desde + 200),
    } });
};

// ── Sandbox ──────────────────────────────────────────────────────────────────────────────────
const nodos = new Map();
const nodo = (id) => {
    if (!nodos.has(id)) nodos.set(id, { id, innerHTML: '', value: '', dataset: {}, classList: { add() { }, remove() { } } });
    return nodos.get(id);
};
const sandbox = {
    window: {},
    document: { addEventListener() { }, getElementById: (id) => nodo(id) },
    console: { log() { }, warn() { }, error() { } },
    localStorage: { getItem: () => null, setItem() { }, removeItem() { } },
    sessionStorage: { getItem: () => null, setItem() { }, removeItem() { } },
    fetch: fetchFalso,
    setTimeout, clearTimeout, setInterval, clearInterval,
    Date, Math, JSON, Promise, Map, Set, RegExp, URL, URLSearchParams, AbortSignal, TextEncoder,
    navigator: { onLine: true }, location: { search: '', href: '' },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(`${readFileSync(join(ROOT, 'assets/js/cima-api.js'), 'utf8')}\n;window.__CimaAPIClass = CimaAPI;`, sandbox, { filename: 'cima-api.js' });
vm.runInContext(`${fuenteApp(ROOT)}\n;window.__MedCheckAppClass = MedCheckApp;`, sandbox, { filename: 'cima-app.js' });
const CimaAPI = sandbox.window.__CimaAPIClass;
const MedCheckApp = sandbox.window.__MedCheckAppClass;
if (typeof CimaAPI !== 'function' || typeof MedCheckApp !== 'function') {
    console.error('No se pudieron cargar CimaAPI y MedCheckApp');
    process.exit(1);
}

let fallos = 0;
const ok = (nombre, cond, detalle = '') => {
    if (cond) { console.log(`  ok     ${nombre}`); return; }
    fallos++; console.log(`  FALLO  ${nombre}${detalle ? `\n         ${detalle}` : ''}`);
};
const nuevaApp = () => {
    const a = Object.create(MedCheckApp.prototype);
    a.api = new CimaAPI(); a.api.useProxy = false;
    return a;
};
const buscar = async (q, opciones) => { pedidas = []; return nuevaApp()._performSmartSearch(q, { comerc: 1 }, opciones); };
const de = (clave) => pedidas.filter(p => p.clave === clave);

// ── Fichas: atorvastatina con las cifras de CIMA del 12/12/2026 ──────────────────────────────
// 297 por principio activo; las 179 que lo llevan en el nombre están entre ellas. Las últimas
// (página 2) son las asociaciones: ATORDUO (con ezetimiba) y TRINOMIA (la polipíldora).
const ATORVA = Array.from({ length: 297 }, (_, i) => ({
    nregistro: `A${i}`,
    nombre: i === 295 ? 'ATORDUO 10 MG/10 MG CAPSULAS DURAS' : i === 296 ? 'TRINOMIA 100 MG/20 MG/2,5 MG CAPSULAS DURAS' : `ATORVASTATINA LAB ${i} 20 MG`,
}));
const EN_NOMBRE = ATORVA.slice(0, 179);

console.log('\n— Atorvastatina: la lista llega entera —');
{
    conjuntos = {
        'nombre=atorvastatina': { meds: EN_NOMBRE },
        'practiv1=atorvastatina': { meds: ATORVA },
    };
    const r = await buscar('atorvastatina');
    ok('297 medicamentos, no 200 (antes la unión daba los 200 de la primera página)', r.resultados.length === 297 && r.totalFilas === 297, String(r.resultados.length));
    ok('están la asociación con ezetimiba y la polipíldora (página 2)',
        r.resultados.some(m => m.nombre.startsWith('ATORDUO')) && r.resultados.some(m => m.nombre.startsWith('TRINOMIA')));
    ok('sin aviso: la lista está entera', !r.recortada && !r.incompleta, JSON.stringify({ rec: r.recortada, inc: r.incompleta }));
    ok('practiv1 pide las páginas 1 y 2, ni una más', JSON.stringify(de('practiv1=atorvastatina').map(p => p.pagina).sort()) === '[1,2]', JSON.stringify(de('practiv1=atorvastatina')));
    ok('nombre (179) cabe en una página: una sola petición', de('nombre=atorvastatina').length === 1);
    const sinMarca = pedidas.filter(p => !p.secundaria);
    ok('analítica: la búsqueda cuenta UNA vez (página 1 de nombre)', sinMarca.length === 1 && sinMarca[0].clave === 'nombre=atorvastatina' && sinMarca[0].pagina === 1, JSON.stringify(sinMarca));

    await buscar('atorvastatina', { trackPrimary: false });
    ok('reintento sin «Comercializado» (trackPrimary false): ninguna petición cuenta', pedidas.every(p => p.secundaria), JSON.stringify(pedidas.filter(p => !p.secundaria)));
}

console.log('\n— Lista corta: nada cambia —');
{
    const IBU = Array.from({ length: 74 }, (_, i) => ({ nregistro: `I${i}`, nombre: `IBUPROFENO LAB ${i} 600 MG` }));
    conjuntos = { 'nombre=ibuprofeno': { meds: IBU }, 'practiv1=ibuprofeno': { meds: IBU } };
    const r = await buscar('ibuprofeno');
    ok('74 resultados, sin aviso', r.resultados.length === 74 && !r.recortada && !r.incompleta);
    ok('una petición por consulta (2 en total)', pedidas.length === 2, JSON.stringify(pedidas));
}

console.log('\n— Lo que no llega se dice —');
{
    const MUCHOS = Array.from({ length: 2300 }, (_, i) => ({ nregistro: `S${i}`, nombre: `SODIO ${i}` }));
    conjuntos = { 'practiv1=sod': { meds: MUCHOS } };
    const r = await buscar('sod');
    ok('tope de 10 páginas: llegan 2.000 de 2.300', r.resultados.length === 2000, String(r.resultados.length));
    const rec = r.recortada?.[0];
    ok('…y la lista va marcada como recortada, con sus cifras', r.recortada?.length === 1 && rec.motivo === 'tope' && rec.traidos === 2000 && rec.declarados === 2300, JSON.stringify(r.recortada));
    const franja = nuevaApp()._franjaBusquedaRecortada(r.recortada);
    ok('la franja dice «declara 2300 y se han traído 2000» y pide afinar',
        /Lista incompleta/.test(franja) && /declara 2\.?300 y se han traído 2\.?000/.test(franja) && /más concreto/.test(franja), franja);

    conjuntos = { 'practiv1=atorvastatina': { meds: ATORVA, paginas: { 2: { totalFilas: 299 } } } };
    const c = await buscar('atorvastatina');
    ok('recuento cambiado a mitad: marcada como recortada por recuento', c.recortada?.[0]?.motivo === 'recuento', JSON.stringify(c.recortada));
    const fc = nuevaApp()._franjaBusquedaRecortada(c.recortada);
    ok('…y la franja ofrece reintentar', /cambió su recuento/.test(fc) && /Reintentar/.test(fc), fc);

    conjuntos = {
        'nombre=atorvastatina': { meds: EN_NOMBRE },
        'practiv1=atorvastatina': { meds: ATORVA, paginas: { 2: 'CORTE' } },
    };
    const k = await buscar('atorvastatina');
    ok('página 2 caída: lista marcada incompleta (1 de 2 consultas), nunca entera',
        k.incompleta?.fallidas === 1 && k.incompleta?.consultas === 2 && k.resultados.length === 179, JSON.stringify({ inc: k.incompleta, n: k.resultados.length }));

    ok('lista entera: sin franja', nuevaApp()._franjaBusquedaRecortada(undefined) === '' && nuevaApp()._franjaBusquedaRecortada([]) === '');
}

console.log('\n— Fase 2 con un solo principio activo —');
{
    conjuntos = { 'practiv1=atorvastatina': { meds: ATORVA } };
    const r = await buscar('atorvastatina con');
    ok('«atorvastatina con» (la frase no da nada) trae los 297, no la primera página',
        r.resultados.length === 297 && !!r.ampliada, `${r.resultados.length} ${JSON.stringify(r.ampliada)}`);
}

console.log('\n— Sustancia elegida —');
{
    const app = nuevaApp();
    const data = { resultados: [{ nregistro: '1' }], totalFilas: 1, recortada: [{ motivo: 'tope', traidos: 2000, declarados: 2300 }] };
    app._substanceKey = () => 'x';
    const acotada = app._acotarASustancia(data, { sustancia: 'x' });
    ok('acotar a la sustancia conserva el aviso de lista recortada', acotada.recortada?.length === 1);
}

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTodo OK');
process.exit(fallos ? 1 : 0);
