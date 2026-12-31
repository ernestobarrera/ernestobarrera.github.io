/**
 * Las preguntas del banco de buscar-pubmed.html. La ventana está en banco-buscar-pubmed.js.
 *
 *   momentos  preguntas genéricas: sirven para cualquier tema, que escribe el usuario. La idea viene de la
 *             taxonomía de preguntas clínicas genéricas de Ely (BMJ 2000;321:429-32, PMID 10938054)
 *   areas     preguntas concretas de consulta, con sus términos
 *   temas     [términos en inglés, nombre en español, cómo buscarlo en el título si no basta con esas palabras]
 *   ejemplos  las que se ofrecen bajo la caja cuando está vacía
 *
 * De cada pregunta: id, texto, termino (solo las concretas), filtros (identificadores de pubmed-filters),
 * fecha (días, un valor de #dateRange), exige (categorías cuyos filtros se unen con Y; las demás, con O),
 * trending y orden («best» si falta; «date» en las de novedades).
 *
 * En «termino», solo el tema. El concepto (seguridad, retirada, mortalidad, edad…) lo pone su filtro, que
 * para eso está: con «safety[ti] OR adverse[ti]» escrito, el de efectos adversos ya no quitaba ni un
 * artículo (31/12/2026). Si el filtro es demasiado amplio para ese tema, texto sin filtro, nunca los dos.
 *
 * contadores: al cargarla se encienden las cifras de cada filtro, para comparar;
 * son unas 120 consultas a PubMed, así que solo en una pregunta por área.
 *
 * Después de tocar esto: node tests/buscar-pubmed/banco-real.mjs, que cuenta cada una en PubMed.
 */
window.BancoPubMed = {
  momentos: [
    { id: "aldia", nombre: "Ponerme al día", preguntas: [
      { id: "guias", texto: "¿Qué dicen las guías?", filtros: ["gpc"], fecha: "1825" },
      { id: "revisiones", texto: "¿Qué concluyen las revisiones sistemáticas?", filtros: ["metaanalysis"], fecha: "1825" },
      { id: "revistas-ap", texto: "¿Qué han publicado las revistas de Atención Primaria?", filtros: ["jnl_primary_health_care"], fecha: "1825", orden: "date" },
      { id: "revistas-top", texto: "¿Qué han publicado las revistas más citadas?", filtros: ["jnl_top_publications"], fecha: "365", orden: "date" },
      { id: "visitas", texto: "¿Qué artículos están recibiendo más visitas ahora?", filtros: [], trending: true },
    ] },
    { id: "diagnosticar", nombre: "Diagnosticar", preguntas: [
      { id: "causas", texto: "¿Qué lo causa o aumenta el riesgo?", filtros: ["metaanalysis", "etiology_especifico"], fecha: "1825" },
      { id: "exploracion", texto: "¿Qué aportan la anamnesis y la exploración?", filtros: ["clinical_examination"] },
      { id: "pruebas", texto: "¿Qué prueba lo diagnostica mejor?", filtros: ["diagnosis_especifico"], fecha: "3650" },
      { id: "reglas", texto: "¿Hay reglas de predicción clínica para Atención Primaria?", filtros: ["clinical_rules_ap"] },
    ] },
    { id: "tratar", nombre: "Tratar", preguntas: [
      { id: "tratamiento", texto: "¿Qué tratamiento funciona, según las revisiones?", filtros: ["metaanalysis", "treatment_especifico"], fecha: "1825" },
      { id: "ensayos", texto: "¿Qué ensayos nuevos hay?", filtros: ["treatment_especifico"], fecha: "365", orden: "date" },
      { id: "comparar", texto: "¿Qué tratamiento es mejor que otro?", filtros: ["indirect_comparison"], fecha: "3650" },
      { id: "nnt", texto: "¿A cuántas personas hay que tratar para que una se beneficie?", filtros: ["NNT_NNH"] },
      { id: "adversos", texto: "¿Qué efectos adversos tienen los medicamentos?", filtros: ["metaanalysis", "drugs_ae"], fecha: "1825" },
      { id: "retirar", texto: "¿Cuándo y cómo retirar la medicación?", filtros: ["deprescription"], fecha: "3650" },
    ] },
    { id: "evolucion", nombre: "Evolución", preguntas: [
      { id: "pronostico", texto: "¿Cómo evoluciona?", filtros: ["prognosis_especifico"], fecha: "1825" },
      { id: "mortalidad", texto: "¿Cuánto influye en la mortalidad?", filtros: ["metaanalysis", "mortality"], fecha: "3650" },
      { id: "paliativos", texto: "¿Qué ofrecen los cuidados paliativos?", filtros: ["palliative_especifico"], fecha: "3650" },
    ] },
    { id: "persona", nombre: "La persona", preguntas: [
      { id: "vivencia", texto: "¿Cómo lo viven los pacientes?", filtros: ["qualitative", "perspective"], fecha: "3650" },
      { id: "mayores", texto: "¿Qué cambia en las personas mayores?", filtros: ["metaanalysis", "geriatrics_especifico"], fecha: "3650" },
      { id: "infancia", texto: "¿Qué cambia en la infancia?", filtros: ["metaanalysis", "pediatrics"], fecha: "3650" },
      { id: "coste", texto: "¿Compensa lo que cuesta?", filtros: ["economic_especifico"], fecha: "3650" },
      { id: "espana", texto: "¿Qué se ha publicado en España?", filtros: ["spanish"], fecha: "3650", orden: "date" },
    ] },
  ],

  areas: [
    { id: "cardiovascular", nombre: "Cardiovascular", preguntas: [
      { id: "ta-mayores", texto: "¿Hasta dónde bajar la presión arterial en personas mayores?", termino: "blood pressure[ti] AND (target*[ti] OR intensive[ti])", filtros: ["metaanalysis", "geriatrics_especifico"], fecha: "1825", contadores: true },
      { id: "estatinas-mayores", texto: "¿Aportan las estatinas en prevención primaria a partir de los 75 años?", termino: "statin*[ti] AND primary prevention", filtros: ["metaanalysis", "geriatrics_especifico"], fecha: "3650" },
      { id: "isglt2-icfep", texto: "¿Qué aportan los iSGLT2 en la insuficiencia cardiaca con fracción de eyección conservada?", termino: "SGLT2 inhibitors heart failure preserved ejection fraction", filtros: ["metaanalysis"], fecha: "1825" },
      { id: "fa-cardiologia", texto: "¿Qué hay nuevo sobre anticoagulación en la fibrilación auricular en las revistas de Cardiología?", termino: "atrial fibrillation anticoagulation", filtros: ["jnl_cardiology"], fecha: "365", orden: "date" },
    ] },
    { id: "respiratorio", nombre: "Respiratorio", preguntas: [
      { id: "epoc-guias", texto: "¿Qué dicen las guías sobre la EPOC?", termino: "COPD[ti] OR chronic obstructive pulmonary disease[ti]", filtros: ["gpc"], fecha: "1825" },
      { id: "asma-demanda", texto: "¿Sirve budesonida-formoterol a demanda en el asma leve?", termino: "mild asthma budesonide formoterol as needed", filtros: ["treatment_especifico"], fecha: "3650" },
      { id: "bronquitis-antibiotico", texto: "¿Aportan algo los antibióticos en la bronquitis aguda?", termino: "(bronchitis[ti] OR respiratory tract infection*[ti]) AND antibiotic*[ti] AND acute", filtros: ["metaanalysis"], fecha: "3650" },
      { id: "neumonia-exploracion", texto: "¿Se puede sospechar una neumonía solo con la clínica?", termino: "pneumonia[ti]", filtros: ["clinical_examination", "primary_especifico"], fecha: "3650", contadores: true },
    ] },
    { id: "endocrino", nombre: "Diabetes y endocrino", preguntas: [
      { id: "semaglutida-top", texto: "¿Qué han publicado las revistas más citadas sobre semaglutida y obesidad?", termino: "semaglutide obesity", filtros: ["jnl_top_publications"], fecha: "365", orden: "date" },
      { id: "diabetes-desintensificar", texto: "¿Cuándo reducir el tratamiento de la diabetes en personas mayores?", termino: "diabetes[ti] AND (deintensif*[tiab] OR de-intensif*[tiab] OR overtreatment[tiab])", filtros: ["geriatrics_especifico"], fecha: "3650" },
      { id: "isglt2-adversos", texto: "¿Qué efectos adversos tienen los iSGLT2?", termino: "SGLT2 inhibitor*[ti] OR sodium-glucose cotransporter 2 inhibitor*[ti]", filtros: ["metaanalysis", "drugs_ae"], fecha: "365", contadores: true },
      { id: "hipotiroidismo-subclinico", texto: "¿Hay que tratar el hipotiroidismo subclínico?", termino: "subclinical hypothyroidism levothyroxine", filtros: ["metaanalysis"], fecha: "3650" },
    ] },
    { id: "locomotor", nombre: "Locomotor y dolor", preguntas: [
      { id: "duloxetina-artrosis", texto: "¿Alivia la duloxetina el dolor de la artrosis?", termino: "duloxetine[ti] AND osteoarthritis", filtros: ["metaanalysis"], fecha: "3650", contadores: true },
      { id: "lumbalgia-imagen", texto: "¿Cuándo pedir una prueba de imagen en la lumbalgia?", termino: "low back pain[ti] AND (imaging[ti] OR radiograph*[ti] OR MRI[ti])", filtros: ["gpc"], fecha: "3650" },
      { id: "hombro-infiltracion", texto: "¿Alivia la infiltración con corticoide el dolor de hombro?", termino: "shoulder[ti] AND corticosteroid[ti] AND injection*[ti]", filtros: ["metaanalysis"], fecha: "1825" },
      { id: "rodilla-ejercicio", texto: "¿Qué ejercicio ayuda más en la artrosis de rodilla?", termino: "knee osteoarthritis exercise", filtros: ["indirect_comparison"], fecha: "1825" },
    ] },
    { id: "infecciosas", nombre: "Infecciosas y vacunas", preguntas: [
      { id: "otitis-guias", texto: "¿Qué dicen las guías sobre la otitis media aguda?", termino: "acute otitis media[ti]", filtros: ["gpc"], fecha: "1825" },
      { id: "cistitis-duracion", texto: "¿Cuántos días de antibiótico en la infección urinaria no complicada?", termino: "uncomplicated urinary tract infection antibiotic duration", filtros: ["metaanalysis"], fecha: "3650" },
      { id: "faringitis-reglas", texto: "¿Qué regla clínica ayuda a decidir en el dolor de garganta?", termino: "pharyngitis[ti] OR sore throat[ti]", filtros: ["clinical_rules_ap"], contadores: true },
      { id: "zoster-vacuna", texto: "¿Cuánto protege la vacuna recombinante del herpes zóster?", termino: "recombinant zoster vaccine", filtros: ["metaanalysis"], fecha: "1825" },
    ] },
    { id: "mental", nombre: "Salud mental y sueño", preguntas: [
      { id: "antidepresivo-retirar", texto: "¿Cómo retirar un antidepresivo?", termino: "antidepressant*[ti]", filtros: ["deprescription", "primary_especifico"], fecha: "3650" },
      { id: "benzodiacepinas-retirar", texto: "¿Cómo retirar las benzodiacepinas en personas mayores?", termino: "benzodiazepine*[ti]", filtros: ["deprescription", "geriatrics_especifico"], fecha: "3650", contadores: true },
      { id: "insomnio-tcc", texto: "¿Funciona la terapia cognitivo-conductual para el insomnio en Atención Primaria?", termino: "insomnia[ti] AND cognitive behavioral therapy", filtros: ["metaanalysis", "primary_especifico"], fecha: "3650" },
      { id: "depresion-vivencia", texto: "¿Qué dicen los estudios cualitativos sobre la depresión en las revistas de Atención Primaria?", termino: "depression[ti]", filtros: ["qualitative", "jnl_primary_health_care"], fecha: "3650" },
    ] },
    { id: "digestivo", nombre: "Digestivo", preguntas: [
      { id: "omeprazol-retirar", texto: "¿Cómo retirar el omeprazol en Atención Primaria?", termino: "proton pump inhibitor*[ti]", filtros: ["deprescription", "primary_especifico"], fecha: "3650", contadores: true },
      { id: "helicobacter-guias", texto: "¿Qué dicen las guías sobre Helicobacter pylori?", termino: "helicobacter pylori[ti]", filtros: ["gpc"], fecha: "1825" },
      { id: "sangre-heces", texto: "¿Sirve el test de sangre oculta en heces en pacientes con síntomas?", termino: "faecal immunochemical[ti] AND symptom*[tiab]", filtros: ["primary_especifico"], fecha: "1825" },
      { id: "colon-irritable-dieta", texto: "¿Ayuda la dieta baja en FODMAP en el colon irritable?", termino: "irritable bowel syndrome FODMAP diet", filtros: ["metaanalysis"], fecha: "1825" },
    ] },
    { id: "mujer", nombre: "Salud de la mujer", preguntas: [
      { id: "menopausia-terapia", texto: "¿Qué riesgos tiene la terapia hormonal de la menopausia?", termino: "hormone therapy[ti] AND menopaus*[ti]", filtros: ["metaanalysis", "drugs_ae"], fecha: "1825", contadores: true },
      { id: "itu-recurrente", texto: "¿Cómo prevenir las infecciones urinarias de repetición?", termino: "recurrent urinary tract infection*[ti] AND prevent*", filtros: ["metaanalysis"], fecha: "1825" },
      { id: "bifosfonatos-descanso", texto: "¿Cuándo suspender los bifosfonatos?", termino: "bisphosphonate*[ti]", filtros: ["deprescription"], fecha: "3650" },
      { id: "migrana-anticonceptivos", texto: "¿Son seguros los anticonceptivos hormonales con migraña?", termino: "migraine[ti] AND contracepti*[ti]", filtros: [], fecha: "3650" },
    ] },
    { id: "infancia", nombre: "Infancia", preguntas: [
      { id: "fiebre-lactante", texto: "¿Qué reglas ayudan ante un lactante con fiebre sin foco?", termino: "(fever[ti] OR febrile[ti]) AND infant*[ti]", filtros: ["clinical_rules_sensible"], fecha: "3650" },
      { id: "bronquiolitis-guias", texto: "¿Qué dicen las guías sobre la bronquiolitis?", termino: "bronchiolitis[ti]", filtros: ["gpc", "pediatrics"], fecha: "3650" },
      { id: "pantallas", texto: "¿Cómo afectan las pantallas al desarrollo infantil?", termino: "screen time[ti]", filtros: ["metaanalysis", "pediatrics"], fecha: "1825" },
      { id: "tdah-adversos", texto: "¿Qué efectos adversos tiene el metilfenidato?", termino: "methylphenidate[ti]", filtros: ["metaanalysis", "drugs_ae", "pediatrics"], fecha: "3650", contadores: true },
    ] },
    { id: "mayores", nombre: "Mayores y paliativos", preguntas: [
      { id: "polifarmacia", texto: "¿Qué consigue la deprescripción en las personas mayores?", termino: "deprescribing[ti]", filtros: ["metaanalysis", "geriatrics_especifico"], fecha: "1825", contadores: true },
      { id: "caidas", texto: "¿Qué previene las caídas en las personas mayores?", termino: "falls[ti] AND prevent*[ti]", filtros: ["metaanalysis", "geriatrics_especifico"], fecha: "1825" },
      { id: "antipsicoticos-demencia", texto: "¿Cómo retirar los antipsicóticos en la demencia?", termino: "antipsychotic*[ti] AND dementia[ti]", filtros: ["deprescription"], fecha: "3650" },
      { id: "disnea-opioides", texto: "¿Alivian los opioides la disnea en cuidados paliativos?", termino: "(dyspnea[ti] OR breathlessness[ti]) AND opioid*", filtros: ["metaanalysis", "palliative_especifico"], fecha: "3650" },
    ] },
    { id: "consulta", nombre: "La consulta", preguntas: [
      { id: "ia-ap", texto: "¿Qué se publica sobre IA generativa en Atención Primaria?", termino: "", filtros: ["ai_especifico", "primary_especifico"], exige: ["scope"], fecha: "365", orden: "date" },
      { id: "continuidad", texto: "¿Reduce la mortalidad tener siempre el mismo médico?", termino: "continuity of care[ti]", filtros: ["mortality", "primary_especifico"], fecha: "3650", contadores: true },
      { id: "decisiones", texto: "¿Qué dicen las revistas de Atención Primaria sobre las decisiones compartidas?", termino: "shared decision making[ti]", filtros: ["jnl_primary_health_care"], fecha: "365", orden: "date" },
      { id: "desgaste-espana", texto: "¿Qué se ha publicado en España sobre el desgaste profesional en Atención Primaria?", termino: "burnout", filtros: ["primary_especifico", "spanish"], exige: ["scope"], fecha: "3650", orden: "date" },
    ] },
  ],

  ejemplos: ["otitis-guias", "duloxetina-artrosis", "omeprazol-retirar"],

  temas: [
    ["abdominal pain", "dolor abdominal"], ["acne vulgaris", "acné"], ["acute otitis media", "otitis media aguda"],
    ["alcohol use disorder", "alcohol, trastorno por consumo"], ["allergic rhinitis", "rinitis alérgica"], ["anxiety", "ansiedad"],
    ["asthma", "asma"], ["atopic dermatitis", "dermatitis atópica"], ["atrial fibrillation", "fibrilación auricular"],
    ["benign prostatic hyperplasia", "hiperplasia benigna de próstata"], ["chest pain", "dolor torácico"], ["chronic cough", "tos crónica"],
    ["chronic kidney disease", "enfermedad renal crónica", "chronic kidney disease[ti] OR CKD[ti]"], ["chronic obstructive pulmonary disease", "EPOC", "chronic obstructive pulmonary disease[ti] OR COPD[ti]"], ["community acquired pneumonia", "neumonía adquirida en la comunidad"],
    ["constipation", "estreñimiento"], ["cystitis", "cistitis"], ["deep vein thrombosis", "trombosis venosa profunda"],
    ["dementia", "demencia"], ["depression", "depresión", "depression[ti] OR depressive disorder*[ti]"], ["dizziness", "mareo"], ["dyslipidemia", "dislipemia"], ["dyspepsia", "dispepsia"],
    ["fatigue", "cansancio"], ["fibromyalgia", "fibromialgia"], ["gastroesophageal reflux", "reflujo gastroesofágico"], ["gout", "gota"],
    ["headache", "cefalea"], ["heart failure", "insuficiencia cardiaca"], ["herpes zoster", "herpes zóster"], ["hypertension", "hipertensión", "hypertension[ti] NOT pulmonary[ti]"],
    ["hypothyroidism", "hipotiroidismo"], ["insomnia", "insomnio"], ["iron deficiency anemia", "anemia ferropénica"], ["irritable bowel syndrome", "colon irritable"],
    ["knee osteoarthritis", "artrosis de rodilla"], ["low back pain", "lumbalgia"], ["menopause", "menopausia"], ["migraine", "migraña"],
    ["multimorbidity", "multimorbilidad"], ["neck pain", "cervicalgia"], ["obesity", "obesidad"], ["osteoporosis", "osteoporosis"],
    ["pharyngitis", "faringitis"], ["plantar fasciitis", "fascitis plantar"], ["polypharmacy", "polifarmacia"], ["psoriasis", "psoriasis"],
    ["shoulder pain", "dolor de hombro"], ["smoking cessation", "tabaco, dejar de fumar"], ["syncope", "síncope"], ["type 2 diabetes", "diabetes tipo 2", "type 2 diabetes[ti] OR T2DM[ti]"],
    ["urinary incontinence", "incontinencia urinaria"], ["urinary tract infection", "infección urinaria"], ["vertigo", "vértigo"],
  ],

  // Mencionado en cualquier sitio, el tema trae artículos de otra cosa: «gout» con cuidados paliativos daba
  // piensos para aves (31/12/2026). Exige cada palabra en el título. null si ya lleva operadores o campos:
  // entonces se respeta tal cual.
  enTitulo(tema) {
    if (/["()[\]*:|]|\b(?:AND|OR|NOT)\b/.test(tema)) return null;
    const propio = this.temas.find(([en]) => en.toLowerCase() === tema.toLowerCase())?.[2];
    if (propio) return propio;
    const vacias = new Set(["a", "an", "and", "at", "by", "for", "from", "in", "of", "on", "or", "the", "to", "with"]);
    const palabras = tema.split(/[\s,;/]+/).filter((p) => p && !vacias.has(p.toLowerCase()));
    return palabras.map((p) => p + "[ti]").join(" AND ");
  },
};
