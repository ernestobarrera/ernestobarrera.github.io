#!/usr/bin/env node
/**
 * MedCheck — Buscar sin callejones (COLA 44, sesión 168, 29/12/2026).
 *
 * QUÉ PASABA: «hipertensión», «insomnio» o «cistitis» daban «Sin resultados» en Buscar sin decir
 * que Indicaciones sí las conoce (57 de 75 consultas corrientes); «tos» pintaba 2.064 medicamentos
 * por «recubierTOS»; y un ATC, el código de la caja, el de barras y «AAS» daban cero.
 *
 * LO QUE FIJA:
 *   - los códigos se leen por su forma; un dígito de control que no cuadra AVISA, no bloquea;
 *   - siete cifras sueltas se prueban antes como están (pueden ser un nº de registro);
 *   - un ATC pasa por `searchByATC` (CIMA casa por trozo) y, si no hay grupo, sigue como texto;
 *   - la oferta a Indicaciones no sale con un principio activo ni con una marca, y no busca sola;
 *   - «términos similares» lo son de verdad, o el bloque no se pinta.
 *
 * Uso: node scripts/medcheck-test-callejones.mjs     Salida: exit 0 si todo pasa.
 */
import { fuenteApp } from './lib/cargar-app.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const leer = (r) => readFileSync(join(ROOT, r), 'utf8');

const nodos = new Map();
const nodo = (id) => {
    if (!nodos.has(id)) nodos.set(id, { id, innerHTML: '', value: '', dataset: {}, classList: { add() { }, remove() { } } });
    return nodos.get(id);
};
const sandbox = {
    window: {},
    document: { addEventListener() { }, getElementById: nodo },
    console: { log() { }, warn() { }, error() { } },
    localStorage: { getItem: () => null, setItem() { }, removeItem() { } },
    sessionStorage: { getItem: () => null, setItem() { }, removeItem() { } },
    fetch: () => Promise.reject(new TypeError('sin red en el banco')),
    setTimeout, clearTimeout, setInterval, clearInterval,
    Date, Math, JSON, Promise, Map, Set, RegExp, URL, URLSearchParams, AbortSignal, TextEncoder,
    navigator: { onLine: true }, location: { search: '', href: '' },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(`${leer('assets/js/cima-api.js')}\n;window.__C = CimaAPI;`, sandbox, { filename: 'cima-api.js' });
vm.runInContext(`${fuenteApp(ROOT)}\n;window.__A = MedCheckApp;`, sandbox, { filename: 'cima-app.js' });
const CimaAPI = sandbox.window.__C;
const MedCheckApp = sandbox.window.__A;
CimaAPI.CLINICAL_DICTIONARY = JSON.parse(leer('assets/data/clinical-ontology.json')).terms;
const normInn = (v) => String(v).toLowerCase().trim().normalize('NFD').replace(/[̀-ͯ]/g, '');
const inn = JSON.parse(leer('assets/data/inn-es-en.json'));
sandbox.window.innDict = {
    loaded: true, load: async () => { }, norm: normInn,
    map: Object.fromEntries(Object.entries(inn.map || inn).map(([k, v]) => [normInn(k), v])),
};

let fallos = 0;
const ok = (nombre, cond, detalle = '') => {
    if (cond) { console.log(`  ok     ${nombre}`); return; }
    fallos++; console.log(`  FALLO  ${nombre}${detalle ? `\n         ${detalle}` : ''}`);
};
const med = (nregistro, nombre) => ({ nregistro, nombre });
const nuevaApp = ({ numero = {}, cn = {}, soloRetirados = {}, atc = {}, texto = [] } = {}) => {
    const a = Object.create(MedCheckApp.prototype);
    a.api = new CimaAPI();
    a.api._clinicalOntologyLoaded = true;
    a.pedido = [];
    a.api.searchByNumber = async (q, f = {}) => {
        a.pedido.push(`numero:${q}`);
        if (!/^\d+$/.test(q)) return null;
        const l = numero[q] || (f.comerc ? [] : soloRetirados[q]) || [];
        return l.length || /^\d{6,7}$/.test(q) ? { resultados: l, totalFilas: l.length } : null;
    };
    a.api.searchMedicamentos = async (p) => { a.pedido.push(`cn:${p.cn}`); const l = cn[p.cn] || []; return { resultados: l, totalFilas: l.length }; };
    a.api.searchByATC = async (c, o) => { a.pedido.push(`atc:${c}:${o.comercializados}`); return { resultados: [], totalFilas: 0, sinVerificar: [], ...atc[c] }; };
    a._performSmartSearch = async (q) => { a.pedido.push(`texto:${q}`); return { resultados: texto, totalFilas: texto.length }; };
    return a;
};
const j = JSON.stringify;

console.log('\n— Leer el código —');
{
    // EAN-13 publicados: 8470007127291 (CN 712729) y 8470007006930 (CN 700693).
    ok('dígito de control = el del EAN-13 de 847000 + CN', CimaAPI.digitoControlCN('712729') === 1 && CimaAPI.digitoControlCN('700693') === 0);
    for (const q of ['C.N. 712729', 'CN712729', 'cn: 712729.1', 'C. N. 712729-1', '712729.1', '712729-1', '8470007127291', '08470007127291',
        '0108470007127291', '01084700071272911728063010ABC123', '(01)08470007127291(17)280630']) {
        const r = CimaAPI.leerCodigo(q);
        ok(`«${q}» → 712729`, r?.tipo === 'cn' && r.codigo === '712729' && r.control !== false, j(r));
    }
    ok('dígito que no cuadra: se lee y se marca', j(CimaAPI.leerCodigo('712729.3')) === j({ tipo: 'cn', codigo: '712729', control: false }));
    for (const q of ['C09', 'c09a', 'C09AA', 'c09aa02']) ok(`«${q}» → ATC`, CimaAPI.leerCodigo(q)?.codigo === q.toUpperCase());
    for (const q of ['712729', '7127291', '67605', 'enalapril', 'C0', 'C09AA2', 'E10', 'K10', 'CN', 'cn 12', '8412345678905', 'omega 3', '01)08470007127291', ''])
        ok(`«${q}» no se toca`, CimaAPI.leerCodigo(q) === null, j(CimaAPI.leerCodigo(q)));
}

console.log('\n— Qué se pregunta a CIMA —');
{
    const SIN = [med('1', 'SINTROM 4 mg COMPRIMIDOS')];
    let a = nuevaApp({ cn: { 712729: SIN }, numero: { 712729: [med('712729', 'OTRO, CON ESE REGISTRO')] } });
    let r = await a._buscarConsulta('C.N. 712729', { comerc: 1 });
    ok('código de la caja: por identificador, nunca como texto', r.resultados.length === 1 && r.resultados[0] === SIN[0] && r.interpretada.codigo === '712729' && a.pedido.join() === 'cn:712729', a.pedido.join());

    a = nuevaApp({ cn: { 712729: SIN }, soloRetirados: { 7127291: [med('7127291', 'REGISTRO RETIRADO')] } });
    r = await a._buscarConsulta('7127291', { comerc: 1 });
    ok('siete cifras de un registro no comercializado: no se cambia por otro medicamento', !r.resultados.length && !r.interpretada, j(r));
    a = nuevaApp({ cn: { 712729: SIN } });
    r = await a._buscarConsulta('7127291', { comerc: 1 });
    ok('siete cifras: primero como están, luego sin el control', a.pedido.join() === 'numero:7127291,numero:7127291,cn:712729' && r.interpretada?.codigo === '712729', a.pedido.join());
    a = nuevaApp({ numero: { 7127291: [med('7127291', 'WAYLIVRA')] }, cn: { 712729: SIN } });
    r = await a._buscarConsulta('7127291', { comerc: 1 });
    ok('siete cifras que ya son un registro: ese y no otro', r.resultados[0].nombre === 'WAYLIVRA' && !r.interpretada, j(r));
    a = nuevaApp({ cn: { 712729: SIN } });
    r = await a._buscarConsulta('7127295', { comerc: 1 });
    ok('siete cifras cuyo control no cuadra: no se recorta', !r.resultados.length && !r.interpretada, j(r));

    a = nuevaApp({ atc: { C09AA02: { resultados: [med('2', 'ENALAPRIL')] } } });
    r = await a._buscarConsulta('c09aa02', { comerc: 1 });
    ok('ATC: por su grupo y con el ámbito «Comercializado»', r.interpretada?.tipo === 'atc' && a.pedido.join() === 'atc:C09AA02:true', a.pedido.join());
    a = nuevaApp({ atc: { C09AA02: { resultados: [med('2', 'ENALAPRIL')] } } });
    await a._buscarConsulta('C09AA02', {});
    ok('ATC sin «Comercializado»: también los no comercializados', a.pedido[0] === 'atc:C09AA02:false', a.pedido.join());
    a = nuevaApp({ atc: { C09AA02: { resultados: [med('2', 'ENALAPRIL')], sinVerificar: ['9', '8'] } } });
    r = await a._buscarConsulta('C09AA02', { comerc: 1 });
    ok('ATC con medicamentos sin comprobar: lista marcada como incompleta', r.incompleta?.fallidas === 2, j(r));
    a = nuevaApp({ atc: { C09AA02: { resultados: [], sinVerificar: ['9'] } } });
    let cod = null;
    try { await a._buscarConsulta('C09AA02', { comerc: 1 }); } catch (e) { cod = e.code; }
    ok('ATC sin ninguno comprobado: error, nunca «Sin resultados» ni texto', cod === 'BUSQUEDA_SIN_LEER' && !a.pedido.some(p => p.startsWith('texto')), String(cod));
    a = nuevaApp({ texto: [med('3', 'VITAMINA B12')] });
    r = await a._buscarConsulta('B12', { comerc: 1 });
    ok('«B12»: no hay grupo, se busca como texto', r.resultados[0].nombre === 'VITAMINA B12' && !r.interpretada && a.pedido.includes('texto:B12'), a.pedido.join());
    ok('«AAS» se pregunta también como acetilsalicílico', nuevaApp()._paSynonyms.aas === 'acetilsalicilico');
}

console.log('\n— La oferta a Indicaciones —');
{
    const a = nuevaApp();
    const de = (q) => a._ofertaIndicacion(q);
    for (const [q, t] of [['hipertension', 'hipertensión'], ['Insomnio', 'insomnio'], ['cistitis', 'infección urinaria'], ['infección de orina', 'infección urinaria'],
        ['laxantes', 'estreñimiento'], ['arGLP1', 'glp1'], ['AR-GLP1', 'glp1'], ['IBP', 'ibp'], ['tos', 'tos'], ['gota', 'gota']]) {
        const r = await de(q);
        ok(`«${q}» → ${t}`, r?.exacta && r.terminos.includes(t), j(r));
    }
    const h = await de('prostata');
    ok('término a medias: se ofrece como no exacto', h && !h.exacta && h.terminos.includes('hbp'), j(h));
    for (const q of ['omeprazol', 'metronidazol', 'enoxaparina', 'hierro', 'Ácido acetilsalicílico', 'adalimumab', '654179', 'C09AA02', 'C.N. 654179', 'a', 'zzzz'])
        ok(`«${q}» no ofrece nada`, await de(q) === null, j(await de(q)));

    const lista = (...n) => ({ resultados: n.map((x, i) => med(String(i), x)) });
    const tos = await de('tos');
    ok('«tos» con lista ajena: la oferta sale', a._ofertaConLista(tos, 'tos', lista('ATORVASTATINA RECUBIERTOS'))?.terminos[0] === 'tos');
    ok('«tos» con un medicamento que empieza por «toseína»: sale igual', !!a._ofertaConLista(tos, 'tos', lista('TOSEINA 2 mg/ml')));
    ok('«ozempic»: es una marca, calla', a._ofertaConLista(await de('ozempic'), 'ozempic', lista('OZEMPIC 1 mg')) === null);
    ok('no exacta y con lista: calla', a._ofertaConLista(h, 'prostata', lista('PROSTATA TEST')) === null);
    ok('no exacta, pero la frase no dio nada: sale', a._ofertaConLista(h, 'prostata x', { ...lista('OTRO'), ampliada: { sinUsar: ['x'] } }) === h);

    const colgada = nuevaApp();
    colgada.api._loadClinicalOntology = () => new Promise(() => { });
    const t0 = Date.now();
    ok('un fichero que no llega no retiene la búsqueda', await colgada._ofertaIndicacion('tos') === null && Date.now() - t0 < 3000);
}

console.log('\n— Solo pinta la última búsqueda —');
{
    // `performSearch` real; se retiene la primera respuesta y se suelta después de la segunda.
    const montar = async (primera) => {
        const a = nuevaApp();
        const pintado = [];
        nodo('filter-comerc').checked = true;
        for (const f of ['showToast', '_resetResultFilters', '_loadFinancingIndex', '_marcarEstadoApi', 'updateURL', '_pintarSugerenciasErrata', '_pintarOfertaGrupo']) a[f] = () => { };
        a._casillasBuscador = (v) => pintado.push(`casillas:${v}`);
        a._searchURLParams = () => ({});
        a._emptyFilterState = () => ({});
        a.displaySearchResults = (d) => pintado.push(`lista:${d.resultados[0].nombre}`);
        a.handleSearchError = () => pintado.push('error');
        let soltar;
        const retenida = new Promise((r, x) => { soltar = () => (primera instanceof Error ? x(primera) : r(primera)); });
        a._buscarConsulta = (q) => (q === 'enalapril' ? retenida : Promise.resolve({ resultados: [med('1', 'IBUPROFENO')], totalFilas: 1 }));
        nodo('search-input').value = 'enalapril';
        const p1 = a.performSearch();
        nodo('search-input').value = 'ibuprofeno';
        await a.performSearch();
        soltar();
        await p1;
        return { pintado, a };
    };
    for (const [que, primera] of [['con lista', { resultados: [med('2', 'ENALAPRIL')], totalFilas: 1 }], ['con cero', { resultados: [], totalFilas: 0 }], ['con error', new Error('red')]]) {
        const { pintado, a } = await montar(primera);
        ok(`la primera llega tarde ${que}: no toca nada`, pintado.join() === 'casillas:false,casillas:false,lista:IBUPROFENO' && a.lastSearchResults?.resultados[0].nombre === 'IBUPROFENO', pintado.join());
    }
}

console.log('\n— Cada búsqueda nueva cuenta una vez, por cómo acabó y sin lo escrito (COLA 74) —');
{
    const lista = { resultados: [med('1', 'IBUPROFENO')], totalFilas: 1 };
    const cero = { resultados: [], totalFilas: 0 };
    const correr = async (respuestas, { opciones = {}, oferta = null, atras = false, repetir = false } = {}) => {
        const a = nuevaApp();
        const eventos = [];
        const cola = [...respuestas];
        nodo('filter-comerc').checked = respuestas.length > 1;
        for (const f of ['showToast', '_resetResultFilters', '_loadFinancingIndex', '_marcarEstadoApi', 'updateURL', '_pintarSugerenciasErrata', '_pintarOfertaGrupo', 'handleSearchError', '_casillasBuscador', 'displaySearchResults']) a[f] = () => { };
        a._htmlSinResultados = () => '';
        a._ofertaIndicacion = async () => oferta;
        a._ofertaConLista = () => null;
        a._searchURLParams = () => ({});
        a._emptyFilterState = () => ({});
        a._buscarConsulta = async () => { const d = cola.length > 1 ? cola.shift() : cola[0]; if (d instanceof Error) throw d; return d; };
        a._trackUi = (...x) => eventos.push(x.join('='));
        a.isPopstateNavigation = atras;
        nodo('search-input').value = 'juan perez';
        await a.performSearch(opciones);
        if (repetir) await a.performSearch({ preserveFilters: true });
        return eventos.join();
    };
    const casos = [
        ['con lista', [lista], {}, 'buscar=lista'],
        ['frase sin nada, lista por palabras', [{ ...lista, ampliada: { sinUsar: [] } }], {}, 'buscar=ampliada'],
        ['solo no comercializados', [cero, lista], {}, 'buscar=retirados'],
        ['cero', [cero], {}, 'buscar=nada'],
        ['cero con salida a Indicaciones', [cero], { oferta: { texto: 'x' } }, 'buscar=nada_indicacion,a_indicaciones=vista'],
        ['CIMA caída: no es «sin resultados»', [new Error('red')], {}, ''],
        ['la misma, relanzada', [lista], { repetir: true }, 'buscar=lista'],
        ['restaurada desde un enlace', [lista], { opciones: { fromURL: true } }, ''],
        ['lanzada por el atajo', [lista], { opciones: { fromURL: true, desdeAtajo: true } }, 'buscar=lista'],
        ['restaurada con Atrás', [lista], { atras: true }, ''],
    ];
    for (const [que, resp, op, esperado] of casos) {
        const e = await correr(resp, op);
        ok(`${que} → ${esperado || 'no cuenta'}`, e === esperado, e);
    }
}

console.log('\n— Las casillas se recogen al empezar, no al llegar la lista (M9) —');
{
    const montar = async (datos, foco = null) => {
        const a = nuevaApp();
        const pasos = [];
        nodo('filter-comerc').checked = false;
        for (const f of ['showToast', '_resetResultFilters', '_loadFinancingIndex', '_marcarEstadoApi', 'updateURL', '_pintarSugerenciasErrata', '_pintarOfertaGrupo', 'handleSearchError']) a[f] = () => { };
        a._casillasBuscador = (v) => pasos.push(`casillas:${v}`);
        a._searchURLParams = () => ({});
        a._emptyFilterState = () => ({});
        a.displaySearchResults = () => pasos.push('lista');
        a._buscarConsulta = async () => { pasos.push('consulta'); if (datos instanceof Error) throw datos; return datos; };
        nodo('search-input').value = 'zzzz';
        sandbox.document.activeElement = foco;
        await a.performSearch();
        sandbox.document.activeElement = null;
        return pasos.join();
    };
    const lista = { resultados: [med('1', 'IBUPROFENO')], totalFilas: 1 };
    const cero = { resultados: [], totalFilas: 0 };
    let p = await montar(lista);
    ok('antes de preguntar a CIMA ya están recogidas', p === 'casillas:false,consulta,lista', p);
    p = await montar(cero);
    ok('con cero, vuelven', p === 'casillas:false,consulta,casillas:true', p);
    p = await montar(new Error('red'));
    ok('con error, vuelven', p === 'casillas:false,consulta,casillas:true', p);
    p = await montar(lista, { closest: (s) => (s === '.search-box .search-options' ? {} : null) });
    ok('a quien está usándolas no se le quitan mientras busca', p === 'consulta,lista', p);
}

console.log('\n— Lo que se pinta —');
{
    const a = nuevaApp();
    const con = a._htmlSinResultados('hipertension', undefined, { oferta: { exacta: true, terminos: ['hipertensión'] } });
    ok('el vacío lleva a Indicaciones y no dice «Sin resultados»', con.includes('app.irAIndicacion(&quot;hipertensión&quot;)') && !con.includes('Sin resultados'), con);
    const sin = a._htmlSinResultados('zzzz', undefined);
    ok('sin oferta, el vacío de siempre', sin.includes('Sin resultados') && !sin.includes('irAIndicacion'));
    const malo = '<img src=x onerror=alert(1)>';
    ok('lo escrito va escapado en los tres textos', ![a._htmlSinResultados(malo, undefined, { oferta: { exacta: true, terminos: [malo] } }),
        a._franjaOfertaIndicacion({ exacta: true, terminos: [malo] }, malo), a._franjaCodigoLeido({ tipo: 'cn', codigo: malo, control: null })].some(h => h.includes('<img')));
    ok('el aviso del dígito sale solo cuando no cuadra', a._franjaCodigoLeido({ tipo: 'cn', codigo: '712729', control: false }).includes('no le corresponde')
        && !a._franjaCodigoLeido({ tipo: 'cn', codigo: '712729', control: null }).includes('no le corresponde'));

    a.lastSearchQuery = 'antihistaminicos';
    a.api.searchATCByName = async () => [{ codigo: 'R06', nombre: 'ANTIHISTAMINICOS', score: 80 }];
    await a._pintarOfertaGrupo('antihistaminicos');
    ok('grupo ATC por su nombre: se ofrece después', nodo('search-oferta').innerHTML.includes('irAIndicacion'));
    nodo('search-oferta').innerHTML = '';
    a.lastSearchQuery = 'otra';
    await a._pintarOfertaGrupo('antihistaminicos');
    ok('si la búsqueda ya es otra, no se pinta', nodo('search-oferta').innerHTML === '');
}

console.log('\n— Términos similares —');
{
    const a = nuevaApp();
    const p = (q) => a._terminosParecidos(q);
    ok('«migraña con aura» → migraña', p('migraña con aura')[0] === 'migraña', j(p('migraña con aura')));
    ok('errata: «hipertensin» → hipertensión', p('hipertensin').includes('hipertensión'), j(p('hipertensin')));
    ok('nada parecido: nada (antes, siempre las ocho primeras)', p('zzzzzz').length === 0 && a.getSimilarTermsSuggestions('zzzzzz') === '');
    ok('como mucho seis', p('cancer').length <= 6);
}

console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo OK');
process.exit(fallos ? 1 : 0);
