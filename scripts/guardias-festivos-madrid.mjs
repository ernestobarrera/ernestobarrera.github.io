// Genera assets/js/guardias-festivos-madrid.js: los festivos oficiales de la Comunidad de
// Madrid que el gestor de guardias ofrece cargar con un botón. Es la ÚNICA vía por la que
// entran: no se editan a mano ni en la página ni en el fichero generado.
//
//   node scripts/guardias-festivos-madrid.mjs
//
// Por qué un fichero propio y no una consulta desde la página: el navegador de quien usa el
// gestor no debe contactar con servidores ajenos (su IP incluida). Este script descarga las
// fuentes y la página solo lee lo que sirve este mismo sitio.
//
// Cada bloque de fechas lleva su fuente (texto y enlace), y la página la enseña al cargar
// y en la lista de festivos. Fuentes, por orden de preferencia:
//
//   1. Datos abiertos de la Comunidad de Madrid (CKAN): regionales y locales de todos los
//      municipios. Año en curso + el anterior (histórico).
//   2. Años que ese portal aún no trae:
//      - nacionales y autonómicos: el decreto del BOCM (guardias-motor.js,
//        FESTIVOS_MADRID_DECRETO), CONTRASTADO con el calendario del Ayuntamiento de Madrid
//        cuando lo hay; si no coinciden, el script aborta sin escribir;
//      - locales de la ciudad de Madrid: datos abiertos del Ayuntamiento de Madrid;
//      - locales del resto: no se inventan. Faltan hasta que la Dirección General de Trabajo
//        publique su resolución en el BOCM (primera quincena de diciembre) y el portal la
//        incorpore (hacia enero).
//
// Cuándo regenerarlo: cuando salga esa resolución o el portal publique el año nuevo, y cuando
// salga el decreto del año siguiente (otoño; añadirlo antes en FESTIVOS_MADRID_DECRETO).
// Aborta sin escribir si una fuente no trae lo esperado.

import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const M = require(join(raiz, "assets/js/guardias-motor.js"));
const SALIDA = join(raiz, "assets/js/guardias-festivos-madrid.js");
const API_CM = "https://datos.comunidad.madrid/api/3/action/package_show?id=";
const API_AYTO = "https://datos.madrid.es/api/3/action/package_show?id=300082-0-calendario_laboral";
const ANIOS_ATRAS = 1; // además del año en curso del portal: el anterior, para rehacer meses pasados

const FUENTES = {
  cm: {
    texto: "Datos abiertos de la Comunidad de Madrid · Festivos regionales y locales",
    url: "https://datos.comunidad.madrid/catalogo/dataset/festivos_regionales_locales",
  },
  cmHistorico: {
    texto: "Datos abiertos de la Comunidad de Madrid · Festivos regionales y locales (histórico)",
    url: "https://datos.comunidad.madrid/catalogo/dataset/festivos_regionales_locales_historico",
  },
  aytoMadrid: {
    texto: "Ayuntamiento de Madrid · datos abiertos, calendario laboral",
    url: "https://datos.madrid.es/dataset/300082-0-calendario_laboral",
  },
};

const pedir = async (url, como = "json") => {
  const r = await fetch(url, { headers: { "User-Agent": "guardias-festivos-etl" } });
  if (!r.ok) throw new Error(`HTTP ${r.status} en ${url}`);
  return como === "json" ? r.json() : r.text();
};

const ficherosCM = async (id) => {
  const p = await pedir(API_CM + id);
  const recursos = p?.result?.resources || [];
  const url = (patron) => {
    const r = recursos.find((x) => /json/i.test(x.format || "") && patron.test(x.name || ""));
    if (!r) throw new Error(`El conjunto ${id} no trae JSON que case con ${patron}`);
    return r.url;
  };
  return { regionales: await pedir(url(/regional/i)), locales: await pedir(url(/local/i)) };
};

/** CSV del Ayuntamiento para un año (el recurso cuyo enlace lleva el año), o null. */
const calendarioAyto = async (recursos, anio) => {
  const r = recursos.find((x) => /csv/i.test(x.format || "") && new RegExp(`${anio}`).test(x.url || ""));
  if (!r) return null;
  return M.festivosAyuntamientoMadrid(await pedir(r.url, "texto"), anio);
};

const actual = await ficherosCM("festivos_regionales_locales");
const historico = await ficherosCM("festivos_regionales_locales_historico");
const recursosAyto = (await pedir(API_AYTO))?.result?.resources || [];

const anioPortal = Math.max(...M.aniosDeFestivos(actual.regionales));
if (!Number.isInteger(anioPortal) || !M.aniosDeFestivos(actual.locales).includes(anioPortal)) throw new Error("El fichero del año en curso no trae un año común a regionales y locales");
const entidades = M.entidadesFestivosLocales(actual.locales);
if (entidades.length < 150) throw new Error(`Solo ${entidades.length} municipios: la fuente parece incompleta`);
const claveMadrid = entidades.find((e) => e.nombre === "Madrid")?.clave;
if (!claveMadrid) throw new Error("No aparece el municipio de Madrid en la lista");

const fuentes = { ...FUENTES };
const regionales = {};
const locales = {};

for (let anio = anioPortal - ANIOS_ATRAS; anio <= anioPortal; anio++) {
  const deActual = anio === anioPortal;
  const datos = deActual ? actual : historico;
  const fuente = deActual ? "cm" : "cmHistorico";
  const reg = M.festivosRegionalesMadrid(datos.regionales, anio);
  if (reg.length < 8) throw new Error(`Solo ${reg.length} festivos regionales en ${anio}`);
  regionales[anio] = { fuente, fechas: reg };
  locales[anio] = {};
  entidades.forEach((e) => {
    const fechas = M.festivosLocalesMadrid(datos.locales, anio, e.clave);
    if (fechas.length) locales[anio][e.clave] = { fuente, fechas: fechas.map((fecha) => ({ fecha })) };
  });
}

for (let anio = anioPortal + 1; M.festivosMadridDecreto(anio); anio++) {
  const decreto = M.festivosMadridDecreto(anio);
  const idDecreto = `decreto${anio}`;
  fuentes[idDecreto] = { texto: decreto.fuente, url: decreto.url };
  regionales[anio] = { fuente: idDecreto, fechas: decreto.fechas };
  locales[anio] = {};
  const ayto = await calendarioAyto(recursosAyto, anio);
  if (ayto) {
    const delDecreto = decreto.fechas.map((f) => f.fecha).join();
    const delAyto = ayto.otros.map((f) => f.fecha).sort().join();
    if (delDecreto !== delAyto) throw new Error(`${anio}: el decreto (${delDecreto}) y el Ayuntamiento de Madrid (${delAyto}) no coinciden. Revisa FESTIVOS_MADRID_DECRETO`);
    if (ayto.locales.length !== 2) throw new Error(`${anio}: el Ayuntamiento de Madrid trae ${ayto.locales.length} festivos locales, no 2`);
    locales[anio][claveMadrid] = { fuente: "aytoMadrid", fechas: ayto.locales };
    console.log(`${anio}: decreto contrastado con el Ayuntamiento de Madrid (12 de 12); locales de Madrid: ${ayto.locales.map((f) => f.fecha).join(", ")}`);
  } else {
    console.log(`${anio}: el Ayuntamiento de Madrid aún no publica ${anio}; decreto sin contrastar`);
  }
}

const datos = { generado: new Date().toISOString().slice(0, 10), anioPortal, fuentes, regionales, entidades, locales };
const js = `// GENERADO por scripts/guardias-festivos-madrid.mjs el ${datos.generado}. No editar a mano.
// Festivos oficiales de la Comunidad de Madrid; cada bloque lleva su fuente.
window.GuardiasFestivosMadrid = ${JSON.stringify(datos)};
`;
writeFileSync(SALIDA, js);
const conLocales = Object.fromEntries(Object.entries(locales).map(([a, l]) => [a, Object.keys(l).length]));
console.log(`Escrito ${SALIDA}: años ${Object.keys(regionales).join(", ")} · municipios con locales por año ${JSON.stringify(conLocales)} · ${js.length} bytes`);
