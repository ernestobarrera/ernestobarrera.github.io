#!/usr/bin/env node
/**
 * El banco de preguntas de buscar-pubmed.html, con la página real en Chromium.
 *
 *   node tests/buscar-pubmed/banco.mjs [raíz del sitio]
 *
 * Requisitos: los de constructquery.mjs.
 *
 *   D. Los datos: filtros y fechas que la página tiene, identificadores sin repetir y términos bien escritos.
 *   K. El catálogo: buscador, capítulos, temas y las mismas preguntas por edad.
 *   I. Lo que se cuenta, lo que abre la cifra y lo que se carga es la misma consulta, en todas las preguntas.
 *   A. Fecha y Revistas cambian todas; las que tratan de unas revistas conservan las suyas.
 *   T. El tema: en español si está en la lista, en el título, con su sintaxis si la lleva, y vacío.
 *   V. Cargar una pregunta deja volver a lo que había.
 *   C. Las preguntas para comparar encienden las cifras de los filtros, y no se apagan las que puso el usuario.
 *   G. Las guardadas: solo si hay, contadas como se cargarán, igual que con «Recuperar» y sin tocar lo guardado.
 *   F. Lo que falla se dice: un filtro sin cargar, una palabra que PubMed no encuentra.
 *   M. Móvil, teclado y HTML escrito en el tema.
 *
 * QUÉ NO PRUEBA: PubMed. Los filtros y los recuentos son ficticios; los de verdad, en banco-real.mjs.
 */
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { execFileSync } from 'node:child_process';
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
const browser = await chromium.launch();

async function abrir({ movil = false, sinFiltro = null } = {}) {
  const contexto = await browser.newContext({ viewport: movil ? { width: 390, height: 844 } : { width: 1366, height: 768 }, isMobile: movil, hasTouch: movil });
  const page = await contexto.newPage();
  page.setDefaultTimeout(5000);
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  await page.route('**/pubmed-filters/filters/**', (r) => {
    const id = r.request().url().split('/').pop().replace('.txt', '');
    return id === sinFiltro ? r.fulfill({ status: 404, body: '' }) : r.fulfill({ contentType: 'text/plain', body: `(${id}[tw])` });
  });
  await page.goto(`http://127.0.0.1:${servidor.address().port}/buscar-pubmed.html`);
  await page.evaluate(async () => {
    window.contadas = [];
    window.PubMedConsultas.contar = async (q, signal) => {
      if (signal.aborted) throw new Error('cancelada');
      window.contadas.push(q);
      const mal = q.includes('xyzzy[ti]'); // Lo que respondió PubMed el 31/12/2026 a una palabra inexistente
      return { count: mal ? 0 : 1234, errores: mal ? ['phrasesnotfound: xyzzy'] : [], avisos: [], traduccion: '' };
    };
    await window.filtrosCargados;
  });
  return page;
}
const filas = (page) => page.$$eval('#bancoLista li', (l) => l.map((li) => {
  const a = li.querySelector('a');
  const u = a && new URL(a.href);
  return { id: li.querySelector('button').dataset.pregunta, lleva: li.querySelector('.banco-lleva').textContent, cifra: li.querySelector('.banco-cifra').textContent, q: u?.searchParams.get('term') ?? null, sort: u?.searchParams.get('sort') ?? null };
}));
const conCifras = async (page) => { await page.waitForFunction(() => { const l = [...document.querySelectorAll('#bancoLista .banco-cifra')]; return l.length && !document.querySelector('#bancoLista .banco-pendiente'); }); return filas(page); };
const ponerTema = async (page, t) => { await page.fill('#bancoTema', t); await page.waitForTimeout(850); return conCifras(page); };

const consultasIguales = (modo, cuantas) => probar(`I1 ${modo}`, async () => {
  const page = await abrir();
  const distintas = [];
  let total = 0;
  const grupos = await page.evaluate((m) => window.BancoPubMed[m].map((g) => [g.id, g.preguntas.map((p) => p.id)]), modo);
  for (const [grupo, ids] of grupos) for (const id of ids) {
    await page.evaluate(() => document.getElementById('resetButton').click());
    await page.evaluate(() => document.getElementById('btn_banco').click());
    await page.click(`[data-modo="${modo}"]`);
    if (modo === 'momentos') await page.evaluate(() => { document.getElementById('bancoTema').value = 'heart failure'; });
    await page.click(`[data-grupo="${grupo}"]`);
    const fila = (await conCifras(page)).find((f) => f.id === id);
    await page.click(`[data-pregunta="${id}"]`);
    const r = await page.evaluate(() => ({ q: document.getElementById('finalQuery').textContent, orden: document.getElementById('sortMode').value, abierto: document.getElementById('banco').open, encendidos: document.querySelectorAll('.filter-button.active').length === window.estadoBusqueda().activos.size, contada: window.contadas }));
    total++;
    if (!r.q || r.q !== fila.q || !r.contada.includes(r.q) || (fila.sort === 'date') !== (r.orden === 'date') || r.abierto || !r.encendidos) distintas.push(id);
  }
  comprobar(`I1 ${modo}`, total === cuantas && distintas.length === 0, `${total} preguntas: contada, enlazada y cargada, la misma consulta${distintas.length ? `; distintas: ${distintas}` : ''}`);
  await page.context().close();
});

// Tres carriles, cada uno con sus páginas: más a la vez y fallan por tiempo
async function principal() {
  const page = await abrir();
  await probar('D1', async () => {
    const mal = await page.evaluate(() => {
      const B = window.BancoPubMed, todas = [...B.momentos, ...B.areas].flatMap((g) => g.preguntas), ids = todas.map((p) => p.id);
      const conBoton = new Set([...document.querySelectorAll('.filter-button')].flatMap((b) => b.dataset.type ? [b.dataset.type] : [b.dataset.base + '_sensible', b.dataset.base + '_especifico']));
      const fechas = [...document.getElementById('dateRange').options].map((o) => o.value);
      return [
        ...ids.filter((id, i) => ids.indexOf(id) !== i).map((id) => `${id} repetido`),
        ...todas.flatMap((p) => p.filtros.filter((f) => !conBoton.has(f)).map((f) => `${p.id}: filtro ${f}`)),
        ...todas.filter((p) => !fechas.includes(p.fecha ?? '')).map((p) => `${p.id}: fecha ${p.fecha}`),
        ...B.ejemplos.filter((id) => !B.areas.some((g) => g.preguntas.some((p) => p.id === id))).map((id) => `ejemplo ${id}`),
        ...B.areas.flatMap((g) => g.preguntas).filter((p) => p.termino === undefined).map((p) => `${p.id}: sin término`),
        ...B.cruces.flatMap((c) => c.de.filter((id) => !B.areas.some((g) => g.preguntas.some((p) => p.id === id))).map((id) => `${c.id}: ${id}`)),
        ...B.temas.filter((t) => !B.areas.some((g) => g.id === t.capitulo)).map((t) => `tema ${t.id}: capítulo ${t.capitulo}`),
        ...['id', 'es', 'en'].flatMap((i) => B.temas.map((t) => t[i].toLowerCase()).filter((t, n, l) => l.indexOf(t) !== n).map((t) => `tema ${t} repetido`)),
        ...B.areas.filter((g) => !B.temas.some((t) => t.capitulo === g.id)).map((g) => `${g.id}: sin temas`),
        // Dos filtros regulares de una categoría se unen con O salvo que se diga: aquí sería un descuido
        ...todas.filter((p) => ['methodology', 'clinical', 'scope'].some((c) => p.filtros.filter((f) => window.categories[c].includes(f)).length > 1 && !p.exige?.includes(c))).map((p) => `${p.id}: dos filtros de una categoría sin «exige»`),
      ];
    });
    comprobar('D1', mal.length === 0, `todas las preguntas usan lo que la página tiene${mal.length ? `: ${mal.join('; ')}` : ''}`);
  });

  await probar('D3', async () => {
    // [mjr] no existe: PubMed lo ignora sin decirlo y busca la palabra en cualquier campo.
    const mal = await page.evaluate(() => {
      const B = window.BancoPubMed;
      return [...B.areas.flatMap((g) => g.preguntas).filter((p) => p.termino).map((p) => [p.id, p.termino]), ...B.temas.map((t) => [t.id, t.termino])].filter(([, q]) => {
        let nivel = 0, minimo = 0;
        for (const c of q) { if (c === '(') nivel++; if (c === ')') nivel--; minimo = Math.min(minimo, nivel); }
        return nivel || minimo || (q.match(/"/g) ?? []).length % 2 || [...q.matchAll(/\[([^\]]*)\]/g)].some((m) => !['ti', 'tiab', 'pt', 'mh', 'majr', 'mh:noexp', 'majr:noexp'].includes(m[1])) || !/"\[(majr|mh)/.test(q) || !/\[ti(ab)?\]/.test(q);
      }).map(([id]) => id);
    });
    comprobar('D3', mal.length === 0, `todo término lleva palabras y descriptor, con etiquetas que PubMed conoce${mal.length ? `: ${mal}` : ''}`);
  });

  await probar('D4', async () => {
    // Los id publicados no se quitan ni se reutilizan: un enlace futuro a una ficha dependerá de ellos.
    const ids = (texto) => { const w = {}; Function('window', texto)(w); const b = w.BancoPubMed; return [...b.areas.flatMap((g) => g.preguntas).map((p) => 'pregunta ' + p.id), ...b.temas.filter((t) => t.id).map((t) => 'tema ' + t.id)]; };
    const antes = ids(execFileSync('git', ['show', 'origin/main:assets/js/banco-datos-buscar-pubmed.js'], { cwd: ROOT, encoding: 'utf8' }));
    const ahora = new Set(ids(readFileSync(join(ROOT, 'assets/js/banco-datos-buscar-pubmed.js'), 'utf8')));
    const faltan = antes.filter((id) => !ahora.has(id));
    comprobar('D4', antes.length > 40 && !faltan.length, `siguen los ${antes.length} identificadores publicados${faltan.length ? `; faltan ${faltan}` : ''}`);
  });

  await probar('D2', async () => {
    // El concepto, en el filtro o en el texto, nunca en los dos: escrito además, el filtro deja de hacer nada.
    const CONCEPTO = {
      drugs_ae: /safety|adverse|harm|risk/, deprescription: /deprescri|discontinu|withdraw|taper|intensif/, mortality: /mortality|death/,
      qualitative: /qualitative|experience|perspective/, perspective: /experience|perspective|view/, clinical_examination: /signs|symptoms|examination/,
      pediatrics: /child|infan|adolescen/, geriatrics: /older|elderly|aged/, gpc: /guideline/, metaanalysis: /review|meta-?analys/,
      diagnosis: /diagnos/, primary: /primary care|general pract/, clinical_rules: /predict|rule/, palliative: /palliative/,
    };
    const mal = await page.evaluate(() => window.BancoPubMed.areas.flatMap((g) => g.preguntas).map((p) => [p.id, p.termino, p.filtros])).then((l) =>
      l.filter(([, t, f]) => f.some((x) => CONCEPTO[x.replace(/_(sensible|especifico|ap)$/, '')]?.test(t.toLowerCase()))).map(([id]) => id));
    comprobar('D2', mal.length === 0, `ningún término repite lo que ya hace su filtro${mal.length ? `: ${mal}` : ''}`);
  });

  await probar('A1', async () => {
    await page.evaluate(() => { document.getElementById('resetButton').click(); document.getElementById('btn_banco').click(); });
    await page.click('[data-modo="areas"]');
    await page.click('[data-grupo="circulatorio"]');
    await page.selectOption('#bancoFecha', '365');
    await page.selectOption('#bancoRevistas', 'jnl_primary_health_care');
    let l = await conCifras(page);
    comprobar('A1', l.length === 4 && l.every((f) => f.q.endsWith('AND ("last 365 days"[dp])') && /último año( · compara filtros)?$/.test(f.lleva)), 'la fecha elegida se aplica a todas');
    comprobar('A2', l.slice(0, 3).every((f) => f.q.includes('(jnl_primary_health_care[tw])')) && !l[3].q.includes('primary_health') && l[3].q.includes('jnl_cardiology'), 'las revistas también, salvo en la pregunta que ya trata de unas');
    await page.selectOption('#bancoFecha', '');
    l = await conCifras(page);
    comprobar('A3', l.every((f) => !f.q.includes('[dp]') && !/último/.test(f.lleva)), '«Sin límite» quita la fecha de todas');
    await page.selectOption('#bancoFecha', 'propia');
    await page.selectOption('#bancoRevistas', '');
  });

  await probar('T1', async () => {
    await page.click('[data-modo="momentos"]');
    await page.click('[data-grupo="aldia"]');
    let l = await ponerTema(page, 'Gota');
    comprobar('T1', l[0].q.startsWith('((gout[ti] OR "Gout"[majr]) AND') && (await page.innerText('#bancoAviso')).includes('gout[ti] OR "Gout"[majr]'), 'un tema en español de la lista se busca en inglés y por su descriptor, y se ve cómo');
    l = await ponerTema(page, 'duration of therapy');
    comprobar('T2', l[0].q.includes('(duration[ti] AND therapy[ti])'), 'cada palabra, en el título');
    await page.uncheck('#bancoEnTitulo');
    l = await conCifras(page);
    comprobar('T3', l[0].q.includes('(duration of therapy)'), 'sin la casilla, tal como está escrito');
    await page.check('#bancoEnTitulo');
    l = await ponerTema(page, '"back pain"[tiab] AND yoga');
    comprobar('T4', l[0].q.includes('("back pain"[tiab] AND yoga)') && await page.isVisible('#bancoSintaxis') && !(await page.isVisible('#bancoEnTitulo')), 'con operadores o campos se respeta y se dice');
    await ponerTema(page, 'dolor lumbar tratamiento');
    comprobar('T5', /Parece español/.test(await page.innerText('#bancoAviso')), 'avisa si parece español y no está en la lista');
    l = await ponerTema(page, 'tensión alta');
    comprobar('T7', l[0].q.includes('"Hypertension"[majr:noexp]'), 'un sinónimo escrito como tema vale por su nombre');
    await page.fill('#bancoTema', 'asthma');
    comprobar('T8', await page.evaluate(() => document.getElementById('bancoLista').inert) && (await ponerTema(page, 'asthma'))[0].q.includes('asthma[ti]') && !(await page.evaluate(() => document.getElementById('bancoLista').inert)), 'al cambiar el tema, las filas del anterior no se pueden abrir');
    comprobar('T9', (await ponerTema(page, 'vertigo*'))[0].q.startsWith('((vertigo*) AND'), 'un tema con sintaxis no se cambia por el de la lista');
    const antes = await page.evaluate(() => window.contadas.length);
    await page.fill('#bancoTema', '');
    await page.waitForTimeout(850);
    await page.click('[data-pregunta="guias"]');
    const r = await page.evaluate(() => ({ n: window.contadas.length, foco: document.activeElement.id, abierto: document.getElementById('banco').open, aviso: document.getElementById('bancoAviso').textContent }));
    comprobar('T6', r.n === antes && r.foco === 'bancoTema' && r.abierto && /Escribe antes/.test(r.aviso), 'sin tema no cuenta nada y lo pide');
    await ponerTema(page, 'xyzzy syndrome');
    comprobar('F1', /no encuentra «xyzzy»\./.test(await page.innerText('#bancoAviso')), `dice la palabra que PubMed no encuentra (${await page.innerText('#bancoAviso')})`);
    await ponerTema(page, '<img src=x onerror=alert(1)>ción');
    comprobar('M1', await page.locator('#banco img, #avisoBanco img').count() === 0, 'lo escrito no se interpreta como HTML');
    await page.click('#bancoCerrar');
    await page.click('#btn_banco');
    await page.keyboard.press('Escape');
    comprobar('M2', await page.evaluate(() => !document.getElementById('banco').open && document.activeElement.id) === 'btn_banco', 'Escape cierra y devuelve el foco al botón');
  });

  await probar('V1', async () => {
    await page.evaluate(() => document.getElementById('resetButton').click());
    const nota = '# mi nota\nheart failure';
    await page.fill('#searchTerm', nota);
    await page.click('[data-type="mbe"]');
    await page.selectOption('#dateRange', '30');
    const antes = await page.evaluate(() => document.getElementById('finalQuery').textContent);
    await page.click('#btn_banco');
    comprobar('V1', await page.inputValue('#bancoTema') === 'heart failure' && await page.getAttribute('[data-modo="momentos"]', 'aria-pressed') === 'true', 'lo escrito en la caja pasa a ser el tema');
    await conCifras(page);
    await page.click('[data-pregunta="guias"]');
    await page.click('#btn_banco');
    comprobar('V2', await page.inputValue('#bancoTema') === 'heart failure', 'al volver al banco sigue el tema, no lo que puso el banco');
    await page.click('#bancoCerrar');
    await page.click('#avisoBanco button');
    const r = await page.evaluate(() => [document.getElementById('finalQuery').textContent, document.getElementById('searchTerm').value, document.getElementById('avisoBanco').textContent]);
    comprobar('V3', r[0] === antes && r[1] === nota && r[2] === '', 'se puede volver a lo que había, notas incluidas');
    await page.click('#btn_banco');
    await conCifras(page);
    await page.click('[data-pregunta="guias"]');
    await page.fill('#searchTerm', 'asthma');
    comprobar('V4', await page.innerText('#avisoBanco') === '', 'al cambiar la búsqueda, el aviso se retira');
  });
  await probar('K1', async () => {
    await page.evaluate(() => { document.getElementById('banco').close(); document.getElementById('resetButton').click(); document.getElementById('btn_banco').click(); });
    await page.click('[data-modo="areas"]');
    const buscar = async (t) => {
      await page.fill('#bancoBuscar', t);
      await page.waitForTimeout(850);
      return page.evaluate(() => ({
        ids: [...document.querySelectorAll('#bancoLista [data-pregunta]')].map((b) => b.dataset.pregunta),
        temas: [...document.querySelectorAll('#bancoTemasLista [data-tema]')].map((b) => b.dataset.tema),
        titulo: document.getElementById('bancoTemasTitulo').textContent,
        pulsados: document.querySelectorAll('#bancoGrupos [aria-pressed="true"]').length,
      }));
    };
    let r = await buscar('OTITIS');
    comprobar('K1', r.ids.join() === 'otitis-guias' && ['otitis media aguda', 'otitis externa'].every((t) => r.temas.includes(t)) && r.pulsados === 0, `busca en todos los capítulos, preguntas y temas (${r.ids}; ${r.temas})`);
    const casos = [['vacunas', 'zoster-vacuna'], ['anticonceptivo migraña', 'migrana-anticonceptivos'], ['osteoporosis', 'bifosfonatos-descanso'], ['Primary Prevention', 'estatinas-mayores'], ['mayores benzodiacepina', 'benzodiacepinas-retirar'], ['IBP', 'omeprazol-retirar']];
    const malos = [];
    for (const [t, id] of casos) if (!(await buscar(t)).ids.includes(id)) malos.push(t);
    comprobar('K2', !malos.length, `sin tildes, en plural, por alias, descriptor o edad${malos.length ? `; no encuentra: ${malos}` : ''}`);
    const temas = { 'diabetes de tipo 2': 'diabetes tipo 2', 'diabetes tipo 1': 'diabetes tipo 1', 'presión alta': 'hipertensión', 'dolor de oído': 'otitis media aguda,otitis externa', FA: 'fibrilación auricular' };
    const otros = [];
    for (const [t, es] of Object.entries(temas)) { const sale = (await buscar(t)).temas.slice(0, -1).join(); if (sale !== es) otros.push(`${t} → ${sale}`); }
    comprobar('K7', !otros.length, `sinónimos, y la diabetes 1 no es la 2${otros.length ? `: ${otros.join('; ')}` : ''}`);
    r = await buscar('<b>zzz');
    comprobar('K3', !r.ids.length && /Nada con esas palabras/.test(r.titulo) && r.temas.join() === '<b>zzz' && await page.locator('#bancoTemasZona b').count() === 0, 'si no hay nada lo dice y ofrece usarlo como tema, sin interpretar HTML');
    await buscar('gota');
    await page.click('[data-tema="gota"]');
    const l = await conCifras(page);
    comprobar('K4', l[0].q.startsWith('((gout[ti] OR "Gout"[majr]) AND') && l.length === 5 && !(await page.isVisible('#bancoTemasZona')) && !(await page.isVisible('#bancoCatalogo')), 'elegir un tema abre las preguntas generales ya con él');
    await page.click('[data-modo="areas"]');
    await page.click('[data-grupo="mayores"]');
    const edad = await conCifras(page);
    comprobar('K5', edad.length === 9 && await page.inputValue('#bancoBuscar') === '' && !(await page.isVisible('#bancoTemasZona')), 'elegir un grupo sale de lo buscado, y por edad salen las mismas preguntas');
    await page.click('[data-grupo="oido"]');
    comprobar('K6', /MeSH: Otitis Media · Acute Disease/.test(await page.innerText('[data-pregunta="otitis-guias"]')), 'cada pregunta enseña sus descriptores');
    await page.click('#bancoCerrar');
  });

  await probar('C1', async () => {
    const cargar = async (area, id) => {
      await page.click('#btn_banco');
      await page.click('[data-modo="areas"]');
      await page.click(`[data-grupo="${area}"]`);
      await page.click(`[data-pregunta="${id}"]`);
      await page.waitForTimeout(150);
      return page.evaluate(() => ({ ojo: window.contadoresDeFiltros.visibles(), cifras: document.querySelectorAll('.filter-button .result-counter').length, botones: document.querySelectorAll('.filter-button').length }));
    };
    let r = await cargar('endocrino', 'isglt2-adversos');
    comprobar('C1', r.ojo && r.cifras === r.botones, `«compara filtros» enciende la cifra de cada filtro (${r.cifras})`);
    const tapadas = await page.$$eval('.filter-button.with-toggle', (l) => l.filter((b) => {
      const c = b.querySelector('.result-counter').getBoundingClientRect(), s = b.querySelector('.versions-toggle').getBoundingClientRect();
      return c.right > s.left && c.left < s.right && c.bottom > s.top && c.top < s.bottom;
    }).length);
    comprobar('C2', tapadas === 0, 'la cifra no tapa las opciones S y E');
    r = await cargar('endocrino', 'hipotiroidismo-subclinico');
    comprobar('C3', !r.ojo && r.cifras === 0, 'la siguiente pregunta sin comparar las apaga');
    await page.evaluate(() => document.getElementById('toggleCountersBtn').click()); // Sin red no hay icono y mide cero
    await cargar('endocrino', 'isglt2-adversos');
    r = await cargar('endocrino', 'hipotiroidismo-subclinico');
    comprobar('C4', r.ojo, 'si las encendió el usuario, siguen encendidas');
  });
  await page.context().close();
}

async function guardadasYFallos() {
  await probar('G', async () => {
    const p = await abrir();
    const mias = '[data-modo="mias"]';
    const consulta = () => p.evaluate(() => document.getElementById('finalQuery').textContent);
    const guardar = (g) => p.evaluate((x) => { document.getElementById('resetButton').click(); localStorage.setItem('saved_searches', JSON.stringify(x)); }, g);
    const ir = async () => { await p.click('#btn_banco'); await p.click(mias); return conCifras(p); };
    const aviso = () => p.innerText('#toastContainer');

    await p.click('#btn_banco');
    comprobar('G1', !(await p.isVisible(mias)), 'sin búsquedas guardadas no hay apartado');
    await p.click('#bancoCerrar');

    // Guardada con los botones de la página
    await p.fill('#searchTerm', '# para la sesión\ngout[ti]');
    await p.click('[data-type="mbe"]');
    await p.click('[data-type="gpc"]');
    await p.selectOption('[data-category="methodology"]', 'AND');
    await p.selectOption('#dateRange', '1825');
    const original = await consulta();
    await p.click('#btn_guardar');
    await p.fill('#nombreNuevaBusqueda', 'Gota <img src=x>');
    await p.click('#guardarBusquedaConfirm');
    comprobar('G2', /Mis búsquedas/.test(await aviso()), 'al guardar se dice dónde queda');
    const suya = await p.evaluate(() => window.obtenerBúsquedasGuardadas());

    const huella = 'huella-de-otra-consulta';
    const todas = {
      vieja: { termino: 'asthma', filtros: ['gpc', 'metaanalysis'], fecha: '', orden: 'date' },
      ajustada: { termino: 'copd', filtros: ['no_existe', 'treatment_sensible', 'treatment_especifico'], fecha: '77', orden: 'date' },
      cambiada: { termino: 'croup', filtros: ['gpc'], fecha: '365', orden: 'date', huella },
      trending: { termino: 'sepsis', filtros: ['jnl_cardiology'], fecha: '', orden: 'best', trending: true },
      vacia: { termino: '# solo notas', filtros: [], fecha: '365' },
      rota: null, otra: 7,
      ...suya,
    };
    await guardar(todas);
    let l = await ir();
    const nombres = await p.$$eval('#bancoLista .banco-texto', (x) => x.map((e) => e.textContent));
    comprobar('G3', nombres.join() === 'Gota <img src=x>,vacia,trending,cambiada,ajustada,vieja' && await p.locator('#banco img').count() === 0, `la última primero, sin las ilegibles y con el nombre como texto (${nombres})`);
    comprobar('G4', l[0].q === original && l[0].lleva.startsWith('gout[ti] · ') && !l[0].lleva.includes('sesión'), `se cuenta la consulta que se guardó y se ve su tema: ${l[0].lleva}`);
    comprobar('G5', l[1].cifra === 'Vacía' && l[1].q === null, 'una sin nada que buscar lo dice');
    comprobar('G6', !(await p.isVisible('#bancoGrupos')) && !(await p.isVisible('#bancoConTema')) && await p.isVisible('#bancoMias') && !(await p.isVisible('#bancoNotaPreguntas')), 'sin grupos, tema ni la nota de las preguntas');

    const distintas = [];
    for (const [i, nombre] of nombres.entries()) {
      if (nombre === 'vacia') continue;
      await p.evaluate(() => { document.getElementById('banco').close(); document.getElementById('resetButton').click(); document.getElementById('toastContainer').textContent = ''; });
      const fila = (await ir())[i];
      await p.click(`[data-pregunta="mia-${i}"]`);
      const banco = [await consulta(), await p.inputValue('#searchTerm'), await p.inputValue('#sortMode')], textoBanco = await aviso();
      await p.evaluate((n) => {
        document.getElementById('resetButton').click();
        document.getElementById('toastContainer').textContent = '';
        document.getElementById('btn_recuperar').click();
        document.getElementById('recuperarSelect').value = n;
        document.getElementById('recuperarBusquedaConfirm').click();
      }, nombre);
      const recuperar = [await consulta(), await p.inputValue('#searchTerm'), await p.inputValue('#sortMode')], textoRecuperar = await aviso();
      await p.evaluate(() => document.getElementById('modalRecuperarFondo').classList.remove('show'));
      const conCambios = /recuperada con cambios/.test(textoRecuperar);
      if (fila.q !== banco[0] || String(banco) !== String(recuperar) || (conCambios && textoBanco !== textoRecuperar) || conCambios !== /recuperada con cambios/.test(textoBanco) || conCambios !== ['ajustada', 'cambiada'].includes(nombre)) distintas.push(nombre);
    }
    comprobar('G7', !distintas.length, `contada, cargada y recuperada, la misma, con los mismos avisos${distintas.length ? `; distintas: ${distintas}` : ''}`);

    await guardar(todas);
    await p.evaluate(() => { document.getElementById('banco').close(); document.getElementById('toastContainer').textContent = ''; });
    await p.click('#btn_banco');
    await p.click(mias);
    await p.selectOption('#bancoFecha', '30');
    await p.selectOption('#bancoRevistas', 'jnl_primary_health_care');
    l = await conCifras(p);
    comprobar('G8', l.filter((f) => f.q).every((f) => f.q.includes('"last 30 days"')) && l[3].q.includes('jnl_primary_health_care') && !l[2].q.includes('jnl_primary') && l[2].q.includes('jnl_cardiology'), 'fecha y revistas se aplican, y la que ya tenía revistas conserva las suyas');
    await p.click('[data-pregunta="mia-3"]');
    comprobar('G9', await consulta() === l[3].q && !/ya no es idéntica/.test(await aviso()), 'con otra fecha no dice que la consulta haya cambiado por sus filtros');
    comprobar('G10', await p.evaluate((t) => localStorage.getItem('saved_searches') === JSON.stringify(t), todas), 'lo guardado no se toca');

    await p.evaluate(() => { document.getElementById('resetButton').click(); localStorage.removeItem('saved_searches'); });
    await p.click('#btn_banco');
    comprobar('G11', !(await p.isVisible(mias)) && (await conCifras(p)).length > 0 && await p.getAttribute('[data-modo="areas"]', 'aria-pressed') === 'true', 'borrada la última, vuelve a las preguntas de consulta');
    await p.click('#bancoCerrar');
    await p.evaluate(() => localStorage.setItem('saved_searches', '{mal'));
    await p.click('#btn_banco');
    comprobar('G12', !(await p.isVisible(mias)) && (await conCifras(p)).length > 0, 'si no se pueden leer, el banco funciona igual');
    await p.context().close();
  });

  await probar('F2', async () => {
    const p = await abrir({ movil: true, sinFiltro: 'metaanalysis' });
    await p.waitForFunction(() => document.querySelectorAll('.ejemplos button').length === 3);
    await p.click('#btn_banco');
    await p.selectOption('#bancoCapitulo', 'respiratorio');
    const l = await conCifras(p);
    comprobar('F2', l[2].cifra === 'Filtro sin cargar' && l[2].q === null && l[1].q !== null, 'sin su filtro no hay cifra ni enlace, y las demás siguen');
    const d = await p.evaluate(() => { const c = document.querySelector('.banco-cuerpo'); return [c.scrollWidth - c.clientWidth, document.documentElement.scrollWidth - innerWidth]; });
    comprobar('M3', d.every((x) => x <= 0), `en el móvil no desborda (${d})`);
    await p.evaluate(() => { window.PubMedConsultas.contar = async () => { throw new Error('sin red'); }; });
    await p.selectOption('#bancoCapitulo', 'consulta');
    await p.waitForFunction(() => document.querySelectorAll('#bancoLista a.banco-pendiente').length === 4);
    const antes = await filas(p);
    const luego = await conCifras(p);
    comprobar('F3', antes.every((f) => f.q && f.cifra === 'Abrir en PubMed') && luego.every((f) => f.q && f.cifra === 'Abrir en PubMed'), 'PubMed se puede abrir antes de tener la cifra y aunque no llegue');
    await p.context().close();
  });
}

await Promise.all([
  principal(),
  consultasIguales('areas', 60),
  consultasIguales('momentos', 23).then(guardadasYFallos),
]);

await browser.close();
servidor.close();
console.log(`\n${pasan} pasan, ${fallos} fallan`);
process.exitCode = fallos ? 1 : 0;
