#!/usr/bin/env node
/**
 * MedCheck — test del canonicalizador de dosis (_canonicalDose / normalizeDosis / _displayDose)
 *
 * El campo `dosis` de CIMA es texto libre: 4.435 cadenas distintas para 16.133 productos
 * comercializados, y "1 G" / "1 g paracetamol" / "1000 mg" / "1 g / comprimido" son el
 * mismo miligramaje escrito de cuatro formas.
 *
 * `_canonicalDose` es la FUENTE ÚNICA del chip de la tarjeta, de los chips de filtro, de
 * Equivalencias y de Alternativas de suministro. Por eso cada caso se comprueba por las dos
 * puertas (`_displayDose` y `normalizeDosis`): si divergen, dos superficies mostrarían
 * dosis distintas para el mismo producto.
 *
 * Doctrina que fija este test:
 *   - se canonicaliza SOLO lo demostrable: una potencia (cifra + unidad de masa/actividad)
 *     o dos componentes con LA MISMA unidad;
 *   - todo lo demás se devuelve LITERAL — espejo por defecto;
 *   - NUNCA se inventa una unidad: era la causa de errores de 1000× en el catálogo real;
 *   - decimal con coma y SIN separador de miles ("1000 mg", "2,5 mg"): en dosis, "1.000"
 *     podría leerse como decimal anglosajón y esa ambigüedad no es aceptable;
 *   - el literal oficial queda siempre en el tooltip.
 *
 * Uso: node scripts/medcheck-test-dose.mjs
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
vm.runInContext(`${fuenteApp(ROOT)}\n;window.__MedCheckAppClass = MedCheckApp;`, sandbox);
const app = Object.create(sandbox.window.__MedCheckAppClass.prototype);

let failures = 0;
function fail(name, got, expected) {
    failures += 1;
    console.log(`✗ ${name}\n    esperado: ${JSON.stringify(expected)}\n    obtenido: ${JSON.stringify(got)}`);
}
/** Comprueba por las DOS puertas: tarjeta y filtro deben coincidir. */
function dose(name, raw, expected) {
    const card = app._displayDose(raw).text;
    const filter = app.normalizeDosis(raw);
    if (card !== expected) return fail(`${name} [tarjeta]`, card, expected);
    if (filter !== expected) return fail(`${name} [filtro]`, filter, expected);
    console.log(`✓ ${name}`);
}
function plain(name, got, expected) {
    if (got === expected) console.log(`✓ ${name}`);
    else fail(name, got, expected);
}
/** Aserción booleana: para lo que se expresa mejor como "esto NO puede pasar" que como igualdad. */
function cierto(name, cond, detalle) {
    if (cond) console.log(`✓ ${name}`);
    else fail(name, detalle, 'que la condición se cumpliera');
}

// --- Las grafías del caso paracetamol de la captura ---------------------------
console.log('--- caso real: las grafías de paracetamol 1 g ---');
dose('"1 G"', '1 G', '1 g');
dose('"1 g paracetamol"', '1 g paracetamol', '1 g');
// Nota: "1000 mg" NO converge con "1 g". Se probó subir mg→g y cambiaba la unidad
// visible en 223 productos con resultados poco familiares (Darzalex 1800 mg → 1,8 g).
// Son dos formas legítimas de escribirlo y cada producto conserva la suya.
dose('"1000 mg" conserva su unidad', '1000 mg', '1000 mg');
dose('"1 g / comprimido"', '1 g / comprimido', '1 g');
dose('"1.000 mg" (miles con punto)', '1.000 mg', '1000 mg');
dose('"650 mg paracetamol"', '650 mg paracetamol', '650 mg');
dose('"500 mg paracetamol"', '500 mg paracetamol', '500 mg');

// --- Los errores de 1000× que había en los chips de filtro --------------------
console.log('--- regresión: errores de 1000x del normalizador anterior ---');
dose('fentanilo "400 microgramos" (antes: 400 mg)', '400 microgramos', '400 mcg');
dose('"100 microgramos" (antes: 100 mg)', '100 microgramos', '100 mcg');
dose('"1 microgramo" en singular', '1 microgramo', '1 mcg');
dose('enoxaparina "10.000 UI" (antes: 10 ui)', '10.000 UI', '10000 UI');
dose('"2.000 UI" (antes: 2 ui)', '2.000 UI', '2000 UI');
dose('"10.000 u.i" sin punto final (antes: 10000 U)', '10.000 u.i', '10000 UI');
dose('"500 miligramos" con letra', '500 miligramos', '500 mg');
dose('"1 gramo" con letra', '1 gramo', '1 g');
dose('insulina "100 U/ml" (antes: 100 mg)', '100 U/ml', '100 U/ml');
dose('"100 unidades/ml" (antes: 100 mg)', '100 unidades/ml', '100 unidades/ml');
dose('"0,5 ml" (antes: 0.5 mg)', '0,5 ml', '0,5 ml');
dose('"10 % acetilcisteina" (antes: 10 mg)', '10 % acetilcisteina', '10 % acetilcisteina');
dose('"6,14 ml glicerol" (antes: 6.1 mg)', '6,14 ml glicerol', '6,14 ml glicerol');
dose('"250 mg/5 ml" (antes: 250/5 mg)', '250 mg/5 ml', '250 mg/5 ml');

// --- Ambigüedad del punto decimal (hallazgo bloqueante de Codex) --------------
// La coma también puede ser de millar: CIMA copia a veces la grafía inglesa. Hasta el 21/12/2026,
// vitamina D de 25.000 UI salía en la tarjeta como «25 UI». Literales reales de CIMA.
console.log('--- coma de millar: N,NNN en UI; en masa, ,000 queda literal ---');
dose('DISBRON 25.000 UI', '25,000 IU', '25000 UI');
dose('BENFEROL CHOQUE 50.000 UI', '50,000 UI', '50000 UI');
dose('BENFEROL CHOQUE 100.000 UI', '100,000 UI', '100000 UI');
dose('BENFEROL SEMANAL 5.600 UI', '5,600 UI', '5600 UI');
// En masa no se puede demostrar: `1,000 mg` puede ser 1 mg con tres decimales (Codex, 22/12/2026).
dose('UPTRAVI 1000 mcg: literal, ni 1 ni 1000', '1,000 microgramos', '1,000 microgramos');
dose('1,000 mg: literal', '1,000 mg', '1,000 mg');
dose('en combinación, también', '1,000/125 mg', '1,000/125 mg');
dose('la unidad heredada cuenta', '5,600/2800 UI', '5600 UI/2800 UI');
dose('escitalopram oxalato sigue siendo decimal', '12,770 mg escitalopram oxalato', '12,77 mg');
dose('parte entera 0: decimal siempre', '0,266 mg', '0,266 mg');
dose('también en UI', '0,600 UI', '0,6 UI');
dose('UI con menos de tres cifras: decimal', '37,5 UI', '37,5 UI');
dose('INHIXA: razón, se queda literal', '10,000 UI (100 mg)/1 ml', '10,000 UI (100 mg)/1 ml');
plain('y se ordena por la cifra buena', app._compareByDose('5,600 UI', '1000 UI') > 0, true);
// Lo pintado se vuelve a leer para ordenar y como clave del chip: si no conserva el valor, literal.
for (const raw of ['1,2340 UI', '1.2340 UI', '01,234 UI', '1,2340 U', '1,2340/2 UI', '12,770 mg', '25,000 IU', '0,0165 mg', '0,067 g']) {
    const una = app._canonicalDose(raw);
    plain(`«${raw}»: canonicalizar dos veces da lo mismo`, app._canonicalDose(una), una);
}
plain('1,2340 UI va antes que 2 UI', app._compareByDose('1,2340 UI', '2 UI') < 0, true);

// "N.NNN" puede ser millares o decimal. Solo son decidibles el 0.xxx (decimal) y el
// .000 (millares); el resto se muestra literal en vez de arriesgar un 1000x.
console.log('--- punto ambiguo: 0.xxx decimal, .000 millares, resto literal ---');
dose('0.625 no puede ser millares → decimal', '2 mg / 0.625 mg', '2 mg/0,625 mg');
dose('0.075/0.030 → decimales', '0.075 mg/0.030 mg', '0,075 mg/0,03 mg');
dose('20.645 es indecidible → literal', '20.645 mg/cápsula', '20.645 mg/cápsula');
dose('12.500 es indecidible → literal', '12.500 UI', '12.500 UI');
dose('2.063 es indecidible → literal', '2.063 mg', '2.063 mg');
dose('1.000 termina en 000 → millares', '1.000 UI', '1000 UI');
dose('coma presente: el punto es millares', '2.081,8 mg', '2081,8 mg');

// --- Escala g<->mg sin umbral (hallazgo de Codex) ------------------------------
// El umbral `g < 10` daba 9 g -> 9000 mg pero 10 g -> 10 g, y 18 principios activos
// tienen dosis a ambos lados (povidona yodada mostraba "1000 mg" junto a "10 g").
console.log('--- escala g<->mg, sin umbral ---');
dose('povidona 1 g', '1 g povidona iodada', '1 g');
dose('povidona 10 g — misma unidad que la anterior', '10 g', '10 g');
dose('combinación en gramos NO se reescala', '2 g / 15 g', '2 g/15 g');
dose('ni al revés', '10 g / 2,12 g', '10 g/2,12 g');
dose('combinación en mg conserva su unidad', '50 mg/1000 mg', '50 mg/1000 mg');

// --- Millares con varios puntos (P0 de la 2ª revisión de Codex) ---------------
// `parseFloat("1.200.000")` se para en el segundo punto y devuelve 1,2. Sin validar que
// la cifra se consume entera, Farmaproina salía como "1,2 UI": un error de 1.000.000×.
console.log('--- millares con varios separadores ---');
dose('Farmaproina 1.200.000 UI', '1.200.000 UI', '1200000 UI');
dose('Colobreathe 1.662.500 UI', '1.662.500 UI', '1662500 UI');
dose('1.000.000 UI', '1.000.000 UI', '1000000 UI');
dose('unidades no reconocidas siguen literales', '100.000.000 UFC', '100.000.000 UFC');
plain('el parser rechaza lo que no consume entero', app._parseDoseNumber('1.200.000x'), null);
plain('y acepta el millar múltiple', app._parseDoseNumber('1.200.000'), 1200000);
plain('un solo punto de 3 sigue siendo ambiguo', app._parseDoseNumber('12.500'), null);

// --- Ordenación sensible a la unidad (P2 de Codex) ----------------------------
// Ordenar por el número a secas colocaba "1 g" antes que "500 mg".
console.log('--- ordenación por unidad base ---');
plain('500 mg < 650 mg', app._doseSortValue('500 mg') < app._doseSortValue('650 mg'), true);
plain('650 mg < 1 g', app._doseSortValue('650 mg') < app._doseSortValue('1 g'), true);
plain('1 g < 10 g', app._doseSortValue('1 g') < app._doseSortValue('10 g'), true);
plain('500 mcg < 1 mg', app._doseSortValue('500 mcg') < app._doseSortValue('1 mg'), true);
// El ejemplo era "12.500 UI (sin unidad base)", que R1 rescata a propósito desde S40
// (en actividad los millares sí son decidibles). En masa siguen sin serlo.
plain('lo ilegible va al final',
    app._doseSortValue('12.500 mg (sin unidad base)') === Number.MAX_SAFE_INTEGER, true);

// --- Precisión: canonicalizar no puede redondear una dosis --------------------
// `toFixed(3)` convertía 0,0242 mg en 0,024 mg. Cazado por la auditoría de magnitud
// sobre el catálogo completo (criterio 2 de Codex). Casos reales.
console.log('--- precisión: sin redondeo ---');
dose('4 decimales se conservan', '2500 mg/0,0242 mg', '2500 mg/0,0242 mg');
dose('y en el primer componente', '0,0165 mg / 72 mg', '0,0165 mg/72 mg');
dose('sin ruido binario', '1,5 mg', '1,5 mg');

// --- Denominador = forma farmacéutica (benigno) vs magnitud (peligroso) --------
console.log('--- "por comprimido" no es un ratio ---');
dose('"/cápsula" sin espacios', '20 mg/cápsula', '20 mg');
dose('"/sobres" en plural', '600 mg / sobres', '600 mg');
dose('"/parche"', '5 mg/parche', '5 mg');
dose('PERO "/dosis" es magnitud', '20 mg/dosis', '20 mg/dosis');
dose('PERO "/ml" es magnitud', '1 mg/ml', '1 mg/ml');
dose('PERO "/g" es magnitud', '50 mg/g', '50 mg/g');
dose('denominador desconocido', '10 mg/aplicador', '10 mg/aplicador');

// --- Combinaciones: misma unidad se canonicaliza; distinta, literal -----------
console.log('--- combinaciones ---');
dose('unidad solo en la segunda', '875-125 mg', '875 mg/125 mg');
dose('ambas con unidad', '875 mg/125 mg', '875 mg/125 mg');
dose('espacios alrededor de la barra', '37.5 mg / 325 mg', '37,5 mg/325 mg');
dose('ya canónica', '37,5 mg/325 mg', '37,5 mg/325 mg');
dose('separador "+"', '600 mg + 300 mg', '600 mg/300 mg');
dose('microgramos en ambas', '50 microgramos/250 microgramos', '50 mcg/250 mcg');
dose('unidades DISTINTAS → literal', '2800 UI / 70 mg', '2800 UI / 70 mg');
dose('concentración masa/masa NO es combinación', '10 mg/2 g', '10 mg/2 g');
dose('triple → literal', '267 mg/40 mg/133 mg', '267 mg/40 mg/133 mg');

// --- Unidades y formato numérico ----------------------------------------------
console.log('--- unidades y formato ---');
dose('decimal con coma española', '2,5 mg', '2,5 mg');
dose('decimal en punto se normaliza a coma', '2.5 mg', '2,5 mg');
dose('1500 mg conserva su unidad', '1500 mg', '1500 mg');
dose('sub-gramo sí baja a mg (familiar)', '0,25 g', '250 mg');
dose('sin separador de miles en la salida', '2500 UI', '2500 UI');
dose('gramos grandes se quedan en g', '50 g', '50 g');
dose('gramos pequeños tambien (sin umbral)', '9 g', '9 g');
dose('sub-gramo baja a mg', '0,5 g', '500 mg');
dose('mg no entero NO sube a g (perdería precisión)', '2081,8 mg', '2081,8 mg');
dose('mcg', '500 mcg', '500 mcg');
dose('µg se unifica a mcg', '25 µg', '25 mcg');
dose('UI en mayúsculas', '2800 ui', '2800 UI');
dose('U.I. con puntos', '400 U.I.', '400 UI');
dose('espaciado irregular', '  1   g   paracetamol ', '1 g');
plain('cadena vacía en tarjeta', app._displayDose('').text, '');
plain('nulo en tarjeta', app._displayDose(null).text, '');
plain('vacío en filtro es "Sin dosis"', app.normalizeDosis(''), 'Sin dosis');
plain('la "g" de glicerol no se toma por gramos',
    app.normalizeDosis('5 glicerol'), '5 glicerol');

// --- Literales: íntegros, sin recortar en JS ----------------------------------
// Recortar ocultaría estructura clínica (el "/ml" de una concentración) con un umbral
// arbitrario. El ancho es un problema de layout, no de datos.
console.log('--- literales largos: íntegros ---');
const largo = '37.5 MG TRAMADOL HIDROCLORURO + 325 MG PARACETAMOL POR COMPRIMIDO RECUBIERTO';
dose('el literal desmesurado se entrega completo', largo, largo);
dose('la concentración conserva el denominador',
    '1 mg cetirizina dihidrocloruro/ml', '1 mg cetirizina dihidrocloruro/ml');
dose('masa por volumen con nombre de PA',
    '900 mg sodio cloruro/ 100 ml', '900 mg sodio cloruro/ 100 ml');
dose('dos concentraciones tópicas', '5 mg/g + 100 mg/g', '5 mg/g + 100 mg/g');
dose('por dosis, combinación', '60 microgramos/dosis + 60 microgramos/dosis',
    '60 microgramos/dosis + 60 microgramos/dosis');

// --- Centinela del condensador descartado (S39) -------------------------------
// Se midió condensar quitando el nombre de la sustancia; convertía "19,2 mg fentanilo
// (100 µg/h)" en "19,2 mg 100 g/h" (µg → g: error de 1000× en un parche de fentanilo).
console.log('--- centinela del condensador descartado ---');
dose('parche de fentanilo: literal, sin tokenizar',
    '19,2 mg fentanilo (100 µg/h)', '19,2 mg fentanilo (100 µg/h)');
dose('parche con superficie en cm2',
    '16.5mg/30cm2 que liberan 100mcg de Fentanilo/h',
    '16.5mg/30cm2 que liberan 100mcg de Fentanilo/h');

// --- Puerta del valor de orden (S40) ------------------------------------------
// El valor de orden nunca se muestra, pero SÍ decide qué se ve: la vista "Sin agrupar"
// recorta, así que el orden elige quién entra en el recorte. Por eso tiene puerta propia.
const UNK = app.constructor.DOSE_SORT_UNKNOWN;
console.log('--- centinela: ilegibles al final en AMBOS sentidos ---');
plain('el centinela tiene nombre', UNK, Number.MAX_SAFE_INTEGER);
plain('ascendente: ilegible después de una masa',
    app._compareByDose('500 mg', 'Desconocida', 'asc') < 0, true);
plain('DESCENDENTE: el ilegible sigue al final',
    app._compareByDose('500 mg', 'Desconocida', 'desc') < 0, true);
plain('descendente: y por el otro lado también',
    app._compareByDose('Desconocida', '500 mg', 'desc') > 0, true);
// `_compareByDose` es un comparador puro: empata a 0 y el desempate lo pone cada llamador,
// porque lo útil depende de qué se ordene (productos → nombre; etiquetas → etiqueta).
plain('dos ilegibles empatan en el comparador',
    app._compareByDose('Desconocida', '-', 'desc'), 0);
plain('y dos etiquetas de igual valor también',
    app._compareByDose('1 g', '1000 mg', 'asc'), 0);
plain('descendente ordena de mayor a menor', app._compareByDose('1 g', '500 mg', 'desc') < 0, true);

// R1: la lectura de millares solo se rescata en unidades de ACTIVIDAD.
console.log('--- R1: millares indecidibles, solo en UI/U ---');
plain('12.500 UI ya tiene valor de orden', app._doseSortValue('12.500 UI') !== UNK, true);
plain('y ordena entre sus hermanas',
    app._doseSortValue('10.000 UI') < app._doseSortValue('12.500 UI')
    && app._doseSortValue('12.500 UI') < app._doseSortValue('15.000 UI'), true);
plain('millares de actividad en orden', ['12.500 UI', '2.500 UI', '18.000 UI', '7.500 UI',
    '5.000 UI', '15.000 UI', '10.000 UI'].sort((a, b) => app._compareByDose(a, b)).join(' '),
    '2.500 UI 5.000 UI 7.500 UI 10.000 UI 12.500 UI 15.000 UI 18.000 UI');
// PERO las cadenas REALES de Fragmin llevan el volumen detrás, así que son razones y desde
// S40 no se ordenan. R1 sigue siendo correcta y sigue cubierta arriba, pero hoy no rescata
// ningún producto del catálogo: las 5 cadenas UI indecidibles reales son todas razones.
// Si esto empieza a rescatar productos otra vez, es que CIMA cambió de grafía, no un fallo.
plain('la cadena real de Fragmin es una razón: sin orden',
    app._doseSortValue('12.500 UI dalterapina sodica/0,5 ml'), UNK);
plain('y la del vial por ml también', app._doseSortValue('2.500 UI/ML'), UNK);
// En masa el punto es ambiguo DE VERDAD: el catálogo tiene 8 cadenas mg que son millares y
// 7 que son decimales. Leerlas como millares ordenaría "6.563 g" como 6,5 kg.
plain('1.500 mg sigue SIN valor de orden', app._doseSortValue('1.500 mg'), UNK);
plain('2.063 mg (parche) sigue sin valor', app._doseSortValue('2.063 mg'), UNK);
plain('6.563 g sigue sin valor', app._doseSortValue('6.563 g'), UNK);
plain('R1 no toca la etiqueta visible', app.normalizeDosis('12.500 UI'), '12.500 UI');
plain('ni el parser de la etiqueta', app._parseDoseNumber('12.500'), null);

// R2 descartada: la cadena no distingue contenido total de potencia. Casos reales.
console.log('--- R2 descartada: contenido total no es potencia ---');
plain('Buprenorfina 20 mg (TRANSTEC 35 mcg/h)', app._doseSortValue('Buprenorfina 20 mg'), UNK);
plain('Fentanilo 23,12 mg (parche 100 mcg/h)', app._doseSortValue('Fentanilo 23,12 mg'), UNK);
plain('Estradiol 6,4 mg (EVOPAD 100 mcg/24 h)', app._doseSortValue('Estradiol 6,4 mg'), UNK);
plain('Ibuprofeno 4 g (APIROFENO 40 mg/ml)', app._doseSortValue('Ibuprofeno 4 g'), UNK);
plain('umbral, no valor', app._doseSortValue('Mayor o igual que 2,5 UI'), UNK);
plain('concentración con PA delante', app._doseSortValue('GALANTAMINA (HIDROBROMURO) 4 mg/ml'), UNK);

// --- Razones verdaderas: no son cantidades comparables (S40) -------------------
// Leer el numerador de una razón la hace comparable con una masa que no lo es. Bilastina
// mostraba `2,5 mg/ml · 6 mg/ml · 10 mg · 20 mg`: una solución oral por debajo de un
// comprimido como si 6 < 10 dijera algo. Medido: 2.870 productos del catálogo se ordenaban así.
console.log('--- razones verdaderas: sin valor de orden ---');
for (const razon of ['100 mg/ml', '20 mg/g', '50 mcg/ml', '100 U/ml', '10 %', '2 %',
    '250 mg/5 ml', '0,5 ml', '50 microgramos/ml', '3 mg/ml', '1,27 mg/g', '20 mg/dosis']) {
    plain(`razón sin orden: ${JSON.stringify(razon)}`, app._doseSortValue(razon), UNK);
}
// Y los contraejemplos benignos conservan su valor: el denominador que es forma farmacéutica
// ya venía canonicalizado, y la combinación de misma unidad es una cantidad, no un cociente.
console.log('--- contraejemplos benignos: conservan orden ---');
plain('combinación de misma unidad', app._doseSortValue('875 mg/125 mg'), 875);
plain('combinación con guion', app._doseSortValue('875-125 mg'), 875);
plain('denominador = forma farmacéutica', app._doseSortValue('20 mg/cápsula'), 20);
plain('y con barra espaciada', app._doseSortValue('600 mg / sobres'), 600);
plain('potencia simple con PA detrás', app._doseSortValue('1 g paracetamol'), 1000);
plain('sub-gramo escalado', app._doseSortValue('0,25 g'), 250);
// La puerta es de forma, no una lista de denominadores: cualquier literal queda fuera.
plain('literal con texto libre', app._doseSortValue('Desconocida'), UNK);
plain('triple', app._doseSortValue('267 mg/40 mg/133 mg'), UNK);
plain('unidades distintas', app._doseSortValue('2800 UI / 70 mg'), UNK);

// LÍMITE CONOCIDO de la puerta, cazado por la revisión de Codex. La forma no demuestra que un
// par de misma unidad sea una combinación: estas dos cadenas son razones que CIMA escribe como
// par, y se ordenan por su primer componente. Distinguirlas exigiría el nombre del producto o
// la forma farmacéutica, que `_doseSortValue` no recibe.
// Estas aserciones NO celebran el comportamiento: lo fijan para que el día que se decida
// atacarlo (pasando contexto del producto) el cambio sea deliberado y no un efecto colateral.
// `medcheck-audit-dose.mjs` los saca en una cola de revisión cruzando dosis y nombre.
console.log('--- límite conocido: pares que en realidad son razones ---');
plain('TRAMADOL KRKA 100 MG/2 ML lo escribe "100 mg/2 mg"',
    app._doseSortValue('100 mg/2 mg'), 100);
plain('AXHIDROX 2,2 MG/PULSACIÓN lo escribe "2,2 mg/270 mg"',
    app._doseSortValue('2,2 mg/270 mg'), 2.2);
// Y el contraste que impide "arreglarlo" con una regla de forma: estas sí son combinaciones,
// con exactamente la misma forma de cadena.
plain('pero "3 mg/0,03 mg" es YASMIN, combinación real', app._doseSortValue('3 mg/0,03 mg'), 3);
plain('y "600 mg/300 mg" es abacavir/lamivudina', app._doseSortValue('600 mg/300 mg'), 600);

// Bandas: masa y actividad no son comparables, no deben entrelazarse.
console.log('--- bandas ---');
plain('toda masa por debajo de toda actividad',
    app._doseSortValue('50 g') < app._doseSortValue('0,6 UI'), true);
plain('la actividad ordena dentro de su banda',
    app._doseSortValue('2800 UI') < app._doseSortValue('1.200.000 UI'), true);

// Idempotencia: Equivalencias y Alternativas pasan cadenas YA canónicas.
console.log('--- idempotencia sobre la cadena canónica ---');
for (const raw of ['1 g paracetamol', '0,25 g', '875-125 mg', '12.500 UI', '400 microgramos',
    '1.200.000 UI', '10 % acetilcisteína', 'Buprenorfina 20 mg', '2 mg / 0.625 mg']) {
    plain(`sort(raw) === sort(canónica): ${JSON.stringify(raw)}`,
        app._doseSortValue(raw), app._doseSortValue(app.normalizeDosis(raw)));
}

// --- Estado de orden: mismo criterio, misma secuencia (S40, P2 de Codex) -------
// `Array.sort` es estable: devolver 0 en los empates conservaba el orden dejado por el
// criterio anterior, así que el mismo `doseDesc` daba secuencias distintas según se llegara
// directo o pasando por "Nombre A-Z" — y una URL compartida no reproducía lo compartido.
console.log('--- desempate determinista del estado de orden ---');
const muestra = () => [
    { nombre: 'Zeta', nregistro: '5', dosis: '1 g' },
    { nombre: 'Alfa', nregistro: '1', dosis: '500 mg' },
    { nombre: 'Delta', nregistro: '4', dosis: '1000 mg' },
    { nombre: 'Charlie', nregistro: '3', dosis: 'Desconocida' },
    { nombre: 'Beta', nregistro: '2', dosis: '500 mg' },
];
const secuencia = (lista) => lista.map(m => m.nombre).join(' > ');
const ordenar = (lista, sortBy) => {
    app.groupingState = { sortBy };
    return app._applySortState(lista);
};
// Ruta directa frente a ruta pasando por otro criterio: deben coincidir.
for (const criterio of ['doseAsc', 'doseDesc', 'nameAsc', 'nameDesc']) {
    const directo = secuencia(ordenar(muestra(), criterio));
    const indirecto = secuencia(ordenar(ordenar(muestra(), 'nameAsc'), criterio));
    const desdeElFinal = secuencia(ordenar(ordenar(muestra(), 'nameDesc'), criterio));
    plain(`${criterio}: directo === tras nameAsc`, indirecto, directo);
    plain(`${criterio}: directo === tras nameDesc`, desdeElFinal, directo);
}
// `1 g` (Zeta) y `1000 mg` (Delta) valen lo mismo: desempatan por nombre, no por llegada.
plain('dosis equivalentes desempatan por nombre',
    secuencia(ordenar(muestra(), 'doseAsc')), 'Alfa > Beta > Delta > Zeta > Charlie');
plain('y el ilegible sigue al final en descendente',
    secuencia(ordenar(muestra(), 'doseDesc')), 'Delta > Zeta > Alfa > Beta > Charlie');

// Orden por defecto: sin `sortBy` la lista queda en A-Z, no en el orden en que llegó.
// El selector dice "Nombre A-Z" desde el principio y no puede mentir.
console.log('--- orden por defecto ---');
app.groupingState = {};
plain('sin sortBy, entrada desordenada sale en A-Z',
    secuencia(app._applySortState(muestra())), 'Alfa > Beta > Charlie > Delta > Zeta');
app.groupingState = { sortBy: 'nameAsc' };
plain('nameAsc explícito da lo mismo que el defecto',
    secuencia(app._applySortState(muestra())), 'Alfa > Beta > Charlie > Delta > Zeta');

// --- Tooltip ------------------------------------------------------------------
console.log('--- tooltip ---');
plain('normalizada: el tooltip declara el literal de CIMA',
    app._displayDose('1 g paracetamol').title, 'Dosis según CIMA: 1 g paracetamol');
plain('literal: el tooltip también lo declara',
    app._displayDose('650 mg').title, 'Dosis según CIMA: 650 mg');

// --- Anotación de trabajo de la AEMPS dentro del campo `dosis` (2026-09-10) ----
//
// CIMA publica en 18 de los 16.101 comercializados un literal como `40 - REVISAR mg`. Es una
// marca interna de la AEMPS, no una dosis, y MedCheck la pintaba tal cual: se lee como si la
// aplicación pidiera revisar algo (lo preguntó Ernesto con el CN 764427, RYEQO).
//
// LO QUE ESTAS ASERCIONES PROTEGEN NO ES LA ETIQUETA, ES LA PROHIBICIÓN DE ADIVINAR. En 16 de los
// 18 el número que precede a la anotación es solo el PRIMER componente (RYEQO es 40 mg/1 mg/0,5 mg),
// así que «limpiar» la coletilla y dejar «40 mg» cambiaría un dato sucio por uno falso — que es
// exactamente el error de 1000× que este fichero lleva vigilando desde S39.
console.log('--- anotación "REVISAR" de la fuente ---');
for (const [raw, quien] of [
    ['40 - REVISAR mg', 'RYEQO 40/1/0,5'],
    ['50 - REVISAR mg', 'JULUCA 50/25'],
    ['  10 - REVISAR mg', 'EZETIMIBA/ATORVASTATINA 10/80'],
    ['0.05218 - REVISAR mg/g', 'PSOTRIOL'],
    ['Delivered Dose: UMECLIDINIUM (BROMIDE)55 - REVISAR µg', 'LAVENTAIR ELLIPTA'],
    ['1200 - REVISAR mg', 'PHESGO 600/600'],
]) {
    // `dose` comprueba las DOS puertas a la vez: la tarjeta y el chip de filtro.
    dose(`no se muestra la anotación (${quien})`, raw, 'Dosis sin unificar');
    cierto(`no se inventa una dosis a partir del primer número (${quien})`,
        !/^\s*[\d.,]+\s*(mg|g|µg|mcg|ui|u)\b/i.test(app._canonicalDose(raw)), app._canonicalDose(raw));
}
// Agrupan juntos: si cada uno conservara su literal, serían 18 chips de filtro distintos, todos
// con la palabra REVISAR dentro. Es el mismo motivo por el que existe la canonicalización.
plain('los 18 caen en la MISMA clave de agrupación',
    String(new Set(['40 - REVISAR mg', '50 - REVISAR mg', '2 - REVISAR mg']
        .map(d => app._canonicalDose(d))).size), '1');
// El literal íntegro sobrevive en el tooltip: no se tapa dato de la fuente, se deja de fingir que
// es una dosis. Y el tooltip explica de quién es la anotación, o «sin unificar» sería otro texto
// opaco más.
{
    const t = app._displayDose('40 - REVISAR mg').title;
    cierto('el tooltip conserva el literal íntegro de CIMA', t.includes('"40 - REVISAR mg"'), t);
    cierto('el tooltip dice de quién es la anotación', /AEMPS/.test(t) && /CIMA no publica una dosis única/.test(t), t);
    cierto('el tooltip dice dónde está la dosis completa', /nombre del producto/.test(t), t);
}
// La palabra tiene que ir aislada: un principio activo que la contuviera dentro no puede
// disparar esto. No hay ninguno hoy, pero la guarda es gratis y el fallo sería mudo.
// (aquí el resultado correcto es "500 mg", igual que en "1 g paracetamol": lo que se comprueba
//  es que un principio activo que CONTUVIERA la palabra no cae en la rama del centinela)
dose('la palabra pegada a otra no dispara el centinela', '500 mg REVISARINA', '500 mg');
// Y lo normal sigue igual: esta rama no puede tocar nada más que sus 18 casos.
plain('una dosis normal no se ve afectada', app._canonicalDose('1 g paracetamol'), '1 g');

// --- Memoización --------------------------------------------------------------
// El canonicalizador se memoiza porque era el coste dominante del repintado: medido
// sobre 1.342 productos, la ordenación por dosis costaba 478 ms y ahora cuesta 14 ms.
// Estas aserciones fijan que memoizar no cambia NINGÚN resultado y que no introduce
// estado compartido peligroso.
console.log('--- memoización ---');

const MedCheckApp = sandbox.window.__MedCheckAppClass;

plain('DOSE_UNITS devuelve siempre la MISMA referencia (antes construía 18 arrays nuevos)',
    MedCheckApp.DOSE_UNITS === MedCheckApp.DOSE_UNITS, true);
plain('la tabla está congelada', Object.isFrozen(MedCheckApp.DOSE_UNITS), true);
plain('la alternancia se cachea', app._doseUnitAlternation() === app._doseUnitAlternation(), true);

// Ninguna RegExp memoizada puede llevar flag `g`: una global compartida arrastra
// `lastIndex` entre llamadas y el resultado pasaría a depender de la llamada anterior.
// Es el modo de fallo silencioso que convierte una optimización en un bug intermitente.
const RE = MedCheckApp._doseRegexes(app._doseUnitAlternation());
plain('las 5 RegExp memoizadas NO son globales',
    Object.values(RE).every((r) => r.global === false), true);
plain('son exactamente 5', Object.keys(RE).length, 5);

// Pureza entre instancias: el memo vive en la instancia, así que dos apps distintas no
// se contaminan, y ambas dan el mismo resultado.
const appA = Object.create(MedCheckApp.prototype);
const appB = Object.create(MedCheckApp.prototype);
appA._canonicalDose('1 g paracetamol');
plain('el memo de una instancia no es visible en otra', appB._doseCache === undefined, true);
plain('y ambas dan el mismo resultado',
    appA._canonicalDose('875-125 mg') === appB._canonicalDose('875-125 mg'), true);

// Equivalencia dura: para cada caso ya probado arriba, el resultado memoizado tiene que
// coincidir con el recalculado desde cero. Si la memoización rompiera algo, salta aquí.
const casos = ['1 g', '1 g paracetamol', '1000 mg', '400 microgramos', '10.000 UI', '100 U/ml',
    '0,5 ml', '10 % acetilcisteina', '250 mg/5 ml', '875-125 mg', '37.5 mg / 325 mg',
    '2 mg / 0.625 mg', '2800 UI / 70 mg', '1.200.000 UI', '19,2 mg fentanilo (100 µg/h)',
    '', 'Sin dosis', '9 g', '0,5 mg'];
let divergencias = 0;
for (const c of casos) {
    const memo = app._canonicalDose(c);
    const memoSort = app._doseSortValue(c);
    const limpio = Object.create(MedCheckApp.prototype);
    limpio._resetDoseCaches();
    if (limpio._canonicalDose(c) !== memo || limpio._doseSortValue(c) !== memoSort) {
        divergencias += 1;
        console.log(`  divergencia en "${c}": memo=${memo} limpio=${limpio._canonicalDose(c)}`);
    }
}
plain(`equivalencia memoizado vs recalculado en ${casos.length} casos`, divergencias, 0);

// Cota del Map: no puede crecer sin límite en una sesión larga de navegador.
const acotada = Object.create(MedCheckApp.prototype);
for (let i = 0; i < 5100; i += 1) acotada._canonicalDose(`${i} mg`);
plain('el memo se acota por debajo de 5100 entradas', acotada._doseCache.size <= 5001, true);
plain('y sigue devolviendo bien tras vaciarse', acotada._canonicalDose('875-125 mg'), '875 mg/125 mg');

// Autoverificación: si alguien memoizara con una RegExp global, este detector lo cazaría.
const conGlobal = { mono: /x/gi };
plain('el detector de flag `g` caza una RegExp global reintroducida',
    Object.values(conGlobal).every((r) => r.global === false), false);

console.log(failures === 0 ? '\nOK — todas las aserciones pasan' : `\nFALLOS: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
