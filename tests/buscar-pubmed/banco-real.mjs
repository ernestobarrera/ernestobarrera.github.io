#!/usr/bin/env node
/**
 * Cuenta en PubMed cada pregunta del banco, con los filtros publicados y el constructor de la página.
 * Usa la red y se lanza a mano al tocar assets/buscar-pubmed/fuente/banco-datos-buscar-pubmed.js:
 *
 *   node tests/buscar-pubmed/banco-real.mjs [--titulos] [--tema "gout"] [id…]
 *   node tests/buscar-pubmed/banco-real.mjs --temas        los temas, uno a uno (un minuto)
 *   … --filtros ../pubmed-filters/filters                  con los filtros de esa carpeta, antes de publicarlos
 *
 * Con --titulos, los cinco primeros, por relevancia o por fecha según la pregunta: la cifra no dice si la pregunta está bien traducida.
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
const iFiltros = args.indexOf('--filtros');
const carpeta = iFiltros >= 0 ? args[iFiltros + 1] : null;
const ids = args.filter((a, i) => !a.startsWith('--') && (iTema < 0 || i !== iTema + 1) && (iFiltros < 0 || i !== iFiltros + 1));

const html = readFileSync(join(ROOT, 'buscar-pubmed.html'), 'utf8').replace(/\r\n/g, '\n');
const trozo = (inicio, fin) => { const i = html.indexOf(inicio); const f = html.indexOf(fin, i); if (i < 0 || f < 0) throw new Error(`no encuentro ${inicio}`); return html.slice(i, f + fin.length); };
const categories = Function(trozo('var categories = {', '\n      };') + 'return categories;')();
const window = {};
Function('window', readFileSync(join(ROOT, 'assets/buscar-pubmed/fuente/banco-datos-buscar-pubmed.js'), 'utf8'))(window);
const BANCO = window.BancoPubMed;

// Sin su fecha: la ventana avanza cada día y la referencia no
const REFERENCIAS = {
  'continuidad': 40355250, 'omeprazol-retirar': 35183361, 'isglt2-icfep': 36041474, 'caidas': 38833246, 'antidepresivo-retirar': 33886130,
  'itu-recurrente': 37068952, 'hierro-alterno': 29032957, 'cervix-autotoma': 30518635, 'psa-cribado': 30185521, 'conjuntivitis-antibiotico': 36912752,
  'helicobacter-guias': 39626064, 'epoc-guias': 41198528, 'bronquitis-antibiotico': 28626858, 'asma-demanda': 29768149,
  'benzodiacepinas-retirar': 40526204, 'bifosfonatos-descanso': 37393587, 'diabetes-desintensificar': 36702165, 'sangre-heces': 31148909,
  'violencia-pareja': 26200817, 'melanoma-dermatoscopia': 31434767, 'antipsicoticos-demencia': 24157687,
  // Las de la 4.6: el artículo que la contesta, visto entre los cinco primeros al redactarla (01/01/2027). Vigilan
  // que un cambio posterior no lo pierda; no prueban que la búsqueda lo encuentre todo.
  'chequeos': 30699470, 'fiebre-alternar': 39318339, 'placebo-abierto': 36871028, 'tiempo-beneficio': 33196766, 'b12-oral': 29543316,
  'probiotico-antibiotico': 34385227, 'diverticulitis-antibiotico': 36791230, 'alarma-digestivo': 24568444, 'audifonos-demencia': 36469314,
  'oma-esperar': 37965923, 'mareo-hints': 37916744, 'aas-primaria': 30667501, 'aas-mayores-dejar': 34764212, 'hta-noche': 40354045,
  'bata-blanca': 31181575, 'tension-casa': 28926573, 'dolor-toracico': 30819715, 'estatinas-musculo': 36049498, 'estatina-retirar': 27858513,
  'tvp-reglas': 22546602, 'fa-cribado': 35953337, 'lumbalgia-banderas': 28708761, 'ciatica-gabapentina': 34637958, 'menisco': 32271405,
  'vitamina-d': 29279934, 'paracetamol-artrosis': 38937394, 'cefalea-imagen': 32623142, 'demencia-test': 26052687, 'anticolinergicos': 33933505,
  'suicidio-preguntar': 28678380, 'depresion-ejercicio': 38355154, 'antidepresivo-dejar': 30366236, 'phq': 34610915, 'ansiedad-farmaco': 30712879,
  'tabaco-vapeo': 38189560, 'consejo-tabaco': 23728631, 'hipnoticos-fracturas': 29077902, 'antibiotico-diferido': 37791590, 'tos-miel': 29633783,
  'pcr-capilar': 36250577, 'inhaladores-errores': 27060726, 'inhaladores-clima': 38886092, 'crup': 36626194, 'nirsevimab': 40319903,
  'corticofobia': 30316560, 'sarna': 37625798, 'onicomicosis': 25032982, 'emolientes-bebe': 36373988, 'atopica-topico': 37678572,
  'metformina-b12': 35440313, 'glp1-dejar': 40186344, 'autoanalisis': 15920083, 'bacteriuria': 30895288, 'cistitis-ibuprofeno': 29763434,
  'erc-isglt2': 36351458, 'paracetamol-autismo': 40804730, 'mamografia': 27124337, 'estrogeno-vaginal': 39521301, 'testosterona': 37326322,
  'prescripcion-social': 28389486, 'soledad-mortalidad': 37337095, 'corazonada': 37567752, 'duracion-consulta': 29118053, 'escriba-ia': 40306686,
  'cascadas': 40494622, 'adelgazar-cancer': 29632004, 'tobillo-radiografia': 12595378, 'tos-duracion': 23319500, 'resultados-perdidos': 20193832, 'cistitis-duracion': 16271900,
  'migrana-anticonceptivos': 27774589,
  // Las de la 4.7, con el mismo criterio, entre los seis primeros
  'mononucleosis': 27115266, 'anemia-ferropenica-digestivo': 32810434, 'celiaca': 34695139, 'apendicitis': 28258458, 'ojo-rojo-grave': 20082509, 'ojo-bacteriana': 35699701,
  'miodesopsias-retina': 19934426, 'blefaritis': 38349296, 'dmae-suplementos': 37702300, 'cerumen': 28045591, 'otitis-externa': 16638474, 'hipoacusia-subita': 36728176,
  'acufenos': 31912887, 'hta-resistente': 37890022, 'resistente-adherencia': 36715101, 'ortostatica': 34752479, 'ieca-tos': 37417783, 'calcio-edema': 21295192,
  'betabloqueante-retirar': 39213187, 'qt': 24922496, 'anticoagulacion-caidas': 37392359, 'sincope': 31237649, 'ic-exploracion': 16234501, 'hemorroides': 32399811,
  'hombro-exploracion': 23982370, 'hombro-congelado': 33326025, 'fascitis': 29954828, 'denosumab-dejar': 33103722, 'quinolonas-tendon': 31270563, 'migrana-aguda': 39293828,
  'tunel-carpiano': 37366626, 'alcohol-test': 17446987, 'ansiedad-test': 40130828, 'delirium': 33951145, 'antidepresivo-sexual': 40955264, 'sinusitis': 30858261,
  'gripe-clinica': 15728170, 'neumonia-nino': 28763554, 'apnea-test': 27919588, 'rinitis': 39548801, 'epoc-betabloqueante': 16235327, 'celulitis': 30844076,
  'urticaria': 36950042, 'hiponatremia': 38403888, 'gota-aguja': 28087872, 'corticoide-suprarrenal': 25844620, 'levotiroxina-retirar': 41941226, 'tirzepatida-semaglutida': 42419792,
  'potasio-preanalitica': 37042478, 'itu-sintomas': 19364448, 'calculos': 41871357, 'cistatina': 41202182, 'hematuria-micro': 33970257, 'sofocos': 37252752,
  'ereccion-cardiovascular': 23300267, 'dolor-escrotal': 35238603, 'hbp-retirar': 14499682, 'telefono': 37624630, 'triple-rinon': 23299844, 'penicilina-alergia': 34223072,
  'corticoide-corto': 28404617, 'antihistaminicos-mayores': 41121962, 'adherencia': 41467772, 'conciliacion': 30136718, 'stopp': 26656020, 'alertas': 35673040,
  'tiempo-hce': 28893811, 'ordenador-consulta': 24629654, 'leer-historia': 33840342, 'decisiones': 38284415,
  // Las de la 4.10. Nueve salieron de una búsqueda parecida y prueban poco: creatina, levotiroxina, gota, vaginosis,
  // azúcar, hidratante, suelo pélvico, cannabis y ashwagandha. Las otras quince se eligieron antes de buscar
  'levotiroxina-alimentos': 33801406, 'gota-dieta': 30485934, 'creatina-rinon': 41199218, 'vaginosis-pareja': 40043236, 'pasos': 35247352, 'alergenos-introducir': 36972063,
  'vacuna-antitermico': 19837254, 'ashwagandha': 31991029, 'biotina-analisis': 28973622, 'diverticulos-semillas': 18728264, 'denticion-fiebre': 26908659, 'cafe-fa': 41206802,
  'alcohol-moderado': 37000449, 'cannabis-corazon': 40527600, 'calambres-magnesio': 32956536, 'azucar-conducta': 7474248, 'catarro-vitamina': 23440782, 'lipidos-ayunas': 27122601,
  'antibiotico-pildora': 28694152, 'pildora-peso': 24477630, 'hidratante-vaginal': 39250810, 'ereccion-suelo': 30979506, 'alcohol-antibiotico': 31871085, 'anticoagulante-ibp': 30512099,
  // Las de la 4.12. Salieron de la propia búsqueda y prueban poco: asma, VRS, músculo, Lp(a), horizonte, pruebas en la
  // consulta, nuevos-aportan y FDA-EMA. Las demás se eligieron antes de buscar
  'asma-sobrediagnostico': 26291138, 'vrs-mayores': 41767892, 'manguito': 37548984, 'aldosteronismo': 40658480, 'anticoagular-ablacion': 40886309, 'cafe-tension': 21880846,
  'siesta': 39153335, 'ibp-rebote': 19362552, 'lumbalgia-curso': 38253366, 'estirar': 21735398, 'miedo-caer': 25432016, 'agua-dos-litros': 39585691,
  'turno-noche': 29247501, 'tau-sangre': 40729527, 'glp1-oral': 40960239, 'glp1-musculo': 39719170, 'lpa': 38565461, 'cenar-tarde': 39485353,
  'hora-receta': 25286067, 'prueba-normal': 23440131, 'etiqueta-diagnostica': 28698318, 'enfermera-medico': 30011347, 'ensayos-excluidos': 31711480, 'practicas-revertidas': 31182188,
  'horizonte': 43116787, 'pruebas-consulta': 42813487, 'primera-aprobacion': 42479349, 'primeros-clase': 42809094, 'nuevos-aportan': 33641774, 'nuevos-alertas': 28492899,
  'fda-ema': 43226106,
  // Las de la 4.13. Salieron de la propia búsqueda y prueban poco
  'tdah-adulto-test': 28384801, 'autismo-adulto-test': 27353452,
};

const genericas = BANCO.momentos.flatMap((g) => g.preguntas), concretas = BANCO.areas.flatMap((g) => g.preguntas);
const lista = (tema ? genericas.map((p) => ({ ...p, termino: BANCO.estrategia(tema) ?? tema })) : concretas).filter((p) => !ids.length || ids.includes(p.id));

const filterMap = {};
const categoriaDe = (id) => Object.keys(categories).find((c) => categories[c].includes(id));
await Promise.all([...new Set(lista.flatMap((p) => p.filtros))].map(async (id) => {
  const leer = async () => {
    const r = await fetch(`https://ernestobarrera.github.io/pubmed-filters/filters/${categoriaDe(id)}/${id}.txt`);
    if (!r.ok) throw new Error(`${id}: HTTP ${r.status}`);
    return r.text();
  };
  filterMap[id] = (carpeta ? readFileSync(join(carpeta, categoriaDe(id), `${id}.txt`), 'utf8').replace(/\r\n/g, '\n') : await leer()).split('@@@FILTER_METADATA@@@')[0].split('\n').filter((l) => l.trim() && !l.trim().startsWith('#')).join(' ').trim();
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
  const r = (await pedir('esearch', { term: componer(p), retmax: titulos ? '5' : '0', sort: titulos && p.orden === 'date' ? 'pub_date' : 'relevance' })).esearchresult;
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
  const llano = (t) => t.toLowerCase().replace(/(\w)[-(](\w)\)?/g, '$1 $2');
  const nombres = [...new Set([...concretas.map((p) => p.termino), ...BANCO.temas.map((t) => t.termino)].flatMap((q) => [...q.matchAll(/"([^"/]+)(?:\/[^"]+)?"\[(?:majr|mh)/g)].map((m) => m[1])))];
  const traducida = llano((await pedir('esearch', { term: nombres.map((n) => `"${n}"[mh]`).join(' OR '), retmax: '0' })).esearchresult.querytranslation);
  const mal = nombres.filter((n) => !traducida.includes(`"${llano(n)}"[mesh terms]`)).map((n) => `FAIL descriptor «${n}»: PubMed no lo conoce`);
  console.log(`${nombres.length - mal.length} de ${nombres.length} descriptores reconocidos`);
  mal.forEach((t) => console.log(t));
  fallos += mal.length;
}
console.log(`\n${lista.length} preguntas, ${fallos} fallos`);
process.exit(fallos ? 1 : 0);
