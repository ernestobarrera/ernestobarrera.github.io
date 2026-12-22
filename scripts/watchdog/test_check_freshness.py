#!/usr/bin/env python3
"""MedCheck — test del contrato de vistas materializadas en el watchdog.

PREGUNTA QUE RESPONDE: ¿el watchdog distingue la edad del FICHERO de la del DATO que lleva dentro?

Hasta el 2026-09-14 la respuesta era NO. `max_age_days` vigila cuándo se generó el fichero, y una
vista regenerada hoy puede contener un snapshot de hace semanas: `financiacion-index.json` congela
`comerc` en construcción y solo se regenera encadenado a BIFIMED, que corre el día 3 de cada mes.
Vigilar la fecha de generación propia es vigilar nuestro reloj, no el de la fuente.

La lección ya estaba aprendida en un solo sitio —`utilizacion`, donde `fuente_fecha` va primero y
`generated_at` está fuera de la lista a propósito, porque el ETL mensual refrescaría la fecha aunque
el Ministerio dejara de publicar años nuevos— y no se aplicaba en ningún otro.

LO QUE ESTE TEST PROTEGE:
  1. que un `desfase_dato_max_days` sin `campo_fecha_fuente` sea ERROR y no un umbral decorativo;
  2. que el desfase se mida contra la fecha de la FUENTE, no contra la de generación propia;
  3. que un sello escrito y no contrastado se diga (es el sello de un padre, no el de la vista);
  4. que las vistas de mantenimiento humano queden fuera: no son vistas materializadas;
  5. que la degradación sin declarar se vea, pero NO despierte a nadie: es deuda, no incidencia.

Contrato: docs/medcheck/private/2026-09-14_contrato-indices-precompilados.md

Uso: python scripts/watchdog/test_check_freshness.py
"""
from __future__ import annotations

import datetime
import json
import os
import sys
import tempfile
from pathlib import Path

AQUI = Path(__file__).resolve().parent
FUENTE = AQUI / "check_freshness.py"

AHORA = datetime.datetime(2026, 9, 14, tzinfo=datetime.timezone.utc)


def _hace(dias: int) -> str:
    return (AHORA - datetime.timedelta(days=dias)).strftime("%Y-%m-%d")


# Escenario común a todos los casos. Las fechas están elegidas para que el fichero parezca
# FRESCO (generated_at de ayer) y el dato esté PODRIDO (la fuente, de hace 90 días). Es el
# escenario real de financiación llevado al extremo: si el watchdog mira el campo equivocado,
# este caso sale en verde.
ESCENARIO = {
    "desfasada.json": {
        "manifiesto": {
            "fuente": "fuente de prueba",
            "mantenimiento": "auto",
            "campo_fecha": "_meta.generated_at",
            "max_age_days": 40,
            "campo_fecha_fuente": "_meta.origen_date",
            "desfase_dato_max_days": 3,
            "degradacion": "cae al camino en vivo",
        },
        "contenido": {"_meta": {"generated_at": _hace(1), "origen_date": _hace(90)}},
    },
    "al-dia.json": {
        "manifiesto": {
            "fuente": "fuente de prueba",
            "mantenimiento": "auto",
            "campo_fecha": "_meta.generated_at",
            "max_age_days": 40,
            "campo_fecha_fuente": "_meta.origen_date",
            "desfase_dato_max_days": 3,
            "degradacion": None,
            "sellos": {"sello_bueno": "contrastado contra /meta", "sello_huerfano": None},
        },
        "contenido": {"_meta": {"generated_at": _hace(1), "origen_date": _hace(1)}},
    },
    "sin-campo.json": {
        "manifiesto": {
            "fuente": "fuente de prueba",
            "mantenimiento": "auto",
            "campo_fecha": "_meta.generated_at",
            "max_age_days": 40,
            "desfase_dato_max_days": 7,
            "degradacion": "ninguna",
        },
        "contenido": {"_meta": {"generated_at": _hace(1)}},
    },
    "curada-a-mano.json": {
        "manifiesto": {
            "fuente": "curada a mano",
            "mantenimiento": "humano",
            "campo_fecha": None,
            "max_age_days": None,
        },
        "contenido": {"version": "2026-01-01"},
    },
    # El caso del indice ATC (30/09/2026): su ETL no commitea si no cambia la proyeccion, asi
    # que las fechas del fichero envejecen aunque la fuente se compruebe a diario. La frescura
    # la garantiza el propio ETL (centinela + latido) y el manifiesto lo DECLARA.
    "vigilada-por-etl.json": {
        "manifiesto": {
            "fuente": "fuente de prueba",
            "mantenimiento": "auto",
            "campo_fecha": "_meta.generated_at",
            "max_age_days": None,
            "campo_fecha_fuente": "_meta.origen_date",
            "vigilancia": "centinela del ETL + latido",
            "degradacion": "cae al camino en vivo",
        },
        "contenido": {"_meta": {"generated_at": _hace(90), "origen_date": _hace(90)}},
    },
}


def _cargar(fuente_texto: str, data_dir: Path):
    """Ejecuta el watchdog desde texto (permite mutarlo) apuntando a un directorio de prueba."""
    ns: dict = {"__name__": "watchdog_bajo_prueba", "__file__": str(FUENTE)}
    exec(compile(fuente_texto, str(FUENTE), "exec"), ns)  # noqa: S102
    ns["DATA_DIR"] = data_dir
    ns["MANIFEST"] = data_dir / "_fuentes.json"
    return ns


def _montar(tmp: Path) -> Path:
    data = tmp / "data"
    data.mkdir(parents=True, exist_ok=True)
    manifiesto = {"ficheros": {n: v["manifiesto"] for n, v in ESCENARIO.items()}}
    (data / "_fuentes.json").write_text(json.dumps(manifiesto), encoding="utf-8")
    for nombre, v in ESCENARIO.items():
        (data / nombre).write_text(json.dumps(v["contenido"]), encoding="utf-8")
    return data


def _ejecutar(fuente_texto: str):
    with tempfile.TemporaryDirectory() as td:
        data = _montar(Path(td))
        ns = _cargar(fuente_texto, data)
        return ns["check_repo_data"](AHORA)


# ---------------------------------------------------------------------------
# Aserciones
# ---------------------------------------------------------------------------
CASOS = [
    ("el dato podrido bajo un fichero fresco es PROBLEMA",
     lambda p, l: any("desfasada.json" in x and "DATO" in x.upper() for x in p)),
    ("y el informe lo dice con las dos cifras",
     lambda p, l: any(x.startswith("[DATO VIEJO] desfasada.json") for x in l)),
    ("un dato dentro de su desfase NO es problema",
     lambda p, l: not any("al-dia.json" in x for x in p)),
    ("y sale como DATO OK",
     lambda p, l: any(x.startswith("[DATO OK] al-dia.json") for x in l)),
    ("declarar desfase sin campo_fecha_fuente es ERROR",
     lambda p, l: any("sin-campo.json" in x and "campo_fecha_fuente" in x for x in p)),
    ("un sello sin contrastar se avisa",
     lambda p, l: any("[SELLO SIN CONTRASTAR]" in x and "sello_huerfano" in x for x in l)),
    ("un sello contrastado NO se avisa",
     lambda p, l: not any("sello_bueno" in x for x in l)),
    ("la degradacion sin declarar se ve en el informe",
     lambda p, l: any("[SIN DEGRADACION] al-dia.json" in x for x in l)),
    ("pero NO despierta a nadie: no es problema",
     lambda p, l: not any("degradacion" in x.lower() for x in p)),
    ("una vista humana queda fuera del contrato",
     lambda p, l: not any("curada-a-mano.json" in x for x in l if "DATO" in x or "SELLO" in x)),
    ("una vista vigilada por su ETL NO despierta a nadie aunque su fichero envejezca",
     lambda p, l: not any("vigilada-por-etl.json" in x for x in p)),
    ("y el informe dice QUIEN la vigila, no que nadie lo hace",
     lambda p, l: any(x.startswith("[VIGILADO POR SU ETL] vigilada-por-etl.json") for x in l)),
]

# Mutantes: cada uno rompe una pieza del gate. Si el banco sigue en verde con el mutante puesto,
# es que esa pieza no estaba protegida por ninguna aserción.
MUTANTES = [
    ("vigila NUESTRO reloj en vez del de la fuente",
     '_dig(contenido, campo_fuente)', '_dig(contenido, decl.get("campo_fecha"))'),
    ("deja de detectar la declaracion incompleta",
     'if desfase is not None and not campo_fuente:', 'if False:'),
    ("ensancha el umbral hasta que nada caduca",
     'if dias > desfase:', 'if dias > desfase * 1000:'),
    ("calla los sellos huerfanos",
     'if not contra:', 'if False:'),
]


# ---------------------------------------------------------------------------
# Tercera capa: los LATIDOS (18/09/2026)
#
# Esta capa nace de un fallo medido: el ETL de MedyNut se colgo el 07/09, GitHub lo mato por
# tiempo y el run acabo como `cancelled` —la unica conclusion de la que GitHub no manda
# correo—. El dato tenia 23 dias contra un umbral de 40, asi que las dos primeras capas
# callaban con razon. Once dias sin que nadie lo dijera.
#
# Lo que hay que sujetar aqui es justo eso: que un workflow parado DESPIERTE a alguien, y que
# no poder comprobarlo no se confunda con que todo este bien.
# ---------------------------------------------------------------------------
LATIDOS = {
    "comprobado": AHORA.isoformat(),
    "problemas": 1,
    "inconclusos": 0,
    "filas": [
        {"nombre": "ETL parado", "estado": "ULTIMA EN ROJO",
         "detalle": "11.1 d (ventana 40) - cancelled", "problema": True},
        {"nombre": "ETL sano", "estado": "OK", "detalle": "0.2 d - success", "problema": False},
        {"nombre": "Recien puesto", "estado": "NUEVO",
         "detalle": "en el repo desde hace 1.0 d", "problema": False},
    ],
}


def _latidos(fuente_texto: str, *, datos=LATIDOS, declarar: bool = True, texto: str | None = None):
    """Ejecuta SOLO la capa de latidos con un informe de mentira."""
    with tempfile.TemporaryDirectory() as td:
        ns = _cargar(fuente_texto, Path(td))
        ruta = Path(td) / "latidos.json"
        if texto is not None:
            ruta.write_text(texto, encoding="utf-8")
        elif datos is not None:
            ruta.write_text(json.dumps(datos), encoding="utf-8")
        previo = os.environ.get("WATCHDOG_LATIDOS_JSON")
        if declarar:
            os.environ["WATCHDOG_LATIDOS_JSON"] = str(ruta)
        else:
            os.environ.pop("WATCHDOG_LATIDOS_JSON", None)
        try:
            return ns["check_latidos"]()
        finally:
            if previo is None:
                os.environ.pop("WATCHDOG_LATIDOS_JSON", None)
            else:
                os.environ["WATCHDOG_LATIDOS_JSON"] = previo


CASOS_LATIDOS = [
    ("un workflow parado es PROBLEMA, y por tanto email",
     lambda f: any("ETL parado" in x for x in _latidos(f)[0])),
    ("y el informe lo marca como PARADO",
     lambda f: any(x.startswith("[PARADO]") and "ETL parado" in x for x in _latidos(f)[1])),
    ("uno sano NO despierta a nadie",
     lambda f: not any("ETL sano" in x for x in _latidos(f)[0])),
    ("uno recien puesto tampoco: NUEVO no es NUNCA",
     lambda f: not any("Recien puesto" in x for x in _latidos(f)[0])),
    ("sin declarar la variable, la capa no corre y lo DICE",
     lambda f: _latidos(f, declarar=False)[0] == []
     and any("no declarado" in x for x in _latidos(f, declarar=False)[1])),
    ("declarada y con el informe ilegible, es PROBLEMA y no silencio",
     lambda f: len(_latidos(f, texto="{esto no es json")[0]) == 1),
    ("si no se pudo preguntar por alguno, se dice y cuenta",
     lambda f: any("no se pudieron comprobar" in x
                   for x in _latidos(f, datos={**LATIDOS, "inconclusos": 2})[0])),
]

MUTANTES_LATIDOS = [
    ("deja de avisar de los workflows parados",
     'if fila.get("problema"):', 'if False:'),
    ("se traga un informe ilegible como si nada",
     '[f"latidos: se esperaba el informe de check-runs y no se pudo leer ({exc})"],', '[],'),
    ("calla los que no se pudieron comprobar",
     "if inconclusos:", "if False:"),
]


def probar_latidos(fuente: str) -> int:
    fallos = 0
    print("\n  == Latido de los workflows ==")
    for titulo, cond in CASOS_LATIDOS:
        try:
            ok = bool(cond(fuente))
        except Exception as exc:  # noqa: BLE001
            ok = False
            titulo = f"{titulo} [excepcion: {exc}]"
        print(f"  {'OK  ' if ok else 'FALLO'} {titulo}")
        fallos += 0 if ok else 1

    for titulo, viejo, nuevo in MUTANTES_LATIDOS:
        if viejo not in fuente:
            print(f"  FALLO mutante sin anclaje: {titulo}")
            fallos += 1
            continue
        mutada = fuente.replace(viejo, nuevo, 1)
        try:
            sobrevive = all(_seguro_l(cond, mutada) for _, cond in CASOS_LATIDOS)
        except Exception:  # noqa: BLE001
            sobrevive = False
        print(f"  {'OK  ' if not sobrevive else 'FALLO'} MUTANTE: {titulo}")
        fallos += 1 if sobrevive else 0
    return fallos


def _seguro_l(cond, fuente) -> bool:
    try:
        return bool(cond(fuente))
    except Exception:  # noqa: BLE001
        return False


# ---------------------------------------------------------------------------
# Cuarta capa: el WORKER vivo (30/09/2026)
#
# Las capas anteriores leen KV sin pasar por el Worker: si se cae, MedCheck deja de buscar y
# el watchdog sigue en verde. Lo que hay que sujetar: que un Worker caido o que no busca
# DESPIERTE a alguien, que un parpadeo aislado NO, y que no poder preguntar no sea aprobado.
# Sin red: se sustituye `_http_json` por un guion de respuestas.
# ---------------------------------------------------------------------------
_SANO = {"/health": [(200, {"status": "ok"})],
         "/medicamentos": [(200, {"resultados": [{"nregistro": "1"}]})]}


def _worker(fuente_texto: str, guion=None, *, declarar: bool = True, enviadas: list | None = None):
    """Ejecuta SOLO la capa del Worker. `guion`: ruta -> lista de respuestas (la ultima se
    repite). Una respuesta que sea una Exception se lanza."""
    guion = {k: list(v) for k, v in (guion or _SANO).items()}

    def falso(url, headers):
        if enviadas is not None:
            enviadas.append((url, dict(headers)))
        ruta = "/health" if "/health" in url else "/medicamentos"
        cola = guion[ruta]
        r = cola.pop(0) if len(cola) > 1 else cola[0]
        if isinstance(r, Exception):
            raise r
        return r

    with tempfile.TemporaryDirectory() as td:
        ns = _cargar(fuente_texto, Path(td))
        ns["_http_json"] = falso
        ns["_pausa"] = lambda s: None
        previo = os.environ.get("WATCHDOG_WORKER_URL")
        if declarar:
            os.environ["WATCHDOG_WORKER_URL"] = "https://worker.prueba/"
        else:
            os.environ.pop("WATCHDOG_WORKER_URL", None)
        try:
            return ns["check_worker"]()
        finally:
            if previo is None:
                os.environ.pop("WATCHDOG_WORKER_URL", None)
            else:
                os.environ["WATCHDOG_WORKER_URL"] = previo


def _uas(f):
    enviadas: list = []
    _worker(f, enviadas=enviadas)
    return [h.get("User-Agent", "") for _, h in enviadas]


CASOS_WORKER = [
    ("un Worker sano NO despierta a nadie",
     lambda f: _worker(f)[0] == [] and sum(x.startswith("[OK]") for x in _worker(f)[1]) == 2),
    ("/health caido es PROBLEMA",
     lambda f: any("/health" in x for x in _worker(f, {**_SANO, "/health": [(500, None)]})[0])),
    ("un /health vivo que NO busca tambien es PROBLEMA",
     lambda f: any("busqueda" in x for x in
                   _worker(f, {**_SANO, "/medicamentos": [(200, {"resultados": []})]})[0])),
    ("un parpadeo aislado se reintenta y NO despierta a nadie",
     lambda f: _worker(f, {**_SANO, "/health": [(502, None), (200, {"status": "ok"})]})[0] == []),
    ("no poder preguntar (red caida) es PROBLEMA, no aprobado",
     lambda f: len(_worker(f, {"/health": [OSError("sin red")],
                               "/medicamentos": [OSError("sin red")]})[0]) == 2),
    ("sin declarar la variable, la capa no corre y lo DICE",
     lambda f: _worker(f, declarar=False)[0] == []
     and any("no declarado" in x for x in _worker(f, declarar=False)[1])),
    ("toda sonda lleva User-Agent propio (Cloudflare da 403/1010 al de urllib)",
     lambda f: (lambda u: len(u) == 2 and all(x.startswith("medcheck-watchdog") for x in u))(_uas(f))),
]

MUTANTES_WORKER = [
    ("sin reintento: un parpadeo manda email",
     "for intento in (1, 2):", "for intento in (1,):"),
    ("da por buena una busqueda vacia",
     "if status == 200 and n > 0:", "if status == 200:"),
    ("se traga la red caida como si nada",
     'motivo = f"sin respuesta ({exc})"', "motivo = None"),
    ("pierde el User-Agent en /health",
     '_http_json(f"{base}/health", {"User-Agent": WORKER_UA})', '_http_json(f"{base}/health", {})'),
]


def probar_worker(fuente: str) -> int:
    fallos = 0
    print("\n  == Worker vivo ==")
    for titulo, cond in CASOS_WORKER:
        try:
            ok = bool(cond(fuente))
        except Exception as exc:  # noqa: BLE001
            ok = False
            titulo = f"{titulo} [excepcion: {exc}]"
        print(f"  {'OK  ' if ok else 'FALLO'} {titulo}")
        fallos += 0 if ok else 1

    for titulo, viejo, nuevo in MUTANTES_WORKER:
        if viejo not in fuente:
            print(f"  FALLO mutante sin anclaje: {titulo}")
            fallos += 1
            continue
        mutada = fuente.replace(viejo, nuevo, 1)
        sobrevive = all(_seguro_l(cond, mutada) for _, cond in CASOS_WORKER)
        print(f"  {'OK  ' if not sobrevive else 'FALLO'} MUTANTE: {titulo}")
        fallos += 1 if sobrevive else 0
    return fallos


def probar_contenido(fuente: str) -> int:
    """El dato fresco y estropeado del 18/12/2026: 867 de 3.932 descripciones de golpe."""
    f = _cargar(fuente, FUENTE.parent)["avisos_de_contenido"]
    masivo = {"descripciones_cambiadas": {"desde": "2026-12-17", "comunes": 3932, "cambiadas": 867, "masivo": True}}
    casos = [
        ("cambio masivo: avisa con las cifras", lambda: len(f("PGx", masivo)) == 1 and "867 de 3932" in f("PGx", masivo)[0]),
        ("cambio normal: calla", lambda: f("PGx", {"descripciones_cambiadas": {"comunes": 9, "cambiadas": 0, "masivo": False}}) == []),
        ("sin comparacion, o fuente que no la tiene: calla", lambda: f("x", {"descripciones_cambiadas": None}) == [] and f("x", {}) == []),
        ("el bucle principal lo llama", lambda: 'avisos_de_contenido(src["label"], meta)' in fuente),
    ]
    fallos = 0
    print("\n  == Contenido estropeado ==")
    for titulo, cond in casos:
        ok = _seguro(lambda p, l: cond(), None, None)
        print(f"  {'OK  ' if ok else 'FALLO'} {titulo}")
        fallos += 0 if ok else 1
    return fallos


def main() -> int:
    fuente = FUENTE.read_text(encoding="utf-8")
    problemas, lineas = _ejecutar(fuente)

    fallos = 0
    for titulo, cond in CASOS:
        try:
            ok = bool(cond(problemas, lineas))
        except Exception as exc:  # noqa: BLE001
            ok = False
            titulo = f"{titulo} [excepcion: {exc}]"
        print(f"  {'OK  ' if ok else 'FALLO'} {titulo}")
        fallos += 0 if ok else 1

    print("\n  Mutantes (deben CAER):")
    for titulo, viejo, nuevo in MUTANTES:
        if viejo not in fuente:
            print(f"  FALLO mutante no aplicable, el codigo cambio: {titulo}")
            fallos += 1
            continue
        try:
            mp, ml = _ejecutar(fuente.replace(viejo, nuevo, 1))
            sobrevive = all(_seguro(cond, mp, ml) for _, cond in CASOS)
        except Exception:  # noqa: BLE001
            # Un mutante que hace estallar el watchdog también queda detectado: lo que no puede
            # pasar es que siga en verde diciendo que todo está bien.
            sobrevive = False
        print(f"  {'OK  ' if not sobrevive else 'FALLO'} {titulo}")
        fallos += 1 if sobrevive else 0

    fallos += probar_latidos(fuente)
    fallos += probar_worker(fuente)
    fallos += probar_contenido(fuente)

    total_a = len(CASOS) + len(CASOS_LATIDOS) + len(CASOS_WORKER)
    total_m = len(MUTANTES) + len(MUTANTES_LATIDOS) + len(MUTANTES_WORKER)
    print(f"\n  {total_a} aserciones + {total_m} mutantes · fallos: {fallos}")
    if fallos:
        print("\n  Problemas detectados en la pasada limpia:")
        for p in problemas:
            print("   !", p)
    return 1 if fallos else 0


def _seguro(cond, p, l) -> bool:
    try:
        return bool(cond(p, l))
    except Exception:  # noqa: BLE001
        return False


if __name__ == "__main__":
    sys.exit(main())
