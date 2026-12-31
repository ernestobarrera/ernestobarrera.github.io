#!/usr/bin/env node
/**
 * Cuenta en PubMed cada pregunta del banco, con los filtros publicados y el constructor de la página.
 * Usa la red y se lanza a mano al tocar assets/js/banco-datos-buscar-pubmed.js:
 *
 *   node tests/buscar-pubmed/banco-real.mjs [--titulos] [--tema "gout"] [id…]
 *   node tests/buscar-pubmed/banco-real.mjs --temas        los temas, uno a uno (un minuto)
 *
 * Con --titulos, los tres primeros por relevancia: la cifra no dice si la pregunta está bien traducida.
 * Falla una pregunta concreta sin resultados, que PubMed no entiende entera o que no cabe en un enlace, un
 * descriptor que PubMed no conoce (MeSH cambia cada año) y una pregunta que no encuentra su referencia:
 * un artículo que la responde, elegido por su título y no con la propia búsqueda. Las genéricas se cuentan con --tema y solo se muestran.
 *
 * QUÉ NO PRUEBA: que los demás artículos respondan a la pregunta. Eso se lee.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const titulos = args.includes('--titulos');
const iTema = args.indexOf('--tema');
const tema = iTema >= 0 ? args[iTema + 1] : null;
const ids = args.filter((a, i) => !a.startsWith('--') && (iTema < 0 || i !== iTema + 1));

const html = readFileSync(join(ROOT, 'buscar-pubmed.html'), 'utf8').replace(/\r\n/g, '\n');
const trozo = (inicio, fin) => { const i = html.indexOf(inicio); const f = html.indexOf(fin, i); if (i < 0 || f < 0) throw new Error(`no encuentro ${inicio}`); return html.slice(i, f + fin.length); };
const categories = Function(trozo('var categories = {', '\n      };') + 'return categories;')();
const window = {};
Function('window', readFileSync(join(ROOT, 'assets/js/banco-datos-buscar-pubmed.js'), 'utf8'))(window);
const BANCO = window.BancoPubMed;

// Sin su fecha: la ventana avanza cada día y la referencia no
const REFERENCIAS = {
  'continuidad': 40355250, 'omeprazol-retirar': 35183361, 'isglt2-icfep': 36041474, 'caidas': 38833246, 'antidepresivo-retirar': 33886130,
  'itu-recurrente': 37068952, 'hierro-alterno': 29032957, 'cervix-autotoma': 30518635, 'psa-cribado': 30185521, 'conjuntivitis-antibiotico': 36912752,
  'helicobacter-guias': 39626064, 'epoc-guias': 41198528, 'bronquitis-antibiotico': 28626858, 'asma-demanda': 29768149,
};

const genericas = BANCO.momentos.flatMap((g) => g.preguntas), concretas = BANCO.areas.flatMap((g) => g.preguntas);
const lista = (tema ? genericas.map((p) => ({ ...p, termino: p.acota ? `(${BANCO.estrategia(tema) ?? tema}) AND ${p.acota}` : BANCO.estrategia(tema) ?? tema })) : concretas).filter((p) => !ids.length || ids.includes(p.id));

const filterMap = {};
const categoriaDe = (id) => Object.keys(categories).find((c) => categories[c].includes(id));
await Promise.all([...new Set(lista.flatMap((p) => p.filtros))].map(async (id) => {
  const r = await fetch(`https://ernestobarrera.github.io/pubmed-filters/filters/${categoriaDe(id)}/${id}.txt`);
  if (!r.ok) throw new Error(`${id}: HTTP ${r.status}`);
  filterMap[id] = (await r.text()).split('@@@FILTER_METADATA@@@')[0].split('\n').filter((l) => l.trim() && !l.trim().startsWith('#')).join(' ').trim();
}));
const constructQuery = Function('filterMap', 'categories', `
  const categoryOperators = {}, activeFilters = new Set(), trendingActive = false, dateRange = { value: '' };
  ${trozo('function comoUnidad(', '\n      }\n')}${trozo('function constructQuery(', '\n      }\n')}${trozo('function aplicarTrending(', '\n      }\n')}
  return constructQuery;`)(filterMap, categories);
const componer = (p) => constructQuery(p.termino, {
  activos: new Set(p.filtros), fecha: p.fecha ?? '', trending: !!p.trending,
  operadores: Object.fromEntries(Object.keys(categories).map((c) => [c, p.exige?.includes(c) ? 'AND' : 'OR'])),
});

const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));
let turno = 0;
async function pedir(servicio, campos) {
  for (let intento = 0; intento < 5; intento++) {
    // Salen tres por segundo, el límite de NCBI sin clave, sin esperar a la respuesta anterior
    const espera = Math.max(0, turno - Date.now());
    turno = Date.now() + espera + 350;
    await pausa(espera);
    const r = await fetch(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/${servicio}.fcgi`, { method: 'POST', body: new URLSearchParams({ db: 'pubmed', retmode: 'json', ...campos }) }).catch(() => null);
    const j = r?.ok ? await r.json().catch(() => null) : null;
    if (j?.esearchresult?.count !== undefined || j?.result) return j;
    await pausa(1500);
  }
  throw new Error('PubMed no responde');
}

let fallos = 0;
if (args.includes('--temas')) {
  await Promise.all(BANCO.temas.map(async (t) => {
    const r = (await pedir('esearch', { term: t.termino, retmax: '0' })).esearchresult;
    const mal = Number(r.count) < 50 || r.errorlist?.phrasesnotfound?.length;
    if (mal) { fallos++; console.log(`FAIL ${r.count}  ${t.id}  ${r.errorlist?.phrasesnotfound ?? ''}`); }
  }));
  console.log(`${BANCO.temas.length} temas, ${fallos} fallos`);
  process.exit(fallos ? 1 : 0);
}
const lineas = await Promise.all(lista.map(async (p) => {
  const r = (await pedir('esearch', { term: componer(p), retmax: titulos ? '3' : '0', sort: 'relevance' })).esearchresult;
  // Lo que PubMed no encuentra de los filtros no es cosa de la pregunta: solo cuenta lo de sus términos.
  const perdidas = (r.errorlist?.phrasesnotfound ?? []).filter((t) => p.termino.toLowerCase().includes(t.toLowerCase()));
  // PubMed responde error a un enlace de más de 8.223 caracteres (limite-enlace.mjs)
  if (encodeURIComponent(componer(p)).length > 8100) perdidas.push('enlace demasiado largo');
  const mal = !tema && (!Number(r.count) || perdidas.length > 0);
  if (mal) fallos++;
  const salida = [`${mal ? 'FAIL' : '  ok'} ${String(r.count).padStart(7)}  ${p.id}  ${p.texto}${perdidas.length ? `  [no encuentra: ${perdidas}]` : ''}`];
  if (titulos && r.idlist?.length) {
    const s = (await pedir('esummary', { id: r.idlist.join(',') })).result;
    r.idlist.forEach((id) => salida.push(`                 ${s[id]?.pubdate?.slice(0, 4)} ${s[id]?.title?.slice(0, 130)}`));
  }
  return salida.join('\n');
}));
console.log(lineas.join('\n'));
if (!tema && !ids.length) {
  await Promise.all(Object.entries(REFERENCIAS).map(async ([id, pmid]) => {
    const p = concretas.find((q) => q.id === id);
    const r = (await pedir('esearch', { term: `(${componer({ ...p, fecha: '' })}) AND ${pmid}[pmid]`, retmax: '0' })).esearchresult;
    if (Number(r.count) !== 1) { fallos++; console.log(`FAIL ${id}: no encuentra su referencia, PMID ${pmid}`); }
  }));
  console.log(`${Object.keys(REFERENCIAS).length} referencias comprobadas`);
  // Todos los descriptores en una sola consulta: el que PubMed no conoce no sale traducido a sí mismo.
  const llano = (t) => t.toLowerCase().replace(/-/g, ' ');
  const nombres = [...new Set([...concretas.map((p) => p.termino), ...BANCO.temas.map((t) => t.termino)].flatMap((q) => [...q.matchAll(/"([^"/]+)(?:\/[^"]+)?"\[(?:majr|mh)/g)].map((m) => m[1])))];
  const traducida = llano((await pedir('esearch', { term: nombres.map((n) => `"${n}"[mh]`).join(' OR '), retmax: '0' })).esearchresult.querytranslation);
  const mal = nombres.filter((n) => !traducida.includes(`"${llano(n)}"[mesh terms]`)).map((n) => `FAIL descriptor «${n}»: PubMed no lo conoce`);
  console.log(`${nombres.length - mal.length} de ${nombres.length} descriptores reconocidos`);
  mal.forEach((t) => console.log(t));
  fallos += mal.length;
}
console.log(`\n${lista.length} preguntas, ${fallos} fallos`);
process.exit(fallos ? 1 : 0);
