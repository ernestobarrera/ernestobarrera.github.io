#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { pathToFileURL } from 'node:url';

const TEMAS = [':root', ':root[data-tema="oscuro"]', ':root[data-tema="claro"]'];
// No hay excepciones vigentes. Añadir selector, literal y motivo juntos si un recurso
// requiere un color invariable fuera de la paleta.
const COLORES_FIJOS_PERMITIDOS = [];
const NOMBRES_CSS = new Set(('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhippuff peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen').split(' '));

// Para texto o bordes sobre una tinta translúcida, el último token es la superficie de apoyo.
const PARES = [
    ...['bg-page', 'bg-dark', 'bg-surface', 'bg-elevated', 'bg-surface-hover'].flatMap(fondo =>
        ['text-primary', 'text-secondary', 'text-muted', 'primary'].map(texto =>
            [texto + ' sobre ' + fondo, texto, fondo, 4.5])),
    ['Acento sobre selección y BETA', 'primary', 'primary-light', 4.5, 'bg-surface'],
    ['Acento al pasar el puntero', 'primary-dark', 'bg-surface-hover', 4.5],
    ['Éxito y genérico', 'success', 'success-light', 4.5, 'bg-surface'],
    ['Aviso y estrecho margen', 'warning', 'warning-light', 4.5, 'bg-surface'],
    ['Peligro y exclusión', 'danger', 'danger-light', 4.5, 'bg-surface'],
    ['Info, revisión y chip hospitalario', 'info', 'info-light', 4.5, 'bg-surface'],
    ['Material informativo', 'material-text', 'material-light', 4.5, 'bg-surface'],
    ['Financiación confirmada', 'success', 'rgba(var(--green-tint-rgb), 0.12)', 4.5, 'bg-surface'],
    ['Financiación restringida', 'warning', 'rgba(var(--amber-tint-rgb), 0.12)', 4.5, 'bg-surface'],
    ['Financiación no', 'danger', 'rgba(var(--rose-tint-rgb), 0.10)', 4.5, 'bg-surface'],
    ['Financiación pendiente', 'info', 'rgba(var(--indigo-tint-rgb), 0.10)', 4.5, 'bg-surface'],
    ['Insignia sin ficha', 'text-secondary', 'rgba(var(--neutral-tint-rgb), 0.14)', 4.5, 'bg-surface'],
    ['Insignia ATC', 'primary', 'rgba(var(--sky-tint-rgb), 0.3)', 4.5, 'bg-surface'],
    ['Chip del principio activo en la tarjeta', 'primary', 'rgba(var(--sky-tint-rgb), 0.10)', 4.5, 'card-bg'],
    ['Insignia clínica', 'success', 'rgba(var(--emerald-tint-rgb), 0.3)', 4.5, 'bg-surface'],
    ['Insignia biosimilar', 'teal-text', 'rgba(var(--biosimilar-tint-rgb), 0.15)', 4.5, 'bg-surface'],
    ['Insignia EMA', 'blue-text', 'rgba(var(--blue-tint-rgb), 0.12)', 4.5, 'bg-surface'],
    ['Insignia de seguimiento adicional', 'followup-ink', 'followup-bg', 4.5],
    ['Insignia de imagen', 'image-ink', 'image-label-bg', 4.5, '#ffffff'],
    ['Insignia retirada', 'retired-badge-text', 'retired-badge-bg', 4.5],
    ['Insignia farmacogenómica', 'pgx-text', 'rgba(var(--pgx-tint-rgb), 0.15)', 4.5, 'bg-surface'],
    ['Insignia morada', 'violet-text', 'rgba(var(--violet-tint-rgb), 0.15)', 4.5, 'bg-surface'],
    ['Insignia dorada', 'warning', 'rgba(var(--gold-tint-rgb), 0.15)', 4.5, 'bg-surface'],
    ['Insignia EML', 'teal-text', 'rgba(var(--eml-tint-rgb), 0.14)', 4.5, 'bg-surface'],
    ['Suministro crítico', 'danger', 'rgba(var(--supply-critical-tint-rgb), 0.2)', 4.5, 'bg-surface'],
    ['Suministro aviso', 'warning', 'rgba(var(--amber-tint-rgb), 0.15)', 4.5, 'bg-surface'],
    ['Suministro en resolución', 'supply-sky-text', 'rgba(var(--supply-ending-tint-rgb), 0.12)', 4.5, 'bg-surface'],
    ['Suministro resuelto', 'success', 'rgba(var(--emerald-tint-rgb), 0.12)', 4.5, 'bg-surface'],
    ['Resaltado QT', 'qt-mark-text', 'rgba(var(--amber-mark-tint-rgb), 0.25)', 4.5, 'bg-elevated'],
    ['Resaltado ECG', 'blue-text', 'rgba(var(--ecg-tint-rgb), 0.2)', 4.5, 'bg-elevated'],
    ['Buscador de ficha · borde de coincidencia', 'bf', 'bg-elevated', 3],
    ['Buscador de ficha · borde de coincidencia actual', 'bf-fuerte', 'bg-elevated', 3],
    ['Buscador de ficha · indicador', 'bf-fuerte', 'bg-surface-hover', 4.5],
    ['Borde de control en campo', 'control-border', 'bg-surface', 3],
    ['Borde de control en selección', 'control-border', 'bg-surface-hover', 3],
    ['Foco sobre la página', 'primary', 'bg-dark', 3],
    ['Foco sobre un control', 'primary', 'bg-surface-hover', 3],
    ['Título de farmacogenómica', 'pgx-text', 'bg-surface', 3],
    ['Insignia de combinación', 'on-combo-fill', 'combo-fill', 4.5],
    ['Icono de seguridad neutro', 'on-neutral-fill', 'neutral-fill', 3],
    ...['action', 'action-hover', 'success-fill', 'warning-fill', 'warning-fill-hover',
        'danger-fill', 'danger-fill-hover', 'info-fill', 'info-fill-hover', 'material-fill',
        'material-fill-hover', 'pgx-fill'].map(fondo => ['Control relleno ' + fondo, 'on-fill', fondo, 4.5]),
    ...['ft-indica', 'ft-datos', 'ft-excip', 'ft-frec-mf', 'ft-frec-f', 'ft-frec-pf', 'ft-frec-r',
        'ft-frec-mr', 'ft-frec-nc', 'posology-food', 'posology-timing', 'posology-manip', 'posology-unit',
        'ev51-rel', 'ev51-dif', 'ev51-grupo', 'ev51-ic', 'ev51-var', 'ev51-sintipo', 'ev51-disp']
        .flatMap(marca => ['bg-surface', 'bg-elevated'].map(base =>
            [marca + ' sobre ' + base, 'mark-' + marca + '-fg', 'mark-' + marca + '-bg', 4.5, base])),
];

function recogerPaletas(fuente) {
    const reglas = [...fuente.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]+)\}/g)];
    const paletas = new Map();
    const errores = [];
    for (const [, selectorBruto, contenido] of reglas) {
        const selector = selectorBruto.trim();
        if (TEMAS.includes(selector) && (selector !== ':root' || !paletas.has(selector))) {
            if (paletas.has(selector)) errores.push('Bloque de tema duplicado: ' + selector);
            const tokens = new Map();
            for (const [, nombre, valor] of contenido.matchAll(/^\s*--([\w-]+):\s*(.+);\s*$/gm)) {
                if (tokens.has(nombre)) errores.push(selector + ' repite --' + nombre);
                tokens.set(nombre, valor.trim());
            }
            paletas.set(selector, tokens);
            continue;
        }
        // Se ignoran nombres de clase, ID y cadenas de texto. En SVG embebido se detectan las
        // formas # y %23 de un literal. rgb() con componentes de una variable está permitido.
        for (const [, valor] of contenido.matchAll(/(?:^|;)\s*[\w-]+:\s*((?:"[^"]*"|'[^']*'|[^;"'])+)/g)) {
            const literales = valor.match(/(?:#|%23)(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{4}|[\da-f]{3})(?![\w-])|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(\s*(?!var\()\S*/gi) || [];
            const palabras = valor.replace(/var\(--[\w-]+/g, '').replace(/"[^"]*"|'[^']*'/g, '')
                .toLowerCase().match(/(?<![\w-])[a-z]+(?![\w-])/g) || [];
            literales.push(...palabras.filter(palabra => NOMBRES_CSS.has(palabra)));
            for (const literal of literales) {
                if (!COLORES_FIJOS_PERMITIDOS.some(excepcion =>
                    excepcion.selector === selector && excepcion.literal === literal && excepcion.motivo)) {
                    errores.push('Color fijo fuera de la paleta: ' + literal + ' en ' + selector);
                }
            }
        }
    }
    for (const tema of TEMAS) {
        if (!paletas.has(tema)) errores.push('Falta el bloque ' + tema);
    }
    return { paletas, errores };
}

export function color(expresion, paleta) {
    function resolver(texto, visitados = []) {
        return texto.replace(/var\(--([\w-]+)\)/g, (_, nombre) => {
            if (visitados.includes(nombre)) throw new Error('referencia circular a --' + nombre);
            if (!paleta.has(nombre)) throw new Error('falta --' + nombre);
            return resolver(paleta.get(nombre), [...visitados, nombre]);
        });
    }
    const valor = resolver(/^[\w-]+$/.test(expresion) ? 'var(--' + expresion + ')' : expresion);
    if (valor === 'transparent') return [0, 0, 0, 0];
    const hex = valor.match(/^#([\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i);
    if (hex) {
        const cifras = hex[1].length <= 4 ? [...hex[1]].map(cifra => cifra.repeat(2)).join('') : hex[1];
        const componentes = cifras.match(/../g).map(cifra => Number.parseInt(cifra, 16) / 255);
        return componentes.length === 4 ? componentes : [...componentes, 1];
    }
    const rgba = valor.match(/^rgba?\(([^()]+)\)$/);
    if (rgba) {
        const componentes = rgba[1].split(',').map(pieza => pieza.trim());
        if ([3, 4].includes(componentes.length) && componentes.every(pieza => /^(\d+(?:\.\d+)?|\.\d+)$/.test(pieza))) {
            const [r, g, b, a = 1] = componentes.map(Number);
            if (Math.max(r, g, b) <= 255 && a <= 1) return [r / 255, g / 255, b / 255, a];
        }
    }
    throw new Error('color sin resolver: ' + expresion + ' → ' + valor);
}

function sobre(primerPlano, fondo) {
    if (fondo[3] !== 1) throw new Error('fondo translúcido sin una superficie opaca');
    return [...fondo.slice(0, 3).map((canal, i) => canal * (1 - primerPlano[3]) + primerPlano[i] * primerPlano[3]), 1];
}

export function luminancia([r, g, b]) {
    const lineal = c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    return 0.2126 * lineal(r) + 0.7152 * lineal(g) + 0.0722 * lineal(b);
}

function paletaEfectiva(paletas, selector) {
    return new Map([...(paletas.get(':root') || []), ...(paletas.get(selector) || [])]);
}

export function paletaTema(fuente, tema) {
    const { paletas, errores } = recogerPaletas(fuente);
    assert.deepEqual(errores, []);
    return paletaEfectiva(paletas, ':root[data-tema="' + tema + '"]');
}

export function ratioContraste(primerPlano, fondo) {
    const a = luminancia(sobre(primerPlano, fondo));
    const b = luminancia(fondo);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function contrastes(fuente) {
    const { paletas, errores } = recogerPaletas(fuente);
    for (const selector of TEMAS.slice(1)) {
        const paleta = paletaEfectiva(paletas, selector);
        for (const [nombre, texto, base, minimo, superficie] of PARES) {
            try {
                let fondo = color(base, paleta);
                if (superficie) fondo = sobre(fondo, color(superficie, paleta));
                const ratio = ratioContraste(color(texto, paleta), fondo);
                if (ratio < minimo) errores.push(selector + ' · ' + nombre + ': ' + ratio.toFixed(2) + ' < ' + minimo);
            } catch (error) {
                errores.push(selector + ' · ' + nombre + ': ' + error.message);
            }
        }
    }
    return errores;
}

function ejecutarBanco() {
    const css = readFileSync(new URL('../assets/css/cima-app.css', import.meta.url), 'utf8');
    const html = readFileSync(new URL('../medcheck.html', import.meta.url), 'utf8');
    const fallos = contrastes(css);
    assert.equal(fallos.length, 0, fallos.join('\n'));
    console.log(PARES.length * 2 + ' pares de contraste en los dos temas. CSS sin colores fijos fuera de la paleta.');

    const mutantes = [
        ['contraste', css.replace('--text-muted: #526278;', '--text-muted: #cbd5e1;'), /text-muted sobre bg-surface.*</],
        ['color fijo', css + '\n.prueba { color: #decade; }', /Color fijo fuera de la paleta/],
        ['token sin resolver', css.replace(/--mark-ev51-rel-fg: [^;]+;/g, '--mark-ev51-rel-fg: var(--ausente);'), /falta --ausente/],
        ['color CSS con nombre', css + '\n.prueba { background: rebeccapurple; }', /Color fijo fuera de la paleta/],
    ];
    for (const [nombre, mutante, esperado] of mutantes) {
        assert.notEqual(mutante, css, 'Mutante inaplicable: ' + nombre);
        assert.ok(contrastes(mutante).some(fallo => esperado.test(fallo)), 'Sobrevive el mutante: ' + nombre);
    }
    console.log(mutantes.length + '/' + mutantes.length + ' mutantes detectados.');

    const arranque = html.match(/<script>([\s\S]*?TEMA_POR_DEFECTO[\s\S]*?)<\/script>/);
    assert.ok(arranque && arranque.index < html.indexOf('href="assets/css/cima-app.css'), 'El tema se aplica antes de cargar el CSS.');

    function iniciar(valor, modoSistema, almacenamientoBloqueado = false) {
        const root = { dataset: {} };
        const meta = { content: '#1e293b' };
        const atributos = new Map();
        if (valor != null) atributos.set('medcheck:tema', valor);
        let escucha;
        const media = {
            matches: modoSistema,
            addEventListener(evento, fn) { assert.equal(evento, 'change'); escucha = fn; }
        };
        const window = {};
        runInNewContext(arranque[1], {
            window,
            document: { documentElement: root, querySelector: () => meta },
            matchMedia: consulta => { assert.equal(consulta, '(prefers-color-scheme: light)'); return media; },
            localStorage: {
                getItem(key) { if (almacenamientoBloqueado) throw new Error(); return atributos.get(key); },
                setItem(key, valor) { if (almacenamientoBloqueado) throw new Error(); atributos.set(key, valor); },
            },
        });
        return {
            elegir: modo => window.medcheckTema.elegir(modo),
            sistema: claro => { media.matches = claro; escucha(); },
            comprobar(modo, activo, guardado) {
                assert.equal(window.medcheckTema.modo, modo);
                assert.equal(root.dataset.tema, activo);
                assert.equal(meta.content, activo === 'claro' ? '#ffffff' : '#1e293b');
                assert.equal(atributos.get('medcheck:tema'), guardado);
            }
        };
    }

    const porDefecto = arranque[1].match(/const TEMA_POR_DEFECTO = '([^']+)'/)[1];
    assert.ok(['oscuro', 'automatico'].includes(porDefecto));
    const activoPorDefecto = porDefecto === 'automatico' ? 'claro' : 'oscuro';
    iniciar(null, true).comprobar(porDefecto, activoPorDefecto, undefined);
    iniciar('ilegible', true).comprobar(porDefecto, activoPorDefecto, 'ilegible');
    const auto = iniciar('automatico', false);
    auto.comprobar('automatico', 'oscuro', 'automatico');
    auto.sistema(true);
    auto.comprobar('automatico', 'claro', 'automatico');
    auto.elegir('oscuro');
    auto.sistema(false);
    auto.sistema(true);
    auto.comprobar('oscuro', 'oscuro', 'oscuro');
    auto.elegir('claro');
    auto.sistema(false);
    auto.comprobar('claro', 'claro', 'claro');
    iniciar('claro', false).comprobar('claro', 'claro', 'claro');
    iniciar('oscuro', true).comprobar('oscuro', 'oscuro', 'oscuro');
    const bloqueado = iniciar(null, false, true);
    bloqueado.elegir('claro');
    bloqueado.comprobar('claro', 'claro', undefined);
    console.log('Arranque, preferencia guardada, cambios del sistema y almacenamiento bloqueado correctos.');

}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) ejecutarBanco();
