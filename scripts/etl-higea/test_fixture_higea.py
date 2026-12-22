#!/usr/bin/env python3
"""Pasa libros de Excel de mentira por los parsers REALES y devuelve el resultado en JSON.

Lo llama scripts/medcheck-test-higea.mjs, que es quien afirma. Recibe por stdin una lista de
nombres de biomarcador para comparar su clave con la del cliente.
"""
import io
import json
import sys
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

AQUI = Path(__file__).resolve().parent
sys.path[:0] = [str(AQUI), str(AQUI.parent / "etl-biomarkers")]
import build_biomarkers  # noqa: E402
import build_higea as h  # noqa: E402

NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
CABECERA = ["PACT", "ATC", "CLASE", "BIO", "DESC", "NIVEL DE RECOMENDACIÓN", "LINK", "NOTAS"]
COLORES = ["FF0000", "FFC000", "00B050", "0070C0", "00B0F0"]
UTIL = "Análisis útil para dosificación"


def celda(fila, col, valor, estilo):
    return f'<c r="{chr(65 + col)}{fila}" s="{estilo}" t="inlineStr"><is><t>{escape(valor)}</t></is></c>'


def libro(filas):
    xml = ['<row r="1">' + "".join(celda(1, j, c, 0) for j, c in enumerate(CABECERA)) + "</row>"]
    for i, (valores, color) in enumerate(filas, 2):
        estilo = 1 + COLORES.index(color) if color in COLORES else 0
        xml.append(f'<row r="{i}">' + "".join(celda(i, j, v, estilo if j == 5 else 0) for j, v in enumerate(valores)) + "</row>")
    rellenos = "".join(f'<fill><patternFill><fgColor rgb="FF{c}"/></patternFill></fill>' for c in COLORES)
    formatos = "".join(f'<xf fillId="{i}"/>' for i in range(len(COLORES) + 1))
    memoria = io.BytesIO()
    with zipfile.ZipFile(memoria, "w") as z:
        z.writestr("xl/sharedStrings.xml", f"<sst {NS}/>")
        z.writestr("xl/styles.xml", f"<styleSheet {NS}><fills><fill><patternFill/></fill>{rellenos}</fills><cellXfs>{formatos}</cellXfs></styleSheet>")
        z.writestr("xl/workbook.xml", f'<workbook {NS} xmlns:r="{REL}"><sheets><sheet name="COMPLETO" r:id="rId1"/></sheets></workbook>')
        z.writestr("xl/_rels/workbook.xml.rels", '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>')
        z.writestr("xl/worksheets/sheet1.xml", f"<worksheet {NS}><sheetData>{''.join(xml)}</sheetData></worksheet>")
    return memoria.getvalue()


def fila(pa, atc, bio, util=UTIL, color="00B050", notas=""):
    return [pa, atc, "Germinal", bio, "(4.2) Texto", util, "https://cima.aemps.es/x", notas], color


base = [fila("centinela", *c.split("|")) for c in h.CENTINELAS]
base += [fila("relleno", f"A{i // 10:02d}AA{i % 10:02d}", "GEN") for i in range(200)]
doble = fila("doble", "L01EG02//L04AH02", "ESR1\n (Receptor hormonal)",
             "Antes de iniciar, se recomienda el análisis requerido", "FFC000", "Una nota")
indice, problemas = h.construir(libro(base + [doble]))


def fallos(filas):
    return h.construir(libro(filas))[1]


def edicion(textos):
    return {"list_prescription_date": "2026-12-17",
            "by_nregistro": {str(i): {"biom": [{"biomarcador": "GEN", "descripcion": t}]} for i, t in enumerate(textos)}}


ANTES = [f"(4.2) Texto {i}" for i in range(100)]


def cambio(n):
    return build_biomarkers.cambio_descripciones(edicion(ANTES), edicion(["Una nota"] * n + ANTES[n:]))


print(json.dumps({
    "cambio_igual": cambio(0), "cambio_poco": cambio(4), "cambio_golpe": cambio(22),
    "limpio": problemas,
    "doble": [indice.get("L01EG02|ESR1RECEPTORHORMONAL"), indice.get("L04AH02|ESR1RECEPTORHORMONAL")],
    "sin_nota": indice["B01AC04|CYP2C19"],
    "discrepa": fallos(base + [fila("malo", "B99AA99", "GEN", "Análisis requerido antes de iniciar el tratamiento")]),
    "sin_color": fallos(base + [fila("malo", "B99AA99", "GEN", UTIL, "123456")]),
    "repetida": fallos(base + [base[0]]),
    "corto": fallos(base[:20]),
    "campos": build_biomarkers.campos_desconocidos(
        "<biomarcadores><clase>x</clase><nivel_recomendacion>y</nivel_recomendacion>"
        "<evidencia_nueva>z</evidencia_nueva></biomarcadores>"),
    "clave": [h.clave_bio(s) for s in json.loads(sys.stdin.read())],
}))
