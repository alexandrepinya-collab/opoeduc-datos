// Extracción de TEMARIOS de las bases. Determinista (sin IA): se leen las líneas «Tema N. …» (o «N. …» bajo un anexo «Programa/Temario»)
// directamente del texto de la fuente. Por construcción cada título es literal del documento → `verificado:true` solo si, además,
// la comprobación independiente de abajo (verificarTemario) encuentra cada título en el texto de origen y la numeración es coherente.
import { norm } from './util.mjs';
import { detectarLeyes } from './leyes.mjs';

const RE_TEMA = /^\s*(?:tema|lecci[oó]n|tem[ae]|bola)\s*(?:n[ºo°.]\s*)?(\d{1,3})\s*[\.\-–—:)]*\s*(.+)$/i;
const RE_NUM = /^\s*(\d{1,3})\s*[\.\-–—)]\s+(\S.{8,})$/;
const RE_BLOQUE = /^\s*(?:bloque|parte|m[oó]dulo|materia|grupo|t[ií]tulo|secci[oó]n)\s+(?:[ivxlc]+|\d+|[a-z]|primer[oa]|segund[oa]|tercer[oa]|[uú]nic[oa])\b.*$/i;

function unir(parrafos) {
  // Une continuaciones: un párrafo que empieza en minúscula o «(» y el anterior es un tema sin cerrar.
  const out = [];
  for (const p of parrafos) {
    const prev = out[out.length - 1];
    if (prev && prev.esTema && /^[a-záéíóúñü(]/.test(p.txt) && !RE_TEMA.test(p.txt) && !/[.;]\s*$/.test(prev.txt) && prev.txt.length < 900) {
      prev.txt += ' ' + p.txt;
    } else out.push({ ...p, esTema: RE_TEMA.test(p.txt) });
  }
  return out;
}

/** → [{ n, titulo, bloque }] en secuencias (una por programa si la numeración se reinicia). Solo secuencias de ≥ 5 temas. */
export function extraerSecuencias(parrafos) {
  const ps = unir(parrafos);
  const secuencias = [];
  let actual = null, bloque = null, bloqueGlobal = null;
  const cerrar = () => { if (actual && actual.temas.length >= 5) secuencias.push(actual); actual = null; };
  for (const p of ps) {
    if (RE_BLOQUE.test(p.txt) && p.txt.length < 160 && !RE_TEMA.test(p.txt)) { bloque = p.txt.replace(/\s+/g, ' ').trim(); continue; }
    const m = RE_TEMA.exec(p.txt);
    if (!m) continue;
    const n = Number(m[1]);
    const titulo = m[2].replace(/\s+/g, ' ').trim();
    if (titulo.length < 6) continue;
    if (!actual) actual = { temas: [], bloquePrograma: bloqueGlobal };
    const last = actual.temas[actual.temas.length - 1];
    if (last && n <= last.n) { cerrar(); actual = { temas: [], bloquePrograma: bloque }; }
    else if (last && n > last.n + 3) { cerrar(); actual = { temas: [], bloquePrograma: bloque }; }
    actual.temas.push({ n, titulo, bloque: bloque || null });
  }
  cerrar();
  return secuencias;
}

/** Variante «1. Título» (sin la palabra «Tema») acotada a la zona posterior a un encabezado «Programa/Temario/Materias». */
export function extraerNumeradas(parrafos) {
  const i0 = parrafos.findIndex((p) => /^(?:anexo\b.*)?\b(?:programa|temario|materias?|contenido(?:s)? del programa)\b/i.test(p.txt) && p.txt.length < 120);
  if (i0 < 0) return [];
  const zona = parrafos.slice(i0 + 1);
  const temas = [];
  let esperado = 1, bloque = null;
  for (const p of zona) {
    if (RE_BLOQUE.test(p.txt) && p.txt.length < 160) { bloque = p.txt.trim(); continue; }
    const m = RE_NUM.exec(p.txt);
    if (m && Number(m[1]) === esperado) { temas.push({ n: esperado, titulo: m[2].replace(/\s+/g, ' ').trim(), bloque }); esperado++; }
    else if (temas.length >= 5 && /^anexo\b/i.test(p.txt)) break;
  }
  return temas.length >= 5 ? [{ temas, bloquePrograma: null }] : [];
}

export function extraerTemarios(parrafos) {
  let seqs = extraerSecuencias(parrafos);
  if (!seqs.length) seqs = extraerNumeradas(parrafos);
  return seqs;
}

/** Comprobación independiente: cada título aparece (normalizado) en el texto fuente y los números son crecientes. */
export function verificarTemario(temas, textoFuente) {
  const base = norm(textoFuente);
  let prev = 0, ok = true;
  for (const t of temas) {
    const frag = norm(t.titulo);
    if (!frag || !base.includes(frag)) { ok = false; break; }
    if (t.n <= prev) { ok = false; break; }
    prev = t.n;
  }
  return ok && temas.length >= 5;
}

/** Enlaza cada tema con las leyes del catálogo que cita su título (solo lo que el título dice). */
export function enlazarLeyes(temas) {
  return temas.map((t) => ({ n: t.n, titulo: t.titulo, bloque: t.bloque || null, leyes: detectarLeyes(t.titulo) }));
}
