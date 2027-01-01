#!/usr/bin/env node
/**
 * MedCheck — dos subidas a la vez no hacen perder un índice (COLA 67)
 *
 * Reproduce el choque del 29/12/2026 con repositorios git temporales: un remoto, el runner del ETL
 * (clon superficial, como el de Actions) y otra sesión que sube a `main` justo antes.
 *
 * LA ORDEN DE PUBLICAR SE SACA DE CADA WORKFLOW y se ejecuta tal cual. Con el `git push` a secas que
 * llevaban los siete, este banco sale en rojo.
 *
 * Sin red. Uso: node scripts/medcheck-test-publicar-etl.mjs
 */
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { TARGETS, IMPLICA, versionEn, compararVersion } from './medcheck-bump-version.mjs';

const ejecutar = promisify(execFile);
const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR_WF = join(RAIZ, '.github', 'workflows');
const PUBLICAR = 'scripts/etl-comun/publicar-indice.mjs';
const BUMP = 'scripts/medcheck-bump-version.mjs';

let fallos = 0;
const ok = (nombre, cond, detalle = '') => {
  if (cond) { console.log(`  ok    ${nombre}`); return; }
  fallos += 1;
  console.log(`  FALLO ${nombre}${detalle ? ` — ${detalle}` : ''}`);
};

// Entorno propio: sin las variables GIT_* de quien llame (un hook las exporta y apuntarían al repo
// real) y sin la configuración de git de la máquina.
const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
Object.assign(ENV, {
  GITHUB_ACTIONS: 'true',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
  GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: 'banco', GIT_AUTHOR_EMAIL: 'banco@example.invalid',
  GIT_COMMITTER_NAME: 'banco', GIT_COMMITTER_EMAIL: 'banco@example.invalid',
});
const git = async (cwd, ...args) => (await ejecutar('git', args, { cwd, env: ENV })).stdout.trim();

// ── Qué hace cada workflow, leído de su YAML ────────────────────────────────
const ETLS = readdirSync(DIR_WF).filter(f => f.endsWith('.yml')).map(f => {
  const txt = readFileSync(join(DIR_WF, f), 'utf8').replace(/\r\n/g, '\n');
  const add = txt.match(/^\s*git add (.+)$/m);
  if (!add) return null;
  const paso = txt.slice(txt.search(/^\s*- name: Commitear/m)).split(/\n\s*\n\s*(?:#|- name:)/)[0];
  const rutas = add[1].trim().split(/\s+/);
  return {
    nombre: f,
    txt,
    rutas,
    indice: rutas.find(r => r.startsWith('assets/data/')),
    bump: txt.match(/^\s*node scripts\/medcheck-bump-version\.mjs (\S+)\s*$/m)?.[1] || null,
    // Lo que va después del commit: la última línea del paso.
    publicar: paso.trim().split('\n').pop().trim(),
  };
}).filter(Boolean);

// ── Repositorios de mentira ─────────────────────────────────────────────────
const TMP = mkdtempSync(join(tmpdir(), 'mc-publicar-'));
const escribir = (dir, ruta, texto) => {
  mkdirSync(dirname(join(dir, ruta)), { recursive: true });
  writeFileSync(join(dir, ruta), texto);
};

/** Remoto con un `main` mínimo, el clon del runner y el de la otra sesión. */
async function escenario(nombre, etl) {
  const base = join(TMP, nombre);
  const semilla = join(base, 'otra');
  mkdirSync(semilla, { recursive: true });
  await git(semilla, 'init', '-q', '-b', 'main');
  escribir(semilla, 'medcheck.html', ['js/cima-app.js', 'js/cima-api.js', 'css/cima-app.css', 'js/inn-dict.js']
    .map(r => `<x src="assets/${r}?v=20260101a">\n`).join(''));
  escribir(semilla, 'assets/js/cima-app.js', ['packs', 'medynut', 'financiacion', 'higea']
    .map(r => `fetch('assets/data/${r}-index.json?v=20260101a');\n`).join(''));
  escribir(semilla, 'sw.js', "const VERSION = '20260101a';\n");
  escribir(semilla, etl.indice, 'índice viejo\n');
  escribir(semilla, 'pocus.html', 'pocus viejo\n');
  for (const s of [BUMP, PUBLICAR]) {
    mkdirSync(dirname(join(semilla, s)), { recursive: true });
    try { copyFileSync(join(RAIZ, s), join(semilla, s)); } catch { /* el código antiguo no lo tiene */ }
  }
  // Gate de mentira: apunta cada pase y hace lo que pida el caso (fallar, o que `main` avance otra vez).
  escribir(semilla, 'gate-falso.mjs', `
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
appendFileSync('../gate.log', readFileSync(${JSON.stringify(etl.indice)}, 'utf8') + readFileSync('pocus.html', 'utf8'));
if (existsSync('../gate-rojo')) process.exit(1);
const n = readFileSync('../gate.log', 'utf8').split('\\n').length >> 1;
if (existsSync('../carreras') && n <= Number(readFileSync('../carreras', 'utf8'))) {
  execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'otra carrera'], { cwd: '../otra' });
  execFileSync('git', ['push', '-q', 'origin', 'main'], { cwd: '../otra' });
}
`);
  await git(semilla, 'add', '.');
  await git(semilla, 'commit', '-q', '-m', 'inicio');
  const remoto = join(base, 'remoto.git');
  await git(base, 'clone', '-q', '--bare', semilla, remoto);
  await git(semilla, 'remote', 'add', 'origin', remoto);
  const runner = join(base, 'runner');
  await git(base, 'clone', '-q', '--depth', '1', pathToFileURL(remoto).href, runner);

  const e = { base, semilla, runner, remoto, etl };
  // El ETL arma su candidato y commitea, como hace el workflow.
  escribir(runner, etl.indice, 'índice nuevo\n');
  if (etl.bump) await ejecutar('node', [BUMP, etl.bump], { cwd: runner, env: ENV });
  await git(runner, 'add', ...etl.rutas);
  await git(runner, 'commit', '-q', '-m', 'Actualiza el índice');
  return e;
}

/** La otra sesión sube a `main` antes que el ETL. */
async function subeOtro(e, cambios, { bump = false } = {}) {
  for (const [ruta, texto] of Object.entries(cambios)) escribir(e.semilla, ruta, texto);
  if (bump) await ejecutar('node', [BUMP, 'app'], { cwd: e.semilla, env: ENV });
  await git(e.semilla, 'commit', '-q', '-am', 'Otra sesión');
  await git(e.semilla, 'push', '-q', 'origin', 'main');
  return git(e.semilla, 'rev-parse', 'HEAD');
}

/** Ejecuta la orden del workflow en el runner. La salida no se imprime: lleva `::error::` de mentira. */
async function publicar(e, { orden = e.etl.publicar, env = ENV } = {}) {
  const real = orden.startsWith('node ') ? `${orden} --gate "node gate-falso.mjs"` : orden;
  const shell = process.platform === 'win32' ? [process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${real}"`]] : ['sh', ['-c', real]];
  try {
    const r = await ejecutar(shell[0], shell[1], { cwd: e.runner, env, windowsVerbatimArguments: true });
    return { codigo: 0, salida: r.stdout + r.stderr };
  } catch (err) {
    return { codigo: err.code ?? 1, salida: `${err.stdout || ''}${err.stderr || ''}` };
  }
}

const enMain = (e, ruta) => git(e.remoto, 'show', `main:${ruta}`);
const puntaMain = e => git(e.remoto, 'rev-parse', 'main');
const pases = e => { try { return readFileSync(join(e.base, 'gate.log'), 'utf8'); } catch { return ''; } };
const resumen = r => `código ${r.codigo}: ${r.salida.replace(/\s+/g, ' ').slice(-220)}`;

// ── Casos ───────────────────────────────────────────────────────────────────
/** El choque del 29/12, con la orden real de un workflow. */
async function choque(etl) {
  const e = await escenario(`choque-${etl.nombre}`, etl);
  // Con bump, la otra sesión sube a la MISMA letra que el ETL: el caso del 20/10.
  const suya = await subeOtro(e, { 'pocus.html': 'pocus nuevo\n' }, { bump: Boolean(etl.bump) });
  const r = await publicar(e);
  const versiones = [];
  if (etl.bump) {
    for (const k of [IMPLICA[etl.bump], etl.bump]) {
      const t = TARGETS[k];
      versiones.push({
        k,
        antes: versionEn(await git(e.remoto, 'show', `${suya}:${t.file}`), t),
        ahora: versionEn(await enMain(e, t.file), t),
      });
    }
  }
  return () => {
    console.log(`\n${etl.nombre}: otra subida llega antes`);
    ok('el ETL termina bien', r.codigo === 0, resumen(r));
    return Promise.all([enMain(e, etl.indice), enMain(e, 'pocus.html'), git(e.remoto, 'log', '-3', '--format=%s', 'main'), git(e.remoto, 'rev-parse', 'main~1')])
      .then(([indice, pocus, log, padre]) => {
        ok('su índice está en main', indice === 'índice nuevo', indice);
        ok('y lo de la otra sesión también, debajo y sin tocar', pocus === 'pocus nuevo' && padre === suya, log.replace(/\n/g, ' | '));
        ok('los bancos han mirado la mezcla, no el árbol viejo', pases(e) === 'índice nuevo\npocus nuevo\n', JSON.stringify(pases(e)));
        for (const v of versiones) {
          ok(`la versión de ${v.k} supera la que acaba de publicar la otra sesión`, compararVersion(v.ahora, v.antes) > 0, `${v.antes} → ${v.ahora}`);
        }
      });
  };
}

const ipt = ETLS.find(x => x.nombre === 'etl-ipt.yml');
const higea = ETLS.find(x => x.nombre === 'etl-higea.yml');

/** Los demás casos usan el script directamente: no dependen de cada workflow. */
const SCRIPT = `node ${PUBLICAR} --indice ${ipt.indice}`;
const OTROS = {
  async 'sin choque'() {
    const e = await escenario('limpio', ipt);
    const r = await publicar(e, { orden: SCRIPT });
    const indice = await enMain(e, ipt.indice);
    return () => {
      ok('publica a la primera', r.codigo === 0 && indice === 'índice nuevo', resumen(r));
      ok('y no repite los bancos', pases(e) === '');
    };
  },
  async 'otro cambió el mismo índice'() {
    const e = await escenario('conflicto', ipt);
    const suya = await subeOtro(e, { [ipt.indice]: 'índice de otro\n' });
    const r = await publicar(e, { orden: SCRIPT });
    const punta = await puntaMain(e);
    return () => {
      ok('sale en rojo y dice por qué', r.codigo !== 0 && /::error::.*Conflicto real/.test(r.salida), resumen(r));
      ok('no pisa lo del otro', punta === suya);
    };
  },
  async 'los bancos fallan sobre el main nuevo'() {
    const e = await escenario('gate-rojo', ipt);
    writeFileSync(join(e.base, 'gate-rojo'), '');
    const suya = await subeOtro(e, { 'pocus.html': 'pocus nuevo\n' });
    const r = await publicar(e, { orden: SCRIPT });
    const punta = await puntaMain(e);
    return () => {
      ok('sale en rojo y dice por qué', r.codigo !== 0 && /::error::.*bancos fallan/.test(r.salida), resumen(r));
      ok('no publica', punta === suya);
    };
  },
  async 'main vuelve a avanzar durante el segundo pase'() {
    const e = await escenario('dos-carreras', ipt);
    writeFileSync(join(e.base, 'carreras'), '1');
    await subeOtro(e, { 'pocus.html': 'pocus nuevo\n' });
    const r = await publicar(e, { orden: SCRIPT });
    const log = await git(e.remoto, 'log', '--format=%s', 'main');
    return () => ok('publica al tercer intento, encima de las dos', r.codigo === 0
      && log === 'Actualiza el índice\notra carrera\nOtra sesión\ninicio', `${resumen(r)} | ${log}`);
  },
  async 'main no deja de avanzar'() {
    const e = await escenario('sin-fin', ipt);
    writeFileSync(join(e.base, 'carreras'), '99');
    await subeOtro(e, { 'pocus.html': 'pocus nuevo\n' });
    const r = await publicar(e, { orden: SCRIPT });
    const log = await git(e.remoto, 'log', '-1', '--format=%s', 'main');
    return () => ok('se rinde en rojo, sin bucle ni push forzado', r.codigo !== 0
      && /::error::.*4 intentos/.test(r.salida) && log === 'otra carrera', resumen(r));
  },
  async 'rechazo que no es un choque'() {
    const e = await escenario('permiso', ipt);
    writeFileSync(join(e.remoto, 'hooks', 'pre-receive'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const r = await publicar(e, { orden: SCRIPT });
    return () => ok('sale en rojo al momento', r.codigo !== 0 && /::error::.*no es un choque/.test(r.salida) && pases(e) === '', resumen(r));
  },
  async 'fuera de GitHub Actions'() {
    const e = await escenario('local', ipt);
    const antes = await puntaMain(e);
    const r = await publicar(e, { orden: SCRIPT, env: { ...ENV, GITHUB_ACTIONS: '' } });
    const punta = await puntaMain(e);
    return () => ok('se niega: su reset borraría trabajo local', r.codigo !== 0 && punta === antes, resumen(r));
  },
  // CONTROL. El arreglo evidente no vale, y esto lo deja demostrado por si alguien simplifica.
  async 'control: «pull --rebase» repite la versión de caché'() {
    const e = await escenario('rebase', higea);
    const suya = await subeOtro(e, { 'pocus.html': 'pocus nuevo\n' }, { bump: true });
    await git(e.runner, 'pull', '-q', '--rebase', 'origin', 'main');
    const v = async (dir, rev) => versionEn(await git(dir, 'show', `${rev}:medcheck.html`), TARGETS.app);
    const [publicada, rebasada] = [await v(e.remoto, suya), await v(e.runner, 'HEAD')];
    return () => ok('entra limpio y publicaría la misma versión de la app', publicada === rebasada, `${publicada} / ${rebasada}`);
  },
};

// ── Ejecución ───────────────────────────────────────────────────────────────
console.log('\nlos workflows');
ok('hay siete ETL que commitean', ETLS.length === 7, ETLS.map(x => x.nombre).join(', '));
for (const x of ETLS) {
  const pide = x.publicar.match(/^node scripts\/etl-comun\/publicar-indice\.mjs --indice (\S+)(?: --bump (\S+))?$/);
  ok(`${x.nombre}: publica con el script, su índice y su misma versión`,
    Boolean(pide) && pide[1] === x.indice && (pide[2] || null) === x.bump, x.publicar);
  ok(`${x.nombre}: ni push ni pull sueltos`, !/^\s*git (push|pull)\b/m.test(x.txt));
}
{
  // El segundo pase usa los MISMOS bancos que el primero, y el fichero tiene que estar en git.
  const bucle = '.github/actions/bancos/bancos.sh';
  const enGit = spawnSync('git', ['ls-files', '--error-unmatch', bucle, PUBLICAR], { cwd: RAIZ });
  ok('el script y el bucle de los bancos están versionados', enGit.status === 0);
  const lee = r => { try { return readFileSync(join(RAIZ, r), 'utf8'); } catch { return ''; } };
  ok('el gate y el segundo pase llaman al mismo bucle',
    lee('.github/actions/bancos/action.yml').includes(`bash ${bucle}`) && lee(PUBLICAR).includes(`default: 'bash ${bucle}'`));
}

try {
  // En paralelo: casi todo el tiempo se va en arrancar procesos de git.
  const choques = Promise.all(ETLS.map(choque));
  const otros = Promise.all(Object.entries(OTROS).map(async ([nombre, caso]) => [nombre, await caso()]));
  for (const comprobar of await choques) await comprobar();
  for (const [nombre, comprobar] of await otros) { console.log(`\n${nombre}`); comprobar(); }
} finally {
  rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

console.log(`\n${fallos === 0 ? 'TODO OK' : `${fallos} FALLO(S)`}`);
process.exit(fallos === 0 ? 0 : 1);
