#!/usr/bin/env node
/**
 * MedCheck — contrato de los niveles de HIGEA (AEMPS) en Farmacogenómica.
 *
 * Nace el 22/12/2026, con la actualización de HIGEA del 18/12. Fija cinco cosas:
 *   1. el nivel va POR BIOMARCADOR: tamoxifeno/CYP2D6 es «útil» aunque su receptor hormonal sea
 *      «requerido», y el filtro mira clase y nivel sobre la misma asociación;
 *   2. el nivel nunca sale sin la frase que lo condiciona («ancestría de origen chino Han…»);
 *   3. un índice que no carga no se pinta como «sin nivel»;
 *   4. la descripción que el Nomenclátor pisó con la nota se repone, y SOLO esa;
 *   5. el ETL se niega a publicar si el color de la celda y su texto no dicen lo mismo, y el de
 *      biomarcadores cuenta los campos de la fuente que no lee.
 *
 * Los niveles concretos se prueban con un índice de fixture: si la AEMPS cambia uno, eso se publica,
 * no se bloquea. Sin Python, el punto 5 sale INCONCLUSO.
 *
 * Uso: node scripts/medcheck-test-higea.mjs
 */
import { fuenteApp } from './lib/cargar-app.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let fallos = 0;
function ok(nombre, cond, detalle = '') {
    if (cond) console.log(`  ok     ${nombre}`);
    else { fallos++; console.log(`  FALLO  ${nombre}${detalle ? `\n         ${String(detalle).slice(0, 400)}` : ''}`); }
}

const nodos = new Map();
const nodo = id => {
    if (!nodos.has(id)) nodos.set(id, { innerHTML: '', dataset: {}, classList: { remove() {}, add() {} }, addEventListener() {}, querySelectorAll: () => [] });
    return nodos.get(id);
};
let red = async () => ({ ok: false, status: 503, json: async () => null });
const App = runInNewContext(`${fuenteApp(ROOT)}\nMedCheckApp;`, {
    document: { addEventListener() {}, getElementById: id => nodo(id), querySelector: () => null, querySelectorAll: () => [] },
    window: { innerWidth: 1280, innerHeight: 800 }, setTimeout() {}, clearTimeout() {}, requestAnimationFrame() {},
    fetch: (...a) => red(...a), btoa: s => Buffer.from(s, 'binary').toString('base64'), unescape, encodeURIComponent,
});
const nueva = () => {
    const a = Object.create(App.prototype);
    a.content = { innerHTML: '', querySelectorAll: () => [] };
    a._wirePgxAiCopy = () => {};
    return a;
};

// ─── 1. El índice publicado ───────────────────────────────────────────────────
console.log('Índice publicado (assets/data/higea-index.json):');
const real = JSON.parse(readFileSync(join(ROOT, 'assets/data/higea-index.json'), 'utf8'));
const entradas = Object.entries(real.indice);
ok(`tiene un tamaño creíble (${entradas.length})`, entradas.length >= 200);
ok('todas las claves son ATC5|BIOMARCADOR normalizado', entradas.every(([k]) => /^[A-Z]\d{2}[A-Z]{2}\d{2}\|[A-Z0-9]*$/.test(k)));
ok('todos los niveles tienen nombre en la app', entradas.every(([, e]) => App.HIGEA_NIVELES[e.nivel]), [...new Set(entradas.map(([, e]) => e.nivel))]);
ok('toda entrada con nota trae también su descripción', entradas.every(([, e]) => !e.notas || e.desc));
ok('los enlaces de referencia son de CIMA o de la EMA', entradas.every(([, e]) => !e.ft || /^https:\/\/(cima\.aemps\.es|www\.ema\.europa\.eu)\//.test(e.ft)));
const declarado = JSON.parse(readFileSync(join(ROOT, 'assets/data/_fuentes.json'), 'utf8')).ficheros['higea-index.json'];
ok('está declarado en _fuentes.json', declarado?.workflow === '.github/workflows/etl-higea.yml');

// ─── 2. Cruce y tarjeta ───────────────────────────────────────────────────────
console.log('\nCruce con el Nomenclátor y tarjeta de la ficha:');
const HAN = 'Antes de iniciar el tratamiento con carbamazepina, se requiere el análisis del alelo HLA-B*15:02 específicamente en personas de ancestría de origen chino Han y tailandés';
const IDX = {
    'L02BA01|CYP2D6': { pa: 'tamoxifeno', nivel: 'III', util: 'Análisis útil por elección de principio activo y dosificación' },
    'L02BA01|ESR1RECEPTORHORMONAL': { pa: 'tamoxifeno', nivel: 'I', util: 'Análisis requerido antes de iniciar el tratamiento' },
    'N03AF01|HLAA': { pa: 'carbamazepina', nivel: 'III', util: 'Análisis útil del alelo HLA-A*31:01 para evitar reacciones adversas' },
    'N03AF01|HLAB': { pa: 'carbamazepina', nivel: 'I', util: HAN, ft: 'https://cima.aemps.es/cima/pdfs/es/ft/62621/FT_62621.html.pdf' },
    'A04AA01|CYP2D6': { pa: 'ondansetrón', nivel: 'IV b', util: 'Test informativo (IV b)' },
    'M01AH01|CYP2C9': {
        pa: 'celecoxib', nivel: 'III', util: 'Análisis útil para dosificación y evitar reacciones adversas',
        desc: '(4.2) Se ha de considerar la reducción a la mitad de la dosis mínima recomendada.',
        notas: 'Información sobre interacciones: precaución al combinar con inhibidores e inductores CYP2C9',
    },
};
const TAMOX = [{ biomarcador: 'CYP2D6', clase: 'Germinal' }, { biomarcador: 'ESR1 (Receptorhormonal)', clase: 'Somático' }];
const CARBA = [{ biomarcador: 'HLA-B', clase: 'Germinal' }, { biomarcador: 'HLA-A', clase: 'Germinal' }];
const app = nueva();
const tarjeta = (biom, atc, idx = IDX) => App._pgxConHigea(biom, atc, idx).map(b => app._renderPgxCard(b));

ok('la clave no depende de espacios ni saltos de línea',
    App._claveBiomarcador('ESR1\n (Receptor hormonal)') === App._claveBiomarcador('ESR1 (Receptorhormonal)')
    && App._claveBiomarcador('MT-ND1\r\nMT-RNR1') === 'MTND1MTRNR1');
const [cyp, esr] = tarjeta(TAMOX, 'L02BA01');
ok('tamoxifeno/CYP2D6 es «Útil (III)», no «Requerido»', cyp.includes('Útil (III)') && !cyp.includes('Requerido'), cyp);
ok('tamoxifeno/receptor hormonal es «Requerido (I)»', esr.includes('Requerido (I)'), esr);
const [hlab] = tarjeta(CARBA, 'N03AF01');
ok('«Requerido» de la carbamazepina va con su condición de ancestría', /Requerido \(I\)<\/strong> [^<]*chino Han y tailandés/.test(hlab), hlab);
ok('la tarjeta enlaza la ficha de la que sale el nivel', hlab.includes('62621') && hlab.includes('ficha de referencia'));
const [onda] = tarjeta([{ biomarcador: 'CYP2D6' }], 'A04AA01');
ok('informativo: no repite «Test informativo (IV b)» detrás del nivel', onda.includes('Informativo (IV b)') && !onda.includes('Test informativo'));
ok('HIGEA no lo recoge → lo dice, sin inventar nivel', tarjeta([{ biomarcador: 'CYP2C9' }], 'M02AA13')[0].includes('HIGEA no lo recoge para este ATC'));
ok('índice sin cargar → ni nivel ni «no lo recoge»', !tarjeta(CARBA, 'N03AF01', null).join('').includes('Nivel HIGEA'));
ok('erratas inequívocas de la fuente corregidas al presentar',
    App._higeaFrase({ util: 'Antes del trtamiento, el ánalisis genético de NUTD15 para la seleción' }) === 'Antes del tratamiento, el análisis genético de NUDT15 para la selección');
const prompt = app._buildPgxAiPrompt('TAMOXIFENO', 'L02BA01', App._pgxConHigea(TAMOX, 'L02BA01', IDX));
ok('el texto para la IA lleva el nivel de cada biomarcador, sin mezclarlos',
    /Biomarcador 1: CYP2D6[\s\S]*?Nivel HIGEA[^\n]*Útil \(III\)[\s\S]*Biomarcador 2: ESR1[\s\S]*?Nivel HIGEA[^\n]*Requerido \(I\)/.test(prompt));

// ─── 3. Descripción pisada por la nota ────────────────────────────────────────
console.log('\nDescripción que el Nomenclátor sustituyó por la nota:');
const NOTA = IDX['M01AH01|CYP2C9'].notas;
const celecoxib = (descripcion, idx = IDX) => App._pgxConHigea([{ biomarcador: 'CYP2C9', descripcion }], 'M01AH01', idx)[0];
const pisada = celecoxib(`${NOTA} \n\n`);
ok('se repone la frase de la ficha y la nota vuelve a su sitio', pisada.descripcion.startsWith('(4.2)') && pisada.notas === NOTA && pisada.descripcionDeHigea);
ok('la tarjeta dice de dónde sale ese texto', app._renderPgxCard(pisada).includes('Texto tomado de HIGEA'));
const bien = celecoxib(IDX['M01AH01|CYP2C9'].desc);
ok('si el Nomenclátor trae la descripción correcta, no se toca', !bien.descripcionDeHigea && !bien.notas);
const otra = celecoxib('(4.4) Un texto nuevo de la AEMPS.');
ok('si trae otro texto, manda el Nomenclátor', !otra.descripcionDeHigea && otra.descripcion.startsWith('(4.4)'));
ok('sin índice, el dato del Nomenclátor pasa intacto', celecoxib(NOTA, null).descripcion === NOTA);

// ─── 4. Vista global ──────────────────────────────────────────────────────────
console.log('\nVista global:');
const ITEMS = [
    { nreg: '1', n: 'TAMOXIFENO', atc: 'L02BA01', biom: TAMOX },
    { nreg: '2', n: 'CARBAMAZEPINA', atc: 'N03AF01', biom: CARBA },
    { nreg: '3', n: 'ONDANSETRON', atc: 'A04AA01', biom: [{ biomarcador: 'CYP2D6', clase: 'Germinal' }] },
    { nreg: '4', n: 'IBUPROFENO GEL', atc: 'M02AA13', biom: [{ biomarcador: 'CYP2C9', clase: 'Germinal' }] },
];
async function vista(respuestaHigea) {
    const a = nueva();
    a.api = { getPgxAll: async () => ({ items: JSON.parse(JSON.stringify(ITEMS)), meta: {} }) };
    red = async () => respuestaHigea;
    await a.renderPharmacogenomics();
    return a;
}
const v = await vista({ ok: true, json: async () => ({ _meta: { fuente_fecha: '2026-12-21' }, indice: IDX }) });
const filtra = estado => {
    v._pgxViewState = { query: '', biomarcador: null, clase: null, nivel: null, groupBy: 'biomarcador', ...estado };
    return v._filterPgxItems().map(m => m.n).join(',');
};
ok('chips en el orden de la AEMPS, con «Sin nivel» al final',
    [...v._pgxNivelCounts.keys()].join() === 'Requerido,Útil,Informativo,Sin nivel', [...v._pgxNivelCounts]);
ok('«Requerido»: tamoxifeno y carbamazepina', filtra({ nivel: 'Requerido' }) === 'TAMOXIFENO,CARBAMAZEPINA', filtra({ nivel: 'Requerido' }));
ok('«Requerido» + «Germinal»: solo carbamazepina (lo requerido del tamoxifeno es del tumor)',
    filtra({ nivel: 'Requerido', clase: 'Germinal' }) === 'CARBAMAZEPINA', filtra({ nivel: 'Requerido', clase: 'Germinal' }));
ok('sin filtros salen todos', filtra({}).split(',').length === 4);
v._pgxAll = Array.from({ length: 9 }, (_, i) => ({ ...v._pgxAll[1], nreg: String(i) }));
filtra({ nivel: 'Requerido' });
v._renderPgxResults();
const lista = nodo('pgx-results').innerHTML;
const grupos = [...lista.matchAll(/pgx-group-name">([^<]+)/g)].map(m => m[1]);
ok('agrupando, la carbamazepina «Requerido» va a HLA-B y no a HLA-A', grupos.join() === 'HLA-B', grupos);
ok('la fila de la lista también lleva la condición', lista.includes('chino Han y tailandés'));
const sinIndice = await vista({ ok: false, status: 503, json: async () => null });
ok('índice caído: aviso y ningún filtro por nivel', sinIndice._pgxNivelCounts.size === 0
    && sinIndice.content.innerHTML.includes('No se han podido cargar los niveles de HIGEA')
    && !sinIndice.content.innerHTML.includes('data-pgx-nivel'));
red = async () => ({ ok: true, json: async () => ({ indice: IDX }) });
ok('índice caído: el siguiente intento vuelve a pedirlo', (await sinIndice._loadHigeaIndex()) === IDX);

// ─── 5. Los dos ETL ───────────────────────────────────────────────────────────
console.log('\nETL (parsers reales):');
const NOMBRES = ['ESR1\n (Receptor hormonal)', 'anomalía citogenética de deleción 5q aislada', 'CLDN 18.2', 'MT-ND1\r\nMT-RNR1', 'HLA-B'];
const FIXTURE = join(ROOT, 'scripts/etl-higea/test_fixture_higea.py');
let py = null;
for (const exe of ['python3', 'python']) {
    const r = spawnSync(exe, ['-X', 'utf8', '-B', FIXTURE], { input: JSON.stringify(NOMBRES), encoding: 'utf8' });
    if (r.error || (r.status !== 0 && /not found|no se encuentra|is not recognized/i.test(r.stderr || ''))) continue;
    py = r;
    break;
}
if (!py) {
    console.log('INCONCLUSO: no hay Python en esta máquina; los parsers de los ETL no se han probado.');
} else if (py.status !== 0) {
    ok('los ETL se importan y leen el libro de prueba', false, (py.stderr || '').trim().split('\n').slice(-4).join(' | '));
} else {
    const r = JSON.parse(py.stdout);
    ok('un libro correcto pasa sin problemas', r.limpio.length === 0, r.limpio);
    ok('una fila con dos ATC entra en los dos, con su nivel y su nota',
        r.doble.every(e => e?.nivel === 'II' && e.notas === 'Una nota' && e.desc === '(4.2) Texto'), JSON.stringify(r.doble));
    ok('sin nota no viaja la descripción (es la del Nomenclátor)', r.sin_nota.nivel === 'III' && !('desc' in r.sin_nota));
    ok('color «útil» con texto «requerido» → no se publica', r.discrepa.some(x => x.includes('el color dice III')), r.discrepa);
    ok('color desconocido → no se publica', r.sin_color.some(x => x.includes('nivel no reconocido')), r.sin_color);
    ok('dos filas para la misma asociación → no se publica', r.repetida.some(x => x.includes('dos filas')), r.repetida);
    ok('libro recortado → no se publica', r.corto.some(x => x.includes('mínimo')), r.corto);
    ok('el ETL de biomarcadores cuenta solo el campo que no conoce', JSON.stringify(r.campos) === '{"evidencia_nueva":1}', JSON.stringify(r.campos));
    ok('dos ediciones iguales → 0 cambios, sin alarma', r.cambio_igual.cambiadas === 0 && !r.cambio_igual.masivo, JSON.stringify(r.cambio_igual));
    ok('unas pocas descripciones retocadas (4 %) → sin alarma', r.cambio_poco.cambiadas === 4 && !r.cambio_poco.masivo, JSON.stringify(r.cambio_poco));
    ok('cambio de golpe como el del 18/12 (22 %) → alarma', r.cambio_golpe.cambiadas === 22 && r.cambio_golpe.masivo, JSON.stringify(r.cambio_golpe));
    ok('la clave del ETL y la del cliente son la misma', NOMBRES.every((n, i) => App._claveBiomarcador(n) === r.clave[i]), JSON.stringify(r.clave));
}

console.log(`\n${fallos === 0 ? 'TODO OK' : `${fallos} FALLO(S)`}\n`);
process.exit(fallos === 0 ? 0 : 1);
