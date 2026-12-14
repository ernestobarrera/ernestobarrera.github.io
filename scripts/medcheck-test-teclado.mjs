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
    const combo = cuerpo('    _conectarComboBusqueda(input, dropdown) {') || '';
    ok(/attributeFilter: \['class'\]/.test(combo), 'observa solo clases e hijos: lo que escribe no lo vuelve a disparar');
    ok(/item\.tabIndex = -1/.test(combo) && /aria-activedescendant/.test(combo), 'las opciones salen del tabulador y la marcada se anuncia desde el campo');
    ok(/if \(!hasVisibleItems\) \{\s*if \(e\.key === 'ArrowDown'[\s\S]{0,140}this\._enfocarPrimeraTarjeta\(\)\) e\.preventDefault\(\);/.test(FUENTE),
        '↓ con el desplegable cerrado va al primer resultado');
}

console.log('\n6) los atajos nuevos están en el panel «?»');
{
    const atajos = FUENTE.slice(FUENTE.indexOf('static ATAJOS('), FUENTE.indexOf('_cajaBusquedaVista() {'));
    ok(/donde: 'En la lista de resultados'/.test(atajos), 'grupo «En la lista de resultados»');
    ok(/teclas: \[\['↓'\]\], que: 'Desde la caja de Buscar/.test(atajos) && /teclas: \[\['Intro'\]\], que: 'Abrir la ficha del resultado/.test(atajos), '↓ desde la caja e Intro para abrir');
}

console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo en verde');
process.exit(fallos ? 1 : 0);
