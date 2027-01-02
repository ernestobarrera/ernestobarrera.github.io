/**
 * El banco de preguntas de buscar-pubmed.html y los ejemplos que hay bajo la caja. Las preguntas están en
 * banco-datos-buscar-pubmed.js.
 *
 * Tres maneras de entrar: el catálogo de preguntas ya hechas, por capítulos y con buscador, un tema del usuario aplicado a preguntas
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
  const PREGUNTAS = BANCO.areas.flatMap((g) => g.preguntas);
  const porId = (ids) => ids.map((id) => PREGUNTAS.find((p) => p.id === id));
  // Los epígrafes reúnen preguntas de cualquier capítulo: las del grupo son todas las suyas, sin repetir
  const conEpigrafes = (g) => {
    const epigrafes = g.epigrafes?.map((e) => ({ ...e, preguntas: porId(e.de) }));
    return { ...g, epigrafes, preguntas: epigrafes ? [...new Set(epigrafes.flatMap((e) => e.preguntas))] : g.preguntas ?? porId(g.de) };
  };
  // Los capítulos, «La práctica» y las mismas preguntas vistas de otra manera
  const GRUPOS = { momentos: BANCO.momentos, areas: [...BANCO.areas, ...BANCO.cruces].map(conEpigrafes) };
  const BLOQUES = [["Problemas de salud", (g) => g.letra], ["La práctica", (g) => g.letra === ""], ["Otras vistas", (g) => g.letra === undefined]]
    .map(([nombre, es]) => ({ nombre, grupos: GRUPOS.areas.filter(es) }));
  const elegido = { modo: "areas", momentos: BANCO.momentos[0].id, areas: BANCO.areas[0].id, epigrafes: {} };
  const buscar = $("bancoBuscar"), capitulo = $("bancoCapitulo");
  let control, controlEjemplos, espera, contadoresDelBanco = false;

  const crear = (etiqueta, texto, clase) => Object.assign(document.createElement(etiqueta), { textContent: texto ?? "", className: clase ?? "" });
  const num = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const sinEmoji = (t) => t.replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F\u200D]+\s*/gu, "").trim();
  const llano = (t) => t.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase();
  const esRevista = (id) => id.startsWith("jnl_");
  const sinNotas = (t) => t.split("\n").filter((l) => !l.trim().startsWith("#")).join(" ").trim();
  const recortado = (t) => (t.length > 90 ? t.slice(0, 89).trimEnd() + "…" : t);
  const textoFecha = (dias) => $("dateRange").querySelector(`option[value="${dias}"]`).textContent.trim().toLowerCase();

  // --- De una pregunta a su búsqueda ---

  // Las palabras que cuentan, sin tilde ni plural. Un número suelto cuenta: distingue la diabetes 1 de la 2.
  const VACIAS = new Set("a al con de del el en la las lo los o para por que se sin sobre un una y".split(" "));
  const palabrasDe = (t) => llano(t).split(/[^\p{L}\p{N}]+/u).filter((p) => p && !VACIAS.has(p) && (p.length > 1 || /\d/.test(p)))
    .map((p) => (p.length > 4 ? p.replace(/e?s$/, "") : p));

  // El tema escrito, en inglés si es el nombre español de uno de la lista o uno de sus sinónimos.
  function temaEnIngles() {
    const escrito = tema.value.trim(), clave = palabrasDe(escrito).join(" ");
    if (BANCO.conSintaxis(escrito)) return escrito; // «vertigo*» no es «vértigo»
    const es = (nombre) => palabrasDe(nombre).join(" ") === clave;
    const hallado = clave && (BANCO.temas.find((t) => es(t.es)) ?? unico(BANCO.temas.filter((t) => t.alias?.split(", ").some(es))));
    return hallado ? hallado.en : escrito;
  }
  // «Dolor de oído» es otitis media y externa: ahí elige el usuario, no la página
  const unico = (lista) => (lista.length === 1 ? lista[0] : undefined);

  // Las guardadas, la última primero. Si no se pueden leer, el banco funciona igual sin ellas.
  function misBusquedas() {
    try {
      return Object.entries(window.obtenerBúsquedasGuardadas()).filter(([, g]) => g && typeof g === "object").reverse()
        .map(([nombre, guardada], i) => ({ id: `mia-${i}`, texto: nombre, guardada }));
    } catch {
      return null;
    }
  }

  // Una guardada, como la recupera la página. Con otra fecha u otras revistas ya no es la que se guardó, y su
  // huella no sirve para avisar de que la consulta ha cambiado. El orden no es parte de la consulta.
  function guardadaDe({ guardada }, revista, fecha, orden) {
    const { filtros, fecha: suya } = window.busquedaRecuperable(guardada);
    const conRevista = revista && !filtros.some(esRevista), conFecha = fecha !== PROPIA && fecha !== suya;
    if (orden !== PROPIA) guardada = { ...guardada, orden };
    if (!conRevista && !conFecha) return guardada;
    return { ...guardada, filtros: [].concat(guardada.filtros ?? [], conRevista ? revista : []), fecha: conFecha ? fecha : guardada.fecha, huella: "" };
  }

  function busquedaDe(p) {
    const revista = $("bancoRevistas").value, fecha = $("bancoFecha").value, orden = $("bancoOrden").value;
    if (p.guardada) return guardadaDe(p, revista, fecha, orden);
    // Una pregunta sobre unas revistas concretas se queda con las suyas: con otras sería otra pregunta.
    const conRevista = revista && !p.filtros.some(esRevista);
    const enIngles = p.termino ?? temaEnIngles();
    const termino = p.termino === undefined && enTitulo.checked ? BANCO.estrategia(enIngles) ?? enIngles : enIngles;
    return {
      termino,
      filtros: conRevista ? [...p.filtros, revista] : p.filtros,
      fecha: fecha === PROPIA ? p.fecha ?? "" : fecha,
      operadores: Object.fromEntries((p.exige ?? []).map((cat) => [cat, "AND"])),
      trending: !!p.trending,
      orden: orden === PROPIA ? p.orden ?? "best" : orden,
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
    return [...b.filtros.map(nombre), b.trending && "Trending", b.fecha && textoFecha(b.fecha), b.orden === "date" && "más recientes primero"].filter(Boolean).join(" · ");
  }

  // Los descriptores que lleva un término, para que se vean y se aprendan.
  const descriptores = (termino) => [...new Set([...termino.matchAll(/"([^"/]+)(?:\/[^"]+)?"\[(?:majr|mh)/g)].map((m) => m[1]))];

  // --- Buscar en el catálogo ---

  // Cada palabra, en el texto de la pregunta, sus filtros, su capítulo, sus sinónimos o sus descriptores.
  function buscarEnCatalogo(texto) {
    const palabras = palabrasDe(texto);
    const esta = (donde) => {
      const d = llano(donde), sueltas = new Set(d.split(/[^\p{L}\p{N}]+/u));
      // Las siglas y los números, enteros: «IC» no está en «clínica» ni el 1 en «B12»
      return palabras.every((p) => (p.length < 4 ? sueltas.has(p) : d.includes(p)));
    };
    if (!palabras.length) return null;
    return {
      preguntas: PREGUNTAS.filter((p) => {
        const grupos = GRUPOS.areas.flatMap((g) => [g, ...(g.epigrafes ?? [])]).filter((g) => g.preguntas.includes(p)).map((g) => g.nombre);
        return esta([p.texto, p.alias, ...grupos, ...p.filtros.map(window.etiquetaFiltro), ...descriptores(p.termino)].join(" "));
      }),
      temas: BANCO.temas.filter((t) => esta([t.es, t.en, t.alias, ...descriptores(t.termino)].join(" "))),
    };
  }

  // { count, errores… }, o el motivo por el que no hay cifra.
  async function contar(b, signal) {
    await window.filtrosCargados;
    if (signal.aborted) return null;
    if (window.filtrosNoAplicados(new Set(b.filtros)).length) return "Filtro sin cargar";
    if (!consultaDe(b)) return "Vacía";
    return window.PubMedConsultas.contar(consultaDe(b), signal).catch(() => (signal.aborted ? null : "Sin calcular"));
  }
  const articulos = (n) => `${num(n)} ${n === 1 ? "artículo" : "artículos"}`;

  // Enciende las cifras de cada filtro en las preguntas que lo piden, y solo apaga las que encendió él.
  function ponerContadores(encender) {
    const c = window.contadoresDeFiltros;
    if (encender === c.visibles() || (!encender && !contadoresDelBanco)) return;
    c.poner(encender);
    contadoresDelBanco = encender;
  }

  // --- De dónde viene la búsqueda de la pantalla ---

  // { nombre, mia, termino, consulta } o null, si la ha escrito el usuario. Es parte de cada paso del historial
  // (historial-buscar-pubmed.js): sin eso, al ir y volver se veía el nombre de una pregunta con la búsqueda de otra.
  let origen = null;
  function ponerOrigen(o) {
    origen = o ?? null;
    pintarOrigen();
  }
  function pintarOrigen() {
    avisoCarga.replaceChildren();
    if (!origen) return;
    avisoCarga.append(origen.mia ? "De tus búsquedas: " : "Del banco: ", crear("strong", origen.nombre));
    if (window.constructQuery(window.estadoBusqueda().termino) !== origen.consulta) avisoCarga.append(" (modificada)");
  }
  window.origenDeBusqueda = { leer: () => origen, poner: ponerOrigen };

  // Pone la pregunta en la página. Lo que hubiera queda en el paso anterior: se vuelve con Atrás.
  let ultimaCarga = 0;
  async function cargar(p, b, sigue = () => banco.open) {
    const esta = ++ultimaCarga;
    const nombre = p.texto + (p.termino === undefined && !p.guardada ? ` · ${tema.value.trim()}` : "");
    await window.filtrosCargados; // Con red lenta tardan segundos, y sin ellos saldría sin filtrar
    if (esta !== ultimaCarga || !sigue()) return; // Ha cerrado el banco o ha tocado otra
    const habia = window.constructQuery(window.estadoBusqueda().termino) !== "";
    window.retirarAvisos();
    ponerContadores(!!p.contadores); // Antes de cambiar la búsqueda, para que solo cuente la nueva
    const ajustes = window.aplicarBusqueda(b);
    if (banco.open) banco.close();
    const { termino } = window.estadoBusqueda();
    ponerOrigen({ nombre, mia: !!p.guardada, termino, consulta: window.constructQuery(termino) });
    document.dispatchEvent(new Event("busqueda-puesta"));
    $("persistentSearchCountContainer").focus({ preventScroll: true });
    if (ajustes.length) return window.mostrarToast(`Búsqueda "${p.texto}" recuperada con cambios. ${ajustes.join(" ")}`, "aviso", 12000);
    window.mostrarToast(p.contadores
      ? "Cada filtro dirá cuántos artículos de tu tema lo cumplen. Las cifras se ocultan con el ojo."
      : `${p.guardada ? "Búsqueda" : "Pregunta"} cargada. Cambia lo que quieras y pulsa «Buscar en PubMed».${habia ? " Con ← vuelves a lo que tenías." : ""}`, undefined, 6000);
  }

  // --- La ventana ---

  function pintarAviso(noEncuentra = []) {
    const escrito = tema.value.trim(), ingles = temaEnIngles();
    let texto = "", informa = false;
    if (elegido.modo === "momentos" && escrito) {
      const deLaLista = BANCO.temas.find((t) => t.en.toLowerCase() === ingles.toLowerCase());
      if (deLaLista) {
        texto = `«${escrito}» se busca así: ${enTitulo.checked ? deLaLista.termino : ingles}`;
        informa = true;
      }
      else if (window.palabrasEnEspanol?.(escrito).length) texto = "Parece español, y PubMed busca en inglés. Escríbelo en inglés o elige uno de la lista.";
      else if (noEncuentra.length) texto = `PubMed no encuentra «${noEncuentra.join("», «")}». Revisa cómo está escrito.`;
    }
    if (aviso.textContent !== texto) aviso.textContent = texto;
    aviso.classList.toggle("banco-informa", informa);
  }

  function pintar() {
    control?.abort();
    clearTimeout(espera); // Lo que esperaba a dibujarse se dibuja ahora
    control = new AbortController();
    const { signal } = control;
    const leidas = misBusquedas(), mias = leidas ?? [];
    const { modo } = elegido, conTema = modo === "momentos", falta = conTema && !tema.value.trim();
    const hallado = modo === "areas" ? buscarEnCatalogo(buscar.value) : null;
    const grupos = GRUPOS[modo] ?? [], grupo = hallado ? undefined : grupos.find((g) => g.id === elegido[modo]);
    const epigrafe = grupo?.epigrafes?.find((e) => e.id === elegido.epigrafes[grupo.id]) ?? grupo?.epigrafes?.[0];

    $("bancoMias").hidden = modo !== "mias";
    $("bancoMiasNota").textContent = !leidas ? "No se pueden leer las búsquedas guardadas en este navegador."
      : mias.length ? "Las que has guardado en este navegador, la última primero."
        : "Aún no has guardado ninguna. Pulsa «Guardar», en «Tu búsqueda», y la tendrás aquí con sus artículos de cada día.";
    $("btn_exportar").hidden = !mias.length;
    banco.querySelector(".banco-campos").hidden = modo === "mias" && !mias.length;
    $("bancoGrupos").hidden = !grupos.length;
    $("bancoGrupos").classList.toggle("banco-capitulos", modo === "areas");
    $("bancoCatalogo").hidden = capitulo.parentElement.hidden = $("bancoTemasZona").hidden = modo !== "areas";
    capitulo.value = grupo && modo === "areas" ? grupo.id : "";
    banco.querySelectorAll("[data-modo]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.modo === modo)));
    $("bancoConTema").hidden = !conTema;
    const conSintaxis = conTema && !falta && BANCO.estrategia(temaEnIngles()) === null;
    $("bancoCasilla").hidden = !conTema || conSintaxis;
    $("bancoSintaxis").hidden = !conSintaxis;
    $("bancoGrupos").replaceChildren(...grupos.flatMap((g) => {
      const b = crear("button"), cuantas = g.preguntas.length;
      b.type = "button";
      if (modo === "areas") b.append(crear("span", g.letra, "banco-letra"));
      b.append(crear("span", g.nombre, "banco-grupo"), crear("span", cuantas, "banco-cuantas"));
      b.ariaLabel = `${g.nombre}: ${cuantas} preguntas`;
      b.dataset.grupo = g.id;
      b.setAttribute("aria-pressed", String(g === grupo));
      const bloque = BLOQUES.slice(1).find((q) => q.grupos[0] === g);
      return bloque ? [crear("p", bloque.nombre, "banco-separador"), b] : b;
    }));
    pintarEpigrafes(grupo, epigrafe);
    // La lista cambia lejos de donde se ha pulsado: quien no la ve necesita oírlo
    const donde = hallado ? `Resultados de «${buscar.value.trim()}»` : [grupo?.nombre, epigrafe?.nombre].filter(Boolean).join(", ");
    $("bancoEstado").textContent = modo === "areas" ? `${donde}: ${(hallado ?? epigrafe ?? grupo).preguntas.length} preguntas` : "";
    lista.inert = false;
    $("bancoFecha").classList.toggle("ajustado", $("bancoFecha").value !== PROPIA);
    $("bancoRevistas").classList.toggle("ajustado", $("bancoRevistas").value !== "");
    $("bancoOrden").classList.toggle("ajustado", $("bancoOrden").value !== PROPIA);
    // Plegados, tienen que decir que están cambiados: afectan a todas las preguntas
    const cambiados = $("bancoAjustes").querySelectorAll(".ajustado").length;
    $("bancoMas").querySelector("span").textContent = "Fecha, revistas y orden" + (cambiados ? ` (${cambiados} ${cambiados === 1 ? "cambiado" : "cambiados"})` : "");
    pintarAviso();
    if (modo === "areas") pintarTemas(hallado ? hallado.temas : BANCO.temas.filter((t) => t.capitulo === grupo.id), hallado);

    lista.replaceChildren(...(hallado?.preguntas ?? epigrafe?.preguntas ?? grupo?.preguntas ?? mias).map((p) => {
      const pedida = busquedaDe(p), b = window.busquedaRecuperable(pedida); // Se cuenta lo que se va a cargar
      const suyas = $("bancoRevistas").value && !b.filtros.includes($("bancoRevistas").value) && "conserva sus revistas";
      const lleva = [p.guardada && recortado(sinNotas(b.termino)), loQueLleva(b), suyas].filter(Boolean).join(" · ");
      const fila = crear("li"), boton = crear("button", "", "banco-pregunta"), cifra = crear("span", falta ? "" : "…", "banco-cifra banco-pendiente");
      boton.type = "button";
      boton.dataset.pregunta = p.id;
      boton.append(crear("span", p.texto, "banco-texto"), crear("span", p.guardada ? "Abrir aquí" : "Usar pregunta", "banco-ajustar"), crear("span", lleva, "banco-lleva"));
      if (p.contadores) boton.lastChild.append(" · ", crear("strong", "compara filtros"));
      const mesh = p.termino ? descriptores(p.termino) : [];
      if (mesh.length) boton.querySelector(".banco-lleva").append("\u2003", crear("span", "MeSH: " + mesh.join(" · "), "banco-mesh"));
      boton.addEventListener("click", () => {
        if (!falta) return cargar(p, pedida, () => banco.open && !signal.aborted); // Si ha cambiado de lista, ya no la quiere
        aviso.textContent = "Escribe antes tu tema.";
        tema.focus();
      });
      fila.append(boton, cifra);
      if (p.guardada) fila.append(botonBorrar(p));
      if (falta) cifra.classList.remove("banco-pendiente");
      // La salida a PubMed no espera a la cifra ni depende de ella
      const enlace = crear("a", "", "banco-cifra banco-pendiente"), rotulo = crear("span", "Abrir en PubMed");
      enlace.append(rotulo, Object.assign(crear("i", "", "fas fa-arrow-up-right-from-square"), { ariaHidden: "true" }));
      Object.assign(enlace, { target: "_blank", rel: "noopener", ariaLabel: `Abrir en PubMed «${p.texto}»` });
      if (!falta) window.filtrosCargados.then(() => {
        if (signal.aborted || !consultaDe(b) || window.filtrosNoAplicados(new Set(b.filtros)).length) return;
        enlace.href = window.urlPubMed(consultaDe(b), b.orden);
        cifra.replaceWith(enlace);
      });
      if (!falta) contar(b, signal).then((r) => {
        if (r === null || signal.aborted) return;
        cifra.classList.remove("banco-pendiente");
        enlace.classList.remove("banco-pendiente");
        // Con una palabra que no encuentra, PubMed da cero o cuenta el resto: ninguna es la cifra de la búsqueda.
        const palabras = llano(b.termino);
        const perdidas = (r.errores ?? []).map((e) => e.replace(/^\w+: /, "")).filter((e) => palabras.includes(llano(e)));
        if (typeof r === "string" || perdidas.length) {
          cifra.textContent = typeof r === "string" ? r : "Sin cifra";
          rotulo.textContent = "Sin cifra: abrir"; // PubMed puede abrirse aunque su recuento falle
        } else {
          rotulo.textContent = articulos(r.count);
          enlace.ariaLabel = `${articulos(r.count)}: abrir en PubMed «${p.texto}»`;
        }
        if (perdidas.length && conTema) pintarAviso(perdidas);
        else if (perdidas.length) boton.append(crear("span", `PubMed no encuentra «${perdidas.join("», «")}»`, "banco-perdidas"));
      });
      return fila;
    }));
  }

  // La frase del apartado y, si se divide, sus epígrafes: se ve uno cada vez.
  function pintarEpigrafes(grupo, epigrafe) {
    $("bancoAyuda").textContent = grupo?.ayuda ?? "";
    $("bancoAyudaEpigrafe").textContent = epigrafe?.ayuda ?? "";
    $("bancoEpigrafes").hidden = !epigrafe;
    $("bancoEpigrafes").ariaLabel = grupo?.nombre ?? "";
    $("bancoEpigrafes").replaceChildren(...(grupo?.epigrafes ?? []).map((e) => {
      const b = crear("button");
      b.type = "button";
      b.append(e.nombre + " ", crear("span", e.preguntas.length, "banco-cuantas"));
      b.ariaLabel = `${e.nombre}: ${e.preguntas.length} preguntas`;
      b.dataset.epigrafe = e.id;
      b.setAttribute("aria-pressed", String(e === epigrafe));
      return b;
    }));
  }

  function botonBorrar({ texto }) {
    const b = crear("button", "", "banco-borrar");
    Object.assign(b, { type: "button", title: "Borrar", ariaLabel: `Borrar «${texto}»` });
    b.append(Object.assign(crear("i", "", "fas fa-trash-alt"), { ariaHidden: "true" }));
    b.addEventListener("click", () => {
      if (!confirm(`¿Borrar «${texto}»? No se puede deshacer.`)) return;
      const guardadas = window.obtenerBúsquedasGuardadas();
      delete guardadas[texto];
      window.guardarBúsquedasGuardadas(guardadas);
      pintar();
      banco.querySelector('[data-modo="mias"]').focus();
    });
    return b;
  }

  // Los temas del capítulo, o los que casan con lo buscado: cada uno abre las preguntas generales con él.
  function pintarTemas(temas, buscando) {
    const zona = $("bancoTemasZona"), escrito = buscar.value.trim();
    const chips = temas.map((t) => [t.es, t.es]);
    if (buscando) chips.push([`Usar «${recortado(escrito)}» como tema mío`, escrito]);
    zona.hidden = !chips.length;
    $("bancoTemasTitulo").textContent = buscando && !buscando.preguntas.length
      ? (temas.length ? "Ninguna pregunta ya hecha. Elige un tema y verás las generales:" : "Nada con esas palabras en el banco.")
      : "¿No está tu pregunta? Elige un tema y verás las generales:";
    $("bancoTemasLista").replaceChildren(...chips.map(([texto, valor]) => {
      const b = crear("button", texto);
      b.type = "button";
      b.dataset.tema = valor;
      return b;
    }));
  }

  function abrir() {
    // Lo que haya escrito el usuario en la caja pasa a ser el tema; lo que puso el banco, no.
    const escrito = sinNotas(window.estadoBusqueda().termino);
    if (escrito && !origen) {
      tema.value = escrito;
      elegido.modo = "momentos";
    }
    pintar();
    banco.showModal();
  }

  $("bancoFecha").append(...[["La de cada una", PROPIA], ...[...$("dateRange").options].map((o) => [o.value ? o.textContent.trim() : "Sin límite", o.value])]
    .map(([texto, valor]) => new Option(texto, valor)));
  $("bancoOrden").append(new Option("El de cada una", PROPIA), ...[...$("sortMode").options].map((o) => new Option(o.textContent, o.value)));
  $("bancoRevistas").append(new Option("Las de cada una", ""), ...[...document.querySelectorAll(".filter-button.journals")]
    .map((b) => new Option(sinEmoji(window.etiquetaFiltro(b.dataset.type)), b.dataset.type)));
  $("bancoTemas").append(...BANCO.temas.map((t) => Object.assign(document.createElement("option"), { value: t.en, label: t.es })));

  capitulo.append(Object.assign(new Option("Resultados de lo buscado", ""), { hidden: true }), ...BLOQUES.map(({ nombre, grupos }) => {
    const bloque = Object.assign(crear("optgroup"), { label: nombre });
    bloque.append(...grupos.map((g) => new Option(g.letra ? `${g.letra} · ${g.nombre}` : g.nombre, g.id)));
    return bloque;
  }));

  // Un cuadro de la página queda debajo del banco abierto: se cierra el banco y se vuelve a él al terminar
  function pasarA(cuadro, origen) {
    banco.close();
    cuadro.querySelector("input, .modal-confirm").focus(); // Al cerrar el banco, el foco vuelve a su botón
    const vigia = new MutationObserver(() => {
      if (cuadro.classList.contains("show")) return;
      vigia.disconnect();
      setTimeout(() => { // En el acto, el mismo Escape que cierra el cuadro cerraría también el banco
        pintar();
        banco.showModal();
        (origen.hidden ? banco.querySelector('[aria-pressed="true"]') : origen).focus();
      });
    });
    vigia.observe(cuadro, { attributes: true, attributeFilter: ["class"] });
  }

  // El teclado del iPhone no encoge la página, la tapa: el banco se ajusta a lo que queda a la vista
  const visible = window.visualViewport;
  function segunTeclado() {
    const conTeclado = visible.height * visible.scale < innerHeight - 120; // Ampliar con los dedos no cuenta
    for (const [nombre, valor] of [["--banco-alto", visible.height], ["--banco-arriba", visible.offsetTop]]) {
      if (conTeclado && visible.scale === 1) banco.style.setProperty(nombre, valor + "px");
      else banco.style.removeProperty(nombre);
    }
  }
  visible?.addEventListener("resize", segunTeclado);
  visible?.addEventListener("scroll", segunTeclado);

  // En pantallas estrechas, los tres ajustes se pliegan: lo primero son las preguntas
  $("bancoMas").addEventListener("click", () => {
    const abierto = $("bancoMas").getAttribute("aria-expanded") !== "true";
    $("bancoMas").setAttribute("aria-expanded", String(abierto));
    $("bancoAjustes").classList.toggle("abierto", abierto);
  });
  $("btn_banco").addEventListener("click", abrir);
  $("btn_recuperar").addEventListener("click", () => {
    elegido.modo = "mias";
    pintar();
    banco.showModal();
  });
  // Los dos primeros los abre la página
  $("btn_exportar").addEventListener("click", (e) => pasarA($("modalExportarFondo"), e.currentTarget));
  $("btn_importar").addEventListener("click", (e) => pasarA($("modalImportarFondo"), e.currentTarget));
  $("bancoClave").addEventListener("click", (e) => {
    $("btnApiConfig").click();
    pasarA($("modalApiKeyFondo"), e.currentTarget);
  });
  banco.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (e.target === banco || b?.id === "bancoCerrar") return banco.close(); // Fuera del cuadro o en la equis
    if (b?.dataset.modo) elegido.modo = b.dataset.modo;
    else if (b?.dataset.tema) {
      tema.value = b.dataset.tema;
      elegido.modo = "momentos";
    } else if (b?.dataset.grupo) {
      elegido[elegido.modo] = b.dataset.grupo;
      if (elegido.modo === "areas") buscar.value = ""; // Elegir capítulo sale de lo buscado
    } else if (b?.dataset.epigrafe) {
      elegido.epigrafes[elegido.areas] = b.dataset.epigrafe;
      buscar.value = ""; // Lo que se estuviera escribiendo lo haría desaparecer
    } else return;
    pintar();
    if (b.dataset.tema) {
      banco.querySelectorAll(".banco-cuerpo, .banco-zona").forEach((z) => { z.scrollTop = 0; }); // En el móvil se desplaza la zona
      banco.querySelector('[data-modo="momentos"]').focus();
    }
    if (b.dataset.grupo) banco.querySelector(`[data-grupo="${b.dataset.grupo}"]`).focus(); // Se ha vuelto a dibujar
    if (b.dataset.epigrafe) banco.querySelector(`[data-epigrafe="${b.dataset.epigrafe}"]`).focus();
  });
  // Cerrarlo también descarta la pregunta que estuviera esperando a los filtros
  banco.addEventListener("close", () => {
    if (banco.open) return; // El aviso llega tarde: ya se ha reabierto, y lo anterior lo anuló pintar()
    ultimaCarga++;
    control?.abort();
    clearTimeout(espera);
  });
  banco.addEventListener("change", (e) => {
    if (e.target === tema || e.target === buscar) return;
    if (e.target === capitulo) {
      elegido.areas = capitulo.value;
      buscar.value = "";
    }
    pintar();
  });
  [tema, buscar].forEach((campo) => campo.addEventListener("input", () => {
    clearTimeout(espera);
    control?.abort(); // Las cifras de lo anterior no pueden llegar junto a lo nuevo
    if (campo === tema) lista.inert = true; // Ni sus filas abrir el tema de antes
    espera = setTimeout(pintar, ESPERA_AL_ESCRIBIR_MS);
  }));
  // Al volver atrás no se recuentan los 120 filtros de una pregunta «compara filtros»
  document.addEventListener("busqueda-recuperada", () => {
    ponerContadores(false);
    window.retirarAvisos(); // «Pregunta cargada» ya no habla de lo que se ve
  });

  // --- Los ejemplos: a la vista solo mientras no haya nada que perder ---

  const cifras = BANCO.ejemplos.map((id) => {
    const p = PREGUNTAS.find((q) => q.id === id), b = busquedaTalCual(p);
    const boton = crear("button", "", ""), cifra = crear("span");
    boton.type = "button";
    boton.dataset.ejemplo = id;
    boton.title = loQueLleva(b);
    boton.append(crear("span", p.texto), cifra);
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
      if (r?.count) cifra.textContent = articulos(r.count); // Sin cifra, el ejemplo sirve igual
    }));
  }

  function alCambiar(e) {
    // Con otros términos, o sin nada, ya no es esa pregunta; con otros filtros, es la misma, modificada
    if (origen && (!e.detail.consulta || window.estadoBusqueda().termino !== origen.termino)) origen = null;
    pintarOrigen();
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
