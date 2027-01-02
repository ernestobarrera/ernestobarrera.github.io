/**
 * Reconoce si lo escrito en la caja de buscar-pubmed.html parece español.
 *
 * PubMed indexa en inglés: «dolor lumbar tratamiento» recupera 73 registros y «low back pain treatment»,
 * 40.157 (30/12/2026). Aquí solo se detecta para avisar; no se traduce, porque un término mal traducido
 * da un recuento creíble y falso.
 *
 * Se calcula en el navegador, sin enviar nada. Medido con títulos reales de PubMed por
 * tests/buscar-pubmed/idioma.mjs; antes de añadir una regla, vuelve a pasarlo.
 */
(function (global) {
  // Campos en los que escribir en español es lo correcto: autor, centro, revista, idioma o título original.
  const CAMPOS_CON_NOMBRES =
    /("[^"]*"|[^()"[\]]+?)\s*\[\s*(?:au|auth?or[^\]]*|fau|1au|lastau|ad|affiliation|ta|jour|journal|la|lang|language|tt|transliterated title|pl|place of publication|cn|corporate author|ir|investigator|pubn|publisher|gr|grants?[^\]]*)\s*\]/gi;

  // Terminaciones y comienzos que el inglés médico no usa. Sin tildes: se quitan antes de comparar.
  const TERMINACIONES =
    /(?:cion|ciones|siones|mientos?|encias?|ancias?|idad|idades|patias?|logias?|grafias?|scopias?|ectomias?|plastias?|terapias?|tiroidismo|coagulantes?|bioticos?|statinas?|cilinas?|micinas?|ciclinas?|xacinos?|prazol|conazol|nidazol|gliptinas?|gliflozinas?|oxetina|triptilina|tidina|formina|parinas?|solona|metasona)$/;
  const COMIENZOS =
    /^(?:hiper|hipo|neumo|psico|farmaco|quimio|fisio|reuma|trombo|oftalmo|embaraz|enferm|sindrom|vacun)/;
  const ADJETIVOS =
    /^(?:diagnostic|cardiac|cronic|clinic|pediatric|geriatric|metabolic|gastric|hepatic|toracic|quirurgic|terapeutic|sistematic|tecnic|practic|fisic|endoscopic|diabetic|antibiotic|genetic|neurologic|psiquiatric|ortopedic|alergic|farmacologic|ginecologic|optic|toxic|electronic|economic|etic)[oa]s?$/;
  // Inglés, latín o nombres propios que cumplen alguna regla.
  const EXCEPCIONES = new Set(
    "valencia plasencia palencia trinidad natividad suspicion coercion hepatica optica physica genetica".split(" ")
  );

  // Palabras de consulta que no siguen ninguna regla. Fuera quedan las que se escriben igual en inglés
  // (diabetes, tumor, pulmonar) y las que también son latín o jerga inglesa (utero, auricular, grave).
  const PALABRAS = new Set((
    "dolor dolores rodilla rodillas hombro hombros cadera espalda cuello pecho cabeza mano manos pie pies tobillo codo muneca piel hueso huesos " +
    "sangre orina higado rinon rinones corazon pulmon pulmones ojo ojos oido oidos garganta nariz boca estomago cerebro vejiga ovario celulas " +
    "nino ninos ninas infantil lactante lactantes recien nacido nacidos adolescentes adulto adultos anciano ancianos mayores edad mujer mujeres hombre hombres persona personas " +
    "paciente pacientes gestante gestantes medico medicos medicas medicina familia comunitaria atencion primaria secundaria salud publica publico sanitaria sanitario sanitarios " +
    "cuidado cuidados cuidador cuidadores urgencias hospitalario hospitalaria profesionales servicio servicios sistema sociedad " +
    "asma epoc vih gripe resfriado tos fiebre obesidad ansiedad depresion insomnio migrana cefalea cefaleas mareo mareos trastorno trastornos " +
    "infarto miocardio fibrilacion presion colesterol embolia hemorragia hemorragias paralisis gota artrosis artritis osteoartritis fractura fracturas caida caidas esguince " +
    "ulcera ulceras herida heridas quemadura quemaduras verruga verrugas eccema alergia alergias faringitis neumonia neumonias bronquitis leucemia linfoma " +
    "urinaria urinarias urinario respiratoria respiratorias respiratorio renales diarrea estrenimiento vomitos reflujo gastroesofagico celiaca ferropenica ferropenia sindrome " +
    "menopausia embarazo parto lactancia materna anticoncepcion anticonceptivos tabaco tabaquismo alcoholismo ejercicio alimentos consumo sueno estres suicidio violencia genero fragilidad " +
    "polimedicado polimedicados eficacia seguridad efectividad ensayo ensayos estudio estudios encuesta cuestionario cribado riesgo riesgos factores mortalidad calidad vida muerte " +
    "caso casos reporte resultado resultados impacto respuesta desarrollo tipo nivel escala indice nuevo nueva nuevos nuevas frecuente infrecuente abordaje literatura herramienta consenso " +
    "asociado asociada asociados asociadas observacional caracteristicas estrategias avances tiempo nutricional " +
    "efecto efectos adversos guia guias manejo uso aguda agudo agudas agudos leve leves moderada temprano temprana tardio " +
    "farmaco farmacos medicamento medicamentos anticuerpos insulina aspirina ibuprofeno naproxeno diclofenaco metotrexato corticoides corticoide antiinflamatorio antiinflamatorios " +
    "opioides opiaceos hierro vitamina vitaminas suplementos cirugia dialisis cateter sonda biopsia analitica prueba pruebas analisis metaanalisis inteligencia " +
    "pandemia trasplante prostata protesis quiste isquemico isquemica cutaneo hallazgos trabajadores inhibidor inhibidores tumores espanol traumatologia mediante frente entre segun sobre desde hasta durante despues hacia"
  ).split(" "));

  // Artículos y preposiciones. Una suelta no prueba nada: «del» es una deleción y «Y», un cromosoma.
  const NEXOS = new Set("de del la las los el en con y para por sin una un al como".split(" "));

  const sinTildes = (t) => t.normalize("NFD").replace(/[̀-ͯ]/g, "");

  /**
   * @param {string} texto Lo escrito en la caja, con sus comentarios (#), operadores y etiquetas de campo.
   * @returns {string[]} Las palabras que lo delatan, tal como se escribieron; vacío si no parece español.
   */
  function palabrasEnEspanol(texto) {
    const limpio = texto
      .split("\n")
      .filter((linea) => !linea.trim().startsWith("#"))
      .join(" ")
      .replace(/\b(?:AND|OR|NOT)\b/g, "()") // Separa los términos: la etiqueta de campo solo afecta al suyo
      .replace(CAMPOS_CON_NOMBRES, " ")
      .replace(/\[[^\]]*\]/g, " ")
      .replace(/gilles de la tourette|de la tourette/gi, " ");
    const palabras = limpio.match(/[\p{L}]+/gu) || [];
    const senales = [];
    const nexos = new Set();
    for (const palabra of palabras) {
      const p = sinTildes(palabra.toLowerCase());
      if (NEXOS.has(p)) { nexos.add(p); continue; }
      if (EXCEPCIONES.has(p) || p.length < 3) continue;
      // Con mayúscula inicial puede ser un epónimo (Cajal, Castellví); «é», «ü» y «ö» los hay de otros idiomas.
      const conTilde = /^\p{Ll}.*[áíóúñ]|^[áíóúñ]/u.test(palabra.normalize("NFC"));
      if (conTilde || PALABRAS.has(p) || (p.length > 5 && [TERMINACIONES, COMIENZOS, ADJETIVOS].some((r) => r.test(p)))) senales.push(palabra);
    }
    if (senales.length) return [...new Set(senales)];
    // Sin palabra que lo delate, hacen falta dos nexos distintos que no sean «de la», que también es francés.
    const soloDeLa = nexos.size === 2 && nexos.has("de") && nexos.has("la");
    return nexos.size >= 2 && !soloDeLa ? [...nexos] : [];
  }

  /** Lo escrito sin notas, etiquetas de campo, operadores ni signos: lo que entiende un buscador de descriptores. */
  function textoSinSintaxis(texto) {
    return texto
      .split("\n")
      .filter((linea) => !linea.trim().startsWith("#"))
      .join(" ")
      .replace(/\[[^\]]*\]/g, " ")
      .replace(/\b(?:AND|OR|NOT)\b/g, ",")
      .replace(/["()*]/g, " ")
      .replace(/\s+/g, " ")
      .replace(/ ,/g, ",")
      .trim();
  }

  global.palabrasEnEspanol = palabrasEnEspanol;
  global.textoSinSintaxis = textoSinSintaxis;
})(typeof window === "undefined" ? globalThis : window);
