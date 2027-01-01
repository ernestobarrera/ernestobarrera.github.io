#!/usr/bin/env node
/**
 * MedCheck — la pestaña «Preguntas» de analytics.html (01/01/2027)
 *
 * Esa pestaña prepara un texto con cifras de uso para pegarlo en una IA de fuera. Dos cosas pueden
 * ir mal sin que se note: que salga algo que no debía salir, y que la página vea un patrón donde
 * solo hay una tarde de pruebas o una semana corta. Aquí se ejecuta la página con datos inventados:
 *
 *   1. Nada escrito en el buscador, ninguna fecha de uso, ningún número de registro y ninguna
 *      situación del paciente llegan al texto. Los principios activos, solo si se piden.
 *   2. Un día con cien fichas no convierte un grupo en tema que vuelve.
 *   3. Con pocos días no se llama silencio a lo que es casualidad.
 *   4. Un cero no se presenta como falta de uso antes de cuatro semanas midiendo.
 *   5. Los datos no van en la dirección web, y los botones llevan el texto que se ve.
 *
 * QUÉ NO PRUEBA: que la respuesta de la IA sea buena.
 *
 * Uso: node scripts/medcheck-test-analitica-preguntas.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGINA = readFileSync(join(RAIZ, 'analytics.html'), 'utf8');
let fallos = 0;
const ok = (nombre, cond, detalle) => {
  if (cond) { console.log(`  ok    ${nombre}`); return; }
  fallos++;
  console.log(`  FALLO ${nombre}${detalle ? ` — ${detalle}` : ''}`);
};

// ─── La página, con un portapapeles y un window.open que se dejan mirar ───────────────────────
const nodos = new Map(), copiado = [], abierto = [];
let copiaFalla = false;
const nodo = (id = '') => ({
  id, innerHTML: '', textContent: '', value: '', style: {}, dataset: {}, oyentes: {}, classList: { add() {}, remove() {}, toggle() {} },
  addEventListener(t, f) { this.oyentes[t] = f; }, setAttribute() {}, append() {}, focus() {}, select() { this.seleccionado = true; },
  closest() { return (this.detalles ||= {}); }, querySelectorAll: () => [], querySelector: () => null,
});
const el = id => nodos.get(id) || nodos.set(id, nodo(id)).get(id);
let botones = [];
const caja = {
  document: { getElementById: el, querySelectorAll: s => (s === '[data-ia]' ? botones : []), addEventListener() {}, createElement: nodo, documentElement: {}, body: nodo() },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, addEventListener() {}, setTimeout() {}, console, URL, Intl,
  navigator: { clipboard: { writeText: t => { copiado.push(t); return copiaFalla ? Promise.reject(new Error('no')) : Promise.resolve(); } } },
};
caja.window = { open: u => abierto.push(u) };
vm.createContext(caja);
vm.runInContext(`${PAGINA.slice(PAGINA.lastIndexOf('<script>') + 8, PAGINA.lastIndexOf('</script>'))}
;globalThis.P = { resumirFichas, textoParaIA, renderPregunta, renderAreas, initPreguntas, PREGUNTAS, DESTINOS_IA, USO_NUEVO_DESDE, MES_MEDIDO, catalogo: c => { CATALOGO = c; }, reloj: f => { Date.now = f; } };`, caja);
const P = caja.P;

// ─── Datos inventados ─────────────────────────────────────────────────────────────────────────
const atc = { 90001: 'A10BJ06', 90002: 'B01AF02', 90003: 'N02BE01' };
const arbol = {
  A10: { n: 'DIABETES', niv: 2, dhd: 100 }, B01: { n: 'ANTITROMBOTICOS', niv: 2, dhd: 80 }, N02: { n: 'ANALGESICOS', niv: 2, dhd: 80 },
  C08: { n: 'CALCIO', niv: 2, dhd: 60 }, V99: { n: 'RARO', niv: 2, dhd: 1 }, A10BJ06: { n: 'Semaglutida', niv: 5, dhd: 9 },
};
const dia = i => new Date(Date.UTC(2027, 2, 1 + i)).toISOString().slice(0, 10);
const ficha = (nregistro, d, pestanas = 'modal-info,modal-posology') => ({ nregistro: String(nregistro), dia: dia(d), pestanas });
const fichas = [
  ...Array.from({ length: 20 }, (_, d) => ficha(90001, d)), // vuelve veinte días
  ...Array.from({ length: 60 }, () => ficha(90002, 21)), // una tarde de pruebas
  ficha(90003, 2), ficha(12345, 3),
];
const SECRETO = 'paciente juan perez';
const DATOS = {
  periodo_dias: 90, fichas, uso: { fichas_dia: fichas.length }, navegadores: { distintos: 2, desde: '2027-01-01' },
  top_terminos: [{ termino: SECRETO, tipo_busqueda: 'nombre', consultas: 9 }], recurrentes: [{ termino: SECRETO, tipo_busqueda: 'nombre', consultas: 9, dias_distintos: 5 }],
  top_por_vista: [{ vista: 'buscar', termino: SECRETO, tipo_busqueda: 'nombre', consultas: 9 }], sin_resultado_terms: [{ termino: SECRETO, intentos: 3 }],
  contexto_terminos: { embarazo: [{ termino: '90001', tipo_busqueda: 'ui_modal_tab', consultas: 9 }] }, por_contexto: { embarazo: 9 },
  pestanas: [{ vista: 'modal-posology', aperturas: 9, fichas_dia: 8, dias: 3 }],
  ui_eventos: [{ evento: 'buscar', valor: 'lista', n: 8, dias: 3 }, { evento: 'buscar', valor: 'nada', n: 2, dias: 2 }, { evento: 'errata', valor: 'vista', n: 4, dias: 2 }, { evento: 'guia_inicio', valor: 'core', n: 3, dias: 2 }],
};
P.catalogo({ atc, arbol });
const r = P.resumirFichas(DATOS), ids = Object.keys(P.PREGUNTAS);

console.log('Qué sale en el texto');
for (const id of ids) for (const con of [false, true]) {
  const t = P.textoParaIA(id, DATOS, r, con), n = `${id}${con ? ' con principios activos' : ''}`;
  ok(`${n}: nada de lo escrito en el buscador`, !t.toLowerCase().includes('juan'));
  ok(`${n}: ningún número de registro ni fecha de uso`, !/9000\d|12345/.test(t) && !/2027-0|\/2027/.test(id === 'mejora' ? t.replace(/desde el 1\/1\/2027|Hasta el \d+\/\d+\/2027/g, '') : t), t.match(/9000\d|2027-0[34]\S*/)?.[0]);
  ok(`${n}: ninguna situación del paciente`, !/embarazo|lactancia|insuficiencia renal/i.test(t));
  ok(`${n}: sin huecos ni marcas de la página`, !/undefined|NaN|null|\[object|<strong|&amp;/.test(t));
  ok(`${n}: lleva las cautelas y qué se pide`, t.includes('CUÁNTO SE PUEDE CREER') && t.includes('QUÉ NECESITO'));
  ok(`${n}: los principios activos solo si se piden`, t.includes('Semaglutida') === (con && id === 'tema'));
}
ok('la autoprueba caza una fuga', P.textoParaIA('mejora', { ...DATOS, pestanas: [{ vista: SECRETO, fichas_dia: 1 }] }, r).includes('juan'));

console.log('Qué cuenta como patrón');
ok('un grupo que vuelve veinte días va primero', r.grupos[0].cod === 'A10' && r.grupos[0].dias === 20, JSON.stringify(r.grupos[0]));
const tarde = r.grupos.find(g => g.cod === 'B01');
ok('sesenta fichas en un día son un día, y cero sin los más activos', tarde.fichas === 60 && tarde.dias === 1 && tarde.sinFuertes === 0, JSON.stringify(tarde));
ok('ese grupo no se ofrece como tema', P.PREGUNTAS.tema.ve(r, DATOS).every(x => !x.includes('Antitrombóticos')));
{
  const solo = { ...DATOS, fichas: fichas.filter(f => f.nregistro === '90002') }, rt = P.resumirFichas(solo);
  ok('si solo hubo una tarde de pruebas, no hay tema: es pronto', P.renderPregunta('tema', solo, rt).includes('Es pronto'));
}
ok('un medicamento sin grupo conocido no se pierde en silencio', r.total - r.conGrupo === 1 && P.renderAreas(DATOS).includes('1 ficha queda fuera'));
ok('la pestaña que se abre sola no se presenta como la más vista', r.grupos[0].pestanas.every(p => p.vista !== 'modal-info'));
ok('silencio: los muy recetados que casi no se abren, y no el que apenas se receta', r.callados.map(g => g.cod).join() === 'C08,N02', JSON.stringify(r.callados));
ok('silencio: con bastantes días se enseña', P.PREGUNTAS.silencio.listo(r, DATOS));
const semana = { ...DATOS, fichas: fichas.filter(f => f.dia < dia(7)).concat(Array.from({ length: 60 }, () => ficha(90002, 6))) }, rs = P.resumirFichas(semana);
ok('silencio: en una semana no, aunque haya muchas fichas', rs.callados.length > 0 && !P.PREGUNTAS.silencio.listo(rs, semana) && !/<strong>Calcio/.test(P.renderPregunta('silencio', semana, rs)));
const nada = P.resumirFichas({ periodo_dias: 30 });
ok('sin datos se dice que es pronto y no falla', ids.every(id => P.renderPregunta(id, { periodo_dias: 30 }, nada).includes('tarjeta')) && P.renderPregunta('tema', {}, nada).includes('Es pronto'));

ok('sin datos para la pregunta no se ofrece el botón', !P.renderPregunta('silencio', semana, rs).includes('data-ia=') && !P.renderPregunta('tema', {}, nada).includes('data-ia=') && P.renderPregunta('silencio', DATOS, r).includes('data-ia='));
{
  // El primero por días pierde tres al quitar los más activos; el segundo aguanta. Hay tema.
  const f = [...[0, 1, 2].flatMap(d => Array.from({ length: 9 }, () => ficha(90002, d))), ...[3, 4, 5].map(d => ficha(90002, d)), ...[6, 7, 8, 9, 10].map(d => ficha(90001, d))], rg = P.resumirFichas({ fichas: f });
  ok('un grupo que aguanta no se pierde porque vaya segundo', rg.grupos[0].sinFuertes === 3 && P.PREGUNTAS.tema.listo(rg) && P.PREGUNTAS.tema.ve(rg, {})[0].includes('Antidiabéticos'), JSON.stringify(rg.grupos));
}

console.log('Un cero antes de tiempo');
const real = Date.now;
P.reloj(() => P.USO_NUEVO_DESDE + 10 * 864e5);
ok('a los diez días: es pronto y no se listan funciones sin usar', P.renderPregunta('mejora', DATOS, r).includes('Es pronto') && !P.renderPregunta('mejora', DATOS, r).includes('sin usos registrados'));
ok('y el texto también lo advierte', P.textoParaIA('mejora', DATOS, r).includes('Los datos son escasos'));
P.reloj(() => P.USO_NUEVO_DESDE + (P.MES_MEDIDO + 1) * 864e5);
ok('pasado el mes, sí', !P.renderPregunta('mejora', DATOS, r).includes('Es pronto') && P.renderPregunta('mejora', DATOS, r).includes('sin usos registrados'));
ok('pasado el mes, pero mirando siete días, sigue siendo pronto', P.renderPregunta('mejora', { ...DATOS, periodo_dias: 7 }, r).includes('Elige 30 o 90') && !P.renderPregunta('mejora', { ...DATOS, periodo_dias: 7 }, r).includes('sin usos registrados'));
ok('una guía acabada sin empezar en el periodo se cuenta', P.renderPregunta('mejora', { ...DATOS, ui_eventos: [{ evento: 'guia_fin', valor: 'core', n: 1, dias: 1 }] }, r).includes('Terminados: 1'));
P.reloj(real);

console.log('Los botones');
const pulsar = async (id, destino) => {
  const b = nodo(); b.dataset.ia = `${id}:${destino}`; botones = [b];
  P.initPreguntas(DATOS);
  el(`ia-texto-${id}`).value = `texto cambiado a mano ${id}`;
  copiado.length = abierto.length = 0;
  await b.oyentes.click();
};
for (const d of Object.keys(P.DESTINOS_IA)) {
  await pulsar('tema', d);
  ok(`${d}: copia lo que hay en la caja, con los cambios`, copiado[0] === 'texto cambiado a mano tema');
  ok(`${d}: abre la página sin datos en la dirección`, abierto.length === 1 && /^https:\/\/[^?#]+$/.test(abierto[0]), abierto[0]);
}
await pulsar('silencio', 'copiar');
ok('«Solo copiar» no abre nada', copiado.length === 1 && abierto.length === 0);
copiaFalla = true; await pulsar('tema', 'claude');
ok('si no se puede copiar, no dice que se ha copiado y enseña el texto', /no ha dejado copiar/.test(el('ia-aviso-tema').textContent) && el('ia-texto-tema').seleccionado && el('ia-texto-tema').detalles.open === true);

console.log('Sin la lista de grupos');
P.catalogo(null);
const rn = P.resumirFichas(DATOS);
ok('no se inventa un silencio: se dice que no se pudo cargar', ['tema', 'silencio'].every(id => P.renderPregunta(id, DATOS, rn).includes('No se ha podido cargar') && !P.renderPregunta(id, DATOS, rn).includes('data-ia=')) && P.renderAreas(DATOS).includes('No se ha podido cargar'));
ok('la de MedCheck sigue: no la necesita', P.renderPregunta('mejora', DATOS, rn).includes('data-ia='));

console.log(`\n${fallos === 0 ? 'OK' : `${fallos} FALLO(S)`}`);
process.exit(fallos === 0 ? 0 : 1);
