#!/usr/bin/env node
/**
 * La frase que dice en español lo que se va a buscar, con la página real en Chromium.
 *
 *   node tests/buscar-pubmed/frase.mjs
 *
 * Requisitos: los de constructquery.mjs.
 *
 *   F. La frase nombra lo que lleva la consulta, y solo eso.
 *   G. Con dos filtros de una categoría da las cifras de O y de Y, de las consultas exactas, y el botón cambia
 *      el operador de verdad. El O de partida no cambia.
 *   W. Lo que PubMed no encuentra se dice sin abrir el panel.
 *   V. Una cifra de la consulta anterior nunca queda junto a la frase nueva, aunque llegue tarde.
 *   L. Con filtros a medio cargar, las dos cifras salen de los mismos filtros, y al llegar se recalculan.
 *   C. Los contadores no se quedan colgados: ni tras un límite de NCBI (429) ni al ocultar los de los botones.
 *
 * QUÉ NO PRUEBA: PubMed. Los filtros son ficticios y las respuestas, inventadas con la forma de las reales
 * (vistas el 31/12/2026).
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

let pasan = 0, fallos = 0;
const comprobar = (id, ok, texto) => { ok ? pasan++ : fallos++; console.log(`  ${ok ? 'pass' : 'FAIL'}  ${id}  ${texto}`); };

const EXCLUSIONES = ['humans', 'adults', 'ocde'];
const NO_CARGA = 'qualitative';
const recuento = (q) => [...q].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 90007, 7) + 10000; // Distinto para cada consulta
const cifra = (q) => String(recuento(q)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const enviadas = [];
let limitada = null; // Término al que NCBI responde 429 la primera vez
let retener = null; // { si: texto que retiene la respuesta, soltar }

const browser = await chromium.launch();
const page = await browser.newPage();
page.setDefaultTimeout(8000);
const errores = [];
page.on('pageerror', (e) => errores.push(e.message));
await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
await page.route('**/pubmed-filters/filters/**', (r) => {
  const id = r.request().url().split('/').pop().replace('.txt', '');
  if (id === NO_CARGA) return r.fulfill({ status: 404, body: '' });
  return r.fulfill({ contentType: 'text/plain', body: `${EXCLUSIONES.includes(id) ? 'NOT ' : ''}(${id}[tw])` });
});
await page.route('**/eutils.ncbi.nlm.nih.gov/**', async (r) => {
  const term = new URLSearchParams(r.request().postData() ?? new URL(r.request().url()).search).get('term');
  enviadas.push(term);
  if (term === limitada) { limitada = null; return r.fulfill({ status: 429, body: '' }); }
  if (retener && term.includes(retener.si)) await new Promise((ok) => { retener.soltar = ok; });
  const res = { count: String(recuento(term)), querytranslation: term };
  if (term.includes('zzpalabra')) Object.assign(res, { querytranslation: 'gout', errorlist: { phrasesnotfound: ['zzpalabra'], fieldsnotfound: [] } });
  if (term.includes('zzfrase')) Object.assign(res, { querytranslation: 'gout AND (zzfrase[All Fields] AND rara[All Fields])', warninglist: { phrasesignored: ['the'], quotedphrasesnotfound: ['"zzfrase rara"'], outputmessages: ['No items found.'] } });
  await r.fulfill({ contentType: 'application/json', body: JSON.stringify({ esearchresult: res }) }).catch(() => {}); // La pudo abortar la página
});
await page.goto(`http://127.0.0.1:${servidor.address().port}/buscar-pubmed.html`);
await page.waitForFunction(() => Object.keys(window.filterMap ?? {}).length >= 120);
await page.waitForFunction(() => !document.getElementById('toggleCountersBtn').disabled);

const pulsar = (s) => page.evaluate((x) => document.querySelector(x).click(), s);
const filtro = (id) => pulsar(`.filter-button[data-type="${id}"], .filter-button[data-base="${id}"]`);
const escribir = (t) => page.fill('#searchTerm', t);
const leer = () => page.evaluate(() => {
  const f = document.getElementById('fraseBusqueda');
  const t = (e) => e.textContent.replace(/\s+/g, ' ').trim();
  return { frase: f.hidden ? '' : t(f), grupos: [...document.querySelectorAll('.frase-grupo')].map(t), avisos: [...document.querySelectorAll('.frase-aviso')].map(t),
    consulta: document.getElementById('finalQuery').textContent, op: document.querySelector('.category-operator[data-category="scope"]').value };
});
const conCifras = () => page.waitForFunction(() => { const g = [...document.querySelectorAll('.frase-grupo b')]; return g.length && g.every((b) => b.textContent !== '…'); });

let r = await leer();
comprobar('F1', r.frase === '', 'con la caja vacía no hay frase');
await escribir('# nota mía\nheart failure');
r = await leer();
comprobar('F2', r.frase === '', 'con los términos solos tampoco: repetiría la caja');

await filtro('primary');
r = await leer();
comprobar('F3', r.frase === 'Vas a buscar: «heart failure» Y (Atención Primaria (S))', r.frase);
await page.waitForTimeout(500);
comprobar('G0', (await leer()).grupos.length === 0, 'con un solo filtro no se ofrece elegir');

await filtro('geriatrics');
await conCifras();
r = await leer();
const conO = '(heart failure) AND ((primary_sensible[tw]) OR (geriatrics_sensible[tw]))';
comprobar('G1', r.consulta === conO, `el O de partida no cambia: ${r.consulta}`);
comprobar('F4', r.frase === 'Vas a buscar: «heart failure» Y (Atención Primaria (S) O Geriatría (S))', r.frase);
const [qO, qY] = [r.consulta, r.consulta.replace(') OR (', ') AND (')];
comprobar('G2', r.grupos.length === 1 && r.grupos[0] === `Atención Primaria (S) y Geriatría (S): basta con uno (O), ${cifra(qO)} artículos. Si exiges los dos, ${cifra(qY)}. Exigir los dos (Y)`, r.grupos.join('|'));
comprobar('G3', enviadas.includes(qY) && new Set(enviadas).size === enviadas.length, `la consulta con Y se pide, y ninguna se repite (${enviadas.length})`);

await pulsar('.frase-grupo button');
await conCifras();
r = await leer();
comprobar('G4', r.op === 'AND' && r.consulta === qY && /\) Y Geriatría/.test(r.frase), `el botón cambia el desplegable, la consulta y la frase: ${r.frase}`);
comprobar('G5', r.grupos[0] === `Atención Primaria (S) y Geriatría (S): exiges los dos (Y), ${cifra(qY)} artículos. Si basta con uno, ${cifra(qO)}. Que baste con uno (O)`, r.grupos[0]);
await pulsar('.frase-grupo button');
await conCifras();
comprobar('G6', (await leer()).consulta === qO, 'y se deshace igual');

await filtro('humans');
await page.selectOption('#dateRange', '1825');
await pulsar('#btn_trending');
await filtro('jnl_cardiology'); await filtro('jnl_neurology');
await filtro('pediatrics');
await conCifras();
r = await leer();
comprobar('F5', r.frase === 'Vas a buscar: «heart failure» Y (Atención Primaria (S) O Geriatría (S) O Pediatría) EXCEPTO artículos identificados con animales y no con humanos Y revistas (Cardiology O Neurology) Y Trending · PubMed Y últimos 5 años', r.frase);
comprobar('F9', await page.evaluate((ids) => ids.every((f) => {
  const { categorias, operadores } = window.estadoBusqueda();
  const l = window.__analisisPubMed.composicion({ termino: 'x', activos: new Set([f]), categorias, operadores })[1];
  return l.op === 'EXCEPTO' && !l.texto.includes(window.etiquetaFiltro(f));
}), EXCLUSIONES), 'los tres filtros que excluyen dicen lo que quitan, no su nombre');
comprobar('G7', r.grupos.length === 1 && /los 3/.test(r.grupos[0]), `las revistas y las exclusiones no ofrecen elegir: ${r.grupos.join('|')}`);
comprobar('F6', !/\p{Extended_Pictographic}/u.test(r.frase + r.grupos.join()), 'sin emojis');

await pulsar('#resetButton');
r = await leer();
comprobar('F7', r.frase === '' && !r.grupos.length, 'Limpiar la retira');
await filtro('pediatrics'); await filtro(NO_CARGA);
r = await leer();
comprobar('F8', r.frase === 'Vas a buscar: todo PubMed Y (Pediatría)', `un filtro que no se cargó no se nombra: ${r.frase}`);

await pulsar('#resetButton');
await escribir('gout zzpalabra');
await page.waitForSelector('.frase-aviso');
r = await leer();
comprobar('W1', r.avisos.join() === '⚠ PubMed no encuentra «zzpalabra» y ha buscado sin esa parte.', r.avisos.join('|'));
await escribir('gout the "zzfrase rara"');
comprobar('V1', (await leer()).avisos.length === 0, 'al cambiar lo escrito, el aviso anterior desaparece en el acto');
comprobar('V2', await page.textContent('#persistentSearchCountText') === 'Calculando resultados...', 'y el recuento deja de dar la cifra anterior');
await page.waitForSelector('.frase-aviso');
r = await leer();
comprobar('W2', r.avisos.join() === '⚠ PubMed no encuentra la frase exacta "zzfrase rara" y ha buscado sus palabras sueltas.', r.avisos.join('|'));
await pulsar('#resetButton');
await filtro('humans');
r = await leer();
comprobar('F10', r.frase === 'Vas a buscar: todo PubMed EXCEPTO artículos identificados con animales y no con humanos' && r.consulta === 'all[sb] NOT (humans[tw])',
  `una exclusión sin términos resta de todo PubMed, y así se envía: ${r.consulta}`);
await pulsar('#resetButton');
await page.selectOption('#dateRange', '7');
r = await leer();
comprobar('F11', r.frase === '' && r.consulta === '', 'con solo una fecha no hay consulta, y no se anuncia ninguna');
await pulsar('#resetButton');
await escribir('gout[ti] OR trending[sb]');
await pulsar('#btn_trending');
r = await leer();
comprobar('F12', r.frase === '' && r.consulta === 'gout[ti] OR trending[sb]', 'Trending ya escrito: no se anuncia como añadido');

await pulsar('#resetButton');
retener = { si: 'tardona' };
await escribir('tardona');
await page.waitForFunction(() => document.getElementById('persistentSearchCountText').textContent === 'Calculando resultados...');
for (let i = 0; i < 40 && !retener.soltar; i++) await page.waitForTimeout(100);
await escribir('heart attack');
const soltada = !!retener.soltar;
retener.soltar?.(); retener = null;
await page.waitForTimeout(500); // Menos que la espera al escribir: la nueva aún no se ha pedido
const tardio = await page.textContent('#persistentSearchCountText');
comprobar('V3', soltada && !/\d/.test(tardio), `la respuesta tardía de lo anterior no se pinta: «${tardio}»`);
await page.waitForFunction((c) => document.getElementById('persistentSearchCountText').textContent.startsWith(c), cifra('heart attack')).then(() => true, () => false)
  .then((ok) => comprobar('V4', ok, 'y después sale la de lo nuevo'));

await pulsar('#resetButton');
await escribir('gout\n# trending[sb]');
await pulsar('#btn_trending');
r = await leer();
comprobar('F13', / Y Trending · PubMed$/.test(r.frase) && r.consulta === '(gout) AND trending[sb]', `en una nota con # no cuenta: ${r.frase}`);
await pulsar('#resetButton');
await escribir('# una nota\n\n\n# otra');
await filtro('humans');
comprobar('F14', (await leer()).consulta === 'all[sb] NOT (humans[tw])', `con solo notas, como sin términos: ${(await leer()).consulta}`);
comprobar('F15', await page.evaluate(() => {
  const { categorias, operadores } = window.estadoBusqueda();
  const paso = window.__analisisPubMed.planificarPasos({ termino: 'x', activos: new Set(['humans', 'pediatrics']), categorias, operadores })[1].detalle;
  return /^\S+ Pediatría EXCEPTO artículos identificados con animales/.test(paso);
}), 'el recorrido del panel tampoco da una exclusión como alternativa');

const recuentoEs = (q) => page.waitForFunction((c) => document.getElementById('persistentSearchCountText').textContent.startsWith(c), cifra(q), { timeout: 6000 }).then(() => true, () => false);
await pulsar('#resetButton');
limitada = 'limitada'; retener = { si: 'limitada' };
await escribir('limitada');
for (let i = 0; i < 60 && limitada; i++) await page.waitForTimeout(50); // Ya ha recibido el 429 y espera para reintentar
await escribir('gota nueva');
comprobar('C1', limitada === null && await recuentoEs('gota nueva'), 'un reintento cancelado no retiene la cola');
retener = null;
await pulsar('#toggleCountersBtn');
await filtro('jnl_cardiology');
await escribir('dolor nuevo');
await page.waitForTimeout(1350); // Recién lanzado el ciclo
await pulsar('#toggleCountersBtn');
comprobar('C2', await recuentoEs('(dolor nuevo) AND ((jnl_cardiology[tw]))')
  && await page.waitForFunction(() => /en total$/.test(document.getElementById('journalsCounterText').textContent), null, { timeout: 6000 }).then(() => true, () => false), 'ocultar los contadores de los botones no deja colgados los otros dos');

await pulsar('#resetButton');
await escribir('<img src=x onerror=alert(1)>');
await filtro('pediatrics');
comprobar('W3', await page.locator('#fraseBusqueda img').count() === 0, 'lo escrito se muestra como texto');
comprobar('E', errores.filter((e) => /frase/.test(e)).length === 0, `sin errores de JavaScript propios (${errores.length} en la página)`);

// Otra carga, con un filtro que tarda y otro que tarda más
{
  const p = await browser.newPage();
  const sueltas = {};
  await p.route(/^https?:\/\/(?!127\.0\.0\.1)/, (x) => x.abort());
  await p.route('**/pubmed-filters/filters/**', async (x) => {
    const id = x.request().url().split('/').pop().replace('.txt', '');
    if (id === 'pediatrics' || id === 'spanish') await new Promise((ok) => { sueltas[id] = ok; });
    await x.fulfill({ contentType: 'text/plain', body: `(${id}[tw])` });
  });
  const pedidas = [];
  await p.route('**/eutils.ncbi.nlm.nih.gov/**', (x) => {
    const term = new URLSearchParams(x.request().postData() ?? new URL(x.request().url()).search).get('term');
    pedidas.push(term);
    x.fulfill({ contentType: 'application/json', body: JSON.stringify({ esearchresult: { count: String(recuento(term)), querytranslation: term } }) });
  });
  await p.goto(`http://127.0.0.1:${servidor.address().port}/buscar-pubmed.html`);
  await p.waitForFunction(() => Object.keys(window.filterMap ?? {}).length >= 118);
  await p.evaluate(() => {
    document.getElementById('searchTerm').value = 'gout';
    for (const s of ['[data-base="primary"]', '[data-base="geriatrics"]', '[data-type="pediatrics"]']) document.querySelector('.filter-button' + s).click();
  });
  const antes = await p.evaluate(() => [document.getElementById('fraseBusqueda').textContent, document.getElementById('finalQuery').textContent]);
  comprobar('L1', !/Pediatr/.test(antes[0]) && !/pediatrics/.test(antes[1]), `mientras no llega, ni la frase ni la consulta lo llevan: ${antes[0]}`);
  sueltas.pediatrics(); // Llega durante la espera de la frase, y «spanish» sigue pendiente
  await p.waitForFunction(() => !!window.filterMap.pediatrics);
  await p.waitForFunction(() => { const g = [...document.querySelectorAll('.frase-grupo b')]; return g.length && g.every((b) => b.textContent !== '…'); }).catch(() => {});
  const g1 = await p.textContent('.frase-grupo').catch(() => '');
  const [tresO, tresY] = ['OR', 'AND'].map((o) => `(gout) AND ((primary_sensible[tw]) ${o} (geriatrics_sensible[tw]) ${o} (pediatrics[tw]))`);
  await p.waitForFunction((c) => document.getElementById('persistentSearchCountText').textContent.startsWith(c), cifra(tresO)).catch(() => {});
  const ahora = await p.evaluate(() => ({ frase: document.getElementById('fraseBusqueda').textContent, consulta: document.getElementById('finalQuery').textContent, envia: window.constructQuery('gout'), cifra: document.getElementById('persistentSearchCountText').textContent }));
  comprobar('L2', ahora.consulta === tresO && ahora.envia === tresO && /Pediatr/.test(ahora.frase) && ahora.cifra.startsWith(cifra(tresO)) && g1.includes(cifra(tresO)) && g1.includes(cifra(tresY)),
    `al llegar, frase, consulta, recuento y cifras pasan a los tres sin esperar a los demás: ${g1}`);
  sueltas.spanish();
}

await browser.close();
servidor.close();
console.log(`\n${pasan} pass / ${fallos} fail`);
process.exit(fallos ? 1 : 0);
