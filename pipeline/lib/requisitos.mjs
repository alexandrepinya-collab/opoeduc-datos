// REQUISITOS PARA PRESENTARSE a una convocatoria («¿puedo presentarme?») a partir del texto de las bases (castellano y catalán).
// Determinista, sin IA, sin dependencias.
//
// Regla de veracidad del proyecto: un dato solo se devuelve si aparece de forma inequívoca en el texto; si no, `null`.
// Cada dato devuelto lleva en `literal` el fragmento EXACTO del texto del que sale (texto.includes(literal.x) === true, ≤ 300 car.).
//
//   extraerRequisitos(texto) → null | {
//     titulacion,       // string literal («título de Bachiller o Técnico», «Grau en Infermeria») · string[] si las titulaciones
//                       // alternativas vienen en líneas separadas (lista literal) · null
//     nivelTitulacion,  // 'sin-titulacion'|'certificado-escolaridad'|'eso'|'bachiller-tecnico'|'tecnico-superior'|'grado'|'master'|'doctor'|null
//                       // (el MÍNIMO de las alternativas: lo que basta para presentarse; null si no se reconoce ninguna)
//     grupo,            // 'A1'|'A2'|'B'|'C1'|'C2'|'E'|'AP'|null  ('AP' = agrupaciones profesionales; equivale a la «E» antigua, TREBEP DT 3.ª)
//     grupoPor,         // solo si hay grupo: 'texto' (literal) · 'escala' (escala/subescala/clase, RD 781/1986) · 'titulacion' (TREBEP art. 76
//                       // y DA 6.ª, SOLO si la plaza es de personal FUNCIONARIO: ESO→C2, Bachiller/Técnico→C1, Técnico Superior→B, se admite
//                       // Diplomatura/Ingeniería o Arquitectura técnica→A2, solo Licenciatura/Ingeniería/Arquitectura superior o Doctor→A1,
//                       // sin titulación o certificado de escolaridad→AP; un «Grado» a secas no distingue A1/A2 → null. Nunca para
//                       // laborales ni estatutarios: su grupo depende del convenio o del Estatuto Marco)
//     catalan,          // 'A1'|'A2'|'B1'|'B2'|'C1'|'C2'|null  (nivel de catalán EXIGIDO; los méritos «C1: 2 puntos» no cuentan)
//     carnet,           // ['B'], ['A2','B']… (clases del permiso de conducir exigido) | null
//     edad,             // {min: 16|18|…|null, max: int|null} | null — `max` solo si hay un límite explícito distinto de la jubilación,
//                       // expresado como la edad máxima (en años cumplidos) con la que se puede participar: «no haber cumplido 36» → 35
//     nacionalidad,     // 'espanola' (solo española) · 'ue' (española o de la UE/libre circulación, art. 57 TREBEP) ·
//                       // 'cualquiera' (también extranjeros con residencia legal) · null
//     tasa,             // {euros, reducciones?:[{motivo, tipo:'exencion'|'reduccion', porcentaje?, euros?, categoria?, literal}]} | null
//                       // motivo: 'desempleo'|'discapacidad'|'familia-numerosa'|'familia-monoparental'|'victimas-terrorismo'|'violencia-genero'|'renta-minima'
//                       // `euros`: importe del acceso libre (si las bases dan otro para promoción interna, se ignora). Sin importe → null.
//     presentacion,     // {sede: url|null, medios: 'electronica'|'presencial'|'ambas'|null} | null
//     literal,          // {campo: fragmento exacto} para cada campo no nulo (grupo, nivelTitulacion y presentacion incluidos; además
//                       // `edadMax` si el máximo sale de otra frase y `presentacionMedios` si los medios salen de otra frase que la sede).
//                       // Las reducciones de la tasa llevan su propio `literal`.
//     motivos?          // {campo: texto} solo cuando un campo queda en null porque el texto da valores distintos (varias plazas/categorías)
//   }
// Devuelve null si no se encuentra ningún requisito (extractos del BOE que remiten a las bases, anuncios de trámite…).
//
// No confunde: méritos del concurso («nivell C1 de català: 2 punts», «permís C: 1,5 punts»), requisitos del TRIBUNAL («titulación igual o
// superior»), requisitos de PROMOCIÓN INTERNA («pertenecer al subgrupo C2»), el temario («Reglamento General de Conductores»), la
// documentación que se aporta (DNI o permiso de conducir como identificación), retribuciones en euros ni el grupo de un convenio laboral
// («grup professional B del conveni»). Con varias plazas o categorías con requisitos distintos devuelve lo común y deja en null (con
// `motivos`) lo que difiere.

/* ───────────── utilidades de texto ───────────── */
const sinTildes = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const MAX_LIT = 300;

function lineasDe(texto) {
  const out = [];
  let pos = 0;
  for (const txt of texto.split('\n')) { out.push({ ini: pos, fin: pos + txt.length, txt }); pos += txt.length + 1; }
  return out;
}
/** Frases de una línea (con posiciones absolutas): corta en «. »/«; » seguidos de mayúscula, comilla o paréntesis. */
function frasesDe(l) {
  const out = [];
  const re = /[.;](?=\s+[A-ZÁÉÍÓÚÀÈÒÇÑÜ«"“(¿¡–-])/gu;
  let a = 0, m;
  while ((m = re.exec(l.txt))) {
    const e = m.index + 1;
    if (l.txt.slice(a, e).trim()) out.push({ ini: l.ini + a, fin: l.ini + e, txt: l.txt.slice(a, e) });
    a = e;
  }
  if (l.txt.slice(a).trim()) out.push({ ini: l.ini + a, fin: l.fin, txt: l.txt.slice(a) });
  return out;
}
/** Fragmento literal [ini, fin) del texto, sin espacios en los bordes y de ≤ 300 caracteres alrededor del foco [fa, fb). */
function literalDe(texto, ini, fin, fa = ini, fb = fin) {
  while (ini < fin && /\s/.test(texto[ini])) ini++;
  while (fin > ini && /\s/.test(texto[fin - 1])) fin--;
  if (fin - ini > MAX_LIT) {
    let a = Math.max(ini, Math.min(fa - 40, fb - MAX_LIT));
    if (a > ini) { const sp = texto.indexOf(' ', a); if (sp >= 0 && sp < a + 25 && sp < fa) a = sp + 1; }
    let b = Math.min(fin, a + MAX_LIT);
    if (b < fin) { const sp = texto.lastIndexOf(' ', b); if (sp > Math.max(a, fb)) b = sp; }
    ini = a; fin = b;
    while (ini < fin && /\s/.test(texto[ini])) ini++;
    while (fin > ini && /\s/.test(texto[fin - 1])) fin--;
  }
  return texto.slice(ini, fin);
}
const unicos = (xs) => [...new Set(xs)];

/* ───────────── secciones de las bases (requisitos, solicitudes, tasas, méritos, tribunal…) ───────────── */
const ORD = 'primera|segunda|tercera|cuarta|quinta|sexta|s[eé]ptima|octava|novena|d[eé]cima|und[eé]cima|duod[eé]cima|decimo\\p{L}*|decimotercera|primer[ao]?|segon[a]?|tercer[a]?|quart[a]?|cinqu[eè]n?a?|sis[eè]n?a?|set[eè]n?a?|vuit[eè]n?a?|nov[eè]n?a?|des[eè]n?a?|onz[eè]n?a?|dotz[eè]n?a?|tretz[eè]n?a?|catorz[eè]n?a?';
const RE_ROTULO_TOP = new RegExp(String.raw`^\s*(?:bases?\s+(?:${ORD}|\d{1,2}|[ivxl]{1,5})(?:[aªºr]|ena|\.ª)?(?![\p{L}])\s*[.:\-–—)]*|(?:${ORD})(?![\p{L}])\s*[.:\-–—)]+|[ivxl]{1,6}\s*[.)\-–—]+(?=\s)|\d{1,2}\s*[.)\-–—]+(?=\s)|(?:anexo|annex|ap[eè]ndix|ap[eé]ndice)(?![\p{L}])\s*[\divxl]*\s*[.:\-–—]*)`, 'iu');
const RE_ROTULO_SUB = /^\s*(?:\d{1,2}(?:\.\d{1,2}){1,3}\.?\s*[.)\-–—]?(?=\s)|[a-zA-Z]\s*[.)\-–—](?=\s)|[-–—•·*]\s)/u;
const CLASES_FUERTES = new Set(['promocion', 'documentacion', 'formulario', 'meritos', 'tribunal', 'tasas', 'solicitudes', 'requisitos', 'temario', 'proceso', 'objeto']);

/** Tipo de sección a partir del texto de un rótulo (sin la numeración). null si no se reconoce. */
function claseDeRotulo(s) {
  const t = sinTildes(s).replace(/·/g, '');
  if (/^\W*(?:expos|expongo|declar|solicit\b|sollicit\b|dades personals|datos personales|model(?:o)?\s+(?:de\s+)?(?:sollicitud|solicitud|instanc|sol)|instancia\b|autobarem|full d.autobarem|hoja de autobaremo)/.test(t)) return 'formulario';
  if (/promocio(?:n)? interna|canvi de regim|cambio de regimen|personal militar|cupos? de reserva|turno restringido|torn restringit/.test(t)) return 'promocion';
  if (/acreditacio|documentacio|documents? (?:a |que )|presentacio de documents|nomenament|nombramiento|presa de possessio|toma de posesion|curs selectiu|curso selectivo|periode de practiques|periodo de practicas/.test(t)) return 'documentacion';
  if (/merit|barem|fase de concurs|concurs de merits|valoracio|autobaremaci|experiencia profesional|experiencia professional|cursos de formaci|formacio i perfeccionament|formacion y perfeccionamiento|altres titulacions|otras titulaciones|antiguitat|antiguedad|serveis prestats|servicios prestados|^\W*formacio\b|^\W*formacion\b/.test(t)) return 'meritos';
  if (/tribunal|organ(?:o)? de seleccio|comisio(?:n)? (?:de )?(?:seleccio|valoracio)|comissio (?:de )?(?:seleccio|valoracio|tecnica)|organ qualificador|organo calificador|assessor|asesor/.test(t)) return 'tribunal';
  if (/^\W*requisit|^\W*condicion|^\W*condicio|requisits? (?:de|dels|per|generals|especifics|d)|requisitos? (?:de|generales|especificos|para|obligatorios|minimos|adicionales)|condicions? (?:generals? )?(?:de les persones|dels aspirants|d.admissio|de participacio|per participar)|condiciones? (?:generales? )?(?:de los|de las|de admision|de participacio|para participar)|qui (?:pot|poden) participar|quien(?:es)? (?:puede|pueden) participar/.test(t)) return 'requisitos';
  if (/\btasas?\b|\btaxes?\b|\btaxa\b|drets d.examen|derechos de examen|drets de participacio|derechos de participacio|pago de|pagament|abonament|ingreso de/.test(t)) return 'tasas';
  if (/solicitud|sollicitud|sol.licitud|instancies|instancias|presentacio(?:n)? de (?:solicitudes|sol|instanc)|plazo de presentacio|termini de presentacio|inscripcio|forma de presentacio|lloc de presentacio|lugar de presentacio/.test(t)) return 'solicitudes';
  if (/objecte|objeto|caracteristiques|caracteristicas|normes generals|normas generales|descripcio|denominacio|places convocades|plazas convocadas|disposicions generals|disposiciones generales|ambit d.aplicacio|ambito de aplicacion|legislacio|normativa aplicable|regim juridic|retribucions|retribuciones|funcions|funciones/.test(t)) return 'objeto';
  if (/temari|programa|\btemas?\b|materias|contingut de les proves|contenido de las pruebas/.test(t)) return 'temario';
  if (/exercici|ejercicio|proves|pruebas|\bprova\b|\bprueba\b|fase d.oposicio|fase de oposicio|sistema selectiu|sistema selectivo|procediment de seleccio|procedimiento de seleccion|proceso selectivo|proces selectiu|desenvolupament|desarrollo|calendari|qualificacio|calificacio|puntuacio|llista|lista|relacio d.aprovats|relacion de aprobados|bolsa|borsa|periode de prova|periodo de prueba|admissio|admision|admitid|recurs|impugnaci|proteccio de dades|proteccion de datos|incompatib/.test(t)) return 'proceso';
  // Subapartados de los requisitos (débiles: no sacan de méritos, tribunal… pero sí de «objeto/otro»)
  if (/^\W*(?:titulacio|titulos? |titols? |nacionalit|nacionalidad|edat|edad|capacitat|capacidad|habilitacio|permis de condu|permiso de condu|carnet|coneixements? de (?:la )?llengua|conocimientos? de (?:la )?lengua|idioma|llengua catalana|lengua catalana|catala)/.test(t)) return 'requisitos-sub';
  return null;
}

/** ¿Es un rótulo? → {nivel:'top'|'sub'|'suelto', clase} | null. «3.2 Nacionalidad: Las personas aspirantes…» es un apartado, no un rótulo. */
function rotuloDe(txt) {
  const s = txt.replace(/[\u200b-\u200d\ufeff]/g, '').trim();
  if (!s || s.length > 160) return null;
  const palabras = s.split(/\s+/).length;
  const letras = s.replace(/[^\p{L}]/gu, '');
  const mayus = letras.length >= 6 && letras.replace(/[^\p{Lu}]/gu, '').length / letras.length >= 0.8;
  const top = RE_ROTULO_TOP.exec(s);
  const sub = !top && RE_ROTULO_SUB.exec(s);
  const resto = (top ? s.slice(top[0].length) : sub ? s.slice(sub[0].length) : s).trim();
  const nResto = resto ? resto.split(/\s+/).length : 0;
  const titular = nResto <= 12 && !/[,;]$/.test(resto) && !/:\s*\S+(?:\s+\S+){2,}/.test(resto) && !/\.\s+\p{L}/u.test(resto);
  if (top && (titular || mayus)) return { nivel: 'top', clase: claseDeRotulo(resto || s) || 'otro' };
  if (mayus && palabras >= 2 && palabras <= 18 && !/:\s*\S/.test(s)) return { nivel: 'top', clase: claseDeRotulo(s) || 'otro' };
  if (sub && titular && nResto >= 1) return { nivel: 'sub', clase: claseDeRotulo(resto) };
  if (!top && !sub && (palabras <= 8 || (palabras <= 14 && /^\W*(?:requisit|condicion)/i.test(s))) && !/[,;]$/.test(s) && !/[.;,:]\s*\S/.test(s)) {
    const c = claseDeRotulo(s);
    // un rótulo suelto solo cuenta si empieza por la palabra clave («Requisitos generales de participación», «Pago de las tasas»)
    if (c && (c === 'requisitos-sub' || /^\W*(?:requisit|condici|pago|pagament|plazo|termini|presentaci|solicitud|sol·licitud|tasa|taxa|drets|derechos|m[eèé]rit|barem|tribunal|[oò]rgan|temari|programa|document|acreditaci|exp[oò]s|declar|sol·licit|objec|objet|caracter|promoci|fase|exercici|ejercicio|proves|pruebas)/i.test(s))) return { nivel: 'suelto', clase: c };
  }
  return null;
}

/** Etiqueta cada línea con la sección en la que está. */
function seccionar(lineas) {
  let sec = 'inicio';
  for (const l of lineas) {
    const r = rotuloDe(l.txt);
    if (r) {
      if (r.nivel === 'top') sec = r.clase === 'requisitos-sub' ? (SECS_FUERA.has(sec) ? sec : 'requisitos') : r.clase;
      else if (r.clase && CLASES_FUERTES.has(r.clase)) sec = r.clase;
      else if (r.clase === 'requisitos-sub' && (sec === 'inicio' || sec === 'objeto')) sec = 'requisitos';
      l.rotulo = true;
    }
    l.sec = sec;
  }
  return lineas;
}
// Secciones de las que un rótulo débil («TITULACIÓ ACADÈMICA» dentro del baremo) no saca.
const SECS_FUERA = new Set(['meritos', 'tribunal', 'proceso', 'documentacion', 'formulario', 'temario', 'promocion']);
// Secciones donde puede estar un requisito (con ancla de requisito fuera de «requisitos»). Nunca: méritos, tribunal, promoción interna,
// documentación, formularios, temario ni desarrollo de las pruebas.
const SECS_REQ = new Set(['requisitos', 'inicio', 'objeto', 'otro']);

/* ───────────── vinculación (funcionario / laboral / estatutario) ───────────── */
// Coletillas que nombran los tres regímenes (o el de otros) sin decir el de la plaza.
const RE_VINC_COLETILLA = /cambio de regimen juridico[^.]{0,160}|canvi de regim juridic[^.]{0,160}|personal laboral fijo que desempene[^.]{0,120}|funcionaritzaci\w*|funcionarizaci\w*|personal funcionario,?\s+estatutario\s+(?:y|o)\s+laboral|personal funcionari,?\s+estatutari\s+(?:i|o)\s+laboral|el personal funcionario espanol de organismos internacionales|el personal funcionari espanyol d.organismes internacionals|(?:para|per a)\s+el\s+acceso\s+a\s+cuerpos\s+o\s+escalas\s+de\s+(?:personal\s+)?funcionari[oa]?s?(?:\s+de\s+carrera)?|per\s+a\s+l.acces\s+a\s+cossos\s+o\s+escales\s+de\s+(?:personal\s+)?funcionari(?:s)?(?:\s+de\s+carrera)?|funcionari[oa]?s?\s+de\s+carrera,?\s+(?:personal\s+)?estatutari[oa]?\s+fij?x?[oa]?\s+o\s+(?:personal\s+)?laboral|funcionari[oa]?s?\s+(?:de\s+carrera\s+)?(?:o|i|y|i\/o|y\/o)\s+(?:personal\s+)?laboral(?:s|es)?\s+fi(?:x|j)[oa]?s?(?=[^.]{0,60}(?:tribunal|organ|comissio|comision|membres|miembros))/g;
function vinculacionDe(lineas) {
  const zona = lineas.filter((l) => l.sec === 'inicio' || l.sec === 'objeto' || l.sec === 'requisitos').map((l) => l.txt).join('\n').slice(0, 12000) ||
    lineas.map((l) => l.txt).join('\n').slice(0, 4000);
  const t = sinTildes(zona).replace(RE_VINC_COLETILLA, ' ');
  const cuenta = (re) => (t.match(re) || []).length;
  const f = cuenta(/funcionari[oa]?s? de carrera|personal funcionari[oa]?\b|funcionaris? de carrera|nombrad[oa]s? funcionari|cuerpos? (?:de|del|general|superior|especial|tecnico)\b|\bcos (?:de|d.|superior|especial)|escala d.administracio|escala de administracio|subescala|escala (?:superior|ejecutiva|basica|tecnica|de gestion|administrativa|auxiliar)/g);
  const lab = cuenta(/personal laboral|laboral fi(?:x|j)|contractacio laboral|contrato laboral|contracte laboral|laboral indefinid|contratacion laboral|contracte (?:de treball )?indefinit/g);
  const est = cuenta(/personal estatutari|estatutario fijo|estatutari fix|condicion de personal estatutario/g);
  const tot = f + lab + est, max = Math.max(f, lab, est);
  if (!tot) return null;
  // un régimen claramente dominante (las otras menciones son de pasada: «pruebas de personal funcionario…» en una laboral)
  if (max !== tot && !(max >= 2 && max >= 3 * (tot - max))) return null;
  return f === max ? 'funcionario' : lab === max ? 'laboral' : 'estatutario';
}

/* ───────────── exclusiones por línea ───────────── */
const RE_MERITO = /\bpunt(?:s|os?)?\b|\bvalorables?\b|\bpuntua(?:ci|r)|\bvalorar|\bvalorar[aà]n?\b|\bes valorar|\bse valorar|\bvalor(?:en|an)\b|\bm[eèé]rits?\b|\bbarem|superior al? (?:requerit|exigit|requerido|exigido)|superiors? als? (?:exigits?|requerits?)/i;
const RE_TRIBUNAL = /tribunal|[oò]rgan(?:o)? de selecci|[oò]rgano calificador|vocal(?:es|s)?\b|asesor|assessor|comisi[oó]n? de (?:selecci|valoraci)|comissi[oó] de (?:selecci|valoraci)|membres? de la comissi|miembros de la comisi/i;

/* ───────────── NACIONALIDAD ───────────── */
const RE_NAC = /nacionalidad|nacionalitat|\bser\s+espa[nñ]ol|\bser\s+espanyol|\bespanyol(?:a|s|es)?\s+o\s+nacional|\bespa[nñ]ol(?:a|es|as)?\s+o\s+nacional|ciutadans?\s+espanyols?\s+o/i;
const RE_NAC_REQ = /^\W*(?:\d{1,2}(?:\.\d{1,2}){0,3}\.?\s*[.)\-–—]?\s*|[a-z]\s*[.)\-–—]\s*|[-–—•·*]\s*)*(?:(?:la\s+)?nacionalidad|(?:la\s+)?nacionalitat|(?:tener|tenir|poseer|posseir|ostentar|disposar\s+de)\s+(?:la\s+)?(?:nacionalidad|nacionalitat)|(?:ser|esser)\s+(?:espa[nñ]ol|espanyol|ciutad|ciudadan|nacional)|cal\s+tenir\s+(?:la\s+)?nacionalitat|(?:las|les)\s+(?:personas|persones)\s+(?:aspirantes|aspirants|candidatas|candidates)\s+(?:deber[aá]n|hauran\s+de|han\s+de)\s+(?:tener|poseer|tenir|posseir)\s+(?:la\s+)?nacionali|s[oó]lo\s+podr[aá]n\s+participar|nom[eé]s\s+(?:podran|poden)\s+participar|podr[aá]n\s+participar[^.]{0,60}nacionalidad)/i;
const RE_NAC_NEG = /no\s+(?:tengan|posean|tinguin|tenguin|posseeixin|posseesquin|tengui|tingui|posea|tenga|sean|siguin|tienen|tenen|tener|tenir|poseer|posseir|ostenten)\s+(?:la\s+)?(?:nacionalidad|nacionalitat)|en\s+(?:el\s+)?cas(?:o)?\s+de\s+(?:no\s+)?(?:ser|tenir|tener|posseir|poseer)\s+(?:nacional|la\s+nacionali)|(?:ser|sea|sigui)\s+nacional\s+d(?:e|['’])\s*(?:otro|un\s+altre|altres|otros)\s+estad/i;
const RE_NAC_NO = /tribunal|documento nacional|document nacional|\bDNI\b|\bNIE\b|pasaporte|passaport|fotoc[oò]pia|c[oò]pia|acreditar(?:\s+la)?\s+(?:seva\s+|su\s+)?nacionalitat|acreditar\s+(?:la\s+)?nacionalidad|acreditaci[oó]n? de la nacionali|homolog|certificat de nacionalitat|nacionalidad del (?:c[oó]nyuge|aspirante)/i;
const RE_NAC_ITEM = /uni[oó]n? europea|uni[oó] europea|estados?\s+miembros?|estats?\s+membres?|c[oó]nyuge|c[oò]njuge|descendientes|descendents|extranjer|estranger|residencia|resid[eè]ncia|residir|resident|legalidad|legalitat|mercado laboral|mercat laboral|libre circulaci|lliure circulaci|tratados|tractats|nacionales|nacionals|espacio econ|espai econ|art[ií]cul?o?\s*57|article\s*57/i;
const RE_ITEM_NUEVO = /^\s*(?:\d{1,2}(?:\.\d{1,2}){0,3}\.?\s*[.)\-–—]?\s*|[a-z]\s*[.)\-–—]\s*|[-–—•·*]\s*)?(?:edad|edat|tener cumplid|tenir (?:complert|complit|\d)|haver complert|haber cumplido|titulaci|estar en posesi|estar en possessi|posseir|poseer|capacidad|capacitat|habilitaci|no (?:haber|haver|estar|patir|padecer|hallarse|trobar)|no ser|abonar|haber abonado|haver abonat|tasas?|taxa|acreditar|conocimiento|coneixement|permiso|perm[ií]s|carnet|compromiso|comprom[eé]s)/i;

const RE_NAC_CUALQ = /situacion de legalidad|situacio de legalitat|habilite a residir|habiliti a residir|acceder sin limitaciones al mercado laboral|accedir sense limitacions al mercat laboral|extranjer[oa]s?\s+(?:con|que tengan)\s+residencia|estrangers?\s+(?:amb|que tenguin|que tinguin)\s+residencia|residencia legal|permis de residencia|permiso de residencia|autoritzacio de residencia|autorizacion de residencia|permis de treball|permiso de trabajo|autorizacion de trabajo|resideixi legalment|residan legalmente|residen legalmente/;
const RE_NAC_UE = /union europea|unio europea|estados? miembros?|estats? membres?|libre circulacion de trabajadores|lliure circulacio de treballadors|lliure circulacio dels treballadors|espacio economico europeo|espai economic europeu|articulo 57|article 57|art\. ?57|otra nacionalidad|altra nacionalitat|alguna altra de les que permeten/;
function clasificarNacionalidad(w, vinc) {
  let t = sinTildes(w);
  // el título del RD 543/2001 menciona la libre circulación aunque el cuerpo esté reservado a españoles
  t = t.replace(/sobre (?:el )?acceso al empleo publico[^.;]*?(?:libre circulacion de trabajadores|organismos publicos)/g, ' ');
  if (/(?:solo|solamente|unicamente|exclusivamente|nomes|unicament|exclusivament)\s+(?:podran|poden|podra|pot|se admitiran|s.admetran)\s+(?:participar|presentar|concorrer|concurrir|acceder|accedir)[^.;]{0,90}nacionali(?:dad|tat)\s+espa/.test(t)) return 'espanola';
  if (RE_NAC_CUALQ.test(t)) return 'cualquiera';
  const ueExplicita = /union europea|unio europea|estados? miembros?|estats? membres?|libre circulacion de trabajadores|lliure circulacio de treballadors|lliure circulacio dels treballadors|espacio economico europeo|espai economic europeu/.test(t);
  const art57 = /articulo 57|article 57|art\. ?57|otra nacionalidad|altra nacionalitat|alguna altra de les que permeten/.test(t);
  if (ueExplicita) return 'ue';
  if (art57) return vinc === 'laboral' ? null : 'ue'; // art. 57.4: para el personal laboral el art. 57 abre también a extranjeros residentes
  if (/nacionalidad espanola|nacionalitat espanyola|ser espanol|ser espanyol/.test(t)) return 'espanola';
  return null;
}

function extraerNacionalidad(texto, L, vinc) {
  const res = [];
  for (let i = 0; i < L.length; i++) {
    const l = L[i];
    if (!SECS_REQ.has(l.sec) || !RE_NAC.test(l.txt) || RE_NAC_NO.test(l.txt) || !RE_NAC_REQ.test(l.txt) || RE_NAC_NEG.test(l.txt.slice(0, 160))) continue;
    if (/cualquiera que sea su nacionalidad|qualsevol que sigui la seva nacionalitat/i.test(l.txt) && !/(?:tener|tenir|poseer|posseir|ser)\s+(?:la\s+)?(?:nacionalidad|nacionalitat)/i.test(l.txt)) continue;
    const t = l.txt;
    // un tema del programa («5. La nacionalidad española: adquisición, conservación y pérdida») no es un requisito
    if (/^\W*tema\s*\d|adquisici[oó]n?,?\s+(?:conservaci|p[eè]rdua|p[eé]rdida)|:\s*(?:concepto|concepte|r[eè]gim|r[eé]gimen|clases|classes|principios|principis)\b/i.test(t)) continue;
    const esEncabezado = l.rotulo || /^\W*(?:\d{1,2}(?:\.\d{1,2})*\.?\s*|[a-z]\s*[.)]\s*)?(?:nacionalidad|nacionalitat)\s*[.:]?\s*$/i.test(t);
    if (!esEncabezado && !/tener|tenir|tindre|poseer|posseir|ostentar|\bser\b|\besser\b|\bcal\b|deber[aá]n|haur|podr[aá]n|requisit|nom[eé]s|s[oó]lo|[uú]nicamente/i.test(t)) continue;
    // ventana: la línea y las siguientes que siguen hablando de nacionalidad (a. nacionales UE, b. cónyuges…)
    let j = i;
    while (j + 1 < L.length && j - i < 7) {
      const s = L[j + 1];
      if (s.rotulo && !RE_NAC_ITEM.test(s.txt)) break;
      if (RE_ITEM_NUEVO.test(s.txt) && !RE_NAC_ITEM.test(s.txt.slice(0, 80))) break;
      if (!RE_NAC_ITEM.test(s.txt) && !/podr[aá]n participar|podran participar|poden participar|ser[aà]n? admes|seran admesos|tamb[eé]/i.test(s.txt)) break;
      j++;
    }
    const w = L.slice(i, j + 1).map((x) => x.txt).join('\n');
    const v = clasificarNacionalidad(w, vinc);
    if (!v) continue;
    // literal: la línea que decide (la de la UE/residencia si está más abajo), o la ventana entera si cabe
    let a = l.ini, b = L[j].fin;
    if (b - a > MAX_LIT) {
      // la línea que lo decide (sobre el texto sin tildes: mismas posiciones, NFD solo quita marcas combinantes tras normalizar NFC)
      const clave = v === 'espanola' ? /nacionalidad espa|nacionalitat espanyola|ser espa/ : v === 'cualquiera' ? RE_NAC_CUALQ : RE_NAC_UE;
      const k = L.slice(i, j + 1).find((x) => clave.test(sinTildes(x.txt))) || l;
      const m = clave.exec(sinTildes(k.txt)); // sin tildes los caracteres compuestos (NFC) conservan la posición
      a = k.ini; b = k.fin;
      res.push({ v, lit: literalDe(texto, a, b, m ? a + m.index : a, m ? a + m.index + m[0].length : a), pos: a });
    } else res.push({ v, lit: literalDe(texto, a, b), pos: a });
    i = j;
  }
  return decidir(res, 'nacionalidad', 'las bases dan nacionalidades distintas (varias plazas o categorías)');
}

/** Un valor si todos los candidatos coinciden; si no, null con motivo. */
function decidir(cands, campo, motivoConflicto, clave = (x) => JSON.stringify(x.v)) {
  if (DEPURA[campo]) DEPURA[campo].push(...cands);
  if (!cands.length) return { v: null };
  const k = unicos(cands.map(clave));
  if (k.length === 1) return { v: cands[0].v, lit: cands[0].lit, extra: cands[0] };
  return { v: null, motivo: motivoConflicto, campo };
}
const DEPURA = {};

/* ───────────── EDAD ───────────── */
const EDAD_PAL = { dieciseis: 16, dieciocho: 18, diecisiete: 17, setze: 16, disset: 17, divuit: 18, devuit: 18, veinte: 20, vint: 20, veintiun: 21, veintiuno: 21, 'vint-i-un': 21,
  treinta: 30, trenta: 30, treintaicinco: 35, 'trenta-cinc': 35, cuarenta: 40, quaranta: 40 };
const EDAD_NUM = String.raw`(\d{2}|diecis[eé]is|dieciocho|diecisiete|setze|disset|divuit|devuit|veinte|vint|veinti[uú]n|veintiuno|vint-i-un|treinta(?:\s+y\s+\p{L}+)?|trenta(?:-\p{L}+)?|cuarenta(?:\s+y\s+\p{L}+)?|quaranta(?:-\p{L}+)?|cincuenta(?:\s+y\s+\p{L}+)?|cinquanta(?:-\p{L}+)?)`;
const UNIDADES = { uno: 1, un: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, u: 1, dues: 2, quatre: 4, cinc: 5, sis: 6, set: 7, vuit: 8, nou: 9 };
function edadNum(s) {
  if (!s) return null;
  const t = sinTildes(s).trim();
  if (/^\d{2}$/.test(t)) return Number(t);
  if (EDAD_PAL[t.replace(/\s+/g, '')] != null) return EDAD_PAL[t.replace(/\s+/g, '')];
  const m = /^(treinta|trenta|cuarenta|quaranta|cincuenta|cinquanta)(?:\s+y\s+|-)(\p{L}+)$/u.exec(t);
  if (m) { const base = { treinta: 30, trenta: 30, cuarenta: 40, quaranta: 40, cincuenta: 50, cinquanta: 50 }[m[1]]; const u = UNIDADES[m[2]]; return u ? base + u : null; }
  return EDAD_PAL[t] ?? null;
}
const PAR = String.raw`(?:\s*\(\s*\d{2}\s*\))?`;
const RE_EDAD_MIN = [
  new RegExp(String.raw`(?:tener|tenir|tindre|haber|haver|ser)\s+(?:cumplid[oa]s?|complert[se]?|complit[se]?|compliments?|acomplert[se]?|fet[se]?)?\s*(?:o\s+cumplir\s+en\s+el\s+a[nñ]o\s+en\s+curso\s+)?(?:los\s+|las\s+|els\s+|les\s+)?${EDAD_NUM}${PAR}\s*(?:a[nñ]os|anys)`, 'iu'),
  new RegExp(String.raw`${EDAD_NUM}${PAR}\s*(?:a[nñ]os|anys)\s+(?:de\s+edad,?\s+|d['’]edat,?\s+)?(?:cumplid|complert|complit|acomplert|fets)`, 'iu'),
  new RegExp(String.raw`(?:ser|esser)\s+(?:mayor(?:es)?|majors?)\s+de\s+${EDAD_NUM}${PAR}\s*(?:a[nñ]os|anys)`, 'iu'),
  new RegExp(String.raw`(?:edad|edat)\s+m[ií]nima\s+(?:de\s+)?${EDAD_NUM}${PAR}\s*(?:a[nñ]os|anys)`, 'iu'),
  /\b(?:ser|esser)\s+(?:mayor\s+de\s+edad|major\s+d['’]edat)\b/iu
];
const RE_EDAD_MAX = new RegExp(String.raw`(no\s+(?:haber|haver)\s+(?:cumplido|complert|complit|fet)|no\s+(?:superar|sobrepasar|sobrepassar|excedir|exceder|tenir\s+m[eé]s\s+de|tener\s+m[aá]s\s+de)|edad\s+m[aá]xima\s+de|edat\s+m[aà]xima\s+de|menor(?:es)?\s+de|no\s+alcanzar[^.;]{0,40}?edad\s+m[aá]xima\s+de)\s+(?:la\s+edad\s+de\s+|l['’]edat\s+de\s+|los\s+|els\s+)?${EDAD_NUM}${PAR}\s*(?:a[nñ]os|anys)`, 'giu');
const RE_EDAD_LINEA = /\b(?:edad|edat)\b|a[nñ]os|anys|mayor de edad|major d.edat/i;
const RE_EDAD_NO = /sotasignat|sotasignada|subscriu|suscrib|abajo firmante|declar[ao]\b|\bDNI\b|\bNIE\b|c[oó]nyuge|c[oò]njuge|descendient|descendents|hij[oa]s|fills|antig[uü]edad|antiguitat|experiencia|experi[eè]ncia|servicios prestados|serveis prestats|empate|empat\b|de m[aá]s edad|de m[eé]s edat|sexo|sexe|barem|prueba f[ií]sica|prova f[ií]sica|proves f[ií]siques|pruebas f[ií]sicas|marca|segundos|segons\b|tribunal|vida laboral|cotizaci|cotitzaci|a[nñ]os de servicio|anys de servei|vigencia|vig[eè]ncia|caducitat|caducidad|residencia|resid[eè]ncia|per[ií]odo de|per[ií]ode de|durante\s+(?:los|\d)|durant\s+(?:els|\d)|[uú]ltimos|darrers|anteriores a|anteriors a/i;

function extraerEdad(texto, L) {
  const mins = [], maxs = [];
  for (const l of L) {
    if (!SECS_REQ.has(l.sec) || !RE_EDAD_LINEA.test(l.txt)) continue;
    for (const f of frasesDe(l)) {
      if (RE_EDAD_NO.test(f.txt) || RE_MERITO.test(f.txt)) continue;
      let min = null, mm = null;
      for (const re of RE_EDAD_MIN) {
        const m = re.exec(f.txt);
        if (!m) continue;
        const v = m[1] ? edadNum(m[1]) : 18;
        if (v != null && v >= 14 && v <= 30) { min = v; mm = m; break; }
      }
      if (min != null && !/jubilaci|jubilaci[oó]n|retir/i.test(f.txt.slice(mm.index, mm.index + mm[0].length))) mins.push({ v: min, lit: literalDe(texto, f.ini, f.fin, f.ini + mm.index, f.ini + mm.index + mm[0].length) });
      for (const m of f.txt.matchAll(RE_EDAD_MAX)) {
        const tramo = f.txt.slice(Math.max(0, m.index - 40), m.index + m[0].length + 40);
        if (/jubilaci|retiro|retir\b/i.test(tramo)) continue;
        // «… 58 años para oficial y suboficial, y de 55 años para tropa»: un máximo por categoría → no hay uno común
        const resto = f.txt.slice(m.index + m[0].length);
        if (/^[^.;]{0,80}?\b(?:para|per\s+a)\b/i.test(resto) && new RegExp(String.raw`${EDAD_NUM}${PAR}\s*(?:a[nñ]os|anys)`, 'iu').test(resto)) { maxs.push({ v: -1, lit: '' }); continue; }
        const n = edadNum(m[2]);
        if (n == null || n < 20 || n > 64) continue;
        const k = sinTildes(m[1]);
        const max = /no (?:haber|haver)|menor|no alcanzar/.test(k) ? n - 1 : n; // «no haber cumplido 36» → 35
        maxs.push({ v: max, lit: literalDe(texto, f.ini, f.fin, f.ini + m.index, f.ini + m.index + m[0].length) });
      }
    }
  }
  const dmin = decidir(mins, 'edad', 'edades mínimas distintas');
  const dmax = maxs.some((x) => x.v === -1) ? { v: null, motivo: 'edades máximas distintas según la categoría' } : decidir(maxs, 'edad', 'edades máximas distintas (varias categorías)');
  return { min: dmin.v ?? null, max: dmax.v ?? null, litMin: dmin.lit, litMax: dmax.lit, motivo: dmin.motivo || dmax.motivo };
}

/* ───────────── TITULACIÓN ───────────── */
const RE_EDU = /t[ií]tul|t[ií]tol|titulaci|\bgrado\b|\bgrau\b|graduad|graduat|licenci|llicenci|diplom|ingenier|enginy|arquitect|bachiller|batxill|t[eè]cnic|t[eé]cnic|formaci[oó]n? profesional|formaci[oó] professional|\bFP\b|\bESO\b|secundari|escolar|\bE\.S\.O\b|m[aá]ster|m[aà]ster|doctor|certificad[oa] de (?:escolaridad|estudios)|certificat d['’](?:escolaritat|estudis)|universit|ciclo formativo|cicle formatiu|estudios primarios|estudis primaris|\bBUP\b|\bCOU\b/i;
const RE_TIT_GENERICA = /^(?:(?:la|el|les|los|las|una?|alguna?)\s+)?(?:t[ií]tul(?:o|os)|t[ií]tols?|titulaci(?:ó|ón|ons|ones))(?:\s+(?:acad[eè]mic[oa]s?|oficial(?:es|s)?|universit[aà]ri[oa]s?|exigid[oa]s?|exigits?|requerid[oa]s?|requerits?|corresponents?|correspondientes?|necess[aà]ri[ao]s?|necesari[oa]s?|pertinents?|adequad[ao]s?|adecuad[oa]s?|indicad[oa]s?|establert[ae]s?|establecid[oa]s?|que s.indica|que se indica|m[ií]nim[ao]s?|habilitant|habilitante|oficial|equivalents?|equivalentes?|homologad[oa]s?|homologats?|espec[ií]fic[oa]s?))*(?:\s+(?:en|a|per|para|de)\s+(?:la|l['’]|el|les|las)\s*(?:base|annex|anexo|apartat|apartado|convocat[oò]ria|convocatoria|plaza|pla[cç]a)\b.*)?$|^(?:t[ií]tol|t[ií]tulo|titulaci[oó]n?)\s+(?:equivalent|homologat|homologad)/i;
const RE_TIT_VERBO = /(?:estar\s+en\s+(?:posesi[oó]n|possessi[oó])|posseir|poseer|disposar|disponer|tenir|tener|haber\s+obtenido|haver\s+obtingut|(?:estar|trobar-se|hallarse)\s+en\s+(?:condicions|condiciones)\s+d(?:e|['’])\s*obten(?:ir|er)|s['’]exigeix|se\s+exige|es\s+requereix|se\s+requiere|comptar\s+amb|contar\s+con)(?=[\s,])/iu;
const RE_TIT_NUCLEO = /(?<![\p{L}])(?:t[ií]tul(?:o|os)|t[ií]tols?|titulaci(?:ó|ón|ons|ones)|grado\s+(?:en|universitario)|grau\s+(?:en|universitari)|graduad[oa]\s+(?:en|universitari|escolar)|graduat\s+(?:en|universitari|escolar)|licenciatura|llicenciatura|diplomatura|certificad[oa]\s+de\s+(?:escolaridad|estudios\s+primarios)|certificat\s+d['’](?:escolaritat|estudis\s+primaris)|bachiller(?:ato)?|batxiller(?:at)?|formaci[oó]n?\s+profesional|formaci[oó]\s+professional|ciclo\s+formativo|cicle\s+formatiu)(?![\p{L}])/iu;
const RE_TIT_CAMPO = /^\s*(?:[-–—•·*]\s*|[a-z]\s*[.)]\s*|\d{1,2}(?:\.\d{1,2})*\s*[.)\-–—]?\s*)?(?:titulaci[oó]n?(?:\s+(?:acad[eè]mica|exigida|requerida|m[ií]nima|necess[aà]ria|necesaria|d['’]acc[eé]s|de acceso|espec[ií]fica))*|t[ií]tol(?:\s+(?:acad[eè]mic|exigit))*|t[ií]tulo(?:\s+(?:acad[eé]mico|exigido))*|requisits?\s+de\s+titulaci[oó]|requisitos?\s+de\s+titulaci[oó]n)\s*:\s*(\S.*)$/iu;
const RE_TIT_ROTULO = /^\W*(?:\d{1,2}(?:\.\d{1,2})*\.?\s*|[a-z]\s*[.)]\s*)?(?:titulaci[oó]n?(?:\s+(?:acad[eè]mica|exigida|requerida|m[ií]nima|necess[aà]ria|necesaria))*(?:\s+(?:com\s+a|como)\s+requisit[o]?)?|t[ií]tol\s+exigit|t[ií]tulo\s+exigido)\W*$/iu;
const RE_TIT_ITEM = /^\s*(?:[-–—•·*]\s*|[a-z]\s*[.)]\s*|\d{1,2}(?:\.\d{1,2})*\s*[.)\-–—]?\s*)?((?:t[ií]tulo|t[ií]tol)\s+(?:de\s+|d['’]\s*|(?=universitari|oficial|acad[eè]mic|graduat|graduad|batxiller|bachiller))\S.*)$/iu;
const RE_TIT_STOP = /,?\s+o\s+(?:bien\s+)?(?:estar|trobar-se|hallarse)\s+en\s+condici|,?\s+o\s+en\s+condici|,?\s+(?:o\s+)?en\s+condicions\s+d|,?\s+o\s+que\s+(?:est[eé]n|estiguin)\s+en\s+condici|,?\s+o\s+(?:tener|tenir)\s+(?:cumplidas|complertes|acomplertes)|\s+a\s+la\s+(?:fecha|data)\b|\s+en\s+la\s+(?:data|fecha)\s+(?:en\s+qu|de\s+(?:finalitz|fin|acabament|expiraci|finalizaci|terminaci)|d['’]acabament|l[ií]mit)|\s+el\s+d[ií]a\s+(?:en\s+qu|de\s+fin|que\s+finalic)|\s+al\s+finalizar\s+el\s+plazo|\s+(?:expedid|expedit)|\s*\(|\s+segons\s+(?:estableix|el\s+que|el\s+qu[eè]|l['’]article)|\s+seg[uú]n\s+(?:lo\s+)?(?:previsto|establecido|dispuesto|el\s+art)|\s+d['’]acord\s+amb|\s+de\s+acuerdo\s+con|\s+de\s+conformi(?:dad|tat)\s+(?:con|amb)|\s+conforme\s+a|(?<![\s.(]\p{Lu})\.(?:\s|$)|[;:](?:\s|$)|,\s+(?:as[ií]\s+como|aix[ií]\s+com|i\s+tamb[eé])|\s+aix[ií]\s+com\s|,?\s+o\s+(?:una\s+antig|tenir\s+una\s+antig|tener\s+una\s+antig|haber\s+superado|haver\s+superat)|,?\s+o\s+(?:bien\s+|b[eé]\s+)?(?:aquel|aquell|aquella|aqu[eé]l)(?![\p{L}])|,?\s+o\s+(?:el|la)\s+que\s+habilit|,?\s+o\s+(?:el|la|els|les|los|las)\s+(?:t[ií]tulos?|t[ií]tols?|titulaci(?:ó|ón|ons|ones))\s+(?:que|oficial(?:es)?\s+que)\s+(?:habilit|faculte|permet)|\s+(?:i|y)\s+no\s|\s+exigid[oa]s?\s+(?:per|para)\s+(?:l['’]|el|la)\s*(?:acc[eé]s|ingr)|\s+requerid[oa]s?\s+per|\s+que\s+(?:habilite|habilita|faculte)|,\s+(?:relacionad|com\s+ara|como\s+por\s+ejemplo|tales\s+como|tal\s+com|debiendo|habiendo|havent|havent-hi)|$/iu;
const RE_LISTA_STOP = /^(?:en el (?:sup[oò]sit|supuesto|caso|cas)|en cas\b|si\s|se entender|s['’]ent[eé]n|aquests?\b|estos?\b|els requisits|los requisitos|la titulaci[oó]|el t[ií]tol|les titulacions|las titulaciones|quan\b|cuando\b|a aquests|a estos|als efectes|a efectos|per a|para\s|la equivalencia|l['’]equival|las personas|les persones|els aspirants|los aspirantes|tamb[eé]|asimismo|aix[ií] mateix|nom[eé]s|s[oó]lo|solo\s|no\s)/i;
const RE_TIT_OTRO = /catal|lengua|llengua|idioma|permiso|perm[ií]s|carnet|certificat de coneix|certificado de conoc|nivell? [ABC][12]|nacionalit|nacionalidad|capacitat|capacidad/i;

/** Corta la titulación en su final natural («… o en condiciones de obtenerlo», «a la fecha…», «(…)», «.»). */
function cortarTitulacion(s) {
  const m = RE_TIT_STOP.exec(s);
  let r = (m ? s.slice(0, m.index) : s).replace(/[\s,;:.]+$/, '');
  r = r.replace(/^(?:(?:el|la|els|les|los|las|un|una|del|de\s+la|de\s+les|de\s+los|de\s+las|alguno\s+de\s+los|alguna\s+de\s+las|algun\s+dels|alguna\s+de\s+les|qualsevol\s+de\s+les|cualquiera\s+de\s+los|cualquiera\s+de\s+las)\s+)+/iu, '');
  return r.trim();
}
// Frases de trámite que contienen «título/titulación» pero no dicen cuál («titulació acadèmica espanyola», «… mediante el certificado…»).
const RE_TIT_TRAMITE = /espanyola|espa[nñ]ola|extranjer|estranger|al·legad|alegad|exigid[ao]s?\s+para\s+el\s+grupo|\bquan\b|\bcuando\b|mediante\s+(?:el|la)\s+certific|mitjan[cç]ant\s+(?:el|la)\s+certific|durant\s+el|durante\s+el|pagat|pagado|\btaxes\b|\btasas\b|certificado\s+del\s+[oó]rgano|certificat\s+acad[eè]mic|c[oò]pia|copia|en\s+vigor|igual\s+a\s+la\s+que|si\s+es\s+t[eé]|si\s+se\s+tiene|antig[uü]|habilitante$|habilitant$|especialidad$|especialitat$|homologaci|equivalencia\s+de|credencial/i;
const titulacionValida = (s) => s && s.length >= 3 && s.length <= 300 && RE_EDU.test(s) && !RE_TIT_GENERICA.test(s.trim()) && !RE_TIT_TRAMITE.test(s) &&
  !/seg[üu]ents?|siguientes?|a continuaci[oó]n?|igual o superior|igual\s+o\s+superior|nivell? (?:igual|superior)|^(?:t[ií]tulo|t[ií]tol)\s+(?:acad[eè]mic[oa]?\s+)?(?:oficial\s+)?(?:que|qui|exigid|exigit|requerid|requerit|corresponent|correspondiente|pertinent|adequat|adecuado)/i.test(s) &&
  (nivelDe(s) != null || /^(?:t[ií]tul(?:o|os)|t[ií]tols?|titulaci(?:ó|ón))\s+(?:oficial\s+)?(?:de\s+|d['’]\s*)\S/iu.test(s.trim()));
/** ¿Hay méritos (puntos) alrededor de la línea i? Para apartados cortos sin verbo («c) Títol de Doctor/a», «Nivell C2»). */
const entreMeritos = (L, i, r = 4) => L.slice(Math.max(0, i - r), i + r + 1).some((x) => RE_MERITO.test(x.txt));

/** Lista de titulaciones en las líneas que siguen («…algun dels títols acadèmics següents…: · Graduat ESO o equivalent · FP1»). */
function listaTras(texto, L, i) {
  const items = [];
  for (let j = i + 1; j < L.length && j <= i + 14; j++) {
    const s = L[j], t = s.txt.trim();
    if (!t) continue;
    if (s.rotulo && !RE_EDU.test(t)) break;
    if (t.length > 300 || RE_LISTA_STOP.test(t.replace(/^\s*(?:[-–—•·*]|[a-z]\s*[.)]|\d{1,2}\s*[.)])\s*/i, ''))) break;
    if (RE_ITEM_NUEVO.test(t) && !RE_EDU.test(t.slice(0, 60))) break;
    if (!RE_EDU.test(t) || RE_MERITO.test(t) || RE_TRIBUNAL.test(t) || RE_TIT_OTRO.test(t)) break;
    let m = /^\s*(?:[-–—•·*]\s*|[a-z]\s*[.)]\s*|\d{1,2}\s*[.)]\s*)?/i.exec(s.txt);
    // «OFICIAL PRIMERA PINTOR: Títol del graduat escolar…» (una plaza por línea): el valor va tras los dos puntos
    const et = /^([^:]{2,70}):\s+(?=\S)/.exec(s.txt.slice(m[0].length));
    if (et && !RE_EDU.test(et[1])) m = { 0: m[0] + et[0] };
    const corte = cortarTitulacion(s.txt.slice(m[0].length));
    if (!titulacionValida(corte)) break;
    const pos = s.txt.indexOf(corte, m[0].length);
    if (pos < 0) break;
    if (!items.some((x) => x.txt === corte)) items.push({ txt: corte, ini: s.ini + pos, fin: s.ini + pos + corte.length });
  }
  return items;
}
function itemsACand(items, l) {
  if (items.length === 1) return { v: items[0].txt, ini: items[0].ini, fin: items[0].fin, linea: l };
  return { v: items.map((x) => x.txt), ini: items[0].ini, fin: items[items.length - 1].fin, linea: l };
}

/** Titulación de una frase con verbo («estar en posesión del título de X», «s'exigeix comptar amb… les següents titulacions:»). */
function titulacionDeFrase(texto, L, i, f) {
  const mv = RE_TIT_VERBO.exec(f.txt);
  if (!mv) return null;
  const tras = f.txt.slice(mv.index + mv[0].length);
  const mn = RE_TIT_NUCLEO.exec(tras.slice(0, 220));
  if (!mn) return null;
  const entre = tras.slice(0, mn.index);
  if (RE_TIT_OTRO.test(entre + mn[0] + tras.slice(mn.index, mn.index + 80))) return null;
  const desde = f.txt.length - tras.length + mn.index;
  const resto = f.txt.slice(desde);
  // «…algun dels títols acadèmics següents…:» / «…les següents titulacions…:» → lista en las líneas siguientes
  if (/seg[üu]ents?|siguientes?|a continuaci[oó]/i.test(f.txt) && /:\s*$/.test(L[i].txt.trim())) {
    const items = listaTras(texto, L, i);
    if (items.length) return itemsACand(items, L[i]);
    return null;
  }
  const corte = cortarTitulacion(resto);
  if (!titulacionValida(corte)) return null;
  const p = f.txt.indexOf(corte, desde - 1);
  return p >= 0 ? { v: corte, ini: f.ini + p, fin: f.ini + p + corte.length, linea: L[i] } : null;
}

function candidatosTitulacion(texto, L, secs) {
  const cands = [];
  for (let i = 0; i < L.length; i++) {
    const l = L[i];
    const campoTemario = l.sec === 'temario' && RE_TIT_CAMPO.test(l.txt); // «— Titulació: Tècnic en farmàcia» en el anexo de cada plaza
    if (!secs.has(l.sec) && !campoTemario) continue;
    if (!RE_EDU.test(l.txt) || RE_MERITO.test(l.txt) || RE_TRIBUNAL.test(l.txt)) continue;
    if (/nota\s+mitjana|nota\s+media|expedient\s+acad[eè]mic|expediente\s+acad[eé]mico|matr[ií]cula\s+d['’]honor|matr[ií]cula\s+de\s+honor/i.test(l.txt)) continue;
    if (/promoci[oó]n? interna|promoci[oó] interna/i.test(l.txt) && /pertenecer|pert[aà]nyer|antig[uü]edad|antiguitat|haber prestado|haver prestat|funcionari[oa]?s? de carrera del?/i.test(l.txt)) continue;
    // (a) rótulo «TITULACIÓ» / «Titulació exigida» seguido del valor en la(s) línea(s) siguiente(s)
    if (l.rotulo && RE_TIT_ROTULO.test(l.txt)) {
      const items = listaTras(texto, L, i);
      if (items.length) { cands.push(itemsACand(items, l)); continue; }
    }
    // (b) campo «Titulació: Grau en Infermeria»
    const m = RE_TIT_CAMPO.exec(l.txt);
    if (m) {
      const valIni = l.txt.length - m[1].length;
      if (RE_TIT_VERBO.test(m[1].slice(0, 60))) {
        const c = titulacionDeFrase(texto, L, i, { ini: l.ini + valIni, fin: l.fin, txt: m[1] });
        if (c) { cands.push(c); continue; }
      }
      const corte = cortarTitulacion(m[1]);
      if (titulacionValida(corte)) {
        const p = l.txt.indexOf(corte, valIni);
        if (p >= 0) { cands.push({ v: corte, ini: l.ini + p, fin: l.ini + p + corte.length, linea: l }); continue; }
      } else if (/:\s*$/.test(l.txt.trim()) || !m[1].replace(/[.:\s]/g, '')) {
        const items = listaTras(texto, L, i);
        if (items.length) { cands.push(itemsACand(items, l)); continue; }
      }
    }
    // (c) frase con verbo
    let hecho = false;
    for (const f of frasesDe(l)) {
      const c = titulacionDeFrase(texto, L, i, f);
      if (c) { cands.push(c); hecho = true; break; }
    }
    if (hecho) continue;
    // (c2) frase partida en dos líneas: el valor está tras «:» en la línea siguiente
    if (RE_TIT_VERBO.test(l.txt) && !/[.;:]\s*$/.test(l.txt) && L[i + 1] && /^\s*\p{Ll}/u.test(L[i + 1].txt)) {
      const sig = L[i + 1], dp = sig.txt.indexOf(': ');
      if (dp > 0 && /seg[üu]ents?|siguientes?/i.test(l.txt + ' ' + sig.txt.slice(0, dp))) {
        const corte = cortarTitulacion(sig.txt.slice(dp + 2));
        const p = sig.txt.indexOf(corte, dp + 2);
        if (titulacionValida(corte) && p >= 0) { cands.push({ v: corte, ini: sig.ini + p, fin: sig.ini + p + corte.length, linea: l }); continue; }
      }
    }
    // (d) apartado de la lista de requisitos sin verbo: «d) Título de Doctor.», «Títol graduat en educació secundària obligatòria (ESO)…»
    if ((l.sec === 'requisitos' || l.sec === 'promocion') && !entreMeritos(L, i)) {
      const mi = RE_TIT_ITEM.exec(l.txt);
      if (mi && !RE_TIT_OTRO.test(mi[1])) {
        const corte = cortarTitulacion(mi[1]);
        const p = l.txt.indexOf(corte, l.txt.length - mi[1].length);
        if (titulacionValida(corte) && p >= 0) cands.push({ v: corte, ini: l.ini + p, fin: l.ini + p + corte.length, linea: l });
      }
    }
  }
  return cands;
}

/** ¿Son la misma exigencia redactada de dos maneras? («Batxiller superior, formació professional de segon grau o equivalent» /
 *  «títol de Batxiller, formació professional de segon grau o equivalent»): mismo nivel y casi las mismas palabras. */
const VACIAS = new Set(['titol', 'titulo', 'titulacio', 'titulacion', 'de', 'del', 'la', 'el', 'les', 'los', 'las', 'o', 'i', 'y', 'en', 'equivalent', 'equivalente', 'una', 'un', 'd', 'l', 'oficial', 'academic', 'academica', 'academico', 'superior', 'mitja', 'medio', 'tecnic', 'tecnico']);
function mismaTitulacion(cands) {
  const niveles = unicos(cands.map((c) => nivelDe(c.v)));
  if (niveles.length !== 1 || !niveles[0]) return false;
  const bolsa = (c) => new Set(sinTildes(Array.isArray(c.v) ? c.v.join(' ') : c.v).split(/[^\p{L}\d]+/u).filter((w) => w.length > 1 && !VACIAS.has(w)));
  const bs = cands.map(bolsa);
  for (let a = 0; a < bs.length; a++) for (let b = a + 1; b < bs.length; b++) {
    const inter = [...bs[a]].filter((w) => bs[b].has(w)).length, uni = new Set([...bs[a], ...bs[b]]).size;
    if (uni && inter / uni < 0.5) return false;
  }
  return true;
}

/** Una sola titulación en los requisitos y la(s) otra(s) en la ficha de la plaza (objeto/inicio), todas del mismo nivel: misma plaza. */
function fichaYRequisitos(cands) {
  const req = cands.filter((c) => c.linea.sec === 'requisitos');
  if (req.length < 1 || unicos(req.map((c) => JSON.stringify(c.v))).length !== 1) return false;
  if (!cands.every((c) => ['requisitos', 'objeto', 'inicio'].includes(c.linea.sec))) return false;
  const niveles = unicos(cands.map((c) => nivelDe(c.v)));
  return niveles.length === 1 && niveles[0] != null;
}

function extraerTitulacion(texto, L) {
  // primero las secciones normales; si no hay nada, la de promoción interna (convocatorias solo de promoción interna)
  let cands = candidatosTitulacion(texto, L, SECS_REQ);
  if (!cands.length) cands = candidatosTitulacion(texto, L, new Set(['promocion']));
  if (!cands.length) return { v: null };
  // mismas titulaciones repetidas (requisitos + anexo) → una; distintas → varias plazas/categorías → null
  const norma = (c) => sinTildes(Array.isArray(c.v) ? c.v.join(' | ') : c.v).replace(/^(?:titulo|titol|titulacion|titulacio)\s+(?:de\s+|d')?/, '').replace(/[^\p{L}\d|]+/gu, ' ').trim();
  let claves = unicos(cands.map(norma));
  let elegido = cands[0];
  if (claves.length > 1) {
    // una titulación académica frente a títulos profesionales añadidos («Titulació específica: títol de Socorrista…») → la académica
    const conNivel = cands.filter((c) => nivelDe(c.v));
    if (conNivel.length && conNivel.length < cands.length && unicos(conNivel.map(norma)).length === 1) { cands = conNivel; claves = unicos(cands.map(norma)); elegido = cands[0]; }
  }
  if (claves.length > 1) {
    // una que contiene a las demás (la misma titulación con más o menos detalle) → la más completa
    const larga = claves.reduce((a, b) => (b.length > a.length ? b : a));
    if (claves.every((k) => larga.includes(k))) elegido = cands.find((c) => norma(c) === larga);
    else if (mismaTitulacion(cands)) elegido = cands.find((c) => c.linea.sec === 'requisitos') || cands[0];
    else if (fichaYRequisitos(cands)) elegido = cands.find((c) => c.linea.sec === 'requisitos');
    else return { v: null, motivo: 'titulaciones distintas en las bases (varias plazas o categorías)', cands };
  }
  return { v: elegido.v, lit: literalDe(texto, elegido.ini, elegido.fin), cand: elegido };
}

/* ───────────── NIVEL de la titulación ───────────── */
const NIVELES = ['sin-titulacion', 'certificado-escolaridad', 'eso', 'bachiller-tecnico', 'tecnico-superior', 'grado', 'master', 'doctor'];
const RE_NIVEL = [
  ['sin-titulacion', /no\s+(?:se\s+)?(?:exige|requiere|es\s+requereix|s['’]exigeix|cal)\s+(?:cap\s+|ninguna\s+|ning[uú]n\s+)?(?:titulaci|t[ií]tol|t[ií]tulo)|sin\s+titulaci[oó]n|sense\s+titulaci[oó]|sin\s+requisito\s+de\s+titulaci|sense\s+requisit\s+de\s+titulaci/i],
  ['certificado-escolaridad', /certificad[oa]\s+de\s+escolaridad|certificat\s+d['’]escolaritat|certificad[oa]\s+de\s+estudios\s+primarios|certificat\s+d['’]estudis\s+primaris|estudios\s+primarios|estudis\s+primaris/i],
  ['eso', /educaci[oó]n?\s+secundaria\s+obligatoria|educaci[oó]\s+secund[aà]ria\s+obligat[oò]ria|(?<![\p{L}])ESO(?![\p{L}])|(?<![\p{L}])E\.S\.O\.?(?![\p{L}])|graduad[oa]\s+escolar|graduat\s+escolar|t[eé]cnic[oa]?\s+auxiliar|t[eè]cnic\s+auxiliar|(?<![\p{L}])FP\s?(?:I|1)(?![\p{L}\d])|formaci[oó]n?\s+profesional\s+de\s+primer\s+grado|formaci[oó]\s+professional\s+de\s+primer\s+grau|graduad[oa]\s+en\s+(?:educaci[oó]n\s+)?secundaria|graduat\s+en\s+(?:educaci[oó]\s+)?secund/iu],
  ['tecnico-superior', /t[eé]cnic[oa]?s?\s+superior|t[eè]cnic(?:a|s)?\s+superior|formaci[oó]n?\s+profesional\s+de\s+(?:grado\s+)?superior|formaci[oó]\s+professional\s+de\s+grau\s+superior|(?:ciclo\s+formativo\s+de\s+)?grado\s+superior|(?:cicle\s+formatiu\s+de\s+)?grau\s+superior|(?<![\p{L}])FP\s?(?:II|2)(?![\p{L}\d])|formaci[oó]n?\s+profesional\s+de\s+segundo\s+grado|formaci[oó]\s+professional\s+de\s+segon\s+grau|t[eé]cnic[oa]?\s+especialista|t[eè]cnic\s+especialista/iu],
  ['bachiller-tecnico', /bachiller|batxiller|batxillerat|(?<![\p{L}])BUP(?![\p{L}])|(?<![\p{L}])COU(?![\p{L}])|t[ií]tul(?:o|os)\s+de\s+t[eé]cnic[oa]?(?:\/a)?(?!\s+(?:superior|especialista|auxiliar))(?![\p{L}])|t[ií]tols?\s+de\s+t[eè]cnic(?:a|\/a)?(?!\s+(?:superior|especialista|auxiliar))(?![\p{L}])|(?<!(?:ingenier[oa]s?|arquitect[oa]s?|enginyer[as]?|enginyeres|arquitect[ea]s?|ingenier[ií]a|enginyeria|arquitectura)(?:\/[ao]s?)?\s)(?<![\p{L}])t[eéè]cnic[oa]?(?:\/a)?\s+en\s+(?!grado|grau)|(?<!(?:ingenier[oa]s?|arquitect[oa]s?|enginyer[as]?|enginyeres|arquitect[ea]s?|ingenier[ií]a|enginyeria|arquitectura)(?:\/[ao]s?)?\s)(?<![\p{L}])t[eéè]cnic[oa]?(?:\/a)?\s+(?:o|i|y)\s+equivalent|grado\s+medio|grau\s+mitj[aà]|formaci[oó]n?\s+profesional\s+de\s+grado\s+medio|formaci[oó]\s+professional\s+de\s+grau\s+mitj|prueba\s+de\s+acceso\s+a\s+(?:la\s+)?universidad|prova\s+d['’]acc[eé]s\s+a\s+la\s+universitat|mayores\s+de\s+25|majors\s+de\s+25/iu],
  ['doctor', /(?<![\p{L}])doctor(?:a|ado|at)?(?![\p{L}])/iu],
  ['master', /m[aá]ster|m[aà]ster/i],
  ['grado', /(?<![\p{L}])grado(?!\s+(?:medio|superior|b[aá]sico))(?![\p{L}])|(?<![\p{L}])grau(?!\s+(?:mitj|superior|b[aà]sic))(?![\p{L}])|licenciad|licenciatura|llicenciat|llicenciatura|diplomad|diplomatura|diplomat|ingenier[oa]|ingenier[ií]a|enginyer|enginyeria|arquitect|t[ií]tulo\s+universitario|titulaci[oó]n?\s+universitaria|titulaci[oó]\s+universit[aà]ria|t[ií]tol\s+universitari|graduad[oa]\s+(?:o\s+graduada\s+)?(?:universitari|en\s+(?!educaci[oó]n?\s+secundaria|secundaria))|graduat\s+(?:o\s+graduada\s+)?(?:universitari|en\s+(?!educaci[oó]\s+secund|secund))|estudis\s+universitaris|estudios\s+universitarios/iu]
];
function nivelDe(tit) {
  if (!tit) return null;
  const s = Array.isArray(tit) ? tit.join(' · ') : tit;
  // «llicenciatura o grau … i màster», «grau universitari … més el màster que habilita»: se exigen los dos → máster
  // (pero no «grau i màster o llicenciatura…»: tras el máster viene otra alternativa de grado)
  if (/(?:grau|grado|llicenciatura|licenciatura|graduad[oa]|graduat|universitari[oa]?)[^,;·]{0,90}?(?:\s(?:y|i|e)\s+(?:el\s+|un\s+)?|\s?\+\s*|\sm[aá]s\s+(?:el\s+|un\s+)?|\sm[eé]s\s+(?:el\s+|un\s+)?)(?:t[ií]tulo\s+de\s+|t[ií]tol\s+de\s+)?m[aáà]ster/i.test(s) &&
      !/(?:,|\so\s)\s*(?:un\s+)?m[aáà]ster/i.test(s) && !/m[aáà]ster[^,;·]{0,90}?\so\s+(?:la\s+|el\s+|del\s+)?(?:llicenciatura|licenciatura|grau|grado|t[ií]tol\s+de\s+(?:grau|llicenci)|t[ií]tulo\s+de\s+(?:grado|licenci))/i.test(s)) return 'master';
  const hallados = [];
  for (const [n, re] of RE_NIVEL) if (re.test(s)) hallados.push(n);
  if (!hallados.length) return null;
  // «Bachiller o Técnico»: un «Técnico» dentro de «Ingeniero Técnico/Arquitecto Técnico» ya lo excluye el patrón; si solo hay grado y
  // técnico es por «Técnico Superior en…» o «Técnico en…» como alternativa → el mínimo manda (lo que basta para presentarse)
  return hallados.sort((a, b) => NIVELES.indexOf(a) - NIVELES.indexOf(b))[0];
}

/* ───────────── GRUPO ───────────── */
const RE_GRUPO_COD = /(?<![\p{L}\d])(?:sub-?grup(?:o|a)?s?|grup(?:o|a)?s?)\s*(?:de\s+(?:clasificaci[oó]n|classificaci[oó])\s+(?:profesional\s+|professional\s+)?)?(?:\(?\s*(?:funcionarial|assimilat|asimilad[oa]|equivalent[e]?|de\s+titulaci[oó]n?)\s*\)?\s*)?(?:\/\s*sub-?grup(?:o)?\s*(?:equivalent[e]?\s*)?)?[:«"“(]?\s*(A1|A2|C1|C2)(?![\p{L}\d])/giu;
const RE_GRUPO_AC = /(?<![\p{L}\d])grup(?:o)?\s*[:]?\s*(A|C)\s*[,.;]?\s*(?:y\s+|i\s+)?sub-?grup(?:o)?\s*[:]?\s*(A1|A2|C1|C2)(?![\p{L}\d])/giu;
const RE_GRUPO_B = /(?<![\p{L}\d])grup(?:o)?\s+(?:de\s+(?:clasificaci[oó]n|classificaci[oó])\s+)?[:«"“(]?\s*B(?![\p{L}\d/])/gu;
const RE_GRUPO_AP = /agrupaci(?:ó|ón|ons|ones)\s+professionals?|agrupaci(?:ó|ón|ones)\s+profesional(?:es)?|(?<![\p{L}\d])(?:sub-?grup(?:o)?|grup(?:o)?)(?:\s+(?:funcionarial|assimilat|asimilado|equivalent[e]?))?\s*[:«"“(]?\s*AP(?![\p{L}\d])|\(AP\)/giu;
const RE_GRUPO_E = /(?<![\p{L}\d])grupo\s+E(?![\p{L}\d])/gu;
const RE_GRUPO_LINEA_NO = /serveis prestats|servicios prestados|experi[eè]ncia|experiencia|antig[uü]edad|antiguitat|\bpunt(?:s|os?)?\b|tribunal|vocal|president[ea]?\b|secretari[oa]?\b|suplent|asesor|assessor|tasa|taxa|derechos de examen|drets d['’]examen|€|euros|preguntes|preguntas|temps\b|tiempo de|ejercicio|exercici|nivel(?:l)? (?:de )?(?:catal|coneix|conocim)|carrera profesional|carrera professional|retribuci|complement|grupos? de cotizaci|grup de cotitzaci|tarifa|igual o superior|mateix o superior|mismo o superior|inmediatamente inferior|immediatament inferior|cualquier(?:a)? de los subgrupos|qualsevol (?:dels )?subgrups|movilidad|mobilitat|comisi[oó]n de servicios|comissi[oó] de serveis/i;
const RE_PROMO_ORIGEN = /pertenecer|pert[aà]nyer|pertanyer a|pertenezca|procedent|procedencia|haber prestado|haver prestat|personal funcionari[oa]? de carrera (?:de|del|dels|en)|funcionari[oa]?s? de carrera (?:de|del|dels|en|que)|des del? (?:cos|grup|subgrup)|desde el (?:cuerpo|grupo|subgrupo)/i;

// «De los cuerpos o escalas … del subgrupo C2», «adscritos al subgrupo C1»: el grupo de ORIGEN (promoción interna), no el de la plaza
const RE_GRUPO_ORIGEN = /(?:cuerpos|cossos)\s+o\s+(?:escalas|escales)[^.;]{0,140}?(?:del|dels|de\s+los)\s+(?:sub)?grup(?:o)?\s+(?:A1|A2|C1|C2|B|E|AP)\b|adscrit[oa]s?\s+al\s+(?:sub)?grup|categor[ií]as?\s+(?:y|i)\s+grupos?\s+profesionales?\s+equivalentes/i;
/** ¿La línea es un apartado de una lista que empieza «Pertenecer como funcionario de carrera a alguno de los siguientes colectivos:»? */
function trasPertenencia(L, i) {
  for (let k = i - 1; k >= 0 && k >= i - 5; k--) {
    const t = L[k].txt;
    if (/:\s*$/.test(t) && /pertenecer|pert[aà]nyer|colectivos|col·lectius|procedentes?|procedents?|haber prestado|haver prestat|desde los cuerpos|des dels cossos/i.test(t)) return true;
    if (!/^\s*(?:[a-z]\s*[.)]|[-–—•·*]|\d{1,2}\s*[.)])/i.test(t)) return false;
  }
  return false;
}
function gruposEnLinea(txt, vinc) {
  const out = [];
  for (const m of txt.matchAll(RE_GRUPO_COD)) out.push({ g: m[1].toUpperCase(), i: m.index, f: m.index + m[0].length });
  for (const m of txt.matchAll(RE_GRUPO_AC)) out.push({ g: m[2].toUpperCase(), i: m.index, f: m.index + m[0].length });
  for (const m of txt.matchAll(RE_GRUPO_AP)) out.push({ g: 'AP', i: m.index, f: m.index + m[0].length });
  for (const m of txt.matchAll(RE_GRUPO_E)) out.push({ g: 'E', i: m.index, f: m.index + m[0].length });
  // Grupo B del TREBEP: solo en plazas de funcionario y nunca «grupo profesional B» (convenio laboral)
  if (vinc === 'funcionario') for (const m of txt.matchAll(RE_GRUPO_B)) {
    if (/profesional|professional|conveni/i.test(txt.slice(Math.max(0, m.index - 30), m.index + m[0].length + 60))) continue;
    out.push({ g: 'B', i: m.index, f: m.index + m[0].length });
  }
  return out;
}

function extraerGrupoExplicito(texto, L, vinc) {
  const cands = [];
  for (const l of L) {
    if (!SECS_REQ.has(l.sec)) continue;
    if (!/grup|agrupaci|\bAP\b/i.test(l.txt)) continue;
    if (RE_GRUPO_LINEA_NO.test(l.txt) || RE_TRIBUNAL.test(l.txt) || RE_GRUPO_ORIGEN.test(l.txt) || trasPertenencia(L, L.indexOf(l))) continue;
    if (/promoci[oó]n? interna|promoci[oó] interna/i.test(l.txt) && RE_PROMO_ORIGEN.test(l.txt)) continue;
    if (/conveni|convenio/i.test(l.txt) && !/asimilad|assimilad|equivalent|funcionarial/i.test(l.txt)) continue; // grupo del convenio laboral
    const gs = gruposEnLinea(l.txt, vinc);
    // «Grup A. Subgrup A1: 100 … Grup C. Subgrup C1: 60»: una tabla de varios grupos en una línea no es la plaza
    if (unicos(gs.map((x) => x.g)).length > 1) { cands.push({ v: 'VARIOS', lit: '' }); continue; }
    for (const x of gs.slice(0, 1)) cands.push({ v: x.g, lit: literalDe(texto, l.ini, l.fin, l.ini + x.i, l.ini + x.f), pos: l.ini });
  }
  const validos = cands.filter((c) => c.v !== 'VARIOS');
  if (!validos.length) return cands.length ? { v: null, motivo: 'varios grupos en las bases' } : { v: null };
  const vals = unicos(validos.map((c) => c.v));
  if (vals.length === 1 && validos.length >= cands.length / 2) return { v: vals[0], lit: validos[0].lit };
  // varios valores: manda el del arranque (título/objeto) si es único y no lo contradice nada en los requisitos
  const arranque = validos.filter((c) => c.pos < 4000);
  const va = unicos(arranque.map((c) => c.v));
  if (va.length === 1 && arranque.length >= 2 && validos.filter((c) => c.v !== va[0]).length === 0) return { v: va[0], lit: arranque[0].lit };
  return { v: null, motivo: 'grupos distintos en las bases (varias plazas o categorías)' };
}

/** Escala/subescala/clase (RD 781/1986 y TREBEP), castellano y catalán: AG técnica→A1, gestión→A2, administrativa→C1, auxiliar→C2,
 *  subalterna→AP; AE técnica superior→A1, media→A2, auxiliar→C1. Versión ampliada de `grupoPorEscala` (convocatorias.mjs). */
const RE_ESCALA = /escala\s+(?:de|d[’'])\s*administraci[oó]n?\s+(general|especial)[^.;\n]{0,80}?subescala\s+(?:de\s+)?(t[eéè]cnica(?:\s+superior|\s+mitjana|\s+media)?|gesti[oó]n?|administrativa|auxiliar|subalterna|de\s+serveis\s+especials|serveis\s+especials|servicios\s+especiales)(?:[^.;\n]{0,60}?(?:clase|classe)\s+(?:de\s+)?(?:t[eè]cnica\s+)?(superior|media|mitjana|mitja|auxiliar|t[eéè]cnics?\s+superiors?|t[eéè]cnics?\s+mitjans?|t[eéè]cnicos?\s+superiores|t[eéè]cnicos?\s+medios|t[eéè]cnics?\s+auxiliars?|t[eéè]cnicos?\s+auxiliares))?/giu;
function extraerGrupoEscala(texto, L) {
  const zona = L.filter((l) => SECS_REQ.has(l.sec) && /escala/i.test(l.txt) && !RE_GRUPO_LINEA_NO.test(l.txt) && !(/promoci[oó]/i.test(l.txt) && RE_PROMO_ORIGEN.test(l.txt)));
  const out = [];
  for (const l of zona) {
    for (const m of l.txt.matchAll(RE_ESCALA)) {
      const esc = sinTildes(m[1]), sub = sinTildes(m[2]), clase = sinTildes(m[3] || '');
      let g = null;
      if (esc === 'general') g = /^tecnica/.test(sub) ? 'A1' : /^gestio/.test(sub) ? 'A2' : sub === 'administrativa' ? 'C1' : sub === 'auxiliar' ? 'C2' : sub === 'subalterna' ? 'AP' : null;
      else if (/^tecnica/.test(sub)) {
        const c = clase || sub.replace(/^tecnica\s*/, '');
        g = /superior/.test(c) ? 'A1' : /media|mitja|medio|mitjan/.test(c) ? 'A2' : /auxiliar/.test(c) ? 'C1' : null;
      }
      if (!g) return { v: null };
      out.push({ v: g, lit: literalDe(texto, l.ini, l.fin, l.ini + m.index, l.ini + m.index + m[0].length) });
    }
  }
  if (!out.length) return { v: null };
  return unicos(out.map((x) => x.v)).length === 1 ? out[0] : { v: null };
}

/** Grupo por la titulación exigida (TREBEP art. 76 y DA 6.ª): SOLO personal funcionario y solo si es inequívoco. */
function grupoPorTitulacion(tit, nivel, vinc) {
  if (vinc !== 'funcionario' || !nivel) return null;
  const s = sinTildes(Array.isArray(tit) ? tit.join(' · ') : tit);
  switch (nivel) {
    case 'sin-titulacion': case 'certificado-escolaridad': return 'AP';
    case 'eso': return 'C2';
    case 'bachiller-tecnico': return 'C1';
    case 'tecnico-superior': return 'B';
    case 'doctor': return 'A1';
    case 'grado': {
      const dipl = /diplomad|diplomatura|diplomat|ingenier[oa]s?\s+tecnic|enginyer(?:a|s)?\s+tecnic|arquitect[oae]s?\s+tecnic|ingenieria tecnica|enginyeria tecnica|arquitectura tecnica/.test(s);
      const lic = /licenciad|licenciatura|llicenciat|llicenciatura|doctor/.test(s) ||
        /ingenier[oa]s?(?!\s+tecnic)(?![\p{L}])|enginyer(?:a|s)?(?!\s+tecnic)(?![\p{L}])|arquitect[oae]s?(?!\s+tecnic)(?![\p{L}])/u.test(s.replace(/(?:grado|grau|graduad[oa]|graduat)\s+en\s+(?:ingenieria|enginyeria|arquitectura)[^,;·]*/g, ''));
      if (dipl) return 'A2';   // si basta una diplomatura (o ingeniería/arquitectura técnica), no es A1
      if (lic) return 'A1';    // solo licenciatura/ingeniería/arquitectura superior (Ley 30/1984 art. 25 → grupo A → A1)
      return null;             // «Grado» a secas no distingue A1 de A2
    }
    default: return null;
  }
}

/* ───────────── CATALÁN ───────────── */
const RE_CAT_LINEA = /catal[aà]n?a?\b|llengua catalana|lengua catalana/i;
const RE_NIVEL_MCER = /(?<![\p{L}\d])(A1|A2|B1|B2|C1|C2)(?![\p{L}\d])/gu;
const RE_CAT_ANCLA = /acreditar|acredit|estar en possessi|estar en posesi|posseir|poseer|tenir|tener|disposar|disponer|requisit|requisito|exigit|exigid|exigible|nivell?|certificat|certificado|t[ií]tol|t[ií]tulo|coneixements?|conocimientos?/i;
const RE_CAT_NO = /homolog|estudis de llengua catalana de l['’]ESO|estudios de lengua catalana de la ESO|exempt|exent|dispensad|ingl[eé]s|angl[eè]s|franc[eé]s|alem[aá]n|alemany|idioma estranger|idioma extranjero/i;
const RE_CAT_PRUEBA = /no\s+(?:hagin|hayan|haguin|hagi|haya|puguin|puedan)\s+(?:pogut\s+)?acreditar|no\s+acreditin|que\s+no\s+acrediten|no\s+acrediten|sense\s+acreditar|sin\s+acreditar/i;

function nivelCatalanDeFrase(t) {
  const niveles = [...t.matchAll(RE_NIVEL_MCER)].map((m) => m[1]);
  const u = unicos(niveles);
  if (!u.length) return null;
  if (u.length === 1) return u[0];
  // «B2 o superior (C1, C2)», «com a mínim el nivell B2»: manda el más bajo citado como mínimo
  if (/o\s+superior|com\s+a\s+m[ií]nim|como\s+m[ií]nimo|m[ií]nim\b|nivel(?:l)?\s+m[ií]nim/i.test(t)) return u.sort()[0];
  return 'VARIOS';
}
function extraerCatalan(texto, L) {
  const prim = [], sec = [];
  for (let i = 0; i < L.length; i++) {
    const l = L[i];
    if (!RE_CAT_LINEA.test(l.txt) || !/[ABC][12]/.test(l.txt)) continue;
    const sinVerbo = !/acredit|estar en possessi|estar en posesi|posseir|poseer|tenir|tener|disposar|disponer|requisit|exigit|exigid|exigible|deber|haur|han de/i.test(l.txt);
    if (sinVerbo && entreMeritos(L, i)) continue; // «4.- Coneixements de llengua catalana · Nivell C2 · … punts» (baremo)
    for (const f of frasesDe(l)) {
      if (!RE_CAT_LINEA.test(f.txt) || !/[ABC][12]/.test(f.txt)) continue;
      if (RE_MERITO.test(f.txt) || RE_TRIBUNAL.test(f.txt) || RE_CAT_NO.test(f.txt)) continue;
      const niveles = [...f.txt.matchAll(RE_NIVEL_MCER)].map((m) => m[1]);
      if (unicos(niveles).length >= 3 && !/o\s+superior|com\s+a\s+m[ií]nim|como\s+m[ií]nimo/i.test(f.txt)) continue; // listas de equivalencias
      const v = nivelCatalanDeFrase(f.txt);
      if (!v) continue;
      const m0 = /(?<![\p{L}\d])(?:A1|A2|B1|B2|C1|C2)(?![\p{L}\d])/u.exec(f.txt);
      const c = { v, lit: literalDe(texto, f.ini, f.fin, f.ini + m0.index, f.ini + m0.index + 2) };
      if (SECS_REQ.has(l.sec) && (RE_CAT_ANCLA.test(f.txt) || /^\s*(?:[-–—•·*]\s*)?catal[aà]\s*:?\s*[ABC][12]\.?\s*$/i.test(f.txt))) prim.push(c);
      else if ((l.sec === 'proceso' || SECS_REQ.has(l.sec)) && RE_CAT_PRUEBA.test(f.txt)) sec.push(c);
    }
  }
  // cuadro por plaza: «Nivell de català:» y el nivel en la línea siguiente («Nivell B2 o equivalent»)
  for (let i = 0; i + 1 < L.length; i++) {
    const l = L[i];
    if (!/^\W*(?:nivell?\s+(?:de\s+)?(?:catal[aà]|coneixements?\s+de\s+(?:la\s+)?llengua\s+catalana)|catal[aà]|llengua\s+catalana|coneixements?\s+de\s+(?:la\s+)?llengua\s+catalana|conocimientos?\s+de\s+(?:la\s+)?lengua\s+catalana)\s*:?\s*$/i.test(l.txt)) continue;
    if (l.sec === 'meritos' || l.sec === 'tribunal' || l.sec === 'proceso' || entreMeritos(L, i)) continue;
    const sig = L[i + 1];
    const m = /^\s*(?:[Nn]ivell?\s+|[Cc]ertificat\s+(?:de\s+nivell\s+)?)?(A1|A2|B1|B2|C1|C2)\b/.exec(sig.txt);
    if (m && sig.txt.trim().length <= 60) prim.push({ v: m[1], lit: literalDe(texto, sig.ini, sig.fin) });
  }
  const usar = prim.length ? prim : sec;
  if (!usar.length) return { v: null };
  if (usar.some((c) => c.v === 'VARIOS')) return { v: null, motivo: 'varios niveles de catalán (según plaza o grupo)' };
  return decidir(usar, 'catalan', 'niveles de catalán distintos en las bases (varias plazas o categorías)');
}

/* ───────────── PERMISO DE CONDUCIR ───────────── */
const RE_PERMISO = /(?:permiso|perm[ií]s|permis|carn[eé]t?|carnets?|llic[eè]ncia|licencia)s?\s+(?:de\s+|per\s+a\s+)?(?:conducci[oó]n?|conduir|conducir|conductor(?:\s+o\s+conductora)?)(?:\s+d['’]autom[oò]bils)?/giu;
const RE_PERMISO_LINEA = new RegExp(RE_PERMISO.source, 'iu'); // sin «g»: .test() no debe mover lastIndex (matchAll lo heredaría)
const CLASE = '(?:AM|A1|A2|B96|BTP|B\\+E|BE|C1\\+E|C1E|C1|C\\+E|CE|D1\\+E|D1E|D1|D\\+E|DE|A|B|C|D)';
const RE_CLASES = new RegExp(String.raw`^\s*(?:en\s+vigor\s+)?(?:,?\s*(?:de\s+)?(?:la\s+|les\s+|las\s+|els\s+)?(?:clases?|classes?|categor(?:ia|ía|ies|ías)|tipus|tipo|modalitat|modalidad)\s*(?:de\s+)?)?[«"“]?\s*(${CLASE}(?:\s*[»"”]?\s*(?:,|y|i|e|o|\/|-|\+|i\/o|y\/o)\s*[«"“]?\s*${CLASE})*)\s*[»"”]?(?![\p{L}\d])`, 'u');
const RE_PERMISO_NO = /\bDNI\b|\bNIE\b|pasaporte|passaport|identidad|identitat|personalitat|documento nacional|document nacional|reglament|reglamento|real decreto|reial decret|\btema\s+\d|autoritzacions administratives|autorizaciones administrativas/i;

function extraerCarnet(texto, L) {
  const cands = [];
  for (let i = 0; i < L.length; i++) {
    const l = L[i];
    if (!SECS_REQ.has(l.sec)) continue;
    if (!RE_PERMISO_LINEA.test(l.txt)) continue;
    if (!/estar en possessi|estar en posesi|posseir|poseer|tenir|tener|disposar|disponer|acreditar|requisit|exigit|exigid|deber|haur|han de/i.test(l.txt) && entreMeritos(L, i)) continue;
    for (const f of frasesDe(l)) {
      if (RE_PERMISO_NO.test(f.txt) || RE_MERITO.test(f.txt) || RE_TRIBUNAL.test(f.txt)) continue;
      for (const m of f.txt.matchAll(RE_PERMISO)) {
        const tras = f.txt.slice(m.index + m[0].length, m.index + m[0].length + 90);
        const mc = RE_CLASES.exec(tras);
        if (!mc) continue;
        const lista = mc[1];
        if (/(?<![\p{L}])o(?![\p{L}])/u.test(lista.replace(/i\/o|y\/o/g, ''))) { cands.push({ v: 'ALTERNATIVAS' }); continue; } // «C o C+E»: alternativas
        const clases = unicos([...lista.matchAll(new RegExp(CLASE, 'gu'))].map((x) => x[0].replace('+', '')));
        const fin = m.index + m[0].length + mc.index + mc[0].length;
        cands.push({ v: ordenarClases(clases), lit: literalDe(texto, f.ini, f.fin, f.ini + m.index, f.ini + fin) });
      }
    }
  }
  if (!cands.length) return { v: null };
  if (cands.some((c) => c.v === 'ALTERNATIVAS')) return { v: null, motivo: 'permisos alternativos («o»): no se sabe cuál basta' };
  return decidir(cands, 'carnet', 'permisos de conducir distintos en las bases (varias plazas)');
}
const ORDEN_CLASES = ['AM', 'A1', 'A2', 'A', 'B', 'B96', 'BE', 'BTP', 'C1', 'C1E', 'C', 'CE', 'D1', 'D1E', 'D', 'DE'];
const ordenarClases = (xs) => [...xs].sort((a, b) => ORDEN_CLASES.indexOf(a) - ORDEN_CLASES.indexOf(b));

/* ───────────── TASA (derechos de examen) ───────────── */
const RE_TASA_KW = /\btasas?\b|\btaxes?\b|\btaxa\b|derechos?\s+de\s+(?:examen|ex[aá]menes|participaci[oó]n|inscripci[oó]n)|drets?\s+(?:d['’]\s*)?(?:examen|ex[aà]mens?|inscripci[oó]|participaci[oó])|drets?\s+de\s+participaci[oó]|dret\s+d['’]examen|precio\s+p[uú]blico|preu\s+p[uú]blic/i;
const RE_EUROS = /(?<![\d.,'’])(\d{1,3}(?:\.\d{3})*(?:[.,'’]\d{1,2})?|\d+(?:[.,'’]\d{1,2})?)\s*(?:€|euros?(?![\p{L}])|EUR(?![\p{L}]))/giu;
const RE_TASA_NO = /retribuci|remuneraci|salari|\bsou\b|brut(?:s|os)?\b|n[oó]mina|indemnitzaci|indemnizaci|dietas?\b|dietes|ingresos|ingressos|renta|renda|salario m[ií]nimo|IPREM|\bSMI\b|import a liquidar|importe a liquidar|cost[eo]?s? de|despeses|gastos|sanci[oó]n?|multa/i;
const RE_LIBRE = /acceso libre|acc[eé]s lliure|turno libre|torn lliure|sistema general de acceso libre|lliure/i;
const RE_PROMO = /promoci[oó]n? interna|promoci[oó] interna/i;
const RE_REDUCIDO = /reducid|redu[iï]da|reducci|bonificaci|bonificad|familias? numerosas?|fam[ií]lies? nombroses?|discapacidad|discapacitat|desempleo|atur\b|50\s*%|del\s+50/i;
const MOTIVOS = [
  ['discapacidad', /discapacidad|discapacitat|minusval/i],
  ['desempleo', /desemple|demandantes?\s+de\s+empleo|demandants?\s+d['’]ocupaci|demandants?\s+d['’]feina|situaci[oó]\s+d['’]atur|(?<![\p{L}])atur(?![\p{L}])|aturad|en\s+paro\b|en\s+situaci[oó]n\s+de\s+paro/iu],
  ['familia-numerosa', /familias?\s+numerosas?|fam[ií]lies?\s+nombroses?|fam[ií]lia\s+nombrosa/i],
  ['familia-monoparental', /monoparental/i],
  ['victimas-terrorismo', /terroris/i],
  ['violencia-genero', /violencia\s+de\s+g[eé]nero|viol[eè]ncia\s+de\s+g[eè]nere|violencia\s+machista|viol[eè]ncia\s+masclista|violencia\s+contra\s+la\s+mujer/i],
  ['renta-minima', /renta\s+m[ií]nima|renda\s+m[ií]nima|ingreso\s+m[ií]nimo\s+vital|ingr[eé]s\s+m[ií]nim|renda\s+social\s+garantida|renta\s+social/i]
];
const RE_EXENCION = /exent|exempt|exenci[oó]n?|exempci[oó]|exoneraci|no\s+(?:estar[aà]n|estan|est[aà]n|ser[aà]n)\s+obligad|no\s+(?:han|hauran|tendr[aá]n|tenen|deber[aá]n|haur[aà]n)\s+(?:de\s+)?(?:pagar|abonar|satisfer)|gratu[iï]t|100\s*(?:%|por\s*cien)/i;
const RE_BONIF = /bonificaci|bonificad|reducci|reduc|redu[iï]d|50\s*(?:%|por\s*cien|per\s*cent)|del\s+50|meitat|mitad/i;

const aEuros = (s) => {
  let x = s.replace(/\s/g, '');
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(x)) x = x.replace(/\./g, '').replace(',', '.');
  else x = x.replace(/[,'’]/, '.');
  const v = Number(x);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
};

function extraerTasa(texto, L) {
  const SECS = new Set(['requisitos', 'inicio', 'objeto', 'otro', 'tasas', 'solicitudes', 'documentacion', 'proceso']);
  const principales = [], reducidos = [];
  let condicional = false;
  for (const l of L) {
    if (!SECS.has(l.sec) || !/\d\s*(?:€|euro|EUR)/i.test(l.txt)) continue;
    for (const f of frasesDe(l)) {
      const kw = RE_TASA_KW.test(f.txt) || (l.sec === 'tasas' && /import|quantia|cuant[ií]a|cantidad|quantitat|abonar|satisfer|pagar/i.test(f.txt));
      if (!kw || RE_TASA_NO.test(f.txt) || RE_TRIBUNAL.test(f.txt)) continue;
      const montos = [...f.txt.matchAll(RE_EUROS)].map((m) => ({ v: aEuros(m[1]), i: m.index, f: m.index + m[0].length })).filter((x) => x.v != null && x.v > 0 && x.v < 300);
      if (!montos.length) continue;
      if (/grups?\s+[ABC]|grupos?\s+[ABC]|subgrup|t[ií]tol universitari|t[ií]tulo universitario|titulacions? de nivell|per a l['’]acc[eé]s a places|para el acceso a plazas|segons el grup|seg[uú]n el grupo/i.test(f.txt) && unicos(montos.map((x) => x.v)).length > 1) { condicional = true; continue; }
      const respectivamente = /respectivament/i.test(f.txt);
      // cada importe hereda el turno (acceso libre / promoción interna) que se nombra justo detrás de él o en el tramo anterior
      let turno = null, prevFin = 0, reducido = false;
      montos.forEach((x, k) => {
        const antes = f.txt.slice(Math.max(0, x.i - 90), x.i), despues = f.txt.slice(x.f, x.f + 70);
        const detras = /^\s*(?:para|per\s+a|per\s+al|pel|en\s+el)\s+(?:el\s+)?(?:sistema\s+(?:general\s+)?(?:de\s+)?|turno\s+(?:de\s+)?|torn\s+(?:de\s+)?)?(acceso\s+libre|acc[eé]s\s+lliure|libre|lliure|promoci[oó]n?\s+interna|promoci[oó]\s+interna)/i.exec(despues);
        if (detras) turno = /promoci/i.test(detras[1]) ? 'promo' : 'libre';
        else {
          let pos = -1;
          const tramo = f.txt.slice(prevFin, x.i);
          for (const m of tramo.matchAll(/acceso libre|acc[eé]s lliure|turno libre|torn lliure|promoci[oó]n? interna|promoci[oó] interna/gi)) if (m.index > pos) { pos = m.index; turno = /promoci/i.test(m[0]) ? 'promo' : 'libre'; }
        }
        const tramoAntes = f.txt.slice(prevFin, x.i);
        prevFin = x.f;
        const esPromo = turno === 'promo' || (respectivamente && k % 2 === 1 && montos.length >= 2 && RE_PROMO.test(f.txt));
        if (esPromo && RE_LIBRE.test(f.txt)) return; // importe de promoción interna: no es el del acceso libre
        // reducido: lo dice el tramo desde el importe anterior («… y para las familias numerosas de categoría general de 7,79 euros»)
        // o lo que va pegado detrás («5,83 euros para familias numerosas»); no lo que empieza el importe siguiente
        // el estado «reducido» se arrastra por la frase («El importe reducido … será de 15,55 euros y de 7,78 euros, respectivamente»)
        // hasta que vuelve el importe general («… con carácter general de 7,79 euros»)
        if (RE_REDUCIDO.test(tramoAntes)) reducido = true;
        else if (/con\s+car[aá]cter\s+general|amb\s+car[aà]cter\s+general|importe?\s+general|import\s+general|tarifa\s+general/i.test(tramoAntes)) reducido = false;
        const red = reducido || /^\s*\)?\s*,?\s*(?:para|per\s+a|per\s+als?|en\s+(?:el\s+)?caso\s+de|en\s+cas\s+de)\s+(?:las?\s+|les\s+|els\s+|los\s+)?(?:familias?|fam[ií]lies?|miembros?|membres?|personas?|persones?)[^.;]{0,50}?(?:numeros|nombros|discapac|desemple|atur)/i.test(despues);
        void antes;
        const item = { v: x.v, lit: literalDe(texto, f.ini, f.fin, f.ini + x.i, f.ini + x.f), frase: f.txt, turno: esPromo ? 'promo' : turno };
        if (red) reducidos.push(item); else principales.push(item);
      });
    }
  }
  // si las bases dan el importe del acceso libre, los de promoción interna (en otras frases) sobran
  if (principales.some((p) => p.turno === 'libre')) principales.splice(0, principales.length, ...principales.filter((p) => p.turno !== 'promo'));
  const vals = unicos(principales.map((p) => p.v));
  if (!vals.length) return { v: null, motivo: condicional ? 'importe distinto según el grupo o la titulación de la plaza' : undefined };
  if (vals.length > 1) return { v: null, motivo: 'importes distintos de la tasa en las bases' };
  const tasa = { euros: vals[0] };
  const reds = reduccionesDe(texto, L, reducidos);
  if (reds.length) tasa.reducciones = reds;
  return { v: tasa, lit: principales[0].lit };
}

/** Porcentaje de la bonificación de una frase (no el grado de discapacidad «igual o superior al 33 %»). */
function porcentajeReduccion(t) {
  for (const m of t.matchAll(/(\d{1,3})\s*(?:%|por\s*(?:cien(?:to)?|100)\b|per\s*(?:cent|100)\b)/gi)) {
    if (/discapacidad|discapacitat|minusval|grado|grau/i.test(t.slice(Math.max(0, m.index - 45), m.index))) continue;
    return Number(m[1]);
  }
  return null;
}
/** Exenciones y bonificaciones de la tasa: solo en la zona de la tasa (su base o las frases que la nombran y la lista que sigue). */
function reduccionesDe(texto, L, reducidos) {
  const zona = [];
  for (let i = 0; i < L.length; i++) {
    const l = L[i];
    if (l.sec === 'meritos' || l.sec === 'tribunal' || l.sec === 'temario' || l.sec === 'formulario') continue;
    const enTasas = l.sec === 'tasas';
    const nombra = RE_TASA_KW.test(l.txt) && (RE_EXENCION.test(l.txt) || RE_BONIF.test(l.txt));
    if (!enTasas && !nombra) continue;
    zona.push(l);
    if (nombra && /:\s*$/.test(l.txt.trim())) {
      // lista que sigue: «Estarán exentas del pago de esta tasa: · a) … discapacidad … · b) … demandantes de empleo …»; entre apartados
      // puede haber párrafos de acreditación («No será necesario presentar…», «– Que no hubieran rechazado…»), que no cuentan
      let sueltas = 0;
      for (let j = i + 1; j < L.length && j <= i + 24; j++) {
        const s = L[j];
        if (s.sec !== l.sec || /^\s*\d{1,2}\.\d{1,2}/.test(s.txt)) break;           // otra base («4.15 El abono…»)
        if (s.rotulo && !/^\s*(?:[a-z]\d?\s*[.)\-–—]|[A-Z]\d?\s*[.)–—-]\s)/.test(s.txt)) break;
        const item = /^\s*(?:[a-z]\d?\s*[.)\-–—]|\d{1,2}\s*[.)]|[A-Z]\d?\s*[.)–—-]\s)/.test(s.txt) || (MOTIVOS.some(([, re]) => re.test(s.txt)) && (RE_EXENCION.test(s.txt) || RE_BONIF.test(s.txt)));
        if (!item) { if (++sueltas > 6) break; continue; }
        sueltas = 0;
        zona.push({ ...s, cabecera: l.txt });
      }
    }
  }
  const out = new Map();
  const vistos = new Set();
  for (const l of zona) {
    if (vistos.has(l.ini)) continue;
    vistos.add(l.ini);
    // el apartado entero (todas sus frases): «c) Las familias numerosas… Tendrán derecho a una exención del 100 por 100… especial y a una
    // bonificación del 50 por 100… general.»
    const txt = l.txt;
    const ctx = (l.cabecera ? l.cabecera + ' ' : '') + txt;
    if (!RE_EXENCION.test(ctx) && !RE_BONIF.test(ctx)) continue;
    if (RE_MERITO.test(txt) && !RE_TASA_KW.test(ctx)) continue;
    // trámites («La aportación del título de familia numerosa no será necesaria…», «En esta pantalla indicará si…»), no beneficios
    const primera = (frasesDe(l)[0] || l).txt;
    if (/pantalla|casilla|recuadro|indicar[aá]|consignar[aá]|aportaci[oó]n?\s+del|no\s+ser[aá]\s+necesari|no\s+caldr[aà]/i.test(primera) && !RE_EXENCION.test(primera.replace(/exenci[oó]n?\s+de\s+tasas/i, '')) && !RE_BONIF.test(primera)) continue;
    for (const [motivo, re] of MOTIVOS) {
      const m = re.exec(txt);
      if (!m) continue;
      if (motivo === 'discapacidad' && /reserva|cupo|adaptaci|ajust/i.test(txt) && !RE_TASA_KW.test(ctx) && !RE_EXENCION.test(txt)) continue;
      const lit = literalDe(texto, l.ini, l.fin, l.ini + m.index, l.ini + m.index + m[0].length);
      const items = [];
      if (motivo === 'familia-numerosa' && /especial/i.test(txt) && /general/i.test(txt) && /exenci|exempci|exent|exempt|100\s*(?:%|por|per)/i.test(txt) && RE_BONIF.test(txt)) {
        items.push({ motivo, tipo: 'exencion', categoria: 'especial' });
        const pc = porcentajeReduccion(txt.replace(/100\s*(?:%|por\s*(?:cien(?:to)?|100)\b|per\s*(?:cent|100)\b)/gi, ''));
        items.push({ motivo, tipo: 'reduccion', categoria: 'general', ...(pc != null && pc > 0 && pc < 100 ? { porcentaje: pc } : {}) });
      } else {
        // «exempció del 50 %» es una reducción; «exempció del 100 %», una exención
        const pc = porcentajeReduccion(txt);
        const parcial = pc != null && pc > 0 && pc < 100 && /bonific|reduc|exempci|exenci|del\s+\d/i.test(txt);
        const tipo = parcial ? 'reduccion' : RE_BONIF.test(txt) && !/exent|exempt|exenci|exempci/i.test(txt) ? 'reduccion' : RE_EXENCION.test(ctx) ? 'exencion' : 'reduccion';
        const it = { motivo, tipo };
        if (tipo === 'reduccion') {
          if (pc != null && pc > 0 && pc < 100) it.porcentaje = pc;
          if (/categor[ií]a\s+general/i.test(txt)) it.categoria = 'general';
        }
        items.push(it);
      }
      for (const it of items) {
        const k = it.motivo + ':' + (it.categoria || '');
        if (out.has(k)) continue;
        it.literal = lit;
        out.set(k, it);
      }
    }
  }
  // importes reducidos de la frase de la tasa («… y para las familias numerosas de categoría general de 7,79 euros»)
  for (const r of reducidos) {
    if (!/familias? numerosas?|fam[ií]lies? nombroses?/i.test(r.frase)) continue;
    const it = out.get('familia-numerosa:general') || (out.get('familia-numerosa:') && out.get('familia-numerosa:').tipo === 'reduccion' ? out.get('familia-numerosa:') : null);
    if (it) { if (it.euros == null) it.euros = r.v; continue; }
    if (!out.has('familia-numerosa:')) out.set('familia-numerosa:', { motivo: 'familia-numerosa', tipo: 'reduccion', euros: r.v, ...(/categor[ií]a\s+general/i.test(r.frase) ? { categoria: 'general' } : {}), literal: r.lit });
  }
  return [...out.values()];
}

/* ───────────── PRESENTACIÓN de solicitudes ───────────── */
const RE_URL = /\bhttps?:\s?\/\/[^\s)»"”<>,;]+|\bwww\.[^\s)»"”<>,;]+/giu;
const RE_URL_NO = /aepd|centrodeservicios|\/PAG\/PID|administracion\.gob\.es\/PAG\/PID|boe\.es|eboibfront|\/boib|atib\.es|tributos|tributoslocales|\/carpeta|\/board|privacidad|privacitat|proteccion-de-datos|protecci[oó]-de-dades|dpd|dpo|transparencia|transpar[eè]ncia|homologaci|educacion\.gob|educacionfpydeportes|ruct|mecd|sepe\.es|060\.es|policia\.es\/|lexnet|correos\.es|youtube|facebook|twitter|instagram|linkedin|fnmt|\/certificados|clave\.gob|dnielectronico|firmaelectronica|valide\.redsara|autofirma/i;
const RE_SOL = /solicitud|sol·licitud|sol\.licitud|sollicitud|instancia|inst[aà]ncia|inscripci[oó]n?|inscribir|inscriure/i;
const RE_PRESENTAR = /present(?:ar|aci[oó]n?|aran|ar[aá]n|en|ades?|adas?|ació)|tramitar|cumpliment|emplenar|formalitz|formaliz|registr|adre[cç]ar|dirigir|realitzar|realizar|fer\s+(?:la\s+)?inscripci/i;
const RE_ELECTR = /electr[oó]nic|electr[oò]nic|telem[aá]tic|telem[aà]tic|en\s+l[ií]nia|on\s?-?line|sede\s+electr|seu\s+electr|registro\s+electr|registre\s+electr|(?<![\p{L}])IPS(?![\p{L}])|portal\s+(?:de\s+l['’]opositor|del\s+opositor|d['’]ocupaci)|plataforma|internet|v[ií]a\s+electr|via\s+electr|mitjans\s+electr|medios\s+electr|car?peta\s+ciutadana/iu;
const RE_PRESENCIAL = /presencial|registro\s+general|registre\s+general|oficinas?\s+de\s+(?:asistencia|correos|registro|atenci[oó]n)|oficines?\s+d['’](?:assist[eè]ncia|atenci[oó])|oficina\s+de\s+correos|oficines?\s+de\s+correus|(?<![\p{L}])correos(?![\p{L}])|(?<![\p{L}])correus(?![\p{L}])|ventanilla|finestreta|en\s+paper|en\s+papel|art[ií]culo\s+16(?:\.4)?\s+de\s+la\s+Ley\s+39|article\s+16(?:\.4)?\s+de\s+la\s+Llei\s+39|art\.\s*16(?:\.4)?\s+de\s+la\s+(?:Ley|Llei)\s+39|art[ií]cul?o\s+16\.4|article\s+16\.4|art\.\s*16\.4|16\.4\s+de\s+la\s+(?:Ley|Llei)\s+39\/2015|art[ií]culo\s+38(?:\.4)?\s+de\s+la\s+Ley\s+(?:30\/1992|39\/2015)|(?<![\p{L}])OAC(?![\p{L}])|(?<![\p{L}])SAC(?![\p{L}])|registre\s+f[ií]sic|registro\s+f[ií]sico|registro\s+municipal|registre\s+municipal|dependencias|depend[eè]ncies|en\s+m[aà]\b|personalment|personalmente/iu;
const RE_EXCLUSIVO = /exclusivament|exclusivamente|[uú]nicament|[uú]nicamente|obligat[oò]riament|obligatoriamente|s[oó]lo\s+(?:se\s+)?(?:podr|admit|acept)|nom[eé]s\s+(?:es\s+)?(?:podr|admet|acceptar)|necess[aà]riament|necesariamente|deber[aá]n\s+(?:realizar\s+)?(?:la\s+presentaci[oó]n\s+de\s+(?:las\s+)?solicitudes[^.]{0,80}?)?(?:por|mediante|a\s+trav[eé]s\s+de)\s+medios\s+electr|se\s+deber[aá]\s+cumplimentar\s+y\s+presentar\s+electr|ha\s+de\s+ser\s+electr|han\s+de\s+presentar(?:-se)?\s+(?:de\s+forma\s+)?(?:electr|telem)|s['’]han\s+de\s+presentar\s+(?:de\s+forma\s+|per\s+via\s+)?(?:electr|telem)|s['’]han\s+de\s+(?:tramitar|presentar)\s+obligat|realizar[aá]\s+obligatoriamente\s+por\s+v[ií]a\s+electr/i;
const RE_PRES_NO = /incidencia\s+t[eé]cnica|incid[eè]ncia\s+t[eè]cnica|imposibilit|impossibilit|sustitutoria|substitut[oò]ria|presentaci[oó]n?\s+(?:telem[aà]tica\s+)?de\s+(?:projectes|proyectos|documents|documentos|la\s+documentaci|m[eè]rits|m[eé]ritos|recursos?|al·legacions|alegaciones|reclamacions|reclamaciones)/i;
const RE_PRESCRIPTIVO = /deber[aá]n?|haur[aà]n?|s['’]han\s+d(?:e\s|['’])|han\s+d(?:e\s|['’])|ha\s+d(?:e\s|['’])|se\s+(?:presentar[aá]n|realizar[aá]|formalizar[aá]n|cursar[aá]n)|es\s+(?:presentaran|presentar[aà]|realitzar[aà]|formalitzaran|tramitaran)|presentar[aá]n|presentaran/i;

// art. 16(.4) de la Ley 39/2015 (o el antiguo 38.4 de la Ley 30/1992): registros electrónicos + oficinas → «ambas»
const RE_ART16 = /art(?:[ií]cul?o|icle|\.)\s*16(?:\.4)?\s+de\s+la\s+(?:Ley|Llei)\s+39|16\.4\s+de\s+la\s+(?:Ley|Llei)|art(?:[ií]culo|\.)\s*38(?:\.4)?\s+de\s+la\s+Ley\s+(?:30\/1992|39\/2015)/i;
// dominios de sede sin «http» ni «www» («seu.conselldeivissa.es», «ovac.conselldeformentera.cat»)
const RE_DOMINIO_SEDE = /(?<![\p{L}\d@.\/-])(?:[a-z0-9-]+\.)*(?:sede|seu|ovac|sedelectronica|eadministracio|carpetaciutadana|tramits?)[a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:gob\.es|es|cat|com|org|net|eu)(?:\/[^\s)»"”<>,;]*)?/giu;
function normalizaUrl(u) {
  return u.replace(/^(https?):\s\/\//i, '$1://').replace(/[.,;:)\]]+$/, '');
}
function extraerPresentacion(texto, L) {
  const SECS = new Set(['requisitos', 'inicio', 'objeto', 'otro', 'tasas', 'solicitudes']);
  const urls = [], frasesE = [], frasesP = [];
  let exclusivo = false, prescriptivoE = false;
  for (const l of L) {
    if (!SECS.has(l.sec)) continue;
    const enSol = l.sec === 'solicitudes';
    for (const f of frasesDe(l)) {
      const habla = RE_SOL.test(f.txt) && RE_PRESENTAR.test(f.txt);
      if (!habla && !(enSol && RE_PRESENTAR.test(f.txt))) {
        // «El model normalitzat de sol·licitud … a la seu electrònica (http://…), mitjançant un tràmit específic»: la sede, sin decir los medios
        if ((enSol || RE_SOL.test(f.txt)) && /seu\s+electr|sede\s+electr|tr[aà]mit/i.test(f.txt) && !RE_PRES_NO.test(f.txt) && !/publicar[aà]n?|es\s+publicar|se\s+publicar|tabl[oó]n|tauler|notificaci/i.test(f.txt)) {
          for (const m of f.txt.matchAll(RE_URL)) {
            const u = normalizaUrl(m[0]);
            if (RE_URL_NO.test(u) || !/sede|seu|sedelectronica|eadministracio|tramit/i.test(u + ' ' + f.txt.slice(Math.max(0, m.index - 40), m.index))) continue;
            urls.push({ u, peso: 2, lit: literalDe(texto, f.ini, f.fin, f.ini + m.index, f.ini + m.index + m[0].length) });
          }
        }
        continue;
      }
      if (/publicar[aà]n?|es\s+publicar|se\s+publicar|tabl[oó]n|tauler|listas?\s+(?:provisional|definitiv)|llista|notificaci|subsanaci|esmena|recurso|recurs\b|alegaci|al·legaci|reclamaci|pagament|pago\s+de|abonar|autoliquidaci|ingr[eé]s|document(?:aci[oó]|os?)\s+(?:acreditativ|justificativ|complementari)|m[eèé]rits?/i.test(f.txt) && !/sol[·.]?licituds?\s+(?:es|se)\s+(?:presentar|podr)|solicitudes\s+(?:se|podr)/i.test(f.txt)) continue;
      if (RE_PRES_NO.test(f.txt)) continue;
      const e = RE_ELECTR.test(f.txt), p = RE_PRESENCIAL.test(f.txt);
      if (e) frasesE.push(f);
      if (p) frasesP.push(f);
      if (e && RE_EXCLUSIVO.test(f.txt)) exclusivo = true;
      if (e && RE_PRESCRIPTIVO.test(f.txt)) prescriptivoE = true;
      const urlsFrase = [...f.txt.matchAll(RE_URL)];
      if (!urlsFrase.length) for (const m of f.txt.matchAll(RE_DOMINIO_SEDE)) urlsFrase.push(m);
      for (const m of urlsFrase) {
        const u = normalizaUrl(m[0]);
        if (RE_URL_NO.test(u) || u.length < 8) continue;
        const peso = (/sede|seu|sedelectronica|eadministracio|tramit|ips|registr|oposicions|opositor|inscripci|convocatori|ocupaci|empleo|treball|seleccio/i.test(u) ? 2 : 0) + (RE_ELECTR.test(f.txt) ? 1 : 0);
        urls.push({ u, peso, lit: literalDe(texto, f.ini, f.fin, f.ini + m.index, f.ini + m.index + m[0].length) });
      }
    }
  }
  let medios = null, litMedios = null;
  if (frasesE.length && exclusivo) { medios = 'electronica'; litMedios = frasesE.find((f) => RE_EXCLUSIVO.test(f.txt)); }
  else if (frasesE.length && frasesP.length) { medios = 'ambas'; litMedios = frasesP.find((f) => RE_ELECTR.test(f.txt)) || frasesP[0]; }
  else if (frasesE.length && prescriptivoE && !frasesP.length) { medios = 'electronica'; litMedios = frasesE.find((f) => RE_PRESCRIPTIVO.test(f.txt)); }
  else if (frasesP.length && !frasesE.length && frasesP.some((f) => RE_ART16.test(f.txt))) { medios = 'ambas'; litMedios = frasesP.find((f) => RE_ART16.test(f.txt)); }
  else if (frasesP.length && !frasesE.length && frasesP.some((f) => RE_EXCLUSIVO.test(f.txt) || RE_PRESCRIPTIVO.test(f.txt))) { medios = 'presencial'; litMedios = frasesP.find((f) => RE_EXCLUSIVO.test(f.txt) || RE_PRESCRIPTIVO.test(f.txt)); }
  const mejor = urls.sort((a, b) => b.peso - a.peso)[0];
  const sede = mejor && mejor.peso >= 1 ? mejor : null;
  if (!medios && !sede) return { v: null };
  return {
    v: { sede: sede ? sede.u : null, medios },
    lit: sede ? sede.lit : literalDe(texto, litMedios.ini, litMedios.fin),
    litMedios: litMedios ? literalDe(texto, litMedios.ini, litMedios.fin) : null
  };
}

/* ───────────── ensamblado ───────────── */
export function extraerRequisitos(texto) {
  if (!texto || typeof texto !== 'string') return null;
  const L = seccionar(lineasDe(texto));
  const vinc = vinculacionDe(L);
  const literal = {}, motivos = {};
  const out = { titulacion: null, nivelTitulacion: null, grupo: null, catalan: null, carnet: null, edad: null, nacionalidad: null, tasa: null, presentacion: null, literal };

  const tit = extraerTitulacion(texto, L);
  if (tit.v) { out.titulacion = tit.v; literal.titulacion = tit.lit; } else if (tit.motivo) motivos.titulacion = tit.motivo;
  out.nivelTitulacion = nivelDe(out.titulacion);
  if (out.nivelTitulacion) literal.nivelTitulacion = literal.titulacion;

  let g = extraerGrupoExplicito(texto, L, vinc);
  if (g.v) { out.grupo = g.v; out.grupoPor = 'texto'; literal.grupo = g.lit; }
  else if (g.motivo) motivos.grupo = g.motivo;
  else {
    g = extraerGrupoEscala(texto, L);
    if (g.v) { out.grupo = g.v; out.grupoPor = 'escala'; literal.grupo = g.lit; }
    else {
      const gt = grupoPorTitulacion(out.titulacion, out.nivelTitulacion, vinc);
      if (gt) { out.grupo = gt; out.grupoPor = 'titulacion'; literal.grupo = literal.titulacion; }
    }
  }

  const cat = extraerCatalan(texto, L);
  if (cat.v) { out.catalan = cat.v; literal.catalan = cat.lit; } else if (cat.motivo) motivos.catalan = cat.motivo;

  const car = extraerCarnet(texto, L);
  if (car.v) { out.carnet = car.v; literal.carnet = car.lit; } else if (car.motivo) motivos.carnet = car.motivo;

  const ed = extraerEdad(texto, L);
  if (ed.min != null || ed.max != null) {
    out.edad = { min: ed.min, max: ed.max };
    literal.edad = ed.litMin || ed.litMax;
    if (ed.max != null && ed.litMax && ed.litMax !== ed.litMin) literal.edadMax = ed.litMax;
  }
  if (ed.motivo) motivos.edad = ed.motivo;

  const nac = extraerNacionalidad(texto, L, vinc);
  if (nac.v) { out.nacionalidad = nac.v; literal.nacionalidad = nac.lit; } else if (nac.motivo) motivos.nacionalidad = nac.motivo;

  const tasa = extraerTasa(texto, L);
  if (tasa.v) { out.tasa = tasa.v; literal.tasa = tasa.lit; } else if (tasa.motivo) motivos.tasa = tasa.motivo;

  const pres = extraerPresentacion(texto, L);
  if (pres.v) { out.presentacion = pres.v; literal.presentacion = pres.lit; if (pres.litMedios && pres.litMedios !== pres.lit) literal.presentacionMedios = pres.litMedios; }

  const algo = ['titulacion', 'grupo', 'catalan', 'carnet', 'edad', 'nacionalidad', 'tasa', 'presentacion'].some((k) => out[k] != null);
  if (!algo) return null;
  if (Object.keys(motivos).length) out.motivos = motivos;
  return out;
}

/**
 * Une los requisitos de dos textos de la MISMA convocatoria (p. ej. las bases del BOIB y el extracto del BOE): manda `principal`;
 * cada campo nulo se completa con el de `extra` junto con su literal (que sale del texto de `extra`). → nuevo objeto | null.
 * Un campo que `principal` dejó en null por AMBIGUO (está en `motivos`: varias plazas con valores distintos) no se completa.
 * `completados` lista los campos que vienen de `extra` (para saber en qué texto buscar su literal).
 */
export function completarRequisitos(principal, extra) {
  if (!principal) return extra ? { ...extra, literal: { ...extra.literal }, completados: CAMPOS.filter((k) => extra[k] != null) } : null;
  if (!extra) return principal;
  const r = { ...principal, literal: { ...principal.literal } };
  const comp = [];
  for (const k of CAMPOS) {
    if (r[k] != null || extra[k] == null || (r.motivos && r.motivos[k])) continue;
    r[k] = extra[k]; comp.push(k);
    for (const lk of LITERALES[k]) if (extra.literal[lk] != null) r.literal[lk] = extra.literal[lk];
    if (k === 'grupo') r.grupoPor = extra.grupoPor;
    if (k === 'titulacion' && r.nivelTitulacion == null && extra.nivelTitulacion != null) { r.nivelTitulacion = extra.nivelTitulacion; r.literal.nivelTitulacion = extra.literal.nivelTitulacion; }
  }
  if (comp.length) r.completados = comp;
  return r;
}
const CAMPOS = ['titulacion', 'grupo', 'catalan', 'carnet', 'edad', 'nacionalidad', 'tasa', 'presentacion'];
const LITERALES = { titulacion: ['titulacion', 'nivelTitulacion'], grupo: ['grupo'], catalan: ['catalan'], carnet: ['carnet'], edad: ['edad', 'edadMax'], nacionalidad: ['nacionalidad'], tasa: ['tasa'], presentacion: ['presentacion', 'presentacionMedios'] };

// Solo para depurar y para los tests (no forma parte del contrato).
function depurar(texto, campo) { DEPURA[campo] = []; try { extraerRequisitos(texto); return DEPURA[campo]; } finally { delete DEPURA[campo]; } }
export const _interno = { lineasDe, seccionar, rotuloDe, claseDeRotulo, nivelDe, vinculacionDe, extraerTitulacion, depurar };
