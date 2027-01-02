/**
 * Tema claro u oscuro de buscar-pubmed.html, sus consejos y sus novedades.
 *
 * El contrato es el de medcheck.html: <html data-tema="claro|oscuro">, tres modos y «automatico» por defecto,
 * que sigue al del equipo y cambia con él. Solo difiere la clave, para que elegir aquí no cambie MedCheck.
 * Los colores están en buscar-pubmed.css; aquí no hay ninguno.
 *
 * Se carga en <head> sin defer, antes que las hojas de estilo: así la página no se pinta en oscuro para pasar
 * a claro un instante después. El selector es cualquier <select data-selector-tema>; #temaRapido, en el móvil,
 * pasa de claro a oscuro de un toque.
 */
(function () {
  "use strict";

  const CLAVE = "buscar-pubmed:tema", POR_DEFECTO = "automatico";
  const MODOS = new Set(["automatico", "claro", "oscuro"]);
  const sistema = matchMedia("(prefers-color-scheme: light)");
  const raiz = document.documentElement;

  function guardado() {
    try {
      const modo = localStorage.getItem(CLAVE);
      return MODOS.has(modo) ? modo : POR_DEFECTO;
    } catch {
      return POR_DEFECTO; // Sin almacenamiento, la elección vale mientras dure la visita
    }
  }
  let modo = guardado();

  function aplicar() {
    const claro = modo === "automatico" ? sistema.matches : modo === "claro";
    raiz.dataset.tema = claro ? "claro" : "oscuro";
    document.querySelectorAll("[data-selector-tema]").forEach((s) => { s.value = modo; });
    const rapido = document.getElementById("temaRapido");
    if (!rapido) return;
    rapido.title = claro ? "Cambiar a tema oscuro" : "Cambiar a tema claro";
    rapido.setAttribute("aria-label", rapido.title);
    rapido.firstElementChild.className = "fas fa-" + (claro ? "moon" : "sun");
  }
  function elegir(nuevo) {
    modo = nuevo;
    try { localStorage.setItem(CLAVE, modo); } catch { /* sin persistencia */ }
    aplicar();
  }

  aplicar();
  sistema.addEventListener("change", aplicar);
  // Cambiado en otra pestaña
  window.addEventListener("storage", (e) => {
    if (e.key !== CLAVE && e.key !== null) return;
    modo = guardado();
    aplicar();
  });
  document.addEventListener("DOMContentLoaded", aplicar);
  document.addEventListener("change", (e) => {
    if (!e.target.matches?.("[data-selector-tema]") || !MODOS.has(e.target.value)) return;
    elegir(e.target.value);
  });
  document.addEventListener("click", (e) => {
    if (e.target.closest?.("#temaRapido")) elegir(raiz.dataset.tema === "claro" ? "oscuro" : "claro");
  });
})();
