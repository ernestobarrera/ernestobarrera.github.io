#!/usr/bin/env node
/**
 * MedCheck — auditoría de las familias de palabras del buscador de la ficha (COLA 24, 06/12/2026)
 *
 * Las familias se mantienen solas en lo que importa: una palabra nueva que entre en las fichas con
 * una raíz conocida («hepatotoxicidad» con hepat-) se encuentra sin tocar nada. Lo que NO se ve solo
 * es el reverso: que entre una palabra nueva que empiece igual y no sea de la familia (el día que
 * aparezca «epinefrina» bajo nefr-). Esta auditoría lo vigila:
 *
 *  - descarga la ficha técnica de una muestra fija de principios activos habituales en AP (CIMA,
 *    solo lectura; caché en el directorio temporal, o `--corpus=<dir>` con un .txt por ficha);
 *  - para cada familia de `BF_FAMILIAS`, lista las palabras que capta en la muestra;
 *  - compara con `baselines/familias-ficha-baseline.json`, revisado a mano.
 *
 * Salida: 0 = sin palabras nuevas · 1 = palabras nuevas o familias sin revisar (revisar si son
 * falsos amigos: si lo son, `!raíz` en la tabla; si no, `--update-baseline`) · 2 = inconcluso (la
 * muestra no llegó entera: no poder mirar nunca aprueba).
 *
 * Cadencia: con el refresco trimestral de la ontología (docs/medcheck/ontology-refresh.md).
 *
 * Uso: node scripts/medcheck-audit-familias.mjs [--corpus=<dir>] [--update-baseline]
 */
import { fuenteApp } from './lib/cargar-app.mjs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE = join(ROOT, 'scripts', 'baselines', 'familias-ficha-baseline.json');
const args = process.argv.slice(2);
const opt = n => args.find(a => a.startsWith(`--${n}=`))?.split('=').slice(1).join('=');
const ACTUALIZAR = args.includes('--update-baseline');

const sandbox = {
    window: {}, document: { addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] },
    console: { log() {}, warn() {}, error() {} }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: () => Promise.reject(new Error('sin red')), setTimeout, clearTimeout, setInterval, clearInterval,
    Date, Math, JSON, Promise, Map, Set, RegExp, URL, URLSearchParams, String, navigator: { onLine: true }, location: { search: '', href: '' },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(`${fuenteApp(ROOT)}\n;window.__A = MedCheckApp;`, sandbox);
const A = sandbox.window.__A;

// Muestra fija: principios activos habituales en atención primaria. Cambiarla cambia lo que se mide.
const MUESTRA = `metformina enalapril ramipril losartan valsartan amlodipino hidroclorotiazida furosemida espironolactona bisoprolol
atenolol carvedilol digoxina atorvastatina simvastatina rosuvastatina ezetimiba acenocumarol warfarina apixaban rivaroxaban dabigatran
edoxaban clopidogrel acetilsalicilico omeprazol pantoprazol paracetamol ibuprofeno naproxeno diclofenaco metamizol tramadol
tapentadol morfina fentanilo oxicodona pregabalina gabapentina amitriptilina duloxetina sertralina escitalopram citalopram fluoxetina
paroxetina venlafaxina mirtazapina trazodona lorazepam alprazolam diazepam lormetazepam zolpidem quetiapina risperidona olanzapina
haloperidol aripiprazol litio valproico levetiracetam carbamazepina lamotrigina levotiroxina glargina empagliflozina
dapagliflozina sitagliptina semaglutida liraglutida gliclazida prednisona metilprednisolona salbutamol budesonida formoterol
tiotropio montelukast amoxicilina clavulanico azitromicina claritromicina ciprofloxacino levofloxacino doxiciclina cefuroxima
fosfomicina nitrofurantoina aciclovir fluconazol metotrexato alopurinol colchicina tamsulosina finasterida
solifenacina mirabegron donepezilo memantina levodopa alendronico denosumab calcio colecalciferol hierro`.split(/\s+/);
const MINIMO = Math.ceil(MUESTRA.length * 0.9);

const espera = ms => new Promise(r => setTimeout(r, ms));
const get = async u => {
    for (let i = 0; i < 3; i++) {
        try { const r = await fetch(u); if (r.ok) return r.status === 204 ? null : r.json(); } catch { /* reintento */ }
        await espera(800);
    }
    return null;
};

async function corpus() {
    const dir = opt('corpus') || join(tmpdir(), 'medcheck-familias-corpus');
    if (!opt('corpus')) {
        mkdirSync(dir, { recursive: true });
        for (const pa of MUESTRA) {
            const f = join(dir, `${pa}.txt`);
            if (existsSync(f)) continue;
            const l = await get(`https://cima.aemps.es/cima/rest/medicamentos?practiv1=${encodeURIComponent(pa)}&comerc=1`);
            const m = l?.resultados?.find(x => x.docs?.some(d => d.tipo === 1));
            const secs = m && await get(`https://cima.aemps.es/cima/rest/docSegmentado/contenido/1?nregistro=${m.nregistro}`);
            if (Array.isArray(secs)) writeFileSync(f, secs.map(s => String(s.contenido || '')).join('\n'));
            await espera(250);
        }
    }
    return readdirSync(dir).filter(f => f.endsWith('.txt')).map(f => A.bfTextoDeHtml(readFileSync(join(dir, f), 'utf8')));
}

const fichas = await corpus();
if (fichas.length < MINIMO) {
    console.log(`INCONCLUSO: ${fichas.length} fichas de ${MUESTRA.length} (mínimo ${MINIMO}). No se compara nada.`);
    process.exit(2);
}
const texto = fichas.join('\n');
const clave = fam => fam.find(e => e[0] !== '!').replace(/^=/, '');
const ahora = {};
for (const fam of A.BF_FAMILIAS) {
    const r = A.bfRaicesDe(clave(fam));
    if (!r) { ahora[clave(fam)] = null; continue; }
    const fuera = w => r.excluir.some(x => w.startsWith(x));
    ahora[clave(fam)] = [...new Set(A.bfVocabulario(texto, r.raices).map(([w]) => A.bfPlegar(w).f).filter(w => !fuera(w)))].sort();
}

if (ACTUALIZAR) {
    writeFileSync(BASELINE, `${JSON.stringify({ revisado: new Date().toISOString().slice(0, 10), fichas: fichas.length, familias: ahora }, null, 1)}\n`);
    console.log(`Baseline escrito: ${Object.keys(ahora).length} familias, ${fichas.length} fichas.`);
    process.exit(0);
}
const base = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, 'utf8')).familias || {} : {};
let problemas = 0;
for (const [k, palabras] of Object.entries(ahora)) {
    if (palabras === null) { console.log(`✗ ${k}: la familia no se activa con su propia clave (tabla mal formada)`); problemas++; continue; }
    if (!base[k]) { console.log(`✗ ${k}: familia sin revisar (no está en el baseline): ${palabras.join(', ')}`); problemas++; continue; }
    const nuevas = palabras.filter(w => !base[k].includes(w));
    if (nuevas.length) { console.log(`✗ ${k}: palabras nuevas — ¿falsos amigos? ${nuevas.join(', ')}`); problemas++; }
}
for (const k of Object.keys(base)) if (!(k in ahora)) console.log(`· ${k}: en el baseline y ya no en la tabla (informativo)`);
console.log(problemas ? `\n${problemas} familia(s) que revisar (${fichas.length} fichas).` : `\nSin palabras nuevas en ${Object.keys(ahora).length} familias (${fichas.length} fichas).`);
process.exit(problemas ? 1 : 0);
