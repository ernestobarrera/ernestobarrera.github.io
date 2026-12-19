#!/usr/bin/env node
/**
 * MedCheck — test de regresión del matcher clínico (findClinicalDictionaryMatches)
 *
 * Carga la clase REAL de assets/js/cima-api.js en Node (vm + shim de window) con la
 * ontología real del repo, y verifica la doctrina de ranking del buscador:
 *
 *   100  término exacto            → ejecuta
 *    80  prefijo de palabra del término → ejecuta
 *    70  sinónimo curado           → ejecuta
 *    60  subcadena interior        → SOLO sugerencia (autocomplete); jamás en búsqueda real
 *
 * Caso emblemático: "presión" ejecutaba depresión (subcadena, 80) por delante de
 * hipertensión y glaucoma (sinónimos curados, 70).
 *
 * Uso: node scripts/medcheck-test-matcher.mjs
 * Salida: exit 0 si toda la matriz pasa; exit 1 con el detalle de cada fallo.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// --- Cargar la clase real con un window/fetch mínimos (la precarga de ontología falla
// --- en abierto por diseño; aquí la inyectamos directamente desde el JSON del repo).
const sandbox = {
    window: {},
    console: { log() {}, warn() {}, error() {} },
    fetch: () => Promise.reject(new Error('sin red en tests')),
    setTimeout, clearTimeout, Date, Math, JSON, Promise, Map, Set, RegExp,
    AbortController: class { constructor() { this.signal = null; } abort() {} },
    navigator: {},
};
vm.createContext(sandbox);
const src = readFileSync(join(ROOT, 'assets/js/cima-api.js'), 'utf8');
vm.runInContext(src + '\n;window.__CimaAPIClass = CimaAPI;', sandbox, { filename: 'cima-api.js' });

const CimaAPI = sandbox.window.__CimaAPIClass;
const api = sandbox.window.cimaAPI;
const terms = JSON.parse(readFileSync(join(ROOT, 'assets/data/clinical-ontology.json'), 'utf8')).terms;
CimaAPI.CLINICAL_DICTIONARY = terms;
api._clinicalOntologyLoaded = true;

// Misma normalización que aplica searchByIndication antes de llamar al matcher.
const norm = (q) => q.toLowerCase().trim().normalize('NFD').replace(/[̀-ͯ]/g, '');
const real = (q) => api.findClinicalDictionaryMatches(norm(q));
const sug = (q) => api.findClinicalDictionaryMatches(norm(q), { suggest: true });

let failures = 0;
function check(name, cond, detail) {
    if (cond) {
        console.log(`✓ ${name}`);
    } else {
        failures += 1;
        console.log(`✗ ${name}${detail ? ` — ${detail}` : ''}`);
    }
}
const top = (ms) => (ms[0] ? `${ms[0].term}=${ms[0].score}` : '(vacío)');
const has = (ms, t) => ms.some((m) => m.term === t);

// --- Matriz de casos (búsqueda real: lo que ejecuta searchByIndication con matches[0]) ---
let r = real('depresión');
check('real "depresión" → depresión (100)', r[0]?.term === 'depresión' && r[0]?.score === 100, top(r));

r = real('depre');
check('real "depre" → depresión (prefijo de palabra, 80)', r[0]?.term === 'depresión' && r[0]?.score === 80, top(r));

r = real('presión');
check('real "presión" NO contiene depresión', !has(r, 'depresión'), JSON.stringify(r.map((m) => m.term)));
check('real "presión" ofrece hipertensión y glaucoma (70)',
    has(r, 'hipertensión') && has(r, 'glaucoma') && r.every((m) => m.score === 70),
    JSON.stringify(r.map((m) => `${m.term}=${m.score}`)));

r = real('presión alta');
check('real "presión alta" → hipertensión', r[0]?.term === 'hipertensión', top(r));

r = real('presión intraocular');
check('real "presión intraocular" → glaucoma', r[0]?.term === 'glaucoma', top(r));

r = real('micosis');
check('real "micosis" → candidiasis (sinónimo curado), no onicomicosis',
    r[0]?.term === 'candidiasis' && !has(r, 'onicomicosis'), JSON.stringify(r.map((m) => `${m.term}=${m.score}`)));

// --- Autocomplete: la subcadena interior sobrevive como sugerencia degradada ---
let s = sug('presión');
{
    const dep = s.find((m) => m.term === 'depresión');
    const first70 = s.findIndex((m) => m.score === 70);
    const depIdx = s.findIndex((m) => m.term === 'depresión');
    check('suggest "presión" mantiene depresión como sugerencia (60), tras los sinónimos (70)',
        dep?.score === 60 && first70 !== -1 && depIdx > first70,
        JSON.stringify(s.map((m) => `${m.term}=${m.score}`)));
}
s = sug('micosis');
check('suggest "micosis": candidiasis (70) por delante de onicomicosis (60)',
    s.findIndex((m) => m.term === 'candidiasis') < s.findIndex((m) => m.term === 'onicomicosis') &&
    s.find((m) => m.term === 'onicomicosis')?.score === 60,
    JSON.stringify(s.map((m) => `${m.term}=${m.score}`)));

// --- Entradas de modalidad por prefijo ATC (2026-09-05) ---
// La entrada de L01XL se titula con el concepto del ATC, NO con "CAR-T": el prefijo incluye
// L01XL02 (virus oncolítico) y L01XL09 (linfocitos T anti-VEB), que no son CAR-T. Eso hace que el
// rótulo no pueda volverse falso, pero deja la DESCUBRIBILIDAD colgando de los sinónimos: si
// alguien los recorta, "car-t" deja de llegar a ningún sitio y nada más lo notaría.
const TGC = 'terapia génica y celular antineoplásica';
r = real('car-t');
check('real "car-t" → terapia génica y celular (sinónimo, 70)', r[0]?.term === TGC && r[0]?.score === 70, top(r));

r = real('CAR T');
check('real "CAR T" → misma entrada (mayúsculas y guion son lo mismo)', r[0]?.term === TGC, top(r));

r = real('kymriah');
check('real "kymriah" → misma entrada (marca como sinónimo)', r[0]?.term === TGC, top(r));

s = sug('cart');
check('suggest "cart" propone la entrada (autocomplete desde 4 letras)', has(s, TGC), top(s));

r = real('anticuerpos monoclonales');
check('real "anticuerpos monoclonales" → término exacto (100)',
    r[0]?.term === 'anticuerpos monoclonales' && r[0]?.score === 100, top(r));

r = real('policlonales');
check('real "policlonales" → inmunoglobulinas (la contrapartida policlonal)',
    r[0]?.term === 'inmunoglobulinas' && r[0]?.score === 70, top(r));

// --- Invariantes estructurales sobre TODA la ontología ---
// 1. Cada término se encuentra a sí mismo como top con 100.
let selfTopFails = 0;
for (const t of Object.keys(terms)) {
    const m = real(t);
    if (m[0]?.term !== t || m[0]?.score !== 100) selfTopFails += 1;
}
check(`invariante: cada término se resuelve a sí mismo (${Object.keys(terms).length} términos)`, selfTopFails === 0,
    `${selfTopFails} fallos`);

// 2. Barrido de subcadenas interiores: en búsqueda real nunca aparece score < 70
//    (la rama de subcadena es la única fuente de 60; si aparece, ejecutaría en silencio).
let sweepQueries = 0;
let sweepFails = [];
for (const t of Object.keys(terms)) {
    const nt = norm(t).replace(/-/g, ' ');
    for (let start = 1; start + 4 <= nt.length; start += 1) {
        for (const len of [4, 6, 8]) {
            if (start + len > nt.length) continue;
            const q = nt.slice(start, start + len).trim();
            if (q.length < 4) continue;
            sweepQueries += 1;
            const m = real(q);
            if (m.some((x) => x.score < 70)) sweepFails.push(`${q}→${top(m)}`);
        }
    }
}
check(`invariante: ninguna subcadena interior ejecuta en búsqueda real (${sweepQueries} queries)`,
    sweepFails.length === 0, sweepFails.slice(0, 5).join('; '));

// --- Resolutor de candidatos (desambiguación): empates con planes distintos nunca ejecutan ---
// Se le pasa el conjunto suggest, igual que hace searchByIndication: al preguntar (no ejecutar)
// la pantalla debe ofrecer lo mismo que el autocomplete.
const resolve = (q) => api.resolveIndicationCandidates(real(q), sug(q));

let res = resolve('presión');
check('resolver "presión" → ambiguous, con hipertensión y glaucoma primero',
    res.mode === 'ambiguous' &&
    res.candidates[0]?.term === 'glaucoma' && res.candidates[1]?.term === 'hipertensión',
    JSON.stringify(res.candidates?.map((c) => `${c.term}=${c.score}`) ?? res.mode));
// Coherencia total con el autocomplete (decisión de Ernesto, 2026-07-23): la subcadena interior
// también se ofrece, pero SIEMPRE por detrás de los sinónimos curados y solo como elección
// explícita — nunca ejecutándose sola, que es lo que la doctrina impide.
check('resolver "presión" ofrece depresión al final (subcadena 60, nunca la primera)',
    res.candidates.some((c) => c.term === 'depresión' && c.score === 60) &&
    res.candidates.findIndex((c) => c.term === 'depresión') === res.candidates.length - 1,
    JSON.stringify(res.candidates?.map((c) => `${c.term}=${c.score}`)));

res = resolve('insuficiencia');
check('resolver "insuficiencia" → ambiguous (cardiaca | venosa)',
    res.mode === 'ambiguous' && res.candidates.some((c) => c.term === 'insuficiencia cardiaca') &&
    res.candidates.some((c) => c.term === 'insuficiencia venosa'),
    JSON.stringify(res.candidates?.map((c) => c.term) ?? res.mode));
// Coherencia con el autocomplete: la pantalla de elección no puede ofrecer MENOS lecturas que
// las que el usuario acaba de ver al teclear (fallo detectado en uso real, 2026-07-23).
{
    const ofrecidos = new Set(res.candidates.map((c) => c.term));
    const autocompletados = sug('insuficiencia').map((m) => m.term);
    check('resolver "insuficiencia" ofrece TODO lo del autocomplete (pancreática y ERC incluidas)',
        autocompletados.every((t) => ofrecidos.has(t)) &&
        ofrecidos.has('insuficiencia pancreática') && ofrecidos.has('enfermedad renal crónica'),
        `ofrecidos=${JSON.stringify([...ofrecidos])} autocomplete=${JSON.stringify(autocompletados)}`);
}

// Invariante de coherencia: para CUALQUIER query ambigua, la pantalla de elección ofrece
// exactamente el mismo conjunto que el autocomplete del diccionario clínico. Sin excepciones.
{
    const fallos = [];
    const battery = [...Object.keys(terms), 'presión', 'insuficiencia', 'tiroidismo', 'anti', 'micosis'];
    for (const q of battery) {
        const r = api.resolveIndicationCandidates(real(q), sug(q));
        if (r.mode !== 'ambiguous') continue;
        const ofrecidos = r.candidates.map((c) => c.term).sort().join('|');
        const autocomplete = sug(q).map((m) => m.term).sort().join('|');
        if (ofrecidos !== autocomplete) fallos.push(q);
    }
    check(`invariante: elección ≡ autocomplete en toda query ambigua (${battery.length} queries)`,
        fallos.length === 0, fallos.slice(0, 5).join(', '));
}

res = resolve('micosis');
check('resolver "micosis" → execute candidiasis (sin empate)',
    res.mode === 'execute' && res.match.term === 'candidiasis', res.mode);
// La subcadena interior (60) se OFRECE pero no cuenta como plan competidor: onicomicosis aparece
// en el autocomplete pero no debe forzar a preguntar cuando "micosis" es un sinónimo curado.
check('resolver "micosis" ofrece onicomicosis pero no por ello pregunta',
    has(sug('micosis'), 'onicomicosis') && res.mode === 'execute',
    JSON.stringify(sug('micosis').map((m) => `${m.term}=${m.score}`)));

// --- Autoejecución de prefijos multi-lectura (revisión cruzada Codex 2026-07-24) ---
// La decisión ejecutar-vs-preguntar se toma sobre el conjunto VISIBLE, no sobre el real: un único
// líder no-exact NO puede autoejecutar si el autocomplete ofrece otras lecturas del mismo prefijo.
res = resolve('anti');
check('resolver "anti" → ambiguous (NO autoejecuta anticoncepción)',
    res.mode === 'ambiguous' && res.candidates.some((c) => c.term === 'anticoncepción'),
    `${res.mode}${res.mode === 'execute' ? ' ' + res.match.term : ''}`);
check('resolver "anti" ofrece las lecturas exact del autocomplete (anti-tnf, antibióticos...)',
    res.mode === 'ambiguous' && has(res.candidates, 'anti-tnf') && has(res.candidates, 'antibióticos'),
    JSON.stringify(res.candidates?.map((c) => c.term) ?? res.mode));

res = resolve('pulmonar');
check('resolver "pulmonar" → ambiguous (NO autoejecuta trombosis)',
    res.mode === 'ambiguous' && has(res.candidates, 'fibrosis pulmonar') &&
    has(res.candidates, 'hipertensión pulmonar'),
    `${res.mode}${res.mode === 'execute' ? ' ' + res.match.term : ''}`);

res = resolve('depresión');
check('resolver "depresión" → execute (exacto nunca es ambiguo)',
    res.mode === 'execute' && res.match.term === 'depresión', res.mode);

check('resolver sin matches → none', api.resolveIndicationCandidates([]).mode === 'none');

// --- Independencia del orden del JSON: original vs invertida vs barajada (semilla fija) ---
{
    const battery = [
        ...Object.keys(terms),
        'presión', 'presión alta', 'micosis', 'depre', 'insuficiencia', 'anti', 'tiroidismo',
    ];
    const snapshot = () => battery.map((q) => JSON.stringify([
        real(q).map((m) => [m.term, m.score]),
        sug(q).map((m) => [m.term, m.score]),
        api.resolveIndicationCandidates(real(q)).mode,
    ])).join('\n');

    const original = snapshot();

    const entries = Object.entries(terms);
    CimaAPI.CLINICAL_DICTIONARY = Object.fromEntries([...entries].reverse());
    const reversed = snapshot();

    // Barajado determinista (LCG con semilla fija) para no depender de Math.random.
    let seed = 20260723;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const shuffled = [...entries];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
        const j = Math.floor(rand() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    CimaAPI.CLINICAL_DICTIONARY = Object.fromEntries(shuffled);
    const random = snapshot();

    CimaAPI.CLINICAL_DICTIONARY = terms; // restaurar

    check(`invariante: resultado idéntico con ontología original, invertida y barajada (${battery.length} queries)`,
        original === reversed && original === random,
        original !== reversed ? 'difiere invertida' : 'difiere barajada');
}

// --- watchSubstances no interviene en el matching (2026-10-17) ---
// Es la lista que vigila el guardián ontología-ATC. Si el matcher la leyera, teclear «fingolimod»
// devolvería la entrada de esclerosis múltiple: un efecto de producto que nadie ha decidido.
{
    const vigiladas = [...new Set(Object.values(terms).flatMap((e) => e.watchSubstances || []))];
    const snapshot = () => [...vigiladas, ...Object.keys(terms)].map((q) => JSON.stringify([
        real(q).map((m) => [m.term, m.score]),
        sug(q).map((m) => [m.term, m.score]),
    ])).join('\n');
    const con = snapshot();
    CimaAPI.CLINICAL_DICTIONARY = Object.fromEntries(Object.entries(terms).map(([t, e]) => {
        const { watchSubstances, ...resto } = e;
        return [t, resto];
    }));
    const sin = snapshot();
    CimaAPI.CLINICAL_DICTIONARY = terms; // restaurar
    check(`watchSubstances no cambia ninguna búsqueda (${vigiladas.length} vigiladas + todos los términos)`,
        vigiladas.length > 0 && con === sin, vigiladas.length ? 'difiere' : 'no hay vigiladas en la ontología');
    check('«fingolimod» (solo vigilado) no ejecuta esclerosis múltiple',
        !real('fingolimod').some((m) => m.term === 'esclerosis múltiple'), top(real('fingolimod')));
}

// --- Ampliación del 21/11/2026: indicaciones frecuentes que no llegaban a ninguna entrada ---
// Cada caso es una consulta que antes no casaba con nada (o casaba mal: «dependencia de opioides»
// caía en el grupo ATC de los OPIOIDES) y el código que su lista tiene que traer. Si alguien quita
// el sinónimo o el código, la consulta vuelve a quedarse sin respuesta en silencio.
{
    const resolver = (q) => api.resolveIndicationCandidates(real(q), sug(q));
    const ejecuta = (q, termino, codigo) => {
        const r = resolver(q);
        const atc = r.mode === 'execute' ? [].concat(r.match.atc) : [];
        check(`ampliación: «${q}» → ${termino}${codigo ? ` (con ${codigo})` : ''}`,
            r.mode === 'execute' && r.match.term === termino && (!codigo || atc.includes(codigo)),
            r.mode === 'execute' ? `${r.match.term} [${atc.join(',')}]` : r.mode);
    };
    const pregunta = (q, esperados) => {
        const r = resolver(q);
        const ofrecidos = r.mode === 'ambiguous' ? r.candidates.map((c) => c.term) : [];
        check(`ampliación: «${q}» pregunta entre ${esperados.join(' y ')}`,
            r.mode === 'ambiguous' && esperados.every((t) => ofrecidos.includes(t)),
            r.mode === 'ambiguous' ? ofrecidos.join(' | ') : (r.match?.term || r.mode));
    };
    ejecuta('lumbalgia', 'dolor musculoesquelético', 'M01A');
    ejecuta('angina', 'angina', 'C01EB18');
    ejecuta('osteoporosis', 'osteoporosis', 'H05AA02');
    ejecuta('anillo vaginal', 'anticoncepción', 'G02BB01');
    ejecuta('sequedad vaginal', 'menopausia', 'G03XX01');
    ejecuta('vrs', 'vacuna virus respiratorio sincitial', 'J06BD08');
    ejecuta('bronquiolitis', 'vacuna virus respiratorio sincitial', 'J06BD10');
    ejecuta('dependencia de opioides', 'dependencia de opioides', 'N07BC');
    ejecuta('trastorno por uso de opioides', 'dependencia de opioides', 'N07BC');
    ejecuta('piernas inquietas', 'piernas inquietas', 'N04BC05');
    ejecuta('trombosis venosa profunda', 'trombosis', 'B01AF');
    ejecuta('oseltamivir', 'antivirales para la gripe', 'J05AH');
    ejecuta('deshidratación', 'rehidratación oral', 'A07CA');
    ejecuta('sífilis', 'infecciones de transmisión sexual', 'J01CE08');
    pregunta('gripe', ['antivirales para la gripe', 'vacuna gripe']);
    pregunta('covid', ['antivirales para la covid-19', 'vacuna COVID-19']);
    pregunta('infarto', ['cardiopatía isquémica', 'ictus']);
    pregunta('temblor', ['temblor esencial', 'parkinson']);
    // Las ampliaciones no pueden robar la lectura de «presión» ni la de los atajos
    check('ampliación: «presión» sigue sin ofrecer heridas (úlceras «por presión»)',
        !sug('presión').some((m) => m.term === 'heridas'), sug('presión').map((m) => m.term).join(' | '));
}

// --- Sondeo del 18/12/2026: consultas típicas de AP que no devolvían nada ---
// La ficha técnica y la RAE escriben «posherpética», sin t; la ontología solo tenía «postherpética».
// Los negativos fijan los efectos colaterales que se descartaron al construirlo: un sinónimo con una
// palabra genérica («estado febril», «náuseas por quimioterapia») ejecutaba en silencio con una sola.
{
    const resolver = (q) => api.resolveIndicationCandidates(real(q), sug(q));
    const ejecuta = (q, termino) => {
        const r = resolver(q);
        check(`sondeo AP: «${q}» → ${termino}`, r.mode === 'execute' && r.match.term === termino,
            r.mode === 'execute' ? r.match.term : r.mode);
    };
    const noEjecuta = (q, termino) => {
        const r = resolver(q);
        check(`sondeo AP: «${q}» NO ejecuta ${termino} sin preguntar`, !(r.mode === 'execute' && r.match.term === termino),
            r.mode === 'execute' ? r.match.term : r.mode);
    };
    for (const q of ['neuralgia posherpética', 'posherpética', 'neuralgia post-herpética', 'post herpética',
        'neuralgia postherpética', 'neuralgia postzostérica']) ejecuta(q, 'dolor neuropático');
    for (const q of ['fiebre', 'antitérmicos', 'antipiréticos', 'febril']) ejecuta(q, 'fiebre');
    ejecuta('fiebre amarilla', 'vacuna fiebre amarilla');
    for (const q of ['diabetes tipo 2', 'diabetes mellitus', 'dm2']) ejecuta(q, 'diabetes');
    for (const q of ['diabetes tipo 1', 'dm1']) ejecuta(q, 'diabetes tipo 1');
    ejecuta('diabetes', 'diabetes');
    ejecuta('dependencia del alcohol', 'dependencia del alcohol');
    ejecuta('alcoholismo', 'dependencia del alcohol');
    ejecuta('enfermedad de crohn', 'enfermedad inflamatoria intestinal');
    ejecuta('candidiasis vaginal', 'candidiasis');
    ejecuta('hipertrigliceridemia', 'dislipemia');
    ejecuta('anticoncepción de urgencia', 'anticoncepción');
    noEjecuta('estado', 'fiebre');
    noEjecuta('quimioterapia', 'náuseas');
    noEjecuta('herpética', 'dolor neuropático');
    // «NPH» es también la insulina NPH: no se asigna a la neuralgia.
    check('sondeo AP: «NPH» no ejecuta dolor neuropático', resolver('NPH').mode !== 'execute', resolver('NPH').mode);
}

// --- COLA 30 (e), 19/12/2026: indicaciones de AP que no tenían entrada ---
// Los negativos fijan lo que se corrigió al construirlas: con sinónimos de varias palabras, una
// palabra suelta («secreción», «inadecuada», «estimulante», «falta») ejecutaba la entrada en
// silencio; hiponatremia y caquexia pasan a matchMode exact.
{
    const resolver = (q) => api.resolveIndicationCandidates(real(q), sug(q));
    const ejecuta = (q, termino) => {
        const r = resolver(q);
        check(`COLA 30 e: «${q}» → ${termino}`, r.mode === 'execute' && r.match.term === termino,
            r.mode === 'execute' ? r.match.term : r.mode);
    };
    const noEjecuta = (q) => {
        const r = resolver(q);
        check(`COLA 30 e: «${q}» no ejecuta nada sin preguntar`, r.mode !== 'execute',
            r.mode === 'execute' ? r.match.term : r.mode);
    };
    for (const q of ['helicobacter', 'helicobacter pylori', 'h. pylori', 'pylori', 'erradicación de helicobacter pylori',
        'infección por helicobacter']) ejecuta(q, 'helicobacter pylori');
    for (const q of ['cinetosis', 'mareo cinético', 'mareo del viaje', 'mareo en barco', 'chiclida']) ejecuta(q, 'cinetosis');
    for (const q of ['insuficiencia suprarrenal', 'enfermedad de addison', 'addison', 'insuficiencia adrenal',
        'crisis suprarrenal']) ejecuta(q, 'insuficiencia suprarrenal');
    for (const q of ['eyaculación precoz', 'eyaculación prematura', 'dapoxetina']) ejecuta(q, 'eyaculación precoz');
    for (const q of ['hiponatremia', 'siadh', 'sihad', 'secreción inadecuada de ADH']) ejecuta(q, 'hiponatremia');
    for (const q of ['caquexia', 'anorexia', 'pérdida de apetito', 'falta de apetito', 'inapetencia',
        'estimulante del apetito', 'megestrol']) ejecuta(q, 'caquexia');
    for (const q of ['tricomoniasis', 'trichomonas', 'tricomonas', 'trichomonas vaginalis']) ejecuta(q, 'tricomoniasis');
    for (const q of ['secreción', 'inadecuada', 'estimulante', 'estimulantes', 'falta', 'pérdida', 'mareo',
        'insuficiencia', 'crisis', 'hormona', 'anorexia nerviosa']) noEjecuta(q);
}

// --- Resumen ---
if (failures > 0) {
    console.log(`\n${failures} caso(s) en rojo.`);
    process.exit(1);
}
console.log('\nMatriz completa en verde.');
