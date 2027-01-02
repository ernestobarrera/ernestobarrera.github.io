#!/usr/bin/env node
/**
 * Con qué se piden las cifras de buscar-pubmed.html y qué se ve cuando NCBI las rechaza.
 *
 *   node tests/buscar-pubmed/cifras.mjs          con la red simulada
 *   node tests/buscar-pubmed/cifras.mjs --real   comprueba con NCBI que un rechazo sigue llegando sin código
 *
 * Requisitos: los de constructquery.mjs.
 *
 *   K. La clave: se dice si se usa, en la portada y en el banco, y si NCBI la rechaza se cuenta sin ella.
 *   L. Sin clave y sin respuesta, se dice que faltan cifras; al recuperarse, deja de decirse.
 *   F. La cifra de cada filtro es la suya: otro de su categoría no la cambia (OR) y lo de las demás la cruza (AND).
 *   T. Trending lleva siempre la cifra de la búsqueda que hay en pantalla.
 *
 * Un rechazo se simula cortando la petición y no con un 429 o un 400: NCBI los envía sin cabecera CORS y el
 * navegador no deja leerlos (01/01/2027). Con un código simulado, la prueba pasaría y la página fallaría.
 */
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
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
const probar = async (id, f) => { try { await f(); } catch (e) { comprobar(id, false, `no se ha podido probar: ${e.message.split('\n')[0]}`); } };
const browser = await chromium.launch();
const MALA = 'a'.repeat(36), BUENA = 'b'.repeat(36);

const cuerpo = (id) => (id === 'humans' ? 'NOT (humans[tw])' : `(${id}[tw])`);

// red.responde(consulta, clave) → un número, o null para cortar la petición
async function abrir(red, clave) {
  const page = await (await browser.newContext()).newPage();
  page.setDefaultTimeout(10000);
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  await page.route('**/pubmed-filters/filters/**', (r) => r.fulfill({ contentType: 'text/plain', body: cuerpo(r.request().url().split('/').pop().replace('.txt', '')) }));
  await page.route('**/eutils.ncbi.nlm.nih.gov/**', (r) => {
    const p = new URLSearchParams(r.request().method() === 'POST' ? r.request().postData() : new URL(r.request().url()).search);
    red.pedidas.push({ q: p.get('term'), clave: p.get('api_key') });
    const n = red.responde(p.get('term'), p.get('api_key'));
    return n === null ? r.abort() : r.fulfill({ contentType: 'application/json', body: JSON.stringify({ esearchresult: { count: String(n) } }) });
  });
  if (clave) await page.addInitScript((k) => {
    const dato = btoa(k).split('').map((c, i) => String.fromCharCode(c.charCodeAt(0) + (i % 10))).join('');
    localStorage.setItem('ncbi_api_key_encrypted', JSON.stringify({ key: dato, timestamp: Date.now(), validated: true }));
  }, clave);
  await page.goto(PAGINA);
  await page.waitForFunction(() => window.filtrosCargados);
  return page;
}
const red = (responde) => ({ responde, pedidas: [] });
const ver = (page) => page.evaluate(() => ({
  boton: document.getElementById('btnApiConfig').dataset.texto,
  banco: document.querySelector('.banco-pie p').textContent.trim(),
  cifra: document.getElementById('persistentSearchCountText').textContent,
  trending: document.getElementById('trendingCifra').textContent,
  dice: document.getElementById('btn_trending').getAttribute('aria-label'),
}));
const texto = (page, id, patron) => page.waitForFunction(([i, p]) => new RegExp(p).test(document.getElementById(i).textContent), [id, patron]);
const normal = (q) => (/trending\[sb\]/.test(q) ? (/asthma/.test(q) ? 9 : 7) : 1500);

if (process.argv.includes('--real')) {
  const page = await browser.newPage();
  await page.goto(PAGINA);
  const r = await page.evaluate((k) => fetch(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=gout&retmode=json&retmax=0&api_key=${k}`).then((x) => 'código ' + x.status, (e) => e.message), MALA);
  comprobar('R1', r === 'Failed to fetch', `una clave que no vale llega sin código (${r}); si ya se leyera, fetchConReintento puede simplificarse`);
} else await Promise.all([
  probar('K1', async () => {
    const n = red(normal), page = await abrir(n);
    await page.fill('#searchTerm', 'gout');
    await texto(page, 'persistentSearchCountText', '^1.500 resultados');
    await texto(page, 'trendingCifra', '^7$');
    let v = await ver(page);
    comprobar('K1', v.boton === 'Sin clave NCBI' && /sin clave/.test(v.banco) && n.pedidas.every((p) => p.clave === null), `sin clave se dice en los dos sitios: «${v.boton}»; «${v.banco}»`);
    comprobar('T1', /^Trending: 7 artículos/.test(v.dice), `la cifra de Trending también se oye: ${v.dice}`);
    const antes = n.pedidas.length;
    await page.evaluate(() => document.getElementById('btn_trending').click());
    await texto(page, 'persistentSearchCountText', '^7 resultados');
    await texto(page, 'trendingCifra', '^7$');
    comprobar('T2', n.pedidas.length === antes, `encendido, la principal y la de Trending son la misma, sin pedir nada más (${n.pedidas.length - antes})`);
    await page.fill('#searchTerm', 'asthma');
    v = await ver(page);
    comprobar('T3', v.trending === '…' && !/7/.test(v.dice), 'mientras se escribe no queda la cifra de la búsqueda anterior');
    await texto(page, 'trendingCifra', '^9$');
    await page.click('#btn_banco');
    await page.click('#bancoClave');
    const fuera = await page.evaluate(() => [document.getElementById('banco').open, document.getElementById('modalApiKeyFondo').classList.contains('show'), document.activeElement.id, document.querySelector('.api-benefits').checkVisibility()].join());
    await page.fill('#apiKeyInput', BUENA);
    await page.click('#saveApiKey');
    await page.waitForFunction(() => document.getElementById('banco').open);
    v = await ver(page);
    comprobar('K2', fuera === 'false,true,apiKeyInput,true' && v.boton === 'Con tu clave NCBI' && /con tu clave/.test(v.banco), `desde el banco se pone la clave, se ve qué aporta y se vuelve a él (${fuera}; ${v.boton})`);
    const desde = n.pedidas.length;
    await page.click('#bancoCerrar');
    await page.fill('#searchTerm', 'croup');
    await texto(page, 'persistentSearchCountText', '^7 resultados'); // Trending sigue encendido
    comprobar('K6', n.pedidas.slice(desde).some((p) => /croup/.test(p.q)) && n.pedidas.slice(desde).every((p) => p.clave === BUENA), 'y las cifras siguientes se piden con ella');
    await page.context().close();
  }),
  probar('K3', async () => {
    const n = red((q, clave) => (clave ? null : normal(q))), page = await abrir(n, MALA);
    await page.fill('#searchTerm', 'gout');
    await texto(page, 'persistentSearchCountText', '^1.500 resultados');
    const v = await ver(page), conClave = n.pedidas.filter((p) => p.clave && p.q === 'gout').length;
    comprobar('K3', v.boton === 'Clave rechazada' && /no acepta tu clave/.test(v.banco), `con una clave que NCBI no acepta hay cifras, y se dice (${v.boton})`);
    comprobar('K4', conClave === 3 && await page.evaluate(() => !!localStorage.getItem('ncbi_api_key_encrypted')), `deja de mandarla tras tres intentos y no la borra (${conClave})`);
    await page.context().close();
  }),
  probar('K5', async () => {
    let veces = 0;
    const n = red((q) => (++veces === 2 ? null : normal(q))), page = await abrir(n, BUENA);
    await page.fill('#searchTerm', 'gout');
    await texto(page, 'persistentSearchCountText', '^1.500 resultados');
    comprobar('K5', (await ver(page)).boton === 'Con tu clave NCBI' && n.pedidas.every((p) => p.clave === BUENA), 'un tropiezo suelto no da la clave por mala');
    await page.context().close();
  }),
  probar('F1', async () => {
    // Cada consulta recibe un número distinto: la cifra que enseña un botón dice qué consulta la ha dado.
    const numeros = new Map();
    const n = red((q) => { if (!numeros.has(q)) numeros.set(q, numeros.size + 1); return numeros.get(q); }), page = await abrir(n, BUENA);
    const B = { ap: 'jnl_primary_health_care', cardio: 'jnl_cardiology', meta: 'metaanalysis', cuali: 'qualitative', humanos: 'humans', mayores: 'geriatrics', ninos: 'pediatrics' };
    // Solo estos botones: con los más de cien, cada paso tardaría lo que tarda la cola
    await page.evaluate((ids) => document.querySelectorAll('.filter-button').forEach((b) => { if (!ids.includes(b.dataset.type || b.dataset.base)) b.remove(); }), Object.values(B));
    await page.fill('#searchTerm', 'gout');
    await page.waitForFunction(() => !document.getElementById('toggleCountersBtn').disabled);
    const boton = (k) => `.filter-button[data-type="${B[k]}"], .filter-button[data-base="${B[k]}"]`;
    const pulsar = (k) => page.$eval(boton(k), (b) => b.click());
    const cifras = async () => {
      await page.waitForTimeout(100);
      await page.waitForFunction(() => { const c = [...document.querySelectorAll('.filter-button .result-counter')]; return c.length === 7 && c.every((x) => /^\d+$/.test(x.textContent)); });
      const porNumero = new Map([...numeros].map(([q, i]) => [String(i), q])), r = {};
      for (const k of Object.keys(B)) r[k] = porNumero.get(await page.$eval(`:is(${boton(k)}) .result-counter`, (c) => c.textContent));
      return r;
    };
    await page.$eval('#toggleCountersBtn', (b) => b.click());
    const solo = await cifras();
    comprobar('F1', solo.ap === '(gout) AND ((jnl_primary_health_care[tw]))' && solo.humanos === '(gout) NOT (humans[tw])', `sin nada puesto, cada uno con el tema (${solo.ap}; ${solo.humanos})`);

    await pulsar('cardio');
    const conCardio = await cifras();
    comprobar('F2', conCardio.ap === solo.ap && conCardio.cardio === solo.cardio, `otra revista no cambia la cifra de ninguna de las dos (${conCardio.ap})`);
    comprobar('F3', conCardio.meta === '((gout) AND ((metaanalysis[tw]))) AND ((jnl_cardiology[tw]))', `y en las demás categorías se cruza (${conCardio.meta})`);

    await pulsar('meta');
    const conMeta = await cifras();
    comprobar('F4', conMeta.ap === '((gout) AND ((metaanalysis[tw]))) AND ((jnl_primary_health_care[tw]))', `con un filtro de otra categoría, la de la revista es la de los dos a la vez (${conMeta.ap})`);
    comprobar('F5', conMeta.cuali === '((gout) AND ((qualitative[tw]))) AND ((jnl_cardiology[tw]))', `y la de su compañero de categoría sigue sin él (${conMeta.cuali})`);

    await page.$eval('.category-operator[data-category="methodology"]', (s) => { s.value = 'AND'; s.dispatchEvent(new Event('change', { bubbles: true })); });
    const exigir = await cifras();
    comprobar('F6', exigir.cuali === '((gout) AND ((metaanalysis[tw]) AND (qualitative[tw]))) AND ((jnl_cardiology[tw]))', `con «exigir todos», la de los que los cumplen todos (${exigir.cuali})`);

    await pulsar('meta');
    await pulsar('cardio');
    await pulsar('humanos');
    await pulsar('mayores');
    const conNot = await cifras();
    comprobar('F7', conNot.ninos === '((gout) AND ((pediatrics[tw]))) NOT (humans[tw])', `una exclusión puesta se conserva en las de su categoría (${conNot.ninos})`);
    comprobar('F8', /geriatrics_sensible/.test(conNot.humanos) && /NOT \(humans/.test(conNot.humanos), `y la cifra de la exclusión cuenta con lo que haya puesto (${conNot.humanos})`);
    comprobar('F9', conNot.humanos === await page.evaluate(() => window.constructQuery('gout')), 'con una sola cosa puesta por categoría, la del botón es la principal');

    // Poner y quitar otro filtro antes de que llegue lo pedido: lo cancelado no borra las cifras que ya estaban
    await pulsar('cuali');
    await page.waitForTimeout(30);
    await pulsar('cuali');
    await page.waitForTimeout(1000);
    const puntos = await page.$$eval('.filter-button .result-counter', (c) => c.filter((x) => !/^\d+$/.test(x.textContent)).length);
    comprobar('F10', puntos === 0, `al cambiar deprisa no queda ninguna cifra sin poner (${puntos})`);
    await page.context().close();
  }),
  probar('L1', async () => {
    let caida = true;
    const n = red((q) => (caida ? null : normal(q))), page = await abrir(n);
    await page.fill('#searchTerm', 'gout');
    await texto(page, 'persistentSearchCountText', 'no ha dado la cifra');
    const v = await ver(page);
    comprobar('L1', v.boton === 'Faltan cifras' && /misma red/.test(v.banco), `sin respuesta se dice que faltan y por qué puede ser (${v.cifra})`);
    caida = false;
    await page.fill('#searchTerm', 'asthma');
    await texto(page, 'persistentSearchCountText', '^1.500 resultados');
    comprobar('L2', (await ver(page)).boton === 'Sin clave NCBI', 'al recuperarse, deja de decirlo');
    await page.context().close();
  }),
]);

await browser.close();
servidor.close();
console.log(`\n${pasan} pasan, ${fallos} fallan`);
process.exitCode = fallos ? 1 : 0;
