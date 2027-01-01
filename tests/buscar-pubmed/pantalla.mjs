#!/usr/bin/env node
/**
 * Lo que se ve en buscar-pubmed.html es lo que se busca.
 *
 *   node tests/buscar-pubmed/pantalla.mjs
 *
 * Requisitos: los de constructquery.mjs (Node 18+ y Playwright con Chromium; con Playwright global,
 * NODE_PATH="$(npm root -g)").
 *
 * QUÉ PRUEBA, con la página real en Chromium:
 *   R. Cada uno de los 120 filtros con botón se guarda, se recupera con su botón encendido y su versión S/E, y
 *      al pulsar ese botón sale de la consulta. Antes quedaba dentro con el botón apagado.
 *   O. Los operadores: una búsqueda guardada sin ellos usa OR, y al volver atrás desde otra página la
 *      consulta usa los que se ven.
 *   L. En el límite exacto de PubMed: 8.192 caracteres de ruta se abren y 8.193 avisan, con el botón,
 *      con Enter y desde una cifra del panel (clic y botón central). La consulta se copia entera.
 *   T. Los rótulos: MBE, la clave de NCBI y el límite de fecha que un filtro lleva dentro, que se lee
 *      del filtro descargado y sigue a la versión S/E.
 *
 * QUÉ NO PRUEBA: PubMed. Los filtros son cadenas ficticias y ninguna llamada sale del equipo. Que el
 * límite siga siendo ese lo mide limite-enlace.mjs, a mano.
 */

import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TIPOS = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const servidor = createServer((req, res) => {
  const fichero = join(ROOT, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!fichero.startsWith(ROOT) || !existsSync(fichero) || statSync(fichero).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TIPOS[extname(fichero)] ?? 'application/octet-stream' });
  res.end(readFileSync(fichero));
});
await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
const ORIGEN = `http://127.0.0.1:${servidor.address().port}`;

let pasan = 0, fallos = 0;
const comprobar = (id, ok, texto) => { ok ? pasan++ : fallos++; console.log(`  ${ok ? 'pass' : 'FAIL'}  ${id}  ${texto}`); };

const browser = await chromium.launch();
const contexto = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
const page = await contexto.newPage();
page.on('dialog', (d) => d.accept()); // R1 guarda los 120 con el mismo nombre: la página pregunta si se sustituye
await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
await page.route('**/pubmed-filters/filters/**', (r) => {
  const id = r.request().url().split('/').pop().replace(/\.txt$/, '');
  // Dos filtros largos: juntos pasan del límite de un enlace; cada uno por separado, no.
  const relleno = ['pearls', 'nursing'].includes(id) ? ` OR ${'x'.repeat(5000)}[tw]`
    : id === 'ai_especifico' ? ' AND ("2022/01/01"[PDAT] : "2090/12/31"[PDAT])' : '';
  r.fulfill({ status: 200, contentType: 'text/plain', body: `(${id}[tw]${relleno})${id === 'pearls' ? ' AND "last 5 years"[dp]' : ''}` });
});
await page.route('**/eutils.ncbi.nlm.nih.gov/**', (r) =>
  r.fulfill({ status: 200, contentType: 'application/json', body: '{"esearchresult":{"count":"1"}}' }));
await page.addInitScript(() => {
  localStorage.setItem('tutorial_visto_v3', 'true');
  window.abiertas = [];
  window.open = (u) => { window.abiertas.push(u); return {}; };
});
const lista = () => page.waitForFunction(() => window.filterMap && Object.keys(window.filterMap).length >= 120, null, { timeout: 30000 });
await page.goto(`${ORIGEN}/buscar-pubmed.html`);
await lista();

// Todo por el DOM: sin los CDN los iconos quedan con ancho cero y Playwright no los pulsa.
const recuperar = (busqueda) => page.evaluate(async (b) => {
  localStorage.setItem('saved_searches', JSON.stringify({ x: b }));
  document.getElementById('btn_recuperar').click();
  document.querySelector('[data-pregunta="mia-0"]').click();
  await new Promise((ok) => setTimeout(ok));
  return {
    activos: [...window.estadoBusqueda().activos],
    consulta: document.getElementById('finalQuery').textContent,
    contador: document.getElementById('filterCount').textContent,
    encendidos: document.querySelectorAll('.filter-button.active').length,
    avisos: document.getElementById('toastContainer').textContent,
  };
}, busqueda);

// R. Cada filtro: guardar con los botones de la página, limpiar, recuperar y quitar
{
  const malos = await page.evaluate(async () => {
    const $ = (s) => document.querySelector(s);
    const malos = [];
    for (const id of Object.values(window.categories).flat()) {
      const btn = $(`.filter-button[data-type="${id}"], .filter-button[data-sensible="${id}"]`) ?? $(`.filter-button[data-base="${id.replace(/_(sensible|especifico)$/, '')}"]`);
      const v = btn?.dataset.base && [null, null, id.endsWith('_especifico') ? 'especifico' : 'sensible'];
      // Está en el catálogo y no tiene botón: no se puede activar desde la página.
      if (id === 'jnl_veterinary_medicine') { if (btn) malos.push(`${id}: ya tiene botón, quita la excepción`); continue; }
      $('#resetButton').click();
      if (v) btn.querySelector(`input[value="${v[2]}"]`).checked = true;
      btn.click();
      $('#btn_guardar').click();
      $('#nombreNuevaBusqueda').value = 'x';
      $('#guardarBusquedaConfirm').click();
      $('#resetButton').click();
      $('#btn_recuperar').click();
      $('[data-pregunta="mia-0"]').click();
      await new Promise((ok) => setTimeout(ok));
      const dentro = () => $('#finalQuery').textContent.includes(`(${id}[tw]`);
      const fallos = [];
      if (!dentro()) fallos.push('no se recupera');
      if (!btn.classList.contains('active')) fallos.push('botón apagado');
      if (v && btn.querySelector('input:checked').value !== v[2]) fallos.push('S/E cambiado');
      btn.click();
      if (dentro()) fallos.push('no se puede quitar');
      if (fallos.length) malos.push(`${id}: ${fallos.join(', ')}`);
    }
    $('#resetButton').click();
    localStorage.removeItem('saved_searches');
    return malos;
  });
  comprobar('R1', malos.length === 0, `los 120 filtros con botón se recuperan, se ven y se quitan${malos.length ? `; fallan ${malos.length}:\n        ${malos.join('\n        ')}` : ''}`);

  let r = await recuperar({ termino: 'asthma', filtros: ['treatment_sensible', 'treatment_especifico', 'gpc'] });
  comprobar('R2', r.activos.join() === 'treatment_sensible,gpc' && r.encendidos === 2 && /S y en E a la vez/.test(r.avisos),
    `S y E guardados a la vez: queda S y se dice (${r.activos})`);
  r = await recuperar({ termino: 'asthma', filtros: ['gpc_especifico', 'gpc'] });
  comprobar('R4', r.activos.join() === 'gpc' && r.encendidos === 1 && /Guías de práctica clínica \(S\)/.test(r.avisos), `también en GPC, cuya S se llama «gpc» (${r.activos})`);
  r = await recuperar({ termino: 'asthma', filtros: ['no_existe', 'jnl_veterinary_medicine', 'gpc'] });
  comprobar('R3', r.activos.join() === 'gpc' && r.contador === '1' && /no_existe.*jnl_veterinary/.test(r.avisos),
    `un filtro sin botón no cuenta como activo y se dice (${r.activos}; ${r.contador})`);
}

// O. Operadores
{
  await page.selectOption('.category-operator[data-category="methodology"]', 'AND');
  const r = await recuperar({ termino: 'asthma', filtros: ['gpc', 'metaanalysis'] });
  comprobar('O1', /\(gpc\[tw\]\) OR \(metaanalysis\[tw\]\)/.test(r.consulta), `guardada sin operadores, usa OR: ${r.consulta}`);

  await page.fill('#searchTerm', 'gout');
  await page.selectOption('.category-operator[data-category="scope"]', 'AND');
  await page.goto(`${ORIGEN}/politica-cookies.html`);
  await page.goBack();
  await lista();
  const v = await page.evaluate(() => ({
    visto: document.querySelector('.category-operator[data-category="scope"]').value,
    usado: window.estadoBusqueda().operadores.scope,
    enPantalla: document.getElementById('finalQuery').textContent,
    real: window.constructQuery(document.getElementById('searchTerm').value.trim()),
  }));
  comprobar('O2', v.visto === 'AND' && v.usado === v.visto && v.enPantalla === v.real && v.real.includes('gout'),
    `al volver atrás, lo visto es lo usado: ${JSON.stringify(v)}`);
}

// L. Enlaces largos
{
  const buscar = async (filtros) => {
    await recuperar({ termino: 'gout', filtros });
    return page.evaluate(() => {
      window.abiertas.length = 0;
      document.getElementById('searchButton').click();
      return { abiertas: [...window.abiertas], aviso: !!document.querySelector('#modalEnlaceLargoFondo.show'),
        consulta: document.getElementById('finalQuery').textContent };
    });
  };
  let r = await buscar(['gpc']);
  comprobar('L1', r.abiertas.length === 1 && !r.aviso
    && r.abiertas[0] === `https://pubmed.ncbi.nlm.nih.gov/?term=${encodeURIComponent(r.consulta)}&sort=date&size=50`,
  'una consulta normal se abre con el mismo enlace de siempre');
  r = await buscar(['pearls', 'nursing']);
  comprobar('L2', r.abiertas.length === 0 && r.aviso, 'una demasiado larga avisa y no se abre');
  if (r.aviso) {
    await page.evaluate(() => document.getElementById('copiarConsultaLarga').click());
    await page.waitForFunction(() => window.abiertas.length > 0);
    const c = await page.evaluate(async () => ({ copiada: await navigator.clipboard.readText(), abiertas: window.abiertas }));
    comprobar('L3', c.copiada === r.consulta && c.abiertas.join() === 'https://pubmed.ncbi.nlm.nih.gov/', 'copia la consulta entera y abre el buscador de PubMed');
    const e = await page.evaluate((q) => {
      document.querySelector('#modalEnlaceLargoFondo .close-modal').click();
      const cerrado = !document.querySelector('#modalEnlaceLargoFondo.show');
      const a = document.createElement('a');
      a.href = `https://pubmed.ncbi.nlm.nih.gov/?term=${encodeURIComponent(q)}`;
      document.body.append(a);
      const evento = new MouseEvent('click', { bubbles: true, cancelable: true });
      a.dispatchEvent(evento);
      return { cerrado, retenido: evento.defaultPrevented, aviso: !!document.querySelector('#modalEnlaceLargoFondo.show') };
    }, r.consulta);
    comprobar('L4', e.cerrado && e.retenido && e.aviso, 'se cierra, y una cifra del panel con la consulta larga también avisa');
  } else comprobar('L3', false, 'sin aviso no hay nada que copiar');

  // La frontera, en cada vía de salida. El apóstrofo cuenta tres: encodeURIComponent lo deja y el
  // navegador lo envía como %27.
  await page.evaluate(() => document.getElementById('resetButton').click());
  const vias = await page.evaluate(() => {
    const caja = document.getElementById('searchTerm');
    const avisa = () => {
      const m = document.getElementById('modalEnlaceLargoFondo');
      const si = !!m?.classList.contains('show');
      m?.classList.remove('show');
      return si;
    };
    avisa(); // cierra el que dejó abierto L4
    const salida = {};
    for (const largo of [8192, 8193]) {
      const fijo = '/?term=&sort=date&size=50'.length;
      const q = `${'a'.repeat(largo - fijo - '%27'.length)}'`;
      caja.value = q;
      const a = document.createElement('a');
      a.href = `https://pubmed.ncbi.nlm.nih.gov/?term=${encodeURIComponent(q)}&sort=date&size=50`;
      a.target = '_blank';
      document.body.append(a);
      const probar = {
        boton: () => document.getElementById('searchButton').click(),
        enter: () => caja.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', bubbles: true, cancelable: true })),
        panel: () => a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })),
        central: () => a.dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true })),
      };
      for (const [via, f] of Object.entries(probar)) {
        window.abiertas.length = 0;
        f();
        (salida[via] ??= []).push(avisa());
      }
    }
    return salida;
  });
  for (const [via, [justo, pasado]] of Object.entries(vias)) {
    comprobar(`L5-${via}`, !justo && pasado, `8.192 abre y 8.193 avisa (avisos: ${justo}, ${pasado})`);
  }
}

// T. Textos
{
  const t = await page.evaluate(() => ({
    mbe: window.etiquetaFiltro('mbe'), perlas: window.etiquetaFiltro('pearls'), clave: document.getElementById('modalApiKey').textContent }));
  comprobar('T1', /mención o tema/.test(t.mbe), `MBE dice qué busca: ${t.mbe}`);
  const boton = (sel) => page.$eval(sel, (b) => [...b.childNodes].filter((n) => !n.classList?.contains('versions-toggle')).map((n) => n.textContent).join('').replace(/\s+/g, ' ').trim());
  const perlas = await boton('[data-type="pearls"]');
  const iaS = await boton('[data-base="ai"]');
  await page.evaluate(() => document.querySelector('[data-base="ai"] input[value="especifico"]').click());
  const iaE = await boton('[data-base="ai"]');
  await page.evaluate(() => document.getElementById('resetButton').click());
  const iaFin = await boton('[data-base="ai"]');
  comprobar('T2', /\(últimos 5 años\)/.test(perlas) && /\(últimos 5 años\)/.test(t.perlas), `Perlas dice su límite: ${perlas}`);
  comprobar('T4', !/desde/.test(iaS + iaFin) && /\(desde 2022\)/.test(iaE), `el límite sigue a la versión S/E: ${iaS} / ${iaE} / ${iaFin}`);
  comprobar('T3', /solo se envía a NCBI/.test(t.clave) && !/nunca se envía/.test(t.clave), 'la clave: se dice que se envía a NCBI');
}

await browser.close();
servidor.close();
console.log(`\n${pasan} pass / ${fallos} fail`);
process.exit(fallos ? 1 : 0);
