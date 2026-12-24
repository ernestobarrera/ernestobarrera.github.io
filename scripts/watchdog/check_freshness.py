#!/usr/bin/env python3
"""
Watchdog de frescura del entorno MedCheck.

Comprueba que los datos que el sitio sirve desde Cloudflare KV se han
actualizado dentro de la ventana esperada de cada fuente. Si alguna esta
obsoleta, avisa por email (Resend) y termina con codigo != 0 (rojo en Actions,
lo que ademas dispara el email nativo de fallo de GitHub como respaldo).

Lee las claves KV `*:meta` (objeto meta ligero que publican los ETL). Usa el
campo `generated_at` (cuando corrio nuestro pipeline) si esta presente; si no,
cae a la fecha de la fuente (`list_prescription_date` / `download_date`).

Variables de entorno
--------------------
Requeridas (lectura de KV):
  CF_ACCOUNT_ID
  CF_KV_NAMESPACE_ID
  CF_API_TOKEN_RO   (o CF_API_TOKEN como fallback)

Opcionales (aviso por email; si faltan, solo se usa el codigo de salida y el
email nativo de GitHub al fallar el workflow):
  RESEND_API_KEY
  ALERT_EMAIL_TO
  ALERT_EMAIL_FROM  (default: onboarding@resend.dev)
"""
from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

# Fuentes vigiladas. max_age_days = cadencia esperada + margen.
#   biomarkers -> diaria; sns-catalog, bifimed y packs -> mensual.
SOURCES = [
    {
        "key": "biomarkers:meta",
        "workflow": "etl-biomarkers.yml",
        "label": "Biomarcadores PGx (AEMPS)",
        "date_fields": ["generated_at", "list_prescription_date"],
        "max_age_days": 4,
    },
    {
        "key": "sns-catalog:meta",
        "workflow": "etl-sns-catalog.yml",
        "label": "Nomenclator SNS (Min. Sanidad)",
        "date_fields": ["generated_at", "download_date"],
        "max_age_days": 40,
    },
    {
        "key": "bifimed:meta",
        "workflow": "etl-bifimed.yml",
        "label": "BIFIMED financiacion (SNS)",
        "date_fields": ["generated_at", "download_date"],
        "max_age_days": 40,
    },
    {
        "key": "packs:meta",
        "workflow": "etl-packs.yml",
        "label": "Indice de envases (CIMA)",
        "date_fields": ["generated_at"],
        "max_age_days": 40,
    },
    # Entra el 05/10/2026, al retirar el umbral de edad de `materiales-catalog.json` en el repo.
    # Aquel medía si la AEMPS publica materiales nuevos —cosa que no depende de nosotros y que
    # nadie puede arreglar—; esto mide que NUESTRO ETL sigue corriendo, que es lo vigilable. La
    # clave vale para eso porque el paso de KV del workflow no lleva condicion de cambio: sube
    # `generated_at` en cada pasada aunque el catalogo venga identico. Cadencia mensual (dia 6),
    # asi que 40 dias es el mismo margen que sus hermanos.
    {
        "key": "materiales:meta",
        "workflow": "etl-materiales.yml",
        "label": "Catalogo de materiales informativos (AEMPS)",
        "date_fields": ["generated_at"],
        "max_age_days": 40,
    },
    # Entra el 02/11/2026 por el mismo motivo que `materiales:meta`. El ETL de MedyNut solo
    # commitea si el indice CAMBIA, y el fichero del repo se quedo con generated_at del 18/09
    # mientras el run del 07/10 salia en verde sin cambios: el watchdog fallo cada dia desde el
    # 28/10 por un dato al dia. El paso de KV no lleva condicion de cambio. Cadencia mensual (dia 7).
    {
        "key": "medynut:meta",
        "workflow": "etl-medynut.yml",
        "label": "Indice de fichas MedyNut (SENPE)",
        "date_fields": ["generated_at"],
        "max_age_days": 40,
    },
    # Cadencia anual: el Ministerio publico la tabla de 2025 el 1 de abril de 2026. 400 dias deja
    # margen para un retraso de un par de meses sin ruido; mas alla de eso hay que mirarlo.
    #
    # `fuente_fecha` va PRIMERO y `generated_at` NO esta en la lista, a diferencia del resto de
    # fuentes. El motivo: el ETL corre cada mes y refresca `generated_at` aunque siga publicando el
    # mismo periodo, asi que vigilar esa fecha seria vigilar nuestro propio reloj y el watchdog
    # seguiria verde para siempre aunque el Ministerio dejase de publicar años nuevos.
    {
        "key": "utilizacion:meta",
        "workflow": "etl-utilizacion.yml",
        "label": "Utilizacion observada (recetas SNS por ATC)",
        "date_fields": ["fuente_fecha"],
        "max_age_days": 400,
    },
]

# ---------------------------------------------------------------------------
# Segunda capa: los ficheros de datos del repo.
#
# La lista SOURCES de arriba cubre lo que vive en KV. Pero los indices que sirve
# GitHub Pages (assets/data/*.json) no estaban vigilados por NADIE, y no por
# descuido: el watchdog llevaba sus fuentes escritas dentro, asi que un fichero
# nuevo era invisible hasta que alguien se acordaba de inscribirlo. Eso es lo que
# dejo packs-index.json 27 dias a la deriva sin que nada avisara.
#
# Aqui no hay lista. Se RECORRE el directorio y se contrasta contra el manifiesto
# assets/data/_fuentes.json. Un fichero sin declarar es un AVISO, no un silencio:
# la red informa de sus propios agujeros en vez de exigir que se los tapen.
REPO = Path(__file__).resolve().parents[2]
DATA_DIR = REPO / "assets" / "data"
MANIFEST = DATA_DIR / "_fuentes.json"

ACTIONS_URL = "https://github.com/ernestobarrera/ernestobarrera.github.io/actions"


def _que_hacer(workflow: str | None) -> str:
    """Que significa un dato viejo y donde mirar.

    Un aviso que solo dice «N problema(s)» se lee como falso positivo y se archiva. Paso el
    16/10/2026: el indice de envases llevaba once dias sin renovarse porque su ETL aborto el
    05/10 por un guardarrail, se corrigio el umbral ese mismo dia y nadie relanzo el ETL.
    """
    if not workflow:
        return "Su ETL no lo ha renovado; revisa los workflows en " + ACTIONS_URL
    nombre = Path(workflow).name
    return (
        f"Su ETL ({nombre}) no lo ha renovado: mira su ultima ejecucion en "
        f"{ACTIONS_URL}/workflows/{nombre} . Si fallo o aborto por un guardarrail, corrige la "
        "causa y relanzalo a mano (Run workflow); si no, el dato sigue viejo hasta la proxima pasada."
    )


def _dig(obj, ruta):
    """Lee 'a.b.c' dentro de un dict; None si falta cualquier tramo."""
    for parte in ruta.split("."):
        if not isinstance(obj, dict) or parte not in obj:
            return None
        obj = obj[parte]
    return obj


def check_repo_data(now):
    """Devuelve (problemas, lineas) de los ficheros de assets/data."""
    problems: list[str] = []
    lines: list[str] = []

    if not MANIFEST.exists():
        return ([f"No existe el manifiesto {MANIFEST.relative_to(REPO)}"],
                ["[ERROR]   falta assets/data/_fuentes.json"])

    manifiesto = json.loads(MANIFEST.read_text(encoding="utf-8")).get("ficheros", {})
    en_disco = {p.name for p in DATA_DIR.glob("*.json") if p.name != "_fuentes.json"}

    # (a) Ficheros que existen y nadie ha declarado. Este es el aviso que no habia.
    for nombre in sorted(en_disco - set(manifiesto)):
        problems.append(
            f"{nombre}: existe en assets/data y NO esta declarado en _fuentes.json "
            f"(nadie sabe de donde sale ni cada cuanto caduca)"
        )
        lines.append(f"[SIN DECLARAR] {nombre}")

    # (b) Declarados que ya no existen: el manifiesto miente.
    for nombre in sorted(set(manifiesto) - en_disco):
        problems.append(f"{nombre}: declarado en _fuentes.json pero el fichero no existe")
        lines.append(f"[FALTA]   {nombre}: declarado y ausente")

    # (c) Edad de los que declaran umbral.
    for nombre in sorted(en_disco & set(manifiesto)):
        decl = manifiesto[nombre] or {}
        umbral = decl.get("max_age_days")
        campo = decl.get("campo_fecha")

        if umbral is None:
            # Declarar que no se vigila es una AFIRMACION, no un olvido: queda escrita. Y si lo
            # vigila otro (su ETL, con centinela y latido), se dice quien.
            if decl.get("vigilancia"):
                lines.append(f"[VIGILADO POR SU ETL] {nombre}: {decl['vigilancia']}")
            else:
                lines.append(f"[NO VIGILADO] {nombre}: {decl.get('mantenimiento', '?')}")
            continue

        if not campo:
            problems.append(f"{nombre}: declara max_age_days={umbral} pero no dice en que campo esta la fecha")
            lines.append(f"[ERROR]   {nombre}: umbral sin campo_fecha")
            continue

        try:
            contenido = json.loads((DATA_DIR / nombre).read_text(encoding="utf-8"))
        except Exception as exc:  # noqa: BLE001
            problems.append(f"{nombre}: no se pudo leer ({exc})")
            lines.append(f"[ERROR]   {nombre}: ilegible")
            continue

        dt = parse_date(_dig(contenido, campo))
        if dt is None:
            problems.append(f"{nombre}: sin fecha valida en '{campo}'")
            lines.append(f"[ERROR]   {nombre}: falta o no parsea {campo}")
            continue

        age_days = (now - dt).total_seconds() / 86400
        if age_days > umbral:
            problems.append(
                f"{nombre}: {age_days:.1f} dias (umbral {umbral}; {campo}). "
                + _que_hacer(decl.get("workflow"))
            )
            estado = "OBSOLETO"
        else:
            estado = "OK"
        lines.append(f"[{estado}] {nombre}: {age_days:.1f} dias (umbral {umbral}, campo {campo})")

    # (d) Contrato de vistas materializadas (2026-09-14).
    #
    # `max_age_days` vigila la edad del FICHERO; esto vigila la del DATO que lleva dentro. Son
    # cosas distintas: una vista regenerada hoy puede contener un snapshot de hace semanas, y
    # vigilar la fecha de generacion propia es vigilar nuestro reloj, no el de la fuente. La
    # leccion ya estaba aprendida para `utilizacion` —donde `fuente_fecha` va primero y
    # `generated_at` esta fuera de la lista a proposito— y no se aplicaba en ningun otro sitio.
    #
    # Contrato: docs/medcheck/private/2026-09-14_contrato-indices-precompilados.md
    for nombre in sorted(en_disco & set(manifiesto)):
        decl = manifiesto[nombre] or {}
        if decl.get("mantenimiento") != "auto":
            continue

        desfase = decl.get("desfase_dato_max_days")
        campo_fuente = decl.get("campo_fecha_fuente")

        if desfase is not None and not campo_fuente:
            # Un umbral sin decir donde esta la fecha es un umbral que no vigila nada.
            problems.append(
                f"{nombre}: declara desfase_dato_max_days={desfase} pero no dice en que campo "
                f"esta la fecha de la fuente (campo_fecha_fuente)"
            )
            lines.append(f"[ERROR]   {nombre}: desfase sin campo_fecha_fuente")
        elif desfase is not None:
            try:
                contenido = json.loads((DATA_DIR / nombre).read_text(encoding="utf-8"))
            except Exception as exc:  # noqa: BLE001
                problems.append(f"{nombre}: no se pudo leer para el desfase del dato ({exc})")
                lines.append(f"[ERROR]   {nombre}: ilegible")
                contenido = None

            if contenido is not None:
                dt = parse_date(_dig(contenido, campo_fuente))
                if dt is None:
                    problems.append(f"{nombre}: sin fecha valida del dato en '{campo_fuente}'")
                    lines.append(f"[ERROR]   {nombre}: falta o no parsea {campo_fuente}")
                else:
                    dias = (now - dt).total_seconds() / 86400
                    if dias > desfase:
                        problems.append(
                            f"{nombre}: el DATO tiene {dias:.1f} dias "
                            f"(desfase maximo {desfase}; {campo_fuente}). "
                            + _que_hacer(decl.get("workflow"))
                        )
                        estado_dato = "DATO VIEJO"
                    else:
                        estado_dato = "DATO OK"
                    lines.append(
                        f"[{estado_dato}] {nombre}: {dias:.1f} dias "
                        f"(maximo {desfase}, campo {campo_fuente})"
                    )

        # Degradacion: se declara o se dice que no. Callarlo no vale, pero tampoco es un fallo
        # que deba despertar a nadie de madrugada: es deuda visible en el informe.
        if "degradacion" not in decl:
            lines.append(f"[SIN CONTRATO] {nombre}: no declara degradacion")
        elif decl.get("degradacion") is None:
            lines.append(f"[SIN DEGRADACION] {nombre}: declarado sin degradacion")

        # Un sello escrito y que nadie compara es el sello de un padre, no el de la vista.
        for sello, contra in (decl.get("sellos") or {}).items():
            if not contra:
                lines.append(f"[SELLO SIN CONTRASTAR] {nombre}: {sello}")

    return problems, lines


CF_API = "https://api.cloudflare.com/client/v4"
def check_latidos():
    """Tercera capa: ¿han CORRIDO las tareas programadas?

    Las dos primeras capas miran la edad del DATO, y eso deja un hueco que costo once dias
    descubrir. El 07/09/2026 el ETL de MedyNut se colgo y GitHub lo mato por tiempo: el run
    acabo como `cancelled`, que es la unica conclusion de la que GitHub NO manda correo. El
    dato tenia 23 dias y su umbral son 40, asi que esta capa callaba con razon, y el unico
    vigilante que lo veia —`check-runs.mjs`— habia que lanzarlo a mano. Tres vigilantes y
    ninguno hablo.

    Lo que lee aqui lo produce `check-runs.mjs --json`, que si sabe de latidos. Se pasa por
    fichero y no se reimplementa: dos implementaciones del mismo criterio acaban
    discrepando, y la que calla gana siempre.

    `CONTRATO:` sin la variable, esta capa no corre y lo dice (una pasada local sin node es
    legitima). CON la variable y sin fichero legible, es PROBLEMA: se esperaba una respuesta
    y no la hay, y eso no puede pasar por un aprobado.
    """
    ruta = os.environ.get("WATCHDOG_LATIDOS_JSON")
    if not ruta:
        return [], ["(no declarado: esta pasada no mira los latidos)"]
    try:
        with open(ruta, encoding="utf-8") as fh:
            datos = json.load(fh)
    except Exception as exc:  # noqa: BLE001
        return (
            [f"latidos: se esperaba el informe de check-runs y no se pudo leer ({exc})"],
            [f"[ERROR]    no se pudo leer {ruta}: {exc}"],
        )

    problems, lines = [], []
    for fila in datos.get("filas", []):
        estado = fila.get("estado", "?")
        etiqueta = f"{estado}: {fila.get('nombre', '?')} — {fila.get('detalle', '')}"
        if fila.get("problema"):
            problems.append(f"latido de «{fila.get('nombre', '?')}»: {estado} — {fila.get('detalle', '')}")
            lines.append("[PARADO]   " + etiqueta)
        elif estado == "INCONCLUSO":
            lines.append("[?]        " + etiqueta)
        else:
            lines.append("[OK]       " + etiqueta)

    inconclusos = int(datos.get("inconclusos") or 0)
    if inconclusos:
        # No se pudo preguntar por alguno. Dentro de Actions eso no deberia pasar nunca, asi
        # que cuenta: un inconcluso que nadie mira es el aprobado en falso de siempre.
        problems.append(
            f"latidos: {inconclusos} workflow(s) no se pudieron comprobar (ver el detalle)"
        )
    return problems, lines


# ---------------------------------------------------------------------------
# Cuarta capa: ¿esta VIVO el Worker? (30/09/2026)
#
# Las tres capas anteriores leen KV por la API de Cloudflare y el repo por disco: ninguna pasa
# por el Worker. Si el Worker se cae o empieza a dar errores, MedCheck deja de buscar y el
# watchdog sigue en verde, porque los datos que vigila estan intactos. Hasta hoy eso solo lo
# veia `medcheck-smoke.mjs`, que se lanza a mano.
#
# Dos sondas, las mismas que el smoke: /health (el Worker responde) y una busqueda real
# (el Worker llega a CIMA y devuelve resultados). La segunda es la que importa: un Worker
# que contesta /health pero no busca es un MedCheck roto.
#
# `X-MC-Autocomplete: 1` para que la sonda diaria no ensucie la analitica D1 (el Worker no
# registra nada con esa cabecera). El User-Agent explicito NO es cosmetico: Cloudflare
# rechaza con 403 (error 1010) la firma por defecto de urllib; sin el, esta capa mandaria
# una falsa alarma cada manana.
#
# Un fallo se reintenta una vez antes de contar: la sonda corre una vez al dia y un parpadeo
# de red no debe despertar a nadie. Dos fallos seguidos, si.
# ---------------------------------------------------------------------------
WORKER_UA = "medcheck-watchdog/1.0 (+github-actions)"
WORKER_REINTENTO_S = 20


def _http_json(url: str, headers: dict) -> tuple[int, object]:
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        return exc.code, None


def _pausa(segundos: float) -> None:
    import time
    time.sleep(segundos)


def _sonda_health(base: str) -> str | None:
    """None si esta bien; si no, el motivo."""
    status, body = _http_json(f"{base}/health", {"User-Agent": WORKER_UA})
    if status == 200 and isinstance(body, dict) and body.get("status") == "ok":
        return None
    return f"HTTP {status}, status={body.get('status') if isinstance(body, dict) else '—'}"


def _sonda_busqueda(base: str) -> str | None:
    status, body = _http_json(
        f"{base}/medicamentos?nombre=omeprazol",
        {"User-Agent": WORKER_UA, "X-MC-Autocomplete": "1"},
    )
    n = len(body.get("resultados") or []) if isinstance(body, dict) else 0
    if status == 200 and n > 0:
        return None
    return f"HTTP {status}, {n} resultados para omeprazol"


def check_worker():
    """`CONTRATO:` igual que los latidos. Sin WATCHDOG_WORKER_URL la capa no corre y lo dice;
    con ella, no poder preguntar (excepcion de red) es PROBLEMA, nunca aprobado."""
    base = (os.environ.get("WATCHDOG_WORKER_URL") or "").rstrip("/")
    if not base:
        return [], ["(no declarado: esta pasada no mira el Worker)"]

    problems, lines = [], []
    for nombre, sonda in (("/health", _sonda_health), ("busqueda via proxy", _sonda_busqueda)):
        motivo = None
        for intento in (1, 2):
            try:
                motivo = sonda(base)
            except Exception as exc:  # noqa: BLE001
                motivo = f"sin respuesta ({exc})"
            if motivo is None:
                break
            if intento == 1:
                _pausa(WORKER_REINTENTO_S)
        if motivo is None:
            lines.append(f"[OK]       Worker {nombre}")
        else:
            problems.append(f"Worker {nombre}: {motivo} (fallo dos veces seguidas)")
            lines.append(f"[CAIDO]    Worker {nombre}: {motivo}")
    return problems, lines


# ---------------------------------------------------------------------------
# Quinta capa: las cartas de seguridad de la AEMPS (24/12/2026)
#
# El navegador las lee EN VIVO del mismo listado que alimenta la tabla de la web de la AEMPS, asi
# que no hay copia nuestra que envejezca. Lo que puede fallar es ajeno y seria silencioso: que la
# AEMPS mude la tabla a otro sitio y deje ese listado congelado, que cambie su forma o retire el
# permiso CORS, o que se rompan los PDF. Eso es lo que se mira aqui, y nada mas.
CARTAS_PAGINA = ("https://www.aemps.gob.es/medicamentos-de-uso-humano/farmacovigilancia-de-medicamentos-"
                 "de-uso-humano/cartas-de-seguridad-a-los-profesionales-sanitarios/")
CARTAS_ORIGEN = "https://docswebaemps.aemps.es"
CARTAS_TABLA = "docswebaemps.aemps.es/cartasfarmacovigilancia"
SITIO = "https://ernestobarrera.github.io"
CARTAS_MINIMO = 400  # 413 el 24/12/2026; el listado solo crece
# El mayor hueco entre cartas de 2007 a 2026 es de 8 meses.
CARTAS_MESES_SIN_NUEVAS = 10
# Rotos en la propia AEMPS desde antes de publicar esto; ningun medicamento de CIMA los enseña.
CARTAS_PDF_ROTOS = {"NELFINAVIR.pdf"}
CARTAS_REINTENTOS = 3
MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto",
         "septiembre", "octubre", "noviembre", "diciembre"]


def _http_cartas(url: str, method: str = "GET") -> tuple[int, dict, str]:
    """(estado, cabeceras en minusculas, cuerpo). Un 404 es respuesta; sin red, excepcion."""
    req = urllib.request.Request(url, method=method, headers={"User-Agent": WORKER_UA, "Origin": SITIO})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            cuerpo = "" if method == "HEAD" else resp.read().decode("utf-8", "replace")
            return resp.status, {k.lower(): v for k, v in resp.headers.items()}, cuerpo
    except urllib.error.HTTPError as exc:
        return exc.code, {}, ""


def _mes_carta(fecha) -> int:
    """«febrero-2026», «Febrero 2026», «agosto-24» -> meses desde el año 0. 0 si no se lee."""
    import re
    m = re.match(r"^([a-zñ]+)[\s-]+(\d{4}|\d{2})$", str(fecha or "").strip().lower())
    if not m or m.group(1) not in MESES:
        return 0
    anio = int(m.group(2)) + (2000 if len(m.group(2)) == 2 else 0)
    return anio * 12 + MESES.index(m.group(1))


def _sonda_pagina_cartas() -> str | None:
    status, _, cuerpo = _http_cartas(CARTAS_PAGINA)
    if status != 200:
        return f"la pagina oficial responde HTTP {status}: el enlace de MedCheck esta roto"
    if CARTAS_TABLA not in cuerpo:
        return "la pagina oficial ya no enseña esa tabla: la AEMPS puede haberla mudado y MedCheck leer una congelada"
    return None


def _sonda_listado_cartas(now) -> tuple[str | None, list[dict]]:
    status, cab, cuerpo = _http_cartas(f"{CARTAS_ORIGEN}/php/mostrar.php")
    if status != 200:
        return f"el listado responde HTTP {status}", []
    if cab.get("access-control-allow-origin") not in ("*", SITIO):
        return "el listado ya no permite que lo lea MedCheck (CORS)", []
    try:
        lista = json.loads(cuerpo)
    except ValueError:
        return "el listado ya no es JSON", []
    validas = [c for c in lista if isinstance(c, dict) and c.get("asunto") and c.get("rutaPDF")
               and c.get("principioActivo")] if isinstance(lista, list) else []
    if len(validas) < CARTAS_MINIMO:
        return f"el listado trae {len(validas)} cartas con la forma esperada (minimo {CARTAS_MINIMO})", []
    meses = now.year * 12 + now.month - 1 - max(_mes_carta(c.get("fecha")) for c in validas)
    if meses > CARTAS_MESES_SIN_NUEVAS:
        return f"la ultima carta es de hace {meses} meses: el listado puede estar congelado", validas
    return None, validas


def _pdf_roto(ruta: str) -> str | None:
    """None si el PDF se sirve; si no, el motivo, tras reintentar."""
    motivo = None
    for intento in range(CARTAS_REINTENTOS):
        if intento:
            _pausa(2)
        try:
            status, cab, _ = _http_cartas(f"{CARTAS_ORIGEN}/PDF/{urllib.parse.quote(ruta, safe='')}", "HEAD")
            if status == 200 and "pdf" in cab.get("content-type", ""):
                return None
            motivo = f"HTTP {status}"
        except Exception as exc:  # noqa: BLE001
            motivo = f"sin respuesta ({exc})"
    return motivo


def check_cartas(now):
    """`CONTRATO:` igual que el Worker: sin WATCHDOG_CARTAS no corre y lo dice; con ella, no poder
    preguntar es PROBLEMA, nunca aprobado."""
    if os.environ.get("WATCHDOG_CARTAS") != "1":
        return [], ["(no declarado: esta pasada no mira las cartas de la AEMPS)"]

    problems, lines, cartas = [], [], []

    def listado():
        nonlocal cartas
        motivo, cartas = _sonda_listado_cartas(now)
        return motivo

    for nombre, sonda in (("pagina oficial", _sonda_pagina_cartas), ("listado", listado)):
        motivo = None
        for intento in range(CARTAS_REINTENTOS):
            if intento:
                _pausa(WORKER_REINTENTO_S)
            try:
                motivo = sonda()
            except Exception as exc:  # noqa: BLE001
                motivo = f"sin respuesta ({exc})"
            if motivo is None:
                break
        if motivo is None:
            lines.append(f"[OK]       Cartas AEMPS, {nombre}")
        else:
            problems.append(f"Cartas de seguridad de la AEMPS, {nombre}: {motivo}. Mira {CARTAS_PAGINA}")
            lines.append(f"[FALLA]    Cartas AEMPS, {nombre}: {motivo}")

    if cartas:
        from concurrent.futures import ThreadPoolExecutor
        rutas = sorted({str(c["rutaPDF"]) for c in cartas} - CARTAS_PDF_ROTOS)
        with ThreadPoolExecutor(max_workers=6) as grupo:
            rotos = [(r, m) for r, m in zip(rutas, grupo.map(_pdf_roto, rutas)) if m]
        if rotos:
            detalle = "; ".join(f"{r} ({m})" for r, m in rotos[:5])
            problems.append(f"Cartas de seguridad de la AEMPS: {len(rotos)} de {len(rutas)} PDF no se abren: {detalle}")
            lines.append(f"[FALLA]    Cartas AEMPS, PDF: {len(rotos)} de {len(rutas)} no se abren")
        else:
            lines.append(f"[OK]       Cartas AEMPS, PDF: {len(rutas)} se abren")
    return problems, lines


RESEND_API = "https://api.resend.com/emails"


def _env(*names: str) -> str | None:
    for name in names:
        value = os.environ.get(name)
        if value:
            return value
    return None


def read_kv(account_id: str, namespace_id: str, token: str, key: str) -> dict | None:
    enc_key = urllib.parse.quote(key, safe="")
    url = f"{CF_API}/accounts/{account_id}/storage/kv/namespaces/{namespace_id}/values/{enc_key}"
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            return None
        raise


def parse_date(value) -> datetime | None:
    if not value:
        return None
    text = str(value).strip().replace("Z", "+00:00")
    dt: datetime | None
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        dt = None
        for fmt in ("%d/%m/%Y", "%Y/%m/%d"):
            try:
                dt = datetime.strptime(text, fmt)
                break
            except ValueError:
                continue
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def send_email(api_key: str, to: str, sender: str, subject: str, text: str) -> int:
    payload = json.dumps(
        {"from": sender, "to": [to], "subject": subject, "text": text}
    ).encode("utf-8")
    req = urllib.request.Request(
        RESEND_API,
        data=payload,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.status


def avisos_de_contenido(label: str, meta: dict) -> list[str]:
    """Un dato FRESCO puede venir estropeado. El 18/12/2026 el Nomenclator perdio la frase de la
    ficha tecnica en 228 medicamentos con la fecha al dia y el mismo numero de registros: todas las
    capas de este watchdog callaron con razon. El ETL marca en su meta el cambio masivo respecto a
    la edicion anterior; aqui solo se cuenta. Sale una vez: la edicion siguiente vuelve a cero."""
    cambio = meta.get("descripciones_cambiadas") or {}
    if not cambio.get("masivo"):
        return []
    return [
        f"{label}: la AEMPS ha cambiado de golpe {cambio.get('cambiadas')} de {cambio.get('comunes')} "
        f"descripciones de biomarcadores respecto a la edicion del {cambio.get('desde')} (lo normal es 0). "
        "Puede ser una actualizacion correcta o un error suyo, como el del 18/12/2026: pide a Claude que "
        "compare las dos ediciones; los artefactos del ETL se borran a los 7 dias."
    ]


def main() -> int:
    # Modo prueba: envia un email de prueba y termina. Sirve para validar Resend
    # sin esperar a que una fuente se quede obsoleta de verdad.
    if os.environ.get("WATCHDOG_SEND_TEST_EMAIL") == "1":
        resend_key = os.environ.get("RESEND_API_KEY")
        email_to = os.environ.get("ALERT_EMAIL_TO")
        email_from = os.environ.get("ALERT_EMAIL_FROM") or "onboarding@resend.dev"
        if not (resend_key and email_to):
            print("::error::Modo prueba: faltan RESEND_API_KEY o ALERT_EMAIL_TO", file=sys.stderr)
            return 2
        try:
            code = send_email(
                resend_key,
                email_to,
                email_from,
                "[MedCheck watchdog] Email de prueba",
                "Si recibes esto, el watchdog puede avisarte por email. Configuracion correcta.",
            )
            print(f"Email de prueba enviado (HTTP {code}) a {email_to}")
            return 0
        except Exception as exc:  # noqa: BLE001
            print(f"::error::No se pudo enviar el email de prueba: {exc}", file=sys.stderr)
            return 1

    account_id = os.environ.get("CF_ACCOUNT_ID")
    namespace_id = os.environ.get("CF_KV_NAMESPACE_ID")
    token = _env("CF_API_TOKEN_RO", "CF_API_TOKEN")
    if not (account_id and namespace_id and token):
        print(
            "::error::Faltan CF_ACCOUNT_ID / CF_KV_NAMESPACE_ID / CF_API_TOKEN_RO",
            file=sys.stderr,
        )
        return 2

    now = datetime.now(timezone.utc)
    problems: list[str] = []
    lines: list[str] = []

    for src in SOURCES:
        try:
            meta = read_kv(account_id, namespace_id, token, src["key"])
        except Exception as exc:  # noqa: BLE001
            problems.append(f"{src['label']}: error leyendo KV ({src['key']}): {exc}")
            lines.append(f"[ERROR]    {src['label']}: no se pudo leer {src['key']}")
            continue

        if meta is None:
            problems.append(f"{src['label']}: la clave {src['key']} no existe en KV")
            lines.append(f"[FALTA]    {src['label']}: {src['key']} no existe (¿ETL nunca ejecutado?)")
            continue

        for aviso in avisos_de_contenido(src["label"], meta):
            problems.append(aviso)
            lines.append(f"[CAMBIO]   {aviso}")

        used_field = None
        dt = None
        for field in src["date_fields"]:
            dt = parse_date(meta.get(field))
            if dt is not None:
                used_field = field
                break

        if dt is None:
            problems.append(f"{src['label']}: meta sin fecha valida en {src['date_fields']}")
            lines.append(f"[ERROR]    {src['label']}: meta sin fecha valida")
            continue

        age_days = (now - dt).total_seconds() / 86400
        if age_days > src["max_age_days"]:
            problems.append(
                f"{src['label']}: {age_days:.1f} dias "
                f"(umbral {src['max_age_days']}; {used_field}={meta.get(used_field)}). "
                + _que_hacer(src.get("workflow"))
            )
            status = "OBSOLETO"
        else:
            status = "OK"
        lines.append(
            f"[{status}] {src['label']}: {age_days:.1f} dias "
            f"(umbral {src['max_age_days']}, campo {used_field})"
        )

    # Segunda capa: los ficheros del repo, por descubrimiento (ver check_repo_data).
    lines.insert(0, "== Fuentes en Cloudflare KV ==")
    repo_problems, repo_lines = check_repo_data(now)
    problems.extend(repo_problems)
    lines.append("")
    lines.append("== Ficheros de datos del repo (assets/data) ==")
    lines.extend(repo_lines)

    # Tercera capa: los latidos. La edad del dato no dice si la tarea corrio.
    latidos_problems, latidos_lines = check_latidos()
    problems.extend(latidos_problems)
    lines.append("")
    lines.append("== Latido de los workflows programados ==")
    lines.extend(latidos_lines)

    # Cuarta capa: el Worker. Datos frescos y tareas corriendo no sirven si nadie los sirve.
    worker_problems, worker_lines = check_worker()
    problems.extend(worker_problems)
    lines.append("")
    lines.append("== Worker (medcheck-proxy) ==")
    lines.extend(worker_lines)

    # Quinta capa: las cartas de la AEMPS, que el navegador lee sin pasar por nosotros.
    cartas_problems, cartas_lines = check_cartas(now)
    problems.extend(cartas_problems)
    lines.append("")
    lines.append("== Cartas de seguridad (AEMPS, en vivo) ==")
    lines.extend(cartas_lines)

    report = "\n".join(lines)
    print(report)

    # El informe completo va tambien al resumen del run: asi la frescura de TODAS las
    # fuentes se ve de un vistazo en la pagina del workflow, sin abrir el log y sin
    # esperar a que algo falle. Es la unica superficie donde estas fechas estan escritas.
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        try:
            with open(summary, "a", encoding="utf-8") as fh:
                print("## Frescura de las fuentes", file=fh)
                print("", file=fh)
                print("Comprobado: " + now.isoformat(timespec="seconds"), file=fh)
                print("", file=fh)
                print("```", file=fh)
                print(report, file=fh)
                print("```", file=fh)
                if problems:
                    print("", file=fh)
                    print("### Problemas", file=fh)
                    print("", file=fh)
                    for prob in problems:
                        print("- " + prob, file=fh)
        except Exception as exc:  # noqa: BLE001
            print("::warning::No se pudo escribir el resumen: " + str(exc), file=sys.stderr)


    if not problems:
        print("Todas las fuentes dentro de su ventana de frescura.")
        return 0

    # El asunto ya no puede decir «fuente(s) obsoleta(s)»: desde el 18/09/2026 esto tambien
    # avisa de tareas que no han corrido, que no es lo mismo que un dato viejo.
    subject = f"[MedCheck watchdog] {len(problems)} problema(s)"
    body = (
        "El watchdog ha detectado datos sin actualizar, tareas que no estan corriendo o un "
        "Worker que no responde en el entorno MedCheck.\n\n"
        + "\n".join(f"- {p}" for p in problems)
        + "\n\nEstado completo:\n"
        + report
        + "\n\nRevisa los workflows ETL en GitHub Actions:\n"
        "https://github.com/ernestobarrera/ernestobarrera.github.io/actions\n"
    )

    resend_key = os.environ.get("RESEND_API_KEY")
    email_to = os.environ.get("ALERT_EMAIL_TO")
    email_from = os.environ.get("ALERT_EMAIL_FROM") or "onboarding@resend.dev"
    if resend_key and email_to:
        try:
            code = send_email(resend_key, email_to, email_from, subject, body)
            print(f"Aviso por email enviado (HTTP {code}) a {email_to}")
        except Exception as exc:  # noqa: BLE001
            print(f"::warning::No se pudo enviar el email de aviso: {exc}", file=sys.stderr)
    else:
        # Sin Resend, el aviso es el correo NATIVO de GitHub por el fallo del run, que recoge
        # las anotaciones. Por eso esto ya no se anota: un aviso amarillo de configuracion en
        # ese correo tapaba el problema real y lo hacia pasar por ruido.
        print("Resend no configurado: el aviso es el correo de GitHub por el fallo del workflow.")

    # Una anotacion POR PROBLEMA, con su significado y donde mirar. Antes solo se anotaba el
    # asunto («N problema(s)»), y eso era todo lo que llegaba en el correo de GitHub.
    for prob in problems:
        print(f"::error title=MedCheck watchdog::{prob}")
    print(f"::error::{subject}")
    return 1


if __name__ == "__main__":
    sys.exit(main())
