#!/usr/bin/env node
/**
 * MedCheck — a dónde se manda al clínico cuando pulsa un documento de CIMA
 *
 * Origen (19/09/2026, contraste con Codex): CIMA publica cada documento en DOS superficies,
 * `url` (PDF) y `urlHtml`, y el cliente usaba siempre el PDF — `grep urlHtml assets/js/cima-app.js`
 * devolvía cero. Medido sobre 120 registros del censo de excipientes: 118 traen HTML, 1 solo PDF
 * y 1 sin ficha. MedCheck remite continuamente a la sección 6.1, y la 6.1 se lee, se busca y se
 * enlaza en el HTML; en el PDF, en un móvil, no.
 *
 * LO QUE ESTE BANCO PROTEGE DE VERDAD no es el formato: es que la URL SALGA DE LA FUENTE. El repo
 * ya tiene su escarmiento —los enlaces a REec construidos a mano dieron 404 cuando AEMPS cambió la
 * ruta—, así que `dochtml/ft/<nr>/FT_<nr>.html` no se escribe aunque hoy se cumpla. Si `urlHtml`
 * no viene, se cae al PDF y ya está.
 *
 * Uso: node scripts/medcheck-test-enlaces-docs.mjs
 */
import { fuenteApp } from './lib/cargar-app.mjs';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const APP = fuenteApp(RAIZ);

// Para poder EJECUTAR la agrupación, no solo leerla. Mismo sandbox que medcheck-test-excipientes.
const sandbox = {
    window: {},
    document: { addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] },
    console: { log() {}, warn() {}, error() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: () => Promise.reject(new Error('sin red en tests')),
    setTimeout, clearTimeout, setInterval, clearInterval,
    Date, Math, JSON, Promise, Map, Set, RegExp, URL, URLSearchParams,
    navigator: { onLine: true }, location: { search: '', href: '' },
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(`${APP}
;window.__MedCheckAppClass = MedCheckApp;`, sandbox);
const Clase = sandbox.window.__MedCheckAppClass;

let fallos = 0;
const ok = (nombre, cond, detalle = '') => {
    if (cond) { console.log(`  ok    ${nombre}`); return; }
    fallos += 1;
    console.log(`  FALLO ${nombre}${detalle ? ` — ${detalle}` : ''}`);
};

// El bloque que pinta un documento de CIMA. Desde el 30/09/2026 es un método propio,
// `_renderDocLink`, porque lo comparten «Ficha y prospecto» y «Documentación»: las reglas de
// abajo tienen que valer en las dos pestañas, y por eso se vigila el método y no un map concreto.
const iIni = APP.indexOf('    _renderDocLink(med, doc) {');
const bloque = iIni === -1 ? '' : APP.slice(iIni, APP.indexOf('\n    }\n', iIni));

console.log('\n1) el destino preferido sale de la fuente, no de una plantilla');
{
    ok('el bloque de documentos existe', bloque.length > 200, `${bloque.length} caracteres`);
    ok('se prefiere `urlHtml` y se cae a `url`', /const href = doc\.urlHtml \|\| doc\.url;/.test(bloque));

    // MUTANTE: si alguien vuelve a enlazar el PDF directamente, esto se pone rojo.
    const crudos = (bloque.match(/href="\$\{doc\.url\}"/g) || []).length;
    ok('ningún enlace del bloque va ya a `doc.url` a pelo', crudos === 0, `${crudos} enlace(s)`);
    ok('y todos los que hay usan el destino preferido', /href="\$\{href\}"/.test(bloque));
}

console.log('\n2) la URL NUNCA se construye a mano (escarmiento de REec)');
{
    // No se busca dentro del bloque sino en TODO el cliente: el fallo que esto previene es que
    // alguien la arme en otro sitio y la traiga ya hecha.
    const emitido = APP.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, ' ');
    ok('no se compone ninguna ruta `dochtml/...` de CIMA', !/dochtml/.test(emitido));
    ok('ni ninguna ruta `cima/pdfs/...`', !/cima\/pdfs/.test(emitido));
}

console.log('\n3) el aviso de EMA mira el destino efectivo');
{
    ok('la detección de IPE externo va sobre `href`',
        /const isExternalIPE = doc\.tipo === 3 && href && href\.includes\('ema\.europa\.eu'\)/.test(bloque));
    // El texto del IPE externo se conserva: ahí lo que importa es que sale de CIMA hacia EMA,
    // no en qué formato llega.
    ok('el IPE externo sigue diciendo «Enlace directo»', /Enlace directo/.test(bloque));
}

console.log('\n4) el enlace no anuncia el formato');
{
    // Se probó el 19/09/2026 con «Abrir versión web» / «Abrir PDF» y se retiró el mismo día, a la
    // vista en producción. Tres razones, y la primera es de Ernesto: rompe la estética minimalista
    // de la lista de documentos. La segunda es de la fuente: CIMA no rotula esas dos URL como
    // «web» y «PDF», así que el texto era vocabulario nuestro con aspecto de dato. Y la tercera lo
    // remata: la versión web enlaza ella misma su PDF, de modo que anunciarlo tampoco ahorraba
    // nada — el destino ya es siempre el mejor de los dos, y cuando no hay elección no hay nada
    // que avisar.
    ok('el enlace dice «Abrir», sin anunciar formato', />\s*Abrir <i class="fas fa-external-link-alt">/.test(bloque));
    ok('MUTANTE: no ha vuelto el rótulo por formato', !/Abrir versión web|Abrir PDF/.test(bloque));
}

console.log('\n5) los materiales informativos NO entran en esta regla');
{
    // Son otro endpoint y otro tipo: el oficial declara `nombre`, `url` y `fecha`, sin `urlHtml`.
    // Si alguien «arregla» esto por simetría, estará inventando un campo que la fuente no da.
    const iMat = APP.indexOf('_renderMatCard(item) {');
    const mat = iMat === -1 ? '' : APP.slice(iMat, iMat + 1200);
    ok('la tarjeta de materiales existe', mat.length > 200);
    ok('y sigue enlazando `d.url`', /href="\$\{d\.url\}"/.test(mat));
    ok('MUTANTE: no se ha inventado `d.urlHtml`', !/d\.urlHtml/.test(mat));
}

console.log('\n6) el índice de secciones sale de CIMA, no de una lista nuestra');
{
    const iIdx = APP.indexOf('async loadIndiceFT(med)');
    const idx = iIdx === -1 ? '' : APP.slice(iIdx, APP.indexOf('\n    }', APP.indexOf('cont.innerHTML', iIdx)));
    ok('existe el cargador del índice', idx.length > 400, `${idx.length} caracteres`);

    ok('la lista de secciones se pide a la API', /this\.api\.getDocSecciones\(med\.nregistro, doc\.tipo/.test(idx));
    // Desde el 02/10/2026 la URL la compone `_urlEpigrafe` (añade la frase que señala el
    // epígrafe), pero la base y el ancla siguen siendo las de la fuente.
    const iUrl = APP.indexOf('_urlEpigrafe(urlHtml, seccion, ancla) {');
    const urlEp = iUrl === -1 ? '' : APP.slice(iUrl, APP.indexOf('\n    }', iUrl));
    ok('el ancla es el identificador que devuelve CIMA',
        /this\._urlEpigrafe\(doc\.urlHtml, s\.seccion,/.test(idx) && /`\$\{urlHtml\}#\$\{encodeURIComponent\(seccion\)\}`/.test(urlEp));
    ok('y el destino es el `urlHtml` de la fuente', /href="\$\{this\._escapeHtml\(url\)\}"/.test(idx) && /this\._urlEpigrafe\(doc\.urlHtml/.test(idx));
    ok('el título es el de CIMA, no uno nuestro', /docs-idx-tit">\$\{this\._escapeHtml\(s\.titulo\)\}/.test(idx));

    // AGRUPADO POR PADRE. La primera versión pintaba una retícula plana y 4.1 y 4.2 caían en
    // columnas distintas: hermanas consecutivas que parecían ramas distintas.
    ok('las secciones se agrupan por su sección padre', idx.includes('this._agruparSecciones(secciones)'));
    ok('y el tercer nivel se distingue del segundo', /docs-idx-link--nieta/.test(idx));

    // El enlace al documento entero vive en la cabecera del índice, no en un botón aparte.
    ok('la cabecera del índice lleva el enlace al documento entero', /docs-idx-abrir[\s\S]{0,200}Abrir entera/.test(idx));
    ok('y el botón duplicado de arriba se retira solo si el índice llegó',
        /hechos\.push\(doc\.tipo\)/.test(idx) && /data-doc-tipo="\$\{tipo\}"[\s\S]{0,20}\)\?\.remove\(\)/.test(APP));

    // MUTANTE: el día que alguien escriba aquí un catálogo propio de secciones —«4.8 Reacciones
    // adversas»— habrá dejado de ser espejo y empezará a envejecer por su cuenta.
    ok('MUTANTE: no hay un catálogo de secciones escrito en el cliente',
        !/'4\.8'\s*:\s*'/.test(idx) && !/Reacciones adversas/.test(idx));

    // La petición es apoyo de navegación: sin la marca contaría como búsqueda en la analítica.
    ok('la petición va marcada como secundaria', /X-MC-Autocomplete/.test(idx));

    // Solo se piden los documentos que CIMA publica seccionados y con versión web.
    ok('solo se piden documentos con `secc` y `urlHtml`',
        /d\.secc === true && d\.urlHtml/.test(idx));

    // Un índice es una comodidad: si falla, quedan los enlaces al documento entero.
    ok('un fallo no rompe la pestaña: se calla', /catch \{[\s\S]{0,40}continue;/.test(idx));
}

console.log('\n7) la pestaña se llama como lo que hay dentro');
{
    // «Documentos» describía el continente. En consulta lo que se busca es la ficha.
    ok('la pestaña ya no se llama «Documentos»', !/>Documentos\$\{hasMateriales/.test(APP));
    // 19/11/2026 (mejora 8): «Ficha y prospecto» → «Índice de la ficha», que es lo que hay dentro.
    // 05/12/2026 (mejora 9): lleva `title` (ahora también contiene la 5.1); el rótulo no cambia.
    ok('se llama «Índice de la ficha»', /data-tab="docs"[^>]*>Índice de la ficha\$\{ftRecentDot\}/.test(APP));
    // El `data-tab` NO cambia: lo usan la URL del modal, la analítica y la guía.
    ok('el identificador interno sigue siendo `docs`', /data-tab="docs"/.test(APP));
}

console.log('\n7e) orden estable de las pestañas (mejora 9, 05/12/2026)');
{
    // Las que tiene toda ficha van primero; las que dependen del medicamento, detrás. Antes Alertas y
    // Farmacogenómica salían entre «Otros documentos» y «Evidencia» y movían Evidencia y Consultar IA
    // hasta 373 y 456 px de una ficha a otra (medido el 05/12 a 1280 px).
    const barra = APP.slice(APP.indexOf('<div class="modal-tabs">'), APP.indexOf('${this._bfBotonHtml()}', APP.indexOf('<div class="modal-tabs">')));
    const orden = [...barra.matchAll(/data-tab="([a-z]+)"/g)].map(m => m[1]);
    const esperado = ['info', 'indications', 'posology', 'interactions', 'adverse', 'safety', 'docs', 'documentacion',
        'evidence', 'consult', 'financing', 'utilizacion', 'alerts', 'pgx'];
    ok('fijas primero y condicionales detrás, en este orden', JSON.stringify(orden) === JSON.stringify(esperado), orden.join(' '));
    ok('QT, que llega después, se inserta al final (antes de «Buscar»)',
        /tabsBar\.insertBefore\(qtBtn, tabsBar\.querySelector\('\.modal-tab-buscar'\)\)/.test(APP));
    ok('sin el parpadeo de Alertas', !/alert-pulse/.test(APP));
}

console.log('\n7b) ficha y prospecto por un lado, documentación complementaria por otro');
{
    // Petición suya del 30/09/2026: en una ventana estrecha, el IPE suelto encima del índice y los
    // materiales al fondo no se veían. La ficha y el prospecto se quedan solos en su pestaña; el
    // resto —IPT, materiales, IPE, plan de riesgos— pasa a «Documentación».
    // 19/11/2026 (mejora 8): «Documentación» → «Otros documentos».
    ok('existe la pestaña «Otros documentos»', /data-tab="documentacion"[^>]*>Otros documentos/.test(APP));
    ok('los materiales se anuncian en Otros documentos, no en el índice de la ficha',
        /data-tab="documentacion"[^>]*>Otros documentos\$\{hasMateriales/.test(APP) && !/data-tab="docs"[^\n]*hasMateriales/.test(APP));

    const app = Object.create(Clase.prototype);
    app._escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const med = {
        nregistro: '114930014', nombre: 'JARDIANCE 10 MG', vtm: { id: 1 },
        docs: [
            { tipo: 1, url: 'https://x/ft.pdf', urlHtml: 'https://x/ft.html', secc: true },
            { tipo: 2, url: 'https://x/p.pdf', urlHtml: 'https://x/p.html', secc: true },
            { tipo: 3, url: 'https://x/ipe.pdf', secc: false },
            { tipo: 4, url: 'https://x/pgr.pdf', secc: false },
        ],
    };
    const ficha = app.renderDocsTab(med);
    ok('Ficha y prospecto pinta la ficha y el prospecto', /data-doc-tipo="1"/.test(ficha) && /data-doc-tipo="2"/.test(ficha));
    ok('y ya NO el IPE ni el plan de riesgos', !/data-doc-tipo="3"/.test(ficha) && !/data-doc-tipo="4"/.test(ficha));
    ok('ni el hueco de materiales', !/docs-materiales/.test(ficha));

    const docu = app.renderDocumentacionTab(med);
    ok('Documentación pinta el IPE y el plan de riesgos', /data-doc-tipo="3"/.test(docu) && /data-doc-tipo="4"/.test(docu));
    ok('y no duplica la ficha ni el prospecto', !/data-doc-tipo="1"/.test(docu) && !/data-doc-tipo="2"/.test(docu));
    ok('el IPE lleva su nombre completo, no «Informe IPE»', /Informe público de evaluación \(IPE\)/.test(docu) && !/Informe IPE</.test(docu));
    ok('y se aclara que no es el IPT', /No es el informe de posicionamiento terapéutico/.test(docu));
    ok('los IPT van primero y los materiales tienen su hueco',
        docu.indexOf('doccomp-ipt') > -1 && docu.indexOf('doccomp-ipt') < docu.indexOf('docs-materiales'));

    // El badge «Mat. Inf.» de la tarjeta lleva a donde están los materiales.
    ok('el badge «Mat. Inf.» abre Documentación',
        /openMedDetails\('\$\{med\.nregistro\}', 'documentacion'\)"><i class="fas fa-file-medical-alt"><\/i> Mat\. Inf\./.test(APP));
    ok('y la pestaña es válida en la URL', /validModalTabs = \[[^\]]*'documentacion'/.test(APP));
    // Y la misma insignia DENTRO de la ficha. Hasta el 19/11/2026 decía «ver pestaña Ficha y
    // prospecto», apuntaba a esa pestaña (los materiales no están ahí desde el 30/09) y además no
    // funcionaba: las comillas `\"` del selector cerraban el atributo `onclick` y pulsarla daba
    // un error de sintaxis. Se ejecuta el manejador de verdad, no solo se lee.
    const linea = APP.split('\n').find(l => l.includes('badge-material badge-clickable" title="Hay materiales informativos de seguridad')) || '';
    let html = '';
    try { html = vm.runInNewContext(linea.slice(linea.indexOf("'"), linea.lastIndexOf("'") + 1)); } catch { html = ''; }
    const onclick = (html.match(/onclick="([^"]*)"/) || [])[1] || '';
    let pedida = null;
    try {
        new Function('document', onclick)({ querySelector: sel => { pedida = sel; return { click() {} }; } });
    } catch (e) { pedida = `error: ${e.message}`; }
    ok('la insignia «Mat. Inf.» de la ficha abre Otros documentos', pedida === '.modal-tab[data-tab=documentacion]', String(pedida));
    ok('y lo dice', /ver pestaña Otros documentos"/.test(html), html.slice(0, 160));
}

console.log('\n7d) una palabra, un significado (mejora 8 de la revisión de claridad, 19/11/2026)');
{
    // La misma palabra nombraba cosas distintas («Alertas»: cambios de registro en el menú, notas
    // de seguridad en la ficha) y la misma cosa tenía varios nombres («PGx»/«Farmacogenómica»,
    // «Mi Perfil»/«Mi vademécum»). Solo cambian rótulos: los identificadores no se tocan.
    const HTML = readFileSync(join(RAIZ, 'medcheck.html'), 'utf8');
    // El rótulo como se lee en pantalla ancha: los saltos `.nav-br` y el guion `.nav-guion` solo
    // actúan por debajo de 1500 px (CSS de la mejora 8), así que se quitan para comparar.
    // Desde la mejora 11 (05/12/2026) siete vistas viven en el desplegable «Más»: su rótulo es
    // `.nav-mas-n`, seguido de una línea que dice qué hace la vista.
    const rotulo = (vista) => {
        const m = HTML.match(new RegExp(`data-view="${vista}"[^>]*>\\s*<i [^>]*></i>\\s*<span>([\\s\\S]*?)</span>\\s*(?:<span class="nav-tab-badge|</button>)`))
            || HTML.match(new RegExp(`class="nav-mas-item" data-view="${vista}"[^>]*>\\s*<i [^>]*></i>\\s*<span class="nav-mas-n">([^<]*)</span>`));
        return m && m[1].replace(/<span class="nav-guion">-<\/span>/g, '').replace(/<br[^>]*>/g, '').replace(/<[^>]+>/g, '').trim();
    };
    ok('menú: «Cambios en CIMA», no «Alertas»', rotulo('alerts') === 'Cambios en CIMA', rotulo('alerts'));
    ok('menú: «Farmacogenómica», no «PGx»', rotulo('pharmacogenomics') === 'Farmacogenómica', rotulo('pharmacogenomics'));
    ok('menú: «Varias fichas», no «Fármacos»', rotulo('combo') === 'Varias fichas', rotulo('combo'));
    ok('menú: «Materiales de seguridad»', rotulo('materials') === 'Materiales de seguridad', rotulo('materials'));
    ok('menú: «Mi vademécum», no «Mi Perfil»', rotulo('profile') === 'Mi vademécum', rotulo('profile'));
    ok('ningún «Mi Perfil» visible queda en la página ni en la app', !/Mi Perfil/.test(HTML) && !/^(?!\s*(\/\/|\*|\/\*)).*Mi Perfil/m.test(APP));

    const pestana = (id) => (APP.match(new RegExp(`data-tab="${id}"[^>]*>(?:<i [^>]*></i> )?([^<$]+)`)) || [])[1]?.trim();
    ok('ficha: «Datos del medicamento»', pestana('info') === 'Datos del medicamento', pestana('info'));
    // 21/11: el número de sección pasó al título, como en Posología, Interacciones y Reacciones.
    ok('ficha: «Indicaciones», sin número en el rótulo', pestana('indications') === 'Indicaciones', pestana('indications'));
    ok('ficha: las cuatro pestañas de apartado entero dicen su sección en el título',
        [['indications', '4.1'], ['posology', '4.2'], ['interactions', '4.5'], ['adverse', '4.8']]
            .every(([id, s]) => new RegExp(`data-tab="${id}" title="Ficha técnica, sección ${s.replace('.', '\\.')}:`).test(APP)));
    ok('ficha: «Farmacogenómica»', pestana('pgx') === 'Farmacogenómica', pestana('pgx'));
    ok('ficha: «Utilización de este fármaco»', pestana('utilizacion') === 'Utilización de este fármaco', pestana('utilizacion'));
    ok('«Alertas» queda para las notas de seguridad de la ficha', pestana('alerts') === 'Alertas AEMPS', pestana('alerts'));

    // Los enlaces `?view=` y `&tab=`, la analítica y la guía usan estos identificadores.
    ok('los identificadores de vista no cambian',
        ['alerts', 'pharmacogenomics', 'combo', 'materials', 'profile'].every(v => HTML.includes(`data-view="${v}"`)));
    ok('los identificadores de pestaña no cambian',
        ['info', 'indications', 'docs', 'documentacion', 'pgx', 'utilizacion'].every(t => APP.includes(`data-tab="${t}"`)));

    ok('el pie ya no dice «tiempo real»', !/tiempo real/.test(HTML) && /índices con su fecha/.test(HTML));
    ok('la guía no nombra rótulos que ya no existen',
        !/guide-key">(Ficha y prospecto|Documentación)</.test(APP) && !/title: '(Ficha y prospecto|Documentación|Favoritos = formulario personal)'/.test(APP)
        && !/label: '(Alertas|Materiales|Fármacos \(combinación\))'/.test(APP));
}

console.log('\n7c) compartir un segmento de la ficha, sin quitar «Copiar»');
{
    // 30/09/2026. «Compartir» va AL LADO de «Copiar»: en el escritorio de la consulta se pega en la
    // historia clínica, y el menú de compartir no sustituye al portapapeles.
    ok('4.1 y 4.2 conservan su botón de copiar',
        /copyTabContent\('indications-section-text'/.test(APP) && /copyTabContent\('posology-section-text'/.test(APP));
    ok('y ganan el de compartir', /_botonCompartir\('indications-section-text'/.test(APP) && /_botonCompartir\('posology-section-text'/.test(APP));

    const app = Object.create(Clase.prototype);
    ok('sin menú de compartir en el navegador no se pinta un botón muerto', app._botonCompartir('x', 'y', '4.2') === '');
    sandbox.navigator.share = async () => {};
    ok('con él, sí', /app\.shareTabContent\('x', 'y', '4\.2'\)/.test(app._botonCompartir('x', 'y', '4.2')));

    const cuerpo = nombre => { const i = APP.indexOf(`    ${nombre}`); return i === -1 ? '' : APP.slice(i, APP.indexOf('\n    }\n', i)); };
    // `navigator.share` exige un clic reciente: una petición entre el clic y el menú lo invalida.
    ok('compartir lee el texto de la pantalla, sin pedir nada antes', !/await/.test(cuerpo('shareTabContent(')) && /innerText/.test(cuerpo('shareTabContent(')));
    ok('el fragmento seleccionado viaja con su enlace a la frase', /_ftUrlSeccion\(med, seccion, ancla\)/.test(cuerpo('shareTabContent(')));
    ok('«Para el paciente» es el prospecto, elegido por el TÍTULO de CIMA',
        /d\.tipo === 2/.test(cuerpo('async _precargarComoTomar(')) && /c\[oó\]mo \(tomar\|usar/.test(cuerpo('async _precargarComoTomar(')));
    ok('su precarga va marcada como secundaria', /X-MC-Autocomplete/.test(cuerpo('async _precargarComoTomar(')));
    ok('y no comparte el prospecto de otro medicamento', /String\(c\.nregistro\) !== String\(this\.currentMed\?\.nregistro\)/.test(cuerpo('shareComoTomar(')));
    ok('el HTML de CIMA se pasa a texto con DOMParser, no con innerHTML',
        /DOMParser/.test(cuerpo('_htmlATexto(')) && !/innerHTML/.test(cuerpo('_htmlATexto(')));

    // Ejecutado: lo que llega al menú del sistema.
    let enviado = null;
    sandbox.navigator.share = async d => { enviado = d; };
    await app._compartir({ titulo: 'X — 4.2', texto: 'a'.repeat(5000), url: 'https://cima.aemps.es/x#4.2' });
    ok('se envía título, texto y enlace a la fuente', enviado?.title === 'X — 4.2' && enviado?.url === 'https://cima.aemps.es/x#4.2');
    ok('un texto enorme se recorta y remite al enlace', enviado?.text.length < 4200 && /texto completo en el enlace/.test(enviado?.text));
    let avisos = 0;
    app.showToast = () => { avisos += 1; };
    sandbox.navigator.share = async () => { const e = new Error('x'); e.name = 'AbortError'; throw e; };
    await app._compartir({ titulo: 't', texto: 'x', url: '' });
    ok('cancelar el menú no es un error ni copia nada', avisos === 0);
    delete sandbox.navigator.share;
}

console.log('\n8) la agrupación, ejecutada de verdad sobre la respuesta real de CIMA');
{
    // Muestra literal de `/docSegmentado/secciones/1?nregistro=83518` (PENILEVEL 500), capturada el
    // 19/09/2026. Se prueba la FUNCIÓN, no el texto del fichero: un índice mal agrupado se lee mal
    // aunque todas las expresiones regulares de arriba pasen.
    const FT = [
        { seccion: '3', titulo: 'FORMA FARMACÉUTICA', orden: 1 },
        { seccion: '4', titulo: 'DATOS CLÍNICOS', orden: 1 },
        { seccion: '4.1', titulo: 'Indicaciones terapéuticas', orden: 2 },
        { seccion: '4.2', titulo: 'Posología y forma de administración', orden: 3 },
        { seccion: '4.6', titulo: 'Fertilidad, embarazo y lactancia', orden: 11 },
        { seccion: '4.6.1', titulo: 'Embarazo', orden: 12 },
        { seccion: '4.6.2', titulo: 'Lactancia', orden: 13 },
        { seccion: '5', titulo: 'PROPIEDADES FARMACOLÓGICAS', orden: 1 },
    ];

    const app = Object.create(Clase.prototype);
    const grupos = app._agruparSecciones(FT);

    ok('un grupo por cada sección de primer nivel', grupos.length === 3,
        grupos.map(g => g.cabeza.seccion).join(', '));
    ok('«4» se lleva sus CINCO descendientes, nietas incluidas',
        grupos[1].cabeza.seccion === '4' && grupos[1].hijas.length === 5,
        `${grupos[1].hijas.length} hijas`);
    ok('«3», que no tiene hijas, no se come las del siguiente', grupos[0].hijas.length === 0);
    ok('el tercer nivel se marca como tal',
        grupos[1].hijas.filter(h => h.nivel === 3).map(h => h.seccion).join(',') === '4.6.1,4.6.2');

    // MUTANTE: el campo `orden` de CIMA trae saltos (la 4.3 de PENILEVEL viene con orden 6), así
    // que agrupar por él en vez de por el número metería secciones en el grupo equivocado.
    ok('el nivel NO sale del campo `orden`', grupos[1].hijas.every(h => h.nivel === String(h.seccion).split('.').length));

    // El prospecto empieza por la sección «0», que no tiene padre: tiene que abrir grupo igual.
    const P = [{ seccion: '0', titulo: 'Introducción' }, { seccion: '1', titulo: 'Qué es y para qué se utiliza' }];
    ok('la «0» del prospecto no se pierde', app._agruparSecciones(P).length === 2);

    // Y una lista que empieza por una hija tampoco puede tragarse la primera entrada.
    ok('una lista que empieza por hija no pierde nada',
        app._agruparSecciones([{ seccion: '4.1', titulo: 'x' }]).length === 1);
    ok('ni una lista vacía revienta', app._agruparSecciones([]).length === 0 && app._agruparSecciones(null).length === 0);
}

console.log(`\n${fallos === 0 ? 'TODO OK' : `${fallos} FALLO(S)`}`);
process.exit(fallos === 0 ? 0 : 1);
