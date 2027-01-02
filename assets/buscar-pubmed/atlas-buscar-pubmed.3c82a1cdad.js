/* Panel de análisis: las barras de los tipos, la gráfica por años, la comparación de dos filtros y la descarga.
 * Trabaja sobre la sesión y la cola de analisis-buscar-pubmed.js, sin consultas propias salvo la comparación, que
 * son cuatro recuentos directos y solo si se piden.
 */
(function () {
  "use strict";
  const contextos = new WeakMap();
  const seguro = (n) => Number.isSafeInteger(n) && n >= 0;
  const and = (a, b) => "(" + a + ") AND (" + b + ")";
  const not = (a, b) => "(" + a + ") NOT (" + b + ")";
  const limpio = (t) => String(t).replace(/^[^\p{L}\p{N}]+/u, "").trim();

  function conjunto(universo, expresion) {
    return /^NOT\b\s*/i.test(expresion.trim())
      ? not(universo, expresion.trim().replace(/^NOT\b\s*/i, ""))
      : and(universo, expresion);
  }
  function consultasCruce(universo, expresionA, expresionB) {
    const a = conjunto(universo, expresionA), b = conjunto(universo, expresionB);
    return [and(a, b), not(a, b), not(b, a), not(universo, "(" + a + ") OR (" + b + ")")];
  }
  function evaluarCruce(valores, universo) {
    if (!seguro(universo) || valores.length !== 4 || !valores.every(seguro)) return { valido: false };
    const suma = valores.reduce((a, b) => a + b, 0);
    if (!Number.isSafeInteger(suma) || suma !== universo) return { valido: false };
    const union = valores[0] + valores[1] + valores[2];
    return { valido: true, suma, union, jaccard: union ? valores[0] / union : null };
  }
  function catalogo(s) {
    const rutas = s.rutas.filter((t) => t.q).map((t) => ({ id: "ruta:" + t.id, nombre: t.nombre, q: t.q, grupo: "Tipo de estudio" }));
    const filtros = Object.entries(window.filterMap || {}).filter(([, q]) => typeof q === "string" && q.trim())
      .map(([id, q]) => ({ id: "filtro:" + id, nombre: limpio(window.etiquetaFiltro(id)), q, grupo: "Filtro" }));
    return [...rutas, ...filtros];
  }
  function registro(s, cruce = null) {
    return {
      formato: "buscar-pubmed-atlas/1", generado_utc: new Date().toISOString(),
      fuente: "PubMed · NCBI ESearch", base: s.base, consulta_efectiva: s.final,
      filtros: [...s.estado.activos].map((id) => ({ id, nombre: limpio(window.etiquetaFiltro(id)), expresion: (window.filterMap || {})[id] || null })), operadores: s.estado.operadores,
      fecha: s.estado.fecha || null, trending: !!s.estado.trending,
      rutas: s.rutas.map((t) => ({ id: t.id, nombre: t.nombre, expresion: t.q || null, criterio: t.criterio })),
      recorrido: s.pasos.map((p) => ({ etiqueta: p.etiqueta, consulta: p.q })),
      cruce_seleccionado: cruce ? { universo: cruce.universo, lente_a: cruce.a, lente_b: cruce.b, consultas: cruce.qs, solicitado: cruce.solicitado } : null,
      recuentos: [...s.resultados].map(([consulta, dato]) => ({ consulta, estado: !dato ? "fallo" : window.__analisisPubMed.utilizable(dato) ? "utilizable" : "revisar", dato })),
      derivaciones: { fuera_por_ruta: "Base menos consulta efectiva, solo con inclusión y cifras verificadas.",
        cruces: "Cuatro regiones contadas directamente; Jaccard derivado solo si la partición suma el universo." },
      limites: ["Recuentos independientes, no una instantánea atómica.", "Rutas solapadas, no evaluaciones de calidad.", "Este registro no certifica el cumplimiento de PRISMA-S."]
    };
  }

  function montar(panel, s, api) {
    const c = { panel, s, api, modo: "tuyos", temporal: "conservados", catalogo: catalogo(s), cruce: null };
    contextos.set(panel, c);
    const { esc } = api, { toda, tuya } = api.nombres, comparar = s.base !== s.final;

    const cruces = document.createElement("details"); cruces.className = "an-detalle"; cruces.dataset.seccion = "cruces";
    cruces.innerHTML = '<summary><span>¿Se repiten dos filtros o aporta cada uno lo suyo?</span><span class="an-coste" data-coste data-coste-propio></span></summary><div class="an-detalle-contenido"><p class="an-nota">Elige dos filtros o tipos de estudio y verás cuántos artículos comparten y cuántos solo encuentra cada uno. Tu búsqueda no cambia.</p><div class="an-cruce-controles"><label>Primero (A)<select data-lente="a"></select></label><label>Segundo (B)<select data-lente="b"></select></label><label>Dentro de<select data-cruce-universo><option value="base">' + toda + '</option>' + (comparar ? '<option value="final">' + tuya + '</option>' : '') + '</select></label><button type="button" class="an-accion" data-calcular-cruce>Comparar · hasta 4 recuentos</button></div><p class="an-nota" data-cruce-definicion></p><div data-cruce-grafico></div><p class="an-nota" data-cruce-estado role="status" aria-live="polite"></p><details class="an-inspector"><summary data-region-titulo>Consulta del grupo elegido</summary><pre data-region-consulta></pre><a data-region-enlace target="_blank" rel="noopener">Abrir este grupo en PubMed</a></details></div>';
    const detalles = panel.querySelector(".an-detalles");
    detalles.querySelector('[data-seccion="consulta"]').before(cruces);
    const opciones = c.catalogo.map((t) => '<option value="' + esc(t.id) + '">' + esc(t.grupo + " · " + t.nombre) + '</option>').join("");
    cruces.querySelectorAll("[data-lente]").forEach((e) => { e.innerHTML = opciones; });
    cruces.querySelector('[data-lente="b"]').value = c.catalogo.find((t) => t.id === "ruta:sistematica")?.id || c.catalogo[1]?.id || c.catalogo[0]?.id;
    prepararCruce(c);

    const consulta = panel.querySelector('[data-seccion="consulta"]');
    consulta.querySelector(".an-detalle-contenido").insertAdjacentHTML("afterbegin", '<div class="an-exporta"><p class="an-nota">Para documentar la búsqueda en un trabajo: la estrategia en texto, o un fichero con cada consulta, cómo la entendió PubMed, su cifra y la hora.</p><button type="button" class="an-accion" data-copiar-estrategia>Copiar estrategia</button><button type="button" class="an-accion" data-exportar-registro>Descargar fichero</button><span data-exporta-estado role="status" class="an-nota"></span></div>');
    panel.addEventListener("click", async (e) => {
      const b = e.target.closest("button"); if (!b || !api.vigente()) return;
      if (b.dataset.atlasModo) { c.modo = b.dataset.atlasModo; api.derivar(); }
      if (b.dataset.temporalModo) { c.temporal = b.dataset.temporalModo; dibujarTemporal(c); }
      if (b.hasAttribute("data-calcular-cruce") && c.cruce) { c.cruce.solicitado = true; await api.solicitar(c.cruce.qs); actualizar(panel, s); }
      if (b.dataset.region !== undefined && c.cruce) { c.cruce.seleccion = Number(b.dataset.region); actualizarCruce(c); }
      if (b.hasAttribute("data-exportar-registro")) {
        const blob = new Blob([JSON.stringify(registro(s, c.cruce), null, 2)], { type: "application/json;charset=utf-8" });
        const url = URL.createObjectURL(blob), a = document.createElement("a");
        a.href = url; a.download = "pubmed-registro-" + new Date().toISOString().slice(0, 10) + ".json"; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        panel.querySelector("[data-exporta-estado]").textContent = "Registro preparado con las consultas de esta sesión.";
      }
      if (b.hasAttribute("data-copiar-estrategia")) {
        const texto = "PubMed · " + new Date().toISOString() + (comparar ? "\n\n" + tuya + ":\n" + s.final : "") + "\n\n" + toda + ":\n" + s.base + "\n\nFiltros: " + [...s.estado.activos].join(", ") + "\nNo certifica una revisión exhaustiva ni PRISMA-S.";
        try { await navigator.clipboard.writeText(texto); panel.querySelector("[data-exporta-estado]").textContent = "Estrategia copiada."; }
        catch { panel.querySelector("[data-exporta-estado]").textContent = "El navegador no permite copiar. Puedes seleccionar la consulta o descargar el registro."; }
      }
    }, { signal: s.control.signal });
    panel.addEventListener("change", (e) => { if (e.target.matches("[data-lente], [data-cruce-universo]") && api.vigente()) prepararCruce(c); }, { signal: s.control.signal });
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => { if (api.vigente()) dibujarTemporal(c); else ro.disconnect(); }) : null;
    if (ro) ro.observe(panel);
    s.control.signal.addEventListener("abort", () => ro?.disconnect(), { once: true });
  }

  function prepararCruce(c) {
    const { panel, s, api } = c;
    const a = c.catalogo.find((t) => t.id === panel.querySelector('[data-lente="a"]').value);
    const b = c.catalogo.find((t) => t.id === panel.querySelector('[data-lente="b"]').value);
    if (!a || !b) return;
    const universo = panel.querySelector("[data-cruce-universo]").value === "final" ? s.final : s.base;
    c.cruce = { a, b, universo, qs: consultasCruce(universo, a.q, b.q), seleccion: 0, solicitado: false };
    const nombres = ["En los dos", "Solo en A", "Solo en B", "En ninguno"];
    panel.querySelector("[data-cruce-grafico]").innerHTML = '<div class="an-particion" aria-hidden="true"><span></span><span></span><span></span><span></span></div><div class="an-regiones">' + nombres.map((n, i) => '<div class="an-region"><button type="button" data-region="' + i + '" aria-pressed="' + (i === 0) + '">' + n + '</button>' + api.celda(c.cruce.qs[i], "", n) + '</div>').join("") + '</div><p class="an-jaccard" data-jaccard></p>';
    panel.querySelector("[data-cruce-definicion]").textContent = "A: " + a.nombre + " · B: " + b.nombre + ".";
    c.cruce.qs.forEach((q) => { if (s.resultados.has(q)) api.pintar(q, s.resultados.get(q)); });
    actualizarCruce(c);
  }
  function actualizarCruce(c) {
    if (!c.cruce) return;
    const { panel, s, api } = c, t = c.cruce, valores = t.qs.map(api.numero);
    const r = evaluarCruce(valores, api.numero(t.universo));
    const pendientes = [...new Set(t.qs)].filter((q) => !s.solicitadas.has(q)).length;
    const b = panel.querySelector("[data-calcular-cruce]");
    const completo = t.qs.every((q) => s.resultados.has(q));
    b.disabled = !pendientes; b.textContent = pendientes ? "Comparar · " + pendientes + " recuentos" : completo ? "Comparado" : "Contando…";
    panel.querySelector('[data-seccion="cruces"] [data-coste]').textContent = pendientes ? "Hace " + pendientes + " recuentos" : completo ? "" : "Contando…";
    panel.querySelectorAll(".an-particion > span").forEach((el, i) => { el.style.flex = r.valido ? String(valores[i]) : "1"; el.classList.toggle("an-sin-dato", !r.valido); });
    panel.querySelector("[data-cruce-estado]").textContent = r.valido
      ? "Los cuatro grupos suman el total: las cifras encajan."
      : completo ? "Hay un fallo, un aviso de PubMed o recuentos que no encajan: no se dibujan proporciones."
        : t.solicitado ? "Contando los cuatro grupos…" : "No se cuenta nada hasta que pulses «Comparar».";
    const j = panel.querySelector("[data-jaccard]");
    // Una frase en vez del índice de Jaccard, que sigue en el fichero
    j.textContent = !r.valido ? "" : r.union === 0 ? "Ninguno de los dos encuentra artículos aquí."
      : "De los " + api.num(r.union) + " artículos que encuentra alguno de los dos, " + api.num(valores[0]) + " (" + api.pct(valores[0], r.union) + ") los encuentran ambos."
        + (valores[1] + valores[0] > 0 && valores[2] === 0 ? " El segundo no añade ninguno." : valores[2] + valores[0] > 0 && valores[1] === 0 ? " El primero no añade ninguno." : "");
    panel.querySelectorAll("[data-region]").forEach((el) => el.setAttribute("aria-pressed", String(Number(el.dataset.region) === t.seleccion)));
    const titulo = ["En los dos", "Solo en A", "Solo en B", "En ninguno"][t.seleccion];
    panel.querySelector("[data-region-titulo]").textContent = "Consulta de «" + titulo + "»";
    panel.querySelector("[data-region-consulta]").textContent = t.qs[t.seleccion];
    panel.querySelector("[data-region-enlace]").href = api.urlPubMed(t.qs[t.seleccion]);
  }

  function dibujarTemporal(c) {
    const { panel, s, api } = c, destino = panel.querySelector("[data-grafica-anios]");
    if (!destino || !destino.getBoundingClientRect().width) return;
    const anios = [...panel.querySelectorAll(".an-anios tbody tr")].map((tr) => Number(tr.querySelector("th").childNodes[0].textContent));
    if (!anios.length) return;
    const w = Math.max(260, Math.round(destino.getBoundingClientRect().width)), h = 215, l = 48, r = 24, t = 28, b = 30;
    const filtrado = s.base !== s.final, comparar = filtrado && c.temporal === "comparar";
    panel.querySelectorAll("[data-temporal-modo]").forEach((el) => el.setAttribute("aria-pressed", String(el.dataset.temporalModo === c.temporal)));
    panel.querySelector("[data-temporal-base]").hidden = !comparar;
    panel.querySelector("[data-temporal-escala]").textContent = comparar
      ? api.nombres.toda + " y " + api.nombres.tuya.toLowerCase() + ", en la misma escala."
      : (filtrado ? api.nombres.tuya : api.nombres.toda) + ", artículos por año.";
    const campo = panel.querySelector("[data-campo-anios]")?.value === "crdt" ? "crdt" : "dp";
    const series = (comparar ? [s.base, s.final] : [s.final]).map((q) => anios.slice().reverse().map((a) => api.numero(and(q, a + "[" + campo + "]"))));
    const max = Math.max(0, ...series.flat().filter(seguro));
    if (!series.some((serie) => serie.some(seguro))) { destino.innerHTML = '<p class="an-nota">La gráfica aparecerá con los recuentos. Un dato ausente nunca se dibuja como cero.</p>'; return; }
    const x = (i) => l + i * (w - l - r) / Math.max(1, anios.length - 1), y = (n) => h - b - (max ? n / max : 0) * (h - t - b);
    const orden = anios.slice().reverse(), enCurso = orden.indexOf(new Date().getFullYear());
    let svg = '<svg viewBox="0 0 ' + w + ' ' + h + '" aria-hidden="true" focusable="false">';
    if (enCurso >= 0) {
      const inicio = enCurso ? (x(enCurso - 1) + x(enCurso)) / 2 : l;
      svg += '<rect x="' + inicio + '" y="' + t + '" width="' + (w - 8 - inicio) + '" height="' + (h - t - b) + '" class="an-anio-incompleto"/><text x="' + (w - 8) + '" y="17" text-anchor="end">en curso</text>';
    }
    [0, 0.5, 1].forEach((p) => { const yy = y(max * p); svg += '<line x1="' + l + '" y1="' + yy + '" x2="' + (w - r) + '" y2="' + yy + '" class="an-rejilla"/><text x="' + (l - 7) + '" y="' + (yy + 4) + '" text-anchor="end">' + api.num(Math.round(max * p)) + '</text>'; });
    const indices = [...new Set([0, Math.floor((anios.length - 1) / 2), anios.length - 1])];
    indices.forEach((i) => { svg += '<text x="' + x(i) + '" y="' + (h - 7) + '" text-anchor="middle">' + orden[i] + '</text>'; });
    series.forEach((serie, k) => {
      let path = "", previo = false;
      // El año incompleto conserva su cifra, pero no prolonga la tendencia de años completos.
      serie.forEach((n, i) => { if (!seguro(n) || i === enCurso) { previo = false; return; } path += (previo ? " L" : " M") + x(i) + " " + y(n); previo = true; });
      svg += '<path d="' + path + '" class="an-linea ' + (comparar && !k ? "an-linea-base" : "an-linea-final") + '"/>';
      serie.forEach((n, i) => { if (seguro(n)) svg += '<circle cx="' + x(i) + '" cy="' + y(n) + '" r="' + (i === enCurso ? "4" : "3") + '" class="' + (comparar && !k ? "an-punto-base" : "an-punto-final") + (i === enCurso ? " an-punto-incompleto" : "") + '"/>'; });
    });
    destino.innerHTML = svg + '</svg>';
  }
  function actualizar(panel, s) {
    const c = contextos.get(panel); if (!c || c.s !== s) return;
    const { api } = c;
    const comparar = s.base !== s.final, total = api.numero(s.final);
    panel.querySelectorAll("[data-atlas-modo]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.atlasModo === c.modo)));
    panel.querySelector("[data-escala]").textContent = !comparar || c.modo === "tuyos"
      ? "La barra es la parte de tus resultados que es de ese tipo." : "La barra es la parte de cada tipo que se queda al poner tus filtros.";
    panel.querySelector("[data-titulo-barra]").textContent = !comparar || c.modo === "tuyos" ? "De tus resultados" : "Se queda";
    // «Cuántos se quedan» ya lo ha puesto el panel, que es quien comprueba si se puede restar
    if (comparar && c.modo === "tuyos") s.rutas.forEach((t) => {
      const b = api.numero(t.final), el = panel.querySelector('[data-ruta="' + t.id + '"]');
      const valido = seguro(b) && seguro(total) && total > 0 && b <= total;
      const relleno = el.querySelector('[data-barra="ruta-' + t.id + '"]');
      relleno.style.width = valido ? 100 * b / total + "%" : "0%";
      relleno.parentElement.classList.toggle("an-sin-dato", !valido);
      el.querySelector("[data-retencion]").textContent = valido ? api.pct(b, total) : total === 0 ? "—" : s.resultados.has(t.final) ? "Sin cifra fiable" : "…";
    });
    actualizarCruce(c);
    dibujarTemporal(c);
  }
  window.PubMedAtlas = { montar, actualizar, consultasCruce, conjunto, evaluarCruce, registro };
})();
