#!/usr/bin/env node
/**
 * El aviso «Parece español» de buscar-pubmed.html.
 *
 *   node tests/buscar-pubmed/idioma.mjs            casos fijos, sin red (instantáneo)
 *   node tests/buscar-pubmed/idioma.mjs --corpus   además, títulos reales de PubMed (unos 15 s)
 *
 * Con --corpus descarga títulos en inglés y títulos originales en español, que no ha escrito quien hizo
 * las reglas. Importa más lo primero: un aviso que salta con inglés correcto se aprende a ignorar.
 * Medido el 30/12/2026 con títulos distintos de los usados para ajustar: 7 falsos avisos en 5.000
 * títulos ingleses y 97 % de los españoles reconocidos (64 % con solo dos palabras y sin tildes).
 */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

vm.runInThisContext(readFileSync(new URL('../../assets/buscar-pubmed/fuente/idioma-buscar-pubmed.js', import.meta.url), 'utf8'));
const detectar = globalThis.palabrasEnEspanol;
let pasan = 0, fallos = 0;
const comprobar = (ok, texto) => { ok ? pasan++ : fallos++; if (!ok) console.log(`  FAIL  ${texto}`); };

const ESPANOL = [
  'dolor lumbar tratamiento', 'insuficiencia cardiaca', 'insuficiencia cardíaca y diabetes en personas mayores', 'asma niños',
  'hipertension arterial', 'EPOC', 'vih', 'infeccion urinaria', 'cefalea', 'artrosis rodilla ejercicio', 'metformina', 'atorvastatina',
  'omeprazol AND embarazo', 'fibrilación auricular', 'deprescripcion ancianos', 'vacuna gripe', 'cribado cancer mama',
  '"enfermedad renal cronica"[tiab]', 'tos cronica', 'anemia ferropenica', 'neumonia', 'hombro doloroso',
];
const INGLES = [
  'low back pain treatment', 'heart failure', 'acute otitis media', 'duloxetine osteoarthritis', 'proton pump inhibitors', 'diabetes mellitus',
  'del(5q) myelodysplastic', 'Y chromosome', 'de novo mutation', 'Gilles de la Tourette syndrome', 'de Quervain', 'Trinidad and Tobago',
  'Ménière disease', 'Sjögren syndrome', 'Guillain-Barré', 'cor pulmonale', 'Fasciola hepatica', 'suspicion of cancer', 'in utero exposure',
  'grave prognosis', 'auricular acupuncture', 'vagina', 'angina', 'metformin', 'psoriasis', 'para-aminosalicylic acid', 'pros and con', 'ictus',
  '"Heart Failure"[Mesh] OR "cardiac failure"[tiab]', '',
];
// En español a propósito: autor, centro, revista, idioma, título original o una nota
const A_PROPOSITO = [
  'García López[au] AND asthma', '"Hospital de la Paz de Madrid"[ad]', '"Atencion Primaria"[ta] AND asthma', 'asthma AND "Medicina Clínica"[journal]',
  'dolor lumbar[tt]', '# dolor lumbar en ancianos\nlow back pain', 'asthma AND (Sociedad Española de Neumología[Affiliation])',
];
for (const t of ESPANOL) comprobar(detectar(t).length > 0, `no avisa y es español: ${t}`);
for (const t of INGLES) comprobar(detectar(t).length === 0, `avisa y es inglés: ${t} → ${detectar(t)}`);
for (const t of A_PROPOSITO) comprobar(detectar(t).length === 0, `avisa y es español a propósito: ${t} → ${detectar(t)}`);
comprobar(detectar('dolor[tiab] AND García[au]').join() === 'dolor', 'la etiqueta de autor solo protege a su término');

comprobar(globalThis.textoSinSintaxis('# nota\n("dolor lumbar"[tiab] OR lumbalgia*) AND ancianos') === 'dolor lumbar, lumbalgia, ancianos',
  'a DeCS va solo el texto, sin sintaxis de PubMed');

if (process.argv.includes('--corpus')) {
  const pedir = async (servicio, datos) => {
    const r = await fetch(`https://eutils.ncbi.nlm.nih.gov/entrez/eutils/${servicio}.fcgi`,
      { method: 'POST', body: new URLSearchParams({ db: 'pubmed', retmode: 'json', ...datos }) });
    await new Promise((ok) => setTimeout(ok, 400)); // NCBI admite 3 por segundo
    return r.json();
  };
  const titulos = async (consulta, n, campo) => {
    const ids = (await pedir('esearch', { term: consulta, retmax: n })).esearchresult.idlist;
    const salida = [];
    for (let i = 0; i < ids.length; i += 400) {
      const { result } = await pedir('esummary', { id: ids.slice(i, i + 400).join() });
      for (const id of result.uids) if (result[id][campo]) salida.push(result[id][campo]);
    }
    return salida;
  };
  const ingles = await titulos('english[la] AND medline[sb] AND 2019[dp]', 2000, 'title');
  const espanol = await titulos('spanish[la] AND 2012:2013[dp]', 1200, 'vernaculartitle');
  if (ingles.length < 1000 || espanol.length < 300) {
    console.log(`INCONCLUSO: PubMed ha devuelto ${ingles.length} títulos en inglés y ${espanol.length} en español.`);
    process.exit(2);
  }
  const falsos = ingles.filter((t) => detectar(t).length);
  const vistos = espanol.filter((t) => detectar(t).length).length;
  console.log(`  Inglés: ${falsos.length} falsos avisos en ${ingles.length}. Español: ${vistos} de ${espanol.length}.`);
  falsos.slice(0, 15).forEach((t) => console.log(`    ${detectar(t)} · ${t}`));
  comprobar(falsos.length / ingles.length < 0.005, 'menos de 5 falsos avisos por cada 1.000 títulos en inglés');
  comprobar(vistos / espanol.length > 0.9, 'más del 90 % de los títulos en español');
}
console.log(`\n${pasan} pasan, ${fallos} fallan`);
process.exitCode = fallos ? 1 : 0;
