#!/usr/bin/env node
/**
 * Atrás y adelante en buscar-pubmed.html, con las flechas de la página y las del navegador.
 *
 *   node tests/buscar-pubmed/historial.mjs [raíz del sitio] [--gtag]
 *
 * Requisitos: los de constructquery.mjs. --gtag, aparte: con el gtag.js real de Google y el consentimiento
 * dado, comprueba que ningún envío lleva la búsqueda y que los pasos no cuentan como visitas. Descarga
 * gtag.js, pero corta aquí todos los envíos: no llega nada a la propiedad.
 *
 *   H. Los pasos: qué cuenta como uno, qué se recupera y qué dice la dirección.
 *   R. Lo que no puede perderse: recarga, notas, un enlace pegado, lo escrito mientras carga.
 *   B. El banco y las flechas: cada paso enseña el nombre de la pregunta de la que viene, y no el de otra.
 *
 * QUÉ NO PRUEBA: Safari, que limita cuántos pasos admite, ni PubMed. Los filtros son ficticios.
 */
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const conGtag = process.argv.includes('--gtag');
const ROOT = resolve(process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..'));
const TIPOS = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const servidor = createServer((req, res) => {
  const fichero = join(ROOT, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!fichero.startsWith(ROOT) || !existsSync(fichero) || statSync(fichero).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TIPOS[extname(fichero)] ?? 'application/octet-stream' });
  res.end(readFileSync(fichero));
});
await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
const PAGINA = `http://127.0.0.1:${servidor.address().port}/buscar-pubmed.html`;

let pasan = 0, fallos = 0;
const comprobar = (id, ok, texto) => { ok ? pasan++ : fallos++; console.log(`  ${ok ? 'pass' : 'FAIL'}  ${id}  ${texto}`); };
const browser = await chromium.launch();

async function abrir({ hash = '', retraso = 0, movil = false, esperar = true, contexto } = {}) {
  contexto ??= await browser.newContext(movil ? { viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true } : {});
  const page = await contexto.newPage();
  page.setDefaultTimeout(8000);
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  await page.route('**/pubmed-filters/filters/**', async (r) => {
    const id = r.request().url().split('/').pop().replace('.txt', '');
    if (retraso) await new Promise((ok) => setTimeout(ok, retraso));
    await r.fulfill({ contentType: 'text/plain', body: `(${id}[tw])` }).catch(() => {});
  });
  await page.route('**/eutils.ncbi.nlm.nih.gov/**', (r) => r.fulfill({ contentType: 'application/json', body: '{"esearchresult":{"count":"1234"}}' }));
  await page.goto(PAGINA + hash);
  if (esperar) await listo(page);
  return page;
}
const listo = (page) => page.waitForFunction(() => window.filtrosCargados?.then(() => new Promise((ok) => setTimeout(() => ok(!!history.state?.busqueda), 50))));
const ver = (page) => page.evaluate(() => ({
  q: document.getElementById('finalQuery').textContent,
  caja: document.getElementById('searchTerm').value,
  encendidos: document.querySelectorAll('.filter-button.active').length === window.estadoBusqueda().activos.size,
  // La dirección tiene que ser siempre la de lo que se ve
  direccion: window.constructQuery(window.estadoBusqueda().termino) ? location.hash === window.enlaceBusqueda.escribir(window.busquedaEnPantalla()) : location.hash === '',
  atras: document.getElementById('btn_atras').getAttribute('aria-disabled') === 'false',
  adelante: document.getElementById('btn_adelante').getAttribute('aria-disabled') === 'false',
  largo: history.length,
}));
const pausa = (page) => page.waitForTimeout(120);
const boton = async (page, id) => { await page.evaluate((x) => document.getElementById(x).click(), id); await pausa(page); return ver(page); };
const filtro = async (page, id) => { await page.evaluate((x) => document.querySelector(`.filter-button[data-type="${x}"], .filter-button[data-sensible="${x}"]`).click(), id); await pausa(page); };
const escribir = async (page, t) => { await page.fill('#searchTerm', t); await page.waitForTimeout(1100); };
const flechas = (v, a, b) => v.atras === a && v.adelante === b;

const casos = {
  async H1(page) {
    const v0 = await ver(page);
    await page.type('#searchTerm', 'gout', { delay: 60 });
    await page.waitForTimeout(1100);
    await filtro(page, 'gpc');
    await page.selectOption('#dateRange', '365');
    await pausa(page);
    const v3 = await ver(page);
    comprobar('H1', v3.largo - v0.largo === 3 && flechas(v0, false, false) && flechas(v3, true, false) && v3.direccion, 'una palabra escrita, un filtro y una fecha: tres pasos, y la dirección al día');
    const a = await boton(page, 'btn_atras'), b = await boton(page, 'btn_atras'), c = await boton(page, 'btn_atras');
    comprobar('H2', a.q === '(gout) AND ((gpc[tw]))' && b.q === 'gout' && c.q === '' && [a, b, c].every((v) => v.direccion && v.encendidos) && flechas(a, true, true) && flechas(c, false, true), 'atrás deshace uno a uno, botones incluidos');
    await page.goForward(); await page.goForward(); await page.goForward(); await pausa(page);
    comprobar('H3', (await ver(page)).q === v3.q, 'las flechas del navegador hacen lo mismo');
    await page.goBack(); await page.goBack(); await pausa(page);
    await filtro(page, 'mbe');
    const d = await ver(page);
    comprobar('H4', d.q === '(gout) AND ((mbe[tw]))' && flechas(d, true, false), 'un cambio nuevo tras volver abre otro camino');
    const fin = await boton(page, 'btn_adelante');
    comprobar('H5', fin.q === d.q && await page.evaluate(() => { const x = document.getElementById('btn_adelante'); x.focus(); return document.activeElement === x; }), 'sin adelante, la flecha no hace nada y sigue enfocable');
  },
  async H6(page) {
    await page.fill('#searchTerm', 'gout');
    await filtro(page, 'gpc'); // Sin esperar a que se dé por escrito
    const a = await boton(page, 'btn_atras');
    comprobar('H6', a.q === 'gout' && flechas(a, true, true), 'lo recién escrito y el filtro son dos pasos');
    await page.fill('#searchTerm', 'gout flare');
    const b = await boton(page, 'btn_atras');
    const c = await boton(page, 'btn_adelante');
    comprobar('H7', b.q === 'gout' && c.q === 'gout flare', 'volver a mitad de escribir no pierde lo escrito');
  },
  async H9(page) {
    await escribir(page, 'gout');
    await page.type('#searchTerm', ' flare', { delay: 30 });
    await page.waitForTimeout(450);
    const v = await ver(page);
    await page.type('#searchTerm', 's', { delay: 0 }); // Atrás antes de que se ponga al día
    await page.goBack(); await pausa(page);
    const a = await ver(page);
    await page.goForward(); await pausa(page);
    comprobar('H9', v.direccion && a.q === 'gout' && (await ver(page)).q === 'gout flares' && (await ver(page)).direccion, 'con el Atrás del navegador tampoco se pierde lo recién escrito, y la dirección va al día');
    await page.evaluate(() => { history.pushState = () => { throw new Error('demasiados'); }; });
    await filtro(page, 'gpc');
    const f = await ver(page);
    await page.evaluate(() => { delete history.pushState; });
    await filtro(page, 'mbe');
    const g = await ver(page), h = await boton(page, 'btn_atras');
    comprobar('H10', flechas(f, true, false) && flechas(g, true, false) && h.q === 'gout flares' && flechas(h, true, true), 'un paso que el navegador no admite no se cuenta');
  },
  async H8(page) {
    await escribir(page, '# para la sesión\nasthma');
    await filtro(page, 'gpc');
    await page.evaluate(() => { const s = document.querySelector('[data-category="methodology"]'); s.value = 'AND'; s.dispatchEvent(new Event('change', { bubbles: true })); });
    await pausa(page);
    const antes = await ver(page);
    await boton(page, 'resetButton');
    const limpio = await ver(page), v = await boton(page, 'btn_atras');
    comprobar('H8', limpio.q === '' && limpio.direccion && v.q === antes.q && v.caja === '# para la sesión\nasthma' && !/sesi/.test(await page.evaluate(() => location.href)), '«Limpiar» se deshace, notas incluidas, y las notas no van en la dirección');
    await page.reload(); await listo(page); await page.waitForLoadState('load'); await page.waitForTimeout(150);
    const r = await ver(page);
    comprobar('R1', r.q === antes.q && r.caja === v.caja && flechas(r, true, true) && r.direccion, 'recargar conserva la búsqueda y los dos sentidos');
    const adelante = await boton(page, 'btn_adelante');
    await boton(page, 'btn_atras');
    const atras = await boton(page, 'btn_atras');
    comprobar('R2', adelante.q === '' && await page.evaluate(() => window.estadoBusqueda().operadores.methodology) === 'OR' && atras.q === '(asthma) AND ((gpc[tw]))', 'y se puede seguir en ambos');
  },
  async R3() {
    const page = await abrir({ hash: '#v=1&q=asthma&f=gpc' });
    const v0 = await ver(page);
    await filtro(page, 'mbe');
    const v1 = await boton(page, 'btn_atras');
    comprobar('R3', v0.q === '(asthma) AND ((gpc[tw]))' && flechas(v0, false, false) && v1.q === v0.q && flechas(v1, false, true), 'desde un enlace, se vuelve a la búsqueda del enlace');
    await page.evaluate(() => { location.hash = 'v=1&q=copd'; });
    await page.waitForFunction(() => document.getElementById('finalQuery').textContent === 'copd'); await pausa(page);
    const v2 = await ver(page), aviso = await page.innerText('#avisoEnlace'), v3 = await boton(page, 'btn_atras');
    comprobar('R4', flechas(v2, true, false) && v2.direccion && /no trae su comprobación/.test(aviso) && v3.q === v0.q && await page.innerText('#avisoEnlace') === '', 'un enlace pegado es un paso más, con su aviso solo mientras está a la vista');
    const v4 = await boton(page, 'btn_adelante');
    comprobar('R5', v4.q === 'copd' && v4.largo === v2.largo, 'y no se duplica al ir y volver');
    await page.context().close();
  },
  async R6() {
    const page = await abrir({ retraso: 1200, esperar: false });
    await page.fill('#searchTerm', 'copd');
    await listo(page);
    await page.waitForTimeout(150);
    const v = await ver(page), a = await boton(page, 'btn_atras');
    comprobar('R6', v.q === 'copd' && v.direccion && flechas(v, true, false) && a.q === '', `lo escrito mientras carga se queda y es un paso (${JSON.stringify([v, a.q])})`);
    await page.context().close();
  },
  async R7() {
    const page = await abrir({ hash: '#seccion' });
    const h = await page.evaluate(() => location.hash);
    comprobar('R7', h === '#seccion', 'una dirección que no es nuestra no se toca al entrar');
    await page.context().close();
  },
  async B1(page) {
    const cargar = async (grupo, id) => {
      await page.evaluate(() => document.getElementById('btn_banco').click());
      await page.click('[data-modo="areas"]');
      await page.click(`[data-grupo="${grupo}"]`);
      await page.click(`[data-pregunta="${id}"]`);
      await pausa(page);
      return ver(page);
    };
    const v0 = await ver(page), v1 = await cargar('oido', 'otitis-guias'), v2 = await cargar('digestivo', 'omeprazol-retirar');
    const ojo = () => page.evaluate(() => window.contadoresDeFiltros.visibles());
    const encendidas = await ojo(), v3 = await boton(page, 'btn_atras');
    comprobar('B1', v2.largo - v0.largo === 2 && v3.q === v1.q && v3.direccion, 'una pregunta del banco es un solo paso');
    comprobar('B2', encendidas && !(await ojo()), 'al volver se apagan las cifras que encendió la pregunta');
    await page.click('#btn_banco');
    comprobar('B3', await page.getAttribute('[data-modo="areas"]', 'aria-pressed') === 'true' && await page.inputValue('#bancoTema') === '', 'y su término no pasa por tema del usuario');
    await page.goBack(); await pausa(page);
    comprobar('B4', !(await page.evaluate(() => document.getElementById('banco').open)) && (await ver(page)).q === '', 'volver con el banco abierto lo cierra');
  },
  async B5(page) {
    const cargar = async (grupo, id) => {
      await page.evaluate(() => document.getElementById('btn_banco').click());
      await page.click('[data-modo="areas"]');
      await page.click(`[data-grupo="${grupo}"]`);
      await page.click(`[data-pregunta="${id}"]`);
      await pausa(page);
    };
    const nombre = () => page.innerText('#avisoBanco');
    await cargar('oido', 'otitis-guias');
    const n1 = await nombre();
    await cargar('digestivo', 'omeprazol-retirar');
    const n2 = await nombre();
    await filtro(page, 'mbe');
    const n3 = await nombre();
    await escribir(page, 'asthma');
    const n4 = await nombre(), pasos = [];
    for (let i = 0; i < 4; i++) { await boton(page, 'btn_atras'); pasos.push(await nombre()); }
    comprobar('B5', /otitis media/.test(n1) && /omeprazol/.test(n2) && n3 === n2 + ' (modificada)' && n4 === '' && pasos.join('|') === [n3, n2, n1, ''].join('|'), `cada paso, con su procedencia: ${pasos.join(' | ')}`);
    await boton(page, 'btn_adelante');
    await page.reload(); await listo(page); await page.waitForTimeout(150);
    comprobar('B6', await nombre() === n1, 'también tras recargar');
    await page.click('#btn_banco');
    comprobar('B7', await page.inputValue('#bancoTema') === '' && await page.getAttribute('[data-modo="areas"]', 'aria-pressed') === 'true', 'al volver a una pregunta anterior, el banco no toma su sintaxis por un tema del usuario');
    await page.click('#bancoCerrar');
    await boton(page, 'resetButton');
    const vacio = await nombre();
    await cargar('consulta', 'ia-ap'); // Sin términos: solo filtros
    const conIa = await nombre();
    await boton(page, 'resetButton');
    comprobar('B8', vacio === '' && /IA generativa/.test(conIa) && await nombre() === '', 'Limpiar quita el nombre, también en una pregunta sin términos');
    await cargar('oido', 'otitis-guias');
    await boton(page, 'btn_atras');
    comprobar('B9', await page.evaluate(() => document.getElementById('toastContainer').textContent) === '', 'el aviso de «Pregunta cargada» no se queda al volver');
  },
  async E1(page) {
    const cargar = async (modo, sel) => {
      await page.click('#btn_banco'); await page.click(`[data-modo="${modo}"]`);
      if (modo === 'areas') await page.click('[data-grupo="oido"]');
      await page.click(sel); await pausa(page);
    };
    const nombre = () => page.innerText('#avisoBanco');
    const guardar = async (n) => { await page.click('#btn_guardar'); if (n) await page.fill('#nombreNuevaBusqueda', n); await page.click('#guardarBusquedaConfirm'); };
    const guardadas = () => page.evaluate(() => window.obtenerBúsquedasGuardadas());
    await cargar('areas', '[data-pregunta="otitis-guias"]');
    const delBanco = await nombre(), v0 = await ver(page);
    await guardar('Oídos');
    await cargar('mias', '[data-pregunta="mia-0"]');
    const mia = await nombre(), v1 = await ver(page);
    await boton(page, 'btn_atras');
    comprobar('E1', v1.q === v0.q && /Oídos/.test(mia) && await nombre() === delBanco && flechas(await ver(page), true, true), 'la misma consulta cargada de otro sitio es otro paso, y al volver recupera su nombre');
    await boton(page, 'btn_adelante');
    const antes = await guardadas(), avisos = [];
    await guardar(); // Igual que estaba: no hay nada que perder
    page.once('dialog', (d) => { avisos.push(d.message()); d.dismiss(); });
    await filtro(page, 'mbe');
    await guardar();
    const trasNo = await guardadas(), abierto = await page.isVisible('#nombreNuevaBusqueda');
    page.once('dialog', (d) => { avisos.push(d.message()); d.accept(); });
    await page.click('#guardarBusquedaConfirm');
    comprobar('E2', avisos.length === 2 && /Oídos/.test(avisos[0]) && JSON.stringify(trasNo) === JSON.stringify(antes) && abierto && (await guardadas())['Oídos'].filtros.includes('mbe'), 'guardar otra con el mismo nombre se pregunta, y cancelar no toca la que había');
    await page.evaluate(() => { location.hash = 'v=1&q=copd'; });
    await page.waitForFunction(() => document.getElementById('finalQuery').textContent === 'copd'); await pausa(page);
    const delEnlace = await nombre();
    await boton(page, 'btn_atras');
    comprobar('E3', delEnlace === '' && /Oídos/.test(await nombre()), 'un enlace pegado no hereda el nombre de la pregunta anterior');
  },
  async M1() {
    const page = await abrir({ movil: true });
    await escribir(page, 'gout');
    const m = await page.evaluate(() => [...document.querySelectorAll('.historial button')].map((b) => b.getBoundingClientRect()).map((r) => [r.width, r.height, r.right]));
    comprobar('M1', m.every(([a, b, c]) => a >= 44 && b >= 44 && c <= 360), 'en el móvil las flechas caben y se pueden tocar');
    await page.context().close();
  },
};

async function gtag() {
  const contexto = await browser.newContext();
  const envios = [];
  const page = await contexto.newPage();
  await contexto.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => {
    const u = r.request().url();
    if (/\/g\/collect|\/collect\?/.test(u)) { envios.push(u + '\n' + (r.request().postData() ?? '')); return r.fulfill({ status: 204, body: '' }); }
    if (/googletagmanager\.com\/gtag/.test(u)) return r.continue();
    if (/pubmed-filters\/filters/.test(u)) return r.fulfill({ contentType: 'text/plain', body: '(filtro[tw])' });
    if (/eutils/.test(u)) return r.fulfill({ contentType: 'application/json', body: '{"esearchresult":{"count":"1234"}}' });
    return r.abort();
  });
  await page.goto(PAGINA);
  await listo(page);
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /^\s*acept/i.test(b.textContent))?.click());
  await page.waitForTimeout(4000);
  const visitas = () => envios.join('\n').match(/en=page_view/g)?.length ?? 0;
  const antes = visitas();
  await escribir(page, 'xilofono');
  await filtro(page, 'gpc');
  await boton(page, 'btn_atras');
  await page.waitForTimeout(6000);
  await page.goto('about:blank'); // Al salir, gtag manda lo que tuviera pendiente
  await page.waitForTimeout(800);
  comprobar('A1', antes === 1, `la medición funciona: ${antes} visita al aceptar`);
  comprobar('A2', visitas() === antes, `los pasos no cuentan como visitas (${visitas()}, de ${envios.length} envíos)`);
  comprobar('A3', !/xilofono|v%3D1|%23v/i.test(envios.join('\n')), 'ningún envío lleva la búsqueda');
  await contexto.close();
}

if (conGtag) await gtag();
else {
  // De tres en tres: con todas a la vez, el equipo no da abasto y fallan por tiempo
  const cola = Object.entries(casos);
  const probar = async ([id, f]) => {
    let page;
    try {
      if (f.length) page = await abrir();
      await f(page);
    } catch (e) { comprobar(id, false, `no se ha podido probar: ${e.message.split('\n')[0]}`); }
    await page?.context().close();
  };
  await Promise.all(Array.from({ length: 3 }, async () => { while (cola.length) await probar(cola.shift()); }));
}
console.log(`\n${pasan} pasan, ${fallos} fallan`);
await browser.close();
servidor.close();
process.exit(fallos ? 1 : 0);
