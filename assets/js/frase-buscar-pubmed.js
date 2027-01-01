/**
 * Dice en español lo que buscar-pubmed.html va a buscar, junto a la caja:
 *   Vas a buscar: «heart failure» Y (Atención Primaria (S) O Geriatría (S))
 *
 * Debajo, solo cuando hace falta:
 *   - si una categoría lleva dos filtros o más, qué da unirlos con O y qué da con Y, con un botón para
 *     cambiarlo. El O de partida no se toca: cambiarlo daría otros resultados a quien ya usa la página;
 *   - lo que PubMed no ha encontrado de lo escrito. Antes solo se veía dentro del panel de análisis.
 *
 * La composición la redacta el panel (analisis-buscar-pubmed.js) y las cifras salen de constructQuery y
 * de la cola de los contadores: aquí no se compone ninguna consulta.
 */
(function () {
  "use strict";

  const ESPERA_AL_ESCRIBIR_MS = 1200; // La misma que los contadores: así comparten la consulta y su caché
  const ESPERA_AL_PULSAR_MS = 200;
  const LARGO_MAXIMO = 140, LARGO_CON_CAMPOS = 60;
  // Las revistas quedan fuera: cada artículo sale en una sola, y exigir dos listas casi nunca tiene sentido.
  const CATEGORIAS_CON_ELECCION = ["methodology", "clinical", "scope"];

  let frase, avisos, espera, control, terminoAnterior = "";

  const num = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const sinEmoji = (t) => t.replace(/(^|\()[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D\s]+/gu, "$1");
  const nombre = (id) => sinEmoji(window.etiquetaFiltro(id));
  const enumerar = (l) => l.length < 2 ? l.join("") : l.slice(0, -1).join(", ") + (/^h?i(?!e)/i.test(l.at(-1)) ? " e " : " y ") + l.at(-1);
  const crear = (etiqueta, texto, clase) => Object.assign(document.createElement(etiqueta), { textContent: texto ?? "", className: clase ?? "" });

  // Lo escrito, sin las notas que empiezan por «#», que tampoco se buscan.
  function terminoVisible(texto) {
    const limpio = texto.split("\n").filter((l) => !l.trim().startsWith("#")).join(" ").replace(/\s+/g, " ").trim();
    if (limpio.length > LARGO_CON_CAMPOS && /\[\w+/.test(limpio)) return null; // Repetir la sintaxis no aclara nada
    return limpio.length > LARGO_MAXIMO ? limpio.slice(0, LARGO_MAXIMO).trimEnd() + "…" : limpio;
  }

  function pintarFrase(estado, consulta) {
    const termino = terminoVisible(estado.termino);
    const lineas = window.__analisisPubMed.composicion(estado).slice(1);
    frase.textContent = "";
    // Con los términos solos repetiría la caja, y sin consulta (solo una fecha) no hay nada que buscar.
    frase.hidden = lineas.length === 0 || !consulta;
    if (frase.hidden) return;
    frase.append("Vas a buscar: ", crear("span", termino ? `«${termino}»` : termino === null ? "lo escrito en la caja" : "todo PubMed", "frase-termino"));
    lineas.forEach((l) => {
      frase.append(" ", crear("strong", l.op), " ");
      if (l.grupo === "Fecha") return frase.append(quitable(document.querySelector("#dateRange option:checked").textContent.trim().toLowerCase(), "el límite de fecha", quitarFecha));
      if (!l.filtros) return frase.append(quitable(l.texto, "Trending", () => document.getElementById("btn_trending").click()));
      if (l.op === "EXCEPTO") return frase.append(quitable(l.texto, nombre(l.filtros[0]), () => window.quitarFiltro(l.filtros[0])));
      const parentesis = (t) => (l.filtros.length > 1 ? t : crear("span", t, "frase-sobra"));
      frase.append(l.grupo === "Revistas" ? "revistas " : "", parentesis("("));
      l.filtros.forEach((id, i) => {
        if (i) frase.append(" " + l.une + " ");
        frase.append(quitable(nombre(id), nombre(id), () => window.quitarFiltro(id)));
      });
      frase.append(parentesis(")"));
    });
  }

  // Un trozo de la frase con su ×, que pone el CSS: así el texto de la frase sigue siendo solo la frase
  function quitable(texto, que, alQuitar) {
    const caja = crear("span", texto, "frase-filtro"), boton = crear("button", "");
    boton.type = "button";
    boton.title = "Quitar " + que;
    boton.setAttribute("aria-label", "Quitar " + que);
    boton.addEventListener("click", () => {
      alQuitar();
      // La frase se ha vuelto a dibujar: sin esto, el teclado perdería el sitio
      (frase.hidden ? document.getElementById("persistentSearchCountContainer") : frase).focus({ preventScroll: true });
    });
    caja.append(boton);
    return caja;
  }
  function quitarFecha() {
    const fecha = document.getElementById("dateRange");
    fecha.value = "";
    fecha.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // Categorías con dos filtros o más unidos por su operador. Las exclusiones y los que no se cargaron no cuentan.
  function grupos(estado) {
    return CATEGORIAS_CON_ELECCION.map((cat) => {
      const ids = estado.categorias[cat].filter((f) => estado.activos.has(f) && window.filterMap[f] && !/^NOT/.test(window.filterMap[f]));
      const otro = estado.operadores[cat] === "AND" ? "OR" : "AND";
      return { cat, ids, otro, consulta: window.constructQuery(estado.termino, { operadores: { [cat]: otro } }) };
    }).filter((g) => g.ids.length > 1);
  }

  function pintarGrupo(g) {
    const todos = g.ids.length === 2 ? "los dos" : `los ${g.ids.length}`;
    const conY = g.otro === "OR";
    const caja = crear("p", "", "frase-grupo");
    const actual = crear("b", "…"), alternativa = crear("b", "…");
    const boton = crear("button", conY ? "Que baste con uno (O)" : `Exigir ${todos} (Y)`);
    boton.type = "button";
    boton.addEventListener("click", () => {
      const lista = document.querySelector(`.category-operator[data-category="${g.cat}"]`);
      lista.value = g.otro;
      lista.dispatchEvent(new Event("change", { bubbles: true }));
      frase.focus({ preventScroll: true }); // El botón se vuelve a dibujar: sin esto, el teclado perdería el sitio
    });
    caja.append(
      enumerar(g.ids.map(nombre)) + (conY ? `: exiges ${todos} (` : ": basta con uno (O), "),
      ...(conY ? ["Y), "] : []), actual, conY ? " artículos. Si basta con uno, " : ` artículos. Si exiges ${todos}, `,
      alternativa, ". ", boton
    );
    avisos.append(caja);
    return { actual, alternativa };
  }

  // Lo que PubMed avisa de los términos escritos. Las palabras vacías («the», «of») no se cuentan: no cambian nada.
  function textosDeAviso(d) {
    const limpio = (t) => t.replace(/^\w+: /, "");
    const deTipo = (lista, tipo) => lista.filter((t) => t.startsWith(tipo + ": ")).map(limpio);
    const traduccion = d.traduccion.toLowerCase();
    const textos = deTipo(d.errores, "phrasesnotfound").map((t) =>
      `PubMed no encuentra «${t}»` + (traduccion.includes(t.toLowerCase()) ? "." : " y ha buscado sin esa parte."));
    deTipo(d.avisos, "quotedphrasesnotfound").forEach((t) => textos.push(
      `PubMed no encuentra la frase exacta ${t}` + (traduccion.includes(t.toLowerCase()) ? "." : " y ha buscado sus palabras sueltas.")));
    deTipo(d.errores, "fieldsnotfound").forEach((t) => textos.push(`PubMed no reconoce el campo «${t}».`));
    deTipo(d.avisos, "outputmessages").filter((t) => !/^No items found\.?$/i.test(t)).forEach((t) => textos.push(`Aviso de PubMed: ${t}`));
    return textos;
  }

  async function actualizarAvisos(lista, consulta) {
    control = new AbortController();
    const { signal } = control;
    if (!consulta) return;
    const contar = (q) => window.PubMedConsultas.contar(q, signal).catch(() => null);
    const pintados = lista.map((g) => ({ g, ...pintarGrupo(g) }));

    const d = await contar(consulta);
    if (signal.aborted) return;
    const cifra = (r) => (r ? num(r.count) : "sin calcular");
    pintados.forEach((p) => { p.actual.textContent = cifra(d); });
    const dichos = d ? textosDeAviso(d) : [];
    avisos.prepend(...dichos.map((t) => crear("p", "⚠ " + t, "frase-aviso")));

    for (const p of pintados) {
      const r = await contar(p.g.consulta);
      if (signal.aborted) return;
      // Con un aviso que la otra cifra no tiene, PubMed no ha ejecutado lo mismo: no son comparables.
      p.alternativa.textContent = cifra(r && textosDeAviso(r).every((t) => dichos.includes(t)) ? r : null);
    }
  }

  function alCambiar(e) {
    const { consulta } = e.detail;
    const estado = window.estadoBusqueda();
    pintarFrase(estado, consulta);
    // Se componen ya, con los mismos filtros que la consulta: tras la espera podría haber llegado otro fichero.
    const lista = grupos(estado);
    control?.abort(); // Las cifras de la consulta anterior no pueden quedarse junto a la frase nueva
    avisos.textContent = "";
    clearTimeout(espera);
    const escribiendo = estado.termino !== terminoAnterior;
    terminoAnterior = estado.termino;
    espera = setTimeout(() => actualizarAvisos(lista, consulta), escribiendo ? ESPERA_AL_ESCRIBIR_MS : ESPERA_AL_PULSAR_MS);
  }

  frase = document.getElementById("fraseBusqueda");
  avisos = document.getElementById("fraseAvisos");
  if (frase && avisos) document.addEventListener("consulta-cambiada", alCambiar);
})();
