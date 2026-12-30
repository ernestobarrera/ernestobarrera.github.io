#!/usr/bin/env node
/**
 * MedCheck — test del hueco de las marcas que llegan tarde a la tarjeta (envase y financiación)
 *
 * Hasta el 30/12/2026 las dos marcas aparecían con la lista ya pintada: la tarjeta crecía hasta
 * tres líneas y el pulsador de otro medicamento quedaba bajo el dedo. Contrato que se fija:
 *   - los dos índices se piden al empezar la búsqueda (y desde la primera letra), no al pintar;
 *   - el sello de financiación se pide a la vez que el índice, y si no se puede pedir, la búsqueda sigue;
 *   - mientras falta el índice, la tarjeta guarda el sitio SIN texto que parezca un dato;
 *   - sin dato, el hueco se queda ocupando su sitio, vacío e invisible.
 *
 * Uso: node scripts/medcheck-test-hueco-tarjeta.mjs
 */
import { fuenteApp } from './lib/cargar-app.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const pedidas = [];
const sandbox = {
    window: {},
    document: { addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] },
    console: { log() {}, warn() {}, error() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: (url) => { pedidas.push(String(url)); return new Promise(() => {}); },
    setTimeout, clearTimeout, setInterval, clearInterval,
    Date, Math, JSON, Promise, Map, Set, RegExp, URL, URLSearchParams, AbortSignal,
    navigator: { onLine: true }, location: { search: '', href: '' },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
const fuente = fuenteApp(ROOT);
vm.runInContext(`${fuente}\n;window.__MedCheckAppClass = MedCheckApp;`, sandbox);
const Clase = sandbox.window.__MedCheckAppClass;
const nueva = (extra = {}) => Object.assign(Object.create(Clase.prototype), { api: { cloudflareProxy: 'https://w' } }, extra);
const turno = () => new Promise((r) => setTimeout(r, 0));

let fallos = 0;
const ok = (cond, nombre, detalle = '') => {
    if (cond) { console.log(`✓ ${nombre}`); return; }
    fallos += 1;
    console.log(`✗ ${nombre}${detalle ? `\n    ${detalle}` : ''}`);
};

/** Un <span> de mentira con lo que usa `_rellenarHueco`. */
const hueco = (clases, hidden = false, dataset = {}) => {
    const c = new Set(clases);
    return {
        isConnected: true, hidden, innerHTML: '', title: '', dataset, atributos: { 'aria-hidden': 'true' },
        classList: { contains: (x) => c.has(x), add: (x) => c.add(x), remove: (x) => c.delete(x) },
        removeAttribute(a) { delete this.atributos[a]; },
    };
};
const ESPERA = 'med-detail-tag--espera';
const SIN_DATO = 'med-detail-tag--sin-dato';

console.log('\n— Cuándo se piden los índices —');
{
    const a = nueva();
    a._pedirIndicesLista();
    await turno();
    ok(pedidas.some(u => u.includes('packs-index')) && pedidas.some(u => u.includes('financiacion-index')),
        'se piden envases y financiación juntos', pedidas.join(' '));
    ok(pedidas.some(u => u.includes('/bifimed/meta')),
        'el sello se pide sin esperar a que baje el índice (que aquí no llega nunca)', pedidas.join(' '));
    const n = pedidas.length;
    a._pedirIndicesLista();
    await turno();
    ok(pedidas.length === n, 'pedirlos otra vez no hace ninguna petición');

    const cuerpo = (nombre) => { const i = fuente.search(new RegExp(`\\n {4}(async )?${nombre}\\(`)); return fuente.slice(i, fuente.indexOf('\n    }\n', i)); };
    ok(/_pedirIndicesLista\(\)/.test(cuerpo('performSearch')), 'Buscar los pide al empezar');
    ok(/_pedirIndicesLista\(\)/.test(cuerpo('_recogerSelectorAlBuscar')), 'Indicaciones los pide al empezar');
    ok((fuente.match(/addEventListener\('input', \(\) => this\._pedirIndicesLista\(\)\);/g) || []).length === 2,
        'las dos cajas los piden desde la primera letra');

    const signal = sandbox.AbortSignal;
    sandbox.AbortSignal = undefined;
    const viejo = nueva();
    let lanza = false;
    try { viejo._pedirIndicesLista(); } catch { lanza = true; }
    await turno();
    ok(!lanza, 'un navegador sin AbortSignal.timeout pierde las marcas, no la búsqueda');
    sandbox.AbortSignal = signal;
}

console.log('\n— La tarjeta mientras espera —');
{
    const m = {
        nregistro: '1', nombre: 'ENALAPRIL X 5 MG COMPRIMIDOS EFG', dosis: '5 mg', comerc: true, labtitular: 'X',
        formaFarmaceutica: { nombre: 'COMPRIMIDO' }, formaFarmaceuticaSimplificada: { nombre: 'COMPRIMIDO' },
    };
    const metodo = Object.getOwnPropertyNames(Clase.prototype).find(n => {
        if (n === 'constructor') return false;
        const d = Object.getOwnPropertyDescriptor(Clase.prototype, n);
        return typeof d.value === 'function' && String(d.value).includes('data-packs-nreg="${');
    });
    const pinta = (extra, med = m) => nueva({
        _medRenderCache: new Map(), isFavorite: () => false, filterState: null, userProfile: {},
        modal: { classList: { contains: () => true } }, ...extra,
    })[metodo](med);
    const etiqueta = (html, dato) => html.match(new RegExp(`<span class="[^"]*"[^>]*data-${dato}-nreg="1"[^>]*></span>`))?.[0] || '';

    const esperando = pinta({});
    for (const d of ['packs', 'fin']) {
        const e = etiqueta(esperando, d);
        ok(e.includes(ESPERA) && !/ hidden/.test(e) && /aria-hidden="true"/.test(e), `${d}: guarda el sitio, sin texto y callado para el lector de pantalla`, e);
    }
    const listos = pinta({ _packsIndex: {}, _financingIndexUsable: true });
    const caidos = pinta({ _packsIndex: {}, _financingIndexUsable: false });
    const retirado = pinta({}, { ...m, comerc: false });
    for (const [html, cuando] of [[listos, 'con los índices en memoria'], [caidos, 'con el índice ya descartado'], [retirado, 'en un no comercializado']]) {
        ok(['packs', 'fin'].every(d => / hidden/.test(etiqueta(html, d)) && !etiqueta(html, d).includes(ESPERA)), `${cuando} no se reserva nada`);
    }
}

console.log('\n— Cuando llega, o no llega —');
{
    const a = nueva();
    const s = hueco([ESPERA]);
    a._rellenarHueco(s, '<b>28</b>', 'tip');
    ok(s.innerHTML === '<b>28</b>' && s.title === 'tip' && !s.classList.contains(ESPERA) && !('aria-hidden' in s.atributos),
        'el dato ocupa el hueco y se anuncia');
    a._rellenarHueco(s, '<b>otro</b>');
    ok(s.innerHTML === '<b>28</b>', 'un hueco ya relleno no se repisa');

    const vacio = hueco([ESPERA]);
    a._rellenarHueco(vacio, '');
    ok(vacio.classList.contains(SIN_DATO) && !vacio.hidden && vacio.innerHTML === '', 'sin dato se queda vacío y sin encoger la tarjeta');
    const oculto = hueco([], true);
    a._rellenarHueco(oculto, null);
    ok(oculto.hidden && !oculto.classList.contains(SIN_DATO), 'sin reserva y sin dato sigue oculto, como siempre');

    const fin = hueco([ESPERA], false, { finNreg: '1' });
    const caido = nueva({ _loadFinancingIndex: async () => ({}), _financingIndexUsable: false });
    caido._hydrateFinancingTags({ querySelectorAll: () => [fin] });
    await turno();
    ok(fin.classList.contains(SIN_DATO) && fin.innerHTML === '', 'si el índice de financiación no vale, la pastilla vacía deja de verse y no afirma nada');
}

console.log('\n— La hoja de estilos —');
{
    const css = readFileSync(join(ROOT, 'assets/css/cima-app.css'), 'utf8');
    const antes = css.match(/\.med-detail-tag--espera::before\s*\{([^}]*)\}/)?.[1] || '';
    ok(/content:\s*"\\00a0"/.test(antes), 'el hueco tiene el alto de una línea, sin ninguna palabra');
    ok(/\.med-detail-tag--sin-dato\s*\{\s*visibility:\s*hidden/.test(css), 'sin dato se esconde con visibility, que conserva el sitio');
}

console.log(fallos === 0 ? '\nOK — todas las aserciones pasan\n' : `\n${fallos} FALLO(S)\n`);
process.exit(fallos === 0 ? 0 : 1);
