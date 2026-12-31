/**
 * El catálogo de preguntas de buscar-pubmed.html. La ventana está en banco-buscar-pubmed.js.
 *
 *   momentos  preguntas genéricas: sirven para cualquier tema, de la lista o escrito por el usuario. La idea
 *             viene de la taxonomía de preguntas clínicas genéricas de Ely (BMJ 2000;321:429-32, PMID 10938054)
 *   areas     preguntas concretas, por los capítulos de la CIAP-2 (la clasificación de la medicina de familia,
 *             WONCA) y en su orden, que es el de sus letras. «La consulta» va aparte: no es un problema de salud
 *   cruces    otra entrada a las mismas preguntas: por edad
 *   temas     [capítulo, nombre en español, términos en inglés, estrategia]
 *   ejemplos  las que se ofrecen bajo la caja cuando está vacía
 *
 * De cada pregunta: id, texto, termino (solo las concretas), filtros (identificadores de pubmed-filters),
 * fecha (días, un valor de #dateRange), exige (categorías cuyos filtros se unen con Y; las demás, con O),
 * trending, orden («best» si falta; «date» en las de novedades) y alias (palabras para encontrarla).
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
    { id: "general", letra: "A", nombre: "General", preguntas: [
      { id: "fiebre-lactante", texto: "¿Qué reglas ayudan ante un lactante con fiebre sin foco?", termino: '((fever[ti] OR febrile[ti]) AND infant*[ti]) OR ("Fever"[majr] AND "Infant"[mh] AND "Bacterial Infections"[mh])', filtros: ["clinical_rules_sensible"], fecha: "3650" },
      { id: "polifarmacia", texto: "¿Qué consigue la deprescripción en las personas mayores?", termino: 'deprescrib*[ti] OR deprescription*[ti] OR "Deprescriptions"[majr]', filtros: ["metaanalysis", "geriatrics_especifico"], fecha: "1825", contadores: true },
      { id: "caidas", texto: "¿Qué previene las caídas en las personas mayores?", termino: '(falls[ti] AND prevent*[ti]) OR "Accidental Falls/prevention and control"[majr]', filtros: ["metaanalysis", "geriatrics_especifico"], fecha: "1825" },
    ] },
    { id: "sangre", letra: "B", nombre: "Sangre", preguntas: [
      { id: "hierro-alterno", texto: "¿Es mejor tomar el hierro a días alternos?", termino: '(iron[ti] OR "Iron"[majr] OR "Anemia, Iron-Deficiency"[majr]) AND (alternate day*[tiab] OR every other day[tiab])', filtros: ["treatment_especifico"], fecha: "3650" },
      { id: "ferritina", texto: "¿Qué cifra de ferritina indica falta de hierro?", termino: '(ferritin*[ti] OR "Ferritins"[majr]) AND (iron deficien*[ti] OR "Anemia, Iron-Deficiency"[majr])', filtros: ["diagnosis_especifico"], fecha: "3650" },
    ] },
    { id: "digestivo", letra: "D", nombre: "Digestivo", preguntas: [
      { id: "omeprazol-retirar", texto: "¿Cómo retirar el omeprazol en Atención Primaria?", termino: 'proton pump inhibitor*[ti] OR "Proton Pump Inhibitors"[majr]', filtros: ["deprescription", "primary_especifico"], fecha: "3650", contadores: true },
      { id: "helicobacter-guias", texto: "¿Qué dicen las guías sobre Helicobacter pylori?", termino: 'helicobacter pylori[ti] OR "Helicobacter Infections"[majr]', filtros: ["gpc"], fecha: "1825" },
      { id: "sangre-heces", texto: "¿Sirve el test de sangre oculta en heces en pacientes con síntomas?", termino: '(faecal immunochemical[ti] OR fecal immunochemical[ti] OR "Occult Blood"[majr]) AND symptom*[tiab]', filtros: ["primary_especifico"], fecha: "1825" },
      { id: "colon-irritable-dieta", texto: "¿Ayuda la dieta baja en FODMAP en el colon irritable?", termino: '(irritable bowel[ti] OR "Irritable Bowel Syndrome"[majr]) AND (FODMAP*[tiab] OR "FODMAP Diet"[mh])', filtros: ["metaanalysis"], fecha: "1825" },
    ] },
    { id: "ojo", letra: "F", nombre: "Ojo", preguntas: [
      { id: "conjuntivitis-antibiotico", texto: "¿Aportan algo los antibióticos en la conjuntivitis aguda?", termino: '(conjunctivitis[ti] OR "Conjunctivitis, Bacterial"[majr]) AND (antibiotic*[ti] OR "Anti-Bacterial Agents"[majr])', filtros: ["metaanalysis", "primary_especifico"] },
      { id: "ojo-seco", texto: "¿Qué tratamiento alivia más el ojo seco?", termino: 'dry eye*[ti] OR "Dry Eye Syndromes"[majr:noexp]', filtros: ["indirect_comparison"], fecha: "1825" },
    ] },
    { id: "oido", letra: "H", nombre: "Oído", preguntas: [
      { id: "otitis-guias", texto: "¿Qué dicen las guías sobre la otitis media aguda?", termino: 'acute otitis media[ti] OR ("Otitis Media"[majr:noexp] AND "Acute Disease"[mh])', filtros: ["gpc"], fecha: "1825" },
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
      { id: "epoc-guias", texto: "¿Qué dicen las guías sobre la EPOC?", termino: 'COPD[ti] OR chronic obstructive pulmonary disease[ti] OR "Pulmonary Disease, Chronic Obstructive"[majr]', filtros: ["gpc"], fecha: "1825" },
      { id: "asma-demanda", texto: "¿Sirve budesonida-formoterol a demanda en el asma leve?", termino: '(asthma[ti] OR "Asthma"[majr]) AND mild[tiab] AND as needed[tiab] AND (budesonide-formoterol[tiab] OR "Budesonide, Formoterol Fumarate Drug Combination"[mh])', filtros: ["treatment_especifico"], fecha: "3650" },
      { id: "bronquitis-antibiotico", texto: "¿Aportan algo los antibióticos en la bronquitis aguda?", termino: '(acute bronchitis[ti] OR respiratory tract infection*[ti] OR ("Bronchitis"[majr:noexp] AND "Acute Disease"[mh])) AND (antibiotic*[ti] OR "Anti-Bacterial Agents"[majr])', filtros: ["metaanalysis"], fecha: "3650" },
      { id: "neumonia-exploracion", texto: "¿Se puede sospechar una neumonía solo con la clínica?", termino: 'pneumonia[ti] OR "Community-Acquired Pneumonia"[majr] OR ("Pneumonia"[majr:noexp] AND "Community-Acquired Infections"[mh])', filtros: ["clinical_examination", "primary_especifico"], fecha: "3650", contadores: true },
      { id: "faringitis-reglas", texto: "¿Qué regla clínica ayuda a decidir en el dolor de garganta?", termino: 'pharyngitis[ti] OR sore throat[ti] OR "Pharyngitis"[majr:noexp]', filtros: ["clinical_rules_ap"], alias: "faringitis amigdalitis", contadores: true },
      { id: "bronquiolitis-guias", texto: "¿Qué dicen las guías sobre la bronquiolitis?", termino: 'bronchiolitis[ti] OR "Bronchiolitis"[majr:noexp] OR "Bronchiolitis, Viral"[majr]', filtros: ["gpc", "pediatrics"], fecha: "3650" },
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
      { id: "itu-recurrente", texto: "¿Cómo prevenir las infecciones urinarias de repetición?", termino: '(recurrent urinary tract infection*[ti] OR ("Urinary Tract Infections"[majr] AND "Recurrence"[mh])) AND prevent*', filtros: ["metaanalysis"], fecha: "1825" },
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
      { id: "continuidad", texto: "¿Reduce la mortalidad tener siempre el mismo médico?", termino: 'continuity of care[ti] OR ("Continuity of Patient Care"[majr:noexp] AND "Physician-Patient Relations"[mh])', filtros: ["mortality", "primary_especifico"], fecha: "3650", contadores: true },
      { id: "decisiones", texto: "¿Qué dicen las revistas de Atención Primaria sobre las decisiones compartidas?", termino: 'shared decision*[ti] OR "Decision Making, Shared"[majr]', filtros: ["jnl_primary_health_care"], fecha: "365", orden: "date" },
      { id: "desgaste-espana", texto: "¿Qué se ha publicado en España sobre el desgaste profesional en Atención Primaria?", termino: 'burnout[ti] OR "Burnout, Professional"[majr]', filtros: ["primary_especifico", "spanish"], fecha: "3650", exige: ["scope"], orden: "date" },
    ] },
  ],

  cruces: [
    { id: "infancia", nombre: "Infancia", de: ["fiebre-lactante", "bronquiolitis-guias", "otitis-guias", "pantallas", "tdah-adversos"] },
    { id: "mayores", nombre: "Personas mayores", de: ["polifarmacia", "caidas", "ta-mayores", "estatinas-mayores", "diabetes-desintensificar", "benzodiacepinas-retirar", "antipsicoticos-demencia", "soledad", "disnea-opioides"] },
  ],

  ejemplos: ["otitis-guias", "duloxetina-artrosis", "omeprazol-retirar"],

  temas: [
    ["general", "fiebre en la infancia", "childhood fever", '(fever[ti] AND (child*[ti] OR infant*[ti] OR pediatric[ti])) OR ("Fever"[majr] AND ("Child"[mh] OR "Infant"[mh]))'],
    ["general", "cansancio", "fatigue", 'fatigue[ti] OR tiredness[ti] OR "Fatigue"[majr]'],
    ["general", "caídas", "accidental falls", 'falls[ti] OR "Accidental Falls"[majr]'],
    ["general", "dolor crónico", "chronic pain", 'chronic pain[ti] OR "Chronic Pain"[majr]'],
    ["general", "dolor torácico", "chest pain", 'chest pain[ti] OR "Chest Pain"[majr:noexp]'],
    ["general", "síncope", "syncope", 'syncope[ti] OR "Syncope"[majr]'],
    ["general", "multimorbilidad", "multimorbidity", 'multimorbidity[ti] OR "Multimorbidity"[majr]'],
    ["general", "polifarmacia", "polypharmacy", 'polypharmacy[ti] OR "Polypharmacy"[majr]'],
    ["general", "COVID persistente", "long COVID", 'long COVID[ti] OR post-COVID[ti] OR "Post-Acute COVID-19 Syndrome"[majr]'],
    ["general", "mononucleosis infecciosa", "infectious mononucleosis", 'infectious mononucleosis[ti] OR "Infectious Mononucleosis"[majr]'],
    ["general", "anafilaxia", "anaphylaxis", 'anaphyla*[ti] OR "Anaphylaxis"[majr]'],
    ["sangre", "anemia ferropénica", "iron deficiency anemia", 'iron deficiency[ti] OR "Anemia, Iron-Deficiency"[majr]'],
    ["sangre", "déficit de vitamina B12", "vitamin B12 deficiency", 'vitamin B12 deficiency[ti] OR "Vitamin B 12 Deficiency"[majr]'],
    ["sangre", "adenopatías", "lymphadenopathy", 'lymphadenopathy[ti] OR "Lymphadenopathy"[majr]'],
    ["sangre", "gammapatía monoclonal", "monoclonal gammopathy", 'monoclonal gammopathy[ti] OR MGUS[ti] OR "Monoclonal Gammopathy of Undetermined Significance"[majr]'],
    ["sangre", "infección por VIH", "HIV infection", 'HIV[ti] OR "HIV Infections"[majr]'],
    ["digestivo", "dolor abdominal", "abdominal pain", 'abdominal pain[ti] OR "Abdominal Pain"[majr]'],
    ["digestivo", "dispepsia", "dyspepsia", 'dyspepsia[ti] OR "Dyspepsia"[majr]'],
    ["digestivo", "reflujo gastroesofágico", "gastroesophageal reflux", 'gastroesophageal reflux[ti] OR GERD[ti] OR "Gastroesophageal Reflux"[majr]'],
    ["digestivo", "Helicobacter pylori", "Helicobacter pylori infection", 'helicobacter pylori[ti] OR "Helicobacter Infections"[majr]'],
    ["digestivo", "colon irritable", "irritable bowel syndrome", 'irritable bowel[ti] OR "Irritable Bowel Syndrome"[majr]'],
    ["digestivo", "estreñimiento", "constipation", 'constipation[ti] OR "Constipation"[majr]'],
    ["digestivo", "gastroenteritis aguda", "acute gastroenteritis", 'acute gastroenteritis[ti] OR ("Gastroenteritis"[majr:noexp] AND "Acute Disease"[mh])'],
    ["digestivo", "diverticulitis", "diverticulitis", 'diverticulitis[ti] OR "Diverticulitis"[majr]'],
    ["digestivo", "enfermedad celiaca", "celiac disease", 'celiac disease[ti] OR coeliac disease[ti] OR "Celiac Disease"[majr]'],
    ["digestivo", "hígado graso", "fatty liver disease", 'fatty liver[ti] OR steatotic liver[ti] OR "Non-alcoholic Fatty Liver Disease"[majr]'],
    ["digestivo", "cribado del cáncer colorrectal", "colorectal cancer screening", '(colorectal cancer[ti] AND screening[ti]) OR ("Colorectal Neoplasms"[majr] AND "Early Detection of Cancer"[majr])'],
    ["digestivo", "fisura anal", "anal fissure", 'anal fissure*[ti] OR "Fissure in Ano"[majr]'],
    ["ojo", "conjuntivitis", "conjunctivitis", 'conjunctivitis[ti] OR "Conjunctivitis"[majr]'],
    ["ojo", "ojo seco", "dry eye", 'dry eye*[ti] OR "Dry Eye Syndromes"[majr:noexp]'],
    ["ojo", "blefaritis", "blepharitis", 'blepharitis[ti] OR "Blepharitis"[majr]'],
    ["ojo", "glaucoma", "glaucoma", 'glaucoma[ti] OR "Glaucoma"[majr]'],
    ["ojo", "degeneración macular", "macular degeneration", 'macular degeneration[ti] OR "Macular Degeneration"[majr]'],
    ["ojo", "retinopatía diabética", "diabetic retinopathy", 'diabetic retinopathy[ti] OR "Diabetic Retinopathy"[majr]'],
    ["oido", "otitis media aguda", "acute otitis media", 'acute otitis media[ti] OR ("Otitis Media"[majr:noexp] AND "Acute Disease"[mh])'],
    ["oido", "otitis media con derrame", "otitis media with effusion", 'otitis media with effusion[ti] OR "Otitis Media with Effusion"[majr]'],
    ["oido", "otitis externa", "otitis externa", 'otitis externa[ti] OR "Otitis Externa"[majr]'],
    ["oido", "tapón de cerumen", "cerumen impaction", 'cerumen[ti] OR earwax[ti] OR "Cerumen"[majr]'],
    ["oido", "acúfenos", "tinnitus", 'tinnitus[ti] OR "Tinnitus"[majr]'],
    ["oido", "pérdida de audición", "hearing loss", 'hearing loss[ti] OR "Hearing Loss"[majr]'],
    ["oido", "vértigo", "vertigo", 'vertigo[ti] OR "Vertigo"[majr]'],
    ["circulatorio", "hipertensión", "hypertension", '(hypertension[ti] NOT (pulmonary[ti] OR portal[ti] OR intracranial[ti] OR ocular[ti])) OR "Hypertension"[majr:noexp]'],
    ["circulatorio", "insuficiencia cardiaca", "heart failure", 'heart failure[ti] OR "Heart Failure"[majr]'],
    ["circulatorio", "fibrilación auricular", "atrial fibrillation", 'atrial fibrillation[ti] OR "Atrial Fibrillation"[majr]'],
    ["circulatorio", "cardiopatía isquémica", "coronary artery disease", 'coronary artery disease[ti] OR angina[ti] OR "Coronary Artery Disease"[majr] OR "Angina, Stable"[majr]'],
    ["circulatorio", "ictus", "stroke", 'stroke[ti] OR "Stroke"[majr]'],
    ["circulatorio", "enfermedad arterial periférica", "peripheral arterial disease", 'peripheral arter* disease[ti] OR "Peripheral Arterial Disease"[majr]'],
    ["circulatorio", "trombosis venosa profunda", "deep vein thrombosis", 'deep vein thrombosis[ti] OR deep venous thrombosis[ti] OR DVT[ti] OR ("Venous Thrombosis"[majr:noexp] NOT (cerebral[ti] OR portal[ti] OR splanchnic[ti] OR superficial[ti]))'],
    ["circulatorio", "embolia pulmonar", "pulmonary embolism", 'pulmonary embolism[ti] OR "Pulmonary Embolism"[majr]'],
    ["circulatorio", "hipotensión ortostática", "orthostatic hypotension", 'orthostatic hypotension[ti] OR "Hypotension, Orthostatic"[majr]'],
    ["circulatorio", "varices", "varicose veins", 'varicose vein*[ti] OR chronic venous insufficiency[ti] OR "Varicose Veins"[majr:noexp]'],
    ["circulatorio", "hemorroides", "hemorrhoids", 'hemorrhoid*[ti] OR haemorrhoid*[ti] OR "Hemorrhoids"[majr]'],
    ["locomotor", "lumbalgia", "low back pain", 'low back pain[ti] OR "Low Back Pain"[majr]'],
    ["locomotor", "cervicalgia", "neck pain", 'neck pain[ti] OR "Neck Pain"[majr]'],
    ["locomotor", "dolor de hombro", "shoulder pain", 'shoulder pain[ti] OR "Shoulder Pain"[majr] OR "Shoulder Impingement Syndrome"[majr]'],
    ["locomotor", "artrosis de rodilla", "knee osteoarthritis", 'knee osteoarthritis[ti] OR osteoarthritis of the knee[ti] OR "Osteoarthritis, Knee"[majr]'],
    ["locomotor", "artrosis de cadera", "hip osteoarthritis", 'hip osteoarthritis[ti] OR osteoarthritis of the hip[ti] OR "Osteoarthritis, Hip"[majr]'],
    ["locomotor", "codo de tenista", "lateral epicondylitis", 'lateral epicondyl*[ti] OR tennis elbow[ti] OR "Tennis Elbow"[majr]'],
    ["locomotor", "esguince de tobillo", "ankle sprain", 'ankle sprain*[ti] OR ("Ankle Injuries"[majr] AND "Sprains and Strains"[mh])'],
    ["locomotor", "fascitis plantar", "plantar fasciitis", 'plantar fasci*[ti] OR plantar heel pain[ti] OR "Fasciitis, Plantar"[majr]'],
    ["locomotor", "osteoporosis", "osteoporosis", 'osteoporo*[ti] OR "Osteoporosis"[majr]'],
    ["locomotor", "fibromialgia", "fibromyalgia", 'fibromyalgia[ti] OR "Fibromyalgia"[majr]'],
    ["locomotor", "artritis reumatoide", "rheumatoid arthritis", 'rheumatoid arthritis[ti] OR "Arthritis, Rheumatoid"[majr:noexp]'],
    ["locomotor", "polimialgia reumática", "polymyalgia rheumatica", 'polymyalgia rheumatica[ti] OR "Polymyalgia Rheumatica"[majr]'],
    ["neurologico", "cefalea", "headache", 'headache*[ti] OR "Headache"[majr] OR "Headache Disorders"[majr:noexp]'],
    ["neurologico", "migraña", "migraine", 'migraine*[ti] OR "Migraine Disorders"[majr]'],
    ["neurologico", "cefalea tensional", "tension-type headache", 'tension-type headache*[ti] OR "Tension-Type Headache"[majr]'],
    ["neurologico", "mareo", "dizziness", 'dizziness[ti] OR "Dizziness"[majr]'],
    ["neurologico", "enfermedad de Parkinson", "Parkinson disease", 'parkinson*[ti] OR "Parkinson Disease"[majr]'],
    ["neurologico", "epilepsia", "epilepsy", 'epilep*[ti] OR "Epilepsy"[majr]'],
    ["neurologico", "parálisis facial", "Bell palsy", 'bell\'s palsy[ti] OR bell palsy[ti] OR facial palsy[ti] OR "Bell Palsy"[majr]'],
    ["neurologico", "síndrome del túnel carpiano", "carpal tunnel syndrome", 'carpal tunnel[ti] OR "Carpal Tunnel Syndrome"[majr]'],
    ["neurologico", "neuropatía diabética", "diabetic neuropathy", 'diabetic neuropath*[ti] OR diabetic peripheral neuropath*[ti] OR "Diabetic Neuropathies"[majr:noexp]'],
    ["neurologico", "piernas inquietas", "restless legs syndrome", 'restless leg*[ti] OR "Restless Legs Syndrome"[majr]'],
    ["psicologico", "depresión", "depression", 'depression[ti] OR depressive disorder*[ti] OR "Depressive Disorder"[majr] OR "Depression"[majr]'],
    ["psicologico", "ansiedad", "anxiety", 'anxiety[ti] OR "Anxiety Disorders"[majr:noexp] OR "Anxiety"[majr]'],
    ["psicologico", "insomnio", "insomnia", 'insomnia[ti] OR "Sleep Initiation and Maintenance Disorders"[majr]'],
    ["psicologico", "demencia", "dementia", 'dementia[ti] OR "Dementia"[majr]'],
    ["psicologico", "TDAH", "attention deficit hyperactivity disorder", 'ADHD[ti] OR attention deficit[ti] OR "Attention Deficit Disorder with Hyperactivity"[majr]'],
    ["psicologico", "tabaco, dejar de fumar", "smoking cessation", 'smoking cessation[ti] OR "Smoking Cessation"[majr]'],
    ["psicologico", "alcohol, trastorno por consumo", "alcohol use disorder", 'alcohol use disorder*[ti] OR alcohol dependence[ti] OR "Alcoholism"[majr]'],
    ["psicologico", "conducta suicida", "suicidal behavior", 'suicid*[ti] OR "Suicide"[majr]'],
    ["psicologico", "trastornos de la conducta alimentaria", "eating disorders", 'eating disorder*[ti] OR anorexia nervosa[ti] OR bulimia[ti] OR "Feeding and Eating Disorders"[majr]'],
    ["respiratorio", "asma", "asthma", 'asthma[ti] OR "Asthma"[majr]'],
    ["respiratorio", "EPOC", "chronic obstructive pulmonary disease", 'chronic obstructive pulmonary disease[ti] OR COPD[ti] OR "Pulmonary Disease, Chronic Obstructive"[majr]'],
    ["respiratorio", "neumonía adquirida en la comunidad", "community acquired pneumonia", 'community acquired pneumonia[ti] OR "Community-Acquired Pneumonia"[majr] OR ("Pneumonia"[majr] AND "Community-Acquired Infections"[mh])'],
    ["respiratorio", "bronquitis aguda", "acute bronchitis", 'acute bronchitis[ti] OR ("Bronchitis"[majr:noexp] AND "Acute Disease"[mh])'],
    ["respiratorio", "bronquiolitis", "bronchiolitis", '(bronchiolitis[ti] NOT obliterans[ti]) OR "Bronchiolitis"[majr:noexp] OR "Bronchiolitis, Viral"[majr]'],
    ["respiratorio", "tos crónica", "chronic cough", 'chronic cough[ti] OR "Chronic Cough"[majr] OR ("Cough"[majr] AND "Chronic Disease"[mh])'],
    ["respiratorio", "faringitis", "pharyngitis", 'pharyngitis[ti] OR sore throat[ti] OR tonsillitis[ti] OR "Pharyngitis"[majr]'],
    ["respiratorio", "sinusitis", "sinusitis", 'sinusitis[ti] OR rhinosinusitis[ti] OR "Sinusitis"[majr]'],
    ["respiratorio", "rinitis alérgica", "allergic rhinitis", 'allergic rhinitis[ti] OR hay fever[ti] OR "Rhinitis, Allergic"[majr]'],
    ["respiratorio", "resfriado común", "common cold", 'common cold[ti] OR "Common Cold"[majr]'],
    ["respiratorio", "gripe", "influenza", 'influenza[ti] OR "Influenza, Human"[majr]'],
    ["respiratorio", "COVID-19", "COVID-19", 'COVID-19[ti] OR "COVID-19"[majr]'],
    ["respiratorio", "apnea del sueño", "obstructive sleep apnea", 'sleep apnea[ti] OR sleep apnoea[ti] OR "Sleep Apnea, Obstructive"[majr]'],
    ["piel", "acné", "acne vulgaris", 'acne[ti] OR "Acne Vulgaris"[majr]'],
    ["piel", "dermatitis atópica", "atopic dermatitis", 'atopic dermatitis[ti] OR atopic eczema[ti] OR "Dermatitis, Atopic"[majr]'],
    ["piel", "dermatitis seborreica", "seborrheic dermatitis", 'seborrheic dermatitis[ti] OR "Dermatitis, Seborrheic"[majr]'],
    ["piel", "psoriasis", "psoriasis", 'psoriasis[ti] OR "Psoriasis"[majr]'],
    ["piel", "rosácea", "rosacea", 'rosacea[ti] OR "Rosacea"[majr]'],
    ["piel", "urticaria", "urticaria", 'urticaria[ti] OR "Urticaria"[majr:noexp] OR "Chronic Urticaria"[majr]'],
    ["piel", "herpes zóster", "herpes zoster", 'zoster[ti] OR shingles[ti] OR "Herpes Zoster"[majr]'],
    ["piel", "onicomicosis", "onychomycosis", 'onychomycosis[ti] OR "Onychomycosis"[majr]'],
    ["piel", "tiñas", "tinea", 'tinea[ti] OR dermatophyt*[ti] OR "Tinea"[majr]'],
    ["piel", "escabiosis", "scabies", 'scabies[ti] OR "Scabies"[majr]'],
    ["piel", "impétigo", "impetigo", 'impetigo[ti] OR "Impetigo"[majr]'],
    ["piel", "celulitis", "cellulitis", '(cellulitis[ti] NOT (orbital[ti] OR dissecting[ti])) OR "Cellulitis"[majr:noexp]'],
    ["piel", "verrugas", "warts", '(wart*[ti] NOT (genital[ti] OR anogenital[ti])) OR "Warts"[majr:noexp]'],
    ["piel", "queratosis actínica", "actinic keratosis", 'actinic keratos*[ti] OR "Keratosis, Actinic"[majr]'],
    ["piel", "melanoma", "melanoma", 'melanoma[ti] OR "Melanoma"[majr:noexp]'],
    ["piel", "úlcera venosa", "venous leg ulcer", 'venous leg ulcer*[ti] OR venous ulcer*[ti] OR "Varicose Ulcer"[majr]'],
    ["piel", "úlcera por presión", "pressure ulcer", 'pressure ulcer*[ti] OR pressure injur*[ti] OR "Pressure Ulcer"[majr]'],
    ["endocrino", "diabetes tipo 2", "type 2 diabetes", 'type 2 diabetes[ti] OR T2DM[ti] OR "Diabetes Mellitus, Type 2"[majr]'],
    ["endocrino", "prediabetes", "prediabetes", 'prediabet*[ti] OR "Prediabetic State"[majr]'],
    ["endocrino", "obesidad", "obesity", 'obesity[ti] OR "Obesity"[majr]'],
    ["endocrino", "dislipemia", "dyslipidemia", 'dyslipid*[ti] OR hypercholesterol*[ti] OR "Dyslipidemias"[majr]'],
    ["endocrino", "hipotiroidismo", "hypothyroidism", 'hypothyroid*[ti] OR "Hypothyroidism"[majr]'],
    ["endocrino", "hipertiroidismo", "hyperthyroidism", 'hyperthyroid*[ti] OR "Hyperthyroidism"[majr]'],
    ["endocrino", "nódulo tiroideo", "thyroid nodule", 'thyroid nodule*[ti] OR "Thyroid Nodule"[majr]'],
    ["endocrino", "gota", "gout", 'gout[ti] OR "Gout"[majr]'],
    ["endocrino", "déficit de vitamina D", "vitamin D deficiency", 'vitamin D deficiency[ti] OR "Vitamin D Deficiency"[majr:noexp]'],
    ["urinario", "infección urinaria", "urinary tract infection", 'urinary tract infection*[ti] OR "Urinary Tract Infections"[majr:noexp]'],
    ["urinario", "cistitis", "cystitis", '(cystitis[ti] NOT (interstitial[ti] OR hemorrhagic[ti])) OR "Cystitis"[majr:noexp]'],
    ["urinario", "incontinencia urinaria", "urinary incontinence", 'urinary incontinence[ti] OR "Urinary Incontinence"[majr]'],
    ["urinario", "vejiga hiperactiva", "overactive bladder", 'overactive bladder[ti] OR "Urinary Bladder, Overactive"[majr]'],
    ["urinario", "enfermedad renal crónica", "chronic kidney disease", 'chronic kidney disease[ti] OR CKD[ti] OR "Renal Insufficiency, Chronic"[majr:noexp]'],
    ["urinario", "cólico renal", "renal colic", 'renal colic[ti] OR "Renal Colic"[majr]'],
    ["urinario", "hematuria", "hematuria", 'hematuria[ti] OR haematuria[ti] OR "Hematuria"[majr]'],
    ["embarazo", "anticoncepción", "contraception", 'contracepti*[ti] OR "Contraception"[majr] OR "Contraceptive Agents"[majr]'],
    ["embarazo", "anticoncepción de urgencia", "emergency contraception", 'emergency contracepti*[ti] OR "Contraception, Postcoital"[majr]'],
    ["embarazo", "náuseas del embarazo", "nausea in pregnancy", '(nausea[ti] AND pregnan*[ti]) OR "Morning Sickness"[majr] OR "Hyperemesis Gravidarum"[majr]'],
    ["embarazo", "diabetes gestacional", "gestational diabetes", 'gestational diabetes[ti] OR "Diabetes, Gestational"[majr]'],
    ["embarazo", "preeclampsia", "preeclampsia", 'preeclampsia[ti] OR pre-eclampsia[ti] OR "Pre-Eclampsia"[majr]'],
    ["embarazo", "lactancia materna", "breastfeeding", 'breastfeeding[ti] OR "Breast Feeding"[majr]'],
    ["embarazo", "mastitis de la lactancia", "lactational mastitis", 'lactation* mastitis[ti] OR ("Mastitis"[majr] AND "Lactation"[mh] NOT animals[mh:noexp])'],
    ["embarazo", "depresión posparto", "postpartum depression", 'postpartum depress*[ti] OR postnatal depress*[ti] OR "Depression, Postpartum"[majr]'],
    ["mujer", "menopausia", "menopause", 'menopaus*[ti] OR perimenopaus*[ti] OR "Menopause"[majr:noexp] OR "Perimenopause"[majr]'],
    ["mujer", "vaginosis bacteriana", "bacterial vaginosis", 'bacterial vaginosis[ti] OR "Vaginosis, Bacterial"[majr]'],
    ["mujer", "candidiasis vulvovaginal", "vulvovaginal candidiasis", 'vulvovaginal candidiasis[ti] OR "Candidiasis, Vulvovaginal"[majr]'],
    ["mujer", "sangrado menstrual abundante", "heavy menstrual bleeding", 'heavy menstrual bleeding[ti] OR menorrhagia[ti] OR "Menorrhagia"[majr]'],
    ["mujer", "dismenorrea", "dysmenorrhea", 'dysmenorrh*[ti] OR "Dysmenorrhea"[majr]'],
    ["mujer", "cribado del cáncer de cuello de útero", "cervical cancer screening", 'cervical cancer screening[ti] OR ("Uterine Cervical Neoplasms"[majr] AND "Early Detection of Cancer"[majr])'],
    ["mujer", "cribado del cáncer de mama", "breast cancer screening", 'breast cancer screening[ti] OR ("Breast Neoplasms"[majr] AND "Early Detection of Cancer"[majr])'],
    ["hombre", "hiperplasia benigna de próstata", "benign prostatic hyperplasia", 'prostatic hyperplasia[ti] OR BPH[ti] OR "Prostatic Hyperplasia"[majr]'],
    ["hombre", "cáncer de próstata", "prostate cancer", 'prostate cancer[ti] OR "Prostatic Neoplasms"[majr]'],
    ["hombre", "disfunción eréctil", "erectile dysfunction", 'erectile dysfunction[ti] OR "Erectile Dysfunction"[majr]'],
    ["hombre", "prostatitis", "prostatitis", 'prostatitis[ti] OR "Prostatitis"[majr]'],
    ["social", "violencia de pareja", "intimate partner violence", 'partner violence[ti] OR domestic violence[ti] OR "Intimate Partner Violence"[majr]'],
    ["social", "soledad", "loneliness", 'loneliness[ti] OR "Loneliness"[majr]'],
    ["social", "sobrecarga de las personas cuidadoras", "caregiver burden", 'caregiver burden[ti] OR "Caregiver Burden"[majr]'],
    ["social", "determinantes sociales de la salud", "social determinants of health", 'social determinants[ti] OR "Social Determinants of Health"[majr]'],
    ["social", "maltrato a personas mayores", "elder abuse", 'elder abuse[ti] OR "Elder Abuse"[majr]'],
    ["consulta", "continuidad asistencial", "continuity of care", 'continuity of care[ti] OR "Continuity of Patient Care"[majr:noexp]'],
    ["consulta", "decisiones compartidas", "shared decision making", 'shared decision*[ti] OR "Decision Making, Shared"[majr]'],
    ["consulta", "desgaste profesional", "burnout", 'burnout[ti] OR "Burnout, Professional"[majr]'],
    ["consulta", "comunicación con el paciente", "physician-patient communication", 'patient communication[ti] OR ("Physician-Patient Relations"[majr] AND "Communication"[majr])'],
    ["consulta", "telemedicina", "telemedicine", 'telemedicine[ti] OR telehealth[ti] OR "Telemedicine"[majr:noexp]'],
  ],

  // El tema, como se busca. De la lista, su estrategia. Escrito por el usuario, cada palabra en el título:
  // mencionado en cualquier sitio, trae artículos de otra cosa («gout» con cuidados paliativos daba piensos
  // para aves, 31/12/2026). null si ya lleva operadores o campos: entonces se respeta tal cual.
  estrategia(tema) {
    const propia = this.temas.find(([, , en]) => en.toLowerCase() === tema.toLowerCase())?.[3];
    if (propia) return propia;
    if (/["()[\]*:|]|\b(?:AND|OR|NOT)\b/.test(tema)) return null;
    const vacias = new Set(["a", "an", "and", "at", "by", "for", "from", "in", "of", "on", "or", "the", "to", "with"]);
    const palabras = tema.split(/[\s,;/]+/).filter((p) => p && !vacias.has(p.toLowerCase()));
    return palabras.map((p) => p + "[ti]").join(" AND ");
  },
};
