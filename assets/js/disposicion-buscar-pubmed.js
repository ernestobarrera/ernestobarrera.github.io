/**
 * Lo que ordena la pantalla de buscar-pubmed.html, sin tocar qué se busca:
 *   1. la consulta literal, plegada, con su botón de copiar;
 *   2. los grupos de filtros que se pliegan y el buscador de revistas;
 *   3. las fichas de los filtros: con «Detalles de los filtros» puesto, pulsar uno enseña qué busca y de dónde
 *      sale en vez de activarlo. Así funciona igual con ratón, con el dedo y con el teclado;
 *   4. en pantallas estrechas, la barra de abajo con la cifra y «Buscar», mientras el botón de arriba no se vea.
 *
 * Los filtros plegados o que no casan con lo buscado se ocultan, nunca se quitan del documento: de sus botones
 * salen los nombres y lo que se puede recuperar de un enlace o de una búsqueda guardada.
 */
document.addEventListener("DOMContentLoaded", function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const ESTRECHA = matchMedia("(max-width: 900px)");
  const sinTildes = (t) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
  const comportamiento = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");

  // --- 1. La consulta ---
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

  // --- 2. Grupos y revistas ---
  function plegar(boton, abierto) {
    boton.setAttribute("aria-expanded", String(abierto));
    $(boton.getAttribute("aria-controls")).hidden = !abierto;
  }
  const grupos = [...document.querySelectorAll(".grupo-plegar")];
  grupos.forEach((b) => b.addEventListener("click", () => plegar(b, b.getAttribute("aria-expanded") !== "true")));
  // En el móvil empieza abierto solo el primero. Al girarlo o ensanchar la ventana, se abren todos menos revistas.
  function segunAncho() {
    grupos.filter((b) => b.getAttribute("aria-controls") !== "grupo-journals")
      .forEach((b, i) => plegar(b, !ESTRECHA.matches || i === 0));
  }
  segunAncho();
  ESTRECHA.addEventListener("change", segunAncho);

  const revistas = [...document.querySelectorAll(".filter-button.journals")];
  const buscador = $("buscarRevistas");
  function buscarRevistas() {
    const pedido = sinTildes(buscador.value);
    let vistas = 0;
    revistas.forEach((b) => {
      // Las elegidas siguen a la vista: si no, no se podrían quitar
      b.hidden = !!pedido && !b.classList.contains("active") && !sinTildes(b.textContent).includes(pedido);
      if (!b.hidden) vistas++;
    });
    $("revistasNada").textContent = vistas ? "" : "Ninguna especialidad con ese nombre.";
  }
  buscador.addEventListener("input", buscarRevistas);
  // Limpiar o cargar otra búsqueda no puede dejar escondida una revista recién elegida
  document.addEventListener("consulta-cambiada", buscarRevistas);

  // --- 3. Fichas ---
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

  // --- 4. Barra de abajo ---
  const barra = $("barraMovil"), principal = $("searchButton"), caja = $("searchTerm");
  const cifra = $("persistentSearchCountText"), filtros = $("filterCount");
  let escribiendo = false;
  // Se mide en el momento y no se guarda: el observador puede entregar varios avisos juntos y quedarse con uno viejo
  const principalALaVista = () => { const r = principal.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };

  function pintarBarra() {
    $("barraCifra").textContent = cifra.textContent;
    const n = Number(filtros.textContent) || 0;
    $("barraFiltros").textContent = !$("filtrosNoAplicados").hidden ? "⚠ Falta un filtro" : n === 0 ? "Sin filtros" : n === 1 ? "1 filtro" : `${n} filtros`;
    const visible = ESTRECHA.matches && !escribiendo && !principalALaVista()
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
  ESTRECHA.addEventListener("change", pintarBarra);
  // Con el teclado del móvil abierto, la barra taparía lo poco que queda de pantalla
  const esCampo = (el) => el?.matches?.("textarea, select, input:not([type=radio]):not([type=checkbox])");
  document.addEventListener("focusin", (e) => { escribiendo = esCampo(e.target); pintarBarra(); });
  document.addEventListener("focusout", () => { escribiendo = false; pintarBarra(); });

  $("barraBuscar").addEventListener("click", () => window.hacerBusqueda());
  $("barraResumen").addEventListener("click", () => {
    caja.closest(".search-box").scrollIntoView({ block: "start", behavior: comportamiento() });
    $("persistentSearchCountContainer").focus({ preventScroll: true }); // La frase se oculta si solo hay términos
  });

  pintarConsulta();
  pintarBarra();
});
