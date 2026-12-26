// Generación + VERIFICACIÓN de preguntas tipo test a partir de textos legales literales (contrato §5.4).
// Una pregunta entra en el pack SOLO si pasa TODO:
//   (a) 4 opciones distintas y bien formadas, `correcta` válida; la posición de la correcta NO la decide el modelo (se reparte por código al final);
//   (c) la justificación cita el artículo y reproduce entre «» un fragmento LITERAL del texto del BOE (comprobado por código, no por IA);
//   (b) un verificador (otra llamada, preferiblemente OTRO modelo, que NO ve la clave) elige la misma opción viendo solo el texto + la pregunta
//       y CITA el fragmento del texto que la respalda (el código comprueba que es literal: así una afirmación falsa no se puede «aprobar»);
//   (d) `fuente.leyId` existe en `leyes`.
// Pasada de calidad (reglas de CÓDIGO, no de IA): la correcta no puede ser sistemáticamente la más larga, sin distractores absurdos ni negaciones
// triviales, sin preguntas de fechas de reforma/«última actualización», variedad de enunciados, tope por ley y nivel derivado por heurística.
import { createRequire } from 'node:module';
const OpoPrompt = createRequire(import.meta.url)('../../ai/prompt.js');
import { norm, sha1 } from './util.mjs';
import { leyIdDe } from './leyes.mjs';
import { BudgetExceeded, LLMUnavailable } from './llm.mjs';
import { RE_ABSOLUTOS, RE_FECHAS_REFORMA, RE_SEGUN_ART } from './qa.mjs';
import { numeroDePalabra } from './convocatorias.mjs';

export const SYSTEM_GEN = 'Eres un preparador de oposiciones en España. Redactas preguntas tipo test en castellano A PARTIR EXCLUSIVAMENTE del texto legal que recibes. ' +
  'No uses conocimiento externo ni inventes datos: todo lo que afirmes debe poder comprobarse en el texto. Respondes SOLO con un objeto JSON válido.';

const NIVELES = { basico: 'BÁSICA: un dato literal y directo del artículo', medio: 'MEDIA: comprender el contenido y distinguir matices', experto: 'EXPERTA: una excepción, un plazo o una combinación de condiciones fáciles de confundir' };
/** Dificultad que se PIDE a la IA (reparto por hash del artículo, para dar variedad). La etiqueta `nivel` que acaba en el pack NO es esta: la deriva `derivarNivel`. */
export const nivelDe = (leyId) => ['basico', 'medio', 'experto'][parseInt(sha1(String(leyId)).slice(0, 4), 16) % 3];
/** ¿Se permite abrir el enunciado con «Según el art. X…»? Solo ~40 % de los artículos (el resto, enunciado directo). */
export const permiteSegunArt = (leyId) => parseInt(sha1(String(leyId) + '|estilo').slice(0, 2), 16) % 5 < 2;

export function promptGen({ ley, articulo, titulo, texto, nivel = 'medio', segunArt = true }) {
  const estilo = segunArt
    ? `Puedes empezar por «Según el art. ${articulo} de la Ley 39/2015…» (adapta la norma) o preguntar directamente por el contenido.`
    : `NO menciones el número de artículo en el enunciado: pregunta directamente por el contenido («¿Qué plazo…?», «¿Quién…?», «¿Cuál de las siguientes afirmaciones es correcta sobre…?»). El artículo se cita solo en la justificación.`;
  return `TEXTO LEGAL (literal del BOE) — ${ley}, artículo ${articulo}${titulo ? '. ' + titulo : ''}:\n"""\n${texto}\n"""\n\n` +
    `Redacta UNA pregunta tipo test de dificultad ${NIVELES[nivel] || NIVELES.medio}, sobre un contenido concreto de este artículo.\n` +
    `Reglas del enunciado:\n- Debe entenderse sin ver el texto (no digas «según el texto» ni «el artículo anterior»). ${estilo}\n` +
    `- No preguntes por fechas de reforma, entrada en vigor, disposiciones transitorias ni «última actualización»: solo por el contenido de la norma.\n` +
    `Reglas de las opciones (MUY IMPORTANTE):\n- Una única opción correcta, deducible del texto, y TRES incorrectas.\n` +
    `- Las tres incorrectas deben ser PLAUSIBLES, del mismo dominio y con la misma estructura gramatical que la correcta: cambia UN dato concreto (un plazo, un órgano, un sujeto, una mayoría, un efecto) por otro verosímil; ` +
    `no uses negaciones triviales («sin defensa», «nunca», «en ningún caso», «no tiene derecho»), ni absurdos, ni «todas/ninguna de las anteriores».\n` +
    `- Las cuatro opciones deben tener una LONGITUD y un nivel de detalle PARECIDOS (±30 %); la correcta NO puede ser la más larga ni la más detallada.\n` +
    `- Las cuatro opciones son distintas y autónomas.\n` +
    `Justificación: debe nombrar el art. ${articulo} de ${ley} y reproducir entre comillas angulares «…» un fragmento LITERAL de al menos 8 palabras del texto anterior que respalde la respuesta correcta.\n\n` +
    `Devuelve SOLO este JSON:\n{"enunciado":"…","correcta":"texto de la opción correcta","incorrectas":["…","…","…"],"justificacion":"…","nivel":"${nivel}"}`;
}

export const SYSTEM_VERIF = 'Eres un examinador de oposiciones. Contestas preguntas tipo test usando EXCLUSIVAMENTE el texto legal que se te da. Respondes SOLO con un objeto JSON válido.';
/** modo 'base' = prompt original; modo 'fragmento' = el verificador debe CITAR el pasaje del texto que respalda su elección (el código lo comprueba). */
export function promptVerif({ ley, articulo, texto, enunciado, opciones, modo = 'base' }) {
  const letras = ['A', 'B', 'C', 'D'];
  const cabeza = `TEXTO LEGAL — ${ley}, artículo ${articulo}:\n"""\n${texto}\n"""\n\nPREGUNTA: ${enunciado}\n` + opciones.map((o, i) => `${letras[i]}) ${o}`).join('\n');
  if (modo !== 'fragmento') return cabeza + `\n\nSegún SOLO el texto anterior, ¿qué opción es la correcta? Si ninguna o más de una lo es, responde "ninguna".\nDevuelve SOLO este JSON: {"respuesta":"A|B|C|D|ninguna","razon":"…"}`;
  return cabeza + `\n\nSegún SOLO el texto anterior, ¿qué opción es la correcta? Una opción solo es correcta si el texto la AFIRMA expresamente. ` +
    `Si ninguna opción está respaldada por el texto (por ejemplo, si todas contienen algún dato que el texto no dice o contradice), o si más de una lo está, responde "ninguna".\n` +
    `Si eliges una letra, copia en "fragmento" el pasaje LITERAL del texto (tal cual aparece, al menos 6 palabras) que respalda esa opción.\n` +
    `Devuelve SOLO este JSON: {"respuesta":"A|B|C|D|ninguna","fragmento":"pasaje literal del texto, o vacío si respondes ninguna"}`;
}

const ORACION_BASURA = /todas las anteriores|ninguna de las anteriores|ambas son correctas|las tres|las cuatro|a y b|b y c|no\s+lo\s+s[eé]/i;
const RE_CONTEXTO = /seg[uú]n el texto|el art[ií]culo anterior|el siguiente texto|en el fragmento|el texto anterior|lo anterior/i;
const RE_FECHA_COMPLETA = /\d{1,2} de [a-záéíóú]+ de \d{4}/i;
/** Artículos con notas de vigencia/transitorias/«redacción anterior» incrustadas: no sirven para preguntar (el texto no es una regla estable). */
export const RE_ARTICULO_NO_UTIL = /t[eé]ngase en cuenta|redacci[oó]n anterior|[uú]ltima actualizaci[oó]n|entra(?:r[aá]n?)? en vigor|disposici[oó]n transitoria|con efectos (?:desde|de) \d/i;
export const articuloUtil = (texto) => !RE_ARTICULO_NO_UTIL.test(texto);

const mediana = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** PRNG determinista (mulberry32) sembrado con un hash. */
function prng(semilla) {
  let a = parseInt(sha1(String(semilla)).slice(0, 8), 16) >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function barajar(xs, semilla) { const r = prng(semilla), a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

/** Mezcla DETERMINISTA inicial (la que ve el verificador). La posición definitiva se reparte después con `repartirPosiciones`. */
export function colocarOpciones({ correcta, incorrectas, semilla }) {
  const h = parseInt(sha1(semilla).slice(0, 8), 16);
  const pos = h % 4;
  const otras = [...incorrectas];
  const rot = (h >> 3) % 3;
  for (let i = 0; i < rot; i++) otras.push(otras.shift());
  const opciones = [];
  for (let i = 0, j = 0; i < 4; i++) opciones.push(i === pos ? correcta : otras[j++]);
  return { opciones, correcta: pos };
}

/**
 * REPARTO DE POSICIONES tras verificar: orden de las opciones aleatorio pero DETERMINISTA (semilla = id de la pregunta) y posición de la correcta
 * repartida para que cada letra reciba más o menos n/4. ESTABLE (26-dic-2026): la que ya tiene `posicion` (guardada en el banco) no se mueve al
 * añadir o retirar otras; antes, una pregunta nueva cambiaba el orden de la mitad. Las nuevas van a la letra menos usada.
 * Sin ninguna posición guardada reparte por rango de hash del id (lo ya publicado). Recalcula `correcta`; no toca los textos.
 */
export function repartirPosiciones(preguntas) {
  const valida = (p) => Number.isInteger(p) && p >= 0 && p < 4;
  const orden = [...preguntas].sort((a, b) => sha1(a.id).localeCompare(sha1(b.id)) || a.id.localeCompare(b.id));
  const hayFijas = preguntas.some((q) => valida(q.posicion));
  const usos = [0, 0, 0, 0];
  for (const q of preguntas) if (valida(q.posicion)) usos[q.posicion]++;
  const posDe = new Map();
  orden.forEach((q, i) => {
    if (valida(q.posicion)) { posDe.set(q.id, q.posicion); return; }
    const p = hayFijas ? usos.indexOf(Math.min(...usos)) : i % 4;
    usos[p] += hayFijas ? 1 : 0;
    posDe.set(q.id, p);
  });
  return preguntas.map((q) => {
    const correcta = q.opciones[q.correcta];
    const otras = barajar(q.opciones.filter((_, i) => i !== q.correcta), q.id);
    const pos = posDe.get(q.id);
    const opciones = []; let j = 0;
    for (let i = 0; i < 4; i++) opciones.push(i === pos ? correcta : otras[j++]);
    const { posicion, ...resto } = q;
    return { ...resto, opciones, correcta: pos };
  });
}

/** Palabras con peso para medir parecido entre opciones. */
const tokens = (s) => new Set(norm(s).split(' ').filter((w) => w.length > 3));
const jaccard = (a, b) => { const i = [...a].filter((x) => b.has(x)).length; const u = new Set([...a, ...b]).size; return u ? i / u : 0; };
/**
 * NIVEL derivado por heurística (no se fía de la etiqueta del LLM): puntos por (1) datos numéricos/plazos/mayorías en las opciones, (2) opciones muy
 * parecidas entre sí (se distinguen por un detalle), (3) enunciado con excepción/negación («salvo», «excepto», «no»), (4) respuesta larga (≥ 90 car.)
 * o enunciado largo (≥ 170 car.). 0–1 puntos → básico · 2 → medio · ≥ 3 → experto.
 */
export function derivarNivel({ enunciado, opciones, correcta }) {
  let p = 0;
  if (opciones.some((o) => /\d/.test(o)) || /\b(?:plazo|d[ií]as|meses|a[nñ]os|mayor[ií]a|tercios|quinta parte|porcentaje|cuant[ií]a|euros)\b/i.test(enunciado + ' ' + opciones[correcta])) p++;
  const T = opciones.map(tokens); let suma = 0, n = 0;
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) { suma += jaccard(T[i], T[j]); n++; }
  if (suma / n >= 0.35) p++;
  if (/\b(?:excepto|salvo|no\s+(?:es|corresponde|puede|podr[aá]|forma|se)|ninguna?|incorrect)\b/i.test(enunciado)) p++;
  if (opciones[correcta].length >= 90 || enunciado.length >= 170) p++;
  return p <= 1 ? 'basico' : p === 2 ? 'medio' : 'experto';
}

const palabras = (s) => (String(s).match(/\S+/g) || []);
/** Citas «…» (o "…" largas) de la justificación. */
export function citasLiterales(just) {
  const out = [];
  for (const m of String(just).matchAll(/«([^»]{10,})»/g)) out.push(m[1]);
  for (const m of String(just).matchAll(/“([^”]{10,})”/g)) out.push(m[1]);
  for (const m of String(just).matchAll(/"([^"]{20,})"/g)) out.push(m[1]);
  return out;
}
/** ¿El fragmento (≥ 6 palabras) aparece, normalizado, en el texto? */
export const fragmentoLiteral = (frag, texto) => typeof frag === 'string' && palabras(frag).length >= 6 && norm(texto).includes(norm(frag));

/** Reglas de CÓDIGO sobre las opciones (longitud, absurdos, negaciones, fechas). → motivo de rechazo o null. */
export function reglasDeCalidad({ enunciado, correcta, incorrectas }) {
  const L = incorrectas.map((x) => x.length), c = correcta.length;
  const med = mediana(L);
  if (c > 1.25 * med) return 'correcta_mas_larga';
  const medTodas = mediana([c, ...L]);
  if (Math.min(c, ...L) < 0.4 * medTodas) return 'opcion_desproporcionada';
  if (incorrectas.some((x) => RE_ABSOLUTOS.test(x))) return 'distractor_absurdo';
  if (incorrectas.some((x) => /^no\b/i.test(x.trim())) && !/^no\b/i.test(correcta.trim())) return 'negacion_trivial';
  if (RE_FECHAS_REFORMA.test(enunciado) || [correcta, ...incorrectas].filter((o) => RE_FECHA_COMPLETA.test(o)).length >= 2) return 'fecha_reforma';
  return null;
}

/** (a)+(c)+calidad: comprobaciones estructurales, de cita literal y de calidad (sin IA). → { ok, motivo?, pregunta? } */
export function comprobarGenerada(raw, art) {
  if (!raw || typeof raw !== 'object') return { ok: false, motivo: 'json_invalido' };
  const enun = typeof raw.enunciado === 'string' ? raw.enunciado.replace(/\s+/g, ' ').trim() : '';
  const corr = typeof raw.correcta === 'string' ? raw.correcta.replace(/\s+/g, ' ').trim() : '';
  const inc = Array.isArray(raw.incorrectas) ? raw.incorrectas.map((x) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : '')) : [];
  const just = typeof raw.justificacion === 'string' ? raw.justificacion.replace(/\s+/g, ' ').trim() : '';
  if (enun.length < 20 || enun.length > 450) return { ok: false, motivo: 'estructura' };
  if (!corr || inc.length !== 3 || inc.some((x) => !x)) return { ok: false, motivo: 'estructura' };
  const todas = [corr, ...inc];
  if (todas.some((x) => x.length > 300 || x.length < 1)) return { ok: false, motivo: 'estructura' };
  if (new Set(todas.map(norm)).size !== 4) return { ok: false, motivo: 'opciones_duplicadas' };
  if (todas.some((x) => ORACION_BASURA.test(x))) return { ok: false, motivo: 'opcion_comodin' };
  if (RE_CONTEXTO.test(enun)) return { ok: false, motivo: 'enunciado_dependiente_del_contexto' };
  if (citaOtraLey({ enunciado: enun, ley: art.ley, articulo: art.articulo })) return { ok: false, motivo: 'cita_otra_ley' };
  const calidad = reglasDeCalidad({ enunciado: enun, correcta: corr, incorrectas: inc });
  if (calidad) return { ok: false, motivo: calidad };
  // (c) la justificación cita el artículo y un fragmento literal
  const num = String(art.articulo).replace(/\s+/g, '\\s+');
  if (!new RegExp(`art(?:[ií]culo|\\.)\\s*${num}\\b`, 'i').test(just)) return { ok: false, motivo: 'no_cita_articulo' };
  const base = norm(art.texto);
  const citas = citasLiterales(just);
  const buena = citas.find((c) => palabras(c).length >= 6 && base.includes(norm(c)));
  if (!buena) return { ok: false, motivo: citas.length ? 'cita_no_literal' : 'sin_cita_literal' };
  return { ok: true, pregunta: { enunciado: enun, correcta: corr, incorrectas: inc, justificacion: just, cita: buena } };
}

/**
 * ¿El enunciado atribuye el artículo a OTRA ley que la de su fuente? («art. 66 de la Ley 39/2015» cuando es el art. 66 del TREBEP, RDL 5/2015).
 * La misma regla está en la app (ai/opoai-packs.js · citaOtraLey), que tampoco las admite (26-dic-2026).
 */
export function citaOtraLey({ enunciado, ley, articulo }) {
  const fn = String(ley || '').match(/(\d{1,4})\s*\/\s*(\d{4})/);
  if (!fn) return false;
  const m = String(enunciado || '').match(/\bart(?:[ií]culo|icle|\.)\s*(\d+)[^.;:]{0,20}?\bde(?:\s+la)?\s+(?:ley|llei)(?:\s+org[aáà]nica)?\s+(\d{1,4})\s*\/\s*(\d{4})/i);
  return !!(m && parseInt(articulo, 10) === +m[1] && (+m[2] !== +fn[1] || +m[3] !== +fn[2]));
}

/** Cifras de un texto (dígitos o palabras ≥ 2: «dos», «quince», «treinta»…; «un/una» no cuentan) como números. */
export function cifrasDe(s) {
  const out = new Set();
  for (const m of norm(s).matchAll(/\b([a-z]+|\d+)\b/g)) {
    if (['un', 'una', 'uno'].includes(m[1])) continue;
    const v = /^\d+$/.test(m[1]) ? Number(m[1]) : numeroDePalabra(m[1]);
    if (v != null && v > 1) out.add(v);
  }
  return out;
}
/** Si la opción elegida lleva cifras (plazos, mayorías…), la cita del verificador debe contener esas mismas cifras: evita «aprobar» un dato falso con un fragmento real pero ajeno. */
export function cifrasRespaldadas(opcion, fragmento) {
  const en = cifrasDe(fragmento);
  const fuente = OpoPrompt.extractFigures(fragmento);
  return [...cifrasDe(opcion)].every((n) => en.has(n)) && OpoPrompt.extractFigures(opcion).every(f => fuente.some(s => s.valor===f.valor && s.unidad===f.unidad && (!f.tipo || s.tipo===f.tipo)));
}

/** Interpreta la respuesta del verificador. → { idx (0-3) | -1, ninguna, fragmentoOk } */
export function interpretarVerificacion(json, texto, modo = 'fragmento', opciones = null) {
  const resp = json && typeof json.respuesta === 'string' ? json.respuesta.trim().toUpperCase() : '';
  if (!json) return { idx: -1, ninguna: false, invalido: true };
  if (resp === 'NINGUNA') return { idx: -1, ninguna: true };
  const idx = ['A', 'B', 'C', 'D'].indexOf(resp);
  if (idx < 0) return { idx: -1, ninguna: false, invalido: true };
  if (modo === 'fragmento') {
    const literal = fragmentoLiteral(json.fragmento, texto);
    const cifras = !opciones || !opciones[idx] || cifrasRespaldadas(opciones[idx], json.fragmento);
    return { idx, ninguna: false, fragmentoOk: literal && cifras, cifrasNoRespaldadas: literal && !cifras };
  }
  return { idx, ninguna: false, fragmentoOk: true };
}

/**
 * Genera y verifica preguntas. `llm` = createLLM(...). Opciones: max (verificadas objetivo), maxPorLey (tope por ley), verificador ('fragmento'|'base').
 * Devuelve { preguntas, stats }. Las posiciones de la correcta aún NO están repartidas: aplicar `repartirPosiciones` al final.
 */
export async function generarPreguntas({ llm, articulos, max, maxPorLey = 12, verificador = 'fragmento', log = () => {} }) {
  const stats = { intentadas: 0, generadas: 0, verificadas: 0, rechazadas: 0, rechazos: {}, deCache: 0, presupuestoAgotado: false, sinLLM: false, porLey: {} };
  const rechaza = (motivo) => { stats.rechazadas++; stats.rechazos[motivo] = (stats.rechazos[motivo] || 0) + 1; };
  const preguntas = [];
  let masLargas = 0, segunArt = 0;
  for (const art of articulos) {
    if (preguntas.length >= max) break;
    if ((stats.porLey[art.ley] || 0) >= maxPorLey) continue;
    stats.intentadas++;
    const permiteSegun = permiteSegunArt(art.leyId);
    let gen;
    try {
      gen = await llm.chat({ task: 'gen', system: SYSTEM_GEN, user: promptGen({ ...art, nivel: nivelDe(art.leyId), segunArt: permiteSegun }), temperature: 0.3, maxTokens: 900, prefs: ['groq', 'openrouter'] });
    } catch (e) {
      if (e instanceof BudgetExceeded) { stats.presupuestoAgotado = true; break; }
      if (e instanceof LLMUnavailable) { stats.sinLLM = true; rechaza('llm_no_disponible'); break; }
      throw e;
    }
    if (gen.fromCache) stats.deCache++;
    stats.generadas++;
    const chk = comprobarGenerada(gen.json, art);
    if (!chk.ok) { rechaza(chk.motivo); continue; }
    const p = chk.pregunta;
    // Cuotas de variedad (antes de gastar la verificación): la correcta no puede ser «la más larga» en más de ~35 % ni abusar de «Según el art. X».
    const esLarga = p.correcta.length > Math.max(...p.incorrectas.map((x) => x.length));
    const nSegun = RE_SEGUN_ART.test(p.enunciado);
    // Cuotas (a partir de la 5.ª aceptada): como mucho ⌊35 %·(n+1)⌋+1 «correcta más larga» y ⌊38 %·(n+1)⌋+1 enunciados «según el art. X» entre las n+1 aceptadas.
    if (preguntas.length >= 4) {
      if (esLarga && masLargas + 1 > Math.floor(0.35 * (preguntas.length + 1)) + 1) { rechaza('cuota_correcta_mas_larga'); continue; }
      if (nSegun && segunArt + 1 > Math.floor(0.38 * (preguntas.length + 1)) + 1) { rechaza('cuota_segun_articulo'); continue; }
    }
    const { opciones, correcta } = colocarOpciones({ correcta: p.correcta, incorrectas: p.incorrectas, semilla: art.leyId + '|' + p.enunciado });
    // (b) verificador independiente que NO ve la clave
    let ver;
    try {
      ver = await llm.chat({ task: verificador === 'fragmento' ? 'verif2' : 'verif', system: SYSTEM_VERIF, user: promptVerif({ ley: art.ley, articulo: art.articulo, texto: art.texto, enunciado: p.enunciado, opciones, modo: verificador }),
        temperature: 0, maxTokens: 500, prefs: ['groq', 'openrouter'], avoidModel: gen.model });
    } catch (e) {
      if (e instanceof BudgetExceeded) { stats.presupuestoAgotado = true; break; }
      if (e instanceof LLMUnavailable) { stats.sinLLM = true; rechaza('llm_no_disponible'); break; }
      throw e;
    }
    const v = interpretarVerificacion(ver.json, art.texto, verificador, opciones);
    if (v.invalido) { rechaza('verificador_invalido'); continue; }
    if (v.ninguna) { rechaza('verificador_ninguna'); continue; }
    if (v.idx !== correcta) { rechaza('verificador_discrepa'); continue; }
    if (!v.fragmentoOk) { rechaza(v.cifrasNoRespaldadas ? 'verificador_cita_sin_las_cifras' : 'verificador_sin_cita'); continue; }
    stats.verificadas++;
    stats.porLey[art.ley] = (stats.porLey[art.ley] || 0) + 1;
    if (esLarga) masLargas++;
    if (nSegun) segunArt++;
    preguntas.push({
      id: 'q-' + sha1(art.leyId + '|' + p.enunciado).slice(0, 12),
      oposicionIds: [], temarioId: art.temarioId || null, temaN: art.temaN || null,
      enunciado: p.enunciado, opciones, correcta, justificacion: p.justificacion,
      nivel: derivarNivel({ enunciado: p.enunciado, opciones, correcta }),
      fuente: { leyId: art.leyId, ley: art.ley, articulo: art.articulo },
      origen: 'ia', verificada: true,
      verificacion: { generador: gen.model, verificador: ver.model, independiente: gen.model !== ver.model }
    });
    if (stats.verificadas % 10 === 0) log(`  preguntas: ${stats.verificadas} verificadas / ${stats.generadas} generadas (${stats.rechazadas} rechazadas)`);
  }
  return { preguntas, stats };
}

/**
 * Candidatos: por ley (ordenadas por FRECUENCIA en temarios, luego núcleo), artículos útiles de longitud razonable, primero los citados por temarios y luego
 * en orden de hash (reparto sin sesgo hacia el principio de la ley); se entrelazan por rondas (una por ley) para repartir y priorizar las leyes frecuentes.
 */
export function seleccionarArticulos({ leyes, citados = new Map(), max, minLen = 320, maxLen = 1800, frecuencia = new Map(), maxPorLey = 12 }) {
  const usados = new Set();
  const porLey = leyes.map((l) => {
    const lista = l.articulos.filter((a) => a.texto.length >= minLen && a.texto.length <= maxLen && articuloUtil(a.texto));
    const conLey = lista.map((a) => ({ l, a, leyId: leyIdDe(l.boeId, a.articulo), c: citados.get(`${l.boeId}#${a.articulo}`) }));
    const citadosPrimero = conLey.filter((x) => x.c);
    const resto = conLey.filter((x) => !x.c).sort((p, q) => sha1(p.leyId).localeCompare(sha1(q.leyId)));
    return { l, cola: [...citadosPrimero, ...resto].slice(0, Math.max(maxPorLey * 4, 20)) };
  });
  porLey.sort((p, q) => (frecuencia.get(q.l.boeId) || 0) - (frecuencia.get(p.l.boeId) || 0) || (q.l.nucleo ? 1 : 0) - (p.l.nucleo ? 1 : 0));
  const out = [];
  for (let ronda = 0; ronda < Math.max(maxPorLey * 4, 20); ronda++) {
    let añadido = false;
    for (const { l, cola } of porLey) {
      const x = cola[ronda];
      if (!x || usados.has(x.leyId)) continue;
      usados.add(x.leyId); añadido = true;
      out.push({ leyId: x.leyId, ley: l.ley, boeId: l.boeId, articulo: x.a.articulo, titulo: x.a.titulo, texto: x.a.texto, ...(x.c || {}) });
    }
    if (!añadido) break;
  }
  return out;
}
