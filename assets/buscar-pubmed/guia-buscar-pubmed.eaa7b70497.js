/**
 * Guía rápida de buscar-pubmed.html: cinco pasos sobre la página de verdad, con la cifra moviéndose.
 *
 * Solo se abre desde su botón. Con la pantalla vacía enseña con una búsqueda de ejemplo, que al salir se quita
 * salvo que se pida seguir con ella; mientras tanto el historial está en pausa, así que no deja pasos ni
 * cambia la dirección. Si ya hay una búsqueda empezada no la toca: explica los mismos pasos sobre ella.
 *
 * En pantallas anchas es un recuadro junto a lo que explica; en estrechas, una hoja abajo. Lo señalado se puede
 * usar. El detalle que no cabe aquí está en «Cómo funciona».
 */
document.addEventListener("DOMContentLoaded", function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const EJEMPLO = { termino: "heart failure", filtro: "metaanalysis" };
  const ESTRECHA = matchMedia("(max-width: 900px)");
  const crear = (etiqueta, texto, clase) => Object.assign(document.createElement(etiqueta), { textContent: texto ?? "", className: clase ?? "" });
  const boton = $("startTutorialBtn"), caja = $("searchTerm"), cifra = $("persistentSearchCountText");
  const filtroDeEjemplo = () => document.querySelector(`.filter-button[data-type="${EJEMPLO.filtro}"]`);
  const puesto = () => window.estadoBusqueda().activos.has(EJEMPLO.filtro);
  const conCifra = () => (/^[\d.]+ /.test(cifra.textContent) ? cifra.textContent.split(" ")[0] : "");

  let guia, foco, paso = 0, conEjemplo = false, previa, sinFiltro = "", buscado = "", vigila, cuadro;

  const deTantosATantos = () => (conEjemplo && puesto() && sinFiltro && conCifra() && conCifra() !== sinFiltro
    ? `De ${sinFiltro} artículos a ${conCifra()}.` : "");

  const PASOS = [
    {
      en: () => caja,
      titulo: "Escribe tu tema, en inglés",
      texto: () => (conEjemplo ? `Para verlo en marcha hemos puesto «${EJEMPLO.termino}». Al terminar lo quitamos.` : "La cifra de debajo dice cuántos artículos recupera, ya con tus filtros."),
      dato: () => (conEjemplo && !puesto() && conCifra() ? `${conCifra()} artículos: demasiados para leerlos.` : ""),
      alEntrar() { if (conEjemplo && !caja.value) escribir(EJEMPLO.termino); },
    },
    {
      en: filtroDeEjemplo,
      titulo: "Elige qué tipo de artículos quieres",
      texto: () => (conEjemplo
        ? `Pulsa «${window.etiquetaFiltro(EJEMPLO.filtro)}», o «Siguiente» y lo ponemos nosotros.`
        : "Dentro de un grupo los filtros se suman; entre grupos se cruzan. S es más amplio; E, más preciso."),
      dato: deTantosATantos,
      alEntrar() {
        const buscador = $("buscarFiltros"); // Con otra cosa buscada, el filtro que se señala no está a la vista
        if (buscador.value) { buscado = buscador.value; buscarFiltro(""); }
        const plegar = document.querySelector('[aria-controls="grupo-methodology"]');
        if (plegar.getAttribute("aria-expanded") !== "true") plegar.click();
      },
      alSeguir() { if (conEjemplo && !puesto()) filtroDeEjemplo().click(); },
    },
    {
      en: () => ($("fraseBusqueda").hidden ? caja : $("fraseBusqueda")),
      titulo: "Comprueba lo que vas a buscar",
      texto: () => "La página lo dice en español, y cada filtro se quita con su ×. Un poco más abajo está la consulta literal, con su botón para copiarla.",
      dato: deTantosATantos,
    },
    {
      en: () => $("searchButton"),
      titulo: "Ábrelo en PubMed",
      texto: () => "«Buscar en PubMed» abre los artículos en otra pestaña. Encima limitas la fecha y eliges el orden. Con «Analizar resultados», debajo, ves antes qué tipos de estudio hay y qué dejan fuera tus filtros.",
    },
    {
      en: () => $("btn_banco"),
      titulo: "¿Por dónde empezar?",
      texto: () => "El banco tiene más de 200 preguntas de consulta ya preparadas, en español, y otras para aplicar a tu tema. Cada una se carga aquí y la ajustas.",
    },
  ];

  function buscarFiltro(texto) {
    $("buscarFiltros").value = texto;
    $("buscarFiltros").dispatchEvent(new Event("input"));
  }
  function escribir(texto) {
    caja.value = texto;
    caja.dispatchEvent(new Event("input", { bubbles: true }));
    window.triggerPubMedCounterUpdate?.(); // Sin esperar a que se deje de escribir
  }

  function colocar() {
    cancelAnimationFrame(cuadro);
    cuadro = requestAnimationFrame(() => {
      const el = guia && PASOS[paso].en();
      if (!el) return;
      const r = el.getBoundingClientRect(), margen = 6;
      Object.assign(foco.style, { left: r.left - margen + "px", top: r.top - margen + "px", width: r.width + 2 * margen + "px", height: r.height + 2 * margen + "px" });
      if (ESTRECHA.matches) { guia.style.left = guia.style.top = ""; return; }
      const alto = guia.offsetHeight, ancho = guia.offsetWidth, hueco = 18;
      const debajo = r.bottom + hueco + alto < innerHeight;
      const arriba = r.top - hueco - alto > 60;
      const izquierda = Math.min(Math.max(12, r.left), innerWidth - ancho - 12);
      guia.style.left = (debajo || arriba ? izquierda : Math.min(r.right + hueco, innerWidth - ancho - 12)) + "px";
      guia.style.top = (debajo ? r.bottom + hueco : arriba ? r.top - hueco - alto : Math.max(70, innerHeight - alto - 12)) + "px";
    });
  }

  function acercar(el) {
    const r = el.getBoundingClientRect();
    const fin = ESTRECHA.matches ? innerHeight - guia.offsetHeight - 16 : innerHeight - 40;
    if (r.top >= 80 && r.bottom <= fin) return;
    scrollTo({ top: Math.max(0, scrollY + r.top - 110), behavior: "instant" });
  }

  function alCambiarCifra() {
    if (!puesto() && conCifra()) sinFiltro = conCifra(); // Mientras recalcula no hay cifra, así que esta es la de ahora
    pintarDato();
  }
  function pintarDato() {
    const dato = guia?.querySelector(".guia-dato");
    if (!dato) return;
    const texto = PASOS[paso].dato?.() ?? "";
    dato.hidden = !texto;
    if (dato.textContent !== texto) dato.textContent = texto;
    colocar(); // La frase o un aviso pueden haber movido lo señalado
  }

  function mostrar(n) {
    paso = n;
    const p = PASOS[n], ultimo = n === PASOS.length - 1;
    window.verEnSuVista(p.en()); // En pantallas estrechas, cada paso está en su vista
    p.alEntrar?.();
    guia.textContent = "";
    const titulo = crear("h2", p.titulo);
    titulo.id = "guiaTitulo";
    titulo.tabIndex = -1;
    const dato = crear("p", "", "guia-dato");
    dato.setAttribute("role", "status");
    const botones = crear("div", "", "guia-botones");
    const accion = (texto, clase, f) => {
      const b = Object.assign(crear("button", texto, clase), { type: "button" });
      b.addEventListener("click", f);
      botones.append(b);
    };
    if (!ultimo) accion("Salir", "modal-cancel", () => cerrar(false));
    if (n && !ultimo) accion("Anterior", "modal-cancel", () => mostrar(n - 1));
    if (!ultimo) {
      accion("Siguiente", "modal-confirm", () => { p.alSeguir?.(); mostrar(n + 1); });
    } else if (conEjemplo) {
      accion("Seguir con el ejemplo", "modal-cancel", () => cerrar(true));
      accion("Empezar la mía", "modal-confirm", () => cerrar(false));
    } else {
      accion("Terminar", "modal-confirm", () => cerrar(true));
    }
    guia.append(crear("span", `Paso ${n + 1} de ${PASOS.length}`, "guia-paso"), titulo, crear("p", p.texto()), dato, botones);
    pintarDato();
    acercar(p.en());
    colocar();
    titulo.focus({ preventScroll: true });
  }

  // El ejemplo solo se quita si sigue siendo el ejemplo: lo que se haya escrito o elegido durante la guía se queda
  function esElEjemplo() {
    const b = window.busquedaEnPantalla();
    return b.termino === EJEMPLO.termino && b.filtros.every((f) => f === EJEMPLO.filtro) && !b.fecha && !b.trending;
  }

  function cerrar(quedarse) {
    if (!guia) return;
    vigila.disconnect();
    removeEventListener("scroll", colocar, true);
    removeEventListener("resize", colocar);
    guia.remove();
    foco.remove();
    guia = foco = null;
    if (buscado && !$("buscarFiltros").value) buscarFiltro(buscado); // Lo que se quitó para enseñar el filtro
    buscado = "";
    const aEmpezar = conEjemplo && !quedarse;
    if (aEmpezar && esElEjemplo()) window.aplicarBusqueda(previa); // Y no «Limpiar», que cambiaría también el orden elegido
    conEjemplo = false;
    window.historialDeBusqueda?.reanudar();
    document.dispatchEvent(new Event("guia-cambiada"));
    if (aEmpezar) {
      window.verEnSuVista(caja);
      scrollTo({ top: 0, behavior: "instant" });
    }
    if (aEmpezar || boton.getClientRects().length) (aEmpezar ? caja : boton).focus({ preventScroll: true });
    else window.enfocarPaso(document.body.dataset.vista); // En pantallas estrechas ese botón no está
  }

  function abrir() {
    if (guia) return;
    const b = previa = window.busquedaEnPantalla();
    conEjemplo = !b.termino && !b.filtros.length && !b.fecha && !b.trending;
    sinFiltro = "";
    window.historialDeBusqueda?.pausar();
    foco = crear("div", "", "guia-foco");
    guia = crear("div", "", "guia");
    guia.setAttribute("role", "dialog");
    guia.setAttribute("aria-labelledby", "guiaTitulo");
    document.body.append(foco, guia);
    vigila = new MutationObserver(alCambiarCifra);
    vigila.observe(cifra, { childList: true, characterData: true, subtree: true });
    vigila.observe($("fraseBusqueda"), { childList: true });
    addEventListener("scroll", colocar, true);
    addEventListener("resize", colocar);
    document.dispatchEvent(new Event("guia-cambiada"));
    mostrar(0);
  }

  boton.addEventListener("click", abrir);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && guia && !document.querySelector("dialog[open]")) cerrar(false); });
  // Ya están haciendo lo que la guía explica: no estorba
  $("btn_banco").addEventListener("click", () => cerrar(false), true);
  ["searchButton", "toggleAnalisisButton"].forEach((id) => $(id).addEventListener("click", () => cerrar(true), true));
});
