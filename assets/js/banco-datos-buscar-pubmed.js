/**
 * El catálogo de preguntas de buscar-pubmed.html. La ventana está en banco-buscar-pubmed.js.
 *
 *   momentos  preguntas genéricas: sirven para cualquier tema, de la lista o escrito por el usuario. La idea
 *             viene de la taxonomía de preguntas clínicas genéricas de Ely (BMJ 2000;321:429-32, PMID 10938054)
 *   areas     preguntas concretas, por los capítulos de la CIAP-2 (la clasificación de la medicina de familia,
 *             WONCA) y en su orden, que es el de sus letras. «La consulta» va aparte: no es un problema de salud
 *   cruces    otra entrada a las mismas preguntas: por edad
 *   temas     id, capitulo, es (nombre), en (términos en inglés), termino (cómo se busca) y alias
 *   ejemplos  las que se ofrecen bajo la caja cuando está vacía
 *
 * De cada pregunta: id, texto, termino (solo las concretas), filtros (identificadores de pubmed-filters),
 * fecha (días, un valor de #dateRange), exige (categorías cuyos filtros se unen con Y; las demás, con O),
 * trending, orden («best» si falta; «date» en las de novedades), alias (otras palabras para encontrarla),
 * nota (lo que lleva sin ser un filtro) y acota (en las genéricas, lo que se exige además del tema).
 *
 * LOS id SON PARA SIEMPRE: el nombre, el capítulo y el término pueden cambiar; el id, no, ni se reutiliza.
 * Son únicos dentro de las preguntas y dentro de los temas, no entre ambos («caidas» es las dos cosas): un
 * enlace a una ficha tendrá que decir también cuál de las dos es.
 *
 * CÓMO SE ESCRIBE UN TÉRMINO: palabras en el título O descriptor MeSH como tema principal.
 *     acute otitis media[ti] OR ("Otitis Media"[majr:noexp] AND "Acute Disease"[mh])
 *   - Las palabras encuentran lo que aún no está indizado; el descriptor, lo que lo dice de otra manera.
 *   - La etiqueta es [majr]. PubMed no conoce [mjr]: la ignora y busca las palabras en cualquier campo, y
 *     «Otitis Media» pasa de 21.391 artículos a 36.169 (31/12/2026).
 *   - Los descriptores que matizan (Acute Disease, Recurrence) van con [mh]: casi nunca son el tema principal.
 *     "Otitis Media"[majr] con "Acute Disease"[majr] da 169 artículos; con "Acute Disease"[mh], 3.563.
 *   - [majr:noexp] cuando los descriptores de debajo son otra cosa (Otitis Media arrastra la mastoiditis).
 *   - Solo el tema. El concepto (seguridad, retirada, mortalidad, edad…) lo pone su filtro, que para eso está:
 *     con «safety[ti] OR adverse[ti]» escrito, el de efectos adversos ya no quitaba ni un artículo. Si el
 *     filtro es demasiado amplio para ese tema, texto sin filtro, nunca los dos.
 *
 * contadores: al cargarla se encienden las cifras de cada filtro, para comparar;
 * son unas 120 consultas a PubMed, así que solo en algunas.
 *
 * Después de tocar esto: node tests/buscar-pubmed/banco-real.mjs, que cuenta cada una en PubMed.
 */
// Guías de verdad: el filtro GPC es amplio a propósito y «¿Qué dicen las guías sobre la EPOC?» daba 2.525
// artículos que las mencionan, sin una guía entre los tres primeros (31/12/2026). Así son 224. Si algún día
// hay un GPC específico en pubmed-filters, sustituye a este texto sin cambiar los identificadores.
const GUIAS = "(practice guideline[pt] OR guideline[pt] OR consensus statement[pt] OR guideline*[ti] OR consensus[ti] OR recommendation*[ti])";
const NOTA_GUIAS = "Guías y consensos, por título o tipo de publicación";

window.BancoPubMed = {
  momentos: [
    { id: "aldia", nombre: "Ponerme al día", preguntas: [
      { id: "guias", texto: "¿Qué dicen las guías?", filtros: [], fecha: "1825", acota: GUIAS, nota: NOTA_GUIAS },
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
      { id: "tratamiento", texto: "¿Qué tratamiento funciona, según las revisiones?", filtros: ["metaanalysis", "treatment_sensible"], fecha: "1825" },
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
    { id: "general", letra: "A", nombre: "General", preguntas: [
      { id: "fiebre-lactante", texto: "¿Qué reglas de predicción ayudan ante un lactante con fiebre?", alias: "fiebre sin foco", termino: '((fever[ti] OR febrile[ti]) AND infant*[ti]) OR ("Fever"[majr] AND "Infant"[mh] AND "Bacterial Infections"[mh])', filtros: ["clinical_rules_sensible"], fecha: "3650" },
      { id: "polifarmacia", texto: "¿Qué consigue la deprescripción en las personas mayores?", termino: 'deprescrib*[ti] OR deprescription*[ti] OR "Deprescriptions"[majr]', filtros: ["metaanalysis", "geriatrics_especifico"], fecha: "1825", contadores: true },
      { id: "caidas", texto: "¿Qué previene las caídas en las personas mayores?", termino: '(falls[ti] AND prevent*[ti]) OR "Accidental Falls/prevention and control"[majr]', filtros: ["metaanalysis", "geriatrics_especifico"], fecha: "1825" },
    ] },
    { id: "sangre", letra: "B", nombre: "Sangre", preguntas: [
      { id: "hierro-alterno", texto: "¿Es mejor tomar el hierro a días alternos?", termino: '(iron[ti] OR "Iron"[majr] OR "Anemia, Iron-Deficiency"[majr]) AND (alternate day*[tiab] OR every other day[tiab])', filtros: ["treatment_especifico"], fecha: "3650" },
      { id: "ferritina", texto: "¿Qué cifra de ferritina indica falta de hierro?", termino: '(ferritin*[ti] OR "Ferritins"[majr]) AND (iron deficien*[ti] OR "Anemia, Iron-Deficiency"[majr])', filtros: ["diagnosis_especifico"], fecha: "3650" },
    ] },
    { id: "digestivo", letra: "D", nombre: "Digestivo", preguntas: [
      { id: "omeprazol-retirar", texto: "¿Cómo retirar el omeprazol y otros inhibidores de la bomba de protones en Atención Primaria?", termino: 'proton pump inhibitor*[ti] OR "Proton Pump Inhibitors"[majr]', filtros: ["deprescription", "primary_especifico"], fecha: "3650", alias: "IBP protector de estómago", contadores: true },
      { id: "helicobacter-guias", texto: "¿Qué dicen las guías sobre Helicobacter pylori?", termino: '(helicobacter pylori[ti] OR "Helicobacter Infections"[majr]) AND ' + GUIAS, filtros: [], fecha: "1825", nota: NOTA_GUIAS },
      { id: "sangre-heces", texto: "¿Sirve el test de sangre oculta en heces en pacientes con síntomas?", termino: '(faecal immunochemical[ti] OR fecal immunochemical[ti] OR "Occult Blood"[majr]) AND symptom*[tiab]', filtros: ["primary_especifico"], fecha: "1825" },
      { id: "colon-irritable-dieta", texto: "¿Ayuda la dieta baja en FODMAP en el colon irritable?", termino: '(irritable bowel[ti] OR "Irritable Bowel Syndrome"[majr]) AND (FODMAP*[tiab] OR "FODMAP Diet"[mh])', filtros: ["metaanalysis"], fecha: "1825" },
    ] },
    { id: "ojo", letra: "F", nombre: "Ojo", preguntas: [
      { id: "conjuntivitis-antibiotico", texto: "¿Aportan algo los antibióticos en la conjuntivitis aguda?", termino: '(conjunctivitis[ti] OR "Conjunctivitis, Bacterial"[majr]) AND (antibiotic*[ti] OR "Anti-Bacterial Agents"[majr])', filtros: ["metaanalysis", "primary_especifico"] },
      { id: "ojo-seco", texto: "¿Qué tratamiento alivia más el ojo seco?", termino: 'dry eye*[ti] OR "Dry Eye Syndromes"[majr:noexp]', filtros: ["indirect_comparison"], fecha: "1825" },
    ] },
    { id: "oido", letra: "H", nombre: "Oído", preguntas: [
      { id: "otitis-guias", texto: "¿Qué dicen las guías sobre la otitis media aguda?", termino: '(acute otitis media[ti] OR ("Otitis Media"[majr:noexp] AND "Acute Disease"[mh])) AND ' + GUIAS, filtros: [], fecha: "1825", nota: NOTA_GUIAS },
      { id: "vertigo-epley", texto: "¿Funciona la maniobra de Epley en el vértigo posicional?", termino: '(positional vertigo[ti] OR "Benign Paroxysmal Positional Vertigo"[majr]) AND (Epley[tiab] OR canalith[tiab] OR repositioning[ti])', filtros: ["metaanalysis"], fecha: "3650" },
    ] },
    { id: "circulatorio", letra: "K", nombre: "Circulatorio", preguntas: [
      { id: "ta-mayores", texto: "¿Hasta dónde bajar la presión arterial en personas mayores?", termino: '(blood pressure[ti] OR antihypertensive*[ti] OR "Hypertension/drug therapy"[majr]) AND (target*[ti] OR intensive[ti])', filtros: ["metaanalysis", "geriatrics_especifico"], fecha: "1825", contadores: true },
      { id: "estatinas-mayores", texto: "¿Aportan las estatinas en prevención primaria a partir de los 75 años?", termino: '(statin*[ti] OR "Hydroxymethylglutaryl-CoA Reductase Inhibitors"[majr]) AND (primary prevention[tiab] OR "Primary Prevention"[mh:noexp])', filtros: ["metaanalysis", "geriatrics_especifico"], fecha: "3650" },
      { id: "isglt2-icfep", texto: "¿Qué aportan los iSGLT2 en la insuficiencia cardiaca con fracción de eyección conservada?", termino: '(SGLT2 inhibitor*[ti] OR sodium-glucose cotransporter 2 inhibitor*[ti] OR "Sodium-Glucose Transporter 2 Inhibitors"[majr]) AND (preserved ejection fraction[tiab] OR HFpEF[tiab] OR "Heart Failure, Diastolic"[mh])', filtros: ["metaanalysis"], fecha: "1825" },
      { id: "fa-cardiologia", texto: "¿Qué hay nuevo sobre anticoagulación en la fibrilación auricular en las revistas de Cardiología?", termino: '(atrial fibrillation[ti] OR "Atrial Fibrillation"[majr]) AND (anticoagula*[ti] OR "Anticoagulants"[majr])', filtros: ["jnl_cardiology"], fecha: "365", orden: "date" },
    ] },
    { id: "locomotor", letra: "L", nombre: "Locomotor", preguntas: [
      { id: "duloxetina-artrosis", texto: "¿Alivia la duloxetina el dolor de la artrosis?", termino: '(duloxetine[ti] OR "Duloxetine Hydrochloride"[majr]) AND (osteoarthritis[ti] OR "Osteoarthritis"[majr])', filtros: ["metaanalysis"], fecha: "3650", contadores: true },
      { id: "lumbalgia-imagen", texto: "¿Cuándo pedir una prueba de imagen en la lumbalgia?", termino: '(low back pain[ti] AND (imaging[ti] OR radiograph*[ti] OR MRI[ti])) OR "Low Back Pain/diagnostic imaging"[majr]', filtros: ["gpc"], fecha: "3650" },
      { id: "hombro-infiltracion", texto: "¿Alivia la infiltración con corticoide el dolor de hombro?", termino: '(shoulder[ti] OR "Shoulder Pain"[majr] OR "Shoulder Impingement Syndrome"[majr]) AND (corticosteroid*[ti] OR steroid*[ti] OR "Adrenal Cortex Hormones"[majr]) AND (injection*[ti] OR "Injections, Intra-Articular"[mh])', filtros: ["metaanalysis"], fecha: "1825" },
      { id: "rodilla-ejercicio", texto: "¿Qué ejercicio ayuda más en la artrosis de rodilla?", termino: '(knee osteoarthritis[ti] OR "Osteoarthritis, Knee"[majr]) AND (exercis*[ti] OR "Exercise Therapy"[majr])', filtros: ["indirect_comparison"], fecha: "1825" },
      { id: "bifosfonatos-descanso", texto: "¿Cuándo suspender los bifosfonatos?", termino: 'bisphosphonate*[ti] OR "Diphosphonates/administration and dosage"[majr]', filtros: ["deprescription"], fecha: "3650", alias: "osteoporosis" },
    ] },
    { id: "neurologico", letra: "N", nombre: "Neurológico", preguntas: [
      { id: "migrana-prevenir", texto: "¿Qué fármaco previene mejor la migraña?", termino: '(migraine*[ti] OR "Migraine Disorders"[majr]) AND (prevent*[ti] OR prophyla*[ti] OR "Migraine Disorders/prevention and control"[majr])', filtros: ["indirect_comparison"], fecha: "1825" },
      { id: "paralisis-facial", texto: "¿Ayudan los corticoides en la parálisis facial periférica?", termino: '((Bell*[ti] AND palsy[ti]) OR facial paralysis[ti] OR "Bell Palsy"[majr]) AND (corticosteroid*[tiab] OR prednis*[tiab] OR "Adrenal Cortex Hormones"[mh])', filtros: ["metaanalysis"], fecha: "3650", alias: "Bell" },
    ] },
    { id: "psicologico", letra: "P", nombre: "Psicológico", preguntas: [
      { id: "antidepresivo-retirar", texto: "¿Cómo retirar un antidepresivo?", termino: 'antidepressant*[ti] OR "Antidepressive Agents"[majr:noexp]', filtros: ["deprescription", "primary_especifico"], fecha: "3650" },
      { id: "benzodiacepinas-retirar", texto: "¿Cómo retirar las benzodiacepinas en personas mayores?", termino: 'benzodiazepine*[ti] OR "Benzodiazepines"[majr:noexp]', filtros: ["deprescription", "geriatrics_especifico"], fecha: "3650", contadores: true },
      { id: "insomnio-tcc", texto: "¿Funciona la terapia cognitivo-conductual para el insomnio en Atención Primaria?", termino: '(insomnia[ti] OR "Sleep Initiation and Maintenance Disorders"[majr]) AND (cognitive behavio*[tiab] OR "Cognitive Behavioral Therapy"[mh])', filtros: ["metaanalysis", "primary_especifico"], fecha: "3650" },
      { id: "depresion-vivencia", texto: "¿Qué dicen los estudios cualitativos sobre la depresión en las revistas de Atención Primaria?", termino: 'depression[ti] OR "Depressive Disorder"[majr] OR "Depression"[majr]', filtros: ["qualitative", "jnl_primary_health_care"], fecha: "3650" },
      { id: "antipsicoticos-demencia", texto: "¿Cómo retirar los antipsicóticos en la demencia?", termino: '(antipsychotic*[ti] OR "Antipsychotic Agents"[majr]) AND (dementia[ti] OR "Dementia"[majr:noexp] OR "Alzheimer Disease"[majr])', filtros: ["deprescription"], fecha: "3650", alias: "Alzheimer personas mayores" },
      { id: "tdah-adversos", texto: "¿Qué efectos adversos tiene el metilfenidato?", termino: 'methylphenidate[ti] OR "Methylphenidate"[majr]', filtros: ["metaanalysis", "drugs_ae", "pediatrics"], fecha: "3650", alias: "TDAH", contadores: true },
      { id: "pantallas", texto: "¿Cómo afectan las pantallas al desarrollo infantil?", termino: 'screen time[ti] OR "Screen Time"[majr]', filtros: ["metaanalysis", "pediatrics"], fecha: "1825" },
    ] },
    { id: "respiratorio", letra: "R", nombre: "Respiratorio", preguntas: [
      { id: "epoc-guias", texto: "¿Qué dicen las guías sobre la EPOC?", termino: '(COPD[ti] OR chronic obstructive pulmonary disease[ti] OR "Pulmonary Disease, Chronic Obstructive"[majr]) AND ' + GUIAS, filtros: [], fecha: "1825", nota: NOTA_GUIAS },
      { id: "asma-demanda", texto: "¿Sirve budesonida-formoterol a demanda en el asma leve?", termino: '(asthma[ti] OR "Asthma"[majr]) AND mild[tiab] AND as needed[tiab] AND (budesonide-formoterol[tiab] OR "Budesonide, Formoterol Fumarate Drug Combination"[mh])', filtros: ["treatment_especifico"], fecha: "3650" },
      { id: "bronquitis-antibiotico", texto: "¿Aportan algo los antibióticos en la bronquitis aguda?", termino: '(acute bronchitis[ti] OR respiratory tract infection*[ti] OR ("Bronchitis"[majr:noexp] AND "Acute Disease"[mh])) AND (antibiotic*[ti] OR "Anti-Bacterial Agents"[majr])', filtros: ["metaanalysis"], fecha: "3650" },
      { id: "neumonia-exploracion", texto: "¿Se puede sospechar una neumonía solo con la clínica?", termino: 'pneumonia[ti] OR "Community-Acquired Pneumonia"[majr] OR ("Pneumonia"[majr:noexp] AND "Community-Acquired Infections"[mh])', filtros: ["clinical_examination", "primary_especifico"], fecha: "3650", contadores: true },
      { id: "faringitis-reglas", texto: "¿Qué regla clínica ayuda a decidir en el dolor de garganta?", termino: 'pharyngitis[ti] OR sore throat[ti] OR "Pharyngitis"[majr:noexp]', filtros: ["clinical_rules_ap"], alias: "faringitis amigdalitis", contadores: true },
      { id: "bronquiolitis-guias", texto: "¿Qué dicen las guías sobre la bronquiolitis?", termino: '(bronchiolitis[ti] OR "Bronchiolitis"[majr:noexp] OR "Bronchiolitis, Viral"[majr]) AND ' + GUIAS, filtros: ["pediatrics"], fecha: "3650", nota: NOTA_GUIAS },
      { id: "disnea-opioides", texto: "¿Alivian los opioides la disnea en cuidados paliativos?", termino: '(dyspnea[ti] OR dyspnoea[ti] OR breathlessness[ti] OR "Dyspnea"[majr]) AND (opioid*[tiab] OR morphine[tiab] OR "Analgesics, Opioid"[mh])', filtros: ["metaanalysis", "palliative_especifico"], fecha: "3650" },
    ] },
    { id: "piel", letra: "S", nombre: "Piel", preguntas: [
      { id: "zoster-vacuna", texto: "¿Cuánto protege la vacuna recombinante del herpes zóster?", termino: 'recombinant zoster vaccine[tiab] OR ("Herpes Zoster Vaccine"[majr] AND recombinant[tiab])', filtros: ["metaanalysis"], fecha: "1825" },
      { id: "acne-topico", texto: "¿Qué tratamiento funciona mejor en el acné?", termino: 'acne[ti] OR "Acne Vulgaris"[majr]', filtros: ["indirect_comparison"], fecha: "3650" },
      { id: "melanoma-dermatoscopia", texto: "¿Ayuda la dermatoscopia a detectar el melanoma en Atención Primaria?", termino: '(melanoma[ti] OR skin cancer[ti] OR "Skin Neoplasms"[majr]) AND (dermoscop*[ti] OR dermatoscop*[ti] OR "Dermoscopy"[majr])', filtros: ["primary_especifico"], fecha: "3650" },
    ] },
    { id: "endocrino", letra: "T", nombre: "Endocrino y nutrición", preguntas: [
      { id: "semaglutida-top", texto: "¿Qué han publicado las revistas más citadas sobre semaglutida y obesidad?", termino: '(semaglutide[tiab] OR "Semaglutide"[mh]) AND (obes*[ti] OR overweight[ti] OR "Obesity"[majr])', filtros: ["jnl_top_publications"], fecha: "365", orden: "date" },
      { id: "diabetes-desintensificar", texto: "¿Cuándo reducir el tratamiento de la diabetes en personas mayores?", termino: '(diabetes[ti] OR "Diabetes Mellitus, Type 2"[majr]) AND (deintensif*[tiab] OR de-intensif*[tiab] OR overtreat*[tiab] OR "Overtreatment"[mh] OR "Deprescriptions"[mh])', filtros: ["geriatrics_especifico"], fecha: "3650" },
      { id: "isglt2-adversos", texto: "¿Qué efectos adversos tienen los iSGLT2?", termino: 'SGLT2 inhibitor*[ti] OR sodium-glucose cotransporter 2 inhibitor*[ti] OR "Sodium-Glucose Transporter 2 Inhibitors"[majr]', filtros: ["metaanalysis", "drugs_ae"], fecha: "365", contadores: true },
      { id: "hipotiroidismo-subclinico", texto: "¿Hay que tratar el hipotiroidismo subclínico?", termino: '(subclinical hypothyroidism[ti] OR ("Hypothyroidism"[majr] AND subclinical[tiab])) AND (levothyroxine[tiab] OR "Thyroxine"[mh])', filtros: ["metaanalysis"], fecha: "3650" },
    ] },
    { id: "urinario", letra: "U", nombre: "Urinario", preguntas: [
      { id: "cistitis-duracion", texto: "¿Cuántos días de antibiótico en la infección urinaria no complicada?", termino: '(urinary tract infection*[ti] OR UTI[ti] OR cystitis[ti] OR "Urinary Tract Infections"[majr]) AND (uncomplicated[tiab] OR cystitis[tiab]) AND (duration[tiab] OR short-course[tiab] OR "Drug Administration Schedule"[mh])', filtros: ["metaanalysis"], fecha: "3650" },
      { id: "itu-recurrente", texto: "¿Cómo prevenir las infecciones urinarias de repetición?", termino: '(urinary tract infection*[ti] OR UTI[ti] OR "Urinary Tract Infections"[majr]) AND (recurren*[tiab] OR "Recurrence"[mh]) AND (prevent*[ti] OR prophyla*[ti] OR "Urinary Tract Infections/prevention and control"[majr])', filtros: ["metaanalysis"], fecha: "1825" },
      { id: "incontinencia-suelo", texto: "¿Funcionan los ejercicios de suelo pélvico en la incontinencia urinaria?", termino: '(urinary incontinence[ti] OR "Urinary Incontinence"[majr]) AND (pelvic floor[ti] OR "Pelvic Floor"[mh]) AND (exercis*[tiab] OR training[ti] OR "Exercise Therapy"[mh])', filtros: ["metaanalysis"], fecha: "1825" },
    ] },
    { id: "embarazo", letra: "W", nombre: "Embarazo y anticoncepción", preguntas: [
      { id: "migrana-anticonceptivos", texto: "¿Son seguros los anticonceptivos hormonales con migraña?", termino: '(migraine*[ti] OR "Migraine Disorders"[majr]) AND (contracepti*[ti] OR "Contraceptives, Oral, Hormonal"[majr] OR "Hormonal Contraception"[majr])', filtros: [], fecha: "3650" },
      { id: "embarazo-nauseas", texto: "¿Qué alivia las náuseas del embarazo?", termino: '(nausea[ti] AND pregnan*[ti]) OR "Morning Sickness"[majr] OR "Hyperemesis Gravidarum"[majr]', filtros: ["metaanalysis"], fecha: "3650" },
    ] },
    { id: "mujer", letra: "X", nombre: "Genital femenino y mama", preguntas: [
      { id: "menopausia-terapia", texto: "¿Qué riesgos tiene la terapia hormonal de la menopausia?", termino: '(hormone therapy[ti] OR "Hormone Replacement Therapy"[majr:noexp] OR "Estrogen Replacement Therapy"[majr]) AND (menopaus*[ti] OR postmenopaus*[ti] OR "Menopause"[majr])', filtros: ["metaanalysis", "drugs_ae"], fecha: "1825", contadores: true },
      { id: "cervix-autotoma", texto: "¿Sirve la autotoma para el cribado del cáncer de cuello de útero?", termino: '(self-sampl*[ti] OR self-collect*[ti]) AND (HPV[ti] OR papillomavirus[ti] OR cervical[ti] OR "Uterine Cervical Neoplasms"[majr] OR "Papillomavirus Infections"[majr])', filtros: ["metaanalysis"], fecha: "3650" },
    ] },
    { id: "hombre", letra: "Y", nombre: "Genital masculino", preguntas: [
      { id: "psa-cribado", texto: "¿Reduce la mortalidad el cribado con PSA?", termino: '(prostate cancer[ti] OR "Prostatic Neoplasms"[majr]) AND (screening[ti] OR "Early Detection of Cancer"[majr] OR "Mass Screening"[majr])', filtros: ["metaanalysis", "mortality"], fecha: "3650" },
      { id: "hbp-combinar", texto: "¿Es mejor un fármaco o dos en la hiperplasia de próstata?", termino: '(prostatic hyperplasia[ti] OR BPH[ti] OR "Prostatic Hyperplasia/drug therapy"[majr]) AND (combin*[ti] OR "Drug Therapy, Combination"[mh])', filtros: ["metaanalysis"], fecha: "3650" },
    ] },
    { id: "social", letra: "Z", nombre: "Social", preguntas: [
      { id: "violencia-pareja", texto: "¿Sirve preguntar por la violencia de pareja en Atención Primaria?", termino: '(partner violence[ti] OR domestic violence[ti] OR "Intimate Partner Violence"[majr]) AND (screening[ti] OR identif*[ti] OR "Mass Screening"[mh])', filtros: ["primary_especifico"], fecha: "3650" },
      { id: "soledad", texto: "¿Qué ayuda a las personas mayores que se sienten solas?", termino: '(loneliness[ti] OR "Loneliness"[majr]) AND intervention*[ti]', filtros: ["metaanalysis", "geriatrics_especifico"], fecha: "3650" },
    ] },
    { id: "consulta", letra: "", nombre: "La consulta", preguntas: [
      { id: "ia-ap", texto: "¿Qué se publica sobre IA generativa en Atención Primaria?", termino: "", filtros: ["ai_especifico", "primary_especifico"], fecha: "365", exige: ["scope"], orden: "date" },
      { id: "continuidad", texto: "¿Se asocia tener siempre el mismo médico con menos mortalidad?", termino: '((continuity of care[ti] OR (continuity[ti] AND (GP[ti] OR physician*[ti] OR doctor*[ti] OR personal[ti] OR relational[ti]))) NOT midwi*[ti]) OR ("Continuity of Patient Care"[majr:noexp] AND "Physician-Patient Relations"[mh])', filtros: ["mortality", "primary_especifico"], fecha: "3650", contadores: true },
      { id: "decisiones", texto: "¿Qué dicen las revistas de Atención Primaria sobre las decisiones compartidas?", termino: 'shared decision*[ti] OR "Decision Making, Shared"[majr]', filtros: ["jnl_primary_health_care"], fecha: "365", orden: "date" },
      { id: "desgaste-espana", texto: "¿Qué se ha publicado en España sobre el desgaste profesional en Atención Primaria?", termino: 'burnout[ti] OR "Burnout, Professional"[majr]', filtros: ["primary_especifico", "spanish"], fecha: "3650", exige: ["scope"], orden: "date" },
    ] },
  ],

  cruces: [
    { id: "infancia", nombre: "Infancia", de: ["fiebre-lactante", "bronquiolitis-guias", "otitis-guias", "pantallas", "tdah-adversos"] },
    { id: "mayores", nombre: "Personas mayores", de: ["polifarmacia", "caidas", "ta-mayores", "estatinas-mayores", "diabetes-desintensificar", "benzodiacepinas-retirar", "antipsicoticos-demencia", "soledad", "disnea-opioides"] },
  ],

  ejemplos: ["otitis-guias", "duloxetina-artrosis", "benzodiacepinas-retirar"],

  temas: [
    { id: "fiebre-en-la-infancia", capitulo: "general", es: "fiebre en la infancia", en: "childhood fever", termino: '(fever[ti] AND (child*[ti] OR infant*[ti] OR pediatric[ti])) OR ("Fever"[majr] AND ("Child"[mh] OR "Infant"[mh]))', alias: "fiebre en niños" },
    { id: "cansancio", capitulo: "general", es: "cansancio", en: "fatigue", termino: 'fatigue[ti] OR tiredness[ti] OR "Fatigue"[majr]', alias: "fatiga, astenia" },
    { id: "caidas", capitulo: "general", es: "caídas", en: "accidental falls", termino: 'falls[ti] OR "Accidental Falls"[majr]', alias: "caída" },
    { id: "dolor-cronico", capitulo: "general", es: "dolor crónico", en: "chronic pain", termino: 'chronic pain[ti] OR "Chronic Pain"[majr]' },
    { id: "dolor-toracico", capitulo: "general", es: "dolor torácico", en: "chest pain", termino: 'chest pain[ti] OR "Chest Pain"[majr:noexp]' },
    { id: "sincope", capitulo: "general", es: "síncope", en: "syncope", termino: 'syncope[ti] OR "Syncope"[majr]', alias: "desmayo, pérdida de conciencia" },
    { id: "multimorbilidad", capitulo: "general", es: "multimorbilidad", en: "multimorbidity", termino: 'multimorbidity[ti] OR "Multimorbidity"[majr]', alias: "pluripatología" },
    { id: "polifarmacia", capitulo: "general", es: "polifarmacia", en: "polypharmacy", termino: 'polypharmacy[ti] OR "Polypharmacy"[majr]', alias: "polimedicación, polimedicado, deprescripción" },
    { id: "covid-persistente", capitulo: "general", es: "COVID persistente", en: "long COVID", termino: 'long COVID[ti] OR post-COVID[ti] OR "Post-Acute COVID-19 Syndrome"[majr]', alias: "long COVID, síndrome poscovid" },
    { id: "mononucleosis-infecciosa", capitulo: "general", es: "mononucleosis infecciosa", en: "infectious mononucleosis", termino: 'infectious mononucleosis[ti] OR "Infectious Mononucleosis"[majr]' },
    { id: "anafilaxia", capitulo: "general", es: "anafilaxia", en: "anaphylaxis", termino: 'anaphyla*[ti] OR "Anaphylaxis"[majr]' },
    { id: "anemia-ferropenica", capitulo: "sangre", es: "anemia ferropénica", en: "iron deficiency anemia", termino: 'iron deficiency[ti] OR "Anemia, Iron-Deficiency"[majr]', alias: "falta de hierro, ferropenia" },
    { id: "deficit-de-vitamina-b12", capitulo: "sangre", es: "déficit de vitamina B12", en: "vitamin B12 deficiency", termino: 'vitamin B12 deficiency[ti] OR "Vitamin B 12 Deficiency"[majr]' },
    { id: "adenopatias", capitulo: "sangre", es: "adenopatías", en: "lymphadenopathy", termino: 'lymphadenopathy[ti] OR "Lymphadenopathy"[majr]', alias: "ganglios" },
    { id: "gammapatia-monoclonal", capitulo: "sangre", es: "gammapatía monoclonal", en: "monoclonal gammopathy", termino: 'monoclonal gammopathy[ti] OR MGUS[ti] OR "Monoclonal Gammopathy of Undetermined Significance"[majr]' },
    { id: "infeccion-por-vih", capitulo: "sangre", es: "infección por VIH", en: "HIV infection", termino: 'HIV[ti] OR "HIV Infections"[majr]', alias: "sida" },
    { id: "dolor-abdominal", capitulo: "digestivo", es: "dolor abdominal", en: "abdominal pain", termino: 'abdominal pain[ti] OR "Abdominal Pain"[majr]', alias: "dolor de barriga, dolor de tripa" },
    { id: "dispepsia", capitulo: "digestivo", es: "dispepsia", en: "dyspepsia", termino: 'dyspepsia[ti] OR "Dyspepsia"[majr]', alias: "indigestión, dolor de estómago" },
    { id: "reflujo-gastroesofagico", capitulo: "digestivo", es: "reflujo gastroesofágico", en: "gastroesophageal reflux", termino: 'gastroesophageal reflux[ti] OR GERD[ti] OR "Gastroesophageal Reflux"[majr]', alias: "ERGE, ardor, acidez" },
    { id: "helicobacter-pylori", capitulo: "digestivo", es: "Helicobacter pylori", en: "Helicobacter pylori infection", termino: 'helicobacter pylori[ti] OR "Helicobacter Infections"[majr]' },
    { id: "colon-irritable", capitulo: "digestivo", es: "colon irritable", en: "irritable bowel syndrome", termino: 'irritable bowel[ti] OR "Irritable Bowel Syndrome"[majr]', alias: "síndrome de intestino irritable, SII" },
    { id: "estrenimiento", capitulo: "digestivo", es: "estreñimiento", en: "constipation", termino: 'constipation[ti] OR "Constipation"[majr]' },
    { id: "gastroenteritis-aguda", capitulo: "digestivo", es: "gastroenteritis aguda", en: "acute gastroenteritis", termino: 'acute gastroenteritis[ti] OR ("Gastroenteritis"[majr:noexp] AND "Acute Disease"[mh])', alias: "diarrea, vómitos" },
    { id: "diverticulitis", capitulo: "digestivo", es: "diverticulitis", en: "diverticulitis", termino: 'diverticulitis[ti] OR "Diverticulitis"[majr]' },
    { id: "enfermedad-celiaca", capitulo: "digestivo", es: "enfermedad celiaca", en: "celiac disease", termino: 'celiac disease[ti] OR coeliac disease[ti] OR "Celiac Disease"[majr]' },
    { id: "higado-graso", capitulo: "digestivo", es: "hígado graso", en: "fatty liver disease", termino: 'fatty liver[ti] OR steatotic liver[ti] OR "Non-alcoholic Fatty Liver Disease"[majr]', alias: "esteatosis hepática, MASLD" },
    { id: "cribado-del-cancer-colorrectal", capitulo: "digestivo", es: "cribado del cáncer colorrectal", en: "colorectal cancer screening", termino: '(colorectal cancer[ti] AND screening[ti]) OR ("Colorectal Neoplasms"[majr] AND "Early Detection of Cancer"[majr])' },
    { id: "fisura-anal", capitulo: "digestivo", es: "fisura anal", en: "anal fissure", termino: 'anal fissure*[ti] OR "Fissure in Ano"[majr]' },
    { id: "conjuntivitis", capitulo: "ojo", es: "conjuntivitis", en: "conjunctivitis", termino: 'conjunctivitis[ti] OR "Conjunctivitis"[majr]', alias: "ojo rojo" },
    { id: "ojo-seco", capitulo: "ojo", es: "ojo seco", en: "dry eye", termino: 'dry eye*[ti] OR "Dry Eye Syndromes"[majr:noexp]', alias: "ojo rojo, sequedad ocular" },
    { id: "blefaritis", capitulo: "ojo", es: "blefaritis", en: "blepharitis", termino: 'blepharitis[ti] OR "Blepharitis"[majr]', alias: "orzuelo, párpado" },
    { id: "glaucoma", capitulo: "ojo", es: "glaucoma", en: "glaucoma", termino: 'glaucoma[ti] OR "Glaucoma"[majr]' },
    { id: "degeneracion-macular", capitulo: "ojo", es: "degeneración macular", en: "macular degeneration", termino: 'macular degeneration[ti] OR "Macular Degeneration"[majr]' },
    { id: "retinopatia-diabetica", capitulo: "ojo", es: "retinopatía diabética", en: "diabetic retinopathy", termino: 'diabetic retinopathy[ti] OR "Diabetic Retinopathy"[majr]' },
    { id: "otitis-media-aguda", capitulo: "oido", es: "otitis media aguda", en: "acute otitis media", termino: 'acute otitis media[ti] OR ("Otitis Media"[majr:noexp] AND "Acute Disease"[mh])', alias: "dolor de oído, otalgia, OMA" },
    { id: "otitis-media-con-derrame", capitulo: "oido", es: "otitis media con derrame", en: "otitis media with effusion", termino: 'otitis media with effusion[ti] OR "Otitis Media with Effusion"[majr]' },
    { id: "otitis-externa", capitulo: "oido", es: "otitis externa", en: "otitis externa", termino: 'otitis externa[ti] OR "Otitis Externa"[majr]', alias: "dolor de oído, otalgia" },
    { id: "tapon-de-cerumen", capitulo: "oido", es: "tapón de cerumen", en: "cerumen impaction", termino: 'cerumen[ti] OR earwax[ti] OR "Cerumen"[majr]', alias: "cera, tapón de oído" },
    { id: "acufenos", capitulo: "oido", es: "acúfenos", en: "tinnitus", termino: 'tinnitus[ti] OR "Tinnitus"[majr]', alias: "tinnitus, zumbido de oídos" },
    { id: "perdida-de-audicion", capitulo: "oido", es: "pérdida de audición", en: "hearing loss", termino: 'hearing loss[ti] OR "Hearing Loss"[majr]', alias: "sordera, hipoacusia" },
    { id: "vertigo", capitulo: "oido", es: "vértigo", en: "vertigo", termino: 'vertigo[ti] OR "Vertigo"[majr]', alias: "mareo" },
    { id: "hipertension", capitulo: "circulatorio", es: "hipertensión", en: "hypertension", termino: '(hypertension[ti] NOT (pulmonary[ti] OR portal[ti] OR intracranial[ti] OR ocular[ti])) OR "Hypertension"[majr:noexp]', alias: "presión alta, tensión alta, hipertensión arterial, HTA" },
    { id: "insuficiencia-cardiaca", capitulo: "circulatorio", es: "insuficiencia cardiaca", en: "heart failure", termino: 'heart failure[ti] OR "Heart Failure"[majr]', alias: "IC, fallo cardiaco" },
    { id: "fibrilacion-auricular", capitulo: "circulatorio", es: "fibrilación auricular", en: "atrial fibrillation", termino: 'atrial fibrillation[ti] OR "Atrial Fibrillation"[majr]', alias: "FA, arritmia" },
    { id: "cardiopatia-isquemica", capitulo: "circulatorio", es: "cardiopatía isquémica", en: "coronary artery disease", termino: 'coronary artery disease[ti] OR angina[ti] OR "Coronary Artery Disease"[majr] OR "Angina, Stable"[majr]', alias: "angina, infarto, enfermedad coronaria" },
    { id: "ictus", capitulo: "circulatorio", es: "ictus", en: "stroke", termino: 'stroke[ti] OR "Stroke"[majr]', alias: "derrame cerebral, ACV, accidente cerebrovascular" },
    { id: "enfermedad-arterial-periferica", capitulo: "circulatorio", es: "enfermedad arterial periférica", en: "peripheral arterial disease", termino: 'peripheral arter* disease[ti] OR "Peripheral Arterial Disease"[majr]' },
    { id: "trombosis-venosa-profunda", capitulo: "circulatorio", es: "trombosis venosa profunda", en: "deep vein thrombosis", termino: 'deep vein thrombosis[ti] OR deep venous thrombosis[ti] OR DVT[ti] OR ("Venous Thrombosis"[majr:noexp] NOT (cerebral[ti] OR portal[ti] OR splanchnic[ti] OR superficial[ti]))', alias: "TVP" },
    { id: "embolia-pulmonar", capitulo: "circulatorio", es: "embolia pulmonar", en: "pulmonary embolism", termino: 'pulmonary embolism[ti] OR "Pulmonary Embolism"[majr]', alias: "TEP, tromboembolismo pulmonar" },
    { id: "hipotension-ortostatica", capitulo: "circulatorio", es: "hipotensión ortostática", en: "orthostatic hypotension", termino: 'orthostatic hypotension[ti] OR "Hypotension, Orthostatic"[majr]' },
    { id: "varices", capitulo: "circulatorio", es: "varices", en: "varicose veins", termino: 'varicose vein*[ti] OR chronic venous insufficiency[ti] OR "Varicose Veins"[majr:noexp]', alias: "insuficiencia venosa" },
    { id: "hemorroides", capitulo: "circulatorio", es: "hemorroides", en: "hemorrhoids", termino: 'hemorrhoid*[ti] OR haemorrhoid*[ti] OR "Hemorrhoids"[majr]', alias: "almorranas" },
    { id: "lumbalgia", capitulo: "locomotor", es: "lumbalgia", en: "low back pain", termino: 'low back pain[ti] OR "Low Back Pain"[majr]', alias: "dolor lumbar, dolor de espalda, lumbago" },
    { id: "cervicalgia", capitulo: "locomotor", es: "cervicalgia", en: "neck pain", termino: 'neck pain[ti] OR "Neck Pain"[majr]', alias: "dolor de cuello, dolor cervical" },
    { id: "dolor-de-hombro", capitulo: "locomotor", es: "dolor de hombro", en: "shoulder pain", termino: 'shoulder pain[ti] OR "Shoulder Pain"[majr] OR "Shoulder Impingement Syndrome"[majr]', alias: "hombro doloroso, manguito rotador" },
    { id: "artrosis-de-rodilla", capitulo: "locomotor", es: "artrosis de rodilla", en: "knee osteoarthritis", termino: 'knee osteoarthritis[ti] OR osteoarthritis of the knee[ti] OR "Osteoarthritis, Knee"[majr]', alias: "gonartrosis, dolor de rodilla" },
    { id: "artrosis-de-cadera", capitulo: "locomotor", es: "artrosis de cadera", en: "hip osteoarthritis", termino: 'hip osteoarthritis[ti] OR osteoarthritis of the hip[ti] OR "Osteoarthritis, Hip"[majr]', alias: "coxartrosis, dolor de cadera" },
    { id: "codo-de-tenista", capitulo: "locomotor", es: "codo de tenista", en: "lateral epicondylitis", termino: 'lateral epicondyl*[ti] OR tennis elbow[ti] OR "Tennis Elbow"[majr]', alias: "epicondilitis, dolor de codo" },
    { id: "esguince-de-tobillo", capitulo: "locomotor", es: "esguince de tobillo", en: "ankle sprain", termino: 'ankle sprain*[ti] OR ("Ankle Injuries"[majr] AND "Sprains and Strains"[mh])', alias: "torcedura" },
    { id: "fascitis-plantar", capitulo: "locomotor", es: "fascitis plantar", en: "plantar fasciitis", termino: 'plantar fasci*[ti] OR plantar heel pain[ti] OR "Fasciitis, Plantar"[majr]', alias: "dolor de talón, espolón calcáneo, dolor de pie" },
    { id: "osteoporosis", capitulo: "locomotor", es: "osteoporosis", en: "osteoporosis", termino: 'osteoporo*[ti] OR "Osteoporosis"[majr]' },
    { id: "fibromialgia", capitulo: "locomotor", es: "fibromialgia", en: "fibromyalgia", termino: 'fibromyalgia[ti] OR "Fibromyalgia"[majr]' },
    { id: "artritis-reumatoide", capitulo: "locomotor", es: "artritis reumatoide", en: "rheumatoid arthritis", termino: 'rheumatoid arthritis[ti] OR "Arthritis, Rheumatoid"[majr:noexp]' },
    { id: "polimialgia-reumatica", capitulo: "locomotor", es: "polimialgia reumática", en: "polymyalgia rheumatica", termino: 'polymyalgia rheumatica[ti] OR "Polymyalgia Rheumatica"[majr]' },
    { id: "cefalea", capitulo: "neurologico", es: "cefalea", en: "headache", termino: 'headache*[ti] OR "Headache"[majr] OR "Headache Disorders"[majr:noexp]', alias: "dolor de cabeza" },
    { id: "migrana", capitulo: "neurologico", es: "migraña", en: "migraine", termino: 'migraine*[ti] OR "Migraine Disorders"[majr]', alias: "jaqueca, dolor de cabeza" },
    { id: "cefalea-tensional", capitulo: "neurologico", es: "cefalea tensional", en: "tension-type headache", termino: 'tension-type headache*[ti] OR "Tension-Type Headache"[majr]', alias: "dolor de cabeza" },
    { id: "mareo", capitulo: "neurologico", es: "mareo", en: "dizziness", termino: 'dizziness[ti] OR "Dizziness"[majr]', alias: "vértigo, inestabilidad" },
    { id: "enfermedad-de-parkinson", capitulo: "neurologico", es: "enfermedad de Parkinson", en: "Parkinson disease", termino: 'parkinson*[ti] OR "Parkinson Disease"[majr]' },
    { id: "epilepsia", capitulo: "neurologico", es: "epilepsia", en: "epilepsy", termino: 'epilep*[ti] OR "Epilepsy"[majr]' },
    { id: "paralisis-facial", capitulo: "neurologico", es: "parálisis facial", en: "Bell palsy", termino: 'bell\'s palsy[ti] OR bell palsy[ti] OR facial palsy[ti] OR "Bell Palsy"[majr]', alias: "parálisis de Bell" },
    { id: "sindrome-del-tunel-carpiano", capitulo: "neurologico", es: "síndrome del túnel carpiano", en: "carpal tunnel syndrome", termino: 'carpal tunnel[ti] OR "Carpal Tunnel Syndrome"[majr]' },
    { id: "neuropatia-diabetica", capitulo: "neurologico", es: "neuropatía diabética", en: "diabetic neuropathy", termino: 'diabetic neuropath*[ti] OR diabetic peripheral neuropath*[ti] OR "Diabetic Neuropathies"[majr:noexp]' },
    { id: "piernas-inquietas", capitulo: "neurologico", es: "piernas inquietas", en: "restless legs syndrome", termino: 'restless leg*[ti] OR "Restless Legs Syndrome"[majr]' },
    { id: "depresion", capitulo: "psicologico", es: "depresión", en: "depression", termino: 'depression[ti] OR depressive disorder*[ti] OR "Depressive Disorder"[majr] OR "Depression"[majr]', alias: "tristeza" },
    { id: "ansiedad", capitulo: "psicologico", es: "ansiedad", en: "anxiety", termino: 'anxiety[ti] OR "Anxiety Disorders"[majr:noexp] OR "Anxiety"[majr]', alias: "nervios" },
    { id: "insomnio", capitulo: "psicologico", es: "insomnio", en: "insomnia", termino: 'insomnia[ti] OR "Sleep Initiation and Maintenance Disorders"[majr]', alias: "dormir mal, sueño" },
    { id: "demencia", capitulo: "psicologico", es: "demencia", en: "dementia", termino: 'dementia[ti] OR "Dementia"[majr]', alias: "Alzheimer, deterioro cognitivo, pérdida de memoria" },
    { id: "tdah", capitulo: "psicologico", es: "TDAH", en: "attention deficit hyperactivity disorder", termino: 'ADHD[ti] OR attention deficit[ti] OR "Attention Deficit Disorder with Hyperactivity"[majr]', alias: "hiperactividad, déficit de atención" },
    { id: "tabaco-dejar-de-fumar", capitulo: "psicologico", es: "tabaco, dejar de fumar", en: "smoking cessation", termino: 'smoking cessation[ti] OR "Smoking Cessation"[majr]', alias: "tabaquismo" },
    { id: "alcohol-trastorno-por-consumo", capitulo: "psicologico", es: "alcohol, trastorno por consumo", en: "alcohol use disorder", termino: 'alcohol use disorder*[ti] OR alcohol dependence[ti] OR "Alcoholism"[majr]', alias: "alcoholismo" },
    { id: "conducta-suicida", capitulo: "psicologico", es: "conducta suicida", en: "suicidal behavior", termino: 'suicid*[ti] OR "Suicide"[majr]', alias: "suicidio" },
    { id: "trastornos-de-la-conducta-alimentaria", capitulo: "psicologico", es: "trastornos de la conducta alimentaria", en: "eating disorders", termino: 'eating disorder*[ti] OR anorexia nervosa[ti] OR bulimia[ti] OR "Feeding and Eating Disorders"[majr]', alias: "anorexia, bulimia, TCA" },
    { id: "asma", capitulo: "respiratorio", es: "asma", en: "asthma", termino: 'asthma[ti] OR "Asthma"[majr]' },
    { id: "epoc", capitulo: "respiratorio", es: "EPOC", en: "chronic obstructive pulmonary disease", termino: 'chronic obstructive pulmonary disease[ti] OR COPD[ti] OR "Pulmonary Disease, Chronic Obstructive"[majr]', alias: "enfisema, bronquitis crónica" },
    { id: "neumonia-adquirida-en-la-comunidad", capitulo: "respiratorio", es: "neumonía adquirida en la comunidad", en: "community acquired pneumonia", termino: 'community acquired pneumonia[ti] OR "Community-Acquired Pneumonia"[majr] OR ("Pneumonia"[majr] AND "Community-Acquired Infections"[mh])', alias: "NAC" },
    { id: "bronquitis-aguda", capitulo: "respiratorio", es: "bronquitis aguda", en: "acute bronchitis", termino: 'acute bronchitis[ti] OR ("Bronchitis"[majr:noexp] AND "Acute Disease"[mh])', alias: "tos" },
    { id: "bronquiolitis", capitulo: "respiratorio", es: "bronquiolitis", en: "bronchiolitis", termino: '(bronchiolitis[ti] NOT obliterans[ti]) OR "Bronchiolitis"[majr:noexp] OR "Bronchiolitis, Viral"[majr]' },
    { id: "tos-cronica", capitulo: "respiratorio", es: "tos crónica", en: "chronic cough", termino: 'chronic cough[ti] OR "Chronic Cough"[majr] OR ("Cough"[majr] AND "Chronic Disease"[mh])', alias: "tos" },
    { id: "faringitis", capitulo: "respiratorio", es: "faringitis", en: "pharyngitis", termino: 'pharyngitis[ti] OR sore throat[ti] OR tonsillitis[ti] OR "Pharyngitis"[majr]', alias: "dolor de garganta, amigdalitis, anginas" },
    { id: "sinusitis", capitulo: "respiratorio", es: "sinusitis", en: "sinusitis", termino: 'sinusitis[ti] OR rhinosinusitis[ti] OR "Sinusitis"[majr]' },
    { id: "rinitis-alergica", capitulo: "respiratorio", es: "rinitis alérgica", en: "allergic rhinitis", termino: 'allergic rhinitis[ti] OR hay fever[ti] OR "Rhinitis, Allergic"[majr]', alias: "alergia, polen" },
    { id: "resfriado-comun", capitulo: "respiratorio", es: "resfriado común", en: "common cold", termino: 'common cold[ti] OR "Common Cold"[majr]', alias: "catarro" },
    { id: "gripe", capitulo: "respiratorio", es: "gripe", en: "influenza", termino: 'influenza[ti] OR "Influenza, Human"[majr]' },
    { id: "covid-19", capitulo: "respiratorio", es: "COVID-19", en: "COVID-19", termino: 'COVID-19[ti] OR "COVID-19"[majr]' },
    { id: "apnea-obstructiva-del-sueno", capitulo: "respiratorio", es: "apnea obstructiva del sueño", en: "obstructive sleep apnea", termino: 'obstructive sleep apn*[ti] OR OSA[ti] OR "Sleep Apnea, Obstructive"[majr]', alias: "SAHS, AOS, ronquido" },
    { id: "acne", capitulo: "piel", es: "acné", en: "acne vulgaris", termino: 'acne[ti] OR "Acne Vulgaris"[majr]' },
    { id: "dermatitis-atopica", capitulo: "piel", es: "dermatitis atópica", en: "atopic dermatitis", termino: 'atopic dermatitis[ti] OR atopic eczema[ti] OR "Dermatitis, Atopic"[majr]', alias: "eccema, eczema" },
    { id: "dermatitis-seborreica", capitulo: "piel", es: "dermatitis seborreica", en: "seborrheic dermatitis", termino: 'seborrheic dermatitis[ti] OR "Dermatitis, Seborrheic"[majr]' },
    { id: "psoriasis", capitulo: "piel", es: "psoriasis", en: "psoriasis", termino: 'psoriasis[ti] OR "Psoriasis"[majr]' },
    { id: "rosacea", capitulo: "piel", es: "rosácea", en: "rosacea", termino: 'rosacea[ti] OR "Rosacea"[majr]' },
    { id: "urticaria", capitulo: "piel", es: "urticaria", en: "urticaria", termino: 'urticaria[ti] OR "Urticaria"[majr:noexp] OR "Chronic Urticaria"[majr]' },
    { id: "herpes-zoster", capitulo: "piel", es: "herpes zóster", en: "herpes zoster", termino: 'zoster[ti] OR shingles[ti] OR "Herpes Zoster"[majr]', alias: "culebrilla, zona" },
    { id: "onicomicosis", capitulo: "piel", es: "onicomicosis", en: "onychomycosis", termino: 'onychomycosis[ti] OR "Onychomycosis"[majr]', alias: "hongos en las uñas" },
    { id: "tinas", capitulo: "piel", es: "tiñas", en: "tinea", termino: 'tinea[ti] OR dermatophyt*[ti] OR "Tinea"[majr]', alias: "hongos en la piel, pie de atleta" },
    { id: "escabiosis", capitulo: "piel", es: "escabiosis", en: "scabies", termino: 'scabies[ti] OR "Scabies"[majr]', alias: "sarna" },
    { id: "impetigo", capitulo: "piel", es: "impétigo", en: "impetigo", termino: 'impetigo[ti] OR "Impetigo"[majr]' },
    { id: "celulitis", capitulo: "piel", es: "celulitis", en: "cellulitis", termino: '(cellulitis[ti] NOT (orbital[ti] OR dissecting[ti])) OR "Cellulitis"[majr:noexp]' },
    { id: "verrugas", capitulo: "piel", es: "verrugas", en: "warts", termino: '(wart*[ti] NOT (genital[ti] OR anogenital[ti])) OR "Warts"[majr:noexp]' },
    { id: "queratosis-actinica", capitulo: "piel", es: "queratosis actínica", en: "actinic keratosis", termino: 'actinic keratos*[ti] OR "Keratosis, Actinic"[majr]' },
    { id: "melanoma", capitulo: "piel", es: "melanoma", en: "melanoma", termino: 'melanoma[ti] OR "Melanoma"[majr:noexp]' },
    { id: "ulcera-venosa", capitulo: "piel", es: "úlcera venosa", en: "venous leg ulcer", termino: 'venous leg ulcer*[ti] OR venous ulcer*[ti] OR "Varicose Ulcer"[majr]' },
    { id: "ulcera-por-presion", capitulo: "piel", es: "úlcera por presión", en: "pressure ulcer", termino: 'pressure ulcer*[ti] OR pressure injur*[ti] OR "Pressure Ulcer"[majr]', alias: "escara, decúbito" },
    { id: "diabetes-tipo-2", capitulo: "endocrino", es: "diabetes tipo 2", en: "type 2 diabetes", termino: 'type 2 diabetes[ti] OR T2DM[ti] OR "Diabetes Mellitus, Type 2"[majr]', alias: "DM2, diabetes mellitus tipo 2, azúcar" },
    { id: "diabetes-tipo-1", capitulo: "endocrino", es: "diabetes tipo 1", en: "type 1 diabetes", termino: 'type 1 diabetes[ti] OR T1DM[ti] OR "Diabetes Mellitus, Type 1"[majr]', alias: "DM1, diabetes mellitus tipo 1" },
    { id: "prediabetes", capitulo: "endocrino", es: "prediabetes", en: "prediabetes", termino: 'prediabet*[ti] OR "Prediabetic State"[majr]' },
    { id: "obesidad", capitulo: "endocrino", es: "obesidad", en: "obesity", termino: 'obesity[ti] OR "Obesity"[majr]', alias: "sobrepeso, adelgazar" },
    { id: "dislipemia", capitulo: "endocrino", es: "dislipemia", en: "dyslipidemia", termino: 'dyslipid*[ti] OR hypercholesterol*[ti] OR "Dyslipidemias"[majr]', alias: "colesterol, hipercolesterolemia, triglicéridos" },
    { id: "hipotiroidismo", capitulo: "endocrino", es: "hipotiroidismo", en: "hypothyroidism", termino: 'hypothyroid*[ti] OR "Hypothyroidism"[majr]', alias: "tiroides" },
    { id: "hipertiroidismo", capitulo: "endocrino", es: "hipertiroidismo", en: "hyperthyroidism", termino: 'hyperthyroid*[ti] OR "Hyperthyroidism"[majr]', alias: "tiroides" },
    { id: "nodulo-tiroideo", capitulo: "endocrino", es: "nódulo tiroideo", en: "thyroid nodule", termino: 'thyroid nodule*[ti] OR "Thyroid Nodule"[majr]' },
    { id: "gota", capitulo: "endocrino", es: "gota", en: "gout", termino: 'gout[ti] OR "Gout"[majr]', alias: "ácido úrico, hiperuricemia" },
    { id: "deficit-de-vitamina-d", capitulo: "endocrino", es: "déficit de vitamina D", en: "vitamin D deficiency", termino: 'vitamin D deficiency[ti] OR "Vitamin D Deficiency"[majr:noexp]' },
    { id: "infeccion-urinaria", capitulo: "urinario", es: "infección urinaria", en: "urinary tract infection", termino: 'urinary tract infection*[ti] OR "Urinary Tract Infections"[majr:noexp]', alias: "ITU, infección de orina" },
    { id: "cistitis", capitulo: "urinario", es: "cistitis", en: "cystitis", termino: '(cystitis[ti] NOT (interstitial[ti] OR hemorrhagic[ti])) OR "Cystitis"[majr:noexp]', alias: "infección de orina, escozor al orinar" },
    { id: "incontinencia-urinaria", capitulo: "urinario", es: "incontinencia urinaria", en: "urinary incontinence", termino: 'urinary incontinence[ti] OR "Urinary Incontinence"[majr]' },
    { id: "vejiga-hiperactiva", capitulo: "urinario", es: "vejiga hiperactiva", en: "overactive bladder", termino: 'overactive bladder[ti] OR "Urinary Bladder, Overactive"[majr]' },
    { id: "enfermedad-renal-cronica", capitulo: "urinario", es: "enfermedad renal crónica", en: "chronic kidney disease", termino: 'chronic kidney disease[ti] OR CKD[ti] OR "Renal Insufficiency, Chronic"[majr:noexp]', alias: "ERC, insuficiencia renal" },
    { id: "colico-renal", capitulo: "urinario", es: "cólico renal", en: "renal colic", termino: 'renal colic[ti] OR "Renal Colic"[majr]', alias: "litiasis renal, cálculos renales, piedras en el riñón" },
    { id: "hematuria", capitulo: "urinario", es: "hematuria", en: "hematuria", termino: 'hematuria[ti] OR haematuria[ti] OR "Hematuria"[majr]', alias: "sangre en la orina" },
    { id: "anticoncepcion", capitulo: "embarazo", es: "anticoncepción", en: "contraception", termino: 'contracepti*[ti] OR "Contraception"[majr] OR "Contraceptive Agents"[majr]', alias: "anticonceptivos, píldora, DIU" },
    { id: "anticoncepcion-de-urgencia", capitulo: "embarazo", es: "anticoncepción de urgencia", en: "emergency contraception", termino: 'emergency contracepti*[ti] OR "Contraception, Postcoital"[majr]', alias: "píldora del día después" },
    { id: "nauseas-del-embarazo", capitulo: "embarazo", es: "náuseas del embarazo", en: "nausea in pregnancy", termino: '(nausea[ti] AND pregnan*[ti]) OR "Morning Sickness"[majr] OR "Hyperemesis Gravidarum"[majr]' },
    { id: "diabetes-gestacional", capitulo: "embarazo", es: "diabetes gestacional", en: "gestational diabetes", termino: 'gestational diabetes[ti] OR "Diabetes, Gestational"[majr]' },
    { id: "preeclampsia", capitulo: "embarazo", es: "preeclampsia", en: "preeclampsia", termino: 'preeclampsia[ti] OR pre-eclampsia[ti] OR "Pre-Eclampsia"[majr]' },
    { id: "lactancia-materna", capitulo: "embarazo", es: "lactancia materna", en: "breastfeeding", termino: 'breastfeeding[ti] OR "Breast Feeding"[majr]' },
    { id: "mastitis-de-la-lactancia", capitulo: "embarazo", es: "mastitis de la lactancia", en: "lactational mastitis", termino: 'lactation* mastitis[ti] OR ("Mastitis"[majr] AND "Lactation"[mh] NOT animals[mh:noexp])' },
    { id: "depresion-posparto", capitulo: "embarazo", es: "depresión posparto", en: "postpartum depression", termino: 'postpartum depress*[ti] OR postnatal depress*[ti] OR "Depression, Postpartum"[majr]' },
    { id: "menopausia", capitulo: "mujer", es: "menopausia", en: "menopause", termino: 'menopaus*[ti] OR perimenopaus*[ti] OR "Menopause"[majr:noexp] OR "Perimenopause"[majr]', alias: "sofocos, climaterio" },
    { id: "vaginosis-bacteriana", capitulo: "mujer", es: "vaginosis bacteriana", en: "bacterial vaginosis", termino: 'bacterial vaginosis[ti] OR "Vaginosis, Bacterial"[majr]', alias: "vaginitis, flujo vaginal" },
    { id: "candidiasis-vulvovaginal", capitulo: "mujer", es: "candidiasis vulvovaginal", en: "vulvovaginal candidiasis", termino: 'vulvovaginal candidiasis[ti] OR "Candidiasis, Vulvovaginal"[majr]', alias: "vaginitis, hongos vaginales" },
    { id: "sangrado-menstrual-abundante", capitulo: "mujer", es: "sangrado menstrual abundante", en: "heavy menstrual bleeding", termino: 'heavy menstrual bleeding[ti] OR menorrhagia[ti] OR "Menorrhagia"[majr]', alias: "regla abundante, menorragia" },
    { id: "dismenorrea", capitulo: "mujer", es: "dismenorrea", en: "dysmenorrhea", termino: 'dysmenorrh*[ti] OR "Dysmenorrhea"[majr]', alias: "dolor menstrual, dolor de regla" },
    { id: "cribado-del-cancer-de-cuello-de-utero", capitulo: "mujer", es: "cribado del cáncer de cuello de útero", en: "cervical cancer screening", termino: 'cervical cancer screening[ti] OR ("Uterine Cervical Neoplasms"[majr] AND "Early Detection of Cancer"[majr])' },
    { id: "cribado-del-cancer-de-mama", capitulo: "mujer", es: "cribado del cáncer de mama", en: "breast cancer screening", termino: 'breast cancer screening[ti] OR ("Breast Neoplasms"[majr] AND "Early Detection of Cancer"[majr])' },
    { id: "hiperplasia-benigna-de-prostata", capitulo: "hombre", es: "hiperplasia benigna de próstata", en: "benign prostatic hyperplasia", termino: 'prostatic hyperplasia[ti] OR BPH[ti] OR "Prostatic Hyperplasia"[majr]', alias: "HBP, prostatismo" },
    { id: "cancer-de-prostata", capitulo: "hombre", es: "cáncer de próstata", en: "prostate cancer", termino: 'prostate cancer[ti] OR "Prostatic Neoplasms"[majr]' },
    { id: "disfuncion-erectil", capitulo: "hombre", es: "disfunción eréctil", en: "erectile dysfunction", termino: 'erectile dysfunction[ti] OR "Erectile Dysfunction"[majr]', alias: "impotencia" },
    { id: "prostatitis", capitulo: "hombre", es: "prostatitis", en: "prostatitis", termino: 'prostatitis[ti] OR "Prostatitis"[majr]' },
    { id: "violencia-de-pareja", capitulo: "social", es: "violencia de pareja", en: "intimate partner violence", termino: 'partner violence[ti] OR domestic violence[ti] OR "Intimate Partner Violence"[majr]', alias: "violencia de género, malos tratos, maltrato" },
    { id: "soledad", capitulo: "social", es: "soledad", en: "loneliness", termino: 'loneliness[ti] OR "Loneliness"[majr]', alias: "aislamiento social" },
    { id: "sobrecarga-de-las-personas-cuidadoras", capitulo: "social", es: "sobrecarga de las personas cuidadoras", en: "caregiver burden", termino: 'caregiver burden[ti] OR "Caregiver Burden"[majr]' },
    { id: "determinantes-sociales-de-la-salud", capitulo: "social", es: "determinantes sociales de la salud", en: "social determinants of health", termino: 'social determinants[ti] OR "Social Determinants of Health"[majr]' },
    { id: "maltrato-a-personas-mayores", capitulo: "social", es: "maltrato a personas mayores", en: "elder abuse", termino: 'elder abuse[ti] OR "Elder Abuse"[majr]' },
    { id: "continuidad-asistencial", capitulo: "consulta", es: "continuidad asistencial", en: "continuity of care", termino: 'continuity of care[ti] OR "Continuity of Patient Care"[majr:noexp]' },
    { id: "decisiones-compartidas", capitulo: "consulta", es: "decisiones compartidas", en: "shared decision making", termino: 'shared decision*[ti] OR "Decision Making, Shared"[majr]' },
    { id: "desgaste-profesional", capitulo: "consulta", es: "desgaste profesional", en: "burnout", termino: 'burnout[ti] OR "Burnout, Professional"[majr]', alias: "burnout" },
    { id: "comunicacion-con-el-paciente", capitulo: "consulta", es: "comunicación con el paciente", en: "physician-patient communication", termino: 'patient communication[ti] OR ("Physician-Patient Relations"[majr] AND "Communication"[majr])' },
    { id: "telemedicina", capitulo: "consulta", es: "telemedicina", en: "telemedicine", termino: 'telemedicine[ti] OR telehealth[ti] OR "Telemedicine"[majr:noexp]' },
  ],

  conSintaxis: (tema) => /["()[\]*:|]|\b(?:AND|OR|NOT)\b/.test(tema),

  // El tema, como se busca. De la lista, su estrategia. Escrito por el usuario, cada palabra en el título:
  // mencionado en cualquier sitio, trae artículos de otra cosa («gout» con cuidados paliativos daba piensos
  // para aves, 31/12/2026). null si ya lleva operadores o campos: entonces se respeta tal cual.
  estrategia(tema) {
    const propia = this.temas.find((t) => t.en.toLowerCase() === tema.toLowerCase())?.termino;
    if (propia) return propia;
    if (this.conSintaxis(tema)) return null;
    const vacias = new Set(["a", "an", "and", "at", "by", "for", "from", "in", "of", "on", "or", "the", "to", "with"]);
    const palabras = tema.split(/[\s,;/]+/).filter((p) => p && !vacias.has(p.toLowerCase()));
    return palabras.map((p) => p + "[ti]").join(" AND ");
  },
};
