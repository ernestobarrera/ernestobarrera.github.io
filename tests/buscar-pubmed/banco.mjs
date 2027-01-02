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
 *   V. Lo que había antes de cargar una pregunta está en el paso anterior.
 *      También se dice de qué pregunta viene la búsqueda, y si se ha modificado.
 *   C. Las preguntas para comparar encienden las cifras de los filtros, y no se apagan las que puso el usuario.
 *   G. Las guardadas: contadas como se cargarán, sin tocar lo guardado; se borran, se exportan y se importan desde ahí.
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
  return { id: li.querySelector('button').dataset.pregunta, lleva: [...li.querySelector('.banco-lleva').childNodes].filter((n) => n.className !== 'banco-mesh').map((n) => n.textContent).join('').trim(), cifra: li.querySelector('.banco-cifra').textContent, q: u?.searchParams.get('term') ?? null, sort: u?.searchParams.get('sort') ?? null };
}));
const conCifras = async (page) => { await page.waitForFunction(() => { const l = [...document.querySelectorAll('#bancoLista .banco-cifra')]; return l.length && !document.querySelector('#bancoLista .banco-pendiente'); }); return filas(page); };
const ponerTema = async (page, t) => { await page.fill('#bancoTema', t); await page.waitForTimeout(850); return conCifras(page); };

// «mitad» reparte las preguntas en dos tandas, para que no vayan todas en un solo carril
const consultasIguales = (modo, cuantas, mitad = null) => probar(`I1 ${modo}`, async () => {
  const page = await abrir();
  const distintas = [];
  let total = 0;
  const grupos = await page.evaluate((m) => window.BancoPubMed[m].map((g) => [g.id, g.preguntas.map((p) => p.id)]), modo);
  let n = 0;
  for (const [grupo, ids] of grupos) for (const id of ids) {
    if (mitad !== null && n++ % 2 !== mitad) continue;
    await page.evaluate(() => document.getElementById('resetButton').click());
    await page.evaluate(() => document.getElementById('btn_banco').click());
    await page.click(`[data-modo="${modo}"]`);
    if (modo === 'momentos') await page.evaluate(() => { document.getElementById('bancoTema').value = 'heart failure'; });
    await page.click(`[data-grupo="${grupo}"]`);
    const epigrafe = await page.evaluate(([g, i]) => window.BancoPubMed.areas.find((a) => a.id === g)?.epigrafes?.find((e) => e.de.includes(i))?.id, [grupo, id]);
    if (epigrafe) await page.click(`[data-epigrafe="${epigrafe}"]`);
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
      const conBoton = new Set([...document.querySelectorAll('.filter-button')].flatMap((b) => b.dataset.type ? [b.dataset.type] : ['sensible', 'especifico'].map((v) => window.idDeVersion(b, v))));
      const fechas = [...document.getElementById('dateRange').options].map((o) => o.value);
      return [
        ...ids.filter((id, i) => ids.indexOf(id) !== i).map((id) => `${id} repetido`),
        ...todas.flatMap((p) => p.filtros.filter((f) => !conBoton.has(f)).map((f) => `${p.id}: filtro ${f}`)),
        ...todas.filter((p) => !fechas.includes(p.fecha ?? '')).map((p) => `${p.id}: fecha ${p.fecha}`),
        ...B.ejemplos.filter((id) => !B.areas.some((g) => g.preguntas.some((p) => p.id === id))).map((id) => `ejemplo ${id}`),
        ...B.areas.flatMap((g) => g.preguntas).filter((p) => p.termino === undefined).map((p) => `${p.id}: sin término`),
        // Una pregunta de un apartado con epígrafes que no esté en ninguno no se vería nunca
        ...B.areas.filter((g) => g.epigrafes).flatMap((g) => g.preguntas.filter((p) => !g.epigrafes.some((e) => e.de.includes(p.id))).map((p) => `${p.id}: en ningún epígrafe de ${g.id}`)),
        ...[...B.areas, ...B.cruces].flatMap((g) => g.epigrafes ?? (g.de ? [g] : [])).flatMap((c) => c.de.filter((id, i) => c.de.indexOf(id) !== i).map((id) => `${c.id}: ${id} repetida`)),
        ...[...B.areas, ...B.cruces].filter((g) => !g.letra && !g.ayuda).map((g) => `${g.id}: sin frase de ayuda`),
        ...[...B.areas, ...B.cruces].flatMap((g) => g.epigrafes ?? (g.de ? [g] : [])).flatMap((c) => c.de.filter((id) => !B.areas.some((g) => g.preguntas.some((p) => p.id === id))).map((id) => `${c.id}: ${id}`)),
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
      // MeSH no tiene descriptor para esto, o solo como sustancia (nirsevimab)
      const SIN_DESCRIPTOR = ['placebo-abierto', 'tiempo-beneficio', 'nirsevimab', 'cascadas', 'escriba-ia', 'primera-aprobacion', 'primeros-clase'];
      return [...B.areas.flatMap((g) => g.preguntas).filter((p) => p.termino && !SIN_DESCRIPTOR.includes(p.id)).map((p) => [p.id, p.termino]), ...B.temas.map((t) => [t.id, t.termino])].filter(([, q]) => {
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
    const publicado = (ruta) => execFileSync('git', ['show', `origin/main:${ruta}/banco-datos-buscar-pubmed.js`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    let datos;
    try { datos = publicado('assets/buscar-pubmed/fuente'); } catch { datos = publicado('assets/js'); } // Hasta la 4.10 estaban ahí
    const antes = ids(datos);
    const ahora = new Set(ids(readFileSync(join(ROOT, 'assets/buscar-pubmed/fuente/banco-datos-buscar-pubmed.js'), 'utf8')));
    const faltan = antes.filter((id) => !ahora.has(id));
    comprobar('D4', antes.length > 40 && !faltan.length, `siguen los ${antes.length} identificadores publicados${faltan.length ? `; faltan ${faltan}` : ''}`);
  });

  await probar('D2', async () => {
    // El concepto, en el filtro o en el texto, nunca en los dos: escrito además, el filtro deja de hacer nada.
    const CONCEPTO = {
      drugs_ae: /safety|adverse|harm|risk/, deprescription: /deprescri|discontinu|withdraw|taper|intensif/, mortality: /mortality|death/,
      qualitative: /qualitative|experience|perspective/, perspective: /experience|perspective|view/, clinical_examination: /signs|symptoms|examination/,
      pediatrics: /child|infan|adolescen/, geriatrics: /older|elderly|aged/, gpc: /guideline|consensus|recommendation/, metaanalysis: /review|meta-?analys/,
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
    const propia = l.find((f) => f.id === 'fa-cardiologia'), demas = l.filter((f) => f !== propia);
    comprobar('A1', l.length > 4 && l.every((f) => f.q.endsWith('AND ("last 365 days"[dp])') && /último año( · más recientes primero)?( · conserva sus revistas)?( · compara filtros)?$/.test(f.lleva)), 'la fecha elegida se aplica a todas');
    comprobar('A2', demas.every((f) => f.q.includes('(jnl_primary_health_care[tw])')) && !propia.q.includes('primary_health') && propia.q.includes('jnl_cardiology'), 'las revistas también, salvo en la pregunta que ya trata de unas');
    comprobar('A4', /conserva sus revistas/.test(propia.lleva) && !demas.some((f) => /conserva/.test(f.lleva)) && await page.evaluate(() => document.querySelectorAll('.banco-campos select.ajustado').length) === 2, 'esa lo dice, y las dos listas cambiadas se ven marcadas');
    await page.selectOption('#bancoFecha', '');
    l = await conCifras(page);
    comprobar('A3', l.every((f) => !f.q.includes('[dp]') && !/último/.test(f.lleva)), '«Sin límite» quita la fecha de todas');
    await page.selectOption('#bancoFecha', 'propia');
    await page.selectOption('#bancoRevistas', '');
  });

  // El orden: cada una el suyo, o uno para todas. Se dice en la dirección siempre, también el de relevancia.
  await probar('O1', async () => {
    let l = await conCifras(page);
    const nueva = l.find((f) => f.id === 'fa-cardiologia'), consultas = l.map((f) => f.q).join();
    comprobar('O1', nueva.sort === 'date' && /más recientes primero/.test(nueva.lleva) && l.filter((f) => f !== nueva).every((f) => f.sort === 'relevance' && !/recientes/.test(f.lleva)), 'la que pregunta qué hay nuevo va por fecha y lo dice; las demás, por relevancia');
    const antes = await page.evaluate(() => window.contadas.length);
    await page.selectOption('#bancoOrden', 'date');
    l = await conCifras(page);
    comprobar('O2', l.every((f) => f.sort === 'date' && /más recientes primero/.test(f.lleva)) && l.map((f) => f.q).join() === consultas, `«Más recientes» cambia el orden de todas y ninguna consulta (${await page.evaluate(() => window.contadas.length) - antes} recuentos)`);
    await page.selectOption('#bancoOrden', 'best');
    l = await conCifras(page);
    comprobar('O3', l.every((f) => f.sort === 'relevance' && !/recientes/.test(f.lleva)), 'y «Best match», también el de la que iba por fecha');
    await page.selectOption('#bancoOrden', 'date');
    await page.click('[data-pregunta="hta-noche"]');
    await page.waitForFunction(() => !document.getElementById('banco').open);
    comprobar('O4', await page.inputValue('#sortMode') === 'date', 'al cargarla en la página se conserva el orden elegido');
    await page.click('#btn_banco');
    await page.selectOption('#bancoOrden', 'propia');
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
    comprobar('F4', (await filas(page)).length > 0 && (await filas(page)).every((f) => f.q.includes('xyzzy[ti]') && /^Sin cifra/.test(f.cifra)), 'y no la presenta como cero artículos');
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
    await page.waitForFunction(() => history.state?.busqueda?.fecha === '30'); // El paso se anota después del cambio
    const [antes, pasoAntes] = await page.evaluate(() => [document.getElementById('finalQuery').textContent, history.state.paso]);
    await page.click('#btn_banco');
    comprobar('V1', await page.inputValue('#bancoTema') === 'heart failure' && await page.getAttribute('[data-modo="momentos"]', 'aria-pressed') === 'true', 'lo escrito en la caja pasa a ser el tema');
    await conCifras(page);
    await page.click('[data-pregunta="guias"]');
    await page.click('#btn_banco');
    comprobar('V2', await page.inputValue('#bancoTema') === 'heart failure', 'al volver al banco sigue el tema, no lo que puso el banco');
    await page.click('#bancoCerrar');
    comprobar('V5', /^Del banco: ¿Qué dicen las guías\? · heart failure/.test(await page.innerText('#avisoBanco')), `dice de qué pregunta viene la búsqueda: ${await page.innerText('#avisoBanco')}`);
    await page.evaluate(() => document.querySelector('[data-type="mbe"]').click());
    const modificada = await page.innerText('#avisoBanco');
    await page.evaluate(() => document.querySelector('[data-type="mbe"]').click());
    comprobar('V6', /\(modificada\)/.test(modificada) && !/modificada/.test(await page.innerText('#avisoBanco')), 'con otro filtro lo dice, y al deshacerlo deja de decirlo');
    // Hasta el paso de antes, sin contarlos: quitar y poner un filtro en el acto puede no dejar paso. El navegador
    // cambia de paso cuando puede, y la página se repone después: se espera a las dos cosas.
    for (let paso; (paso = await page.evaluate(() => history.state.paso)) > pasoAntes;) {
      await page.evaluate(() => document.getElementById('btn_atras').click());
      await page.waitForFunction((p) => history.state.paso < p, paso);
    }
    await page.waitForFunction((q) => document.getElementById('finalQuery').textContent === q, antes).catch(() => {});
    const r = await page.evaluate(() => [document.getElementById('finalQuery').textContent, document.getElementById('searchTerm').value, document.getElementById('avisoBanco').textContent]);
    const vuelve = r[0] === antes && r[1] === nota && r[2] === '';
    comprobar('V3', vuelve, `con Atrás se vuelve a lo que había, notas incluidas${vuelve ? '' : `; se ve ${JSON.stringify(r)}`}`);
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
    comprobar('K1', r.ids.join() === 'otitis-guias,oma-esperar,otitis-externa' && ['otitis media aguda', 'otitis externa'].every((t) => r.temas.includes(t)) && r.pulsados === 0, `busca en todos los capítulos, preguntas y temas (${r.ids}; ${r.temas})`);
    const casos = [['vacunas', 'zoster-vacuna'], ['anticonceptivo migraña', 'migrana-anticonceptivos'], ['osteoporosis', 'bifosfonatos-descanso'], ['Primary Prevention', 'estatinas-mayores'], ['mayores benzodiacepina', 'benzodiacepinas-retirar'], ['colesterol', 'estatinas-musculo'], ['ozempic', 'glp1-dejar'], ['IBP', 'omeprazol-retirar']];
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
    comprobar('K4', l[0].q.startsWith('((gout[ti] OR "Gout"[majr]) AND') && l.length === 2 && !(await page.isVisible('#bancoTemasZona')) && !(await page.isVisible('#bancoCatalogo')), 'elegir un tema abre las preguntas generales ya con él');
    await page.click('[data-modo="areas"]');
    await page.click('[data-grupo="mayores"]');
    const edad = await conCifras(page);
    comprobar('K5', edad.length === 27 && await page.inputValue('#bancoBuscar') === '' && !(await page.isVisible('#bancoTemasZona')), 'elegir un grupo sale de lo buscado, y por edad salen las mismas preguntas');
    await page.click('[data-grupo="medicamentos"]');
    const primero = await conCifras(page), cuantas = await page.innerText('[data-grupo="medicamentos"] .banco-cuantas');
    const pedidas = await page.evaluate(() => window.contadas.length);
    await page.click('[data-epigrafe="dejar"]');
    const segundo = await conCifras(page);
    const visto = await page.evaluate(() => ({ foco: document.activeElement.dataset.epigrafe, pulsados: [...document.querySelectorAll('#bancoEpigrafes [aria-pressed="true"]')].map((b) => b.dataset.epigrafe).join(), ayuda: document.getElementById('bancoAyudaEpigrafe').textContent, pedidas: window.contadas.length }));
    const esperados = await page.evaluate(() => Object.fromEntries(window.BancoPubMed.areas.find((g) => g.id === 'medicamentos').epigrafes.map((e) => [e.id, e.de.join()])));
    const ids = (l) => l.map((f) => f.id).join();
    comprobar('E1', ids(primero) === esperados.causa && ids(segundo) === esperados.dejar && Number(cuantas) === new Set(Object.values(esperados).join().split(',')).size, `Medicamentos reúne las suyas y las de los capítulos, un epígrafe cada vez (${primero.length} y ${segundo.length} de ${cuantas})`);
    comprobar('E2', visto.foco === 'dejar' && visto.pulsados === 'dejar' && /retirar/.test(visto.ayuda) && visto.pedidas - pedidas === esperados.dejar.split(',').length, 'el epígrafe elegido conserva el foco, dice qué reúne y solo se cuentan sus preguntas');
    comprobar('E5', /^Medicamentos, ¿Qué pasa al dejarlo\?: \d+ preguntas$/.test(await page.textContent('#bancoEstado')), `se anuncia la lista: ${await page.textContent('#bancoEstado')}`);
    comprobar('E6', (await buscar('reglas y cuestionarios')).ids.length === 15 && (await buscar('')).ids.join() === esperados.dejar, 'se busca también por epígrafe, y al borrar lo buscado vuelve el que estaba');
    await page.fill('#bancoBuscar', 'otitis'); // Y antes de que busque, un epígrafe
    await page.click('[data-epigrafe="bien"]');
    await page.waitForTimeout(850);
    comprobar('E7', await page.evaluate(() => document.activeElement.dataset.epigrafe) === 'bien' && await page.inputValue('#bancoBuscar') === '' && ids(await filas(page)) === esperados.bien, 'elegir un epígrafe a medio escribir deja lo que se escribía, y nada lo pisa después');
    // Una cifra de la lista anterior que llega tarde
    await page.evaluate(() => { window.contarAntes = window.PubMedConsultas.contar; window.PubMedConsultas.contar = async (q) => { const lenta = document.querySelector('#bancoEpigrafes [aria-pressed="true"]').dataset.epigrafe === 'seguro'; await new Promise((ok) => setTimeout(ok, lenta ? 400 : 20)); return { count: lenta ? 999 : 5, errores: [], avisos: [], traduccion: '' }; }; });
    await page.click('[data-epigrafe="seguro"]');
    await page.waitForTimeout(50);
    await page.click('[data-epigrafe="causa"]');
    await page.waitForTimeout(600);
    const tarde = await filas(page);
    comprobar('E8', ids(tarde) === esperados.causa && tarde.every((f) => f.cifra === '5 artículos'), 'una cifra que llega tarde no cae en otra lista');
    await page.evaluate(() => { window.PubMedConsultas.contar = window.contarAntes; });
    await page.click('[data-grupo="oido"]');
    comprobar('E3', !(await page.isVisible('#bancoEpigrafes')) && !(await page.isVisible('#bancoAyuda')), 'un capítulo no tiene epígrafes');
    const bloques = await page.evaluate(() => [[...document.querySelectorAll('#bancoGrupos .banco-separador')].map((p) => p.textContent + '>' + p.nextElementSibling.dataset.grupo).join(), [...document.querySelectorAll('#bancoCapitulo optgroup')].map((o) => o.label + o.children.length).join(), [...document.querySelectorAll('#bancoCapitulo optgroup option')].map((o) => o.value).join() === [...window.BancoPubMed.areas, ...window.BancoPubMed.cruces].map((g) => g.id).join()]);
    comprobar('E4', bloques.join('|') === 'La práctica>consulta,Otras vistas>cotidiano|Problemas de salud17,La práctica3,Otras vistas5|true', `los mismos bloques en la columna y en la lista del móvil (${bloques.join(' | ')})`);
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
    // El ratón se aparta: cerrado el banco por código, se queda donde estaba y puede desplegar el menú del sitio, que tapa el botón
    const abrirBanco = async () => { await p.mouse.move(5, 600); await p.click('#btn_banco'); };
    const ir = async () => { await abrirBanco(); await p.click(mias); return conCifras(p); };
    const aviso = () => p.innerText('#toastContainer');

    await p.click('#btn_recuperar');
    comprobar('G1', await p.getAttribute(mias, 'aria-pressed') === 'true' && /Aún no has guardado/.test(await p.innerText('#bancoMias')) && await p.isVisible('#btn_importar') && !(await p.isVisible('#btn_exportar')) && !(await p.isVisible('#bancoFecha')), 'sin guardadas, «Mis búsquedas» dice cómo se guardan y deja importar');
    await p.click('#btn_importar');
    const importando = await p.evaluate(() => [document.getElementById('banco').open, document.getElementById('modalImportarFondo').classList.contains('show'), document.activeElement.id].join());
    await p.setInputFiles('#importarArchivo', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"traída":{"termino":"croup","filtros":["gpc"]}}') });
    await p.click('#importarBusquedaConfirm');
    await p.waitForSelector('#bancoLista [data-pregunta="mia-0"]');
    comprobar('G13', importando === 'false,true,importarArchivo' && await p.innerText('#bancoLista .banco-texto') === 'traída', `importar sale del banco y vuelve a él con lo importado (${importando})`);
    await p.click('#btn_importar');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => document.getElementById('banco').open);
    comprobar('G15', await p.evaluate(() => document.activeElement.id) === 'btn_importar', 'al cancelar, el foco vuelve al botón de donde se salió');
    const par = { a: { termino: 'gout', filtros: [], orden: 'date' }, b: { termino: 'gout', filtros: [], orden: 'date', trending: true } };
    await p.click('#btn_importar');
    await p.setInputFiles('#importarArchivo', { name: 'y.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(par)) });
    await p.click('#importarBusquedaConfirm');
    await p.waitForSelector('#bancoLista [data-pregunta="mia-2"]');
    comprobar('G16', true, 'dos que solo difieren en Trending se importan las dos');
    const importar = async (contenido) => {
      await p.evaluate(() => document.getElementById('toastContainer').replaceChildren());
      await p.click('#btn_importar');
      await p.setInputFiles('#importarArchivo', { name: 'z.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(contenido)) });
      await p.click('#importarBusquedaConfirm');
      await p.waitForSelector('#toastContainer .toast');
      return p.innerText('#toastContainer .toast');
    };
    const guardia = { termino: 'sepsis', filtros: [], orden: 'date' };
    const dicho = await importar({ Guardia: guardia, 'Sesión clínica': guardia, a: par.a });
    await p.waitForFunction(() => document.getElementById('banco').open);
    const guardadas = await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('saved_searches'))).join());
    comprobar('G17', /Guardia,Sesión clínica/.test(guardadas) && /2 búsquedas importadas.*1 ya la tenías/.test(dicho), `la misma búsqueda con dos nombres no se pierde al restaurar, y se dice qué ha entrado («${dicho.split('\n')[0]}»)`);
    const previas = await p.evaluate(() => localStorage.getItem('saved_searches'));
    await p.evaluate((g) => localStorage.setItem('saved_searches', JSON.stringify({ Guardia: g })), { ...guardia, termino: 'asthma' });
    const choque = await importar({ Guardia: guardia, 'Guardia (1)': guardia });
    await p.waitForFunction(() => document.getElementById('banco').open);
    const otraVez = await importar({ Guardia: guardia, 'Guardia (1)': guardia });
    await p.waitForFunction(() => document.getElementById('banco').open);
    comprobar('G20', /^2 búsquedas importadas\.\s*×?$/.test(choque.trim()) && /2 ya las tenías/.test(otraVez) && await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('saved_searches'))).length) === 3, `si los nombres chocan con los que había, entran todas; y otra vez, ninguna («${choque.split('\n')[0]}», «${otraVez.split('\n')[0]}»)`);
    await p.evaluate((g) => localStorage.setItem('saved_searches', g), previas);
    const ajeno = await importar({ name: 'otra cosa', version: 3 });
    comprobar('G18', /no contiene búsquedas/.test(ajeno) && await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('saved_searches'))).join()) === guardadas, 'un fichero de otra cosa no cambia nada y se dice');
    const detras = await p.evaluate(() => document.querySelector('main').inert);
    await p.focus('#modalImportar .modal-cancel');
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => document.getElementById('banco').open);
    comprobar('G19', detras && !(await p.evaluate(() => document.querySelector('main').inert || !!document.querySelector('.modal-backdrop.show'))), `(${detras}) Enter en «Cancelar» cancela; con el cuadro abierto lo de detrás no se alcanza, y al cerrarlo sí`);
    await p.evaluate(() => { const g = JSON.parse(localStorage.getItem('saved_searches')); localStorage.setItem('saved_searches', JSON.stringify({ traída: g.traída })); });
    await p.click('[data-modo="mias"]');
    let pregunta = '';
    p.once('dialog', (d) => { pregunta = d.message(); d.dismiss(); });
    await p.click('.banco-borrar');
    const sigue = await p.locator('#bancoLista li').count();
    p.once('dialog', (d) => d.accept());
    await p.click('.banco-borrar');
    comprobar('G14', /«traída»/.test(pregunta) && sigue === 1 && await p.locator('#bancoLista li').count() === 0 && await p.evaluate(() => localStorage.getItem('saved_searches')) === '{}', 'borrar pregunta antes, y borra solo esa');
    await p.click('#bancoCerrar');

    // Guardada con los botones de la página
    await p.fill('#searchTerm', '# para la sesión\ngout[ti]');
    await p.click('[data-type="mbe"]');
    await p.evaluate(() => document.querySelector('[data-base="gpc"]').click());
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
    comprobar('G6', !(await p.isVisible('#bancoGrupos')) && !(await p.isVisible('#bancoConTema')) && await p.isVisible('#bancoMias'), 'sin grupos ni tema');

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
        window.ajustesDirectos = window.aplicarBusqueda(window.obtenerBúsquedasGuardadas()[n]);
      }, nombre);
      const directa = [await consulta(), await p.inputValue('#searchTerm'), await p.inputValue('#sortMode')], ajustes = await p.evaluate(() => window.ajustesDirectos);
      const conCambios = ajustes.length > 0;
      if (fila.q !== banco[0] || String(banco) !== String(directa) || !ajustes.every((a) => textoBanco.includes(a)) || conCambios !== /recuperada con cambios/.test(textoBanco) || conCambios !== ['ajustada', 'cambiada'].includes(nombre)) distintas.push(nombre);
    }
    comprobar('G7', !distintas.length, `contada, cargada y guardada, la misma, y se dice lo que hubo que ajustar${distintas.length ? `; distintas: ${distintas}` : ''}`);

    await guardar(todas);
    await p.evaluate(() => { document.getElementById('banco').close(); document.getElementById('toastContainer').textContent = ''; });
    await abrirBanco();
    await p.click(mias);
    await p.selectOption('#bancoFecha', '30');
    await p.selectOption('#bancoRevistas', 'jnl_primary_health_care');
    l = await conCifras(p);
    comprobar('G8', l.filter((f) => f.q).every((f) => f.q.includes('"last 30 days"')) && l[3].q.includes('jnl_primary_health_care') && !l[2].q.includes('jnl_primary') && l[2].q.includes('jnl_cardiology'), 'fecha y revistas se aplican, y la que ya tenía revistas conserva las suyas');
    await p.click('[data-pregunta="mia-3"]');
    comprobar('G9', await consulta() === l[3].q && !/ya no es idéntica/.test(await aviso()), 'con otra fecha no dice que la consulta haya cambiado por sus filtros');
    comprobar('G10', await p.evaluate((t) => localStorage.getItem('saved_searches') === JSON.stringify(t), todas), 'lo guardado no se toca');

    await p.evaluate(() => { document.getElementById('resetButton').click(); localStorage.removeItem('saved_searches'); });
    await abrirBanco();
    comprobar('G11', /Aún no has guardado/.test(await p.innerText('#bancoMias')) && await p.locator('#bancoLista li').count() === 0, 'borrada la última, lo dice');
    await p.click('#bancoCerrar');
    await p.evaluate(() => localStorage.setItem('saved_searches', '{mal'));
    await abrirBanco();
    const ilegibles = await p.innerText('#bancoMias');
    await p.click('[data-modo="areas"]');
    comprobar('G12', /No se pueden leer/.test(ilegibles) && (await conCifras(p)).length > 0, 'si no se pueden leer, lo dice y el catálogo funciona igual');
    await p.context().close();
  });

  await probar('V7', async () => {
    const p = await abrir();
    await p.evaluate(() => { window.filtrosCargados = new Promise((ok) => { window.soltar = ok; }); });
    await p.click('#btn_banco');
    await p.click('[data-pregunta="caidas"]');
    await p.keyboard.press('Escape');
    await p.click('#btn_banco');
    await p.evaluate(() => window.soltar());
    await p.waitForTimeout(100);
    comprobar('V7', await p.evaluate(() => document.getElementById('banco').open && document.getElementById('finalQuery').textContent) === '', 'cerrar el banco descarta la pregunta que esperaba a los filtros');
    await p.evaluate(() => { window.filtrosCargados = new Promise((ok) => { window.soltar = ok; }); });
    await p.click('[data-grupo="medicamentos"]');
    await p.click('[data-epigrafe="dejar"]');
    await p.click('[data-pregunta="omeprazol-retirar"]');
    await p.click('[data-epigrafe="causa"]');
    await p.evaluate(() => window.soltar());
    await p.waitForTimeout(100);
    comprobar('V8', await p.evaluate(() => document.getElementById('banco').open && document.getElementById('finalQuery').textContent) === '', 'cambiar de epígrafe, también');
    // El aviso de cierre llega después: si ya se ha reabierto, no puede anular la lista nueva
    await p.evaluate(() => {
      window.filtrosCargados = Promise.resolve();
      document.getElementById('bancoCerrar').click();
      document.getElementById('btn_banco').click();
    });
    await p.waitForTimeout(100);
    await p.click('#bancoLista .banco-pregunta');
    await p.waitForTimeout(100);
    comprobar('V9', await p.evaluate(() => !document.getElementById('banco').open && document.getElementById('finalQuery').textContent !== ''), 'reabierto en el acto, la pregunta pulsada se carga');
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
    await p.evaluate(() => { window.PubMedConsultas.contar = async () => { await new Promise((ok) => setTimeout(ok, 1500)); throw new Error('sin red'); }; });
    await p.selectOption('#bancoCapitulo', 'consulta');
    await p.waitForFunction(() => document.querySelectorAll('#bancoLista a.banco-pendiente').length === window.BancoPubMed.areas.find((g) => g.id === "consulta").preguntas.filter((p) => !p.filtros.includes("metaanalysis")).length);
    const conFiltro = (l) => l.filter((f) => f.cifra !== 'Filtro sin cargar');
    const antes = conFiltro(await filas(p));
    const luego = conFiltro(await conCifras(p));
    comprobar('F3', antes.length > 1 && antes.every((f) => f.q && f.cifra === 'Abrir en PubMed') && luego.every((f) => f.q && f.cifra === 'Sin cifra: abrir'), 'PubMed se puede abrir antes de tener la cifra y aunque no llegue');
    await p.context().close();
  });
}

await Promise.all([
  principal().then(() => consultasIguales('areas', 127, 1)),
  consultasIguales('areas', 128, 0),
  consultasIguales('momentos', 25).then(guardadasYFallos),
]);

await browser.close();
servidor.close();
console.log(`\n${pasan} pasan, ${fallos} fallan`);
process.exitCode = fallos ? 1 : 0;
