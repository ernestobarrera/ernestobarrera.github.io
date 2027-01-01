#!/usr/bin/env node
/**
 * MedCheck — analytics.html la entiende quien no programa (01/01/2027)
 *
 * «Tipos de evento completos» o «modal · Apertura pestaña modal» eran nombres del código puestos en
 * pantalla, y las pestañas se llamaban distinto que en MedCheck («Ficha y prospecto» por «Índice de
 * la ficha»). Aquí se EJECUTA la página con datos inventados que traen todo lo que el Worker puede
 * mandar, y se mira lo que se lee:
 *
 *   1. Toda cifra y toda tarjeta tiene su ayuda: qué se cuenta, un ejemplo y qué no dice.
 *   2. No se ve ninguna palabra de programador. Un nombre interno solo sale como código.
 *   3. Pantallas y pestañas se llaman igual que en MedCheck.
 *   4. Todo tipo de anotación y toda función tienen nombre y explicación.
 *
 * QUÉ NO PRUEBA: que una frase sin jerga se entienda. Eso lo dice una persona.
 *
 * Uso: node scripts/medcheck-test-analitica-legible.mjs      (MEDCHECK_WORKER_DIR=<ruta> para otro árbol del Worker)
 */
import { fuenteApp } from './lib/cargar-app.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP = fuenteApp(RAIZ);
const HTML = readFileSync(join(RAIZ, 'medcheck.html'), 'utf8');
const PAGINA = readFileSync(join(RAIZ, 'analytics.html'), 'utf8');
let fallos = 0, inconclusos = 0;
const ok = (nombre, cond, detalle) => {
  if (cond) { console.log(`  ok    ${nombre}`); return; }
  fallos++;
  console.log(`  FALLO ${nombre}${detalle ? ` — ${detalle}` : ''}`);
};

// ─── La página, ejecutada ─────────────────────────────────────────────────────────────────────
const nodos = new Map();
const nodo = () => ({
  innerHTML: '', textContent: '', value: '', hidden: false, style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  addEventListener() {}, setAttribute() {}, getAttribute: () => null, append() {}, focus() {}, querySelectorAll: () => [], querySelector: () => null,
});
const el = id => nodos.get(id) || nodos.set(id, nodo()).get(id);
const caja = {
  document: { getElementById: el, querySelectorAll: () => [], addEventListener() {}, createElement: nodo, documentElement: {}, body: nodo() },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, getComputedStyle: () => ({ getPropertyValue: () => '' }),
  addEventListener() {}, requestAnimationFrame() {}, setTimeout() {}, console, URL, Intl, CSS: { escape: s => s },
};
vm.createContext(caja);
const guion = PAGINA.slice(PAGINA.lastIndexOf('<script>') + 8, PAGINA.lastIndexOf('</script>'));
vm.runInContext(`${guion}\n;globalThis.P = { TAXONOMY, CONTEXTS, UI_EVENT_LABELS, UI_GUIA_TOURS, UI_IA_ALCANCES, FT_SECTIONS, TIPOS, CIFRAS, TARJETAS, DIRECCIONES, renderDashboard, renderCifras };
CATALOGO = { atc: { 12345: 'C09AA02' }, arbol: { C09: { n: 'RENINA', niv: 2, dhd: 9 }, C09AA02: { n: 'Enalapril', niv: 5, dhd: 9 } } };`, caja);
const P = caja.P;

const hoy = new Date().toLocaleDateString('en-CA');
const TIPOS_TODOS = Object.keys(P.TIPOS);
const t = (tipo, termino, n = 3) => ({ tipo_busqueda: tipo, termino, consultas: n });
const ui = (evento, valor) => ({ evento, valor, n: 4, dias: 2 });
const DATOS = {
  periodo_dias: 30, lectura: { filas: 1000, ts: Date.now(), guardada: false },
  uso: { dias_con_uso: 9, busquedas_escritas: 40, fichas_dia: 22, medicamentos_abiertos: 15, atajo_busquedas: 6, atajo_dias: 4, filas_descartadas: 1234 },
  navegadores: { distintos: 3, visitas_dia: 20, desde: hoy },
  actividad_diaria: [{ dia: hoy, consultas: 7 }], por_hora: [{ hora: 9, consultas: 7 }], por_dia_semana: [{ dia_semana: 1, consultas: 7 }],
  por_tipo_busqueda: [...TIPOS_TODOS, 'tipo_que_no_existe'].map(x => ({ tipo_busqueda: x, consultas: 10 })),
  tasa_exito: TIPOS_TODOS.map(x => ({ tipo_busqueda: x, total: 10, con_resultado: 8 })),
  recurrentes: TIPOS_TODOS.map(x => ({ ...t(x, '12345'), dias_distintos: 2 })),
  por_atc_nivel1: [{ nivel1: 'C', consultas: 8 }, { nivel1: 'A', consultas: 2 }], por_atc_nivel2: [{ nivel2: 'C09', consultas: 8 }], top_atc: [{ atc_code: 'C09AA02', consultas: 8 }],
  contexto_terminos: Object.fromEntries(Object.keys(P.CONTEXTS).map(k => [k, [t('ui_modal_tab', '12345'), t('atc', 'C09AA02'), t('nombre', 'enalapril')]])),
  por_contexto: Object.fromEntries(Object.keys(P.CONTEXTS).map(k => [k, 2])),
  vistas_dias: Object.keys(P.TAXONOMY).filter(v => !v.startsWith('modal-')).map(vista => ({ vista, dias: 2 })),
  pestanas: Object.keys(P.TAXONOMY).filter(v => v.startsWith('modal-')).map(vista => ({ vista, aperturas: 9, fichas_dia: 8, fichas_dia_atajo: 2, dias: 3 })),
  fichas: Array.from({ length: 9 }, (_, i) => ({ nregistro: '12345', dia: `2027-01-0${i + 1}`, pestanas: Object.keys(P.TAXONOMY).filter(v => v.startsWith('modal-')).join() })),
  por_vista_tecnica: [{ vista: 'modal-financing', consultas: 90 }], por_fuente: { app: 30, bookmarklet: 5, atajo_visita: 4 },
  top_por_vista_clinico: [{ vista: 'modal-financing', ...t('ui_modal_tab', '12345') }, { vista: 'buscar', ...t('nombre', 'enalapril') }],
  ui_desde: '2026-10-20T10:00:00Z', guia_pasos: [{ valor: 'core', paso: 3, n: 2 }],
  ui_eventos: [
    ...Object.entries(P.UI_EVENT_LABELS).flatMap(([ev, d]) => Object.keys(d.valores || {}).map(v => ui(ev, v))),
    ...['errata', 'a_indicaciones', 'filtros_cero'].map(ev => ui(ev, 'vista')), ui('vista', 'buscar'),
    ...Object.keys(P.UI_GUIA_TOURS).flatMap(g => [ui('guia_inicio', g), ui('guia_fin', g)]),
    ...Object.keys(P.UI_IA_ALCANCES).map(a => ui('ia_envio', `${a}.copiar`)), ...Object.keys(P.FT_SECTIONS).map(s => ui('copiar', `${s}.entera`)),
  ],
  por_endpoint: ['/ui/modal-tab', '/medicamentos', '/docSegmentado/contenido/1', '/utilizacion/tree'].map(endpoint => ({ endpoint, consultas: 5 })),
  por_seccion_ft: ['4.1', '4.4', '5.1', '5.2'].map(seccion => ({ seccion, consultas: 5, farmacos_distintos: 3 })), top_por_seccion: [{ seccion: '4.4', ...t('seccion_ft', '12345') }],
};
const pintar = datos => { P.renderDashboard(structuredClone(datos)); return el('analytics-root').innerHTML; };
const visible = html => html.replace(/<(style|script)[\s\S]*?<\/\1>/g, ' ').replace(/<code>[\s\S]*?<\/code>/g, ' ').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
const lleno = pintar(DATOS), vacio = pintar({ periodo_dias: 30, uso: { dias_con_uso: 0, fichas_dia: 0, medicamentos_abiertos: 0, atajo_dias: 0 }, navegadores: null });
ok('la página se pinta entera', visible(lleno).length > 5000 && (lleno.match(/role="tabpanel"/g) || []).length === 5, String(visible(lleno).length));

// ─── 1. Ayudas ────────────────────────────────────────────────────────────────────────────────
for (const [nombre, html] of [['con datos', lleno], ['sin datos', vacio]]) {
  for (const [grupo, defs, marca] of [['cifra', P.CIFRAS, 'cifra-'], ['tarjeta', P.TARJETAS, 'sec-']]) {
    const faltan = Object.keys(defs).filter(id => !html.includes(`id="${marca}${id}"`) || !html.includes(`data-ayuda="${grupo}:${id}"`));
    ok(`${nombre}: las ${Object.keys(defs).length} definiciones de ${grupo} salen con su botón de ayuda`, faltan.length === 0, faltan.join(', '));
  }
}
ok('ninguna tarjeta se escribe a mano', (lleno.match(/class="tarjeta"/g) || []).length === Object.keys(P.TARJETAS).length && (lleno.match(/class="cifra"/g) || []).length === Object.keys(P.CIFRAS).length);
for (const a of [...Object.values(P.CIFRAS), ...Object.values(P.TARJETAS)]) {
  const cortas = ['cuenta', 'ejemplo', 'ojo'].filter(k => (a[k] || '').length < 20 || !/[.»]$/.test(a[k]));
  ok(`«${a.titulo}» explica qué cuenta, un ejemplo y qué no dice`, cortas.length === 0, cortas.join(', '));
}

// ─── 2. Palabras de programador ───────────────────────────────────────────────────────────────
const JERGA = /\b(modal(?:es)?|endpoints?|nregistros?|nreg|workers?|bookmarklet|tracking|toggles?|drill|query|kpis?|ft|cn|pgx|d1|kv|api|eventos?|brut[oa]s?|top|backend|frontend|migraci[oó]n|whitelist|unknown|undefined|null|nan|object)\b/gi;
const jerga = texto => [...new Set([...texto.matchAll(JERGA)].map(m => texto.slice(Math.max(0, m.index - 25), m.index + 25).trim()))];
ok('autoprueba: caza la jerga que había', ['modal Apertura pestaña modal', 'Tipos de evento completos', 'Endpoints API (técnico)', '90 llamadas brutas'].every(x => jerga(x).length));
const ayudas = [...Object.values(P.CIFRAS), ...Object.values(P.TARJETAS)].map(a => `${a.titulo} ${a.frase || ''} ${a.cuenta} ${a.ejemplo} ${a.ojo}`).join(' ');
const fijo = PAGINA.slice(PAGINA.indexOf('<body>'), PAGINA.lastIndexOf('<script>'));
for (const [nombre, texto] of [['con datos', visible(lleno)], ['sin datos', visible(vacio)], ['las ayudas', visible(ayudas)], ['la cabecera', visible(fijo)]]) {
  const j = jerga(texto);
  ok(`${nombre}: no se lee ninguna palabra de programador`, j.length === 0, j.join(' | '));
}
const emergentes = [...lleno.matchAll(/(?:title|aria-label|placeholder)="([^"]*)"/g)].map(m => m[1]).join(' · ');
ok('tampoco en los textos emergentes', jerga(emergentes).length === 0, jerga(emergentes).join(' | '));
// Lo que se retiró por afirmar más que el dato. Si vuelve, que sea a propósito.
for (const x of ['duda persistente', 'presión de prescripción', 'buena cobertura', 'Usuarios piloto', 'incertidumbre', 'valor percibido', 'inteligencia clínica'])
  ok(`no afirma «${x}»`, !visible(lleno + ayudas + fijo).toLowerCase().includes(x.toLowerCase()));

// ─── 3. Los mismos nombres que en MedCheck ────────────────────────────────────────────────────
const limpio = s => s.replace(/\$\{[^}]*\}/g, '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const enApp = new Map();
for (const m of APP.matchAll(/<button class="modal-tab [^\n]*?data-tab="([a-z]+)"[^\n]*?<\/button>/g))
  enApp.set(`modal-${m[1]}`, limpio(m[0].slice(m[0].indexOf(`data-tab="${m[1]}"`)).replace(/^[^>]*>/, '')));
ok(`se localizan los nombres de las pestañas (${enApp.size})`, enApp.size >= 14, [...enApp].join(' | '));
for (const [v, nombre] of enApp) ok(`pestaña ${v}: «${nombre}»`, P.TAXONOMY[v]?.label === nombre, `aquí se llama «${P.TAXONOMY[v]?.label}»`);
const mapa = Object.fromEntries([...((APP.match(/_VIEW_ANALYTICS_MAP = \{([\s\S]*?)\};/) || [])[1] || '').matchAll(/^\s*([a-z]+):\s*'([a-z]+)'/gm)].map(m => [m[1], m[2]]));
const menu = [...HTML.matchAll(/<button[^>]*class="nav-mas-item"[^>]*data-view="([a-z]+)"[\s\S]*?nav-mas-n">([^<]+)</g)].map(m => [mapa[m[1]], m[2].trim()]);
ok(`se localizan los nombres del menú «Más» (${menu.length})`, menu.length >= 7);
for (const [v, nombre] of menu) ok(`pantalla ${v}: «${nombre}»`, P.TAXONOMY[v]?.label === nombre, `aquí se llama «${P.TAXONOMY[v]?.label}»`);

// ─── 4. Todo tiene nombre y explicación ───────────────────────────────────────────────────────
const sinDescribir = [
  ...Object.entries(P.TAXONOMY).filter(([, d]) => !d.label || !(d.desc?.length > 10)).map(([k]) => k),
  ...Object.entries(P.TIPOS).filter(([, d]) => !d.label || !(d.desc?.length > 10) || !d.corto || !['persona', 'app'].includes(d.quien)).map(([k]) => k),
  ...Object.entries(P.UI_EVENT_LABELS).flatMap(([ev, d]) => Object.entries(d.valores || {}).filter(([, par]) => !Array.isArray(par) || par[0].length < 2 || par[1].length < 10).map(([v]) => `${ev}=${v}`)),
];
ok('toda pantalla, anotación y función tiene nombre y explicación', sinDescribir.length === 0, sinDescribir.join(', '));
ok('un tipo nuevo sin describir no enseña su nombre interno como si fuera el nombre', lleno.includes('Anotación sin nombre todavía') && !visible(lleno).includes('tipo_que_no_existe'));
ok('sin navegadores contados se dice, y no se pone un cero', /id="cifra-navegadores"[\s\S]{0,700}?cifra-valor">—</.test(vacio));
ok('con el servidor anterior tampoco se inventa', /cifra-valor">—</.test(P.renderCifras({ uso: DATOS.uso })));
{
  const dir = process.env.MEDCHECK_WORKER_DIR || join(RAIZ, '..', 'medcheck-worker'), ruta = join(dir, 'index.js');
  if (!existsSync(ruta)) {
    inconclusos++;
    console.log('INCONCLUSO: no está el repo hermano `medcheck-worker`, así que los tipos y direcciones que anota NO se comprueban aquí');
  } else {
    const W = readFileSync(ruta, 'utf8');
    const tipos = new Set([...W.matchAll(/\btipo(?::|\s+=)\s*'([a-z_]+)'/g)].map(m => m[1]));
    ok(`se localizan los tipos que anota el Worker (${tipos.size})`, tipos.size >= 18);
    for (const x of tipos) ok(`el tipo ${x} está descrito`, x in P.TIPOS);
    const permitidas = [...((W.match(/= \[\s*'\/medicamentos',([\s\S]*?)\];/) || [])[1] || '').matchAll(/'(\/[^']+)'/g)].map(m => m[1]);
    ok(`se localizan las direcciones del Worker (${permitidas.length})`, permitidas.length >= 8);
    for (const r of permitidas) ok(`la dirección ${r} está descrita`, P.DIRECCIONES.some(([re]) => re.test(r)));
  }
}

console.log(`\n${fallos === 0 ? 'OK' : `${fallos} FALLO(S)`}${inconclusos ? ` · ${inconclusos} INCONCLUSO` : ''}`);
process.exit(fallos === 0 ? 0 : 1);
