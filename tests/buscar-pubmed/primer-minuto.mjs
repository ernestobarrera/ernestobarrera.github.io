#!/usr/bin/env node
/**
 * El primer minuto en buscar-pubmed.html, con la página real en Chromium.
 *
 *   node tests/buscar-pubmed/primer-minuto.mjs [raíz del sitio]
 *
 * Requisitos: los de constructquery.mjs. La raíz permite pasarlo contra otra copia, por ejemplo la
 * versión anterior, para comprobar que sabe fallar.
 *
 *   G. La guía no se abre sola; desde su botón tiene cinco pasos, todos señalan algo que se ve y no lo tapan, y
 *      el ejemplo con el que enseña se va al terminar sin dejar pasos en el historial.
 *   B. Las acciones no tapan la caja, y las nueve siguen a mano en móvil y en escritorio.
 *   I. El aviso de español sale, enlaza y se retira (las reglas de detección, en idioma.mjs).
 *   E. Los ejemplos cargan lo que dicen, esperan a los filtros y no pisan lo que haya escrito el usuario.
 *
 * QUÉ NO PRUEBA: PubMed. Los filtros son ficticios y ninguna llamada sale del equipo.
 */
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..'));
const TIPOS = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const servidor = createServer((req, res) => {
  const fichero = join(ROOT, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)));
  if (!fichero.startsWith(ROOT) || !existsSync(fichero) || statSync(fichero).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TIPOS[extname(fichero)] ?? 'application/octet-stream' });
  res.end(readFileSync(fichero));
});
await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));

let pasan = 0, fallos = 0;
const comprobar = (id, ok, texto) => { ok ? pasan++ : fallos++; console.log(`  ${ok ? 'pass' : 'FAIL'}  ${id}  ${texto}`); };
const probar = async (id, f) => { try { await f(); } catch (e) { comprobar(id, false, `no se ha podido probar: ${e.message.split('\n')[0]}`); } };

const ACCIONES = ['btn_guardar', 'btn_enlace', 'btn_recuperar', 'toggleCountersBtn', 'btnApiConfig', 'btn_chatgpt', 'btn_trending', 'btn_copiar_consulta'];
// En el móvil, cada una en su vista
const DE_FILTROS = ['toggleCountersBtn', 'btnApiConfig'];
const browser = await chromium.launch();

async function abrir(movil, retraso = 0) {
  const contexto = await browser.newContext({ viewport: movil ? { width: 390, height: 844 } : { width: 1366, height: 768 }, isMobile: movil, hasTouch: movil });
  const page = await contexto.newPage();
  page.setDefaultTimeout(5000);
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  await page.route('**/pubmed-filters/filters/**', async (r) => {
    if (retraso) await new Promise((ok) => setTimeout(ok, retraso));
    await r.fulfill({ contentType: 'text/plain', body: `(${r.request().url().split('/').pop().replace('.txt', '')}[tw])` }).catch(() => {});
  });
  await page.route('**/eutils.ncbi.nlm.nih.gov/**', (r) => r.fulfill({ contentType: 'application/json', body: '{"esearchresult":{"count":"12345678"}}' }));
  await page.goto(`http://127.0.0.1:${servidor.address().port}/buscar-pubmed.html`);
  if (!retraso) await page.waitForFunction(() => Object.keys(window.filterMap ?? {}).length >= 120);
  return page;
}
const visibles = (page) => page.evaluate((ids) => ids.filter((id) => document.getElementById(id)?.checkVisibility()), ACCIONES);

for (const movil of [true, false]) {
  const donde = movil ? 'móvil' : 'escritorio';
  const page = await abrir(movil);
  // En el teléfono se abre desde el pie de «Tu tema» o, con una búsqueda empezada, desde «Más»
  const abrirGuia = async () => {
    if (!movil) return page.click('#startTutorialBtn');
    if (await page.isVisible('#inicioGuia')) return page.click('#inicioGuia');
    await page.click('#vistas [data-ir="mas"]');
    await page.click('#ajusteGuia');
  };

  await probar(`G1 ${donde}`, async () => {
    await page.waitForTimeout(1200); // La guía antigua se abría a los 500 ms
    comprobar(`G1 ${donde}`, await page.locator('.guia').count() === 0, 'la guía no se abre sola en la primera visita');
    if (movil) {
      const tapadas = await page.evaluate(() => [...document.querySelectorAll('#vistas button')].filter((b) => { const r = b.getBoundingClientRect(); return !b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }).length);
      comprobar('G7 móvil', await page.isVisible('#banner_cookies') && tapadas === 0, `el aviso de cookies no tapa la navegación (${tapadas} botones tapados)`);
    }
    const antes = await page.evaluate(() => [history.length, location.href].join());
    await abrirGuia();
    const pasos = [];
    for (let i = 0; i < 5; i++) {
      await page.waitForTimeout(150);
      pasos.push(await page.evaluate(() => {
        const foco = document.querySelector('.guia-foco').getBoundingClientRect(), guia = document.querySelector('.guia').getBoundingClientRect();
        const dentro = (r) => r.left >= -8 && r.right <= innerWidth + 8 && r.top >= 0 && r.bottom <= innerHeight + 1;
        const tapa = guia.top < foco.bottom && guia.bottom > foco.top && guia.left < foco.right && guia.right > foco.left;
        return !dentro(guia) ? 'guía fuera' : foco.top < 40 || foco.top > innerHeight ? 'señalado fuera' : tapa ? 'lo tapa' : document.activeElement.id === 'guiaTitulo' ? 'bien' : 'sin foco';
      }));
      if (i < 4) await page.click('.guia-botones button:last-child');
    }
    comprobar(`G2 ${donde}`, pasos.every((p) => p === 'bien'), `cinco pasos, todos a la vista (${pasos})`);
    const conEjemplo = await page.evaluate(() => document.getElementById('finalQuery').textContent);
    await page.click('.guia-botones button:last-child');
    await page.waitForTimeout(100);
    const fin = await page.evaluate(() => ({ q: document.getElementById('finalQuery').textContent, guia: document.querySelectorAll('.guia, .guia-foco').length, foco: document.activeElement.id, h: [history.length, location.href].join() }));
    comprobar(`G3 ${donde}`, conEjemplo === '(heart failure) AND ((metaanalysis[tw]))' && fin.q === '' && !fin.guia && fin.foco === 'searchTerm', `enseña con un ejemplo y al terminar lo quita (${conEjemplo} → «${fin.q}»)`);
    comprobar(`G4 ${donde}`, fin.h === antes, 'el ejemplo no deja pasos en el historial ni cambia la dirección');
    if (movil) await page.click('#vistas [data-ir="resultado"]');
    await page.selectOption('#sortMode', 'best');
    await page.waitForTimeout(50);
    const conOrden = await page.evaluate(() => [history.length, location.href].join());
    await abrirGuia();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    comprobar(`G6 ${donde}`, await page.inputValue('#sortMode') === 'best' && await page.evaluate(() => [history.length, location.href].join()) === conOrden, 'salir a medias deja el orden que se había elegido');
    if (movil) await page.click('#vistas [data-ir="tema"]');
    await page.fill('#searchTerm', 'mío');
    await page.evaluate(() => { const b = document.getElementById('buscarFiltros'); b.value = 'neumología'; b.dispatchEvent(new Event('input')); });
    await abrirGuia();
    await page.click('.guia-botones button:last-child');
    comprobar(`G8 ${donde}`, await page.isVisible('[data-type="metaanalysis"]'), 'el filtro que señala se ve aunque hubiera otra cosa buscada');
    await page.click('.guia-botones button:last-child');
    await page.keyboard.press('Escape');
    comprobar(`G5 ${donde}`, await page.evaluate(() => document.getElementById('finalQuery').textContent) === 'mío' && await page.locator('.guia').count() === 0, 'con una búsqueda empezada no la toca, y Escape la cierra');
    comprobar(`G9 ${donde}`, await page.inputValue('#buscarFiltros') === 'neumología', 'y vuelve lo que se estaba buscando entre los filtros');
    comprobar(`G10 ${donde}`, await page.evaluate(() => document.activeElement !== document.body && document.activeElement.checkVisibility()), 'al salir, el foco queda en algo que se ve');
    await page.click('#resetButton');
  });

  await probar(`B1 ${donde}`, async () => {
    await page.fill('#searchTerm', 'elderly people with heart failure and type 2 diabetes in primary care '.repeat(3));
    const r = await page.evaluate((ids) => {
      const caja = document.getElementById('searchTerm').getBoundingClientRect();
      const encima = ids.filter((id) => {
        const b = document.getElementById(id);
        const c = b?.getBoundingClientRect();
        return b?.checkVisibility() && c.top < caja.bottom && c.bottom > caja.top && c.left < caja.right && c.right > caja.left;
      });
      return { encima, desborde: document.documentElement.scrollWidth - innerWidth };
    }, ACCIONES);
    comprobar(`B1 ${donde}`, r.encima.length === 0, `ninguna acción tapa la caja${r.encima.length ? `; la tapan ${r.encima}` : ''}`);
    comprobar(`B2 ${donde}`, r.desborde <= 0, `sin desborde horizontal (${r.desborde})`);
    if (movil) {
      await page.click('#vistas [data-ir="filtros"]');
      const enFiltros = await visibles(page);
      await page.click('#vistas [data-ir="resultado"]');
      const enResultado = await visibles(page);
      comprobar('B3 móvil', enFiltros.join() === DE_FILTROS.join() && enResultado.join() === ACCIONES.filter((id) => !DE_FILTROS.includes(id)).join(), `todas las acciones están, cada una en su vista (${enFiltros} | ${enResultado})`);
      const mudas = await page.evaluate((ids) => ids.filter((id) => !document.getElementById(id).innerText.trim()), enResultado);
      comprobar('B4 móvil', mudas.length === 0, `y con su texto${mudas.length ? `; sin él: ${mudas}` : ''}`);
      await page.evaluate(() => localStorage.setItem('saved_searches', '{"mía":{"termino":"asthma","filtros":["gpc"]}}'));
      await page.click('#btn_recuperar');
      const mias = await page.evaluate(() => document.getElementById('banco').open && document.querySelector('[data-pregunta="mia-0"] .banco-texto').textContent);
      await page.click('#bancoCerrar');
      comprobar('B6 móvil', mias === 'mía', '«Mis búsquedas» abre las guardadas');
      await page.click('#vistas [data-ir="tema"]');
    } else {
      const mudas = await page.evaluate((ids) => ids.filter((id) => { const b = document.getElementById(id); return !(b.innerText.trim() || getComputedStyle(b, '::after').content.length > 5); }), ACCIONES);
      comprobar('B3 escritorio', (await visibles(page)).length === ACCIONES.length && !(await page.isVisible('#btn_mas')) && !mudas.length, `todas las acciones, sin menú y con su texto${mudas.length ? `; sin texto: ${mudas}` : ''}`);
    }
  });

  if (movil) await probar('I1', async () => {
    const aviso = async (texto) => { await page.fill('#searchTerm', texto); await page.waitForTimeout(800); return page.innerText('#avisoIdioma'); };
    let t = await aviso('dolor lumbar tratamiento');
    comprobar('I1', /Parece español \(«dolor», «tratamiento»\)/.test(t), `avisa con las palabras que lo delatan (${t.slice(0, 60)}…)`);
    await page.evaluate(() => {
      window.envio = null;
      document.addEventListener('submit', (e) => { e.preventDefault(); window.envio = [e.target.action, e.target.target, new URLSearchParams(new FormData(e.target)).toString()]; }, { once: true });
    });
    await page.fill('#searchTerm', '"dolor lumbar"[tiab] AND tratamiento AND ancianos'); // Mismo aviso, texto distinto
    await page.click('#avisoIdioma button');
    const envio = await page.evaluate(() => window.envio);
    comprobar('I2', envio?.join() === 'https://decsfinder.bvsalud.org/,_blank,inputText=dolor+lumbar%2C+tratamiento%2C+ancianos&inputLang=es&outLang=en&lang=es',
      `manda a DeCS lo que hay escrito al pulsar, sin sintaxis (${envio})`);
    await page.fill('#searchTerm', 'dolor lumbar tratamiento');
    comprobar('I3', await page.evaluate(() => document.getElementById('finalQuery').textContent) === 'dolor lumbar tratamiento', 'no toca la consulta');
    t = await aviso('low back pain treatment');
    comprobar('I4', t === '' && !(await page.isVisible('#avisoIdioma')), 'se retira al escribir en inglés');
    t = await aviso('<img src=x onerror=alert(1)>ción');
    comprobar('I5', await page.locator('#avisoIdioma img').count() === 0, 'lo escrito no se interpreta como HTML');
  });

  if (!movil) await probar('E1', async () => {
    const ESPERADO = {
      'otitis-guias': '((acute otitis media[ti] OR ("Otitis Media"[majr:noexp] AND "Acute Disease"[mh])) AND ((gpc_especifico[tw]))) AND ("last 1825 days"[dp])',
      'duloxetina-artrosis': '(((duloxetine[ti] OR "Duloxetine Hydrochloride"[majr]) AND (osteoarthritis[ti] OR "Osteoarthritis"[majr])) AND ((metaanalysis[tw]))) AND ("last 3650 days"[dp])',
      'benzodiacepinas-retirar': '(((benzodiazepine*[ti] OR "Benzodiazepines"[majr:noexp]) AND ((gpc_especifico[tw]))) AND ((deprescription[tw]))) AND ("last 3650 days"[dp])',
    };
    const vacio = () => page.evaluate(() => document.getElementById('resetButton').click());
    comprobar('E1', !(await page.isVisible('#ejemplos')), 'con algo escrito, los ejemplos no están');
    for (const [id, consulta] of Object.entries(ESPERADO)) {
      await vacio();
      await page.click(`[data-ejemplo="${id}"]`);
      const r = await page.evaluate(() => ({ q: document.getElementById('finalQuery').textContent, n: document.querySelectorAll('.filter-button.active').length, a: window.estadoBusqueda().activos.size }));
      comprobar(`E2 ${id}`, r.q === consulta && r.n === r.a, `consulta exacta y ${r.n} filtro(s) encendido(s)${r.q === consulta ? '' : `: ${r.q}`}`);
      comprobar(`E3 ${id}`, !(await page.isVisible('#ejemplos')), 'al cargarlo, los ejemplos se retiran');
    }
    await vacio();
    comprobar('E4', await page.isVisible('#ejemplos'), 'Limpiar los devuelve');
  });
  await page.context().close();
}

await probar('E5', async () => {
  const page = await abrir(false, 2000);
  await page.click('[data-ejemplo="duloxetina-artrosis"]');
  const durante = await page.evaluate(() => document.getElementById('finalQuery').textContent);
  await page.waitForFunction(() => document.getElementById('finalQuery').textContent !== '', null, { timeout: 15000 });
  const q = await page.evaluate(() => document.getElementById('finalQuery').textContent);
  comprobar('E5', durante === '' && q.includes('metaanalysis[tw]'), 'con red lenta espera a los filtros, no carga la búsqueda a medias');
  await page.context().close();
});
await probar('E6', async () => {
  const page = await abrir(false, 2000);
  await page.click('[data-ejemplo="otitis-guias"]');
  await page.fill('#searchTerm', 'asthma');
  await page.waitForFunction(() => Object.keys(window.filterMap).length >= 120, null, { timeout: 15000 });
  await page.waitForTimeout(500);
  comprobar('E6', await page.inputValue('#searchTerm') === 'asthma', 'si mientras tanto se escribe otra cosa, no la pisa');
  await page.context().close();
});

await browser.close();
servidor.close();
console.log(`\n${pasan} pasan, ${fallos} fallan`);
process.exitCode = fallos ? 1 : 0;
