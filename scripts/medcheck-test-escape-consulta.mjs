#!/usr/bin/env node
/**
 * MedCheck — el texto que teclea el usuario (o que manda el atajo desde la historia clínica) nunca
 * entra en la página como HTML.
 *
 * QUÉ PASÓ (revisión de diseño de Fable, 14/11/2026, B1; comprobado en producción):
 *   `?view=search&q=zzqq<b id="sonda-html">x</b>` creaba ese `<b>` en la página: los estados vacíos
 *   («No se encontraron medicamentos para "…"») interpolaban `${query}` en `innerHTML` sin escapar.
 *   El atajo manda como consulta el texto seleccionado en la historia clínica, así que un «<» en esa
 *   selección se interpretaba.
 *
 * LA REGLA QUE FIJA ESTE BANCO:
 *   1. `_escapeHtml` neutraliza las cinco entidades.
 *   2. En el fuente no queda ningún `"${query}"` sin escapar fuera de `console.*`.
 *   3. El estado vacío real de Buscar pinta la sonda como texto, no como elemento.
 *   4. Los otros textos que llegan por la URL tampoco entran como HTML (21/12/2026, comprobado en
 *      Chrome): `?indication=` rompía el `value` de la caja al volver a la vista, y `?view=profile&dl=`
 *      se ejecutaba al abrir el enlace. MedCheck comparte origen, y almacenamiento, con todo el sitio.
 *   5. `?atc=` solo pasa con forma de código, y `?label=` se guarda llana y se escapa en cada salida.
 *
 * Uso: node scripts/medcheck-test-escape-consulta.mjs     Salida: exit 0 si todo pasa.
 */
import { fuenteApp } from './lib/cargar-app.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = fuenteApp(ROOT);

let fallos = 0;
const ok = (nombre, cond, detalle = '') => {
    console.log(`${cond ? '  ✓' : '  ✗'} ${nombre}${!cond && detalle ? ` — ${detalle}` : ''}`);
    if (!cond) fallos++;
};

const SONDA = 'zzqq<b id="sonda-html">x</b>';

console.log('1) _escapeHtml');
{
    const m = SRC.match(/\n    _escapeHtml\(value\) \{[\s\S]*?\n    \}/);
    ok('existe el método', !!m);
    const fn = vm.runInNewContext(`(function ${m[0].trim()})`);
    const out = fn(SONDA);
    ok('no deja ningún < ni >', !/[<>]/.test(out), out);
    ok('escapa comillas simples y dobles', fn(`'"`) === '&#39;&quot;');
    ok('null y undefined dan cadena vacía', fn(null) === '' && fn(undefined) === '');
}

console.log('\n2) ninguna consulta sin escapar en el fuente');
{
    const sucias = SRC.split('\n')
        .map((l, i) => [i + 1, l])
        .filter(([, l]) => /"\$\{query\}"/.test(l) && !/console\.(log|warn|error|info|debug)/.test(l));
    ok('cero `"${query}"` fuera de console.*', sucias.length === 0,
        sucias.map(([n]) => `línea ${n}`).join(', '));
    ok('al menos nueve sitios escapan la consulta', (SRC.match(/_escapeHtml\(query\)/g) || []).length >= 9);
}

console.log('\n3) el estado vacío de Buscar pinta la sonda como texto');
{
    // La plantilla real de la línea del estado vacío, evaluada con el método real.
    const linea = SRC.split('\n').find(l => /No se encontraron medicamentos para "\$\{/.test(l));
    ok('la plantilla existe', !!linea);
    const m = SRC.match(/\n    _escapeHtml\(value\) \{[\s\S]*?\n    \}/);
    const ctx = { query: SONDA, self: {} };
    ctx.self._escapeHtml = vm.runInNewContext(`(function ${m[0].trim()})`);
    const plantilla = linea.trim().replace(/this\./g, 'self.');
    const html = vm.runInNewContext('`' + plantilla + '`', ctx);
    ok('no aparece la etiqueta <b', !/<b\b/.test(html), html);
    ok('sí aparece el texto escapado', html.includes('&lt;b id=&quot;sonda-html&quot;&gt;'), html);
}

console.log('\n4) lo que llega por la URL a un value o a un rótulo');
{
    const m = SRC.match(/\n    _escapeHtml\(value\) \{[\s\S]*?\n    \}/);
    const escapar = vm.runInNewContext(`(function ${m[0].trim()})`);
    const SONDA_ATRIBUTO = '"><b id="sonda-html">x</b>';
    const pintar = (trozo, ctx) => vm.runInNewContext('`' + trozo.replace(/this\./g, 'self.') + '`',
        { ...ctx, self: { ...ctx.self, _escapeHtml: escapar } });
    for (const [nombre, re, ctx] of [
        ['caja de Indicaciones (?indication=)', /value="\$\{[^}]*lastIndicationQuery[^}]*\}"/g, { self: { lastIndicationQuery: SONDA_ATRIBUTO } }],
        ['filtro de Mi vademécum (?dl=)', /<strong>\$\{[^}]*drill\.label[^}]*\}<\/strong>/g, { self: {}, drill: { label: SONDA_ATRIBUTO } }],
        ['caja de Materiales', /value="\$\{[^}]*_materialesBusqueda[^}]*\}"/g, { self: { _materialesBusqueda: SONDA_ATRIBUTO } }],
    ]) {
        const trozos = SRC.match(re) || [];
        ok(`${nombre}: la plantilla existe`, trozos.length > 0);
        ok(`${nombre}: la sonda sale como texto`, trozos.every(t => !/<b\b/.test(pintar(t, ctx))), trozos.join(' '));
    }
}

console.log('\n5) el código y la etiqueta ATC de un enlace (?atc=, ?label=)');
{
    // La clase real, con la pantalla y la red simuladas (revisión de Codex, 22/12/2026).
    const nodos = {};
    const nodo = id => (nodos[id] ||= { innerHTML: '', value: '', classList: { add() {}, remove() {}, contains: () => true, toggle() {} } });
    const sb = {
        window: {}, document: { addEventListener() {}, getElementById: nodo, querySelector: () => null, querySelectorAll: () => [] },
        console: { log() {}, warn() {}, error() {} }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        fetch: () => Promise.reject(new Error('sin red')), setTimeout, clearTimeout, setInterval, clearInterval,
        URL, URLSearchParams, navigator: { onLine: true }, location: { search: '', href: '' },
    };
    sb.globalThis = sb;
    vm.createContext(sb);
    vm.runInContext(`${SRC}\n;window.__C = MedCheckApp;`, sb);
    const nueva = () => Object.assign(Object.create(sb.window.__C.prototype), {
        modal: { classList: { contains: () => true, add() {} } }, groupingState: {}, filterState: {}, avisos: [], llamadas: [],
        loadView: async () => {}, showToast(t) { this.avisos.push(t); }, _limpiarIndicaciones() {}, _limpiarBusqueda() {},
        _resetSearchScopeToMeds() {}, _restoreFiltersFromURL() {}, _indAiAlCambiarUniverso() {}, _indAiUniverso: () => null,
        _soloComercializados: () => true, findStaticATCCategory: () => null,
        api: { _consultarGruposATC: () => new Promise(() => {}) },
    });
    const abrir = async (params) => {
        const app = nueva();
        const real = app.searchByATCCode;
        app.getURLParams = () => ({ view: 'indications', ...params });
        app.searchByATCCode = (...a) => { app.llamadas.push(a); };
        await app.processURLParams();
        return { app, real };
    };
    const SONDA_ATC = '<img src=x id=sonda-html>';
    for (const malo of [SONDA_ATC, 'N02BE01&MARCA', "C09');alert(1);('", 'C9', '09AA']) {
        const { app } = await abrir({ atc: malo });
        ok(`«${malo}» no se busca, y se dice`, app.llamadas.length === 0 && app.avisos.length === 1, JSON.stringify(app.llamadas));
    }
    for (const bueno of ['C', 'C09', 'C09A', 'C09AA', 'c09aa02']) {
        const { app } = await abrir({ atc: bueno });
        ok(`«${bueno}» sí`, app.llamadas[0]?.[0] === bueno.toUpperCase() && app.avisos.length === 0);
    }
    const { app, real } = await abrir({ atc: 'N02BE01', label: `Dolor & "fiebre" ${SONDA_ATC}` });
    const [codigo, etiqueta, migas] = app.llamadas[0];
    ok('la etiqueta se guarda llana', etiqueta === `Dolor & "fiebre" ${SONDA_ATC}`, etiqueta);
    real.call(app, codigo, etiqueta, migas, {});
    ok('el mensaje de carga la escapa', nodo('indication-results').innerHTML.includes('Dolor &amp; &quot;fiebre&quot; &lt;img'));
    ok('la URL conserva el mismo texto', app.lastATCLabel === etiqueta && app.lastIndicationQuery === etiqueta);
    const miga = app.renderResultsBreadcrumb([...migas, { code: 'N02BE01', name: etiqueta }], '');
    ok('la miga de resultados la escapa', !/<img/.test(miga) && miga.includes('&lt;img'), miga.slice(-300));
    const otra = app.renderATCBreadcrumb([{ code: 'N', name: 'Sistema "nervioso"' }, { code: 'N02', name: 'x' }, { code: 'N02B', name: 'y' }]);
    ok('la miga de subcategorías no rompe su onclick', (otra.match(/onclick="[^"]*"/g) || []).some(o => o.includes('&quot;nervioso')), otra.slice(0, 400));
    ok('la cabecera de resultados la escapa', SRC.includes('<span class="match-label">${this._escapeHtml(mi.label)}</span>'));
}

console.log(fallos ? `\n✗ ${fallos} fallo(s)` : '\n✓ todo en orden');
process.exit(fallos ? 1 : 0);
