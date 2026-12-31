/**
 * Atrás y adelante entre las búsquedas de buscar-pubmed.html, con las flechas de la página o las del navegador.
 *
 * Cada cambio (un filtro, la fecha, el orden, una pregunta del banco, «Limpiar») es un paso. Lo que se escribe
 * cuenta como uno solo cuando se deja de escribir. La dirección es siempre la de la búsqueda en pantalla, con
 * el formato de enlace-buscar-pubmed.js; las notas (#) no van en ella, sino en el estado que el navegador
 * guarda de cada paso.
 *
 * Lo guarda el navegador con la pestaña: aguanta una recarga y se pierde al cerrarla. Aquí no hay copia de las
 * búsquedas, solo el número del último paso, para saber si hay adelante. Los enlaces los abre la página
 * (abrirEnlace): un paso con estado propio no es un enlace.
 */
// En DOMContentLoaded, detrás del de la página, que crea aplicarBusqueda y lo demás.
document.addEventListener("DOMContentLoaded", async function () {
  "use strict";

  const ESPERA_AL_ESCRIBIR_MS = 1000;
  const CLAVE_ULTIMO = "buscar_pubmed_ultimo_paso";
  const atras = document.getElementById("btn_atras"), adelante = document.getElementById("btn_adelante");
  const caja = document.getElementById("searchTerm");
  if (!atras || !adelante || !window.aplicarBusqueda) return;

  const enPantalla = window.busquedaEnPantalla;
  // La huella depende de que los filtros hayan cargado, no de lo que se ha elegido
  const clave = (b) => JSON.stringify({ ...b, huella: "" });
  let paso = 0, ultimo = 0, anotada = enPantalla(), vista = anotada;
  let listo = false, aplicando = false, tecleando = false, textoPendiente = false, espera;

  function leerUltimo() {
    try { return Number(sessionStorage.getItem(CLAVE_ULTIMO)) || 0; } catch { return 0; }
  }
  function pintar() {
    try { sessionStorage.setItem(CLAVE_ULTIMO, ultimo); } catch { /* Sin almacenamiento, tras recargar no se sabrá si hay adelante */ }
    // aria-disabled y no disabled: el botón pulsado perdería el foco al llegar al final
    atras.setAttribute("aria-disabled", String(paso === 0));
    adelante.setAttribute("aria-disabled", String(paso >= ultimo));
  }

  // Sin nada que buscar, la dirección limpia; si lo que hay tras # no es nuestro, no se toca.
  function direccion(b) {
    if (window.constructQuery(b.termino)) return location.pathname + location.search + window.enlaceBusqueda.escribir(b);
    const enlace = window.enlaceBusqueda.leer(location.hash);
    return enlace && !enlace.desconocido ? location.pathname + location.search : location.href;
  }

  function escribir(b, nuevo) {
    try {
      history[nuevo ? "pushState" : "replaceState"]({ busqueda: b, paso }, "", direccion(b));
    } catch { /* Safari limita cuántos admite por minuto: ese paso no se podrá recuperar */ }
    anotada = b;
    pintar();
  }

  function anotar() {
    clearTimeout(espera);
    textoPendiente = false;
    const mia = !!history.state?.busqueda;
    if (mia && clave(vista) === clave(anotada)) return;
    ultimo = ++paso;
    escribir(vista, mia); // Un enlace pegado en la barra ya ha abierto su paso: solo falta anotarlo
    if (mia) document.getElementById("avisoEnlace").textContent = "";
  }

  function alCambiar() {
    if (!listo || aplicando) return;
    const ahora = enPantalla();
    if (clave(ahora) === clave(vista) && history.state?.busqueda) return;
    if (textoPendiente && !tecleando) anotar(); // Lo escrito es un paso y lo que viene después, otro
    vista = ahora;
    textoPendiente = tecleando;
    clearTimeout(espera);
    // Al pulsar, tras el cambio entero: poner una búsqueda completa avisa más de una vez
    espera = setTimeout(anotar, tecleando ? ESPERA_AL_ESCRIBIR_MS : 0);
  }

  function recuperar(b) {
    clearTimeout(espera);
    textoPendiente = false;
    aplicando = true;
    document.dispatchEvent(new Event("busqueda-recuperada"));
    const ajustes = window.aplicarBusqueda(b);
    aplicando = false;
    anotada = vista = enPantalla();
    document.getElementById("avisoEnlace").textContent = "";
    if (ajustes.length) window.mostrarToast(ajustes.join(" "), "aviso", 9000);
  }

  caja.addEventListener("input", () => { tecleando = true; setTimeout(() => { tecleando = false; }, 0); }, true);
  caja.addEventListener("change", () => { if (textoPendiente) anotar(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden && textoPendiente) anotar(); });
  document.addEventListener("consulta-cambiada", alCambiar);

  window.addEventListener("popstate", (e) => {
    if (!listo || !e.state?.busqueda) return; // Un enlace pegado o un ancla de la página
    paso = e.state.paso;
    document.getElementById("banco").close(); // Abierto, taparía el cambio
    recuperar(e.state.busqueda);
    pintar();
  });

  const mover = (boton, cuanto) => boton.addEventListener("click", () => {
    if (textoPendiente) anotar();
    if (boton.getAttribute("aria-disabled") !== "true") history.go(cuanto);
  });
  mover(atras, -1);
  mover(adelante, 1);

  // Con los filtros a medio cargar, la dirección saldría sin su comprobación.
  const alEntrar = anotada, guardado = history.state;
  await window.filtrosCargados;
  await null; // abrirEnlace espera lo mismo y tiene que ir delante
  const tocada = clave(enPantalla()) !== clave(alEntrar);
  if (guardado?.busqueda) {
    paso = guardado.paso;
    ultimo = Math.max(paso, leerUltimo());
    // Si ha empezado otra búsqueda mientras cargaba, esa se queda y la guardada es el paso anterior
    if (tocada) anotada = guardado.busqueda;
    else recuperar(guardado.busqueda);
  } else if (window.enlaceBusqueda.leer(location.hash)) {
    anotada = enPantalla();
  }
  vista = anotada;
  listo = true;
  if (!tocada || !guardado?.busqueda) escribir(anotada, false);
  else pintar();
  alCambiar();
});
