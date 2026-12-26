#!/usr/bin/env node
/**
 * MedCheck — la selección EFECTIVA de cada entrada corregida en R1, presentación a presentación.
 *
 * POR QUÉ EXISTE (R1 de la revisión de Codex, 22/11/2026). El banco de omisiones comprueba que un
 * ATC está en la lista de la entrada (`startsWith`), y eso no basta: el ATC5 monocomponente no
 * garantiza que todas sus formas y dosis tengan la indicación. De las 23 presentaciones
 * comercializadas de levonorgestrel/etinilestradiol solo Microgynon tiene la endometriosis; de las
 * 15 de progesterona, solo 4 la menopausia; Anafranil inyectable y 75 mg LP no tienen la enuresis,
 * y Octostim (desmopresina) es para la hemofilia.
 *
 * Aquí la búsqueda es la REAL (`_executeIndicationSearch` con la entrada de la ontología del repo,
 * incluida su criba 4.1 y su `atcScope`) y la red es un CIMA simulado con los nregistro y los
 * textos 4.1 leídos el 22/11/2026 (prototipos-ontologia-2026-11-22/salidas/seleccion-*.json). Para
 * cada entrada fija qué presentaciones ENTRAN, cuáles SALEN, cuáles entran SIN VERIFICAR (sin ficha
 * segmentada) y cuáles entran SIN LEER su ficha porque están fuera del alcance de la criba.
 *
 * Si la ficha de alguno cambia en CIMA, este banco no se entera: fija la selección dada una 4.1, no
 * la 4.1. Eso es trabajo de la búsqueda inversa y de la reconciliación.
 *
 * Uso: node scripts/medcheck-test-ontologia-seleccion.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const apiSrc = readFileSync(join(ROOT, 'assets/js/cima-api.js'), 'utf8');
const terms = JSON.parse(readFileSync(join(ROOT, 'assets/data/clinical-ontology.json'), 'utf8')).terms;

let fallos = 0;
const ok = (nombre, cond, detalle) => {
    if (cond) console.log(`✓ ${nombre}`);
    else { fallos += 1; console.log(`✗ ${nombre}${detalle !== undefined ? ` — ${detalle}` : ''}`); }
};

// [nregistro, ATC5, nombre, comienzo o fragmento de su 4.1 (null = CIMA no la tiene segmentada)]
const FICHAS = [
    ["55962", "A01AB09", "DAKTARIN 20 MG/G GEL ORAL", "Indicaciones terapéuticas Daktarin está indicado en el tratamiento de la candidiasis orofaríngea y esofágica en adultos, niños y lactantes de 4 "],
    ["40537", "M01AB01", "INACID 25 mg CAPSULAS DURAS", "artritis anquilosante y osteoartritis. Tratamiento sintomático del ataque agudo de gota. Tratamiento sintomático de procesos musculoesqueléticos ag"],
    ["58356", "M01AB01", "INACID RETARD 75 mg CAPSULAS DURAS DE LIBERACIÓN PROLONGADA", "Indicaciones terapéuticas Tratamiento de los estadíos activos en enfermedades reumáticas crónicas inflamatorias tales como: artritis reumatoide, espondilitis an"],
    ["55005", "M01AB05", "VOLTAREN 50 mg COMPRIMIDOS GASTRORRESISTENTES", "trosis. - Reumatismo extraarticular. - Tratamiento sintomático del ataque agudo de gota. - Tratamiento sintomático de la dismenorrea primaria. - Tr"],
    ["61440", "M01AB05", "DOLO-VOLTAREN 46,5 MG COMPRIMIDOS DISPERSABLES", "Indicaciones terapéuticas Como tratamiento de corta duración de afecciones agudas inflamatorias y dolorosas, postraumáticas y postoperatorias."],
    ["54246", "M01AE02", "LUNDIRAN 250 mg Cápsulas duras", ". Tratamiento sintomático de la artritis reumatoide, artrosis, episodios agudos de gota y espondilitis anquilosante. Alivio de la sintomatología en"],
    ["83348", "M01AE02", "ACTROMADOL 660 MG COMPRIMIDOS DE LIBERACIÓN MODIFICADA", "Indicaciones terapéuticas Actromadol está indicado para el alivio sintomático de los dolores ocasionales leves o moderados, como dolores de cabeza, dentales, me"],
    ["54445", "M01AE03", "FASTUM 50 MG CÁPSULAS DURAS", "e: - Artritis reumatoide, artrosis, espondilitis anquilosante, episodios agudos de gota. Dolor agudo de intensidad leve a moderada, tales como dolo"],
    ["109564004", "L04AC08", "ILARIS 150 MG/ML SOLUCION INYECTABLE", "ado para el tratamiento sintomático de pacientes adultos con ataques frecuentes de gota artrítica (al menos 3 ataques en los 12 meses previos) en l"],
    ["43559", "B05BC01", "OSMOFUNDINA 10% SOLUCIÓN PARA PERFUSION", "r la excreción urinaria de sustancias tóxicas. Soporte de terapia sistémica del glaucoma agudo."],
    ["69695", "B05BC01", "HIDROFUNDIN FISIOLOGICO SOLUCION PARA PERFUSION", "Indicaciones terapéuticas Terapia de hidratación intravenosa de pacientes sometidos a cisplatino en casos de diuresis forzada y cuando la dosis de cisplatino es"],
    ["42568", "B05BC01", "MANITOL MEIN 10% solución para perfusión", null],
    ["40366", "N06AA02", "TOFRANIL 10 mg COMPRIMIDOS RECUBIERTOS", "ticas Adultos Depresión. Crisis de Ansiedad Dolor Crónico Población pediátrica: Enuresis nocturna (en mayores de 5 años de edad donde las terapias a"],
    ["44656", "N06AA04", "ANAFRANIL 25 MG COMPRIMIDOS RECUBIERTOS", "a con crisis de cataplejía. Población pediátrica Trastorno obsesivo-compulsivo. Enuresis nocturna (sólo en pacientes a partir de 5 años y tras exclu"],
    ["57568", "N06AA04", "ANAFRANIL 75 MG COMPRIMIDOS DE LIBERACIÓN PROLONGADA", "Indicaciones terapéuticas Adultos: Depresión de cualquier etiología, sintomatología y gravedad. Trastorno obsesivo-compulsivo. Fobias. Crisis de angustia (panic"],
    ["44657", "N06AA04", "ANAFRANIL 25 MG SOLUCIÓN INYECTABLE Y PARA PERFUSIÓN", "Indicaciones terapéuticas Adultos Depresión de cualquier etiología, sintomatología y gravedad. Trastorno obsesivo-compulsivo. Fobias. Crisis de angustia (panic "],
    ["37130", "N06AA09", "TRYPTIZOL 25 mg COMPRIMIDOS RECUBIERTOS CON PELICULA", "ultos el tratamiento profiláctico de la migraña en adultos el tratamiento de la enuresis noctura en los niños de edad igual o superior a 6 años cuan"],
    ["57185", "G04BD04", "DITROPAN 5 mg COMPRIMIDOS", "idiopática o disfunción neurógena de la vejiga (hiperactividad del detrusor). - enuresis nocturna asociada con hiperactividad del detrusor, junto co"],
    ["03270001", "G04BD04", "KENTERA 3,9 mg/24 HORAS, PARCHE TRANSDERMICO", "Indicaciones terapéuticas Tratamiento sintomático de la incontinencia de urgencia y/o del aumento de la frecuencia y urgencia miccionales que pueden observarse "],
    ["71385", "H01BA02", "DESMOPRESINA TEVA 0,2 mg COMPRIMIDOS EFG", "Indicaciones terapéuticas - Diabetes insípida central - Enuresis nocturna en niños mayores de 5 años. - Tratamiento de nictu"],
    ["62821", "H01BA02", "OCTOSTIM 1,5 mg/ml SOLUCIÓN PARA PULVERIZACIÓN NASAL", "Indicaciones terapéuticas Tratamiento terapéutico de hemorragias y prevención de hemorragias, en pacientes con hemofilia A leve y enfermedad de Von Willebrand ("],
    ["61413", "H01BA02", "MINURIN 4 MICROGRAMOS/ML SOLUCIÓN INYECTABLE", "Indicaciones terapéuticas Minurin solución inyectable está indicado para: Tratamiento de la Diabetes Insípida Central, en particular, cuando la administración p"],
    ["52612", "G03AA07", "MICROGYNON 0,15 mg / 0,03 mg COMPRIMIDOS RECUBIERTOS", "Indicaciones terapéuticas Anticoncepción. Dismenorreas. Endometriosis. Crisis ovulatorias. Anexitis. Reposo ovárico. La decisión "],
    ["65067", "G03AA07", "LOETTE 100/20 microgramos COMPRIMIDOS RECUBIERTOS CON PELICULA", "Indicaciones terapéuticas Anticoncepción oral."],
    ["52574", "G03AA07", "OVOPLEX 0,15 MG/0,030 MG COMPRIMIDOS RECUBIERTOS", "Indicaciones terapéuticas Anticoncepción por vía oral. Trastornos del ciclo menstrual. Reposo ovárico."],
    ["BE091235", "G03AA07", "MICROGYNON 0,15 mg / 0,03 mg COMPRIMIDOS RECUBIERTOS", null],
    ["60814", "G03DA04", "SEIDIGESTAN 100 mg cápsulas blandas", "l ciclo menstrual debidas a trastornos de la ovulación Síndrome premenstrual Premenopausia En la menopausia: como complemento del tratamiento estrogén"],
    ["60879", "G03DA04", "PROGEFFIK 100 mg CAPSULAS BLANDAS", "s del ciclo menstrual por disovulación o anovulación. Síndrome premenstrual. Premenopausia. Menopausia: Complemento del tratamiento estrogénico en muj"],
    ["88298", "G03DA04", "UTROGESTAN 200 MG CAPSULAS VAGINALES BLANDAS", "Indicaciones terapéuticas Utrogestan está indicado en mujeres para: Suplementación de la fase lútea durante el curso de ciclos de técnicas de reproducción asist"],
    ["82250", "G03DA04", "CYCLOGEST 400 MG OVULOS", "Indicaciones terapéuticas Cyclogest está indicado como tratamiento de soporte de la fase lútea en mujeres como parte de un procedimiento de Técnicas de Reproduc"],
    ["78108", "G03DA04", "PROLUTEX 25 MG SOLUCION INYECTABLE", "Indicaciones terapéuticas Prolutex está indicado en adultos para el soporte lúteo como parte de un programa de Tecnología de Reproducción Asistida (TRA) en muje"],
    ["55868", "G03DA04", "DARSTIN 10 mg/g GEL", "Indicaciones terapéuticas Tratamiento específico de la patología mamaria benigna. Mastodinias Tensión mamaria dolorosa aislada o asociada a: Tratamientos contra"],
    ["81213", "V01AA03", "ACARIZAX 12 SQ-HDM LIOFILIZADO SUBLINGUAL", ", persistente, de moderada a severa, a pesar del uso de medicación sintomática. Asma alérgica por ácaros del polvo doméstico, parcialmente contr"],
    ["86402", "V01AA03", "ACTAIR 100 IR & 300 IR COMPRIMIDOS SUBLINGUALES", "Indicaciones terapéuticas Actair está indicado en adolescentes (de 12 a 17 años) y en adultos para el tratamiento de la rinitis con o sin conjuntivitis alérgica"],
    ["58775", "L02AB01", "BOREA 160 mg COMPRIMIDOS", " asociada a neoplasia avanzada. el tratamiento paliativo del cáncer avanzado de mama o endometrio."],
    ["60783", "L02AB01", "MAYGACE ALTAS DOSIS 40 mg/ml SUSPENSION ORAL", "Indicaciones terapéuticas Maygace Altas Dosis 40 mg/ml suspensión oral está indicado en el tratamiento de la anorexia-caquexia, o una significativa pérdida de p"],
    // 19/12/2026 (sondeo de consultas de AP): dolor neuropático + apósito de lidocaína, fiebre y diabetes tipo 1.
    ["71848", "N01BB02", "VERSATIS 700 MG APOSITO ADHESIVO MEDICAMENTOSO", "Versatis está indicado para el alivio sintomático del dolor neuropático asociado a infección previa por herpes zóster (neuralgia posherpética, NPH) en adultos."],
    ["69207", "N01BB02", "LIDOCAINA NORMON 10 mg/ml SOLUCION INYECTABLE EFG", "Este medicamento está indicado para su uso en anestesia por infiltración, anestesia regional intravenosa, bloqueo de nervios y anestesia epidural."],
    ["34009_382_856_7_3", "N01BB02", "VERSATIS 700 MG APOSITO ADHESIVO MEDICAMENTOSO", null],
    ["49302", "N02BE01", "APIRETAL 100 mg/ml SOLUCION ORAL", "Tratamiento sintomático de la fiebre y dolor de intensidad l"],
    ["52806", "N02BE01", "EFFERALGAN 500 MG CÁPSULAS DURAS", "Este medicamento está indicado para el tratamiento sintomático del dolor ocasional leve o moderado, en adultos y niños a partir de 12 años."],
    ["67939", "M01AE01", "IBUPROFENO (ARGININA) CINFA 600 mg GRANULADO PARA SOLUCION ORAL EFG", "Tratamiento sintomático de la fiebre. Tratamiento del dolor "],
    ["61618", "M01AE01", "NEOBRUFEN RETARD 800 mg COMPRIMIDOS DE LIBERACION PROLONGADA", "En adultos y adolescentes a partir de 12 años, para: Tratamiento sintomático de la artritis reumatoide (incluyendo artritis reumatoide juvenil), espondilitis anquilosante, artrosis y otros procesos reumáticos agudos o crónicos. Tr"],
    ["68435", "M01AE02", "NAPROXENO NORMON 500 mg COMPRIMIDOS EFG", "Alivio de los síntomas y signos de la artritis reumatoide, artrosis, episodios agudos de gota, espondilitis anquilosante, síndromes reumatoides y dismenorrea, así como en aquellas alteraciones musculoesqueléticas que cursan con do"],
    // Algi-Mabo está codificado en CIMA solo hasta N02BB (nivel 4, sin ATC5): por eso la entrada pide N02BB y no N02BB02.
    ["51345", "N02BB", "ALGI-MABO 0,4 G/ML SOLUCIÓN INYECTABLE Y PARA PERFUSIÓN", "Dolor agudo moderado o intenso post-operatorio o post-traumático, de tipo cólico o de origen tumoral. Fiebre alta que no responda a otras medidas terapéuticas incluidos antipiréticos de primera elección."],
    ["14517", "N02BB54", "OPTALIDON 500 MG/75MG SUPOSITORIOS", "Indicado en adultos y adolescentes mayores de 12 años para el alivio sintomático del dolor ocasional leve o moderado."],
    ["63894", "R05X", "FRENADOL JUNIOR GRANULADO PARA SOLUCION ORAL", "Alivio sintomático de los catarros y gripes que cursan con dolor leve o moderado como dolor de cabeza, fiebre, tos improductiva (tos "],
    ["22051", "R05X", "VAPORUB POMADA", "Alivio sintomático de la tos y la congestión nasal existente en el resfriado y la gripe."],
    // Xultophy (A10AE56) no está comercializado hoy: el caso fija que, el día que lo esté, no entra en «diabetes tipo 1».
    ["114947003", "A10AE56", "XULTOPHY 100 U/ML + 3,6 MG/ML SOLUCION INYECTABLE", "Xultophy está indicado en el tratamiento de adultos con diabetes mellitus tipo 2 que no han sido controlados adecuadamente para mejorar el control glucémico, como complemento de la dieta y el ejercicio"],
    // 19/12/2026 (COLA 30 e): Helicobacter, cinetosis, insuficiencia suprarrenal, hiponatremia, caquexia y tricomoniasis.
    ["63983", "A02BC01", "OMEPRAZOL CINFA 20 mg CAPSULAS DURAS GASTRORRESISTENTES EFG", "En combinación con antibióticos apropiados, erradicación de Helicobacter pylori (H. Pylori) en úlceras pépticas. Tratamiento de úlceras gástricas y duodenales a"],
    ["64004", "A02BC01", "GASTROMEL 20 MG CAPSULAS DURAS GASTRORRESISTENTES EFG", "Indicaciones terapéuticas Omeprazol está indicado en adultos para el tratamiento de los síntomas de reflujo (por ejemplo, ardor, regurgitación ácida)."],
    // Importación paralela con número extranjero: CIMA no tiene su ficha segmentada ni la del original.
    ["BE215826", "A02BC05", "NEXIUM MUPS 20 MG COMPRIMIDOS GASTRORRESISTENTES", null],
    ["67639", "J01FA09", "CLARITROMICINA CINFA 500 mg COMPRIMIDOS RECUBIERTOS CON PELICULA EFG", "cobacterium kansasii. Úlcera gástrica y duodenal asociada a Helicobacter pylori. Claritromicina también está indicada en la prevención de las infecciones disemi"],
    ["71852", "J01FA09", "CLARITROMICINA ALTAN 500 mg LIOFILIZADO PARA SOLUCION PARA PERFUSION EFG", "Indicaciones terapéuticas Tratamiento parenteral de las siguientes infecciones causadas por microorganismos sensibles a la claritromicina en adultos y adolescentes (ver s"],
    ["74036", "J01FA09", "CLARITROMICINA UNIDIA KERN PHARMA 500 mg COMPRIMIDOS DE LIBERACION MODIFICADA EFG", "Indicaciones terapéuticas Claritromicina Unidía está indicado en el tratamiento de las siguientes infecciones causadas por microorganismos sensibles en adultos, adolescen"],
    ["67650", "V04CX", "UBTEST 100 mg COMPRIMIDOS RECUBIERTOS CON PELÍCULA", "a el diagnóstico in vivo de la infección gastroduodenal por Helicobacter pylori."],
    ["84708", "V04CX", "ESPIKUR 50 MG COMPRIMIDOS", "vivo de la infección gastroduodenal primaria o residual por Helicobacter pylori."],
    ["60839", "R06AA02", "CINFAMAR 50 mg COMPRIMIDOS RECUBIERTOS", "en la prevención y tratamiento de los síntomas asociados al mareo por locomoción marítima, terrestre o aérea, tales como náuseas, vómitos y/o vértigos para adul"],
    // Normostop cafeína está codificado en CIMA solo hasta R06AA (sin ATC5): por eso la entrada pide R06AA y no R06AA02/R06AA52.
    ["83545", "R06AA", "NORMOSTOP CAFEINA 50 MG/50 MG COMPRIMIDOS RECUBIERTOS CON PELICULA", "ticas Prevención y tratamiento de los síntomas asociados al mareo por locomoción marítima, terrestre o aérea, tales como náuseas, vómitos y/o vértigos, en adult"],
    ["83321", "R06AA09", "DORMIGEN 25 MG COMPRIMIDOS RECUBIERTOS CON PELICULA", "Indicaciones terapéuticas Tratamiento sintomático a corto plazo del insomnio ocasional en mayores de 18 años."],
    ["88756", "R06AA59", "BONJESTA 20 MG/20 MG COMPRIMIDOS DE LIBERACIÓN MODIFICADA", "Indicaciones terapéuticas Este medicamento está indicado para el tratamiento sintomático de las náuseas y vómitos del embarazo (NVP) en mujeres embarazadas ≥ 18 años que "],
    ["24612", "H02AB07", "DACORTIN 5 mg COMPRIMIDOS", " tipo y severidad: Tratamiento sustitutivo en insuficiencia adrenal incluyendo enfermedad de Addison, Insuficiencia pituitaria anterior, condiciones de estrés d"],
    ["32729", "H02AB04", "URBASON 4 mg COMPRIMIDOS", "terapéuticas Tratamiento de sustitución en la insuficiencia adrenal, para reponer la falta de hormonas endógenas. A dosis farmacológicas por su acción antiinfla"],
    ["40628", "H02AB01", "CELESTONE CRONODOSE SUSPENSION INYECTABLE", "Indicaciones terapéuticas Celestone Cronodose está indicado en las afecciones que responden al tratamiento local o sistémico con corticosteroides cuando se requiere un ef"],
    ["73873", "H02AB13", "DEFLAZACORT CINFA 30 mg COMPRIMIDOS EFG", "Indicaciones terapéuticas - Enfermedades reumáticas y del colágeno: tratamiento de las agudizaciones y/o terapia de mantenimiento de la artritis reumatoide y de la artrit"],
    ["73850", "H02AB13", "DEFLAZACORT NORMON 30 mg COMPRIMIDOS EFG", null],
    ["48921", "H02AA02", "ASTONIN 0,1 mg COMPRIMIDOS", "Indicaciones terapéuticas Tratamiento sustitutivo mineralocorticoide en insuficiencias suprarrenales primarias o secundarias, tales como la enfermedad de Addison y la hip"],
    ["09539001", "C03XA01", "SAMSCA 15 mg COMPRIMIDOS", "icas Samsca está indicado en adultos para el tratamiento de hiponatremia secundaria al síndrome de secreción inadecuada de hormona antidiurética (SIHAD)."],
    ["1151000001", "C03XA01", "JINARC 15 mg COMPRIMIDOS", "Indicaciones terapéuticas Jinarc está indicado para ralentizar la progresión del desarrollo de quistes y la insuficiencia renal asociada a poliquistosis renal autosómica "],
    ["67553", "B05XA03", "CLORURO DE SODIO FRESENIUS KABI 5,84% SOLUCION INYECTABLE", "Indicaciones terapéuticas - Tratamiento de la hiponatremia severa de diferentes causas"],
    ["65306", "B05XA03", "VIAFLO CLORURO SODICO 0,9% SOLUCION PARA PERFUSION", "Indicaciones terapéuticas Viaflo Cloruro Sódico 0,9% está indicado para: - Tratamiento de la deshidratación isotónica extracelular. - Tratamiento de la depleción de sodio"],
    ["50671", "N02CX01", "MOSEGOR 0,5 mg/10 ml SOLUCION ORAL", "Indicaciones terapéuticas Anorexias de origen somático o psicógeno en pacientes con bajo peso, como tratamiento complementario"],
    ["35034", "J01XD01", "FLAGYL 250 MG COMPRIMIDOS RECUBIERTOS CON PELICULA", " perfringens y otras bacterias anaerobias. - Afecciones por Trichomonas (uretritis, vaginitis) Deben tenerse en cuenta las recomendaciones oficiales referentes "],
    ["34985", "G01AF01", "FLAGYL 500 mg COMPRIMIDOS VAGINALES", "Indicaciones terapéuticas Afecciones por Trichomonas (uretritis, vaginitis)."],
    ["89284", "G01AF01", "INTIZOL VAGINAL 1.000 MG OVULOS", "Indicaciones terapéuticas Intizol vaginal está indicado para el tratamiento de la vaginosis bacteriana en mujeres adultas. Se deben tener en cuenta las recomendaciones of"],
    ["59662", "J01XD01", "METRONIDAZOL B.BRAUN 5 MG/ML SOLUCIÓN PARA PERFUSIÓN", "Indicaciones terapéuticas Este medicamento es únicamente para uso hospitalario. Este medicamento está indicado para el tratamiento y profilaxis de las infecciones causada"],
    ["52568", "P01AB02", "TRICOLAM COMPRIMIDOS", null],
    // Oftálmicos con corticoide o AINE (26/12/2026): leídas las 283 presentaciones comercializadas de S01 y S03.
    ["40602", "S01BA01", "COLIRCUSI DEXAMETASONA 1 mg/ml colirio en solución", "Indicaciones terapéuticas Colircusí Dexametasona 1 mg/ml colirio en solución está indicado en el tratamiento de las manifestaciones inflamatorias no infecciosas de las afecciones oculares que responden a los corticosteroides, tales como procesos inflamatorios no infecciosos de conjuntiva palpebral y bulbar, córnea y segmento anterior del ojo. Conjuntivitis primaveral y alérgica, episcleritis, escleritis, iritis, ciclitis e iridociclitis."],
    ["42666", "S01BA01", "MAXIDEX 1 MG/ML COLIRIO EN SUSPENSIÓN", "Indicaciones terapéuticas Maxidex 1 mg/ml colirio en suspensión está indicado en el tratamiento de las manifestaciones inflamatorias no infecciosas de las afecciones oculares que responden a los corticosteroides, tales como: Procesos inflamatorios del segmento anterior del ojo: uveítis anterior, iritis, iridociclitis, ciclitis. Enfermedades externas: queratitis punctata superficial, queratitis por Herpes Zoster, coadyuvante en queratoconjuntivitis flictenular, conjuntivitis (primaveral y alérgica). Lesiones de la córnea por cuerpo extraño. Quemaduras térmicas."],
    ["84559", "S01BA01", "DEXAMETASONA POS 1 MG/ML COLIRIO EN SOLUCION", "Indicaciones terapéuticas Para el tratamiento de inflamaciones no infecciosas en los ojos que responden a los corticosteroides, como alergias en los ojos, trastornos inflamatorios de la conjuntiva, inflamaciones de la córnea y del segmento anterior del ojo; irritaciones postoperatorias."],
    ["85484", "S01BA01", "FRIDEX 1 MG/ML COLIRIO EN SOLUCION", "Indicaciones terapéuticas Para el tratamiento de patologías inflamatorias no infecciosas que afectan al segmento anterior del ojo."],
    ["10638001", "S01BA01", "OZURDEX 700 microgramos IMPLANTE INTRAVITREO EN APLICADOR", "Indicaciones terapéuticas OZURDEX está indicado en adultos para el tratamiento de: deterioro de la visión debido a edema macular diabético (EMD) en pacientes pseudofáquicos, en pacientes en los que se considera que presentan una respuesta insuficiente, o en los que no es apropiada la terapia no-corticoidea. edema macular después de una oclusión de rama venosa retiniana (ORVR) u oclusión venosa retiniana central (OVCR) (ver sección 5.1) inflamación del segmento posterior del ojo que se presenta como uveítis no infecciosa."],
    ["76832", "S01BA15", "ILUVIEN 190 MICROGRAMOS IMPLANTE INTRAVITREO EN APLICADOR", "Indicaciones terapéuticas ILUVIEN está indicado para el tratamiento del deterioro visual asociado al edema macular diabético (EMD) crónico, cuando la respuesta a las terapias disponibles se considera insuficiente (ver sección 5.1) . ILUVIEN está indicado para la prevención de la recidiva en uveítis no infecciosa recurrente que afecta el segmento posterior del ojo (ver sección 5.1 )."],
    ["21989", "S01BA02", "OFTALMOLOSA CUSI HIDROCORTISONA 15 MG/G POMADA OFTÁLMICA", "Indicaciones terapéuticas Oftalmolosa Cusí Hidrocortisona está indicado en el tratamiento de procesos alérgicos o alérgico-inflamatorios no infecciosos del polo anterior del ojo; blefaritis no infecciosa, eccema palpebral, iritis, ciclitis e iridociclitis."],
    ["82398", "S01BA02", "SOFTACORT 3,35 MG/ML COLIRIO EN SOLUCION EN ENVASES UNIDOSIS", "Indicaciones terapéuticas Tratamiento de enfermedades conjuntivales alérgicas o inflamatorias no infecciosas leves."],
    ["57606", "S01BA07", "FML 1 mg/ml colirio en suspensión", "Indicaciones terapéuticas FML está indicado para el tratamiento de procesos inflamatorios no infecciosos de las conjuntivas palpebral y bulbar, córnea y segmento anterior del ojo, que responden a corticoesteroides."],
    ["89283", "S01BA04", "MINIMS PREDNISOLONA 5 MG/ML COLIRIO EN SOLUCIÓN EN ENVASE UNIDOSIS", "Indicaciones terapéuticas Afecciones oculares inflamatorias no infectadas en adultos."],
    ["77503", "S01BC03", "DICLOFENACO ABAMED 1 MG/ML COLIRIO EN SOLUCION EN ENVASE UNIDOSIS", "Indicaciones terapéuticas Diclofenaco Abamed está indicado en las siguientes patologías oculares: Tratamiento postoperatorio de la inflamación del segmento anterior del ojo. Tratamiento de inhibición de la miosis pre y postoperatorio de cataratas. Tratamiento sintomático de las conjuntivitis crónicas no infecciosas. Tratamiento de la inflamación ocular, del dolor ocular y fotofobia post cirugía refractiva."],
    ["58308", "S01BC03", "VOLTAREN 1 mg/ml COLIRIO EN SOLUCION", "Indicaciones terapéuticas Tratamiento post-operatorio de la inflamación del segmento anterior del ojo, así como en la inhibición de la miosis intraoperatoria en la cirugía de catarata. Tratamiento del dolor ocular y de la fotofobia después de queratectomia fotorefractiva (PRK) con láser excimer y de queratotomia radial (RK)."],
    ["85248", "S01CA01", "DUCRESSA 1 MG/ML + 5 MG/ML COLIRIO EN SOLUCION", "Indicaciones terapéuticas Este medicamento está indicado para la prevención y el tratamiento de la inflamación, así como para la prevención de infecciones asociadas a las intervenciones quirúrgicas de cataratas en adultos. Se deben tener presentes las pautas oficiales de uso adecuado de agentes antibacterianos."],
    ["42610", "S01CA01", "MAXITROL 3.500 UI/ML + 6.000 UI/ML + 1 MG/ML COLIRIO EN SUSPENSIÓN", "Indicaciones terapéuticas Maxitrol está indicado en el tratamiento de las inflamaciones oculares infecciosas que requieran corticoides cuando sea necesaria profilaxis antibiótica. Se deben tener en cuenta las recomendaciones oficiales sobre el uso adecuado de agentes antibacterianos."],
    ["61575", "S01CA01", "TOBRADEX 1 MG/ML + 3 MG/ML COLIRIO EN SUSPENSIÓN", "Indicaciones terapéuticas Tobradex 1 mg/ml + 3 mg/ml colirio en suspensión está indicado en adultos, adolescentes y niños de 2 años de edad y mayores para procesos inflamatorios del segmento anterior del ojo que responden al tratamiento con esteroides, asociado a infección ocular bacteriana superficial causada por microorganismos sensibles a la tobramicina, o donde exista el riesgo de dicha infección. Para la prevención y tratamiento de la inflamación y prevención de infecciones relacionadas con cirugía de cataratas en adultos, adolescentes y niños de 2 años de edad y mayores. Se debe tener en cuenta las recomendacione"],
    ["84980", "S01CA01", "NETDEX 3 MG/ML + 1 MG/ML COLIRIO EN SOLUCION", "Indicaciones terapéuticas Netilmicina/dexametasona está indicado para el tratamiento de las afecciones oculares inflamatorias del segmento anterior del ojo, incluyendo casos posoperatorios, en las que existe infección bacteriana o riesgo de infección bacteriana con microorganismos susceptibles a la netilmicina. Al prescribir este medicamento, se deben tener en cuenta las guías oficiales sobre el uso apropiado de antibióticos."],
    ["26533", "S01CA94", "OFTALMOLOSA CUSÍ PREDNISONA NEOMICINA 5 MG/G + 5 MG/G POMADA OFTÁLMICA", "Indicaciones terapéuticas Este medicamento está indicado en adultos, para el tratamiento de infecciones superficiales del polo anterior del ojo causadas por microorganismos sensibles a neomicina y para el tratamiento de procesos inflamatorios superficiales del polo anterior del ojo en los que el uso de corticoides tópicos esté indicado. Deben tenerse en cuenta las recomendaciones oficiales sobre el uso adecuado de agentes antibacterianos."],
    ["51174", "S03CA01", "COLIRCUSI GENTADEXA 5 MG/ML+ 1 MG/ML+ 0,5 MG/ML COLIRIO/GOTAS ÓTICAS EN SOLUCIÓN", "Indicaciones terapéuticas Vía oftálmica : Tratamiento de infecciones del polo anterior del ojo con complicaciones inflamatorias que responden a los corticosteroides, causadas por gérmenes sensibles a la gentamicina. Conjuntivitis y blefaroconjuntivitis infecciosas y alérgicas. Queratitis (superficial, profunda, flictenular, esclerosante, del acné rosácea). Escleritis y episcleritis (ver sección 5.1). Vía ótica : Tratamiento para infecciones óticas con inflamación, como otitis externa alérgica y en todas aquellas condiciones en las que se requiere tratamiento corticosteroide-antibiótico (ver sección 5.1). Deberán teners"],
    ["34053", "S03CA04", "TERRACORTRIL 5 MG/G + 10 MG/G + 10.000 UI/G POMADA ÓTICO OFTÁLMICA", "Indicaciones terapéuticas Terracortril pomada ótico oftálmica está indicada en adultos y niños mayores de 12 años para el tratamiento de infecciones causadas por organismos susceptibles a oxitetraciclina, y para el tratamiento de situaciones en los que está indicado el uso de hidrocortisona tópica, cuando estén localizadas en ojo y/u oído, incluidas: Párpado: blefaritis anterior o posterior, crónica, no purulenta; entropión espástico producida por irritación local. Conjuntiva: conjuntivitis crónica, no purulenta flictenular o no específica. Esclerótica: escleritis, episcleritis y tratamiento de inflamaciones inespecífi"],
    ["40356", "S01CA01", "OFTALMOLOSA CUSI DE ICOL POMADA OFTALMICA", null],
];
// De la misma entrada, pero fuera del alcance de su criba: tienen que entrar SIN leer su ficha.
const SIN_CRIBAR = [
    ['ALOPURINOL', 'M04AA01', 'ZYLORIC 100 mg COMPRIMIDOS'],
    ['TIMOLOL', 'S01ED01', 'TIMOFTOL 0,5 % COLIRIO'],
    ['DIENOGEST', 'G03DB08', 'VISANNE 2 mg COMPRIMIDOS'],
    ['ESTRADIOL', 'G03CA03', 'ESTRADERM MATRIX 50'],
    ['SALBUTAMOL', 'R03AC02', 'VENTOLIN 100 microgramos INHALADOR'],
    ['PREGABALINA', 'N02BF02', 'LYRICA 75 mg CAPSULAS DURAS'],
    ['AAS', 'N02BA01', 'ASPIRINA 500 mg COMPRIMIDOS'],
    ['INSULINA', 'A10AB05', 'NOVORAPID FLEXPEN 100 U/ML'],
    ['AMOXICILINA', 'J01CA04', 'AMOXICILINA CINFA 500 MG CÁPSULAS DURAS EFG'],
    ['PYLERA', 'A02BD08', 'PYLERA 140 mg/125 mg/125 mg CAPSULAS'],
    ['CHICLIDA', 'R06AE05', 'CHICLIDA 25 mg COMPRIMIDOS PARA CHUPAR'],
    ['UREA', 'C03XW91', 'UREA NM 15 G POLVO PARA SOLUCION ORAL'],
    ['PRANZO', 'A15ZZ', 'PRANZO 62,5 / 1,25 / 0,5 mg/ml SOLUCION ORAL'],
    ['TOBREX', 'S01AA12', 'TOBREX 3 MG/ML COLIRIO EN SOLUCIÓN'],
    ['OPATANOL', 'S01GX09', 'OPATANOL 1 mg/ml COLIRIO EN SOLUCION'],
    ['OFTASTERIL', 'S01AX18', 'OFTASTERIL 50 MG/ML COLIRIO EN SOLUCIÓN'],
    ['DAPOXETINA', 'G04BX14', 'PRILIGY 30 mg COMPRIMIDOS RECUBIERTOS CON PELICULA'],
];

const CASOS = {
    'candidiasis': { entran: ['55962'] },
    'gota': { entran: ['40537', '55005', '54246', '54445', '109564004', 'ALOPURINOL'], salen: ['58356', '61440', '83348'], sinLeer: ['ALOPURINOL'] },
    'glaucoma': { entran: ['43559', 'TIMOLOL'], salen: ['69695'], sinVerificar: ['42568'], sinLeer: ['TIMOLOL'] },
    'enuresis': { entran: ['44656', '57185', '71385', '40366', '37130'], salen: ['57568', '44657', '03270001', '62821', '61413'] },
    'endometriosis': { entran: ['52612', 'DIENOGEST'], salen: ['65067', '52574'], sinVerificar: ['BE091235'], sinLeer: ['DIENOGEST'] },
    'menopausia': { entran: ['60814', '60879', 'ESTRADIOL'], salen: ['88298', '82250', '78108', '55868'], sinLeer: ['ESTRADIOL'] },
    'asma': { entran: ['81213', 'SALBUTAMOL'], salen: ['86402'], sinLeer: ['SALBUTAMOL'] },
    'cáncer de mama': { entran: ['58775'], salen: ['60783'] },
    'dolor neuropático': { entran: ['71848', 'PREGABALINA'], salen: ['69207'], sinVerificar: ['34009_382_856_7_3'], sinLeer: ['PREGABALINA'] },
    'fiebre': { entran: ['49302', '67939', '51345', '63894', 'AAS'], salen: ['52806', '61618', '68435', '14517', '22051'], sinLeer: ['AAS'] },
    'diabetes tipo 1': { entran: ['INSULINA'], salen: ['114947003'], sinLeer: ['INSULINA'] },
    'helicobacter pylori': { entran: ['63983', '67639', '67650', '84708', 'AMOXICILINA', 'PYLERA'], salen: ['64004', '71852', '74036'], sinVerificar: ['BE215826'], sinLeer: ['AMOXICILINA', 'PYLERA'] },
    'cinetosis': { entran: ['60839', '83545', 'CHICLIDA'], salen: ['83321', '88756'], sinLeer: ['CHICLIDA'] },
    'insuficiencia suprarrenal': { entran: ['24612', '32729', '48921'], salen: ['40628', '73873'], sinVerificar: ['73850'], sinLeer: ['48921'] },
    'hiponatremia': { entran: ['09539001', '67553', 'UREA'], salen: ['1151000001', '65306'], sinLeer: ['UREA'] },
    'caquexia': { entran: ['60783', '50671', 'PRANZO'], sinLeer: ['PRANZO'] },
    'tricomoniasis': { entran: ['35034', '34985'], salen: ['89284', '59662'], sinVerificar: ['52568'] },
    'conjuntivitis': { entran: ['TOBREX', '51174', '34053', '61575', '84980', '42610', '26533', '77503'], salen: ['85248', '58308', '40602', '84559', '21989', '82398', '57606', '10638001', '76832', '85484', '89283', 'OFTASTERIL', 'OPATANOL'], sinVerificar: ['40356'], sinLeer: ['TOBREX'] },
    'conjuntivitis alérgica': { entran: ['OPATANOL', '40602', '42666', '84559', '21989', '82398', '51174'], salen: ['57606', '85484', '34053', '10638001', '61575', 'TOBREX'], sinLeer: ['OPATANOL'] },
    'inflamación ocular': { entran: ['51174', '34053', '61575', '85248'] },
    'eyaculación precoz': { entran: ['DAPOXETINA'] },
};

const TODOS = [...FICHAS, ...SIN_CRIBAR.map(([n, a, nombre]) => [n, a, nombre, 'Indicación de su grupo.'])];
const SIN_SECCIONES = { error: 'No existen secciones para el medicamento indicado' };
const respuesta = (cuerpo, status = 200) => ({
    ok: status >= 200 && status < 300, status, statusText: String(status),
    headers: { get: (h) => (h.toLowerCase() === 'content-type' ? 'application/json' : null) },
    text: async () => JSON.stringify(cuerpo),
});

function cargarAPI() {
    const leidas = new Map();
    const fetchImpl = async (url) => {
        const u = new URL(url, 'https://cima.test');
        if (u.pathname.endsWith('/medicamentos')) {
            const p = String(u.searchParams.get('atc') || '').toUpperCase();
            const resultados = TODOS.filter(([, a]) => a.startsWith(p)).map(([n, a, nombre]) => ({
                nregistro: n, nombre, comerc: true,
                atcs: [{ codigo: a.slice(0, 5), nombre: 'SUBGRUPO', nivel: 4 }, { codigo: a, nombre: 'SUSTANCIA', nivel: 5 }],
            }));
            return respuesta({ totalFilas: resultados.length, pagina: 1, tamanioPagina: 200, resultados });
        }
        if (u.pathname.includes('/docSegmentado/contenido/')) {
            const n = u.searchParams.get('nregistro');
            leidas.set(n, (leidas.get(n) || 0) + 1);
            const ficha = TODOS.find(([x]) => x === n);
            return respuesta(ficha?.[3] ? [{ seccion: '4.1', titulo: 'Indicaciones terapéuticas', contenido: `<p>${ficha[3]}</p>` }] : SIN_SECCIONES);
        }
        return respuesta({}, 404);
    };
    const sandbox = {
        window: {}, console: { log() {}, warn() {}, error() {} },
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        fetch: fetchImpl, setTimeout, clearTimeout, setInterval, clearInterval,
        Date, Math, JSON, Promise, Map, Set, RegExp, URL, URLSearchParams, Error,
        AbortSignal, AbortController, navigator: { onLine: true }, location: { search: '', href: '' },
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(`${apiSrc}\n;window.__CimaAPI = CimaAPI;`, sandbox, { filename: 'cima-api.js' });
    return { api: new sandbox.window.__CimaAPI(), leidas };
}

const nombreDe = (n) => TODOS.find(([x]) => x === n)?.[2] || n;
for (const [entrada, caso] of Object.entries(CASOS)) {
    console.log(`— «${entrada}» —`);
    const e = terms[entrada];
    if (!e) { ok(`la entrada «${entrada}» existe`, false); continue; }
    const { api, leidas } = cargarAPI();
    const r = await api._executeIndicationSearch({ ...e, term: entrada }, { comercializados: true });
    const porId = new Map(r.resultados.map(m => [m.nregistro, m]));
    for (const n of caso.entran || []) ok(`entra ${nombreDe(n)} (${n})`, porId.has(n) && !porId.get(n)._sectionUnverified, porId.has(n) ? 'entró sin verificar' : 'no está');
    for (const n of caso.salen || []) ok(`sale ${nombreDe(n)} (${n})`, !porId.has(n));
    for (const n of caso.sinVerificar || []) ok(`entra SIN VERIFICAR ${nombreDe(n)} (${n}), sin ficha segmentada`, porId.get(n)?._sectionUnverified === true && porId.get(n)?._sectionMotivo === 'sin-texto');
    for (const n of caso.sinLeer || []) ok(`entra sin leer su ficha (fuera de la criba): ${nombreDe(n)}`, porId.has(n) && !leidas.has(n) && porId.get(n)._sectionFueraCriba === true && !porId.get(n)._sectionFuente, `lecturas: ${leidas.get(n) || 0}, marca ${porId.get(n)?._sectionFueraCriba}`);
}

console.log(fallos ? `\n${fallos} fallo(s).` : '\nTODO OK — cada entrada corregida selecciona lo que dice su ficha, presentación a presentación.');
process.exit(fallos ? 1 : 0);
