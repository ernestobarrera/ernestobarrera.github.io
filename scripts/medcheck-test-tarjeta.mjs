#!/usr/bin/env node
/**
 * MedCheck — test de la identidad galénica de la tarjeta de resultado
 * (`_splitOfficialName`, `_doseIsInName`, `_doseFingerprint`, `_galenicFamily`)
 *
 * La tarjeta dejó de mostrar el nombre oficial entero: lo parte en cabeza clínica y cola
 * galénica, y en parte de los casos mueve la dosis del título al subtítulo. Cada una de esas
 * tres decisiones puede degradar un dato clínico si se relaja, así que aquí se fija el
 * contrato.
 *
 * Doctrina que fija este test:
 *   - la cabeza es SIEMPRE prefijo literal del nombre oficial: nunca se reescribe, solo se corta;
 *   - la cola es SIEMPRE texto literal del nombre, no `formaFarmaceutica.nombre`: hay 616
 *     productos que añaden detrás información clínica ("PARCHE TRANSDÉRMICO 96 HORAS");
 *   - la dosis solo baja al subtítulo si el chip dice EXACTAMENTE lo mismo, comparando
 *     cifra, unidad y denominador. Comparar solo cifras sustituía 500 microgramos por
 *     500 mg en DAXAS (contraste con Codex, 2026-08-28);
 *   - ante cualquier divergencia se falla EN ABIERTO: no se corta y no se mueve nada.
 *
 * Uso: node scripts/medcheck-test-tarjeta.mjs
 */
import { fuenteApp } from './lib/cargar-app.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

const sandbox = {
    window: {},
    // DOM mínimo: `_restoreFiltersFromURL` sincroniza las casillas del buscador, que aquí
    // no existen. Devolver null/vacío es suficiente y mantiene el test sin navegador.
    document: { addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] },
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

let fallos = 0;
const ok = (cond, nombre, detalle = '') => {
    if (cond) { console.log(`✓ ${nombre}`); return; }
    fallos += 1;
    console.log(`✗ ${nombre}${detalle ? `\n    ${detalle}` : ''}`);
};

const MedCheckAppDims = () => sandbox.window.__MedCheckAppClass.FILTER_DIMENSIONS;
const MedCheckAppActions = () => sandbox.window.__MedCheckAppClass.CARD_ACTIONS;

const med = (nombre, dosis, ff, ffs = 'COMPRIMIDO') => ({
    nombre, dosis,
    formaFarmaceutica: { nombre: ff },
    formaFarmaceuticaSimplificada: { nombre: ffs },
});

/** ¿Bajaría la dosis del título al subtítulo? Réplica exacta de la condición del render. */
function bajaLaDosis(m) {
    const s = app._splitOfficialName(m);
    const d = app._displayDose(m.dosis);
    return s.cortado && app._doseIsInName(m, s.dosisNombre) && !!d.text;
}

console.log('\n— El caso DAXAS: la interfaz no puede cambiar la unidad de una dosis —');
{
    // Real, nregistro 10636002. CIMA declara "500 mg" para un producto que se llama
    // "500 MICROGRAMOS"; la ficha técnica dice microgramos. La fuente trae una errata de
    // 1000× y la tarjeta NO debe propagarla sustituyendo el nombre.
    const daxas500 = med('DAXAS 500 MICROGRAMOS COMPRIMIDOS RECUBIERTOS CON PELICULA', '500 mg', 'COMPRIMIDO RECUBIERTO CON PELÍCULA');
    ok(!bajaLaDosis(daxas500), 'DAXAS 500: la dosis se queda en el título',
        `el chip dice "${app._displayDose(daxas500.dosis).text}" y el nombre "500 MICROGRAMOS"`);

    // El mismo producto con el campo correcto sí puede soltarla.
    const daxas250 = med('DAXAS 250 MICROGRAMOS COMPRIMIDOS', '250 µg', 'COMPRIMIDO');
    ok(bajaLaDosis(daxas250), 'DAXAS 250: con µg coherente, la dosis sí baja');

    // Sentido contrario: el nombre en mg y el campo en µg.
    const bactroban = med('BACTROBAN NASAL 20 mg/g POMADA NASAL', '20 µg/g', 'POMADA NASAL', 'PRODUCTO USO NASAL');
    ok(!bajaLaDosis(bactroban), 'BACTROBAN: divergencia mg/µg en sentido inverso, se queda');
}

console.log('\n— Concentraciones: no se pierde el denominador —');
{
    const amoxi = med('AMOXICILINA NORMON 250 MG/5 ML POLVO PARA SUSPENSIÓN ORAL EFG', '250 mg', 'POLVO PARA SUSPENSIÓN ORAL', 'SOLUCIÓN/SUSPENSIÓN ORAL');
    ok(!bajaLaDosis(amoxi), 'una concentración "250 mg/5 ml" no se degrada a "250 mg"');

    const adolonta = med('ADOLONTA 100 mg/ml SOLUCION ORAL', '100 mg/ml', 'SOLUCIÓN ORAL', 'SOLUCIÓN/SUSPENSIÓN ORAL');
    ok(bajaLaDosis(adolonta), 'si campo y nombre traen la misma concentración, sí baja');
}

console.log('\n— Denominador cualitativo: no es una magnitud —');
{
    const cipla = med(
        'BUDESONIDA/FORMOTEROL CIPLA 160 MICROGRAMOS/4,5 MICROGRAMOS/INHALACION POLVO PARA INHALACION (UNIDOSIS)',
        '160 MICROGRAMOS/4,5 MICROGRAMOS', 'POLVO PARA INHALACIÓN (UNIDOSIS)', 'INHALACIÓN PULMONAR');
    ok(bajaLaDosis(cipla), '"/INHALACION" en el nombre no impide bajar: no cambia la potencia');

    ok(app._doseFingerprint('100 mcg/dosis') === app._doseFingerprint('100 microgramos'),
        'la firma ignora el denominador cualitativo');
    ok(app._doseFingerprint('500 mg/2 ml') !== app._doseFingerprint('500 mg'),
        'la firma NO ignora un denominador de volumen');
    ok(app._doseFingerprint('500 microgramos') !== app._doseFingerprint('500 mg'),
        'la firma distingue microgramos de miligramos');
}

console.log('\n— Terapias celulares: la × tipográfica y la x ASCII son el mismo operador —');
{
    // CIMA escribe el mismo número de dos formas según el campo: `dosis` con × (U+00D7) y
    // `nombre` con x ASCII. La firma salía distinta por ese carácter y el título de los CAR-T
    // arrastraba toda la dosis ("ABECMA 260-500 x 10e6 CELULAS" en vez de "ABECMA").
    const abecma = med('ABECMA 260-500 x 10e6 CELULAS DISPERSION PARA PERFUSION',
        '260 - 500 × 10e6 células', 'DISPERSIÓN PARA PERFUSIÓN', 'INYECTABLE PERFUSION');
    ok(bajaLaDosis(abecma), 'ABECMA: la dosis baja al subtítulo y el título queda en la marca');
    ok(app._splitOfficialName(abecma).marca === 'ABECMA', 'y la marca es solo "ABECMA"');

    ok(app._doseFingerprint('3,2 × 10e6') === app._doseFingerprint('3,2 x 10e6'),
        'la firma unifica × y x (CARVYKTI)');

    // La unificación NO relaja la guarda: donde la fuente dice cosas distintas, sigue sin bajar.
    // Son los otros cuatro CAR-T, y cada uno por un motivo real de la fuente.
    const yescarta = med('YESCARTA 0,4 - 2 x 10e8 CELULAS DISPERSION PARA PERFUSION',
        '2 x 10e8 células inyectable 68 ml', 'DISPERSIÓN PARA PERFUSIÓN', 'INYECTABLE PERFUSION');
    ok(!bajaLaDosis(yescarta), 'YESCARTA: el campo dice más que el nombre, la dosis se queda arriba');

    // KYMRIAH escribe "6,0" en el nombre y "6" en el campo: es el MISMO número, y un cero
    // decimal no significativo sí es una equivalencia demostrable (a diferencia de las tres de
    // abajo). Se resolvió afinando la firma, no relajando la guarda.
    const kymriah = med('KYMRIAH 1,2 x 10e6 - 6,0 x 10e8 celulas dispersion para perfusion',
        '1,2 × 10e6 - 6 × 10e8 células', 'DISPERSIÓN PARA PERFUSIÓN', 'INYECTABLE PERFUSION');
    ok(bajaLaDosis(kymriah), 'KYMRIAH: 6,0 y 6 son el mismo número, la dosis baja');

    // Y los tres donde la fuente se contradice DE VERDAD, cada uno a su manera. Los tres tienen
    // que quedarse con la dosis en el título: aquí no hay equivalencia que demostrar.
    const tecartus = med('TECARTUS 0,4 - 2 x 10e8 CELULAS DISPERSION PARA PERFUSION',
        '0,4 - 2 x 10e8 células inyectable 68 ml', 'DISPERSIÓN PARA PERFUSIÓN', 'INYECTABLE PERFUSION');
    ok(!bajaLaDosis(tecartus), 'TECARTUS: el campo añade un volumen que el nombre no tiene');

    const breyanzi = med('BREYANZI 1,1-70 × 10E6 CELULAS/ML / 1,1-70 × 10E6 CELULAS/ML DISPERSION PARA PERFUSION',
        '1,1-70 x 10e6/1,1-70 x 10e6 celulas/ml', 'DISPERSIÓN PARA PERFUSIÓN', 'INYECTABLE PERFUSION');
    ok(!bajaLaDosis(breyanzi), 'BREYANZI: el componente se reparte distinto, no se da por igual');
}

console.log('\n— Contrato del RENDER, no de la condición replicada —');
{
    // `bajaLaDosis()` replica la condición del render, así que podría seguir en verde aunque
    // renderIndicationMedCard dejara de llamar a _doseIsInName (Codex, 2026-09-06). Esto
    // comprueba el HTML que sale de verdad: qué dice el título y qué dice el subtítulo.
    const render = Object.create(sandbox.window.__MedCheckAppClass.prototype);
    render._medRenderCache = new Map();
    render.filterState = { galenics: new Set() };
    render.favorites = [];
    const pinta = (nombre, dosis, ff) => {
        const html = render.renderIndicationMedCard(
            { nregistro: 'test', nombre, dosis, comerc: true, atcs: [],
              formaFarmaceutica: { nombre: ff }, formaFarmaceuticaSimplificada: { nombre: 'INYECTABLE' } }, '');
        return {
            titulo: (/class="result-card-title"[^>]*>([^<]*)</.exec(html) || [])[1] ?? null,
            sub: (/class="med-sub-dose">([^<]*)</.exec(html) || [])[1] ?? null,
        };
    };

    // DAXAS: la regresión que no puede volver. Da igual por qué ruta — el HTML no puede decir
    // "500 mg" cuando el nombre oficial dice microgramos.
    const daxas = pinta('DAXAS 500 MICROGRAMOS COMPRIMIDOS RECUBIERTOS CON PELICULA', '500 mg',
        'COMPRIMIDO RECUBIERTO CON PELÍCULA');
    ok(daxas.titulo === 'DAXAS 500 MICROGRAMOS', 'DAXAS: el título conserva la unidad oficial', JSON.stringify(daxas));
    ok(daxas.sub !== '500 mg', 'DAXAS: el subtítulo NO sustituye microgramos por mg', JSON.stringify(daxas));

    const abecma = pinta('ABECMA 260-500 x 10e6 CELULAS DISPERSION PARA PERFUSION',
        '260 - 500 × 10e6 células', 'DISPERSIÓN PARA PERFUSIÓN');
    ok(abecma.titulo === 'ABECMA', 'ABECMA: el título es solo la marca', JSON.stringify(abecma));
    ok(/10e6/.test(abecma.sub || ''), 'ABECMA: y la dosis está en el subtítulo', JSON.stringify(abecma));

    // GARDASIL 9: el contraejemplo que descartó mostrar el literal del nombre como dosis. El 9 es
    // la valencia de la vacuna —una dosis son 0,5 ml—, así que el título NO puede quedarse en
    // "GARDASIL" con un "9" debajo haciendo de dosis. Lo pinta aquí para que nadie reintroduzca
    // aquella idea sin toparse con este caso. Misma familia: PNEUMOVAX 23, CAPD/DPCA 17.
    const gardasil = pinta('GARDASIL 9 SUSPENSION INYECTABLE EN JERINGA PRECARGADA', '0,5 ml',
        'SUSPENSIÓN INYECTABLE');
    ok(gardasil.titulo === 'GARDASIL 9', 'GARDASIL 9: la valencia se queda en el título', JSON.stringify(gardasil));
    ok(gardasil.sub !== '9', 'GARDASIL 9: el "9" no se pinta nunca como si fuera la dosis', JSON.stringify(gardasil));
}

console.log('\n— Equivalencias numéricas demostrables, y solo esas —');
{
    // El punto decimal: CIMA lo escribe de las dos formas y a veces una en cada campo.
    ok(app._doseFingerprint('17.5 mg') === app._doseFingerprint('17,5 mg'),
        'punto y coma decimales son el mismo número (METOJECT PEN)');
    ok(app._doseFingerprint('0.25 mg') === app._doseFingerprint('0,25 mg'),
        'idem con cifra inicial 0 (ALPRAZOLAM KRKA)');

    // El caso AMBIGUO no se adivina: tres cifras detrás del punto pueden ser un millar.
    ok(app._doseFingerprint('1.000 mg') !== app._doseFingerprint('1,000 mg'),
        'un punto con tres cifras detrás puede ser millar: NO se normaliza');

    // Ceros decimales no significativos, en los dos sentidos.
    ok(app._doseFingerprint('0,50 mg') === app._doseFingerprint('0,5 mg'), '0,50 y 0,5 son el mismo número');
    ok(app._doseFingerprint('6,0') === app._doseFingerprint('6'), '6,0 y 6 son el mismo número');

    // Y lo que NO puede colapsar: un cero de un ENTERO cambia la magnitud.
    ok(app._doseFingerprint('50 mg') !== app._doseFingerprint('5 mg'), 'un entero conserva sus ceros');
    ok(app._doseFingerprint('100 mg') !== app._doseFingerprint('10 mg'), 'idem con 100 frente a 10');
    ok(app._doseFingerprint('0,05 mg') !== app._doseFingerprint('0,5 mg'), '0,05 no se colapsa a 0,5');
}

console.log('\n— El campo `dosis` tiene DOS lecturas, y ninguna domina a la otra —');
{
    // CIMA mete a veces el principio activo dentro de `dosis`. El display ya lo quita; la firma lo
    // arrastraba, así que "10 mg ezetimiba" no casaba con el "10 mg" del nombre y el título se
    // quedaba largo por un texto QUE NUNCA SE MUESTRA. ~1.200 comercializados.
    const absorcol = med('ABSORCOL 10 mg COMPRIMIDOS', '10 mg ezetimiba', 'COMPRIMIDO');
    ok(bajaLaDosis(absorcol), 'ABSORCOL: el principio activo dentro de `dosis` ya no impide bajar');

    // Y el sentido contrario: donde el canonicalizador reescribe lo que el nombre escribe igual,
    // manda el campo crudo. Si solo se mirara la canónica, estos ~58 dejarían de bajar.
    const alprazolam = med('ALPRAZOLAM SANDOZ 0,50 mg COMPRIMIDOS EFG', '0,50 mg', 'COMPRIMIDO');
    ok(bajaLaDosis(alprazolam), 'ALPRAZOLAM 0,50: la canónica dice "0,5 mg" pero el crudo casa');

    const botox = med('BOTOX 200 UNIDADES ALLERGAN, POLVO PARA SOLUCIÓN INYECTABLE',
        '200 UNIDADES ALLERGAN', 'POLVO PARA SOLUCIÓN INYECTABLE', 'INYECTABLE');
    ok(bajaLaDosis(botox), 'BOTOX: la canónica dice "200 U" pero el crudo casa con el nombre');

    // La guarda que no puede romperse: ninguna de las dos lecturas casa con DAXAS.
    const daxasBis = med('DAXAS 500 MICROGRAMOS COMPRIMIDOS RECUBIERTOS CON PELICULA', '500 mg',
        'COMPRIMIDO RECUBIERTO CON PELÍCULA');
    ok(!bajaLaDosis(daxasBis), 'DAXAS sigue protegido con las dos lecturas, no solo con una');
}

console.log('\n— Autoverificación: ¿caza el detector la regresión conocida? —');
{
    // La regla ANTERIOR comparaba solo cifras. Se reconstruye aquí para comprobar que el
    // caso DAXAS realmente pasaba, y que por tanto este test lo cazaría si volviese.
    const soloCifras = (m, dosisNombre) => {
        const cifras = (s) => (String(s || '').match(/\d+/g) || []);
        const campo = cifras(m.dosis);
        return campo.length > 0 && campo.every(c => cifras(dosisNombre).includes(c));
    };
    const daxas = med('DAXAS 500 MICROGRAMOS COMPRIMIDOS RECUBIERTOS CON PELICULA', '500 mg', 'COMPRIMIDO RECUBIERTO CON PELÍCULA');
    const s = app._splitOfficialName(daxas);
    ok(soloCifras(daxas, s.dosisNombre) === true,
        'la regla antigua (solo cifras) SÍ bajaba DAXAS → el test lo cazaría');
}

console.log('\n— La cola es literal, no la forma declarada —');
{
    const parche = med('DUROGESIC MATRIX 25 microgramos/h PARCHE TRANSDERMICO 96 HORAS', '25 µg/h', 'PARCHE TRANSDÉRMICO', 'PARCHE TRANSDERMICO');
    const s = parche && app._splitOfficialName(parche);
    ok(s.cortado && /96 HORAS/i.test(s.forma), 'se conserva "96 HORAS" tras la forma',
        `forma devuelta: "${s.forma}"`);

    const pluma = med('AMGEVITA 40 MG SOLUCION INYECTABLE EN PLUMA PRECARGADA', '40 mg', 'SOLUCIÓN INYECTABLE', 'INYECTABLE');
    const p = app._splitOfficialName(pluma);
    ok(p.cortado && /PLUMA PRECARGADA/i.test(p.forma), 'se conserva "EN PLUMA PRECARGADA"',
        `forma devuelta: "${p.forma}"`);
    ok(p.formaDeclarada === 'SOLUCIÓN INYECTABLE', 'la forma declarada sigue disponible para el tooltip');

    const efg = med('ACECLOFENACO STADA 100 MG COMPRIMIDOS RECUBIERTOS CON PELICULA EFG', '100 mg', 'COMPRIMIDO RECUBIERTO CON PELÍCULA');
    ok(!/EFG/i.test(app._splitOfficialName(efg).forma), 'el EFG se descuenta de la cola (ya viaja como insignia)');
}

console.log('\n— Fallo en abierto: cuando no se puede demostrar, no se toca —');
{
    const ambroxol = med('AMBROXOL NORMON 3 mg/ml SOLUCION ORAL EFG', '15 mg/5 ml', 'JARABE', 'SOLUCIÓN/SUSPENSIÓN ORAL');
    const s = app._splitOfficialName(ambroxol);
    ok(!s.cortado && s.cabeza === ambroxol.nombre,
        'si la forma declarada no aparece en el nombre, el nombre se muestra íntegro');

    const loitin = med('LOITIN CAPSULAS DURAS 100 mg', '100 mg', 'CÁPSULA DURA', 'CAPSULA');
    ok(!app._splitOfficialName(loitin).cortado,
        'si la cabeza se quedaría sin cifras que el nombre sí tenía, no se corta');

    const sinForma = { nombre: 'ALGO 10 mg COMPRIMIDOS', dosis: '10 mg' };
    ok(!app._splitOfficialName(sinForma).cortado, 'sin formaFarmaceutica no se corta');
}

console.log('\n— La cabeza nunca reescribe el nombre —');
{
    const casos = [
        med('SYMBICORT FORTE TURBUHALER 320 microgramos/9 microgramos/INHALACION POLVO PARA INHALACION', '320 µg budesonida/9 µg de formoterol/inhalación', 'POLVO PARA INHALACIÓN', 'INHALACIÓN PULMONAR'),
        med('BETADINE 100 MG/ML SOLUCIÓN CUTÁNEA', '100 mg/ml', 'SOLUCIÓN CUTÁNEA', 'LIQUIDO USO TOPICO'),
        med('AMLODIPINO/VALSARTAN/HIDROCLOROTIAZIDA STADA 10 MG/160 MG/12,5 MG COMPRIMIDOS RECUBIERTOS CON PELICULA EFG', '10 mg/160 mg/12,5 mg', 'COMPRIMIDO RECUBIERTO CON PELÍCULA'),
    ];
    const norm = (x) => x.replace(/\s+/g, ' ').trim().toUpperCase();
    let todas = true;
    for (const m of casos) {
        const s = app._splitOfficialName(m);
        if (!s.cortado) continue;
        if (!norm(m.nombre).startsWith(norm(s.cabeza))) todas = false;
        if (s.dosisNombre && norm(`${s.marca} ${s.dosisNombre}`) !== norm(s.cabeza)) todas = false;
    }
    ok(todas, 'la cabeza es prefijo literal del nombre y marca + dosis la reconstruyen');
}

console.log('\n— Familia galénica: vocabulario cerrado, desconocido explícito —');
{
    const fam = (ffs) => app._galenicFamily({ formaFarmaceuticaSimplificada: { nombre: ffs } });
    ok(fam('LIQUIDO USO TOPICO').icon === 'hand-holding-droplet', 'solución cutánea no es una jeringuilla');
    ok(fam('LIQUIDO RECTAL').icon === 'capsules', 'un enema no es una jeringuilla');
    ok(fam('LÍQUIDO OTICO').icon === 'ear-listen', 'las gotas óticas tienen icono propio');
    ok(fam('PULVERIZACION BUCAL').icon === 'tooth', 'un colutorio no es una jeringuilla');
    ok(fam('INHALACIÓN PULMONAR').icon === 'lungs', 'inhalado');
    ok(fam('INYECTABLE').icon === 'syringe', 'inyectable sí');
    ok(fam('UNA FORMA QUE NO EXISTE').id === 'otros', 'un valor nuevo cae en `otros`, no hereda icono');
    ok(fam(undefined).id === 'otros', 'sin forma simplificada, `otros`');
}

console.log('\n— Iconos de vía: el desconocido se abstiene —');
{
    ok(app.getRouteIcon('VÍA INHALATORIA') === '💨', 'VÍA INHALATORIA (329 productos) no es una pastilla');
    ok(app.getRouteIcon('VÍA ÓTICA') !== app.getRouteIcon('VÍA ORAL'), 'ótica y oral se distinguen');
    ok(app.getRouteIcon('VÍA SUBCUTÁNEA') === '💉', 'subcutánea es parenteral');
    ok(app.getRouteIcon('USO CUTÁNEO') === '🧴', 'cutánea no cae en parenteral por "subcutánea"');
    ok(app.getRouteIcon('OTRA VÍA') === '❔', 'lo desconocido no afirma una vía');
}

console.log('\n— Artículos intercalados en la forma —');
{
    // El nombre dice "EN UNA JERINGA" y la forma declarada "EN JERINGA". Exigir contigüidad
    // dejaba sin cortar los 11 BINOCRIT y los NOVORAPID: un grupo entero de resultados.
    const binocrit = med('BINOCRIT, 10.000 UI/1 ml, SOLUCION INYECTABLE EN UNA JERINGA PRECARGADA',
        '10000 UI', 'SOLUCIÓN INYECTABLE EN JERINGA PRECARGADA', 'INYECTABLE');
    const s = app._splitOfficialName(binocrit);
    ok(s.cortado, 'BINOCRIT: un artículo intercalado no impide el corte', `cabeza: "${s.cabeza}"`);
    ok(s.cabeza === 'BINOCRIT, 10.000 UI/1 ml', 'la cabeza queda limpia de la coma final');
    ok(/UNA JERINGA/i.test(s.forma), 'la cola conserva el literal con el artículo');

    // Pero una palabra CON contenido sí corta el intento.
    const falso = med('ALGO 10 mg SOLUCION INYECTABLE ESTERIL JERINGA PRECARGADA',
        '10 mg', 'SOLUCIÓN INYECTABLE EN JERINGA PRECARGADA', 'INYECTABLE');
    ok(!app._splitOfficialName(falso).cortado,
        'una palabra con contenido intercalada NO se salta');
}

console.log('\n— Filtro por familia galénica —');
{
    const src = fuenteApp(ROOT);
    ok(MedCheckAppDims().includes('galenic'), 'la familia galénica es una dimensión del contrato');

    const app2 = Object.create(sandbox.window.__MedCheckAppClass.prototype);
    app2.filterState = app2._emptyFilterState();
    app2.groupingState = { routeFilters: new Set(), activeIngredientFilters: new Set() };
    ok(app2._filterSnapshot().galenics instanceof Set, 'el snapshot expone `galenics`');
    ok(app2._activeFilterCount(app2._filterSnapshot()) === 0, 'sin filtros, el contador es 0');

    app2.filterState.galenics = new Set(['inhalado']);
    const snap = app2._filterSnapshot();
    ok(app2._activeFilterCount(snap) === 1, '«Limpiar N» cuenta también la familia galénica');

    const pred = app2._filterPredicate('galenic', snap);
    const inhalador = { formaFarmaceuticaSimplificada: { nombre: 'INHALACIÓN PULMONAR' } };
    const comprimido = { formaFarmaceuticaSimplificada: { nombre: 'COMPRIMIDO' } };
    ok(pred(inhalador) === true && pred(comprimido) === false, 'el predicado filtra por familia');

    ok(app2._facetURLParams(snap).galenic === 'inhalado', 'se serializa en la URL');
    app2._restoreFiltersFromURL({ galenic: 'inhalado|nasal' });
    ok(app2.filterState.galenics.size === 2, 'se restaura desde la URL');
    app2._clearAllResultFilters();
    ok(app2.filterState.galenics.size === 0, '«Limpiar» la vacía');

    ok(/data-galenic="\$\{familia\.id\}"/.test(src), 'el icono de la tarjeta lleva la familia');
    ok(src.includes('_wireGalenicIcons'), 'los iconos están cableados');
    // Desde el 21/11 se retira desde su etiqueta de «filtros puestos», no desde una banda propia.
    ok(/case 'galenic': quitarDe\(fs\.galenics, valor\)/.test(src) && !src.includes('renderGalenicFilterChips'),
        'se retira desde su etiqueta de filtros puestos, sin banda «Forma:» duplicada');
}

console.log('\n— Accesos de la tarjeta —');
{
    const src = fuenteApp(ROOT);
    // Con ficha seccionada: es el caso en que los seis accesos deben estar operativos.
    const conFicha = { nregistro: '12345', docs: [{ tipo: 1, secc: true }] };
    const html = app._renderCardActions('12345', conFicha);
    ok((html.match(/<button/g) || []).length === 6, 'siguen siendo seis accesos');
    for (const tab of ['docs', 'indications', 'posology', 'interactions', 'evidence', 'safety']) {
        ok(html.includes(`'${tab}')`), `acceso a la pestaña ${tab}`);
    }
    ok((html.match(/aria-label=/g) || []).length === 6, 'los seis llevan aria-label');
    // Mejora 7 (02/12/2026): palabras, no siglas. La sigla solo se explicaba al pasar el ratón.
    for (const palabra of ['Ficha', 'Indicaciones', 'Posología', 'Interacciones', 'Evidencia', 'Seguridad']) {
        ok(html.includes('>' + palabra + '<'), 'lleva la palabra visible ' + palabra);
    }
    for (const sig of ['FT', 'IND', 'POS', 'INT', 'EVI', 'SEG']) {
        ok(!html.includes('>' + sig + '<'), 'ya no enseña la sigla ' + sig);
    }
    ok(new Set(MedCheckAppActions().map(a => a[2])).size === 6, 'los seis rótulos son distintos entre sí');
    ok(MedCheckAppActions().every(a => a[3].toLowerCase().includes(a[2].toLowerCase())),
        'el nombre accesible de cada acceso contiene su rótulo visible (WCAG 2.5.3)');
    ok((html.match(/title=/g) || []).length === 6, 'los seis llevan tooltip');
    ok(html.includes('card-act--primary'), 'Seguridad queda destacada');
    ok(!/btn-sm/.test(html), 'ya no usan el botón grande con texto');
    ok(src.includes('.card-act, .btn'), 'el clic en un acceso no abre además la ficha general');
}

console.log('\n— Accesos que dependen de la ficha técnica —');
{
    // OMNIC OCAS tiene ocho registros del mismo producto entre importaciones paralelas y el
    // nacional. Solo el nacional publica ficha técnica SECCIONADA; en el resto, pulsar
    // Posología abría un modal vacío y había que ir probando hasta dar con el que responde.
    const conFicha = {
        nregistro: '66678', nombre: 'OMNIC OCAS 0,4 mg COMPRIMIDOS DE LIBERACION PROLONGADA',
        docs: [{ tipo: 1, secc: true }, { tipo: 2, secc: true }],
    };
    const importacionParalela = {
        nregistro: '11429IP2', nombre: 'OMNIC OCAS 0,4 MG COMPRIMIDOS DE LIBERACION PROLONGADA',
        docs: [{ tipo: 2, secc: false }],
    };
    const fichaSinSecciones = { nregistro: 'X', nombre: 'X', docs: [{ tipo: 1, secc: false }] };
    const antiguoSinDocs = { nregistro: '54341', nombre: 'GOBEMICINA 1g INYECTABLE', docs: [] };

    ok(app._hasFichaTecnicaSeccionada(conFicha), 'el registro nacional tiene ficha seccionada');
    ok(!app._hasFichaTecnicaSeccionada(importacionParalela), 'la importación paralela, no');
    ok(!app._hasFichaTecnicaSeccionada(fichaSinSecciones),
        'una ficha SIN secciones tampoco vale: el modal pide secciones, no el PDF');
    ok(!app._hasFichaTecnicaSeccionada(antiguoSinDocs), 'un medicamento antiguo sin documentos, tampoco');
    ok(!app._hasFichaTecnicaSeccionada({}), 'sin `docs` no revienta');

    const inertes = (m) => (app._renderCardActions(m.nregistro, m).match(/card-act--inerte/g) || []).length;
    ok(inertes(conFicha) === 0, 'con ficha, los seis accesos quedan activos');
    ok(inertes(importacionParalela) === 4, 'sin ficha se apagan exactamente cuatro: IND, POS, INT y SEG');

    const html = app._renderCardActions(importacionParalela.nregistro, importacionParalela);
    ok(!/card-act--inerte[^>]*>\s*<i class="fas fa-file-medical"/.test(html) && html.includes('fa-file-medical'),
        'Documentos sigue activo: ofrece el prospecto aunque no haya ficha');
    ok((html.match(/disabled/g) || []).length === 4, 'los apagados van `disabled`, no solo atenuados');
    ok(!/onclick[^"]*'posology'/.test(html), 'un acceso apagado no conserva su onclick');
    ok(/no disponible/.test(html), 'el tooltip explica por qué está apagado');

    // La cuenta debe hacerse con el dato que YA viene en la lista, sin pedir el detalle.
    const src = fuenteApp(ROOT);
    ok(/_hasFichaTecnicaSeccionada\(med\)/.test(src), 'la tarjeta lo decide con el `med` de la lista');
    ok(src.includes('badge-sin-ft'), 'la tarjeta avisa antes de pulsar');
}

console.log('\n— Orden: el registro con ficha va delante de sus hermanos —');
{
    // Un mismo medicamento puede tener varios registros —el nacional y sus importaciones
    // paralelas— y solo algunos publican ficha con secciones. En vez de agruparlos, que
    // introduce un "medicamento" agregado que la fuente no define y rompe la
    // correspondencia tarjeta↔nregistro sobre la que se apoyan el índice de envases, el de
    // PGx y el de suministro, se ORDENA: el registro útil arriba. No se oculta nada.
    const app2 = Object.create(sandbox.window.__MedCheckAppClass.prototype);
    app2.groupingState = { sortBy: 'nameAsc' };
    const r = (nregistro, nombre, conFicha) => ({
        nregistro, nombre, docs: conFicha ? [{ tipo: 1, secc: true }] : [],
    });

    const lista = [
        r('11429IP', 'OMNIC OCAS 0,4 mg COMPRIMIDOS DE LIBERACION PROLONGADA', false),
        r('66678', 'OMNIC OCAS 0,4 mg COMPRIMIDOS DE LIBERACION PROLONGADA', true),
        r('11429IP2', 'OMNIC OCAS 0,4 MG COMPRIMIDOS DE LIBERACION PROLONGADA', false),
    ];
    app2._applySortState(lista);
    ok(lista[0].nregistro === '66678', 'el registro con ficha encabeza el bloque');
    ok(lista.length === 3, 'y los otros dos siguen ahí: ordenar no oculta');

    // La diferencia de caja no debe partir el bloque: "0,4 mg" y "0,4 MG" son el mismo
    // medicamento escrito por dos titulares.
    ok(lista.every(m => /OMNIC OCAS/.test(m.nombre)), 'el bloque queda contiguo pese a mayúsculas distintas');

    // Ni la puntuación: AVAMYS difiere solo en una coma; MICRALAX, en un espacio.
    const avamys = [
        r('07434003IP4', 'AVAMYS 27,5 MICROGRAMOS/PULVERIZACION SUSPENSION PARA PULVERIZACION NASAL', false),
        r('07434003', 'AVAMYS 27,5 MICROGRAMOS/PULVERIZACION, SUSPENSION PARA PULVERIZACION NASAL', true),
    ];
    app2._applySortState(avamys);
    ok(avamys[0].nregistro === '07434003', 'una coma de más tampoco parte el bloque');

    // El orden tiene que seguir siendo reproducible: una URL compartida debe dar lo mismo.
    const base = [r('C', 'X 10 mg COMPRIMIDOS', false), r('A', 'X 10 mg COMPRIMIDOS', true), r('B', 'Y 5 mg COMPRIMIDOS', false)];
    const uno = base.slice(); app2._applySortState(uno);
    const otro = base.slice().reverse(); app2._applySortState(otro);
    ok(uno.every((m, i) => m.nregistro === otro[i].nregistro), 'el orden es determinista, venga como venga la entrada');

    // Revisión de claridad, mejora 2 (18/11/2026): con ficha delante SIEMPRE, no solo a
    // igualdad de nombre. En «metformina», EUCREAS…IP (sin ficha) iba antes que JANUMET por
    // orden alfabético y 6 de las 12 primeras tarjetas tenían los accesos apagados.
    const mezcla = () => [
        { ...r('07425009IP3', 'EUCREAS 50 MG/1000 MG COMPRIMIDOS', false), dosis: '50 mg/1000 mg' },
        { ...r('08455010', 'JANUMET 50 MG/1000 MG COMPRIMIDOS', true), dosis: '50/1000 mg' },
        { ...r('07425009', 'EUCREAS 50 mg/1000 mg COMPRIMIDOS', true), dosis: '50/1000 mg' },
        { ...r('12780006IP1', 'JENTADUETO 2,5 MG/850 MG COMPRIMIDOS', false), dosis: '2,5 MG /850 MG' },
    ];
    const conFichaDelante = (l) => l.findIndex(m => !m.docs.length) === l.filter(m => m.docs.length).length;
    for (const sortBy of ['nameAsc', 'nameDesc', 'doseAsc', 'doseDesc']) {
        app2.groupingState = { sortBy };
        const l = app2._applySortState(mezcla());
        ok(conFichaDelante(l) && l.length === 4, `${sortBy}: primero los registros con ficha, y no se pierde ninguno`);
    }
    app2.groupingState = { sortBy: 'nameAsc' };
    ok(app2._applySortState(mezcla()).map(m => m.nregistro).join(' ') === '07425009 08455010 07425009IP3 12780006IP1',
        'cada bloque conserva el orden elegido: EUCREAS, JANUMET; después EUCREAS IP, JENTADUETO IP');

    // Y no se ha reintroducido el plegado, que se retiró por crear un agregado inexistente.
    const src = fuenteApp(ROOT);
    ok(!src.includes('_clusterDuplicates'), 'no vuelve el plegado de duplicados');
    ok(!src.includes('dedupe-toggle'), 'ni su casilla');
}

console.log('\n— Registros duplicados sin ficha: fuera por defecto —');
{
    const app2 = Object.create(sandbox.window.__MedCheckAppClass.prototype);
    app2.filterState = app2._emptyFilterState();
    app2.groupingState = { routeFilters: new Set(), activeIngredientFilters: new Set() };

    const reg = (nregistro, nombre, conFicha, ff = 'COMPRIMIDO RECUBIERTO CON PELÍCULA', dosis = '12,5 mg') => ({
        nregistro, nombre, dosis,
        formaFarmaceutica: { nombre: ff },
        formaFarmaceuticaSimplificada: { nombre: 'COMPRIMIDO' },
        docs: conFicha ? [{ tipo: 1, secc: true }] : [],
    });

    // ALMOGRAN: un registro nacional con ficha y varias autorizaciones sin ella. Algunas
    // llevan sufijo IP y otras conservan el número del país de origen: por eso la regla no
    // mira el identificador, mira si hay un hermano que sí publique la ficha.
    const nacional = reg('62877', 'ALMOGRAN 12,5 mg COMPRIMIDOS RECUBIERTOS CON PELICULA', true);
    const conSufijo = reg('355614-6IP1', 'ALMOGRAN 12,5mg comprimidos recubiertos con pelicula', false);
    const sinSufijo = reg('3400935860705', 'ALMOGRAN 12,5 MG COMPRIMIDOS RECUBIERTOS CON PELICULA', false);
    const universo = [nacional, conSufijo, sinSufijo];
    const idx = app2._buildDuplicateIndex(universo);

    ok(!app2._isRedundantRecord(nacional, idx), 'el registro con ficha nunca se oculta');
    ok(app2._isRedundantRecord(conSufijo, idx), 'se oculta el duplicado con sufijo IP');
    ok(app2._isRedundantRecord(sinSufijo, idx),
        'y también el que conserva el número del país de origen, que el sufijo no cazaba');

    // GARANTÍA 1: nunca se oculta el único registro de un medicamento. Hay 39 marcas que
    // solo se comercializan como importación paralela (ALMOGRAN aparte).
    const soloParalela = [
        reg('BE117591IP', 'MICRODIOL comprimidos', false),
        reg('BE117591IP2', 'MICRODIOL comprimidos', false),
    ];
    const idx2 = app2._buildDuplicateIndex(soloParalela);
    ok(soloParalela.every(m => !app2._isRedundantRecord(m, idx2)),
        'sin ningún hermano con ficha, no se oculta ninguno');

    // GARANTÍA 2: no se confunde una filial con una importación paralela. La regla anterior
    // por `labtitular ≠ labcomercializador` barría 352 productos legítimos.
    const krka = reg('81664', 'IVABRADINA KRKA 5 MG COMPRIMIDOS RECUBIERTOS CON PELICULA', false, 'COMPRIMIDO RECUBIERTO CON PELÍCULA', '5 mg');
    krka.labtitular = 'Krka D.D. Novo Mesto';
    krka.labcomercializador = 'Krka Farmaceutica S.L.';
    ok(!app2._isRedundantRecord(krka, app2._buildDuplicateIndex([krka])),
        'un producto sin hermano con ficha se conserva aunque cambie el laboratorio');

    // Dispositivos distintos NO son hermanos: AMGEVITA en jeringa y en pluma.
    const jeringa = reg('1161164012', 'AMGEVITA 40 MG SOLUCION INYECTABLE EN JERINGA PRECARGADA', true, 'SOLUCIÓN INYECTABLE EN JERINGA PRECARGADA', '40 mg');
    const pluma = reg('1161164015', 'AMGEVITA 40 MG SOLUCION INYECTABLE EN PLUMA PRECARGADA', false, 'SOLUCIÓN INYECTABLE EN PLUMA PRECARGADA', '40 mg');
    ok(app2._duplicateProfile(jeringa) !== app2._duplicateProfile(pluma),
        'jeringa y pluma tienen perfiles distintos: no se ocultan entre sí');
    ok(!app2._isRedundantRecord(pluma, app2._buildDuplicateIndex([jeringa, pluma])),
        'y por tanto la pluma sobrevive aunque la jeringa tenga ficha');

    // La misma dosis escrita de dos formas (revisión de claridad, 18/11/2026): EUCREAS
    // nacional trae `50/1000 mg` y sus importaciones paralelas `50 mg/1000 mg`. Con la dosis
    // cruda no eran hermanos y 20 de los 40 registros sin ficha de «metformina» seguían a la
    // vista. La clave canónica los empareja; medido sobre los 16.127 comercializados del
    // 18/11, oculta 139 registros más y no deja de ocultar ninguno de los 966 de antes.
    const ff = 'COMPRIMIDO RECUBIERTO CON PELÍCULA';
    const eucreas = reg('07425009', 'EUCREAS 50 mg/1000 mg COMPRIMIDOS RECUBIERTOS CON PELICULA', true, ff, '50/1000 mg');
    const eucreasIP = reg('07425009IP3', 'EUCREAS 50 MG/1000 MG COMPRIMIDOS RECUBIERTOS CON PELICULA', false, ff, '50 mg/1000 mg');
    const eucreas850IP = reg('07425003IP1', 'EUCREAS 50 MG/850 MG COMPRIMIDOS RECUBIERTOS CON PELICULA', false, ff, '50 mg/ 850 mg');
    const idxE = app2._buildDuplicateIndex([eucreas, eucreasIP, eucreas850IP]);
    ok(app2._isRedundantRecord(eucreasIP, idxE), '«50/1000 mg» y «50 mg/1000 mg» son la misma dosis: se oculta la paralela');
    ok(!app2._isRedundantRecord(eucreas850IP, idxE), 'pero la de 850 mg no tiene hermano con ficha en la lista: se queda');
    ok(app2._duplicateProfile(eucreasIP) === app2._duplicateProfiles(eucreasIP)[0],
        'la primera clave es la de siempre: lo que antes se emparejaba se sigue emparejando');

    // Comportamiento del filtro: fuera por defecto, la casilla los devuelve.
    const visible = app2._applyResultFilters(universo, app2._filterSnapshot());
    ok(visible.length === 1 && visible[0] === nacional, 'por defecto solo queda el registro con ficha');
    app2.filterState.paralelas = true;
    ok(app2._applyResultFilters(universo, app2._filterSnapshot()).length === 3,
        'marcando la casilla vuelven los tres');

    ok(app2._activeFilterCount(app2._filterSnapshot()) === 1, 'marcada cuenta como filtro activo');
    ok(app2._facetURLParams().paralelas === '1', 'se serializa en la URL');
    app2._restoreFiltersFromURL({ paralelas: '1' });
    ok(app2.filterState.paralelas === true, 'se restaura desde la URL');
    app2._clearAllResultFilters();
    ok(app2.filterState.paralelas === false, '«Limpiar» la devuelve a su estado por defecto');
    app2.filterState.paralelas = true;
    app2._resetResultFilters();
    ok(app2.filterState.paralelas === true, 'una búsqueda nueva respeta la elección del usuario');

    const src = fuenteApp(ROOT);
    ok(!src.includes('_isParallelImport'),
        'no queda la detección por sufijo IP, que solo cubría 718 de 931');
    ok(src.includes('Incluir duplicados'), 'la etiqueta dice lo que hace la casilla');
    // El texto visible no puede afirmar lo que la regla no comprueba. No se ha verificado
    // en la documentación de la API que estos registros sean importaciones paralelas, y
    // decirlo en la interfaz sería atribuir una condición regulatoria a productos de
    // terceros sin respaldo documental.
    ok(!/casi siempre importaciones paralelas/.test(src),
        'el tooltip no atribuye una condición regulatoria sin verificar');
    ok(!/no añaden información clínica/.test(src),
        'ni emite un juicio sobre el producto de un laboratorio');
    ok(!/como en la web de CIMA|igual que hace la web de CIMA/.test(src),
        'no se afirma que CIMA los excluya por defecto: no lo hace');
}

console.log('\n— Filtro de forma del modal de alternativas —');
{
    const src = fuenteApp(ROOT);
    ok(!src.includes('cardForm.includes(selectedForm)'),
        'el filtro no usa `includes` sobre un vocabulario cerrado');
    ok(src.includes('cardForm === selectedForm'), 'el filtro compara por igualdad');
    ok(/data-forma="\$\{this\._escapeHtml\(formaSimp\)\}"/.test(src),
        'la tarjeta de alternativa emite `data-forma` (sin él, el filtro vaciaba la lista)');
    ok(src.includes('data-generico="${med.generico === true}"'),
        'la tarjeta de alternativa emite `data-generico`');
    ok((src.match(/^\s{4}renderAlternativeCard\(/gm) || []).length === 1,
        'solo queda UN renderAlternativeCard (el duplicado se pisaba en silencio)');
    ok(!/^\s{4}renderMedCard\(/m.test(src), 'renderMedCard sigue retirado');
    ok(/RETIRADAS 2026-08-03/.test(src) && /precioMenor/.test(src),
        'la nota de trazabilidad de las insignias retiradas sobrevive');
}


console.log('\n— La señalética de los checks de contexto —');
{
    const api = readFileSync(join(ROOT, 'assets/js/cima-api.js'), 'utf8');
    const emitida = api.replace(/^\s*\/\/.*$/gm, ' ');

    // EL TRIÁNGULO, RETIRADO EL 19/09/2026. `_analyzeSection` declara en su propio comentario que
    // NO emite juicio de gravedad: dice que el tema se menciona y remite a la sección oficial. Un
    // icono de peligro sobre ese mensaje es señal nuestra con aspecto de dato de la fuente, y como
    // el check se muestra SIEMPRE que el contexto está activo, salía en todos los medicamentos.
    // Una advertencia que aparece siempre no advierte: enseña a ignorar el triángulo. Es la misma
    // corrección que la sesión 68 hizo con el ámbar de excipientes.
    ok(!/label: `⚠️/.test(emitida),
        'ningún check de contexto se etiqueta con un triángulo de advertencia');
    ok(/label: mapping\.label,/.test(emitida),
        'el label es el del contexto, sin adorno');

    // Y lo que NO puede cambiar: el estado nunca es «safe» con un contexto activo.
    ok(/analysis\.status === 'safe' \? 'review' : analysis\.status/.test(emitida),
        'con contexto activo nunca se dice «sin hallazgo»: «Siempre Revisar, Nunca Asumir»');

    // La puerta a la fuente íntegra, al lado del visor interno.
    const app2 = fuenteApp(ROOT);
    ok((app2.match(/_ftUrlSeccion\(med, check\.section, check\.match\)/g) || []).length === 1,
        'los checks ofrecen además la sección en CIMA, y le pasan la frase que casó');
    // Un solo sitio desde el 15/11/2026: `_renderSafetyCheckItem`, para las secciones clave y
    // para los atajos. El Safety Checker suelto se retiró con el contexto global.
    ok((app2.match(/\$\{leerAquiBtn\}\$\{verEnCimaBtn\}/g) || []).length === 1,
        'en el único sitio donde se pintan los checks (secciones clave y atajos)');
    ok(/id="4\.8"|encodeURIComponent\(seccion\)/.test(app2),
        'el ancla se compone con el identificador de la fuente');

    // Y la lectura dentro de MedCheck se queda: son dos cosas distintas. Desde el 20/11/2026
    // (mejora 10) se lee en la propia tarjeta, no en un visor que sustituía la ficha.
    ok(/leerSeccionSeguridad\(btn, nregistro, seccion\)[\s\S]{0,2000}this\.api\.getDocSeccion\(nregistro, seccion\)/.test(app2),
        'la lectura interna NO se retira');
}

console.log('\n— Seguridad: un camino por apartado (mejora 10, 20/11/2026) —');
{
    // Antes: «Ver Sección 4.4» (visor que sustituía la ficha, sin vuelta), «4.4 en CIMA» y un
    // «Ver información completa» que no era enlace. Ahora una acción principal y una secundaria,
    // las dos debajo del extracto, y el mismo rótulo de CIMA que el resto de la ficha.
    const med = { nregistro: '12345', nombre: 'X 20 mg', docs: [{ tipo: 1, secc: true, urlHtml: 'https://cima.aemps.es/cima/dochtml/ft/12345/FT_12345.html' }] };
    const core = { context: null, label: 'Advertencias y precauciones especiales', section: '4.4', status: 'info', message: '', excerpt: 'Hipotensión sintomática…', isCore: true };
    const h = app._renderSafetyCheckItem(med, core);
    ok(/<button type="button" class="btn btn-sm btn-secondary safety-leer-aqui" aria-expanded="false"/.test(h) && h.includes('>Leer la 4.4 aquí</button>'),
        'acción principal: «Leer la 4.4 aquí», un botón');
    ok(h.includes("app.leerSeccionSeguridad(this, '12345', '4.4')") && !h.includes('openSectionViewer'),
        'que lee en la propia tarjeta, no en el visor que sustituía la ficha');
    ok(/<a class="section-cima-link" href="https:\/\/cima[^"]+#4\.4"[^>]*>Ver sección en CIMA ↗<\/a>/.test(h),
        'secundaria: «Ver sección en CIMA ↗», el mismo rótulo que en las demás pestañas');
    ok((h.match(/<a |<button /g) || []).length === 2, 'dos acciones y solo dos');
    const iExtracto = h.indexOf('safety-evidence'), iAcc = h.indexOf('safety-check-acciones'), iCab = h.indexOf('safety-check-header');
    ok(iExtracto > iCab && iAcc > iExtracto, 'siempre en el mismo sitio: debajo del extracto, no en la cabecera');
    ok(!h.includes('Ver información completa') && !h.includes('safety-check-detail'), 'sin mensaje vacío ni «Ver información completa»');
    ok(!h.includes('Ver Sección') && !h.includes('4.4 en CIMA'), 'no queda ninguno de los dos rótulos antiguos');
    const api = readFileSync(join(ROOT, 'assets/js/cima-api.js'), 'utf8').replace(/^\s*\/\/.*$/gm, ' ');
    ok(!/'Ver información completa'/.test(api), 'la API ya no emite «Ver información completa»');
    // Con mensaje (contextos sin DOMParser), se sigue pintando.
    const ctx = app._renderSafetyCheckItem(med, { ...core, context: 'renal', status: 'review', message: 'Mencionado en la ficha — revisar la sección oficial' });
    ok(ctx.includes('safety-check-detail') && ctx.includes('Mencionado en la ficha'), 'un mensaje con texto se sigue mostrando');
    // Sin ficha seccionada no hay enlace a CIMA, pero sí lectura aquí.
    const sinFt = app._renderSafetyCheckItem({ nregistro: '9', nombre: 'Y', docs: [] }, core);
    ok(sinFt.includes('Leer la 4.4 aquí') && !sinFt.includes('section-cima-link'), 'sin ficha seccionada: solo «Leer aquí», nunca un enlace a ninguna parte');
    // Las menciones por pasaje (`sections`) tienen su propio enlace por apartado: no se duplican.
    const conPasajes = app._renderSafetyCheckItem(med, { ...core, sections: [] , status: 'review'});
    ok(!conPasajes.includes('safety-check-acciones'), 'con pasajes, sin fila de acciones duplicada');
}

console.log('\n— Sin contexto de paciente: atajos sin estado en la pestaña Seguridad (15/11/2026) —');
{
    // Hasta el 15/11/2026 un conmutador de la cabecera se quedaba puesto entre fichas, ponía
    // avisos en las tarjetas y se «limpiaba para un nuevo paciente». Era un estado de paciente
    // (dossier de cualificación, parte B1). Aquí se fija que no vuelve por ninguna puerta y que
    // los atajos que lo sustituyen leen lo mismo que leía.
    const appSrc = fuenteApp(ROOT);
    const html = readFileSync(join(ROOT, 'medcheck.html'), 'utf8');
    ok(!/patientContext/.test(appSrc), 'la app no guarda ningún contexto de paciente');
    ok(!/context-toggle|clear-context|nuevo paciente/.test(html),
        'la cabecera no tiene conmutadores de contexto ni «Limpiar para nuevo paciente»');
    // Mejora 11 (05/12/2026): el atajo seguro es instalación, no navegación; pasa al menú del «?».
    ok(!/id="open-bookmarklet-modal"/.test(html) && /id="open-bookmarklet-modal"/.test(appSrc),
        'el atajo seguro sigue a mano: en el menú del botón «?», no en la cabecera');

    // La tarjeta no pinta nada por contexto, ni siquiera con el dato `conduc` de CIMA.
    const tarjeta = Object.create(sandbox.window.__MedCheckAppClass.prototype);
    tarjeta._medRenderCache = new Map();
    tarjeta.filterState = { galenics: new Set() };
    tarjeta.favorites = [];
    const card = tarjeta.renderIndicationMedCard({
        nregistro: '12345', nombre: 'METFORMINA CINFA 850 MG COMPRIMIDOS', dosis: '850 mg', conduc: true,
        comerc: true, atcs: [], formaFarmaceutica: { nombre: 'COMPRIMIDO RECUBIERTO CON PELICULA' },
        formaFarmaceuticaSimplificada: { nombre: 'COMPRIMIDO' },
    }, '');
    ok(!/context-alert-inline|focusContext/.test(card), 'la tarjeta no lleva avisos ni accesos de contexto');

    // Las siete claves de los atajos son EXACTAMENTE las de `contextMapping` en cima-api.js. Si
    // una se renombra sin la otra, el atajo devuelve «no se pudo leer» en silencio.
    const apiSrc = readFileSync(join(ROOT, 'assets/js/cima-api.js'), 'utf8');
    const bloqueMapping = apiSrc.slice(apiSrc.indexOf('const contextMapping = {'));
    const clavesApi = ['pregnancy', 'lactation', 'elderly', 'hepatic', 'renal', 'driving', 'dysphagia']
        .filter(k => new RegExp(`^\\s{12}${k}: \\{`, 'm').test(bloqueMapping));
    const atajos = sandbox.window.__MedCheckAppClass._ATAJOS_SEGURIDAD || [];
    ok(clavesApi.length === 7 && atajos.length === 7
        && atajos.every(([clave]) => clavesApi.includes(clave)),
        'los siete atajos son las siete claves de `contextMapping`',
        `api: ${clavesApi.join(', ')} · atajos: ${atajos.map(a => a[0]).join(', ')}`);
    ok(atajos.find(a => a[0] === 'dysphagia')?.[3] === '3, 4.2 y 6.6'
        && atajos.filter(a => ['elderly', 'hepatic'].includes(a[0])).every(a => a[3] === '4.2 y 4.4')
        && atajos.find(a => a[0] === 'renal')?.[3] === '4.2, 4.3 y 4.4',
        'cada atajo nombra los apartados que lee (los de `seccionesDe`)');

    // Un apartado leído sin pasajes lo dice: la cabecera sola se leía como «no hay nada» (25/12/2026).
    {
        const pasajes = tarjeta._renderContextPassages({ nregistro: '1', docs: [] }, { context: 'renal', label: 'Insuficiencia renal', sections: [
            { section: '4.2', message: 'No se localizó una mención literal — revisar el apartado completo', groups: [], displayOrder: [] },
            { section: '4.3', message: 'Error al cargar — revisar la ficha completa', groups: [], displayOrder: [] },
            { section: '4.4', message: 'x', groups: [{ ordinal: 0, title: 'T', titleKind: 'sección CIMA', html: '<p>renal</p>' }], displayOrder: [0] },
        ] }, 'modal');
        ok((pasajes.match(/safety-passages-vacio/g) || []).length === 2 && /No se localizó una mención literal/.test(pasajes)
            && /Error al cargar/.test(pasajes) && /4\.3 · Contraindicaciones/.test(pasajes),
            'un apartado sin pasajes dice si no hubo mención o si no se pudo leer');
    }

    const fila = tarjeta._atajosSeguridadHtml();
    ok((fila.match(/class="safety-atajo"/g) || []).length === 7, 'la pestaña pinta los siete atajos');
    ok(atajos.every(([clave]) => fila.includes(`onclick="app.verAtajoSeguridad('${clave}')"`)),
        'cada atajo llama con su propia clave');
    ok(!/aria-pressed="true"/.test(fila), 'ninguno empieza pulsado: otra ficha empieza sin atajo abierto');
    ok(/\$\{avisoSA\}\$\{atajos\}/.test(appSrc), 'la fila va en la pestaña Seguridad, tras el aviso de seguimiento adicional');

    // Comportamiento: lo que hace el atajo al pulsarlo.
    const montar = (analyzeSafety) => {
        const cont = { dataset: {}, isConnected: true, innerHTML: '', querySelector: () => null };
        const botones = clavesApi.map(clave => ({ dataset: { context: clave }, pressed: null,
            setAttribute(_, v) { this.pressed = v; } }));
        const a = Object.create(sandbox.window.__MedCheckAppClass.prototype);
        a.currentMed = { nregistro: '82921', nombre: 'X' };
        a.modalBody = { querySelector: () => cont, querySelectorAll: () => botones };
        a.api = { analyzeSafety };
        a._ftUrlSeccion = () => null;
        a._destinoCima = () => '';
        return { a, cont, botones };
    };
    const checkEmb = { context: 'pregnancy', label: 'Embarazo', section: '4.6', status: 'review',
        message: 'Coincidencias textuales — revisar la fuente', excerpt: null };

    let llamada = null;
    const { a, cont, botones } = montar(async (...args) => { llamada = args; return { checks: [checkEmb] }; });
    await a.verAtajoSeguridad('pregnancy');
    ok(llamada?.[0] === '82921' && JSON.stringify(llamada[1]) === '{"pregnancy":true}',
        'pide solo el contexto pulsado', JSON.stringify(llamada));
    ok(llamada?.[2]?.soloContextos === true && llamada?.[2]?.peticion?.headers?.['X-MC-Context'] === 'embarazo',
        'sin las secciones clave, y con su X-MC-Context para la analítica', JSON.stringify(llamada?.[2]));
    ok(/safety-check-item review is-focused" data-context="pregnancy"/.test(cont.innerHTML),
        'pinta el check del contexto, marcado para el foco');
    ok(botones.find(b => b.dataset.context === 'pregnancy').pressed === 'true'
        && botones.filter(b => b.dataset.context !== 'pregnancy').every(b => b.pressed === 'false'),
        'uno pulsado cada vez');
    await a.verAtajoSeguridad('pregnancy');
    ok(cont.innerHTML === '' && !cont.dataset.context && botones.every(b => b.pressed === 'false'),
        'pulsarlo otra vez lo cierra');

    // Del atajo a «Buscar en esta ficha» (15/12/2026): la línea dice qué apartados leyó y ofrece
    // la palabra corta en toda la ficha, con la familia de `BF_FAMILIAS` (no un vocabulario aparte).
    const Clase = sandbox.window.__MedCheckAppClass;
    const buscarFicha = Clase._ATAJOS_BUSCAR_FICHA || {};
    const conBoton = montar(async () => ({ checks: [checkEmb] }));
    await conBoton.a.verAtajoSeguridad('pregnancy');
    ok(/^\s*<p class="safety-atajo-buscar">Aquí se leen solo el apartado 4\.6\.[\s\S]*onclick="app\.buscarDesdeAtajo\('pregnancy'\)"[\s\S]*Buscar «embarazo» en toda la ficha[\s\S]*safety-check-item/.test(conBoton.cont.innerHTML),
        'ENCIMA de los pasajes (debajo no se veía con pasajes largos): qué apartado se leyó y el botón con su palabra');
    ok(/los apartados 4\.2, 4\.3 y 4\.4\./.test(a._atajoBuscarFichaHtml('renal', '4.2, 4.3 y 4.4'))
        && /Buscar «renal» en toda la ficha/.test(a._atajoBuscarFichaHtml('renal', '4.2, 4.3 y 4.4')),
        'renal: «los apartados 4.2, 4.3 y 4.4» y la palabra «renal», no «insuficiencia renal» (deja fuera función renal, anúrica)');
    ok(a._atajoBuscarFichaHtml('dysphagia', '3, 4.2 y 6.6') === '' && !buscarFicha.dysphagia,
        'disfagia no lleva botón: no tiene una palabra natural');
    ok(atajos.filter(([c]) => c !== 'dysphagia').every(([c]) => buscarFicha[c]?.termino),
        'los demás atajos llevan palabra');
    ok(Object.values(buscarFicha).every(b => Clase.bfRaicesDe(b.termino)?.ampliada === true),
        'cada palabra activa su familia en `BF_FAMILIAS`',
        Object.values(buscarFicha).filter(b => !Clase.bfRaicesDe(b.termino)?.ampliada).map(b => b.termino).join(', '));
    ok(/que no aparezca no significa que la ficha no diga nada/.test(a._atajoBuscarFichaHtml('renal', '4.2, 4.3 y 4.4')),
        'el title dice que es una búsqueda de palabras, no un veredicto');
    {
        const abiertos = [];
        let buscado = 0, enfocado = 0;
        const input = { value: '', focus() { enfocado++; } };
        const b = Object.create(Clase.prototype);
        b._bf = { literal: true, abierto: false };
        b.modalBody = { querySelector: () => input };
        b.bfAbrir = (o) => abiertos.push(o);
        b._bfBuscar = () => { buscado++; };
        b.buscarDesdeAtajo('renal');
        ok(b._bf.literal === false && abiertos.length === 1 && abiertos[0].termino === 'renal',
            'el botón abre el buscador con «renal» y CON familia aunque se hubiera dejado «Solo lo escrito»');
        b._bf.abierto = true; b._bf.literal = true; input.value = 'renal';
        b.buscarDesdeAtajo('renal');
        ok(abiertos.length === 1 && buscado === 1 && enfocado === 1 && b._bf.literal === false,
            'con el buscador ya abierto en «renal», vuelve a buscar con familia en vez de no hacer nada');
        b.buscarDesdeAtajo('dysphagia');
        ok(abiertos.length === 1 && buscado === 1, 'un contexto sin palabra no abre nada');
    }
    
    // Un fallo de lectura no es «la ficha no dice nada».
    const fallo = montar(async () => { throw new Error('CIMA 500'); });
    await fallo.a.verAtajoSeguridad('renal');
    ok(/No se pudo leer/.test(fallo.cont.innerHTML) && /reintento: true/.test(fallo.cont.innerHTML),
        'si CIMA falla, dice que no se pudo leer y ofrece Reintentar');
    ok(!/buscarDesdeAtajo/.test(fallo.cont.innerHTML), 'sin lectura no hay línea de «Aquí se leen»: no se leyó nada');
    const vacio = montar(async () => ({ checks: [{ ...checkEmb, context: 'renal', status: 'unknown' }] }));
    await vacio.a.verAtajoSeguridad('renal');
    ok(/No se pudo leer/.test(vacio.cont.innerHTML) && !/safety-check-item/.test(vacio.cont.innerHTML),
        'y lo mismo si no hay apartado que leer');

    // Otra ficha mientras llegaba la respuesta: no se pinta en la nueva.
    let soltar;
    const lento = montar(() => new Promise(r => { soltar = () => r({ checks: [checkEmb] }); }));
    const pendiente = lento.a.verAtajoSeguridad('pregnancy');
    lento.a.currentMed = { nregistro: '99999', nombre: 'Y' };
    soltar();
    await pendiente;
    ok(!/safety-check-item/.test(lento.cont.innerHTML), 'una respuesta de otra ficha no se pinta');

    // Las etiquetas dicen qué se enseña, no cómo de grave es.
    const rotulos = ['danger', 'warning', 'review', 'safe', 'unknown', 'neutral', 'info']
        .map(s => a.getSafetyStatusMeta(s).label);
    ok(!rotulos.some(r => /Estado:|alerta|critica|revisar|hallazgo/i.test(r)),
        'ningún rótulo de Seguridad lleva palabras de juez ni «Estado: informacion»', rotulos.join(' · '));
}

console.log('\n— El enfoque del contexto en la pestaña de Seguridad —');
{
    const app3 = fuenteApp(ROOT);
    const css3 = readFileSync(join(ROOT, 'assets/css/cima-app.css'), 'utf8');

    ok(/async openMedDetails\(nregistro, initialTab, options = \{\}\)/.test(app3),
        '`openMedDetails` acepta opciones sin romper sus llamadas de dos argumentos');
    // Sin pestaña pedida y con el panel abierto se conserva la activa; pedida, manda la pedida.
    ok(/if \(!initialTab\) \{[\s\S]{0,400}this\._pestanaPreferida[\s\S]{0,120}\.modal-tab\.active'\)\?\.dataset\.tab\);[\s\S]{0,200}initialTab = activa \|\| 'info';/.test(app3),
        'cambiar de producto con el panel abierto conserva la pestaña ELEGIDA; sin panel, Información');
    ok(/if \(this\._pestanaPreferida === 'qt' && !this\._pestanaTocadaEnFicha\) qtBtn\.click\(\);/.test(app3),
        'QT, que aparece tarde, se recupera si era la pestaña elegida y no se ha tocado otra');
    ok(/if \(this\._nregEnPanel !== String\(nregistro\)\) return;/.test(app3),
        'con fichas pedidas seguidas (J/K) solo se pinta la última');
    ok(/\{ j: 1, ArrowRight: 1, k: -1, ArrowLeft: -1 \}\[e\.key\][\s\S]{0,400}closest\?\.\('input, textarea, select, \[contenteditable="true"\], \.modal-resize-handle'\)/.test(app3),
        '←/→ y J/K navegan entre tarjetas, pero no mientras se escribe ni en el asa del panel');
    ok(/const verMas = paso > 0 && i !== -1 && this\._verMasTrasTarjeta\(tarjetas\[i\]\);/.test(app3),
        'J en la última visible de un grupo despliega su «Ver más»');
    ok(/\.result-card\.result-card--en-panel,/.test(css3),
        'la marca de la tarjeta abierta gana a la regla base de `.result-card`, que va después');
    ok(/body:has\(#med-modal:not\(\.hidden\)\) :is\(#search-results, #indication-results, #profile-section-content\)/.test(css3),
        'con el panel abierto las listas le dejan su ancho (solo las listas, no la página), también Mi vademécum');
    // Mi vademécum es una lista más (02/10/2026): sus tarjetas son `.fav-card`, y sin esto el
    // panel abierto desde allí no tenía «Resultados n / N», ni marca, ni J/K.
    ok(/querySelectorAll\('\.result-card\[data-nregistro\], \.fav-card\[data-nregistro\]'\)/.test(app3),
        'J/K y la posición recorren también los favoritos de Mi vademécum');
    ok(/:is\(\.result-card, \.fav-card(, \.combo-ficha-row)?\)\[data-nregistro=/.test(app3) &&/\.fav-card\.result-card--en-panel,/.test(css3),
        'y el favorito abierto se marca, sin pisar el color de su grupo ATC');
    ok(/\$\{this\._posicionEnListaHtml\(med\.nregistro\)\}/.test(app3),
        'la cabecera de la ficha dice la posición en la lista, con ‹ › para pasar al vecino');
    // 03/10/2026: el «3 / 8» se quedaba con la lista vieja al buscar o facetar con el panel abierto.
    ok(/this\._marcarTarjetaEnPanel\(nregistro\);\s*this\._vigilarListaDelPanel\(true\);/.test(app3)
        && /this\._marcarTarjetaEnPanel\(null\);\s*this\._vigilarListaDelPanel\(false\);/.test(app3),
        'la posición se recalcula cuando cambia la lista de detrás, y se deja de vigilar al cerrar');
    ok(/registros\.every\(r => this\.modal\.contains\(r\.target\)\)/.test(app3),
        'los cambios dentro del propio panel no disparan el recálculo (sin bucle)');
    ok(/this\._pendingFocusContext = \(initialTab === 'safety' && options\.focusContext\)/.test(app3),
        'el enfoque solo se arma con la pestaña de Seguridad, que es donde viven los checks');
    ok(/data-context="\$\{check\.context\}"/.test(app3),
        'el modal emite `data-context` en cada check para poder localizarlo');
    ok(/if \(isSafetyActive\) this\._focusSafetyContext\(\);/.test(app3),
        'y se enfoca DESPUÉS de pintar `modalBody`, cuando el nodo ya existe');

    // NO SE COLAPSA NADA. Esconder apartados por defecto en una pantalla clínica es una
    // decisión con consecuencias, no una mejora de navegación: el check pedido se resalta y
    // se trae al viewport, el resto sigue visible y en el mismo orden.
    ok(/\.safety-check-item\.is-focused \{[\s\S]*?outline: 2px solid var\(--primary\)/.test(css3),
        'el check enfocado se señala con un anillo, sin pisar el color de su estado');

    // Comportamiento real, no solo forma: sin nodo que enfocar no se rompe nada y la
    // intención no queda pegada para el siguiente modal.
    const focus = Object.create(sandbox.window.__MedCheckAppClass.prototype);
    focus._pendingFocusContext = 'renal';
    focus.modalBody = { querySelector: () => null };
    let reventó = false;
    try { focus._focusSafetyContext(); } catch (_) { reventó = true; }
    ok(!reventó, 'sin check para ese contexto (registro sin ficha seccionada) no lanza');
    ok(focus._pendingFocusContext === null,
        'y la intención se consume: no se hereda en la siguiente ficha que se abra');

    // Desde el 15/11/2026 abrir con `focusContext` es pulsar su atajo: el check no existe hasta
    // que el atajo lo pide, y es el atajo quien lo trae al viewport.
    let pulsado = null;
    const focus2 = Object.create(sandbox.window.__MedCheckAppClass.prototype);
    focus2._pendingFocusContext = 'lactation';
    focus2.verAtajoSeguridad = (ctx) => { pulsado = ctx; };
    focus2._focusSafetyContext();
    ok(pulsado === 'lactation', 'con `focusContext`, la ficha abre ese atajo');

    let enfocado = false, traido = false;
    focus2._enfocarCheckSeguridad({ scrollIntoView: () => { traido = true; }, focus: () => { enfocado = true; } });
    ok(traido && enfocado, 'y el check del atajo se trae al viewport y recibe el foco');

    // El atajo lleva arriba SU FILA, no el check: hasta el 15/11/2026 la fila se iba por encima
    // y para pulsar otro había que volver a subir.
    let llevado = null, foco = null;
    focus2._enfocarCheckSeguridad(
        { scrollIntoView: () => { llevado = 'check'; }, focus: () => { foco = 'check'; } },
        { scrollIntoView: () => { llevado = 'fila'; } });
    ok(llevado === 'fila' && foco === 'check', 'con ancla, se lleva la fila de atajos y el foco va al check');
    ok(/else this\._enfocarCheckSeguridad\(item, this\.modalBody\.querySelector\('\.safety-atajos'\)\)/.test(app3),
        'y el atajo pasa su fila como ancla');
    // Pero solo si hace falta: con el principio del resultado a la vista no se mueve nada (si no,
    // la cabecera se condensaba sin motivo; Ernesto, 15/11/2026).
    ok(/< panel\.clientHeight \* 0\.6;\s*if \(visible\) item\.focus\(\{ preventScroll: true \}\);/.test(app3),
        'con el resultado a la vista, el atajo no desplaza el panel');
}

console.log('\n— Pestañas de la ficha pegadas arriba en escritorio (15/11/2026) —');
{
    const app4 = fuenteApp(ROOT);
    const css4 = readFileSync(join(ROOT, 'assets/css/cima-app.css'), 'utf8');
    // Pegadas fuera de móvil; en el bloque de pantalla estrecha, sueltas (allí está la barra fina).
    ok(/#med-modal \.modal-tabs \{\s*position: sticky;\s*top: 0;/.test(css4),
        'las pestañas de la ficha se pegan arriba del panel');
    const movil = css4.slice(css4.indexOf('@media (max-width: 768px), (pointer: coarse) and (max-width: 1100px) and (orientation: portrait) {'));
    ok(/#med-modal \.modal-tabs \{[^}]*position: static;/.test(movil), 'en móvil no se pegan');
    // El relleno superior no puede estar en el panel que desplaza: lo pegado quedaría a 32 px.
    ok(/#med-modal \.modal-content \{\s*padding-top: 0;/.test(css4) && /#med-modal #modal-body \{\s*padding-top: var\(--space-xl\);/.test(css4),
        'el relleno superior va en el contenido, no en el panel que desplaza');
    // Lo que se lleva a la vista y los rótulos fijos quedan DEBAJO de las pestañas.
    ok(/\.safety-passages-section-head \{ position: sticky; top: calc\(var\(--ficha-pestanas-alto, 0px\) - 1px\);/.test(css4),
        'los rótulos de sección fijos se pegan bajo las pestañas');
    ok(/\.safety-passage \{[^}]*scroll-margin-top: calc\(var\(--ficha-pestanas-alto, 0px\) \+ 3rem\)/.test(css4)
        && /\.safety-atajos \{[^}]*scroll-margin-top: calc\(var\(--ficha-pestanas-alto, 0px\)/.test(css4),
        'el salto a un pasaje y el atajo cuentan con lo que tapan las pestañas');
    // La línea del nombre mide lo que se quita de margen: el texto no salta al aparecer.
    ok(/#med-modal \.modal-tabs\.is-stuck \{\s*margin-bottom: 0;/.test(css4)
        && /#med-modal \.modal-tabs\.is-stuck::before \{[^}]*content: attr\(data-nombre\);[^}]*height: 1\.25rem;/.test(css4),
        'con la cabecera fuera, el nombre encima de las pestañas, sin mover el texto');
    // Cambiar de pestaña con el texto bajado sube también en escritorio.
    ok(!/_pestanaALaVista\(tab, \{ inicial = false \} = \{\}\) \{\s*if \(!tab \|\| !this\._esMovil\(\)\) return;/.test(app4),
        'cambiar de pestaña con el texto bajado sube también en escritorio');

    // Comportamiento del tope: pegadas, el tope es el final de la cabecera.
    const p = Object.create(sandbox.window.__MedCheckAppClass.prototype);
    const panel = { scrollTop: 900 };
    const pestanas = { offsetTop: 870 };
    p._esMovil = () => false;
    p.modal = { querySelector: () => panel };
    p.modalBody = { querySelector: () => ({ offsetTop: 32, offsetHeight: 124 }) };
    const antes = sandbox.getComputedStyle;
    sandbox.getComputedStyle = () => ({ position: 'sticky', marginBottom: '24px' });
    p._pestanaALaVista({ closest: () => pestanas });
    sandbox.getComputedStyle = antes;
    // Final de la cabecera MÁS su margen: ahí las pestañas quedan pegadas de verdad. Sin el margen
    // (156) quedaban a medio camino, sin cabecera y sin pegar.
    ok(panel.scrollTop === 180, 'pegadas, la pestaña nueva se abre con las pestañas pegadas y el contenido debajo', `scrollTop ${panel.scrollTop}`);
    ok(/#med-modal \.modal-content \{\s*padding-top: 0;[\s\S]{0,400}overflow-anchor: none;/.test(css4),
        'sin anclaje de desplazamiento: lo que carga después no recoloca la pestaña');
    ok(/#med-modal \.tab-content\.active \{\s*min-height: 100dvh;/.test(css4),
        'la pestaña activa tiene alto mínimo para que esa posición siempre se alcance');
}

console.log('\n— «Abiertos en esta sesión» bajo la caja de Buscar —');
{
    // DOM mínimo: la caja, el input y lo que `_pintarRecientesBusqueda` consulta tras pintar.
    const caja = { hidden: true, innerHTML: '', querySelectorAll: () => [], querySelector: () => null };
    const input = { value: '' };
    const getById = sandbox.document.getElementById;
    sandbox.document.getElementById = id => ({ 'search-recientes': caja, 'search-input': input }[id] || null);
    const rec = Object.create(sandbox.window.__MedCheckAppClass.prototype);
    rec._escapeHtml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    const lista = Array.from({ length: 8 }, (_, i) => ({ nregistro: String(1000 + i), nombre: `PRODUCTO ${i}`, pactivos: '' }));
    rec.getRecentMeds = () => lista;

    rec._pintarRecientesBusqueda();
    ok(!caja.hidden && (caja.innerHTML.match(/class="search-reciente"/g) || []).length === 6,
        'con la caja vacía enseña los recientes, seis como mucho');
    ok(/search-recientes-olvidar/.test(caja.innerHTML), 'y siempre con «Olvidar» a la vista');

    input.value = 'omep';
    rec._pintarRecientesBusqueda();
    ok(caja.hidden && caja.innerHTML === '', 'con la caja escrita no sale: no suma densidad a una búsqueda en marcha');

    input.value = '';
    rec.getRecentMeds = () => [];
    rec._pintarRecientesBusqueda();
    ok(caja.hidden, 'sin nada abierto en la sesión no sale');

    rec.getRecentMeds = () => [{ nregistro: '1', nombre: 'A <img src=x onerror=alert(1)> "B"' }];
    rec._pintarRecientesBusqueda();
    ok(!/<img/.test(caja.innerHTML) && /&lt;img/.test(caja.innerHTML), 'el nombre se escapa (texto de CIMA)');
    sandbox.document.getElementById = getById;

    const app4 = fuenteApp(ROOT);
    ok(/this\.rememberRecentMed\(med\);\s*this\._pintarRecientesBusqueda\(\);/.test(app4)
        && /clearRecentMeds\(\) \{[\s\S]{0,400}this\._pintarRecientesBusqueda\(\);/.test(app4),
        'se repinta al abrir una ficha y al olvidar');
}

console.log('\n— Pantalla inicial de Buscar para quien vuelve (A6, 14/12/2026) —');
{
    const caja = { hidden: true, innerHTML: '', querySelectorAll: () => [], querySelector: () => null };
    const input = { value: '' };
    const bienvenida = { hidden: true };
    const getById = sandbox.document.getElementById;
    sandbox.document.getElementById = id => ({ 'search-inicio': caja, 'search-input': input, 'search-bienvenida': bienvenida }[id] || null);
    const ini = Object.create(sandbox.window.__MedCheckAppClass.prototype);
    ini._escapeHtml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    const favs = Array.from({ length: 11 }, (_, i) => ({ nregistro: String(2000 + i), nombre: `FAV ${i}`, viewCount: i === 9 ? 50 : 0 }));
    ini.getFavorites = () => favs;

    ini._pintarInicioBusqueda();
    const chips = caja.innerHTML.match(/class="search-reciente" data-nregistro="(\d+)"/g) || [];
    ok(!caja.hidden && chips.length === 8, 'con la caja vacía enseña los favoritos, ocho como mucho', String(chips.length));
    ok(/data-nregistro="2009"/.test(chips[0] || ''), 'primero el que más se abre');
    ok(/data-nregistro="2000"/.test(chips[1] || ''), 'y a igualdad, en el orden guardado (estable, no salta)');
    ok(/y 3 más en Mi vademécum/.test(caja.innerHTML), 'el resto se nombra y lleva a Mi vademécum');
    for (const t of ['principio activo', 'nombre comercial', 'código nacional']) {
        ok(caja.innerHTML.includes(t), `enseña la forma «${t}»`);
    }
    ok(!/más buscad|popular|recomend|enalapril 20|código ATC/i.test(caja.innerHTML), 'formas de consulta, no sugerencias; y sin los dos ejemplos que no funcionan (dosis en el texto, ATC)');

    input.value = 'omep';
    ini._pintarInicioBusqueda();
    ok(caja.hidden && caja.innerHTML === '', 'con la caja escrita no sale');

    input.value = '';
    bienvenida.hidden = false;
    ini._pintarInicioBusqueda();
    ok(caja.hidden, 'mientras se ve la bienvenida de la primera visita no sale (no repite ejemplos)');

    bienvenida.hidden = true;
    ini.lastSearchResults = { resultados: [{}] };
    ini._pintarInicioBusqueda();
    ok(caja.hidden, 'con resultados en pantalla no sale');

    ini.lastSearchResults = null;
    ini.getFavorites = () => [];
    ini._pintarInicioBusqueda();
    ok(!caja.hidden && !/Favoritos/.test(caja.innerHTML) && /código nacional/.test(caja.innerHTML),
        'sin favoritos queda solo la línea de formas, no un rótulo vacío');

    ini.getFavorites = () => [{ nregistro: '1', nombre: 'A <img src=x onerror=alert(1)> "B"' }];
    ini._pintarInicioBusqueda();
    ok(!/<img/.test(caja.innerHTML) && /&lt;img/.test(caja.innerHTML), 'el nombre del favorito se escapa');
    sandbox.document.getElementById = getById;

    const app6 = fuenteApp(ROOT);
    ok(/id="search-inicio" class="search-inicio" hidden/.test(app6), 'la caja está en la plantilla de Buscar');
    ok(/updateFavoritesBadge\(\) \{[\s\S]{0,400}this\._pintarInicioBusqueda\(\);/.test(app6),
        'se repinta al guardar o quitar un favorito');
    ok(/performSearch\([\s\S]{0,900}getElementById\('search-inicio'\);\s*if \(inicio\) inicio\.hidden = true;/.test(app6),
        'al buscar se aparta');
    ok(/sessionStorage\.setItem\(this\.RECENT_MEDS_KEY/.test(app6) && !/localStorage\.setItem\(this\.RECENT_MEDS_KEY/.test(app6),
        'los recientes siguen siendo de la sesión: A6 no los hace persistir');
}

console.log('\n— La ficha cuenta sobre la lista entera (A3, 15/11/2026) —');
{
    // enalapril: «81 resultados» y la ficha decía «1 / 47», porque contaba solo lo visible
    // (cada grupo enseña 15 y deja el resto tras «Ver N más»).
    const raiz = { querySelectorAll: () => todas };
    const tarjeta = (n, grupo, visible = true) => ({
        dataset: { nregistro: n }, grupo, offsetParent: visible ? {} : null,
        closest: sel => (/#search-results/.test(sel) ? raiz : null),
    });
    const g1 = ['1', '2', '3'].map(n => tarjeta(n, 'g1'));
    const g2 = ['4', '5'].map(n => tarjeta(n, 'g2', false)); // grupo plegado: en el DOM, sin pintar
    const g3 = ['6', '7'].map(n => tarjeta(n, 'g3'));
    const todas = [...g1, ...g2, ...g3, tarjeta('6', 'g3')]; // el 6 repetido no cuenta dos veces
    const restantes = new Map([[g1[2], 27], [g3[1], 4]]);
    const c = Object.create(sandbox.window.__MedCheckAppClass.prototype);
    c._verMasTrasTarjeta = t => (restantes.has(t) ? { dataset: { restantes: String(restantes.get(t)) } } : null);
    const visibles = [...g1, ...g3];

    const total = 3 + 27 + 2 + 2 + 4;
    ok(c._cuentaDeLista(visibles, '1').total === total,
        'el total suma lo visible, lo que queda tras «Ver más» y los grupos plegados, sin repetir producto',
        JSON.stringify(c._cuentaDeLista(visibles, '1')));
    ok(c._cuentaDeLista(visibles, '6').pos === 3 + 27 + 2 + 1,
        'la posición es la de la lista entera, no la de la tarjeta visible');
    ok(c._cuentaDeLista(visibles, '7').pos === 3 + 27 + 2 + 2, 'y la última visible no es la última de la lista');

    const sinRaiz = visibles.map(t => ({ ...t, closest: () => null }));
    ok(JSON.stringify(c._cuentaDeLista(sinRaiz, '6')) === JSON.stringify({ pos: 4, total: 5 }),
        'fuera de Buscar, Indicaciones y Mi vademécum se queda en lo visible');

    const app5 = fuenteApp(ROOT);
    ok((app5.match(/class="view-more-btn" data-group-id="\$\{(flatId|groupId)\}" data-restantes="\$\{remainingCount\}"/g) || []).length === 2,
        'los dos «Ver N más» de la lista llevan cuántos esconden');
    ok(/const cuenta = this\._cuentaDeLista\(lista, nregistro\);[\s\S]{0,200}_posicionFueraDeListaHtml\(cuenta\.total\)/.test(app5)
        && /\$\{cuenta\.pos\} \/ \$\{cuenta\.total\}/.test(app5)
        && !/\$\{i \+ 1\} \/ \$\{lista\.length\}/.test(app5),
        'la cabecera de la ficha y el «– / N» usan esa cuenta, no las tarjetas visibles');
}

console.log('\n— Varias fichas: ‹ › recorre la lista del usuario en el mismo apartado (26/11/2026) —');
{
    // Desde la 4.5 de un medicamento de la lista no había forma de pasar a la 4.5 del siguiente:
    // las filas de Varias fichas no eran «lista» para la ficha y había que cerrar y volver.
    const fila = n => ({
        dataset: { nregistro: n }, offsetParent: {},
        closest: sel => (sel === '#combo-ficha' ? {} : null),
        scrollIntoView() {},
    });
    const filas = ['10', '20', '30'].map(fila);
    const c = Object.create(sandbox.window.__MedCheckAppClass.prototype);
    c._tarjetasDeLista = () => filas;
    c._verMasTrasTarjeta = () => null;
    const html = c._posicionEnListaHtml('20');
    ok(/Tu lista/.test(html) && !/Resultados/.test(html) && /2 \/ 3/.test(html),
        'la ficha abierta desde Varias fichas dice «Tu lista 2 / 3», no «Resultados»', html.replace(/\s+/g, ' ').slice(0, 160));

    const abiertas = [];
    c._nregEnPanel = '10';
    c.modal = { querySelector: () => null };
    c.openMedDetails = (n, tab, opts) => abiertas.push({ n, tab, lateral: opts?.lateral });
    ok(c._irATarjetaVecina(1) && abiertas[0]?.n === '20' && abiertas[0].tab === undefined && abiertas[0].lateral === true,
        '› abre el siguiente de la lista sin imponer pestaña: se conserva el apartado que se estaba leyendo',
        JSON.stringify(abiertas));

    const app6 = fuenteApp(ROOT);
    ok(/_tarjetasDeLista\(\) \{[\s\S]{0,600}\.combo-ficha-row\[data-nregistro\]/.test(app6),
        'las filas de Varias fichas cuentan como lista para ‹ › y J/K');
    ok(/:is\(\.result-card, \.fav-card, \.combo-ficha-row\)\[data-nregistro=/.test(app6),
        'la fila del medicamento abierto se marca en la lista');
    ok(/class="combo-ficha-row\$\{enPanel \? ' result-card--en-panel' : ''\}" data-nregistro="/.test(app6),
        'cada fila de Varias fichas lleva su nregistro y nace marcada si su ficha está abierta');
}

console.log(fallos === 0 ? '\nOK — todas las aserciones pasan\n' : `\n${fallos} FALLO(S)\n`);
process.exit(fallos === 0 ? 0 : 1);
