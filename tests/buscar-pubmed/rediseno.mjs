#!/usr/bin/env node
/**
 * Cómo se ve y se maneja buscar-pubmed.html, con la página real en Chromium.
 *
 *   node tests/buscar-pubmed/rediseno.mjs
 *
 * Requisitos: los de constructquery.mjs.
 *
 *   T. Tema: sigue al equipo, se elige y se recuerda, también en los consejos y las novedades. Todo el texto a la
 *      vista se lee en los dos (contraste 4,5; 3 si es grande), con el análisis, el banco, una ficha y una
 *      ventana abiertos. Ningún color suelto fuera de la paleta, que es lo que rompería uno de los dos.
 *   P. La página no pide nada a servidores ajenos, salvo los filtros y PubMed (la cabecera del sitio, aparte).
 *   C. La consulta: plegada, se copia entera, y si el navegador no deja copiar queda seleccionada.
 *   F. Filtros: se quitan desde la frase, las revistas se buscan, la ficha no los activa, ningún botón lleva otro
 *      control dentro, y uno que no carga no deja buscar sin avisar.
 *   M. Móvil: una vista cada vez, sin desborde de 320 a 1024 px en ninguna, zonas de toque suficientes, lo que
 *      llega hecho se enseña en su vista y la barra de abajo sale cuando toca.
 *
 * QUÉ NO PRUEBA: PubMed, un iPhone de verdad ni un lector de pantalla. El contraste no mira iconos ni gráficas.
 */
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TIPOS = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const servidor = createServer((req, res) => {
  const fichero = join(ROOT, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!fichero.startsWith(ROOT) || !existsSync(fichero) || statSync(fichero).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TIPOS[extname(fichero)] ?? 'application/octet-stream' });
  res.end(readFileSync(fichero));
});
await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
const BASE = `http://127.0.0.1:${servidor.address().port}/`;

let pasan = 0, fallos = 0;
const comprobar = (id, ok, texto) => { ok ? pasan++ : fallos++; console.log(`  ${ok ? 'pass' : 'FAIL'}  ${id}  ${texto}`); };
const browser = await chromium.launch();

async function abrir({ ancho = 1366, alto = 768, movil = false, color = 'light', roto = null, portapapeles = true, hash = '', pagina = 'buscar-pubmed.html' } = {}) {
  const contexto = await browser.newContext({ viewport: { width: ancho, height: alto }, isMobile: movil, hasTouch: movil, colorScheme: color, permissions: portapapeles ? ['clipboard-read', 'clipboard-write'] : [] });
  const page = await contexto.newPage();
  page.setDefaultTimeout(8000);
  page.setDefaultNavigationTimeout(25000);
  page.ajenas = []; page.errores = []; page.roto = roto;
  page.on('pageerror', (e) => page.errores.push(e.message));
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => { page.ajenas.push(new URL(r.request().url()).host); return r.abort(); });
  await page.route('**/pubmed-filters/filters/**', (r) => {
    const id = r.request().url().split('/').pop().replace('.txt', '');
    if (id === page.roto) return r.fulfill({ status: 503, body: '' });
    return r.fulfill({ contentType: 'text/plain', body: `(${id}[tw]${id === 'metaanalysis' ? ' OR larga[tw]'.repeat(60) : ''})\n@@@FILTER_METADATA@@@\n{"validation":{"reference":"Ref ${id}"}}` });
  });
  await page.route('**/eutils.ncbi.nlm.nih.gov/**', (r) => {
    const q = new URLSearchParams(r.request().postData() ?? new URL(r.request().url()).search).get('term') ?? '';
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ esearchresult: { count: String(/\) NOT \(/.test(q) ? 0 : Math.max(0, 90000 - q.length * 40)), querytranslation: q } }) });
  });
  await page.addInitScript(() => {
    localStorage.getItem('cookie_consent') ?? localStorage.setItem('cookie_consent', 'rechazado');
    window.abiertas = [];
    window.open = (u) => { window.abiertas.push(u); return {}; };
  });
  await page.goto(BASE + pagina + hash);
  if (pagina === 'buscar-pubmed.html') {
    await page.evaluate(() => window.filtrosCargados);
    await page.waitForFunction(() => !document.getElementById('toggleCountersBtn').disabled);
  }
  return page;
}
const consulta = (page) => page.evaluate(() => document.getElementById('finalQuery').textContent);
const tema = (page) => page.evaluate(() => document.documentElement.dataset.tema);

// Texto a la vista con poco contraste. Compone los fondos translúcidos hasta el primero opaco.
const pocoContraste = (page, raiz) => page.evaluate((raiz) => {
  const lienzo = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (c) => { lienzo.clearRect(0, 0, 1, 1); lienzo.fillStyle = c; lienzo.fillRect(0, 0, 1, 1); const [r, g, b, a] = lienzo.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
  const sobre = (f, b) => [0, 1, 2].map((i) => f[i] * f[3] + b[i] * (1 - f[3]));
  const luz = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const fondoDe = (el) => {
    const capas = [];
    for (let e = el; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3] > 0) capas.push(c); if (c[3] === 1) break; }
    return capas.reverse().reduce((b, c) => sobre(c, b), [255, 255, 255]);
  };
  const malos = new Map();
  const nodos = document.createTreeWalker(document.querySelector(raiz), NodeFilter.SHOW_TEXT);
  for (let n = nodos.nextNode(); n; n = nodos.nextNode()) {
    const el = n.parentElement;
    if (!n.textContent.trim() || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || el.closest('option, [aria-disabled="true"], :disabled, script')) continue;
    const s = getComputedStyle(el), fondo = fondoDe(el), a = luz(sobre(rgba(s.color), fondo)), b = luz(fondo);
    const razon = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), px = parseFloat(s.fontSize);
    if (razon < (px >= 24 || (px >= 18.66 && s.fontWeight >= 700) ? 3 : 4.5) - 0.01) malos.set((el.id || el.className || el.tagName) + '', `${razon.toFixed(1)} «${n.textContent.trim().slice(0, 25)}»`);
  }
  return [...malos].map(([k, v]) => `${k}: ${v}`);
}, raiz);

const BUSQUEDA = '#v=1&q=heart%20failure&f=metaanalysis,treatment_especifico,primary_sensible,pediatrics,jnl_cardiology';

const casos = {
  async T_eleccion() {
    const page = await abrir({ color: 'light' });
    const auto = await tema(page);
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() => document.documentElement.dataset.tema === "oscuro", null, { timeout: 3000 }).catch(() => {}); // El aviso del navegador no es inmediato
    const cambia = await tema(page);
    await page.selectOption('[data-selector-tema]', 'claro');
    const elegido = await tema(page);
    await page.reload();
    comprobar('T1', auto === 'claro' && cambia === 'oscuro', `en automático sigue al equipo, también si cambia (${auto} → ${cambia})`);
    comprobar('T2', elegido === 'claro' && await tema(page) === 'claro' && await page.inputValue('[data-selector-tema]') === 'claro', 'lo elegido manda y se recuerda');
    const otras = [];
    for (const p of ['buscar-pubmed-tips.html', 'buscar-pubmed-novedades.html']) {
      await page.goto(BASE + p);
      await page.waitForTimeout(200);
      otras.push(`${await tema(page)}${(await pocoContraste(page, 'main')).join('; ')}`);
    }
    comprobar('T3', otras.every((o) => o === 'claro'), `consejos y novedades usan el mismo tema y se leen (${otras})`);
    const otra = await page.context().newPage();
    await otra.addInitScript(() => { window.temas = []; new MutationObserver(() => window.temas.push(document.documentElement.dataset.tema)).observe(document, { attributes: true, subtree: true, attributeFilter: ['data-tema'] }); });
    await otra.goto(BASE + 'buscar-pubmed.html');
    comprobar('T4', await otra.evaluate(() => window.temas.every((t) => t === 'claro')), 'no se pinta en un tema para pasar al otro');
  },

  async T_contraste() {
    await Promise.all(['light', 'dark'].map(async (color) => {
      const page = await abrir({ color, hash: BUSQUEDA });
      await page.click('[aria-controls="grupo-journals"]');
      await page.click('#toggleCountersBtn');
      await page.fill('#searchTerm', 'dolor lumbar tratamiento'); // Saca también el aviso de idioma
      await page.click('#toggleAnalisisButton');
      await page.waitForFunction(() => document.querySelectorAll('[data-frase] li').length > 1, null, { timeout: 20000 });
      await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
      await page.waitForTimeout(600);
      const malos = await pocoContraste(page, 'main');
      await page.click('#btn_banco');
      await page.waitForTimeout(600);
      malos.push(...await pocoContraste(page, '#banco'));
      await page.click('#bancoCerrar');
      await page.click('#infoModeToggle');
      await page.click('.filter-button[data-type="mbe"]');
      malos.push(...await pocoContraste(page, '#fichaFiltro'));
      await page.click('#fichaCerrar');
      await page.click('#btnApiConfig');
      malos.push(...await pocoContraste(page, '#modalApiKey'));
      comprobar(`T5 ${color}`, malos.length === 0, `todo el texto se lee${malos.length ? `; no: ${malos.slice(0, 8).join(' | ')}` : ''}`);
      comprobar(`E1 ${color}`, page.errores.length === 0, `sin errores de JavaScript${page.errores.length ? ': ' + page.errores[0] : ''}`);
    }));
  },

  async T_colores() {
    const css = readFileSync(join(ROOT, 'assets/buscar-pubmed/fuente/buscar-pubmed.css'), 'utf8');
    const sueltos = [];
    const color = /#[0-9a-f]{3,8}\b(?![^{]*\{)|\b(?:rgb|hsl)a?\([^)]*\)/gi;
    for (const [nombre, texto] of [
      ['buscar-pubmed.css', css.slice(css.indexOf('\nbody {'))],
      ['analisis-buscar-pubmed.css', readFileSync(join(ROOT, 'assets/buscar-pubmed/fuente/analisis-buscar-pubmed.css'), 'utf8')],
      ['buscar-pubmed.html (estilos en línea)', [...readFileSync(join(ROOT, 'buscar-pubmed.html'), 'utf8').matchAll(/style="([^"]*)"|\.style\.[a-zA-Z]+ = [^;]*;/g)].map((m) => m[0]).join('\n')],
    ]) sueltos.push(...(texto.match(color) ?? []).map((c) => `${nombre}: ${c}`));
    comprobar('T6', sueltos.length === 0, `ningún color fuera de la paleta${sueltos.length ? `: ${sueltos.slice(0, 5)}` : ''}`);
    const nombres = (bloque) => new Set([...bloque.matchAll(/(--bp-[\w-]+):/g)].map((m) => m[1]));
    const oscuro = nombres(css.slice(0, css.indexOf(':root[data-tema="claro"]'))), claro = nombres(css.slice(css.indexOf(':root[data-tema="claro"]'), css.indexOf('\nbody {')));
    const usados = new Set([...(css + readFileSync(join(ROOT, 'assets/buscar-pubmed/fuente/analisis-buscar-pubmed.css'), 'utf8')).matchAll(/var\((--bp-[\w-]+)/g)].map((m) => m[1]));
    comprobar('T7', [...oscuro].every((n) => claro.has(n)) && oscuro.size === claro.size && [...usados].every((n) => oscuro.has(n)), `los ${oscuro.size} colores están en los dos temas y no se usa ninguno que no exista`);
  },

  async C_consulta() {
    const page = await abrir({ hash: BUSQUEDA });
    await page.waitForFunction(() => !document.getElementById('btn_ver_consulta').hidden);
    const alto = () => page.evaluate(() => document.getElementById('finalQuery').clientHeight);
    const plegada = await alto();
    await page.click('#btn_copiar_consulta');
    const copiada = await page.evaluate(() => navigator.clipboard.readText());
    const q = await consulta(page);
    await page.click('#btn_ver_consulta');
    comprobar('C1', plegada < 50 && copiada === q && q.length > 800, `plegada a dos líneas (${plegada} px), se copia entera (${q.length} caracteres)`);
    comprobar('C2', await alto() > plegada * 2 && await page.getAttribute('#btn_ver_consulta', 'aria-expanded') === 'true', 'y se puede ver entera');
    // La cabecera común del sitio (assets/components/header.html) pide sus iconos a cdnjs. Los de esta página no dependen de eso.
    const ajenas = [...new Set(page.ajenas)].filter((h) => h !== 'cdnjs.cloudflare.com');
    comprobar('P1', ajenas.length === 0, `la página no pide nada a servidores ajenos${ajenas.length ? `: ${ajenas}` : ''}`);
    await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('no')); });
    await page.click('#btn_copiar_consulta');
    comprobar('C3', await page.evaluate(() => getSelection().toString().replace(/\s/g, '').length) > 800, 'si el navegador no deja copiar, queda seleccionada');
    await page.click('#resetButton');
    comprobar('C4', !(await page.isVisible('#consulta')), 'sin búsqueda no hay consulta que enseñar');
  },

  async F_filtros() {
    const page = await abrir({ hash: BUSQUEDA });
    const dentro = await page.evaluate(() => document.querySelectorAll('button button, button input, button select, button a, a button').length);
    comprobar('F1', dentro === 0, `ningún botón lleva otro control dentro (${dentro})`);
    const pulsado = (s) => page.getAttribute(s, 'aria-pressed');
    comprobar('F2', await pulsado('[data-type="metaanalysis"]') === 'true' && await pulsado('[data-base="treatment"] .filtro-nombre') === 'true' && await pulsado('[data-type="mbe"]') === 'false', 'cada filtro dice si está puesto');
    await page.click('button[aria-label="Quitar Tratamiento (CQ) (E)"]');
    comprobar('F3', !(await consulta(page)).includes('treatment') && await pulsado('[data-base="treatment"] .filtro-nombre') === 'false' && await page.evaluate(() => document.activeElement.id) === 'fraseBusqueda', 'se quita desde la frase, su botón lo sigue y el foco no se pierde');
    await page.selectOption('#dateRange', '1825');
    await page.click('button[aria-label="Quitar el límite de fecha"]');
    comprobar('F4', !(await consulta(page)).includes('1825') && await page.inputValue('#dateRange') === '', 'también la fecha');
    await page.focus('[data-base="geriatrics"] .filtro-nombre');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    await page.keyboard.press('ArrowRight');
    comprobar('F5', (await consulta(page)).includes('geriatrics_especifico'), 'con el teclado se pone un filtro y se pasa a E');

    const nombres = () => page.evaluate(() => [...document.querySelectorAll('.filter-button')].filter((b) => b.checkVisibility()).map((b) => (b.querySelector('.filtro-nombre') ?? b).textContent.trim()));
    const abiertos = () => page.evaluate(() => [...document.querySelectorAll('.grupo-plegar')].map((b) => b.getAttribute('aria-expanded')).join());
    const plegado = await abiertos(), puestos = await page.evaluate(() => [...document.querySelectorAll('.filter-button.active')].map((b) => (b.querySelector('.filtro-nombre') ?? b).textContent.trim()));
    await page.fill('#buscarFiltros', 'neumologia');
    const vistas = await nombres();
    comprobar('F6', [...vistas].sort().join() === [...puestos, 'Neumología'].sort().join() && puestos.includes('Cardiología'), `buscar «neumologia» sin tilde abre su grupo y deja esa y los ya elegidos (${vistas})`);
    await page.fill('#buscarFiltros', 'mayores');
    comprobar('F17', (await nombres()).includes('Geriatría'), 'también por otro nombre: «mayores» encuentra Geriatría');
    await page.fill('#buscarFiltros', 'zzz');
    comprobar('F18', /Ningún filtro/.test(await page.innerText('#filtrosNada')), 'si no hay ninguno, lo dice');
    await page.fill('#buscarFiltros', '');
    comprobar('F19', (await nombres()).length > 30 && await abiertos() === plegado, 'al borrar lo buscado, los grupos quedan como estaban');

    const antes = await consulta(page);
    await page.click('#infoModeToggle');
    await page.click('[data-type="mbe"]');
    const ficha = await page.evaluate(() => [document.getElementById('fichaFiltro').open, document.getElementById('fichaTexto').textContent.includes('Ref mbe')].join());
    comprobar('F7', ficha === 'true,true' && await consulta(page) === antes, 'con los detalles puestos, pulsar un filtro enseña su ficha y no lo activa');
    await page.click('#fichaUsar');
    comprobar('F8', (await consulta(page)).includes('mbe[tw]') && !(await page.evaluate(() => document.getElementById('fichaFiltro').open)), 'y desde la ficha se añade');
    const sinTocar = await consulta(page);
    await page.click('[data-base="primary"] input[value="especifico"]');
    const deE = await page.evaluate(() => [document.getElementById('fichaTitulo').textContent, document.getElementById('fichaUsar').textContent].join());
    comprobar('F15', deE === 'Atención Primaria (E),Cambiar a esta versión' && await consulta(page) === sinTocar, `pulsar E enseña la ficha de E sin cambiar la búsqueda (${deE})`);
    await page.click('#fichaUsar');
    comprobar('F16', (await consulta(page)).includes('primary_especifico') && !(await consulta(page)).includes('primary_sensible'), 'y desde ella se cambia');
    await page.click('#infoModeToggle'); // Con los detalles puestos, Trending abriría su ficha
    await page.selectOption('#dateRange', '1825');
    await page.click('#btn_trending');
    await page.click('#quitarFiltros');
    const quitados = await page.evaluate(() => [document.getElementById('finalQuery').textContent, document.querySelectorAll('.filter-button.active').length, document.getElementById('quitarFiltros').checkVisibility(), document.getElementById('filterCount').textContent].join());
    comprobar('F20', quitados === 'heart failure,0,false,0', `«Quitar todos» quita lo que cuenta su número y deja el tema (${quitados})`);
    await page.click('#btn_atras');
    comprobar('F21', await page.evaluate(() => document.querySelectorAll('.filter-button.active').length) > 3, 'y con Atrás se recuperan');
    comprobar('F9', await page.evaluate(() => document.querySelectorAll('.filter-button').length) === 107, 'los 107 botones siguen en la página aunque no se vean');
  },

  async F_caido() {
    const page = await abrir({ roto: 'pediatrics', hash: '#v=1&q=asthma&f=pediatrics' });
    await page.click('#searchButton');
    const primera = await page.evaluate(() => [window.abiertas.length, document.activeElement.textContent].join());
    comprobar('F10', primera === '0,Reintentar' && /NO forma parte/.test(await page.innerText('#filtrosNoAplicados')), `con un filtro caído no busca sin avisar (${primera})`);
    await page.click('#filtrosNoAplicados button:last-child');
    comprobar('F11', await page.evaluate(() => window.abiertas.length === 1 && !window.abiertas[0].includes('pediatrics')), '«Buscar sin él» busca sin él');
    await page.fill('#searchTerm', 'diabetes');
    await page.click('#searchButton');
    comprobar('F13', await page.evaluate(() => window.abiertas.length) === 1, 'el permiso vale para esa consulta: con otra, vuelve a preguntar');
    await page.fill('#searchTerm', '');
    await page.click('#filtrosNoAplicados button:last-child');
    comprobar('F14', /un filtro que no se ha cargado/.test(await page.innerText('#toastContainer')), 'si no hay nada más que buscar, dice por qué');
    page.roto = null;
    await page.click('#filtrosNoAplicados button:first-of-type');
    await page.waitForFunction(() => document.getElementById('filtrosNoAplicados').hidden);
    comprobar('F12', (await consulta(page)).includes('pediatrics[tw]') && await page.locator('.filter-failed').count() === 0, '«Reintentar» lo trae y entra en la consulta');
  },

  async F_foco() {
    const page = await abrir({ alto: 768, hash: BUSQUEDA });
    const perdidos = await page.evaluate(() => {
      document.querySelectorAll('.grupo-plegar[aria-expanded="false"]').forEach((b) => b.click());
      const mal = [...document.querySelectorAll('.filter-button')].filter((b) => {
        b.scrollIntoView({ block: 'center', behavior: 'instant' });
        return ['persistentSearchCountText', 'searchButton'].some((id) => { const r = document.getElementById(id).getBoundingClientRect(); return !r.height || r.top < 60 || r.bottom > innerHeight; });
      }).map((b) => b.dataset.type ?? b.dataset.base);
      scrollTo({ top: 0, behavior: 'instant' });
      return mal;
    });
    comprobar('F24', perdidos.length === 0, `con cualquiera de los 107 filtros delante se ven la cifra y «Buscar» (${perdidos.slice(0, 4)})`);
    await page.selectOption('#dateRange', '1825');
    await page.evaluate(() => { document.getElementById('pasoResultado').scrollTop = 0; document.getElementById('fraseBusqueda').focus(); });
    const tapados = [];
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press('Tab');
      const r = await page.evaluate(() => {
        const e = document.activeElement, b = document.getElementById('searchButton'), c = e.getBoundingClientRect(), s = b.getBoundingClientRect();
        if (!document.getElementById('pasoResultado').contains(e)) return 'fuera';
        return e !== b && c.bottom > s.top + 1 && c.top < s.bottom - 1 && e.id !== 'finalQuery' ? e.id || e.textContent.trim() : '';
      });
      if (r === 'fuera') break;
      if (r) tapados.push(r);
    }
    comprobar('F22', !tapados.length, `al tabular, «Buscar» no tapa lo enfocado (${tapados})`);
    await page.click('#toggleAnalisisButton');
    await page.waitForSelector('[data-a-filtros]');
    await page.focus('[data-a-filtros]');
    await page.keyboard.press('Enter');
    comprobar('F23', await page.evaluate(() => document.activeElement.id) === 'tituloFiltros', '«Cambiar los filtros» lleva también el foco');
  },

  async M_avisos() {
    const abrirMovil = (mas) => abrir({ ancho: 390, alto: 844, movil: true, ...mas });
    const page = await abrirMovil({ hash: '#v=2&q=asthma' });
    comprobar('M17', /otra versión/.test(await page.innerText('#avisoEnlace')) && await page.isVisible('#avisoEnlace'), 'un enlace que no se puede abrir se dice donde está el usuario');
    await page.click('#vistas [data-ir="filtros"]');
    await page.evaluate(() => scrollTo(0, 350));
    await page.click('#vistas [data-ir="tema"]');
    await page.focus('#vistas [data-ir="filtros"]');
    await page.keyboard.press('Enter');
    const conTeclado = await page.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return r.top > 50 && r.bottom < innerHeight ? document.activeElement.id : 'fuera de la vista'; });
    await page.click('#vistas [data-ir="tema"]');
    await page.click('.paso-siguiente');
    comprobar('M18', conTeclado === 'tituloFiltros' && await page.evaluate(() => document.activeElement.id) === 'tituloFiltros', `al cambiar de paso con el teclado o con «Siguiente», el foco va a su título (${conTeclado})`);
    await page.click('[data-type="metaanalysis"]');
    await page.evaluate(() => { const f = document.getElementById('dateRange'); f.value = '1825'; f.dispatchEvent(new Event('change')); document.getElementById('btn_trending').click(); });
    await page.waitForTimeout(150);
    const barra = await page.innerText('#barraFiltros');
    comprobar('M19', /^3 filtros: .*últimos 5 años, Trending$/.test(barra), `la barra nombra también la fecha y Trending (${barra})`);
    const solo = await abrirMovil({ roto: 'pediatrics' });
    await solo.click('#vistas [data-ir="filtros"]');
    await solo.fill('#buscarFiltros', 'pediatria');
    await solo.click('[data-type="pediatrics"]');
    await solo.waitForTimeout(150);
    await solo.click('#barraBuscar');
    comprobar('M20', await solo.evaluate(() => document.activeElement.textContent) === 'Reintentar' && await solo.isVisible('#filtrosNoAplicados'), 'con un filtro caído como único criterio, buscar lleva a «Reintentar»');
  },

  async M_anchos() {
    const malos = [];
    for (const ancho of [320, 360, 390, 768, 1024]) {
      const page = await abrir({ ancho, alto: 800, movil: ancho < 900, hash: BUSQUEDA });
      await page.waitForFunction(() => document.body.dataset.vista === 'resultado');
      await page.click('#toggleAnalisisButton');
      await page.waitForFunction(() => document.querySelectorAll('[data-frase] li').length > 1, null, { timeout: 20000 });
      await page.evaluate(() => document.querySelectorAll('.grupo-plegar[aria-expanded="false"]').forEach((b) => b.click()));
      for (const vista of ancho <= 900 ? ['tema', 'filtros', 'resultado', 'mas'] : ['todo']) {
      if (vista !== 'todo') await page.click(`#vistas [data-ir="${vista}"]`);
      await page.waitForTimeout(150);
      malos.push(...await page.evaluate((ancho) => {
        const r = [];
        if (document.documentElement.scrollWidth > innerWidth) r.push(`${ancho}: desborda ${document.documentElement.scrollWidth - innerWidth}`);
        [...document.querySelectorAll('main *')].filter((e) => e.checkVisibility() && e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('pre, .an-oculto')).slice(0, 3).forEach((e) => r.push(`${ancho}: se sale ${e.id || e.className || e.tagName}`));
        document.querySelectorAll('main :is(button, select, input)').forEach((e) => {
          const c = e.getBoundingClientRect();
          if (e.checkVisibility() && (c.width < 24 || c.height < 24)) r.push(`${ancho}: ${Math.round(c.width)}×${Math.round(c.height)} ${e.id || e.className || e.tagName}`);
        });
        return r;
      }, `${ancho} ${vista}`));
      }
      await page.context().close();
    }
    comprobar('M1', malos.length === 0, `de 320 a 1024 px nada se sale y todo se puede tocar${malos.length ? `; ${malos.slice(0, 6).join(' | ')}` : ''}`);
  },

  async M_vistas() {
    const page = await abrir({ ancho: 390, alto: 844, movil: true });
    const ir = async (v) => { await page.click(`#vistas [data-ir="${v}"]`); await page.waitForTimeout(100); };
    const seVe = () => page.evaluate(() => [...new Set([...document.querySelectorAll('[data-vista-de]')].filter((e) => e.checkVisibility()).map((e) => e.dataset.vistaDe))].join());
    const alEntrar = await seVe(), una = [];
    for (const v of ['filtros', 'resultado', 'mas', 'tema']) { await ir(v); una.push(await seVe() === v && await page.getAttribute(`#vistas [data-ir="${v}"]`, 'aria-current') === 'true'); }
    comprobar('M2', alEntrar === 'tema' && una.every(Boolean), `se entra por el tema y cada vista enseña solo lo suyo (${una})`);
    comprobar('M8', await page.evaluate(() => document.querySelectorAll('.filter-button').length) === 107 && !(await page.isVisible('.navbar')), 'los filtros siguen en el documento, y la cabecera del sitio deja su sitio a la de la app');
    await ir('filtros');
    await page.evaluate(() => scrollTo(0, 300));
    await ir('tema'); await ir('filtros');
    comprobar('M9', await page.evaluate(() => Math.abs(scrollY - 300) < 5), 'al volver a una vista se está donde se dejó');
    await ir('tema');
    await page.click('#vistasBanco');
    await page.waitForSelector('#bancoLista .banco-pregunta');
    const ajustes = await page.isVisible('#bancoFecha');
    await page.click('#bancoMas');
    comprobar('M10', !ajustes && await page.isVisible('#bancoFecha'), 'en el banco, las preguntas van primero y sus ajustes se abren con un botón');
    await page.keyboard.press('Escape');
    const vuelve = await page.evaluate(() => document.activeElement.id);
    await page.click('#vistasBanco');
    await page.click('#bancoLista .banco-pregunta');
    await page.waitForFunction(() => !document.getElementById('banco').open);
    comprobar('M11', vuelve === 'vistasBanco' && await seVe() === 'resultado' && /Del banco/.test(await page.innerText('#avisoBanco')), `cerrarlo devuelve el foco a su botón, y elegir una pregunta lleva a tu búsqueda (${vuelve})`);
    await page.click('#toggleAnalisisButton');
    const orden = await page.evaluate(() => !!(document.getElementById('pasoResultado').compareDocumentPosition(document.getElementById('analisisPanel')) & 4));
    await page.click('[data-a-filtros]');
    comprobar('M12', orden && await seVe() === 'filtros', 'el análisis se lee tras la búsqueda, y «Cambiar los filtros» lleva a ellos');
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.waitForTimeout(200);
    comprobar('M13', await page.isVisible('#pasoTema') && await page.isVisible('#vistaFiltros') && await page.isVisible('#pasoResultado') && await page.evaluate(() => document.getElementById('pasoResultado').contains(document.getElementById('historial'))), 'al ensanchar se ven los tres pasos, con las flechas en el tercero');
    comprobar('M14', page.errores.length === 0, `sin errores de JavaScript${page.errores.length ? ': ' + page.errores[0] : ''}`);
  },

  async M_caido() {
    const page = await abrir({ ancho: 390, alto: 844, movil: true, roto: 'pediatrics' });
    await page.fill('#searchTerm', 'asthma');
    await page.click('#vistas [data-ir="filtros"]');
    await page.fill('#buscarFiltros', 'pediatria');
    await page.click('[data-type="pediatrics"]');
    await page.waitForTimeout(150);
    const avisa = await page.innerText('#barraFiltros');
    await page.click('#barraBuscar');
    const r = await page.evaluate(() => [window.abiertas.length, document.getElementById('filtrosNoAplicados').checkVisibility(), document.activeElement.textContent].join());
    comprobar('M15', /Falta un filtro/.test(avisa) && r === '0,true,Reintentar', `un filtro caído se ve desde cualquier vista: buscar lleva al aviso y no abre PubMed (${r})`);
  },

  async M_barra() {
    const page = await abrir({ ancho: 390, alto: 844, movil: true, hash: BUSQUEDA });
    await page.waitForFunction(() => /\d/.test(document.getElementById('persistentSearchCountText').textContent));
    const barra = async () => { await page.waitForTimeout(150); return page.isVisible('#barraMovil'); };
    const arriba = await barra();
    await page.click('#vistas [data-ir="filtros"]');
    const abajo = await barra();
    comprobar('M3', !arriba && abajo, `la barra sale solo cuando el botón de buscar no se ve (búsqueda ${arriba}, filtros ${abajo})`);
    const textos = await page.evaluate(() => [document.getElementById('barraCifra').textContent === document.getElementById('persistentSearchCountText').textContent, document.getElementById('barraFiltros').textContent].join());
    comprobar('M4', /^true,5 filtros: .*Cardiología/.test(textos), `con la misma cifra y qué filtros hay puestos (${textos})`);
    await page.click('#barraBuscar');
    comprobar('M5', await page.evaluate(() => window.abiertas.length) === 1, 'y busca');
    await page.click('#btnApiConfig');
    const conVentana = await barra();
    await page.click('#modalApiKey .close-modal');
    await page.focus('#buscarFiltros');
    const escribiendo = await barra(), navegar = await page.isVisible('#vistas');
    await page.evaluate(() => document.activeElement.blur());
    const despues = await barra();
    comprobar('M6', !conVentana && !escribiendo && navegar && despues, `se aparta con una ventana abierta o un campo activo, y vuelve (${conVentana}, ${escribiendo}, ${despues})`);
    await page.click('#barraResumen');
    await page.waitForTimeout(200);
    comprobar('M7', !(await barra()) && await page.isVisible('#pasoResultado'), 'pulsar la cifra lleva a tu búsqueda');
    await page.click('#resetButton');
    await page.click('#vistas [data-ir="filtros"]');
    comprobar('M16', !(await barra()), 'sin nada que buscar no hay barra');
  },
};

// De tres en tres: todas a la vez saturaban el equipo y fallaban por tiempo
const cola = Object.entries(casos);
await Promise.all([1, 2, 3].map(async () => {
  for (let c = cola.shift(); c; c = cola.shift()) {
    try { await c[1](); } catch (e) { comprobar(c[0], false, `no se ha podido probar: ${e.message.split('\n').slice(0, 3).join(' ')}`); }
  }
}));

await browser.close();
servidor.close();
console.log(`\n${pasan} pasan, ${fallos} fallan`);
process.exitCode = fallos ? 1 : 0;
