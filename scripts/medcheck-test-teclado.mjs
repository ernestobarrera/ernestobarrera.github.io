#!/usr/bin/env node
/**
 * MedCheck — test de la ficha como diálogo y del teclado en la lista (puesto 11 de la cola,
 * A7 + A11 de la revisión de Fable; 14/12/2026)
 *
 * Medido antes en Chrome sobre enalapril (1440 y 390 px; guion y cifras en la carpeta de evidencia
 * `2026-12-14_teclado-a7-a11/`): 28 tabuladores hasta la primera tarjeta y el primer foco era el
 * icono-filtro (Enter filtraba en vez de abrir); al abrir la ficha el foco se quedaba en la página y
 * ni con 150 tabuladores se llegaba a ella; al cerrarla, el foco se perdía; el buscador no anunciaba
 * sus sugerencias.
 *
 * Fija:
 *  1. El panel es un diálogo con nombre (el título del medicamento), y el foco entra en él al abrir.
 *  2. Las pestañas se anuncian con aria-pressed y NO con role="tab": ← → cambian de producto
 *     (decisión de Ernesto del 14/12, «flechas para producto») y role="tab" prometería flechas.
 *  3. El título de la tarjeta es su primer foco; el icono-filtro va detrás en el DOM.
 *  4. Al cerrar, el foco vuelve a la tarjeta del producto que estaba en el panel (EJECUTADO).
 *  5. El buscador de Buscar es un combobox; ↓ con el desplegable cerrado entra en la lista.
 *  6. Los atajos nuevos están en el panel «?» (regla de la paradoja del usuario activo).
 *  7. Indicaciones (COLA 34, 20/12/2026): la caja es otro combobox con el mismo teclado; al elegir,
 *     el foco va a «Cambiar indicación» y ↓ entra en la lista; los filtros, «Ver N más», «/» y el
 *     catálogo no lo pierden. Medido antes en Chrome: tras elegir, el foco caía a la página y
 *     84 tabuladores separaban de la primera tarjeta; las flechas no recorrían las sugerencias.
 *
 * Uso: node scripts/medcheck-test-teclado.mjs
 */
import { fuenteApp } from './lib/cargar-app.mjs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FUENTE = fuenteApp(ROOT);
const CSS = readFileSync(join(ROOT, 'assets', 'css', 'cima-app.css'), 'utf8');
const HTML = readFileSync(join(ROOT, 'medcheck.html'), 'utf8');

let fallos = 0;
const ok = (cond, nombre, detalle = '') => {
    if (cond) console.log(`  ok    ${nombre}`);
    else { fallos++; console.log(`  FALLO ${nombre}${detalle ? ` — ${detalle}` : ''}`); }
};

/** Cuerpo de un método de la clase, desde su firma hasta la llave que lo cierra (sangría de 4). */
function cuerpo(firma) {
    const i = FUENTE.indexOf(firma);
    if (i < 0) return null;
    const ini = i + firma.length;
    const fin = FUENTE.indexOf('\n    }\n', ini);
    return fin < 0 ? null : FUENTE.slice(ini, fin);
}

console.log('\n1) la ficha es un diálogo con nombre y el foco entra en ella');
{
    const panel = HTML.match(/<div class="modal-content"[^>]*>/)?.[0] || '';
    ok(/role="dialog"/.test(panel) && /aria-labelledby="ficha-titulo"/.test(panel), 'el panel es role="dialog" con el título como nombre', panel);
    ok(/aria-label="Ficha del medicamento"/.test(panel), 'con nombre de reserva para lo que no es una ficha (alternativas de suministro)');
    ok(/<h2 class="modal-title" id="ficha-titulo" tabindex="-1">\$\{med\.nombre\}/.test(FUENTE), 'el título de la ficha tiene id y es enfocable por programa');
    const abrir = cuerpo('    async openMedDetails(nregistro, initialTab, options = {}) {') || '';
    const iFoco = abrir.indexOf("querySelector('#ficha-titulo')?.focus(");
    const iContexto = abrir.indexOf('this._focusSafetyContext()');
    ok(iFoco > 0, 'al abrir, el foco va al título');
    ok(iFoco > 0 && iContexto > iFoco, 'y ANTES del enfoque de contexto (Seguridad), que tiene prioridad');
    ok(/setAttribute\('aria-modal', this\._esMovil\(\) \? 'true' : 'false'\)/.test(abrir), 'modal en móvil (tapa la lista), no modal en escritorio (la deja usable)');
    ok(/if \(!yaAbierta \|\| \(focoPrevio && focoPrevio !== document\.body && !this\.modal\.contains\(focoPrevio\)\)\)/.test(abrir),
        'con la ficha ya abierta, un foco de DENTRO del panel no sustituye a la vuelta');
    ok(/#ficha-titulo:focus \{\s*outline: none;/.test(CSS), 'el título no es un control: sin contorno');
}

console.log('\n2) pestañas: pulsado / no pulsado, nunca role="tab"');
{
    const barra = FUENTE.slice(FUENTE.indexOf('<div class="modal-tabs"'), FUENTE.indexOf('${this._bfBotonHtml()}', FUENTE.indexOf('<div class="modal-tabs"')));
    ok(/<div class="modal-tabs" role="group" aria-label="Apartados de la ficha">/.test(FUENTE), 'la barra es un grupo con nombre');
    ok(barra.length > 0 && !/role="tab/.test(barra) && !/role="tablist"/.test(barra), 'ni tablist ni tab: ← → son de producto');
    ok(/_pestanaALaVista\(tab, \{ inicial = false \} = \{\}\) \{\s*this\._anunciarPestanaActiva\(\);/.test(FUENTE), 'todo cambio de pestaña con clic pasa por el anuncio');
    ok(/_bfActivarPestana\(tab\) \{[\s\S]{0,700}this\._anunciarPestanaActiva\(\);/.test(FUENTE), 'también el cambio silencioso del buscador de la ficha');
    ok(/tabsBar\.insertBefore\(qtBtn[^\n]*\n\s*this\._anunciarPestanaActiva\(\);/.test(FUENTE), 'y la pestaña QT, que se inyecta después');
    // Ejecutado: solo la activa queda pulsada.
    const anunciar = new Function(cuerpo('    _anunciarPestanaActiva() {'));
    const pest = (activa) => ({ classList: { contains: c => c === 'active' && activa }, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } });
    const tabs = [pest(false), pest(true), pest(false)];
    anunciar.call({ modalBody: { querySelectorAll: () => tabs } });
    ok(tabs.map(t => t.attrs['aria-pressed']).join() === 'false,true,false', 'ejecutado: solo la activa dice «pulsado»', tabs.map(t => t.attrs['aria-pressed']).join());
    ok(tabs.every(t => t.type === 'button'), 'ejecutado: son type="button"');
    let rompe = false;
    try { anunciar.call({ modalBody: { querySelector: () => null } }); } catch { rompe = true; }
    ok(!rompe, 'ejecutado: con un modalBody incompleto no rompe');
}

console.log('\n3) la tarjeta: el título es el primer foco');
{
    const ini = FUENTE.indexOf('<div class="result-card-main">');
    const bloque = FUENTE.slice(ini, FUENTE.indexOf('<div class="med-details-inline">', ini));
    const iTitulo = bloque.indexOf('<span class="result-card-title" role="button" tabindex="0"');
    const iIcono = bloque.indexOf('med-icon-wrapper--filter');
    ok(iTitulo > 0, 'el título es enfocable (role="button", tabindex="0")');
    ok(iTitulo > 0 && iIcono > iTitulo, 'el icono-filtro va DETRÁS del título en el DOM');
    ok(/\.result-card-main > \.med-icon-wrapper \{\s*order: -1;/.test(CSS), 'y el CSS lo sigue pintando a la izquierda');
    ok(/\.result-card-title\[role="button"\]:focus-visible \{\s*outline: 2px solid/.test(CSS), 'el foco del título se ve');
    const lista = cuerpo('    _engancharLista(contenedor, data, vista) {') || '';
    ok(/matches\?\.\('\.result-card-title\[role="button"\]'\)[\s\S]{0,300}e\.key === 'Enter' \|\| e\.key === ' '[\s\S]{0,120}this\.openMedDetails\(card\.dataset\.nregistro\)/.test(lista),
        'Enter o Espacio sobre el título abren la ficha');
    ok(/'ArrowDown' \|\| e\.key === 'ArrowUp'[\s\S]{0,200}_moverFocoEntreTarjetas/.test(lista), '↑ ↓ pasan de tarjeta');
}

console.log('\n4) al cerrar, el foco vuelve a la tarjeta del producto que estaba en el panel (ejecutado)');
{
    const devolver = new Function('volverA', 'nreg', cuerpo('    _devolverFocoTrasFicha(volverA, nreg) {'));
    const enfocado = [];
    const titulo = (n) => ({ n, focus() { enfocado.push(n); } });
    const tarjeta = (n) => {
        const t = titulo(`titulo-${n}`);
        return { dataset: { nregistro: n }, titulo: t, querySelector: s => (s.includes('result-card-title') ? t : null), closest: () => null };
    };
    const t1 = tarjeta('1'), t2 = tarjeta('2');
    const ctx = { _tarjetasDeLista: () => [t1, t2] };
    const enLista = { isConnected: true, closest: s => (s.includes('.result-card') ? t1 : null), focus() { enfocado.push('pulsada'); } };
    const campo = { isConnected: true, closest: () => null, focus() { enfocado.push('campo'); } };

    enfocado.length = 0; devolver.call(ctx, enLista, '2');
    ok(enfocado.join() === 'titulo-2', 'abierta desde la tarjeta 1 y pasada con → a la 2: vuelve a la 2', enfocado.join());
    enfocado.length = 0; devolver.call(ctx, campo, '2');
    ok(enfocado.join() === 'campo', 'abierta desde el desplegable del buscador: vuelve al campo', enfocado.join());
    enfocado.length = 0; devolver.call(ctx, { ...enLista, isConnected: false }, '1');
    ok(enfocado.join() === 'titulo-1', 'si la tarjeta pulsada ya no existe (lista repintada), a la del panel', enfocado.join());
    enfocado.length = 0; devolver.call(ctx, null, '9');
    ok(enfocado.length === 0, 'sin vuelta y sin tarjeta: no se fuerza el foco a ningún sitio');
    const cierre = cuerpo('    closeModal() {') || '';
    ok(/const nregCerrado = this\._nregEnPanel;[\s\S]*this\._nregEnPanel = null/.test(cierre), 'el producto se lee ANTES de olvidarlo');
    ok(/this\._devolverFocoTrasFicha\?\.\(volverA, nregCerrado\)/.test(cierre), 'closeModal la usa');
}

console.log('\n5) el buscador de Buscar es un combobox; ↓ entra en la lista');
{
    const input = FUENTE.match(/<input type="text" id="search-input"[\s\S]*?>/)?.[0] || '';
    ok(/role="combobox"/.test(input) && /aria-expanded="false"/.test(input) && /aria-controls="search-autocomplete"/.test(input) && /aria-autocomplete="list"/.test(input),
        'el campo declara combobox, expanded, controls y autocomplete');
    ok(/aria-label="Buscar medicamento/.test(input), 'y tiene nombre (el placeholder no lo es)');
    ok(/<div id="search-autocomplete" class="autocomplete-dropdown hidden" role="listbox"/.test(FUENTE), 'el desplegable es un listbox');
    ok(/this\._conectarComboBusqueda\(searchInput, document\.getElementById\('search-autocomplete'\)\);/.test(FUENTE), 'la sincronización se engancha al crear el campo');
    const combo = cuerpo("    _conectarComboBusqueda(input, dropdown, prefijo = 'search-ac-opcion') {") || '';
    ok(/attributeFilter: \['class'\]/.test(combo), 'observa solo clases e hijos: lo que escribe no lo vuelve a disparar');
    ok(/item\.tabIndex = -1/.test(combo) && /aria-activedescendant/.test(combo), 'las opciones salen del tabulador y la marcada se anuncia desde el campo');
    ok(/if \(!hasVisibleItems\) \{\s*if \(e\.key === 'ArrowDown'[\s\S]{0,140}this\._enfocarPrimeraTarjeta\(\)\) e\.preventDefault\(\);/.test(FUENTE),
        '↓ con el desplegable cerrado va al primer resultado');
}

console.log('\n6) los atajos nuevos están en el panel «?»');
{
    const atajos = FUENTE.slice(FUENTE.indexOf('static ATAJOS('), FUENTE.indexOf('_cajaBusquedaVista() {'));
    ok(/donde: 'En la lista de resultados'/.test(atajos), 'grupo «En la lista de resultados»');
    ok(/donde: 'En la caja de Buscar o de Indicaciones'/.test(atajos) && /que: 'Con las sugerencias cerradas: ir al primer resultado'/.test(atajos) && /teclas: \[\['Intro'\]\], que: 'Abrir la ficha del resultado/.test(atajos), '↓ desde la caja e Intro para abrir');
}

console.log('\n7) Indicaciones con teclado (COLA 34)');
{
    const docOriginal = globalThis.document;
    try {
        // 7a. La caja es un combobox, y las sugerencias se piden con `input`, no con `keyup`.
        const input = FUENTE.match(/<input type="text" id="indication-input"[\s\S]*?>/)?.[0] || '';
        ok(/role="combobox"/.test(input) && /aria-expanded="false"/.test(input) && /aria-controls="autocomplete-results"/.test(input) && /aria-autocomplete="list"/.test(input) && /aria-label="/.test(input),
            'la caja de Indicaciones declara combobox, expanded, controls, autocomplete y nombre');
        ok(/<div id="autocomplete-results" class="autocomplete-dropdown hidden" role="listbox"/.test(FUENTE), 'su desplegable es un listbox');
        ok(/this\._conectarComboBusqueda\(searchInput, document\.getElementById\('autocomplete-results'\), 'ind-ac-opcion'\);/.test(FUENTE),
            'se sincroniza con el mismo observador, con ids propios');
        ok(/searchInput\.addEventListener\('input', \(e\) => this\.showIndicationAutocomplete\(e\.target\.value\)\);/.test(FUENTE)
            && !/searchInput\.addEventListener\('keyup'[\s\S]{0,120}showIndicationAutocomplete/.test(FUENTE),
            'sugiere con «input»: una flecha ya no repinta la lista y borra la marca');
        const sugerir = cuerpo('    async showIndicationAutocomplete(query) {') || '';
        ok(/const turno = this\._indAcTurno;\s*await this\.api\._loadClinicalOntology\(\);[\s\S]{0,160}if \(turno !== this\._indAcTurno\) return;/.test(sugerir),
            'una sugerencia que llega tras Intro no se abre encima de la lista');

        // 7b. Teclado de la caja (ejecutado con un desplegable falso).
        try {
        const teclado = new Function('e', cuerpo('    _tecladoCajaIndicacion(e) {') || 'throw new Error("sin método")');
        const item = () => {
            const cl = new Set();
            return { clics: 0, classList: { contains: c => cl.has(c), add: c => cl.add(c), remove: c => cl.delete(c) }, click() { this.clics++; }, scrollIntoView() {} };
        };
        const items = [item(), item(), item()];
        const dd = {
            oculto: false,
            classList: { contains: c => c === 'hidden' && dd.oculto, add: c => { if (c === 'hidden') dd.oculto = true; } },
            querySelectorAll: () => items,
            querySelector: () => items.find(i => i.classList.contains('active')) || null,
        };
        globalThis.document = { getElementById: id => (id === 'autocomplete-results' ? dd : null) };
        const ev = (key, mods = {}) => ({ key, ...mods, prevenido: false, preventDefault() { this.prevenido = true; } });
        const marcada = () => items.findIndex(i => i.classList.contains('active'));
        const ctx = { busquedas: 0, entradas: 0, performIndicationSearch() { this.busquedas++; }, _enfocarPrimeraTarjeta() { this.entradas++; return true; } };

        let e = ev('ArrowDown'); teclado.call(ctx, e);
        ok(marcada() === 0 && e.prevenido, 'ejecutado: ↓ marca la primera sugerencia sin mover el cursor');
        teclado.call(ctx, ev('ArrowDown'));
        ok(marcada() === 1, 'ejecutado: ↓ otra vez, la segunda');
        teclado.call(ctx, ev('ArrowUp')); teclado.call(ctx, ev('ArrowUp'));
        ok(marcada() === 2, 'ejecutado: ↑ desde la primera da la vuelta a la última');
        e = ev('ArrowDown', { shiftKey: true }); teclado.call(ctx, e);
        ok(marcada() === 2 && !e.prevenido, 'ejecutado: con Mayús no se toca (seleccionar texto)');
        teclado.call(ctx, ev('Enter'));
        ok(items[2].clics === 1 && ctx.busquedas === 0 && dd.oculto, 'ejecutado: Intro ejecuta la MARCADA (por su clic, con su criba 4.1), no lo tecleado', `clics ${items[2].clics}, búsquedas ${ctx.busquedas}`);
        ok(ctx._indAcTurno === 1, 'ejecutado: e invalida la sugerencia que estuviera en camino');
        items.forEach(i => i.classList.remove('active')); dd.oculto = false;
        teclado.call(ctx, ev('Enter'));
        ok(ctx.busquedas === 1, 'ejecutado: sin marcada, Intro busca lo tecleado');
        dd.oculto = false;
        teclado.call(ctx, ev('Escape'));
        ok(dd.oculto, 'ejecutado: Esc cierra las sugerencias');
        e = ev('ArrowDown'); teclado.call(ctx, e);
        ok(ctx.entradas === 1 && e.prevenido, 'ejecutado: con las sugerencias cerradas, ↓ entra en la primera tarjeta');

        } catch (err) { ok(false, 'ejecutado: teclado de la caja', err.message); }

        // 7c. Al plegarse el selector, el foco pasa a «Cambiar indicación» (ejecutado).
        try {
        const plegar = new Function('plegado', cuerpo('    _plegarSelectorIndicacion(plegado) {') || 'throw new Error("sin método")');
        const clases = () => { const c = new Set(); return { contains: x => c.has(x), toggle: (x, on) => (on ? c.add(x) : c.delete(x)), add: x => c.add(x) }; };
        const montar = ({ foco, plegado = false }) => {
            const enfocados = [];
            const dentro = { nombre: 'caja' };
            const layout = { classList: clases(), contains: el => el === dentro };
            if (plegado) layout.classList.add('is-folded');
            const boton = { focus() { enfocados.push('cambiar'); } };
            const resumen = { classList: clases(), querySelector: s => (s === '#indication-selector-change' ? boton : { textContent: '' }) };
            const body = { nombre: 'body' };
            const activo = foco === 'selector' ? dentro : foco === 'body' ? body : { nombre: 'ficha' };
            globalThis.document = {
                body, activeElement: activo,
                querySelector: s => (s === '.indications-two-col-layout' ? layout : null),
                getElementById: id => (id === 'indication-selector-summary' ? resumen : null),
            };
            return enfocados;
        };
        const base = { _etiquetaSelectorIndicacion: () => 'Hipertensión', guideActive: false };
        let enf = montar({ foco: 'selector' }); plegar.call(base, true);
        ok(enf.join() === 'cambiar', 'ejecutado: elegido desde el selector, el foco va a «Cambiar indicación»');
        enf = montar({ foco: 'body' }); plegar.call(base, true);
        ok(enf.join() === 'cambiar', 'ejecutado: también si ya se había perdido (chip de «varias cosas» borrado por el spinner)');
        enf = montar({ foco: 'ficha' }); plegar.call(base, true);
        ok(enf.length === 0, 'ejecutado: a quien está en la ficha o en un filtro no se le mueve');
        enf = montar({ foco: 'selector', plegado: true }); plegar.call(base, true);
        ok(enf.length === 0, 'ejecutado: si ya estaba recogido (un filtro repinta), nada');
        enf = montar({ foco: 'selector' }); plegar.call({ ...base, guideActive: true }, true);
        ok(enf.length === 0, 'ejecutado: con la guía en marcha, nada');
        enf = montar({ foco: 'selector' }); plegar.call(base, false);
        ok(enf.length === 0, 'ejecutado: al desplegar, nada');
        } catch (err) { ok(false, 'ejecutado: foco al plegar el selector', err.message); }
        ok(/cambiar\?\.addEventListener\('keydown'[\s\S]{0,200}e\.key === 'ArrowDown'[\s\S]{0,160}this\._enfocarPrimeraTarjeta\(\)\) e\.preventDefault\(\);/.test(FUENTE),
            'desde «Cambiar indicación», ↓ entra en la lista');
        ok(/aria-describedby="indication-selector-label"/.test(FUENTE) && /id="indication-selector-label"/.test(FUENTE),
            'y el botón dice qué se eligió (aria-describedby a la etiqueta)');
        const mover = cuerpo('    _moverFocoEntreTarjetas(card, paso) {') || '';
        ok(/#indication-selector-summary:not\(\.hidden\) #indication-selector-change/.test(mover) && /\(cambiar \|\| this\._cajaBusquedaVista\(\)\)\?\.focus\(\)/.test(mover),
            '↑ desde la primera tarjeta vuelve a «Cambiar indicación» si la caja está recogida');

        // 7d. Un filtro repinta la lista sin perder el foco (ejecutado). Buscar comparte el código.
        try {
        const ctxF = {};
        ctxF._claveFoco = new Function('el', cuerpo('    _claveFoco(el) {') || 'throw new Error("sin método")');
        ctxF._reponerFoco = new Function('raiz', 'clave', cuerpo('    _reponerFoco(raiz, clave) {') || 'throw new Error("sin método")');
        const conservar = new Function('contenedor', 'repintar', cuerpo('    _conservandoFoco(contenedor, repintar) {') || 'throw new Error("sin método")');
        const body = { nombre: 'body' };
        const enfocadosF = [];
        const control = ({ tag = 'button', clases: cls = ['pa-chip'], data = {}, id = '', texto = '', nombre }) => ({
            nombre, tagName: tag.toUpperCase(), id, classList: cls, textContent: texto, value: '', isConnected: true,
            attributes: Object.entries(data).map(([k, v]) => ({ name: `data-${k}`, value: v })),
            matches: s => s === 'input' && tag === 'input', closest: () => null, getClientRects: () => [1],
            focus() { enfocadosF.push(nombre); globalThis.document.activeElement = this; },
        });
        const lista = (actuales) => {
            const c = {
                id: 'indication-results', isConnected: true, actuales, attrs: {},
                contains: el => c.actuales.includes(el),
                querySelectorAll: sel => c.actuales.filter(el => ctxF._claveFoco(el).selector === sel),
                hasAttribute: k => k in c.attrs, setAttribute(k, v) { c.attrs[k] = v; },
                focus() { enfocadosF.push('lista'); globalThis.document.activeElement = c; },
            };
            return c;
        };
        const viejo = control({ data: { pa: 'enalapril' }, texto: 'enalapril 42', nombre: 'viejo' });
        const gemelo = control({ data: { pa: 'enalapril' }, texto: 'enalapril 42', nombre: 'gemelo' });
        const otro = control({ data: { pa: 'captopril' }, texto: 'captopril 9', nombre: 'otro' });
        let cont = lista([viejo, otro]);
        globalThis.document = { body, activeElement: viejo, getElementById: () => cont };
        conservar.call(ctxF, cont, () => { cont.actuales = [otro, gemelo]; globalThis.document.activeElement = body; });
        ok(enfocadosF.join() === 'gemelo', 'ejecutado: el chip pulsado recupera el foco en su gemelo repintado', enfocadosF.join());

        enfocadosF.length = 0;
        const limpiar = control({ clases: ['btn'], id: 'clear-filters-btn', nombre: 'limpiar' });
        cont = lista([limpiar, otro]);
        globalThis.document = { body, activeElement: limpiar, getElementById: () => cont };
        conservar.call(ctxF, cont, () => { cont.actuales = [otro]; globalThis.document.activeElement = body; });
        ok(enfocadosF.join() === 'lista' && cont.attrs.tabindex === '-1', 'ejecutado: si el control ya no existe, el foco se queda en la lista (no en la cabecera)', enfocadosF.join());

        enfocadosF.length = 0;
        const fuera = control({ nombre: 'fuera' });
        cont = lista([otro]);
        globalThis.document = { body, activeElement: fuera, getElementById: () => cont };
        conservar.call(ctxF, cont, () => { globalThis.document.activeElement = body; });
        ok(enfocadosF.length === 0, 'ejecutado: si el foco no estaba en la lista (el aviso de «Deshacer»), no se toca');

        enfocadosF.length = 0;
        const casilla = control({ tag: 'input', clases: [], id: 'comerc-filter', nombre: 'casilla' });
        const casillaNueva = control({ tag: 'input', clases: [], id: 'comerc-filter', nombre: 'casilla-nueva' });
        cont = lista([casilla]);
        globalThis.document = { body, activeElement: casilla, getElementById: () => cont };
        await conservar.call(ctxF, cont, () => new Promise(r => setTimeout(() => { cont.actuales = [casillaNueva]; globalThis.document.activeElement = body; r(); }, 5)));
        ok(enfocadosF.join() === 'casilla-nueva', 'ejecutado: «Comercializado» repite la consulta y el foco vuelve cuando llega la lista', enfocadosF.join());

        } catch (err) { ok(false, 'ejecutado: conservar el foco al repintar', err.message); }

        const enganche = cuerpo('    _engancharLista(contenedor, data, vista) {') || '';
        ok(/vista = \{ \.\.\.vista, repintar: conFoco\(vista\.repintar\), relanzarComerc: conFoco\(vista\.relanzarComerc\) \};\s*this\._wireControlesLista\(contenedor, vista\);/.test(enganche),
            'el enganche común envuelve repintar y relanzar ANTES de cablear los controles');
        ok(/return this\._relanzarIndicacion\(\);/.test(FUENTE) && /return this\.performSearch\(\{ preserveFilters: true \}\);/.test(FUENTE),
            'las dos vistas devuelven la promesa del relanzado');
        ok(/#search-results:focus,\s*#indication-results:focus \{\s*outline: none;/.test(CSS), 'la lista aparcada no pinta anillo');

        // 7e. «Ver N más», «/» y el catálogo.
        ok(/const conFoco = document\.activeElement === btn;[\s\S]{0,400}this\.expandGroup\(btn\.dataset\.groupId\);[\s\S]{0,400}lista\[i \+ 1\]\?\.querySelector\('\.result-card-title\[role="button"\]'\)/.test(FUENTE),
            '«Ver N más» con el foco en él lleva al primer producto que aparece');
        ok(/this\.currentView === 'indications'\s*&& document\.querySelector\('\.indications-two-col-layout\.is-folded'\)\) \{\s*this\._abrirSelectorIndicacion\(\{ foco: false \}\);\s*\}\s*const caja = this\._cajaBusquedaVista\(\);/.test(FUENTE),
            '«/» con el selector recogido lo vuelve a abrir y va a la caja');
        ok(/const abridor = document\.activeElement;[\s\S]{0,400}if \(abridor\?\.isConnected && abridor !== document\.body\) abridor\.focus/.test(FUENTE),
            'al cerrar el catálogo, el foco vuelve a quien lo abrió');

        // 7f. Paradoja del usuario activo: en el panel «?» y en la guía.
        const atajos = FUENTE.slice(FUENTE.indexOf('static ATAJOS('), FUENTE.indexOf('_cajaBusquedaVista() {'));
        ok(/que: 'Recorrer las sugerencias; Intro elige la marcada y Esc las cierra'/.test(atajos), 'panel «?»: recorrer las sugerencias');
        ok(/que: 'En Indicaciones, desde «Cambiar indicación»/.test(atajos), 'panel «?»: ↓ desde «Cambiar indicación»');
        ok(/al elegir el foco queda en ese botón y <span class="guide-key">↓<\/span> entra en la lista/.test(FUENTE), 'guía de Indicaciones: dónde queda el foco y cómo entrar');
    } finally {
        globalThis.document = docOriginal;
    }
}

console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo en verde');
process.exit(fallos ? 1 : 0);
