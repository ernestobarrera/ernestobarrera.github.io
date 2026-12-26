#!/usr/bin/env node
/**
 * pocus-titulos.mjs — coteja con PubMed y CrossRef las citas de assets/data/pocus-refs.json.
 *
 * Nació el 26/12/2026 (revisión 2, tanda 7): el 21/12 había 13 entradas con el DOI bueno y un título
 * que no era el del artículo. Que un DOI resuelva no dice que la cita sea la suya.
 *
 *   node scripts/pocus-titulos.mjs              coteja y compara con el sello
 *   node scripts/pocus-titulos.mjs --escribir   además sella lo que cuadra
 *
 * De cada cita: el título del artículo está entero en ella, el primer autor es el suyo y el año
 * coincide con un margen de uno (en línea y en el número). Con PMID manda PubMed; sin él, CrossRef.
 * Las guías web y los registros de Zenodo no están en ninguno: se listan como «a mano» y se sellan
 * sin cotejo, para que se vean.
 *
 * El sello, scripts/baselines/pocus-titulos.json, lo exige sin red scripts/pocus-audit.mjs.
 * No dice nada de si el artículo sostiene la frase que lo cita.
 *
 * Contrato de tres estados: 0 cuadra · 1 alguna no cuadra o falta sellar · 2 inconcluso (red).
 */

import fs from 'fs';
import path from 'path';
import process from 'process';
import { fileURLToPath, pathToFileURL } from 'url';
import { huellaRef, normalizar, revisarSello } from './pocus-fuentes.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REFS = path.join(RAIZ, 'assets', 'data', 'pocus-refs.json');
export const SELLO = path.join(RAIZ, 'scripts', 'baselines', 'pocus-titulos.json');
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

export const esManual = (ref) => !ref.pmid && (!ref.doi || /zenodo/i.test(ref.doi));

/** Compara una cita con los datos de la fuente. Devuelve la lista de lo que no cuadra. */
export function comparar(cita, { titulo, autor, anios }) {
  const c = ` ${normalizar(cita)} `;
  const mal = [];
  const t = normalizar(String(titulo || '').replace(/\(author'?s transl\)/i, ''));
  if (!t || !c.includes(` ${t} `)) mal.push(`el título de la fuente es «${titulo}»`);
  if (autor && !c.includes(` ${normalizar(autor)} `)) mal.push(`el primer autor de la fuente es ${autor}`);
  if (anios.length && !anios.some((y) => [y - 1, y, y + 1].some((n) => c.split(' ').includes(String(n))))) mal.push(`el año de la fuente es ${anios.join(' o ')}`);
  return mal;
}

async function pedir(url, opciones = {}) {
  let ultimo;
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(url, { ...opciones, signal: AbortSignal.timeout(20000) });
      if (r.ok) return await r.json();
      ultimo = `HTTP ${r.status}`;
      if (r.status === 404) break;
    } catch (e) { ultimo = e.message; }
    await espera(1500 * (i + 1));
  }
  throw new Error(`${new URL(url).host}: ${ultimo}`);
}

async function principal() {
  const refs = JSON.parse(fs.readFileSync(REFS, 'utf8'));
  const sello = fs.existsSync(SELLO) ? JSON.parse(fs.readFileSync(SELLO, 'utf8')) : {};
  const fuente = {};
  const conPmid = Object.entries(refs).filter(([, r]) => r.pmid);
  const conDoi = Object.entries(refs).filter(([, r]) => !r.pmid && !esManual(r));
  const aMano = Object.entries(refs).filter(([, r]) => esManual(r)).map(([id]) => id);

  for (let i = 0; i < conPmid.length; i += 100) {
    const lote = conPmid.slice(i, i + 100);
    const { result } = await pedir('https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi', {
      method: 'POST', body: new URLSearchParams({ db: 'pubmed', retmode: 'json', id: lote.map(([, r]) => r.pmid).join(',') }),
    });
    for (const [id, r] of lote) {
      const x = result && result[r.pmid];
      if (!x || !x.title) continue;
      const primero = (x.authors || [])[0];
      fuente[id] = {
        titulo: x.title,
        autor: primero && primero.authtype === 'Author' ? primero.name.replace(/ [A-Z]{1,4}( (Jr|Sr|\d\w+))?$/, '') : '',
        anios: [...new Set([x.pubdate, x.epubdate].map((d) => +(String(d || '').match(/\d{4}/) || [0])[0]).filter(Boolean))],
        doi: ((x.articleids || []).find((a) => a.idtype === 'doi') || {}).value,
      };
    }
    await espera(400);
  }
  for (const [id, r] of conDoi) {
    const { message: x } = await pedir(`https://api.crossref.org/works/${encodeURIComponent(r.doi)}`);
    fuente[id] = {
      titulo: (x.title || [])[0],
      // CrossRef parte mal los apellidos dobles («Eva M. Rioja» + «Delgado»): basta con el último.
      autor: ((x.author || [])[0] || {}).family,
      anios: ['issued', 'published-print', 'published-online'].map((k) => x[k] && x[k]['date-parts'][0][0]).filter(Boolean),
    };
  }

  const mal = [];
  const bien = [];
  for (const [id, r] of [...conPmid, ...conDoi]) {
    if (!fuente[id]) { mal.push(`${id}: PubMed no devuelve el PMID ${r.pmid}`); continue; }
    const fallos = comparar(r.citation, fuente[id]);
    if (r.pmid && r.doi && fuente[id].doi && fuente[id].doi.toLowerCase() !== r.doi.toLowerCase()) fallos.push(`el DOI del PMID ${r.pmid} es ${fuente[id].doi}, no ${r.doi}`);
    if (fallos.length) mal.push(`${id}: ${fallos.join('; ')}\n      cita: ${r.citation}`);
    else bien.push(id);
  }
  console.log(`Registro POCUS: ${Object.keys(refs).length} entradas · ${conPmid.length} con PubMed · ${conDoi.length} con CrossRef · ${aMano.length} a mano (${aMano.join(', ')})`);
  console.log(`Cuadran ${bien.length} de ${conPmid.length + conDoi.length}.`);
  for (const m of mal) console.log(`  - ${m}`);

  if (process.argv.includes('--escribir')) {
    const nuevo = {};
    for (const id of [...bien, ...aMano].sort()) nuevo[id] = huellaRef(refs[id]);
    fs.writeFileSync(SELLO, JSON.stringify(nuevo, null, 2) + '\n');
    console.log(`Sello escrito: ${Object.keys(nuevo).length} entradas.`);
    return mal.length ? 1 : 0;
  }
  const sinSello = revisarSello(refs, sello);
  for (const p of sinSello) console.log(`  - ${p}`);
  return mal.length || sinSello.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  // `exitCode` y no `exit()`: con conexiones abiertas, `exit()` puede abortar node en Windows.
  principal().then((c) => { process.exitCode = c; }, (e) => {
    console.error(`[INCONCLUSO] ${e.message}`);
    process.exitCode = 2;
  });
}
