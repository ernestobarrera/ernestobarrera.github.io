#!/usr/bin/env node
/**
 * pocus-test-ux.mjs — prueba de navegación y uso del atlas POCUS en un navegador real.
 *
 * Nació el 24/11/2026. Los otros bancos del atlas leen pocus.html como texto o ejecutan trozos
 * en `vm`; ninguno veía la página pintada. Así pasaron sin que nadie lo notara un estilo
 * `.nav-chip.active` que ningún código aplicaba, una URL que no cambiaba al pinchar en el
 * maniquí, pestañas ocultas en tablet y una cabecera que en el móvil ocupaba un tercio de la
 * pantalla. Esto abre Chrome headless por el protocolo de DevTools (sin dependencias: Node 22+
 * trae `WebSocket`), sirve el repo en local con el gate de acceso desactivado SOLO en memoria, y
 * mide en tres anchos: móvil (390×844, táctil), tablet (820×1180, táctil) y escritorio (1366×800).
 *
 * Lo que NO cubre: si algo se entiende mal o está feo. Mide desbordes, estados, alturas y la
 * coherencia de la URL; el juicio visual sigue siendo de una persona.
 *
 * Contrato de tres estados, igual que pocus-audit.mjs:
 *   0  todas las aserciones pasan
 *   1  alguna falla
 *   2  inconcluso: no hay Chrome, no arranca o la página no llega a pintarse. Una prueba que
 *      aprueba por no haber podido mirar es peor que no tenerla.
 *
 *   node scripts/pocus-test-ux.mjs
 *   CHROME_PATH=/ruta/a/chrome node scripts/pocus-test-ux.mjs
 *   node scripts/pocus-test-ux.mjs --capturas=<carpeta>   (guarda una PNG por paso)
 *   node scripts/pocus-test-ux.mjs --solo=informes,buscador   (solo esos bloques, para trabajar)
 *   node scripts/pocus-test-ux.mjs --a-la-vez=2   (cuántos bloques corren juntos; por defecto, 4 o
 *       la mitad de los núcleos)
 *
 * Sin --solo reparte los BLOQUES entre varios procesos, cada uno con su Chrome, su perfil y su
 * servidor (22/12/2026: en serie pasaba de 10 minutos). Son las mismas comprobaciones; un bloque
 * que no llega a terminar cuenta como inconcluso, nunca como aprobado.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import process from 'process';
import { spawn } from 'child_process';

const RAIZ = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const HTML = path.join(RAIZ, 'pocus.html');
const argCapturas = process.argv.find((a) => a.startsWith('--capturas='));
const CAPTURAS = argCapturas ? path.resolve(argCapturas.split('=')[1]) : null;

const argSolo = process.argv.find((a) => a.startsWith('--solo='));
const SOLO = argSolo ? argSolo.split('=')[1] : null;
const BLOQUES = ['movil', 'imagenes-1', 'imagenes-2', 'refs', 'zonas', 'informes', 'informes-previos', 'visor', 'procedimientos', 'escritorio', 'buscador', 'accesibilidad'];
const PEDIDOS = SOLO ? SOLO.split(',') : BLOQUES;
const desconocidos = PEDIDOS.filter((b) => !BLOQUES.includes(b));
if (desconocidos.length) { console.log(`INCONCLUSO: bloque desconocido «${desconocidos.join(', ')}» (existen: ${BLOQUES.join(', ')})`); process.exit(2); }
const toca = (b) => PEDIDOS.includes(b);

// Reparto: cada bloque, un proceso hijo de este mismo fichero con --solo. La salida de cada uno se
// imprime entera al acabar, para que no se mezclen.
async function repartir() {
  const arg = process.argv.find((a) => a.startsWith('--a-la-vez='));
  const juntos = arg ? Math.max(1, Number(arg.split('=')[1]) || 1) : Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2)));
  const cola = [...BLOQUES];
  const res = [];
  const lanzar = (bloque) => new Promise((ok) => {
    const t0 = Date.now();
    const args = [new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), `--solo=${bloque}`];
    if (CAPTURAS) args.push(`--capturas=${path.join(CAPTURAS, bloque)}`);
    const hijo = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let salida = '';
    hijo.stdout.on('data', (x) => { salida += x; });
    hijo.stderr.on('data', (x) => { salida += x; });
    hijo.on('close', (codigo) => {
      const m = salida.match(/(\d+) comprobaciones, (\d+) fallan/);
      console.log(`\n──── ${bloque} (${Math.round((Date.now() - t0) / 1000)} s) ────\n${salida.trim()}`);
      // Sin recuento no hay resultado, salga con el código que salga.
      res.push({ bloque, n: m ? Number(m[1]) : 0, fallan: m ? Number(m[2]) : 0, codigo: m ? codigo : 2 });
      ok();
    });
  });
  await Promise.all(Array.from({ length: juntos }, async () => { while (cola.length) await lanzar(cola.shift()); }));
  const suma = (k) => res.reduce((a, r) => a + r[k], 0);
  const rotos = res.filter((r) => r.codigo !== 0 && r.codigo !== 1).map((r) => r.bloque);
  console.log(`\nAtlas POCUS en navegador — ${suma('n')} comprobaciones en ${res.length} bloques, ${suma('fallan')} fallan.`);
  if (rotos.length) { console.log(`INCONCLUSO: no terminaron ${rotos.join(', ')}`); process.exit(2); }
  if (suma('fallan')) process.exit(1);
  console.log('Todas pasan.');
  process.exit(0);
}

const inconcluso = (msg) => {
  console.log(`INCONCLUSO: ${msg}`);
  limpiar();
  process.exit(2);
};

// ── Chrome ──────────────────────────────────────────────────────────────────────────────────
const candidatos = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const CHROME = candidatos.find((c) => fs.existsSync(c));

// ── Servidor local: el repo tal cual, con el gate desactivado en memoria ────────────────────
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.jpg': 'image/jpeg' };
const GATE = 'async function checkPocusGate() {';
// Cómo sirve el servidor pocus-refs.json: 'normal' | '404' | 'invalido' | 'lento'.
let modoRefs = 'normal';
// «lento»: la respuesta se retiene hasta que la prueba la suelta. Con un plazo fijo (4 s), los bloques
// en paralelo podían tardar más en abrir la página que el plazo, y la prueba fallaba sin motivo.
const refsRetenidas = [];
// La página ha terminado con las fuentes, bien o mal: se lee su estado, no se cuenta el tiempo.
async function refsResueltas(ev) {
  for (let i = 0; i < 100; i++) {
    if (await ev(`typeof _refsEstado === 'undefined' || _refsEstado !== 'cargando'`)) { await espera(300); return; }
    await espera(100);
  }
  // Sin salir: la comprobación que viene detrás dirá qué ve la página.
}
async function soltarRefs(ev) {
  let sueltas = 0;
  for (let i = 0; i < 100; i++) {
    const tanda = refsRetenidas.splice(0);
    tanda.forEach((responder) => responder());
    sueltas += tanda.length;
    // Se espera a lo que dice la página, no a un plazo: «cargando» hasta que ha pintado las fuentes.
    if (sueltas && (await ev(`typeof _refsEstado === 'undefined' || _refsEstado !== 'cargando'`))) { await espera(300); return; }
    await espera(100);
  }
  inconcluso(sueltas ? 'pocus-refs.json servido y la página sigue «cargando» a los 10 s' : 'la página no ha pedido pocus-refs.json en 10 s');
}
const REF_QUITADA = 'aaa_uspstf_2019'; // fuente del AAA (zona epigástrica) que se retira en el modo «parcial»
let servidor, chrome, perfil, ws;

function limpiar() {
  try { ws && ws.close(); } catch {}
  try { chrome && chrome.kill(); } catch {}
  try { servidor && servidor.close(); } catch {}
  // Chrome tarda un instante en soltar el perfil en Windows; si no se deja borrar, se queda en temp.
  try { perfil && fs.rmSync(perfil, { recursive: true, force: true, maxRetries: 3 }); } catch {}
}

const espera = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Aserciones ──────────────────────────────────────────────────────────────────────────────
let total = 0;
const fallos = [];
function comprobar(nombre, ok, detalle) {
  total++;
  if (ok) console.log(`  ok  ${nombre}`);
  else {
    console.log(`  FALLA  ${nombre}${detalle !== undefined ? ' — ' + JSON.stringify(detalle) : ''}`);
    fallos.push(nombre);
  }
}

// Informes de la tanda 3 (22/12/2026). El texto de la opción es el que se copia a la historia, así
// que describe lo visto y lleva su límite: un negativo no «descarta», una medida sin corte validado
// solo dice «Medido» y ningún campo propone tratar. Los valores son los de cada ficha.
async function probarInformes({ abrir, ev, base }) {
  const rellenar = async (slug, valores) => {
    await abrir(`${base}?ficha=${slug}`, 1366, 800, false);
    const sel = `document.querySelector('.content-card[data-ficha="${slug}"]')`;
    for (let i = 0; i < 25 && !(await ev(`!!${sel}`).catch(() => false)); i++) await espera(200);
    return ev(`(async () => { const c = ${sel}; if (!c) return null;
      [...c.querySelectorAll('.tab-button')].find(b => b.textContent.includes('Informe')).click();
      await new Promise(r => setTimeout(r, 150));
      const etiquetas = {}, ausentes = [];
      for (const [campo, v] of ${JSON.stringify(valores)}) {
        const radio = [...c.querySelectorAll('input[type="radio"]')].find(x => x.name.endsWith('-' + campo) && x.value === v);
        const el = radio || [...c.querySelectorAll('select, input[type="number"]')].find(x => x.id.endsWith('-' + campo));
        if (!el) { ausentes.push(campo); continue; }
        if (radio) radio.checked = true; else el.value = v;
        if (!radio && el.value !== String(v)) { ausentes.push(campo + '=' + v); continue; }
        el.dispatchEvent(new Event(el.type === 'number' ? 'input' : 'change', { bubbles: true }));
        const b = document.getElementById((radio ? radio.name : el.id) + '-badge');
        etiquetas[campo + '=' + v] = b ? [b.textContent.trim(), b.className.replace('measure-badge', '').trim()] : null;
      }
      // Lo que de verdad se copia: se intercepta el portapapeles y se pulsa el botón.
      let copiado = null;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (t) => { copiado = t; return Promise.resolve(); } } });
      const copiar = c.querySelector('[id^="btnCopy-"]'); if (copiar) copiar.click();
      return { ausentes, etiquetas, copiado, texto: (c.querySelector('[id^="rptxt-"]') || {}).value || '',
        asistente: !!c.querySelector('.rp-auto-panel'), verdes: c.querySelectorAll('.measure-badge.badge-normal').length }; })()`);
  };
  const listo = (r) => !!r && r.ausentes.length === 0;
  const TRATAR = /infiltrar|drenaje|antibi|cirug|fisioterapia/i;

  let r = await rellenar('pocus-ocular', [['dvno_od', 4.9], ['dvno_od', 5], ['dvno_od', 5.05], ['dvno_oi', 5.3], ['desprendimiento', 'no_visible'], ['hemorragia_vitrea', 'no_visible']]);
  comprobar('Ocular · la vaina no deja hueco en 5 mm, no sale en verde y ningún negativo descarta',
    listo(r) && r.verdes === 0 && !r.asistente
      && ['dvno_od=4.9', 'dvno_od=5'].every((k) => /^≤ 5 mm: no descarta/.test(r.etiquetas[k][0]))
      && ['dvno_od=5.05', 'dvno_oi=5.3'].every((k) => /^> 5 mm: posible, no la confirma/.test(r.etiquetas[k][0]))
      && /Membrana en el vítreo: No se ve \(no descarta un desprendimiento\)/.test(r.texto)
      && /Ecos en el vítreo: No se ven \(no descarta hemorragia vítrea\)/.test(r.texto), r);
  const LIMITE_VAINA = /no descarta ni confirma hipertensión intracraneal/;
  comprobar('Ocular · al pulsar Copiar, la medida de la vaina sale con su límite', listo(r) && /DVNO OD: 5\.05 mm/.test(r.copiado || '') && LIMITE_VAINA.test(r.copiado || ''), r);
  await ev(`sessionStorage.clear()`); // sin esto, la página recupera (bien) el borrador del caso anterior
  r = await rellenar('pocus-ocular', [['desprendimiento', 'no_visible']]);
  comprobar('Ocular · sin medida de la vaina, el texto copiado no habla de ella', listo(r) && /Membrana en el vítreo/.test(r.copiado || '') && !LIMITE_VAINA.test(r.copiado), r);

  r = await rellenar('tendinopatia-rotura-de-aquiles', [['aquiles_grosor', 5.5], ['aquiles_grosor', 9.5], ['aquiles_grosor_contra', 5.2], ['aquiles_continuidad', 'integro'], ['aquiles_dinamica', 'transmite']]);
  comprobar('Aquiles · el grosor solo dice «Medido», se compara con el otro lado y un tendón continuo no descarta la rotura',
    listo(r) && r.verdes === 0
      && ['aquiles_grosor=5.5', 'aquiles_grosor=9.5', 'aquiles_grosor_contra=5.2'].every((k) => r.etiquetas[k][0] === 'Medido')
      && /Grosor del otro lado: 5\.2 mm/.test(r.texto) && /no descarta rotura si la clínica la sugiere/.test(r.texto), r);

  r = await rellenar('epicondilitis-lateral', [['epicondilo_patron', 'tendinop'], ['epicondilo_doppler', 'presente'], ['epicondilo_doppler', 'ausente']]);
  comprobar('Epicondilitis · el Doppler no habla de fase activa, su ausencia no sale en rojo y no se propone tratar',
    listo(r) && !/badge-(alert|normal)/.test(r.etiquetas['epicondilo_doppler=ausente'][1])
      && !/activa/i.test(r.etiquetas['epicondilo_doppler=presente'][0])
      && /Flujo Doppler en el tendón: No visible \(no descarta la tendinopatía\)/.test(r.texto) && !TRATAR.test(r.texto), r);

  r = await rellenar('tenosinovitis-de-de-quervain', [['dq_tabique', 'completo'], ['dq_liquido', 'no_visible']]);
  comprobar('De Quervain · el tabique se describe sin ordenar infiltrar y la falta de líquido no sale en rojo',
    listo(r) && !/badge-alert/.test(r.etiquetas['dq_liquido=no_visible'][1])
      && /Completo \(dos compartimentos separados\)/.test(r.texto) && !TRATAR.test(r.texto + r.etiquetas['dq_tabique=completo'][0]), r);

  // Ronda 12 de Codex (22/12/2026): ni el Doppler mide actividad, ni un corte de grosor hace una bursitis,
  // ni un signo aislado confirma un varicocele.
  r = await rellenar('fascitis-plantar', [['fascia_doppler', 'presente'], ['fascia_doppler', 'ausente']]);
  comprobar('Fascitis · la señal Doppler no se llama actividad y su ausencia no descarta',
    listo(r) && /no mide actividad/.test(r.etiquetas['fascia_doppler=presente'][0]) && !/badge-(alert|normal)/.test(r.etiquetas['fascia_doppler=ausente'][1])
      && /No visible \(no descarta la fascitis\)/.test(r.copiado || '') && !/inflama/i.test(r.copiado), r);
  r = await rellenar('bursitis-subacromial-subdeltoidea', [['bursa_grosor', 2], ['bursa_grosor', 5.5], ['bursa_grosor_contra', 1.2]]);
  comprobar('Bursitis · el grosor solo dice «Medido» en los dos hombros y se copia con su límite',
    listo(r) && ['bursa_grosor=2', 'bursa_grosor=5.5', 'bursa_grosor_contra=1.2'].every((k) => r.etiquetas[k][0] === 'Medido')
      && /otro hombro\): 1\.2 mm/.test(r.copiado || '') && /Ningún grosor de la bursa establece ni descarta/.test(r.copiado), r);
  r = await rellenar('varicocele', [['varicocele_diametro', 3], ['varicocele_diametro', 3.05], ['varicocele_reflujo', 'breve'], ['varicocele_reflujo', 'mas_2s']]);
  comprobar('Varicocele · diámetro y reflujo se leen juntos, con la duración, y nada dice «confirmado»',
    listo(r) && /^≤ 3 mm/.test(r.etiquetas['varicocele_diametro=3'][0]) && /^> 3 mm: valorar junto con el reflujo/.test(r.etiquetas['varicocele_diametro=3.05'][0])
      && /no llega/.test(r.etiquetas['varicocele_reflujo=breve'][0]) && /Más de 2 segundos \(criterio de la EAU si/.test(r.copiado || '')
      && !/confirmado|normal/i.test(r.copiado + JSON.stringify(r.etiquetas).replace(/badge-\w+/g, '')), r);

  // De Quervain: Técnica y Perlas describen la imagen y no dicen cómo ni dónde pinchar (D-9).
  const dq = await ev(`(() => { const a = pocusData.find(x => x.title === 'Tenosinovitis de De Quervain'); return a ? a.content.technique + a.content.pearls : null; })()`).catch(() => null);
  comprobar('De Quervain · Técnica y Perlas no dan instrucciones de infiltración', !!dq && !/aguja|inyectar|pinchar|para infiltraci|bastó con/i.test(dq), dq);

  // Dos fichas por zona: el asistente se elige por los campos, no por la zona.
  r = await rellenar('patologia-parotidea-y-submandibular', [['glandula_patron', 'litiasis'], ['glandula_omeract', 'g2']]);
  comprobar('Parótida · copia lo rellenado y no el texto de Adenopatías; OMERACT 2 no se convierte en diagnóstico',
    listo(r) && !r.asistente && /Hallazgo principal: Cálculo en conducto o glándula/.test(r.texto)
      && /Grado 2: áreas oscuras focales \(apoya Sjögren, no lo confirma\)/.test(r.texto)
      && !/ganglio|corteza|hilio|ACR|biopsia/i.test(r.texto) && !TRATAR.test(r.texto), r);
  r = await rellenar('quiste-de-baker-diagnostico-diferencial-tvp', [['baker_presencia', 'visible'], ['baker_cuello', 'no_visible'], ['baker_roto', 'no_visibles'], ['baker_vena', 'colapsa']]);
  comprobar('Baker / TVP · copia el quiste y la vena con sus límites, y no pide los puntos de compresión de la ficha de TVP',
    listo(r) && !r.asistente && r.verdes === 0 && /Colección en la fosa poplítea: Visible/.test(r.copiado || '') && /Signos de rotura: No visibles/.test(r.copiado)
      && /Se colapsa \(solo informa de ese segmento\)/.test(r.copiado) && /no descarta una trombosis venosa profunda/.test(r.copiado)
      && !/Selecciona extremidad|Wells|confirmado|: No[,.]/.test(r.copiado), r);
  // Tanda 4 (22/12/2026): tres fichas sin tratamiento (D-9) ni cortes de grosor que su fuente no sostiene.
  r = await rellenar('dedo-en-gatillo-polea-a1', [['polea_grosor', 0.45], ['polea_grosor', 0.8], ['polea_grosor_contra', 0.4], ['gatillo_deslizamiento', 'bloqueado'], ['gatillo_doppler', 'ausente']]);
  comprobar('Dedo en gatillo · el grosor de la polea solo dice «Medido», se copia con su límite y no se propone tratar',
    listo(r) && r.verdes === 0 && ['polea_grosor=0.45', 'polea_grosor=0.8', 'polea_grosor_contra=0.4'].every((k) => r.etiquetas[k][0] === 'Medido')
      && /mismo dedo, otra mano\): 0\.4 mm/.test(r.copiado || '') && /Ningún grosor de la polea establece ni descarta/.test(r.copiado)
      && /Se detiene bajo la polea/.test(r.copiado) && /No visible \(no descarta dedo en gatillo\)/.test(r.copiado) && !TRATAR.test(r.copiado + JSON.stringify(r.etiquetas)) && !/liberaci|infiltraci/i.test(r.copiado), r);
  r = await rellenar('sindrome-dolor-trocantereo-mayor-stgm', [['stgm_tendinop', 'sin_cambios'], ['stgm_bursa', 'no_visible'], ['stgm_resorte', 'no_visible']]);
  comprobar('Trocánter · lo que no se ve no sale en rojo ni descarta el síndrome, y no se propone tratar',
    listo(r) && Object.values(r.etiquetas).every(([, c]) => !/badge-(alert|normal)/.test(c)) && /bolsa trocantérea: No visible \(lo más frecuente; no descarta el síndrome\)/.test(r.copiado || '')
      && !/: No[.,]/.test(r.copiado) && !TRATAR.test(r.copiado), r);
  r = await rellenar('neuroma-de-morton', [['morton_diametro', 4], ['morton_diametro', 6], ['morton_mulder', 'sin_nodulo'], ['morton_mulder', 'positivo']]);
  comprobar('Morton · el diámetro solo dice «Medido» y se copia con su límite; no ver nódulo no lo descarta',
    listo(r) && r.verdes === 0 && r.etiquetas['morton_diametro=4'][0] === 'Medido' && r.etiquetas['morton_diametro=6'][0] === 'Medido'
      && /no lo descarta/.test(r.etiquetas['morton_mulder=sin_nodulo'][0]) && /El tamaño del nódulo no establece ni descarta/.test(r.copiado || ''), r);
  r = await rellenar('neumonia-consolidacion-pulmonar', [['neumonia_consolidacion', 'no_visible'], ['neumonia_derrame', 'no']]);
  comprobar('Neumonía · «no visible» no sale en rojo, dice que no descarta la profunda y el derrame no se copia como «No»',
    listo(r) && !/badge-alert/.test(r.etiquetas['neumonia_consolidacion=no_visible'][1]) && /no descarta una neumonía que no llegue a la pleura/.test(r.copiado || '') && /Derrame paraneumónico: No visible/.test(r.copiado), r);
  await ev(`sessionStorage.clear()`); // misma ficha dos veces: sin esto recupera el borrador anterior
  r = await rellenar('neumonia-consolidacion-pulmonar', [['neumonia_broncograma', 'ausente'], ['neumonia_broncograma', 'dinamico'], ['neumonia_broncograma', 'estatico']]);
  comprobar('Neumonía · el broncograma apoya o no distingue; ni su tipo ni su falta se convierten en diagnóstico',
    listo(r) && !/badge-normal/.test(r.etiquetas['neumonia_broncograma=ausente'][1]) && r.etiquetas['neumonia_broncograma=dinamico'][0] === 'Apoya neumonía'
      && r.etiquetas['neumonia_broncograma=estatico'][0] === 'No las distingue' && /no distingue neumonía de atelectasia/.test(r.copiado || ''), r);
  r = await rellenar('sindrome-del-tunel-carpiano', [['nervio_bifido', 'no_bifido']]);
  comprobar('Túnel carpiano · un nervio no bífido no sale en rojo', listo(r) && !/badge-alert/.test(r.etiquetas['nervio_bifido=no_bifido'][1]) && /Forma del nervio mediano: No bífido/.test(r.copiado || ''), r);
  // El «No» solo es rojo donde avisa de un fallo de la propia exploración.
  r = await rellenar('paracentesis-ecoguiada', [['distancias', 'no'], ['vaso', 'no'], ['muestra', 'no']]);
  comprobar('Paracentesis · «No» en rojo si no se cumplen las distancias, y no si falta enviar la muestra; cada uno se copia con su texto',
    listo(r) && /badge-alert/.test(r.etiquetas['distancias=no'][1]) && !/badge-alert/.test(r.etiquetas['muestra=no'][1] + r.etiquetas['vaso=no'][1])
      && /No se cumplen/.test(r.copiado || '') && /Vaso en el trayecto \(Doppler\): No visible/.test(r.copiado) && /Muestra para análisis: No enviada/.test(r.copiado), r);
  const d9 = await ev(`(() => ['Dedo en Gatillo / Polea A1', 'Síndrome Dolor Trocantéreo Mayor (STGM)', 'Neuroma de Morton'].map(n => { const a = pocusData.find(x => x.title === n); return a ? [n, a.content.technique + a.content.findings + a.content.evidence + a.content.pearls + JSON.stringify(a.content.reportFields)] : [n, null]; }))()`).catch(() => []);
  const conTratamiento = d9.filter(([, txt]) => !txt || /corticoid|percut|fisioterapia|primera línea|para infiltraci|infiltración (corticoidea|bursa)|cirugía en/i.test(txt)).map(([n]) => n);
  comprobar('Dedo en gatillo, trocánter y Morton · ninguna pestaña propone tratamiento (D-9)', d9.length === 3 && conTratamiento.length === 0, conTratamiento);

  // 30/12/2026: el Informe de Adenopatías puntuaba sin fuente y daba «Reactivo probable» a un ganglio
  // supraclavicular con bordes irregulares. Ahora describe: ninguna combinación clasifica ni colorea.
  const VEREDICTO = /reactiv|sospech|indeterminad|favorable|benign|malign|probable|valorar|derivaci/i;
  const ganglio = (o) => Object.entries({ lado: 'izquierdo', nivel: 'supraclavicular', eje_largo: 19, eje_corto: 9, corteza: 3, hilio: 'yes', doppler: 'hiliar', ecoestructura: 'homogenea', bordes: 'lisos', ...o });
  for (const [caso, o] of [['supraclavicular con bordes irregulares', { bordes: 'irregulares' }], ['todo favorable', { nivel: 'ii', corteza: 2 }], ['intermedio', { eje_corto: 11, doppler: 'mixto' }], ['todo desfavorable', { eje_corto: 18, corteza: 6, hilio: 'no', doppler: 'periferico', ecoestructura: 'necrosis', bordes: 'irregulares' }]]) {
    await ev(`sessionStorage.clear()`);
    r = await rellenar('adenopatias-cervicales', ganglio(o));
    const panel = await ev(`(() => { const p = document.querySelector('.content-card[data-ficha="adenopatias-cervicales"] .rp-auto-panel'); return { grid: p.querySelector('.rp-auto-grid').innerText, texto: p.querySelector('[id^="neck-suggestion-"]').innerText, color: p.querySelectorAll('.badge-normal, .badge-warn, .badge-alert, .rp-chip').length }; })()`);
    comprobar(`Adenopatías · ${caso}: describe el ganglio, no lo clasifica ni le pone color`,
      listo(r) && !VEREDICTO.test((r.copiado || '') + panel.grid + panel.texto + JSON.stringify(r.etiquetas)) && panel.color === 0
        && Object.values(r.etiquetas).every((e) => e && e[1] === 'badge-info')
        && /Ganglio cervical lateral izquierdo .* mm, relación L\/C .*corteza de .*bordes .*hilio .*Doppler .*Descripción ecográfica, sin clasificar el ganglio\./.test(r.copiado || ''), { r, panel });
  }
  await ev(`sessionStorage.clear()`);
  for (const [slug, nombre] of [['adenopatias-cervicales', 'Adenopatías'], ['trombosis-venosa-profunda-tvp', 'TVP']]) {
    r = await rellenar(slug, []);
    comprobar(`${nombre} · conserva su asistente del Informe`, listo(r) && r.asistente, r);
  }
}

// Buscador en la página (22/12/2026): «Valores normales» se encuentra y lleva a su fila; el resto de la
// lógica la mide pocus-test-buscador.mjs fuera del navegador.
async function probarBuscador({ abrir, ev, base, desbordes }) {
  const buscar = (q) => ev(`(async () => { const i = document.getElementById('atlas-search-input'); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event('input')); await new Promise(r => setTimeout(r, 150));
    return { titulos: [...document.querySelectorAll('.atlas-search-title')].map(x => x.textContent), marcas: [...document.querySelectorAll('.atlas-search-item mark')].map(x => x.textContent), donde: [...document.querySelectorAll('.atlas-search-where')].map(x => x.textContent), vacio: !!document.querySelector('.atlas-search-empty') }; })()`);
  // Intro sobre el resultado activo, como lo haría el teclado, y espera a que el desplazamiento acabe.
  const intro = () => ev(`(async () => { document.getElementById('atlas-search-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    let y = -1; for (let i = 0; i < 30; i++) { await new Promise(r => setTimeout(r, 150)); if (scrollY === y && i > 4) break; y = scrollY; }
    const h = document.querySelector('header').getBoundingClientRect(), f = document.querySelector('.atlas-hit-block, [data-vr] mark.atlas-hit'), fila = f && f.closest('[data-vr]'), r = fila && fila.getBoundingClientRect();
    return { url: location.search, fila: fila && fila.dataset.vr, texto: fila && fila.innerText.slice(0, 60), visible: !!r && r.top >= h.bottom - 1 && r.top < innerHeight, resaltado: [...document.querySelectorAll('mark.atlas-hit')].map(x => x.textContent) }; })()`);
  for (const [nombre, ancho, alto, tactil] of [['escritorio', 1366, 800, false], ['móvil', 390, 844, true]]) {
    console.log(`\nBuscador · Valores normales, ${nombre}`);
    await abrir(base, ancho, alto, tactil);
    let r = await buscar('colédoco');
    comprobar(`[${nombre}] «colédoco» ofrece la tabla de valores con sus dos medidas`, r.titulos[0] === 'Valores normales de referencia' && r.donde.filter((x) => x === 'Valores normales › Abdomen').length === 2, r);
    r = await intro();
    comprobar(`[${nombre}] Intro abre la tabla y baja hasta la fila del colédoco, resaltada y a la vista`, r.url === '?vista=valores' && r.fila === 'abdomen-4' && r.visible && r.resaltado.includes('Colédoco'), r);
    const d = await desbordes();
    comprobar(`[${nombre}] la tabla abierta desde el buscador no desborda`, d.scrollW <= d.vw && d.fuera === 0, d);
    await abrir(base, ancho, alto, tactil);
    r = await buscar('bazo niño');
    r = await intro();
    comprobar(`[${nombre}] «bazo niño» lleva a la calculadora pediátrica del bazo`, r.fila === 'ped-bazo' && r.visible, r);
  }
  await abrir(base, 1366, 800, false);
  let r = await buscar('ascitis');
  comprobar('«ascitis» da primero Paracentesis y no resalta «fascitis»', /Paracentesis/.test(r.titulos[0]) && r.marcas.length > 0 && r.marcas.every((x) => /^ascitis$/i.test(x)) && !r.titulos.includes('Fascitis Plantar'), r);
  r = await buscar('mioma');
  comprobar('«mioma» dice que ninguna ficha lo trata', r.vacio && !r.titulos.length, r);
}

// Accesibilidad (25/12/2026). Lo que un lector de pantalla o el teclado necesitan y no se ve en una
// captura, y el contraste de todos los textos de todas las fichas, también los de los esquemas SVG.
async function probarAccesibilidad({ abrir, ev, base, tecla, raton, clic, centro, menuVisible, captura }) {
  console.log('\nAccesibilidad');
  const pestanas = () => ev(`(() => { const c = document.querySelector('.content-card'), l = c.querySelector('[role="tablist"]'), t = [...l.querySelectorAll('[role="tab"]')];
    return { titulo: (document.getElementById(l.getAttribute('aria-labelledby')) || {}).textContent, tabs: t.length, botones: c.querySelectorAll('.tab-button').length,
      sel: t.filter(b => b.getAttribute('aria-selected') === 'true').map(b => b.textContent.trim()), tabulables: t.filter(b => b.tabIndex === 0).map(b => b.textContent.trim()),
      paneles: t.every(b => { const p = document.getElementById(b.getAttribute('aria-controls')); return !!p && p.getAttribute('role') === 'tabpanel' && p.getAttribute('aria-labelledby') === b.id && (getComputedStyle(p).display !== 'none') === (b.getAttribute('aria-selected') === 'true'); }),
      foco: document.activeElement.textContent.trim().slice(0, 30), altos: t.map(b => Math.round(b.getBoundingClientRect().height)) }; })()`);
  const TVP = base + '?ficha=trombosis-venosa-profunda-tvp';
  await abrir(TVP, 1366, 800, false);
  await espera(400);
  let r = await pestanas();
  comprobar('las pestañas de la ficha son un grupo con el título de la ficha y dicen cuál está abierta',
    /TVP/.test(r.titulo || '') && r.tabs >= 5 && r.tabs === r.botones && r.sel.join() === 'Hallazgos Clave' && r.tabulables.join() === 'Hallazgos Clave' && r.paneles, r);
  await ev(`document.querySelector('.content-card [role="tab"]').focus()`);
  await tecla('ArrowRight', 'ArrowRight', 39);
  r = await pestanas();
  comprobar('la flecha mueve el foco a la pestaña siguiente sin abrirla', r.foco === 'Técnica' && r.sel.join() === 'Hallazgos Clave', r);
  await ev(`document.activeElement.click()`);
  r = await pestanas();
  comprobar('al abrirla, el estado, el tabulador y el panel cambian juntos', r.sel.join() === 'Técnica' && r.tabulables.join() === 'Técnica' && r.paneles, r);
  await tecla('End', 'End', 35);
  const ultima = (await pestanas()).foco;
  await tecla('ArrowRight', 'ArrowRight', 39);
  comprobar('Fin lleva a la última y la flecha da la vuelta a la primera', /Informe/.test(ultima) && (await pestanas()).foco === 'Hallazgos Clave', ultima);
  await ev(`(async () => { const i = document.getElementById('atlas-search-input'); i.value = 'compresibilidad'; i.dispatchEvent(new Event('input')); await new Promise(r => setTimeout(r, 200)); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await new Promise(r => setTimeout(r, 900)); })()`);
  r = await ev(`[...document.querySelectorAll('.content-card')].every(c => { const a = c.querySelectorAll('.tab-button.active'), s = c.querySelectorAll('[aria-selected="true"]'); return a.length === 1 && s.length === 1 && a[0] === s[0]; })`);
  comprobar('al llegar desde el buscador, la pestaña anunciada es la que se ve', r === true, r);

  await abrir(base, 1366, 800, false);
  r = await ev(`({ zoom: [...document.querySelectorAll('.zoom-button')].map(b => b.getAttribute('aria-label')), logo: (() => { const l = document.querySelector('header [role="button"]'); return [l.getAttribute('aria-label'), l.title, l.innerText.replace(/\\s+/g, ' ').trim()]; })() })`);
  comprobar('los tres botones de zoom del maniquí tienen nombre', r.zoom.length === 3 && r.zoom.every((x) => /maniquí/.test(x || '')) && new Set(r.zoom).size === 3, r.zoom);
  comprobar('el nombre del logotipo es su texto visible', !r.logo[0] && /inicio/.test(r.logo[1]) && /^Atlas POCUS/.test(r.logo[2]), r.logo);
  const expandidos = () => ev(`[...document.querySelectorAll('.nav-chip-has-dropdown')].map(b => b.getAttribute('aria-expanded')).join()`);
  const CERRADOS = 'false,false,false,false';
  comprobar('los menús de la barra empiezan anunciados como cerrados', (await expandidos()) === CERRADOS, await expandidos());
  const chip = await centro(`document.querySelectorAll('.nav-chip-has-dropdown')[1]`);
  await raton('mouseMoved', chip.x, chip.y);
  await espera(150);
  let e = await expandidos();
  comprobar('con el ratón encima, el menú se abre y lo anuncia', (await menuVisible(1)) && e === 'false,true,false,false', e);
  await clic(chip.x, chip.y);
  await espera(150);
  e = await expandidos();
  comprobar('al pulsarlo abierto, se cierra y lo anuncia', !(await menuVisible(1)) && e === CERRADOS, e);
  await raton('mouseMoved', 700, 600);
  await ev(`document.querySelector('#system-nav .nav-chip').focus()`);
  await tecla('Tab', 'Tab', 9);
  await espera(150);
  e = await expandidos();
  comprobar('al llegar con el tabulador, el menú se abre y lo anuncia', (await menuVisible(0)) && e === 'true,false,false,false', e);
  await captura('menu-con-teclado');

  await abrir(TVP, 390, 844, true);
  await espera(400);
  r = await pestanas();
  comprobar('[móvil] todas las pestañas miden al menos 44 px de alto', r.altos.length >= 5 && r.altos.every((x) => x >= 44), r.altos);
  await captura('movil-pestanas');

  // Sin borradores: el Informe pendiente de elegir se atenúa a propósito y no se puede usar.
  await ev(`sessionStorage.clear()`);
  // Tabla que se desplaza de lado: si no recibe el foco, con teclado no se ve entera. Contraste: 4,5
  // (3 en texto grande). Un fondo con degradado o imagen no se puede medir así: se enseña aparte. Los
  // signos sueltos (▶, →, –) son adorno y no cuentan.
  r = await ev(`(async () => {
    const num = (c) => { const m = (c || '').match(/[\\d.]+/g); return m && /^rgb/.test(c) ? [+m[0], +m[1], +m[2], m[3] === undefined ? 1 : +m[3]] : null; };
    const sobre = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
    const lum = (c) => { const [x, y, z] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * x + 0.7152 * y + 0.0722 * z; };
    const razon = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    const fondo = (el) => { const capas = []; for (let p = el; p; p = p.parentElement) { const e = getComputedStyle(p); if (e.backgroundImage !== 'none') return null; const c = num(e.backgroundColor); if (c && c[3] > 0) { capas.push(c); if (c[3] === 1) break; } } return capas.reverse().reduce((b, c) => sobre(c, b), [255, 255, 255, 1]); };
    const fondoSvg = (t) => { const svg = t.ownerSVGElement; let b = fondo(svg); if (!b) return null; const caja = t.getBBox(), m = t.getCTM();
      const centro = new DOMPoint(caja.x + caja.width / 2, caja.y + caja.height / 2).matrixTransform(m);
      for (const f of svg.querySelectorAll('rect, circle, ellipse, path, polygon')) { if (!(f.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING) || f.closest('defs, clipPath, mask')) continue;
        const e = getComputedStyle(f); if (e.fill === 'none' || !f.isPointInFill(centro.matrixTransform(f.getCTM().inverse()))) continue;
        const c = num(e.fill); if (!c) return null; c[3] *= +e.fillOpacity * +e.opacity; b = sobre(c, b); } return b; };
    const bajos = {}, sinTeclado = []; const sinMedir = []; let medidos = 0;
    const anotar = (donde, texto, r, a, b) => { const k = donde + ' · ' + texto.trim().slice(0, 40) + ' · ' + r.toFixed(2); bajos[k] = (bajos[k] || 0) + 1; };
    const barrer = (donde) => { const raiz = document.getElementById('content-area');
      document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
      raiz.querySelectorAll('*').forEach((el) => { if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX) && el.clientWidth && el.tabIndex < 0 && !el.querySelector('a, button, input, select, textarea, [tabindex="0"]')) sinTeclado.push(donde + ' · ' + el.className); });
      const w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) { const el = n.parentElement; if (!/[\\p{L}\\p{N}]/u.test(n.data) || !el.checkVisibility({ visibilityProperty: true }) || el.closest('script, style, title, desc, option, :disabled')) continue;
        const svg = el.closest('svg'), e = getComputedStyle(el), b = svg ? fondoSvg(el.closest('text')) : fondo(el), a = num(svg ? e.fill : e.color);
        if (!a || !b) { sinMedir.push(donde + ' · ' + n.data.trim().slice(0, 30)); continue; }
        for (let p = el; p && p !== raiz; p = p.parentElement) a[3] *= +getComputedStyle(p).opacity;
        medidos++; const px = parseFloat(e.fontSize), grande = !svg && (px >= 24 || (px >= 18.66 && +e.fontWeight >= 700));
        const r = razon(sobre(a, b), b); if (r < (grande ? 3 : 4.5)) anotar(donde, n.data, r); } };
    for (const z of [...new Set(pocusData.map((a) => a.segment))]) { await window.renderSegmentContent(z); document.querySelectorAll('.tab-content').forEach((p) => p.classList.add('active')); await new Promise((r) => setTimeout(r, 30)); barrer(z); }
    await window.mostrarValoresReferencia({ escribirUrl: false }); await new Promise((r) => setTimeout(r, 200)); barrer('valores');
    window.resetToWelcome({ escribirUrl: false }); await new Promise((r) => setTimeout(r, 200)); barrer('portada');
    return { medidos, sinMedir, bajos: Object.entries(bajos).map(([k, n]) => k + (n > 1 ? ' ×' + n : '')), sinTeclado };
  })()`);
  if (r.sinMedir.length) console.log('  sin medir (mirar a ojo): ' + [...new Set(r.sinMedir)].join(' | '));
  comprobar('[móvil] ninguna tabla que se desplaza de lado queda fuera del teclado', r.sinTeclado.length === 0, r.sinTeclado);
  comprobar(`ningún texto por debajo del contraste mínimo (${r.medidos} medidos, ${r.sinMedir.length} sin medir por su fondo)`, r.medidos > 5000 && r.bajos.length === 0, r.bajos);

  // Que un enlace parezca un enlace (26/12/2026): 254 de los 341 de las fichas, casi todos «DOI»,
  // tenían el color del texto y ningún subrayado. axe no lo ve, porque no sabe que ahí debía haber algo.
  await abrir(base, 1366, 800, false);
  const mudos = await ev(`(async () => { let n = 0; const malos = []; const sinDestino = []; for (const s of [...new Set(pocusData.map(a => a.segment))]) { await window.renderSegmentContent(s); document.querySelectorAll('.tab-content').forEach(t => t.classList.add('active')); for (const a of document.querySelectorAll('.tab-content p a, .tab-content li a, .tab-content td a')) { n++; if (!getComputedStyle(a).textDecorationLine.includes('underline')) malos.push(s + ': ' + a.textContent.trim().slice(0, 40)); const h = a.getAttribute('href'); if (h.startsWith('#ref-') && !document.querySelector(h)) sinDestino.push(s + ' ' + h); } } return { n, malos: malos.length, ejemplos: malos.slice(0, 5), sinDestino }; })()`);
  comprobar('todos los enlaces del texto de las fichas van subrayados', mudos.n > 300 && mudos.malos === 0, mudos);
  comprobar('cada enlace a una fuente llega a su entrada en «Fuentes de Evidencia»', mudos.n > 300 && mudos.sinDestino.length === 0, mudos.sinDestino);
}

async function main() {
  if (!fs.existsSync(HTML)) inconcluso(`no encuentro ${HTML}`);
  if (typeof WebSocket === 'undefined') inconcluso(`este Node (${process.version}) no trae WebSocket; hace falta Node 22 o superior`);
  if (!CHROME) inconcluso('no encuentro Chrome, Chromium ni Edge; indica la ruta con CHROME_PATH');

  const original = fs.readFileSync(HTML, 'utf8');
  if (!original.includes(GATE)) inconcluso(`no encuentro «${GATE}» en pocus.html: sin él no puedo abrir la página`);

  servidor = http.createServer((req, res) => {
    const ruta = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const f = path.resolve(RAIZ, '.' + ruta);
    if (!f.startsWith(RAIZ) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
      res.writeHead(404);
      return res.end();
    }
    // Caminos de fallo de las referencias (ver el bloque «Referencias fuera del camino crítico»).
    if (ruta === '/assets/data/pocus-refs.json' && modoRefs !== 'normal') {
      if (modoRefs === '404') { res.writeHead(404); return res.end(); }
      if (modoRefs === 'invalido') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"roto": '); }
      // 200 con JSON válido pero sin entradas, y registro al que le falta una fuente usada por la
      // zona epigástrica (revisión 3 de Codex, P2): ninguno de los dos debe callar la ausencia.
      if (modoRefs === 'vacio') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{}'); }
      if (modoRefs === 'parcial') {
        const refs = JSON.parse(fs.readFileSync(f, 'utf8'));
        delete refs[REF_QUITADA];
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify(refs));
      }
      if (modoRefs === 'lento') {
        const cuerpoRefs = fs.readFileSync(f);
        return refsRetenidas.push(() => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(cuerpoRefs); });
      }
    }
    let cuerpo = fs.readFileSync(f);
    // Sin SRI en memoria: los modos de abajo sirven a propósito un registro distinto (vacío,
    // parcial, inválido) para medir cómo lo cuenta la página. Con `integrity`, el navegador lo
    // rechazaría antes. La integridad la prueba pocus-test-pwa.mjs.
    if (ruta === '/pocus.html') cuerpo = original.replace(GATE, GATE + ' return true;').replace(/ integrity="[^"]*"/, '').replace(/, \{ integrity: "[^"]*" \}/, '');
    res.writeHead(200, { 'content-type': TIPOS[path.extname(f)] || 'application/octet-stream' });
    res.end(cuerpo);
  });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}/pocus.html`;

  perfil = fs.mkdtempSync(path.join(os.tmpdir(), 'pocus-ux-'));
  chrome = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--remote-debugging-port=0', `--user-data-dir=${perfil}`, 'about:blank'], { stdio: 'ignore' });

  // Chrome escribe el puerto que ha elegido en DevToolsActivePort
  let puerto;
  for (let i = 0; i < 60 && !puerto; i++) {
    try { puerto = fs.readFileSync(path.join(perfil, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim(); } catch {}
    if (!puerto) await espera(250);
  }
  if (!puerto) inconcluso('Chrome no ha abierto el puerto de depuración');
  let wsUrl;
  for (let i = 0; i < 20 && !wsUrl; i++) {
    try {
      const lista = await (await fetch(`http://127.0.0.1:${puerto}/json/list`)).json();
      wsUrl = (lista.find((t) => t.type === 'page') || {}).webSocketDebuggerUrl;
    } catch {}
    if (!wsUrl) await espera(250);
  }
  if (!wsUrl) inconcluso('Chrome no ofrece ninguna página por DevTools');

  let id = 0;
  const pendientes = new Map();
  ws = new WebSocket(wsUrl);
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pendientes.has(d.id)) {
      const p = pendientes.get(d.id);
      pendientes.delete(d.id);
      d.error ? p.ko(new Error(d.error.message)) : p.ok(d.result);
    }
  };
  await new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = () => ko(new Error('WebSocket')); });
  const send = (method, params = {}) => new Promise((ok, ko) => {
    const i = ++id;
    pendientes.set(i, { ok, ko });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
    return r.result.value;
  };
  // Este banco mide la página, no la app instalable: el service worker del atlas sirve el registro
  // de fuentes desde su caché, y taparía los modos 404, inválido, vacío y lento que se prueban
  // abajo. La app tiene su propio banco (pocus-test-pwa.mjs).
  await send('Network.enable');
  await send('Network.setBypassServiceWorker', { bypass: true });
  let nCaptura = 0;
  const captura = async (nombre) => {
    if (!CAPTURAS) return;
    fs.mkdirSync(CAPTURAS, { recursive: true });
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(CAPTURAS, `${String(++nCaptura).padStart(2, '0')}-${nombre}.png`), Buffer.from(r.data, 'base64'));
  };
  const abrir = async (url, ancho, alto, tactil) => {
    await send('Emulation.setDeviceMetricsOverride', { width: ancho, height: alto, deviceScaleFactor: 1, mobile: tactil });
    await send('Emulation.setTouchEmulationEnabled', tactil ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
    await send('Page.navigate', { url });
    // La página está lista cuando el gate ha quitado su clase y, si hay zona, las tarjetas existen.
    for (let i = 0; i < 60; i++) {
      await espera(200);
      try {
        const lista = await ev(`!document.documentElement.classList.contains('pocus-gate-pending') && !!document.querySelector('header') && (!/[?&]zona=/.test(location.search) || document.querySelectorAll('.content-card').length > 0)`);
        if (lista) { await espera(400); return; }
      } catch {}
    }
    inconcluso(`la página no llega a pintarse en ${ancho}×${alto} (${url})`);
  };
  const raton = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, ...extra });
  const clic = async (x, y) => {
    await raton('mouseMoved', x, y);
    await raton('mousePressed', x, y, { button: 'left', clickCount: 1 });
    await raton('mouseReleased', x, y, { button: 'left', clickCount: 1 });
  };
  const tocar = async (x, y) => {
    await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await espera(120);
  };
  const tecla = async (key, code, vk) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
  };
  const marcados = () => ev(`[...document.querySelectorAll('#system-nav .active')].map(e => e.innerText.trim().replace(/\\s+/g, ' ') + (e.getAttribute('aria-current') ? ' [actual]' : ''))`);
  const menuVisible = (i) => ev(`getComputedStyle(document.querySelectorAll('.nav-chip-dropdown')[${i}]).display !== 'none'`);
  const centro = (expr) => ev(`(() => { const r = (${expr}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, bottom: r.bottom }; })()`);
  // Lo que queda fuera dentro de un contenedor con desplazamiento propio (la franja de fichas de
  // la zona, una tabla en su envoltorio) no desborda: se ve desplazando ese contenedor.
  const desbordes = () => ev(`(() => { const vw = innerWidth; const recortado = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== 'visible') return true; return false; }; return { scrollW: document.documentElement.scrollWidth, vw, fuera: [...document.querySelectorAll('body *')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.right > vw + 1 && getComputedStyle(e).position !== 'fixed' && !recortado(e); }).length }; })()`);
  const MSK = `document.querySelectorAll('.nav-chip-has-dropdown')[3]`;

  let d, m;
  const FICHA_ICONO = 'exploracion-pulmonar-protocolo-blue';

  if (toca('movil')) {
  // ── Móvil ────────────────────────────────────────────────────────────────────────────────
  console.log('\nMóvil 390×844, táctil');
  await abrir(base, 390, 844, true);
  d = await desbordes();
  comprobar('portada sin desborde horizontal', d.scrollW <= d.vw && d.fuera === 0, d);
  comprobar('portada sin zona marcada en la barra', (await marcados()).length === 0, await marcados());
  await captura('movil-portada');
  // Portada con índice por aparatos (25/12/2026): la primera pantalla enseña por dónde entrar. La
  // cuenta se contrasta con la barra y con pocusData, que son las dos fuentes de las que se lee.
  const indice = () => ev(`(() => { const b = [...document.querySelectorAll('.portada-region')]; const n = (e) => Number(e.querySelector('.region-cuenta').textContent.split(' ')[0]); return { nombres: b.map(e => e.querySelector('.portada-region-nombre').textContent), barra: [...document.querySelectorAll('#system-nav .system-nav-scroll > *')].map(e => (e.querySelector('.nav-chip-has-dropdown') || e).firstChild.textContent.trim()), suma: b.reduce((a, e) => a + n(e), 0), fichas: pocusData.length, titulo: document.getElementById('portada-total').textContent, enteras: b.filter(e => e.getBoundingClientRect().bottom <= innerHeight).length, minAlto: Math.min(...b.map(e => e.getBoundingClientRect().height)), cortadas: b.filter(e => { const d = e.querySelector('.de-subzonas'); return d && d.scrollHeight > d.clientHeight + 1; }).length }; })()`);
  const ind = await indice();
  comprobar('portada · el índice sigue a la barra, en su orden, menos «Valores normales»', ind.nombres.length === 9 && JSON.stringify([...ind.nombres, 'Valores normales']) === JSON.stringify(ind.barra), ind);
  comprobar('portada · las cuentas del índice suman todas las fichas, una vez cada una', ind.suma === ind.fichas && ind.titulo === `${ind.fichas} fichas`, ind);
  comprobar('portada · en la primera pantalla del móvil caben al menos cuatro aparatos', ind.enteras >= 4, ind);
  comprobar('portada · entradas de 44 px o más y con las subzonas enteras', ind.minAlto >= 44 && ind.cortadas === 0, ind);
  for (const [nombre, parametro, valor] of [['Cardíaco', 'zona', 'cardiac'], ['Cuello', 'region', 'cuello']]) {
    await abrir(base, 390, 844, true);
    const p = await centro(`[...document.querySelectorAll('.portada-region')].find(b => b.querySelector('.portada-region-nombre').textContent === '${nombre}')`);
    await tocar(p.x, p.y);
    await espera(1000);
    const tras = await ev(`({ url: location.search, pintadas: document.querySelectorAll('.content-card, .region-fichas .zona-fichas-btn').length, portada: !!document.querySelector('.portada-indice'), flotante: getComputedStyle(document.getElementById('abrir-maniqui')).display })`);
    comprobar(`portada · tocar «${nombre}» abre su contenido y deja el botón flotante`, tras.url === `?${parametro}=${valor}` && tras.pintadas > 0 && !tras.portada && tras.flotante !== 'none', tras);
    await ev(`resetToWelcome()`);
    await espera(300);
    comprobar(`portada · al volver de «${nombre}» el índice sigue entero`, (await indice()).suma === ind.fichas);
  }

  await abrir(base + '?zona=shoulder', 390, 844, true);
  d = await desbordes();
  comprobar('zona abierta sin desborde horizontal', d.scrollW <= d.vw && d.fuera === 0, d);
  m = await marcados();
  comprobar('enlace ?zona=shoulder marca «MSK/Reuma · Hombro» y la opción Hombro', m.includes('MSK/Reuma · Hombro ▾') && m.includes('Hombro [actual]'), m);
  comprobar('sin ratón, pasar por encima no abre el desplegable', !(await menuVisible(3)));
  const altoChip = await ev(`Math.min(...[...document.querySelectorAll('.nav-chip')].map(c => c.getBoundingClientRect().height))`);
  comprobar('chips de al menos 38 px de alto con dedo', altoChip >= 38, altoChip);
  await captura('movil-hombro');

  // Desplazamiento programado (como al ir a una zona): la cabecera no se retira
  await ev(`window.scrollTo(0, 900)`);
  await espera(400);
  comprobar('un desplazamiento programado no retira la cabecera', !(await ev(`document.querySelector('header').classList.contains('cabecera-retirada')`)));
  // Gesto del usuario: bajar la retira, subir la devuelve
  await ev(`window.dispatchEvent(new Event('touchmove')); window.scrollTo(0, 1500)`);
  await espera(300);
  comprobar('al bajar con el dedo la cabecera se retira', await ev(`document.querySelector('header').classList.contains('cabecera-retirada')`));
  await captura('movil-leyendo');
  await ev(`window.dispatchEvent(new Event('touchmove')); window.scrollTo(0, 1300)`);
  await espera(300);
  comprobar('al subir con el dedo la cabecera vuelve', !(await ev(`document.querySelector('header').classList.contains('cabecera-retirada')`)));
  const altoCabecera = await ev(`Math.round(document.querySelector('header').getBoundingClientRect().height)`);
  console.log(`  (informativo) cabecera completa: ${altoCabecera} px de 844`);

  // «Buscar por motivo de consulta» con el dedo (03/12/2026). Es un atajo SECUNDARIO, decisión
  // suya: va plegado bajo el texto que invita a elegir región, porque lo canónico es navegar por
  // aparatos y con el maniquí. Abierto, el botón despliega la lista del buscador sin enfocar el
  // campo, para que el teclado virtual no tape los resultados.
  await abrir(base, 390, 844, true);
  const plegado = await ev(`(() => { const d = document.querySelector('details.consulta-entrada'); const p = [...document.querySelectorAll('#welcome-message p')].find(x => /Seleccione una región/.test(x.textContent)); return { existe: !!d, cerrado: !!d && !d.open, despuesDelTexto: !!d && !!p && (p.compareDocumentPosition(d) & Node.DOCUMENT_POSITION_FOLLOWING) > 0 }; })()`);
  comprobar('el atajo por motivo de consulta llega plegado y después del texto «Seleccione una región»', plegado.existe && plegado.cerrado && plegado.despuesDelTexto, plegado);
  await ev(`document.querySelector('details.consulta-entrada summary').scrollIntoView({ block: 'center' })`);
  await espera(200);
  const resumen = await centro(`document.querySelector('details.consulta-entrada summary')`);
  await tocar(resumen.x, resumen.y);
  await espera(200);
  comprobar('tocar el título del atajo lo despliega', await ev(`document.querySelector('details.consulta-entrada').open`));
  const chipPierna = await centro(`[...document.querySelectorAll('.consulta-chip')].find(b => b.textContent.trim() === 'Pierna hinchada')`);
  await tocar(chipPierna.x, chipPierna.y);
  await espera(400);
  const trasTocar = await ev(`({ abierta: !document.getElementById('atlas-search-results').hidden, tvp: [...document.querySelectorAll('.atlas-search-title')].some(t => /Trombosis Venosa/.test(t.textContent)), foco: document.activeElement === document.getElementById('atlas-search-input'), arriba: Math.round(document.getElementById('atlas-search-results').getBoundingClientRect().top) })`);
  comprobar('con el dedo, «Pierna hinchada» despliega resultados con la TVP', trasTocar.abierta && trasTocar.tvp, trasTocar);
  comprobar('con el dedo, el botón no enfoca el campo (no saca el teclado)', !trasTocar.foco, trasTocar);
  await captura('movil-motivo-consulta');

  // Maniquí a pantalla completa
  await abrir(base, 390, 844, true);
  const abierto = () => ev(`document.body.classList.contains('maniqui-abierto')`);
  const hayBoton = await ev(`(() => { const b = document.getElementById('abrir-maniqui-portada'); return !!b && getComputedStyle(b).display !== 'none' && b.getBoundingClientRect().bottom < innerHeight; })()`);
  comprobar('«Elegir en el maniquí» se ve en la primera pantalla del móvil', hayBoton);
  comprobar('…y en la portada el botón flotante no tapa el índice', await ev(`getComputedStyle(document.getElementById('abrir-maniqui')).display === 'none'`));
  // Sin botón, el resto de esta parte no se puede ejecutar: cuenta como fallo, no como inconcluso.
  if (hayBoton) {
  comprobar('el panel del maniquí sigue oculto hasta pedirlo', await ev(`getComputedStyle(document.querySelector('.anatomy-container')).display === 'none'`));
  const chipPortada = await centro(`document.getElementById('abrir-maniqui-portada')`);
  await tocar(chipPortada.x, chipPortada.y);
  await espera(500);
  const panel = await ev(`(() => { const p = document.querySelector('.anatomy-container').getBoundingClientRect(); const s = document.getElementById('anatomical-svg').getBoundingClientRect(); return { top: Math.round(p.top), alto: Math.round(p.height), svgArriba: Math.round(s.top), svgAbajo: Math.round(s.bottom), svgAncho: Math.round(s.width), vh: innerHeight, expandido: document.getElementById('abrir-maniqui').getAttribute('aria-expanded'), bloqueo: getComputedStyle(document.body).overflow }; })()`);
  comprobar('al tocar «Maniquí» el panel cubre la pantalla', (await abierto()) && panel.top === 0 && panel.alto === panel.vh, panel);
  // Medir el rectángulo no basta: el panel ocupaba la pantalla y aun así la cabecera quedaba
  // encima. Lo que cuenta es qué elemento recibe el toque en cada punto.
  const tapados = await ev(`[[195, 20], [195, 120], [20, 422], [370, 422], [195, 830]].filter(([x, y]) => { const e = document.elementFromPoint(x, y); return !e || !e.closest('.anatomy-container'); })`);
  comprobar('nada queda por encima del maniquí abierto (ni la cabecera ni el botón)', tapados.length === 0, tapados);
  comprobar('el dibujo entero cabe en la pantalla sin desplazar', panel.svgArriba >= 0 && panel.svgAbajo <= panel.vh, panel);
  comprobar('aria-expanded del botón y página bloqueada detrás', panel.expandido === 'true' && panel.bloqueo === 'hidden', panel);
  const zonaMenor = await ev(`Math.round(Math.min(...[...document.querySelectorAll('#vista-anterior .anatomy-segment')].map(s => { const r = s.getBoundingClientRect(); return Math.min(r.width, r.height); })))`);
  console.log(`  (informativo) dibujo de ${panel.svgAncho}×${panel.svgAbajo - panel.svgArriba} px; la zona más pequeña mide ${zonaMenor} px de lado (con zoom crece)`);
  await captura('movil-maniqui');

  const altoAntes = await ev(`document.getElementById('anatomical-svg').getBoundingClientRect().height`);
  const mas = await centro(`document.getElementById('zoom-in-btn')`);
  await tocar(mas.x, mas.y);
  await tocar(mas.x, mas.y);
  await espera(300);
  const altoDespues = await ev(`document.getElementById('anatomical-svg').getBoundingClientRect().height`);
  comprobar('el zoom agranda el dibujo dentro del marco', altoDespues > altoAntes * 1.15, { altoAntes, altoDespues });
  await ev(`resetZoom()`);
  await espera(200);

  // Girar el muñeco con el dedo (24/11/2026). Deslizar en horizontal lo estrecha con |cos θ|
  // y, pasados 90°, enseña la otra cara; al soltar completa el giro si pasó de 60°.
  const vista = () => ev(`document.getElementById('anatomical-svg').getAttribute('data-vista')`);
  const dedos = (type, puntos) => send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : puntos });
  const deslizar = async (x0, y, dx, pasos, mitad) => {
    await dedos('touchStart', [{ x: x0, y, id: 1 }]);
    let enMedio = null;
    for (let i = 1; i <= pasos; i++) {
      await dedos('touchMove', [{ x: x0 + (dx * i) / pasos, y, id: 1 }]);
      await espera(16);
      if (mitad && i === Math.round(pasos * 0.4)) enMedio = await ev(`document.getElementById('giro').getAttribute('transform')`);
    }
    await dedos('touchEnd');
    await espera(450);
    return enMedio;
  };
  comprobar('la vista anterior tiene cara y la posterior pelo en la nuca',
    await ev(`document.querySelectorAll('#vista-anterior .rasgo-relleno').length === 2 && !document.querySelector('#vista-posterior .rasgo-relleno') && !!document.querySelector('#vista-posterior .pelo')`));
  const cuerpo = await ev(`(() => { const r = document.getElementById('anatomical-svg').getBoundingClientRect(); return { x: r.x + r.width * 0.25, y: r.y + r.height * 0.45, w: r.width }; })()`);
  const estrecho = await deslizar(cuerpo.x, cuerpo.y, cuerpo.w * 0.9, 16, true);
  comprobar('al deslizar el dedo el muñeco se estrecha mientras gira', /scale\(0\.\d+ 1\)/.test(estrecho || ''), estrecho);
  comprobar('…y al soltar enseña la espalda, sin cerrar el panel ni abrir zona',
    (await vista()) === 'posterior' && (await abierto()) && !(await ev(`new URLSearchParams(location.search).get('zona')`)), await vista());
  comprobar('…sin dejar el dibujo estrechado', !(await ev(`document.getElementById('giro').getAttribute('transform')`)));
  await deslizar(cuerpo.x + 60, cuerpo.y, -30, 4);
  comprobar('un deslizamiento corto no gira', (await vista()) === 'posterior');
  await captura('movil-espalda');
  const btnAnterior = await centro(`document.querySelector('.vista-btn[data-vista="anterior"]')`);
  await tocar(btnAnterior.x, btnAnterior.y);
  await espera(600);
  comprobar('el botón Anterior gira hasta la cara', (await vista()) === 'anterior');
  const mitadSvg = await ev(`(() => { const r = document.getElementById('anatomical-svg').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const pinza = (type, d) => dedos(type, [{ x: mitadSvg.x - d, y: mitadSvg.y, id: 3 }, { x: mitadSvg.x + d, y: mitadSvg.y, id: 4 }]);
  await pinza('touchStart', 30);
  for (let i = 1; i <= 8; i++) { await pinza('touchMove', 30 + i * 6); await espera(16); }
  await pinza('touchEnd');
  await espera(300);
  const zoomPinza = await ev(`window.POCUSApp.zoomLevel`);
  comprobar('pellizcar con dos dedos amplía el dibujo', zoomPinza > 1.3, zoomPinza);
  await ev(`resetZoom()`);
  await espera(200);

  const rodillaMovil = await centro(`document.querySelector('#vista-anterior .anatomy-segment[data-segment="knee"]')`);
  await tocar(rodillaMovil.x, rodillaMovil.y);
  await espera(1500);
  comprobar('al tocar una zona el maniquí se cierra', !(await abierto()) && (await ev(`getComputedStyle(document.body).overflow`)) !== 'hidden');
  comprobar('…y abre esa zona (URL, barra y fichas)', (await ev(`new URLSearchParams(location.search).get('zona')`)) === 'knee' && (await marcados()).includes('Rodilla [actual]') && (await ev(`document.querySelectorAll('.content-card').length`)) > 0, await marcados());
  comprobar('…sin dejar el tooltip de la zona flotando', !(await ev(`document.getElementById('tooltip').classList.contains('show')`)));
  await captura('movil-tras-maniqui');

  await ev(`window.scrollTo(0, 0)`);
  await espera(200);
  comprobar('con una zona abierta, el botón flotante «Maniquí» se ve', await ev(`getComputedStyle(document.getElementById('abrir-maniqui')).display !== 'none'`));
  const chipManiqui = await centro(`document.getElementById('abrir-maniqui')`);
  await tocar(chipManiqui.x, chipManiqui.y);
  await espera(300);
  comprobar('el botón flotante abre el maniquí', await abierto());
  const cruz = await centro(`document.getElementById('maniqui-cerrar')`);
  await tocar(cruz.x, cruz.y);
  await espera(300);
  comprobar('la cruz cierra el maniquí', !(await abierto()));
  await ev(`abrirManiquiMovil()`);
  await tecla('Escape', 'Escape', 27);
  await espera(200);
  comprobar('Escape cierra el maniquí', !(await abierto()));
  await ev(`resetToWelcome(); document.getElementById('abrir-maniqui-portada').click()`);
  await tecla('Escape', 'Escape', 27);
  await espera(200);
  comprobar('abierto desde la portada, al cerrarlo el foco vuelve a su botón', !(await abierto()) && (await ev(`document.activeElement.id`)) === 'abrir-maniqui-portada');
  }

  }

  if (toca('escritorio')) {
  // ── Tablet ───────────────────────────────────────────────────────────────────────────────
  console.log('\nTablet 820×1180, táctil');
  await abrir(base + '?zona=knee', 820, 1180, true);
  const pestanasCortadas = await ev(`[...document.querySelectorAll('.tab-bar-scroll')].flatMap(barra => { const lim = barra.getBoundingClientRect(); return [...barra.querySelectorAll('.tab-button')].filter(b => b.getBoundingClientRect().right > lim.right + 1).map(b => b.textContent.trim()); })`);
  comprobar('ninguna pestaña de tarjeta queda fuera de su barra', pestanasCortadas.length === 0, pestanasCortadas);
  m = await marcados();
  comprobar('tablet muestra la subzona en el chip («MSK/Reuma · Rodilla»)', m.includes('MSK/Reuma · Rodilla ▾'), m);
  await captura('tablet-rodilla');
  // En tableta el panel se quedaba recortado a 240 px y solo enseñaba la cabeza (25/12/2026).
  for (const [ancho, alto] of [[820, 1180], [1024, 768]]) {
    await abrir(base, ancho, alto, true);
    d = await desbordes();
    comprobar(`tablet ${ancho} · portada sin desborde`, d.scrollW <= d.vw && d.fuera === 0, d);
    const bt = await centro(`document.getElementById('abrir-maniqui-portada')`);
    await tocar(bt.x, bt.y);
    await espera(500);
    const mt = await ev(`(() => { const s = document.getElementById('anatomical-svg').getBoundingClientRect(); const pie = [...document.querySelectorAll('#vista-anterior .anatomy-segment[data-segment="foot"]')].pop().getBoundingClientRect(); const e = document.elementFromPoint(pie.x + pie.width / 2, pie.y + pie.height / 2); return { arriba: Math.round(s.top), abajo: Math.round(s.bottom), vh: innerHeight, pie: !!e && !!e.closest('[data-segment="foot"]') }; })()`);
    comprobar(`tablet ${ancho} · el maniquí se abre entero y se puede tocar hasta el pie`, mt.arriba >= 0 && mt.abajo <= mt.vh && mt.pie, mt);
    await captura(`tablet-maniqui-${ancho}`);
  }

  // ── Escritorio ───────────────────────────────────────────────────────────────────────────
  console.log('\nEscritorio 1366×800, ratón');
  await abrir(base, 1366, 800, false);
  comprobar('en escritorio no aparece el botón «Maniquí» (el panel ya está a la vista)', await ev(`(() => { const b = document.getElementById('abrir-maniqui'); return !!b && getComputedStyle(b).display === 'none' && getComputedStyle(document.getElementById('abrir-maniqui-portada')).display === 'none'; })()`));
  // «¿Qué trae el paciente?» con ratón: la lista se abre, sobrevive al clic (el listener de
  // document la cerraría) y el foco queda en el campo para seguir con flechas e Intro.
  await ev(`(() => { const d = document.querySelector('details.consulta-entrada'); d.open = true; d.scrollIntoView({ block: 'center' }); })()`);
  await espera(200);
  const chipEscroto = await centro(`[...document.querySelectorAll('.consulta-chip')].find(b => b.textContent.trim() === 'Dolor escrotal')`);
  await clic(chipEscroto.x, chipEscroto.y);
  await espera(400);
  const trasClic = await ev(`({ abierta: !document.getElementById('atlas-search-results').hidden, torsion: [...document.querySelectorAll('.atlas-search-title')].some(t => /Torsión/.test(t.textContent)), foco: document.activeElement === document.getElementById('atlas-search-input'), valor: document.getElementById('atlas-search-input').value })`);
  comprobar('con ratón, «Dolor escrotal» despliega resultados con la torsión', trasClic.abierta && trasClic.torsion, trasClic);
  comprobar('con ratón, el foco queda en el buscador con la consulta escrita', trasClic.foco && trasClic.valor === 'dolor escrotal', trasClic);
  await tecla('Escape', 'Escape', 27);
  await espera(100);
  const chip = await centro(MSK);
  await raton('mouseMoved', chip.x, chip.y);
  await espera(150);
  comprobar('pasar el ratón por el chip abre el desplegable', await menuVisible(3));
  await raton('mouseMoved', chip.x, chip.bottom + 2);
  await espera(80);
  comprobar('el desplegable sigue abierto al cruzar el hueco hacia él', await menuVisible(3));
  // Por su destino y no por su posición: desde el 10/12 el menú abre con «Todas las fichas».
  const cadera = await centro(`document.querySelectorAll('.nav-chip-dropdown')[3].querySelector('button[onclick="navigateToSegment(\\'hip\\')"]')`);
  await clic(cadera.x, cadera.y);
  await espera(1500);
  comprobar('al elegir, el desplegable se cierra aunque el ratón siga encima', !(await menuVisible(3)));
  m = await marcados();
  comprobar('elegir Cadera marca el chip MSK/Reuma y la opción', m.includes('MSK/Reuma ▾') && m.includes('Cadera [actual]'), m);
  comprobar('en escritorio el chip no repite la subzona', !m.some((t) => t.includes('·')), m);
  await captura('escritorio-cadera');
  await raton('mouseMoved', 1300, 700);
  await espera(80);
  await raton('mouseMoved', chip.x, chip.y);
  await espera(120);
  comprobar('tras salir y volver, el hover reabre el desplegable', await menuVisible(3));
  await raton('mouseMoved', 1300, 700);
  await espera(80);

  // Arrastrar el muñeco con el ratón también lo gira, y el arrastre no cuenta como clic en zona.
  const svgEsc = await ev(`(() => { const r = document.getElementById('anatomical-svg').getBoundingClientRect(); return { x: r.x + r.width * 0.3, y: r.y + r.height * 0.5, w: r.width }; })()`);
  await raton('mouseMoved', svgEsc.x, svgEsc.y);
  await raton('mousePressed', svgEsc.x, svgEsc.y, { button: 'left', clickCount: 1 });
  for (let i = 1; i <= 12; i++) await raton('mouseMoved', svgEsc.x + (svgEsc.w * 0.8 * i) / 12, svgEsc.y, { buttons: 1 });
  await raton('mouseReleased', svgEsc.x + svgEsc.w * 0.8, svgEsc.y, { button: 'left', clickCount: 1 });
  await espera(450);
  comprobar('arrastrar el muñeco con el ratón lo gira sin abrir zona',
    (await ev(`document.getElementById('anatomical-svg').getAttribute('data-vista')`)) === 'posterior' &&
    (await ev(`new URLSearchParams(location.search).get('zona')`)) === 'hip',
    await ev('location.search'));
  await ev(`cambiarVistaManiqui('anterior')`);
  await espera(100);

  const rodilla = await centro(`document.querySelector('#vista-anterior .anatomy-segment[data-segment="knee"]')`);
  await clic(rodilla.x, rodilla.y);
  await espera(1500);
  comprobar('clic en el maniquí escribe la zona en la URL', await ev(`new URLSearchParams(location.search).get('zona')`) === 'knee', await ev('location.search'));
  m = await marcados();
  comprobar('clic en el maniquí marca la zona en la barra', m.includes('Rodilla [actual]'), m);

  await ev(`document.querySelector('#vista-anterior .anatomy-segment[data-segment="cardiac"]').focus()`);
  await tecla('Enter', 'Enter', 13);
  await espera(1500);
  comprobar('Enter sobre una zona del maniquí con el foco la abre', (await marcados()).includes('Cardíaco [actual]'), await marcados());
  const paradas = await ev(`(() => { const vistas = {}; document.querySelectorAll('.anatomy-segment[tabindex="0"]').forEach(s => { const v = (s.closest('[id^="vista-"]') || {}).id || 'comunes'; const k = v + '|' + s.dataset.segment; vistas[k] = (vistas[k] || 0) + 1; }); return Object.values(vistas).filter(n => n > 1).length; })()`);
  comprobar('una sola parada de tabulador por zona y vista', paradas === 0, paradas);

  await ev(`resetToWelcome()`);
  await espera(300);
  comprobar('volver al inicio desmarca la barra', (await marcados()).length === 0, await marcados());

  await ev(`document.body.focus()`);
  let enCuello = false;
  for (let i = 0; i < 60 && !enCuello; i++) { // el índice de la portada también tiene un «Cuello»
    await tecla('Tab', 'Tab', 9);
    enCuello = await ev(`!!document.activeElement.closest('#system-nav') && document.activeElement.textContent.trim().startsWith('Cuello')`);
  }
  comprobar('con el teclado, el foco en «Cuello» abre su desplegable', enCuello && (await menuVisible(0)));

  }

  if (toca('visor')) {
  // ── Iconografía D-6 (25/11/2026) ─────────────────────────────────────────────────────────
  // pocus-audit.mjs ya exige la atribución en los datos; aquí se mira lo que solo se ve pintado:
  // que cada imagen carga de verdad (son `loading="lazy"`, así que se recorren una a una), que el
  // pie con la licencia está debajo, que en el móvil no desbordan y que «Para saber más» sale en
  // Evidencia y no en Hallazgos.
  for (const [nombre, ancho, alto, tactil] of [['móvil', 390, 844, true], ['escritorio', 1366, 800, false]]) {
    console.log(`\nIconografía (D-6) · ${nombre}`);
    await abrir(`${base}?ficha=${FICHA_ICONO}`, ancho, alto, tactil);
    const tarjeta = `document.querySelector('.content-card[data-ficha="${FICHA_ICONO}"]')`;
    let nFig = 0;
    for (let i = 0; i < 25 && !nFig; i++) {
      await espera(200);
      nFig = await ev(`(${tarjeta} || { querySelectorAll: () => [] }).querySelectorAll('#' + (${tarjeta} || {}).id + ' .pocus-figura').length`).catch(() => 0);
    }
    comprobar(`[${nombre}] la ficha piloto pinta sus 4 figuras en Hallazgos`, nFig === 4, nFig);

    // La línea de salto: es lo primero de Hallazgos, se ve sin desplazar y lleva a «Cómo se ve»
    // de un toque, dejando su título bajo la cabecera (no tapado por ella).
    const salto = await ev(`(() => { const b = ${tarjeta}.querySelector('[id^="findings-"] > .pocus-salto-media'); if (!b) return null; const r = b.getBoundingClientRect(); return { primero: b.parentElement.firstElementChild === b, texto: b.textContent.trim(), dentro: r.top >= 0 && r.bottom <= innerHeight, alto: Math.round(r.height) }; })()`);
    comprobar(`[${nombre}] la línea «Cómo se ve · 4 imágenes» abre Hallazgos y se ve sin desplazar`, !!salto && salto.primero && /4 imágenes/.test(salto.texto) && salto.dentro, salto);
    if (tactil) comprobar(`[${nombre}] la línea de salto mide al menos 38 px de alto para el dedo`, !!salto && salto.alto >= 38, salto);
    const pSalto = await centro(`${tarjeta}.querySelector('.pocus-salto-media')`);
    if (tactil) await tocar(pSalto.x, pSalto.y); else await clic(pSalto.x, pSalto.y);
    await espera(1200);
    const llegada = await ev(`(() => { const h = document.querySelector('header').getBoundingClientRect().bottom; const t = ${tarjeta}.querySelector('.pocus-media-cabecera').getBoundingClientRect().top; return { cabecera: Math.round(h), titulo: Math.round(t), vh: innerHeight }; })()`);
    comprobar(`[${nombre}] al pulsarla, «Cómo se ve» queda a la vista justo bajo la cabecera`, llegada.titulo >= llegada.cabecera - 1 && llegada.titulo <= llegada.cabecera + 120, llegada);
    const cargadas = await ev(`(async () => {
      const imgs = [...${tarjeta}.querySelectorAll('.pocus-figura img')];
      for (const im of imgs) { im.scrollIntoView({ block: 'center' }); await new Promise(r => setTimeout(r, 250)); }
      await Promise.all(imgs.map(im => im.complete ? 0 : new Promise(r => { im.onload = im.onerror = r; setTimeout(r, 4000); })));
      return imgs.map(im => ({ src: im.getAttribute('src').split('/').pop(), ok: im.complete && im.naturalWidth > 0, w: Math.round(im.getBoundingClientRect().width) }));
    })()`);
    comprobar(`[${nombre}] las 4 imágenes cargan (WebP servido y decodificado)`, cargadas.length === 4 && cargadas.every(c => c.ok), cargadas);
    const pies = await ev(`[...${tarjeta}.querySelectorAll('.pocus-figura')].map(f => { const c = f.querySelector('figcaption'); const l = c && c.querySelector('a[rel~="license"]'); return !!(c && l && /creativecommons\\.org/.test(l.href) && c.querySelector('.pocus-figura-credito') && c.getBoundingClientRect().top >= f.querySelector('img').getBoundingClientRect().bottom - 1); })`);
    comprobar(`[${nombre}] cada figura lleva debajo su pie con enlace a la licencia`, pies.length === 4 && pies.every(Boolean), pies);
    d = await desbordes();
    comprobar(`[${nombre}] sin desborde horizontal con las figuras`, d.scrollW <= d.vw && d.fuera === 0, d);
    if (ancho < 500) comprobar(`[${nombre}] en el móvil las figuras van en una sola columna`, new Set(cargadas.map(c => c.w)).size === 1 && cargadas[0].w >= ancho * 0.7, cargadas.map(c => c.w));
    const saberMas = await ev(`(() => { const t = ${tarjeta}; const ev = t.querySelector('[id^="evidence-"] .pocus-saber-mas'); const hz = t.querySelector('[id^="findings-"] .pocus-saber-mas'); return { enEvidencia: ev ? ev.querySelectorAll('li a[href^="https://"]').length : 0, enHallazgos: !!hz }; })()`);
    // Cuántos enlaces, de los datos de la ficha y no fijo: el 10/12 entró el manual del 061 (en español).
    const nEnlaces = await ev(`(pocusData.find(a => a.title === 'Exploración Pulmonar (Protocolo BLUE)').content.enlaces || []).length`);
    comprobar(`[${nombre}] «Para saber más» va en Evidencia con sus ${nEnlaces} enlaces, no en Hallazgos`, nEnlaces >= 3 && saberMas.enEvidencia === nEnlaces && !saberMas.enHallazgos, { ...saberMas, nEnlaces });
    await ev(`${tarjeta}.querySelector('.pocus-figura').scrollIntoView({ block: 'start' })`);
    await espera(300);
    await captura(`iconografia-${nombre}`);

    // ── D-7 · Visor (26/11/2026): ampliar, pasar entre las de la ficha, Esc y «atrás» ───────
    const esperadas = await ev(`[...${tarjeta}.querySelectorAll('.pocus-figura')].map(f => ({ src: f.querySelector('img').getAttribute('src').split('/').pop(), titulo: f.querySelector('.pocus-figura-titulo').textContent }))`);
    const visor = () => ev(`(() => {
      const d = document.getElementById('pocus-visor'); if (!d) return { abierto: false };
      const img = d.querySelector('.pocus-visor-escena img'), r = img.getBoundingClientRect();
      const pie = d.querySelector('.pocus-visor-pie'), rp = pie.getBoundingClientRect();
      const enMedio = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
      return { abierto: d.open, contador: d.querySelector('.pocus-visor-contador').textContent,
        src: (img.getAttribute('src') || '').split('/').pop(), ancho: Math.round(r.width), natural: img.naturalWidth,
        dentro: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1,
        pieVisible: rp.height > 0 && rp.top < innerHeight - 20 && rp.bottom <= innerHeight + 1,
        licencia: !!pie.querySelector('a[rel~="license"][href*="creativecommons.org"]'),
        titulo: (pie.querySelector('.pocus-figura-titulo') || {}).textContent,
        foco: d.contains(document.activeElement), tapa: !!enMedio && d.contains(enMedio),
        estado: history.state && history.state.pocusVisor === true };
    })()`);
    const aviso = await ev(`(() => { const b = ${tarjeta}.querySelector('.pocus-ampliar'); const a = b && b.querySelector('.pocus-ampliar-aviso'); if (!a) return null; const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect(); return { tag: b.tagName, texto: a.textContent.trim(), dentro: ra.width > 0 && ra.left >= rb.left && ra.right <= rb.right && ra.bottom <= rb.bottom, label: b.getAttribute('aria-label') }; })()`);
    comprobar(`[${nombre}] cada imagen es un botón con el aviso visible «Ampliar»`, !!aviso && aviso.tag === 'BUTTON' && /Ampliar/.test(aviso.texto) && aviso.dentro && /^Ampliar: /.test(aviso.label), aviso);
    // Centrada antes de pulsar: arriba del todo queda bajo la cabecera fija y el toque cae en el buscador.
    await ev(`${tarjeta}.querySelector('.pocus-ampliar').scrollIntoView({ block: 'center' })`);
    await espera(300);
    const p1 = await centro(`${tarjeta}.querySelector('.pocus-ampliar')`);
    if (tactil) await tocar(p1.x, p1.y); else await clic(p1.x, p1.y);
    await espera(500);
    let v = await visor();
    comprobar(`[${nombre}] al pulsar la imagen se abre el visor en «1 / ${esperadas.length}» con esa imagen`, v.abierto && v.contador === `1 / ${esperadas.length}` && v.src === esperadas[0].src, v);
    comprobar(`[${nombre}] la ampliación lleva su pie con título y enlace a la licencia, a la vista`, v.licencia && v.titulo === esperadas[0].titulo && v.pieVisible, v);
    comprobar(`[${nombre}] el visor tapa la página, cabe en la pantalla y tiene el foco`, v.tapa && v.dentro && v.foco, v);
    comprobar(`[${nombre}] la imagen no se amplía más de 1,5× su tamaño real`, v.natural > 0 && v.ancho <= Math.ceil(v.natural * 1.5) + 1, v);
    await captura(`visor-${nombre}`);
    if (tactil) {
      // Deslizar a la izquierda con el dedo = siguiente.
      const y = Math.round(844 / 2);
      await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 320, y }] });
      await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 200, y }] });
      await send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 70, y }] });
      await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      const pSig = await centro(`document.querySelector('#pocus-visor .pocus-visor-paso[data-paso="1"]')`);
      await clic(pSig.x, pSig.y);
    }
    await espera(300);
    v = await visor();
    comprobar(`[${nombre}] ${tactil ? 'deslizar a la izquierda' : 'el botón «siguiente»'} pasa a la imagen 2 con su pie`, v.contador === `2 / ${esperadas.length}` && v.src === esperadas[1].src && v.titulo === esperadas[1].titulo, v);
    await tecla('ArrowRight', 'ArrowRight', 39);
    await espera(200);
    const trasDerecha = await visor();
    await tecla('ArrowLeft', 'ArrowLeft', 37);
    await tecla('ArrowLeft', 'ArrowLeft', 37);
    await espera(200);
    v = await visor();
    comprobar(`[${nombre}] las flechas del teclado pasan de imagen (→ a la 3, ← ← a la 1)`, trasDerecha.contador === `3 / ${esperadas.length}` && v.contador === `1 / ${esperadas.length}`, { trasDerecha: trasDerecha.contador, final: v.contador });
    await tecla('ArrowLeft', 'ArrowLeft', 37);
    await espera(200);
    v = await visor();
    comprobar(`[${nombre}] desde la primera, «anterior» da la vuelta a la última`, v.contador === `${esperadas.length} / ${esperadas.length}` && v.src === esperadas[esperadas.length - 1].src, v);
    await tecla('Escape', 'Escape', 27);
    await espera(600);
    v = await visor();
    const trasEsc = await ev(`(() => { const f = [...${tarjeta}.querySelectorAll('.pocus-figura')]; return { focoEn: f.findIndex(x => x.querySelector('.pocus-ampliar') === document.activeElement), url: location.search }; })()`);
    comprobar(`[${nombre}] Esc cierra, deshace su entrada de historial y devuelve el foco a la última imagen vista`, !v.abierto && !v.estado && trasEsc.focoEn === esperadas.length - 1 && trasEsc.url.includes('ficha='), { v, trasEsc });
    // Centrada antes de pulsar: arriba del todo queda bajo la cabecera fija y el toque cae en el buscador.
    await ev(`${tarjeta}.querySelector('.pocus-ampliar').scrollIntoView({ block: 'center' })`);
    await espera(300);
    const p2 = await centro(`${tarjeta}.querySelector('.pocus-ampliar')`);
    if (tactil) await tocar(p2.x, p2.y); else await clic(p2.x, p2.y);
    await espera(400);
    const reabierto = (await visor()).abierto;
    await ev(`history.back()`);
    await espera(900);
    v = await visor();
    const trasAtras = await ev(`({ url: location.pathname + location.search, tarjeta: !!${tarjeta} })`);
    comprobar(`[${nombre}] «atrás» cierra la ampliación y deja el atlas en la misma ficha`, reabierto && !v.abierto && /pocus\.html\?ficha=/.test(trasAtras.url) && trasAtras.tarjeta, { reabierto, v, trasAtras });
  }
  }

  if (toca('imagenes-1') || toca('imagenes-2')) {
  await abrir(base, 1366, 800, false); // la lista de fichas sale de la propia página
  // Todas las demás fichas con medios (la iconografía escala a todo el atlas): en escritorio, que
  // cada figura cargue de verdad y lleve su pie con licencia, y que salgan la línea de salto y
  // «Para saber más». La lista sale de `pocusData` de la propia página, no de una copia aquí.
  console.log('\nIconografía (D-6) · todas las fichas con medios, escritorio');
  const conMedia = await ev(`pocusData.filter(a => a.content && Array.isArray(a.content.media) && a.content.media.length).map(a => ({ slug: pocusSlug(a.title), n: a.content.media.length, e: (a.content.enlaces || []).length }))`);
  // Pares en un bloque e impares en el otro: con los dos se ven todas.
  for (const [i, f] of conMedia.entries()) {
    if (f.slug === FICHA_ICONO || !toca(i % 2 ? 'imagenes-2' : 'imagenes-1')) continue;
    await abrir(`${base}?ficha=${f.slug}`, 1366, 800, false);
    const t = `document.querySelector('.content-card[data-ficha="${f.slug}"]')`;
    for (let i = 0; i < 25 && !(await ev(`!!${t}`).catch(() => false)); i++) await espera(200);
    const r = await ev(`(async () => {
      const c = ${t}; if (!c) return null;
      const imgs = [...c.querySelectorAll('.pocus-figura img')];
      for (const im of imgs) { im.scrollIntoView({ block: 'center' }); await new Promise(r => setTimeout(r, 200)); }
      await Promise.all(imgs.map(im => im.complete ? 0 : new Promise(r => { im.onload = im.onerror = r; setTimeout(r, 4000); })));
      return { figs: imgs.length, cargan: imgs.filter(im => im.complete && im.naturalWidth > 0).length,
        pies: [...c.querySelectorAll('.pocus-figura figcaption a[rel~="license"]')].length,
        salto: !!c.querySelector('[id^="findings-"] > .pocus-salto-media'),
        enlaces: c.querySelectorAll('[id^="evidence-"] .pocus-saber-mas li a').length };
    })()`);
    comprobar(`«${f.slug}»: ${f.n} figuras cargan, con pie de licencia, línea de salto y ${f.e} enlaces`,
      !!r && r.figs === f.n && r.cargan === f.n && r.pies === f.n && r.salto && r.enlaces === f.e, r);
  }

  }

  if (toca('procedimientos')) {
  await abrir(base, 1366, 800, false);
  // Procedimientos ecoguiados (fase 3, 04/12/2026): cada ficha del sistema «Procedimientos» abre
  // por enlace, pinta el bloque común de la constante en «Técnica» y su recuadro rojo de cuándo NO
  // hacerlo en «Hallazgos». La lista sale de `pocusData`: una ficha procedimental nueva entra sola.
  console.log('\nProcedimientos ecoguiados · bloque común y recuadro de cuándo no hacerlo, escritorio');
  const procs = await ev(`pocusData.filter(a => a.system === 'Procedimientos').map(a => pocusSlug(a.title))`);
  comprobar('hay al menos cuatro fichas de procedimientos ecoguiados', procs.length >= 4, procs);
  for (const slug of procs) {
    await abrir(`${base}?ficha=${slug}`, 1366, 800, false);
    const t = `document.querySelector('.content-card[data-ficha="${slug}"]')`;
    for (let i = 0; i < 25 && !(await ev(`!!${t}`).catch(() => false)); i++) await espera(200);
    const r = await ev(`(() => { const c = ${t}; if (!c) return null;
      const tec = c.querySelector('[id^="technique-"]'), hz = c.querySelector('[id^="findings-"]');
      const rojo = hz && hz.querySelector('.bg-red-50 h4');
      return { comun: !!tec && /Antes de la aguja/.test(tec.textContent), rojo: rojo ? rojo.textContent.trim() : null }; })()`);
    comprobar(`«${slug}»: bloque común en Técnica y recuadro «Cuándo NO…» en Hallazgos`,
      !!r && r.comun && !!r.rojo && /^Cuándo NO/.test(r.rojo), r);
    await ev(`${t}.querySelector('.bg-red-50').scrollIntoView({ block: 'center' })`).catch(() => {});
    await espera(300);
    await captura(`proc-${slug}-hallazgos`);
  }

  // «Antes de explorar: cuándo no aporta» (P-10, 04/12/2026): cada ficha con `cuandoNo` pinta el
  // recuadro como PRIMER bloque de «Técnica», con tantos ítems como datos, y cada fuente de su
  // línea «Fuentes:» lleva a una entrada que existe en «Fuentes de Evidencia» del segmento.
  // La lista sale de `pocusData`: una ficha nueva con el campo entra sola.
  console.log('\nCuándo no aporta · recuadro arriba de Técnica y fuentes alcanzables, escritorio');
  const conCuandoNo = await ev(`pocusData.filter(a => a.content && Array.isArray(a.content.cuandoNo)).map(a => ({ slug: pocusSlug(a.title), n: a.content.cuandoNo.length }))`);
  comprobar('hay al menos una ficha con «cuándo no aporta»', conCuandoNo.length >= 1, conCuandoNo);
  for (const f of conCuandoNo) {
    await abrir(`${base}?ficha=${f.slug}`, 1366, 800, false);
    const t = `document.querySelector('.content-card[data-ficha="${f.slug}"]')`;
    for (let i = 0; i < 25 && !(await ev(`!!${t}`).catch(() => false)); i++) await espera(200);
    // La ficha se pinta antes de que lleguen las referencias: sin esperarlas, sus enlaces salen «rotos».
    for (let i = 0; i < 50 && (await ev('_refsEstado').catch(() => 'cargando')) === 'cargando'; i++) await espera(200);
    const r = await ev(`(() => { const c = ${t}; if (!c) return null;
      const tec = c.querySelector('[id^="technique-"]');
      const caja = tec && tec.firstElementChild;
      const esCaja = !!caja && caja.classList.contains('pocus-cuando-no');
      const enlaces = esCaja ? [...caja.querySelectorAll('a.reference-link')] : [];
      return { primero: esCaja, titulo: esCaja ? caja.querySelector('h4').textContent.trim() : null,
        items: esCaja ? caja.querySelectorAll('li').length : 0, fuentes: enlaces.length,
        rotas: enlaces.filter(a => !document.querySelector(a.getAttribute('href'))).map(a => a.getAttribute('href')) }; })()`);
    comprobar(`«${f.slug}»: recuadro «cuándo no aporta» primero en Técnica, ${f.n} ítems y fuentes alcanzables`,
      !!r && r.primero && /cuándo no aporta/.test(r.titulo || '') && r.items === f.n && r.fuentes >= 1 && !r.rotas.length, r);
    await ev(`(() => { const c = ${t}; [...c.querySelectorAll('.tab-button')].find(b => b.textContent.trim() === 'Técnica').click();
      c.querySelector('.pocus-cuando-no').scrollIntoView({ block: 'center' }); })()`).catch(() => {});
    await espera(300);
    await captura(`cuando-no-${f.slug}-tecnica`);
  }

  }

  if (toca('informes-previos')) {
  // Informe: lo que el texto afirma con entradas incompletas (revisión de Codex, 05/12/2026, dos P0).
  // 1) TVP: una casilla de Wells sin marcar no es un criterio evaluado. Sin la confirmación
  //    explícita, el texto para la HCE no puede llevar puntuación ni clase de probabilidad.
  // 2) Tiroides: el diámetro solo no indica PAAF; ninguna etiqueta del diámetro puede nombrarla.
  console.log('\nInforme · Wells sin evaluar y diámetro tiroideo sin conducta, escritorio');
  await abrir(`${base}?ficha=trombosis-venosa-profunda-tvp`, 1366, 800, false);
  const tvp = `document.querySelector('.content-card[data-ficha="trombosis-venosa-profunda-tvp"]')`;
  for (let i = 0; i < 25 && !(await ev(`!!${tvp}`).catch(() => false)); i++) await espera(200);
  const wells = await ev(`(async () => { const c = ${tvp}; if (!c) return null;
    [...c.querySelectorAll('.tab-button')].find(b => b.textContent.includes('Informe')).click();
    await new Promise(r => setTimeout(r, 150));
    const set = (frag, v) => { const s = [...c.querySelectorAll('select')].find(x => x.id.endsWith(frag));
      if (!s) return null; s.value = v; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value; };
    const puestos = [set('-lado', 'derecha'), set('-protocolo', '2p'), set('-comp_vfc', 'yes'), set('-comp_popl', 'yes')];
    // Se lee el texto FINAL (el mismo assembleReport que usa «Copiar»), no la sugerencia.
    const sug = () => (c.querySelector('[id^="rptxt-"]') || {}).value || '';
    const marca = (el, v) => { el.checked = v; el.dispatchEvent(new Event('change', { bubbles: true })); };
    const sinEvaluar = sug();
    const ev = c.querySelector('input[id$="-evaluado"]');
    if (ev) marca(ev, true);
    const evaluado = sug();
    // Revisión Codex 2 (P0): aceptar la sugerencia y cambiar después un criterio no puede dejar
    // en el texto final una puntuación que ya no es la de la pantalla.
    const crit = [...c.querySelectorAll('input[id^="wells-"]')].filter(x => !x.id.endsWith('-evaluado'));
    marca(crit[0], true); marca(crit[1], true);
    const boton = [...c.querySelectorAll('button')].find(b => /Usar sugerencia/.test(b.textContent));
    if (boton) boton.click();
    const aceptadaDos = sug();
    marca(crit[1], false);
    const trasCambio = sug();
    const enPantalla = (c.querySelector('[id^="dvt-wells-score-"]') || {}).textContent;
    marca(ev, false);
    const trasDesconfirmar = sug();
    return { puestos, hayCasilla: !!ev, sinEvaluar, evaluado, hayBoton: !!boton, aceptadaDos, trasCambio, enPantalla, trasDesconfirmar }; })()`);
  comprobar('TVP · sin confirmar la evaluación, el texto no lleva Wells ni clase de probabilidad',
    !!wells && wells.puestos.every(Boolean) && wells.hayCasilla && !/Wells \d|improbable|probable \(/.test(wells.sinEvaluar)
      && /no documentada/.test(wells.sinEvaluar), wells);
  comprobar('TVP · al confirmar la evaluación sin criterios, el texto dice Wells 0 (improbable)',
    !!wells && /Wells 0 \(TVP improbable/.test(wells.evaluado), wells && wells.evaluado);
  comprobar('TVP · tras «Usar sugerencia», cambiar un criterio actualiza el texto final (Wells 2 → 1) y quitar la confirmación retira Wells',
    !!wells && wells.hayBoton && /Wells 2 /.test(wells.aceptadaDos) && /Wells 1 /.test(wells.trasCambio) && wells.enPantalla === '1'
      && !/Wells \d/.test(wells.trasDesconfirmar) && /no documentada/.test(wells.trasDesconfirmar), wells);

  await abrir(`${base}?ficha=nodulo-tiroideo`, 1366, 800, false);
  const tir = `document.querySelector('.content-card[data-ficha="nodulo-tiroideo"]')`;
  for (let i = 0; i < 25 && !(await ev(`!!${tir}`).catch(() => false)); i++) await espera(200);
  const tiroides = await ev(`(async () => { const c = ${tir}; if (!c) return null;
    [...c.querySelectorAll('.tab-button')].find(b => b.textContent.includes('Informe')).click();
    await new Promise(r => setTimeout(r, 150));
    const s = c.querySelector('select[id*="tirads"]'), n = c.querySelector('input[id*="nodulo_diam"]');
    if (!s || !n) return null;
    return [['TR1', 15], ['TR3', 15], ['TR5', 10], ['TR3', 30]].map(([tr, d]) => {
      s.value = tr; s.dispatchEvent(new Event('change', { bubbles: true }));
      n.value = d; n.dispatchEvent(new Event('input', { bubbles: true }));
      const b = document.getElementById(n.id + '-badge');
      return [tr, d, b ? b.textContent.trim() : null, b ? b.className : null]; }); })()`);
  // Se mira el indicador EXACTO del diámetro: su texto y su clase (revisión Codex 2, P1).
  comprobar('Tiroides · el indicador del diámetro solo describe: sin PAAF y sin color de alarma (TR1/TR3 15 mm, TR5 10 mm, TR3 30 mm)',
    Array.isArray(tiroides) && tiroides.length === 4
      && tiroides.every(([, , t, cls]) => /mm/.test(t || '') && !/PAAF/.test(t) && /badge-info/.test(cls || '') && !/badge-(alert|warn)/.test(cls)), tiroides);

  // 3) Hidronefrosis (revisión Codex 1, P1 4): los cortes en cm no tienen fuente y el POCUS se ha
  //    estudiado como sí/no. El indicador de la pelvis renal describe; no gradúa ni manda derivar.
  //    2,05 cm cae en el hueco que dejaban los umbrales antiguos (2,0 y 2,1).
  await abrir(`${base}?ficha=hidronefrosis-colico-renal`, 1366, 800, false);
  const ren = `document.querySelector('.content-card[data-ficha="hidronefrosis-colico-renal"]')`;
  for (let i = 0; i < 25 && !(await ev(`!!${ren}`).catch(() => false)); i++) await espera(200);
  const renal = await ev(`(async () => { const c = ${ren}; if (!c) return null;
    [...c.querySelectorAll('.tab-button')].find(b => b.textContent.includes('Informe')).click();
    await new Promise(r => setTimeout(r, 150));
    const n = c.querySelector('input[id$="-pelvis_renal_d"]');
    if (!n) return null;
    return [0.5, 1.5, 2.05, 3].map(d => {
      n.value = d; n.dispatchEvent(new Event('input', { bubbles: true }));
      const b = document.getElementById(n.id + '-badge');
      return [d, b ? b.textContent.trim() : null, b ? b.className : null]; }); })()`);
  comprobar('Hidronefrosis · el indicador de la pelvis renal solo describe: en cm, sin grado, sin «derivar» y sin color de alarma',
    Array.isArray(renal) && renal.length === 4
      && renal.every(([, t, cls]) => /cm/.test(t || '') && !/derivar|grave|moderada|leve|normal/i.test(t)
        && /badge-info/.test(cls || '') && !/badge-(alert|warn|normal)/.test(cls)), renal);

  // 4) eFAST y túnel carpiano (revisión Codex 11, P1 y P2): lo que se copia a la HCE describe lo
  //    visto y lleva su límite. Un negativo no «descarta» y el deslizamiento ausente no se exporta
  //    como «Neumotórax: Sí». En el túnel, el corte no deja hueco entre 11,4 y 11,5.
  await abrir(`${base}?ficha=efast-simplificado`, 1366, 800, false);
  const efa = `document.querySelector('.content-card[data-ficha="efast-simplificado"]')`;
  for (let i = 0; i < 25 && !(await ev(`!!${efa}`).catch(() => false)); i++) await espera(200);
  const efast = await ev(`(async () => { const c = ${efa}; if (!c) return null;
    [...c.querySelectorAll('.tab-button')].find(b => b.textContent.includes('Informe')).click();
    await new Promise(r => setTimeout(r, 150));
    const set = (frag, v) => { const s = [...c.querySelectorAll('select')].find(x => x.id.endsWith(frag));
      if (!s) return null; s.value = v; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value; };
    const texto = () => (c.querySelector('[id^="rptxt-"]') || {}).value || '';
    const p1 = [set('-efast_liquido', 'no_visible'), set('-efast_pericardio', 'no_visible'), set('-efast_deslizamiento', 'ausente')];
    const uno = texto();
    const verdes = c.querySelectorAll('.measure-badge.badge-normal').length;
    const p2 = [set('-efast_deslizamiento', 'presente')];
    return { puestos: p1.concat(p2), uno, dos: texto(), verdes }; })()`);
  comprobar('eFAST · el texto copiado lleva el límite del negativo y no convierte el deslizamiento ausente en «Neumotórax: Sí»',
    !!efast && efast.puestos.every(Boolean) && efast.verdes === 0
      && /Derrame pericárdico: No visible en la ventana explorada \(no lo descarta\)/.test(efast.uno)
      && /Líquido libre intraabdominal: No visible en las ventanas exploradas \(no lo descarta\)/.test(efast.uno)
      && /Deslizamiento pleural: Ausente \(sospecha de neumotórax; no lo confirma por sí solo\)/.test(efast.uno)
      && !/Neumotórax: S[ií]|: No[.,]/.test(efast.uno)
      && /Deslizamiento pleural: Presente en los puntos explorados \(no descarta neumotórax\)/.test(efast.dos), efast);

  await abrir(`${base}?ficha=sindrome-del-tunel-carpiano`, 1366, 800, false);
  const stc = `document.querySelector('.content-card[data-ficha="sindrome-del-tunel-carpiano"]')`;
  for (let i = 0; i < 25 && !(await ev(`!!${stc}`).catch(() => false)); i++) await espera(200);
  const tunel = await ev(`(async () => { const c = ${stc}; if (!c) return null;
    [...c.querySelectorAll('.tab-button')].find(b => b.textContent.includes('Informe')).click();
    await new Promise(r => setTimeout(r, 150));
    const n = c.querySelector('input[id$="-ast_mediano"]');
    if (!n) return null;
    return [11.4, 11.495, 11.5, 17].map(d => {
      n.value = d; n.dispatchEvent(new Event('input', { bubbles: true }));
      const b = document.getElementById(n.id + '-badge');
      return [d, b ? b.textContent.trim() : null]; }); })()`);
  comprobar('Túnel carpiano · el corte no deja hueco (11,4 · 11,495 · 11,5) y el área no gradúa ni propone cirugía',
    Array.isArray(tunel) && tunel.length === 4
      && tunel.every(([d, t]) => (d < 11.5 ? /^< 11,5/ : /^≥ 11,5/).test(t || '') && /no asiáticos/.test(t)
        && !/leve|moderado|grave|cirug|normal/i.test(t)), tunel);

  // Borrador recuperado (revisión Codex 1, P1 3, y 2, P1 2): dos exploraciones ficticias en la misma
  // pestaña, con vuelta a portada y reapertura SIN recargar, y lo que de verdad se copia (se
  // intercepta el portapapeles: es el texto pegado, no la vista previa).
  console.log('\nInforme · borrador recuperado: dos exploraciones en la misma pestaña, escritorio');
  await abrir(`${base}?ficha=trombosis-venosa-profunda-tvp`, 1366, 800, false);
  await ev(`sessionStorage.clear()`);
  await abrir(`${base}?ficha=trombosis-venosa-profunda-tvp`, 1366, 800, false);
  const borrador = await ev(`(async () => {
    const slug = 'trombosis-venosa-profunda-tvp';
    const pausa = (ms) => new Promise(r => setTimeout(r, ms));
    const tarjeta = async () => { for (let i = 0; i < 25; i++) { const c = document.querySelector('.content-card[data-ficha="' + slug + '"]'); if (c) return c; await pausa(200); } return null; };
    const informe = async (c) => { [...c.querySelectorAll('.tab-button')].find(b => b.textContent.includes('Informe')).click(); await pausa(150); };
    const set = (c, frag, v) => { const s = [...c.querySelectorAll('select')].find(x => x.id.endsWith(frag)); if (!s) return null; s.value = v; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value; };
    const lado = (c) => ([...c.querySelectorAll('select')].find(x => x.id.endsWith('-lado')) || {}).value;
    const marca = (el, v) => { el.checked = v; el.dispatchEvent(new Event('change', { bubbles: true })); };
    const criterios = (c) => [...c.querySelectorAll('input[id^="wells-"]')].filter(x => !x.id.endsWith('-evaluado'));
    const evaluado = (c) => c.querySelector('input[id$="-evaluado"]');
    const copiado = [];
    navigator.clipboard.writeText = (txt) => { copiado.push(txt); return Promise.resolve(); };
    const copiar = async (c) => { const n = copiado.length; c.querySelector('[id^="btnCopy-"]').click(); await pausa(80); return copiado.length > n ? copiado[copiado.length - 1] : null; };
    const sugerencia = (c) => [...c.querySelectorAll('button')].find(b => /Usar sugerencia/.test(b.textContent));
    const estado = (c) => ({ aviso: !c.querySelector('.rp-recuperado').hidden,
      bloqueados: ['btnCopy-', 'btnWa-', 'btnMail-'].map(p => c.querySelector('[id^="' + p + '"]').disabled),
      // Revisión Codex 3, P1: mientras se elige, nada del formulario se puede editar.
      edicion: [[...c.querySelectorAll('select')].find(x => x.id.endsWith('-lado')), criterios(c)[0], evaluado(c),
        c.querySelector('[id^="rp-conclusion-"]'), sugerencia(c), c.querySelector('[id^="rptxt-"]')].map(el => !!el && !el.disabled) });
    const reabrir = async () => { resetToWelcome(); await pausa(300); await window.abrirFicha(slug, { escribirUrl: false, suave: false }); const c = await tarjeta(); await informe(c); return c; };
    const boton = (c, re) => [...c.querySelectorAll('.rp-recuperado button')].find(b => re.test(b.textContent));

    let c = await tarjeta(); if (!c) return null; await informe(c);
    const limpio = estado(c);
    const conclusionInicial = c.querySelector('[id^="rp-conclusion-"]').value;
    // Exploración 1: pierna derecha, Wells 2 confirmado.
    set(c, '-lado', 'derecha'); set(c, '-protocolo', '2p'); set(c, '-comp_vfc', 'yes'); set(c, '-comp_popl', 'yes');
    marca(criterios(c)[0], true); marca(criterios(c)[1], true); marca(evaluado(c), true);
    const copia1 = await copiar(c);

    // Reabierta: aviso, compartir bloqueado, Wells pendiente y nada copiado.
    c = await reabrir();
    const reabierta = estado(c);
    const wellsPendiente = !evaluado(c).checked && !/Wells \\d/.test(c.querySelector('[id^="rptxt-"]').value);
    const copiaBloqueada = await copiar(c);
    boton(c, /Nuevo informe/).click(); await pausa(80);
    const trasNuevo = estado(c);
    const vacio = { lado: lado(c), conclusion: c.querySelector('[id^="rp-conclusion-"]').value, criterios: criterios(c).filter(x => x.checked).length, evaluado: evaluado(c).checked };
    // Exploración 2: pierna izquierda, Wells 0 confirmado.
    set(c, '-lado', 'izquierda'); set(c, '-protocolo', '2p'); set(c, '-comp_vfc', 'yes'); set(c, '-comp_popl', 'yes');
    marca(evaluado(c), true);
    const copia2 = await copiar(c);

    // Reabierta otra vez y «Continuar borrador»: vuelve la confirmación y se puede copiar.
    c = await reabrir();
    const reabierta2 = estado(c);
    boton(c, /Continuar borrador/).click(); await pausa(80);
    const trasContinuar = estado(c);
    const copia3 = await copiar(c);

    // Revisión Codex 3, P1: corregir la lateralidad tras continuar, pasar por Hombro y volver.
    // La corrección debe seguir ahí (no volver al lado anterior) y ser lo que se copia.
    set(c, '-lado', 'derecha');
    await window.abrirFicha('derrame-articular-glenohumeral', { escribirUrl: false, suave: false }); await pausa(300);
    await window.abrirFicha(slug, { escribirUrl: false, suave: false }); c = await tarjeta(); await informe(c);
    const trasHombro = estado(c);
    const ladoTrasHombro = lado(c);
    boton(c, /Continuar borrador/).click(); await pausa(80);
    const copia4 = await copiar(c);
    return { limpio, conclusionInicial, copia1, reabierta, wellsPendiente, copiaBloqueada, trasNuevo, vacio, copia2, reabierta2, trasContinuar, copia3, trasHombro, ladoTrasHombro, copia4 };
  })()`);
  const nada = (e) => !!e && !e.aviso && e.bloqueados.every((b) => !b) && e.edicion.every(Boolean);
  const todo = (e) => !!e && e.aviso && e.bloqueados.every(Boolean) && e.edicion.every((x) => !x);
  comprobar('borrador · una ficha sin datos guardados no muestra aviso ni bloquea compartir', !!borrador && nada(borrador.limpio), borrador && borrador.limpio);
  comprobar('borrador · exploración 1 copia lado derecho y Wells 2', !!borrador && /derech/i.test(borrador.copia1 || '') && /Wells 2 /.test(borrador.copia1 || ''), borrador && borrador.copia1);
  comprobar('borrador · al reabrir la ficha sin recargar: aviso visible, Copiar/WhatsApp/Correo bloqueados, Wells pendiente y nada copiado',
    !!borrador && todo(borrador.reabierta) && borrador.wellsPendiente && borrador.copiaBloqueada === null, borrador && { reabierta: borrador.reabierta, wellsPendiente: borrador.wellsPendiente, copiaBloqueada: borrador.copiaBloqueada });
  // «Vacío» es igual que una ficha nunca tocada: en TVP la conclusión automática muestra entonces su texto guía.
  comprobar('borrador · «Nuevo informe» deja la ficha como recién abierta, conclusión incluida, y desbloquea',
    !!borrador && nada(borrador.trasNuevo) && borrador.vacio.lado === '' && borrador.vacio.conclusion === borrador.conclusionInicial && !/Wells|derech/i.test(borrador.vacio.conclusion) && borrador.vacio.criterios === 0 && !borrador.vacio.evaluado, borrador && borrador.vacio);
  comprobar('borrador · exploración 2 copia lado izquierdo y Wells 0, sin nada de la 1',
    !!borrador && /izquierd/i.test(borrador.copia2 || '') && !/derech/i.test(borrador.copia2 || '') && /Wells 0 /.test(borrador.copia2 || ''), borrador && borrador.copia2);
  comprobar('borrador · «Continuar borrador» devuelve la confirmación y copia la exploración 2 tal cual',
    !!borrador && todo(borrador.reabierta2) && nada(borrador.trasContinuar) && borrador.copia3 === borrador.copia2, borrador && { reabierta2: borrador.reabierta2, copia3: borrador.copia3 });
  comprobar('borrador · mientras se elige no se edita nada: lado, criterios y confirmación de Wells, conclusión, «Usar sugerencia» y vista previa (revisión Codex 3, P1, y 4)',
    !!borrador && todo(borrador.reabierta) && todo(borrador.reabierta2) && todo(borrador.trasHombro), borrador && { reabierta: borrador.reabierta?.edicion, trasHombro: borrador.trasHombro?.edicion });
  comprobar('borrador · la lateralidad corregida tras continuar sobrevive a pasar por Hombro y es la que se copia',
    !!borrador && borrador.ladoTrasHombro === 'derecha' && /derech/i.test(borrador.copia4 || '') && !/izquierd/i.test(borrador.copia4 || ''), borrador && { lado: borrador.ladoTrasHombro, copia4: borrador.copia4 });
  // Captura del aviso tal como lo ve el médico (lo guardado es la exploración 2).
  await ev(`(async () => { resetToWelcome(); await new Promise(r => setTimeout(r, 300));
    await window.abrirFicha('trombosis-venosa-profunda-tvp', { escribirUrl: false, suave: false });
    const c = document.querySelector('.content-card[data-ficha="trombosis-venosa-profunda-tvp"]');
    [...c.querySelectorAll('.tab-button')].find(b => b.textContent.includes('Informe')).click();
    c.querySelector('.rp-recuperado').scrollIntoView({ block: 'center' }); })()`).catch(() => {});
  await espera(300);
  await captura('informe-borrador-recuperado');
  await ev(`sessionStorage.clear()`).catch(() => {});

  // Aviso falso (25/12/2026): la síntesis automática escribe sola la conclusión, se guardaba como un
  // campo más y al volver a la ficha el Informe avisaba de «Datos guardados» y se bloqueaba sin que
  // nadie hubiera escrito nada. Se pinta cada zona dos veces, sin tocar nada, en todas las fichas; y
  // después se comprueba lo contrario: un solo dato, del tipo que sea, sí avisa.
  console.log('\nInforme · aviso de borrador: solo si el médico ha puesto algo');
  await abrir(base, 1366, 800, false);
  const sinTocar = await ev(`(async () => {
    sessionStorage.clear();
    const zonas = [...new Set(pocusData.map(a => a.segment))];
    const falsos = []; let fichas = 0;
    for (const vuelta of [1, 2]) for (const z of zonas) {
      await window.renderSegmentContent(z);
      if (vuelta === 1) continue;
      document.querySelectorAll('.content-card').forEach(c => {
        fichas++;
        const compartir = [...c.querySelectorAll('[id^="btnCopy-"], [id^="btnWa-"], [id^="btnMail-"]')];
        if (!c.querySelector('.rp-recuperado').hidden || compartir.some(b => b.disabled) || c.querySelector('[data-rp-bloqueado]')) falsos.push(c.dataset.ficha);
      });
    }
    return { fichas, total: pocusData.length, falsos };
  })()`);
  comprobar(`borrador · volver a una ficha sin haber escrito nada no avisa ni bloquea (${sinTocar && sinTocar.fichas} fichas)`,
    !!sinTocar && sinTocar.fichas === sinTocar.total && sinTocar.falsos.length === 0, sinTocar);
  const conDato = await ev(`(async () => {
    const res = {};
    const lanza = (el, tipo) => el.dispatchEvent(new Event(tipo, { bubbles: true }));
    const abre = async (slug) => { await window.abrirFicha(slug, { escribirUrl: false, suave: false }); return document.querySelector('.content-card[data-ficha="' + slug + '"]'); };
    const conclusion = (c) => c.querySelector('[id^="rp-conclusion-"]');
    // Una ficha por asistente (TVP y cuello) y otra sin él: la que tenga número y Sí/No.
    const sin = pocusData.find(a => !asistenteDe(a) && ['number', 'boolean'].every(t => (a.content.reportFields || []).some(f => f.type === t && !f.visibleWhen)));
    const fichas = [pocusData.find(a => asistenteDe(a) === 'tvp'), pocusData.find(a => asistenteDe(a) === 'cuello'), sin].map(a => pocusSlug(a.title));
    const datos = {
      casilla: (c) => { const el = c.querySelector('input[data-chk-card]'); el.checked = true; lanza(el, 'change'); return true; },
      lista: (c) => { const el = c.querySelector('.rp-form-row:not([hidden]) select'); if (!el) return false; el.selectedIndex = 1; lanza(el, 'change'); return true; },
      numero: (c) => { const el = c.querySelector('.rp-form-row:not([hidden]) input[type="number"]'); if (!el) return false; el.value = '3'; lanza(el, 'input'); return true; },
      siNo: (c) => { const el = c.querySelector('.rp-form-row:not([hidden]) input[type="radio"]'); if (!el) return false; el.checked = true; lanza(el, 'change'); return true; },
      texto: (c) => { const el = conclusion(c); el.value = 'Texto escrito a mano'; lanza(el, 'input'); return true; },
    };
    for (const slug of fichas) for (const [tipo, pon] of Object.entries(datos)) {
      sessionStorage.clear();
      let c = await abre(slug);
      if (!pon(c)) continue;
      const antes = conclusion(c).value;
      await window.renderSegmentContent(pocusData.find(a => a.segment !== c.id.split('-').slice(1, -1).join('-')).segment);
      c = await abre(slug);
      const aviso = !c.querySelector('.rp-recuperado').hidden && c.querySelector('[id^="btnCopy-"]').disabled;
      // «Nuevo informe» y volver otra vez: ya no hay nada que recuperar.
      [...c.querySelectorAll('.rp-recuperado button')].find(b => /Nuevo informe/.test(b.textContent)).click();
      const mismo = antes === conclusion(c).value;
      c = await abre(slug);
      res[slug + ' · ' + tipo] = { aviso, limpioDespues: c.querySelector('.rp-recuperado').hidden, conclusionBorrada: tipo !== 'texto' || !mismo };
    }
    sessionStorage.clear();
    return res;
  })()`);
  const casos = Object.entries(conDato || {});
  comprobar(`borrador · un solo dato (casilla, lista, número, Sí/No o texto propio) sí avisa y bloquea, en TVP, cuello y una ficha corriente (${casos.length} casos)`,
    casos.length >= 11 && casos.every(([, r]) => r.aviso), conDato);
  comprobar('borrador · tras «Nuevo informe», volver a la ficha ya no avisa', casos.length >= 11 && casos.every(([, r]) => r.limpioDespues && r.conclusionBorrada), conDato);

  // El control se elige de la propia página: el primer segmento en el que ninguna ficha tiene
  // medios ni enlaces. Antes era 'cardiac' fijo, y dejó de servir en cuanto FoCUS tuvo imágenes.
  const otraFicha = await ev(`(async () => {
    const tiene = (a) => a.content && ((a.content.media || []).length || (a.content.enlaces || []).length);
    const seg = [...new Set(pocusData.map(a => a.segment))].find(s => !pocusData.some(a => a.segment === s && tiene(a)));
    if (!seg) return { seg: null };
    await window.renderSegmentContent(seg);
    return { seg, bloques: document.querySelectorAll('.pocus-figura, .pocus-saber-mas, .pocus-salto-media').length };
  })()`);
  comprobar(`una ficha sin medios no pinta bloques vacíos de iconografía (segmento «${otraFicha && otraFicha.seg}»)`, !!otraFicha && !!otraFicha.seg && otraFicha.bloques === 0, otraFicha);

  // Destello del enlace profundo (26/11/2026): al quitar `.deeplink-target` a los 2,6 s, si su
  // animación había sustituido a `fadeIn`, el navegador reiniciaba `fadeIn` y la tarjeta entera
  // parpadeaba de opacidad 0 a 1. Se cuenta cualquier `fadeIn` de la tarjeta pasado el primer segundo.
  const reinicio = await ev(`(async () => {
    const slug = pocusSlug(pocusData.find(a => a.segment !== 'cardiac').title);
    const tardios = [];
    const t0 = performance.now();
    const oye = (e) => { if (e.animationName === 'fadeIn' && e.target.classList.contains('content-card') && performance.now() - t0 > 1000) tardios.push(e.target.id); };
    document.addEventListener('animationstart', oye, true);
    const ok = await window.abrirFicha(slug, { escribirUrl: false, suave: false });
    await new Promise(r => setTimeout(r, 3500));
    document.removeEventListener('animationstart', oye, true);
    return { slug, ok, tardios, sigueClase: !!document.querySelector('.deeplink-target') };
  })()`);
  comprobar(`abrir una ficha por enlace no reinicia su animación de entrada al apagarse el destello («${reinicio && reinicio.slug}»)`, !!reinicio && reinicio.ok && reinicio.tardios.length === 0 && !reinicio.sigueClase, reinicio);

  }

  if (toca('informes')) await probarInformes({ abrir, ev, base });
  if (toca('buscador')) await probarBuscador({ abrir, ev, base, desbordes });
  if (toca('accesibilidad')) await probarAccesibilidad({ abrir, ev, base, tecla, raton, clic, centro, menuVisible, captura });

  if (toca('zonas')) {
  // ── Franja «N fichas en esta zona» y desbordes por zona (09/12/2026) ──────────────────────
  // En su propio Chrome: antes del visor, el deslizamiento sintético de este dejaba de llegar a la
  // página (fragilidad del banco, no del atlas; hoja de ruta, 10/12/2026).
  // Prueba mínima acordada con él: franja ≤56 px en móvil, ausente con una sola ficha, el
  // título de la 1.ª ficha a la vista sin bajar, cabecera ≤235 px, y un toque en el último botón
  // deja su título bajo la cabecera, escribe la URL y mueve el foco.
  console.log('\nFranja de fichas de la zona, 390×844');
  await abrir(base + '?zona=soft_tissue', 390, 844, true);
  const fr = await ev(`(() => { const f = document.querySelector('.zona-fichas'); if (!f) return null; const h = document.querySelector('header').getBoundingClientRect(); const t = document.querySelector('#content-area .content-card h3').getBoundingClientRect(); return { alto: Math.round(f.getBoundingClientRect().height), botones: f.querySelectorAll('.zona-fichas-btn').length, fichas: pocusData.filter(a => a.segment === 'soft_tissue').length, cabecera: Math.round(h.height), tituloAbajo: Math.round(t.bottom), vh: innerHeight }; })()`);
  comprobar('Partes Blandas: hay franja, con un botón por ficha', !!fr && fr.botones === fr.fichas && fr.fichas >= 2, fr);
  comprobar('la franja mide 56 px o menos en móvil', !!fr && fr.alto <= 56, fr);
  comprobar('con la franja, la cabecera sigue en 235 px o menos', !!fr && fr.cabecera <= 235, fr);
  comprobar('el título de la primera ficha se ve sin bajar', !!fr && fr.tituloAbajo < fr.vh, fr);
  const ultimo = await ev(`(async () => { const bs = [...document.querySelectorAll('.zona-fichas-btn')]; const b = bs[bs.length - 1]; b.click(); await new Promise(r => setTimeout(r, 1500)); const card = document.getElementById('card-soft_tissue-' + (bs.length - 1)); const t = card.querySelector('h3'); return { slug: b.dataset.ficha, url: location.search, foco: document.activeElement === t, tituloTop: Math.round(t.getBoundingClientRect().top), cabecera: Math.round(document.querySelector('header').getBoundingClientRect().bottom), sigueLaFranja: !!document.querySelector('.zona-fichas') }; })()`);
  comprobar('el último botón escribe ?ficha= en la URL', ultimo.url === '?ficha=' + ultimo.slug, ultimo);
  comprobar('el último botón mueve el foco al título de su ficha', ultimo.foco, ultimo);
  comprobar('y deja ese título justo bajo la cabecera', ultimo.tituloTop >= ultimo.cabecera && ultimo.tituloTop <= ultimo.cabecera + 80, ultimo);
  comprobar('abrir desde la franja no vuelve a pintar la zona', ultimo.sigueLaFranja, ultimo);
  d = await desbordes();
  comprobar('la franja no desborda la página', d.scrollW <= d.vw && d.fuera === 0, d);
  await captura('movil-franja');
  await abrir(base + '?zona=ocular', 390, 844, true);
  comprobar('una zona con una sola ficha (Ocular) no lleva franja', (await ev(`document.querySelectorAll('.zona-fichas').length`)) === 0);

  // ── «Todas las fichas (N)» de las cabeceras con desplegable (10/12/2026) ─────────────────
  // Él: «no todas las cabeceras llevan al índice de tarjetas: MSK, Abdominal o Urogenital no».
  // Cada desplegable abre con esa opción; la vista agrupa la región por subzona, y desde ahí se
  // llega en un toque a fichas de subzonas de una sola ficha (Bazo), que no tienen franja.
  console.log('\nÍndice de región («Todas las fichas»), 390×844');
  const regiones = await ev(`[...document.querySelectorAll('.nav-chip-wrapper')].map(w => { const t = w.querySelector('.nav-chip-dropdown').firstElementChild; const zonas = [...w.querySelectorAll('.nav-chip-dropdown button[onclick]')].map(b => b.getAttribute('onclick').match(/'([a-z_]+)'/)[1]); return { primera: t.classList.contains('nav-chip-todas'), texto: t.textContent, fichas: pocusData.filter(a => zonas.includes(a.segment)).length }; })`);
  comprobar('los cuatro desplegables abren con «Todas las fichas (N)» y N es el número real de fichas', regiones.length === 4 && regiones.every(r => r.primera && r.texto === 'Todas las fichas (' + r.fichas + ')'), regiones);
  await ev(`document.querySelectorAll('.nav-chip-has-dropdown')[1].click()`);
  const todasAbd = await centro(`document.querySelector('.nav-chip-todas[data-region="abdominal"]')`);
  await tocar(todasAbd.x, todasAbd.y);
  await espera(400);
  const reg = await ev(`(() => { const v = document.querySelector('#content-area .region-indice'); if (!v) return null; return { grupos: v.querySelectorAll('.region-grupo').length, botones: v.querySelectorAll('.zona-fichas-btn').length, url: location.search, menuAbierto: !!document.querySelector('.nav-chip-dropdown.show') }; })()`);
  comprobar('un toque en «Todas las fichas» de Abdominal pinta su índice: 6 subzonas y un botón por ficha', !!reg && reg.grupos === 6 && reg.botones === regiones[1].fichas, reg);
  comprobar('el índice de región escribe ?region=abdominal y cierra el menú', !!reg && reg.url === '?region=abdominal' && !reg.menuAbierto, reg);
  m = await marcados();
  comprobar('la barra marca «Abdominal · Todas» y la opción como actual', m.includes('Abdominal · Todas ▾') && m.some(t => t.startsWith('Todas las fichas') && t.endsWith('[actual]')), m);
  d = await desbordes();
  comprobar('el índice de región no desborda la página', d.scrollW <= d.vw && d.fuera === 0, d);
  await captura('movil-region');
  const bazo = await ev(`(async () => { const b = [...document.querySelectorAll('.region-indice .zona-fichas-btn')].find(x => pocusData.find(a => a.segment === 'luq' && pocusSlug(a.title) === x.dataset.ficha)); b.click(); await new Promise(r => setTimeout(r, 1500)); const t = document.querySelector('#card-luq-0 h3'); return { slug: b.dataset.ficha, url: location.search, foco: document.activeElement === t, zona: !!document.getElementById('card-luq-0') }; })()`);
  comprobar('desde el índice, la ficha del Bazo (subzona de una sola ficha, sin franja) se abre y recibe el foco', bazo.zona && bazo.foco && bazo.url === '?ficha=' + bazo.slug, bazo);
  await abrir(base + '?region=msk-reuma', 390, 844, true);
  const msk = await ev(`(() => { const v = document.querySelector('.region-indice'); return v ? { h2: v.querySelector('h2').textContent.trim(), grupos: v.querySelectorAll('.region-grupo').length } : null; })()`);
  comprobar('el enlace ?region=msk-reuma abre el índice de MSK/Reuma con sus 8 subzonas', !!msk && msk.h2.startsWith('MSK/Reuma') && msk.grupos === 8, msk);
  const aZona = await ev(`(async () => { document.querySelector('.region-zona[data-zona="shoulder"]').click(); await new Promise(r => setTimeout(r, 800)); return { url: location.search, franja: !!document.querySelector('.zona-fichas') }; })()`);
  comprobar('el nombre de una subzona en el índice abre esa zona con su franja', aZona.url === '?zona=shoulder' && aZona.franja, aZona);
  await abrir(base + '?region=no-existe', 390, 844, true);
  comprobar('un ?region= desconocido avisa en vez de callar', !!(await ev(`document.querySelector('.deeplink-warning')`)));

  // Barrido de TODAS las zonas, con cada pestaña de cada ficha abierta salvo «Vídeo»: no tiene
  // tablas, y abrirla en todas las fichas carga decenas de reproductores de YouTube que dejaban
  // inestable el deslizamiento del visor más abajo. Antes del 09/12 el área de
  // fichas se estiraba hasta el ancho de su tabla más ancha (489 px en Cuello lateral) y este banco
  // no visitaba esas zonas; el informe de Paracentesis tenía una etiqueta que no partía.
  const barrido = await ev(`(async () => { const esp = (ms) => new Promise(r => setTimeout(r, ms)); const malos = []; for (const s of [...new Set(pocusData.map(a => a.segment))]) { await window.renderSegmentContent(s); await esp(120); for (const c of document.querySelectorAll('#content-area .content-card')) { for (const t of [null, ...[...c.querySelectorAll('button.tab-button')].filter(b => !/V[ií]deo/.test(b.textContent))]) { if (t) { t.click(); await esp(20); } const w = document.documentElement.scrollWidth; if (w > innerWidth) malos.push(s + ' › ' + c.querySelector('h3').textContent.trim() + ' › ' + (t ? t.textContent.trim() : 'inicial') + ' (' + w + ' px)'); } } } return malos; })()`);
  comprobar('ninguna zona ni pestaña desborda a 390 px', barrido.length === 0, barrido.slice(0, 5));

  // ── Etapa A del diseño: presupuesto de altura de la cabecera (05/12/2026) ──────────────────
  // Criterio de hecho de Codex (revisión 2): a 390 px, ≤ 235 px en portada y ficha, y ≤ 275 px
  // con CUALQUIER subzona abierta, porque el rótulo largo («MSK/Reuma · Hombro») puede empujar
  // una fila más de chips. Se recorren todas las zonas, no una de muestra. A 320 px se informa.
  console.log('\nCabecera compacta (etapa A): presupuesto de altura');
  const alturas = async () => ev(`(async () => {
    const h = () => Math.round(document.querySelector('header').getBoundingClientRect().height);
    window.scrollTo(0, 0); document.querySelector('header').classList.remove('cabecera-retirada');
    const portada = h();
    const zonas = [...new Set(pocusData.map(a => a.segment))];
    const porZona = zonas.map(z => { window.marcarZonaEnBarra(z); return { z, alto: h() }; });
    window.marcarZonaEnBarra(null);
    await window.abrirFicha('trombosis-venosa-profunda-tvp', { escribirUrl: false, suave: false });
    window.scrollTo(0, 0); document.querySelector('header').classList.remove('cabecera-retirada');
    const ficha = h();
    porZona.sort((a, b) => b.alto - a.alto);
    return { portada, ficha, peor: porZona[0], zonas: porZona.length, titulo: document.title, h1: document.querySelector('header h1').textContent.trim() };
  })()`);
  await abrir(base, 390, 844, true);
  let alt = await alturas();
  comprobar('etapa A · título «Atlas POCUS» en la pestaña y en la cabecera', alt.titulo === 'Atlas POCUS' && alt.h1 === 'Atlas POCUS', { titulo: alt.titulo, h1: alt.h1 });
  comprobar('etapa A · a 390 px la cabecera mide ≤ 235 px en portada y en la ficha de TVP', alt.portada <= 235 && alt.ficha <= 235, alt);
  comprobar(`etapa A · a 390 px ninguna de las ${alt.zonas} zonas abiertas lleva la cabecera por encima de 275 px`, alt.peor.alto <= 275, alt.peor);
  await abrir(base, 320, 700, true);
  alt = await alturas();
  console.log(`  (informativo) a 320 px: portada ${alt.portada}, TVP ${alt.ficha}, peor zona ${alt.peor.z} ${alt.peor.alto} px`);

  }

  if (toca('refs')) {
  // ── Referencias fuera del camino crítico (05/12/2026, revisión 1 de Codex, hallazgo 6) ────
  // La zona se pinta sin esperar a pocus-refs.json; la lista de fuentes y las etiquetas cortas
  // se completan al llegar; si el fichero falla (404, JSON inválido) se avisa en pantalla. La
  // zona epigástrica tiene la ficha del AAA, con «cuándo no aporta» y sus etiquetas de fuente.
  // Caché desactivada: si no, el navegador podría servir el JSON bueno de una carga anterior.
  console.log('\nReferencias: 200, 404, JSON inválido y lento');
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  const ZONA_REFS = base + '?zona=epigastric';
  const estadoRefs = () => ev(`(() => {
    const sec = document.getElementById('references-section');
    // Etiquetas de fuente del recuadro «cuándo no aporta» (pestaña Técnica). Se buscan por su
    // lugar y no por el atributo nuevo, para que el banco también pueda medir el código anterior.
    const etiquetas = [...document.querySelectorAll('#content-area [id^="technique-"] a.reference-link')].map(a => a.textContent.trim());
    return { estado: (typeof _refsEstado === 'undefined' ? 'sin-estado' : _refsEstado), tarjetas: document.querySelectorAll('.content-card').length,
      cargando: !!sec.querySelector('[data-refs-turno]'), error: !!sec.querySelector('[data-refs-error]'),
      errorVisible: !!sec.querySelector('[data-refs-error]') && sec.querySelector('[data-refs-error]').getBoundingClientRect().height > 0,
      items: sec.querySelectorAll('li[id^="ref-"]').length, etiquetas,
      idCrudo: /\\b[a-z]+_[a-z0-9_]+_(19|20)\\d{2}\\b/.test(document.getElementById('content-area').innerText) };
  })()`);
  const etiquetasReales = (r) => r.etiquetas.length > 0 && r.etiquetas.every((t) => t !== 'fuente' && /(19|20)\d{2}$/.test(t));

  modoRefs = 'normal';
  await abrir(ZONA_REFS, 1366, 800, false);
  await refsResueltas(ev);
  let r = await estadoRefs();
  comprobar('refs 200 · lista de fuentes con entradas, etiquetas con autor y año, sin aviso de error', r.items > 0 && !r.error && !r.cargando && etiquetasReales(r) && !r.idCrudo, r);

  const itemsNormales = r.items;

  // `vacio`: un 200 con `{}` es un registro que no ha llegado, aunque el JSON sea válido.
  for (const modo of ['404', 'invalido', 'vacio']) {
    modoRefs = modo;
    await abrir(ZONA_REFS, 1366, 800, false);
    await refsResueltas(ev);
    r = await estadoRefs();
    comprobar(`refs ${modo} · la zona se pinta entera y el fallo se avisa en pantalla, sin identificadores internos`,
      r.estado === 'error' && r.tarjetas > 0 && r.errorVisible && r.items === 0 && r.etiquetas.length > 0 && r.etiquetas.every((t) => t === 'fuente') && !r.idCrudo, r);
  }

  // `parcial`: el registro llega pero le falta una fuente que la zona usa. La lista pinta las
  // demás y dice cuántas faltan; la etiqueta de la que falta dice «fuente», no su identificador.
  modoRefs = 'parcial';
  await abrir(ZONA_REFS, 1366, 800, false);
  await refsResueltas(ev);
  r = await estadoRefs();
  r.faltan = await ev(`(() => { const a = document.querySelector('#references-section [data-refs-faltan]');
    return a && a.getBoundingClientRect().height > 0 ? a.dataset.refsFaltan : null; })()`);
  comprobar('refs parcial · falta una fuente del registro: la lista pinta las demás y avisa de la ausencia, sin identificadores internos',
    r.estado === 'ok' && r.tarjetas > 0 && r.items === itemsNormales - 1 && r.faltan === '1' && r.etiquetas.includes('fuente') && !r.idCrudo, r);

  modoRefs = 'lento';
  await abrir(ZONA_REFS, 1366, 800, false);
  r = await estadoRefs();
  comprobar(`refs lento · las fichas están pintadas antes de que lleguen las fuentes, con «Cargando»`, r.estado === 'cargando' && r.tarjetas > 0 && r.cargando && r.items === 0 && !r.idCrudo, r);
  await soltarRefs(ev);
  r = await estadoRefs();
  comprobar('refs lento · al llegar, la lista se completa y las etiquetas pasan a autor y año', r.estado === 'ok' && !r.cargando && r.items > 0 && etiquetasReales(r), r);

  // Si se vuelve al inicio antes de que lleguen, la lista no reaparece sobre la portada.
  await abrir(ZONA_REFS, 1366, 800, false);
  await ev(`resetToWelcome({ escribirUrl: false })`);
  await soltarRefs(ev);
  r = await ev(`({ estado: (typeof _refsEstado === 'undefined' ? 'sin-estado' : _refsEstado), html: document.getElementById('references-section').innerHTML.trim().length, tarjetas: document.querySelectorAll('.content-card').length })`);
  comprobar('refs lento · volver al inicio antes de que lleguen deja la portada sin lista de fuentes', r.estado === 'ok' && r.html === 0 && r.tarjetas === 0, r);

  // Cambio rápido de zona antes de que lleguen (revisión 3 de Codex, P2): epigástrica → Hombro →
  // Riñón. Al llegar, la lista debe ser exactamente la que pinta Riñón con el registro ya cargado.
  await abrir(ZONA_REFS, 1366, 800, false);
  await ev(`void renderSegmentContent('shoulder')`);
  await ev(`void renderSegmentContent('renal')`);
  await soltarRefs(ev);
  const idsLista = `[...document.querySelectorAll('#references-section li[id^="ref-"]')].map(li => li.id).sort().join(',')`;
  const trasCarrera = await ev(idsLista);
  await ev(`renderSegmentContent('renal')`);
  await espera(300);
  const deReferencia = await ev(idsLista);
  comprobar('refs lento · tras cambiar de zona dos veces antes de que lleguen, la lista es solo la de la última zona',
    trasCarrera.length > 0 && trasCarrera === deReferencia, { trasCarrera, deReferencia });

  // Valores de referencia tampoco espera: se pinta y sus citas se completan al llegar.
  await abrir(base, 1366, 800, false);
  // `void`: `ev` espera las promesas, y esperar aquí escondería justo la espera que se mide.
  await ev(`void window.mostrarValoresReferencia({ escribirUrl: false })`);
  await espera(300);
  const vr = () => ev(`({ estado: (typeof _refsEstado === 'undefined' ? 'sin-estado' : _refsEstado), tablas: document.querySelectorAll('#content-area .vr-tabla').length,
    citas: [...document.querySelectorAll('#content-area .vr-cita')].map(a => a.textContent.trim()),
    items: document.querySelectorAll('#references-section li[id^="ref-"]').length })`);
  r = await vr();
  comprobar('refs lento · Valores de referencia se pinta sin esperar, con citas provisionales', r.estado === 'cargando' && r.tablas > 0 && r.citas.length > 0 && r.citas.every((t) => t === 'fuente') && r.items === 0, r);
  await soltarRefs(ev);
  r = await vr();
  comprobar('refs lento · Valores de referencia completa citas y lista al llegar', r.estado === 'ok' && r.items > 0 && r.citas.every((t) => /(19|20)\d{2}$/.test(t)), r);
  modoRefs = 'normal';
  }
}

if (!SOLO) await repartir();

main()
  .then(() => {
    limpiar();
    console.log(`\nAtlas POCUS en navegador — ${total} comprobaciones, ${fallos.length} fallan.`);
    if (fallos.length) process.exit(1);
    console.log('Todas pasan.');
    process.exit(0);
  })
  .catch((e) => inconcluso(`error del arnés, no de la página: ${e.message}`));
