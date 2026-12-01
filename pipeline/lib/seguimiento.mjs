// SEGUIMIENTO de cada convocatoria: publicaciones de trámite del BOE y del BOIB (listas de admitidos y excluidos, fecha del examen,
// plantillas de respuestas, resultados, aprobados, nombramientos, tribunal, correcciones) y su enlace con la convocatoria del pack.
// Funciones PURAS: sin red ni disco (solo util.mjs, convocatorias.mjs y ccaa.mjs). Castellano y catalán.
//
// Regla de veracidad del proyecto: si hay duda, NO se enlaza ([]) y lo desconocido es null. Cada dato lleva el `literal` del que sale.
//
//   tipoTramite(titulo)                      → 'admitidos-provisional'|'admitidos-definitiva'|'fecha-examen'|'plantilla'|'resultados'|
//                                              'aprobados'|'nombramiento'|'tribunal'|'correccion'|null  (el acto PRINCIPAL del título)
//   tiposTramite(titulo)                     → todos los actos del título, por orden de aparición (p. ej. ['admitidos-definitiva','fecha-examen'])
//   referenciaConvocatoria(titulo, texto?)   → { fechaResolucion, organismo, cuerpo, literal, codigo, fechas, boletines }
//   fechaPropia(titulo)                      → 'AAAA-MM-DD'|null: fecha del acto que encabeza un título («Resolución de 30 de octubre de 2026, …»)
//   vincular(tramite, convocatorias)         → [id…] de convocatoria (o [] si no hay una correspondencia inequívoca)
//   extraerFechaExamen(texto)                → { fecha, hora, lugar, literal } | null
//   alcanceTramite(item) / enAlcance(item, ccaa) → ámbito del trámite (Estado + la comunidad del pack)
import { norm } from './util.mjs';
import { clasificarAmbito } from './convocatorias.mjs';
import { CCAA } from './ccaa.mjs';

export const TIPOS_TRAMITE = ['admitidos-provisional', 'admitidos-definitiva', 'fecha-examen', 'plantilla', 'resultados', 'aprobados', 'nombramiento', 'tribunal', 'correccion'];

/* ───────────────────────── fechas en castellano y catalán ───────────────────────── */
const MESES = {
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
  gener: 1, febrer: 2, marc: 3, maig: 5, juny: 6, juliol: 7, agost: 8, setembre: 9, novembre: 11, desembre: 12
};
const MES_RE = '(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|gener|febrer|mar[çc]|maig|juny|juliol|agost|setembre|novembre|desembre)';
const AP = "['’]";
const NB = '(?![A-Za-zÀ-ÖØ-öø-ÿ])'; // fin de palabra también tras letras con tilde (en JS, \b solo entiende ASCII)
// «13 de junio de 2026» · «11 d’octubre de 2025» · «1.º de marzo» · «5 de març» (año opcional: lo puede dar el código de la orden)
const FECHA_SRC = `(\\d{1,2})(?:\\.?\\s?[ºo])?\\s+(?:de\\s+|d${AP}\\s*)(${MES_RE})(?:\\s*,?\\s+(?:de|del)\\s+(\\d{4}))?`;
const mesNum = (w) => MESES[norm(w)] || null;
const iso = (y, m, d) => {
  const Y = Number(y), M = Number(m), D = Number(d);
  if (!Y || !M || !D || M > 12 || D > 31 || Y < 1990 || Y > 2100) return null;
  const dt = new Date(Date.UTC(Y, M - 1, D, 12));
  return dt.getUTCMonth() === M - 1 && dt.getUTCDate() === D ? `${Y}-${String(M).padStart(2, '0')}-${String(D).padStart(2, '0')}` : null;
};

/* ───────────────────────── 1. tipo de trámite (por el título) ───────────────────────── */
// Todo se busca sobre norm(título): minúsculas, sin tildes ni signos («d’aspirants» → «d aspirants», «fecha, hora y lugar» → «fecha hora y lugar»).
// Procedimientos que NO son de acceso, con el mismo criterio que tipoConvocatoria (provisión de puestos, libre designación, traslados,
// comisiones de servicios, promoción interna temporal, magistrados…): sus trámites no son seguimiento de una oposición del pack.
const RE_NO_ACCESO = new RegExp([
  'libre designacion', 'lliure designacio', 'concursos? (?:especifico|general|ordinario|unitario|de traslados?)', 'concurs(?:os)? de trasllats?',
  'provision(?: \\w+){0,2} (?:de|del|de los) puestos?', 'provisio(?: \\w+){0,2} (?:de|del|dels) llocs?', 'puestos? de trabajo por el sistema de concurso',
  'proveir (?:el |els |un |uns )?llocs?', '(?:llocs? de (?:feina|treball)|puestos? de trabajo) de (?:cap|jefe|jefa|director|directora|coordinador|coordinadora|responsable|subdirector|subdirectora|supervisor|supervisora)',
  'comision(?:es)? de servicios?', 'comissio(?:ns)? de serveis', 'promocio(?:n)? interna temporal', 'movilidad (?:interadministrativa|voluntaria|entre)', 'mobilitat (?:interadministrativa|voluntaria|entre)',
  'jubilacio', 'excedencia', 'reingreso', '(?:procedimiento|proceso|procediment|proces) (?:de |d )?integracio', 'integracion? en (?:la condicion|el cuerpo|el regimen|la condicio|el cos)',
  'carrera profesional', 'carrera professional', 'desarrollo profesional', 'jueces? de paz', 'jutge(?:ssa)?s? de pau', 'juez(?:a|as|es)? sustitut', 'jutge(?:ssa)?s? substitut', 'personal eventual', 'auxiliares de conversacion',
  'renovacion de directores', 'directores? y directoras', 'magistrad[oa]s?', 'expectativa de destino', 'organos judiciales', 'vacantes? en los organos', 'pruebas de (?:promocion y )?especializacion', 'especializacion en asuntos'
].map((x) => `\\b${x}`).join('|'));
// ¿Habla de un proceso de selección? (descarta nombramientos de cargos, juntas electorales, comisiones de calificación de películas…)
const RE_SELECCION = /\b(?:proces(?:o|os|sos)? selecti|procedimientos? selecti|procediments? selecti|pruebas? selectiv|proves selectives|prova selectiva|oposici|concurso oposici|concurs oposici|convocatori|convocad|convocat|bases\b|plazas?\b|places\b|placa\b|ingreso\b|ingres\b|acceso\b|acces\b|aspirant|admitid|admes|excluid|exclos|tribunal|organo de seleccion|organ de seleccio|comision de seleccion|comissio de seleccio|funcionari|personal laboral|laboral fij|laboral fix|estatutari|policias? alumn|alumn|cuerpos?\b|escalas?\b|subescala|categori|especialidad|especialitat|cos\b|cossos\b|catedratic|profesor|professor|ejercicio|exercici|prova\b|proves\b|prueba|aprobad|aprovat|aprovad|seleccionad|seleccio|oferta d ocupacio|oferta de empleo|borsa|bolsa|borsi)/;
// Convocatoria (no trámite): «se convoca proceso selectivo…», «s’aproven les bases i la convocatòria…», «Bases que han de regir…»
const RE_CONVOCA = /\b(?:se |es )?convoca(?:n|da|des)?\s+(?:el |la |los |las |els |les |un |una |unes |unos |a )?(?:proceso|procesos|pruebas?|procedimientos?|concursos?|oposicion|oposiciones|plazas?|proces|processos|proves|prova|procediment|concurs|places|placa|vacant|vacants|ingreso|ingres|seleccion|seleccio)\b|\b(?:aprueban?|aprova|aproven|aprovar|aprovacio|aprobacion|aprueba)\s+(?:(?:pel|per el|por el|mediante el|mitjancant el) procediment?o? (?:d |de )?urgencia\s+)?(?:de\s+)?(?:la |les |las |el |els )?(?:convocatoria|bases|convocatories)\b|\bbases\s+(?:i|y|de la|de)\s+(?:la\s+)?convocatoria\b|\bconvocatoria\s+(?:i|y)\s+(?:les\s+|las\s+)?bases\b|^bases\b|\bpublica(?:n)? (?:la |las )?(?:convocatoria|bases)\b|\bse publican? (?:las )?bases\b|\bbases (?:especifiques|generals|reguladores|especificas|generales|que han de regir|que regiran|que regeixen)\b/;
// Fin de propósito: «per a (posteriors) nomenaments», «para su nombramiento»: no es un acto de nombramiento.
const PROPOSITO = /(?:per a|per al|para|amb vista al?|a efect(?:e|o)s de|en orden a|a fin de|con vistas a|elevacio a [\w ]{0,40} (?:d )?el|proposta de|propuesta de|proposar|proponer)(?: \S+){0,2} ?$/;
// Objeto de un nombramiento que viene de un proceso selectivo (no un cargo): «funcionario de carrera», «personal laboral fijo», «Profesor Titular»…
const OBJETO_NOMBRAMIENTO = /\b(?:com a|como) (?:personal|funcionari)|^\s*(?:\S+\s+){0,6}?(?:funcionari|personal (?:funcionari|laboral|estatutari)|personal|profesor|professor|catedratic|policias? alumn|alumn|en practicas|en practiques|de carrera|laboral fi|estatutari|aspirant|persones aspirants|personas aspirantes|seleccionad|aprobad|aprovat)/;

const PATRONES = [
  // [tipo, regex sobre norm(título)] — manda la posición en el título: el primero que aparece es el acto principal.
  ['correccion', /\bcorreccion(?:es)? de (?:errores|errata|error|erratas)\b|\bse corrigen?\b|\bcorrigen? errores\b|\bcorreccio (?:d (?:errades?|errors?|una errada|un error)|de l edicte|de la resolucio|d errada|de les errades)\b|\bcorreccio errades\b|\bes corregeix(?:en)?\b|\bcorregeix(?:en)?\b|\brectificacio(?:n)?\b|\brectifica(?:n)?\b|\besmena(?:r|da)?\b|\besmenen\b|\berrad(?:a|es) material|\berror(?:es)? material|\bse modifica(?:n)?\b(?!\s+(?:la |el |los |las )?(?:composicion|miembros|tribunal|comision|organo))|\bmodificacio(?:n)?\b(?!\s+(?:i correccio d una errada en )?(?:de |d |del |dels )?(?:la |el |los |les |els )?(?:composicio|membres|miembros|tribunal|comissio|organ|designacio))|\bes modifica(?:n)?\b(?!\s+(?:la |el )?(?:composicio|membres|tribunal|comissio|organ))|\bse amplia\b|\bamplia(?:cion|cio)? (?:del |el |de )?(?:plazo|termini|numero de plazas|nombre de places|plazas|places)\b|\bampl[ií]a el plazo\b|\bse acumulan\b|\bdeja(?:n)? sin efecto\b|\bqueda(?:n)? sin efecto\b|\bdeixa(?:r)? sense efecte\b|\bsuspen(?:de|sio|sion)\b/],
  ['tribunal', /\b(?:composicion|composicio|miembros|membres|designacion|designacio|nombramiento|nomenament|modificacion|modificacio|modifica)\s+(?:(?:i correccio d una errada en )?(?:de |d )?(?:la |el |los |els |dels |del )?(?:composicion |composicio |miembros |membres |designacio |designacion )?(?:de |del |dels |de los )?(?:la |el )?(?:president\w* suplent |presidente suplente )?(?:de |del )?)?(?:tribunal|tribunals|tribunales|organo de seleccion|organ de seleccio|organs de seleccio|comision de seleccion|comissio de seleccio|comisiones de seleccion|comissions de seleccio|assessor|assessors|assessora|assessores|asesor|asesores|asesora|asesoras)\b|\b(?:designa|designan|nombra|nombran|nomena|nomenen|se designa|es designa|es designen)\s+(?:a |al |el |la |los |las |els |les |un |una )?(?:miembros |membres |nuevos |nous )?(?:del |de los |dels )?(?:tribunal|tribunales|tribunals|organo|organ|comision|comissio|comisiones|comissions|asesor|assessor|assessora|asesora|asesores|assessors)\b|\btribunal(?:es|s)? (?:calificador|qualificador|de seleccion|seleccionador|evaluador|calificadores|qualificadors|que ha de juzgar|que ha de jutjar|titular|especific|delegad|unico|de valoracio)\w*|\b(?:asesor|asesora|asesores|assessor|assessora|assessors|assessores)\s+especialista|\b(?:personal )?assessor\w* especialist|\borganos? de seleccion\b|\borgans? de seleccio\b|\bcomision(?:es)? (?:de seleccion|calificadora|evaluadora|permanente de seleccion)\b|\bcomissio(?:ns)? (?:de seleccio|qualificadora|avaluadora)\b/],
  ['plantilla', /\bplantill(?:a|as|es)\s+(?:provisional(?:es|s)?\s+|definitiv\w*\s+)?(?:de\s+|d\s+)?(?:las?\s+|les\s+)?(?:respuestas|respostes|correctora|correctoras|correctores|correccion|correccio|soluciones|solucions)\b|\bplantill(?:a|as|es)\s+(?:provisional(?:es|s)?|definitiv\w*)\b(?=.{0,80}\b(?:ejercicio|prueba|exercici|prova|examen|test)\b)|\b(?:respuestas|respostes) correctes?\b|\brespuestas correctas\b|\bclaves? de (?:respuestas|correccion)\b/],
  ['fecha-examen', /\b(?:fecha|data|dia)\s+(?:y\s+|i\s+)?(?:hora|horari|horario)\s+(?:y|i)\s+(?:lugar|lloc|llocs|lugares)\b|\b(?:fecha|data)\s+(?:lugar|lloc)\s+(?:y|i)\s+hora\b|\b(?:lugar|lloc|llocs|lugares)\s+(?:fecha|data|dia)\s+(?:y|i)\s+(?:hora|horari)\b|\b(?:lugar|lugares|lloc|llocs)\s+(?:y|i)\s+(?:la\s+|les\s+)?(?:fecha|fechas|data|dates)\b|\b(?:dates|fechas)\s+(?:horari|horario)s?\s+(?:y|i)\s+(?:llocs|lugares)\b|\b(?:fecha|data|dia|fechas|dates)\s+(?:de\s+|d\s+)?(?:la\s+)?(?:celebracion|realizacion|celebracio|realitzacio|inicio|inici)\s+(?:del?|de la|de les|dels)\s+(?:primer |primera |segundo |segunda |segon |segona |tercer |tercera |1r |1a |unico |unica |los |las |les |el |la )?(?:ejercicios?|pruebas?|exercicis?|proves|prova|examen|examens|examenes)\b|\bse (?:anuncia|senala|fija|determina)n? (?:la |el )?(?:fecha|lugar|lugares|calendario)\b|\bse convoca(?:n)? a (?:los |las )?(?:aspirantes|personas|opositores|candidat)\w*\b|\bes convoca(?:n)? (?:a )?(?:els |les |a les )?(?:aspirants|persones|candidat)\w*\b|\bcalendario de (?:celebracion|realizacion|las pruebas|los ejercicios|examenes)\b|\bcalendari (?:de |d )?(?:les proves|realitzacio|celebracio|examens|exercicis)\b|\bconvocatoria (?:per a |para )?(?:la )?(?:realitzacio|realizacion|celebracio|celebracion) (?:del?|de la) (?:primer|primera)/],
  ['resultados', /\b(?:calificaciones|puntuaciones|qualificacions|puntuacions|notas|notes|resultados|resultats|resultado del (?:primer|segundo|tercer|ejercicio|proceso)|resultat (?:del|de la|final|definitiu))\b|\b(?:calificacion|qualificacio|puntuacion|puntuacio)\s+(?:definitiva|provisional|final|total|obtenida|obtinguda|de la fase|del primer|del segon|del segundo)|\bvaloracion (?:provisional |definitiva )?de (?:los )?meritos\b|\bvaloracio (?:provisional |definitiva )?(?:de |dels )?merits\b|\bhan superado (?:el |la |los |las )?(?:primer|primera|segundo|segunda|tercer|tercera|cuarto|cuarta|quinto|1|2|3|unico|unica)?\s*(?:ejercicio|prueba|fase|fases|parte)\b|\bhan superat (?:el |la |les |els )?(?:primer|primera|segon|segona|tercer|tercera|quart|quarta)?\s*(?:exercici|prova|fase|fases|part)\b|\bque ha(?:n)? aprobado (?:en )?(?:la |las |el )?(?:fase|fases|primer|primera|segundo|segunda|ejercicio|prueba)\b|\bdeclar(?:a|en|an)? apte?s?\b|\bdeclaran? aptos?\b|\bdeclara(?:n|da)? desiert[oa]s?\b|\bdeclara(?:n|da)? desert[ae]?s?\b/],
  ['aprobados', /\b(?:relacion|lista|listado|listas|llista|llistes|llistat|relacio|relacions)\s+(?:definitiva\s+|definitiu\s+|provisional\s+|complementaria\s+|unica\s+)?(?:de\s+|d\s+)?(?:los\s+|las\s+|les\s+|els\s+)?(?:aspirantes\s+|personas\s+|persones\s+|aspirants\s+|candidat\w*\s+|opositor\w*\s+)?(?:aprobad|aprovad|aprovat|seleccionad)\w*|\b(?:aspirantes|personas|persones|aspirants|candidat\w*|opositor\w*)\s+(?:que han resultado |que han resultat )?(?:aprobad|aprovad|aprovat|seleccionad)\w*|\bque ha(?:n)? superado (?:el |los |las |la )?(?:proceso|procesos|pruebas selectivas|concurso oposicion|oposicion|procedimiento|procedimientos)\b|\bque ha(?:n)? superat (?:el |els |les |la )?(?:proces|processos|proves selectives|concurs oposicio|oposicio|procediment|procediments)\b|\bque ha(?:n)? aprobado (?:en )?(?:el |los )?(?:proceso|procesos|procedimiento)\b|\b(?:les quals|los cuales|las cuales|que) han super(?:at|ado) (?:la convocatori|el concurs|el concurso)\w*|\bpropuest[oa]s para (?:ser )?nombrad|\bpropuesta de nombramiento\b|\bproposta de nomenament\b|\bproposar (?:el )?nomenament\b|\bproponer (?:el )?nombramiento\b/],
  ['nombramiento', /\b(?:se |es )?nombra(?:n)?\b|\bnombramientos?\b|\bnomenaments?\b|\b(?:es )?nomen(?:a|en)\b/],
  ['admitidos', /\b(?:admitid[oa]s?|excluid[oa]s?|admes(?:os|es|a)?|exclos(?:os|es|a)?|admisos|admeses)\b/]
];

/** Tribunal/asesores, órganos generales del Estado («Tribunal Supremo»), personal colaborador…: casos que NO son el tribunal de una oposición. */
const RE_TRIBUNAL_ORGANO = /\btribunal(?:es)? (?:supremo|constitucional|superior|de cuentas|militar|central|de justicia|europeo|internacional|administrativo|economico|arbitral|catala|de defensa|de contratos|de recursos|de conflictos|de instancia|de la competencia)\b/;

/** ¿Es un trámite de una bolsa de trabajo (no de una oposición)? El pack, por defecto, no lleva bolsas. */
export const esTramiteDeBolsa = (titulo) => /\b(?:borsa|borses|borsi|bossa|bolsa|bolsas|llista d espera|lista de espera|llistes d espera)\b/.test(norm(titulo));

function admitidosDe(t, i) {
  // calificador «provisional/definitiva» cerca de la mención de admitidos (antes, hasta 90 car.; o justo después)
  const antes = t.slice(Math.max(0, i - 90), i), despues = t.slice(i, i + 60);
  const pa = antes.lastIndexOf('provisional'), da = Math.max(antes.lastIndexOf('definitiv'), antes.lastIndexOf('definitiu'));
  if (pa >= 0 || da >= 0) return pa > da ? 'admitidos-provisional' : 'admitidos-definitiva';
  if (/\bprovisional/.test(despues)) return 'admitidos-provisional';
  if (/\bdefiniti[uv]/.test(despues)) return 'admitidos-definitiva';
  return null; // «relación de admitidos y excluidos» sin decir si es provisional o definitiva: no se adivina
}

/** Actos de trámite de un fragmento normalizado → [{tipo, i}] (sin filtrar por convocatoria). */
function actosEn(t) {
  const out = [];
  for (const [tipo, re] of PATRONES) {
    const g = new RegExp(re.source, 'g');
    for (const m of t.matchAll(g)) {
      const i = m.index;
      if (tipo === 'admitidos') { const ty = admitidosDe(t, i); if (ty) out.push({ tipo: ty, i }); continue; }
      if (tipo === 'nombramiento') {
        if (PROPOSITO.test(t.slice(Math.max(0, i - 45), i))) continue;                // «per a (posteriors) nomenaments», «proposta de nomenament»
        const objeto = t.slice(i + m[0].length, i + m[0].length + 200);
        if (/^\s*(?:a\s+)?(?:el|la|los|las|al|del|dels|els|les|un|una)?\s*(?:nuevo |nueva |nous |nou |nova )?(?:tribunal|tribunals|tribunales|organo|organ|comision|comissio|asesor|assessor|miembros|membres|president|vocal|secretari)/.test(objeto)) continue; // «se nombra el Tribunal»: es del tribunal
        if (!OBJETO_NOMBRAMIENTO.test(objeto)) continue; // cargos, vocales, comisiones…: no
      }
      if (tipo === 'tribunal' && RE_TRIBUNAL_ORGANO.test(t.slice(i, i + m[0].length + 30))) continue;
      if (tipo === 'fecha-examen' && /\b(?:sorteo|sorteig)\b/.test(t.slice(i, i + 90))) continue;  // fecha del sorteo de la letra, no del examen
      out.push({ tipo, i });
    }
  }
  return out.sort((a, b) => a.i - b.i);
}

/** Quita el encabezado «Resolución de X, de la Presidencia del Tribunal calificador, » (el órgano que firma no es el acto). */
function sinEncabezado(tn) {
  if (!/^(?:resolucion|resolucio|orden|ordre|acuerdo|acord|decreto|decret|real decreto|instruccion)\b/.test(tn)) return tn;
  const m = /\b(?:por (?:la|el) que|per (?:la|el) qu(?:al|e)|mediante la cual|mitjancant la qual|referente a|relatiu a|relativa a)\b/.exec(tn);
  if (!m) return tn;
  // «Resolució … de modificació de la composició del Tribunal … establert en la Resolució … per la qual s’aprova la convocatòria»: el
  // «per la qual» es de la resolución citada, no del encabezado → no se corta.
  if (/\b(?:de |d )(?:modificacio|correccio|rectificacio|designacio|nomenament|aprovacio|esmena|ampliacio)\b|\b(?:llista|llistes|relacio|composicio)\b/.test(tn.slice(0, m.index))) return tn;
  return tn.slice(m.index);
}

/** Todos los actos de trámite del título, por orden de aparición y sin repetir. [] si no es un trámite de un proceso de acceso. */
export function tiposTramite(titulo) {
  const original = String(titulo || '');
  const tn = norm(original);
  if (!tn || RE_NO_ACCESO.test(tn) || !RE_SELECCION.test(tn)) return [];
  // Frases: «Convocatòria per a la selecció … d’una plaça d’arquitecte/a. Relació definitiva de persones aspirants admeses i excloses» (la
  // convocatoria es solo el nombre; el acto va en la frase siguiente). Si lo primero es «se convoca…/bases…», es una convocatoria, salvo que
  // el trámite abra una frase posterior.
  const frases = original.split(/\.\s+(?=[A-ZÀ-ÚÇ«"“(])/).map((f) => sinEncabezado(norm(f))).filter(Boolean);
  const tipos = [];
  let convocaAntes = false;
  for (const f of frases) {
    const actos = actosEn(f);
    const c = RE_CONVOCA.exec(f);
    if (actos.length && !(c && c.index < actos[0].i) && !(convocaAntes && actos[0].i > 60)) for (const a of actos) if (!tipos.includes(a.tipo)) tipos.push(a.tipo);
    if (c) convocaAntes = true;
  }
  return tipos;
}

/** Acto PRINCIPAL del título (el primero que aparece) o null. */
export function tipoTramite(titulo) { return tiposTramite(titulo)[0] || null; }

/* ───────────────────────── 2. referencia a la convocatoria ───────────────────────── */
const ACTO = "(?:Resoluci[oó]n(?:es)?|Resoluci[oó]|Resolucions|[Óo]rden(?:es)?|Ordre|Acuerdo|Acord|Decreto|Decret|Real Decreto|Instrucci[oó]n?)";
// «HFP/123/2026» · «PJC/1253/2025» · «400/38533/2024» · «EDU/4037/2022» · «núm. 2026-1234» · «272/2022»
const CODIGO = "(?:[A-Z]{2,5}\\/\\d{1,5}\\/\\d{4}|\\d{1,4}\\/\\d{3,6}\\/\\d{4}|n[úu]m\\.?\\s*\\d{4}-\\d{1,6}|n[úu]m\\.?\\s*\\d{1,6}\\/\\d{4}|\\d{1,4}\\/\\d{4})";
const anioDeCodigo = (c) => { const m = /(?:\/|^|\s)(\d{4})$/.exec(String(c || '').trim()) || /(\d{4})-\d+$/.exec(String(c || '')); return m ? Number(m[1]) : null; };

/** Fechas al inicio de `s` («5 y 7 de marzo de 2026», «6 de febrer i 29 de setembre de 2025», «13 de junio de 2026») → [{dia,mes,anio}] */
function fechasEnCabeza(s) {
  const re = new RegExp(`^\\s*(?:el\\s+|del\\s+|dia\\s+|del dia\\s+|de\\s+data\\s+|de\\s+fecha\\s+|de\\s+|d${AP}\\s*)?((?:\\d{1,2}(?:\\s+de\\s+${MES_RE}|\\s+d${AP}\\s*${MES_RE})?\\s*(?:,|\\s+y\\s+|\\s+i\\s+|\\s+e\\s+)\\s*)*)${FECHA_SRC}`, 'i');
  const m = re.exec(s);
  if (!m) return { fechas: [], fin: 0 };
  const ult = { dia: Number(m[2]), mes: mesNum(m[3]), anio: m[4] ? Number(m[4]) : null };
  const prev = [];
  if (m[1]) for (const p of m[1].matchAll(new RegExp(`(\\d{1,2})(?:\\s+(?:de\\s+|d${AP}\\s*)(${MES_RE}))?`, 'gi'))) prev.push({ dia: Number(p[1]), mes: p[2] ? mesNum(p[2]) : ult.mes, anio: ult.anio });
  return { fechas: [...prev, ult], fin: m.index + m[0].length };
}

// Nombre de órgano: admite comas («consellera de Treball, Funció Pública i Diàleg Social») pero no cruza «por la que / per la qual» ni otra fecha.
const ORGANO = `(?:(?!\\s(?:por|per)\\s(?:la|el)\\s(?:que|qual)\\b|\\d{1,2}\\s+(?:de\\s+|d${AP})${MES_RE})[^;()«»]){3,170}?`;

/** Busca, a partir de `i0` en `s`, «<Acto> [código] [del órgano] de <fecha(s)>[, de/del órgano]». → {fechas:[iso], codigo, organismo, fin} | null */
function leerActo(s, i0) {
  const resto = s.slice(i0, i0 + 420);
  const ma = new RegExp(`^\\s*(?:la\\s+|el\\s+|l${AP}\\s*|las\\s+|los\\s+|les\\s+)?(${ACTO})${NB}`, 'i').exec(resto);
  if (!ma) return null;
  let p = ma[0].length;
  let codigo = null, organismo = null;
  const mc = new RegExp(`^\\s+(${CODIGO})`, 'i').exec(resto.slice(p));
  if (mc) { codigo = mc[1].replace(/\s+/g, ' '); p += mc[0].length; }
  // órgano ANTES de la fecha (catalán: «Resolució de la consellera de Presidència i Administracions Públiques de 21 de març de 2025»)
  let tras = resto.slice(p).replace(/^\s*,/, '');
  let off = resto.length - tras.length;
  let fh = fechasEnCabeza(tras);
  if (!fh.fechas.length) {
    const mo = new RegExp(`^\\s*(?:de\\s+la|del|de\\s+los|de\\s+las|de\\s+l${AP}|dels|de\\s+les)\\s*(${ORGANO})\\s*,?\\s+(?:de\\s+data\\s+|del\\s+dia\\s+|de\\s+fecha\\s+|de\\s+|d${AP}\\s*)(?=\\d{1,2}(?:\\.?\\s?[ºo])?\\s+(?:de\\s+|d${AP}\\s*)${MES_RE})`, 'i').exec(tras);
    if (!mo) return null;
    organismo = mo[1].trim().replace(/\s+n[úu]m\.?\s*[\d/-]+$/i, '');
    off += mo[0].length;
    tras = tras.slice(mo[0].length);
    fh = fechasEnCabeza(tras);
    if (!fh.fechas.length) return null;
  }
  let fin = off + fh.fin;
  // órgano DESPUÉS de la fecha: «Resolución de 13 de junio de 2026, de la Subsecretaría, …» (hasta la coma)
  if (!organismo) {
    const md = /^\s*,\s*(?:conjunta\s+)?(?:de\s+la|del|de\s+los|de\s+las|de\s+l['’])\s*([^,;()]{3,140}?)\s*(?=,|\(|$|\s+por\s|\s+per\s)/i.exec(resto.slice(fin));
    if (md) { organismo = md[1].trim(); fin += md[0].length; }
  }
  const anioCod = anioDeCodigo(codigo);
  const fechas = fh.fechas.map((f) => iso(f.anio || anioCod, f.mes, f.dia)).filter(Boolean);
  if (!fechas.length) return null;
  return { fechas: [...new Set(fechas)], codigo, organismo, literal: resto.slice(0, fin).trim(), fin: i0 + fin };
}

// Cita de boletín: «(BOIB núm. 29, de 5 de març de 2026)», «publicades al BOIB núm. 29 de 5/3/2026», «BOIB núm. 151, de dia 15.11.2025», «(BOE núm. 123, de 22 de mayo de 2025)»
const RE_BOLETIN = new RegExp(`\\b(BOIB|BOE|Butllet[íi] Oficial de les Illes Balears|Bolet[íi]n Oficial del Estado|Bolet[íi]n Oficial de (?:las )?Islas Baleares)[»”"]?\\s*(?:n[úu]m(?:ero|\\.)?\\s*(\\d{1,4}))?\\s*,?\\s*(?:de\\s+data\\s+|de\\s+dia\\s+|del?\\s+|d${AP}\\s*)?(?:(\\d{1,2})[./](\\d{1,2})[./](\\d{4})|${FECHA_SRC})`, 'gi');
function boletinesEn(s) {
  const out = [];
  for (const m of String(s || '').matchAll(RE_BOLETIN)) {
    const diario = /BOIB|Balears|Baleares/i.test(m[1]) ? 'BOIB' : 'BOE';
    const fecha = m[3] ? iso(m[5], m[4], m[3]) : iso(m[8], mesNum(m[7]), m[6]);
    if (!fecha) continue;
    out.push({ diario, numero: m[2] ? Number(m[2]) : null, fecha, literal: m[0].trim() });
  }
  return out;
}

const RE_CONVOCADO = new RegExp(`\\bconvoca(?:d[oa]s?|ts?|da|des)\\b(?:\\s*,)?(?:\\s+(?:conjuntamente|inicialmente|originariamente))?\\s+(?:por|mediante|per\\s+mitj[àa]\\s+de|per|mitjan[çc]ant|en virtud de|a trav[eé]s de)\\s+`, 'gi');
// «… la de 22 de diciembre de 2025, por la que se convoca …» · «… la Resolució … de data 12 de juny de 2025 per la qual s’aprova la convocatòria …»
const RE_POR_LA_QUE_CONVOCA = /^\s*(?:,\s*(?:conjunta\s+)?(?:de\s+la|del|de\s+los|de\s+las|de\s+l['’])\s*[^,;()]{3,140}?\s*)?,?\s*(?:por (?:la|el) que|per la qual|per la que|per el qual|que)\s+(?:se\s+|es\s+|s['’]\s*)?(?:convoca(?:n)?|aprueba(?:n)? (?:la convocatoria|las bases)|aprova(?:n)? (?:la convocat[oò]ria|les bases)|aproven (?:la convocat[oò]ria|les bases)|aprova la convocat[oò]ria|publica(?:n)? la convocatoria)\b/i;

/** Cuerpo/escala/categoría/plaza citado: «en el Cuerpo de Gestión Procesal y Administrativa», «al cos facultatiu superior, escala d’enginyeria…» */
function cuerpoDe(s) {
  const t = String(s || '');
  const ini = /\b(?:en el|en la|en los|en las|al|a la|a los|del|de la|de los|de las|dels|de les|el|la|als)\s+((?:Cuerpos?|Escalas?|Carreras?|Categor[ií]as?|Especialidad(?:es)?|Cos(?:sos)?|Escala|Categoria|Especialitat|Subescala)(?![A-Za-zÀ-ÿ]))/i.exec(t);
  if (ini) {
    const resto = t.slice(ini.index + ini[0].length - ini[1].length, ini.index + ini[0].length - ini[1].length + 240);
    const fin = /,\s*(?:convoca|por\s|per\s|correspon|de l[ae]s? (?:oferta|Administraci)|de l['’]Administraci|de la Administraci|turno|torn|mediante|mitjan|y se|i es|y para|i per|as[ií] como|aprobad|aprovad|publicad)|\s+convoca|\s+por (?:el|la|Resoluci)|\s+per (?:la |el |Resoluci)|\s+y se\s|\s+i es\s|[.;(]/i.exec(resto);
    const c = (fin ? resto.slice(0, fin.index) : resto.slice(0, 200)).replace(/\s+/g, ' ').replace(/[,\s]+$/, '').trim();
    if (c.length > 4) return c;
  }
  const p = /\b(?:plazas?|places?|pla[çc]a)\s+(?:vacantes?\s+|vacants?\s+)?(?:(?:de\s+|d['’]\s*)?(?:personal\s+)?(?:funcionari[oa]?s?|laboral(?:\s+fi(?:x|j)[oa]?)?|interin[oa]|interí)(?:\s+de\s+carrera)?\s*,?\s*)?(?:de\s+|d['’]\s*)?([^.;,()]{3,90}?)(?=,|\.|;|\(| per | por | publica| mediante| mitjan| en r[eè]gim| com a | de l['’]| del | de la | al servei|$)/i.exec(t);
  return p && !/^(?:personal|funcionari|laboral|carrera)\b/i.test(p[1].trim()) ? p[1].trim() : null;
}

/**
 * Referencia del trámite a SU convocatoria.
 *  · «… convocado por Resolución de 13 de junio de 2026» · «… convocades per Resolució de la consellera … de 21 de març de 2025»
 *  · «… corrigen errores en la de 22 de diciembre de 2025, por la que se convoca …» (la citada ES la convocatoria)
 *  · «… convocadas por Orden HFP/123/2026, de 5 de marzo» (año del código) · «… (BOIB núm. 29, de 5 de març de 2026)» (publicación)
 * → { fechaResolucion:'AAAA-MM-DD'|null, organismo, cuerpo, literal, codigo, fechas:[…], boletines:[{diario,numero,fecha,literal}] }
 * Con `texto` (el documento), si el título no trae fecha se busca en el arranque del texto («Por Resolución de … se convocó …»).
 */
export function referenciaConvocatoria(titulo, texto = '') {
  const vacio = { fechaResolucion: null, organismo: null, cuerpo: null, literal: null, codigo: null, fechas: [], boletines: [] };
  const fuentes = [String(titulo || '')];
  if (texto) fuentes.push(String(texto).slice(0, 6000));
  let out = null;
  for (const [k, s] of fuentes.entries()) {
    const refs = [];
    // (a) «convocado por <acto>»
    for (const m of s.matchAll(RE_CONVOCADO)) { const a = leerActo(s, m.index + m[0].length); if (a) refs.push({ ...a, ini: m.index }); }
    // (b) «la [Resolución] de <fecha>, por la que se convoca …»
    if (!refs.length) {
      const re = new RegExp(`(?:\\bla|\\bel|\\bl${AP}|\\ben)\\s+(?:${ACTO}\\s+)?(?:${CODIGO},?\\s+)?(?:(?:de\\s+(?:la|el|los|las)|del|dels)\\s+${ORGANO}\\s+)?(?:de\\s+data\\s+|de\\s+fecha\\s+|de\\s+|d${AP}\\s*)\\d{1,2}(?:\\.?\\s?[ºo])?\\s+(?:de\\s+|d${AP}\\s*)${MES_RE}`, 'gi');
      for (const m of s.matchAll(re)) {
        const ini = m.index + m[0].search(/\S/);
        let a = leerActo(s, ini);
        if (!a) {
          // «la de 22 de diciembre de 2025» (sin la palabra «Resolución»): se lee la fecha directamente
          const fh = fechasEnCabeza(s.slice(ini).replace(/^(?:la|el|en)\s+/i, ''));
          const fechas = fh.fechas.map((f) => iso(f.anio, f.mes, f.dia)).filter(Boolean);
          if (!fechas.length) continue;
          const skip = s.slice(ini).length - s.slice(ini).replace(/^(?:la|el|en)\s+/i, '').length;
          a = { fechas, codigo: null, organismo: null, literal: s.slice(ini, ini + skip + fh.fin).trim(), fin: ini + skip + fh.fin };
        }
        if (RE_POR_LA_QUE_CONVOCA.test(s.slice(a.fin, a.fin + 260))) refs.push({ ...a, ini });
      }
    }
    // (c) en el texto: «Por Resolución de … (BOE de …) se convocó …», «Mediante Orden … se convocaron …», «Mitjançant Decret … es va aprovar la convocatòria …»
    if (!refs.length && k === 1) {
      const re = new RegExp(`(?:^|[.\\n“"]\\s*)(?:(?:At[eè]s que|Considerant que|Visto que|Vista|Dado que|Atendido que)\\s+)?(?:Por|Mediante|Mitjan[çc]ant|Per|En virtud de)\\s+(?=(?:la\\s+|el\\s+|l${AP}\\s*)?${ACTO}${NB})`, 'gi');
      for (const m of s.matchAll(re)) {
        const a = leerActo(s, m.index + m[0].length);
        if (!a) continue;
        const frase = s.slice(a.fin, a.fin + 400).split(/\.\s|\n/)[0];
        if (/\bse\s+convoc(?:[óo]|aron|an?)(?![A-Za-zÀ-ÿ])|\bes\s+va(?:n)?\s+(?:convocar|aprovar la convocat[oò]ria)|\bes\s+convoca|\bfueron convocad|\bse aprob[óo] la convocatoria/i.test(frase)) refs.push({ ...a, ini: m.index });
      }
    }
    const boletines = boletinesEn(s);
    if (refs.length || boletines.length) {
      const fechas = [...new Set(refs.flatMap((r) => r.fechas))];
      const r0 = refs[0] || null;
      out = {
        fechaResolucion: fechas[0] || null, organismo: r0 ? r0.organismo || null : null, cuerpo: cuerpoDe(titulo) || null,
        literal: r0 ? r0.literal : boletines[0].literal, codigo: r0 ? r0.codigo || null : null, fechas,
        boletines: boletines.map(({ diario, numero, fecha, literal }) => ({ diario, numero, fecha, literal }))
      };
      if (fechas.length) return out;
    }
  }
  return out || { ...vacio, cuerpo: cuerpoDe(titulo) || null };
}

/** Fecha del acto que ENCABEZA un título: «Resolución de 30 de octubre de 2026, del …», «Orden HFP/123/2026, de 3 de marzo, …»,
 *  «Resolución 430/38508/2025, de 27 de noviembre, …», «Resolució de la consellera … de 21 de novembre de 2025 per la qual …»,
 *  «Resolució del dia 13 de gener de 2026 …», «Acord del Consell Executiu … de data 28 de setembre de 2026, relatiu …». null si no la hay. */
export function fechaPropia(titulo) {
  const t = String(titulo || '').replace(/^(?:Correcci[oó]n?\s+de\s+errores\s+de\s+(?:la\s+|el\s+)?)/i, '\u0000');
  if (t.startsWith('\u0000')) return null; // «Corrección de errores de la Resolución de X…»: la fecha es la de OTRA resolución
  const cabeza = t.split(/\b(?:por (?:la|el) que|per la qual|per la que|per el qual|referente|relatiu|relativa|que aprova|d['’]aprovaci[oó]|sobre)(?![A-Za-zÀ-ÿ])/i)[0].slice(0, 260);
  const a = leerActo(cabeza.replace(/^Extracte de l['’]\s*/i, ''), 0);
  if (a && a.fechas.length === 1) return a.fechas[0];
  // «Resolució de l’11 de setembre de 2026, de la Universitat…»
  const m = new RegExp(`^\\s*${ACTO}${NB}\\s*(?:de\\s+l${AP}\\s*|del\\s+dia\\s+|de\\s+data\\s+)${FECHA_SRC}`, 'i').exec(cabeza);
  return m && m[3] ? iso(m[3], mesNum(m[2]), m[1]) : null;
}

/* ───────────────────────── 3. vincular trámite ↔ convocatoria ───────────────────────── */
const GENERICAS = new Set(('resolucion resolucio orden ordre acuerdo acord decreto decret subsecretaria secretaria estado direccion general ministerio consejeria conselleria consellera conseller presidencia presidenta president director directora gerente gerent ' +
  'proceso procesos selectivo selectivos selectiva selectivas prueba pruebas procedimiento procedimientos procediment proces processos selectiu selectius selectives proves prova ingreso ingres acceso acces sistema libre lliure torn turno torns turnos promocion promocio interna interno ' +
  'convoca convocan convocado convocada convocados convocadas convocat convocats convocades convocatoria convocatories aprueba aprueban aprova aproven aprobada aprobado relacion relacio relaciones llista llistes llistat lista listas listado provisional provisionales definitiva definitivas definitives definitiu ' +
  'admitidos admitidas excluidos excluidas admeses admesos excloses exclosos persona personas persones aspirante aspirantes aspirants candidat publica publican fecha fechas hora lugar lloc data dates celebracion celebracio realizacion realitzacio ejercicio ejercicios exercici exercicis primer primera segundo segunda ' +
  'plaza plazas places placa cuerpo cuerpos cos cossos escala escalas subescala categoria categorias especialidad especialidades especialitat personal funcionario funcionaria funcionarios funcionarias funcionari funcionaris laboral fijo fija fix fixe estatutario estatutaria estatutari carrera ' +
  'comunidad comunitat autonoma illes balears baleares islas mallorca menorca eivissa formentera ibiza oferta ocupacio empleo publico publica corresponent correspondiente correspondientes reserva discapacidad discapacitat ' +
  'nombra nombran nombramiento nomena nomenament tribunal calificador qualificador composicion composicio modifica modificacion correccion errores errades corrigen superado superat aprobados aprovats ' +
  'mediante mitjancant sistema concurso concurs oposicion oposicio meritos merits enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre gener febrer marc maig juny juliol agost setembre novembre desembre ' +
  'referente relativo relatiu proveer cobrir cubrir cobertura provision provisio varias varies diverses diversas vacante vacantes vacant vacants ayuntamiento ajuntament consell insular universidad universitat ' +
  'encarga encarg encomienda encomiend comision comissio permanente seleccion seleccio sujetos sujeto convenio conveni colectivo col lectiu unico unica anexo incluido incluidos regimen juridico cambio canvi ' +
  'para per por amb con sus las los les els del dels della dell que qual una uno unos unas cada este esta aquesta dicho dicha mismo misma otros otras altres').split(/\s+/));
const raiz = (w) => { if (w.length <= 4) return w; const r = w.replace(/(?:os|as|es|o|a|s)$/, ''); return r.length >= 4 ? r : w; };
// Raíz común castellano/catalán de los nombres de plazas (prefijo de 6 letras; equivalencias para las que no comparten prefijo).
const CA_ES = { trebal: 'trabaj', enginy: 'ingeni', netejo: 'limpia', neteja: 'limpia', mestre: 'maestr', inferm: 'enferm', metge: 'medic', metges: 'medic', zelado: 'celado', ajudan: 'ayudan',
  aparel: 'aparej', fuster: 'carpin', sergen: 'sargen', esport: 'deport', cuiner: 'cocine', magatz: 'almace', lampis: 'fontan', xofer: 'conduc', assess: 'asesor', arxive: 'archiv',
  arxiu: 'archiv', arxius: 'archiv', advoca: 'abogad', lletra: 'letrad', tresor: 'tesore', mitj: 'medi', mitja: 'medi', grau: 'grad', obres: 'obras', obre: 'obras', vigila: 'vigila',
  socors: 'socorr', ensenya: 'ensena', ensenyam: 'ensena', escola: 'escuel', escole: 'escuel', fiscal: 'fiscal', judici: 'judici', sanita: 'sanita' };
const canon = (w) => (/^[a-z]\d{1,2}$/.test(w) ? w : CA_ES[w.slice(0, 6)] || CA_ES[w.slice(0, 5)] || CA_ES[w.slice(0, 4)] || w.slice(0, 6));
// Frases hechas de los títulos que no dicen nada del cuerpo («sistema general de acceso libre», «Administración General del Estado»…).
const FRASES_RELLENO = /sistema general de acceso libre|sistema general|acceso libre|administraci[oó]n general del estado|administraci[oó]n de la comunidad aut[oó]noma(?: de las illes balears)?|administraci[oó] de la comunitat aut[oò]noma(?: de les illes balears)?|comunidad aut[oó]noma de las illes balears|comunitat aut[oò]noma de les illes balears|personal laboral de la administraci[oó]n general del estado/gi;
// Palabras genéricas en un título, pero que distinguen cuerpos («Técnico de Administración General» ≠ «… Especial», «Cuerpo General Administrativo»).
const DEBILES = new Set(['administracion', 'administracio', 'general', 'generales', 'generals', 'estado']);
/** Tokens distintivos (sin palabras genéricas, números ni palabras cortas) en forma canónica castellano/catalán. Conserva los códigos de
 *  grupo («I2», «A1», «T3»), que distinguen convocatorias del mismo día. Con `debiles:false` quita también «administración», «general»… */
export function tokensDistintivos(s, { debiles = true } = {}) {
  const out = new Set();
  for (const w of norm(String(s || '').replace(FRASES_RELLENO, ' ')).split(' ')) {
    if (/^[a-z]\d{1,2}$/.test(w)) { out.add(w); continue; }
    if (DEBILES.has(w)) { if (debiles) out.add(/^administraci/.test(w) ? 'admcion' : w.slice(0, 6)); continue; }
    if (w.length < 4 || /^\d+$/.test(w) || GENERICAS.has(w)) continue;
    const r = raiz(w);
    if (r.length >= 4 && !GENERICAS.has(r)) out.add(canon(r));
  }
  return out;
}

// Departamentos del sumario que agrupan entes distintos: no bastan para decir que dos publicaciones son del mismo organismo.
const DEP_COMPARTIDO = /^(?:universidades|administracion local|comunidad autonoma de|comunitat autonoma|administracio de la comunitat autonoma)/;
const ORGANO_GENERICO_N = /^(?:subsecretaria|secretaria (?:general|estado)|direccion general|presidencia|rectorado|gerencia|direccion|comision permanente|pleno|comision de seleccion|tribunal calificador|presidencia del tribunal calificador)$/;
const ALIAS_ENTE = [[/\bibiza\b/g, 'eivissa'], [/\bmahon\b/g, 'mao'], [/\bciudadela\b/g, 'ciutadella'], [/\bsan antonio\b/g, 'sant antoni'], [/\bsanta eulalia\b/g, 'santa eularia'], [/\bsan jose\b/g, 'sant josep'], [/\bsan juan\b/g, 'sant joan'], [/\bislas baleares\b/g, 'illes balears'], [/\bde las illes\b/g, 'de les illes'], [/\buniversidad\b/g, 'universitat'], [/\bayuntamiento\b/g, 'ajuntament'], [/\bconsejo insular\b/g, 'consell insular']];
const ente = (s) => { let n = norm(s); for (const [re, to] of ALIAS_ENTE) n = n.replace(re, to); return n.replace(/\b(?:de la|del|de los|de las|de|d|des|de sa|de ses|la|el|les|els)\b/g, ' ').replace(/\s+/g, ' ').trim(); };
/** Entidad del título: «del Ayuntamiento de Alaior (Illes Balears)», «de la Universidad de las Illes Balears», «Consell Insular de Mallorca». */
function enteDelTitulo(titulo) {
  const m = /\b((?:Ayuntamiento|Ajuntament|Universidad|Universitat|Consejo Insular|Consell Insular|Consell de (?:Mallorca|Menorca|Formentera)|Diputaci[oó]n|Mancomunidad|Mancomunitat|Cabildo|Consorcio|Consorci)\s+(?:de\s+(?:la\s+|las\s+|les\s+)?|d['’]\s*|del\s+)?[^,(;.]+?)(?:\s*\(|,|;|\.|\s+por\s|\s+per\s|\s+referente|$)/i.exec(String(titulo || ''));
  return m ? ente(m[1]) : null;
}
/** Órgano que firma, según el encabezado del título: «Resolución de 13 de junio de 2026, del Instituto Nacional de Gestión Sanitaria, por…» */
function emisorDelTitulo(titulo) {
  const a = leerActo(String(titulo || '').slice(0, 300), 0);
  if (!a || !a.organismo) return null;
  const n = ente(a.organismo);
  return n && !ORGANO_GENERICO_N.test(norm(a.organismo)) ? n : null;
}
/** Firmas de organismo de un trámite o convocatoria: departamento del BOE (si no es uno compartido), entidad y órgano del título,
 *  organismo del BOIB (cada tramo) y `organismo`. */
function firmasOrganismo(x) {
  const f = new Set();
  const dep = norm(x.departamento || '');
  if (dep && !DEP_COMPARTIDO.test(dep) && x.fuente !== 'boib') f.add('dep:' + dep);
  const e = enteDelTitulo(x.titulo);
  if (e) f.add('org:' + e);
  const em = emisorDelTitulo(x.titulo);
  if (em) f.add('org:' + em);
  const ob = x.organismoBoib || (x.fuente === 'boib' ? x.departamento : '');
  if (ob) for (const parte of String(ob).split(/\s+[—–-]\s+/)) { const n = ente(parte.replace(/\(.*?\)/g, '')); if (n && !/^administracio comunitat autonoma$/.test(n)) f.add('org:' + n); }
  if (x.organismo) {
    // «Subsecretaría, Ministerio de Ciencia, Innovación y Universidades»: el ministerio va entero (su nombre lleva comas)
    const org = String(x.organismo);
    const mi = /\bMinisterio\b.*$/i.exec(org);
    if (mi) f.add('dep:' + norm(mi[0]));
    for (const parte of (mi ? org.slice(0, mi.index) : org).split(/\s*,\s*/)) {
      const n = ente(parte.replace(/\(.*?\)/g, ''));
      if (!n || ORGANO_GENERICO_N.test(norm(parte))) continue;
      f.add('org:' + n);
    }
  }
  return f;
}
function organismoCompatible(t, c) {
  const ft = firmasOrganismo(t), fc = firmasOrganismo(c);
  if (!ft.size || !fc.size) return false;
  const depT = [...ft].filter((x) => x.startsWith('dep:')), depC = [...fc].filter((x) => x.startsWith('dep:'));
  if (depT.length && depC.length && !depT.some((d) => depC.includes(d))) return false; // ministerios distintos: incompatibles
  if (depT.some((d) => depC.includes(d))) return true;
  // nombres (órganos, entes y también los departamentos: «TRIBUNAL DE CUENTAS» = «Presidencia del Tribunal de Cuentas, Tribunal de Cuentas»)
  const nom = (set) => [...set].map((x) => (x.startsWith('dep:') ? ente(x.slice(4)) : x.slice(4)));
  for (const a of nom(ft)) for (const b of nom(fc)) {
    if (a === b) return true;
    const [corto, largo] = a.length <= b.length ? [a, b] : [b, a];
    if (corto.length >= 10 && (` ${largo} `).includes(` ${corto} `)) return true;
  }
  return false;
}

/** Normaliza una convocatoria del pack (`{id,titulo,organismo,publicadoEn,fuente:{id}}`) o un item de sumario (`{identificador,titulo,fecha,departamento,…}`).
 *  Se memoriza por objeto: vincular() se llama una vez por trámite con la misma lista de convocatorias. */
const NORMALIZADAS = new WeakMap();
function comoConvocatoria(c) {
  if (NORMALIZADAS.has(c)) return NORMALIZADAS.get(c);
  const id = c.id || c.identificador;
  const fuente = typeof c.fuente === 'string' ? c.fuente : (c.fuente && c.fuente.id) || c.fuenteId || (/^BOIB-/.test(id || '') ? 'boib' : 'boe');
  // bases en el BOIB de una convocatoria local del BOE («Bases de la convocatoria en: BOIB núm. 125, de 3 de octubre de 2026»)
  const basesBoibFecha = c.basesBoibFecha || ((c.basesEn && boletinesEn(c.basesEn).find((b) => b.diario === 'BOIB')) || {}).fecha || null;
  const out = { ...c, id, fuente, basesBoibFecha, publicadoEn: c.publicadoEn || c.fecha || null, fechaResolucion: c.fechaResolucion || fechaPropia(c.titulo) };
  NORMALIZADAS.set(c, out);
  return out;
}
/** Palabras de un trámite o convocatoria → { spec, all }. `spec`: las del cuerpo/plaza (el `puesto` del pack y el cuerpo citado en el
 *  título; vacío si no hay o son genéricas: «Cuerpos de la Administración General del Estado», «funcionari de carrera»). `all`: las del
 *  título entero (y el puesto). En ambos, sin las palabras del organismo. */
function tokensCuerpo(x, { quitar = '' } = {}) {
  const fuera = tokensDistintivos([x.organismo || '', x.organismoBoib || '', x.departamento || '', enteDelTitulo(x.titulo) || '', emisorDelTitulo(x.titulo) || ''].join(' '));
  const sin = (set) => new Set([...set].filter((w) => !fuera.has(w)));
  const spec = sin(new Set([...tokensDistintivos(x.puesto || ''), ...tokensDistintivos(cuerpoDe(x.titulo) || '')]));
  const all = sin(new Set([...tokensDistintivos(String(x.titulo || '').replace(quitar || '\u0000', ' '), { debiles: false }), ...tokensDistintivos(x.puesto || ''), ...spec]));
  return { spec, all };
}
/** ¿Nombran el mismo cuerpo/plaza? (sin contradicción)
 *  · los dos nombran cuerpo: el de uno está entero en el título del otro, o comparten ≥ 3/4 de las palabras del cuerpo del trámite;
 *  · solo uno lo nombra: alguna de sus palabras está en el título del otro (o el otro título no dice nada distintivo);
 *  · ninguno: alguna palabra distintiva en común (o uno de los títulos no dice nada).  → { compatible, n, j } (n, j: para desempatar) */
function cuerpoCompatible(T, C) {
  const inter = (a, b) => { let k = 0; for (const w of a) if (b.has(w)) k++; return k; };
  const dentro = (a, b) => a.size > 0 && inter(a, b) === a.size;
  let compatible;
  if (T.spec.size && C.spec.size) compatible = dentro(T.spec, C.all) || dentro(C.spec, T.all) || inter(T.spec, C.spec) / T.spec.size >= 0.75;
  else if (T.spec.size) compatible = !C.all.size || inter(T.spec, C.all) > 0;
  else if (C.spec.size) compatible = !T.all.size || inter(C.spec, T.all) > 0;
  else compatible = !T.all.size || !C.all.size || inter(T.all, C.all) > 0;
  const A = T.spec.size ? T.spec : T.all, B = C.spec.size ? C.spec : C.all;
  const n = inter(A, B);
  return { compatible, n, j: n / (A.size + B.size - n || 1) };
}

/**
 * Convocatorias del pack a las que pertenece un trámite. → [id…]; [] si no hay una correspondencia INEQUÍVOCA.
 *  1. La referencia del trámite (fecha de la resolución que convoca, su código «HFP/123/2026», o el boletín donde se publicó).
 *  2. Candidatas: mismo código; o misma fecha de resolución (la del título de la convocatoria, o `fechaResolucion` si viene precalculada);
 *     o publicadas en el boletín citado (BOIB: también las del BOE cuyas bases están en ese BOIB, `basesBoibFecha`). Y anteriores al trámite.
 *  3. Organismo compatible (departamento del BOE, `organismoBoib`, entidad/órgano del título u `organismo`): obligatorio.
 *  4. Cuerpo/categoría sin contradicción (cuerpoCompatible) y, si quedan varias, gana la única con más palabras del cuerpo en común (a
 *     igualdad, la más parecida: Jaccard). Empate → [].
 * `tramite`: { titulo, fecha, departamento?, organismoBoib?, fuenteId?, identificador?, texto? } (un item de sumario del BOE/BOIB; con `texto`
 * se busca la referencia también en el documento). `convocatorias`: las del pack (`basesBoibFecha` se deduce de `basesEn`; con el
 * `departamento`/`organismoBoib` del sumario se afina el organismo) o items de sumario. Opción `{referencia}`: la ya calculada.
 */
export function vincular(tramite, convocatorias, { referencia } = {}) {
  if (!tramite || !Array.isArray(convocatorias) || !convocatorias.length) return [];
  const ref = referencia || referenciaConvocatoria(tramite.titulo, tramite.texto);
  if (!ref.fechas.length && !ref.boletines.length) return [];
  const t = { ...tramite, fuente: tramite.fuenteId || (/^BOIB-/.test(tramite.identificador || '') ? 'boib' : (typeof tramite.fuente === 'string' ? tramite.fuente : 'boe')) };
  const fechaT = tramite.fecha || null;
  const cs = convocatorias.map(comoConvocatoria).filter((c) => c.id && c.id !== tramite.identificador && (!fechaT || !c.publicadoEn || c.publicadoEn <= fechaT));
  const tokT = tokensCuerpo(t, { quitar: ref.literal });
  const elegir = (cands) => {
    const p = [];
    for (const c of cands) {
      if (!organismoCompatible(t, c)) continue;
      const r = cuerpoCompatible(tokT, tokensCuerpo(c));
      if (r.compatible) p.push({ c, n: r.n, j: r.j });
    }
    if (!p.length) return [];
    p.sort((a, b) => b.n - a.n || b.j - a.j);
    if (p.length === 1) return [p[0].c.id];
    return p[0].n > p[1].n || (p[0].n === p[1].n && p[0].j > p[1].j + 1e-9) ? [p[0].c.id] : [];
  };
  // (1) código del acto (único en su diario oficial)
  if (ref.codigo) {
    const cod = ref.codigo.replace(/\s+/g, '');
    const porCodigo = cs.filter((c) => String(c.titulo || '').replace(/\s+/g, '').includes(cod));
    if (porCodigo.length) return elegir(porCodigo);
  }
  const ids = new Set();
  // (2) fecha de la resolución que convoca
  for (const f of ref.fechas) for (const id of elegir(cs.filter((c) => c.fechaResolucion === f))) ids.add(id);
  // (3) boletín de publicación de la convocatoria / de sus bases
  if (!ids.size) for (const b of ref.boletines) {
    const cands = cs.filter((c) => (b.diario === 'BOIB' ? (c.fuente === 'boib' && c.publicadoEn === b.fecha) || c.basesBoibFecha === b.fecha : c.fuente === 'boe' && c.publicadoEn === b.fecha));
    for (const id of elegir(cands)) ids.add(id);
  }
  return [...ids];
}

/* ───────────────────────── 4. fecha, hora y lugar del examen (en el texto) ───────────────────────── */
const PAL_HORA = { una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20,
  quatre: 4, cinc: 5, sis: 6, set: 7, vuit: 8, nou: 9, deu: 10, onze: 11, dotze: 12, tretze: 13, catorze: 14, quinze: 15, setze: 16, disset: 17, divuit: 18, dinou: 19, vint: 20 };
const HORA_SRC = "(?:a\\s+(?:las|les|la)\\s+)(\\d{1,2})(?:\\s*[:.,h]\\s*(\\d{2}))?\\s*(?:h(?:oras|ores)?(?![A-Za-zÀ-ÿ])\\.?|hrs?\\.?)?|(?:a\\s+(?:las|les|la)\\s+)(una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|diecis[eé]is|diecisiete|dieciocho|diecinueve|veinte|quatre|cinc|sis|set|vuit|nou|deu|onze|dotze|tretze|catorze|quinze|setze|disset|divuit|dinou|vint)(?:\\s+(?:y|i)\\s+(media|mitja|quart|cuarto))?\\s+(?:horas|hores)";
function leerHora(s) {
  const m = new RegExp(`^\\s*,?\\s*(?:${HORA_SRC})`, 'i').exec(s);
  if (!m) return null;
  let h, mi = 0;
  if (m[1]) { h = Number(m[1]); mi = m[2] ? Number(m[2]) : 0; } else { h = PAL_HORA[norm(m[3])]; mi = m[4] ? (/media|mitja/i.test(m[4]) ? 30 : 15) : 0; }
  if (!(h >= 0 && h <= 23 && mi >= 0 && mi <= 59)) return null;
  return { hora: `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`, fin: m[0].length };
}
const ORDINAL = /\b(primer|primera|1\.?º|1r|1a|segundo|segunda|segon|segona|2\.?º|2n|tercer|tercera|3r|cuarto|cuarta|quart|quarta|quinto|quinta|cinqu[eè]|[uú]nic[oa]?)\s+(?:ejercicio|prueba|exercici|prova|examen)/i;
const ordinalDe = (s) => { let m, ult = null; const re = new RegExp(ORDINAL.source, 'gi'); while ((m = re.exec(s))) ult = m; if (!ult) return null; const w = norm(ult[1]); return /^(?:primer|primera|1o|1r|1a|1|unic|unica|unico)$/.test(w) ? 1 : /^(?:segundo|segunda|segon|segona|2o|2n|2)$/.test(w) ? 2 : 3; };
const RE_EXAMEN = /\b(?:ejercicios?|pruebas?|ex[aá]men(?:es)?|exercicis?|proves|prova|lectura)\b/i;
// Frases que no dan la fecha del examen: plazos, alegaciones, subsanación, recursos, revisión, sorteo/orden de actuación, publicaciones.
const RE_NO_EXAMEN = /\bplazos?\b|\btermini\b|\bsolicitud|\bsol[·.]?licitud|\binstancia|\bpresentaci[oó]n?\s+de\s+(?:solicitudes|documentaci|instancias|m[eé]rits|m[eé]ritos)|\balegaci|\bal[·.]?legaci|\breclamaci|\bsubsanaci|\besmena\b|\brecurso|\brecurs\b|\brevisi[oó]n?(?![A-Za-zÀ-ÿ])|\bconsulta\b|\bsorteo|\bsorteig|\borden de actuaci|\bordre d['’]actuaci|\bprimer apellido|\bprimer llinatge|\bvista del?\b|\bpublicad[oa]\b|\bpublicat\b|\bpublicaci[oó]n?(?![A-Za-zÀ-ÿ])/i;
// La fecha va introducida por un verbo de celebración (fuerte), por «fecha/data de celebración» o la etiqueta «primer exercici (…): dia …».
const CLAVE_FUERTE = 'tendr[aá]n?\\s+lugar|tindr[aà]n?\\s+lloc|se\\s+celebrar[aá]n?|es\\s+celebrar[aà]n?|celebrar[aà]n?|se\\s+realizar[aá]n?|es\\s+realitzar[aà]n?|realitzar[aà]n?|es\\s+far[aà]n?|dar[aá]n?\\s+comienzo|comen[cç]ar[aà]n?|comenzar[aá]n?';
const CLAVE_MEDIA = '(?:fecha|data|dia)\\s+(?:de\\s+)?(?:celebraci[oó]n?|realitzaci[oó]|realizaci[oó]n|inici|inicio)(?![A-Za-zÀ-ÿ])|ha\\s+acordat\\s+la\\s+data|(?:ejercicio|exercici|prova|prueba)[^.:;]{0,40}\\)\\s*:|(?:ejercicio|exercici|prova|prueba)\\s*:|convoca(?:n)?\\s+a\\s+(?:los|las)\\s+(?:aspirantes|personas|opositores)|es\\s+convoca(?:n)?\\s+(?:a\\s+)?(?:els|les)\\s+(?:aspirants|persones)';
const RE_CLAVE = new RegExp(`(${CLAVE_FUERTE})|(?:${CLAVE_MEDIA})`, 'gi');
const RE_FECHA_DIA = new RegExp(`(?:\\b(?:el|pel|per al|al|en el)\\s+)?(?:(?:pr[oó]xim[oa]?|proper|propera)\\s+)?\\b(?:d[ií]a\\s+)?(?:(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|dilluns|dimarts|dimecres|dijous|divendres|dissabte|diumenge),?\\s+)?${FECHA_SRC}(?:\\s*\\((?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|dilluns|dimarts|dimecres|dijous|divendres|dissabte|diumenge)\\))?`, 'gi');
// Delante de la fecha hay un acto, un boletín, una sesión…: es la fecha de OTRA cosa («Resolución de 28 de julio de 2025», «reunió de data …»).
const RE_FECHA_DE_OTRA = /(?:resoluci[oó]n?|[oó]rden|ordre|acuerdo|acord|decreto|decret|ley|llei|bolet[ií]n|butllet[ií]|BOE|BOIB|sesi[oó]n?|sessi[oó]|reuni[oó]n?|de\s+data|de\s+fecha|en\s+data|en\s+fecha|publicad[oa]|publicat|aprovad[ae]s?|aprobad[oa]s?|signat|firmad[oa]|n[úu]m\.?\s*\d+)\s*(?:[^.;]{0,25})?$/i;

/** Frases (por párrafo y por punto), sin cortar en abreviaturas («c/. Balanguera», «núm. 3», «Sr. »). */
function frasesDe(texto) {
  const out = [];
  for (const par of String(texto || '').split('\n')) {
    let ini = 0;
    const re = /[.;]\s+(?=[A-ZÁÉÍÓÚÀÈÒÇ0-9«"(])/g;
    let m;
    while ((m = re.exec(par))) {
      const antes = par.slice(Math.max(0, m.index - 8), m.index);
      if (/(?:^|[\s(])(?:c\/|C\/|n[úu]m|N[úu]m|art|Art|avda|Avda|av|Av|pl|Pl|sr|Sr|sra|Sra|dr|Dr|dra|Dra|p[àá]g|tel|Tel|aprox|D|Dª|s\/n)$/.test(antes)) continue;
      out.push(par.slice(ini, m.index + 1)); ini = m.index + m[0].length;
    }
    out.push(par.slice(ini));
  }
  return out.map((f) => f.trim()).filter(Boolean);
}

/** Lugar a continuación de la fecha/hora: «, en la Facultad de Derecho …», «a les instal·lacions de …», «en el Aulario …». Hasta el final de la frase. */
function leerLugar(s) {
  const m = /^\s*,?\s*(?:(?:y|i)\s+)?(?:en\s+(?:el|la|los|las)\s+|en\s+(?=[A-ZÁÉÍÓÚ])|a\s+(?:les|la|el|l['’])\s*|al\s+|als\s+)(?!\d)([^;]{4,260})/.exec(s);
  if (!m) return null;
  let lugar = m[1].replace(/\s+/g, ' ');
  const corte = /,\s+(?:acordant|acordando|segons|seg[uú]n|d['’]acord|de acuerdo|conforme|y se|i es|lo que|la qual|el qual|que\s|on\s|donde\s|amb\s|con\s)|\.\s*$|(?<!(?:c|C|s)\/|n[úu]m|N[úu]m|Sr|Sra|Dr|Dra|Avda|avda|pl|Pl)\.\s+(?=[A-ZÁÉÍÓÚÀÈÒÇ])/i.exec(lugar);
  if (corte) lugar = lugar.slice(0, corte.index);
  lugar = lugar.replace(/[,.\s]+$/, '').trim();
  if (/^(?:las|les|la)?\s*\d/.test(lugar) || /^(?:partir|efectos|efectes|trav[eé]s|que|cuyo|cuya)\b/i.test(lugar)) return null;
  return lugar.length >= 4 ? lugar : null;
}

/**
 * Fecha (y hora y lugar, si los hay) del EXAMEN en el texto de un anuncio. Solo si es inequívoca:
 *  · la fecha va introducida por «tendrá lugar / se celebrará / tindrà lloc / es farà…», por «fecha/data de celebración…» o es la etiqueta
 *    «primer exercici (tipus test): dia …», en una frase que habla de un ejercicio/prueba/examen;
 *  · se ignoran las frases de plazos (solicitudes, alegaciones, subsanación, recursos), revisiones, sorteos y publicaciones, y las fechas
 *    que son de otro acto («Resolución de 28 de julio de 2025», «reunió de data …», «BOIB núm. 36 de …»);
 *  · el año tiene que estar escrito;
 *  · si el texto da varias fechas distintas (otros turnos, especialidades o islas) → null; solo se descartan las de ejercicios posteriores
 *    al primero cuando están rotuladas («segon exercici (cas pràctic): dia …»).
 * → { fecha:'AAAA-MM-DD', hora:'HH:MM'|null, lugar:string|null, literal } | null
 */
export function extraerFechaExamen(texto) {
  const frases = frasesDe(texto);
  const cands = [], horarios = new Set();
  for (const f of frases) {
    const examen = RE_EXAMEN.test(f);
    const excluida = RE_NO_EXAMEN.test(f);
    for (const m of f.matchAll(RE_FECHA_DIA)) {
      if (!m[3]) continue; // sin año: no se adivina
      const fecha = iso(m[3], mesNum(m[2]), m[1]);
      if (!fecha) continue;
      const antes = f.slice(0, m.index), tras = f.slice(m.index + m[0].length);
      if (RE_FECHA_DE_OTRA.test(antes.slice(-45)) || /(?:resoluci[oó]n?|[oó]rden|ordre|acuerdo|acord|decreto|decret|ley|llei)\b[^.;:]{0,80}$/i.test(antes.slice(-90)) && !/\bd[ií]a\s*$/i.test(antes)) continue;
      const hh = leerHora(tras);
      // fecha con hora fuera de una frase de examen (otro turno o especialidad en un anexo): cuenta para la ambigüedad
      if (!examen || excluida) { if (hh && !excluida) horarios.add(fecha); continue; }
      // clave de celebración más cercana por delante, sin otra fecha ni palabras de plazo entre la clave y la fecha
      let km = null;
      for (const c of antes.matchAll(RE_CLAVE)) km = c;
      if (!km) { if (hh) horarios.add(fecha); continue; }
      const entre = antes.slice(km.index + km[0].length);
      if (new RegExp(FECHA_SRC, 'i').test(entre) || entre.length > 260) { if (hh) horarios.add(fecha); continue; }
      // la fecha va pegada a la clave («tendrá lugar el 14 de…») o introducida por «día/dia» («pel proper dia 30 de…»)
      if (!/\bd[ií]a\b/i.test(m[0]) && entre.trim().length > 20) continue;
      if (/^\s*(?:hasta|fins|al)\b/i.test(tras) || /\b(?:desde|des de|hasta|fins a)\s*(?:el\s+)?(?:d[ií]a\s+)?$/i.test(antes.slice(-25))) continue;
      const lugar = leerLugar(hh ? tras.slice(hh.fin) : tras);
      // literal EXACTO del texto: la frase entera si es corta; si no, desde poco antes de la clave (≤ 400 car., sin «…»)
      let lit = f;
      if (lit.length > 400) { const ini = f.lastIndexOf(' ', Math.max(0, km.index - 60)) + 1; lit = f.slice(ini, ini + 400).replace(/\s+\S*$/, ''); }
      cands.push({ fecha, hora: hh ? hh.hora : null, lugar, literal: lit.trim(), ord: ordinalDe(antes), fuerte: !!km[1] });
      horarios.add(fecha);
    }
  }
  if (!cands.length) return null;
  // fechas de ejercicios posteriores rotulados («segundo ejercicio: …») no cuentan como ambigüedad del primero
  const posteriores = new Set(cands.filter((c) => c.ord && c.ord > 1).map((c) => c.fecha));
  const primeros = cands.filter((c) => !c.ord || c.ord === 1);
  const distintas = new Set([...horarios].filter((f) => !posteriores.has(f) || primeros.some((c) => c.fecha === f)));
  if (!primeros.length || new Set(primeros.map((c) => c.fecha)).size !== 1 || distintas.size !== 1) return null;
  // la candidata con verbo de celebración y más completa (hora y lugar)
  const peso = (c) => Number(c.fuerte) * 4 + Number(!!c.hora) * 2 + Number(!!c.lugar);
  const mejor = primeros.sort((a, b) => peso(b) - peso(a))[0];
  return { fecha: mejor.fecha, hora: mejor.hora, lugar: mejor.lugar, literal: mejor.literal };
}

/* ───────────────────────── 5. ámbito del trámite ───────────────────────── */
/** Ámbito de una publicación de trámite: BOIB → Illes Balears; BOE → clasificarAmbito (como las convocatorias), salvo los actos del
 *  Ministerio que se dictan «a propuesta de la Consejería/Departamento … de <otra comunidad>» (nombramientos de docentes de cada
 *  comunidad): esos son de esa comunidad. → { ambito, ccaa } */
export function alcanceTramite(item) {
  const it = item || {};
  if (it.fuenteId === 'boib' || /^BOIB-/.test(it.identificador || '')) return { ambito: /\bajuntament|consell insular|consell de (?:mallorca|menorca|formentera)|mancomunitat|consorci/i.test(it.organismoBoib || it.departamento || '') ? 'local' : 'ccaa', ccaa: 'illes-balears' };
  const a = clasificarAmbito(it);
  if (a.ambito !== 'estado') return { ambito: a.ambito, ccaa: a.ccaa };
  const m = /\ba propuesta (?:de la|del|de los|de las)\s+(.{3,220}?)(?:,\s*(?:se|en ejecuci[oó]n|por|y)\s|\s+se\s)/i.exec(it.titulo || '');
  if (m && /consejer[ií]a|conselleria|departamento|departament|consejo de gobierno|gobierno de|junta de|xunta|generalitat|comunidad|comunitat|principado|regi[oó]n/i.test(m[1])) {
    for (const c of CCAA) if (c.organismo.some((re) => re.test(m[1].toLowerCase()))) return { ambito: 'ccaa', ccaa: c.id };
    return { ambito: 'ccaa', ccaa: null };
  }
  return { ambito: 'estado', ccaa: null };
}
/** ¿Entra en el pack de `ccaa`? Estado + esa comunidad (como las convocatorias). */
export function enAlcance(item, ccaa) { const a = alcanceTramite(item); return a.ambito === 'estado' || (!!a.ccaa && a.ccaa === ccaa); }
