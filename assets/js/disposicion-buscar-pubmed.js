/**
 * Lo que ordena la pantalla de buscar-pubmed.html, sin tocar qué se busca:
 *   1. las vistas de las pantallas estrechas. Los tres pasos están siempre en el documento: en las anchas se ven
 *      juntos y en las estrechas, uno cada vez, que elige la barra de abajo (<body data-vista>);
 *   2. la consulta literal, plegada, con su botón de copiar;
 *   3. los grupos de filtros que se pliegan y el buscador, uno para todos los filtros y las revistas;
 *   4. las fichas de los filtros: con «Detalles de los filtros» puesto, pulsar uno enseña qué busca y de dónde
 *      sale en vez de activarlo. Así funciona igual con ratón, con el dedo y con el teclado;
 *   5. en pantallas estrechas, la cifra y «Buscar» sobre la barra, mientras el botón del paso 3 no se vea.
 *
 * Lo que no toca ver se oculta, nunca se quita del documento: de los botones de los filtros salen los nombres y
 * lo que se puede recuperar de un enlace o de una búsqueda guardada. Quien lleve el foco a algo de otro paso
 * llama antes a window.verEnSuVista(elemento).
 */
// Recién publicada una versión, el navegador puede juntar la página de antes, que guarda diez minutos, con los
// scripts nuevos. Si la edición de la página no es la de este script, se recarga una vez: recargar pide la página al
// servidor. Las dos marcas las escribe scripts/buscar-pubmed-pwa.mjs.
(function () {
  const EDICION = "2750964574";
  if (document.body.dataset.edicion === EDICION) return;
  try {
    if (sessionStorage.getItem("buscar-pubmed:recarga") === EDICION) return; // Ya se ha intentado
    sessionStorage.setItem("buscar-pubmed:recarga", EDICION);
  } catch { return; } // Sin poder apuntarlo, podría recargarse sin fin
  location.reload();
})();

document.addEventListener("DOMContentLoaded", function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const caja = $("searchTerm");
  const ESTRECHA = matchMedia("(max-width: 900px)");
  const sinTildes = (t) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

  // --- 1. Vistas ---
  const pestanas = [...document.querySelectorAll("#vistas [data-ir]")];
  const alturas = {}; // Cada vista vuelve a donde se dejó, como en cualquier aplicación
  const vistaActual = () => document.body.dataset.vista;

  function irA(vista, { arriba = false } = {}) {
    const antes = vistaActual();
    if (antes !== vista) {
      alturas[antes] = scrollY;
      document.body.dataset.vista = vista;
    }
    pestanas.forEach((b) => (b.dataset.ir === vista ? b.setAttribute("aria-current", "true") : b.removeAttribute("aria-current")));
    if (ESTRECHA.matches && (arriba || antes !== vista)) scrollTo({ top: arriba ? 0 : alturas[vista] ?? 0, behavior: "instant" });
    medirConsulta(); // Oculta no se podía medir
    pintarBarra();
  }
  window.verEnSuVista = (el) => {
    const suya = el?.closest?.("[data-vista-de]")?.dataset.vistaDe;
    if (suya && suya !== vistaActual()) irA(suya);
  };
  // Al título del paso: lo que se ha pulsado puede haber desaparecido y, con el teclado, se sigue leyendo desde ahí
  const TITULOS = { tema: "tituloTema", filtros: "tituloFiltros", resultado: "tituloResultado", mas: "ajustes" };
  Object.values(TITULOS).forEach((id) => { $(id).tabIndex = -1; });
  window.enfocarPaso = (vista) => $(TITULOS[vista]).focus({ preventScroll: true });
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-ir]");
    if (!b) return;
    irA(b.dataset.ir, { arriba: b.dataset.ir === vistaActual() }); // Pulsar la que ya está sube al principio
    if (e.detail === 0 || !pestanas.includes(b)) window.enfocarPaso(b.dataset.ir); // detail 0: con el teclado
  });
  $("vistasBanco").addEventListener("click", () => $("btn_banco").click());
  $("ajusteGuia").addEventListener("click", () => $("startTutorialBtn").click());

  // Dos piezas cambian de sitio, no solo de aspecto, para que el orden de lectura sea el que se ve: las flechas
  // con «Limpiar» van a la barra de la app, a mano en todas las vistas, y el análisis, detrás del paso 3.
  const historial = $("historial"), analisis = $("analisisPanel");
  function colocarPiezas() {
    if (ESTRECHA.matches) {
      $("appAcciones").prepend(historial);
      $("pasoResultado").after(analisis);
    } else {
      $("pasoResultado").querySelector(".paso-cabecera").append(historial);
      $("vistaFiltros").before(analisis);
    }
  }

  // Lo que llega hecho (un enlace, una pregunta del banco, una guardada, una recarga) se enseña en el paso 3
  document.addEventListener("busqueda-puesta", () => irA("resultado", { arriba: true }));

  // --- 2. La consulta ---
  const consulta = $("consulta"), texto = $("finalQuery"), verEntera = $("btn_ver_consulta");

  function medirConsulta() {
    const abierta = verEntera.getAttribute("aria-expanded") === "true";
    if (!abierta) verEntera.hidden = texto.scrollHeight <= texto.clientHeight + 2;
  }
  function abrirConsulta(abierta) {
    texto.classList.toggle("abierta", abierta);
    verEntera.setAttribute("aria-expanded", String(abierta));
    verEntera.textContent = abierta ? "Ver menos" : "Ver entera";
    medirConsulta();
  }
  function pintarConsulta() {
    consulta.hidden = !texto.textContent;
    $("resultadoVacio").hidden = !!texto.textContent;
    document.body.classList.toggle("sin-busqueda", !texto.textContent && !window.estadoBusqueda().activos.size);
    $("pasoTema").classList.toggle("hecho", !!caja.value.trim());
    const { activos, fecha, trending } = window.estadoBusqueda(), conFiltros = activos.size > 0 || !!fecha || trending; // Lo que cuenta #filterCount
    $("vistaFiltros").classList.toggle("hecho", conFiltros);
    $("quitarFiltros").hidden = !conFiltros;
    $("filtrosOpcional").hidden = conFiltros;
    medirConsulta();
  }
  verEntera.addEventListener("click", () => abrirConsulta(verEntera.getAttribute("aria-expanded") !== "true"));
  new ResizeObserver(medirConsulta).observe(texto);
  document.addEventListener("consulta-cambiada", pintarConsulta);

  $("btn_copiar_consulta").addEventListener("click", async function () {
    const rotulo = this.querySelector("span");
    try {
      await navigator.clipboard.writeText(texto.textContent);
    } catch {
      abrirConsulta(true);
      getSelection().selectAllChildren(texto);
      window.mostrarToast("El navegador no ha dejado copiar. La consulta está seleccionada: cópiala tú.", "aviso", 7000);
      return;
    }
    rotulo.textContent = "Copiada";
    clearTimeout(this.vuelta);
    this.vuelta = setTimeout(() => { rotulo.textContent = "Copiar consulta"; }, 2500);
    window.mostrarToast("Consulta copiada entera, lista para pegar en PubMed o en la metodología de un trabajo.", undefined, 5000);
  });

  // --- 3. Grupos y buscador ---
  function plegar(boton, abierto) {
    boton.setAttribute("aria-expanded", String(abierto));
    $(boton.getAttribute("aria-controls")).hidden = !abierto;
  }
  const abierto = (b) => b.getAttribute("aria-expanded") === "true";
  const grupos = [...document.querySelectorAll(".grupo-plegar")];
  grupos.forEach((b) => b.addEventListener("click", () => plegar(b, !abierto(b))));
  // En el móvil empieza abierto solo el primero. Al girarlo o ensanchar la ventana, se abren todos menos revistas.
  function segunAncho() {
    colocarPiezas();
    buscador.value = "";
    buscarFiltros();
    grupos.filter((b) => b.getAttribute("aria-controls") !== "grupo-journals")
      .forEach((b, i) => plegar(b, !ESTRECHA.matches || i === 0));
  }

  // Lo que no está en el nombre del filtro y es como lo buscaría un médico. Solo ayuda a encontrar el botón: no
  // cambia qué busca.
  const OTROS_NOMBRES = {
    gpc: "gpc recomendaciones consenso guidelines", metaanalysis: "cochrane systematic review", mbe: "medicina basada en la evidencia",
    treatment: "terapia ensayos clinicos eca intervencion", diagnosis: "pruebas sensibilidad", etiology: "causas riesgo daño",
    prognosis: "evolucion", drugs_ae: "farmacos seguridad reacciones adversas", geriatrics: "mayores ancianos", pediatrics: "niños infancia adolescentes",
    primary: "medicina de familia ap", ai: "inteligencia artificial chatgpt llm", economic: "costes coste-efectividad", ocde: "paises ricos",
    deprescription: "retirar medicacion polimedicados", jnl_primary_health_care: "medicina de familia", jnl_nutrition_science: "dieta",
    jnl_otolaryngology: "orl", jnl_gastroenterology_hepatology: "higado", jnl_orthopedic_medicine_surgery: "traumatologia",
    jnl_gerontology_geriatric_medicine: "mayores ancianos",
  };
  const fichero = [...document.querySelectorAll(".filter-button")].map((boton) => {
    const base = boton.dataset.base ?? boton.dataset.type;
    const nombre = (boton.querySelector(".filtro-nombre") ?? boton).textContent;
    return { boton, seccion: boton.closest(".filter-category"), texto: sinTildes(nombre + " " + (OTROS_NOMBRES[base] ?? "")) };
  });
  const buscador = $("buscarFiltros");
  let antesDeBuscar = null; // Qué grupos estaban abiertos: al borrar lo buscado, vuelven a estar igual
  function buscarFiltros() {
    const pedido = sinTildes(buscador.value), conVista = new Set();
    let hallados = 0;
    fichero.forEach(({ boton, seccion, texto }) => {
      const casa = !pedido || pedido.split(/\s+/).every((p) => texto.includes(p));
      // Los elegidos siguen a la vista: si no, no se podrían quitar
      boton.hidden = !casa && !boton.classList.contains("active");
      if (casa) hallados++;
      if (!boton.hidden) conVista.add(seccion);
    });
    document.querySelectorAll(".filter-category").forEach((s) => { s.hidden = !conVista.has(s); });
    $("filtrosNada").textContent = hallados ? "" : "Ningún filtro ni especialidad con ese nombre.";
    if (pedido) {
      antesDeBuscar ??= grupos.map(abierto);
      grupos.forEach((b) => plegar(b, true));
    } else if (antesDeBuscar) {
      grupos.forEach((b, i) => plegar(b, antesDeBuscar[i]));
      antesDeBuscar = null;
    }
  }
  // Vuelve a la búsqueda amplia sin perder el tema ni el orden. Quita todo lo que cuenta el número que tiene al lado,
  // también la fecha y Trending. Es un paso: con Atrás se recuperan
  $("quitarFiltros").addEventListener("click", () => {
    window.aplicarBusqueda({ ...window.busquedaEnPantalla(), filtros: [], fecha: "", trending: false, operadores: {}, huella: "" });
    buscador.focus({ preventScroll: true }); // Este botón desaparece
  });
  buscador.addEventListener("input", buscarFiltros);
  // Limpiar o cargar otra búsqueda no puede dejar escondido un filtro recién elegido
  document.addEventListener("consulta-cambiada", () => { if (buscador.value) buscarFiltros(); });

  // --- 4. Fichas ---
  const ficha = $("fichaFiltro"), modo = $("infoModeToggle"), aviso = $("modoDetalles");
  let enFicha = null, radioEnFicha = null;
  const puesto = (btn) => btn.classList.contains("active");

  function ponerModo(activo) {
    modo.setAttribute("aria-pressed", String(activo));
    document.body.classList.toggle("modo-detalles", activo);
    aviso.hidden = !activo;
    aviso.textContent = activo ? "Pulsa un filtro para ver qué busca y de dónde sale: no se añadirá a tu búsqueda. Vuelve a pulsar «Detalles de los filtros» para terminar." : "";
  }
  modo.addEventListener("click", () => ponerModo(modo.getAttribute("aria-pressed") !== "true"));

  // «radio» es la versión que se mira: la pulsada o, si se ha pulsado el nombre, la que marca el botón
  function abrirFicha(btn, radio) {
    const id = btn.id === "btn_trending" ? "trending" : radio ? window.idDeVersion(btn, radio.value) : btn.dataset.type;
    enFicha = btn;
    radioEnFicha = radio;
    $("fichaTitulo").textContent = id === "trending" ? "Trending · PubMed" : window.etiquetaFiltro(id);
    // El texto sale de los metadatos de pubmed-filters, del propio sitio, y de las notas de la página
    $("fichaTexto").innerHTML = window.filterTooltips?.[id] || "Este filtro no trae ficha. Su contenido completo está en la consulta cuando lo activas.";
    // Por lo que hay en la búsqueda y no por radio.checked: durante la pulsación, el navegador ya lo da por marcado
    $("fichaUsar").textContent = !puesto(btn) ? "Añadir a mi búsqueda" : radio && !window.estadoBusqueda().activos.has(id) ? "Cambiar a esta versión" : "Quitar de mi búsqueda";
    ficha.showModal();
  }
  // En captura y solo con pulsaciones de verdad: las que lanza el código (el banco, la ×) siguen su camino
  document.addEventListener("click", function (e) {
    if (!e.isTrusted || modo.getAttribute("aria-pressed") !== "true") return;
    const btn = e.target.closest(".filter-button, #btn_trending");
    if (!btn) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    abrirFicha(btn, e.target.closest(".versions-toggle label")?.querySelector("input") ?? btn.querySelector('input[type="radio"]:checked'));
  }, true);
  $("fichaUsar").addEventListener("click", () => {
    ficha.close();
    const cambiaVersion = radioEnFicha && !radioEnFicha.checked, estaba = puesto(enFicha);
    if (cambiaVersion) {
      radioEnFicha.checked = true;
      radioEnFicha.dispatchEvent(new Event("change", { bubbles: true }));
    }
    if (!cambiaVersion || !estaba) enFicha.click();
  });
  $("fichaCerrar").addEventListener("click", () => ficha.close());
  ficha.addEventListener("click", (e) => { if (e.target === ficha) ficha.close(); }); // Fuera del recuadro
  ficha.addEventListener("close", () => (enFicha?.querySelector(".filtro-nombre") ?? enFicha)?.focus({ preventScroll: true }));

  // --- 5. Barra de abajo ---
  const barra = $("barraMovil"), principal = $("searchButton");
  const cifra = $("persistentSearchCountText"), filtros = $("filterCount");
  let escribiendo = false;
  // Se mide en el momento y no se guarda: el observador puede entregar varios avisos juntos y quedarse con uno viejo
  const principalALaVista = () => { const r = principal.getBoundingClientRect(); return r.height > 0 && r.bottom > 0 && r.top < innerHeight - $("vistas").offsetHeight; };

  function pintarBarra() {
    $("barraCifra").textContent = cifra.textContent;
    const n = Number(filtros.textContent) || 0;
    $("vistasFiltros").textContent = n;
    $("vistasFiltros").hidden = !n;
    // Con sus nombres: si la cifra cambia, se ve por qué sin salir de los filtros
    const { activos, fecha, trending } = window.estadoBusqueda();
    const nombres = [...[...activos].map(window.etiquetaFiltro).reverse(), fecha && $("dateRange").selectedOptions[0].textContent.trim().toLowerCase(), trending && "Trending"]
      .filter(Boolean).join(", ");
    $("barraFiltros").textContent = !$("filtrosNoAplicados").hidden ? "⚠ Falta un filtro"
      : n === 0 ? "Sin filtros" : (n === 1 ? "1 filtro" : `${n} filtros`) + (nombres ? ": " + nombres : "");
    const visible = ESTRECHA.matches && !escribiendo && vistaActual() !== "mas" && !document.body.classList.contains("sin-busqueda") && !principalALaVista()
      && !document.querySelector("dialog[open], .modal-backdrop.show, .guia");
    barra.hidden = !visible;
    document.body.classList.toggle("con-barra", visible);
  }
  new IntersectionObserver(pintarBarra).observe(principal);
  new MutationObserver(pintarBarra).observe(cifra, { childList: true, characterData: true, subtree: true });
  new MutationObserver(pintarBarra).observe(filtros, { childList: true, characterData: true, subtree: true });
  // Diálogos, ventanas y guía se abren desde muchos sitios: se mira el documento y no cada botón
  new MutationObserver(pintarBarra).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"], childList: false });
  document.querySelectorAll(".modal-backdrop").forEach((m) => new MutationObserver(pintarBarra).observe(m, { attributes: true, attributeFilter: ["class"] }));
  document.addEventListener("guia-cambiada", pintarBarra);
  addEventListener("scroll", pintarBarra, { passive: true });
  ESTRECHA.addEventListener("change", () => { segunAncho(); pintarBarra(); });
  // Con el teclado del móvil abierto, la barra taparía lo poco que queda de pantalla
  const esCampo = (el) => el?.matches?.("textarea, select, input:not([type=radio]):not([type=checkbox])");
  document.addEventListener("focusin", (e) => { escribiendo = esCampo(e.target); pintarBarra(); });
  document.addEventListener("focusout", () => { escribiendo = false; pintarBarra(); });

  $("barraBuscar").addEventListener("click", () => window.hacerBusqueda());
  $("barraResumen").addEventListener("click", () => {
    irA("resultado", { arriba: true });
    $("persistentSearchCountContainer").focus({ preventScroll: true }); // La frase se oculta si solo hay términos
  });
  document.addEventListener("consulta-cambiada", pintarBarra);

  segunAncho();
  pintarConsulta();
  irA(vistaActual());
});
