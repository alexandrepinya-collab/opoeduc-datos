// Filtrado y clasificación de convocatorias + extracción de campos LITERALES (plazas, grupo, plazo).
// Regla de veracidad: si un dato no aparece de forma inequívoca en el texto de la fuente → null (nunca un valor plausible).
import { norm, addDays, isoDate, parseISODate } from './util.mjs';
import { CCAA, provinciaDelTitulo, esMunicipioBalear, ccaaDeUniversidad, UNIVERSIDAD_ESTATAL } from './ccaa.mjs';

export const AREAS = [
  { id: 'estado', nombre: 'Administración General', ilustracion: 'ill-estado' },
  { id: 'justicia', nombre: 'Justicia', ilustracion: 'ill-justicia' },
  { id: 'sanidad', nombre: 'Sanidad', ilustracion: 'ill-sanidad' },
  { id: 'educacion', nombre: 'Educación', ilustracion: 'ill-educacion' },
  { id: 'seguridad', nombre: 'Seguridad y Defensa', ilustracion: 'ill-seguridad' },
  { id: 'hacienda', nombre: 'Hacienda', ilustracion: 'ill-hacienda' },
  { id: 'correos', nombre: 'Correos', ilustracion: 'ill-correos' },
  { id: 'local', nombre: 'Administración Local', ilustracion: 'ill-local' }
];
export const AREA_IDS = AREAS.map((a) => a.id);

/* ───────────── 1. ¿Es una convocatoria de ACCESO (oposición/concurso-oposición/concurso de acceso)? ───────────── */
const RE_EXCLUIR = /libre designaci|provisi[oó]n de (?:puesto|puestos|cargos|notar[ií]as|vacante)|concurso (?:espec[ií]fico|general|de m[eé]ritos|de traslados|de traslado|ordinario)|concursos de traslados?|puesto(?:s)? de trabajo por el sistema de concurso|corrig|rectific|modifica|composici[oó]n del (?:tribunal|[oó]rgano)|designa|nombra|relaci[oó]n (?:provisional|definitiva|de (?:aspirantes|personas|plazas|admitidos)|complementaria)|\blistas?\s+(?:provisional|definitiv|de)|determina el plazo|acumulan|declara(?:n)? (?:desiert|concluso)|desiste|desistimiento|anula|deja sin efecto|resuelve|adjudica|aprobad[oa]s|convoca(?:n)? vacante en los [oó]rganos judiciales|convoca concurso para la provisi[oó]n de cargos|admitid[oa]s y excluid[oa]s|calendario|fecha, hora y lugar|se publica (?:el )?acuerdo|prueba(?:s)? de aptitud|colegiaci[oó]n|incorpora|toma de posesi[oó]n|cese/i;
const RE_ACCESO = /convoca(?:n)?\b.*\b(?:proceso(?:s)? selectivo(?:s)?|procedimientos? selectivos?|pruebas? selectivas?|oposici[oó]n|concurso.oposici[oó]n|plazas?|ingreso|acceso)|publica la convocatoria d(?:el|e los|e las|e)\s+(?:proces|procedimient|prueba)|referente a la convocatoria para proveer (?:una|varias|\d+) plazas?\b|concurso de acceso a plazas? (?:vinculadas? )?de cuerpos? docentes? universitari/i;
/** → 'acceso' | 'provision' | 'otro'. Solo 'acceso' entra en `oposiciones`. */
export function tipoConvocatoria(item) {
  const t = String(item.titulo || '');
  if (/elecciones parciales|magistrad[oa]s?\b|acad[eé]mic[oa]|propietarios de los bienes|becas|ayudas|cursos tutorizados|auxiliares de conversaci[oó]n|programa de (?:turismo|termalismo)|certificado de aptitud|entidad colaboradora/i.test(t)) return 'otro';
  if (/libre designaci|provisi[oó]n de puestos?|puestos? de trabajo por el sistema de concurso|concurso (?:espec[ií]fico|general|de traslados)|concursos de traslados/i.test(t)) return 'provision';
  // Los verbos de trámite («se aprueba la relación…», «se corrigen errores…») están al principio de la cláusula; mirar solo ahí evita falsos descartes por
  // palabras del final de títulos largos («…la constitución de las listas de aspirantes…»).
  if (RE_EXCLUIR.test(t.replace(/^.*?(?=por la que|por el que|referente)/i, '').slice(0, 130))) return 'otro';
  return RE_ACCESO.test(t) ? 'acceso' : 'otro';
}

/* ───────────── 2. Ámbito y comunidad ───────────── */
const DEP_CCAA = [
  [/comunidad aut[oó]noma de andaluc/, 'andalucia'], [/comunidad aut[oó]noma de arag/, 'aragon'], [/principado de asturias/, 'asturias'],
  [/comunidad aut[oó]noma de las? (?:illes|islas) (?:balears|baleares)|illes balears/, 'illes-balears'], [/comunidad aut[oó]noma de canarias/, 'canarias'],
  [/comunidad aut[oó]noma de cantabria/, 'cantabria'], [/castilla.la mancha/, 'castilla-la-mancha'], [/castilla y le[oó]n/, 'castilla-y-leon'],
  [/comunidad aut[oó]noma de catalu|generalitat de catalunya/, 'cataluna'], [/comunitat valenciana|comunidad valenciana/, 'comunitat-valenciana'],
  [/comunidad aut[oó]noma de extremadura/, 'extremadura'], [/comunidad aut[oó]noma de galicia/, 'galicia'], [/comunidad de madrid/, 'madrid'],
  [/regi[oó]n de murcia/, 'murcia'], [/comunidad foral de navarra/, 'navarra'], [/pa[ií]s vasco/, 'pais-vasco'], [/comunidad aut[oó]noma de la rioja/, 'la-rioja'],
  [/ciudad (?:aut[oó]noma )?de ceuta/, 'ceuta'], [/ciudad (?:aut[oó]noma )?de melilla/, 'melilla']
];
/**
 * → { ambito: 'estado'|'ccaa'|'local'|'otro', ccaa: id|null, provincia: string|null, motivo }
 * `ccaa` solo se rellena cuando la fuente lo permite sin adivinar; si no, null (y la convocatoria no entra en packs autonómicos).
 */
export function clasificarAmbito(item) {
  const dep = norm(item.departamento || '');
  const titulo = item.titulo || '';
  if (dep === 'administracion local' || /^(?:ayuntamiento|ajuntament|consejo insular|consell insular|diputaci|mancomunidad|mancomunitat|cabildo|consorcio)/i.test(item.organismoBoib || '')) {
    const p = provinciaDelTitulo(titulo);
    if (p) return { ambito: 'local', ccaa: p.ccaa, provincia: p.provincia === 'Balears, Illes' ? 'Illes Balears' : p.provincia, motivo: 'provincia entre paréntesis' };
    if (esMunicipioBalear(titulo)) return { ambito: 'local', ccaa: 'illes-balears', provincia: 'Illes Balears', motivo: 'municipio balear conocido' };
    return { ambito: 'local', ccaa: null, provincia: null, motivo: 'sin provincia en el título' };
  }
  if (dep === 'universidades') {
    if (UNIVERSIDAD_ESTATAL.test(titulo)) return { ambito: 'estado', ccaa: null, provincia: null, motivo: 'universidad estatal' };
    const c = ccaaDeUniversidad(titulo);
    return { ambito: 'ccaa', ccaa: c, provincia: null, motivo: c ? 'universidad conocida' : 'universidad no reconocida' };
  }
  for (const [re, id] of DEP_CCAA) if (re.test(dep)) {
    const p = id === 'illes-balears' ? 'Illes Balears' : null;
    return { ambito: 'ccaa', ccaa: id, provincia: p, motivo: 'departamento autonómico' };
  }
  // Ministerios, órganos constitucionales, organismos estatales, etc.
  return { ambito: 'estado', ccaa: null, provincia: null, motivo: 'organismo estatal' };
}

/* ───────────── 3. Área ───────────── */
const REGLAS_AREA = [
  ['seguridad', /polic[ií]a|guardia civil|bomber|protecci[oó]n civil|fuerzas armadas|militar|marinería|ej[eé]rcito|armada|instituciones penitenciarias|seguridad ciudadana|agente(?:s)? (?:de movilidad|forestal)|vigilancia aduanera|salvamento|guardia urbana|guardas? (?:rural|forestal)/],
  ['justicia', /administraci[oó]n de justicia|carrera (?:judicial|fiscal)|letrados? de la administraci[oó]n de justicia|auxilio judicial|tramitaci[oó]n procesal|gesti[oó]n procesal|m[eé]dicos? forenses?|poder judicial|jurisdicci[oó]n militar|secretar[ií]os? judicial|notar[ií]a|registr(?:o|adores)|fiscal[ií]a|jueces?/],
  ['sanidad', /sanit|salud|enfermer|m[eé]dic|farmac|fisioterap|ib.salut|hospital|estatutario|psic[oó]log[oa] cl[ií]nic|f[ií]sic[oa] m[eé]dic|veterinari|odont|matron|celador|t[eé]cnic[oa] en cuidados/],
  ['educacion', /docente|profesor|catedr[aá]tic|maestr|educaci[oó]n infantil|escuela infantil|escoleta|escuela de m[uú]sica|conservatorio|ense[nñ]anzas|cuerpos? docentes? universitari|titular de universidad|ayudante doctor|contratad[oa] doctor|orientador/],
  ['hacienda', /hacienda|tributari|catastr|aduan|inspecci[oó]n de (?:los tributos|hacienda)|intervenci[oó]n|interventor|auditor|tesorer|recaudaci[oó]n|agencia estatal de administraci[oó]n tributaria|gestor(?:a)? tributari/],
  ['correos', /correos|tel[eé]grafos/]
];
const DEP_AREA = [
  [/defensa|interior/, 'seguridad'], [/sanidad/, 'sanidad'], [/educaci[oó]n, formaci[oó]n profesional/, 'educacion'], [/hacienda/, 'hacienda'],
  [/consejo general del poder judicial/, 'justicia'] // OJO: «Presidencia, Justicia y Relaciones con las Cortes» es un ministerio mixto: no basta el departamento
];
/** Área por reglas sobre departamento + epígrafe + título + texto breve. → { area, por:'regla'|null } */
export function areaPorReglas({ item, ambito, texto = '' }) {
  const t = norm([item.titulo, item.epigrafe, texto].join(' '));
  const dep = norm(item.departamento || '');
  if (/correos y telegrafos/.test(t)) return { area: 'correos', por: 'regla' };
  for (const [area, re] of REGLAS_AREA) {
    // "investigación"/"archiv" no deben hacer educación si el departamento ya es otro de peso (se prioriza por orden de la lista)
    if (re.test(t)) {
      // Cuerpos de la AGE "técnicos de hacienda", etc.: el departamento manda en ambito estado cuando es de peso
      return { area, por: 'regla' };
    }
  }
  for (const [re, area] of DEP_AREA) if (re.test(dep)) return { area, por: 'regla' };
  if (ambito === 'local') return { area: 'local', por: 'regla' };
  if (dep === 'universidades') return { area: 'educacion', por: 'regla' };
  if (/ministerio (?:de la presidencia|para la transformaci|de politica territorial|de inclusion|de trabajo)/.test(dep)) return { area: 'estado', por: 'regla' };
  return { area: null, por: null }; // sin regla: candidata a IA
}

/* ───────────── 4. Extracción de campos literales ───────────── */
const NUM_ES = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15,
  dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20, veintiun: 21, veintiuno: 21, veintiuna: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25,
  veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90, cien: 100, ciento: 100,
  // catalán
  dues: 2, quatre: 4, cinc: 5, sis: 6, set: 7, vuit: 8, nou: 9, deu: 10, onze: 11, dotze: 12, tretze: 13, catorze: 14, quinze: 15, setze: 16, disset: 17, divuit: 18, dinou: 19, vint: 20, trenta: 30 };
export function numeroDePalabra(w) {
  const k = norm(w).replace(/\s+/g, '');
  if (/^\d+$/.test(k)) return Number(k);
  return Object.prototype.hasOwnProperty.call(NUM_ES, k) ? NUM_ES[k] : null;
}
const NUM_RE = '(\\d{1,5}|[a-záéíóúñü]{2,14})';

/** Nº de plazas: suma de «N plazas» de las notas del BOE; o «se convocan N plazas» en el texto. null si no es inequívoco. */
export function extraerPlazas({ notas = [], texto = '', titulo = '' }) {
  let suma = 0, hits = 0;
  for (const n of notas) {
    const m = new RegExp(`\\b${NUM_RE}\\s+(?:plazas?|places?)\\b`, 'i').exec(n);
    if (m) { const v = numeroDePalabra(m[1]); if (v) { suma += v; hits++; } }
  }
  if (hits) return suma;
  const m1 = new RegExp(`se convoca(?:n)?\\b[^.]{0,200}?\\b${NUM_RE}\\s+plazas?\\b`, 'i').exec(texto);
  if (m1) { const v = numeroDePalabra(m1[1]); if (v) return v; }
  const m2 = new RegExp(`(?:^|[.:]\\s*)${NUM_RE}\\s+plazas?\\s+(?:de|del|en)\\b`, 'i').exec(texto.slice(0, 1500));
  if (m2) { const v = numeroDePalabra(m2[1]); if (v) return v; }
  if (/\bpara proveer una plaza\b|\bproveer una plaza\b/i.test(titulo)) return 1;
  return null;
}

const RE_GRUPO_PALABRA = /\b(?:sub)?grup(?:o|a)?s?\s*(?:de\s+classificaci[oó]\s*|de\s+clasificaci[oó]n\s*)?(?:professional\s*|profesional\s*)?[«"“(:]?\s*(A1|A2|C1|C2)\b/gi;
const RE_GRUPO_E = /\bagrupaci[oó]n(?:es)? profesional(?:es)?\b|\bagrupaci[oó] professional\b|\b(?:sub)?grup(?:o|a)?\s*[«"“(:]?\s*(?:AP|E)\b/gi;
function gruposEn(texto, { sueltos = false } = {}) {
  const out = [];
  for (const m of String(texto || '').matchAll(RE_GRUPO_PALABRA)) out.push(m[1].toUpperCase());
  for (const m of String(texto || '').matchAll(RE_GRUPO_E)) out.push('E');
  // «plaça informador turístic C1 (OPO 2024)»: en títulos/notas se admite el código suelto en mayúsculas
  if (sueltos) for (const m of String(texto || '').matchAll(/(?<![\w/])(A1|A2|C1|C2)(?![\w/])/g)) out.push(m[1]);
  return out;
}
const unico = (xs) => (xs.length && new Set(xs).size === 1 ? xs[0] : null);
const mayoritario = (xs) => {
  const c = {}; for (const x of xs) c[x] = (c[x] || 0) + 1;
  const o = Object.entries(c).sort((p, q) => q[1] - p[1]);
  return o.length && (o.length === 1 || o[0][1] >= 2 * o[1][1]) ? o[0][0] : null;
};

/** Grupo por la CLASIFICACIÓN DE LA ESCALA (RD 896/1991 y TREBEP): AG técnica→A1, gestión→A2, administrativa→C1, auxiliar→C2, subalterna→E; AE técnica superior→A1, media→A2.
 *  Es una derivación (no literal): se marca con `grupoPor:"escala"`. Solo si todas las plazas citadas dan el mismo grupo. */
export function grupoPorEscala(texto) {
  const t = String(texto || '');
  const out = [];
  const re = /escala (?:de|d[’'])\s*administraci[oó]n?\s+(general|especial)[^.;]{0,60}?subescala\s+(?:de\s+)?(t[eéè]cnica|gesti[oó]n|gesti[oó]|administrativa|auxiliar|subalterna)(?:[^.;]{0,40}?clase\s+(superior|media|auxiliar))?/gi;
  for (const m of t.matchAll(re)) {
    const esc = norm(m[1]), sub = norm(m[2]), clase = norm(m[3] || '');
    let g = null;
    if (esc === 'general') g = sub === 'tecnica' ? 'A1' : /^gesti/.test(sub) ? 'A2' : sub === 'administrativa' ? 'C1' : sub === 'auxiliar' ? 'C2' : sub === 'subalterna' ? 'E' : null;
    else if (sub === 'tecnica') g = clase === 'superior' ? 'A1' : clase === 'media' ? 'A2' : null;
    if (!g) return null; // cualquier plaza sin clasificación clara → no se deriva nada
    out.push(g);
  }
  return unico(out);
}

/**
 * Grupo/subgrupo (A1, A2, C1, C2, E). `titulo`+`notas` mandan; luego el arranque del documento; luego el documento entero (solo con mayoría clara).
 * Acepta castellano y catalán («subgrup C1», «subgrupo A2», «grup A, subgrup A1», «agrupaciones profesionales»). Devuelve null si no hay uno inequívoco.
 * Con `detalle:true` devuelve {grupo, por:'texto'|'escala'|null}.
 */
export function extraerGrupo(texto, { titulo = '', notas = [], detalle = false } = {}) {
  const arriba = [titulo, ...notas].join(' \n ');
  const largo = String(texto || '').length > 20000; // bases completas (p. ej. del Estado): varios grupos distintos aparecen por promoción interna, titulaciones, etc.
  let g = unico(gruposEn(arriba, { sueltos: true }));
  if (!g && largo) g = unico(gruposEn(texto));
  if (!g && !largo) g = unico(gruposEn(String(texto || '').slice(0, 1500)));
  if (!g && !largo) g = mayoritario(gruposEn(texto));
  let por = g ? 'texto' : null;
  if (!g && !largo) { g = grupoPorEscala(arriba + ' \n ' + String(texto || '').slice(0, 3000)); if (g) por = 'escala'; }
  return detalle ? { grupo: g, por } : g;
}

const MESES = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
  gener: 1, febrer: 2, marc: 3, abril_ca: 4, maig: 5, juny: 6, juliol: 7, agost: 8, setembre: 9, octubre_ca: 10, novembre: 11, desembre: 12 };
const mesNum = (w) => MESES[norm(w)] || null;
const isoFecha = (d, m, y) => (d && m && y ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null);

/** Plazo de solicitudes: «veinte días hábiles/naturales» desde la publicación en el boletín (o fechas explícitas «desde el 16 de febrero al 27 de marzo de 2026»).
 *  Se toma la PRIMERA frase que habla del plazo de presentación y de la publicación; frases de subsanación/méritos/recursos se ignoran. */
export function extraerPlazo(texto) {
  // Cada párrafo es una frontera; dentro de un párrafo se parte por frases.
  const frases = String(texto || '').split('\n').flatMap((par) => par.split(/(?<=[.;:])\s+(?=[A-ZÁÉÍÓÚÑ0-9«"(])/));
  const malas = /excluid|subsan|alegaci|reclamaci|recurso|m[eé]ritos|documentaci[oó]n acreditativa|admitid|aprobad|toma de posesi|desistimiento|enmienda|bolsa|borsa/i;
  for (const f of frases) {
    if (malas.test(f)) continue;
    const r = new RegExp(`desde el d[ií]a (\\d{1,2})(?: de ([a-zç]+))?(?: de (\\d{4}))? (?:al|hasta el) (\\d{1,2}) de ([a-zç]+) de (\\d{4})`, 'i').exec(f);
    if (r && /plazo|solicitud|instancia/i.test(f)) {
      const mf = mesNum(r[5]);
      if (mf) return { dias: null, tipo: null, hasta: isoFecha(r[4], mf, r[6]), frase: f };
    }
    if (!/plazo/i.test(f)) continue;
    const m = new RegExp(`plazo\\b[^.]{0,120}?\\b(?:de|ser[aá] de|es de)\\s+${NUM_RE}\\s*(?:\\(\\d+\\)\\s*)?d[ií]as?\\s*(h[aáà]biles|naturales|naturals|h[aáà]bils)?`, 'i').exec(f);
    if (!m) continue;
    if (!/(?:boletin|bolet[ií]n|\bBOE\b|\bBOIB\b|publicaci|publicad)/i.test(f) && !/solicitud|instancia|presenta/i.test(f)) continue;
    if (!/solicitud|instancia|presenta|participa|sol·licitud|admisi/i.test(f)) continue;
    const dias = numeroDePalabra(m[1]);
    const tipoRaw = norm(m[2] || '');
    const tipo = /habil|habils/.test(tipoRaw) ? 'habiles' : /natural/.test(tipoRaw) ? 'naturales' : null;
    if (dias && dias < 366) return { dias, tipo, hasta: null, frase: f };
  }
  return { dias: null, tipo: null, hasta: null, frase: null };
}

/** Festivos nacionales 2026 (los autonómicos/locales NO se conocen → el plazo en días hábiles es aproximado). */
const FESTIVOS_NACIONALES = new Set(['2026-01-01', '2026-01-06', '2026-04-03', '2026-05-01', '2026-08-15', '2026-10-12', '2026-12-08', '2026-12-25', '2027-01-01', '2027-01-06']);
/** Último día del plazo. Naturales: exacto. Hábiles: sin sábados, domingos ni festivos nacionales → `aproximada:true`. */
export function calcularHasta({ publicadoEn, dias, tipo }) {
  if (!publicadoEn || !dias || !tipo || !parseISODate(publicadoEn)) return { hasta: null, aproximada: false };
  if (tipo === 'naturales') return { hasta: addDays(publicadoEn, dias), aproximada: false };
  let cur = publicadoEn, n = 0;
  while (n < dias) {
    cur = addDays(cur, 1);
    const dow = parseISODate(cur).getUTCDay();
    if (dow === 0 || dow === 6 || FESTIVOS_NACIONALES.has(cur)) continue;
    n++;
  }
  return { hasta: cur, aproximada: true };
}

/** estado a partir del plazo. Con fecha aproximada, ±5 días alrededor de hoy → 'desconocido'. */
export function estadoPorPlazo({ hasta, aproximada }, hoy) {
  if (!hasta) return 'desconocido';
  const diff = Math.round((parseISODate(hasta) - parseISODate(hoy)) / 86400000);
  if (aproximada && Math.abs(diff) <= 5) return 'desconocido';
  return diff >= 0 ? 'abierta' : 'cerrada';
}

/** Referencia literal a las bases en otro boletín (notas del BOE: «Bases de la convocatoria en: …»). */
export function extraerBasesEn(notas) {
  const n = (notas || []).find((x) => /^Bases de la convocatoria en:/i.test(x));
  return n ? n.replace(/^Bases de la convocatoria en:\s*/i, '').trim() : null;
}

/* ───────────── Nombre corto de la plaza (`puesto`) y título corto ───────────── */
const NUM_PLAZAS = '(?:una?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|diecis[eé]is|diecisiete|dieciocho|diecinueve|veinte|veintiun[ao]|veinti\\w+|treinta|cuarenta|cincuenta|\\d{1,4})';
const sinPlazas = (s) => s.replace(/\s+\d{1,4}\s+plazas?\.?$/i, '').replace(/\.$/, '').trim();
/** Quita prefijos de régimen jurídico que no son el nombre de la plaza: «personal laboral fijo de la categoría de X» → «X». */
function limpiaPuesto(p) {
  let x = String(p || '').replace(/\s+/g, ' ').trim();
  x = x.replace(/^(?:personal\s+(?:laboral|funcionari[oa]?|funcionario)(?:\s+(?:fijo|fix|fixe|de carrera|interino))*\s+(?:de\s+(?:la\s+)?categor[ií]a\s+(?:de\s+|d[e'’]\s*)|de\s+|d[e'’]\s*))/i, '');
  x = x.replace(/^(?:d[e'’]\s*|de\s+(?:la\s+|l[ae]s?\s+)?)/i, '');
  x = x.replace(/\s*\([^)]*\)\s*$/, '').replace(/[,;:.]+$/, '').trim();
  if (!x || x.length < 3 || x.length > 90) return null;
  if (/^(?:personal|plantilla|subescala|funcionari|laboral)\b/i.test(x) || /^escala (?:de|d[’']) ?administraci/i.test(x)) return null;
  return x.charAt(0).toUpperCase() + x.slice(1);
}
const CORTE_ES = '(?:,|;|\\.|\\s+(?:perteneciente|pertenecientes|de la plantilla|de la escala|incluid[ao]s?|por el sistema|por el turno|mediante|en turno|en el turno|con destino|del cuerpo|de la clase|de la subescala|de personal|de la Brigada|de la brigada)\\b|$)';
const CORTE_CA = '(?:\\s*[,;(.]|\\s+(?:i \\d+ pla|de l[’\']|de la\\b|dels?\\b|d[’\']escala|com a\\b|com\\b|per\\b|pel\\b|per al\\b|mitjan[cç]ant|en propietat|pertanyent|que pertany|corresponent|de personal|del cos|a l[’\']|al servei|a la plantilla|amb\\b|de les ofertes)|$)';

/**
 * Nombre de la plaza por REGLAS, literal de la fuente (se comprueba que aparece en ella). Fuentes por orden: (1) párrafos del anuncio del BOE
 * («Una plaza de Policía Local, perteneciente a…»), (2) notas del BOE («Turno libre: Administrativo/a 3 plazas»), (3) título (castellano: «ingreso … en el
 * Cuerpo/Escala X», «categoría de X»; catalán: «una plaça d'oficial de policia local de…»). Devuelve {puesto, motivo}: `motivo` explica el null.
 */
export function extraerPuesto({ titulo = '', notas = [], parrafos = [], tituloBases = '' }) {
  const fuente = [titulo, tituloBases, ...notas, ...parrafos.map((p) => p.txt)].join('\n');
  const verificado = (p) => (p && norm(fuente).includes(norm(p)) ? p : null);
  const nombres = [];
  // (1) párrafos «Una plaza de X, …»
  for (const par of parrafos.slice(0, 12)) {
    const m = new RegExp(`^${NUM_PLAZAS}\\s+plazas?\\s+(?:vacantes?\\s+)?de\\s+(.+?)${CORTE_ES}`, 'i').exec(par.txt);
    if (m) { const c = limpiaPuesto(m[1]); if (c && !nombres.includes(c)) nombres.push(c); }
  }
  // (2) notas «Turno libre: X 3 plazas. Y 2 plazas.»
  if (!nombres.length) for (const n of notas) {
    const m = /^(?:turno libre|promoci[oó]n interna|turno restringido|turno de promoci[oó]n interna|acceso libre)\s*:\s*(.+)$/i.exec(n);
    if (!m) continue;
    for (const trozo of m[1].split(/\.\s+|;\s+/)) { const c = limpiaPuesto(sinPlazas(trozo.replace(/,\s*(?=[A-ZÁÉÍÓÚa-z]+\/?[a-z]*\s+\d+\s+plazas?)/g, '. '))); if (c && !nombres.includes(c)) nombres.push(c); }
  }
  // (3a) título castellano
  if (!nombres.length) {
    const t = titulo.replace(/^.*?(?=por (?:la|el) que|referente)/i, '');
    let m = /\b(?:en|al|a|para)\s+(?:el |la |los |las )?((?:Cuerpos?|Escalas?|Carrera|categor[ií]as?)\s+(?:de |del |de la |de los )?[^.,;]+?)(?=[.,;]| por | mediante | y | con destino| de (?:los )?Organismos\b|$)/i.exec(t);
    if (m) { const c = limpiaPuesto(m[1]); if (c) nombres.push(c); }
    if (!nombres.length && (m = /\bcategor[ií]a (?:profesional )?de ([^.,;]+?)(?=[.,;]|$)/i.exec(t))) { const c = limpiaPuesto(m[1]); if (c) nombres.push(c); }
    if (!nombres.length && (m = /\bplazas? de ([^.,;]+?)(?= en la | en el | con destino| de la plantilla|[.,;]|$)/i.exec(t))) { const c = limpiaPuesto(m[1]); if (c) nombres.push(c); }
    if (!nombres.length && (m = /\bacceso a (?:plazas? de )?(cuerpos? docentes? universitari\w+)/i.exec(t))) { const c = limpiaPuesto(m[1]); if (c) nombres.push(c); }
  }
  // (3b) título catalán (BOIB) o título de las bases enlazadas: varios patrones, de más a menos específico
  if (!nombres.length) {
    const REGS = [
      new RegExp(`\\bpla(?:ça|ces|za|zas)\\s+(?:vacants?\\s+)?d[e'’]\\s*(?:l[ae]s?\\s+)?(.+?)${CORTE_CA}`, 'i'),
      /\bgrup professional\s+\d+(?:\.\d+)?\s*:\s*(.+?)(?:\s*\(\d|\s*$)/i,
      /\bdenominaci[oó]\s+(.+?)(?:\s*[,.]|\s+de l['’]|$)/i,
      /\bcategor[ií]a\s+(.+?)(?:\s+de l['’]|\s+del\b|\s*[,(]|$)/i,
      new RegExp(`\\bvacant\\s+d[e'’]\\s*(?:l[ae]s?\\s+)?(.+?)${CORTE_CA}`, 'i'),
      /\bcontractaci[oó]\s+d[e'’]\s*(?:un|una|u)\s+(.+?)(?:\s+amb\b|\s+de l['’]|\s+del\b|\s*[,(]|$)/i,
      /\bselecci[oó]\s+d[e'’]\s*(.+?)(?:\s+OP[OE]\b|\s+de l['’]|\s+del\b|\s*[,(]|$)/i
    ];
    outer: for (const tt of [titulo, tituloBases]) {
      for (const re of REGS) {
        const m = re.exec(tt);
        if (m) { const c = limpiaPuesto(m[1]); if (c) { nombres.push(c); break outer; } }
      }
    }
  }
  const ok = nombres.map(verificado).filter(Boolean);
  if (!ok.length) {
    const cabeza = [...notas, ...parrafos.slice(0, 4).map((p) => p.txt)].join(' ');
    const motivo = /rectific/i.test(cabeza) ? 'rectificacion_de_bases_sin_detalle_de_plaza'
      : /ofert[ae]s? (?:p[uú]blica|d.ocupaci)|diversos llocs|varias plazas|vacants de personal funcionari|processos selectius per cobrir/i.test(titulo + ' ' + tituloBases) ? 'oferta_con_varias_plazas_sin_detallar'
      : !parrafos.length && !notas.length ? 'sin_documento'
      : 'sin_nombre_de_plaza_en_el_texto';
    return { puesto: null, motivo };
  }
  let puesto = ok[0];
  if (ok.length > 1) { const j = ok.join(' / '); if (j.length <= 70) puesto = j; }
  return { puesto: puesto.length > 90 ? null : puesto, motivo: null };
}

/** ¿El anuncio solo deja sin efecto / anula / desiste de una convocatoria? (no es una convocatoria viva: no entra en el pack). */
export function esAnulacion(parrafos) {
  const arranque = parrafos.slice(0, 3).map((p) => p.txt).join(' ');
  return /\bse deja sin efecto\b|\bqueda(?:n)? sin efecto\b|\bse anula\b|\bse desiste\b|\bdesistimiento\b|\bse revoca\b|\bse declara desiert/i.test(arranque) && !/\bse han publicado las bases\b/i.test(arranque);
}

const recorta = (s, n) => (s.length <= n ? s : s.slice(0, Math.max(1, n - 1)).trimEnd() + '…');
/** Nombre de ministerio/organismo estatal para el título corto: «Ministerio de Hacienda»; si es largo, sin «Ministerio de…» y recortado (≤ 30). */
export function orgEstadoCorto(departamentoPropio) {
  const full = String(departamentoPropio || '').trim();
  if (full.length <= 30) return full;
  const sin = full.replace(/^Ministerio (?:de la |del |de los |de las |de |para la |para el |para )/i, '');
  return recorta(sin, 30);
}
/** Título corto (≤ 90 car.) construido por CÓDIGO: «Ayuntamiento de Ferreries · Oficial de policía local (1 plaza)». Sin puesto: «{organismo} · convocatoria (ver bases)». */
export function tituloCorto({ organismo, puesto, plazas }) {
  const org = String(organismo || 'Convocatoria').replace(/\s+/g, ' ').trim();
  if (!puesto) return recorta(`${org} · convocatoria (ver bases)`, 90);
  const suf = plazas ? ` (${plazas} ${plazas === 1 ? 'plaza' : 'plazas'})` : '';
  const sep = ' · ';
  const hueco = 90 - sep.length - suf.length;
  if (org.length + puesto.length <= hueco) return `${org}${sep}${puesto}${suf}`;
  // No cabe: se conserva el organismo (hasta 40 car.) y se recorta el puesto; si el hueco del puesto queda < 24 se recorta más el organismo.
  let o = recorta(org, 40), p = puesto;
  if (hueco - o.length < 24) o = recorta(org, Math.max(18, hueco - 24));
  p = recorta(puesto, hueco - o.length);
  return `${o}${sep}${p}${suf}`;
}
