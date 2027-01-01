#!/usr/bin/env node
/**
 * MedCheck — último paso de los ETL que commitean: sube el commit que acaba de hacer el workflow.
 *
 * Sustituye al `git push` a secas. El 29/12/2026 el ETL del índice ATC subió a `main` mientras el de
 * IPT pasaba sus bancos; GitHub rechazó el push de IPT (`fetch first`) y se perdió el índice nuevo.
 *
 * POR QUÉ NO BASTA `git pull --rebase`:
 *   - Versión de caché. Financiación, HIGEA y envases suben también su `?v=`. Si `main` subió a la
 *     misma letra, el rebase entra limpio y se publica una versión que los navegadores ya tienen
 *     guardada (pasó el 20/10/2026 entre dos ramas). Y si es otra letra, da conflicto siempre.
 *   - Gate. Los bancos aprobaron el índice sobre el `main` viejo, y el push de un workflow no
 *     dispara el CI: nadie probaría la mezcla.
 * Por eso, si `main` avanzó, el candidato SE REHACE sobre el `main` nuevo: índice, versión y bancos.
 *
 * POR QUÉ NO UN `concurrency` COMÚN A LOS SIETE: GitHub guarda un solo run en espera por grupo y
 * cancela los demás, y de un run cancelado no manda correo. Tampoco protegería de un push humano.
 *
 * Nunca fuerza el push. Sale en rojo, sin publicar, si otro cambió ESE MISMO índice, si los bancos
 * fallan sobre el `main` nuevo, si el rechazo no se debe a que `main` avanzara o si se agotan los
 * intentos.
 *
 * Uso (solo en GitHub Actions, con el commit ya hecho):
 *   node scripts/etl-comun/publicar-indice.mjs --indice assets/data/ipt-index.json [--bump higea]
 *   --gate "<orden>" cambia la orden de los bancos; solo lo usa el banco de este script.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';

const INTENTOS = 4;

const { values: op } = parseArgs({
  options: {
    indice: { type: 'string' },
    bump: { type: 'string' },
    gate: { type: 'string', default: 'bash .github/actions/bancos/bancos.sh' },
  },
});

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();

/** Identificador del contenido de un fichero en una revisión; `null` si allí no existe. */
function contenido(rev, ruta) {
  return git('ls-tree', rev, '--', ruta).split(/\s+/)[2] || null;
}

function parar(motivo) {
  console.log(`::error::${op.indice}: NO se ha publicado. ${motivo}`);
  process.exit(1);
}

function main() {
  if (!op.indice) parar('Falta --indice.');
  // `reset --hard` borra lo que no esté commiteado: inocuo en el runner, que es desechable, y una
  // pérdida de trabajo en un ordenador.
  if (process.env.GITHUB_ACTIONS !== 'true') parar('Este script solo se ejecuta en GitHub Actions.');

  const rama = git('rev-parse', '--abbrev-ref', 'HEAD');
  const remota = `refs/remotes/origin/${rama}`;
  const candidato = git('rev-parse', 'HEAD');
  const rutas = git('diff', '--name-only', 'HEAD~1', 'HEAD').split('\n');
  let base = git('rev-parse', 'HEAD~1');

  for (let intento = 1; ; intento += 1) {
    const push = spawnSync('git', ['push', 'origin', `HEAD:refs/heads/${rama}`], { stdio: 'inherit' });
    if (push.status === 0) {
      console.log(`${op.indice}: publicado al intento ${intento}.`);
      return;
    }

    git('fetch', '-q', 'origin', `+refs/heads/${rama}:${remota}`);
    const punta = git('rev-parse', remota);
    if (punta === git('rev-parse', 'HEAD')) {
      console.log(`${op.indice}: publicado al intento ${intento} (la respuesta del push se perdió).`);
      return;
    }
    if (punta === base) parar(`GitHub rechazó el push y ${rama} no ha avanzado: no es un choque.`);
    if (contenido(punta, op.indice) !== contenido(base, op.indice)) {
      parar(`Conflicto real: otra subida cambió este mismo índice en ${rama}. Revísalo y relanza el ETL.`);
    }
    if (intento === INTENTOS) parar(`${rama} ha avanzado en cada uno de los ${INTENTOS} intentos. Relanza el ETL.`);

    console.log(`::notice::${rama} avanzó mientras el ETL trabajaba; se rehace ${op.indice} sobre ${punta.slice(0, 7)}.`);
    git('reset', '-q', '--hard', punta);
    git('checkout', candidato, '--', op.indice);
    if (op.bump) execFileSync('node', ['scripts/medcheck-bump-version.mjs', op.bump], { stdio: 'inherit' });
    const gate = spawnSync(op.gate, { shell: true, stdio: 'inherit' });
    if (gate.status !== 0) parar(`Los bancos fallan con el índice nuevo sobre el ${rama} actual.`);
    git('add', '--', ...rutas);
    git('commit', '-q', '-C', candidato);
    base = punta;
  }
}

try {
  main();
} catch (e) {
  parar(`Error inesperado: ${e.message}`);
}
