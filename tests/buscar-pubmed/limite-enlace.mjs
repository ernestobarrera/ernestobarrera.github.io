#!/usr/bin/env node
/**
 * Mide en PubMed el límite de longitud de un enlace y si el formulario lo salva. A mano, nunca en CI:
 * consulta el servicio real (unas 7 peticiones).
 *
 *   node tests/buscar-pubmed/limite-enlace.mjs
 *
 * Sale con 0 si RUTA_MAXIMA de buscar-pubmed.html sigue siendo el límite, con 1 si ha cambiado y con 2
 * si no se pudo medir.
 *
 * MEDIDO EL 30/12/2026. Ruta y consulta de 8.192 caracteres abren y de 8.193 dan error 400 (8.223 y
 * 8.224 con el dominio), igual por HTTP/1.1 y HTTP/2, con consultas de corchetes y comillas o de
 * palabras sueltas, con y sin orden. Una cookie de 2.000 caracteres no lo cambia. El límite cuenta el
 * texto ya codificado: un espacio son tres caracteres (%20).
 * NO MEDIDO: lo que recorte antes la red de cada usuario (proxy de un hospital).
 * CUIDADO: una página de verificación («Checking your browser») responde 200 y no prueba nada. Aquí
 * solo cuenta como abierta la que trae el recuento de resultados.
 */

import http2 from 'node:http2';
import { readFileSync } from 'node:fs';

const ORIGEN = 'https://pubmed.ncbi.nlm.nih.gov';
const CABECERAS = { 'user-agent': 'Mozilla/5.0', accept: 'text/html' };
const pagina = readFileSync(new URL('../../buscar-pubmed.html', import.meta.url), 'utf8');
const LIMITE = Number(/const RUTA_MAXIMA = (\d+);/.exec(pagina)?.[1]);
const recuento = (html) => /log_resultcount" content="(\d+)/.exec(html)?.[1];
const pausa = () => new Promise((ok) => setTimeout(ok, 500));

const sesion = http2.connect(ORIGEN);
sesion.on('error', () => {});
const porHttp2 = (ruta) => new Promise((ok) => {
  const r = sesion.request({ ':path': ruta, ...CABECERAS });
  let estado, html = '';
  r.setEncoding('utf8');
  r.on('response', (h) => { estado = h[':status']; });
  r.on('data', (d) => { html += d; });
  r.on('end', () => ok({ estado, html }));
  r.on('error', (e) => ok({ estado: e.code, html: '' }));
});
const porHttp1 = async (ruta) => { const r = await fetch(ORIGEN + ruta, { headers: CABECERAS }); return { estado: r.status, html: await r.text() }; };

// Una consulta corriente alargada hasta una longitud exacta de ruta
const rutaDe = (q) => `/?term=${encodeURIComponent(q)}&sort=date&size=50`;
function consultaDe(largo) {
  let q = 'gout';
  while (rutaDe(`${q} OR "blood pressure"[tiab]`).length <= largo - 14) q += ' OR "blood pressure"[tiab]';
  q += ' OR ';
  return q + 'a'.repeat(largo - rutaDe(q).length);
}

const vistos = {};
try {
  for (const [via, pedir] of [['HTTP/2', porHttp2], ['HTTP/1.1', porHttp1]]) {
    for (const largo of [LIMITE, LIMITE + 1]) {
      const { estado, html } = await pedir(rutaDe(consultaDe(largo)));
      vistos[`${via} ${largo}`] = estado === 200 ? (recuento(html) ? 'abre' : 'sin recuento') : String(estado);
      await pausa();
    }
  }
  const inicio = await fetch(`${ORIGEN}/`, { headers: CABECERAS });
  const cookie = inicio.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const token = /csrfmiddlewaretoken" value="([^"]+)/.exec(await inicio.text())?.[1] ?? '';
  const envio = await fetch(`${ORIGEN}/`, { method: 'POST',
    headers: { ...CABECERAS, cookie, referer: `${ORIGEN}/`, origin: ORIGEN },
    body: new URLSearchParams({ term: consultaDe(LIMITE * 2), csrfmiddlewaretoken: token }) });
  vistos.formulario = envio.status === 200 && recuento(await envio.text()) ? 'abre' : String(envio.status);
} catch (e) { vistos.error = e.message; }
sesion.close();

for (const [k, v] of Object.entries(vistos)) console.log(`  ${k}: ${v}`);
const v = Object.values(vistos);
if (!LIMITE || vistos.error || v.some((x) => x !== 'abre' && x !== '400')) { console.log('INCONCLUSO: no se pudo medir.'); process.exit(2); }
const igual = ['HTTP/2', 'HTTP/1.1'].every((via) => vistos[`${via} ${LIMITE}`] === 'abre' && vistos[`${via} ${LIMITE + 1}`] === '400') && vistos.formulario === 'abre';
console.log(igual ? `El límite sigue en ${LIMITE} y el formulario lo salva.` : 'HA CAMBIADO: hay que revisar RUTA_MAXIMA y el texto del aviso.');
process.exit(igual ? 0 : 1);
