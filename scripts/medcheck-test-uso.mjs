#!/usr/bin/env node
/**
 * MedCheck — ¿se sabe si se usa lo que se publica? (COLA 74, entrega B, 01/01/2027)
 *
 * Nació de que 30 funciones publicadas desde el 21/11/2026 no tenían ni un evento: nadie decidió no
 * medirlas, se olvidó. Dos contratos:
 *
 *   1. Cada entrada del registro de funciones declara «Uso. Se mide: `evento`» (y el evento existe en
 *      la app) o «Uso. No se mide: motivo». El registro está en la zona privada: sin él, INCONCLUSO.
 *   2. Cada evento suma una vez al usar la función, y ninguna al repintar, en la guía o al heredar la
 *      búsqueda de otra ficha. Se EJECUTA el código real, no se busca texto.
 *
 * QUÉ NO PRUEBA: que el Worker acepte cada valor (eso, medcheck-test-vistas-analitica.mjs).
 *
 * Uso: node scripts/medcheck-test-uso.mjs        (MEDCHECK_DOCS_DIR=<ruta> para otra zona privada)
 */
import { fuenteApp } from './lib/cargar-app.mjs';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP = fuenteApp(RAIZ);
let fallos = 0, inconclusos = 0;
const ok = (nombre, cond, detalle) => {
  if (cond) { console.log(`  ok    ${nombre}`); return; }
  fallos++;
  console.log(`  FALLO ${nombre}${detalle ? ` — ${detalle}` : ''}`);
};

// ─── 1. El registro declara el uso ────────────────────────────────────────────────────────────
/** Títulos de las entradas que no lo declaran bien. Pura, para probar que caza el olvido. */
function sinDeclarar(registro, eventos) {
  return registro.split(/^(?=### )/m).slice(1).filter(e => {
    const uso = (e.match(/^- \*\*Uso\.\*\* (.*)$/m) || [])[1] || '';
    if (/^No se mide: \S.{9,}/.test(uso)) return false;
    const medidos = /^Se mide: /.test(uso) ? [...uso.matchAll(/`([a-z_]+)`/g)].map(m => m[1]) : [];
    return !medidos.length || medidos.some(x => !eventos.has(x));
  }).map(e => e.split('\n')[0].trim());
}
const eventos = new Set([...APP.matchAll(/_track(?:Ui(?:UnaVez)?|Oferta)\('([a-z_]+)'/g)].map(m => m[1]));
ok(`se localizan los eventos de la app (${eventos.size})`, eventos.size >= 18);
{
  const bien = '### A\n- **Uso.** Se mide: `buscar`.\n\n### B\n- **Uso.** No se mide: informa sin pulsar.\n';
  ok('autoprueba: lo declarado pasa', sinDeclarar(bien, eventos).length === 0);
  for (const [que, mal] of [
    ['sin la línea', '### C\n- **Guía.** Nada.\n'],
    ['con un evento que no existe', '### C\n- **Uso.** Se mide: `inventado`.\n'],
    ['que no se mide, sin motivo', '### C\n- **Uso.** No se mide: .\n'],
  ]) ok(`autoprueba: caza la entrada ${que}`, sinDeclarar(`${bien}\n${mal}`, eventos).join() === '### C');
}
/** La zona privada es un enlace del checkout principal: en un worktree no está. */
function registroPrivado() {
  const zonas = [process.env.MEDCHECK_DOCS_DIR, join(RAIZ, 'docs/medcheck/private')];
  try {
    const comun = execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: RAIZ, encoding: 'utf8' }).trim();
    zonas.push(join(resolve(RAIZ, comun), '..', 'docs/medcheck/private'));
  } catch { /* sin git */ }
  return zonas.filter(Boolean).map(d => join(d, 'REGISTRO-FUNCIONES-USUARIO.md')).find(f => existsSync(f));
}
const ruta = registroPrivado();
if (!ruta) {
  inconclusos++;
  console.log('INCONCLUSO: no está la zona privada, así que el registro de funciones NO se comprueba aquí');
} else {
  const registro = readFileSync(ruta, 'utf8');
  ok('el registro tiene entradas', (registro.match(/^### /gm) || []).length >= 30);
  const faltan = sinDeclarar(registro, eventos);
  ok('cada función del registro dice si se mide o por qué no', faltan.length === 0, faltan.join(' · '));
}

// ─── 2. Cada evento suma una vez ──────────────────────────────────────────────────────────────
let salidas = [], presencias = [], trackOk = true, redCaida = false;
const nada = { getItem: () => null, setItem() {} };
const sandbox = {
  window: { addEventListener() {} },
  document: { addEventListener() {}, getElementById: () => null, querySelectorAll: () => [], querySelector: () => null },
  console: { log() {}, warn() {}, error() {} }, localStorage: nada, sessionStorage: nada,
  setTimeout, clearTimeout, URL, URLSearchParams, navigator: {}, location: { search: '', pathname: '/medcheck.html' },
  fetch: async (url, o) => {
    if (/\/track$/.test(url)) {
      const b = JSON.parse(o.body);
      if (b.evento === 'presencia') { presencias.push(b); if (redCaida) throw new Error('sin red'); return { ok: trackOk }; }
      salidas.push(`${b.evento}=${b.valor}`);
    }
    return { ok: false, json: async () => ({}) };
  },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(`${APP}\n;globalThis.__App = MedCheckApp;`, sandbox);
const A = sandbox.__App;
const nueva = (extra = {}) => Object.assign(Object.create(A.prototype), {
  api: { cloudflareProxy: 'https://x' }, currentView: 'search', currentMed: { nregistro: '1' }, hasAcceptedLegalDisclaimer: () => true, ...extra,
});
const caso = async (nombre, esperado, fn) => {
  salidas = [];
  try { await fn(); } catch (e) { ok(nombre, false, e.message); return; }
  ok(`${nombre} → ${esperado || 'nada'}`, salidas.join() === esperado, salidas.join());
};

await caso('abrir Buscar, repintarla, ir a Suministro y volver', 'vista=buscar,vista=suministro,vista=buscar', () => {
  const a = nueva(); ['search', 'search', 'supply', 'search'].forEach(v => a._trackVista(v));
});
await caso('todas las vistas traducidas', [...new Set(Object.values(A._VIEW_ANALYTICS_MAP))].map(v => `vista=${v}`).join(), () => {
  const a = nueva(); Object.keys(A._VIEW_ANALYTICS_MAP).forEach(v => a._trackVista(v));
});
await caso('una vista inventada en la dirección', '', () => nueva()._trackVista('inventada'));
await caso('la vista que hay detrás del aviso legal', '', () => nueva({ hasAcceptedLegalDisclaimer: () => false })._trackVista('search'));
await caso('la guía cambia de vista y busca en la ficha', '', () => {
  const a = nueva({ guideActive: true, _bf: { termino: 'renal' } });
  a._trackVista('supply'); a._bfContarUso(); a._trackOferta('errata', 'x'); a._trackUi('varias', 'dos_fichas');
});
await caso('la guía prepara su vista antes de empezar', '', () => nueva({ _guideNavigating: true })._trackVista('supply'));
await caso('la guía sí cuenta sus propios eventos', 'guia_inicio=core', () => nueva({ guideActive: true })._trackUi('guia_inicio', 'core'));
await caso('tras la guía, el primer uso de verdad', 'ficha_buscar=usada', () => {
  const a = nueva({ guideActive: true, _bf: { termino: 'renal' } }); a._bfContarUso(); a.guideActive = false; a._bfContarUso();
});
await caso('navegador de pruebas', '', () => {
  const a = nueva({ _analiticaDePruebas: true }); a._trackVista('search'); a._trackOferta('errata', 'x');
});

await caso('buscar tres veces en una ficha y una en otra', 'ficha_buscar=usada,ficha_buscar=usada', () => {
  const a = nueva({ _bf: { termino: 'renal' } });
  a._bfContarUso(); a._bf.termino = 'potasio'; a._bfContarUso(); a._bfContarUso();
  a.currentMed = { nregistro: '2' }; a._bfContarUso();
});
await caso('abrir el buscador sin escribir', '', () => nueva({ _bf: { termino: '' } })._bfContarUso());
{
  const q = { value: '', focus() {}, select() {} };
  const barra = { hidden: true, querySelector: () => q };
  const ficha = () => {
    q.value = '';
    return nueva({
      modalBody: { querySelector: s => (s === '#bf-barra' ? barra : null) }, modal: null,
      _bf: { abierto: false, termino: '' }, _bfBuscar() { this._bf.termino = q.value; },
    });
  };
  await caso('la búsqueda heredada de la ficha anterior', '', () => ficha().bfAbrir({ termino: 'renal', foco: false }));
  await caso('la misma, pedida (selección o atajo)', 'ficha_buscar=usada', () => ficha().bfAbrir({ termino: 'renal' }));
}
await caso('Seguridad: dos apartados en la misma ficha', 'seguridad=apartado', () => {
  const a = nueva({ _segMostrar() {}, _segPrincipioALaVista: () => true }); a.verApartadoSeguridad('4.4'); a.verApartadoSeguridad('4.6');
});
{
  const cont = { dataset: {}, innerHTML: '' };
  const a = nueva({ modalBody: { querySelector: () => cont }, _segMostrar(s, c) { if (!c) delete cont.dataset.context; } });
  a.api.analyzeSafety = async () => { throw new Error('sin red'); };
  const ctx = A._ATAJOS_SEGURIDAD[0][0];
  await caso('Seguridad: un atajo, sin decir cuál; cerrarlo no cuenta', 'seguridad=atajo', async () => {
    const p = a.verAtajoSeguridad(ctx); await a.verAtajoSeguridad(ctx); await p.catch(() => {});
  });
}
await caso('Varias fichas: al llegar a dos, no con una ni con tres', 'varias=dos_fichas', async () => {
  const a = nueva({ comboDrugList: [], _atc5DeDetalle: () => 'X', _guardarListaCombo() {}, rememberRecentMed() {} });
  for (const n of ['1', '2', '3', '2']) await a.addDrugToComboList({ nregistro: n, nombre: 'M', vtm: { nombre: 'm' } }, { silent: true });
});
{
  sandbox.document.getElementById = id => (id === 'search-input' ? { value: '' } : id === 'search-sugerencias' ? {} : null);
  const con = (query, sug) => nueva({ lastSearchQuery: query, _sugerenciasErrata: async () => sug, performSearch: async () => {} });
  const s = [{ consulta: 'metformina', cambios: [], total: 3 }];
  await caso('errata ofrecida, repintada y aceptada', 'errata=vista,errata=pulsada', async () => {
    const a = con('metfromina', s);
    await a._pintarSugerenciasErrata('metfromina'); await a._pintarSugerenciasErrata('metfromina');
    await a.buscarTerminoSugerido('metformina');
  });
  await caso('«Buscar solo…» no es una corrección', 'errata=vista', async () => {
    const a = con('metfromina x', s); await a._pintarSugerenciasErrata('metfromina x'); await a.buscarTerminoSugerido('otra');
  });
  await caso('sin sugerencias no hay oferta', '', () => con('zzzz', [])._pintarSugerenciasErrata('zzzz'));
  sandbox.document.getElementById = () => null;
}
{
  const ir = vista => nueva({ currentView: vista, loadView: async () => {}, performIndicationSearch() {} }).irAIndicacion('tos');
  await caso('a Indicaciones desde Buscar', 'a_indicaciones=pulsada', () => ir('search'));
  await caso('a Indicaciones desde Utilización', '', () => ir('utilization'));
}
{
  const boton = () => {
    const b = { textContent: 'Quitar «Genérico» · 17', dataset: { quitar: 'x' }, addEventListener(_, f) { b.pulsar = () => f({ stopPropagation() {} }); } };
    return b;
  };
  const raiz = bs => ({ querySelectorAll: () => bs });
  await caso('lista a cero: pintada dos veces, pulsada, con lista y otra vez a cero', 'filtros_cero=vista,filtros_cero=pulsada,filtros_cero=vista', () => {
    const a = nueva({ _quitarFiltroPuesto: () => true }), b = boton(), fin = () => {};
    a._wireListaCero(raiz([b]), fin); a._wireListaCero(raiz([b]), fin); b.pulsar();
    a._wireListaCero(raiz([]), fin); a._wireListaCero(raiz([boton()]), fin);
  });
}

// ─── Navegadores distintos, sin identificarlos (01/01/2027) ───────────────────────────────────
{
  const memoria = new Map(), CLAVE = 'mc_ultima_visita';
  const RealDate = Date;
  let ahora = RealDate.parse('2027-01-10T09:00:00Z');
  const almacen = { getItem: k => memoria.get(k) ?? null, setItem: (k, v) => memoria.set(k, v), removeItem: k => memoria.delete(k) };
  const Reloj = class extends RealDate { constructor(...a) { super(...(a.length ? a : [ahora])); } static now() { return ahora; } };
  sandbox.Date = Reloj;
  sandbox.localStorage = almacen;
  const visita = async (fecha, extra = {}) => {
    if (fecha) ahora = RealDate.parse(fecha);
    presencias = [];
    const a = nueva(extra); a._trackUi('buscar', 'lista'); a._trackUi('buscar', 'nada');
    await new Promise(r => setTimeout(r));
    return presencias.map(p => p.paso).join();
  };
  ok('la primera vez dice 0, y una sola vez aunque haga dos cosas', await visita() === '0');
  ok('otra visita el mismo día no se cuenta', await visita('2027-01-10T20:00:00Z') === '');
  ok('pasada la medianoche de Madrid ya es otro día', await visita('2027-01-10T23:30:00Z') === '1');
  ok('a los 12 días dice 12', await visita('2027-01-23T10:00:00Z') === '12');
  ok('con el cambio de hora por medio, los días salen enteros', await visita('2027-04-10T08:00:00Z') === '77');
  ok('a partir de 90 dice 90', await visita('2027-12-01T10:00:00Z') === '90');
  ok('en un navegador de pruebas, nada', await visita('2027-12-02T10:00:00Z', { _analiticaDePruebas: true }) === '' && memoria.get(CLAVE) === '2027-12-01');
  redCaida = true;
  ok('si falla la red lo intenta', await visita('2027-12-03T10:00:00Z') !== '' && memoria.get(CLAVE) === '2027-12-01', memoria.get(CLAVE));
  redCaida = false; trackOk = false;
  ok('y si el Worker lo rechaza, tampoco lo da por contado', await visita('2027-12-04T10:00:00Z') !== '' && memoria.get(CLAVE) === '2027-12-01', memoria.get(CLAVE));
  trackOk = true;
  ok('la siguiente cuenta desde la última que llegó', await visita('2027-12-05T10:00:00Z') === '4');
  {
    ahora = RealDate.parse('2027-12-06T10:00:00Z'); presencias = [];
    nueva().trackModalTab({ nregistro: '1' }, 'info');
    ok('abrir una ficha también cuenta al navegador', presencias.length === 1 && presencias[0].paso === 1);
    const claves = Object.keys(presencias[0] || {}).sort().join();
    ok('solo viajan el evento y los días', claves === 'dia,event,evento,paso,valor' && presencias[0].dia === '2027-12-06', claves);
  }
  sandbox.localStorage = { getItem() { throw new Error('bloqueado'); }, setItem() {} };
  ok('sin memoria en el navegador no se cuenta, porque parecería nuevo siempre', await visita('2027-12-07T10:00:00Z') === '');
  sandbox.Date = RealDate; sandbox.localStorage = nada;
}

// ─── 3. La visita del atajo ───────────────────────────────────────────────────────────────────
ok('tras su primera búsqueda, la visita sigue siendo del atajo',
  /if \(this\._pendingSourceReset\) \{\s*window\._mcSource = 'atajo_visita';\s*this\._pendingSourceReset = false;/.test(APP));
ok('en un navegador de pruebas no hay nada que cambiar', /_pendingSourceReset = window\._mcSource === 'bookmarklet';/.test(APP));

console.log(`\n${fallos === 0 ? 'OK' : `${fallos} FALLO(S)`}${inconclusos ? ` · ${inconclusos} INCONCLUSO` : ''}`);
process.exit(fallos === 0 ? 0 : 1);
