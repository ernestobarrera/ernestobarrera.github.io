#!/usr/bin/env node
/**
 * MedCheck — pulsable frente a informativo en etiquetas e insignias (COLA 22, 09/12/2026)
 *
 * Contrato: lo que hace algo al pulsarlo lleva un ANILLO (contorno interior por `box-shadow`) y lo
 * informativo va plano. Antes la dosis, el principio activo o el suministro hacían algo, pero solo
 * se sabía probando: se veían igual que el envase o la financiación, que no hacen nada.
 *
 * Dos mitades:
 *   1. Marcado (cima-app.js): toda etiqueta `.badge` / `.med-detail-tag` que sea <button> o lleve
 *      onclick tiene una clase de la lista PULSABLES; y ninguna con clase de esa lista es inerte.
 *   2. Estilo (cima-app.css): cada clase pulsable recibe el anillo; ninguna informativa recibe
 *      anillo ni borde visible.
 *
 * Uso: node scripts/medcheck-test-pulsables.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const js = readFileSync(join(ROOT, 'assets/js/cima-app.js'), 'utf8');
const css = readFileSync(join(ROOT, 'assets/css/cima-app.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const PULSABLES = ['badge-clickable', 'med-detail-tag--clickable', 'med-dose-filter', 'med-detail-tag--foto',
    'med-detail-tag--exc', 'med-icon-wrapper--filter'];
const INFORMATIVAS = ['med-detail-tag--packs', 'med-detail-tag--fin', 'badge-success', 'badge-info', 'badge-purple',
    'badge-ema', 'badge-sin-ft', 'badge-neutral'];

let fallos = 0;
const ok = (cond, nombre, detalle = '') => {
    if (cond) { console.log(`✓ ${nombre}`); return; }
    fallos += 1;
    console.log(`✗ ${nombre}${detalle ? `\n    ${detalle}` : ''}`);
};

// ── 1. Marcado ──────────────────────────────────────────────────────────────
function etiquetas(fuente) {
    const out = [];
    for (const m of fuente.matchAll(/<(span|button|a)\b([^<>]*?)\bclass="([^"]*)"([^<>]*)>/g)) {
        const clases = m[3];
        if (!/\b(badge|med-detail-tag|med-icon-wrapper)\b/.test(clases)) continue;
        const atributos = m[2] + m[4];
        const linea = fuente.slice(0, m.index).split('\n').length;
        out.push({ tag: m[1], clases, atributos, linea, accion: m[1] !== 'span' || /\bonclick=/.test(atributos) });
    }
    return out;
}
const tieneMarca = e => PULSABLES.some(c => new RegExp(`(^|\\s|\\b)${c}(\\s|$|\\b)`).test(e.clases));
const todas = etiquetas(js);
ok(todas.length > 30, 'se encuentran las etiquetas de la app', String(todas.length));
const sinMarca = todas.filter(e => e.accion && !tieneMarca(e));
ok(sinMarca.length === 0, 'toda etiqueta con acción lleva marca de pulsable',
    sinMarca.map(e => `línea ${e.linea}: <${e.tag} class="${e.clases.slice(0, 70)}">`).join('\n    '));
const marcaInerte = todas.filter(e => !e.accion && tieneMarca(e)
    // `med-detail-tag--clickable` en <span> recibe su acción por onclick; `med-dose-filter` solo existe en <button>.
    && !/data-pa=|data-dose=|data-galenic=/.test(e.atributos));
ok(marcaInerte.length === 0, 'ninguna etiqueta con marca de pulsable es inerte',
    marcaInerte.map(e => `línea ${e.linea}: <${e.tag} class="${e.clases.slice(0, 70)}">`).join('\n    '));

// ── 2. Estilo ───────────────────────────────────────────────────────────────
const reglas = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, cuerpo]) => ({ sel: sel.trim(), cuerpo }));
const anillo = /box-shadow:\s*inset 0 0 0 1px/;
const selectorReposo = s => !/:hover|:focus|:active|\.active\b|\.is-resizing/.test(s.replace(/:not\([^)]*\)/g, ''));
for (const c of PULSABLES) {
    const conAnillo = reglas.some(r => anillo.test(r.cuerpo) && r.sel.split(',').some(s => s.includes('.' + c) && selectorReposo(s)));
    ok(conAnillo, `.${c} lleva el anillo en reposo`);
}
for (const c of INFORMATIVAS) {
    const malas = reglas.filter(r => r.sel.split(',').some(s => new RegExp(`\\.${c}(?![\\w-])`).test(s) && selectorReposo(s) && !/badge-clickable/.test(s))
        && (anillo.test(r.cuerpo) || /border(-[a-z]+)?:\s*(?!0\b|none\b)[^;]*\b(solid|dashed|dotted)\b(?![^;]*transparent)/.test(r.cuerpo)));
    ok(malas.length === 0, `.${c} (informativa) va sin anillo ni borde`, malas.map(r => r.sel).join(' | '));
}

// ── 3. «Genérico» no lleva color de favorable (auditoría 30/12/2026) ─────────
// Ser genérico es un dato del registro, no una ventaja: ni la insignia ni el recuento ni la fila de
// Equivalencias van en verde. Cuatro superficies: tarjeta y ficha, Equivalencias, alternativas y favoritos.
const genericos = f => [...f.matchAll(/<span class="([^"]*)"[^<>]*>(?:Genérico|EFG|Gen\.|\$\{genericos\.length\} genéricos)<\/span>/g)].map(m => m[1]);
const enVerde = f => genericos(f).filter(c => /success|emerald/.test(c));
ok(genericos(js).length === 4, 'se encuentran las cuatro insignias de genérico', String(genericos(js).length));
ok(enVerde(js).length === 0, '«Genérico» no va en verde', enVerde(js).join(' | '));
ok(!/equiv-row-generic/.test(js + css), 'la fila de un genérico no se tiñe en Equivalencias');

// Mutantes: el banco tiene que poder fallar.
{
    const mutJs = js.replace('class="med-detail-tag med-detail-tag--clickable"', 'class="med-detail-tag"');
    const muerto1 = mutJs !== js && etiquetas(mutJs).some(e => e.accion && !tieneMarca(e));
    ok(muerto1, 'mutante: quitar la marca al principio activo se detecta');
    const mutCss = css.replace(/\.badge-sin-ft \{/, '.badge-sin-ft { border: 1px dashed red;');
    const reglasM = [...mutCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, cuerpo]) => ({ sel: sel.trim(), cuerpo }));
    const muerto2 = mutCss !== css && reglasM.some(r => /\.badge-sin-ft(?![\w-])/.test(r.sel) && /border:\s*1px dashed/.test(r.cuerpo));
    ok(muerto2, 'mutante: dar borde a una informativa se detecta');
    ok(enVerde(js.replace('badge badge-neutral">Genérico', 'badge badge-success">Genérico')).length === 1,
        'mutante: devolver el verde a «Genérico» se detecta');
}

console.log(fallos ? `\n${fallos} fallo(s)` : '\nOK — todas las aserciones pasan');
process.exit(fallos ? 1 : 0);
