/**
 * Atrás y adelante entre las búsquedas de buscar-pubmed.html, con las flechas de la página o las del navegador.
 *
 * Cada cambio (un filtro, la fecha, el orden, una pregunta del banco, «Limpiar») es un paso. Lo que se escribe
 * de un tirón es uno solo: se abre con la primera letra y se va poniendo al día. La dirección es siempre la de la búsqueda en pantalla, con
 * el formato de enlace-buscar-pubmed.js; las notas (#) no van en ella, sino en el estado que el navegador
 * guarda de cada paso, junto con el origen de la búsqueda: qué pregunta del banco la puso, si fue una. Solo
 * estas flechas se mueven entre pasos: cualquier otra cosa que cambie la búsqueda abre uno nuevo.
 *
 * Lo guarda el navegador con la pestaña: aguanta una recarga y suele perderse al cerrarla, salvo que restaure
 * la sesión. Aquí no hay copia de las
 * búsquedas, solo el número del último paso, para saber si hay adelante. Los enlaces los abre la página
 * (abrirEnlace): un paso con estado propio no es un enlace.
 */
// En DOMContentLoaded, detrás del de la página, que crea aplicarBusqueda y lo demás.
document.addEventListener("DOMContentLoaded", async function () {
  "use strict";

  const FIN_DEL_TIRON_MS = 1000;
  const AL_DIA_MS = 400; // Safari admite unos 100 cambios de dirección cada 30 segundos
  const CLAVE_ULTIMO = "buscar_pubmed_ultimo_paso";
  const atras = document.getElementById("btn_atras"), adelante = document.getElementById("btn_adelante");
  const caja = document.getElementById("searchTerm");
  if (!atras || !adelante || !window.aplicarBusqueda) return;

  const enPantalla = window.busquedaEnPantalla;
  const deDonde = () => window.origenDeBusqueda?.leer() ?? null;
  // La huella depende de que los filtros hayan cargado, no de lo que se ha elegido
  const clave = (b) => JSON.stringify({ ...b, huella: "" });
  const borradores = new Map(); // Por paso: lo escrito que el Atrás del navegador no dejó anotar
  let paso = 0, ultimo = 0, anotada = enPantalla(), vista = anotada;
  let listo = false, aplicando = false, enPausa = false, tecleando = false, tiron = false, espera, puestaAlDia, finDelTiron;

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

  // Un paso nuevo o, si no, el que hay puesto al día. Si el navegador no lo admite, no se cuenta.
  function escribir(b, nuevo) {
    const numero = nuevo ? paso + 1 : paso;
    try {
      history[nuevo ? "pushState" : "replaceState"]({ busqueda: b, paso: numero, origen: deDonde() }, "", direccion(b));
    } catch {
      return false;
    }
    if (nuevo) {
      ultimo = numero;
      [...borradores.keys()].filter((n) => n >= numero).forEach((n) => borradores.delete(n)); // Ese camino ya no existe
    }
    paso = numero;
    anotada = b;
    pintar();
    return true;
  }

  const sinAnotar = () => clave(vista) !== clave(anotada);

  function anotar() {
    clearTimeout(espera);
    if (!history.state?.busqueda) { // Un enlace pegado en la barra ya ha abierto su paso: solo falta anotarlo
      ultimo = ++paso;
      escribir(vista, false);
    } else if (sinAnotar()) {
      escribir(vista, true);
      document.getElementById("avisoEnlace").textContent = "";
    } else if (JSON.stringify(history.state.origen ?? null) !== JSON.stringify(deDonde())) {
      escribir(vista, true); // La misma consulta, pero de otra pregunta: es otro paso
    }
  }

  function soltarTiron() {
    clearTimeout(puestaAlDia);
    clearTimeout(finDelTiron);
    puestaAlDia = undefined;
    tiron = false;
  }
  function cerrarTiron() {
    if (tiron && sinAnotar()) escribir(vista, false);
    soltarTiron();
  }

  function alEscribir() {
    if (!tiron) {
      anotar();
      tiron = !sinAnotar(); // Si no se ha podido abrir, lo intentará la letra siguiente
    } else {
      puestaAlDia ??= setTimeout(() => {
        puestaAlDia = undefined;
        if (sinAnotar()) escribir(vista, false);
      }, AL_DIA_MS);
    }
    clearTimeout(finDelTiron);
    finDelTiron = setTimeout(cerrarTiron, FIN_DEL_TIRON_MS);
  }

  function alCambiar() {
    if (!listo || aplicando || enPausa) return;
    const ahora = enPantalla();
    if (clave(ahora) === clave(vista) && history.state?.busqueda) {
      if (!tecleando && !sinAnotar()) espera = setTimeout(anotar, 0);
      return;
    }
    if (!tecleando) cerrarTiron(); // Lo escrito es un paso y lo que viene después, otro
    vista = ahora;
    if (tecleando) return alEscribir();
    clearTimeout(espera);
    espera = setTimeout(anotar, 0); // Tras el cambio entero: poner una búsqueda completa avisa más de una vez
  }

  function recuperar(b, origen) {
    aplicando = true;
    document.dispatchEvent(new Event("busqueda-recuperada"));
    const ajustes = window.aplicarBusqueda(b);
    window.origenDeBusqueda?.poner(origen);
    aplicando = false;
    anotada = vista = enPantalla();
    document.getElementById("avisoEnlace").textContent = "";
    if (ajustes.length) window.mostrarToast(ajustes.join(" "), "aviso", 9000);
  }

  // Para la guía, que enseña con una búsqueda de ejemplo: lo que pase en la pausa no son pasos ni cambia la
  // dirección. Al salir, si lo que queda es distinto de lo que había, es un solo paso.
  window.historialDeBusqueda = {
    pausar() { cerrarTiron(); enPausa = true; },
    reanudar() { enPausa = false; alCambiar(); },
  };

  caja.addEventListener("input", () => { tecleando = true; setTimeout(() => { tecleando = false; }, 0); }, true);
  caja.addEventListener("change", cerrarTiron);
  document.addEventListener("visibilitychange", () => { if (document.hidden) cerrarTiron(); });
  document.addEventListener("consulta-cambiada", alCambiar);

  window.addEventListener("popstate", (e) => {
    clearTimeout(espera);
    if (tiron && sinAnotar()) borradores.set(paso, { b: vista, origen: deDonde() });
    soltarTiron(); // El navegador ya está en otro paso: poner al día sería escribir encima de él
    if (!listo || !e.state?.busqueda) return; // Un enlace pegado o un ancla de la página
    paso = e.state.paso;
    document.getElementById("banco").close(); // Abierto, taparía el cambio
    const borrador = borradores.get(paso);
    recuperar(borrador?.b ?? e.state.busqueda, borrador ? borrador.origen : e.state.origen);
    if (borrador && escribir(vista, false)) borradores.delete(paso);
    pintar();
  });

  const mover = (boton, cuanto) => boton.addEventListener("click", () => {
    cerrarTiron();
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
    else {
      recuperar(guardado.busqueda, guardado.origen);
      if (window.constructQuery(guardado.busqueda.termino)) document.dispatchEvent(new Event("busqueda-puesta"));
    }
  } else if (window.enlaceBusqueda.leer(location.hash)) {
    anotada = enPantalla();
  }
  vista = anotada;
  listo = true;
  if (!tocada || !guardado?.busqueda) escribir(anotada, false);
  else pintar();
  alCambiar();
});
