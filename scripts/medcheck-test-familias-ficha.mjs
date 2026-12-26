#!/usr/bin/env node
/**
 * MedCheck — familias de palabras en «Buscar en esta ficha» (COLA 24, sesión 133, 06/12/2026)
 *
 * Lo que escribe el médico y lo que escribe la ficha no coinciden: «hígado» sale en 3 de 109 fichas
 * medidas y «hepática» en 100; «picor» en 9 y «prurito» en 83. El buscador amplía a la familia en
 * tres capas (raíz con prefijos cultos; -sis ↔ -tico; tabla cerrada palabra común ↔ raíz culta) y
 * marca aparte lo ampliado. Este banco fija:
 *  1. que cada familia encuentra su forma culta (una docena, con frases reales de ficha);
 *  2. los FALSOS AMIGOS medidos, que no deben entrar nunca: un buscador que marca «femenino» al
 *     buscar «niño» enseña a desconfiar de todo lo demás;
 *  3. la regla de activación (un prefijo cambia el sentido: «hiperglucemia» no trae «azúcar»);
 *  4. un MUTANTE: con la tabla vacía, las familias de la capa 3 tienen que dejar de encontrar.
 *     Si siguieran encontrando, este banco no estaría probando la tabla.
 * El mantenimiento (palabras nuevas que entran en cada familia al cambiar las fichas) lo vigila
 * `medcheck-audit-familias.mjs` contra `baselines/familias-ficha-baseline.json`.
 *
 * Uso: node scripts/medcheck-test-familias-ficha.mjs
 */
import { fuenteApp } from './lib/cargar-app.mjs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FUENTE = fuenteApp(ROOT);

const cargar = (extra = '') => {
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
    vm.runInContext(`${FUENTE}\n${extra}\n;window.__MedCheckAppClass = MedCheckApp;`, sandbox);
    return sandbox.window.__MedCheckAppClass;
};
const A = cargar();

let fallos = 0;
const ok = (cond, nombre, detalle = '') => {
    if (cond) { console.log(`✓ ${nombre}`); return; }
    fallos += 1;
    console.log(`✗ ${nombre}${detalle ? `\n    ${detalle}` : ''}`);
};
/** Palabras que la familia añade a lo escrito, en minúsculas. */
const anade = (Clase, texto, termino) => (Clase.bfFamilia(texto, termino)?.extra || []).map(([w]) => w);
/** Trozos de `texto` que encuentra la búsqueda con familia. */
const encuentra = (Clase, texto, termino) => {
    const f = Clase.bfFamilia(texto, termino);
    return Clase.bfCoincidencias(texto, f ? f.re : Clase.bfPatron(termino)).map(([a, b]) => texto.slice(a, b).toLowerCase());
};

// ---------- 1. Cada familia encuentra su forma culta (frases como las de las fichas) ----------
const CASOS = [
    ['análisis', 'Puede alterar las determinaciones analíticas de potasio.', 'analíticas'],
    ['hígado', 'No se recomienda en insuficiencia hepática grave.', 'hepática'],
    ['riñón', 'Ajustar la dosis en insuficiencia renal moderada.', 'renal'],
    ['corazón', 'Riesgo de insuficiencia cardiaca y taquicardia.', 'cardiaca'],
    ['niño', 'No se ha establecido la seguridad en población pediátrica.', 'pediátrica'],
    ['embarazo', 'Datos limitados durante la gestación.', 'gestación'],
    ['anciano', 'En pacientes de edad avanzada se recomienda precaución.', 'edad avanzada'],
    ['picor', 'Frecuentes: erupción, prurito.', 'prurito'],
    ['hinchazón', 'Poco frecuentes: edema periférico.', 'edema'],
    ['azúcar', 'Riesgo de hipoglucemia con insulina.', 'hipoglucemia'],
    ['dolor de cabeza', 'Muy frecuentes: cefalea.', 'cefalea'],
    ['trombosis', 'Con otros antitrombóticos aumenta el riesgo.', 'antitrombóticos'],
    ['potasio', 'Vigilar la hiperpotasemia.', 'hiperpotasemia'],
    ['desmayo', 'Se han notificado casos de síncope.', 'síncope'],
    // Frases de situación (COLA 33): frases reales de la 4.2 de la muestra de 106 fichas.
    ['comidas', 'Clopidogrel puede administrarse con o sin alimentos.', 'alimentos'],
    ['alimentos', 'Tomar con las comidas para reducir las molestias digestivas.', 'comidas'],
    ['comidas', 'Se recomienda administrar los comprimidos con el estómago vacío.', 'estómago vacío'],
    ['comida', 'De 30 a 120 mg por vía oral en una única toma con el desayuno.', 'desayuno'],
    ['ayunas', 'Deben ser ingeridos enteros con algo de agua 1 hora antes de una de las comidas principales.', 'comidas'],
    // «Semivida» y «vida media» son lo mismo; la ficha usa una u otra (26/12, metamizol y levotiroxina).
    ['vida media', 'Las semividas de eliminación de 4-MAA y 4-FAA se triplicaron.', 'semividas'],
    ['semivida', 'La vida media de eliminación de metamizol radiomarcado es de unas 10 horas.', 'vida media'],
    ['semivida', 'con una vida\r\n      media larga, como amiodarona', 'vida\r\n      media'],
];
for (const [termino, texto, debe] of CASOS) {
    const t = encuentra(A, texto, termino);
    ok(t.includes(debe), `familia: «${termino}» encuentra «${debe}»`, JSON.stringify(t));
}
{
    const f = A.bfFamilia('Insuficiencia hepática. El hígado.', 'hígado');
    const lit = A.bfCoincidencias('Insuficiencia hepática. El hígado.', f.literal).length;
    ok(lit === 1 && A.bfCoincidencias('Insuficiencia hepática. El hígado.', f.re).length === 2,
        'familia: el recuento literal va aparte del ampliado (espejo, no juez)');
    ok(A.bfFamilia('Sin nada que ver.', 'hígado') === null, 'familia: si la ficha no tiene ninguna palabra de la familia, no hay modo ampliado');
    ok(A.bfFamilia('Contiene lactosa.', 'lactosa') === null, 'familia: una palabra sin familia busca como siempre');
}

// ---------- 2. Falsos amigos medidos en 109 fichas: no entran ----------
const FALSOS = [
    ['niño', 'Cáncer de mama femenino. Alanino aminotransferasa.', /femenin|alanin/],
    ['riñón', 'Interacción con milrinona, epinefrina y noradrenalina; insuficiencia suprarrenal.', /milrinon|epinefr|adrenal|suprarren/],
    ['ojo', 'Ojo rojo; sangre oculta en heces.', /^roj|ocult/],
    ['hueso', 'Enfermedad injerto contra huésped.', /huesped|huésped/],
    ['cefalea', 'Alergia a cefalosporinas; líquido cefalorraquídeo; microcefalia.', /cefalosp|cefalorr|microcef/],
    ['articulación', 'Puede causar disartria.', /disartri/],
    ['corazón', 'Anticuerpos anticardiolipina.', /anticardiolip/],
    ['azúcar', 'Glucosamina oral.', /glucosamin/],
    ['piel', 'Riesgo de pielonefritis.', /pielonef/],
    ['embarazo', 'Con la ingesta de alimentos.', /ingesta/],
    ['conducir', 'Cambios de conducta; trastornos de la conducción.', /conduct|conducci/],
    ['crisis', 'Valores críticos y criterios.', /critic|crític|criteri/],
    ['visión', 'Sin previsión de cambios.', /previsi/],
    ['pulmón', 'Vacuna frente a neumococos.', /neumococ/],
    // COLA 33: medidos en ficha y prospecto de las 106 fichas; ninguno habla de cuándo tomarlo.
    ['comidas', 'Sobredosis o ingestión accidental. Dolor de estómago. Glucemia en ayunas. Sensación de estómago lleno. Debe comer más.',
        /ingesti|estómago|ayunas|comer/],
    ['alimentos', 'Glucemia en ayunas y estado de ayuno.', /ayun/],
    ['semivida', 'La duración del tratamiento y la duración de la acción; esperanza de vida, calidad de vida.', /duraci|vida/],
    ['duración', 'La semivida de eliminación y la vida media.', /vida/],
    ['alimentos', 'Administrar por sonda de alimentación; tracto alimentario.', /alimentaci|alimentari/],
];
for (const [termino, texto, malo] of FALSOS) {
    const t = encuentra(A, texto, termino);
    ok(!t.some(w => malo.test(w)), `falso amigo: «${termino}» no trae ${malo}`, JSON.stringify(t));
}
ok(JSON.stringify(A.bfVocabulario('Mujer, sexo femenino; niños y niñas.', A.bfRaiz('niño'))) === '[["niños",1]]',
    'raíz: casa al principio de la palabra, no en medio (fila «Palabras de esta ficha»)',
    JSON.stringify(A.bfVocabulario('Mujer, sexo femenino; niños y niñas.', A.bfRaiz('niño'))));
ok(A.bfVocabulario('Hiperpotasemia e hipopotasemia.', 'potas').length === 2, 'raíz: dentro de la palabra solo tras un prefijo culto (hiper-, hipo-)');

// ---------- 2b. Frases de familia: se dicen con la forma de la ficha (COLA 33) ----------
ok(JSON.stringify(A.bfFrasesEnTexto('Tomar con el Estómago  vacío. Con el estómago vacío.', ['estomago vacio'])) === '[["estómago vacío",2]]',
    'frases: se listan con sus tildes y sus veces, aunque la ficha las parta con dos espacios',
    JSON.stringify(A.bfFrasesEnTexto('Tomar con el Estómago  vacío. Con el estómago vacío.', ['estomago vacio'])));
ok(A.bfFrasesEnTexto('Con el estómago vacío.', ['estomago vacio'], A.bfPatron('estómago vacío')).length === 0,
    'frases: la que ya es lo escrito no sale como relacionada');
ok(A.bfFrasesEnTexto('Sin nada.', ['estomago vacio']).length === 0, 'frases: si la ficha no la tiene, no sale');
ok(A.bfSustituirAlternativa('comidas | potasio', 'comidas | potasio', 'estómago vacío') === 'estómago vacío | potasio',
    'frases: pulsar una frase sustituye solo la alternativa de su familia');

// ---------- 3. Activación ----------
ok(!anade(A, 'Control de la glucosa y del azúcar.', 'hiperglucemia').some(w => /glucosa|azucar|azúcar/.test(w)),
    'activación: «hiperglucemia» no trae la familia de «azúcar» (el prefijo cambia el sentido)');
ok(A.bfRaicesDe('análisis').raices.includes('analit') && A.bfRaicesDe('analítico').raices.includes('analisis'),
    'capa 2: -sis ↔ -tico en los dos sentidos, sin lista');
ok(!A.bfRaicesDe('crisis').raices.includes('crit'), 'capa 2: base de menos de 4 letras no alterna (crisis ≠ crítico)');
ok(A.bfRaicesDe('dos palabras') === null && A.bfRaicesDe('dolor de cabeza')?.raices.includes('cefalea'),
    'varias palabras: solo si son una frase de la tabla');
ok(A.bfRaicesDe('hi') === null, 'menos de 3 letras: sin familia');
{
    const r = A.bfRaicesDe('hígado | riñón');
    ok(r?.raices.includes('hepat') && r.raices.includes('nefr') && r.excluir.includes('epinefr'),
        'alternativas: la familia es la unión de las de cada término (y sus falsos amigos)');
    const ex = anade(A, 'Insuficiencia hepática y nefrotoxicidad. Hígado y riñón.', 'hígado | riñón');
    ok(ex.includes('hepática') && ex.includes('nefrotoxicidad'), 'alternativas: cada término trae su familia en la ficha');
    ok(A.bfRaicesDe('hi | ri') === null, 'alternativas: si ninguna tiene familia, no hay modo ampliado');
}
{
    const F = A.BF_FAMILIAS;
    const plegada = e => ('!=>'.includes(e[0]) ? e[0] + A.bfPlegar(e.slice(1)).f : A.bfPlegar(e).f);
    const malas = F.flat().filter(e => e !== plegada(e));
    ok(!malas.length, 'tabla: todas las entradas están plegadas (sin tildes ni mayúsculas)', JSON.stringify(malas));
    const cortas = F.flat().filter(e => !e.includes(' ') && e.replace(/^[=!>]/, '').length < 4 && e[0] !== '=');
    ok(!cortas.length, 'tabla: ninguna raíz de menos de 4 letras (casarían con cualquier cosa)', JSON.stringify(cortas));
    ok(F.every(f => f.some(e => e[0] !== '!' && e[0] !== '>')), 'tabla: ninguna familia hecha solo de exclusiones o de entradas que solo activan');
    ok(!A.bfRaicesDe('comidas').raices.some(r => r.replace(/^[=>]/, '').startsWith('ayun')) && A.bfRaicesDe('ayunas')?.raices.includes('=comida'),
        'solo activa: «ayunas» trae la familia de «comidas», y «comidas» no busca «ayunas»');
}

// ---------- 4. Mutante: sin tabla, la capa 3 deja de encontrar ----------
{
    const M = cargar("Object.defineProperty(MedCheckApp, 'BF_FAMILIAS', { get: () => [] });");
    const capa3 = CASOS.filter(([termino]) => !['análisis', 'trombosis', 'potasio'].includes(termino));
    const vivos = capa3.filter(([termino, texto, debe]) => encuentra(M, texto, termino).includes(debe));
    ok(vivos.length === 0, `mutante: con la tabla vacía, las ${capa3.length} familias de la capa 3 no encuentran nada`, JSON.stringify(vivos.map(c => c[0])));
    const capa12 = CASOS.filter(([termino]) => ['análisis', 'trombosis', 'potasio'].includes(termino));
    ok(capa12.every(([termino, texto, debe]) => encuentra(M, texto, termino).includes(debe)),
        'mutante: las capas 1 y 2 no dependen de la tabla (se mantienen solas)');
}

// ---------- Contratos del código ----------
ok(/mark\.bf-hit\.bf-hit-familia\s*\{[^}]*dashed/.test(readFileSync(join(ROOT, 'assets/css/cima-app.css'), 'utf8')), 'contrato: lo de la familia se marca con borde discontinuo');
// Sin recuento desde COLA 32 (20/12): contaba en toda la ficha y obligaba a sumar (80 = 71 + 9).
ok(/modo\('Con su familia'[\s\S]{0,400}modo\('Solo lo escrito'/.test(FUENTE), 'contrato: la barra ofrece «Con su familia» y «Solo lo escrito», tras «Palabras relacionadas»');
ok(/frasesF\.slice\(0, 3\)\.forEach\(\(\[fr, n\]\) => chip\(fr, n, true/.test(FUENTE), 'contrato: las frases de la familia salen en «Palabras relacionadas», marcadas como de la familia');
ok(/if \(nuevo\) \{ q\.value = termino; this\._bf\.vocabDe = null; \}/.test(FUENTE), 'contrato: un término nuevo (Ctrl+F con selección) trae su propia familia, no la anterior');

console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo en verde');
process.exit(fallos ? 1 : 0);
