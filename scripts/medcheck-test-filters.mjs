#!/usr/bin/env node
/**
 * MedCheck — test del contrato único de filtrado y faceting.
 *
 * Carga la clase REAL de assets/js/cima-app.js en Node (vm + shims mínimos) y ejercita
 * el núcleo de filtrado sobre un fixture determinista. El núcleo es puro (no toca DOM),
 * así que se invoca sobre un `this` desnudo del prototipo con `filterState` y
 * `groupingState` inyectados.
 *
 * Doctrina que fija este test:
 *   - AND entre dimensiones distintas, OR dentro de una misma dimensión multiselección;
 *   - genérico y biosimilar son UNA dimensión ("tipo de producto"): marcar ambos es OR,
 *     nunca AND (un AND daría siempre cero y en su día lo daba en la vista Indicaciones);
 *   - los contadores son DISYUNTIVOS: cada opción cuenta con las demás dimensiones
 *     aplicadas y la suya excluida — el defecto que se corrige aquí es que el contador
 *     "Biosimilar" seguía mostrando el total del universo tras facetar por principio
 *     activo (caso `epoetina`, reproducido literalmente abajo);
 *   - "Limpiar N" cuenta exactamente los filtros que limpia;
 *   - el estado sobrevive al round-trip por URL, facetas incluidas.
 *
 * Las cifras del caso `epoetina` NO se consultan en vivo: se fijan como fixture derivado
 * del sondeo del 2026-08-03 contra CIMA (60 comercializados, 22 biosimilares, PA
 * `epoetina alfa` = 17 resultados de los que 11 son biosimilares). Un test que dependa de
 * CIMA en vivo es frágil; lo que aquí se prueba es la INVARIANTE, no el número.
 *
 * Uso: node scripts/medcheck-test-filters.mjs
 * Salida: exit 0 si pasa todo; exit 1 con el detalle de cada fallo.
 */
import { fuenteApp } from './lib/cargar-app.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const sandbox = {
    window: {},
    document: { addEventListener() {}, getElementById: () => null },
    console: { log() {}, warn() {}, error() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: () => Promise.reject(new Error('sin red en tests')),
    setTimeout, clearTimeout, setInterval, clearInterval,
    Date, Math, JSON, Promise, Map, Set, RegExp, URL, URLSearchParams,
    navigator: { onLine: true },
    location: { search: '', href: '' },
    // `findStaticATCCategory` lee este árbol; en producción lo aporta cima-api.js, que se
    // carga antes. Aquí basta un stub de tres niveles para ejercitar la miga de pan.
    CimaAPI: {
        ATC_CATEGORIES: [{
            code: 'N', name: 'Sistema nervioso',
            subcategories: [{
                code: 'N02', name: 'Analgésicos',
                subcategories: [{ code: 'N02B', name: 'Otros analgésicos y antipiréticos' }],
            }],
        }],
    },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
const src = fuenteApp(ROOT);
vm.runInContext(`${src}\n;window.__MedCheckAppClass = MedCheckApp;`, sandbox, { filename: 'cima-app.js' });

const MedCheckApp = sandbox.window.__MedCheckAppClass;
if (typeof MedCheckApp !== 'function') {
    console.error('No se pudo cargar la clase MedCheckApp');
    process.exit(1);
}

let failures = 0;
function check(name, got, expected) {
    const ok = JSON.stringify(got) === JSON.stringify(expected);
    if (!ok) {
        failures++;
        console.log(`  FALLO  ${name}\n         esperado: ${JSON.stringify(expected)}\n         obtenido: ${JSON.stringify(got)}`);
    } else {
        console.log(`  ok     ${name}`);
    }
}

// ─── Fixture ──────────────────────────────────────────────────────────────────
// Universo sintético que reproduce la topología del caso real `epoetina`:
// varios principios activos bajo la misma búsqueda, con biosimilares repartidos
// de forma desigual entre ellos.
const med = (o) => ({
    nregistro: o.nr, nombre: o.nr, generico: false, biosimilar: false, receta: true, comerc: true,
    vtm: { nombre: o.pa }, principiosActivos: [{ nombre: o.pa }],
    formaFarmaceutica: { nombre: o.forma || 'SOLUCION INYECTABLE' },
    labtitular: o.lab || 'Lab A',
    viasAdministracion: [{ nombre: o.via || 'Parenteral' }],
    dosis: o.dosis || '1000 UI',
    ...o,
});

// 6 PA. `epoetina alfa`: 4 productos, 2 biosimilares. `epoetina dseta`: 3, todos biosimilares.
// `darbepoetina alfa`: 3, ninguno biosimilar.
const UNIVERSO = [
    med({ nr: 'EPREX-1', pa: 'epoetina alfa' }),
    med({ nr: 'EPREX-2', pa: 'epoetina alfa', forma: 'SOLUCION INYECTABLE EN JERINGA' }),
    med({ nr: 'BINOCRIT-1', pa: 'epoetina alfa', biosimilar: true, lab: 'Lab B' }),
    med({ nr: 'BINOCRIT-2', pa: 'epoetina alfa', biosimilar: true, lab: 'Lab B', dosis: '2000 UI' }),
    med({ nr: 'RETACRIT-1', pa: 'epoetina dseta', biosimilar: true, lab: 'Lab C' }),
    med({ nr: 'RETACRIT-2', pa: 'epoetina dseta', biosimilar: true, lab: 'Lab C', dosis: '2000 UI' }),
    med({ nr: 'SILAPO-1', pa: 'epoetina dseta', biosimilar: true, lab: 'Lab D' }),
    med({ nr: 'ARANESP-1', pa: 'darbepoetina alfa' }),
    med({ nr: 'ARANESP-2', pa: 'darbepoetina alfa', dosis: '2000 UI' }),
    med({ nr: 'ARANESP-3', pa: 'darbepoetina alfa', receta: false }),
    // Un genérico que NO es biosimilar, para probar la dimensión "tipo de producto".
    med({ nr: 'GEN-1', pa: 'epoetina beta', generico: true, lab: 'Lab E' }),
    // Un producto con otra vía/forma, para cruces de dimensiones.
    med({ nr: 'ORAL-1', pa: 'epoetina beta', via: 'Oral', forma: 'COMPRIMIDO RECUBIERTO', lab: 'Lab E' }),
];

/** Construye una app con el estado de filtros pedido. */
function appWith({ generic = false, biosimilar = false, receta = false, form = null, lab = null,
                   doses = [], routes = [], pas = [] } = {}) {
    const app = Object.create(MedCheckApp.prototype);
    app.filterState = {
        form, lab, doses: new Set(doses),
        efgOnly: generic, recetaOnly: receta, biosimilarOnly: biosimilar,
    };
    app.groupingState = {
        routeFilters: new Set(routes),
        activeIngredientFilters: new Set(pas),
        groupBy: 'activeIngredient', sortBy: 'nameAsc',
    };
    app.lastSearchFilters = { comerc: true, searchType: 'smart' };
    app.lastSearchQuery = 'epoetina';
    return app;
}
const names = (app) => app._applyResultFilters(UNIVERSO, app._filterSnapshot()).map(m => m.nregistro).sort();
const count = (app) => app._applyResultFilters(UNIVERSO, app._filterSnapshot()).length;

console.log('\n— Semántica del contrato —');

// Sin facetas: el universo entero.
check('sin facetas devuelve el universo', count(appWith()), UNIVERSO.length);

// OR dentro de la dimensión "tipo de producto".
check('solo biosimilar', count(appWith({ biosimilar: true })), 5);
check('solo genérico', count(appWith({ generic: true })), 1);
check('genérico + biosimilar = OR (no AND, que daría 0)',
    count(appWith({ generic: true, biosimilar: true })), 6);

// AND entre dimensiones distintas.
check('biosimilar AND receta', count(appWith({ biosimilar: true, receta: true })), 5);
check('biosimilar AND lab "Lab C"', count(appWith({ biosimilar: true, lab: 'Lab C' })), 2);
check('forma AND lab (dimensiones distintas)',
    count(appWith({ form: 'SOLUCION INYECTABLE', lab: 'Lab B' })), 2);
check('vía AND dosis', count(appWith({ routes: ['Parenteral'], doses: ['2000 UI'] })), 3);

// OR dentro de multiselección.
check('multiselección de PA es OR',
    count(appWith({ pas: ['epoetina alfa', 'epoetina dseta'] })), 7);
check('multiselección de vía es OR',
    count(appWith({ routes: ['Parenteral', 'Oral'] })), UNIVERSO.length);
check('multiselección de dosis es OR',
    count(appWith({ doses: ['1000 UI', '2000 UI'] })), UNIVERSO.length);

// Intersección PA + tipo de producto — el caso que originó el encargo.
check('PA epoetina alfa AND biosimilar',
    names(appWith({ pas: ['epoetina alfa'], biosimilar: true })), ['BINOCRIT-1', 'BINOCRIT-2']);
check('PA darbepoetina alfa AND biosimilar = 0 (no hay ninguno)',
    count(appWith({ pas: ['darbepoetina alfa'], biosimilar: true })), 0);

console.log('\n— Contadores disyuntivos (el defecto `epoetina`) —');

// El contador de "Biosimilar" DEBE reflejar la faceta de PA activa.
const conPA = appWith({ pas: ['epoetina alfa'] });
const snapPA = conPA._filterSnapshot();
check('resultados visibles con PA epoetina alfa', count(conPA), 4);
check('contador Biosimilar respeta la faceta de PA (antes mostraba el total del universo)',
    conPA._disjunctiveCount(UNIVERSO, snapPA, 'productType', m => m.biosimilar === true), 2);
check('contador Genérico respeta la faceta de PA',
    conPA._disjunctiveCount(UNIVERSO, snapPA, 'productType', m => m.generico === true), 0);

// INVARIANTE general, independiente de cifras: para cualquier estado, el contador de una
// opción es exactamente el número de resultados que quedarían al aplicarla.
const escenarios = [
    {}, { biosimilar: true }, { receta: true }, { pas: ['epoetina alfa'] },
    { pas: ['epoetina dseta'], receta: true }, { lab: 'Lab B' },
    { form: 'SOLUCION INYECTABLE', doses: ['1000 UI'] },
    { routes: ['Parenteral'], pas: ['epoetina alfa', 'epoetina dseta'] },
];
let invarianteOk = true;
for (const esc of escenarios) {
    const a = appWith(esc);
    const snap = a._filterSnapshot();
    // Contador de "Biosimilar" == resultados al marcar biosimilar sobre ese mismo estado.
    const contador = a._disjunctiveCount(UNIVERSO, snap, 'productType', m => m.biosimilar === true);
    const real = count(appWith({ ...esc, generic: false, biosimilar: true }));
    if (contador !== real) {
        invarianteOk = false;
        console.log(`         escenario ${JSON.stringify(esc)}: contador=${contador} real=${real}`);
    }
}
check(`invariante contador==resultados en ${escenarios.length} escenarios`, invarianteOk, true);

// Un contador a cero no debe hacer desaparecer una opción ya marcada (si no, no se
// podría desmarcar). Se comprueba a nivel de dato: el conteo es 0 pero el estado sigue.
const cero = appWith({ pas: ['darbepoetina alfa'], biosimilar: true });
check('opción marcada con contador 0 conserva su estado',
    [cero._disjunctiveCount(UNIVERSO, cero._filterSnapshot(), 'productType', m => m.biosimilar === true),
     cero._filterSnapshot().biosimilar], [0, true]);

console.log('\n— "Limpiar N" —');
const varios = appWith({ biosimilar: true, receta: true, form: 'SOLUCION INYECTABLE',
    lab: 'Lab B', doses: ['1000 UI', '2000 UI'], routes: ['Parenteral'], pas: ['epoetina alfa'] });
check('cuenta cada dimensión activa (2 dosis cuentan 2)', varios._activeFilterCount(), 8);
varios._clearAllResultFilters();
check('tras limpiar, cero filtros activos', varios._activeFilterCount(), 0);
check('tras limpiar, universo íntegro', count(varios), UNIVERSO.length);

console.log('\n— Round-trip por URL —');
const origen = appWith({ biosimilar: true, receta: true, form: 'SOLUCION INYECTABLE',
    lab: 'Lab B', doses: ['2000 UI'], routes: ['Parenteral'], pas: ['epoetina alfa'] });
origen.currentView = 'search';
const params = origen._searchURLParams();
check('la URL serializa todas las facetas',
    Object.keys(params).sort(),
    ['biosimilar', 'comerc', 'dose', 'form', 'lab', 'pa', 'q', 'receta', 'route', 'type', 'view']);

const destino = appWith({});
destino.initGroupingState = function () { this.groupingState = { routeFilters: new Set(), activeIngredientFilters: new Set() }; };
destino._syncTopFilterCheckboxes = function () {};
destino._restoreFiltersFromURL(params);
check('restaurar desde la URL reproduce el mismo estado',
    destino._filterSnapshot(), origen._filterSnapshot());
check('restaurar desde la URL reproduce los mismos resultados',
    names(destino), names(origen));

// Indicaciones: hasta 2026-08-03 esta vista no serializaba NADA. Había una rama de
// restauración que leía `params.indication`, pero nadie escribía ese parámetro y apuntaba
// a un `#indication-search` inexistente, así que un enlace de Indicaciones nunca se pudo
// restaurar. Ahora comparte serializador de facetas con el buscador.
const ind = appWith({ biosimilar: true, form: 'SOLUCION INYECTABLE', pas: ['epoetina alfa'] });
ind.currentView = 'indications';
ind.lastIndicationQuery = 'anemia renal';
ind.lastATCCode = null;
const indParams = ind._indicationURLParams();
check('Indicaciones serializa la consulta y sus facetas',
    Object.keys(indParams).sort(), ['biosimilar', 'form', 'indication', 'pa', 'view']);
check('…y la restauración reproduce el mismo estado', (() => {
    const dst = appWith({});
    dst.initGroupingState = function () { this.groupingState = { routeFilters: new Set(), activeIngredientFilters: new Set() }; };
    dst._syncTopFilterCheckboxes = function () {};
    dst._restoreFiltersFromURL(indParams);
    return JSON.stringify(dst._filterSnapshot()) === JSON.stringify(ind._filterSnapshot());
})(), true);
// Con navegación ATC manda el código, no el texto: son dos formas distintas de llegar.
const indAtc = appWith({ biosimilar: true });
indAtc.currentView = 'indications';
indAtc.lastIndicationQuery = 'anemia renal';
indAtc.lastATCCode = 'B03XA';
check('con drill-down ATC la URL lleva el ATC, no la consulta de texto',
    Object.keys(indAtc._indicationURLParams()).sort(), ['atc', 'biosimilar', 'view']);
// Buscador e Indicaciones comparten UNA sola lista de facetas.
check('buscador e Indicaciones usan el mismo serializador de facetas',
    JSON.stringify(ind._facetURLParams()),
    JSON.stringify(appWith({ biosimilar: true, form: 'SOLUCION INYECTABLE', pas: ['epoetina alfa'] })._facetURLParams()));

// --- Ruta ATC: mismo serializador que el resto ---------------------------------
// Antes `searchByATCCode` escribía `{view, atc, label}` a mano y descartaba las 8
// facetas y la agrupación; y la rama de restauración de `params.atc` no llamaba a
// `_restoreFiltersFromURL`, así que un enlace ATC con facetas las perdía en silencio.
const atc = appWith({ biosimilar: true, form: 'SOLUCION INYECTABLE', doses: ['1000 UI'] });
atc.currentView = 'indications';
atc.lastATCCode = 'N02BE';
atc.lastATCLabel = 'Anilidas';
check('la ruta ATC serializa código, nombre y facetas',
    Object.keys(atc._indicationURLParams()).sort(),
    ['atc', 'biosimilar', 'dose', 'form', 'label', 'view']);
atc.lastATCLabel = 'N02BE';
check('el nombre no se emite si coincide con el código',
    'label' in atc._indicationURLParams(), false);

// Miga de pan: los renderizadores leen `item.name`; la restauración construía `{code,label}`
// y por eso el breadcrumb restaurado salía sin nombres.
const bc = atc._atcBreadcrumbFromCode('N02BE', 'Anilidas');
check('la miga usa `name`, nunca `label`',
    bc.every((x) => 'name' in x && !('label' in x)), true);
check('el último nivel toma el nombre legible', bc[bc.length - 1].name, 'Anilidas');
check('y los niveles son los esperados', bc.map((x) => x.code), ['N', 'N02', 'N02B', 'N02BE']);

// --- Entrada a un universo nuevo: el P1 de la sugerencia -----------------------
// Secuencia real que rompía: drill-down ATC → sugerencia del autocomplete → tocar una
// faceta. El ATC viejo tiene precedencia en `_indicationURLParams()`, así que la URL
// anunciaba un universo distinto del mostrado.
const seq = appWith({ biosimilar: true, form: 'SOLUCION INYECTABLE', pas: ['epoetina alfa'] });
seq.currentView = 'indications';
seq._syncTopFilterCheckboxes = function () {};
seq._enterIndicationUniverse({ atcCode: 'N02BE', label: 'Anilidas', query: 'Anilidas' });
check('tras el drill-down la URL lleva el ATC', 'atc' in seq._indicationURLParams(), true);
seq._enterIndicationUniverse({ atcCode: null, query: 'migraña' });
const trasSugerencia = seq._indicationURLParams();
check('tras la sugerencia la URL lleva la indicación y NO el ATC',
    [trasSugerencia.indication, 'atc' in trasSugerencia], ['migraña', false]);
// Se limpian las facetas del universo anterior (forma, lab, dosis, vía, PA), que sobre un
// conjunto distinto producían ceros inexplicables. El ÁMBITO (tipo de producto, receta)
// sobrevive, que es justo la distinción que fija `_resetResultFilters`.
const trasSnap = seq._filterSnapshot();
check('las facetas del universo ATC anterior quedaron limpias',
    [trasSnap.form, trasSnap.lab, trasSnap.doses.size, trasSnap.routes.size, trasSnap.pas.size],
    [null, null, 0, 0, 0]);
check('…y el ámbito sobrevive al cambio de universo', trasSnap.biosimilar, true);
// Autoverificación: el comportamiento antiguo (no limpiar el ATC) seguiría escribiéndolo.
const viejo = appWith({});
viejo.currentView = 'indications';
viejo.lastATCCode = 'N02BE';
viejo.lastIndicationQuery = 'migraña';
check('el detector cazaría la regresión (ATC obsoleto con precedencia)',
    'atc' in viejo._indicationURLParams(), true);

// `preserveFilters` respeta lo que acaba de leerse del enlace.
const preserva = appWith({ biosimilar: true, form: 'SOLUCION INYECTABLE' });
preserva._syncTopFilterCheckboxes = function () {};
preserva._enterIndicationUniverse({ atcCode: 'N02BE', label: 'Anilidas', preserveFilters: true });
check('preserveFilters no limpia las facetas', preserva._activeFilterCount(), 2);

// Round-trip cuando NO hay facetas: la URL no debe arrastrar claves vacías.
const limpio = appWith({});
limpio.currentView = 'search';
check('sin facetas la URL solo lleva lo esencial',
    Object.keys(limpio._searchURLParams()).sort(), ['comerc', 'q', 'type', 'view']);

console.log('\n— Ámbito vs faceta: qué sobrevive a una búsqueda nueva —');
// Regresión real: al unificar el contrato, genérico/receta/biosimilar pasaron a
// `filterState` y `_resetResultFilters()` lo vaciaba entero, de modo que buscar otro
// fármaco DESMARCABA esas tres casillas en silencio. Son ámbito (viven junto al buscador,
// como `Comercializado`), no faceta de resultado.
const ambito = appWith({ biosimilar: true, receta: true, generic: true,
    form: 'SOLUCION INYECTABLE', lab: 'Lab B', doses: ['1000 UI'],
    routes: ['Parenteral'], pas: ['epoetina alfa'] });
ambito._syncTopFilterCheckboxes = function () {};
ambito._resetResultFilters();
const tras = ambito._filterSnapshot();
check('una búsqueda nueva CONSERVA tipo de producto y receta',
    [tras.generic, tras.biosimilar, tras.receta], [true, true, true]);
check('…y limpia las facetas de resultado',
    [tras.form, tras.lab, tras.doses.size, tras.routes.size, tras.pas.size],
    [null, null, 0, 0, 0]);
// "Limpiar N" sí lo limpia todo: ahí el usuario lo ha pedido explícitamente.
const todo = appWith({ biosimilar: true, receta: true, generic: true, form: 'X' });
todo._syncTopFilterCheckboxes = function () {};
todo._clearAllResultFilters();
check('"Limpiar" sí limpia también tipo de producto y receta',
    todo._activeFilterCount(), 0);

console.log('\n— Regresiones de honestidad —');
// Estas dos condiciones eran inalcanzables (los campos no existen en CIMA) y una de ellas
// estaba explicada en la guía interactiva. El test impide que vuelvan.
const fuente = fuenteApp(ROOT);
const sinComentarios = fuente.split('\n').filter(l => !l.trim().startsWith('//') && !l.trim().startsWith('*')).join('\n');
check('no vuelve la insignia "€ Económico"', /€\s*Económico/.test(sinComentarios), false);
check('no vuelve el uso de med.precioMenor', /med\.precioMenor/.test(sinComentarios), false);
check('no vuelve el uso de med.estupiTemp', /med\.estupiTemp/.test(sinComentarios), false);
check('la insignia biosimilar no afirma la regla de sustitución',
    /biosimilar[^<>"]*[—-][^<>"]*no sustituible/i.test(sinComentarios), false);
check('no se afirma "biológico original"', /[Bb]iológico original/.test(sinComentarios), false);
check('no se llama a genérico/biosimilar "alternativas de menor coste"',
    /alternativas de menor coste/i.test(fuente), false);
// Comentarios que describían como AND una semántica que es OR. Había tres; se corrigió
// uno y sobrevivieron dos hasta que Codex los señaló.
check('ningún comentario describe los chips de PA como AND',
    /activeIngredientFilters.*AND semantics|PA filter chips \(AND/i.test(fuente), false);
// Estado muerto: `#filter-show-brands` no existe en ninguna plantilla.
check('no queda lectura del control inexistente #filter-show-brands',
    /getElementById\('filter-show-brands'\)/.test(sinComentarios), false);
// `renderSearch` debe marcar las casillas desde la fuente única, no desde
// `lastSearchFilters`, donde `performSearch` ya no escribe esas tres claves.
check('renderSearch no lee generic/receta/biosimilar de lastSearchFilters',
    /lastSearchFilters\.(generic|receta|biosimilar)\b/.test(sinComentarios), false);
// Código muerto retirado tras el contrato: los dos envoltorios quedaron sin llamadores al
// pasar los renderizadores al núcleo, y `loadMoreResults` nunca se invocó (el "Ver más"
// real de Indicaciones es `groupingState.expandedGroups`).
check('no vuelven los envoltorios muertos del contrato',
    /_apply(PA|Route)Filter\s*\(/.test(sinComentarios), false);
check('no vuelve la paginación muerta',
    /loadMoreResults|resultsDisplayedCount/.test(sinComentarios), false);
// La ruta ATC no puede volver a construir su URL a mano ni a perder la miga de pan.
check('searchByATCCode no escribe la URL a mano',
    /updateURL\(\{\s*view:\s*'indications'/.test(sinComentarios), false);
check('no quedan onclick inline de searchByATCCode',
    /onclick="app\.searchByATCCode/.test(sinComentarios), false);
// Las tres ramas de restauración leen las facetas del enlace: buscador, indicación y ATC.
check('las 3 ramas de restauración llaman a _restoreFiltersFromURL',
    (fuente.match(/this\._restoreFiltersFromURL\(params\)/g) || []).length, 3);

console.log('\n— Autoverificación: ¿los detectores cazan la regresión conocida? —');
// Un detector que nunca ha demostrado detectar nada no es una red de seguridad, es
// decoración (lección de S39). Se reintroducen aquí, en memoria, los dos defectos
// corregidos y se comprueba que el test los vería.

// 1. Contador NO disyuntivo — el comportamiento anterior: contar sobre el universo
//    entero ignorando las demás facetas.
const viejoContador = (universe, m) => universe.filter(x => x.biosimilar === true).length;
const appPA = appWith({ pas: ['epoetina alfa'] });
const realConPA = count(appWith({ pas: ['epoetina alfa'], biosimilar: true }));
check('el contador antiguo (no disyuntivo) discrepa del real → el test lo cazaría',
    viejoContador(UNIVERSO) !== realConPA, true);

// 2. Semántica AND en tipo de producto — lo que hacía la vista Indicaciones.
const viejoAnd = UNIVERSO.filter(m => m.generico && m.biosimilar).length;
check('genérico AND biosimilar daba siempre 0 → el test lo cazaría', viejoAnd, 0);

// 3. Los detectores de honestidad casan contra el texto que perseguían.
const textoAntiguo = `
    if (med.precioMenor) badges.push('<span class="badge badge-gold" title="Precio menor entre equivalentes">€ Económico</span>');
    if (med.estupiTemp) badges.push('<span class="badge badge-dark">Estupef.</span>');
    badges.push('<span title="Medicamento biosimilar — No sustituible automáticamente">Biosimilar</span>');
    badges.push('<span title="Medicamento biológico original — No sustituible automáticamente">Biológico</span>');
`;
check('detector "€ Económico" caza el texto retirado', /€\s*Económico/.test(textoAntiguo), true);
check('detector precioMenor caza el texto retirado', /med\.precioMenor/.test(textoAntiguo), true);
check('detector estupiTemp caza el texto retirado', /med\.estupiTemp/.test(textoAntiguo), true);
check('detector de fusión identidad/regla caza el título retirado',
    /biosimilar[^<>"]*[—-][^<>"]*no sustituible/i.test(textoAntiguo), true);
check('detector "biológico original" caza el título retirado',
    /[Bb]iológico original/.test(textoAntiguo), true);

console.log('\n— El logo y la × de Buscar: empezar de cero sin perder el ámbito —');
// 2026-10-05: el logo («volver al estado limpio», según su propio comentario) llevaba a Buscar
// con la última consulta y sus resultados, y no había forma de borrar la búsqueda. Ahora los
// dos vacían texto, resultados y facetas; el ámbito (Comercializado, tipo de producto, receta)
// se queda, por la misma razón que sobrevive a una búsqueda nueva.
const inicio = appWith({ biosimilar: true, receta: true, generic: true,
    form: 'SOLUCION INYECTABLE', lab: 'Lab B', doses: ['1000 UI'], routes: ['Parenteral'], pas: ['epoetina alfa'] });
inicio.lastSearchFilters = { comerc: false, searchType: 'smart' };
inicio.lastSearchResults = { resultados: [{}] };
inicio._lastSearchData = { resultados: [{}] };
inicio._syncTopFilterCheckboxes = function () {};
inicio._limpiarBusqueda();
const trasInicio = inicio._filterSnapshot();
check('limpia la consulta y los resultados',
    [inicio.lastSearchQuery, inicio.lastSearchResults, inicio._lastSearchData], ['', null, null]);
check('…y las facetas de esa búsqueda',
    [trasInicio.form, trasInicio.lab, trasInicio.doses.size, trasInicio.routes.size, trasInicio.pas.size], [null, null, 0, 0, 0]);
check('…pero conserva el ámbito (tipo de producto, receta, Comercializado)',
    [trasInicio.generic, trasInicio.biosimilar, trasInicio.receta, inicio.lastSearchFilters.comerc], [true, true, true, false]);
const cuerpoDe = (firma) => { const i = src.indexOf(firma); return i === -1 ? '' : src.slice(i, src.indexOf('\n    }\n', i)); };
const home = cuerpoDe('    goHome() {');
check('el logo limpia la búsqueda ANTES de pintar Buscar',
    home.indexOf('this._limpiarBusqueda()') > -1 && home.indexOf('this._limpiarBusqueda()') < home.indexOf("this.loadView('search')"), true);
check('la pestaña «Buscar» NO limpia (volver a lo que se estaba mirando)',
    /_limpiarBusqueda/.test(cuerpoDe('    async loadView(viewName, updateURL = true) {')), false);
const buscar = cuerpoDe('    renderSearch() {');
check('la × existe, oculta con la caja vacía, y limpia y repinta', /id="search-clear"[^>]*\$\{this\.lastSearchQuery \? '' : ' hidden'\}/.test(buscar)
    && /searchClear\.addEventListener\('click', \(\) => \{\s*this\._limpiarBusqueda\(\);\s*this\.renderSearch\(\);/.test(buscar), true);
check('borrar REEMPLAZA la URL (Atrás no devuelve lo descartado)', /this\.updateURL\(\{ view: 'search' \}, \{ replace: true \}\)/.test(buscar), true);
check('el texto buscado se pinta escapado en la caja', /value="\$\{this\._escapeHtml\(this\.lastSearchQuery\)\}"/.test(buscar)
    && !/value="\$\{this\.lastSearchQuery\}"/.test(src), true);

console.log('\n— A12: cada vista con sus filtros (revisión de diseño del 14/11/2026) —');
// Caso comprobado por Fable: «Financiado» marcado en Buscar sobre enalapril llegaba ya puesto a
// Indicaciones → Hipertensión, y faltaban los no financiados sin que nada a la vista lo dijera.
const vistas = appWith({ generic: true });
vistas.filterState.financiacion = new Set(['fin']);
vistas._syncTopFilterCheckboxes = function () {};
vistas._filtrosParaVista('indications');
const enInd = vistas._filterSnapshot();
check('Buscar → Indicaciones: ni Financiado ni Genérico viajan',
    [enInd.financiacion.size, enInd.generic], [0, false]);
vistas.filterState.form = 'COMPRIMIDO';
vistas.groupingState.routeFilters.add('Oral');
vistas._filtrosParaVista('search');
const deVuelta = vistas._filterSnapshot();
check('…y al volver a Buscar recupera los suyos, sin los de Indicaciones',
    [[...deVuelta.financiacion], deVuelta.generic, deVuelta.form, deVuelta.routes.size], [['fin'], true, null, 0]);
vistas._filtrosParaVista('indications');
const otraVez = vistas._filterSnapshot();
check('…e Indicaciones recupera los suyos',
    [otraVez.form, [...otraVez.routes], otraVez.financiacion.size], ['COMPRIMIDO', ['Oral'], 0]);
check('la misma vista no toca nada', (() => {
    const antes = vistas.filterState; vistas._filtrosParaVista('indications'); return vistas.filterState === antes;
})(), true);
check('una vista sin lista (Perfil) no cambia de dueño', (() => {
    vistas._filtrosParaVista('profile'); return vistas._vistaFiltros;
})(), 'indications');
// Quien siembra filtros para Buscar desde otra vista (Esenciales) toma antes los de Buscar: si
// no, `loadView` los guardaría como de Indicaciones y Buscar abriría con los de antes.
const esencial = appWith({});
esencial._syncTopFilterCheckboxes = function () {};
esencial._filtrosParaVista('indications');
esencial.filterState.financiacion = new Set(['nofin']);
esencial._essentialPrefs = () => ({ generic: true });
esencial.searchByPA = function () { this._filtrosParaVista('search'); };
esencial._searchEssential('enalapril');
check('Esenciales desde Indicaciones: Buscar lleva la preferencia y no el filtro de Indicaciones',
    [esencial._filterSnapshot().generic, esencial._filterSnapshot().financiacion.size, esencial._vistaFiltros], [true, 0, 'search']);
check('…y el de Indicaciones sigue guardado para ella',
    [...(esencial._filtrosGuardados?.indications?.filterState?.financiacion || [])], ['nofin']);
// El logo limpia la búsqueda desde cualquier vista: limpia los filtros de Buscar, no los de la
// vista en la que se está.
const logo = appWith({});
logo._syncTopFilterCheckboxes = function () {};
logo._filtrosParaVista('indications');
logo.filterState.form = 'COMPRIMIDO';
logo._limpiarBusqueda();
check('el logo desde Indicaciones no borra las facetas de Indicaciones',
    logo._filtrosGuardados?.indications?.filterState?.form, 'COMPRIMIDO');
check('loadView reparte los filtros antes de pintar y de escribir la URL', (() => {
    const lv = cuerpoDe('    async loadView(viewName, updateURL = true) {');
    const i = lv.indexOf('this._filtrosParaVista(viewName)');
    return i > -1 && i < lv.indexOf('this.updateURL(') && i < lv.indexOf('this.renderSearch()');
})(), true);

console.log('\n— A13: Atrás deja la pantalla que dice la URL —');
// `?view=indications` a secas era la entrada que apilaba la pestaña; Atrás desde una indicación
// llegaba ahí y la vista repintaba la indicación anterior.
const lvApp = appWith({});
lvApp._syncTopFilterCheckboxes = function () {};
lvApp.content = { innerHTML: '' };
lvApp.renderIndications = function () {};
lvApp.renderSearch = function () {};
let urlEscrita = null;
lvApp.updateURL = (p) => { urlEscrita = p; };
lvApp.lastIndicationQuery = 'Hipertensión';
sandbox.document.querySelectorAll = () => [];
await lvApp.loadView('indications');
check('la pestaña Indicaciones con resultados apila su indicación, no `view` a secas',
    [urlEscrita.view, urlEscrita.indication], ['indications', 'Hipertensión']);
lvApp.lastSearchQuery = 'enalapril';
await lvApp.loadView('search');
check('…y la de Buscar, su consulta', [urlEscrita.view, urlEscrita.q], ['search', 'enalapril']);
await lvApp.loadView('alerts').catch(() => {});
check('las demás vistas siguen escribiendo solo `view`', urlEscrita, { view: 'alerts' });

async function routerCon(search, preparar) {
    const app = appWith({});
    app._syncTopFilterCheckboxes = function () {};
    app._resetSearchScopeToMeds = function () {};
    app.modal = { classList: { contains: () => true, add() {} } };
    sandbox.document.querySelector = () => null;
    sandbox.window.location = { search };
    const vistas = [];
    app.loadView = async (v, u) => { vistas.push([v, u]); };
    preparar(app);
    await app.processURLParams();
    return { app, vistas };
}
const atrasInd = await routerCon('?view=indications', (a) => {
    a._filtrosParaVista('indications');
    a.lastIndicationQuery = 'Hipertensión';
    a.lastIndicationResults = { resultados: [{}] };
    a.lastATCCode = 'C02';
    a.filterState.form = 'COMPRIMIDO';
});
check('Atrás a `?view=indications`: la vista queda vacía, como dice la URL',
    [atrasInd.app.lastIndicationQuery, atrasInd.app.lastIndicationResults, atrasInd.app.lastATCCode, atrasInd.app.filterState.form],
    ['', null, null, null]);
check('…y se pinta Indicaciones sin tocar el historial', atrasInd.vistas, [['indications', false]]);
const atrasBus = await routerCon('?view=search', (a) => {
    a.lastSearchQuery = 'enalapril';
    a.lastSearchResults = { resultados: [{}] };
});
check('Atrás a `?view=search` sin `q`: la búsqueda se vacía', [atrasBus.app.lastSearchQuery, atrasBus.app.lastSearchResults], ['', null]);
const atrasInicio = await routerCon('', (a) => { a.lastSearchQuery = 'enalapril'; a.lastSearchResults = { resultados: [{}] }; });
check('Atrás a la entrada inicial (sin parámetros): igual', [atrasInicio.app.lastSearchQuery, atrasInicio.app.lastSearchResults], ['', null]);
// Lo que se midió en Chrome (15/11): la búsqueda restaurada desde la URL apilaba su entrada al
// terminar (la marca de Atrás caduca a los 100 ms) y borraba el historial hacia delante, así que
// Atrás quedaba atrapado en la misma indicación. Restaurar REEMPLAZA, en las tres ramas.
const router = cuerpoDe('    async processURLParams() {');
check('el router restaura indicación y búsqueda con `fromURL`',
    [/performIndicationSearch\(\{ preserveFilters: true, fromURL: true \}\)/.test(router),
     (router.match(/performSearch\(\{ preserveFilters: true, fromURL: true(?:, desdeAtajo: true)? \}\)/g) || []).length,
     /performSearch\(\{ preserveFilters: true \}\)/.test(router)], [true, 2, false]);
check('…y con `fromURL` las dos reemplazan en vez de apilar',
    [/_commitIndicationURL\(\{ replace: !!options\.fromURL \}\)/.test(cuerpoDe('    async performIndicationSearch(options = {}) {')),
     /updateURL\(this\._searchURLParams\(\), \{ replace: !!options\.fromURL \}\)/.test(cuerpoDe('    async performSearch(options = {}) {'))], [true, true]);

// ── Mejora 3 de la revisión de claridad (21/11/2026): un solo panel «Filtros», plegado ──
// Antes había dos filas de casillas (con «Comercializado» dos veces) y forma, dosis y chips a
// la vista: la primera tarjeta empezaba en el píxel 698 de 844 en móvil. Plegar no es quitar:
// lo que se comprueba es QUÉ queda fuera (lo que declara un filtro puesto) y qué entra.
console.log('\n— Mejora 3: un solo panel «Filtros» —');
{
    const barDe = (app, opts = {}) => {
        Object.assign(app, { _financingIndex: {}, _financingIndexUsable: false, _medRenderCache: new Map() });
        return app.renderResultsControlBar(UNIVERSO.length, { resultados: UNIVERSO }, { resultados: UNIVERSO }, { showEFG: true, ...opts });
    };
    const pos = (html, aguja) => html.indexOf(aguja);
    const plegada = barDe(appWith(), { panelExtra: '<i id="extra-del-panel"></i>' });
    const panel = pos(plegada, 'id="filtros-panel"');
    check('hay panel y nace plegado', [panel > -1, /id="filtros-panel" class="filtros-panel" hidden/.test(plegada)], [true, true]);
    check('el botón dice que está cerrado y a qué panel abre',
        /id="filtros-toggle"[^>]*aria-expanded="false"[^>]*aria-controls="filtros-panel"/.test(plegada), true);
    check('«Comercializado» queda FUERA del panel (declara un filtro puesto) y solo una vez',
        [pos(plegada, 'id="comerc-filter"') > -1 && pos(plegada, 'id="comerc-filter"') < panel, (plegada.match(/Comercializado</g) || []).length], [true, 1]);
    check('agrupar, ordenar y el recuento quedan fuera',
        ['id="group-by-select"', 'id="sort-by-select"', 'class="results-count"'].every(a => pos(plegada, a) > -1 && pos(plegada, a) < panel), true);
    check('genérico, forma y laboratorio van DENTRO',
        ['id="efg-filter"', 'id="form-filter"', 'id="lab-filter"'].every(a => pos(plegada, a) > panel), true);
    check('lo que la vista pasa en `panelExtra` va dentro', pos(plegada, 'id="extra-del-panel"') > panel, true);
    check('ya no queda «Más filtros»', /more-filters"|Más filtros/.test(plegada), false);

    const abierta = barDe(Object.assign(appWith(), { _filtrosAbiertos: true }));
    check('abierto en la sesión, se repinta abierto (cada faceta repinta la barra)',
        [/id="filtros-panel" class="filtros-panel">/.test(abierta), /aria-expanded="true"/.test(abierta)], [true, true]);

    const conFiltros = barDe(appWith({ generic: true, pas: ['epoetina alfa'] }));
    check('el botón cuenta solo los filtros de dentro; «Limpiar» los cuenta todos',
        [conFiltros.match(/Filtros <span class="more-filters-badge"[^>]*>(\d+)</)?.[1], /Limpiar 2/.test(conFiltros)], ['1', true]);
    const sinFiltros = barDe(appWith());
    check('sin filtros puestos, el botón no lleva número', /Filtros <span class="more-filters-badge"/.test(sinFiltros), false);

    const hospApp = appWith();
    hospApp.filterState.mostrarH = false;
    const conH = hospApp.renderResultsControlBar(1, { resultados: [{ ...UNIVERSO[0], cpresc: 'Uso Hospitalario' }] },
        { resultados: [{ ...UNIVERSO[0], cpresc: 'Uso Hospitalario' }] }, { showEFG: true });
    // Desde el 21/11 lo anuncia su etiqueta, con la cifra; el aviso amarillo que lo repetía se quitó.
    const etiquetaH = pos(conH, 'Ocultos H: 1<');
    check('la exclusión hospitalaria se anuncia con su cifra FUERA del panel', etiquetaH > -1 && etiquetaH < pos(conH, 'id="filtros-panel"'), true);
    check('y ya no la repite el aviso amarillo', [conH.includes('filtro-oculto-aviso'), conH.includes('mostrar-hosp-todos')], [false, false]);

    const buscar = cuerpoDe('    displaySearchResults(data) {');
    const indic = cuerpoDe('    displayGroupedIndicationResults(data, searchQuery) {');
    check('Buscar enseña genérico/receta/biosimilar en la barra y retira las casillas de arriba',
        [/showEFG: true/.test(buscar), /this\._casillasBuscador\(false\)/.test(buscar), /this\._casillasBuscador\(true\)/.test(buscar)], [true, true, true]);
    // La galénica ya no tiene banda propia: su etiqueta de «filtros puestos» la enseña (21/11).
    // Desde B2 (06/12) las dos vistas pintan barra, bandas y lista con `_cuerpoListaHtml`.
    const cuerpoLista = cuerpoDe('    _cuerpoListaHtml(lista, data, { barra = {}, dosis, consulta, etiquetaCero } = {}) {');
    check('en Buscar e Indicaciones, la vía va al panel; principios activos y dosis, fuera; sin banda «Forma:»',
        [/panelExtra: this\.renderRouteFilterChips\(routes\),/.test(cuerpoLista)
            && /\}\)\}\s*\$\{this\.renderPAFilterChips\([^)]*\)\}\s*\$\{this\.renderDoseFilterChips\(/.test(cuerpoLista),
         ...[buscar, indic].map(b => b.includes('this._cuerpoListaHtml(lista, data, {') && !b.includes('renderGalenicFilterChips'))],
        [true, true, true]);
    const busqueda = cuerpoDe('    async performSearch(options = {}) {');
    check('sin resultados o con error, vuelven las casillas de arriba (únicas para cambiar la consulta)',
        (busqueda.match(/this\._casillasBuscador\(true\)/g) || []).length, 2);
    // Medido el 21/11 en Chrome: en producción, desmarcar «Comercializado» en la barra de Buscar
    // no hacía nada (81 → 81 resultados), porque solo Indicaciones le ponía manejador.
    // Desde B2 el manejador es común y llama al `relanzarComerc` de la vista (ejecutado en
    // `medcheck-test-lista-unica.mjs`); el de Buscar es el que copia arriba y relanza.
    check('«Comercializado» de la barra tiene manejador en Buscar: copia arriba y relanza conservando facetas',
        [/getElementById\('comerc-filter'\)\?\.addEventListener\('change'[\s\S]{0,300}relanzarComerc\(e\.target\.checked\)/.test(cuerpoDe('    _wireControlesLista(contenedor, { repintar, relanzarComerc }) {')),
         /relanzarComerc: \(marcada\) => \{[\s\S]{0,200}filter-comerc[\s\S]{0,200}performSearch\(\{ preserveFilters: true \}\)/.test(buscar)], [true, true]);
    const abrir = cuerpoDe('    async openMedDetails(nregistro, initialTab, options = {}) {');
    check('A4: al abrir el panel en escritorio se compensa el salto de la tarjeta pulsada',
        /tarjetaPulsada[\s\S]{0,400}this\.modal\.classList\.remove\('hidden'\);[\s\S]{0,300}window\.scrollBy\(\{ top: salto/.test(abrir), true);
    check('la guía, con resultados, señala el botón «Filtros»',
        /target: '\.search-options, #search-results \.filtros-toggle'/.test(src), true);

    // Memoria del panel (21/11): manda lo último que eligió el usuario en este dispositivo;
    // sin elección, abierto solo en pantalla holgada. Se cambia el almacenamiento del sandbox.
    const guardado = {};
    const lsAntes = sandbox.localStorage, winAntes = { ...sandbox.window };
    sandbox.localStorage = { getItem: (k) => guardado[k] ?? null, setItem: (k, v) => { guardado[k] = String(v); }, removeItem() {} };
    try {
        Object.assign(sandbox.window, { innerWidth: 1920, innerHeight: 950 });
        check('sin elección guardada y pantalla holgada: abierto', appWith()._panelFiltrosAbierto(), true);
        Object.assign(sandbox.window, { innerWidth: 1366, innerHeight: 650 });
        check('sin elección guardada y portátil pequeño: plegado', appWith()._panelFiltrosAbierto(), false);
        const quien = appWith();
        quien._toggleFiltrosPanel(true);
        check('abrirlo se recuerda', guardado['medcheck:filtros-abiertos'], '1');
        check('…y la próxima visita lo pinta abierto aunque la pantalla sea pequeña', appWith()._panelFiltrosAbierto(), true);
        quien._toggleFiltrosPanel(false);
        Object.assign(sandbox.window, { innerWidth: 1920, innerHeight: 950 });
        check('cerrarlo también se recuerda, aun en pantalla grande', appWith()._panelFiltrosAbierto(), false);
    } finally {
        sandbox.localStorage = lsAntes;
        for (const k of ['innerWidth', 'innerHeight']) { if (k in winAntes) sandbox.window[k] = winAntes[k]; else delete sandbox.window[k]; }
    }
}

// ── «Sin receta» (21/11/2026): el contrario de «Con receta», en la misma dimensión ──
console.log('\n— Con receta | Sin receta —');
{
    const conSin = (receta, sin) => { const a = appWith({ receta }); a.filterState.sinRecetaOnly = sin; return a; };
    check('sin receta: solo los que tienen `receta === false`', names(conSin(false, true)), ['ARANESP-3']);
    check('con receta: todos los demás', count(conSin(true, false)), UNIVERSO.length - 1);
    check('las dos a la vez: OR dentro de la dimensión, vuelve el universo', count(conSin(true, true)), UNIVERSO.length);
    check('un registro sin el dato no entra en «sin receta»',
        conSin(false, true)._applyResultFilters([...UNIVERSO, med({ nr: 'SIN-DATO', pa: 'x', receta: undefined })], conSin(false, true)._filterSnapshot()).map(m => m.nregistro), ['ARANESP-3']);
    check('cuenta en «Limpiar N»', conSin(false, true)._activeFilterCount(), 1);
    const sinB = conSin(false, true);
    check('el recuento de «Con receta» no se anula al marcar «Sin receta» (faceting disyuntivo)',
        sinB._disjunctiveCount(UNIVERSO, sinB._filterSnapshot(), 'receta', m => m.receta === true), UNIVERSO.length - 1);
    check('la URL lo lleva: receta=0, y con las dos receta=1|0',
        [conSin(false, true)._facetURLParams().receta, conSin(true, true)._facetURLParams().receta, conSin(true, false)._facetURLParams().receta], ['0', '1|0', '1']);
    const vuelta = appWith();
    vuelta._restoreFiltersFromURL({ receta: '0' });
    check('y se restaura desde la URL (un enlace viejo con receta=1 sigue igual)',
        [vuelta.filterState.sinRecetaOnly, vuelta.filterState.recetaOnly, (vuelta._restoreFiltersFromURL({ receta: '1' }), vuelta.filterState.recetaOnly && !vuelta.filterState.sinRecetaOnly)], [true, false, true]);
    Object.assign(sinB, { _financingIndex: {}, _financingIndexUsable: false, _medRenderCache: new Map() });
    const barra = sinB.renderResultsControlBar(UNIVERSO.length, { resultados: UNIVERSO }, { resultados: UNIVERSO }, { showEFG: true });
    check('la barra pinta las dos casillas, dentro del panel, y «Sin receta» marcada',
        [/id="receta-filter"/.test(barra), /id="sin-receta-filter" checked/.test(barra), barra.indexOf('sin-receta-filter') > barra.indexOf('id="filtros-panel"')], [true, true, true]);
}

console.log('\n— Filtros puestos como etiquetas con × (P1) —');
{
    // Un estado con TODAS las dimensiones del botón «Filtros» puestas a la vez.
    const lleno = () => {
        const a = appWith({ generic: true, receta: true, form: 'SOLUCION INYECTABLE', lab: 'Lab "B" <x>',
            doses: ['1000 UI', '2000 UI'], routes: ['Parenteral'], pas: ['epoetina alfa'] });
        Object.assign(a.filterState, { sinRecetaOnly: true, biosimilarOnly: true, paralelas: true,
            financiacion: new Set(['fin', 'nofin']), mostrarH: false, mostrarDH: false, galenics: new Set(['inyectable']) });
        return a;
    };
    const a = lleno();
    const snapA = a._filterSnapshot();
    const etiquetas = a._filtrosPuestos(snapA);
    check('N etiquetas = número del botón «Filtros» (todo menos principios activos)',
        etiquetas.length, a._activeFilterCount(snapA) - snapA.pas.size);
    check('las exclusiones se rotulan «Ocultos H» y «Ocultos DH»',
        etiquetas.filter(f => f.tipo.startsWith('mostrar')).map(f => f.texto), ['Ocultos H', 'Ocultos DH']);
    check('sin filtros puestos, ni fila ni etiquetas', [appWith()._filtrosPuestosHtml(), appWith()._filtrosPuestos().length], ['', 0]);
    // Lo que solo decían el aviso amarillo y la banda «Forma:» pasa a la etiqueta (21/11).
    const conCuentas = a._filtrosPuestos(snapA, { ocultosH: 12, ocultosDH: 1 });
    const ocH = conCuentas.find(f => f.tipo === 'mostrarH'), ocDH = conCuentas.find(f => f.tipo === 'mostrarDH');
    check('con cifras, «Ocultos H: 12» y «Ocultos DH: 1», con singular y plural en el title',
        [ocH.texto, ocDH.texto, /^12 medicamentos de uso hospitalario ocultos/.test(ocH.title), /^1 medicamento de diagnóstico/.test(ocDH.title)],
        ['Ocultos H: 12', 'Ocultos DH: 1', true, true]);
    check('cero ocultos también se dice: la exclusión sigue puesta', a._filtrosPuestos(snapA, { ocultosH: 0 }).find(f => f.tipo === 'mostrarH').texto, 'Ocultos H: 0');
    const htmlC = a._filtrosPuestosHtml(snapA, { ocultosH: 12, ocultosDH: 1 });
    check('las exclusiones llevan el aspecto de aviso y el ojo tachado',
        (htmlC.match(/class="filtro-puesto filtro-puesto--oculta"[^>]*><i class="fas fa-eye-slash filtro-puesto__icono"/g) || []).length, 2);
    const gal = conCuentas.find(f => f.tipo === 'galenic');
    check('la galénica lleva su icono y la pista de dónde se elige',
        [gal.icono, /icono de una tarjeta/.test(gal.title)], [MedCheckApp.GALENIC_FAMILIES.families.inyectable.icon, true]);

    // Cada × quita SOLO el suyo: el recuento baja en uno y la dimensión queda como su casilla desmarcada.
    const campo = { form: s => s.form, lab: s => s.lab, generic: s => s.generic, receta: s => s.receta,
        sinReceta: s => s.sinReceta, biosimilar: s => s.biosimilar, paralelas: s => s.paralelas,
        mostrarH: s => s.mostrarH, mostrarDH: s => s.mostrarDH };
    const fallos = [];
    for (const f of etiquetas) {
        const b = lleno();
        const antes = b._activeFilterCount();
        const ok = b._quitarFiltroPuesto(f.tipo, f.valor);
        const s = b._filterSnapshot();
        const quitado = f.tipo === 'financiacion' ? !s.financiacion.has(f.valor)
            : f.tipo === 'route' ? !s.routes.has(f.valor)
            : f.tipo === 'galenic' ? !s.galenics.has(f.valor)
            : f.tipo === 'dose' ? !s.doses.has(f.valor)
            : f.tipo.startsWith('mostrar') ? campo[f.tipo](s) === true
            : !campo[f.tipo](s);
        if (!ok || !quitado || b._activeFilterCount() !== antes - 1) fallos.push(f.texto);
    }
    check('cada × quita su filtro y solo ese', fallos, []);
    check('un tipo desconocido no toca nada', [lleno()._quitarFiltroPuesto('inventado', ''), (() => { const c = lleno(); c._quitarFiltroPuesto('inventado', ''); return c._activeFilterCount(); })()], [false, a._activeFilterCount()]);

    // «Ocultos H ×» reescribe la memoria, como la casilla: si no, volvería en la búsqueda siguiente.
    const escrito = [];
    const lsAntes = sandbox.localStorage.setItem;
    sandbox.localStorage.setItem = (k, v) => escrito.push([k, v]);
    const h = lleno();
    h._quitarFiltroPuesto('mostrarH', '');
    sandbox.localStorage.setItem = lsAntes;
    check('«Ocultos H ×» guarda la preferencia de mostrar H (y conserva DH oculto)',
        escrito.map(([k, v]) => [k, JSON.parse(v)]), [['medcheck:hosp-pref', { mostrarH: true, mostrarDH: false }]]);

    const html = a._filtrosPuestosHtml(snapA);
    check('el HTML escapa el nombre del laboratorio', [html.includes('Lab: Lab &quot;B&quot; &lt;x&gt;'), html.includes('<x>')], [true, false]);
    Object.assign(a, { _financingIndex: {}, _financingIndexUsable: false, _medRenderCache: new Map() });
    const barra = a.renderResultsControlBar(UNIVERSO.length, { resultados: UNIVERSO }, { resultados: UNIVERSO }, { showEFG: true });
    const iFila = barra.indexOf('class="filtros-puestos"');
    check('la fila va en la barra, fuera del panel plegado y antes de él',
        [iFila > barra.indexOf('control-row-main'), iFila < barra.indexOf('id="filtros-panel"')], [true, true]);
    check('Buscar e Indicaciones cablean las × (enganche común desde B2)',
        [cuerpoDe('    _wireControlesLista(contenedor, { repintar, relanzarComerc }) {').includes('this._wireFiltrosPuestos(repintar)'),
         (src.match(/this\._engancharLista\(resultsContainer, data, \{/g) || []).length], [true, 2]);
}

console.log('\n— Banda de dosis: ninguna dosis se pierde (caso nitroglicerina, 03/12/2026) —');
{
    // Las 23 dosis que daba «nitroglicerina» comercializada (CIMA, 03/12/2026). Hasta esa fecha
    // la banda pintaba las 8 más frecuentes y TRINIPATCH 5 mg/24 h («22,4 mg», la 19.ª) no
    // tenía chip: no se podía filtrar por ella. Repetidas las dos que tenían 2 productos.
    const DOSIS_NTG = ['50 mg', '50 mg', '37,4 mg', '37,4 mg', '31,37 mg', '47,04 mg', '15,7 mg',
        '18,7 mg', '5 mg nitroglicerina/ 24 h.', '10 mg nitroglicerina/ 24 h.', '15 mg nitroglicerina/ 24 h.',
        '56,2 nitroglicerina', '4 mg/g', '0,8 mg', '44,8 mg', '67,2 mg', '22,4 mg nitroglicerina', '85 mg',
        '10 mg', '15 mg', '5 mg', '1 mg nitroglicerina + 25 mg cafeina citrato', '15,70 mg de nitrogllicerina/6,38 cm2'];
    const NTG = DOSIS_NTG.map((d, i) => med({ nr: `NTG-${i}`, pa: 'nitroglicerina', dosis: d }));
    const distintas = new Set(NTG.map(m => Object.create(MedCheckApp.prototype).normalizeDosis(m.dosis))).size;

    const banda = (doses = [], expandida = false) => {
        const app = appWith({ doses });
        app._doseBandExpanded = expandida;
        const html = app.renderDoseFilterChips(NTG, app._filterSnapshot());
        return { app, html };
    };
    const chips = (html) => [...html.matchAll(/class="dose-chip([^"]*)" data-dose="([^"]+)"/g)]
        .map(m => ({ clases: m[1], dosis: m[2] }));

    const { app: a0, html: h0 } = banda();
    const c0 = chips(h0);
    check('la banda pinta TODAS las dosis distintas, no las 8 primeras', c0.length, distintas);
    check('…entre ellas la de TRINIPATCH 5 mg/24 h (22,4 mg)', c0.some(c => c.dosis === '22,4 mg'), true);
    check('a la vista quedan 8; el resto, plegadas tras «+N más»',
        [c0.filter(c => !c.clases.includes('dose-chip--extra')).length, h0.includes(`+${distintas - 8} más`)], [8, true]);
    check('la banda marca la faceta como disponible para las tarjetas', a0._doseFacetActiva, true);

    const c1 = chips(banda(['22,4 mg']).html);
    const activa = c1.find(c => c.dosis === '22,4 mg');
    check('una dosis activa más allá de la 8.ª nunca queda plegada',
        [activa?.clases.includes('active'), activa?.clases.includes('dose-chip--extra')], [true, false]);

    check('desplegada se recuerda en el repintado', banda([], true).html.includes('dose-filter-chips is-expanded'), true);
    const pocas = appWith().renderDoseFilterChips(UNIVERSO, appWith()._filterSnapshot());
    check('con 8 o menos dosis no hay «+N más»', pocas.includes('dose-chip-more'), false);

    // Indicaciones: con varios principios activos la banda no sale y la tarjeta tampoco filtra.
    const multi = appWith();
    multi._doseFacetActiva = true;
    multi.renderDoseFilterChips(UNIVERSO, multi._filterSnapshot(), { requireSinglePA: true, visibleResults: UNIVERSO });
    check('sin banda (Indicaciones con varios PA), la faceta queda no disponible', multi._doseFacetActiva, false);

    // La dosis de la tarjeta es superficie del mismo filtro.
    const t = appWith({ doses: ['22,4 mg'] });
    t._doseFacetActiva = true;
    const trini = med({ nr: 'TRINI', pa: 'nitroglicerina', dosis: '22,4 mg nitroglicerina' });
    const f = t._cardDoseFilter(trini, t._displayDose(trini.dosis));
    check('la tarjeta filtra con la MISMA clave que la banda', [f?.clave, f?.activa], ['22,4 mg', true]);
    t._doseFacetActiva = false;
    check('sin banda a la vista, la dosis de la tarjeta no es filtro', t._cardDoseFilter(trini, t._displayDose(trini.dosis)), null);
    t._doseFacetActiva = true;
    const revisar = med({ nr: 'REV', pa: 'x', dosis: 'REVISAR' });
    const dRev = t._displayDose(revisar.dosis);
    check('«Dosis sin unificar» filtra con la misma clave que su chip de la banda',
        t._cardDoseFilter(revisar, dRev)?.clave, t.normalizeDosis(revisar.dosis));

    check('la tarjeta no anuncia Ctrl+clic (al filtrar no queda otra dosis que sumar)', f.title.includes('Ctrl'), false);
    check('el manejador ignora Ctrl+clic en la tarjeta y lo respeta en la banda',
        /!enTarjeta && this\._multiSeleccion\(e\)/.test(cuerpoDe('    _wireDoseChips(container, onChange) {')), true);

    // Aviso de parches: CIMA anota en «Dosis» unas veces el contenido y otras la liberación.
    const P = 'PARCHE TRANSDÉRMICO';
    const parches = [
        med({ nr: 'TRINI-5', pa: 'nitroglicerina', forma: P, dosis: '22,4 mg nitroglicerina', nombre: 'TRINIPATCH 5 mg/24 HORAS PARCHES TRANSDÉRMICOS' }),
        med({ nr: 'MINI-5', pa: 'nitroglicerina', forma: P, dosis: '5 mg nitroglicerina/ 24 h.', nombre: 'MINITRAN 5 mg/24 H PARCHES TRANSDÉRMICOS' }),
    ];
    const av = t._avisoDosisParchesHtml(parches);
    check('con un parche que anota el contenido, sale el aviso con un ejemplo de la lista',
        [av.includes('dose-aviso-parches'), av.includes('TRINIPATCH 5 mg/24 HORAS'), av.includes('«22,4 mg»')], [true, true, true]);
    check('si todos los parches anotan lo que liberan, no hay aviso (sería ruido)',
        t._avisoDosisParchesHtml([parches[1], med({ nr: 'BUP', pa: 'b', forma: P, dosis: '35 mcg/h' }),
            med({ nr: 'NIC', pa: 'n', forma: P, dosis: '15 mg/16 horas' }),
            med({ nr: 'EXE', pa: 'r', forma: P, dosis: '27MG RIVASTIGMINA/PARCHE LIBERANDO 13,3 MG EN 24 H' })]), '');
    check('sin parches no hay aviso aunque las dosis sean absolutas', t._avisoDosisParchesHtml(UNIVERSO), '');
    check('el aviso no empareja ni recomienda: dice cómo anota la fuente',
        /intercambiable|sustitu|equivalente a|recomend/i.test(av), false);
    const bandaParches = appWith().renderDoseFilterChips(parches, appWith()._filterSnapshot());
    // Fuera de la banda: en el móvil la banda es una fila desplazable y, dentro, el aviso quedaba
    // al final, fuera de la vista (visto en Chrome a 390 px el 03/12/2026).
    check('el aviso va justo DEBAJO de la banda de dosis, no dentro',
        /<\/div>\s*<p class="dose-aviso-parches"/.test(bandaParches), true);
    check('…y en Equivalencias', cuerpoDe('    renderEquivResults(').includes('_avisoDosisParchesHtml(results)'), true);

    const fuente = src;
    check('la tarjeta pinta la dosis como filtro en sus dos sitios (subtítulo y etiqueta)',
        (cuerpoDe('    renderIndicationMedCard(med, searchQuery) {').match(/med-dose-filter/g) || []).length >= 2, true);
    check('pulsar la dosis no abre la ficha, en Buscar e Indicaciones (una sola tarjeta-enlace desde B2)',
        [(fuente.match(/\.med-icon-wrapper--filter, \.med-dose-filter, \.card-act/g) || []).length,
         cuerpoDe('    _engancharLista(contenedor, data, vista) {').includes('.med-dose-filter')], [1, true]);
}

console.log('\n— Lista a cero por filtros: qué quitar y cuántos volverían (P6) —');
{
    const con = (extra = {}, base = {}) => {
        const a = appWith(base);
        Object.assign(a.filterState, extra);
        return a;
    };
    const ops = (html) => [...html.matchAll(/class="btn (btn-primary|btn-secondary) lista-cero__op" ([^>]*)>([^<]*)<span class="lista-cero__n">· ([\d.]+)<\/span>/g)]
        .map(m => ({ pri: m[1] === 'btn-primary', attrs: m[2], texto: m[3].trim(), n: Number(m[4].replace(/\./g, '')) }));

    // Genérico + Lab C = 0. Quitar Genérico devuelve los 2 de Lab C; quitar el lab, el genérico.
    const a = con({}, { generic: true, lab: 'Lab C' });
    const snapA = a._filterSnapshot();
    check('el caso de partida está a cero', a._applyResultFilters(UNIVERSO, snapA).length, 0);
    const htmlA = a._listaCeroHtml(UNIVERSO, snapA, 'epoetina');
    const opsA = ops(htmlA);
    check('ofrece primero el que más devuelve, destacado, y luego el otro',
        opsA.slice(0, 2).map(o => [o.texto, o.n, o.pri]), [['Quitar «Genérico»', 2, true], ['Quitar «Lab: Lab C»', 1, false]]);
    const nTodo = a._applyResultFilters(UNIVERSO, a._snapSinTodo(snapA)).length;
    check('«Quitar los 2» cuenta lo mismo que deja «Limpiar 2»',
        [opsA[2]?.texto, opsA[2]?.n, nTodo], ['Quitar los 2', nTodo, (() => { const c = con({}, { generic: true, lab: 'Lab C' }); c._clearAllResultFilters(); return c._applyResultFilters(UNIVERSO, c._filterSnapshot()).length; })()]);
    // Cada cifra es la que se verá al pulsar: el botón hace lo mismo que la × de su etiqueta.
    const fallosCifra = [];
    for (const o of opsA) {
        const b = con({}, { generic: true, lab: 'Lab C' });
        const tipo = o.attrs.match(/data-quitar="([^"]*)"/)?.[1];
        const valor = (o.attrs.match(/data-valor="([^"]*)"/)?.[1] || '').replace(/&quot;/g, '"');
        if (/data-limpiar/.test(o.attrs)) b._clearAllResultFilters(); else b._quitarFiltroPuesto(tipo, valor);
        const real = b._applyResultFilters(UNIVERSO, b._filterSnapshot()).length;
        if (real !== o.n) fallosCifra.push(`${o.texto}: dice ${o.n}, da ${real}`);
    }
    check('cada cifra coincide con lo que queda al pulsar', fallosCifra, []);
    check('dice la cifra sin filtros con la consulta', htmlA.includes(`Sin filtros, «epoetina» da ${nTodo}.`), true);

    // Genérico + Lab C + Sin receta: ninguno basta solo → «Quitar los 3», destacado.
    const c3 = con({ sinRecetaOnly: true }, { generic: true, lab: 'Lab C' });
    const htmlC = c3._listaCeroHtml(UNIVERSO, c3._filterSnapshot(), 'epoetina');
    check('si ninguno basta por separado, «Quitar los 3» es el único y va destacado',
        ops(htmlC).map(o => [o.texto, o.pri]), [['Quitar los 3', true]]);
    check('…y lo explica', [htmlC.includes('Ninguno, quitado por separado, devuelve medicamentos.'), htmlC.includes('estos 3 filtros')], [true, true]);

    // Los que no devuelven nada se nombran en una línea aparte.
    const n0 = con({ mostrarH: false }, { generic: true, lab: 'Lab C' });
    const htmlN = n0._listaCeroHtml(UNIVERSO, n0._filterSnapshot(), '');
    check('lo que no devuelve nada por sí solo se nombra, con el verbo de su botón',
        /lista-cero__nada">Mostrar H, sin más, no devuelve ninguno/.test(htmlN), true);

    // Contar no toca nada: ni la memoria hospitalaria ni el estado.
    const escrito = [];
    const lsAntes = sandbox.localStorage.setItem;
    sandbox.localStorage.setItem = (k, v) => escrito.push(k);
    const antes = n0._activeFilterCount();
    n0._listaCeroHtml(UNIVERSO, n0._filterSnapshot(), '');
    sandbox.localStorage.setItem = lsAntes;
    check('calcular el aviso no escribe la memoria ni quita filtros', [escrito, n0._activeFilterCount()], [[], antes]);

    // Cuándo NO sale.
    check('con resultados, sin filtros o con universo vacío, no hay aviso',
        [con({}, { generic: true })._listaCeroHtml(UNIVERSO, con({}, { generic: true })._filterSnapshot()),
         appWith()._listaCeroHtml(UNIVERSO, appWith()._filterSnapshot()) === '' ? '' : 'x',
         a._listaCeroHtml([], snapA)].map(h => h === '' ? '' : (h.includes('lista-cero') ? 'aviso' : h)),
        ['', '', '']);
    check('el HTML escapa el laboratorio', [htmlA.includes('Lab: Lab C'), /<x>/.test(con({}, { generic: true, lab: 'Lab "B" <x>' })._listaCeroHtml(UNIVERSO, con({}, { generic: true, lab: 'Lab "B" <x>' })._filterSnapshot()))], [true, false]);
    check('espejo, no juez: el aviso no recomienda',
        /recomend|deber[ií]a|mejor opci|aconsej/i.test(htmlA + htmlC + htmlN), false);
    check('Buscar e Indicaciones lo pintan y lo cablean (código común desde B2)',
        [(src.match(/this\._listaCeroHtml\(universe, snap, etiquetaCero\)/g) || []).length,
         cuerpoDe('    _wireControlesLista(contenedor, { repintar, relanzarComerc }) {').includes('this._wireListaCero(contenedor, repintar)'),
         (src.match(/this\._cuerpoListaHtml\(lista, data, \{/g) || []).length], [1, true, 2]);
}

console.log('\n— Casillas que restringen, a cero: atenuadas y no marcables (6b) —');
{
    const barraDe = (a) => {
        Object.assign(a, { _financingIndex: {}, _financingIndexUsable: false, _medRenderCache: new Map() });
        return a.renderResultsControlBar(UNIVERSO.length, { resultados: UNIVERSO }, { resultados: UNIVERSO }, { showEFG: true });
    };
    const casilla = (html, id) => html.match(new RegExp(`<label class="([^"]*)"[^>]*title="([^"]*)">\\s*<input type="checkbox" id="${id}"([^>]*)>`));
    // Con «Lab E» quedan GEN-1 y ORAL-1: hay genérico, pero ningún biosimilar.
    const html = barraDe(appWith({ lab: 'Lab E' }));
    const bio = casilla(html, 'biosimilar-filter');
    check('a cero no desaparece: sigue en su sitio, atenuada y desactivada',
        [!!bio, /search-option--cero/.test(bio?.[1]), /disabled/.test(bio?.[3])], [true, true, true]);
    check('el title de la etiqueta dice el motivo, y que hay filtros puestos',
        bio?.[2], 'Ninguno de estos resultados es biosimilar con los filtros puestos.');
    const gen = casilla(html, 'efg-filter');
    check('con recuento, normal y marcable', [/search-option--cero/.test(gen?.[1]), /disabled/.test(gen?.[3]), gen?.[2]], [false, false, 'Solo genéricos']);
    // Marcada con 0 (viene de otra búsqueda): nunca se bloquea, tiene que poder desmarcarse.
    const marcada = casilla(barraDe(appWith({ generic: true, lab: 'Lab C' })), 'efg-filter');
    check('marcada a cero sigue marcable', [/checked/.test(marcada?.[3]), /disabled/.test(marcada?.[3]), /search-option--cero/.test(marcada?.[1])], [true, false, false]);
    check('sin filtros, el motivo no habla de filtros',
        appWith()._casillaCero(0, false, appWith()._filterSnapshot(), 'x', 'es genérico').texto, 'Ninguno de estos resultados es genérico.');
    check('ya no queda ninguna casilla que se esconda por recuento 0',
        /(efgCount|recetaCount|sinRecetaCount|biosimilarCount) > 0 \|\|/.test(src), false);
    check('la financiación recalcula el estado cuando llega su recuento',
        cuerpoDe('    _revelarFiltroFinanciacion(').includes('_casillaCero('), true);
}

console.log('\n— Medicamentos con varias vías (COLA 41) —');
{
    // Orden literal de CIMA el 24/12/2026: la subcutánea nunca va primera en la enoxaparina.
    const v = (...n) => n.map((nombre, id) => ({ id, nombre }));
    const VIAS = [
        med({ nr: 'CLEXANE', pa: 'enoxaparina', viasAdministracion: v('HEMODIÁLISIS', 'VÍA INTRAVENOSA', 'VÍA SUBCUTÁNEA') }),
        med({ nr: 'INHIXA', pa: 'enoxaparina', viasAdministracion: v('VÍA INTRAVENOSA', 'VÍA SUBCUTÁNEA', 'USO EXTRACORPORAL') }),
        med({ nr: 'FONDA', pa: 'fondaparinux', viasAdministracion: v('VÍA SUBCUTÁNEA') }),
        med({ nr: 'APIX', pa: 'apixaban', forma: 'COMPRIMIDO', viasAdministracion: v('VÍA ORAL') }),
        med({ nr: 'DUP', pa: 'x', viasAdministracion: v('VÍA RECTAL', 'VÍA RECTAL') }),
        med({ nr: 'SINVIA', pa: 'x', forma: 'CREMA', viasAdministracion: [] }),
    ];
    const app = appWith();
    const chips = Object.fromEntries(app.extractUniqueRoutes(VIAS).map(r => [r.name, r.count]));
    check('la subcutánea se ofrece y cuenta aunque no vaya primera', chips['VÍA SUBCUTÁNEA'], 3);
    check('una vía repetida cuenta una vez; sin vías, respaldo por forma', [chips['VÍA RECTAL'], chips['Tópica']], [1, 1]);
    const con = (...rutas) => { const a = appWith({ routes: rutas }); return a._applyResultFilters(VIAS, a._filterSnapshot()).map(m => m.nregistro); };
    check('filtrar por subcutánea conserva la enoxaparina', con('VÍA SUBCUTÁNEA'), ['CLEXANE', 'INHIXA', 'FONDA']);
    check('dos vías marcadas no duplican el medicamento', con('VÍA INTRAVENOSA', 'VÍA SUBCUTÁNEA'), ['CLEXANE', 'INHIXA', 'FONDA']);
    check('cada chip filtra exactamente los que cuenta', Object.entries(chips).filter(([r, n]) => con(r).length !== n), []);
    const grupos = app.groupResultsByField(VIAS, 'route');
    check('agrupar por vía no repite medicamentos y nombra todas sus vías',
        [grupos.reduce((n, g) => n + g.meds.length, 0), grupos.some(g => g.name === 'HEMODIÁLISIS · VÍA INTRAVENOSA · VÍA SUBCUTÁNEA')], [VIAS.length, true]);
    check('Mi vademécum guarda todas las vías', app._buildFavoriteRecord(VIAS[0]).via, 'HEMODIÁLISIS, VÍA INTRAVENOSA, VÍA SUBCUTÁNEA');
    check('«extracorporal» no lleva el icono de la vía oral',
        [app.getRouteIcon('USO EXTRACORPORAL'), app.getRouteIcon('VÍA ORAL')], ['💉', '💊']);
    check('nadie vuelve a leer solo la primera vía', /viasAdministracion\??\.?\[0\]/.test(src.replace(/`viasAdministracion\[0\]`/g, '')), false);
}

console.log(`\n${failures === 0 ? 'TODO OK' : `${failures} FALLO(S)`}`);
process.exit(failures === 0 ? 0 : 1);
