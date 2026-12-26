/**
 * pocus-fuentes.mjs — reglas de las fuentes del atlas POCUS, sin red y sin tocar ficheros.
 *
 * Nació el 26/12/2026 (revisión 2, tanda 7). En las tandas 1 y 3 aparecieron títulos falsos en el
 * registro y cifras que su fuente no decía, y nada lo vigilaba: el aviso de «cifras sin referencia»
 * de la página solo mira si la ficha tiene ALGUNA fuente, no si la tiene cada cifra. Al medirlo
 * había 43 cifras sin fuente en su párrafo y 31 artículos citados fuera del registro; al ponerles la
 * fuente, varias resultaron falsas (colecistitis «89 %», absceso «E 87 %»).
 *
 * Una sola vía: todo artículo citado en una ficha está en `assets/data/pocus-refs.json` y en
 * `refId`, `refIds` o `cuandoNo` de esa ficha, así que sale en «Fuentes de Evidencia».
 *
 * `LÍMITE:` comprueba que la cifra LLEVA fuente, no que la fuente la diga: eso se lee. Y las cifras
 * de `pasos` y `escalera` se cuentan pero no se exigen (`sinVigilar`).
 *
 * Lo usan scripts/pocus-audit.mjs y su banco, scripts/pocus-test-fuentes.mjs.
 */

import crypto from 'crypto';

const CAMPOS = ['technique', 'findings', 'evidence', 'pearls'];
// Lo que no es bibliografía de la ficha: iconografía, «Para saber más» y vídeos.
const AJENOS = ['media', 'enlaces', 'videos'];

export const CIFRA = /\d[\d.,–-]*\s*%|\bLR\s*[+\-−]|\b[SE]\s*\d|\bAUC\b|\bAUROC\b|κ|\bOR\s*\d|\bRR\s*\d/i;

const plano = (s) => s.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
export const normalizar = (s) => String(s || '')
  .replace(/<[^>]+>/g, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ').trim();
const normDoi = (s) => {
  const t = s.replace(/&amp;/g, '&');
  try { return decodeURIComponent(t).toLowerCase(); } catch { return t.toLowerCase(); }
};

/** Claves («doi:…», «pmid:…») de los artículos enlazados en un trozo de HTML. */
export function articulosEnlazados(html) {
  return [...html.matchAll(/https?:\/\/(?:(?:dx\.)?doi\.org\/(10\.[^"'\\\s<>]+)|pubmed\.ncbi\.nlm\.nih\.gov\/(\d+))/g)]
    .map((m) => (m[1] ? `doi:${normDoi(m[1])}` : `pmid:${m[2]}`));
}

export function clavesDeRef(ref) {
  const claves = new Set(articulosEnlazados(ref.url || ''));
  if (ref.doi) claves.add(`doi:${normDoi(ref.doi)}`);
  if (ref.pmid) claves.add(`pmid:${ref.pmid}`);
  return [...claves];
}

/** Todas las cadenas de un objeto, con las comillas tal como van en el HTML. */
function cadenas(v) {
  if (typeof v === 'string') return [v];
  if (v && typeof v === 'object') return Object.values(v).flatMap(cadenas);
  return [];
}

export function revisarFuentes(data, refs) {
  const problemas = [];
  const porClave = new Map();
  for (const [id, ref] of Object.entries(refs)) {
    for (const c of clavesDeRef(ref)) {
      if (porClave.has(c)) problemas.push(`el registro tiene el mismo artículo dos veces: ${porClave.get(c)} y ${id} (${c})`);
      else porClave.set(c, id);
    }
  }

  let cifras = 0;
  let sinVigilar = 0;
  for (const app of data) {
    const c = app.content || {};
    const propias = new Set([app.refId, ...(app.refIds || [])].filter(Boolean));
    for (const it of Array.isArray(c.cuandoNo) ? c.cuandoNo : []) for (const id of (it && it.refIds) || []) propias.add(id);
    const donde = `«${app.title}»`;
    const trozos = Object.entries(c).filter(([k]) => !AJENOS.includes(k)).flatMap(([, v]) => cadenas(v));

    for (const t of trozos) {
      for (const clave of new Set(articulosEnlazados(t))) {
        const id = porClave.get(clave);
        if (!id) problemas.push(`${donde} cita un artículo que no está en pocus-refs.json: ${clave}`);
        else if (!propias.has(id)) problemas.push(`${donde} cita ${id} y no lo lleva en \`refIds\`: no saldría en «Fuentes de Evidencia»`);
      }
      for (const [, id] of t.matchAll(/href=["']#ref-([^"']+)["']/g)) {
        if (!refs[id]) problemas.push(`${donde} enlaza a una fuente que no existe: ${id}`);
        else if (!propias.has(id)) problemas.push(`${donde} enlaza a ${id} y no lo lleva en \`refIds\`: el enlace no iría a ningún sitio`);
        else if (!refs[id].verified) problemas.push(`${donde} apoya una cifra en ${id}, que no está verificada`);
      }
      // «Autor et al. (2020)» y «Autor y Autora, 2020»: el nombre y el año son de una fuente de la ficha.
      // Un año de margen: el artículo sale en línea un año y en el número el siguiente.
      for (const m of plano(t).matchAll(/(\p{Lu}[\p{L}'’-]+)(?: et al\.?| y \p{Lu}[\p{L}'’-]+(?: \p{Lu}[\p{L}'’-]+)*),? \(?((?:19|20)\d\d)/gu)) {
        const autor = normalizar(m[1]);
        const hay = [...propias].some((id) => {
          const cita = refs[id] ? normalizar(refs[id].citation) : '';
          return ` ${cita}`.includes(` ${autor} `) && [0, 1, -1].some((d) => cita.split(' ').includes(String(+m[2] + d)));
        });
        if (!hay) problemas.push(`${donde} nombra «${m[0]}» y ninguna de sus fuentes es de ese autor y año`);
      }
    }

    for (const k of CAMPOS) {
      if (typeof c[k] !== 'string') continue;
      for (const m of c[k].matchAll(/<(p|li|td)\b[^>]*>([\s\S]*?)<\/\1>/g)) {
        const texto = plano(m[2]);
        if (!CIFRA.test(texto)) continue;
        cifras++;
        if (!/href=["'](?:#ref-|https?:)/.test(m[2])) problemas.push(`${donde} › ${k}: cifra sin fuente enlazada en su párrafo: «${texto.slice(0, 90)}…»`);
      }
    }
    for (const k of ['pasos', 'escalera']) sinVigilar += cadenas(c[k]).filter((t) => CIFRA.test(plano(t))).length;
  }
  return { problemas: [...new Set(problemas)], cifras, sinVigilar };
}

/* ── Sello de títulos ──────────────────────────────────────────────────────────────────────
   scripts/pocus-titulos.mjs coteja cada cita con PubMed o CrossRef y guarda la huella de lo que
   cotejó. Aquí, sin red, se exige que la huella siga valiendo: una entrada nueva o retocada sin
   volver a cotejar bloquea. */
export const huellaRef = (ref) =>
  crypto.createHash('sha256').update([ref.citation, ref.url, ref.doi, ref.pmid].map((x) => x || '').join('\n')).digest('hex').slice(0, 16);

export function revisarSello(refs, sello) {
  const problemas = [];
  for (const [id, ref] of Object.entries(refs)) {
    if (!sello[id]) problemas.push(`${id}: título sin cotejar con PubMed: node scripts/pocus-titulos.mjs --escribir`);
    else if (sello[id] !== huellaRef(ref)) problemas.push(`${id}: la cita ha cambiado desde que se cotejó: node scripts/pocus-titulos.mjs --escribir`);
  }
  for (const id of Object.keys(sello)) if (!refs[id]) problemas.push(`${id}: está en el sello de títulos y ya no en el registro: node scripts/pocus-titulos.mjs --escribir`);
  return problemas;
}
