/**
 * Lo que hace de buscar-pubmed.html una aplicación instalable: el service worker, el botón de instalar, el aviso
 * de que no hay red y el color de la barra del teléfono.
 *
 * El service worker (buscar-pubmed-sw.js) solo guarda la página. La copia de los filtros la hace la página, que
 * es quien sabe si están todos (copiaDeFiltros), y las respuestas de PubMed no se guardan nunca.
 *
 * Solo se registra en la web publicada: en local serviría una versión vieja mientras se trabaja y se saltaría
 * las respuestas simuladas de las pruebas. Para probarlo en local: localStorage["buscar-pubmed:sw"] = "1".
 */
document.addEventListener("DOMContentLoaded", function () {
  "use strict";

  // --- Service worker ---
  let pedido = false;
  try { pedido = localStorage.getItem("buscar-pubmed:sw") === "1"; } catch { /* sin almacenamiento */ }
  if ("serviceWorker" in navigator && (location.hostname === "ernestobarrera.github.io" || pedido)) {
    addEventListener("load", () => navigator.serviceWorker.register("/buscar-pubmed-sw.js", { scope: "/buscar-pubmed.html" })
      .catch((e) => console.warn("La página no se podrá abrir sin conexión:", e)));
  }

  // --- Instalar ---
  const botones = [...document.querySelectorAll("[data-instalar]")];
  const instalada = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
  // iPadOS se presenta como Mac; lo distingue la pantalla táctil
  const esIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const ofrecer = (si) => botones.forEach((b) => { b.hidden = !si; });
  let oferta = null;
  addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // Se ofrece con su botón, no con una ventana que nadie ha pedido
    oferta = e;
    ofrecer(true);
  });
  addEventListener("appinstalled", () => ofrecer(false));
  if (esIOS && !instalada) ofrecer(true); // Safari no avisa: se explica cómo se hace
  botones.forEach((b) => b.addEventListener("click", async () => {
    if (!oferta) return window.mostrarToast("En Safari, pulsa Compartir y elige «Añadir a pantalla de inicio».", undefined, 12000);
    oferta.prompt();
    const { outcome } = await oferta.userChoice;
    oferta = null; // Cada oferta vale una vez
    if (outcome === "accepted") ofrecer(false);
  }));

  // --- Sin red ---
  const aviso = document.getElementById("sinRed");
  function pintarRed() {
    const copia = window.filtrosDeCopia && new Date(window.filtrosDeCopia).toLocaleDateString("es-ES");
    const sinRed = navigator.onLine === false;
    aviso.hidden = !sinRed && !copia;
    aviso.textContent = [
      sinRed && "Sin conexión. Puedes preparar la búsqueda, guardarla y copiar la consulta; las cifras y PubMed necesitan red.",
      copia && `Filtros guardados el ${copia}.` + (sinRed ? "" : " Recarga la página para usar los de hoy."),
    ].filter(Boolean).join(" ");
  }
  addEventListener("online", pintarRed);
  addEventListener("offline", pintarRed);
  window.filtrosCargados.then(pintarRed);
  pintarRed();

  // --- Color de la barra del teléfono: el de la cabecera, en el tema que toque ---
  const meta = document.querySelector('meta[name="theme-color"]');
  const pintarBarraDelSistema = () => { meta.content = getComputedStyle(document.documentElement).getPropertyValue("--bp-superficie").trim(); };
  new MutationObserver(pintarBarraDelSistema).observe(document.documentElement, { attributes: true, attributeFilter: ["data-tema"] });
  pintarBarraDelSistema();
});
