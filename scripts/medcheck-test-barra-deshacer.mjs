#!/usr/bin/env node
/**
 * MedCheck — tecla «/» (P3) y «Deshacer» tras «Limpiar» (P5), prioridad 7 de la cola (06/12/2026).
 *
 * P3: «/» lleva a la caja de búsqueda de la vista en la que se está, como GitHub o Gmail. No se
 * dispara escribiendo en un campo, con la guía en marcha ni con una ventana abierta (la ficha
 * tiene su propio buscador). La guía y el panel de atajos lo dicen.
 *
 * P5: «Limpiar N» quita de golpe varias decisiones. Ahora deja un aviso abajo con «Deshacer» (y
 * Ctrl+Z mientras se ve) que devuelve EXACTAMENTE lo de antes: facetas, vías, principios activos y
 * la preferencia H/DH tal como estaba guardada, incluida su ausencia. La URL vuelve sola porque el
 * repintado la reescribe desde el estado. Deshacer no hace nada si después cambió la vista, la
 * lista o se puso otro filtro: devolver la foto pisaría lo hecho después.
 *
 * Los tres sitios que limpian todo pasan por el mismo camino: «Limpiar N» en Buscar, «Limpiar N»
 * en Indicaciones y «Quitar los N» de la lista a cero.
 *
 * Uso: node scripts/medcheck-test-barra-deshacer.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import { fuenteApp } from './lib/cargar-app.mjs';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP = fuenteApp(RAIZ);
const CSS = readFileSync(join(RAIZ, 'assets/css/cima-app.css'), 'utf8');

let fallos = 0;
const ok = (nombre, cond, detalle) => {
  if (cond) { console.log(`  ok    ${nombre}`); return; }
  fallos++;
  console.log(`  FALLO ${nombre}${detalle ? ` — ${detalle}` : ''}`);
};

// ── DOM mínimo: lo justo para el aviso y para buscar cajas ──────────────────────────────────
class Elemento {
  constructor(tag) {
    this.tagName = tag; this.children = []; this.className = ''; this.style = {}; this.attrs = {};
    this.oyentes = {}; this.innerHTML = ''; this.removed = false;
  }
  setAttribute(k, v) { this.attrs[k] = v; }
  appendChild(h) { this.children.push(h); h.parent = this; return h; }
  remove() { this.removed = true; if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); }
  addEventListener(t, f) { (this.oyentes[t] ||= []).push(f); }
  dispara(t) { (this.oyentes[t] || []).forEach(f => f({ type: t })); }
  querySelector(sel) {
    if (sel === '.toast-deshacer__btn') return (this._btn ||= new Elemento('button'));
    return null;
  }
}

let almacen = {};
const localStorage = {
  getItem: k => (k in almacen ? almacen[k] : null),
  setItem: (k, v) => { almacen[k] = String(v); },
  removeItem: k => { delete almacen[k]; },
};
const timers = [];
const sandbox = {
  window: {},
  document: { addEventListener() {}, getElementById: () => null, createElement: t => new Elemento(t), querySelector: () => null },
  console: { log() {}, warn() {}, error() {} },
  localStorage,
  fetch: () => Promise.reject(new Error('sin red en tests')),
  // Relojes manuales: el aviso no debe irse mientras se prueba.
  setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimeout() {},
  setInterval, clearInterval,
  Date, Math, JSON, Promise, Map, Set, RegExp, URL, URLSearchParams,
  navigator: { onLine: true, platform: 'Win32', userAgent: 'Windows' },
  location: { search: '', href: '' },
  CimaAPI: { ATC_CATEGORIES: [] },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(`${APP}\n;window.__MedCheckAppClass = MedCheckApp;`, sandbox, { filename: 'cima-app.js' });
const MedCheckApp = sandbox.window.__MedCheckAppClass;
if (typeof MedCheckApp !== 'function') { console.error('No se pudo cargar MedCheckApp'); process.exit(1); }

function appConFiltros() {
  const app = Object.create(MedCheckApp.prototype);
  app.filterState = {
    form: 'COMPRIMIDO', lab: null, doses: new Set(['20 mg']), galenics: new Set(), efgOnly: true,
    recetaOnly: false, sinRecetaOnly: true, biosimilarOnly: false, paralelas: false,
    financiacion: new Set(['fin']), mostrarH: false, mostrarDH: true,
  };
  app.groupingState = { routeFilters: new Set(['ORAL']), activeIngredientFilters: new Set(['OMEPRAZOL']) };
  app.currentView = 'search';
  app.lastSearchResults = { resultados: [] };
  app.lastIndicationResults = null;
  app.toastContainer = new Elemento('div');
  app.avisos = [];
  app.showToast = (m, t) => app.avisos.push({ m, t });
  return app;
}
const foto = (app) => JSON.stringify({
  fs: Object.fromEntries(Object.entries(app.filterState).map(([k, v]) => [k, v instanceof Set ? [...v].sort() : v])),
  rutas: [...app.groupingState.routeFilters], pas: [...app.groupingState.activeIngredientFilters],
});

console.log('P5 — «Deshacer» devuelve exactamente lo de antes');
{
  almacen = { 'medcheck:hosp-pref': JSON.stringify({ mostrarH: false, mostrarDH: true }) };
  const app = appConFiltros();
  const antes = foto(app);
  const prefAntes = almacen['medcheck:hosp-pref'];
  let repintados = 0;
  app._limpiarConDeshacer(() => { repintados++; });
  ok('limpiar deja los filtros a cero y repinta una vez', app._activeFilterCount() === 0 && repintados === 1,
    `${app._activeFilterCount()} filtros, ${repintados} repintados`);
  const aviso = app.toastContainer.children[0];
  ok('aparece un aviso con «Deshacer» y dice cuántos filtros quitó (8)',
    !!aviso && /toast-deshacer/.test(aviso.className) && /Quitados 8 filtros/.test(aviso.innerHTML) && />Deshacer</.test(aviso.innerHTML),
    aviso?.innerHTML);
  ok('el aviso dura más que uno normal (8 s frente a 3)', timers.some(t => t.ms === 8000));
  ok('el aviso se anuncia a los lectores de pantalla (role=status)', aviso?.attrs.role === 'status');
  aviso.querySelector('.toast-deshacer__btn').dispara('click');
  ok('pulsar «Deshacer» devuelve facetas, vías y principios activos tal cual', foto(app) === antes, foto(app));
  ok('… los Set vuelven como Set (no arrays) y son copias, no los de la foto',
    app.filterState.doses instanceof Set && app.groupingState.routeFilters instanceof Set);
  ok('… y la preferencia H/DH guardada vuelve tal cual', almacen['medcheck:hosp-pref'] === prefAntes, almacen['medcheck:hosp-pref']);
  ok('… y repinta (la URL se reescribe desde el estado al repintar)', repintados === 2);
  ok('tras deshacer, el aviso ya no está registrado (Ctrl+Z no vuelve a actuar)', !app._toastDeshacerActual);
}
{
  almacen = {};
  const app = appConFiltros();
  app.filterState.mostrarH = true;
  app._limpiarConDeshacer(() => {});
  ok('limpiar escribe la preferencia H/DH (comportamiento de siempre)', 'medcheck:hosp-pref' in almacen);
  app._toastDeshacerActual.deshacer();
  ok('si no había preferencia guardada, deshacer la borra: «nada escrito» no es «mostrar todo» escrito',
    !('medcheck:hosp-pref' in almacen), JSON.stringify(almacen));
}

console.log('P5 — Deshacer no pisa lo que se hizo después');
{
  const app = appConFiltros();
  app._limpiarConDeshacer(() => {});
  app.lastSearchResults = { resultados: [{}] };   // otra búsqueda
  app._toastDeshacerActual.deshacer();
  ok('con otra lista de resultados no restaura y lo dice', app._activeFilterCount() === 0 && app.avisos.some(a => a.t === 'warning'));
}
{
  const app = appConFiltros();
  app._limpiarConDeshacer(() => {});
  app.filterState.efgOnly = true;                  // un filtro nuevo después de limpiar
  app._toastDeshacerActual.deshacer();
  ok('con un filtro puesto después no restaura (se queda solo el nuevo)', app._activeFilterCount() === 1);
}
{
  const app = appConFiltros();
  app._limpiarConDeshacer(() => {});
  app.currentView = 'indications';
  app._toastDeshacerActual.deshacer();
  ok('en otra vista no restaura', app._activeFilterCount() === 0);
}
{
  const app = appConFiltros();
  app.currentView = 'indications';
  app.lastIndicationResults = { grupos: [] };
  app._limpiarConDeshacer(() => {});
  app._toastDeshacerActual.deshacer();
  ok('en Indicaciones mira su propia lista y restaura', app._activeFilterCount() === 8, String(app._activeFilterCount()));
}
{
  const app = appConFiltros();
  app.filterState = app._emptyFilterState();
  app.groupingState.routeFilters.clear(); app.groupingState.activeIngredientFilters.clear();
  app._limpiarConDeshacer(() => {});
  ok('sin filtros puestos no hay nada que deshacer: ningún aviso', app.toastContainer.children.length === 0);
}
{
  const app = appConFiltros();
  app._limpiarConDeshacer(() => {});
  const primero = app._toastDeshacerActual;
  app.filterState.efgOnly = true;
  app._limpiarConDeshacer(() => {});
  ok('un segundo «Limpiar» sustituye el aviso anterior (solo uno a la vez)',
    app._toastDeshacerActual !== primero && app.toastContainer.children.filter(c => !c.removed).length >= 1);
}

console.log('P5 — los tres sitios que limpian todo pasan por aquí');
// Desde B2 (06/12) «Limpiar N» se engancha una vez para las dos vistas, con el repintado de cada
// una; `medcheck-test-lista-unica.mjs` lo ejecuta.
ok('«Limpiar N» de la barra (Buscar e Indicaciones, enganche común)',
  /getElementById\('clear-filters-btn'\)\?\.addEventListener\('click', \(\) => this\._limpiarConDeshacer\(repintar\)\)/.test(APP));
ok('…y las dos vistas pasan por el enganche común',
  (APP.match(/this\._engancharLista\(resultsContainer, data, \{/g) || []).length === 2);
ok('«Quitar los N» de la lista a cero', /if \(b\.dataset\.limpiar\) \{ this\._limpiarConDeshacer\(onChange\); return; \}/.test(APP));
ok('nadie más llama a `_clearAllResultFilters` y repinta por su cuenta (solo el propio camino)',
  (APP.match(/this\._clearAllResultFilters\(\)/g) || []).length === 1,
  String((APP.match(/this\._clearAllResultFilters\(\)/g) || []).length));
ok('Ctrl+Z solo actúa con el aviso a la vista y fuera de un campo de texto',
  /e\.key\?\.toLowerCase\(\) === 'z'\s*&& this\._toastDeshacerActual\s*&& !e\.target\.closest\?\.\('input, textarea, select, \[contenteditable="true"\]'\)/.test(APP));
ok('el botón tiene estilo propio', /\.toast-deshacer__btn\s*\{/.test(CSS));

console.log('P3 — tecla «/»');
{
  const visible = (id) => ({ id, disabled: false, readOnly: false, getClientRects: () => [1] });
  const oculta = (id) => ({ id, disabled: false, readOnly: false, getClientRects: () => [] });
  const app = Object.create(MedCheckApp.prototype);
  const doc = sandbox.document;
  let porId = {};
  doc.querySelector = (sel) => porId[sel] || null;
  app.content = { querySelectorAll: () => [oculta('x'), visible('primera-del-contenido')] };

  app.currentView = 'search'; porId = { '#search-input': visible('search-input') };
  ok('en Buscar va a #search-input', app._cajaBusquedaVista()?.id === 'search-input');
  app.currentView = 'indications'; porId = { '#indication-input': visible('indication-input') };
  ok('en Indicaciones va a #indication-input', app._cajaBusquedaVista()?.id === 'indication-input');
  app.currentView = 'search'; porId = { '#search-input': oculta('search-input') };
  ok('si la caja propia no está a la vista, la primera caja visible del contenido', app._cajaBusquedaVista()?.id === 'primera-del-contenido');
  app.currentView = 'utilization'; porId = {};
  ok('una vista sin caja declarada usa también la primera visible', app._cajaBusquedaVista()?.id === 'primera-del-contenido');
  app.content = { querySelectorAll: () => [oculta('x')] };
  ok('sin ninguna caja visible, nada (la tecla no hace nada)', app._cajaBusquedaVista() === null);
  doc.querySelector = () => null;
}
const CAJAS = (APP.match(/const CAJAS = \{([\s\S]*?)\};/) || [])[1] || '';
const ids = [...CAJAS.matchAll(/'#([a-z-]+)'/g)].map(m => m[1]);
ok('cada caja declarada existe en el código de su vista', ids.length >= 9 && ids.every(id => APP.includes(`id="${id}"`)),
  ids.filter(id => !APP.includes(`id="${id}"`)).join(', '));
const manejador = (APP.match(/\/\/ «\/»: a la caja de búsqueda[\s\S]*?return;\s*\}/) || [])[0] || '';
ok('«/» no se dispara escribiendo en un campo', /!e\.target\.closest\?\.\('input, textarea, select, \[contenteditable="true"\]'\)/.test(manejador));
ok('… ni con la guía en marcha ni con su menú abierto', /!this\.guideActive/.test(manejador) && /guide-overlay'\)\?\.classList\.contains\('active'\)/.test(manejador));
ok('… ni con una ventana abierta (ficha incluida)', /!document\.querySelector\('\.modal-overlay:not\(\.hidden\)'\)/.test(manejador));
ok('… ni con Ctrl o Alt solos (sí con AltGr, que es Ctrl+Alt)', /\(altGr \|\| \(!e\.ctrlKey && !e\.altKey\)\)/.test(manejador) && /!e\.metaKey/.test(manejador));
ok('lleva el foco y selecciona lo escrito', /caja\.focus\(\);\s*caja\.select\?\.\(\);/.test(manejador));
const atajos = JSON.stringify(MedCheckApp.ATAJOS('Ctrl'));
ok('el panel de atajos lista «/» y Ctrl+Z', atajos.includes('[["/"]]') && atajos.includes('[["Ctrl","Z"]]'));
ok('la guía lo menciona en el paso «Buscar y orientarse»', /<span class="guide-key">\/<\/span> lleva a la caja de búsqueda/.test(APP));

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTodo en verde');
process.exit(fallos ? 1 : 0);
