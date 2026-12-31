/**
 * El banco de preguntas de buscar-pubmed.html y los ejemplos que hay bajo la caja. Las preguntas están en
 * banco-datos-buscar-pubmed.js.
 *
 * Tres maneras de entrar: preguntas de consulta ya hechas, un tema del usuario aplicado a preguntas
 * genéricas, o las búsquedas que él guardó, si tiene. Estas son las de «Guardar» y «Recuperar»: aquí ni se
 * copian ni se cambian. Cada una enseña lo que lleva y cuántos artículos da: la cifra abre PubMed y la pregunta se
 * carga en la página para ajustarla. Fecha y Revistas cambian todas a la vez.
 *
 * Aquí no se compone ninguna consulta: la hace constructQuery y la cuenta la cola de los contadores, que
 * respeta el ritmo de NCBI. Solo se cuentan las preguntas a la vista.
 */
// En DOMContentLoaded porque ahí crea la página constructQuery y lo demás; su turno va antes que este.
document.addEventListener("DOMContentLoaded", function () {
  "use strict";

  const BANCO = window.BancoPubMed;
  const $ = (id) => document.getElementById(id);
  const banco = $("banco"), lista = $("bancoLista"), aviso = $("bancoAviso"), tema = $("bancoTema"), enTitulo = $("bancoEnTitulo");
  const ejemplos = $("ejemplos"), avisoCarga = $("avisoBanco");
  if (!BANCO || !banco || !ejemplos) return;

  const ESPERA_AL_ESCRIBIR_MS = 700;
  const PROPIA = "propia"; // La fecha de cada pregunta; vacío es «sin límite», como en #dateRange
  const TODAS = [...BANCO.momentos, ...BANCO.areas].flatMap((g) => g.preguntas);
  const elegido = { modo: "areas", momentos: BANCO.momentos[0].id, areas: BANCO.areas[0].id };
  let control, controlEjemplos, espera, consultaCargada = null, terminoCargado = null, contadoresDelBanco = false;

  const crear = (etiqueta, texto, clase) => Object.assign(document.createElement(etiqueta), { textContent: texto ?? "", className: clase ?? "" });
  const num = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const sinEmoji = (t) => t.replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D]+\s*/gu, "").trim();
  const llano = (t) => t.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();
  const esRevista = (id) => id.startsWith("jnl_");
  const sinNotas = (t) => t.split("\n").filter((l) => !l.trim().startsWith("#")).join(" ").trim();
  const recortado = (t) => (t.length > 90 ? t.slice(0, 89).trimEnd() + "…" : t);
  const textoFecha = (dias) => $("dateRange").querySelector(`option[value="${dias}"]`).textContent.trim().toLowerCase();

  // --- De una pregunta a su búsqueda ---

  // El tema escrito, en inglés si es el nombre español de uno de la lista.
  function temaEnIngles() {
    const escrito = tema.value.trim();
    return BANCO.temas.find(([, es]) => llano(es) === llano(escrito))?.[0] ?? escrito;
  }

  // Las guardadas, la última primero. Si no se pueden leer, el banco funciona igual sin ellas.
  function misBusquedas() {
    try {
      return Object.entries(window.obtenerBúsquedasGuardadas()).filter(([, g]) => g && typeof g === "object").reverse()
        .map(([nombre, guardada], i) => ({ id: `mia-${i}`, texto: nombre, guardada }));
    } catch {
      return [];
    }
  }

  // Una guardada, como la recupera la página. Con otra fecha u otras revistas ya no es la que se guardó, y su
  // huella no sirve para avisar de que la consulta ha cambiado.
  function guardadaDe({ guardada }, revista, fecha) {
    const { filtros, fecha: suya } = window.busquedaRecuperable(guardada);
    const conRevista = revista && !filtros.some(esRevista), conFecha = fecha !== PROPIA && fecha !== suya;
    if (!conRevista && !conFecha) return guardada;
    return { ...guardada, filtros: [].concat(guardada.filtros ?? [], conRevista ? revista : []), fecha: conFecha ? fecha : guardada.fecha, huella: "" };
  }

  function busquedaDe(p) {
    const revista = $("bancoRevistas").value, fecha = $("bancoFecha").value;
    if (p.guardada) return guardadaDe(p, revista, fecha);
    // Una pregunta sobre unas revistas concretas se queda con las suyas: con otras sería otra pregunta.
    const conRevista = revista && !p.filtros.some(esRevista);
    const enIngles = p.termino ?? temaEnIngles();
    return {
      termino: p.termino === undefined && enTitulo.checked ? BANCO.enTitulo(enIngles) ?? enIngles : enIngles,
      filtros: conRevista ? [...p.filtros, revista] : p.filtros,
      fecha: fecha === PROPIA ? p.fecha ?? "" : fecha,
      operadores: Object.fromEntries((p.exige ?? []).map((cat) => [cat, "AND"])),
      trending: !!p.trending,
      orden: p.orden ?? "best",
    };
  }

  // Los ejemplos van siempre como están escritos, aunque en el banco se haya cambiado la fecha.
  const busquedaTalCual = (p) => ({ termino: p.termino, filtros: p.filtros, fecha: p.fecha ?? "", operadores: {}, trending: false, orden: p.orden ?? "best" });

  const consultaDe = (b) => window.constructQuery(b.termino, {
    activos: new Set(b.filtros),
    fecha: b.fecha,
    trending: b.trending,
    operadores: { methodology: "OR", clinical: "OR", scope: "OR", journals: "OR", ...b.operadores },
  });

  function loQueLleva(b) {
    const nombre = (id) => (esRevista(id) ? "revistas de " : "") + sinEmoji(window.etiquetaFiltro(id));
    return [...b.filtros.map(nombre), b.trending && "Trending", b.fecha && textoFecha(b.fecha)].filter(Boolean).join(" · ");
  }

  // { count, errores… }, o el motivo por el que no hay cifra.
  async function contar(b, signal) {
    await window.filtrosCargados;
    if (signal.aborted) return null;
    if (window.filtrosNoAplicados(new Set(b.filtros)).length) return "Filtro sin cargar";
    if (!consultaDe(b)) return "Vacía";
    const pedir = () => window.PubMedConsultas.contar(consultaDe(b), signal);
    // NCBI rechaza alguna petición suelta cuando van varias seguidas: un reintento la recupera.
    return pedir().catch(() => new Promise((ok) => setTimeout(ok, 1500)).then(() => (signal.aborted ? null : pedir())))
      .catch(() => (signal.aborted ? null : "Sin calcular"));
  }
  const articulos = (n) => `${num(n)} ${n === 1 ? "artículo" : "artículos"}`;

  // Enciende las cifras de cada filtro en las preguntas que lo piden, y solo apaga las que encendió él.
  function ponerContadores(encender) {
    const c = window.contadoresDeFiltros;
    if (encender === c.visibles() || (!encender && !contadoresDelBanco)) return;
    c.poner(encender);
    contadoresDelBanco = encender;
  }

  // Pone la pregunta en la página. Si había algo escrito, queda a mano para volver.
  async function cargar(p, b, sigueVacia = () => true) {
    await window.filtrosCargados; // Con red lenta tardan segundos, y sin ellos saldría sin filtrar
    if (!sigueVacia()) return;
    const anterior = window.busquedaEnPantalla();
    ponerContadores(!!p.contadores); // Antes de cambiar la búsqueda, para que solo cuente la nueva
    const ajustes = window.aplicarBusqueda(b);
    if (banco.open) banco.close();
    terminoCargado = window.estadoBusqueda().termino;
    consultaCargada = window.constructQuery(terminoCargado);
    avisoCarga.textContent = "";
    if (anterior.termino || anterior.filtros.length || anterior.trending) {
      const volver = crear("button", "Volver a lo que tenía");
      volver.type = "button";
      volver.addEventListener("click", () => {
        ponerContadores(false);
        window.aplicarBusqueda(anterior);
        $("searchTerm").focus();
      });
      avisoCarga.append(`Has cargado «${p.texto}». `, volver);
    }
    $("persistentSearchCountContainer").focus({ preventScroll: true });
    if (ajustes.length) return window.mostrarToast(`Búsqueda "${p.texto}" recuperada con cambios. ${ajustes.join(" ")}`, "aviso", 12000);
    window.mostrarToast(p.contadores
      ? "Cada filtro dirá cuántos artículos tendrías al añadirlo. Las cifras se ocultan con el ojo."
      : `${p.guardada ? "Búsqueda" : "Pregunta"} cargada. Cambia lo que quieras y pulsa «Buscar en PubMed».`, undefined, 6000);
  }

  // --- La ventana ---

  function pintarAviso(noEncuentra = []) {
    const escrito = tema.value.trim(), ingles = temaEnIngles();
    let texto = "";
    if (elegido.modo === "momentos" && escrito) {
      if (ingles !== escrito) texto = `«${escrito}» se busca como «${ingles}».`;
      else if (window.palabrasEnEspanol?.(escrito).length) texto = "Parece español, y PubMed busca en inglés. Escríbelo en inglés o elige uno de la lista.";
      else if (noEncuentra.length) texto = `PubMed no encuentra «${noEncuentra.join("», «")}». Revisa cómo está escrito.`;
    }
    if (aviso.textContent !== texto) aviso.textContent = texto;
  }

  function pintar() {
    control?.abort();
    control = new AbortController();
    const { signal } = control;
    const mias = misBusquedas();
    if (elegido.modo === "mias" && !mias.length) elegido.modo = "areas"; // Ha borrado la última
    const { modo } = elegido, conTema = modo === "momentos", falta = conTema && !tema.value.trim();
    const grupos = BANCO[modo] ?? [], grupo = grupos.find((g) => g.id === elegido[modo]);

    banco.querySelector('[data-modo="mias"]').hidden = !mias.length;
    $("bancoMias").hidden = modo !== "mias";
    $("bancoNotaPreguntas").hidden = modo === "mias";
    $("bancoGrupos").hidden = !grupo;
    banco.querySelectorAll("[data-modo]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.modo === modo)));
    $("bancoConTema").hidden = !conTema;
    const conSintaxis = !falta && BANCO.enTitulo(temaEnIngles()) === null;
    enTitulo.disabled = conSintaxis;
    $("bancoSintaxis").hidden = !conSintaxis;
    $("bancoGrupos").replaceChildren(...grupos.map((g) => {
      const b = crear("button", g.nombre);
      b.type = "button";
      b.dataset.grupo = g.id;
      b.setAttribute("aria-pressed", String(g === grupo));
      return b;
    }));
    pintarAviso();

    lista.replaceChildren(...(grupo?.preguntas ?? mias).map((p) => {
      const pedida = busquedaDe(p), b = window.busquedaRecuperable(pedida); // Se cuenta lo que se va a cargar
      const lleva = [p.guardada && recortado(sinNotas(b.termino)), loQueLleva(b)].filter(Boolean).join(" · ");
      const fila = crear("li"), boton = crear("button", "", "banco-pregunta"), cifra = crear("span", falta ? "" : "…", "banco-cifra");
      boton.type = "button";
      boton.dataset.pregunta = p.id;
      boton.append(crear("span", p.texto, "banco-texto"), crear("span", lleva, "banco-lleva"));
      if (p.contadores) boton.lastChild.append(" · ", crear("strong", "compara filtros"));
      boton.addEventListener("click", () => {
        if (!falta) return cargar(p, pedida);
        aviso.textContent = "Escribe antes tu tema.";
        tema.focus();
      });
      fila.append(boton, cifra);
      if (!falta) contar(b, signal).then((r) => {
        if (r === null || signal.aborted) return;
        if (typeof r === "string" || r.count === 0) {
          cifra.textContent = typeof r === "string" ? r : articulos(0);
          cifra.classList.add("banco-sin-cifra");
        } else {
          const enlace = crear("a", articulos(r.count), "banco-cifra");
          Object.assign(enlace, { href: window.urlPubMed(consultaDe(b), b.orden), target: "_blank", rel: "noopener" });
          enlace.setAttribute("aria-label", `${articulos(r.count)}: abrir en PubMed «${p.texto}»`);
          enlace.append(Object.assign(crear("i", "", "fas fa-arrow-up-right-from-square"), { ariaHidden: "true" }));
          cifra.replaceWith(enlace);
        }
        // Con una palabra que no encuentra, PubMed da cero o cuenta el resto: ninguna es la cifra del tema.
        if (conTema && r.errores) {
          const palabras = llano(b.termino);
          const perdidas = r.errores.map((e) => e.replace(/^\w+: /, "")).filter((e) => palabras.includes(llano(e)));
          if (perdidas.length) pintarAviso(perdidas);
        }
      });
      return fila;
    }));
  }

  function abrir() {
    // Lo que haya en la caja pasa a ser el tema, salvo que lo pusiera el propio banco.
    const { termino } = window.estadoBusqueda();
    const escrito = sinNotas(termino);
    if (escrito && termino !== terminoCargado) {
      tema.value = escrito;
      elegido.modo = "momentos";
    }
    pintar();
    banco.showModal();
  }

  $("bancoFecha").append(...[["La de cada pregunta", PROPIA], ...[...$("dateRange").options].map((o) => [o.value ? o.textContent.trim() : "Sin límite", o.value])]
    .map(([texto, valor]) => new Option(texto, valor)));
  $("bancoRevistas").append(new Option("Las de cada pregunta", ""), ...[...document.querySelectorAll(".filter-button.journals")]
    .map((b) => new Option(sinEmoji(window.etiquetaFiltro(b.dataset.type)), b.dataset.type)));
  $("bancoTemas").append(...BANCO.temas.map(([en, es]) => Object.assign(document.createElement("option"), { value: en, label: es })));

  $("btn_banco").addEventListener("click", abrir);
  banco.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (e.target === banco || b?.id === "bancoCerrar") return banco.close(); // Fuera del cuadro o en la equis
    if (b?.dataset.modo) elegido.modo = b.dataset.modo;
    else if (b?.dataset.grupo) elegido[elegido.modo] = b.dataset.grupo;
    else return;
    pintar();
    if (b.dataset.grupo) banco.querySelector(`[data-grupo="${b.dataset.grupo}"]`).focus(); // Se ha vuelto a dibujar
  });
  banco.addEventListener("close", () => { control?.abort(); clearTimeout(espera); });
  banco.addEventListener("change", (e) => { if (e.target !== tema) pintar(); });
  tema.addEventListener("input", () => {
    clearTimeout(espera);
    control?.abort(); // Las cifras del tema anterior no pueden llegar junto al nuevo
    espera = setTimeout(pintar, ESPERA_AL_ESCRIBIR_MS);
  });

  // --- Los ejemplos: a la vista solo mientras no haya nada que perder ---

  const cifras = BANCO.ejemplos.map((id) => {
    const p = TODAS.find((q) => q.id === id), b = busquedaTalCual(p);
    const boton = crear("button", "", ""), cifra = crear("span");
    const lleva = crear("span", loQueLleva(b), "banco-lleva");
    boton.type = "button";
    boton.dataset.ejemplo = id;
    lleva.append(cifra);
    boton.append(crear("span", p.texto), lleva);
    boton.addEventListener("click", async () => {
      if (boton.getAttribute("aria-busy") === "true") return;
      boton.setAttribute("aria-busy", "true");
      await cargar(p, b, () => !ejemplos.hidden); // Mientras tanto puede haber empezado su propia búsqueda
      boton.removeAttribute("aria-busy");
    });
    ejemplos.append(boton);
    return { b, cifra };
  });

  async function contarEjemplos() {
    controlEjemplos = new AbortController();
    const { signal } = controlEjemplos;
    await Promise.all(cifras.map(async ({ b, cifra }) => {
      const r = await contar(b, signal);
      if (r?.count) cifra.textContent = " · " + articulos(r.count); // Sin cifra, el ejemplo sirve igual
    }));
  }

  function alCambiar(e) {
    if (e.detail.consulta !== consultaCargada) avisoCarga.textContent = "";
    const oculto = e.detail.consulta !== "" || window.estadoBusqueda().activos.size > 0;
    if (oculto === ejemplos.hidden) return;
    ejemplos.hidden = oculto;
    controlEjemplos?.abort(); // Si empieza su búsqueda, la suya va primero
    if (!oculto) contarEjemplos();
  }
  document.addEventListener("consulta-cambiada", alCambiar);
  // Con un enlace o al volver atrás, la página puede traer ya una búsqueda.
  ejemplos.hidden = window.constructQuery(window.estadoBusqueda().termino) !== "";
  if (!ejemplos.hidden) contarEjemplos();
});
