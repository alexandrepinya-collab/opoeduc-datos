// Métricas de calidad de las preguntas de un pack (se usan en la «pasada de calidad» y se pueden repetir: node pipeline/qa-preguntas.mjs <pack.json>).
import { norm } from './util.mjs';

const mediana = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export const RE_SEGUN_ART = /\bart(?:[ií]culo|s?\.)\s*\d/i;
export const RE_FECHAS_REFORMA = /a partir de qu[eé] fecha|desde qu[eé] fecha|[uú]ltima actualizaci[oó]n|entrada en vigor|entra en vigor|entrar[aá]n? en vigor|disposici[oó]n (?:transitoria|final|derogatoria)|en qu[eé] a[nñ]o|redacci[oó]n anterior|t[eé]ngase en cuenta/i;
export const RE_ABSOLUTOS = /\b(?:nunca|jam[aá]s|en ning[uú]n caso|bajo ning[uú]n concepto|sin (?:defensa|prueba|juicio|motivo|justificaci[oó]n|l[ií]mite|ning[uú]n|necesidad de))\b/i;

export function metricasPreguntas(preguntas) {
  const n = preguntas.length;
  const pct = (k) => (n ? Math.round((1000 * k) / n) / 10 : 0);
  let masLarga = 0, sobreMediana25 = 0, segun = 0, segunInicio = 0, fechas = 0, absurdas = 0, negTriviales = 0;
  const pos = [0, 0, 0, 0], nivel = {}, porLey = {};
  for (const q of preguntas) {
    const L = q.opciones.map((o) => o.length), c = L[q.correcta];
    const otras = L.filter((_, i) => i !== q.correcta);
    if (c > Math.max(...otras)) masLarga++;
    if (c > 1.25 * mediana(otras)) sobreMediana25++;
    pos[q.correcta]++;
    nivel[q.nivel] = (nivel[q.nivel] || 0) + 1;
    porLey[q.fuente.ley] = (porLey[q.fuente.ley] || 0) + 1;
    if (RE_SEGUN_ART.test(q.enunciado)) segun++;
    if (/^\s*seg[uú]n\s+(?:el\s+)?art/i.test(q.enunciado)) segunInicio++;
    if (RE_FECHAS_REFORMA.test(q.enunciado) || q.opciones.filter((o) => /\d{1,2} de [a-záéíóú]+ de \d{4}/i.test(o)).length >= 2) fechas++;
    const distractores = q.opciones.filter((_, i) => i !== q.correcta);
    if (distractores.filter((o) => RE_ABSOLUTOS.test(o)).length >= 1) absurdas++;
    if (distractores.some((o) => /^no\b/i.test(o.trim())) && !/^no\b/i.test(q.opciones[q.correcta].trim())) negTriviales++;
  }
  return {
    n,
    correctaMasLargaPct: pct(masLarga), correctaSobreMediana25Pct: pct(sobreMediana25),
    posicionPct: { A: pct(pos[0]), B: pct(pos[1]), C: pct(pos[2]), D: pct(pos[3]) },
    enunciadoConArticuloPct: pct(segun), enunciadoEmpiezaSegunArtPct: pct(segunInicio), fechasReformaPct: pct(fechas), distractoresConAbsolutosPct: pct(absurdas), negacionesTrivialesPct: pct(negTriviales),
    nivel, porLey
  };
}
