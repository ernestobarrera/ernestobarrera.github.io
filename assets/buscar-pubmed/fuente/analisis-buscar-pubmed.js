/* =======================================================================
 * Análisis de resultados: qué hay en la búsqueda y qué dejan fuera sus filtros, dicho para quien no es
 * documentalista. De arriba abajo: un resumen en frases, los tipos de estudio, cómo se reduce la búsqueda
 * paso a paso y, plegado, lo demás.
 * Los dos conjuntos se llaman igual en todo el panel: «Solo tus términos» y «Con tus filtros».
 * Las cifras vienen de la cola compartida; lo plegado se consulta al abrirlo.
 * No se atribuye relevancia ni calidad clínica a una etiqueta o un recuento.
 * ======================================================================= */
(function () {
  "use strict";

  const NOMBRE_CATEGORIA = { methodology: "Metodología", clinical: "Clínico", scope: "Ámbito", journals: "Revistas" };
  // Estos filtros se llaman como lo que dejan, pero actúan quitando lo contrario: «EXCEPTO Humanos» sería falso.
  const LO_QUE_EXCLUYE = {
    humans: "artículos identificados con animales y no con humanos",
    adults: "artículos identificados con menores y no con adultos",
    ocde: "artículos identificados con países de fuera de la OCDE y no de dentro",
  };
  const TIPOS = [
    { id: "guia", nombre: "Guías de práctica clínica", uso: "Orientarte en recomendaciones", q: "(guideline[pt] OR practice guideline[pt])", criterio: "Etiquetas de guía de PubMed. Un cero no descarta guías sin esta etiqueta ni recomendaciones de otras fuentes." },
    { id: "sistematica", nombre: "Revisiones sistemáticas", uso: "Leer una síntesis de estudios", q: "systematic review[pt]", criterio: "Etiqueta de revisión sistemática. Puede solaparse con metaanálisis y otras etiquetas." },
    { id: "metaanalisis", nombre: "Metaanálisis", uso: "Explorar resultados combinados", q: "meta-analysis[pt]", criterio: "Etiqueta de metaanálisis. No acredita por sí sola calidad metodológica ni aplicabilidad." },
    { id: "aleatorizado", nombre: "Ensayos aleatorizados", uso: "Explorar comparaciones de intervenciones", q: "randomized controlled trial[pt]", criterio: "Etiqueta de ensayo controlado aleatorizado. Un registro puede ser un análisis secundario; no equivale a un ensayo único." },
    { id: "otros-ensayos", nombre: "Otros ensayos clínicos", uso: "Ampliar los estudios de intervención", q: "(clinical trial[pt] NOT randomized controlled trial[pt])", criterio: "Etiqueta de ensayo clínico sin la etiqueta de aleatorizado. Su ausencia no demuestra que el estudio no sea aleatorizado." },
    { id: "observacional", nombre: "Estudios observacionales", uso: "Explorar asociaciones y seguimiento", q: "observational study[pt]", criterio: "Solo la etiqueta de estudio observacional: no incluye todos los diseños observacionales. Compárala con la fila de cohortes y casos-controles." },
    { id: "cohortes", nombre: "Cohortes y casos-controles", uso: "Seguimiento; puede incluir ensayos", q: '("cohort studies"[mh] OR "case-control studies"[mh])', criterio: "Encabezamientos MeSH de cohortes o casos-controles y su expansión a estudios prospectivos y de seguimiento. También incluye ensayos aleatorizados con estas etiquetas y análisis de cohortes derivados de ensayos. Depende de la indexación; esta ruta no identifica exclusivamente estudios observacionales." },
    { id: "cualitativo", nombre: "Estudios cualitativos", uso: "Explorar experiencias y significados", filtro: "qualitative", criterio: "Coincidencias del filtro cualitativo del catálogo. Pueden incluir documentos que no sean estudios cualitativos; hace falta leerlos." },
    { id: "revision", nombre: "Revisiones generales", uso: "Obtener una visión de conjunto", q: "review[pt]", criterio: "Etiqueta Review de PubMed y su expansión: puede incluir revisiones sistemáticas. No es una categoría exclusiva de revisión narrativa." },
    { id: "caso", nombre: "Casos clínicos", uso: "Explorar casos y señales", q: "case reports[pt]", criterio: "Etiqueta de caso clínico. Un caso no permite estimar frecuencia ni efecto de una intervención." },
  ];
  const ALCANCE = [
    { nombre: "Texto completo gratis", q: "free full text[sb]" },
    { nombre: "Indexado en MEDLINE", q: "medline[sb]" },
    { nombre: "Indexado como humanos", q: "humans[mh]" },
    { nombre: "En inglés", q: "english[la]" },
    { nombre: "En español", q: "spanish[la]" },
  ];
  const UNIVERSO = "all[sb]";
  const TUYA = "Con tus filtros", FUERA = "Se quedan fuera", POR_PAGINA = 50;
  const TODA = (s) => (s.base === s.final ? "Tu búsqueda" : s.estado.termino ? "Solo tus términos" : "Todo PubMed");
  const ESPERA_ESTABLE_MS = 1200;
  const ESPERA_RECALCULO_MS = 900;
  let panel, boton, abierto = false, anios = 10, campoAnio = "dp", actual = null;
  let temporizadorRecalculo, temporizadorEstable, estable = null, anterior = null, pendiente = null;

  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const esNumero = (n) => Number.isSafeInteger(n) && n >= 0;
  const num = (n) => esNumero(n) ? String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".") : "—";
  const pct = (a, b) => esNumero(a) && esNumero(b) && b > 0
    ? (100 * a / b).toLocaleString("es-ES", { maximumFractionDigits: 1 }) + " %" : "—";
  const urlPubMed = (q) => "https://pubmed.ncbi.nlm.nih.gov/?term=" + encodeURIComponent(q);
  const y = (a, b) => "(" + a + ") AND (" + b + ")";
  const salvo = (a, b) => "(" + a + ") NOT (" + b + ")";
  const avisosReales = (d) => [
    ...(d?.errores || []),
    ...(d?.avisos || []).filter((a) => !/^outputmessages: No items found\.?$/i.test(a)),
  ];
  // No se usan datos avisados o sin traducción para deducir pérdidas ni dibujar barras.
  const utilizable = (d) => !!d && esNumero(d.count) && typeof d.traduccion === "string"
    && d.traduccion.trim() !== "" && avisosReales(d).length === 0;
  const celda = (q, clase = "", etiqueta = "Ver artículos en PubMed") =>
    '<a class="an-num ' + clase + '" data-q="' + esc(q) + '" data-etiqueta="' + esc(etiqueta)
    + '" href="' + esc(urlPubMed(q)) + '" target="_blank" rel="noopener" aria-label="' + esc(etiqueta) + '">…</a>';
  const enlaceValor = (q, n, etiqueta) => '<a class="an-num" href="' + esc(urlPubMed(q))
    + '" target="_blank" rel="noopener" aria-label="' + esc(etiqueta + ": " + num(n) + " registros") + '">' + num(n) + "</a>";
  const barra = (id, extra = "") => '<span class="an-barra an-sin-dato ' + extra + '" aria-hidden="true"><span class="an-relleno" data-barra="' + esc(id) + '"></span></span>';

  // Los filtros de una categoría, en palabras: los que suman o se exigen, y lo que quitan las exclusiones.
  // Un filtro que no se pudo cargar no está en la consulta: tampoco se dice que esté.
  function partes(estado, cat) {
    const mapa = window.filterMap || {};
    const ids = estado.categorias[cat].filter((f) => estado.activos.has(f) && mapa[f]);
    const excl = ids.filter((f) => /^NOT/.test(mapa[f]));
    return {
      union: ids.filter((f) => !excl.includes(f)).map(window.etiquetaFiltro).join(estado.operadores[cat] === "AND" ? " Y " : " O "),
      excluido: excl.map((f) => LO_QUE_EXCLUYE[f] || "lo que excluye «" + window.etiquetaFiltro(f) + "»"),
      unidos: ids.filter((f) => !excl.includes(f)), excluidos: excl,
    };
  }

  function planificarPasos(estado) {
    const cq = window.constructQuery;
    const pasos = [];
    const base = cq(estado.termino, { activos: new Set(), sinTrending: true, sinFecha: true }) || UNIVERSO;
    pasos.push({ etiqueta: estado.termino ? "Solo tus términos" : "Todo PubMed", detalle: "", q: base });

    const acumulados = new Set();
    Object.keys(estado.categorias).forEach((cat) => {
      const enCat = estado.categorias[cat].filter((f) => estado.activos.has(f));
      if (!enCat.length) return;
      enCat.forEach((f) => acumulados.add(f));
      const q = cq(estado.termino, { activos: new Set(acumulados), sinTrending: true, sinFecha: true });
      if (!q) return;
      const { union, excluido } = partes(estado, cat);
      pasos.push({ etiqueta: "+ " + (NOMBRE_CATEGORIA[cat] || cat), detalle: [union, ...excluido.map((t) => "EXCEPTO " + t)].filter(Boolean).join(" "), q });
    });
    if (estado.trending) {
      pasos.push({ etiqueta: "+ Trending", detalle: "trending[sb]", q: cq(estado.termino, { sinFecha: true }) });
    }
    if (estado.fecha) {
      pasos.push({ etiqueta: "+ Fecha", detalle: `últimos ${estado.fecha} días`, q: cq(estado.termino) });
    }
    // Dos pasos con la misma consulta (un filtro que no se cargó, Trending ya escrito) se funden.
    return pasos.filter((p, i) => i === 0 || p.q !== pasos[i - 1].q);
  }

  function composicion(estado) {
    const lineas = [];
    lineas.push({ op: "", texto: estado.termino ? estado.termino : "(sin términos: todo PubMed)", literal: true });
    Object.keys(estado.categorias).forEach((cat) => {
      const { union, excluido, unidos, excluidos } = partes(estado, cat), grupo = NOMBRE_CATEGORIA[cat] || cat;
      // «filtros»: los ids de esa línea, para poder quitarlos uno a uno desde la frase de la búsqueda
      if (union) lineas.push({ op: "Y", texto: "(" + union + ")", grupo, filtros: unidos, une: estado.operadores[cat] === "AND" ? "Y" : "O" });
      excluido.forEach((texto, i) => lineas.push({ op: "EXCEPTO", texto, grupo, filtros: [excluidos[i]] }));
    });
    // Si los términos ya lo llevan escrito, constructQuery no lo añade. En una nota con «#» no cuenta.
    const buscado = estado.termino.split("\n").filter((l) => !l.trim().startsWith("#")).join(" ");
    if (estado.trending && !/trending\[sb\]/i.test(buscado)) lineas.push({ op: "Y", texto: "Trending · PubMed", grupo: "Modificador" });
    if (estado.fecha) lineas.push({ op: "Y", texto: `publicado en los últimos ${estado.fecha} días`, grupo: "Fecha" });
    return lineas;
  }


  function rutas(estado, base, final) {
    return TIPOS.map((t) => {
      const q = t.q || (window.filterMap || {})[t.filtro];
      return { ...t, q, base: q ? y(base, q) : null, final: q ? y(final, q) : null };
    });
  }

  function panorama(s) {
    const comparar = s.base !== s.final, toda = TODA(s);
    let h = '<div class="an-resumen"><h4>En resumen</h4><ul class="an-frase" data-frase hidden></ul>'
      + '<p class="an-nota" data-frase-espera>Contando en PubMed…</p>'
      + '<p class="an-alerta" data-comparacion-aviso hidden></p></div>';
    if (comparar) {
      h += '<div class="an-cifras"><div><span class="an-sub">' + toda + '</span>' + celda(s.base, "an-grande", toda) + '</div>'
        + '<div><span class="an-sub">' + TUYA + '</span>' + celda(s.final, "an-grande an-conserva", TUYA) + '</div>'
        + '<div><span class="an-sub">' + FUERA + '</span><span class="an-grande" data-fuera-total>…</span></div></div>';
    }
    h += '<div class="an-rejas' + (s.pasos.length > 1 ? "" : " an-una") + '"><section class="an-carta an-carta-rutas" aria-labelledby="an-tipos-titulo"><div class="an-titulo-fila">'
      + '<h4 id="an-tipos-titulo">Qué tipos de estudio hay</h4>'
      + (comparar ? '<div class="an-selector" role="group" aria-label="Qué enseñan las barras"><button type="button" data-atlas-modo="tuyos" aria-pressed="true">En tus resultados</button><button type="button" data-atlas-modo="conservacion" aria-pressed="false">Cuántos se quedan</button></div>' : "") + '</div>'
      + '<p class="an-nota" data-escala></p>'
      + '<div class="an-rutas' + (comparar ? " an-compara" : "") + '" role="table" aria-label="Tipos de estudio">'
      + '<div class="an-rutas-cabecera" role="row"><span role="columnheader">Tipo</span><span role="columnheader" data-titulo-barra></span>'
      + (comparar ? '<span role="columnheader">' + TUYA + '</span><span role="columnheader">' + toda + '</span><span role="columnheader">' + FUERA + '</span>' : '<span role="columnheader">' + toda + '</span>') + '</div>';
    s.rutas.forEach((t) => {
      const numero = (rotulo, contenido) => '<div class="an-ruta-numero" role="cell"><span class="an-label-movil">' + rotulo + '</span>' + contenido + '</div>';
      const enTodo = numero(toda, t.base ? celda(t.base, "", t.nombre + ", " + toda.toLowerCase()) : '<span class="an-fallo">Filtro no disponible</span>');
      h += '<div class="an-ruta" role="row" data-ruta="' + t.id + '"><div class="an-ruta-nombre" role="rowheader"><details class="an-criterio"><summary><strong>' + esc(t.nombre) + '</strong></summary><p>' + esc(t.uso + ". " + t.criterio) + '</p></details>'
        + (t.id === "cohortes" ? '<span class="an-sub">' + esc(t.uso) + '</span>' : "") + '</div>'
        + '<div class="an-ruta-barra" role="cell">' + barra("ruta-" + t.id) + '<span class="an-sub" data-retencion="' + t.id + '">…</span></div>'
        + (comparar
          ? numero(TUYA, t.final ? celda(t.final, "an-conserva", t.nombre + ", con tus filtros") : '<span class="an-fallo">No calculado</span>') + enTodo
            + numero(FUERA, t.base
              ? '<a class="an-num an-fuera" data-fuera="' + t.id + '" href="' + esc(urlPubMed(salvo(t.base, s.final))) + '" target="_blank" rel="noopener" aria-label="' + esc(t.nombre + ", se quedan fuera") + '">…</a><button type="button" class="an-medir" data-medir-fuera="' + t.id + '" hidden>Contar</button>'
              : '<span class="an-fallo">No calculado</span>')
          : enTodo) + '</div>';
    });
    h += '</div><p class="an-nota">Pulsa un tipo para saber qué cuenta. Un artículo puede estar en varios: no sumes las filas. Los más recientes pueden no llevar aún su etiqueta.</p></section>';
    if (s.pasos.length > 1) h += pasosHTML(s);
    return h + '</div>';
  }

  function pasosHTML(s) {
    return '<section class="an-carta an-flujo" aria-labelledby="an-pasos-titulo"><h4 id="an-pasos-titulo">Cómo se reduce tu búsqueda</h4><ol class="an-pasos">'
      + s.pasos.map((p, i) => '<li><strong class="an-paso-nombre">' + esc(p.etiqueta) + '</strong>' + (p.detalle ? '<span class="an-sub">' + esc(p.detalle) + '</span>' : "")
        + '<div class="an-paso-datos">' + celda(p.q, "", "Artículos tras el paso " + p.etiqueta) + '<span class="an-delta" data-delta="' + i + '"></span></div>' + barra("paso" + i) + '</li>').join("")
      + '</ol><p class="an-nota">Cada paso parte de lo que dejó el anterior: en otro orden, el mismo filtro quitaría otra cantidad.</p>' + ultimoCambioHTML(s) + '</section>';
  }

  function ultimoCambioHTML(s) {
    if (!s.antes || s.antes === s.final) return "";
    return seccion("filtros", "Tu último cambio", '<div class="an-cambio"><p>Antes ' + celda(s.antes) + ' · ahora ' + celda(s.final)
      + '</p><p><strong>Salen</strong> ' + celda(salvo(s.antes, s.final), "an-sale") + ' · <strong>entran</strong> ' + celda(salvo(s.final, s.antes), "an-entra")
      + '</p><p class="an-nota">Salen: estaban antes y ya no. Entran: no estaban antes. Cada cifra abre sus artículos en PubMed.</p></div>');
  }

  function aniosHTML(s) {
    const comparar = s.base !== s.final, toda = TODA(s);
    let h = '<div class="an-titulo-fila"><p class="an-nota">Ojo al leerla: PubMed entero crece cada año, así que casi todos los temas suben.</p><div class="an-selector" role="group" aria-label="Años mostrados">'
      + [10, 20].map((n) => '<button type="button" data-anios="' + n + '" aria-pressed="' + (anios === n) + '">' + n + ' años</button>').join("") + '</div></div>'
      + '<label class="an-fecha-serie">Qué fecha se cuenta<select data-campo-anios><option value="dp"' + (campoAnio === "dp" ? " selected" : "") + '>Publicación</option><option value="crdt"' + (campoAnio === "crdt" ? " selected" : "") + '>Entrada en PubMed</option></select></label>'
      + (comparar ? '<div class="an-selector an-temporal-selector" role="group" aria-label="Vista de la evolución"><button type="button" data-temporal-modo="conservados" aria-pressed="true">' + TUYA + '</button><button type="button" data-temporal-modo="comparar" aria-pressed="false">Comparar con ' + toda.toLowerCase() + '</button></div>' : '')
      + '<p class="an-nota" data-temporal-escala></p><div class="an-temporal-leyenda"><span>── ' + (comparar ? TUYA : toda) + '</span><span data-temporal-base hidden>┄┄ ' + toda + '</span></div><div data-grafica-anios class="an-grafica-anios"></div>'
      + '<p class="an-nota">' + new Date().getFullYear() + ': año sin terminar. Va aparte, con el punto hueco, para que no parezca una caída.</p>'
      + '<table class="an-tabla an-anios"><caption>Los datos de la gráfica, por fecha de ' + (campoAnio === "dp" ? "publicación" : "entrada en PubMed") + '</caption><thead><tr><th scope="col">Año</th>'
      + (comparar ? '<th scope="col">' + toda + '</th>' : "") + '<th scope="col">' + (comparar ? TUYA : toda) + '</th>'
      + (comparar ? '<th scope="col">% que se queda</th>' : "") + '</tr></thead><tbody>';
    for (let a = new Date().getFullYear(); a > new Date().getFullYear() - anios; a--) {
      h += '<tr><th scope="row">' + a + (a === new Date().getFullYear() ? '<span class="an-sub">en curso · incompleto</span>' : "") + '</th>'
        + (comparar ? '<td>' + barra("aB" + a, "an-gris") + celda(y(s.base, a + "[" + campoAnio + "]")) + '</td>' : "")
        + '<td>' + barra("aF" + a) + celda(y(s.final, a + "[" + campoAnio + "]")) + '</td>'
        + (comparar ? '<td class="an-pct" data-pct="anio' + a + '">…</td>' : "") + '</tr>';
    }
    return h + '</tbody></table><p class="an-nota">' + (campoAnio === "dp"
      ? "Fecha de publicación; un artículo puede contar en dos años por sus fechas electrónica e impresa."
      : "Fecha en que el artículo entró en PubMed, que no es la de publicación.") + ' Las barras de la tabla comparten escala.</p>';
  }

  function alcanceHTML(s) {
    const comparar = s.base !== s.final;
    let h = '<table class="an-tabla"><caption class="an-oculto">Acceso, indexación, población e idioma</caption><thead><tr><th scope="col">Característica</th><th scope="col">' + (comparar ? TUYA : TODA(s)) + '</th>'
      + (comparar ? '<th scope="col">' + TODA(s) + '</th>' : "") + '</tr></thead><tbody>';
    ALCANCE.forEach((t, i) => {
      h += '<tr><th scope="row">' + esc(t.nombre) + '</th><td>' + celda(y(s.final, t.q)) + ' <span class="an-pct" data-pct="alcF' + i + '"></span></td>'
        + (comparar ? '<td>' + celda(y(s.base, t.q)) + ' <span class="an-pct" data-pct="alcB' + i + '"></span></td>' : "") + '</tr>';
    });
    return h + '</tbody></table><p class="an-nota">MeSH «humanos» depende de la indexación; su ausencia no significa estudios en animales. Texto gratuito, idioma y MEDLINE no indican calidad clínica.</p>';
  }

  function consultaHTML(s) {
    let h = '<h5>De qué se compone tu búsqueda</h5><ol class="an-composicion">';
    composicion(s.estado).forEach((l) => {
      h += '<li>' + (l.op ? '<span class="an-op">' + esc(l.op) + '</span>' : "") + '<span class="' + (l.literal ? "an-literal" : "") + '">' + esc(l.texto) + '</span>'
        + (l.grupo ? '<span class="an-sub">' + esc(l.grupo) + '</span>' : "") + '</li>';
    });
    return h + '</ol><div class="an-traduccion"><h5>Lo que ejecutó PubMed</h5><p>Consulta enviada:</p><pre>' + esc(s.final)
      + '</pre><p>Cómo la interpretó PubMed:</p><pre data-traduccion>…</pre><ul class="an-avisos" data-avisos></ul>'
      + (s.controlInclusion ? '<p>Artículos con tus filtros que no están con solo tus términos: ' + celda(s.controlInclusion) + '. Este control no certifica una instantánea del índice.</p>' : "")
      + '</div>';
  }

  const seccion = (id, titulo, contenido) => '<details class="an-detalle" data-seccion="' + id + '"><summary><span>' + titulo
    + '</span><span class="an-coste" data-coste></span></summary><div class="an-detalle-contenido">' + contenido + '</div></details>';

  const CERRAR = '<button type="button" class="an-accion" data-cerrar-analisis>Cerrar análisis</button>';

  function esqueleto(s) {
    const noAplicados = typeof window.filtrosNoAplicados === "function" ? window.filtrosNoAplicados() : [];
    let h = '<header class="an-cabecera"><h3>Análisis de resultados</h3>'
      + '<p class="an-estado" role="status" aria-live="polite" data-estado>Contando…</p><button type="button" class="an-accion" data-reintentar hidden>Reintentar</button>' + CERRAR + '</header>';
    if (noAplicados.length) h += '<p class="an-alerta">No se pudieron cargar estos filtros y no forman parte de las cifras: ' + esc(noAplicados.map(window.etiquetaFiltro).join(", ")) + '.</p>';
    h += panorama(s) + '<div class="an-detalles"><h4>Si quieres saber más</h4>' + (s.pasos.length > 1 ? "" : ultimoCambioHTML(s))
      + seccion("anios", "¿Cómo evoluciona el tema?", aniosHTML(s))
      + seccion("alcance", "¿Cuántos puedo leer gratis o en español?", alcanceHTML(s))
      + seccion("consulta", "Detalles técnicos y descarga", consultaHTML(s))
      + '</div><footer class="an-pie"><p>Cada cifra es un recuento de PubMed en este momento y abre sus artículos. Describen el conjunto: no dicen si los artículos son buenos ni si sirven para tu paciente.</p>'
      + '<button type="button" class="an-accion" data-a-filtros>Cambiar los filtros</button> ' + CERRAR + '</footer>';
    return h;
  }

  function programar() {
    // Invalidar YA: la respuesta anterior no puede pintar durante el debounce.
    if (actual) actual.control.abort();
    clearTimeout(temporizadorRecalculo);
    temporizadorRecalculo = setTimeout(analizar, ESPERA_RECALCULO_MS);
  }

  function consultasEn(raiz) {
    return [...new Set([...raiz.querySelectorAll(".an-num[data-q]")].map((el) => el.dataset.q))];
  }

  function vigente(s) { return s === actual && !s.control.signal.aborted && abierto; }

  function estadoCarga(s, forzar = false) {
    if (!vigente(s)) return;
    const el = panel.querySelector("[data-estado]");
    const hechas = s.resultados.size, total = s.solicitadas.size;
    if (el && (forzar || hechas === total || hechas % 5 === 0)) {
      el.textContent = hechas < total ? "Contando en PubMed: " + hechas + " de " + total + "…"
        : total + " recuentos · " + new Date().toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" })
          + (s.fallos ? " · " + s.fallos + " sin cifra" : "") + (s.revisar ? " · " + s.revisar + " por revisar" : "");
    }
    panel.querySelector("[data-reintentar]").hidden = !s.fallos || hechas < total;
    panel.querySelector(".an-rejas")?.setAttribute("aria-busy", String([...s.iniciales].some((q) => !s.resultados.has(q))));
  }

  function costes(s) {
    panel.querySelectorAll("[data-campo-anios] option").forEach((op) => {
      const consultas = Array.from({ length: anios }, (_, i) => new Date().getFullYear() - i)
        .flatMap((a) => [y(s.base, a + "[" + op.value + "]"), y(s.final, a + "[" + op.value + "]")]);
      const n = [...new Set(consultas)].filter((q) => !s.solicitadas.has(q)).length;
      op.textContent = (op.value === "dp" ? "Publicación" : "Entrada en PubMed")
        + (op.value === campoAnio ? "" : n ? " · " + n + " recuentos" : "");
    });
    panel.querySelectorAll("[data-seccion]").forEach((el) => {
      if (el.querySelector("[data-coste-propio]")) return;
      const n = consultasEn(el).filter((q) => !s.solicitadas.has(q)).length;
      el.querySelector("[data-coste]").textContent = n ? "Hace " + n + " recuentos" : "";
    });
  }

  async function solicitar(consultas, s) {
    // Una sección recién dibujada también necesita las cifras que ya estaban resueltas.
    consultas.forEach((q) => { if (s.resultados.has(q)) pintar(q, s.resultados.get(q)); });
    const nuevas = [...new Set(consultas)].filter((q) => !s.solicitadas.has(q));
    nuevas.forEach((q) => s.solicitadas.add(q));
    costes(s); estadoCarga(s, true);
    await Promise.all(nuevas.map(async (q) => {
      try {
        const d = await window.PubMedConsultas.contar(q, s.control.signal);
        if (!vigente(s)) return;
        if (!d || !esNumero(d.count)) throw new Error("Recuento inválido");
        s.resultados.set(q, d);
        if (!utilizable(d)) s.revisar++;
        pintar(q, d);
      } catch (e) {
        if (!vigente(s)) return;
        s.resultados.set(q, null); s.fallos++; pintar(q, null);
      } finally {
        if (vigente(s)) { derivar(s); estadoCarga(s); }
      }
    }));
  }

  function pintar(q, d) {
    panel.querySelectorAll(".an-num[data-q]").forEach((el) => {
      if (el.dataset.q !== q) return;
      el.classList.toggle("an-fallo", !d);
      el.classList.toggle("an-aviso", !!d && !utilizable(d));
      el.textContent = d ? num(d.count) + (utilizable(d) ? "" : " ⚠") : "fallo";
      const etiqueta = el.dataset.etiqueta || "Ver artículos en PubMed";
      el.setAttribute("aria-label", etiqueta + ": " + (d ? num(d.count) + " registros" : "recuento fallido") + ", abre una pestaña");
      el.title = !d ? "No se pudo calcular. No es un cero; puedes abrir la consulta."
        : !utilizable(d) ? "Revisar antes de interpretar: " + (avisosReales(d).join("; ") || "PubMed no devolvió traducción")
          : "Ver esta consulta en PubMed";
    });
  }

  function numero(s, q) {
    const d = s.resultados.get(q);
    return utilizable(d) ? d.count : undefined;
  }

  function ancho(id, fraccion) {
    const el = panel.querySelector('[data-barra="' + id + '"]');
    const valido = Number.isFinite(fraccion) && fraccion >= 0 && fraccion <= 1;
    if (el) {
      el.style.width = valido ? fraccion * 100 + "%" : "0%";
      el.parentElement.classList.toggle("an-sin-dato", !valido);
    }
  }

  function ponerFuera(el, q, valor, etiqueta) {
    el.textContent = num(valor);
    el.setAttribute("aria-label", etiqueta + ": " + num(valor) + " registros, abre una pestaña");
    el.href = urlPubMed(q);
  }

  // Las frases del resumen. Reglas, las mismas para cualquier tema y cualquier filtro:
  //   1. cuántos artículos quedan y de cuántos, y cuántas páginas de PubMed son;
  //   2. qué paso reduce más en proporción, si hay más de uno. Con un cero no dice de quién es: dos filtros pueden
  //      dejar cien cada uno y ninguno juntos, o dejarlo en cero uno solo, y el recorrido no los distingue;
  //   3. cuántos llevan etiqueta de guía o de revisión sistemática, porque es por donde se suele empezar a leer;
  //   4. qué etiquetas de tipo de estudio desaparecen del todo, si con solo los términos había cinco o más. Son
  //      etiquetas y no estudios: lo reciente puede no llevarla.
  // Sin una cifra fiable, la frase que la necesita no sale. Ninguna dice si eso está bien o mal.
  function resumir(s, inclusion) {
    const a = numero(s, s.base), b = numero(s, s.final), comparar = s.base !== s.final, frases = [];
    const articulos = (n) => (n === 1 ? " artículo" : " artículos");
    const ver = (q, n, que) => enlaceValor(q, n, que);
    const ruta = (id) => { const t = s.rutas.find((r) => r.id === id); return { ...t, a: numero(s, t.base), b: numero(s, t.final) }; };
    const paginas = esNumero(b) && b > POR_PAGINA ? " Son " + num(Math.ceil(b / POR_PAGINA)) + " páginas de " + POR_PAGINA + " en PubMed." : "";

    if (!comparar) {
      if (esNumero(a)) frases.push("Tu búsqueda recupera " + ver(s.base, a, "Tu búsqueda") + articulos(a) + "." + paginas + (a ? " Aún no lleva filtros: añade uno y aquí verás qué deja fuera." : ""));
    } else if (inclusion && esNumero(a) && esNumero(b) && b <= a) {
      const de = s.estado.termino ? "con solo tus términos hay " : "en todo PubMed hay ";
      frases.push(b === 0
        ? "Con todo lo que has elegido <strong>no queda ningún artículo</strong>; " + de + ver(s.base, a, TODA(s)) + "."
        : "Tus filtros dejan <strong>" + ver(s.final, b, TUYA) + articulos(b) + "</strong>; " + de + ver(s.base, a, TODA(s))
          + (a / b >= 10 ? ": queda 1 de cada " + num(Math.round(a / b)) : a > b ? ": queda el " + pct(b, a) : "") + "." + paginas);
    } else if (esNumero(b)) {
      frases.push("Con tus filtros hay " + ver(s.final, b, TUYA) + articulos(b) + "." + paginas);
    }

    const cifras = s.pasos.map((p) => numero(s, p.q));
    if (s.pasos.length > 2 && cifras.every(esNumero)) {
      const nombre = (p) => "«" + esc(p.detalle || p.etiqueta.replace(/^\+ /, "")) + "»";
      const vacio = cifras.findIndex((n, i) => i > 0 && n === 0 && cifras[i - 1] > 0);
      if (vacio > 0) {
        frases.push("Se queda en 0 al sumar " + nombre(s.pasos[vacio]) + " a lo anterior, que daba " + ver(s.pasos[vacio - 1].q, cifras[vacio - 1], "Antes de ese paso") + ". Puede ser ese filtro o su combinación con los demás: quítalos de uno en uno y mira la cifra.");
      } else {
        let mayor = 0;
        for (let i = 1; i < cifras.length; i++) {
          if (cifras[i] < cifras[i - 1] && (!mayor || cifras[i] / cifras[i - 1] < cifras[mayor] / cifras[mayor - 1])) mayor = i;
        }
        if (mayor) frases.push("En este orden, el paso que más reduce en proporción es " + nombre(s.pasos[mayor]) + ": de " + ver(s.pasos[mayor - 1].q, cifras[mayor - 1], "Antes de ese paso") + " a " + ver(s.pasos[mayor].q, cifras[mayor], "Después de ese paso") + ".");
      }
    }

    const guias = ruta("guia"), revisiones = ruta("sistematica");
    const hay = comparar ? "b" : "a", enlace = comparar ? "final" : "base";
    if (b !== 0 && esNumero(guias[hay]) && esNumero(revisiones[hay])) {
      frases.push((guias[hay] + revisiones[hay] === 0
        ? "Ninguno lleva etiqueta de guía ni de revisión sistemática."
        : "Para empezar a leer: " + ver(guias[enlace], guias[hay], guias.nombre) + " con etiqueta de guía y "
          + ver(revisiones[enlace], revisiones[hay], revisiones.nombre) + " de revisión sistemática.")
        + (comparar && inclusion && guias.b === 0 && guias.a > 0 ? " Con solo tus términos hay " + ver(guias.base, guias.a, guias.nombre) + (guias.a === 1 ? " guía." : " guías.") : ""));
    }

    if (comparar && inclusion && b > 0) {
      const perdidas = s.rutas.map((t) => ruta(t.id)).filter((t) => esNumero(t.a) && t.a >= 5 && t.b === 0 && t.id !== "guia");
      if (perdidas.length) frases.push("Ninguno de los que quedan lleva etiqueta de: " + perdidas.map((t) => t.nombre.toLowerCase() + " (había " + ver(t.base, t.a, t.nombre) + ")").join(", ") + ". Puede ser justo lo que buscas; lo más reciente quizá no la lleve aún.");
    }
    return frases;
  }

  function derivar(s) {
    if (!vigente(s)) return;
    const a = numero(s, s.base), b = numero(s, s.final);
    const comparar = s.base !== s.final;
    const inclusion = !comparar || numero(s, s.controlInclusion) === 0;
    const aviso = panel.querySelector("[data-comparacion-aviso]");
    const controlTerminado = !comparar || s.resultados.has(s.controlInclusion);
    if (aviso) {
      aviso.hidden = !comparar || !controlTerminado || inclusion;
      aviso.textContent = "PubMed no ha confirmado que tus filtros solo quiten artículos, así que no se calcula lo que queda fuera. Puedes contarlo fila a fila.";
    }
    const totalFuera = panel.querySelector("[data-fuera-total]");
    if (totalFuera) totalFuera.innerHTML = inclusion && esNumero(a) && esNumero(b) && b <= a
      ? enlaceValor(salvo(s.base, s.final), a - b, FUERA) : controlTerminado && s.resultados.has(s.base) && s.resultados.has(s.final) ? '<span class="an-sub">Sin comprobar</span>' : "…";

    s.rutas.forEach((t) => {
      const disponible = t.base ? numero(s, t.base) : undefined;
      const conservado = t.final ? numero(s, t.final) : undefined;
      const texto = panel.querySelector('[data-retencion="' + t.id + '"]');
      const fuera = panel.querySelector('[data-fuera="' + t.id + '"]');
      const medir = panel.querySelector('[data-medir-fuera="' + t.id + '"]');
      const qFuera = t.base ? salvo(t.base, s.final) : null;
      const medido = qFuera ? numero(s, qFuera) : undefined;
      const restaValida = inclusion && esNumero(disponible) && esNumero(conservado) && conservado <= disponible;
      if (comparar && fuera) {
        if (esNumero(medido)) ponerFuera(fuera, qFuera, medido, t.nombre + ", fuera");
        else if (restaValida) ponerFuera(fuera, qFuera, disponible - conservado, t.nombre + ", fuera");
        else {
          fuera.textContent = qFuera && s.resultados.has(qFuera) ? "fallo" : "Ver fuera";
          fuera.classList.toggle("an-fallo", !!qFuera && s.resultados.has(qFuera));
        }
        medir.hidden = esNumero(medido) || restaValida || !controlTerminado || s.solicitadas.has(qFuera);
      }
      if (!t.q) { texto.textContent = "Falta el filtro"; return; }
      if (comparar && restaValida) {
        ancho("ruta-" + t.id, disponible ? conservado / disponible : undefined);
        texto.textContent = disponible ? pct(conservado, disponible) + " se queda" : "No hay ninguno";
      } else if (!comparar && esNumero(disponible) && esNumero(a) && disponible <= a) {
        ancho("ruta-" + t.id, a ? disponible / a : undefined);
        texto.textContent = a ? pct(disponible, a) + " de tu búsqueda" : "No hay ninguno";
      } else {
        ancho("ruta-" + t.id, undefined);
        texto.textContent = esNumero(disponible) && esNumero(conservado) ? "Sin comprobar"
          : s.resultados.has(t.base) && s.resultados.has(t.final) ? "Sin cifra fiable" : "…";
      }
    });

    const elFrase = panel.querySelector("[data-frase]");
    // Esperar a toda la primera vista evita destacar la primera respuesta que llega.
    if ([...s.iniciales].every((q) => s.resultados.has(q))) {
      const frases = resumir(s, inclusion);
      const html = frases.map((f) => "<li>" + f + "</li>").join("");
      if (elFrase.dataset.html !== html) { // Sin cambios no se toca; con ellos, quien esté en un enlace sigue en él
        const enfocado = elFrase.contains(document.activeElement) ? document.activeElement.href : "";
        elFrase.dataset.html = html;
        elFrase.innerHTML = html;
        if (enfocado) ([...elFrase.querySelectorAll("a")].find((e) => e.href === enfocado) ?? panel.querySelector("[data-cerrar-analisis]")).focus({ preventScroll: true });
      }
      elFrase.hidden = !frases.length;
      const espera = panel.querySelector("[data-frase-espera]");
      espera.hidden = frases.length > 0;
      espera.textContent = "PubMed no ha dado cifras con las que se pueda resumir esta búsqueda.";
    }

    s.pasos.forEach((p, i) => {
      const n = numero(s, p.q), previo = i ? numero(s, s.pasos[i - 1].q) : undefined;
      ancho("paso" + i, a ? n / a : undefined);
      const el = panel.querySelector('[data-delta="' + i + '"]');
      if (el && i && esNumero(n) && esNumero(previo)) {
        const delta = n - previo;
        el.textContent = delta === 0 ? "sin cambio" : (delta < 0 ? "−" : "+") + num(Math.abs(delta)) + " (" + pct(Math.abs(delta), previo) + ")";
      }
    });
    ALCANCE.forEach((t, i) => {
      [["F", s.final, b], ["B", s.base, a]].forEach(([lado, q, total]) => {
        const el = panel.querySelector('[data-pct="alc' + lado + i + '"]'), n = numero(s, y(q, t.q));
        if (el) el.textContent = esNumero(n) && esNumero(total) && n <= total ? pct(n, total) : "";
      });
    });
    const lista = Array.from({ length: anios }, (_, i) => new Date().getFullYear() - i);
    const maximo = Math.max(0, ...lista.flatMap((a) => [numero(s, y(s.base, a + "[" + campoAnio + "]")) || 0, numero(s, y(s.final, a + "[" + campoAnio + "]")) || 0]));
    lista.forEach((anio) => {
      const na = numero(s, y(s.base, anio + "[" + campoAnio + "]")), nb = numero(s, y(s.final, anio + "[" + campoAnio + "]"));
      ancho("aB" + anio, maximo ? na / maximo : undefined); ancho("aF" + anio, maximo ? nb / maximo : undefined);
      const el = panel.querySelector('[data-pct="anio' + anio + '"]');
      if (el) el.textContent = inclusion && esNumero(na) && esNumero(nb) && nb <= na ? pct(nb, na) : "—";
    });
    const final = s.resultados.get(s.final);
    const traduccion = panel.querySelector("[data-traduccion]");
    if (traduccion && s.resultados.has(s.final)) traduccion.textContent = final?.traduccion || "No disponible: revisa el estado de esta consulta.";
    const avisos = panel.querySelector("[data-avisos]");
    if (avisos && final) avisos.innerHTML = avisosReales(final).map((a) => "<li>" + esc(a) + "</li>").join("")
      || (utilizable(final) ? "<li>Sin avisos de PubMed para esta consulta.</li>" : "<li>No se pudo verificar la traducción.</li>");
    window.PubMedAtlas?.actualizar(panel, s);
  }

  function analizar() {
    if (!abierto || !panel) return;
    if (actual) actual.control.abort();
    if (typeof window.estadoBusqueda !== "function" || typeof window.constructQuery !== "function") {
      panel.innerHTML = '<p class="an-alerta">No se puede leer la búsqueda de la página.</p>'; return;
    }
    const estado = window.estadoBusqueda(), final = window.constructQuery(estado.termino);
    if (!final) {
      actual = null;
      panel.innerHTML = '<header class="an-cabecera"><h3>Análisis de resultados</h3>' + CERRAR + '</header><p class="an-vacio">Escribe un tema o elige un filtro. Aquí verás qué tipos de estudio hay, cuántos son guías o revisiones y qué dejan fuera tus filtros.</p>'; return;
    }
    if (!window.PubMedConsultas) { panel.innerHTML = '<p class="an-alerta">Los recuentos de PubMed no están disponibles.</p>'; return; }
    const pasos = planificarPasos(estado), base = pasos[0].q;
    const s = { estado, final, base, pasos, antes: final !== estable ? estable : anterior, control: new AbortController(),
      controlInclusion: base !== final ? salvo(final, base) : null, resultados: new Map(), solicitadas: new Set(), fallos: 0, revisar: 0 };
    s.rutas = rutas(estado, base, final); actual = s;
    panel.innerHTML = esqueleto(s);
    window.PubMedAtlas?.montar(panel, s, { esc, celda, num, pct, urlPubMed, pintar,
      nombres: { toda: TODA(s), tuya: TUYA }, numero: (q) => numero(s, q), solicitar: (qs) => solicitar(qs, s), vigente: () => vigente(s), derivar: () => derivar(s) });
    panel.querySelectorAll("[data-seccion]").forEach((el) => el.addEventListener("toggle", () => {
      if (el.open && el.dataset.seccion !== "cruces" && vigente(s)) solicitar(consultasEn(el), s);
    }));
    const iniciales = [...new Set([base, final, ...s.rutas.flatMap((t) => [t.base, t.final]).filter(Boolean)])];
    if (s.controlInclusion) iniciales.push(s.controlInclusion);
    s.iniciales = new Set(iniciales);
    // El recorrido va detrás: son pocas consultas más y es lo que dice qué ha dejado la búsqueda sin artículos.
    solicitar(iniciales, s).then(() => { if (vigente(s)) solicitar(s.pasos.map((p) => p.q), s); });
    window.PubMedAtlas?.actualizar(panel, s);
  }

  function alternar() {
    abierto = !abierto; panel.hidden = !abierto;
    boton.classList.toggle("active", abierto); boton.setAttribute("aria-expanded", String(abierto));
    const rotulo = boton.querySelector("span");
    if (rotulo) rotulo.textContent = abierto ? "Cerrar análisis" : "Analizar resultados";
    if (abierto) {
      analizar();
      panel.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    } else if (actual) actual.control.abort();
  }

  function alCambiar(e) {
    pendiente = e.detail ? e.detail.consulta : null;
    clearTimeout(temporizadorEstable);
    temporizadorEstable = setTimeout(() => {
      if (pendiente && pendiente !== estable) { anterior = estable; estable = pendiente; }
    }, ESPERA_ESTABLE_MS);
    if (abierto) programar();
  }

  function init() {
    panel = document.getElementById("analisisPanel"); boton = document.getElementById("toggleAnalisisButton");
    if (!panel || !boton) return;
    boton.addEventListener("click", alternar); document.addEventListener("consulta-cambiada", alCambiar);
    const refrescarAnios = (foco) => {
      const detalle = panel.querySelector('[data-seccion="anios"]');
      detalle.querySelector(".an-detalle-contenido").innerHTML = aniosHTML(actual);
      detalle.querySelector(foco)?.focus();
      solicitar(consultasEn(detalle), actual); derivar(actual);
    };
    panel.addEventListener("change", (e) => {
      if (!e.target.matches("[data-campo-anios]") || !actual || !vigente(actual)) return;
      if (!["dp", "crdt"].includes(e.target.value)) return;
      campoAnio = e.target.value; refrescarAnios("[data-campo-anios]");
    });
    panel.addEventListener("click", (e) => {
      if (e.target.closest("[data-cerrar-analisis]")) { alternar(); boton.scrollIntoView({ block: "center" }); boton.focus({ preventScroll: true }); return; }
      if (e.target.closest("[data-reintentar]") && actual && vigente(actual)) {
        const fallidas = [...actual.resultados].filter(([, d]) => !d).map(([q]) => q);
        fallidas.forEach((q) => { actual.resultados.delete(q); actual.solicitadas.delete(q); });
        actual.fallos = 0;
        panel.querySelectorAll(".an-num.an-fallo[data-q]").forEach((el) => { el.textContent = "…"; el.classList.remove("an-fallo"); });
        solicitar(fallidas, actual);
        return;
      }
      if (e.target.closest("[data-a-filtros]")) { const f = document.getElementById("vistaFiltros"); window.verEnSuVista?.(f); f.scrollIntoView({ block: "start" }); window.enfocarPaso?.("filtros"); return; }
      const b = e.target.closest("button[data-anios], button[data-medir-fuera]");
      if (!b || !actual || !vigente(actual)) return;
      if (b.dataset.anios) {
        const n = Number(b.dataset.anios); if (n === anios) return;
        anios = n;
        refrescarAnios('[data-anios="' + n + '"]');
      } else {
        const t = actual.rutas.find((t) => t.id === b.dataset.medirFuera);
        if (t?.base) {
          b.disabled = true; b.textContent = "Calculando…";
          solicitar([salvo(t.base, actual.final)], actual);
        }
      }
    });
  }
  document.addEventListener("DOMContentLoaded", init);
  window.__analisisPubMed = { planificarPasos, composicion, TIPOS, ALCANCE, utilizable, resumir };
})();
