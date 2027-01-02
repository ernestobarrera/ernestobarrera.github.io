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

// Los casos antiguos miden en cuadritos; los enlaces y el aparato, en ms.
const BASE = { ...EKG.vacios(), unidad: 'cuad' };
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
  ['QRS 20 cuadritos', { qrs: 20 }, 'qrs'], ['QT 50 cuadritos', { qt: 50 }, 'qt'],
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
ok('menor de 18 años', critico(ver({ edad: '0' }), /adulto/));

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
ok('voltaje por debajo de 35 años avisa', /35 años/.test(ver({ edad: '18', s_v1: 15, r_v5v6: 25 }).nota_voltaje));

// --- Patrones ---
ok('Brugada 1', critico(ver({ patron: 'brugada1' }), /tipo 1/));
ok('Brugada 2', dice(ver({ patron: 'brugada2' }), /tipo 2/));
ok('Wellens', critico(ver({ patron: 'wellens' }), /Wellens/));

// --- Bloqueos AV: un Mobitz II nunca puede acabar en primer grado ---
const bav = (d) => ver({ p: 'si', ...d }).bav;
ok('PR 240 y conducen todas: primer grado', /1\.er grado/.test(bav({ pr: 6, conducen: 'si' }).t));
ok('PR 160 y conducen todas: nada', bav({ pr: 4, conducen: 'si' }) === null);
ok('PR 240 sin decir si conducen: no se llama bloqueo', bav({ pr: 6 }) === null && dice(ver({ p: 'si', pr: 6 }), /PR prolongado \(240 ms\): compruebe si conducen/));
for (const [tipo, re, s] of [['m1', /Mobitz I \(/, 'warn'], ['m2', /Mobitz II$/, 'crit'], ['dos_uno', /2:1: no permite distinguir/, 'crit'], ['avanzado', /avanzado/, 'crit'], ['completo', /completo/, 'crit'], ['esa_bloq', /auricular no conducida/, 'warn']])
  for (const pr of [null, 4, 6]) {
    const r = ver({ p: 'si', pr, conducen: 'no', bav: tipo });
    ok(`${tipo} con PR ${pr}`, re.test(r.bav.t) && r.bav.s === s, r.bav);
    ok(`${tipo} con PR ${pr}: nunca primer grado`, !dice(r, /1\.er grado/));
  }
ok('P que no conduce, sin precisar', /falta precisar/.test(bav({ conducen: 'no' }).t));
ok('sin ondas P no se clasifica el bloqueo', ver({ p: 'no', conducen: 'no', bav: 'm2' }).bav === null);
ok('bloqueo completo: PR no valorable', ver({ p: 'si', pr: 5, conducen: 'no', bav: 'completo' }).pr.no_valorable);
ok('bloqueo completo a 90 lpm avisa', dice(ver({ p: 'si', fc: 90, conducen: 'no', bav: 'completo' }), /es raro en un bloqueo completo/));
ok('con pausas el QTc no se da por bueno', ver({ p: 'si', fc: 60, qt: 10, conducen: 'no', bav: 'm1' }).qtc.clase === 'warn');

// --- Eje que da el aparato ---
igual('eje del aparato', ver({ eje: -60 }).eje.final.nombre, 'desviación izquierda');
ok('eje 400 no se usa', ver({ eje: 400 }).eje.error && ver({ eje: 400 }).bloqueo);
ok('aparato y signos discordantes', dice(ver({ eje: 120, di: '+', avf: '+' }), /no coinciden/));
ok('aparato y milímetros discordantes', dice(ver({ eje: 80, di_neto: 10, avf_neto: -3 }), /no coinciden/));

// --- Normal y alterado a la vez, y datos ilegibles: no hay informe ---
const informes = (d) => { const x = { ...BASE, ...d }, r = EKG.evaluar(x); return [EKG.informe_breve(x, r), EKG.informe_ampliado(x, r), EKG.informe_docente(x, r)]; };
const ninguno = (d) => informes(d).every((t) => t === '');
ok('sin datos no hay informe', ninguno({}));
ok('ST normal y elevado', ninguno({ st_normal: true, st_elev: ['II'] }));
ok('T normal y negativa', ninguno({ t_normal: true, t_neg: ['V2'] }));
ok('Q normal y patológica', ninguno({ q_normal: true, q: ['II'] }));
ok('ST elevado y descendido en la misma', ninguno({ fc: 70, st_elev: ['V2'], st_dep: ['V2'] }));
ok('dato imposible', ninguno({ fc: 900, pr: 4 }));
ok('dato ilegible', ninguno({ fc: 70, ilegibles: ['PR'] }));
for (const [patron, normal] of [['dewinter', 'st_normal'], ['dewinter', 't_normal'], ['wellens', 't_normal'], ['brugada1', 'st_normal'], ['brugada2', 'st_normal']])
  ok(`${patron} con ${normal}`, ninguno({ patron, [normal]: true }) && critico(ver({ patron, [normal]: true }), /marcado como normal/));
ok('Wellens con ST normal sí', !ninguno({ patron: 'wellens', st_normal: true }));
ok('hiperpotasemia con T normales: el informe sale', /hiperpotasemia/.test(informes({ patron: 'hiperk', t_normal: true, fc: 42, qrs: 4 })[0]));
ok('pericarditis con ST ya normal: el informe sale', /pericarditis/.test(informes({ patron: 'pericarditis', st_normal: true })[0]));
ok('irregular y ancha sin WPW también nombra la preexcitación', informes({ fc: 220, ritmo: 'irregular', p: 'no', qrs: 4 }).every((t) => /preexcitada/.test(t) && /taquicardia ventricular/.test(t)));
ok('flutter con WPW: alternativas, no contradicción', /Posible flutter o fibrilación auricular preexcitada/.test(informes({ fc: 220, ritmo: 'irregular', p: 'flutter', qrs: 4, patron: 'wpw' })[0]));
igual('solo el QT', informes({ qt: 15 })[0], 'ECG: QT 600 ms, sin frecuencia para el QTc.');
igual('solo un voltaje normal', informes({ s_v1: 10, r_v5v6: 10 })[0], 'ECG: Sokolow-Lyon negativo (20 mm).');
igual('taquicardia de QRS ancho con P: no es «ritmo sinusal»', informes({ fc: 180, ritmo: 'regular', p: 'si', qrs: 4 })[0], 'ECG: ondas P sinusales, frecuencia ventricular 180 lpm (taquicardia con QRS ancho). No se descarta taquicardia ventricular. QRS 160 ms (ancho).');
ok('la FA preexcitada llega a los tres informes', informes({ fc: 220, ritmo: 'irregular', p: 'no', qrs: 4, patron: 'wpw' }).every((t) => /fibrilación auricular preexcitada/.test(t)));
ok('el posible infarto posterior llega a los tres informes', informes({ st_dep: ['V2'] }).every((t) => /infarto posterior/.test(t)));
ok('Q aislada en V2 recuerda su criterio propio', dice(ver({ q: ['V2'] }), /basta una/));
ok('menor de 18 años', ninguno({ edad: '0', fc: 70 }));

// --- El informe no pierde hallazgos ni afirma lo que no se ha marcado ---
const plano = (t) => t.replace(/[−–—]/g, '-').replace(/≈ ?/g, 'aprox. ').replace(/≥/g, '>=').replace(/′/g, "'");
// Consejos: salen en pantalla y en el ampliado, no en el breve.
const SOLO_CONSEJO = ['st_derecho', 'st_ancho', 'escape_rapido'];
const CP1252 = /^[\x0a\x20-\x7e\xa0-\xff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•˜™š›œžŸ]*$/;
let semilla = 7;
const azar = () => (semilla = (semilla * 48271) % 2147483647) / 2147483647;
const uno = (...l) => l[Math.floor(azar() * l.length)];
const algunas = (p) => EKG.DERIV.filter(() => azar() < p);
const vistas = new Set();
for (let i = 0; i < 20000; i++) {
  const d = {
    ...EKG.vacios(), sexo: uno('', 'M', 'F'), edad: uno('', '18', '35', '40'), fc: uno(null, 38, 55, 72, 90, 130, 180), p: uno(null, 'si', 'no', 'flutter'),
    ritmo: uno(null, 'regular', 'irregular', 'bigeminismo', 'trigeminismo'), ecto: uno(null, 'ev', 'esa'), pr: uno(null, 100, 160, 240),
    conducen: uno(null, 'si', 'no'), bav: uno(null, 'm1', 'm2', 'dos_uno', 'avanzado', 'completo', 'esa_bloq'), qrs: uno(null, 90, 114, 140), v1: uno(null, 'rsr', 's_ancha'),
    v6: uno(null, 's_emp', 'r_ancha'), qt: uno(null, 260, 300, 330), formula: uno('bazett', 'fridericia', 'hodges'), eje: uno(null, -120, -60, -35, 30, 120), di: uno(null, '+', '-'),
    avf: uno(null, '+', '-'), dii: uno(null, '+', '-'), qr_avl: azar() < 0.5, rs_inferior: azar() < 0.5, st_normal: azar() < 0.2, st_elev: azar() < 0.3 ? algunas(0.3) : [],
    st_dep: azar() < 0.3 ? algunas(0.4) : [], t_normal: azar() < 0.2, t_neg: azar() < 0.3 ? algunas(0.2).filter((x) => x !== 'aVR') : [], t_picudas: azar() < 0.1, q_normal: azar() < 0.2,
    q: azar() < 0.3 ? algunas(0.2).filter((x) => x !== 'aVR') : [], s_v1: uno(null, 10, 20.5), r_v5v6: uno(null, 10, 20), r_avl: uno(null, 12), s_v3: uno(null, 5, 12, 20),
    patron: uno(null, null, 'brugada1', 'brugada2', 'pericarditis', 'wellens', 'dewinter', 'hiperk', 'wpw'), previo: uno(null, 'igual', 'cambia', 'no'),
  };
  const r = EKG.evaluar(d), breve = EKG.informe_breve(d, r), ampliado = EKG.informe_ampliado(d, r), docente = EKG.informe_docente(d, r);
  for (const h of r.hallazgos) vistas.add(h.c);
  if (r.bloqueo) { if (breve || ampliado || docente) ok(`caso ${i}: bloqueado y con informe`, false, r.bloqueo); continue; }
  const min = breve.toLowerCase();
  for (const h of r.hallazgos) {
    if (h.b && !min.includes(plano(h.b).toLowerCase())) ok(`caso ${i}: el breve pierde «${h.b}»`, false, breve);
    if (!h.b && !SOLO_CONSEJO.includes(h.c)) ok(`caso ${i}: consejo sin declarar «${h.c}»`, false);
    if (!h.b && !ampliado.includes(plano(h.t))) ok(`caso ${i}: el ampliado pierde «${h.t}»`, false, ampliado);
    if (!docente.includes(plano(h.t).replace(/\.$/, ''))) { if (EKG.DOCENCIA[h.c] && r.hallazgos.filter((x) => x.c === h.c).length === 1) ok(`caso ${i}: el docente pierde «${h.t}»`, false); }
  }
  if (d.qt && !/QTc? \d/.test(breve)) ok(`caso ${i}: el breve pierde el QT`, false, breve);
  if (r.ancho && d.fc > 100 && (/ritmo sinusal/i.test(breve) || !/taquicardia ventricular|preexcitada/.test(breve))) ok(`caso ${i}: taquicardia de QRS ancho tranquilizadora`, false, breve);
  if (/^ECG: ?$/.test(breve) || (!!breve !== !!ampliado)) ok(`caso ${i}: informe vacío`, false, [breve, ampliado]);
  if (/sin desviaciones/.test(breve) !== (d.st_normal)) ok(`caso ${i}: ST normal sin marcarlo`, false, breve);
  if (/T normales/.test(breve) !== d.t_normal) ok(`caso ${i}: T normales sin marcarlo`, false, breve);
  if (/sin hallazgos|límites normales|ECG normal/i.test(breve + ampliado)) ok(`caso ${i}: conclusión de normalidad`, false, breve);
  for (const t of [breve, ampliado, docente]) {
    if (!CP1252.test(t)) ok(`caso ${i}: carácter que la historia clínica puede perder`, false, [...t].filter((x) => !CP1252.test(x)).join(''));
    if (/undefined|null|NaN|\[|\.\.|  \(/.test(t)) ok(`caso ${i}: texto roto`, false, t);
  }
  const vuelta = EKG.leer_enlace(EKG.escribir_enlace(d));
  if (vuelta.malos.length || EKG.informe_ampliado(vuelta.d, EKG.evaluar(vuelta.d)) !== ampliado) ok(`caso ${i}: el enlace no conserva los datos`, false, EKG.escribir_enlace(d));
}
ok('20.000 combinaciones recorridas', true);
// «errores», «contradiccion» y «edad» bloquean el informe; la de «fc_ancha» va en el aviso que la acompaña.
const sin_doc = [...vistas].filter((c) => !EKG.DOCENCIA[c] && !['errores', 'contradiccion', 'edad', 'fc_ancha'].includes(c));
igual('todo hallazgo tiene su explicación docente', sin_doc, []);
for (const [c, [criterio, comprobar, f]] of Object.entries(EKG.DOCENCIA))
  ok(`docencia «${c}» completa`, criterio && comprobar && (f === null || EKG.FUENTES[f]));
ok('el signo del eje sobrevive al copiar', informes({ eje: -60 })[0].includes('(-60°)'));

// --- Enlace: diez casos con su texto. Otra herramienta puede abrir la página con estas claves ---
const CASOS = [
  ['#v=1&sx=m&ed=40&fc=72&rt=r&p=s&pr=160&pc=s&qrs=90&qt=390&eje=45&st=n&t=n&q=n&prev=i',
    'ECG: ritmo sinusal a 72 lpm. PR 160 ms, QRS 90 ms, QTc 427 ms (Bazett), eje normal (45°). ST sin desviaciones. Ondas T normales. Sin ondas Q patológicas. Sin cambios respecto al ECG previo.'],
  ['#v=1&fc=72&pr=160&qrs=90&qt=390&eje=45',
    'ECG: frecuencia 72 lpm. PR 160 ms, QRS 90 ms, QTc 427 ms (Bazett), eje normal (45°).'],
  ['#v=1&sx=f&fc=68&qt=480',
    'ECG: frecuencia 68 lpm. QTc 511 ms (Bazett; muy prolongado).'],
  ['#v=1&sx=f&ed=40&fc=96&rt=i&p=n&qrs=88',
    'ECG: fibrilación auricular (probable) a 96 lpm. QRS 88 ms.'],
  ['#v=1&fc=170&rt=r&p=n&qrs=160&eje=-120',
    'ECG: ritmo regular sin ondas P claras a 170 lpm (taquicardia con QRS ancho). No se descarta taquicardia ventricular. QRS 160 ms (ancho), eje con desviación extrema (-120°).'],
  ['#v=1&fc=36&rt=r&p=s&pc=n&av=3&qrs=140&v1=s&v6=r',
    'ECG: ondas P sinusales, frecuencia ventricular 36 lpm (bradicardia). Bloqueo AV completo. QRS 140 ms con morfología de bloqueo de rama izquierda.'],
  ['#v=1&fc=64&p=s&pr=230&pc=s',
    'ECG: ritmo sinusal a 64 lpm. Bloqueo AV de 1.er grado. PR 230 ms (prolongado).'],
  ['#v=1&fc=64&ste=II,III,aVF&std=V2,V3&prev=n',
    'ECG: frecuencia 64 lpm. Elevación del ST en DII, DIII, aVF (inferior). Descenso del ST en V2, V3. El descenso en V2, V3 puede corresponder a un infarto posterior. Sin ECG previo para comparar.'],
  ['#v=1&qrs=140&v1=rsr&v6=s&eje=-60&qravl=1&rsinf=1',
    'ECG: QRS 140 ms con morfología de bloqueo de rama derecha, eje desviado a la izquierda (-60°). Compatible con bloqueo bifascicular: rama derecha y hemibloqueo anterior izquierdo.'],
  ['#v=1&sx=m&sv1=18&rv5=23&pt=wellens&tneg=V2,V3',
    'ECG: Ondas T negativas en V2, V3. Sokolow-Lyon positivo (41 mm). Imagen compatible con patrón de Wellens.'],
];
for (const [h, breve] of CASOS) {
  const { d, malos } = EKG.leer_enlace(h);
  igual(`enlace ${h}`, [malos, EKG.informe_breve(d, EKG.evaluar(d))], [[], breve]);
}
ok('un # cualquiera no es un enlace de datos', EKG.leer_enlace('#panel') === null && EKG.leer_enlace('') === null);
for (const h of ['#v=1&pr=abc', '#v=1&pr=', '#v=1&zz=3', '#v=1&ste=II,V9', '#v=1&tneg=aVR', '#v=1&sx=constructor', '#v=1&fc=70&fc=80', '#v=1&fc=70&q6=7', '#v=1&fc=%zz', '#v=2&fc=70', '#v=1&pr=<img src=x>'])
  ok(`${h} avisa`, EKG.leer_enlace(h).malos.length === 1, EKG.leer_enlace(h));
ok('un valor imposible del enlace no da informe', (() => { const { d } = EKG.leer_enlace('#v=1&fc=70&pr=2000'); return EKG.informe_breve(d, EKG.evaluar(d)) === ''; })());
ok('cuadritos a 50 mm/s viajan en ms', EKG.escribir_enlace({ ...BASE, vel: 50, pr: 8, fuente_fc: 'rr_regular', rr_pequenos: 40 }) === '#v=1&vel=50&fc=75&pr=160');

// --- La página ---
ok('no guarda datos', !/(localStorage|sessionStorage)\.setItem/.test(html));
ok('sin el aviso de retirada', !/en revisión/.test(html));
ok('Wellens A: positiva y luego negativa', /primero positiva y luego negativa/.test(html));
ok('ids únicos', (() => { const ids = [...html.slice(0, html.indexOf('ekg-calculo')).matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]); return new Set(ids).size === ids.length; })());

console.log(`${casos} comprobaciones · ${fallos} en rojo`);
process.exit(fallos ? 1 : 0);
