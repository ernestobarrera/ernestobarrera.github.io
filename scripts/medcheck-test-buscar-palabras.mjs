#!/usr/bin/env node
/**
 * MedCheck — Buscar cuando la frase entera no da nada (sesión 126, 04/12/2026).
 *
 * QUÉ PASABA: la fase 2 de `_performSmartSearch` UNÍA en silencio las listas de cada palabra.
 * Medido contra CIMA el 04/12: «atorvastatina ezetimiba» pintaba 297 + 256 medicamentos mezclados
 * (las asociaciones son 87); «ibuprofeno 600 sobres» metía HIBOR porque `practiv1=600` casa con
 * bemiparina; «hierro sulfato gotas» traía todos los sulfatos (salbutamol, morfina…).
 *
 * LO QUE FIJA ESTE BANCO (decisión de Ernesto, punto 3 de la cola):
 *   - los principios activos escritos se CRUZAN (`practiv1` + `practiv2`), nunca se unen;
 *   - números y palabras que no son principio activo filtran por nombre, o se dicen no usados;
 *   - un número nunca se pregunta como principio activo;
 *   - la pantalla dice qué se ha buscado de verdad, y el vacío dice por qué;
 *   - «¿Quisiste decir…?» (P2) propone, comprobado en CIMA, y NUNCA busca solo;
 *   - un fallo de red sigue sin poder pintarse como «Sin resultados».
 *
 * CÓMO: `_request` y `searchMedicamentosAll` reales sobre un `fetch` falso que responde por
 * parámetros; los textos se pintan con los métodos reales de `MedCheckApp`.
 *
 * Uso: node scripts/medcheck-test-buscar-palabras.mjs     Salida: exit 0 si todo pasa.
 */
import { fuenteApp } from './lib/cargar-app.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// ── Red: responde por los parámetros de la consulta, sin `comerc` ni paginación ──────────────
let rutas = {};
let pedidas = [];
const clave = (url) => {
    const u = new URL(url);
    const p = [...u.searchParams].filter(([k]) => !['comerc', 'tamanioPagina'].includes(k))
        .map(([k, v]) => `${k}=${v}`).sort();
    return p.join('&');
};
const respuesta = ({ status = 200, body = '' }) => ({
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    headers: { get: (h) => (h.toLowerCase() === 'content-type' ? 'application/json' : null) },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
});
const fetchFalso = async (url) => {
    const k = clave(String(url));
    pedidas.push(k);
    const f = rutas[k] ?? rutas[k.replace(/&?pagina=1$/, '').replace(/^pagina=1&?/, '')];
    if (f === undefined || f === '204') return respuesta({ status: 204, body: '' });
    if (f === 'CORTE') throw new TypeError('Failed to fetch');
    return respuesta({ status: 200, body: f });
};
const lista = (meds, total = meds.length) => ({ resultados: meds, totalFilas: total });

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
const buscar = async (q) => { pedidas = []; return nuevaApp()._performSmartSearch(q, { comerc: 1 }); };

// ── Fichas ───────────────────────────────────────────────────────────────────────────────────
const m = (nregistro, nombre) => ({ nregistro, nombre });
const ATORVA = [m('1', 'ATORVASTATINA CINFA 20 mg'), m('2', 'CARDYL 40 mg'), m('3', 'ATORDUO 10 MG/10 MG CAPSULAS DURAS')];
const EZE = [m('3', 'ATORDUO 10 MG/10 MG CAPSULAS DURAS'), m('4', 'EZETIMIBA NORMON 10 mg'), m('5', 'INEGY 10 mg/20 mg')];
const IBU = [m('10', 'IBUPROFENO CINFA 600 mg COMPRIMIDOS'), m('11', 'IBUPROFENO KERN 400 mg'), m('12', 'IBUPROFENO NORMON 6000 UI FALSO')];
const HIBOR = [m('20', 'HIBOR 2.500 UI ANTI-XA/0,2 ml')];
const ENA_HCTZ = [m('30', 'ENALAPRIL/HIDROCLOROTIAZIDA CINFA 20/12,5 mg COMPRIMIDOS EFG')];
const METF = [m('40', 'METFORMINA CINFA 850 mg')];

console.log('\n— Palabras de la consulta (pura) —');
{
    const t = nuevaApp()._tokensBusqueda('Ibuprofeno 600mg y sobres');
    ok('número con unidad pegada → número; «y» fuera', JSON.stringify(t.map(x => [x.consulta, x.numero])) === '[["ibuprofeno",false],["600",true],["sobres",false]]', JSON.stringify(t));
    const s = nuevaApp()._tokensBusqueda('sulfato ferroso');
    ok('sinónimo de ion aplicado (ferroso → hierro)', s.map(x => x.consulta).join(',') === 'sulfato,hierro', JSON.stringify(s));
    const b = nuevaApp()._tokensBusqueda('atorvastatina/ezetimiba + atorvastatina');
    ok('separa por / y +, sin repetidos', b.map(x => x.consulta).join(',') === 'atorvastatina,ezetimiba', JSON.stringify(b));
    ok('normBusqueda quita acentos y el punto de los miles', MedCheckApp.normBusqueda('Valsartán 1.000 mg') === 'valsartan 1000 mg');
}

console.log('\n— Intersección, no unión —');
{
    rutas = {
        'practiv1=atorvastatina': lista(ATORVA, 297),
        'practiv1=ezetimiba': lista(EZE, 256),
        'pagina=1&practiv1=ezetimiba&practiv2=atorvastatina': lista([ATORVA[2]]),
    };
    const r = await buscar('atorvastatina ezetimiba');
    ok('«atorvastatina ezetimiba» → solo la asociación', r.resultados.length === 1 && r.resultados[0].nregistro === '3', JSON.stringify(r.resultados));
    ok('cruce con el más selectivo en practiv1', pedidas.includes('pagina=1&practiv1=ezetimiba&practiv2=atorvastatina'), pedidas.join(' | '));
    ok('la marca dice qué se buscó, en el orden escrito', JSON.stringify(r.ampliada?.pa) === '["atorvastatina","ezetimiba"]' && !r.incompleta, JSON.stringify(r.ampliada));

    rutas = { 'practiv1=atorvastatina': lista(ATORVA, 297), 'practiv1=metformina': lista(METF, 156) };
    const v = await buscar('atorvastatina metformina');
    ok('sin asociación: vacío, sin error, con los dos principios activos para explicarlo',
        v.resultados.length === 0 && v.ampliada?.pa.length === 2 && v.ampliada.porSeparado[0].total === 297, JSON.stringify(v));

    rutas = { 'practiv1=atorvastatina': lista(ATORVA, 297), 'practiv1=ezetimiba': lista(EZE, 256), 'pagina=1&practiv1=ezetimiba&practiv2=atorvastatina': 'CORTE' };
    let error = null;
    try { await buscar('atorvastatina ezetimiba'); } catch (e) { error = e; }
    ok('el cruce sin red NO se pinta como «Sin resultados»', error?.code === 'BUSQUEDA_SIN_LEER', error?.code || String(error));
}

console.log('\n— Números y palabras sueltas: filtran por nombre o se dicen —');
{
    rutas = { 'practiv1=ibuprofeno': lista(IBU), 'practiv1=600': lista(HIBOR) };
    const r = await buscar('ibuprofeno 600 sobres');
    ok('«600» filtra por nombre: sale el de 600 y no el de 6000', r.resultados.map(x => x.nregistro).join(',') === '10', JSON.stringify(r.resultados));
    ok('un número nunca se pregunta como principio activo (adiós HIBOR)', !pedidas.some(p => p.includes('practiv1=600')), pedidas.join(' | '));
    ok('«sobres» no casa con ningún nombre: se dice no usada', JSON.stringify(r.ampliada?.sinUsar) === '["sobres"]' && JSON.stringify(r.ampliada?.enNombre) === '["600"]', JSON.stringify(r.ampliada));

    rutas = { 'practiv1=ibuprofeno': lista(IBU), 'practiv1=kern': '204' };
    const k = await buscar('ibuprofeno kern');
    ok('una marca o laboratorio filtra por nombre', k.resultados.map(x => x.nregistro).join(',') === '11', JSON.stringify(k.resultados));

    rutas = { 'practiv1=ibuprofeno': lista(IBU), 'practiv1=jarabe': '204' };
    const j = await buscar('ibuprofeno jarabe');
    ok('un filtro que dejaría cero no se aplica: la lista sigue y la palabra se nombra', j.resultados.length === 3 && j.ampliada.sinUsar[0] === 'jarabe', JSON.stringify(j.ampliada));

    rutas = {
        'practiv1=paracetamol': lista([m('50', 'PARACETAMOL CINFA 1 g'), m('51', 'PARACETAMOL NORMON 650 mg')], 3),
        'pagina=2&practiv1=paracetamol': lista([m('52', 'PARACETAMOL KERN 1.000 mg')], 3),
    };
    const p = await buscar('paracetamol kern');
    ok('para filtrar por nombre se pide la lista ENTERA (lo de detrás de la primera página)', p.resultados.map(x => x.nregistro).join(',') === '52', `${JSON.stringify(p.resultados)} · ${pedidas.join(' | ')}`);
    rutas['practiv1=kern'] = '204';
    const p2 = await buscar('paracetamol 1000');
    ok('«1000» casa con «1.000 mg»', p2.resultados.map(x => x.nregistro).join(',') === '52', JSON.stringify(p2.resultados));

    rutas = { 'practiv1=enalapril': lista(ENA_HCTZ, 81), 'practiv1=hidroclorotiazida': lista(ENA_HCTZ, 605), 'pagina=1&practiv1=enalapril&practiv2=hidroclorotiazida': lista(ENA_HCTZ) };
    const e = await buscar('enalapril hidroclorotiazida 12,5');
    ok('decimal con coma filtra por nombre tras el cruce', e.resultados.length === 1 && e.ampliada.enNombre[0] === '12,5', JSON.stringify(e.ampliada));
}

console.log('\n— Una sola palabra: nada nuevo que preguntar —');
{
    rutas = {};
    const r = await buscar('zzqq');
    ok('«zzqq»: vacío y sin repetir la consulta', r.resultados.length === 0 && !r.ampliada && pedidas.length === 2, pedidas.join(' | '));
}

console.log('\n— Pantalla —');
{
    const app = nuevaApp();
    const amp = { frase: 'ibuprofeno 600 <b>', pa: ['ibuprofeno'], enNombre: ['600'], sinUsar: ['<b>'], porSeparado: [{ termino: 'ibuprofeno', total: 158 }] };
    const f = app._franjaBusquedaAmpliada(amp);
    ok('franja: «Nada con la frase», qué contiene y qué filtra', /Nada con la frase/.test(f) && /<strong>ibuprofeno<\/strong>/.test(f) && /«600» en el nombre/.test(f), f);
    ok('franja: escapa lo escrito', !f.includes('<b>') && f.includes('&lt;b&gt;'));
    ok('sin búsqueda ampliada no hay franja', app._franjaBusquedaAmpliada(undefined) === '');

    const v = app._htmlSinResultados('atorvastatina metformina', { frase: 'x', pa: ['atorvastatina', 'metformina'], enNombre: [], sinUsar: [], porSeparado: [{ termino: 'atorvastatina', total: 297 }, { termino: 'metformina', total: 156 }] });
    ok('vacío con dos principios activos: dice por qué y ofrece buscar cada uno', /Ningún medicamento contiene a la vez/.test(v) && /Buscar solo atorvastatina \(297\)/.test(v) && /Buscar solo metformina \(156\)/.test(v), v);
    const v1 = app._htmlSinResultados('zzqq', undefined);
    ok('vacío simple: el «Sin resultados» de siempre, con hueco para la sugerencia', /Sin resultados/.test(v1) && /search-sugerencias/.test(v1) && !/a la vez/.test(v1));
}

console.log('\n— «¿Quisiste decir…?» (P2) —');
{
    ok('transposición cuenta 1 (metfromina → metformina)', MedCheckApp.distanciaErrata('metfromina', 'metformina') === 1);
    ok('sustitución cuenta 1 (omeprasol → omeprazol)', MedCheckApp.distanciaErrata('omeprasol', 'omeprazol') === 1);
    const vocab = new Set(['metformina', 'omeprazol', 'ezetimiba', 'enalapril', 'atorvastatina']);
    ok('palabra correcta: no se corrige', MedCheckApp.candidatosErrata('metformina', vocab).length === 0);
    ok('palabra corta (< 4): no se corrige', MedCheckApp.candidatosErrata('abc', vocab).length === 0);
    const seis = new Set(['abcdef']);
    ok('6 letras: una errata sí, dos no', MedCheckApp.candidatosErrata('abcdex', seis)[0] === 'abcdef' && MedCheckApp.candidatosErrata('abcdxy', seis).length === 0);
    ok('7 o más: hasta dos erratas', MedCheckApp.candidatosErrata('enalaprxx', vocab)[0] === 'enalapril');

    sandbox.window.innDict = { loaded: true, map: { metformina: 'metformin', ezetimiba: 'ezetimibe', atorvastatina: 'atorvastatin', 'acido acetilsalicilico': 'acetylsalicylic acid' } };
    rutas = { 'practiv1=metformina': lista(METF, 156) };
    pedidas = [];
    const s = await nuevaApp()._sugerenciasErrata('metfromina', undefined, { comerc: 1 });
    ok('«metfromina» → metformina, con su total', s.length === 1 && s[0].consulta === 'metformina' && s[0].total === 156, JSON.stringify(s));
    ok('proponer no es buscar: ninguna petición por nombre ni de la consulta corregida entera', !pedidas.some(p => p.startsWith('nombre=')), pedidas.join(' | '));

    rutas = { 'practiv1=ezetimiba': lista(EZE, 256) };
    const s2 = await nuevaApp()._sugerenciasErrata('atorvastatina ezetimiva', { frase: 'atorvastatina ezetimiva', pa: ['atorvastatina'], enNombre: [], sinUsar: ['ezetimiva'], porSeparado: [] }, { comerc: 1 });
    ok('en una frase corrige solo la palabra que falló, sin total', s2.length === 1 && s2[0].consulta === 'atorvastatina ezetimiba' && s2[0].total === null, JSON.stringify(s2));

    rutas = { 'practiv1=acetilsalicilico': lista([m('60', 'ADIRO 100 mg')]) };
    const s3 = await nuevaApp()._sugerenciasErrata('acido acetilsalicilco', { frase: 'x', pa: ['acido'], enNombre: [], sinUsar: ['acetilsalicilco'], porSeparado: [] }, { comerc: 1 });
    ok('vocabulario por palabras de las claves (acetilsalicilco → acetilsalicilico)', s3[0]?.consulta === 'acido acetilsalicilico', JSON.stringify(s3));

    rutas = {};
    const s4 = await nuevaApp()._sugerenciasErrata('metfromina', undefined, { comerc: 1 });
    ok('candidato que en CIMA no da nada: no se propone', s4.length === 0, JSON.stringify(s4));
}

console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo OK');
process.exit(fallos ? 1 : 0);
