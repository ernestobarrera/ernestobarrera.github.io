/**
 * Nodos de texto de un HTML de CIMA y lo que separa cada uno del anterior, sin navegador.
 * Imita el recorrido de `_resaltarSeccion` (cima-app.js) y usa su misma regla, `_unionNodos`: lo que
 * mide una auditoría tiene que ser lo que vería el médico.
 */
const entidades = t => t
    .replace(/&#x([0-9a-f]+);/gi, (_, x) => String.fromCodePoint(parseInt(x, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

export function nodosConUniones(html, app) {
    const textos = [];
    const uniones = [];
    let frontera = '';
    const sube = f => { const peso = { '': 0, espacio: 1, parrafo: 2, celda: 3 }; if (peso[f] > peso[frontera]) frontera = f; };
    for (const trozo of String(html || '').split(/(<[^>]+>)/)) {
        if (/^<\/?(?:li|td|th|h[1-6])\b/i.test(trozo)) { sube('celda'); continue; }
        if (/^<\/?(?:p|div|br|tr|table|ul|ol)\b/i.test(trozo)) { sube('parrafo'); continue; }
        if (trozo.startsWith('<')) continue;
        const t = entidades(trozo).normalize('NFC');
        if (!t.trim()) { if (t) sube('espacio'); continue; }
        uniones.push(app._unionNodos(textos.at(-1) || '', t, textos.length ? frontera : ''));
        textos.push(t);
        frontera = '';
    }
    return { textos, uniones };
}
