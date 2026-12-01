// Formato del EXAMEN TIPO TEST a partir del texto de las bases (castellano y catalán). Determinista, sin IA.
//
// Regla de veracidad del proyecto: un dato solo se devuelve si aparece de forma inequívoca en el texto; si no, `null`.
// Cada dato devuelto lleva en `literal` el fragmento EXACTO del texto del que sale (texto.includes(literal.x) === true).
//
//   extraerFormatoExamen(texto) → null | {
//     preguntas,     // entero: preguntas evaluables del cuestionario (sin las de reserva)
//     reserva,       // entero: preguntas de reserva
//     opciones,      // entero: respuestas alternativas por pregunta
//     minutos,       // entero: duración máxima del EJERCICIO en el que está el test (si ese ejercicio tiene otras partes → `mixto:true`)
//     penalizacion,  // {fallos:N, restan:1} (N respuestas erróneas restan una correcta) · 'no' (las erróneas no restan) · null
//     literal: { preguntas, reserva, opciones, minutos, penalizacion, valorCorrecta?, mixto? },
//     nombre?,       // rótulo del ejercicio si el texto lo trae («Primer ejercicio», «1r exercici»…)
//     mixto?,        // true: el mismo ejercicio incluye además supuestos/casos prácticos o desarrollo (los minutos son del conjunto)
//     idioma?,       // true: es una prueba tipo test de idioma extranjero (inglés…), no del temario
//     ejercicios?    // solo si hay VARIOS ejercicios tipo test: todos, en orden de aparición. El objeto principal es el
//                    // primero de ellos que no es de idioma (si todos lo son, el primero).
//   }
// Devuelve null si el texto no describe ningún ejercicio tipo test con número de preguntas o penalización (o, al menos, el tiempo
// junto con las opciones o con una descripción inequívoca de test): concurso de méritos, solo orales, extractos del BOE que remiten
// a las bases… Cumple el contrato de `oposiciones[].examen` de validate.mjs (al menos uno de preguntas/minutos/penalizacion).
// Varias convocatorias en un mismo texto (bases generales de varias plazas): el principal es el primer test y `ejercicios` los
// lista todos; si sus formatos difieren, quien lo integre no debe atribuir el principal a todas las plazas.
// No confunde: plazos de solicitud (días), puntuaciones de méritos, pruebas psicotécnicas/de personalidad, la prueba de catalán
// (áreas de comprensión/expresión), preguntas «de reserva» o «de cada supuesto», ni la duración de exposiciones orales.

/* ───────────── números escritos con letra (castellano y catalán) ───────────── */
const PALABRAS_NUM = {
  // castellano
  cero: 0, un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
  once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
  veinte: 20, veintiun: 21, veintiuno: 21, veintiuna: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25,
  veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60,
  setenta: 70, ochenta: 80, noventa: 90, cien: 100, ciento: 100, doscientos: 200, doscientas: 200, trescientos: 300, trescientas: 300,
  // catalán
  u: 1, dues: 2, quatre: 4, cinc: 5, sis: 6, set: 7, vuit: 8, nou: 9, deu: 10, onze: 11, dotze: 12, tretze: 13, catorze: 14,
  quinze: 15, setze: 16, disset: 17, divuit: 18, dinou: 19, vint: 20, trenta: 30, quaranta: 40, cinquanta: 50, seixanta: 60,
  setanta: 70, vuitanta: 80, noranta: 90, cent: 100, 'dos-cents': 200, 'dues-centes': 200, 'tres-cents': 300, 'tres-centes': 300
};
const sinTildes = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const PAL = Object.keys(PALABRAS_NUM).sort((a, b) => b.length - a.length);
// Formas con tilde tal como aparecen en el texto (se busca sobre el texto ORIGINAL para que el literal sea exacto).
const PAL_TILDE = ['dieciséis', 'veintiún', 'veintidós', 'veintitrés', 'veintiséis'];
const W = `(?:${[...PAL_TILDE, ...PAL].join('|')})`;
const B0 = '(?<![\\p{L}\\d])', B1 = '(?![\\p{L}\\d])';
const NUM_SOLO = `(?:\\d{1,3}|${W}(?:(?:\\s+y\\s+|\\s+i\\s+|-i-|-|\\s+)${W})*)`;
/** Número: cifras o palabras («ciento veinte», «cuarenta y cinco», «vint-i-cinc»), opcionalmente con la otra forma entre paréntesis. */
const NUM = `${B0}${NUM_SOLO}(?:\\s*\\(\\s*${NUM_SOLO}\\s*\\))?${B1}`;

function palabrasANumero(s) {
  const toks = sinTildes(s).replace(/-i-/g, ' ').split(/[\s-]+/).filter((t) => t && t !== 'y' && t !== 'i');
  if (!toks.length) return null;
  let total = 0, ultimaMagnitud = Infinity;
  for (let k = 0; k < toks.length; k++) {
    let t = toks[k];
    if (k + 1 < toks.length && PALABRAS_NUM[t + '-' + toks[k + 1]] != null) t = t + '-' + toks[++k];
    const v = PALABRAS_NUM[t];
    if (v == null) return null;
    const mag = v >= 100 ? 100 : v >= 20 ? 10 : 1;
    if (mag >= ultimaMagnitud) return null; // «cinco cuarenta» o «dos tres» no son un número
    total += v; ultimaMagnitud = mag;
  }
  return total;
}
/** «100», «cien», «cien (100)», «quaranta (40)» → entero; si las dos formas no coinciden → null. */
export function parseNumero(s) {
  if (s == null) return null;
  const str = String(s).trim();
  const m = /^(.*?)\s*\(\s*(.*?)\s*\)$/.exec(str);
  const una = (x) => (/^\d+$/.test(x) ? Number(x) : palabrasANumero(x));
  if (m) { const a = una(m[1]), b = una(m[2]); return a != null && a === b ? a : null; }
  return una(str);
}
const decimal = (s) => Number(String(s).replace(/\s/g, '').replace(/[−–]/g, '-').replace(/[’']/g, '.').replace(',', '.'));

/* ───────────── párrafos, frases y cláusulas (con posiciones sobre el texto original) ───────────── */
function parrafos(texto) {
  const out = [];
  let pos = 0;
  for (const linea of texto.split('\n')) { out.push({ ini: pos, fin: pos + linea.length, txt: linea }); pos += linea.length + 1; }
  return out;
}
function recortar(texto, ini, fin) {
  while (ini < fin && /\s/.test(texto[ini])) ini++;
  while (fin > ini && /\s/.test(texto[fin - 1])) fin--;
  return { ini, fin, txt: texto.slice(ini, fin) };
}
/** Frases de un tramo [ini, fin): corta en «. » / «; » (no entre cifras) y en los saltos de línea. */
function frases(texto, ini, fin) {
  const out = [];
  const re = /(?<!\d)[.;](?=\s)|\n/g;
  re.lastIndex = ini;
  let a = ini, m;
  while ((m = re.exec(texto)) && m.index < fin) {
    const e = m[0] === '\n' ? m.index : m.index + 1;
    if (texto.slice(a, e).trim()) out.push(recortar(texto, a, e));
    a = m.index + 1;
  }
  if (a < fin && texto.slice(a, fin).trim()) out.push(recortar(texto, a, fin));
  return out;
}
/** Cláusulas de una frase: «…, y las erróneas restarán…» se separa de «las preguntas en blanco no puntúan». */
function clausulas(f) {
  const out = [];
  const re = /,\s+(?=(?:y|e|i|pero|però|mientras|mentre|las|los|les|el|la|cada|sin|sense)\b)|\s+(?:y|e|i|pero|però|mientras que|mentre que)\s+(?=(?:las|los|les|el|la|cada|en|por|per|se|es|si)\b)/giu;
  let a = 0, m;
  while ((m = re.exec(f.txt))) { out.push({ ini: f.ini + a, fin: f.ini + m.index, txt: f.txt.slice(a, m.index) }); a = m.index + m[0].length; }
  out.push({ ini: f.ini + a, fin: f.fin, txt: f.txt.slice(a) });
  return out.filter((c) => c.txt.trim());
}
const literalDe = (texto, ini, fin, max = 320) => texto.slice(ini, Math.min(fin, ini + max)).trim();

/* ───────────── rótulos de ejercicio y fronteras ───────────── */
const ORD_ES = 'primer|primero|primera|segundo|segunda|tercer|tercero|tercera|cuarto|cuarta|quinto|quinta|sexto|sexta|s[ée]ptimo|s[ée]ptima';
const ORD_CA = 'primer|primera|segon|segona|tercer|tercera|quart|quarta|cinqu[èe]|cinquena|sis[èe]|sisena';
const ORD_ABR = '\\d{1,2}\\s*(?:\\.\\s*)?(?:º|°|ª|er|r|n|t|è|a|o)\\.?';
const PREFIJO = String.raw`^\s*(?:(?:[A-Z]|[a-z]|\d{1,2}(?:\.\d{1,2}){0,3})\s*[.)\-–—]\s*|[-–—•·*]\s*|\d{1,2}(?:\.\d{1,2}){1,3}\s+)*(?:(?:el|la|l['’])\s*)?`;
const RE_ROTULO = new RegExp(PREFIJO + String.raw`(?:(${ORD_ES}|${ORD_CA}|${ORD_ABR})\s*\.?\s+(ejercicio|exercici|prueba|prova)\b|(ejercicio|exercici|prueba|prova)\s+(${ORD_ES}|${ORD_CA}|[uú]nic[oa]?|n\.?\s*º\s*\d|\d{1,2}|[ivx]{1,4})(?![\p{L}\d]))`, 'iu');
const RE_PARTE = new RegExp(PREFIJO + String.raw`(?:(primera|segunda|tercera|segona|${ORD_ABR})\s+part[e]?\b|part[e]?\s+(primera|segunda|tercera|segona|[ivx]{1,3}|\d)\b)`, 'iu');
const RE_OTRA_PRUEBA = new RegExp(PREFIJO + String.raw`(?:(?:pruebas?|proves|prova|ejercicio|exercici|fase|tests?)\s+(?:de\s|d['’]|te[oò]ric|pr[aà]ctic|escrit|oral|tipus|tipo|[uú]nic|psicot|f[ií]sic|m[eè]dic)|fase\s+(?:de\s+|d['’])?oposici)`, 'iu');
// Fin seguro del ejercicio: méritos, anexos/temario, otra base de la convocatoria…
const RE_FRONTERA = new RegExp(PREFIJO + String.raw`(?:fase\s+de\s+concurso|fase\s+de\s+concurs|valoraci[oó]n?\s+de\s+(?:los\s+)?m[eéè]rits?|valoraci[oó]n de m[ée]ritos|bareme?o?\b|barem\b|anexo\b|annex\b|programa\b|temario\b|temari\b|tema\s+\d|calificaci[oó]n final|qualificaci[oó] final|relaci[oó]n? de aprobados|llista d['’]aprovats|base\s+\w+\s*[.:\-–]|(?:primera|segunda|tercera|cuarta|quinta|sexta|s[eé]ptima|octava|novena|d[eé]cima|und[eé]cima|duod[eé]cima|decimo\w+|segona|quarta|cinquena|sisena|setena|vuitena|desena|onzena|dotzena|tretzena|catorzena|quinzena|setzena)\s*[.:\-–]\s)`, 'iu');
// Rótulo corto de una variante del mismo ejercicio (otro grupo, plaza o turno con su propio cuestionario).
const RE_VARIANTE = /^\s*[\u200b\s]*(?:[-–—•·*]\s*)?(?:grup|grupo|subgrup|subgrupo|categor[ií]a|especialitat|especialidad|torn|turno|pla[cç]a|plaza|escala)\s+[\p{L}\d][\p{L}\d/().,\s-]{0,40}[:.]?\s*$/iu;
// Pruebas que NO son el examen de conocimientos: psicotécnicas, personalidad, físicas, médicas, entrevista y la prueba de catalán.
const RE_IDIOMA = /lenguas?\s+(?:cooficial|oficiales?\s+propias?)|lleng[uü]es?\s+cooficial|derecho\s+civil\s+vasco|(?:prueba|prova|ejercicio|exercici|examen|test)\s+(?:de\s+|d['’])?(?:(?:conocimientos?|coneixements?)\s+(?:de\s+(?:la\s+)?|d['’])?)?(?:(?:lengua|llengua|idioma)\s+)?(?:ingl[eé]s|inglesa|angl[eè]s|anglesa|franc[eé]s|francesa|alem[aá]n|alemany|extranjer|estranger)|lengua\s+inglesa|llengua\s+anglesa|idioma\s+(?:ingl[eé]s|extranjero)|en\s+ingl[eé]s|destrezas\s+ling[üu][ií]sticas/i;
const RE_EXCLUIDA = /psicot[eèé]cnic|psicol[oò]gic|personalidad|personalitat|aptitud(?:es)?\s+(?:intelectual|intel·lectual|mental|f[ií]sica)|aptituds? intel|prueba f[ií]sica|prova f[ií]sica|aptitud f[ií]sica|reconocimiento m[eé]dico|reconeixement m[eè]dic|entrevista|(?:conocimientos? de|coneixements? de|prueba de|prova de|examen de)\s+(?:la\s+)?(?:lengua|llengua|idioma)?\s*catal|comprensi[oó] (?:oral|lectora)|expressi[oó] (?:oral|escrita)|domini pr[aà]ctic|\b[ÀA]REA\s+\d|nivell? [ABC][12]\b/i;
const RE_EXCLUIDA_INICIO = new RegExp(PREFIJO + String.raw`(?:[ÀA]REA\s+\d|(?:las?\s+|les\s+|els?\s+)?(?:pruebas?|proves|prova|ejercicio|exercici|tests?|exploraci[oó])\s+(?:de\s+|d['’])?(?:(?:aptitud(?:es)?|aptituds?)\s+)?(?:psicot|psicol|de\s+personalidad|de\s+personalitat|f[ií]sic|m[eèé]dic|(?:de\s+)?(?:conocimientos?\s+de\s+|coneixements?\s+de\s+)?(?:la\s+)?(?:lengua\s+|llengua\s+)?catal))`, 'iu');

function ordinal(s) {
  if (!s) return null;
  const t = sinTildes(s).replace(/\s|\./g, '');
  const m = /^(\d{1,2})/.exec(t);
  if (m) return Number(m[1]);
  const map = { primer: 1, primero: 1, primera: 1, segundo: 2, segunda: 2, segon: 2, segona: 2, tercer: 3, tercero: 3, tercera: 3, cuarto: 4, cuarta: 4, quart: 4, quarta: 4, quinto: 5, quinta: 5, cinque: 5, cinquena: 5, sexto: 6, sexta: 6, sise: 6, sisena: 6, septimo: 7, septima: 7, unico: 1, unica: 1, unic: 1, i: 1, ii: 2, iii: 3, iv: 4, v: 5 };
  return map[t] ?? null;
}

/** Cortes del documento: comienzos de ejercicio/prueba (en el párrafo o en mitad de él), pruebas excluidas y fronteras duras. */
function cortesDe(pars) {
  const cortes = [];
  const reEnMedio = new RegExp(String.raw`(?<=[.;:]\s+|\s[-–—]\s+)(?:(?:el|la|l['’])\s*)?(?:(${ORD_ES}|${ORD_CA}|${ORD_ABR})\s+(?:ejercicio|exercici|prueba|prova)|(?:ejercicio|exercici|prueba|prova)\s+(${ORD_ES}|${ORD_CA}|\d{1,2}))(?=\s*[:.(\-–—]|\s+(?:consistir|constar|ser[aà]|tendr[aà]|tindr[aà]|de car[aà]cter|obligatori))`, 'giu');
  for (const p of pars) {
    const txt = p.txt;
    if (!txt.trim()) continue;
    let m;
    if ((m = RE_ROTULO.exec(txt))) {
      cortes.push({ pos: p.ini, tipo: 'ejercicio', ord: ordinal(m[1] || m[4]), nombre: m[0].replace(/^[\s\-–—•·*]+/, '').trim(), excluido: RE_EXCLUIDA.test(txt.slice(0, 200)) });
    } else if (RE_EXCLUIDA_INICIO.test(txt)) {
      cortes.push({ pos: p.ini, tipo: 'prueba', nombre: txt.trim().slice(0, 80), excluido: true });
    } else if (RE_VARIANTE.test(txt)) {
      cortes.push({ pos: p.ini, tipo: 'variante', nombre: txt.trim(), excluido: false });
    } else if ((m = RE_PARTE.exec(txt)) && txt.length < 600) {
      cortes.push({ pos: p.ini, tipo: 'parte', ord: ordinal(m[1] || m[2]), nombre: m[0].trim(), excluido: RE_EXCLUIDA.test(txt.slice(0, 200)) });
    } else if (RE_FRONTERA.test(txt) && txt.length < 220) {
      cortes.push({ pos: p.ini, tipo: 'frontera', excluido: false });
    } else if (RE_OTRA_PRUEBA.test(txt) && txt.length < 160) {
      cortes.push({ pos: p.ini, tipo: 'prueba', nombre: txt.trim().length <= 90 ? txt.trim() : null, excluido: RE_EXCLUIDA.test(txt) });
    }
    reEnMedio.lastIndex = 0;
    let mm;
    while ((mm = reEnMedio.exec(txt))) {
      const ord = ordinal(mm[1] || mm[2]);
      if (ord && ord >= 2) cortes.push({ pos: p.ini + mm.index, tipo: 'ejercicio', ord, nombre: mm[0].trim(), excluido: RE_EXCLUIDA.test(txt.slice(mm.index, mm.index + 200)) });
    }
  }
  return cortes.sort((a, b) => a.pos - b.pos);
}

/* ───────────── anclas: frases que describen un cuestionario tipo test ───────────── */
const RE_TEST = /tipo[\s-]test|tipus[\s-]test|\btest\b|cuestionario|q[üu]estionari|respuestas alternativas|respostes alternatives|alternativas de respuesta|alternatives de resposta|opciones de respuesta|opcions de resposta|respuestas? m[uú]ltiples?|respostes? m[uú]ltiples?|elecci[oó]n m[uú]ltiple|elecci[oó] m[uú]ltiple|opci[oó]n m[uú]ltiple|opci[oó] m[uú]ltiple|multirrespuesta|multiresposta|posibles respuestas|possibles respostes|respuestas posibles|respostes possibles/i;
const RE_PREG = '(?:preguntas|preguntes|cuestiones|q[üu]estions)';
const RE_CUENTA = new RegExp(`(${NUM})\\s+(?:${RE_PREG})(?![\\p{L}])`, 'giu');
const RE_NO_ES_TEST = /desarroll(?:ar|o)\s+(?:por\s+escrito|oral|de\s+(?:un|dos|tres|\d)\s+tema|un\s+tema|dos\s+temas|los\s+temas)|desenvolupa(?:r|ment)\s+(?:per\s+escrit|oral|de\s+(?:un|dos|tres|\d)\s+tema|un\s+tema|dos\s+temes|els\s+temes)|preguntas?\s+(?:cortas|breves|abiertas|de\s+desarrollo)|preguntes?\s+(?:curtes|breus|obertes|de\s+desenvolupament)|redact|oralment|oralmente|exposici[oó]|exposar|exponer/i;
const RE_RESUMEN = /(?:dos|dues|tres|cuatro|quatre|2|3|4|varios|diversos|diverses)\s+(?:ejercicios|exercicis|pruebas|proves|partes|parts)\b/i;

/** Cuentas de preguntas de una frase (descarta las de reserva, las de cada supuesto y las referencias «alguna de las 40»). */
function cuentasEn(f) {
  const out = [];
  const g = new RegExp(RE_CUENTA.source, 'giu');
  let m;
  while ((m = g.exec(f.txt))) {
    const n = parseNumero(m[1]);
    if (n == null || n < 5 || n > 400) continue;
    const antes = f.txt.slice(Math.max(0, m.index - 60), m.index);
    const despues = f.txt.slice(m.index + m[0].length, m.index + m[0].length + 40);
    if (/^\s*(?:(?:adicionales|addicionals|m[aá]s|m[eé]s|extra)\s+)?(?:(?:o|y|i)\s+)?de\s+reserva|^\s*(?:adicionales|addicionals|suplementari)/i.test(despues)) continue;
    if (/^\s*(?:cada\s+un[oa]|cadascun[a]?|por\s+(?:cada\s+)?(?:supuesto|caso|parte|bloque)|per\s+(?:cada\s+)?(?:sup[oò]sit|cas|part|bloc))/i.test(despues)) continue;
    if (/(?:desglosad[oa]s?\s+en|desglossat[s]?\s+en|cada\s+(?:supuesto|caso|uno|una|bloque|parte)|cada\s+(?:sup[oò]sit|cas|bloc|part)|alguna(?:s)?\s+de\s+(?:las|les)|qualsevol\s+de\s+les|cualquiera\s+de\s+las|(?:las|les)\s+(?:\S+\s+)?(?:anteriores|primeras|primeres)|m[aá]ximo\s+de|m[aà]xim\s+de|m[ií]nimo\s+de|m[ií]nim\s+de|entre|hasta|fins\s+a|un\s+n[uú]mero\s+(?:m[aá]ximo|m[aà]xim)\s+de|superar\s+(?:el|al\s+menos)?|acertar|encertar|contestar\s+correctamente|respondre\s+correctament)\s*$/i.test(antes)) continue;
    if (/^\s*(?:de\s+)?(?:desarrollo|desenvolupament|cortas|curtes|breves|abiertas|obertes|orals?|orales)/i.test(despues)) continue;
    if (/\bcada\s+(?:uno\s+de\s+los\s+|un\s+dels\s+)?(?:supuestos?|sup[oò]sits?|casos?|cas)\b|desglos/i.test(f.txt.slice(0, m.index))) continue;
    out.push({ n, ini: f.ini + m.index, fin: f.ini + m.index + m[0].length });
  }
  return out;
}
/** Total en otra forma: «El número de preguntas será de 60», «El nombre de preguntes del qüestionari tipus test és de 50». */
const RE_NUMERO_DE = new RegExp(`(?:n[uú]mero|nombre)\\s+(?:total\\s+)?de\\s+${RE_PREG}(?:\\s+(?:del|de la|de este|d['’]aquest|del present)\\s+[\\p{L}\\s-]{0,40}?)?\\s+(?:ser[aá]|ser[aà]|es|és|ascender[aá])\\s+(?:de\\s+)?(${NUM})`, 'iu');

/* ───────────── reserva ───────────── */
const RE_RESERVA = [
  // «más 10 de reserva», «més cinc preguntes de reserva», «+ 5 de reserva»
  new RegExp(`(?:m[aá]s|m[eé]s|\\+|y|i|a\\s+m[eé]s|adem[aá]s)\\s+(?:de\\s+)?(?:otras\\s+|altres\\s+)?(${NUM})\\s+(?:${RE_PREG}\\s+)?(?:(?:adicionales|addicionals|extra|m[aá]s|m[eé]s)\\s+)?(?:(?:o|y|i)\\s+)?de\\s+reserva`, 'iu'),
  // «10 preguntas (adicionales) de reserva», «quatre (4) preguntes addicionals o de reserva»
  new RegExp(`(${NUM})\\s+${RE_PREG}\\s+(?:(?:adicionales|addicionals|m[aá]s|m[eé]s|extra|suplementarias)\\s+)?(?:(?:o|y|i)\\s+)?de\\s+reserva`, 'iu'),
  // «10 preguntas adicionales» cuando la frase habla de sustituir anuladas
  new RegExp(`(${NUM})\\s+${RE_PREG}\\s+(?:adicionales|addicionals)(?=[^.]{0,160}(?:anul|sustitu|substitu|reserva|al\\s+final\\s+del))`, 'iu')
];
const RE_PRIMERAS_RESERVA = new RegExp(`(?:las|les)\\s+(${NUM})\\s+(?:${RE_PREG}\\s+)?primer(?:as|es)\\b[^.;]{0,140}?(?:las|les)\\s+(${NUM})\\s+(?:${RE_PREG}\\s+)?(?:[uú]ltimas|darreres|restantes|restants|siguientes|seg[üu]ents)\\s+(?:${RE_PREG}\\s+)?(?:(?:ser[aáà]n|seran|son)\\s+)?de\\s+reserva`, 'iu');
const RE_DE_LAS_CUALES = new RegExp(`(?:de\\s+las\\s+cuales|de\\s+les\\s+quals|incluidas|incloses|inclosos|incluyendo|incloent-hi|incloent),?\\s+(?:(?:las|les)\\s+)?(${NUM})\\s+(?:${RE_PREG}\\s+)?(?:(?:[uú]ltimas|darreres|restantes|restants)\\s+)?(?:${RE_PREG}\\s+)?(?:(?:ser[aáà]n|seran|son|s[oó]n)\\s+)?de\\s+reserva`, 'iu');
const RE_POR_PARTE = /(?:cada\s+(?:supuesto|caso|parte|bloque|sup[oò]sit|cas|part|bloc)|(?:por|per)\s+(?:supuesto|parte|bloque|sup[oò]sit|part|bloc))\b/i;

function reservaEn(texto, seg, ancla) {
  const zona = texto.slice(seg.ini, seg.fin);
  const cand = [];
  for (const re of RE_RESERVA) {
    const g = new RegExp(re.source, 'giu');
    let m;
    while ((m = g.exec(zona))) {
      const ini = seg.ini + m.index, fin = ini + m[0].length;
      if (RE_POR_PARTE.test(texto.slice(Math.max(seg.ini, ini - 50), ini)) || /^\s*(?:(?:por|per)\s+(?:cada\s+)?(?:supuesto|parte|bloque|sup[oò]sit|part|bloc)|(?:por|per|en)\s+cada\s+(?:caso|cas))\b/i.test(texto.slice(fin, fin + 30))) continue;
      const n = parseNumero(m[1]);
      if (n == null || n < 1 || n > 100) continue;
      cand.push({ n, ini, fin });
    }
  }
  if (!cand.length) return null;
  cand.sort((a, b) => a.ini - b.ini);
  const tras = cand.filter((c) => c.ini >= ancla);
  return tras.length ? tras[0] : cand[cand.length - 1];
}

/* ───────────── opciones ───────────── */
const RE_OPCIONES = [
  new RegExp(`(${NUM})\\s+(?:respuestas|respostes|opciones|opcions|alternativas|alternatives)\\s+(?:alternativas|alternatives|posibles|possibles|de\\s+respuesta|de\\s+resposta)`, 'iu'),
  new RegExp(`(${NUM})\\s+(?:posibles|possibles)\\s+(?:respuestas|respostes|opciones|opcions|alternativas|alternatives)(?![\\p{L}])`, 'iu'),
  new RegExp(`(?:con|amb|de|entre|d['’]entre|de\\s+entre|sobre)\\s+(${NUM})\\s+(?:respuestas|respostes|opciones|opcions|alternativas|alternatives)(?![\\p{L}])`, 'iu'),
  new RegExp(`(?:de\\s+las|de\\s+les)\\s+(${NUM})\\s+(?:alternativas|alternatives|opciones|opcions|respuestas|respostes)(?![\\p{L}])`, 'iu')
];
function opcionesEn(texto, seg, ancla) {
  const zona = texto.slice(seg.ini, seg.fin);
  const cand = [];
  for (const re of RE_OPCIONES) {
    const g = new RegExp(re.source, 'giu');
    let m;
    while ((m = g.exec(zona))) {
      const ini = seg.ini + m.index, fin = ini + m[0].length;
      const antes = texto.slice(Math.max(seg.ini, ini - 30), ini);
      const despues = texto.slice(fin, fin + 30);
      if (/\b(?:o|ó)\s*$/.test(antes) || /^\s*(?:o|ó)\s+\d/.test(despues) || /\d\s+(?:o|ó)\s+$/.test(antes)) continue; // «3 o 4 opciones»
      if (/marcad|marcat|se\s+marquen|si\s+se\s+marcan|m[aá]s\s+de|m[eé]s\s+d/i.test(antes)) continue;               // «si se marcan dos respuestas»
      if (/^\s*(?:de\s+test|de\s+examen|d['’]examen|de\s+q[üu]estionari|de\s+cuestionario|diferents\s+de\s+test)/i.test(despues) || /test|model|versi/i.test(m[0])) continue; // «dues alternatives de test»
      if ((/(?:alternativas|alternatives)$/i.test(m[0]) && /^\s+(?:diferentes|diferents|de\s+test|d['’]examen|de\s+examen)/i.test(despues)) || /sorteo|sorteig|m[ií]nimo?\s+(?:de\s+)?$/i.test(texto.slice(Math.max(seg.ini, ini - 60), ini).replace(/(?:de|entre|amb|con|sobre)\s*$/i, ''))) continue; // versiones del examen
      const n = parseNumero(m[1]);
      if (n == null || n < 2 || n > 6) continue;
      cand.push({ n, ini, fin });
    }
  }
  if (!cand.length) return null;
  cand.sort((a, b) => a.ini - b.ini);
  if (new Set(cand.map((c) => c.n)).size > 1) return { ambiguo: true }; // dice 3 y 4 → no se sabe
  const tras = cand.filter((c) => c.ini >= ancla);
  return tras.length ? tras[0] : cand[cand.length - 1];
}

/* ───────────── duración ───────────── */
const RE_DURACION_CTX = /tiempo|temps|duraci[oó]n?|durada|dispondr|disposar|dispondran|disposaran|disposa\b|dispone|tendr[aá]n?\s+(?:un\s+)?(?:m[aá]ximo|tiempo)|tindr[aà]n?\s+(?:un\s+)?(?:m[aà]xim|temps)|m[aá]xim[oa]?\s+de|m[aà]xim\s+de|durante|durant|plazo|termini|realizar(?:lo|se)?\s+en|realitzar(?:-lo)?\s+en|resolver\s+en|resoldre\s+en|en\s+un\s+(?:tiempo|temps|per[ií]odo|periode)|\ben\s*$|atorgant|otorgando/i;
const RE_DURACION_NO = /antelaci|antes\s+(?:del|de\s+la)|abans|despu[eé]s|despr[eé]s|retras|retard|transcurrid|transcorregud|pasad[oa]s|intervalo|interval|descanso|descans|preparaci|preparar|reflexi|lectura|llegir|leer|exposici|exposar|exponer|dialogar|debat|entrevista|conversaci|curso|curs\b|formaci|cr[eè]dit|horas?\s+lectiv|hores\s+lectiv|reposo|a\s+las\s*$|a\s+les\s*$/i;
const UNIDAD_MIN = '(?:minutos|minuts|min\\b\\.?)';
const UNIDAD_H = '(?:horas|hores|hora|h\\b\\.?)';
const RE_MINUTOS = new RegExp([
  `(${NUM})\\s*${UNIDAD_H}\\s*(?:y|i|,)?\\s*(?:(media|mitja)|(cuarto|quart)|(${NUM})\\s*${UNIDAD_MIN})`,
  `(?:(una)\\s+)?(hora\\s+(?:y|i)\\s+(?:media|mitja))`,
  `(${NUM}|\\d+[.,]\\d+)\\s*${UNIDAD_H}(?![\\p{L}])`,
  `(${NUM})\\s*${UNIDAD_MIN}`,
  `(media\\s+hora|mitja\\s+hora|tres\\s+cuartos\\s+de\\s+hora|tres\\s+quarts\\s+d['’]hora)`
].join('|'), 'giu');

function minutosDeMatch(m) {
  // grupos: 1=h,2=media,3=cuarto,4=min | 5=una,6=hora y media | 7=h sola | 8=min | 9=media hora / tres cuartos
  if (m[1] != null) {
    const h = parseNumero(m[1]); if (h == null) return null;
    if (m[2]) return h * 60 + 30;
    if (m[3]) return h * 60 + 15;
    const mi = parseNumero(m[4]); return mi == null ? null : h * 60 + mi;
  }
  if (m[6] != null) return 90;
  if (m[7] != null) {
    const h = /[.,]/.test(m[7]) ? decimal(m[7]) : parseNumero(m[7]);
    if (h == null || !Number.isFinite(h)) return null;
    const v = h * 60; return Number.isInteger(v) ? v : null;
  }
  if (m[8] != null) return parseNumero(m[8]);
  if (m[9] != null) return sinTildes(m[9]).includes('tres') ? 45 : 30;
  return null;
}
/** Duraciones del tramo: «tiempo máximo de 90 minutos», «una hora y media», «Temps: 60 min», «durada de 50 minuts»… */
function duracionesEn(texto, ini, fin) {
  const cand = [];
  for (const f of frases(texto, ini, fin)) {
    const g = new RegExp(RE_MINUTOS.source, 'giu');
    let m;
    while ((m = g.exec(f.txt))) {
      const v = minutosDeMatch(m);
      if (v == null || v < 10 || v > 360) continue;
      const antes = f.txt.slice(Math.max(0, m.index - 110), m.index);
      const desp = f.txt.slice(m.index + m[0].length, m.index + m[0].length + 60);
      if (!RE_DURACION_CTX.test(antes) && !/^\s*(?:de\s+duraci|de\s+durada|com\s+a\s+m[aà]xim|como\s+m[aá]ximo)/i.test(desp)) continue;
      if (RE_DURACION_NO.test(antes.slice(-60)) || /^\s*(?:para|per\s+a?)\s+(?:la\s+)?(?:preparaci|prepar|reflexi|leer|llegir|exposici|exposar|exponer|el\s+desarrollo\s+(?:oral|del\s+tema)|dialogar)/i.test(desp)) continue;
      if (/^\s*(?:de\s+)?(?:antelaci|antes|abans|descans|descanso|pausa|interval)/i.test(desp)) continue;
      if (/^\s*(?:por|per)\s+(?:cada\s+)?(?:supuesto|caso|sup[oò]sit|cas|tema|pregunta)\b/i.test(desp)) continue;
      const i0 = f.ini + m.index;
      cand.push({ n: v, ini: i0, fin: i0 + m[0].length, frase: f });
    }
  }
  return cand;
}

/* ───────────── penalización ───────────── */
const RE_ERRONEA = /err[oó]ne|err[oò]ni|erron|incorrect|errad[ao]s?|errades|equivocad|fallad|mal\s+contestad|err[oó]neament|err[oò]niament|\berror(?:es|s)?\b|\bfallos?\b|\bno\s+acertad|\bno\s+encertad|desacertad/i;
const RE_VERBO_PEN = /penaliz|penalitz|\brest(?:ar|ará|arán|aran|arà|a|an|en|e)\b|restar[aà]n?|descont|descompt|minor|deduc|detra|valorar[aà]n?\s+negativ|valoren?\s+de\s+manera\s+negativ|puntuar[aà]n?\s+(?:de\s+(?:forma|manera)\s+)?negativ|computar[aà]n?\s+negativ|anular[aà]n?|anul·lar|eliminar[aà]n?|[-−–]\s*\d/i;
const RE_NEGACION_PEN = /\b(?:no|ni|sin|sense)\s+(?:se\s+|es\s+|s['’])?(?:(?:ser[aáà]n?|seran|tendr[aá]n?|tindr[aà]n?|tienen|tenen|t[eé]|tiene|supondr[aá]n?|suposaran|suposen|suponen|comportar[aàá]n?|comporten|habr[aá]|hi\s+haur[aà]|hay|hi\s+ha)\s+(?:objeto\s+de\s+|objecte\s+de\s+)?(?:ninguna\s+|ning[uú]n\s+|cap\s+)?(?:tipo\s+de\s+|tipus\s+de\s+)?)?(?:penaliz|penalitz|restar|resten|resta\b|restan|descont|descompt|minor|puntuar[aàá]n?\s+negativ|computar[aàá]n?\s+negativ|valorar[aàá]n?\s+negativ)/i;
const RE_CERO = /(?:ser[aáà]n?|seran|se\s+valorar[aá]n|es\s+valoraran|valdr[aàá]n?|puntuar[aàá]n?)\s+(?:valoradas?|valorades|puntuadas?|puntuades)?\s*(?:con|amb)\s+(?:0|cero|zero)\s*(?:puntos?|punts?)/i;
const RE_NO_PUNTUA = /\bno\s+(?:se\s+|es\s+)?(?:valorar[aàá]n?|puntuar[aàá]n?|punt[uú]an|puntuen|computar[aàá]n?|tendr[aá]n?\s+(?:ning[uú]n\s+)?valor|tindran\s+(?:cap\s+)?valor)(?![\p{L}\d])/iu;
const FRACCION = [
  [/\b(?:un|1)\s+tercio\b|\b(?:una|la)\s+tercera\s+parte\b|\b(?:un|1)\s+ter[cç](?![\p{L}\d])|\b(?:una|la)\s+tercera\s+part\b|(?<![\d,.])1\s*\/\s*3(?!\d)|⅓|\b33[,.]3+\s*%|\b33\s*%/iu, 3],
  [/\b(?:un|1)\s+cuarto\b|\b(?:una|la)\s+cuarta\s+parte\b|\b(?:un|1)\s+quart\b|\b(?:una|la)\s+quarta\s+part\b|(?<![\d,.])1\s*\/\s*4(?!\d)|¼|\b25\s*%/iu, 4],
  [/\b(?:la|una)\s+mitad\b|\b(?:la|una)\s+meitat\b|(?<![\d,.])1\s*\/\s*2(?!\d)|½|\b50\s*%/iu, 2],
  [/\b(?:un|1)\s+quinto\b|\b(?:una|la)\s+quinta\s+parte\b|\b(?:un|1)\s+cinqu[eè](?![\p{L}\d])|\b(?:una|la)\s+cinquena\s+part\b|(?<![\d,.])1\s*\/\s*5(?!\d)|\b20\s*%/iu, 5]
];
const RE_REF_CORRECTA = /correct|acertad|encertad|bien\s+contestad|ben\s+contestad|del\s+valor|de\s+(?:la|una)\s+(?:puntuaci|contestaci|respuesta|resposta|pregunta)|d['’]una\s+(?:resposta|pregunta)/i;
const RE_CADA_N = new RegExp(`(?:por|per)?\\s*cada\\s+(${NUM})\\s+(?:respuestas|preguntas|respostes|preguntes|contestaciones|contestacions|errores|errors|fallos)?\\s*(?:err[oó]neas|err[oò]nies|incorrectas|incorrectes|errades|fallad[ao]s|equivocad[ao]s|mal\\s+contestad[ao]s|contestad[ao]s\\s+(?:err[oó]neamente|incorrectamente))?[^.;]{0,60}?(?:restar|descontar|descomptar|anular|anul·lar|eliminar|invalidar|penalizar|penalitzar|quitar|llevar|resta|resten|anula|elimina)\\p{L}*\\s+(?:(?:con|amb)\\s+)?(?:el\\s+valor\\s+(?:de|corresponent\\s+a)\\s+)?(?:una|1|un)\\b`, 'iu');
const RE_UNA_POR_CADA_N = new RegExp(`(?:restar|descontar|descomptar|anular|anul·lar|eliminar|penalizar|penalitzar)\\w*\\s+(?:una|1)\\s+(?:respuesta|resposta|pregunta|contestaci[oó]n?)?\\s*(?:correcta|acertada|encertada|bien\\s+contestada|ben\\s+contestada)\\s+(?:por|per)\\s+cada\\s+(${NUM})\\s+(?:respuestas|respostes|preguntas|preguntes|contestaciones|contestacions|errores|errors)`, 'iu');
const RE_FORMULA = /\b[A-Z]\s*[-−–]\s*\(?\s*E\s*\/\s*(\d)\s*\)?|aciertos?\s*[-−–]\s*\(?\s*(?:errores|fallos)\s*\/\s*(\d)|encerts?\s*[-−–]\s*\(?\s*(?:errors|errades)\s*\/\s*(\d)/;
const RE_LEYENDA_E = /\bE\s*[:=]\s*(?:el\s+)?(?:n[uú]mero|nombre|n\.?\s*º|total)?\s*(?:de\s+)?(?:respuestas|respostes|contestaciones|preguntas|preguntes)\s+(?:err[oó]neas|err[oò]nies|incorrectas|incorrectes|errades|fallad|contestad)/i;
const VALOR = '([-−–]?\\s?\\d{1,2}(?:[.,’\']\\d{1,5})?)';
const RE_VALOR_CORRECTA = [
  new RegExp(`(?:respuestas?|respost(?:a|es)|preguntas?|preguntes|contestaci[oó]n(?:es)?|contestacions?)\\s+(?:\\p{L}+\\s+){0,2}?(?:correctas?|correctes?|correcta|acertadas?|encertades?|encertada|bien\\s+contestadas?|ben\\s+contestades?|contestadas?\\s+correctamente|contestades?\\s+correctament)(?:(?:(?!descont|descompt|rest|penali|err|incorrect|negativ)[^.;]){0,60}?(?:valor(?:a|ar[aàá]n?|ada|ades|en)?|puntu\\p{L}*|sum\\p{L}*|val\\b|valdr\\p{L}*|tendr[aá]n?|tindr[aà]n?|otorgar\\p{L}*|atorgar\\p{L}*)\\s*(?:(?!descont|descompt|rest|penali)\\p{L}+\\s+){0,4}?|\\s*[:,]\\s*)\\+?\\s?(\\d{1,2}(?:[.,’']\\d{1,5})?)\\s*(?:puntos?|punts?)`, 'iu'),
  new RegExp(`(?<![\\d.,’'])(\\d{1,2}(?:[.,’']\\d{1,5})?)\\s*(?:puntos?|punts?)\\s+(?:por|per)\\s+(?:cada\\s+)?(?:respuesta|resposta|pregunta|contestaci[oó]n?|soluci[oó]n?)\\s+(?:correcta|acertada|encertada|contestada\\s+correctament?e?|ben\\s+contestada|bien\\s+contestada)`, 'iu'),
  new RegExp(`(?:a\\s+raz[oó]n\\s+de|a\\s+ra[oó]\\s+de|s['’]atorgar[aà]|se\\s+otorgar[aá]|se\\s+asignar[aá]|valor\\s+de|valdr[aà]n?|puntuar[aàá]n?\\s+con)\\s+(\\d{1,2}(?:[.,’']\\d{1,5})?)\\s*(?:puntos?|punts?)\\s+(?:por|per)\\s+(?:cada\\s+)?(?:respuesta|resposta|pregunta|contestaci[oó]n?)\\s+(?:correcta|acertada|encertada|contestada\\s+correctament?e?|ben\\s+contestada|bien\\s+contestada)`, 'iu'),
  new RegExp(`(?:respuestas?|respost(?:a|es)|preguntas?|preguntes)\\s+(?:correctas?|correctes|correcta|acertadas?|encertades?|encertada)\\s+(?:se\\s+|es\\s+)?(?:puntuar\\p{L}*|valorar\\p{L}*|sumar\\p{L}*)\\s+(?:amb|con|en)\\s+\\+?(\\d{1,2}(?:[.,’']\\d{1,5})?)(?![\\d.,’'])`, 'iu'),
  new RegExp(`(?:se|es)\\s+(?:puntuar|valorar)\\p{L}*\\s+(?:cada\\s+|la\\s+|las\\s+|les\\s+)?(?:respuestas?|respost(?:a|es)|preguntas?|preguntes)\\s+(?:correctas?|correctes|correcta|acertadas?|encertades?|encertada)\\s+(?:amb|con|en)\\s+(\\d{1,2}(?:[.,’']\\d{1,5})?)\\s*(?:puntos?|punts?)`, 'iu'),
  new RegExp(`(?:asignar[aá]|otorgar[aá]|atorgar[aà]|computar\\p{L}*|valorar[aá]|sumar[aá])\\s+(un|1|\\d{1,2}(?:[.,’']\\d{1,5})?)\\s+(?:punto|punt)s?\\s+(?:por|per)\\s+(?:cada\\s+)?(?:soluci[oó]n?|respuesta|resposta|pregunta|contestaci[oó]n?)\\s+(?:correcta|acertada|encertada|bien\\s+contestada|ben\\s+contestada)`, 'iu'),
  new RegExp(`(?:todas\\s+las\\s+(?:preguntas|respuestas)(?:\\s+correctas)?|totes\\s+les\\s+(?:preguntes|respostes)(?:\\s+correctes)?|cada\\s+pregunta)\\s+(?:de\\s+(?:esta|aquesta)\\s+(?:primera\\s+|segunda\\s+|segona\\s+)?parte?\\s+)?(?:tendr[aá]n?|tindr[aà]n?|valdr[aà]n?|se\\s+valorar[aá]n?|es\\s+valorar[aà]n?)\\s+(?:el\\s+|un\\s+)?(?:mismo\\s+|mateix\\s+)?(?:valor\\s+)?(?:de\\s+|con\\s+|amb\\s+)?(\\d{1,2}(?:[.,’']\\d{1,5})?)\\s*(?:puntos?|punts?)`, 'iu')
];

function ratioEntero(correcta, error) {
  if (!(correcta > 0) || !(error > 0)) return null;
  const r = correcta / error;
  const n = Math.round(r);
  if (n < 1 || n > 10) return null;
  return Math.abs(r - n) / n <= 0.02 ? n : null;
}

function penalizacionEn(texto, seg) {
  const cand = []; // {valor|error, ini, fin}
  for (const f of frases(texto, seg.ini, seg.fin)) {
    const cls = clausulas(f);
    for (let ic = 0; ic < cls.length; ic++) {
      let c = cls[ic];
      // «las preguntas no acertadas | y las que contengan respuestas múltiples descontarán 0,25»: sujetos coordinados
      if (RE_ERRONEA.test(c.txt) && !RE_VERBO_PEN.test(c.txt) && !/valor|penalizaci|penalitzaci/i.test(c.txt) && cls[ic + 1] && RE_VERBO_PEN.test(cls[ic + 1].txt) && !RE_ERRONEA.test(cls[ic + 1].txt)) {
        c = { ini: c.ini, fin: cls[ic + 1].fin, txt: texto.slice(c.ini, cls[ic + 1].fin) }; ic++;
      }
      if (!RE_ERRONEA.test(c.txt)) continue;
      const lit = { ini: c.ini, fin: c.fin };
      // «no penalizan»: la negación se refiere a las erróneas y en la frase no hay otra regla que reste
      const otraResta = () => FRACCION.some(([re]) => re.test(f.txt)) || RE_CADA_N.test(f.txt) || /\d\s*(?:puntos?|punts?)/i.test(c.txt);
      if (RE_NEGACION_PEN.test(c.txt) && !otraResta()) { cand.push({ valor: 'no', ...lit }); continue; }
      if (RE_NO_PUNTUA.test(c.txt) && !RE_VERBO_PEN.test(f.txt.replace(new RegExp(RE_NO_PUNTUA.source, 'gi'), '')) && !otraResta()) { cand.push({ valor: 'no', ...lit }); continue; }
      if (RE_CERO.test(c.txt) && !RE_VERBO_PEN.test(c.txt) && !FRACCION.some(([re]) => re.test(f.txt))) { cand.push({ valor: 'no', ...lit }); continue; }
      if (!RE_VERBO_PEN.test(c.txt) && !/valor|penalizaci|penalitzaci/i.test(c.txt)) continue;
      // fracción del valor de una correcta: «un tercio del valor de una respuesta correcta», «un quart del valor assignat»,
      // «restaran 0,666 (una tercera part)»; «un tercio de punto» es un VALOR (se compara con lo que vale una correcta)
      let hecho = false;
      for (const [re, n] of FRACCION) {
        const m = re.exec(c.txt);
        if (!m) continue;
        const tras = c.txt.slice(m.index + m[0].length, m.index + m[0].length + 90);
        if (RE_REF_CORRECTA.test(m[0] + tras) || /\d\s*\(\s*$/.test(c.txt.slice(0, m.index))) { cand.push({ valor: { fallos: n, restan: 1 }, ...lit }); hecho = true; break; }
        if (/^\s*de\s+punt[oa]?s?\b/i.test(tras)) { cand.push({ error: 1 / n, ...lit }); hecho = true; break; }
      }
      if (hecho) continue;
      // «cada tres respuestas erróneas restarán una correcta» / «restaran una resposta correcta per cada quatre respostes incorrectes»
      const mc = RE_CADA_N.exec(f.txt) || RE_UNA_POR_CADA_N.exec(f.txt);
      if (mc) { const n = parseNumero(mc[1]); if (n && n >= 2 && n <= 10) { cand.push({ valor: { fallos: n, restan: 1 }, ini: f.ini, fin: f.fin }); continue; } }
      // «0,33 del valor de la respuesta correcta»
      const md = /(\d+[.,’']\d+)\s*(?:puntos?\s+|punts?\s+)?(?:del|de\s+la)\s+(?:valor|puntuaci)/i.exec(c.txt);
      if (md) { const n = ratioEntero(1, decimal(md[1])); if (n) { cand.push({ valor: { fallos: n, restan: 1 }, ...lit }); continue; } }
      // valor numérico de la errónea: «restarán 0,25 puntos», «resposta errònia: - 0,5 punts», «es penalitzarà per cada error un 0,25»
      const mv = new RegExp(`(?:rest|descont|descompt|penaliz|penalitz|minor|deduc|valorar|puntuar|puntuarà|amb|con|:)[^.;\\d]{0,40}?${VALOR}\\s*(?:puntos?|punts?)?`, 'iu').exec(c.txt) ||
                 new RegExp(`${VALOR}\\s*(?:puntos?|punts?)`, 'iu').exec(c.txt);
      if (mv) {
        const v = Math.abs(decimal(mv[1]));
        if (v > 0 && v < 10) cand.push({ error: v, ...lit });
      }
    }
  }
  // fórmula «A − (E/4)» con su leyenda (E = respuestas erróneas)
  const zona = texto.slice(seg.ini, seg.fin);
  const mf = RE_FORMULA.exec(zona);
  if (mf && (RE_LEYENDA_E.test(zona) || !/\bE\b/.test(mf[0]))) {
    const n = Number(mf[1] || mf[2] || mf[3]);
    if (n >= 2 && n <= 10) cand.push({ valor: { fallos: n, restan: 1 }, ini: seg.ini + mf.index, fin: seg.ini + mf.index + mf[0].length });
  }
  // valores sueltos: hace falta el valor de una correcta en el mismo ejercicio para sacar la proporción
  const sueltos = cand.filter((c) => c.error != null);
  if (sueltos.length) {
    let correcta = null;
    for (const re of RE_VALOR_CORRECTA) {
      const m = new RegExp(re.source, 'iu').exec(zona);
      if (m) { const v = /^un$/i.test(m[1]) ? 1 : decimal(m[1]); if (v > 0) { correcta = { v, ini: seg.ini + m.index, fin: seg.ini + m.index + m[0].length }; break; } }
    }
    for (const s of sueltos) {
      const n = correcta ? ratioEntero(correcta.v, s.error) : null;
      if (n) { s.valor = { fallos: n, restan: 1 }; s.correcta = correcta; }
    }
  }
  const validos = cand.filter((c) => c.valor != null);
  if (!validos.length) return null;
  const claves = new Set(validos.map((c) => (c.valor === 'no' ? 'no' : `${c.valor.fallos}:${c.valor.restan}`)));
  if (claves.size > 1) return { ambiguo: true }; // dos reglas distintas en el mismo ejercicio → no se sabe
  return validos[0];
}

/* ───────────── cuadros «Núm. preguntes / reserva / durada / punts» (una fila por plaza) ───────────── */
const COLUMNAS = [
  ['reserva', /reserva/i], ['correcta', /correct|encertad|acertad/i], ['erronea', /err[oò]n|incorrect|errad|fallad/i],
  ['minutos', /durada|duraci|temps|tiempo/i], ['preguntas', /pregunt/i], ['plaza', /denominaci|pla[cç]a|plaza|categor|lloc|puesto|especiali|subgrup|grup/i]
];
function tablaEn(texto, seg) {
  const pars = parrafos(texto.slice(seg.ini, seg.fin)).map((p) => ({ ...p, ini: p.ini + seg.ini, fin: p.fin + seg.ini })).filter((p) => p.txt.trim());
  for (let i = 0; i < pars.length; i++) {
    const cab = [];
    let j = i;
    while (j < pars.length && pars[j].txt.trim().length <= 70) {
      const col = COLUMNAS.find(([, re]) => re.test(pars[j].txt));
      if (!col || /\d/.test(pars[j].txt.replace(/n[uú]m\.?/i, ''))) break;
      cab.push(col[0]); j++;
    }
    if (cab.length < 3 || !cab.includes('preguntas') || new Set(cab).size !== cab.length) continue;
    const k = cab.length, resto = pars.slice(j);
    if (!resto.length || resto.length % k !== 0) return { ambiguo: true }; // filas incompletas: no se puede leer con seguridad
    const filas = [];
    for (let r = 0; r < resto.length; r += k) {
      const fila = {};
      for (let c = 0; c < k; c++) {
        const t = resto[r + c].txt.trim();
        if (cab[c] === 'plaza') { fila.plaza = t; continue; }
        if (cab[c] === 'minutos') { const g = new RegExp(RE_MINUTOS.source, 'giu').exec(t); const v = g ? minutosDeMatch(g) : (/^\d{2,3}$/.test(t) ? Number(t) : null); if (v == null) return { ambiguo: true }; fila.minutos = v; continue; }
        const mnum = /^[-−–]?\s?(\d{1,3}(?:[.,’']\d{1,6})?)\s*(?:puntos?|punts?)?\.?$/i.exec(t);
        if (!mnum) return { ambiguo: true };
        fila[cab[c]] = cab[c] === 'preguntas' || cab[c] === 'reserva' ? Number(mnum[1]) : decimal(mnum[1]);
      }
      filas.push(fila);
    }
    const igual = (campo) => (filas.every((f) => f[campo] != null && f[campo] === filas[0][campo]) ? filas[0][campo] : null);
    const pen = filas.map((f) => ratioEntero(f.correcta, f.erronea));
    return {
      preguntas: igual('preguntas'), reserva: igual('reserva'), minutos: igual('minutos'),
      penalizacion: pen.every((n) => n != null && n === pen[0]) ? { fallos: pen[0], restan: 1 } : null,
      ini: pars[i].ini, fin: resto[resto.length - 1].fin
    };
  }
  return null;
}

/* ───────────── ejercicios ───────────── */
const RE_MIXTO = /supuestos?\s+(?:de\s+car[aá]cter\s+)?(?:te[oó]rico[\s-]*)?pr[aá]ctic|casos?\s+pr[aá]ctic|sup[oò]sits?\s+(?:de\s+car[aà]cter\s+)?(?:te[oò]rico[\s-]*)?pr[aà]ctic|cas(?:os)?\s+pr[aà]ctic|desarrollo\s+(?:por\s+escrito|de\s+(?:un|dos|tres|\d)\s+tema)|desenvolupament\s+(?:per\s+escrit|de\s+(?:un|dos|tres|\d)\s+tema)|desarrollar\s+por\s+escrito|desenvolupar\s+per\s+escrit|preguntas\s+(?:cortas|de\s+desarrollo)|preguntes\s+(?:curtes|de\s+desenvolupament)|redacci[oó]n?\s+de/i;
const RE_NUEVO_ITEM = /^\s*(?:\d+(?:\.\d+)*\.?\s*[a-z]?\)|[a-z]\)|[-–—•])|promoci[oó]n?\s+interna|acceso\s+libre|turno\s+libre|torn\s+lliure|acc[eé]s\s+lliure|especialidad|especialitat/i;

/** Recorre el texto y agrupa las frases «ancla» (las que hablan de un cuestionario tipo test) en ejercicios. */
function ejerciciosDe(texto) {
  const pars = parrafos(texto);
  const cortes = cortesDe(pars);
  const ejercicios = [];
  let actual = null, ultimaAncla = -Infinity;
  for (let ip = 0; ip < pars.length; ip++) {
    const p = pars[ip];
    if (!p.txt.trim()) continue;
    for (const f of frases(texto, p.ini, p.fin)) {
      const esTest = RE_TEST.test(f.txt);
      let prev = null, next = null;
      for (const c of cortes) { if (c.pos <= f.ini) prev = c; else { next = c; break; } }
      // «Grup B · La prova constarà de 90 preguntes…»: sin la palabra «test», pero es otra variante del test que se acaba de describir
      const cuentas = esTest || (prev && prev.tipo === 'variante' && f.ini - ultimaAncla < 4000) ? cuentasEn(f) : [];
      if (!esTest && !(cuentas.length && /const|consist|inclo|inclu|compo|format|formad/i.test(f.txt) && !RE_NO_ES_TEST.test(f.txt))) continue;
      if (/donde\s+dice|debe\s+decir|on\s+diu|ha\s+de\s+dir/i.test(f.txt)) continue; // corrección de errores: no se sabe qué versión vale
      if (esTest) ultimaAncla = f.ini;
      const fin = Math.min(next ? next.pos : texto.length, f.ini + 6000);
      // ¿sigue el mismo ejercicio? (misma zona entre cortes)
      if (actual && f.ini < actual.fin && actual.corte === prev) {
        const nueva = cuentas[0];
        const otroTotal = nueva && actual.cuenta && nueva.n !== actual.cuenta.n && p.ini !== actual.parIni && RE_NUEVO_ITEM.test(p.txt.slice(0, 120));
        if (!otroTotal) {
          if (!actual.cuenta && nueva) { actual.cuenta = nueva; actual.fraseCuenta = f; }
          continue;
        }
        actual.fin = p.ini; // otra vía de acceso/especialidad con otro cuestionario en la misma zona
      }
      if (prev && prev.excluido && f.ini - prev.pos < 5000) continue;
      if (/psicot[eèé]cnic|personalidad|personalitat|aptitud(?:es)?\s+intel/i.test(f.txt)) continue;
      if (!cuentas.length) {
        if (RE_EXCLUIDA.test(f.txt) || RE_RESUMEN.test(f.txt)) continue;                         // resumen «consta de dos pruebas: un test y…»
        if (RE_NO_ES_TEST.test(f.txt) && !/tipo\s+test|tipus\s+test|alternativ/i.test(f.txt)) continue;
        const fuerte = /alternativ|opcion|opcions|m[uú]ltiple|posibles\s+respuestas|possibles\s+respostes|respostes\s+possibles|respuestas\s+posibles/i.test(f.txt);
        // «La primera part del qüestionari … es puntuarà de 0 a 6 punts»: calificación de un cuestionario ya descrito, no otro ejercicio
        if (!fuerte && /(?:es|se)\s+(?:puntuar|valorar|qualificar|calificar)\p{L}*|puntuaci[oó]|qualificaci[oó]|calificaci[oó]/iu.test(f.txt)) continue;
        // «Es realitzarà en un dia diferent a l'exercici tipus test»: mención de otro ejercicio, no su descripción
        if (!fuerte && /(?:\ba|\bal|\bdel|\bde|\ben|\bque)\s+(?:l['’]|el\s+|la\s+)?(?:exercici|ejercicio|prova|prueba|examen)\s+(?:de\s+)?tip(?:o|us)[\s-]test|(?:del|de\s+la|de\s+l['’])\s+tip(?:o|us)[\s-]test/i.test(f.txt) && !/consist|const|compost|compuest/i.test(f.txt)) continue;
      }
      const inicio = prev && prev.tipo !== 'frontera' && f.ini - prev.pos < 4000 ? prev.pos : p.ini;
      const ini2 = pars[Math.max(0, ip - 2)].ini; // para buscar «antes» del ancla solo cerca de ella
      actual = { inicio, ancla: f.ini, antesDesde: Math.max(inicio, inicio === prev?.pos ? inicio : ini2), fin, parIni: p.ini, corte: prev, cuenta: cuentas[0] || null, fraseCuenta: cuentas[0] ? f : null, frase: f };
      ejercicios.push(actual);
    }
  }
  return { cortes, ejercicios };
}

function camposDe(texto, ej, padre) {
  const seg = { ini: ej.inicio, fin: ej.fin };
  const zona = texto.slice(seg.ini, seg.fin);
  const literal = {};
  const out = { preguntas: null, reserva: null, opciones: null, minutos: null, penalizacion: null, literal };
  // preguntas (y reserva cuando el total incluye las de reserva: «les 40 primeres … les 10 darreres de reserva»)
  const esp = new RegExp(RE_PRIMERAS_RESERVA.source, 'iu').exec(zona);
  if (esp) {
    const a = parseNumero(esp[1]), b = parseNumero(esp[2]);
    if (a && b) { out.preguntas = a; out.reserva = b; literal.preguntas = literal.reserva = literalDe(texto, seg.ini + esp.index, seg.ini + esp.index + esp[0].length); }
  }
  if (out.preguntas == null) {
    // «Qüestionari … de 30 preguntes. · 25 preguntes ordinàries i 5 de reserva»: el número de evaluables explícito manda
    const mo = new RegExp(`(${NUM})\\s+(?:${RE_PREG}\\s+)?(?:ordinarias|ordin[aà]ries|evaluables|avaluables|puntuables)(?:\\s*(?:,|y|i|m[aá]s|m[eé]s|\\+)\\s*(${NUM})\\s+(?:${RE_PREG}\\s+)?de\\s+reserva)?`, 'iu').exec(zona);
    const n = mo ? parseNumero(mo[1]) : null;
    if (n && n >= 5 && n <= 400) {
      out.preguntas = n; literal.preguntas = literalDe(texto, seg.ini + mo.index, seg.ini + mo.index + mo[0].length);
      const r = mo[2] ? parseNumero(mo[2]) : null;
      if (r) { out.reserva = r; literal.reserva = literal.preguntas; }
    }
  }
  let cuenta = ej.cuenta, fraseCuenta = ej.fraseCuenta;
  if (out.preguntas == null && !cuenta) {
    // «El número de preguntas será de 60», «El nombre de preguntes … és de 50»
    const m = new RegExp(RE_NUMERO_DE.source, 'iu').exec(zona);
    if (m) { const n = parseNumero(m[1]); if (n && n >= 5 && n <= 400) { out.preguntas = n; literal.preguntas = literalDe(texto, seg.ini + m.index, seg.ini + m.index + m[0].length); } }
  }
  if (out.preguntas == null && !cuenta) {
    // la cifra no está en la frase ancla: «compost per: · 50 preguntes ordinàries.»
    for (const f of frases(texto, ej.ancla, seg.fin)) {
      if (RE_NO_ES_TEST.test(f.txt) && !/tipo\s+test|tipus\s+test|alternativ|ordin[aà]ri|evaluabl|avaluabl/i.test(f.txt)) continue;
      const c = cuentasEn(f)[0];
      if (c) { cuenta = c; fraseCuenta = f; break; }
    }
  }
  if (out.preguntas == null && cuenta) {
    let n = cuenta.n, finLit = cuenta.fin;
    const dlc = new RegExp(RE_DE_LAS_CUALES.source, 'iu').exec(fraseCuenta.txt);
    if (dlc && fraseCuenta.ini + dlc.index >= cuenta.fin) {
      // «90 preguntes (de les quals, les deu darreres són de reserva)» → 80 + 10
      const r = parseNumero(dlc[1]);
      if (r && r < n) { out.reserva = r; finLit = fraseCuenta.ini + dlc.index + dlc[0].length; literal.reserva = literalDe(texto, fraseCuenta.ini + dlc.index, finLit); n -= r; }
    }
    out.preguntas = n;
    literal.preguntas = literalDe(texto, Math.max(fraseCuenta.ini, cuenta.ini - 160), finLit, 400);
  }
  if (out.reserva == null) {
    const r = reservaEn(texto, seg, ej.ancla);
    if (r) { out.reserva = r.n; literal.reserva = literalDe(texto, Math.max(seg.ini, r.ini - 40), r.fin); }
  }
  // Una «parte» de un ejercicio hereda del ejercicio (texto entre su rótulo y la primera parte) lo que ella no diga.
  const zonas = padre ? [seg, padre] : [seg];
  for (const z of zonas) {
    if (out.opciones == null) {
      const op = opcionesEn(texto, z, z === seg ? ej.ancla : z.ini);
      if (op && op.ambiguo) break;
      if (op) { out.opciones = op.n; literal.opciones = literalDe(texto, op.ini, op.fin); }
    }
  }
  for (const z of zonas) {
    if (out.minutos != null) break;
    const durs = duracionesEn(texto, z.ini, z.fin);
    const dur = z === seg ? durs.find((c) => c.ini >= ej.ancla) || durs.filter((c) => c.ini >= ej.antesDesde).pop() : durs[0];
    if (dur) { out.minutos = dur.n; literal.minutos = literalDe(texto, dur.frase.ini, dur.frase.fin, 260); if (z === padre) out.mixto = true; }
  }
  for (const z of zonas) {
    if (out.penalizacion != null) break;
    const pe = penalizacionEn(texto, z);
    if (pe && pe.ambiguo) break;
    if (pe) {
      out.penalizacion = pe.valor;
      literal.penalizacion = literalDe(texto, pe.ini, pe.fin, 360);
      if (pe.correcta) literal.valorCorrecta = literalDe(texto, pe.correcta.ini, pe.correcta.fin);
    }
  }
  // «P = A – [E/(n-1)] … «n» es el número de opciones»: con las opciones del mismo ejercicio, n − 1 erróneas restan una
  if (out.penalizacion == null && out.opciones != null) {
    const mf = /\bE\s*\/\s*\(\s*n\s*[-−–]\s*1\s*\)/.exec(zona);
    const ml = mf && /[«"]?n[»"]?\s*(?:es|:|=)?\s*(?:el\s+)?n[uú]mero\s+(?:de|d['’])\s*(?:alternativas|alternatives|opciones|opcions|respuestas\s+posibles|respostes\s+possibles|opciones\s+presentadas)/i.exec(zona.slice(mf.index, mf.index + 400));
    if (ml) {
      out.penalizacion = { fallos: out.opciones - 1, restan: 1 };
      literal.penalizacion = literalDe(texto, seg.ini + mf.index, seg.ini + mf.index + ml.index + ml[0].length, 400);
    }
  }
  // cuadro con una fila por plaza (Calvià): solo rellena lo que falta y solo si todas las filas coinciden
  const tb = tablaEn(texto, seg);
  if (tb && !tb.ambiguo) {
    const lit = literalDe(texto, tb.ini, tb.fin, 400);
    for (const k of ['preguntas', 'reserva', 'minutos', 'penalizacion']) if (out[k] == null && tb[k] != null) { out[k] = tb[k]; literal[k] = lit; }
  }
  if (out.mixto) literal.mixto = literalDe(texto, padre.ini, Math.min(padre.fin, padre.ini + 200));
  else {
    const fm = fraseCuenta || ej.frase;
    const mm = RE_MIXTO.exec(fm.txt);
    if (mm && out.minutos != null) { out.mixto = true; literal.mixto = literalDe(texto, fm.ini + mm.index, fm.ini + mm.index + mm[0].length); }
  }
  if (ej.corte && ej.inicio === ej.corte.pos && ej.corte.nombre && ej.corte.tipo !== 'frontera') out.nombre = ej.corte.nombre.replace(/[\u200b-\u200d\ufeff]/g, '').replace(/[\s:.\-–—(]+$/, '').trim();
  // Prueba de idioma extranjero (inglés…): es un test, pero no del temario
  const cabecera = texto.slice(ej.inicio, Math.min(ej.fin, ej.inicio + 400)) + ' ' + ej.frase.txt;
  if (RE_IDIOMA.test(cabecera)) out.idioma = true;
  // Sin preguntas, minutos ni penalización no hay formato que usar (solo «4 opciones» o «5 de reserva» no basta).
  // Hace falta algo propio de un test: el número de preguntas o la penalización; o el tiempo junto con las opciones o con una
  // descripción inequívoca de test («preguntes de tipus test … respostes alternatives»). Solo «60 minutos» de un «cuestionario»
  // (que puede ser de respuestas cortas) o solo «cuatro opciones» no bastan.
  const testClaro = /tipo[\s-]test|tipus[\s-]test|alternativ|m[uú]ltiple/i.test(ej.frase.txt + ' ' + (fraseCuenta ? fraseCuenta.txt : ''));
  return out.preguntas != null || out.penalizacion != null || (out.minutos != null && (out.opciones != null || testClaro)) ? out : null;
}

/** Ejercicio «padre» de una parte: [rótulo del ejercicio, primera parte) si entre medias solo hay partes. */
function padreDe(cortes, ej) {
  if (!ej.corte || !['parte', 'variante'].includes(ej.corte.tipo) || ej.inicio !== ej.corte.pos) return null;
  const i = cortes.indexOf(ej.corte);
  let k = i - 1;
  while (k >= 0 && (cortes[k].tipo === 'parte' || cortes[k].tipo === 'variante')) k--;
  if (k < 0 || !['ejercicio', 'prueba'].includes(cortes[k].tipo) || cortes[k].excluido || ej.corte.pos - cortes[k].pos > 8000) return null;
  return { ini: cortes[k].pos, fin: cortes[k + 1].pos, corte: cortes[k] };
}

const CAMPOS = ['preguntas', 'reserva', 'opciones', 'minutos', 'penalizacion'];
/** Rellena en `a` lo que falta con lo de `b` (mismo ejercicio descrito en dos sitios de las bases). */
function completar(a, b) {
  for (const k of CAMPOS) {
    if (a[k] == null && b[k] != null) {
      a[k] = b[k]; a.literal[k] = b.literal[k];
      if (k === 'penalizacion' && b.literal.valorCorrecta) a.literal.valorCorrecta = b.literal.valorCorrecta;
      if (k === 'minutos' && b.mixto) { a.mixto = true; a.literal.mixto = b.literal.mixto; }
    }
  }
}

export function extraerFormatoExamen(texto) {
  if (!texto || typeof texto !== 'string') return null;
  const { cortes, ejercicios } = ejerciciosDe(texto);
  // Padre de una parte/variante: el rótulo del ejercicio o, si no lo hay, el ejercicio sin cifra que acaba justo donde empiezan
  // las variantes («…prova tipus test, amb 4 respostes alternatives… · Grup B: 90 preguntes… · Grup C: 60 preguntes…»).
  const padres = ejercicios.map((ej) => {
    const p = padreDe(cortes, ej);
    if (p || !ej.corte || !['parte', 'variante'].includes(ej.corte.tipo) || ej.inicio !== ej.corte.pos) return p;
    let k = cortes.indexOf(ej.corte);
    while (k > 0 && ['parte', 'variante'].includes(cortes[k - 1].tipo)) k--;
    const cab = ejercicios.find((o) => o !== ej && !o.cuenta && o.fin === cortes[k].pos && ej.inicio - o.fin < 8000);
    return cab ? { ini: cab.inicio, fin: cab.fin, corte: cab.corte, cabecera: cab } : null;
  });
  // El trozo de cabecera de un ejercicio con partes (rótulo → primera parte) no es otro ejercicio: sus datos los heredan las partes.
  // Solo si de verdad introduce VARIAS partes/variantes tipo test; con una sola, la «cabecera» es un ejercicio por sí mismo.
  const hijos = new Map();
  padres.forEach((p) => { if (p) { const k = p.cabecera || p.corte; hijos.set(k, (hijos.get(k) || 0) + 1); } });
  padres.forEach((p, i) => { if (p && hijos.get(p.cabecera || p.corte) < 2) padres[i] = null; });
  const cabeceras = new Set(padres.filter((p) => p && p.corte).map((p) => p.corte));
  const cabecerasEj = new Set(padres.filter((p) => p && p.cabecera).map((p) => p.cabecera));
  // Clave de un rótulo: «1» (primer ejercicio) o «1.2» (segunda parte del primer ejercicio).
  const claveDe = (c) => {
    if (!c || c.ord == null) return null;
    if (c.tipo === 'ejercicio') return String(c.ord);
    if (c.tipo !== 'parte') return null;
    let k = cortes.indexOf(c) - 1;
    while (k >= 0 && cortes[k].tipo === 'parte') k--;
    return k >= 0 && cortes[k].tipo === 'ejercicio' && cortes[k].ord != null ? `${cortes[k].ord}.${c.ord}` : null;
  };
  // Un ejercicio cuyas partes no son ejercicios tipo test por sí mismas («1. Primera parte: incluirá 50 preguntas…») sigue hasta el final de sus partes.
  for (const ej of ejercicios) {
    const i = cortes.findIndex((c) => c.pos >= ej.fin);
    if (i < 0 || cortes[i].tipo !== 'parte' || cortes[i].pos !== ej.fin) continue;
    let k = i;
    while (k < cortes.length && cortes[k].tipo === 'parte') k++;
    const fin = Math.min(k < cortes.length ? cortes[k].pos : texto.length, ej.ancla + 8000);
    if (!ejercicios.some((o) => o !== ej && o.ancla >= ej.fin && o.ancla < fin)) ej.fin = fin;
  }
  const items = ejercicios.map((ej, i) => {
    if ((ej.corte && cabeceras.has(ej.corte) && ej.inicio === ej.corte.pos && !ej.cuenta) || cabecerasEj.has(ej)) return null;
    const res = camposDe(texto, ej, padres[i]);
    const propio = ej.corte && ej.inicio === ej.corte.pos && (ej.corte.tipo === 'ejercicio' || ej.corte.tipo === 'parte') ? ej.corte : null;
    return res ? { ej, res, clave: claveDe(propio), corte: propio } : null;
  }).filter(Boolean);
  // ¿Hay entre dos posiciones un rótulo de otra vía de acceso, especialidad o plaza? (entonces son ejercicios distintos)
  // (solo cuenta si lo dice el rótulo: «La fase de oposición del sistema de promoción interna…», no «…por el turno libre…» en mitad de una norma)
  const separados = (a, b) => cortes.some((c) => c.pos > a && c.pos < b && (c.tipo === 'variante' || c.tipo !== 'ejercicio' && c.tipo !== 'parte' &&
    /promoci[oó]n?\s+interna|acceso\s+libre|acc[eé]s\s+lliure|turno|torn\b|especialidad|especialitat|categor[ií]a|pla[cç]a\s+de|plaza\s+de|subgrup|subgrupo/i.test(texto.slice(c.pos, c.pos + 70).split('\n')[0])));
  // ¿Está el rótulo en una base/apartado de calificación o desarrollo de los ejercicios?
  const enCalificacion = (c) => {
    const pc = [...cortes].reverse().find((x) => x.pos < c.pos && x.tipo !== 'ejercicio' && x.tipo !== 'parte');
    const lineaAnterior = texto.slice(Math.max(0, texto.lastIndexOf('\n', c.pos - 2) + 1), c.pos);
    return (pc && /qualificaci|calificaci|puntuaci|valoraci|correcci|desenvolupament|desarrollo/i.test(texto.slice(pc.pos, pc.pos + 120))) ||
      /^\s*(?:calificaci[oó]n|qualificaci[oó]|puntuaci[oó]n?|valoraci[oó]n?)\b/i.test(lineaAnterior) ||
      /se\s+calificar|es\s+qualificar|se\s+puntuar|es\s+puntuar|se\s+valorar|es\s+valorar|ser[aà]\s+qualificat|ser[aá]\s+calificad/i.test(texto.slice(c.pos, c.pos + 300));
  };
  // Mismo ejercicio descrito en otra base («VUITENA. Qualificació dels exercicis · Segon exercici. Qüestionari tipus test»): se une al anterior con el mismo rótulo.
  const vivos = [];
  for (const it of items) {
    const previo = it.clave != null && it.res.preguntas == null ? [...vivos].reverse().find((v) => v.clave === it.clave) : null;
    if (previo && !separados(previo.corte.pos, it.corte.pos) && enCalificacion(it.corte)) { completar(previo.res, it.res); continue; }
    vivos.push(it);
  }
  // Lo que falte puede estar en un párrafo de calificación que empieza por el mismo rótulo, antes del siguiente ejercicio con ese rótulo
  // («Calificación: 1. Primer ejercicio: 1.1 Primera parte: … Las respuestas erróneas tendrán una penalización de ¼ …»).
  for (const it of vivos) {
    if (it.clave == null || (it.res.penalizacion != null && it.res.minutos != null && it.res.opciones != null)) continue;
    const siguiente = vivos.find((v) => v !== it && v.clave === it.clave && v.corte.pos > it.corte.pos);
    const hasta = siguiente ? siguiente.corte.pos : texto.length;
    const otros = cortes.filter((c) => c.pos > it.corte.pos && c.pos < hasta && claveDe(c) === it.clave && !c.excluido &&
      !vivos.some((v) => v.corte === c) && enCalificacion(c) && !separados(it.corte.pos, c.pos));
    const extra = { preguntas: null, reserva: null, opciones: null, minutos: null, penalizacion: null, literal: {} };
    let conflicto = false;
    for (const c of otros) {
      const sig = cortes.find((x) => x.pos > c.pos);
      const z = { ini: c.pos, fin: Math.min(sig ? sig.pos : texto.length, c.pos + 3000) };
      const pe = penalizacionEn(texto, z);
      if (pe && !pe.ambiguo) {
        const v = pe.valor === 'no' ? 'no' : `${pe.valor.fallos}:${pe.valor.restan}`;
        const ya = extra.penalizacion == null ? null : extra.penalizacion === 'no' ? 'no' : `${extra.penalizacion.fallos}:${extra.penalizacion.restan}`;
        if (ya && ya !== v) conflicto = true;
        else { extra.penalizacion = pe.valor; extra.literal.penalizacion = literalDe(texto, pe.ini, pe.fin, 360); if (pe.correcta) extra.literal.valorCorrecta = literalDe(texto, pe.correcta.ini, pe.correcta.fin); }
      }
      if (extra.minutos == null) { const d = duracionesEn(texto, z.ini, z.fin)[0]; if (d) { extra.minutos = d.n; extra.literal.minutos = literalDe(texto, d.frase.ini, d.frase.fin, 260); } }
      if (extra.opciones == null) { const op = opcionesEn(texto, z, z.ini); if (op && !op.ambiguo) { extra.opciones = op.n; extra.literal.opciones = literalDe(texto, op.ini, op.fin); } }
    }
    if (conflicto) extra.penalizacion = null;
    completar(it.res, extra);
  }
  // Un único ejercicio tipo test en todo el texto y la penalización está en la base de calificación sin repetir el rótulo
  // («VUITENA. QUALIFICACIÓ DE L'EXERCICI … Cada resposta incorrecta comportarà una penalització … una quarta part»).
  if (vivos.length === 1 && vivos[0].res.penalizacion == null) {
    const valores = [];
    cortes.forEach((c, i) => {
      if (c.tipo === 'ejercicio' || c.tipo === 'parte' || c.excluido || !/qualificaci|calificaci|correcci|puntuaci/i.test(texto.slice(c.pos, c.pos + 120))) return;
      const pe = penalizacionEn(texto, { ini: c.pos, fin: Math.min(cortes[i + 1] ? cortes[i + 1].pos : texto.length, c.pos + 4000) });
      if (pe) valores.push(pe);
    });
    const claves = new Set(valores.map((pe) => (pe.ambiguo ? 'x' : pe.valor === 'no' ? 'no' : `${pe.valor.fallos}:${pe.valor.restan}`)));
    if (valores.length && claves.size === 1 && !claves.has('x')) {
      const pe = valores[0], r = vivos[0].res;
      r.penalizacion = pe.valor; r.literal.penalizacion = literalDe(texto, pe.ini, pe.fin, 360);
      if (pe.correcta) r.literal.valorCorrecta = literalDe(texto, pe.correcta.ini, pe.correcta.fin);
    }
  }
  // «Temps: 90 minuts per exercici» / «atorgant 90 minuts per exercici»: vale para cada ejercicio que no diga otra cosa
  const porEjercicio = duracionesEn(texto, 0, texto.length).filter((d) => /^\s*(?:\.\s*)?(?:per|por|para|per\s+a)\s+(?:cada\s+)?(?:exercici|ejercicio|prova|prueba)\b/i.test(texto.slice(d.fin, d.fin + 30)));
  if (porEjercicio.length && new Set(porEjercicio.map((d) => d.n)).size === 1) {
    const d = porEjercicio[0];
    for (const v of vivos) if (v.res.minutos == null && !v.res.idioma) { v.res.minutos = d.n; v.res.literal.minutos = literalDe(texto, d.frase.ini, d.frase.fin, 260); }
  }
  const salida = vivos.map((v) => v.res);
  if (!salida.length) return null;
  // El principal es el PRIMER ejercicio tipo test del temario; una prueba de idioma solo lo es si no hay otro.
  const principal = { ...(salida.find((e) => !e.idioma) || salida[0]) };
  if (salida.length > 1) principal.ejercicios = salida;
  return principal;
}
