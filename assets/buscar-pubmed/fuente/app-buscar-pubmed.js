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
  // Tres sitios: la cabecera (ordenador), una invitación en la vista «Tema» (teléfono) y «Más», que está siempre:
  // el navegador de dentro de X o de Instagram, y el de quien ya dijo que no, no ofrecen nada y hay que explicarlo.
  const $ = (id) => document.getElementById(id);
  const CLAVE_INVITA = "buscar-pubmed:instalar";
  const botones = [...document.querySelectorAll("[data-instalar]")];
  const enCabecera = document.querySelector(".app-acciones [data-instalar]");
  const invita = $("invitaInstalar"), pasos = $("comoInstalar");
  const ua = navigator.userAgent;
  // iPadOS se presenta como Mac; lo distingue la pantalla táctil
  const esIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  let instalada = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
  let oferta = null, rechazada = false;
  try { rechazada = localStorage.getItem(CLAVE_INVITA) === "no"; } catch { /* sin almacenamiento, vale para esta visita */ }

  function pintarInstalar() {
    const sePuede = !instalada && (!!oferta || esIOS);
    enCabecera.hidden = !sePuede;
    invita.hidden = !sePuede || rechazada;
    $("ajusteInstalar").hidden = instalada;
  }
  function noInsistir() {
    rechazada = true;
    try { localStorage.setItem(CLAVE_INVITA, "no"); } catch { /* vale para esta visita */ }
    pintarInstalar();
  }
  function explicar() {
    const [lista, nota] = esIOS ? [[
      "Pulsa Compartir, el cuadrado con una flecha hacia arriba. Si no lo ves, está dentro del botón con tres puntos.",
      "Baja por la lista y elige «Añadir a pantalla de inicio».",
      "Si aparece «Abrir como app web», déjalo activado. Pulsa «Añadir».",
    ], "Si no aparece, abre esta página en Safari."] : /Android/.test(ua) ? [[
      "Abre el menú del navegador, el botón con tres puntos.",
      "Elige «Instalar aplicación» o «Añadir a pantalla de inicio» y, si te da a elegir, «Instalar».",
    ], "Si no aparece, abre esta página en Chrome: el navegador que llevan dentro otras aplicaciones no instala. Si ya la tienes, está entre tus aplicaciones como «Filtros PubMed»."] : [[
      "En Chrome o Edge, pulsa el icono de instalar, a la derecha de la barra de direcciones.",
      "En Safari de Mac, elige Archivo y «Añadir al Dock».",
    ], "Si no aparece, puede que ya la tengas instalada o que tu navegador no lo permita."];
    $("comoInstalarPasos").replaceChildren(...lista.map((t) => Object.assign(document.createElement("li"), { textContent: t })));
    $("comoInstalarNota").textContent = nota;
    pasos.showModal();
  }
  addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault(); // Se ofrece en la página, con qué gana quien la instale
    oferta = e;
    pintarInstalar();
  });
  addEventListener("appinstalled", () => { instalada = true; pintarInstalar(); });
  botones.forEach((b) => b.addEventListener("click", async () => {
    if (!oferta) return explicar();
    const esta = oferta;
    oferta = null; // Cada oferta vale una vez
    try {
      await esta.prompt();
      if ((await esta.userChoice).outcome === "accepted") instalada = true;
      else noInsistir();
    } catch {
      explicar(); // El navegador se ha echado atrás
    }
    pintarInstalar();
    if (!b.getClientRects().length && !pasos.open) window.enfocarPaso(document.body.dataset.vista); // El botón ha desaparecido
  }));
  $("invitaNo").addEventListener("click", () => {
    noInsistir();
    window.enfocarPaso("tema"); // El botón ha desaparecido
    window.mostrarToast("De acuerdo. Si cambias de idea, está en «Más».", undefined, 5000);
  });
  $("comoInstalarCerrar").addEventListener("click", () => pasos.close());
  pasos.addEventListener("click", (e) => { if (e.target === pasos) pasos.close(); }); // Fuera del recuadro
  pintarInstalar();

  // --- Compartir la herramienta, sin la búsqueda: para esa está «Copiar enlace» ---
  $("ajusteCompartir").addEventListener("click", async () => {
    const url = document.querySelector('link[rel="canonical"]').href;
    if (navigator.share) {
      try {
        await navigator.share({ title: "Buscar en PubMed con filtros", text: "Buscar en PubMed con filtros y preguntas de consulta ya preparadas. Gratis y sin registro.", url });
        return;
      } catch (e) {
        if (e.name === "AbortError") return; // Ha cerrado el menú
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      window.mostrarToast("Enlace de la herramienta copiado.", undefined, 5000);
    } catch {
      window.mostrarToast("El navegador no ha dejado copiar. La dirección es " + url, "aviso", 12000);
    }
  });

  // --- Acceso directo de la app instalada (manifiesto): ?abrir=banco ---
  const direccion = new URL(location.href);
  if (direccion.searchParams.get("abrir") === "banco") {
    direccion.searchParams.delete("abrir"); // Si no, al recargar se abriría otra vez
    history.replaceState(history.state, "", direccion);
    $("btn_banco").focus({ preventScroll: true }); // A él vuelve el foco al cerrar el banco
    $("btn_banco").click();
  }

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
