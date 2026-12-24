#!/usr/bin/env node
/**
 * MedCheck — Cartas de seguridad a profesionales (23/12/2026)
 *
 * Origen: las cartas (DHPC) no están en CIMA. MedCheck lee en vivo el listado de la AEMPS, que no
 * trae número de registro ni ATC, y enseña las que NOMBRAN el principio activo o la marca.
 *
 * LO QUE ESTE BANCO PROTEGE:
 *   1. Que se busca por palabra completa y sin las palabras que no identifican (sales, «vacuna»).
 *   2. Que nunca se afirma que no haya cartas, y que un fallo o un listado vacío se dicen como fallo.
 *   3. Que el enlace oficial está en los cuatro estados.
 *   4. Que nada de lo que viene de fuera entra como HTML ni cambia el destino del enlace.
 *   5. Que no se guarda copia: ni índice en el repo ni ETL.
 *
 * Sin red: muestras literales del listado del 23/12/2026.
 *
 * Uso: node scripts/medcheck-test-cartas.mjs
 */
import { fuenteApp } from './lib/cargar-app.mjs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP = fuenteApp(RAIZ);
let fallos = 0;
const ok = (nombre, cond, detalle = '') => {
  if (cond) { console.log(`  ok    ${nombre}`); return; }
  fallos += 1;
  console.log(`  FALLO ${nombre}${detalle ? ` — ${detalle}` : ''}`);
};

let respuesta = null;
let peticiones = 0;
const contenedor = { dataset: { nregistro: '1' }, innerHTML: '' };
const ctx = vm.createContext({
  console, URLSearchParams, URL, AbortSignal, setTimeout, clearTimeout,
  window: {}, localStorage: { getItem: () => null, setItem() {} },
  document: { addEventListener() {}, getElementById: id => (id === 'doccomp-cartas' ? contenedor : null) },
  fetch: async () => { peticiones += 1; return respuesta(); },
});
vm.runInContext(`${APP}\n;globalThis.__App = MedCheckApp;`, ctx);
const App = ctx.__App;
const nueva = () => Object.create(App.prototype);
const app = nueva();

const CARTAS = [
  { id: '5145', principioActivo: 'Salbutamol', nombreComercial: 'VENTOLIN', asunto: 'RIESGO DE ISQUEMIA MIOCÁRDICA', rutaPDF: 'SALBUTAMOL.pdf', fecha: 'abril-2007' },
  { id: '5400', principioActivo: 'Insulina lispro', nombreComercial: 'HUMALOG', asunto: 'NUEVA CONCENTRACIÓN', rutaPDF: 'h.pdf', fecha: 'julio-2015' },
  { id: '5500', principioActivo: 'Valproato sódico', nombreComercial: 'MEDICAMENTOS QUE CONTIENEN VALPROATO', asunto: 'RECOMENDACIONES', rutaPDF: 'v.pdf', fecha: 'febrero-2024' },
  { id: '5510', principioActivo: 'Ácido tranexámico', nombreComercial: 'MEDICAMENTOS QUE CONTIENEN ÁCIDO TRANEXÁMICO', asunto: 'VÍA INTRATECAL', rutaPDF: 't.pdf', fecha: 'Diciembre-2025' },
  { id: '5520', principioActivo: 'Sofosbuvir', nombreComercial: 'SOVALDI', asunto: 'BRADICARDIA GRAVE CON AMIODARONA', rutaPDF: 's.pdf', fecha: 'mayo-2015' },
  { id: '5530', principioActivo: 'Escitalopram', nombreComercial: 'CIPRALEX', asunto: 'PROLONGACIÓN DEL QT', rutaPDF: 'e.pdf', fecha: 'diciembre-2011' },
  { id: '5664', principioActivo: 'Salbutamol ', nombreComercial: 'VENTOLIN', asunto: 'VENTOLIN (SALBUTAMOL): USO INADVERTIDO', rutaPDF: 'VENTOLIN 2026.pdf', fecha: 'Febrero 2026' },
];
const de = med => app._cartasDe(med, CARTAS);
const ids = med => de(med).cartas.map(c => c.id).join();

console.log('\n1) qué cartas nombran el medicamento');
ok('un genérico de salbutamol encuentra las dos, la reciente primero', ids({ nombre: 'SALBUTAMOL ALDO-UNION', vtm: { nombre: 'salbutamol' } }) === '5664,5145');
ok('CIMA dice «ácido valproico» y el principio «VALPROATO SODICO»: la encuentra', ids({ nombre: 'DEPAKINE', vtm: { nombre: 'ácido valproico' }, principiosActivos: [{ nombre: 'VALPROATO SODICO' }] }) === '5500');
ok('sin tildes en la búsqueda ni en la carta', ids({ nombre: 'AMCHAFIBRIN', vtm: { nombre: 'acido tranexamico' } }) === '5510');
ok('un fármaco citado solo en el asunto también', ids({ nombre: 'TRANGOREX', vtm: { nombre: 'amiodarona' } }) === '5520');
ok('MUTANTE: palabra completa, «citalopram» no casa con escitalopram', ids({ nombre: 'CITALOPRAM CINFA', vtm: { nombre: 'citalopram' } }) === '');
ok('MUTANTE: «ácido» y «sódico» no arrastran cartas ajenas', ids({ nombre: 'ACIDO FOLICO', vtm: { nombre: 'ácido fólico' }, principiosActivos: [{ nombre: 'FOLATO SODICO' }] }) === '');
ok('las palabras buscadas se conservan con su tilde', de({ nombre: 'X', vtm: { nombre: 'ácido fólico' } }).palabras.join() === 'fólico');
ok('sin nombre útil no casa con nada', ids({}) === '' && ids({ nombre: 'AGUA', vtm: { nombre: 'agua' } }) === '');

console.log('\n2) las fechas de la fuente');
const F = App._fechaCarta;
ok('«abril-2007», «Febrero 2026» y «agosto-24»', F('abril-2007').texto === 'abril de 2007' && F('Febrero 2026').texto === 'febrero de 2026' && F('agosto-24').texto === 'agosto de 2024');
ok('una fecha ilegible se enseña tal cual y no se ordena', F('2º trimestre').orden === 0 && F('2º trimestre').texto === '2º trimestre');

console.log('\n3) los cuatro estados: enlace oficial siempre, y nunca «no hay cartas»');
const con = app._renderCartas({ ...de({ nombre: 'VENTOLIN', vtm: { nombre: 'salbutamol' } }), ultima: 'diciembre de 2026' });
const sin = app._renderCartas({ palabras: ['ibuprofeno'], cartas: [], ultima: 'diciembre de 2026' });
const estados = { inicial: app._renderCartas(null), error: app._renderCartas({ error: true }), con, sin };
for (const [k, h] of Object.entries(estados)) {
  ok(`${k}: enlace oficial`, h.includes(`href="${App.CARTAS_PAGINA}"`));
  ok(`${k}: no afirma ausencia`, !/no hay cartas|no tiene cartas|sin cartas/i.test(h));
}
ok('sin hallazgos: dice qué ha buscado y que puede haberlas', /«ibuprofeno»/.test(sin) && /Puede haberlas con otro nombre/.test(sin));
ok('con hallazgos: avisa de otra marca y fecha la última carta', /otra marca/.test(con) && /última carta de diciembre de 2026/.test(con));
ok('el nombre del PDF va codificado', con.includes('/PDF/VENTOLIN%202026.pdf"'));
const muchas = app._renderCartas({ palabras: ['x'], cartas: Array.from({ length: 8 }, (_, i) => ({ ...CARTAS[0], id: String(i) })), ultima: '' });
ok('de la sexta en adelante, plegadas y contadas', /otras 3 cartas anteriores/.test(muchas) && muchas.split('class="ipt-item"').length === 9);

console.log('\n4) lo que viene de fuera no entra como HTML');
const mala = app._renderCartas({ palabras: ['<b>x</b>'], cartas: [{ id: '1', principioActivo: '<img src=x onerror=1>', nombreComercial: '"><script>', asunto: '<svg onload=1>', rutaPDF: '../../"onclick="x//evil.example/a.pdf', fecha: '<i>' }], ultima: '<u>' });
ok('ninguna etiqueta ajena', !/<img|<script|<svg|<b>|<i>|<u>/.test(mala));
ok('el enlace sigue en /PDF/ de la AEMPS', /href="https:\/\/docswebaemps\.aemps\.es\/PDF\/\.\.%2F\.\.%2F%22onclick/.test(mala), mala.slice(0, 300));

console.log('\n5) la carga');
const json = v => () => ({ ok: true, json: async () => v });
const cargar = async (r, a = nueva()) => { respuesta = r; delete contenedor.dataset.loaded; contenedor.innerHTML = ''; await a.loadCartas({ nregistro: '1', nombre: 'VENTOLIN', vtm: { nombre: 'salbutamol' } }); return a; };
const FALLO = /No se ha podido leer ahora/;
await cargar(json([])); ok('listado vacío: fallo, no «ninguna carta»', FALLO.test(contenedor.innerHTML));
await cargar(json([{ success: 0 }])); ok('otra forma: fallo', FALLO.test(contenedor.innerHTML));
await cargar(() => ({ ok: false, status: 503 })); ok('HTTP 503: fallo', FALLO.test(contenedor.innerHTML));
const a = await cargar(() => { throw new Error('red'); });
ok('sin red: fallo, y volver a la pestaña reintenta', FALLO.test(contenedor.innerHTML) && !contenedor.dataset.loaded);
peticiones = 0;
await cargar(json(CARTAS), a); ok('el reintento funciona', /USO INADVERTIDO/.test(contenedor.innerHTML) && peticiones === 1);
await cargar(json(CARTAS), a); ok('la segunda ficha no vuelve a descargar', peticiones === 1);
a._cartasAt -= 7 * 3600 * 1000;
await cargar(json(CARTAS), a); ok('a las seis horas se relee', peticiones === 2);
contenedor.dataset.nregistro = '2'; contenedor.innerHTML = 'otra ficha';
await cargar(json(CARTAS), a); ok('no pinta en la ficha de otro medicamento', contenedor.innerHTML === '');

console.log('\n6) contrato');
ok('la pestaña la pide al abrirse por los dos caminos', APP.split('this.loadCartas(med)').length === 3);
ok('se lee en vivo, sin índice propio', !/assets\/data\/cartas/.test(APP));
ok('la guía la menciona', /cartas de seguridad<\/span> que los laboratorios envían/.test(APP));

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTodo en orden');
process.exit(fallos ? 1 : 0);
