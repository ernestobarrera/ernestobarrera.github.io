#!/usr/bin/env node
/**
 * MedCheck — las fuentes y los iconos salen de este sitio, y el service worker los sirve sin esperar.
 *
 * QUÉ PASÓ (auditoría del 30/12/2026): la página pedía Inter a Google y los iconos a cdnjs con hojas de
 * estilo que bloquean el pintado. Con uno de los dos colgado 8 s, la pantalla seguía en blanco a los 9,3 s.
 *
 * Los ficheros se miran en el índice de git: lo que solo está en el disco no llega a producción.
 *
 * Uso: node scripts/medcheck-test-fuentes-propias.mjs     Salida: exit 0 si todo pasa.
 */
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join, posix } from 'node:path';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const leer = (f) => readFileSync(join(ROOT, f), 'utf8');
const enGit = new Set(execFileSync('git', ['ls-files', 'assets/fuentes', 'assets/css'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean));

let fallos = 0;
const ok = (nombre, cond, detalle = '') => {
    if (cond) { console.log(`  ok     ${nombre}`); return; }
    fallos++; console.log(`  FALLO  ${nombre}${detalle ? `\n         ${detalle}` : ''}`);
};

console.log('1. La página no carga nada de terceros antes de pintar');
const html = leer('medcheck.html').replace(/<!--[\s\S]*?-->/g, '');
const cargas = [...html.matchAll(/<(link|script)\b[^>]*?\b(?:href|src)="([^"]+)"/g)].map((m) => m[2]);
const ajenas = cargas.filter((u) => /^(https?:)?\/\//.test(u));
ok('ningún <link> ni <script> apunta fuera', cargas.length > 5 && ajenas.length === 0, ajenas.join(', '));

const hojas = cargas.map((u) => u.split('?')[0]).filter((u) => u.endsWith('.css'));
ok('están la hoja de Inter, la de los iconos y la de la aplicación', hojas.length >= 3, hojas.join(', '));

console.log('2. Todo lo que piden las hojas existe en git');
const faltan = [];
const externos = [];
for (const hoja of hojas) {
    if (!enGit.has(hoja)) { faltan.push(hoja); continue; }
    const css = leer(hoja).replace(/\/\*[\s\S]*?\*\//g, '');
    if (/@import/.test(css)) externos.push(`${hoja}: @import`);
    for (const [, u] of css.matchAll(/url\(\s*["']?([^"')]+)/g)) {
        if (u.startsWith('data:') || u.startsWith('#')) continue;
        if (/^(https?:)?\/\//.test(u)) { externos.push(`${hoja}: ${u}`); continue; }
        // El .ttf de Font Awesome solo lo pediría un navegador sin woff2: no se publica a propósito.
        if (u.endsWith('.ttf')) continue;
        const ruta = posix.normalize(posix.join(posix.dirname(hoja), u));
        if (!enGit.has(ruta)) faltan.push(ruta);
    }
}
ok('ninguna hoja importa ni enlaza ficheros de terceros', externos.length === 0, externos.join(', '));
ok('hojas y tipografías están en el índice de git', faltan.length === 0, faltan.join(', '));

ok('sin precarga de fuentes: medida el 30/12/2026, con 4G lenta retrasa el primer pintado de 2,0 a 2,6 s',
    !/<link[^>]*rel="preload"[^>]*as="font"/.test(html));

console.log('3. Los ficheros son los originales');
const SHA = {
    'assets/fuentes/inter-v21/inter-latin.woff2': '7607354f1c7c3affaa83d5efbc70b35528d5f4a9d2976f5537c21a5ffc9caa90',
    'assets/fuentes/fontawesome-6.7.1/webfonts/fa-solid-900.woff2': '38e76ab3d359e772e9f2aab11fbb07a2e2209318183a89ced0a97d6b958a7a6f',
};
for (const [f, sha] of Object.entries(SHA)) {
    ok(`${posix.basename(f)} intacto`, createHash('sha256').update(readFileSync(join(ROOT, f))).digest('hex') === sha,
        'Cambiar una fuente es carpeta nueva con su versión: sw.js guarda estas rutas sin volver a preguntar.');
}

console.log('4. El service worker real');
const ORIGEN = 'https://sitio.test';
function arrancar({ cachesRoto = false, addAllFalla = false } = {}) {
    const oyentes = {}; const guardado = new Map(); const pedidas = []; const esperas = [];
    const clave = (r) => new URL(typeof r === 'string' ? r : r.url, `${ORIGEN}/`).href;
    const cache = {
        addAll: async (l) => { if (addAllFalla) throw new Error('sin red'); for (const u of l) guardado.set(clave(u), { ok: true, de: 'cache', clone() { return this; } }); },
        match: async (r) => guardado.get(clave(r)),
        put: async (r, v) => { guardado.set(clave(r), { ...v, de: 'cache' }); },
    };
    const self = {
        location: new URL(`${ORIGEN}/sw.js`), skipWaiting: async () => { }, clients: { claim: async () => { } },
        addEventListener: (t, f) => { oyentes[t] = f; },
    };
    const ctx = {
        self, URL, Promise, Response, console: { log() { } },
        caches: { open: async () => { if (cachesRoto) throw new Error('bloqueado'); return cache; }, match: async (r) => guardado.get(clave(r)), keys: async () => [], delete: async () => true },
        fetch: async (r) => { pedidas.push(clave(r)); return { ok: true, de: 'red', clone() { return { ...this }; } }; },
    };
    vm.runInNewContext(leer('sw.js'), ctx);
    const pedir = async (ruta) => {
        let resp; oyentes.fetch({ request: { url: `${ORIGEN}/${ruta}`, method: 'GET' }, respondWith: (p) => { resp = p; }, waitUntil: (p) => esperas.push(p) });
        const r = await resp; await Promise.all(esperas); await new Promise((f) => setImmediate(f)); return r;
    };
    const instalar = async () => { const p = []; oyentes.install({ waitUntil: (x) => p.push(x) }); await Promise.all(p); };
    return { pedir, instalar, pedidas, guardado };
}
const SOLID = 'assets/fuentes/fontawesome-6.7.1/webfonts/fa-solid-900.woff2';

const a = arrancar(); await a.instalar();
const precacheadas = [...a.guardado.keys()].map((u) => u.replace(`${ORIGEN}/`, ''));
ok('lo que precachea existe en git', precacheadas.length === 5 && precacheadas.every((f) => enGit.has(f)), precacheadas.join(', '));
ok('precachea las hojas de fuentes de la página y las dos tipografías de la primera pantalla',
    [...hojas.filter((h) => h.includes('/fuentes/')), ...Object.keys(SHA)].every((f) => precacheadas.includes(f)));
ok('una fuente guardada se sirve sin tocar la red', (await a.pedir(SOLID)).de === 'cache' && a.pedidas.length === 0);
ok('el código de la aplicación sigue yendo primero a la red', (await a.pedir('assets/js/cima-app.js?v=1')).de === 'red' && a.pedidas.length === 1);

const b = arrancar({ addAllFalla: true }); await b.instalar();
ok('si el precacheo falla, el worker se instala y la fuente llega por red', (await b.pedir(SOLID)).de === 'red');
ok('y a la segunda ya sale de la caché', (await b.pedir(SOLID)).de === 'cache' && b.pedidas.length === 1);

const c = arrancar({ cachesRoto: true }); await c.instalar();
ok('con el almacenamiento bloqueado, la fuente llega por red', (await c.pedir(SOLID)).de === 'red');

console.log(fallos ? `\n${fallos} FALLO(S)` : '\nTodo correcto');
process.exit(fallos ? 1 : 0);
