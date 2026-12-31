/**
 * El enlace que lleva dentro una búsqueda de buscar-pubmed.html:
 *
 *   buscar-pubmed.html#v=1&q=heart%20failure&f=metaanalysis,primary_especifico&op=clinical:AND&fecha=365&trending=1&orden=best&h=0a1b2c3d
 *
 * CONTRATO PÚBLICO. Estos enlaces circulan en correos, clases y artículos: lo que hoy se abre tiene que
 * seguir abriéndose. Se pueden añadir campos; quitar uno o cambiar su significado exige v=2 sin dejar de leer v=1.
 *
 *   v         formato, siempre 1. Sin él no es un enlace nuestro y se ignora
 *   q         lo escrito en la caja, sin las líneas de notas (#)
 *   f         identificadores de filtros de pubmed-filters, separados por comas
 *   op        solo las categorías en AND (categoría:AND); las demás van en OR
 *   fecha     días hacia atrás: 7, 30, 180, 365, 1825 o 3650
 *   trending  1 si está activo
 *   orden     best si no es por fecha
 *   h         huella de la consulta completa, al final. Los filtros van por su nombre y su contenido puede
 *             cambiar en pubmed-filters: con ella se sabe si se busca lo mismo que se compartió. Es opcional
 *             (quien componga el enlace a mano no la tiene) y, si falta, la página lo dice.
 *
 * Va detrás de «#» porque esa parte no viaja al servidor ni la recibe Google Analytics (medido el 31/12/2026).
 */
(function () {
  "use strict";

  const FORMATO = "1";
  // Lo que encodeURIComponent deja sin codificar y un correo o un chat pueden cortar o tomar por formato.
  const codificar = (t) => encodeURIComponent(t).replace(/[!'()*~]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

  // FNV-1a de 32 bits: distingue cambios, no protege de quien quiera falsificarla.
  function huella(texto) {
    let h = 0x811c9dc5;
    for (let i = 0; i < texto.length; i++) h = Math.imul(h ^ texto.charCodeAt(i), 0x01000193);
    return (h >>> 0).toString(16).padStart(8, "0");
  }

  const esNota = (linea) => linea.trim().startsWith("#");

  // estado: { termino, filtros, fecha, orden, operadores, trending, huella }, el mismo de las búsquedas guardadas
  function escribir(estado) {
    const partes = ["v=" + FORMATO];
    const termino = estado.termino.split("\n").filter((l) => !esNota(l)).join("\n").trim();
    if (termino) partes.push("q=" + codificar(termino));
    if (estado.filtros.length) partes.push("f=" + estado.filtros.join(","));
    const enAnd = Object.keys(estado.operadores).filter((cat) => estado.operadores[cat] === "AND");
    if (enAnd.length) partes.push("op=" + enAnd.map((cat) => cat + ":AND").join(","));
    if (estado.fecha) partes.push("fecha=" + estado.fecha);
    if (estado.trending) partes.push("trending=1");
    if (estado.orden === "best") partes.push("orden=best");
    if (estado.huella) partes.push("h=" + estado.huella);
    return "#" + partes.join("&");
  }

  // null: no es un enlace de búsqueda. { desconocido: true }: es de un formato que esta página no conoce.
  function leer(hash) {
    const p = new URLSearchParams(hash.replace(/^#/, ""));
    if (!p.has("v")) return null;
    if (p.get("v") !== FORMATO) return { desconocido: true };
    const lista = (campo) => [...new Set((p.get(campo) ?? "").split(",").map((x) => x.trim()).filter(Boolean))];
    return {
      termino: p.get("q") ?? "",
      filtros: lista("f"),
      operadores: Object.fromEntries(lista("op").map((x) => x.split(":"))),
      fecha: p.get("fecha") ?? "",
      trending: p.get("trending") === "1",
      orden: p.get("orden") === "best" ? "best" : "date",
      huella: p.get("h") ?? "",
    };
  }

  window.enlaceBusqueda = { escribir, leer, huella, esNota };
})();
