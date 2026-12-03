// Genera assets/js/guardias-festivos-madrid.js: los festivos oficiales de la Comunidad de
// Madrid que el gestor de guardias ofrece cargar con un botón.
//
//   node scripts/guardias-festivos-madrid.mjs
//
// Por qué un fichero propio y no una consulta desde la página: el navegador de quien usa el
// gestor no debe contactar con servidores ajenos (su IP incluida). Este script descarga los
// datos abiertos y la página solo lee lo que sirve este mismo sitio.
//
// Fuente: datos abiertos de la Comunidad de Madrid (CKAN), conjuntos
// «festivos_regionales_locales» (año en curso) y «festivos_regionales_locales_historico».
// Los años que el portal aún no trae toman los regionales del decreto (guardias-motor.js,
// FESTIVOS_MADRID_DECRETO); los locales de esos años no se inventan: faltan hasta que se publiquen.
//
// Cuándo regenerarlo: cuando el portal publique el año nuevo (hacia enero) y cuando salga el
// decreto del año siguiente (otoño; añadirlo antes en FESTIVOS_MADRID_DECRETO).
// Aborta sin escribir si la fuente no trae lo esperado.

import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const M = require(join(raiz, "assets/js/guardias-motor.js"));
const SALIDA = join(raiz, "assets/js/guardias-festivos-madrid.js");
const API = "https://datos.comunidad.madrid/api/3/action/package_show?id=";
const ANIOS_ATRAS = 1; // además del año en curso del portal: el anterior, para rehacer meses pasados

const pedir = async (url) => {
  const r = await fetch(url, { headers: { "User-Agent": "guardias-festivos-etl" } });
  if (!r.ok) throw new Error(`HTTP ${r.status} en ${url}`);
  return r.json();
};

const ficheros = async (id) => {
  const p = await pedir(API + id);
  const recursos = p?.result?.resources || [];
  const url = (patron) => {
    const r = recursos.find((x) => /json/i.test(x.format || "") && patron.test(x.name || ""));
    if (!r) throw new Error(`El conjunto ${id} no trae JSON que case con ${patron}`);
    return r.url;
  };
  return { regionales: await pedir(url(/regional/i)), locales: await pedir(url(/local/i)) };
};

const actual = await ficheros("festivos_regionales_locales");
const historico = await ficheros("festivos_regionales_locales_historico");

const anioPortal = Math.max(...M.aniosDeFestivos(actual.regionales));
if (!Number.isInteger(anioPortal) || !M.aniosDeFestivos(actual.locales).includes(anioPortal)) throw new Error("El fichero del año en curso no trae un año común a regionales y locales");
const entidades = M.entidadesFestivosLocales(actual.locales);
if (entidades.length < 150) throw new Error(`Solo ${entidades.length} municipios: la fuente parece incompleta`);

const regionales = {};
const locales = {};
const origen = {};
for (let anio = anioPortal - ANIOS_ATRAS; anio <= anioPortal; anio++) {
  const fuente = anio === anioPortal ? actual : historico;
  const reg = M.festivosRegionalesMadrid(fuente.regionales, anio);
  if (reg.length < 8) throw new Error(`Solo ${reg.length} festivos regionales en ${anio}`);
  regionales[anio] = reg;
  origen[anio] = "datos abiertos de la Comunidad de Madrid";
  locales[anio] = {};
  entidades.forEach((e) => {
    const fechas = M.festivosLocalesMadrid(fuente.locales, anio, e.clave);
    if (fechas.length) locales[anio][e.clave] = fechas;
  });
}
for (let anio = anioPortal + 1; M.festivosMadridDecreto(anio); anio++) {
  const d = M.festivosMadridDecreto(anio);
  regionales[anio] = d.fechas;
  origen[anio] = `${d.fuente}; aún no están en datos abiertos`;
}

const datos = { generado: new Date().toISOString().slice(0, 10), anioPortal, origen, regionales, entidades, locales };
const js = `// GENERADO por scripts/guardias-festivos-madrid.mjs el ${datos.generado}. No editar a mano.
// Festivos oficiales de la Comunidad de Madrid (datos abiertos y, para el año siguiente, decreto).
window.GuardiasFestivosMadrid = ${JSON.stringify(datos)};
`;
writeFileSync(SALIDA, js);
console.log(`Escrito ${SALIDA}: años ${Object.keys(regionales).join(", ")} · ${entidades.length} municipios · portal ${anioPortal} · ${js.length} bytes`);
