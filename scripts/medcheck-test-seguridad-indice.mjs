#!/usr/bin/env node
/**
 * MedCheck — Seguridad como índice + zona de lectura, y mapa del buscador (COLA 59, 25/12/2026)
 *
 * Qué protege:
 *  1. NADA SE PIERDE respecto a la pantalla anterior: 4.3, 4.4, 4.6, 4.7 y 4.9, los siete atajos,
 *     copiar, compartir, el enlace a CIMA y los avisos de «no se pudo leer».
 *  2. NADA SE REPITE: se lee una cosa cada vez. Antes el mismo párrafo podía salir en los pasajes del
 *     atajo, en el bloque del buscador y en la tarjeta (enalapril: de 1.240 a 5.262 px).
 *  3. UN SOLO SITIO CON RECUENTOS al buscar: el mapa, en el orden en que recorren ↑ ↓.
 *
 * La parte que necesita un navegador (qué se ve, cuánto tapa la barra, paridad del texto con CIMA en
 * 33 fichas) se prueba aparte, en Chrome; ver CHANGELOG, sesión 163.
 *
 * Uso: node scripts/medcheck-test-seguridad-indice.mjs
 */
import { fuenteApp } from './lib/cargar-app.mjs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FUENTE = fuenteApp(ROOT);
const CSS = readFileSync(join(ROOT, 'assets/css/cima-app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const CODIGO = FUENTE.replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, '');

const sandbox = {
    window: {},
    document: { addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] },
    console: { log() {}, warn() {}, error() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: () => Promise.reject(new Error('sin red en tests')),
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    CimaAPI: { textoFT: h => String(h).replace(/<[^>]*>/g, ' ') },
    Date, Math, JSON, Promise, Map, Set, WeakSet, RegExp, URL, URLSearchParams, String, Number, Array, Object,
    navigator: {},
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(`${FUENTE}\n;window.__A = MedCheckApp;`, sandbox);
const A = sandbox.window.__A;

let fallos = 0;
const ok = (cond, msg, det = '') => { if (!cond) fallos++; console.log(`${cond ? '✓' : '✗'} ${msg}${cond || !det ? '' : ` — ${det}`}`); };

const med = { nregistro: '1', nombre: "X 'Y' 20 mg", docs: [{ tipo: 1, secc: true, urlHtml: 'https://cima.aemps.es/cima/dochtml/ft/1/FT_1.html' }] };
const app = Object.create(A.prototype);

console.log('— Índice —');
const html = app.renderModalSafetyTab(med);
const nav = html.slice(html.indexOf('<nav class="seg-indice"'), html.indexOf('</nav>'));
const lectura = html.slice(html.indexOf('id="seg-lectura"'));
const SECS = ['4.3', '4.4', '4.6', '4.7', '4.9'];
ok(JSON.stringify([...nav.matchAll(/class="seg-apartado" data-sec="([\d.]+)"/g)].map(m => m[1])) === JSON.stringify(SECS), 'los cinco apartados, en el orden de la ficha');
ok((nav.match(/class="safety-atajo"/g) || []).length === 7, 'y los siete atajos, en el mismo índice');
ok(/>Apartados enteros</.test(nav) && />Solo lo que dicen sobre…</.test(nav), 'cada grupo dice qué clase de lectura es: entera o solo los pasajes');
ok((nav.match(/role="group" aria-labelledby="(seg-tit-[a-z]+)"/g) || []).length === 2 && nav.includes('id="seg-tit-apartados"') && nav.includes('id="seg-tit-atajos"'), 'los grupos se anuncian con su título');
ok(!/href=/.test(nav), 'el índice no saca de MedCheck: hasta el 25/12/2026 la 4.9 solo se leía en CIMA');

console.log('— Una cosa cada vez —');
const paneles = [...lectura.matchAll(/<section id="(seg-\d+)" class="seg-panel" data-sec="([\d.]+)"[^>]*?( hidden)?>/g)];
ok(paneles.length === 5 && paneles.every(p => p[1] === A.segId(p[2])), 'un panel por apartado, con el id de su sección');
ok(paneles.filter(p => !p[3]).map(p => p[2]).join() === '4.3', 'al abrir se lee la 4.3 y las demás están ocultas');
ok(/id="safety-atajo-resultado"[^>]* hidden>/.test(lectura), 'los pasajes de un atajo se leen en la misma zona, ocultos hasta pulsarlo');
{
    const pieza = (tipo, d) => ({ tipo, dataset: d, hidden: false, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } });
    const ps = SECS.map(sec => pieza('panel', { sec }));
    const bs = SECS.map(sec => pieza('ap', { sec }));
    const as = ['renal', 'pregnancy'].map(context => pieza('at', { context }));
    const res = { hidden: true, innerHTML: 'pasajes', dataset: { context: 'renal' } };
    const a = Object.create(A.prototype);
    a.currentMed = med;
    a.modalBody = {
        querySelectorAll: s => (s === '.seg-panel' ? ps : s === '.seg-apartado' ? bs : s === '.safety-atajo' ? as : []),
        querySelector: s => (s === '#safety-atajo-resultado' ? res : null),
    };
    const pedidos = [];
    a._cargarApartadoSeguridad = (m, sec) => pedidos.push(sec);
    const visibles = () => ps.filter(p => !p.hidden).length + (res.hidden ? 0 : 1);
    const pulsados = () => [...bs, ...as].filter(b => b.attrs['aria-pressed'] === 'true').length;
    a._segMostrar('4.4');
    ok(visibles() === 1 && !ps[1].hidden && pulsados() === 1 && res.innerHTML === '' && !res.dataset.context, 'elegir un apartado cierra el atajo y los demás apartados');
    ok(pedidos.join() === '4.4' && a._segUltimo === '4.4', 'su texto se pide al elegirlo');
    a._segMostrar(null, 'renal');
    ok(visibles() === 1 && !res.hidden && pulsados() === 1 && as[0].attrs['aria-pressed'] === 'true', 'elegir un atajo oculta el apartado: nunca los dos a la vez');
    ok(a._segUltimo === '4.4' && pedidos.length === 1, 'y recuerda qué se leía, para volver al cerrarlo');
}
ok(/if \(yaAbierto\) \{\s*this\._segMostrar\(this\._segUltimo \|\| '4\.3'\);/.test(CODIGO), 'cerrar un atajo vuelve al apartado de antes: la zona de lectura no queda vacía');
ok(!/bf-seguridad|_bfBloqueSeguridad|leerSeccionSeguridad/.test(CODIGO) && !/\.bf-seguridad|\.safety-seccion-completa/.test(CSS), 'no vuelve ninguna de las dos copias del texto (bloque del buscador, tarjeta desplegable)');

console.log('— Texto del apartado —');
const montar = async (sec, getDocSeccion, op) => {
    const nodo = () => ({ innerHTML: '', querySelector: () => null });
    const cuerpo = nodo(), acciones = nodo();
    const caja = { dataset: {}, isConnected: true, querySelector: s => (s === '.seg-cuerpo' ? cuerpo : s === '.seg-acciones' ? acciones : null) };
    const a = Object.create(A.prototype);
    a._nregEnPanel = '1';
    a.modalBody = { querySelector: s => (s === `#${A.segId(sec)}` ? caja : null) };
    const llamadas = [];
    a.api = { getDocSeccion: (...x) => { llamadas.push(x); return getDocSeccion(a); } };
    a._segTituloACabecera = a._compactarTextoFT = a._resaltarPestanaSeccion = a._segEpigrafes = a._bfAlLlegarTexto = () => {};
    await a._cargarApartadoSeguridad(med, sec, op);
    return { a, caja, cuerpo, acciones, llamadas };
};
const TEXTO = '<p>No administrar en caso de insuficiencia renal anúrica.</p>';
{
    const r = await montar('4.4', async () => TEXTO);
    ok(r.caja.dataset.estado === 'listo' && r.cuerpo.innerHTML.includes(`<div id="seg-44-texto" class="section-text">${TEXTO}</div>`), 'el texto de CIMA se pinta entero, sin recortar');
    ok(/copyTabContent\('seg-44-texto', 'X \\'Y\\' 20 mg', 'Advertencias y precauciones', '4\.4'\)/.test(r.acciones.innerHTML) && /Ver sección en CIMA ↗/.test(r.acciones.innerHTML), 'todos los apartados llevan copiar y el enlace a CIMA (antes, solo la 4.3)');
    ok(r.llamadas[0][3]?.headers?.['X-MC-Autocomplete'] === '1', 'la 4.4 ya se pidió y contó al abrir la ficha: aquí sale de la caché y no cuenta dos veces');
    const r9 = await montar('4.9', async () => TEXTO);
    ok(!r9.llamadas[0][3]?.headers, 'la 4.9 elegida por el usuario sí cuenta como lectura');
    const b9 = await montar('4.9', async () => TEXTO, { secundaria: true });
    ok(b9.llamadas[0][3]?.headers?.['X-MC-Autocomplete'] === '1', 'la 4.9 pedida por el buscador, no');
    await r.a._cargarApartadoSeguridad(med, '4.4');
    ok(r.llamadas.length === 1, 'una vez por ficha: volver a un apartado no lo pide otra vez');
}
{
    const mal = await montar('4.3', async () => { throw new Error('CIMA 500'); });
    ok(mal.caja.dataset.estado === 'error' && /No se ha podido cargar la 4\.3/.test(mal.cuerpo.innerHTML) && /seg-reintentar/.test(mal.cuerpo.innerHTML), 'un fallo de red se dice y ofrece reintentar');
    const mudos = [];
    for (const sec of SECS) {
        const v = await montar(sec, async () => '');
        if (!(v.caja.dataset.estado === 'vacio' && /Eso no significa que no/.test(v.cuerpo.innerHTML) && /Ver sección en CIMA/.test(v.cuerpo.innerHTML))) mudos.push(sec);
    }
    ok(mudos.length === 0, 'sin texto, los cinco dicen que eso no significa que no haya nada y enlazan CIMA', mudos.join());
    const tarde = await montar('4.3', async a => { a._nregEnPanel = '2'; return TEXTO; });
    ok(!tarde.cuerpo.innerHTML.includes('anúrica'), 'una respuesta que llega con otra ficha abierta no se pinta');
}

console.log('— Buscador: un solo mapa —');
{
    const barra = app._bfBarraHtml();
    const fija = barra.slice(barra.indexOf('class="bf-fija"'), barra.indexOf('class="bf-opciones"'));
    const opciones = barra.slice(barra.indexOf('class="bf-opciones"'));
    ok(['bf-campo', 'bf-cont', 'bf-ant', 'bf-sig', 'bf-vista', 'bf-cerrar', 'bf-mapa', 'bf-fuera-estado', 'bf-ctx'].every(c => fija.includes(c)), 'lo que se usa mientras se lee va en la parte pegada');
    ok(['bf-rel-btn', 'bf-lista', 'bf-vocab', 'bf-pista', 'bf-atajos'].every(c => opciones.includes(`class="${c}"`) && !fija.includes(`class="${c}"`)), 'y lo que se elige una vez, en la que se va con el texto: no se ha quitado nada');
    ok(/\.bf-barra \{\s*display: contents;/.test(CSS) && /\.bf-fija \{[^}]*position: sticky;/.test(CSS) && /\.bf-barra\[hidden\] \{\s*display: none;/.test(CSS), 'solo se pega la parte fija, y cerrada no ocupa');
    ok(!/data-bf-n/.test(CSS) && !/bfN/.test(CODIGO), 'las pestañas no llevan números: al salir cambiaban de fila');
    ok(/this\._bfPintarMapa\(\);/.test(CODIGO), 'el mapa se pinta con el estado');
}
{
    const hechos = [];
    const boton = () => ({ dataset: {}, attrs: {}, texto: '', append(...x) { this.texto += x.map(y => (typeof y === 'string' ? y : y.textContent)).join(''); },
        addEventListener(_, f) { this.clic = f; }, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } });
    sandbox.document.createElement = () => boton();
    let hijos = [];
    const caja = { dataset: {}, replaceChildren(...x) { hechos.push(x.length); hijos = x; }, querySelectorAll: () => hijos };
    const a = Object.create(A.prototype);
    const pestana = tab => ({ dataset: { tab }, contiene: false, classList: { toggle(c, v) { if (c === 'bf-contiene') this.t.contiene = v; } } });
    const pestanas = ['info', 'posology', 'interactions', 'safety', 'docs'].map(t => { const p = pestana(t); p.classList.t = p; return p; });
    const marcadas = () => pestanas.filter(p => p.contiene).map(p => p.dataset.tab).join();
    a.modalBody = { querySelector: () => caja, querySelectorAll: s => (s === '.modal-tab' ? pestanas : []) };
    const h = (tab, sec) => ({ tab, sec, marks: [] });
    a._bf = { actual: 3, hits: [h('posology'), h('posology'), h('safety', '4.3'), h('safety', '4.4'), h('safety', '4.4'), h('docs', '5.1')] };
    const idas = []; a._bfIr = i => idas.push(i);
    a._bfPintarMapa();
    ok(hijos.map(b => b.texto).join(' | ') === 'Posología 2 | Contraindicaciones 1 | Advertencias 2 | Farmacodinamia 1', 'un botón por apartado con su número, en el orden de ↑ ↓; Seguridad, desglosada', hijos.map(b => b.texto).join(' | '));
    ok(hijos.filter(b => b.attrs['aria-current']).map(b => b.dataset.clave).join() === '4.4', 'señala el apartado de la aparición actual');
    hijos[2].clic(); hijos[0].clic();
    ok(idas.join() === '3,0', 'pulsarlo lleva a la primera aparición de ese apartado');
    a._bf.actual = 0; a._bfPintarMapa();
    ok(hechos.length === 1 && hijos.filter(b => b.attrs['aria-current']).map(b => b.dataset.clave).join() === 'posology', 'al saltar solo se mueve la señal: no se repinta y el foco no se pierde');
    ok(marcadas() === 'posology,safety,docs', 'subraya las pestañas que lo contienen, y solo esas', marcadas());
    a._bf.hits = []; a._bf.actual = -1; a._bfPintarMapa();
    ok(marcadas() === '', 'sin apariciones, o al cerrar, no queda ninguna subrayada', marcadas());
    const regla = CSS.match(/^\.modal-tab\.bf-contiene \{([^}]*)\}/m)?.[1] || '';
    ok(/text-decoration: underline/.test(regla) && !/padding|margin|border|font|width|content/.test(regla), 'la marca es un subrayado: no ocupa sitio y no mueve las pestañas');
    ok(/#med-modal \.modal-tab\.bf-contiene \{\s*text-decoration: none;\s*box-shadow: inset/.test(CSS), 'en móvil va al pie de la celda: con el rótulo en dos líneas, el subrayado tachaba la segunda');
}
ok(/const panelSeg = h\.sec && h\.marks\[0\]\.closest\('\.seg-panel'\);\s*if \(panelSeg && panelSeg\.hidden\) this\._segMostrar\(h\.sec\);/.test(CODIGO), '↑ ↓ enseña el apartado de Seguridad de cada aparición');
ok(/BF_SEGURIDAD\.filter\(r => [\s\S]{0,120}dataset\.estado !== 'error'\)/.test(CODIGO), 'un apartado de Seguridad que no se pudo cargar se busca en «resto de la ficha»: no se pierde en silencio');

ok(/this\._bfPintarEstado\(\);[^\n]*\n\s*this\._bfIr\(enAbierta/.test(CODIGO), 'el mapa se pinta antes de encuadrar: ocupa sitio y bajaba la aparición');
{
    const a = Object.create(A.prototype);
    let encuadres = 0;
    const panel = { scrollTop: 100, clientHeight: 800, getBoundingClientRect: () => ({ top: 0 }) };
    const mk = { getBoundingClientRect: () => ({ top: 5000, bottom: 5020 }) };
    a._bf = { actual: 0, hits: [{ marks: [mk] }], puesto: 100 };
    a._bfDesplazador = () => panel;
    a._bfEncuadrar = () => { encuadres++; panel.scrollTop = 4700; };
    a.modalBody = { querySelector: () => ({ getBoundingClientRect: () => ({ bottom: 200 }) }) };
    a._bfRecolocar();
    ok(encuadres === 1 && a._bf.puesto === 4700, 'si al llegar más texto la aparición se va de la vista, se vuelve a encuadrar (estaba a 5.274 px en PC)');
    panel.scrollTop = 4600; a._bfRecolocar();
    ok(encuadres === 1, 'pero no si el usuario ha movido el panel entretanto');
}

console.log('— Adaptación al ancho —');
ok(/\.seg-marco \{\s*container: seg \/ inline-size;/.test(CSS) && /@container seg \(min-width: 560px\) \{\s*\.seg \{\s*grid-template-columns: 178px/.test(CSS), 'dos columnas según el ancho del PANEL, que se puede estirar, no el de la ventana');
ok(/\.seg-opciones \{\s*display: grid;\s*grid-template-columns: repeat\(2,/.test(CSS) && !/\.seg-opciones \{[^}]*overflow-x/.test(CSS), 'en estrecho, el índice en dos columnas y todo a la vista: sin fila deslizante (regla de Ernesto, 21/10/2026)');
ok(/#med-modal \.modal-content:not\(\.bf-abierta\) \{\s*--ficha-tapa: 56px;/.test(CSS), 'en móvil, al elegir, el principio no queda detrás de la barra fina');

console.log(fallos === 0 ? '\nTODO VERDE' : `\n${fallos} FALLO(S)`);
process.exit(fallos === 0 ? 0 : 1);
