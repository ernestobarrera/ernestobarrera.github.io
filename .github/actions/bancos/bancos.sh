#!/usr/bin/env bash
# Bucle de los bancos de MedCheck. Es un fichero aparte porque lo llaman DOS sitios:
#   - la acción compuesta de al lado (CI de `main` y gate de cada ETL);
#   - `scripts/etl-comun/publicar-indice.mjs`, cuando `main` avanzó mientras el ETL trabajaba y hay
#     que volver a probar el índice sobre el `main` nuevo.
# Necesita MC_MINIMO y MC_TITULO; los fija la acción, que los deja en el entorno del job.

# Actions corre los `run` con `-e`: sin esto, el primer banco en rojo abortaría el
# script y los demás no llegarían a ejecutarse. Los códigos se llevan a mano.
set +e
set -u

mapfile -t BANCOS < <(ls scripts/medcheck-test-*.mjs 2>/dev/null | sort)

if [ "${#BANCOS[@]}" -lt "$MC_MINIMO" ]; then
  echo "::error::Se esperaban al menos $MC_MINIMO bancos y se han encontrado ${#BANCOS[@]}. Un verde aquí no significaría nada."
  exit 1
fi

fallos=0
saltos=0
rojos=""

{
  echo "## $MC_TITULO"
  echo
  echo "| Banco | Salida | Inconclusos |"
  echo "|---|---|---|"
} >> "$GITHUB_STEP_SUMMARY"

for f in "${BANCOS[@]}"; do
  nombre=$(basename "$f" .mjs)
  echo "::group::$nombre"
  salida=$(node "$f" 2>&1)
  codigo=$?
  echo "$salida"
  echo "::endgroup::"

  # UN SALTO SE DECLARA, NO SE ADIVINA: la marca es `INCONCLUSO:` al principio de la
  # línea, en columna 0. Contar la palabra suelta no vale, y se probó dos veces el
  # 17/09. En minúsculas es el nombre de aserciones que PASAN («exit 2 inconcluso,
  # nunca 0»); en mayúsculas la usan tanto el resumen de un banco como el nombre de
  # una prueba sobre inconclusos. Las dos veces el contador dijo de más, y un aviso
  # que sobra en cada run acaba siendo un aviso que nadie lee.
  n=$(printf '%s\n' "$salida" | grep -c '^INCONCLUSO:')
  [ -z "$n" ] && n=0
  saltos=$((saltos + n))

  if [ "$codigo" -eq 0 ]; then
    estado="verde"
  else
    estado="ROJO ($codigo)"
    fallos=$((fallos + 1))
    rojos="$rojos $nombre"
  fi
  echo "| \`$nombre\` | $estado | $n |" >> "$GITHUB_STEP_SUMMARY"
done

echo
echo "${#BANCOS[@]} bancos · $fallos en rojo · $saltos aviso(s) de INCONCLUSO"
{
  echo
  echo "**${#BANCOS[@]} bancos · $fallos en rojo · $saltos aviso(s) de INCONCLUSO**"
} >> "$GITHUB_STEP_SUMMARY"

# Un inconcluso NO pinta rojo: no significa que algo esté mal, sino que no se ha podido
# comprobar (CIMA caído). Pintarlo rojo enseñaría a ignorar el rojo. Pero tampoco puede
# pasar callado, que es el aprobado en falso: sale como aviso, y los avisos se ven en la
# cabecera del run sin abrir nada.
#
# OJO EN EL GATE DE UN ETL: esto significa que un inconcluso NO bloquea la publicación.
# Es deliberado —CIMA caído no puede impedir publicar un índice del Ministerio— pero hay
# que saberlo: el gate protege contra un índice que rompe una aserción EJECUTADA, no
# contra todo.
if [ "$saltos" -gt 0 ]; then
  echo "::warning::$saltos aviso(s) de INCONCLUSO: hay comprobaciones que no se han podido hacer. El verde de este run no las cubre."
fi

if [ "$fallos" -gt 0 ]; then
  echo "::error::$fallos banco(s) en rojo:$rojos"
  exit 1
fi
