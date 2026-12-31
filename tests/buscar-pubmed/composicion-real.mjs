#!/usr/bin/env node
/**
 * Con los 120 filtros REALES: ¿la consulta que compone la página busca lo que dice la pantalla?
 *
 *   node tests/buscar-pubmed/composicion-real.mjs [referencia de git]     (por defecto, origin/main)
 *
 * No usa navegador: extrae constructQuery de buscar-pubmed.html y lo ejecuta con los filtros descargados
 * de pubmed-filters.
 *   R1. El texto de cada filtro entra entero y sin cambios.
 *   R2. Lo que da cada consulta es lo debido: términos Y (unión o intersección de cada categoría), menos las
 *       exclusiones. Cada filtro solo, todas las parejas y todos los tríos de una categoría con algún filtro que
 *       no sea un único paréntesis; de cuatro en adelante y con varias categorías a la vez, cada una con su
 *       operador, por muestra repetible; con O y con Y, con y sin términos. Las revistas, por muestra: tienen todas
 *       la misma forma. Un analizador aparte evalúa la consulta como PubMed: de izquierda a derecha, sin
 *       prioridades, y descartando un NOT que abre un grupo (comprobado en ESearch el 31/12/2026).
 *   R3. La prueba sabe fallar: sin cada una de las correcciones, R2 encuentra errores.
 *   R4. Frente a la referencia, los únicos cambios son paréntesis y «all[sb]». Informa de qué combinaciones
 *       buscaban allí otra cosa.
 *
 * QUÉ NO PRUEBA: PubMed, la fecha ni Trending (constructquery.mjs). La red es solo para bajar los filtros.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const REF = process.argv[2] ?? 'origin/main';
const nueva = readFileSync(join(ROOT, 'buscar-pubmed.html'), 'utf8').replace(/\r\n/g, '\n');
const antigua = execFileSync('git', ['show', `${REF}:buscar-pubmed.html`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1e8 }).replace(/\r\n/g, '\n');

const trozo = (h, inicio, fin) => { const i = h.indexOf(inicio); if (i < 0) return ''; const f = h.indexOf(fin, i); if (f < 0) throw new Error(`no encuentro ${fin}`); return h.slice(i, f + fin.length); };
const categorias = (h) => Function(trozo(h, 'var categories = {', '\n      };') + 'return categories;')();
function compositor(h, filterMap) {
  const codigo = trozo(h, 'function comoUnidad(', '\n      }\n') + trozo(h, 'function constructQuery(', '\n      }\n');
  return Function('filterMap', 'categories', `
    const categoryOperators = { methodology: 'OR', clinical: 'OR', scope: 'OR', journals: 'OR' };
    const activeFilters = new Set(), trendingActive = false, dateRange = { value: '' };
    const aplicarTrending = (q) => q;
    ${codigo}
    return (ids, op, termino = 'tema', porOpciones = false) => {
      const ops = Object.fromEntries(Object.keys(categoryOperators).map((c) => [c, op[c] ?? op]));
      // En pantalla, o pedidos aparte como hace la frase (con los contrarios en pantalla, para que se note)
      Object.keys(ops).forEach((c) => { categoryOperators[c] = porOpciones ? (ops[c] === 'OR' ? 'AND' : 'OR') : ops[c]; });
      return constructQuery(termino, { activos: new Set(ids), ...(porOpciones && { operadores: ops }) });
    };`)(filterMap, categorias(h));
}

const cats = categorias(nueva);
const F = {};
await Promise.all(Object.entries(cats).flatMap(([cat, ids]) => ids.map(async (id) => {
  const r = await fetch(`https://ernestobarrera.github.io/pubmed-filters/filters/${cat}/${id}.txt`);
  if (!r.ok) throw new Error(`${id}: HTTP ${r.status}`);
  F[id] = (await r.text()).split('@@@FILTER_METADATA@@@')[0].split('\n').filter((l) => l.trim() && !l.trim().startsWith('#')).join(' ').trim();
})));

let pasan = 0, fallos = 0;
const comprobar = (id, ok, texto) => { ok ? pasan++ : fallos++; console.log(`  ${ok ? 'pass' : 'FAIL'}  ${id}  ${texto}`); };

// Analizador independiente del de la página: parte en operandos, grupos y operadores, y evalúa de
// izquierda a derecha sin prioridades.
function fichas(q) {
  const salida = [];
  let operando = '';
  const cerrar = () => { if (operando.trim()) salida.push(operando.trim().replace(/\s+/g, ' ')); operando = ''; };
  for (const m of q.matchAll(/"[^"]*"|\(|\)|\||\b(?:AND|OR|NOT)\b|\s+|[^\s"()|]+/g)) {
    const t = m[0];
    if (['(', ')', '|', 'AND', 'OR', 'NOT'].includes(t)) { cerrar(); salida.push(t === '|' ? 'OR' : t); } else operando += t;
  }
  cerrar();
  return salida;
}
function arbol(q) {
  const f = fichas(q);
  let i = 0;
  const grupo = () => {
    const nodos = [];
    while (i < f.length && f[i] !== ')') {
      if (f[i] === '(') { i++; const g = grupo(); if (f[i] !== ')') throw new Error('paréntesis sin cerrar'); i++; nodos.push(g); } else nodos.push(f[i++]);
    }
    return nodos;
  };
  const a = grupo();
  if (i < f.length) throw new Error('paréntesis de más');
  return a;
}
const OPS = new Set(['AND', 'OR', 'NOT']);
// Valor de una consulta como máscara de bits: cada bit es un artículo ficticio.
function valor(nodos, hoja) {
  let acc = null, op = 'AND';
  for (const n of nodos) {
    if (typeof n === 'string' && OPS.has(n)) { op = n; continue; }
    const v = Array.isArray(n) ? valor(n, hoja) : hoja(n);
    if (acc === null) acc = v; // Un NOT sin nada delante se descarta, como hace PubMed
    else acc = op === 'AND' ? acc & v : op === 'OR' ? acc | v : acc & ~v;
    op = 'AND';
  }
  return acc ?? 0;
}
// Artículos ficticios con densidades distintas, repetibles
function hojas(semilla) {
  const memoria = new Map([['all[sb]', -1]]);
  let x = semilla * 7919;
  const azar = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return x | 0; };
  return (t) => {
    const k = t.toLowerCase();
    if (!memoria.has(k)) { const a = azar(); memoria.set(k, semilla % 3 === 0 ? a : semilla % 3 === 1 ? a & azar() & azar() & azar() : a | azar()); }
    return memoria.get(k);
  };
}
const MUNDOS = Array.from({ length: 12 }, (_, i) => hojas(i + 1));

const catDe = Object.fromEntries(Object.entries(cats).flatMap(([c, l]) => l.map((id) => [id, c])));
const ids = Object.keys(catDe);
const excluye = (id) => /^NOT/.test(F[id]);
const A = Object.fromEntries(ids.map((id) => [id, arbol(F[id])]));
const V = Object.fromEntries(ids.map((id) => [id, MUNDOS.map((h) => valor(A[id], h))])); // En los NOT, lo que quitan
const abiertos = new Set(ids.filter((id) => !excluye(id) && !(A[id].length === 1 && Array.isArray(A[id][0]))));

const muestra = ids.filter((id) => catDe[id] !== 'journals').concat(cats.journals.slice(0, 4));
const conjuntos = ids.map((id) => [id]);
muestra.forEach((a, i) => muestra.slice(i + 1).forEach((b) => conjuntos.push([a, b])));
Object.entries(cats).filter(([c]) => c !== 'journals').forEach(([, l]) => l.forEach((a, i) => l.slice(i + 1).forEach((b, j) =>
  l.slice(i + j + 2).forEach((c) => { if ([a, b, c].some((f) => abiertos.has(f) || excluye(f))) conjuntos.push([a, b, c]); }))));

// De cuatro en adelante, por muestra repetible, más todos los de cada categoría a la vez
let semilla = 20261231;
const azar = (n) => { semilla = (semilla * 48271) % 2147483647; return semilla % n; };
const tomar = (l, n, fijo) => { const r = new Set(fijo ? [fijo] : []); while (r.size < n) r.add(l[azar(l.length)]); return l.filter((x) => r.has(x)); };
for (const [c, l] of Object.entries(cats)) {
  if (c === 'journals') continue;
  l.filter((id) => abiertos.has(id)).forEach((id) => { for (let n = 4; n <= 7; n++) for (let k = 0; k < 8; k++) conjuntos.push(tomar(l, n, id)); });
  conjuntos.push([...l]);
}
// Varias categorías a la vez, cada una con su operador
const mixtos = Array.from({ length: 300 }, () => ({
  sel: Object.values(cats).flatMap((l) => tomar(l, 2 + azar(2))),
  op: Object.fromEntries(Object.keys(cats).map((c) => [c, azar(2) ? 'AND' : 'OR'])),
}));

function debido(sel, op, termino, m) {
  let r = termino ? MUNDOS[m](termino) : -1;
  for (const c of Object.keys(cats)) {
    const suyos = sel.filter((id) => catDe[id] === c), pos = suyos.filter((id) => !excluye(id));
    if (pos.length) r &= pos.map((id) => V[id][m]).reduce((x, y) => ((op[c] ?? op) === 'OR' ? x | y : x & y));
    suyos.filter(excluye).forEach((id) => { r &= ~V[id][m]; });
  }
  return r;
}
// Combinaciones cuya consulta no da lo debido. Con «parar», basta la primera.
function errores(componer, parar = false) {
  const mal = [];
  const casos = conjuntos.flatMap((sel) => (sel.length > 1 ? ['OR', 'AND'] : ['OR']).map((op) => ({ sel, op })));
  for (const { sel, op } of [...mixtos, ...casos.reverse()]) for (const termino of ['tema', '']) for (const porOpciones of op[catDe[sel[0]]] || sel.length === 2 ? [false, true] : [false]) {
    const a = arbol(componer(sel, op, termino, porOpciones));
    if (MUNDOS.some((h, m) => valor(a, h) !== debido(sel, op, termino, m))) {
      mal.push({ sel, texto: sel.join(op === 'OR' ? ' O ' : op === 'AND' ? ' Y ' : ' + ') + (termino ? '' : ' (sin términos)') });
      if (parar) return mal;
    }
  }
  return mal;
}

const nuevo = compositor(nueva, F), viejo = compositor(antigua, F);
console.log(`Filtros que no son un único paréntesis: ${[...abiertos].join(', ')}\n`);

comprobar('R1', conjuntos.every((sel) => { const q = nuevo(sel, 'OR'); return sel.every((id) => q.includes(F[id])); }), `los ${ids.length} filtros entran con su texto intacto`);
const mal = errores(nuevo);
comprobar('R2', mal.length === 0, `${conjuntos.length + mixtos.length} combinaciones buscan lo que dice la pantalla${mal.length ? `; ${mal.length} no: ` + mal.slice(0, 5).map((x) => x.texto).join(' · ') : ''}`);

for (const [nombre, de, a] of [
  ['los paréntesis', 'regularFilters.map(comoUnidad)', 'regularFilters'],
  ['los paréntesis con tres filtros', 'regularFilters.length > 1 ?', 'regularFilters.length === 2 ?'],
  ['los paréntesis con cuatro o más', 'regularFilters.length > 1 ?', 'regularFilters.length > 1 && regularFilters.length < 4 ?'],
  ['el operador de cada categoría', '?? categoryOperators[cat]', '?? categoryOperators.methodology'],
  ['el operador que pide la frase', 'opciones.operadores?.[cat] ??', ''],
  ['«all[sb]» ante un NOT inicial', ': `all[sb] ${filter}`', ': filter'],
]) {
  if (!nueva.includes(de)) { comprobar('R3', false, `no encuentro en la página el código de ${nombre}: actualiza la prueba`); continue; }
  comprobar('R3', errores(compositor(nueva.replace(de, a), F), true).length > 0, `sin ${nombre}, la prueba falla`);
}

const limpia = (q) => q.replace(/all\[sb\]/g, '').replace(/[()\s]/g, '');
let distintas = 0, raras = 0, total = 0;
for (const sel of conjuntos) for (const op of ['OR', 'AND']) for (const t of ['tema', '']) {
  const v = viejo(sel, op, t), n = nuevo(sel, op, t);
  total++;
  if (v === n) continue;
  distintas++;
  if (limpia(v) !== limpia(n) || !(sel.some((id) => abiertos.has(id)) || (!t && sel.some(excluye)))) raras++;
}
comprobar('R4', raras === 0, `frente a ${REF}, ${total - distintas} de ${total} consultas idénticas y ${distintas} con cambios, solo de paréntesis y «all[sb]»`);
const antes = errores(viejo), pares = antes.filter((x) => x.sel.length <= 2);
console.log(`\nEn ${REF} buscaban otra cosa ${antes.length} combinaciones; de uno o dos filtros, ${pares.length}:\n  ${pares.map((x) => x.texto).join(' · ')}`);
console.log(`\n${pasan} pass / ${fallos} fail`);
process.exit(fallos ? 1 : 0);
