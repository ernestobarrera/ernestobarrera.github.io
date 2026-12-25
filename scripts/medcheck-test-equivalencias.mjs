#!/usr/bin/env node
/**
 * MedCheck — Equivalencias da la MISMA lista se parta de la marca que se parta (COLA 43).
 *
 * QUÉ PASÓ (medido el 25/12/2026 contra CIMA): la vista preguntaba solo por la sal de la marca de
 * partida. «Clopidogrel Cinfa» daba 14 de 36, «Clopidogrel Krka» 3, y nada decía que faltaban. El
 * botón de la ficha prometía «dosis y forma» y no filtraba.
 *
 * LO QUE FIJA ESTE BANCO:
 *   1. El plan une tres consultas: la sal, el ATC de nivel 5 y el nombre del VTM.
 *   2. Tres marcas con tres sales distintas dan la misma lista, sin repetidos ni otros principios.
 *   3. «multicomponente» no es un principio activo: no se busca ni se filtra por él.
 *   4. Si una consulta falla o llega cortada, la vista dice «Lista incompleta».
 *   5. Desde la ficha, «misma dosis y forma» sale marcada, con el grupo oficial (dcp) y a la vista.
 *
 * Mutantes que debe matar: quitar cualquiera de las tres consultas; no mirar `totalDeclarado`;
 * tratar «multicomponente» como VTM; abrir desde la ficha sin la casilla marcada; no cerrarla.
 *
 * Uso: node scripts/medcheck-test-equivalencias.mjs     Salida: exit 0 si todo pasa.
 */
import { fuenteApp } from './lib/cargar-app.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const nodos = new Map();
const nodo = id => ({ id, value: '', checked: false, innerHTML: '', oyentes: {}, addEventListener(t, f) { this.oyentes[t] = f; }, classList: { add() {}, remove() {} } });
const document = {
    addEventListener() {},
    getElementById: id => nodos.get(id) || null,
};
const sandbox = {
    window: {}, document, console: { log() {}, warn() {}, error() {} },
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

// ── Una CIMA de mentira con las reglas que importan: `practiv1` casa por subcadena de la sal y
//    `atc` por código. El ejemplo reproduce las tres trampas reales: sales distintas, un producto
//    con otro ATC (el gel) y un principio activo cuyo nombre contiene al buscado.
const fila = (n, sal, vtm, atc, dcp, extra = {}) => ({
    nregistro: n, nombre: `MED ${n}`, sal, atc, dcp, vtm: { nombre: vtm }, comerc: true,
    dosis: dcp.match(/[\d,.]+ mg/)?.[0] || '', generico: true, labtitular: 'LAB',
    formaFarmaceutica: { nombre: 'COMPRIMIDO' }, ...extra,
});
const CATALOGO = [
    fila('1', 'PRILOL SULFATO', 'prilol', 'B01AC04', 'Prilol 75 mg comprimido'),
    fila('2', 'PRILOL SULFATO', 'prilol', 'B01AC04', 'Prilol 300 mg comprimido'),
    fila('3', 'PRILOL HIDROCLORURO', 'prilol', 'B01AC04', 'Prilol 75 mg comprimido'),
    fila('4', 'PRILOL', 'prilol', 'B01AC04', 'Prilol 75 mg comprimido'),
    fila('5', 'PRILOL SULFATO', 'prilol', 'M02AA13', 'Prilol 5 mg gel'),
    fila('6', 'ESPRILOL', 'esprilol', 'B01AC99', 'Esprilol 75 mg comprimido'),
    // El VTM va en otro orden que la sal: por nombre de VTM da cero (ácido acetilsalicílico)
    fila('7', 'SALICO ACIDO', 'ácido sálico', 'N02BA01', 'Ácido sálico 100 mg comprimido'),
    fila('8', 'SALICATO DE LISINA', 'ácido sálico', 'N02BA01', 'Ácido sálico 100 mg comprimido'),
    fila('9', 'SUERO', 'suero', 'B05BA10', 'Soluciones para nutrición parenteral'),
];
const detalle = n => {
    const m = CATALOGO.find(x => x.nregistro === n);
    return {
        ...m, principiosActivos: [{ nombre: m.sal }], presentaciones: [{ cn: `cn${n}`, comerc: true }],
        atcs: [{ codigo: m.atc.slice(0, 4), nivel: 3 }, { codigo: m.atc.slice(0, 5), nivel: 4 }, { codigo: m.atc, nivel: 5 }],
    };
};
const crear = ({ rompe = () => null } = {}) => {
    const app = Object.create(C.prototype);
    app.pedidas = [];
    app.api = {
        getMedicamento: async n => detalle(n),
        getPresentacion: async cn => {
            if (rompe('presentacion')) throw new Error('caída');
            const m = CATALOGO.find(x => `cn${x.nregistro}` === cn);
            return { dcp: { id: m.dcp, nombre: m.dcp } };
        },
        searchMedicamentosAll: async p => {
            app.pedidas.push(p);
            const r = CATALOGO.filter(m => (!p.atc || m.atc === p.atc) && (!p.vmp || m.dcp === p.vmp)
                && (!p.practiv1 || m.sal.toLowerCase().includes(p.practiv1.toLowerCase())));
            const modo = rompe('lista', p);
            if (modo === 'cae') throw new Error('CIMA 500');
            if (modo === 'corta') return { resultados: r.slice(1), totalFilas: r.length, totalDeclarado: r.length };
            return { resultados: r, totalFilas: r.length, totalDeclarado: r.length || null };
        },
    };
    app._smartFindMeds = async q => ({ resultados: CATALOGO.filter(m => m.nombre === q || m.vtm.nombre === q) });
    app._sortMedsByQueryRelevance = l => l;
    app.handleSearchError = (c, e) => { c.innerHTML = `ERROR ${e.message}`; };
    return app;
};
const registros = async (app, n) => (await app._buscarEquivalentes(app._planEquivalencias(detalle(n)), {}));
const ids = r => r.resultados.map(m => m.nregistro).sort().join(',');

// 1 y 2 · La lista no depende de la marca de partida
{
    const app = crear();
    const plan = app._planEquivalencias(detalle('3'));
    eq('el plan pregunta por la sal, el ATC de nivel 5 y el nombre del VTM', plan.consultas, [
        { comerc: 1, practiv1: 'PRILOL HIDROCLORURO', npactiv: 1 },
        { comerc: 1, atc: 'B01AC04' },
        { comerc: 1, practiv1: 'prilol' },
    ]);
    for (const n of ['1', '3', '4', '5']) {
        const r = await registros(app, n);
        eq(`desde la marca ${n} salen los cinco, sin repetir y sin esprilol`, ids(r), '1,2,3,4,5');
        ok(`…y consta como completa (${n})`, r.completa === true);
    }
    eq('ácido X (el VTM por nombre da cero): desde una sal salen las dos', ids(await registros(app, '7')), '7,8');
    eq('…y desde la otra también', ids(await registros(app, '8')), '7,8');
}

// 3 · multicomponente y asociaciones
{
    const app = crear();
    const mc = app._planEquivalencias({ vtm: { nombre: 'multicomponente' }, principiosActivos: [{ nombre: 'A' }, { nombre: 'B' }, { nombre: 'C' }], atcs: [{ codigo: 'B05BA10', nivel: 5 }] });
    eq('multicomponente: solo por componentes, sin VTM', mc, { vtm: '', consultas: [{ comerc: 1, practiv1: 'A', practiv2: 'B', npactiv: 3 }] });
    const as = app._planEquivalencias({ vtm: { nombre: 'uno + dos' }, principiosActivos: [{ nombre: 'UNO SODICO' }, { nombre: 'DOS' }], atcs: [] });
    eq('una asociación pregunta por sus dos componentes', as.consultas[1], { comerc: 1, practiv1: 'uno', practiv2: 'dos' });
    eq('sin principio activo ni VTM no hay nada que preguntar', app._planEquivalencias({}).consultas, []);
}

// 4 · Lo que no llega entero no se da por completo
{
    ok('una consulta caída → incompleta', (await registros(crear({ rompe: (t, p) => p?.atc && 'cae' }), '1')).completa === false);
    ok('una consulta cortada → incompleta', (await registros(crear({ rompe: (t, p) => p?.atc && 'corta' }), '1')).completa === false);
    let error = null;
    try { await registros(crear({ rompe: t => t === 'lista' && 'cae' }), '1'); } catch (e) { error = e; }
    ok('si caen todas, el error sube', error?.message === 'CIMA 500');
}

// 5 · De punta a punta, con la vista
const buscar = async (app, { texto, desdeFicha }) => {
    nodos.clear();
    ['equiv-input', 'equiv-results'].forEach(id => nodos.set(id, nodo(id)));
    const res = nodos.get('equiv-results');
    // Al pintar, aparecen los controles que lleva el HTML
    let html = '';
    Object.defineProperty(res, 'innerHTML', {
        get: () => html,
        set: v => {
            html = v;
            for (const m of v.matchAll(/<(input|select|div)[^>]*id="(equiv-[\w-]+)"([^>]*)>/g)) {
                const n = nodo(m[2]); n.checked = /checked/.test(m[3]); nodos.set(m[2], n);
            }
        },
    });
    nodos.get('equiv-input').value = texto;
    app._equivOrigen = desdeFicha ? { nombre: texto, nregistro: desdeFicha } : null;
    await app.performEquivSearch();
    return { html, lista: nodos.get('equiv-filtered-results')?.innerHTML || '' };
};
{
    const app = crear();
    const f = await buscar(app, { texto: 'MED 3', desdeFicha: '3' });
    ok('desde la ficha: la casilla dice el grupo oficial y sus números', /Prilol 75 mg comprimido<\/strong> \(3 de 5\)/.test(f.html), f.html.slice(0, 300));
    ok('desde la ficha: sale marcada', nodos.get('equiv-filter-misma')?.checked === true);
    ok('…y la lista enseña solo esos tres', /<strong>3<\/strong> resultados \(filtrados\)/.test(f.lista) && !/MED 2</.test(f.lista) && !/MED 5</.test(f.lista));
    nodos.get('equiv-filter-misma').checked = false;
    nodos.get('equiv-filter-misma').oyentes.change();
    ok('al desmarcarla vuelven los cinco', /<strong>5<\/strong> resultados</.test(nodos.get('equiv-filtered-results').innerHTML));

    const m = await buscar(app, { texto: 'MED 1' });
    ok('eligiendo un medicamento: se ofrece sin marcar y salen todos', nodos.get('equiv-filter-misma')?.checked === false && /<strong>5<\/strong> resultados</.test(m.lista));
    const p = await buscar(app, { texto: 'prilol' });
    ok('escribiendo el principio activo no se ofrece dosis y forma', !/equiv-filter-misma/.test(p.html) && /<strong>5<\/strong> resultados</.test(p.lista));
    ok('se rotula con el principio activo, no con la sal', />prilol <i/.test(p.html) && !/SULFATO/.test(p.html));

    const s = await buscar(app, { texto: 'MED 9', desdeFicha: '9' });
    ok('un grupo oficial sin dosis no promete «misma dosis y forma»', /Solo el mismo grupo de la AEMPS: <strong>Soluciones/.test(s.html) && !/misma dosis y forma/.test(s.html));

    const cae = await buscar(crear({ rompe: (t, q) => q?.atc && 'cae' }), { texto: 'prilol' });
    ok('la vista dice «Lista incompleta» y ofrece reintentar', /Lista incompleta/.test(cae.html) && /performEquivSearch\(\)/.test(cae.html));
    ok('…y no lo dice cuando llega entera', !/Lista incompleta/.test(p.html));
    const sin = await buscar(crear({ rompe: t => t === 'presentacion' }), { texto: 'MED 3', desdeFicha: '3' });
    ok('sin dosis y forma oficial, lo dice y enseña todas', /se enseñan todas/.test(sin.html) && /<strong>5<\/strong> resultados</.test(sin.lista));
}

// 6 · El botón de la ficha: cambia de vista, cierra la ficha y parte de ese registro
{
    const app = crear();
    const pasos = [];
    nodos.clear();
    nodos.set('equiv-input', { ...nodo('equiv-input'), blur() { pasos.push('blur'); } });
    app.modal = { classList: { contains: () => false } };
    app.loadView = (v, url) => pasos.push(`vista ${v} ${url}`);
    app.closeModal = () => pasos.push('cierra');
    app.performEquivSearch = () => pasos.push(`busca ${app._equivOrigen?.nregistro}`);
    app.searchEquivalences('MED 3', '3');
    await new Promise(r => setTimeout(r, 150));
    eq('desde la ficha: vista, cierre y búsqueda por el registro exacto', pasos, ['vista equivalences false', 'cierra', 'blur', 'busca 3']);
}

console.log(fallos ? `\n✗ ${fallos} fallo(s)` : '\nOK — Equivalencias no depende de la marca de partida');
process.exit(fallos ? 1 : 0);
