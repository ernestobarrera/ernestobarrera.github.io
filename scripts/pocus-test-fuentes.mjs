#!/usr/bin/env node
/**
 * Banco de las reglas de fuentes del atlas (scripts/pocus-fuentes.mjs y pocus-titulos.mjs).
 * Sin red. Cada regla se prueba con un caso que cumple y otro roto a propósito: un guardián que no
 * salta cuando debe es peor que no tenerlo.
 *
 *   node scripts/pocus-test-fuentes.mjs      0 todo bien · 1 algún fallo
 */
import { articulosEnlazados, huellaRef, revisarFuentes, revisarSello } from './pocus-fuentes.mjs';
import { comparar, esManual } from './pocus-titulos.mjs';

let fallos = 0;
let n = 0;
const comprobar = (nombre, ok, detalle = '') => {
  n++;
  if (!ok) { fallos++; console.log(`  FALLO  ${nombre}${detalle ? ` — ${detalle}` : ''}`); }
};

const refs = () => ({
  becker_2022: { citation: 'Becker BA, Kaminstein D. A prospective evaluation of appendicitis. Acad Emerg Med. 2022;29(2):164-173.', url: 'https://doi.org/10.1111/acem.1', doi: '10.1111/acem.1', pmid: '111', verified: '2026-12-26' },
  lee_2005: { citation: 'Lee JH, Jeong YK. Graded compression sonography. AJR. 2005;184(1):91-97.', url: 'https://pubmed.ncbi.nlm.nih.gov/222/', pmid: '222', verified: '2026-12-26' },
});
const ficha = (content, extra = {}) => [{ title: 'Prueba', refId: 'becker_2022', content: { technique: '', findings: '', evidence: '', pearls: '', ...content }, ...extra }];
const mira = (content, extra, r = refs()) => revisarFuentes(ficha(content, extra), r);
const da = (nombre, res, trozo) => comprobar(nombre, res.problemas.length === 1 && res.problemas[0].includes(trozo), JSON.stringify(res.problemas));
const limpia = (nombre, res) => comprobar(nombre, res.problemas.length === 0, JSON.stringify(res.problemas));
const REF = '<a href="#ref-becker_2022" class="reference-link">Becker 2022</a>';

// Cifras
limpia('cifra con enlace a su fuente', mira({ evidence: `<p>S 85 %, E 63 %. ${REF}</p>` }));
limpia('cifra con el DOI de una fuente de la ficha', mira({ evidence: '<p>S 85 %. <a href="https://doi.org/10.1111/acem.1">DOI</a></p>' }));
limpia('párrafo sin cifra de rendimiento, sin fuente', mira({ findings: '<ul><li>Diámetro mayor de 6 mm.</li></ul>' }));
for (const [campo, html] of [['evidence', '<p>Precisión global del ~89%.</p>'], ['findings', '<ul><li>Presente en >80% de los casos</li></ul>'], ['findings', '<table><tr><td>Presente (>80%)</td></tr></table>'], ['pearls', '<p>LR+ 6,33</p>'], ['technique', '<ul><li>OR 7,89</li></ul>']])
  da(`cifra sin fuente en ${campo}: ${html}`, mira({ [campo]: html }), 'cifra sin fuente');
da('la fuente de otro párrafo no vale', mira({ evidence: `<p>S 85 %. ${REF}</p><p>E 63 %.</p>` }), 'cifra sin fuente');
comprobar('las cifras de pasos y escalera se cuentan sin exigirse', (() => {
  const r = mira({ pasos: [{ normal: 'El 90 % lo tiene' }], escalera: { peldanos: [{ ve: 'S 61 %' }] } });
  return r.problemas.length === 0 && r.sinVigilar === 2;
})());

// Artículos y registro
da('DOI fuera del registro', mira({ evidence: '<p><a href="https://doi.org/10.9/no-esta">DOI</a></p>' }), 'no está en pocus-refs.json');
da('PMID fuera del registro', mira({ evidence: '<p><a href="https://pubmed.ncbi.nlm.nih.gov/999/">PubMed</a></p>' }), 'no está en pocus-refs.json');
da('artículo del registro que la ficha no lista', mira({ evidence: '<p><a href="https://pubmed.ncbi.nlm.nih.gov/222/">PubMed</a></p>' }), 'no lo lleva en `refIds`');
da('lo mismo dentro de un paso', mira({ pasos: [{ error: '<a href="https://pubmed.ncbi.nlm.nih.gov/222/">PubMed</a>' }] }), 'no lo lleva en `refIds`');
limpia('con refIds, sí', mira({ evidence: '<p><a href="https://pubmed.ncbi.nlm.nih.gov/222/">PubMed</a></p>' }, { refIds: ['lee_2005'] }));
limpia('las fuentes de «cuándo no aporta» cuentan', mira({ evidence: '<p><a href="https://pubmed.ncbi.nlm.nih.gov/222/">PubMed</a></p>', cuandoNo: [{ texto: 'x', refIds: ['lee_2005'] }] }));
limpia('iconografía, enlaces y vídeos no son bibliografía', mira({ media: [{ fuente: 'https://doi.org/10.9/imagen' }], enlaces: [{ url: 'https://doi.org/10.9/manual' }], videos: [{ desc: 'https://doi.org/10.9/video' }] }));
da('enlace a una fuente inexistente', mira({ evidence: '<p>S 85 % <a href="#ref-nadie_2020">x</a></p>' }), 'no existe');
da('enlace a una fuente que la ficha no lista', mira({ evidence: '<p>S 85 % <a href="#ref-lee_2005">x</a></p>' }), 'no iría a ningún sitio');
da('cifra apoyada en una fuente sin verificar', mira({ evidence: `<p>S 85 % ${REF}</p>` }, {}, { becker_2022: { ...refs().becker_2022, verified: false } }), 'no está verificada');
comprobar('mismo artículo dos veces en el registro', mira({}, {}, { ...refs(), repe: { citation: 'x', url: 'https://doi.org/10.1111/ACEM.1' } }).problemas.some((p) => p.includes('dos veces')));

// Autores nombrados
limpia('autor nombrado que es fuente de la ficha', mira({ evidence: '<p>Becker et al. (2022) lo describen.</p>' }));
limpia('un año de margen entre en línea y número', mira({ evidence: '<p>Becker et al., 2021</p>' }));
da('autor nombrado sin fuente en la ficha', mira({ evidence: '<p>Ahn et al. (2022) lo describen.</p>' }), 'nombra «Ahn et al. (2022');
da('autor bueno y año malo', mira({ evidence: '<p>Becker et al. (2015)</p>' }), 'nombra «Becker');
da('pareja de autores sin fuente', mira({ evidence: '<p>Trojian y Chu (2007)</p>' }), 'nombra «Trojian y Chu');
comprobar('el DOI con paréntesis o codificado se reconoce igual', articulosEnlazados('href="https://doi.org/10.1016/s0022-5347(05)65373-6"')[0] === articulosEnlazados('href="https://doi.org/10.1016/S0022-5347%2805%2965373-6"')[0]);

// Sello
{
  const r = refs();
  const sello = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, huellaRef(v)]));
  comprobar('sello al día', revisarSello(r, sello).length === 0);
  comprobar('entrada nueva sin cotejar', revisarSello({ ...r, nueva: r.lee_2005 }, sello).length === 1);
  for (const campo of ['citation', 'url', 'doi', 'pmid'])
    comprobar(`cambiar ${campo} rompe el sello`, revisarSello({ ...r, becker_2022: { ...r.becker_2022, [campo]: 'otro' } }, sello).length === 1);
  comprobar('entrada retirada que sigue en el sello', revisarSello({ lee_2005: r.lee_2005 }, sello).length === 1);
}

// Cotejo de títulos: los dos primeros son errores reales que tuvo el registro.
{
  const cita = 'Roomizadeh P, et al. Ultrasonographic assessment for carpal tunnel syndrome severity: a systematic review. Am J Phys Med Rehabil. 2019;98(5):373-381.';
  const f = { titulo: 'Ultrasonographic Assessment of Carpal Tunnel Syndrome Severity: A Systematic Review.', autor: 'Roomizadeh', anios: [2019] };
  comprobar('una palabra cambiada en el título', comparar(cita, f).length === 1);
  comprobar('un título cortado', comparar('Gentilotti E. Accuracy of tests. CMI. 2022;28:13.', { titulo: 'Accuracy of tests. A systematic review.', autor: 'Gentilotti', anios: [2022] }).length === 1);
  comprobar('título, autor y año buenos', comparar(cita.replace('assessment for', 'assessment of'), f).length === 0);
  comprobar('otro primer autor', comparar(cita.replace('assessment for', 'assessment of'), { ...f, autor: 'Tai' }).length === 1);
  comprobar('otro año', comparar(cita.replace('assessment for', 'assessment of'), { ...f, anios: [2012] }).length === 1);
  comprobar('fuente sin título no aprueba', comparar(cita, { ...f, titulo: '' }).length === 1);
  comprobar('a mano: solo sin PMID y sin DOI, o de Zenodo', esManual({}) && esManual({ doi: '10.5281/zenodo.1' }) && !esManual({ doi: '10.1/x' }) && !esManual({ pmid: '1' }));
}

console.log(`${n - fallos} de ${n} comprobaciones de fuentes.`);
process.exitCode = fallos ? 1 : 0;
