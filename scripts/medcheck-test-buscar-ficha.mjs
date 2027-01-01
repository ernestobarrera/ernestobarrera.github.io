#!/usr/bin/env node
/**
 * MedCheck — test de «Buscar en esta ficha» (prioridad 2a, sesión 122, 02/12/2026)
 *
 * Fija dos cosas:
 *  1. Las funciones puras con las que se compara y se cuenta (`bfPlegar`, `bfPatron`,
 *     `bfCoincidencias`, `bfRaiz`, `bfVocabulario`, `bfTextoDeHtml`). Si se relajan, el buscador
 *     encuentra de menos (una tilde, un texto en NFD) o marca de más (un carácter de regex sin
 *     escapar), y nadie lo vería: el contador seguiría diciendo un número.
 *  2. Contratos del código que no se ven en pantalla y protegen al clínico:
 *     - el término es texto libre y NO sale del navegador: ni analítica, ni URL, ni almacenamiento;
 *     - Esc dentro del buscador no cierra la ficha (el Esc del documento sí la cierra);
 *     - la 5.1 se pide la última y nunca dos veces (Keytruda: 4,7 de sus 5,2 MB), no se pide sola
 *       con «ahorro de datos», y los atajos de teclado están a la vista; lo que se pide va como
 *       petición secundaria (caché, fuera de la analítica);
 *     - el cambio de pestaña al saltar entre apariciones es silencioso (sin analítica ni URL).
 *
 * La parte de DOM (marcar en su sitio, filtro con epígrafes, plegados) se probó en Chrome sobre la
 * app real: enalapril 63355 «potasio» = 25 (Posología 2, Interacciones 11, Seguridad 12) y Keytruda
 * «colitis» = 20 sin pedir la 5.1. Ver CHANGELOG, sesión 122.
 *
 * Uso: node scripts/medcheck-test-buscar-ficha.mjs
 */
import { fuenteApp } from './lib/cargar-app.mjs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FUENTE = fuenteApp(ROOT);

const sandbox = {
    window: {},
    document: { addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] },
    console: { log() {}, warn() {}, error() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: () => Promise.reject(new Error('sin red en tests')),
    setTimeout, clearTimeout, setInterval, clearInterval,
    Date, Math, JSON, Promise, Map, Set, RegExp, URL, URLSearchParams, String,
    navigator: { onLine: true }, location: { search: '', href: '' },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(`${FUENTE}\n;window.__MedCheckAppClass = MedCheckApp;`, sandbox);
const A = sandbox.window.__MedCheckAppClass;

let fallos = 0;
const ok = (cond, nombre, detalle = '') => {
    if (cond) { console.log(`✓ ${nombre}`); return; }
    fallos += 1;
    console.log(`✗ ${nombre}${detalle ? `\n    ${detalle}` : ''}`);
};
const trozos = (texto, termino) => A.bfCoincidencias(texto, A.bfPatron(termino)).map(([a, b]) => texto.slice(a, b));

// ---------- Existen ----------
for (const f of ['bfPlegar', 'bfPatron', 'bfCoincidencias', 'bfRaiz', 'bfVocabulario', 'bfTextoDeHtml']) {
    ok(typeof A[f] === 'function', `existe MedCheckApp.${f}`);
}
if (fallos) { console.log(`\n${fallos} fallo(s)`); process.exit(1); }

// ---------- Plegado ----------
{
    const { f, pos } = A.bfPlegar('Potásico Ñandú');
    ok(f === 'potasico nandu', 'plegar: sin mayúsculas ni tildes, ñ como n', JSON.stringify(f));
    ok(pos.length === f.length && pos[3] === 3, 'plegar: un índice original por carácter plegado');
    const nfd = 'pota\u0301sico';  // «potásico» descompuesto (NFD), escrito con escape para que ningún editor lo normalice
    const p2 = A.bfPlegar(nfd);
    ok(p2.f === 'potasico', 'plegar: la tilde suelta (NFD) no cuenta como carácter', JSON.stringify(p2.f));
    ok(p2.pos[5] === 6, 'plegar: tras la tilde suelta, el índice salta a su sitio en el original');
    ok(A.bfPlegar('a b\tc').f === 'a b c', 'plegar: espacio duro y tabulador cuentan como espacio');
}

// ---------- Patrón ----------
ok(A.bfPatron('') === null && A.bfPatron(' k ') === null, 'patrón: menos de 2 letras no busca');
ok(A.bfPatron('k+') !== null, 'patrón: 2 caracteres ya buscan');
ok(trozos('ver sección 4.4 y 4x4', '4.4').length === 1, 'patrón: el punto es literal, no comodín');
ok(trozos('dosis (oral) y dosis oral', '(oral)').length === 1, 'patrón: paréntesis literales');
ok(trozos('suplementos   de\npotasio', 'suplementos de potasio').length === 1, 'patrón: un espacio del término casa con cualquier hueco del texto');

// ---------- Alternativas: | , O , OR (20/12/2026) ----------
{
    const t = 'Depresión, ansiedad e insomnio. Puede aparecer ansiedad.';
    ok(trozos(t, 'depresión | ansiedad | insomnio').length === 4, 'alternativas: «|» busca cualquiera de los términos');
    ok(trozos(t, 'depresion O insomnio').length === 2 && trozos(t, 'depresion OR insomnio').length === 2, 'alternativas: «O» y «OR» en mayúsculas separan');
    ok(trozos('dolor o malestar', 'dolor o malestar').length === 1, 'alternativas: la «o» minúscula es texto, no operador');
    ok(trozos(t, 'ansiedad|insomnio').length === 3, 'alternativas: «|» sin espacios también separa');
    ok(A.bfPatron('ansiedad | ') !== null && trozos(t, 'ansiedad | ').length === 2, 'alternativas: una alternativa vacía al teclear no rompe la búsqueda');
    ok(A.bfPatron(' | k | ') === null, 'alternativas: si ninguna llega a 2 letras, no busca');
    ok(trozos('dolor de cabeza intenso', 'dolor | dolor de cabeza')[0] === 'dolor de cabeza', 'alternativas: la más larga gana (se marca la frase entera)');
    ok(trozos('a.b y axb', 'a.b | zz').length === 1, 'alternativas: cada término sigue escapado (el punto es literal)');
    ok(A.bfTerminos('ORINA | OÍDO').join('/') === 'ORINA/OÍDO' && A.bfTerminos('SODIO').length === 1, 'alternativas: «OR» y «O» dentro de una palabra no separan');
}

// ---------- Pulsar una palabra con varias alternativas (COLA 32, 20/12/2026) ----------
{
    const S = A.bfSustituirAlternativa;
    ok(typeof S === 'function', 'existe MedCheckApp.bfSustituirAlternativa');
    if (typeof S === 'function') {
        ok(S('riñón | hígado', 'riñón | hígado', 'renal') === 'renal | hígado', 'pulsar con varias: «renal» sustituye solo a «riñón» (antes, toda la consulta)', S('riñón | hígado', 'riñón | hígado', 'renal'));
        ok(S('riñón | hígado', 'renal | hígado', 'hepática') === 'renal | hepática', 'pulsar con varias: la segunda pulsación respeta la primera');
        ok(S('riñón O hígado', 'riñón O hígado', 'nefropatía') === 'nefropatía | hígado', 'pulsar con varias: también con «O»');
        ok(S('potasio', 'potasio', 'hiperpotasemia') === 'hiperpotasemia', 'pulsar con una sola palabra: sustituye la consulta, como siempre');
        ok(S('riñón | hígado', 'riñón | hígado | x', 'renal') === 'renal', 'pulsar con varias: si no casan las posiciones, toda la consulta (nunca una mezcla)');
        ok(S('riñón | hígado', 'riñón | hígado', 'epinefrina') === 'epinefrina', 'pulsar con varias: un falso amigo de la familia no sustituye a esa alternativa');
    }
}

// ---------- Coincidencias en el texto original ----------
ok(JSON.stringify(trozos('El POTÁSICO y el potasio', 'potasico')) === '["POTÁSICO"]', 'coincidencias: sin tildes encuentra con tildes y devuelve el texto real');
ok(JSON.stringify(trozos('hiperpotasemia y potasio', 'potas')) === '["potas","potas"]', 'coincidencias: subcadena dentro de palabra');
{
    const nfd = 'el pota\u0301sico';
    const t = trozos(nfd, 'potasico');
    ok(t.length === 1 && t[0] === nfd.slice(3), 'coincidencias: en texto NFD la marca abarca la palabra entera, tilde incluida', JSON.stringify(t));
    const fin = 'cafe\u0301';
    ok(trozos(fin, 'cafe')[0] === fin, 'coincidencias: una tilde suelta al final queda dentro');
}
ok(A.bfCoincidencias('algo', null).length === 0, 'coincidencias: sin patrón, nada');

// ---------- Raíz y palabras de la ficha ----------
ok(A.bfRaiz('potasio') === 'potas', 'raíz: «potasio» → «potas» (encuentra hiperpotasemia)');
ok(A.bfRaiz('Embarazo') === 'embaraz', 'raíz: «embarazo» → «embaraz» (encuentra embarazada)');
ok(A.bfRaiz('litio') === 'litio', 'raíz: si quedarían menos de 4 letras, no se recorta');
ok(A.bfRaiz('renal') === 'renal', 'raíz: sin vocal final, igual');
ok(A.bfRaiz('dos palabras') === null, 'raíz: con espacios, no hay palabras sugeridas');
{
    const texto = 'El potasio sérico. Hiperpotasemia frecuente; vigilar el potasio. Hipopotasemia rara. Potasio.';
    const v = A.bfVocabulario(texto, 'potas');
    ok(JSON.stringify(v) === '[["potasio",3],["hiperpotasemia",1],["hipopotasemia",1]]', 'vocabulario: palabras de la ficha con la raíz, de más a menos', JSON.stringify(v));
    ok(A.bfVocabulario(texto, 'po').length === 0, 'vocabulario: raíz de menos de 3 letras no sugiere nada');
    ok(A.bfVocabulario('Hepática y hepatitis', 'hepat').length === 2, 'vocabulario: la raíz plegada encuentra palabras con tilde');
}

// ---------- Texto de un HTML de CIMA ----------
{
    const html = '<p><span style="x">Diur&#233;ticos</span></p><p>ahorradores&nbsp;de&#xa0;potasio</p><table><tr><td>Muy</td><td>raras</td></tr></table><script>alert(1)</script>';
    const t = A.bfTextoDeHtml(html);
    ok(t === 'Diuréticos ahorradores de potasio Muy raras', 'texto de HTML: entidades, bloques separados, sin script', JSON.stringify(t));
}

// ---------- Selección como término (Ctrl+F con texto seleccionado) ----------
ok(typeof A.bfTerminoDeSeleccion === 'function', 'existe MedCheckApp.bfTerminoDeSeleccion');
ok(A.bfTerminoDeSeleccion('  hiperpotasemia ') === 'hiperpotasemia', 'selección: una palabra vale, sin espacios alrededor');
ok(A.bfTerminoDeSeleccion('insuficiencia   renal') === 'insuficiencia renal', 'selección: varias palabras, huecos colapsados');
ok(A.bfTerminoDeSeleccion('primera línea\nsegunda') === '', 'selección: más de una línea no vale');
ok(A.bfTerminoDeSeleccion('x'.repeat(61)) === '', 'selección: más de 60 caracteres no vale');
ok(A.bfTerminoDeSeleccion('k') === '', 'selección: menos de 2 letras no vale');
ok(A._bfEs51({ seccion: '5.1' }) && A._bfEs51({ seccion: '5.1.2' }) && !A._bfEs51({ seccion: '5.10' }) && !A._bfEs51({ seccion: '5.2' }),
    '5.1: se reconoce la sección y sus subsecciones, no la 5.10 ni la 5.2');
ok(['5.1.2', '5.2', '5.2.4', '5.3', '5.10', '4.5', '5'].map(seccion => A._bfCap5De({ seccion })).join() === '5.1,5.2,5.2,5.3,,,',
    'capítulo 5: cada subsección va a su apartado; la 5.10, la 4.5 y el padre «5», a ninguno');
{
    // «Vida media» en metamizol (26/12/2026): seis apariciones en la 5.2, que se lee en MedCheck, y el
    // buscador decía «Ninguna en pestañas». Se busca de verdad, con un DOM mínimo y nada desplegado.
    const buscar = (Clase, fuentes) => {
        const app = Object.create(Clase.prototype);
        const input = { value: 'vida media' };
        const nada = { querySelector: () => null, querySelectorAll: () => [] };
        app._bf = { termino: '', hits: [], actual: -1, solo: true, fuentes, desplegados: new WeakSet() };
        app.modalBody = { querySelector: s => (s === '#bf-barra' ? { querySelector: () => input } : null), querySelectorAll: () => [] };
        for (const m of ['_bfLimpiar', '_bfPedirSeguridad', '_bfAvisos', '_bfFiltrar', '_bfPintarVocab', '_bfPintarFuera', '_bfPintarEstado', '_bfIr']) app[m] = () => nada;
        app._bfBuscar();
        return app;
    };
    const listo = texto => ({ estado: 'listo', html: texto, texto });
    const app = buscar(A, { ft: [{ seccion: '5.2', texto: 'La vida media es de 10 horas. Las semividas se triplicaron.' }],
        s51: listo('Sin nada.'), cap5: { '5.3': listo('La vida media en ratas.'), '5.2': listo('La vida media es de 10 horas. Las semividas se triplicaron.') } });
    ok(app._bf.hits.map(h => `${h.tab}${h.sec}`).join() === 'docs5.2,docs5.2,docs5.3',
        'capítulo 5: lo que sale en la 5.2 y la 5.3 cuenta en pestañas, con su familia y en el orden de la ficha', JSON.stringify(app._bf.hits));
    ok(app._bfRotulo('docs', '5.1') === 'Farmacodinamia' && app._bfRotulo('docs', '5.2') === 'Farmacocinética' && app._bfRotulo('docs', '5.3') === 'Datos preclínicos',
        'capítulo 5: el mapa nombra cada apartado');
}
ok(/f\.ft\.filter\(s => !esSeg\(s\) && !MedCheckApp\._bfCap5De\(s\)\)/.test(FUENTE), 'capítulo 5: no se lista además como «resto de la ficha»');
ok(/this\._cargarFTSeccion\(st\.med, det, seccion, html\)/.test(FUENTE), 'capítulo 5: al desplegar la 5.2 o la 5.3 se reutiliza lo ya descargado');

// ---------- Contratos del código ----------
const ini = FUENTE.indexOf('BUSCAR EN ESTA FICHA (prioridad 2a');
const fin = FUENTE.indexOf('renderModalSafetyTab(med) {', ini);
const BLOQUE = ini >= 0 && fin > ini ? FUENTE.slice(ini, fin) : '';
ok(BLOQUE.length > 5000, 'contrato: se localiza el bloque del buscador');
// Desde el 01/01/2027 cuenta que se ha buscado (COLA 74), con un literal fijo y nada más.
ok(!/_track|trackModalTab|\/track\b/.test(BLOQUE.replace("this._trackUiUnaVez('ficha_buscar', 'usada')", '')), 'contrato: a la analítica solo va que se ha buscado, nunca el término (es texto libre del clínico)');
ok(!/localStorage|sessionStorage|updateURL|history\.(push|replace)State/.test(BLOQUE), 'contrato: el término no va a la URL ni al almacenamiento');
ok(/e\.key === 'Escape'[\s\S]{0,200}stopPropagation\(\)/.test(BLOQUE), 'contrato: Esc en el buscador no llega al Esc que cierra la ficha');
ok(/X-MC-Autocomplete/.test(BLOQUE), 'contrato: lo que pide el buscador va como petición secundaria');
ok(/s !== '5\.1'/.test(BLOQUE) && !A.BF_EN_PESTANAS.includes('5.1'), 'contrato: la 5.1 no va en la tanda de secciones (se pide aparte, al final)');
ok(/saveData[\s\S]{0,200}'omitido'/.test(BLOQUE), 'contrato: con «ahorro de datos» o conexión lenta la 5.1 no se pide sola');
ok(/this\._cargarFT51\(st\.med, det, html\)/.test(BLOQUE) && /async _cargarFT51\(med, details, precargado = null\)/.test(FUENTE),
    'contrato: al desplegar la 5.1 se reutiliza lo ya descargado (Keytruda: 4,7 MB no se bajan dos veces)');
ok(/class="bf-kbd"/.test(BLOQUE) && /class="bf-atajos"/.test(BLOQUE), 'contrato: los atajos de teclado están a la vista (botón y barra), no solo en un title');
// COLA 32: UX de la ficha (D1-D3), contrastada con Codex el 20/12.
{
    const CSS = readFileSync(join(ROOT, 'assets/css/cima-app.css'), 'utf8');
    const tactil = (CSS.match(/@media \(hover: none\), \(pointer: coarse\) \{[^@]*?\}\s*\}/g) || []).join('\n');
    ok(/class="bf-pista"/.test(BLOQUE) && /ansiedad \| insomnio/.test(BLOQUE.match(/class="bf-pista"[^\n]*/)?.[0] || ''), 'contrato D3: la pista de las varias palabras está en la barra, con un ejemplo');
    ok(tactil.length > 0 && !/bf-pista/.test(tactil), 'contrato D3: la pista NO se oculta en táctil (la línea de atajos sí)');
    ok(/aria-describedby="bf-pista"/.test(BLOQUE), 'contrato D3: la caja anuncia la pista a los lectores de pantalla');
    ok(/O \(u OR\) en mayúscula[^"]*o minúscula se busca tal cual/.test(BLOQUE), 'contrato D3: la ayuda de la caja dice que O/OR van en mayúscula y que la o minúscula es texto');
    // Desde el 25/12/2026 (COLA 59) el dónde lo dice el mapa; el alcance sigue escrito para el lector de pantalla.
    ok(/lector\.textContent = ` en pestañas · \$\{this\._bfRotulo/.test(BLOQUE) && /'Ninguna en pestañas'/.test(BLOQUE), 'contrato D2: el contador dice su alcance y su apartado, también a quien no ve el mapa');
    ok(/'Resto de la ficha'/.test(BLOQUE) && /'Prospecto'/.test(BLOQUE), 'contrato D2: el segundo alcance nombra los dos documentos, también con cero');
    ok(/class="bf-rel-btn" aria-expanded="false"/.test(BLOQUE) && /'con su familia'/.test(BLOQUE) && /'solo lo escrito'/.test(BLOQUE), 'contrato D2: «Palabras relacionadas» pliega la familia y dice el modo en que se busca');
    ok(/if \(!st\.relAbierto\) return;/.test(BLOQUE), 'contrato D2: plegada, la fila de palabras no se pinta');
    ok(/'Sin palabras relacionadas en esta ficha'/.test(BLOQUE) && /btnRel\.disabled = true/.test(BLOQUE), 'contrato D2: sin palabras relacionadas el botón se queda y lo dice (no aparece y desaparece según se complete la palabra)');
    ok(/this\._bfEncuadrar\(h\.marks\[0\], \{ suave \}\)/.test(BLOQUE) && !/_bfIr\(i[\s\S]{0,900}marks\[0\]\.scrollIntoView/.test(BLOQUE), 'contrato D1: saltar a una aparición encuadra (no centra a ciegas)');
    ok(/tabla\?\.rows\?\.\[0\]/.test(BLOQUE) && /colSpan/.test(BLOQUE) && /Columna/.test(BLOQUE) && /Fila «/.test(BLOQUE), 'contrato D1: en una tabla se busca la cabecera de la columna (con colspan) y, si no cabe, se escribe fila y columna');
}
ok(/_bfActivarPestana[\s\S]{0,900}classList\.add\('active'\)/.test(BLOQUE)
    && !/_bfActivarPestana\(tab\) \{[\s\S]{0,700}\.click\(\)/.test(BLOQUE), 'contrato: saltar de pestaña no usa el clic (que registra analítica y cambia la URL)');
ok(/\(e\.ctrlKey \|\| e\.metaKey\)[\s\S]{0,600}this\.bfAbrir\(\{ termino: this\._bfSeleccion\(\) \}\)/.test(FUENTE), 'contrato: Ctrl+F con la ficha abierta abre el buscador, con lo seleccionado como término');
ok(JSON.stringify(A.BF_PESTANAS.map(p => p.tab)) === '["indications","posology","interactions","adverse","safety"]', 'contrato: pestañas buscadas, en el orden en que se ven');
ok(/e\.key === 'F3'[\s\S]{0,400}_bfIr\(this\._bf\.actual \+ \(e\.shiftKey \? -1 : 1\)\)/.test(FUENTE), 'contrato: F3 / Ctrl+G saltan a la siguiente (con Mayús, a la anterior)');
{
    const cierre = FUENTE.slice(FUENTE.indexOf('    closeModal() {'), FUENTE.indexOf('    closeModal() {') + 1500);
    ok(/this\._bf\.abierto = false/.test(cierre), 'contrato: al cerrar el panel el término se olvida (solo sigue de ficha en ficha con el panel abierto)');
}
ok(/if \(sigue\) this\.bfAbrir\(\{ termino: sigue, foco: false \}\)/.test(BLOQUE), 'contrato: al pasar de ficha el buscador no roba el foco (J/K siguen pasando de ficha)');
ok(/bf-copiando/.test(FUENTE.slice(FUENTE.indexOf('async copyTabContent('), FUENTE.indexOf('async copyTabContent(') + 2000)), 'contrato: copiar con «Lo encontrado» deja fuera los pliegues');

console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo en verde');
process.exit(fallos ? 1 : 0);
