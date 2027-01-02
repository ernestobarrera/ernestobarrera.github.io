#!/usr/bin/env node
/**
 * El enlace que lleva una búsqueda dentro abre la misma consulta en otro equipo, o dice que no es la misma.
 *
 *   node tests/buscar-pubmed/enlace.mjs [raíz del sitio]
 *
 * Requisitos: los de constructquery.mjs. La raíz permite pasarlo contra otra copia, para ver que sabe fallar.
 *
 *   C. El contrato: enlaces escritos aquí a mano, que no se pueden actualizar para que la prueba pase.
 *      Ya circulan: si uno falla, lo que hay que arreglar es la página.
 *   I. Ida y vuelta: se copia con el botón y se abre en otro navegador. Misma consulta, carácter a carácter.
 *   D. Lo que no cuadra se dice: filtro cambiado, enlace cortado, filtro o fecha desconocidos, otro formato.
 *   P. La dirección y la pantalla no se contradicen: editar la actualiza, pegar otro enlace lo abre.
 *      Atrás y adelante, en historial.mjs.
 *   B. El botón: notas, búsqueda vacía, filtro sin cargar, portapapeles bloqueado y sitio en el móvil.
 *   G. Una búsqueda guardada también avisa si su consulta ha cambiado.
 *
 * QUÉ NO PRUEBA: PubMed, Safari ni cómo recorta los enlaces cada programa de correo. Los filtros son
 * ficticios y ninguna llamada sale del equipo.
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
const PAGINA = `http://127.0.0.1:${servidor.address().port}/buscar-pubmed.html`;

let pasan = 0, fallos = 0;
const comprobar = (id, ok, texto) => { ok ? pasan++ : fallos++; console.log(`  ${ok ? 'pass' : 'FAIL'}  ${id}  ${texto}`); };
const probar = async (id, f) => { try { await f(); } catch (e) { comprobar(id, false, `no se ha podido probar: ${e.message.split('\n')[0]}`); } };

const browser = await chromium.launch();

// Cada llamada es otro equipo: navegador limpio. cambiados: filtros con otro contenido; rotos: con error 404.
async function equipo({ hash = '', cambiados = [], rotos = [], puerta = null, movil = false, portapapeles = true, esperar = true } = {}) {
  const contexto = await browser.newContext(movil ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {});
  const page = await contexto.newPage();
  page.setDefaultTimeout(8000);
  page.setDefaultNavigationTimeout(25000);
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
  await page.route('**/pubmed-filters/filters/**', async (r) => {
    const id = r.request().url().split('/').pop().replace('.txt', '');
    await puerta; // Los filtros no llegan hasta que la prueba lo decide: con un tiempo fijo, dependía de lo rápido que fuera el equipo
    if (rotos.includes(id)) return r.fulfill({ status: 404, body: '' }).catch(() => {});
    const cuerpo = `${id === 'humans' ? 'NOT ' : ''}(${id}[tw]${cambiados.includes(id) ? ' OR nuevo[tw]' : ''})`;
    await r.fulfill({ contentType: 'text/plain', body: cuerpo }).catch(() => {});
  });
  await page.route('**/eutils.ncbi.nlm.nih.gov/**', (r) => r.fulfill({ contentType: 'application/json', body: '{"esearchresult":{"count":"12345678"}}' }));
  await page.addInitScript((bloqueado) => {
    window.abiertas = [];
    window.open = (u) => { window.abiertas.push(u); return {}; };
    window.alert = () => { window.alertado = true; };
    window.prompt = (texto, valor) => { window.preguntado = valor; return null; };
    // Propio de cada página: el del sistema es común y las pruebas van en paralelo
    navigator.clipboard.writeText = async (t) => { if (bloqueado) throw new Error('bloqueado'); window.copiado = t; };
  }, !portapapeles);
  await page.goto(PAGINA + hash);
  if (esperar) await listo(page);
  return page;
}
const listo = (page) => page.waitForFunction(() => window.filtrosCargados?.then(() => new Promise((ok) => setTimeout(() => ok(true), 50))));
const ver = (page) => page.evaluate(() => ({
  consulta: document.getElementById('finalQuery').textContent,
  termino: document.getElementById('searchTerm').value,
  filtros: [...window.estadoBusqueda().activos].sort().join(),
  encendidos: document.querySelectorAll('.filter-button.active').length,
  fecha: document.getElementById('dateRange').value,
  orden: document.getElementById('sortMode').value,
  operadores: JSON.stringify(window.estadoBusqueda().operadores),
  trending: window.estadoBusqueda().trending,
  aviso: document.getElementById('avisoEnlace')?.textContent,
  toast: document.getElementById('toastContainer').textContent,
  hash: location.hash,
}));
const poner = (page, estado) => page.evaluate(async (e) => {
  localStorage.setItem('saved_searches', JSON.stringify({ x: e }));
  document.getElementById('btn_recuperar').click();
  document.querySelector('[data-pregunta="mia-0"]').click();
  await new Promise((ok) => setTimeout(ok));
  document.getElementById('toastContainer').textContent = '';
}, estado);
const copiar = async (page) => {
  await page.evaluate(() => document.getElementById('btn_enlace').click());
  await page.waitForFunction(() => document.getElementById('toastContainer').textContent || window.preguntado);
  return page.evaluate(() => window.copiado);
};
const cerrar = (page) => page.context().close();

const pruebas = [
  // --- Contrato v1. NO EDITAR estos enlaces ni sus resultados: son los que ya están en manos de alguien.
  () => probar('C1', async () => {
    const p = await equipo({ hash: '#v=1&q=heart%20failure&f=gpc,mbe,primary_especifico&op=methodology:AND&fecha=1825&trending=1&orden=best&h=86937d79' });
    const v = await ver(p);
    const esperada = '((((heart failure) AND ((mbe[tw]) AND (gpc[tw]))) AND ((primary_especifico[tw]))) AND trending[sb]) AND ("last 1825 days"[dp])';
    comprobar('C1', v.consulta === esperada && v.orden === 'best' && v.encendidos === 3 && v.aviso === '', `un enlace v1 completo abre su consulta exacta y sin avisos${v.consulta === esperada ? '' : ': ' + v.consulta} ${v.aviso}`);
    await cerrar(p);
  }),
  () => probar('C2', async () => {
    const p = await equipo({ hash: '#v=1&q=low+back+pain' });
    const v = await ver(p);
    comprobar('C2', v.consulta === 'low back pain' && /no trae su comprobación/.test(v.aviso), 'escrito a mano, con + por espacio y sin huella: se abre y pide revisarlo');
    await cerrar(p);
  }),
  () => probar('C3', async () => {
    const p = await equipo();
    const h = await p.evaluate(() => [window.enlaceBusqueda.huella('foobar'), window.enlaceBusqueda.huella('')]);
    comprobar('C3', h.join() === 'bf9cf968,811c9dc5', `la huella es FNV-1a, con los valores publicados del algoritmo (${h})`);
    await cerrar(p);
  }),

  // --- Ida y vuelta
  ...[
    ['términos con sintaxis', { termino: '"heart failure"[tiab] AND (therap* OR 50%+ & more) #no\n\'x\' ~ é ñ «y» 😀 !', filtros: [] }],
    ['varios filtros, Y, fecha, Trending y orden', { termino: 'asthma', filtros: ['gpc', 'mbe', 'primary_especifico', 'treatment_sensible', 'humans'], fecha: '365', orden: 'best', trending: true, operadores: { methodology: 'AND', scope: 'AND' } }],
    ['solo filtros', { termino: '', filtros: ['humans'] }],
    ['solo Trending', { termino: '', filtros: [], trending: true }],
  ].map(([nombre, estado], i) => () => probar(`I${i + 1}`, async () => {
    const a = await equipo();
    await poner(a, estado);
    const url = await copiar(a);
    const de = await ver(a);
    const b = await equipo({ hash: new URL(url).hash });
    const en = await ver(b);
    const iguales = ['consulta', 'termino', 'filtros', 'encendidos', 'fecha', 'orden', 'operadores', 'trending'].filter((k) => de[k] !== en[k]);
    comprobar(`I${i + 1}`, de.consulta !== '' && iguales.length === 0 && en.aviso === '' && !/[\s"'()*~!]/.test(url), `${nombre}: ${iguales.length || en.aviso ? `cambia ${iguales} ${en.aviso}` : 'la misma'}`);
    await cerrar(a); await cerrar(b);
  })),
  () => probar('I5', async () => {
    // Todos los botones, uno a uno, sobre la misma página: escribir, limpiar y leer
    const p = await equipo();
    const r = await p.evaluate(async () => {
      const malos = []; let n = 0;
      const espera = () => new Promise((ok) => setTimeout(ok, 0));
      for (const id of Object.values(window.categories).flat()) {
        const v = /^(.*)_(sensible|especifico)$/.exec(id);
        const btn = document.querySelector(v ? `.filter-button[data-base="${v[1]}"]` : `.filter-button[data-type="${id}"]`);
        if (!btn) continue;
        if (v) btn.querySelector(`input[value="${v[2]}"]`).checked = true;
        btn.click(); n++;
        const consulta = document.getElementById('finalQuery').textContent;
        const e = window.estadoBusqueda();
        const hash = window.enlaceBusqueda.escribir({ termino: '', filtros: [...e.activos], operadores: e.operadores, fecha: '', trending: false, orden: 'date', huella: window.enlaceBusqueda.huella(consulta) });
        document.getElementById('resetButton').click();
        await espera(); await espera(); // El paso de «Limpiar» se anota al terminar el clic
        location.hash = hash;
        for (let i = 0; i < 50 && document.getElementById('finalQuery').textContent !== consulta; i++) await espera();
        if (document.getElementById('finalQuery').textContent !== consulta || !btn.classList.contains('active') || document.getElementById('avisoEnlace').textContent) malos.push(id);
        document.getElementById('resetButton').click();
      }
      return { n, malos };
    });
    comprobar('I5', r.n >= 119 && r.malos.length === 0, `${r.n} filtros, uno a uno, vuelven del enlace con su botón encendido ${r.malos}`);
    await cerrar(p);
  }),

  // --- Lo que no cuadra
  ...[
    ['D1', 'un filtro de la búsqueda ha cambiado: lo dice', { cambiados: ['gpc'] }, /ya no es idéntica/],
    ['D2', 'ha cambiado otro filtro, que no está en ella: calla', { cambiados: ['mbe'] }, /^$/],
    ['D3', 'enlace cortado a mitad de la huella: lo dice', { corte: 3 }, /ya no es idéntica/],
    ['D4', 'enlace cortado antes de la huella: lo dice', { corte: 11 }, /no trae su comprobación/],
    ['D5', 'un filtro no se ha podido cargar: dice cuál y no culpa a una actualización', { rotos: ['gpc'] }, /^(?!.*idéntica).*No se ha podido cargar «/],
  ].map(([id, texto, { corte = 0, ...opciones }, patron]) => () => probar(id, async () => {
    const a = await equipo();
    await poner(a, { termino: 'asthma', filtros: ['gpc'] });
    const { hash } = new URL(await copiar(a));
    const b = await equipo({ hash: corte ? hash.slice(0, -corte) : hash, ...opciones });
    const v = await ver(b);
    comprobar(id, patron.test(v.aviso) && v.termino === 'asthma', `${texto} ${patron.test(v.aviso) ? '' : `(«${v.aviso}»)`}`);
    await cerrar(a); await cerrar(b);
  })),
  () => probar('D6', async () => {
    const p = await equipo({ hash: '#v=1&q=asthma&f=gpc,no_existe,%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E&fecha=999&op=clinical:XOR,nada&orden=raro&h=00000000' });
    const v = await ver(p);
    const html = await p.evaluate(() => document.querySelectorAll('#avisoEnlace *, #toastContainer img').length + (window.alertado ? 1 : 0));
    comprobar('D6', v.consulta === '(asthma) AND ((gpc[tw]))' && v.orden === 'date' && /no_existe/.test(v.aviso) && /límite de fecha/.test(v.aviso) && html === 0,
      `filtro y fecha desconocidos: se quitan, se dice y nada se interpreta como HTML`);
    await cerrar(p);
  }),
  () => probar('D7', async () => {
    const p = await equipo({ hash: '#v=2&q=asthma' });
    const q = await equipo({ hash: '#seccion' });
    const [v, w] = [await ver(p), await ver(q)];
    comprobar('D7', v.consulta === '' && /otra versión/.test(v.aviso) && w.aviso === '' && w.hash === '#seccion', 'otro formato no se abre a medias; una dirección que no es nuestra no se toca');
    await cerrar(p); await cerrar(q);
  }),
  () => probar('D8', async () => {
    const { promise: puerta, resolve: soltar } = Promise.withResolvers();
    const p = await equipo({ hash: '#v=1&q=asthma&f=gpc', puerta, esperar: false });
    await p.waitForFunction(() => /Abriendo/.test(document.getElementById('avisoEnlace').textContent));
    const antes = await ver(p);
    soltar();
    await listo(p);
    const v = await ver(p);
    comprobar('D8', antes.consulta === '' && v.consulta === '(asthma) AND ((gpc[tw]))' && !/Abriendo/.test(v.aviso), 'con red lenta avisa y no enseña una consulta a medias');
    await cerrar(p);
  }),

  () => probar('D9', async () => {
    const { promise: puerta, resolve: soltar } = Promise.withResolvers();
    const p = await equipo({ hash: '#v=1&q=copd&f=gpc', puerta, esperar: false });
    await p.waitForFunction(() => /Abriendo/.test(document.getElementById('avisoEnlace').textContent));
    await p.fill('#searchTerm', 'asthma');
    soltar();
    await listo(p);
    await p.waitForTimeout(100);
    const v = await ver(p);
    comprobar('D9', v.consulta === 'asthma' && /para no borrar/.test(v.aviso) && /q=asthma/.test(v.hash), 'lo escrito mientras se abre un enlace no se borra, y se dice');
    await cerrar(p);
  }),

  // --- Dirección y pantalla
  () => probar('P1', async () => {
    const p = await equipo({ hash: '#v=1&q=asthma&f=gpc' });
    const antes = await ver(p);
    await p.evaluate(() => document.querySelector('.filter-button[data-type="mbe"]').click());
    await p.waitForTimeout(50);
    const v = await ver(p);
    comprobar('P1', antes.hash !== v.hash && /&f=mbe,gpc&/.test(v.hash) && v.aviso === '' && /mbe/.test(v.consulta), 'al cambiar un filtro, la dirección pasa a ser la de la nueva');
    await cerrar(p);
  }),
  () => probar('P2', async () => {
    const p = await equipo({ hash: '#v=1&q=asthma' });
    await p.evaluate(() => { const s = document.getElementById('sortMode'); s.value = 'best'; s.dispatchEvent(new Event('change', { bubbles: true })); });
    await p.waitForTimeout(50);
    const v = await ver(p);
    comprobar('P2', /&orden=best&/.test(v.hash), 'también al cambiar solo el orden, que no está en la consulta');
    await cerrar(p);
  }),
  () => probar('P3', async () => {
    const p = await equipo({ hash: '#v=1&q=asthma&f=gpc' });
    await p.evaluate(() => { location.hash = 'v=1&q=copd'; });
    await p.waitForFunction(() => document.getElementById('searchTerm').value === 'copd');
    const v = await ver(p);
    comprobar('P3', v.consulta === 'copd' && v.encendidos === 0 && v.hash !== '', 'pegar otro enlace en la misma pestaña lo abre, sin restos del anterior');
    await cerrar(p);
  }),
  () => probar('P4', async () => {
    const p = await equipo({ hash: '#v=1&q=asthma&f=gpc&op=clinical:AND' });
    await p.reload(); await listo(p);
    await p.waitForLoadState('load'); await p.waitForTimeout(200);
    const v = await ver(p);
    comprobar('P4', v.consulta === '(asthma) AND ((gpc[tw]))' && /"clinical":"AND"/.test(v.operadores) && v.hash !== '', 'recargar sin tocar nada deja la misma búsqueda');
    await cerrar(p);
  }),

  // --- El botón
  () => probar('B1', async () => {
    const p = await equipo();
    await poner(p, { termino: '# paciente de ayer\nasthma\n# otra nota\ncopd', filtros: [] });
    const url = await copiar(p);
    const v = await ver(p);
    const q = await equipo({ hash: new URL(url).hash });
    const w = await ver(q);
    comprobar('B1', !/paciente|nota/.test(url) && /no van en él/.test(v.toast) && w.consulta === v.consulta && w.aviso === '', 'las notas no salen en el enlace, se dice, y la consulta es la misma');
    await cerrar(p); await cerrar(q);
  }),
  () => probar('B2', async () => {
    const p = await equipo();
    const texto = await copiar(p);
    comprobar('B2', texto === undefined && /Escribe un término/.test((await ver(p)).toast), 'sin búsqueda no copia nada y lo explica');
    await cerrar(p);
  }),
  () => probar('B3', async () => {
    const p = await equipo({ rotos: ['gpc'] });
    await poner(p, { termino: 'asthma', filtros: ['gpc'] });
    const texto = await copiar(p);
    comprobar('B3', texto === undefined && /falta por cargar/.test((await ver(p)).toast), 'con un filtro sin cargar no copia un enlace a medias');
    await cerrar(p);
  }),
  () => probar('B4', async () => {
    const p = await equipo({ portapapeles: false });
    await poner(p, { termino: 'asthma', filtros: [] });
    await p.evaluate(() => document.getElementById('btn_enlace').click());
    await p.waitForFunction(() => window.preguntado);
    comprobar('B4', /#v=1&q=asthma&h=/.test(await p.evaluate(() => window.preguntado)), 'si el navegador no deja copiar, lo enseña para copiarlo a mano');
    await cerrar(p);
  }),
  () => probar('B5', async () => {
    const p = await equipo({ movil: true, hash: '#v=1&q=asthma' });
    await p.waitForFunction(() => document.body.dataset.vista === 'resultado');
    const m = await p.evaluate(() => {
      const b = document.getElementById('btn_enlace').getBoundingClientRect();
      const fila = document.querySelector('.search-header-icons');
      return { alto: b.height, derecha: Math.max(...[...fila.children].filter((x) => x.checkVisibility()).map((x) => x.getBoundingClientRect().right)), lineas: new Set([...fila.querySelectorAll(':scope > button')].map((x) => Math.round(x.getBoundingClientRect().top))).size };
    });
    comprobar('B5', m.alto >= 44 && m.derecha <= 390 && m.lineas === 2, `en móvil caben las cuatro acciones, de dos en dos, y se puede tocar (alto ${m.alto}, hasta ${Math.round(m.derecha)} de 390)`);
    await cerrar(p);
  }),

  // --- Búsquedas guardadas
  () => probar('G1', async () => {
    const guardar = async (cambiados) => {
      const p = await equipo();
      await poner(p, { termino: 'asthma', filtros: ['gpc'] });
      const guardada = await p.evaluate(() => {
        document.getElementById('btn_guardar').click();
        document.getElementById('nombreNuevaBusqueda').value = 'y';
        document.getElementById('guardarBusquedaConfirm').click();
        return JSON.parse(localStorage.getItem('saved_searches')).y;
      });
      await cerrar(p);
      const q = await equipo({ cambiados });
      await q.evaluate(async (b) => {
        localStorage.setItem('saved_searches', JSON.stringify({ x: b }));
        document.getElementById('btn_recuperar').click();
        document.querySelector('[data-pregunta="mia-0"]').click();
        await new Promise((ok) => setTimeout(ok));
      }, guardada);
      const { toast } = await ver(q);
      await cerrar(q);
      return toast;
    };
    const [igual, otra] = await Promise.all([guardar([]), guardar(['gpc'])]);
    comprobar('G1', /Búsqueda cargada/.test(igual) && /ya no es idéntica/.test(otra), 'una guardada avisa si su filtro ha cambiado, y si no, calla');
  }),
];

// De cuatro en cuatro: son equipos independientes
const cola = [...pruebas];
await Promise.all(Array.from({ length: 4 }, async () => { while (cola.length) await cola.shift()(); }));

console.log(`\n${pasan} pasan, ${fallos} fallan`);
await browser.close();
servidor.close();
process.exit(fallos ? 1 : 0);
