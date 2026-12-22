#!/usr/bin/env python3
"""
ETL: HIGEA (AEMPS) -> assets/data/higea-index.json

HIGEA es la base de biomarcadores farmacogenómicos de la AEMPS. Su web pinta la tabla leyendo un
Excel público, y ese Excel es la única fuente que da el NIVEL DE RECOMENDACIÓN por biomarcador.

POR QUÉ NO BASTA EL CAMPO `nivel_recomendacion` DEL NOMENCLÁTOR (medido el 22/12/2026):
  1. Junta con « ~ » los niveles de TODOS los biomarcadores del principio activo y repite la cadena
     en cada uno: tamoxifeno/CYP2D6 llega como «requerido ~ útil», y para HIGEA CYP2D6 es «útil»;
     lo requerido es el receptor hormonal. Pasa en 18 asociaciones.
  2. Contradice a HIGEA: escitalopram y citalopram/CYP2C19 (219 medicamentos) salen «Sin PGx
     Clínico» allí y «útil» (III) aquí; atazanavir, «se requiere» allí y «se recomienda» aquí.
  3. Usa categorías que la AEMPS no define en ningún sitio («Criterios no cumplidos»).

Y desde la misma actualización (18/12/2026) el Nomenclátor trae la NOTA en el campo `descripcion`
cuando la asociación tiene nota: 228 medicamentos perdieron la frase de su ficha técnica (tramadol,
celecoxib, atomoxetina, azatioprina…). Por eso el índice lleva también `desc` y `notas`.

El nivel lo codifica el COLOR de la celda, igual que lo lee la web de la AEMPS (o la columna
CATEGORIA, si algún día la añaden: su script ya la prefiere). Como un color es frágil, se contrasta
con el texto de la misma celda, que dice lo mismo con palabras; si discrepan, no se publica.

Uso:
    python scripts/etl-higea/build_higea.py                         # descarga y escribe el índice
    python scripts/etl-higea/build_higea.py --from-file b.xlsx --out x.json

Sale con 2 y no escribe nada si alguna validación falla. Solo biblioteca estándar.
"""
from __future__ import annotations

import argparse
import io
import json
import re
import sys
import unicodedata
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path

URL = "https://www.aemps.gob.es/assets/data/BIOMARCADORES.xlsx"
UA = "Mozilla/5.0 (compatible; MedCheck-ETL/1.0; +https://ernestobarrera.github.io)"
OUT = Path(__file__).resolve().parents[2] / "assets" / "data" / "higea-index.json"

NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
T = "{%s}t" % NS["m"]

# Los mismos cinco colores que usa el script de la web de la AEMPS (biomarcadores.js v1.1.4).
COLOR = {"FF0000": "I", "FFC000": "II", "00B050": "III", "0070C0": "IV a", "00B0F0": "IV b"}
COLUMNAS = {
    "pa": "PACT", "atc": "ATC", "clase": "CLASE", "bio": "BIO", "desc": "DESC",
    "util": "NIVEL RECOMENDACION", "ft": "LINK",
}
MINIMO_FILAS = 200
# Asociaciones que un médico de familia espera encontrar. Se exige que ESTÉN, no su nivel: si la
# AEMPS cambia uno, eso es la noticia que hay que publicar, no un fallo.
CENTINELAS = [
    "M04AA01|HLAB", "B01AC04|CYP2C19", "N03AF01|HLAB", "N03AF01|HLAA", "R05DA04|CYP2D6",
    "N02AX02|CYP2D6", "C10AA01|SLCO1B1", "N06AB10|CYP2C19", "L04AX01|TPMT", "L01BC06|DPYD",
]


def sin_tildes(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", s or "") if not unicodedata.combining(c))


def clave_bio(s: str) -> str:
    """Biomarcador comparable. MISMA regla que `MedCheckApp._claveBiomarcador` en el cliente:
    «ESR1  (Receptor hormonal)» y «ESR1 (Receptorhormonal)» son el mismo."""
    return re.sub(r"[^A-Z0-9]", "", sin_tildes(s).upper())


def cabecera(s: str) -> str:
    s = re.sub(r"\bDE\b", " ", sin_tildes(s).upper())
    s = re.sub(r"\s+", " ", s).strip()
    return "CARTERA" if s == "CANTERA" else s


def texto(s: str) -> str:
    s = (s or "").replace("\r\n", "\n").replace("\r", "\n")
    return re.sub(r"[ \t]*\n[ \t\n]*", "\n", re.sub(r"[ \t\u00a0]+", " ", s)).strip()


def nivel_por_texto(util: str) -> str | None:
    """Lo que dice la celda con palabras. «se recomienda» va antes que «requerido»: la tioguanina
    dice «se recomienda el análisis requerido del gen NUDT15» y es un nivel II."""
    t = util.lower()
    m = re.search(r"informativo \((iv [ab])\)", t)
    if m:
        return "IV " + m.group(1)[-1]
    if re.search(r"se recomienda|recomendado", t):
        return "II"
    if re.search(r"se requiere|requerido", t):
        return "I"
    return "III" if "útil" in t else None


def leer_filas(xlsx: bytes) -> list[dict[str, tuple[str, str]]]:
    """Filas de la hoja COMPLETO (o la primera): {cabecera: (texto, color de fondo)}."""
    z = zipfile.ZipFile(io.BytesIO(xlsx))
    compartidas = [
        "".join(t.text or "" for t in si.iter(T))
        for si in ET.fromstring(z.read("xl/sharedStrings.xml"))
    ]
    estilos = ET.fromstring(z.read("xl/styles.xml"))
    fondos = []
    for f in estilos.find("m:fills", NS):
        c = f.find("m:patternFill/m:fgColor", NS)
        fondos.append((c.get("rgb") or "")[-6:].upper() if c is not None else "")
    xf = [int(x.get("fillId", 0)) for x in estilos.find("m:cellXfs", NS)]

    hojas = list(ET.fromstring(z.read("xl/workbook.xml")).find("m:sheets", NS))
    n = next((i for i, h in enumerate(hojas) if cabecera(h.get("name")) == "COMPLETO"), 0)
    rid = hojas[n].get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id")
    rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
    destino = next(r.get("Target") for r in rels if r.get("Id") == rid)
    ruta = destino.lstrip("/") if destino.startswith("/") else "xl/" + destino

    filas = []
    for r in ET.fromstring(z.read(ruta)).iter("{%s}row" % NS["m"]):
        fila = {}
        for c in r.findall("m:c", NS):
            v = c.find("m:v", NS)
            if c.get("t") == "s" and v is not None:
                val = compartidas[int(v.text)]
            elif c.get("t") == "inlineStr":
                val = "".join(t.text or "" for t in c.iter(T))
            else:
                val = v.text if v is not None else ""
            col = re.match(r"[A-Z]+", c.get("r"))[0]
            fila[col] = (val or "", fondos[xf[int(c.get("s", 0))]])
        filas.append(fila)

    nombres = {col: cabecera(v[0]) for col, v in filas[0].items() if v[0]}
    return [{nombres[c]: v for c, v in f.items() if c in nombres} for f in filas[1:]]


def construir(xlsx: bytes) -> tuple[dict[str, dict], list[str]]:
    filas = leer_filas(xlsx)
    fallos: list[str] = []
    presentes = {c for f in filas for c in f}
    faltan = [c for c in COLUMNAS.values() if c not in presentes]
    if faltan:
        return {}, [f"faltan columnas: {', '.join(faltan)}"]

    indice: dict[str, dict] = {}
    n = 0
    for f in filas:
        celda = lambda c: texto(f.get(c, ("", ""))[0])
        pa = celda("PACT")
        if not pa:
            continue
        n += 1
        quien = f"{pa} / {celda('BIO') or 'sin biomarcador'}"
        util, color = celda(COLUMNAS["util"]), f.get(COLUMNAS["util"], ("", ""))[1]
        nivel = celda("CATEGORIA") if celda("CATEGORIA") in COLOR.values() else COLOR.get(color)
        if not nivel:
            fallos.append(f"{quien}: nivel no reconocido (color {color or 'ninguno'})")
            continue
        if nivel_por_texto(util) != nivel:
            fallos.append(f"{quien}: el color dice {nivel} y el texto «{util[:80]}»")
            continue
        entrada = {"pa": pa, "nivel": nivel, "util": util}
        # La descripción solo viaja donde hay nota: es el único sitio donde el Nomenclátor la pierde.
        # En las demás es idéntica a la suya (3.640 de 3.640), y traerla casi triplicaba el fichero.
        if celda("NOTAS"):
            entrada["notas"], entrada["desc"] = celda("NOTAS"), celda("DESC")
        if re.match(r"https://(cima\.aemps\.es|www\.ema\.europa\.eu)/", celda("LINK")):
            entrada["ft"] = celda("LINK")
        for atc in re.split(r"\s*//\s*", celda("ATC")):
            if not re.fullmatch(r"[A-Z]\d{2}[A-Z]{2}\d{2}", atc):
                fallos.append(f"{quien}: ATC no válido «{atc}»")
                continue
            clave = f"{atc}|{clave_bio(celda('BIO'))}"
            if clave in indice:
                fallos.append(f"{quien}: dos filas para {clave}; elegir una sería azar")
            indice[clave] = entrada

    if n < MINIMO_FILAS:
        fallos.append(f"solo {n} filas (mínimo {MINIMO_FILAS})")
    fallos += [f"falta la asociación centinela {c}" for c in CENTINELAS if c not in indice]
    return dict(sorted(indice.items())), fallos


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--from-file")
    ap.add_argument("--fecha", help="fecha del Excel (AAAA-MM-DD) cuando se lee de un fichero")
    ap.add_argument("--out", default=str(OUT))
    a = ap.parse_args(argv)

    if a.from_file:
        xlsx, fecha = Path(a.from_file).read_bytes(), a.fecha
    else:
        with urllib.request.urlopen(urllib.request.Request(URL, headers={"User-Agent": UA}), timeout=60) as r:
            xlsx, modif = r.read(), r.headers.get("Last-Modified")
        fecha = parsedate_to_datetime(modif).date().isoformat() if modif else None

    indice, fallos = construir(xlsx)
    if fallos:
        print(f"[higea] NO SE PUBLICA: {len(fallos)} problema(s)", file=sys.stderr)
        for f in fallos[:20]:
            print(f"  {f}", file=sys.stderr)
        return 2

    cuenta: dict[str, int] = {}
    for e in indice.values():
        cuenta[e["nivel"]] = cuenta.get(e["nivel"], 0) + 1
    salida = {
        "_meta": {
            "source": URL,
            "attribution": "HIGEA, Agencia Española de Medicamentos y Productos Sanitarios (AEMPS)",
            "fuente_fecha": fecha,
            "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "asociaciones": len(indice),
            "por_nivel": dict(sorted(cuenta.items())),
        },
        "indice": indice,
    }
    with open(a.out, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(salida, fh, ensure_ascii=False, separators=(",", ":"))
        fh.write("\n")
    print(f"[higea] {len(indice)} asociaciones, Excel del {fecha}: {salida['_meta']['por_nivel']}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
