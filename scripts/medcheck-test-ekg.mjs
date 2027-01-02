#!/usr/bin/env node
/**
 * ekg.html: el cálculo da lo que dicen las fuentes y avisa de lo que no puede calcular.
 *
 *   node scripts/medcheck-test-ekg.mjs
 *
 * Extrae de la página el bloque <script id="ekg-calculo"> y lo ejecuta tal cual, sin navegador.
 * Los valores esperados están calculados aparte (geometría del sistema hexaaxial y tablas de las guías),
 * no con las funciones de la página.
 * QUÉ NO PRUEBA: la pantalla ni los dibujos.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'ekg.html'), 'utf8');
const bloque = html.match(/<script id="ekg-calculo">([\s\S]*?)<\/script>/);
if (!bloque) { console.error('FALLO: ekg.html no tiene el bloque ekg-calculo'); process.exit(1); }
const EKG = vm.runInNewContext(`${bloque[1]}\n;EKG`);

let fallos = 0, casos = 0;
const ok = (nombre, cierto, visto) => {
  casos++;
  if (!cierto) { fallos++; console.error(`FALLO: ${nombre}${visto === undefined ? '' : ` → ${JSON.stringify(visto)}`}`); }
};
const igual = (nombre, visto, esperado) => ok(nombre, JSON.stringify(visto) === JSON.stringify(esperado), { visto, esperado });

const BASE = {
  vel: 25, edad: null, sexo: '', fuente_fc: 'manual', fc: null, rr_grandes: null, rr_pequenos: null, qrs_6s: null,
  formula: 'bazett', ritmo: null, p: null, ecto: null, pr: null, qrs: null, qt: null, di: null, avf: null, dii: null,
  di_neto: null, avf_neto: null, iso: '', iso_signo: null, qr_avl: false, rs_inferior: false, v1: null, v6: null,
  st_elev: [], st_dep: [], q: [], s_v1: null, r_v5v6: null, r_avl: null, s_v3: null, patron: 'ninguno', brugada: null,
};
const ver = (d) => EKG.evaluar({ ...BASE, ...d });
const dice = (r, re) => r.hallazgos.some((x) => re.test(x.t));
const critico = (r, re) => r.hallazgos.some((x) => x.s === 'crit' && re.test(x.t));

// --- Vacío: ni valores ni hallazgos ---
igual('sin datos no hay hallazgos', ver({}).hallazgos, []);

// --- Frecuencia ---
igual('RR 20 cuadritos a 25 mm/s', ver({ fuente_fc: 'rr_regular', rr_pequenos: 20 }).fc.lpm, 75);
igual('RR 4 grandes a 25 mm/s', ver({ fuente_fc: 'rr_regular', rr_grandes: 4 }).fc.lpm, 75);
igual('RR 40 cuadritos a 50 mm/s', ver({ vel: 50, fuente_fc: 'rr_regular', rr_pequenos: 40 }).fc.lpm, 75);
igual('12 QRS en 6 s', ver({ fuente_fc: 'qrs_6s', qrs_6s: 12 }).fc.lpm, 120);
ok('RR grandes y pequeños incoherentes avisan', ver({ fuente_fc: 'rr_regular', rr_pequenos: 20, rr_grandes: 2 }).fc.aviso);
ok('un RR con ritmo irregular avisa', ver({ fuente_fc: 'rr_regular', rr_pequenos: 20, ritmo: 'irregular' }).fc.aviso);

// --- Valores imposibles: no se calcula y se dice ---
for (const [n, d, campo] of [
  ['FC 0', { fc: 0 }, 'fc'], ['FC 900', { fc: 900 }, 'fc'], ['FC negativa', { fc: -70 }, 'fc'],
  ['RR 0', { fuente_fc: 'rr_regular', rr_pequenos: 0 }, 'fc'], ['RR negativo', { fuente_fc: 'rr_regular', rr_pequenos: -20 }, 'fc'],
  ['PR 50 cuadritos', { pr: 50 }, 'pr'], ['PR negativo', { pr: -3 }, 'pr'], ['QRS 0', { qrs: 0 }, 'qrs'],
  ['QRS 20 cuadritos', { qrs: 20 }, 'qrs'], ['QT 50 cuadritos', { qt: 50 }, 'qt'], ['edad 300', { edad: 300 }, 'edad'],
  ['S V1 de 500 mm', { s_v1: 500, r_v5v6: 10 }, 'sokolow'], ['R aVL negativa', { r_avl: -5, s_v3: 40 }, 'cornell'],
  ['DI neto de 90 mm', { di_neto: 90, avf_neto: 1 }, 'eje'],
]) {
  const r = ver(d);
  ok(`${n}: error en su campo`, r[campo]?.error, r[campo]);
  ok(`${n}: aviso crítico en hallazgos`, critico(r, /no se han usado/), r.hallazgos);
  ok(`${n}: ninguna otra conclusión`, r.hallazgos.length === 1, r.hallazgos);
}
ok('QT menor que QRS no da QTc', ver({ fc: 70, qrs: 7, qt: 6 }).qtc.error);
ok('QT mayor que RR no da QTc', ver({ fc: 150, qt: 11 }).qtc.error);
ok('QT sin frecuencia válida no da QTc', ver({ fc: 900, qt: 10 }).qtc === null);

// --- QTc: QT 400 ms (10 cuadritos) ---
igual('Bazett a 60', ver({ fc: 60, qt: 10 }).qtc.ms, 400);
igual('Bazett a 75', ver({ fc: 75, qt: 10 }).qtc.ms, 447);
igual('Fridericia a 75', ver({ fc: 75, qt: 10, formula: 'fridericia' }).qtc.ms, 431);
igual('Hodges a 80', ver({ fc: 80, qt: 10, formula: 'hodges' }).qtc.ms, 435);
igual('50 mm/s: 20 cuadritos son 400 ms', ver({ vel: 50, fc: 60, qt: 20 }).qtc.ms, 400);
for (const [v, sexo, clase] of [
  [449, 'M', 'ok'], [450, 'M', 'crit'], [450, 'F', 'ok'], [459, 'F', 'ok'], [460, 'F', 'crit'],
  [449, '', 'ok'], [455, '', 'warn'], [460, '', 'crit'], [500, 'F', 'crit'], [360, 'M', 'warn'], [361, 'M', 'ok'],
]) igual(`QTc ${v} sexo «${sexo}»`, EKG.clasifica_qtc(v, sexo).clase, clase);
ok('QTc prolongado sale en hallazgos', critico(ver({ fc: 60, qt: 12, sexo: 'F' }), /QTc 480/));
ok('QTc con QRS ancho avisa', ver({ fc: 60, qt: 12, qrs: 4 }).qtc.avisos.some((a) => /QRS ancho/.test(a)));
ok('Bazett a 120 lpm ofrece Fridericia', ver({ fc: 120, qt: 8 }).qtc.avisos.some((a) => /403 ms/.test(a)), ver({ fc: 120, qt: 8 }).qtc);

igual('QTc normal con QRS ancho no sale en verde', ver({ fc: 60, qt: 10, qrs: 4 }).qtc.clase, 'warn');
igual('QTc con ritmo irregular no se da por bueno', ver({ fc: 75, qt: 10, ritmo: 'irregular' }).qtc.clase, 'warn');
ok('QTc largo con ritmo irregular sigue diciendo que pasa del límite', dice(ver({ fc: 75, qt: 11, ritmo: 'irregular' }), /supera el límite habitual/));
igual('con conteo de 6 s no se clasifica el QTc', ver({ fuente_fc: 'qrs_6s', qrs_6s: 20, qt: 9.5 }).qtc.clase, 'warn');
ok('con conteo de 6 s el RR medio no invalida el QT', ver({ fuente_fc: 'qrs_6s', qrs_6s: 20, qt: 9.5, ritmo: 'irregular' }).qtc.ms);
igual('QTc 320', EKG.clasifica_qtc(320, 'M').clase, 'crit');
ok('recuento de QRS con decimales', ver({ fuente_fc: 'qrs_6s', qrs_6s: 6.5 }).fc.error);
ok('dos avisos de RR a la vez', /pequeños\. Un solo RR/.test(ver({ fuente_fc: 'rr_regular', rr_pequenos: 20, rr_grandes: 2, ritmo: 'irregular' }).fc.aviso));
ok('menor de 18 años', critico(ver({ edad: 10 }), /adulto/));

// --- Eje por isodifásica: los doce casos, desde la geometría (derivación perpendicular y su ángulo) ---
for (const [iso, pos, neg] of [
  ['I', 90, -90], ['II', -30, 150], ['III', -150, 30], ['aVR', 120, -60], ['aVL', 60, -120], ['aVF', 0, 180],
]) {
  igual(`isodifásica ${iso}, perpendicular +`, ver({ iso, iso_signo: 'pos' }).eje.iso, pos);
  igual(`isodifásica ${iso}, perpendicular −`, ver({ iso, iso_signo: 'neg' }).eje.iso, neg);
}
// Recorrido completo: se proyecta un vector conocido y la página tiene que recuperarlo.
const ANG = { I: 0, II: 60, III: 120, aVR: -150, aVL: -30, aVF: 90 };
const cos = (a) => Math.cos((a * Math.PI) / 180);
for (let g = -179; g <= 180; g++) {
  const di = 20 * cos(g), avf = 20 * (Math.sqrt(3) / 2) * cos(g - 90);
  igual(`vector a ${g}° por DI/aVF`, EKG.eje_grados(di, avf), g);
}
for (const [iso, a] of Object.entries(ANG)) for (const g of [a + 90, a - 90]) {
  const perp = EKG.PERPENDICULAR[iso];
  const v = EKG.eje_isodifasico(iso, cos(g - ANG[perp]) > 0 ? 'pos' : 'neg');
  ok(`${iso} isodifásica recupera ${g}°`, Math.abs(cos(v - g) - 1) < 1e-9, v);
}

// --- Cuadrantes con DII ---
igual('DI+ aVF+', ver({ di: '+', avf: '+' }).eje.final.nombre, 'normal');
igual('DI+ aVF− DII+ es normal', ver({ di: '+', avf: '-', dii: '+' }).eje.final.nombre, 'normal');
igual('DI+ aVF− DII− es izquierda', ver({ di: '+', avf: '-', dii: '-' }).eje.final.nombre, 'desviación izquierda');
igual('DI+ aVF− sin DII queda sin decidir', ver({ di: '+', avf: '-' }).eje.final.nombre, null);
igual('DI− aVF+', ver({ di: '-', avf: '+' }).eje.final.nombre, 'desviación derecha');
igual('DI− aVF−', ver({ di: '-', avf: '-' }).eje.final.nombre, 'desviación extrema');
for (const [g, n] of [[-31, 'desviación izquierda'], [-30, 'normal'], [90, 'normal'], [91, 'desviación derecha'], [-90, 'desviación izquierda'], [-91, 'desviación extrema'], [180, 'desviación derecha']])
  igual(`límite ${g}°`, EKG.clasifica_eje(g).nombre, n);
ok('métodos discordantes avisan', dice(ver({ di: '+', avf: '+', di_neto: -5, avf_neto: 5 }), /no coinciden/));
ok('métodos concordantes no avisan', !dice(ver({ di: '+', avf: '-', di_neto: 10, avf_neto: -2 }), /no coinciden/));
ok('eje en grados desviado sale en hallazgos sin usar cuadrantes', dice(ver({ di_neto: 5, avf_neto: -10 }), /izquierda/));

// --- HBAI ---
const hbai = { qr_avl: true, rs_inferior: true };
ok('HBAI con eje −60°', dice(ver({ ...hbai, iso: 'aVR', iso_signo: 'neg', qrs: 2.5 }), /^Compatible con hemibloqueo anterior.*pico de la R/));
ok('a −40° no cumple', !dice(ver({ ...hbai, di_neto: 10, avf_neto: -7.3 }), /HBAI/), ver({ ...hbai, di_neto: 10, avf_neto: -7.3 }).hemi);
ok('sin grados pide confirmar el eje', dice(ver({ ...hbai, di: '+', avf: '-', dii: '-' }), /confirme que el eje/));
ok('con BRI no se afirma', !dice(ver({ ...hbai, iso: 'aVR', iso_signo: 'neg', qrs: 4, v1: 's_ancha', v6: 'r_ancha' }), /HBAI/));
ok('con BRD es bifascicular', dice(ver({ ...hbai, iso: 'aVR', iso_signo: 'neg', qrs: 3.5, v1: 'rsr', v6: 's_emp' }), /bifascicular/));
ok('con eje normal no aparece', !ver({ ...hbai, di: '+', avf: '+' }).hemi.visible);

// --- Conducción e intervalos ---
ok('BRD', dice(ver({ qrs: 3.5, v1: 'rsr', v6: 's_emp' }), /rama derecha/));
ok('BRI', dice(ver({ qrs: 3.5, v1: 's_ancha', v6: 'r_ancha' }), /rama izquierda/));
ok('QRS de 100 ms no da bloqueo', !dice(ver({ qrs: 2.5, v1: 'rsr', v6: 's_emp' }), /rama/));
ok('QRS ancho sin morfología sale', dice(ver({ qrs: 3 }), /QRS ancho \(120 ms\)/));
ok('QRS ancho mixto no se clasifica', /No cumple/.test(ver({ qrs: 4, v1: 'rsr', v6: 'r_ancha' }).rama.txt));
ok('PR 240 prolongado', dice(ver({ pr: 6 }), /PR prolongado \(240/));
ok('PR 200 normal', ver({ pr: 5 }).hallazgos.length === 0);
ok('PR 100 corto', dice(ver({ pr: 2.5 }), /PR corto/));
ok('PR sin ondas P no se valora', /No valorable/.test(ver({ pr: 6, ritmo: 'irregular', p: 'no' }).pr.no_valorable) && !critico(ver({ pr: 6, ritmo: 'irregular', p: 'no' }), /./) && !dice(ver({ pr: 6, ritmo: 'irregular', p: 'no' }), /PR prolongado/));
ok('taquicardia de QRS ancho avisa de TV', critico(ver({ fc: 180, qrs: 4, v1: 'rsr', v6: 's_emp' }), /taquicardia ventricular/));
ok('taquicardia de QRS estrecho, no', !dice(ver({ fc: 180, qrs: 2 }), /ventricular/));
ok('irregular, ancha y preexcitada', critico(ver({ fc: 190, qrs: 4, ritmo: 'irregular', p: 'no', patron: 'wpw' }), /preexcitada/));
ok('bloqueo de rama sin ST marcado no tranquiliza', dice(ver({ qrs: 4, v1: 's_ancha', v6: 'r_ancha' }), /no descarta una oclusión.*como una elevación/));

// --- ST ---
for (const v of ['V1', 'V2', 'V3']) ok(`ST descendido en ${v} avisa de posterior`, critico(ver({ st_dep: [v] }), /posterior.*V7–V9/));
ok('también con elevación inferior', critico(ver({ st_dep: ['V2'], st_elev: ['II', 'III'] }), /posterior/));
ok('ST descendido en V4–V6 no lo dispara', !dice(ver({ st_dep: ['V4', 'V5', 'V6'] }), /posterior/));
ok('dos contiguas: crítico y territorio', critico(ver({ st_elev: ['II', 'aVF'] }), /II, aVF \(inferior\)/));
ok('V2 y V3 son contiguas', critico(ver({ st_elev: ['V2', 'V3'] }), /septal y anterior/));
ok('una sola derivación no se localiza', !critico(ver({ st_elev: ['III'] }), /./) && dice(ver({ st_elev: ['III'] }), /sin otra contigua/));
ok('III y V2 no son contiguas', !critico(ver({ st_elev: ['III', 'V2'] }), /Elevación/));
ok('aVR con seis descensos', critico(ver({ st_elev: ['aVR'], st_dep: ['I', 'II', 'aVL', 'V4', 'V5', 'V6'] }), /tronco/));
ok('aVR con cinco, no', !dice(ver({ st_elev: ['aVR'], st_dep: ['I', 'II', 'V4', 'V5', 'V6'] }), /tronco/));
ok('elevada y descendida a la vez avisa', critico(ver({ st_elev: ['V2'], st_dep: ['V2'] }), /a la vez/));
igual('y no sostiene otra conclusión', ver({ st_elev: ['V2', 'V3'], st_dep: ['V2', 'V3'] }).hallazgos.length, 1);
ok('inferior pide V3R–V4R', critico(ver({ st_elev: ['II', 'III'] }), /V3R–V4R/));
ok('Q aislada en V2 no se tranquiliza', !dice(ver({ q: ['V2'] }), /puede ser normal/) && dice(ver({ q: ['V2'] }), /V2/));
ok('Q en I y V6 no son contiguas', dice(ver({ q: ['I', 'V6'] }), /sin otra contigua/));
ok('DI y aVF a cero: indeterminado', ver({ di_neto: 0, avf_neto: 0 }).eje.nulo === true);
ok('ST con QRS ancho avisa', dice(ver({ st_elev: ['V2', 'V3'], qrs: 4 }), /no son fiables/));
ok('Q aislada en III se matiza', dice(ver({ q: ['III'] }), /puede ser normal/));
ok('Q inferior', dice(ver({ q: ['II', 'III', 'aVF'] }), /\(inferior\)/));

// --- Voltaje ---
igual('Sokolow 35', ver({ s_v1: 15, r_v5v6: 20 }).sokolow.positivo, true);
igual('Sokolow 34,5', ver({ s_v1: 15, r_v5v6: 19.5 }).sokolow.positivo, false);
igual('media suma no se juzga', ver({ s_v1: 10 }).sokolow.positivo, null);
for (const [s, sexo, p] of [[20, 'F', false], [21, 'F', true], [28, 'M', false], [29, 'M', true], [24, '', null], [29, '', true], [20, '', false]])
  igual(`Cornell ${s} sexo «${sexo}»`, ver({ r_avl: 10, s_v3: s - 10, sexo }).cornell.positivo, p);
ok('voltaje por debajo de 35 años avisa', /35 años/.test(ver({ edad: 20, s_v1: 15, r_v5v6: 25 }).nota_voltaje));

// --- Patrones: el tipo de Brugada no sobrevive al cambiar de patrón ---
ok('Brugada 1', critico(ver({ patron: 'brugada', brugada: '1' }), /tipo 1/));
ok('Brugada 2', dice(ver({ patron: 'brugada', brugada: '2' }), /tipo 2/));
ok('cambiar a Wellens retira Brugada', !dice(ver({ patron: 'wellens', brugada: '1' }), /Brugada/) && critico(ver({ patron: 'wellens' }), /Wellens/));

// --- Lo que no debe volver a la página ---
ok('no guarda datos del paciente', !/localStorage\.setItem\((?!"ecgTourVisto")/.test(html));
ok('Wellens A: positiva y luego negativa', /↑ luego ↓/.test(html) && !/↓ luego ↑/.test(html));
ok('ids únicos', (() => { const ids = [...html.slice(0, html.indexOf('ekg-calculo')).matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]); return new Set(ids).size === ids.length; })());

console.log(`${casos} comprobaciones · ${fallos} en rojo`);
process.exit(fallos ? 1 : 0);
