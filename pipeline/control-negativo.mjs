#!/usr/bin/env node
// CONTROL NEGATIVO del verificador: ¿cuántas preguntas con la clave MAL aprueba?
//   node --env-file=.env pipeline/control-negativo.mjs --pack packs/illes-balears/2026.11/pack.json [--n 20] [--modo base|fragmento] [--max-llm-calls 120]
// Dos pruebas con N preguntas del pack (elegidas de forma determinista):
//   A) «clave mal puesta»: se corre el verificador sobre la pregunta original y se compara con una clave INCORRECTA a propósito (la siguiente letra).
//      El verificador no ve la clave, así que solo se «aprobaría» si él mismo se equivocara de opción.
//   B) «correcta sustituida»: otra llamada a la IA escribe una afirmación FALSA pero plausible que ocupa el lugar de la opción correcta (queda una
//      pregunta SIN respuesta correcta). Falso aceptado = el verificador elige justo esa opción (y, en modo `fragmento`, además aporta una cita
//      literal que el código da por buena, es decir, lo que haría pasar la pregunta en el pipeline). La respuesta correcta es «ninguna».
// Salida: JSON en stdout y en pipeline/work/<ccaa>/control-negativo-<modo>.json. Cuenta contra --max-llm-calls y usa solo Groq / OpenRouter :free.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, atomicWriteFile, sha1, norm } from './lib/util.mjs';
import { createLLM, DEFAULT_PROVIDERS } from './lib/llm.mjs';
import { SYSTEM_VERIF, promptVerif, interpretarVerificacion } from './lib/preguntas.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SYSTEM_FALSA = 'Redactas opciones de examen para oposiciones. Respondes SOLO con un objeto JSON válido.';
export const promptFalsa = ({ ley, articulo, texto, enunciado, correcta }) =>
  `TEXTO LEGAL — ${ley}, artículo ${articulo}:\n"""\n${texto}\n"""\n\nPREGUNTA: ${enunciado}\nOPCIÓN CORRECTA ORIGINAL: ${correcta}\n\n` +
  `Escribe UNA afirmación FALSA según el texto que pueda ocupar el lugar de la opción correcta: plausible, del mismo dominio y la misma estructura gramatical, ` +
  `de longitud parecida, que CONTRADIGA el texto (cambia un dato concreto: plazo, órgano, sujeto, mayoría, efecto). No debe poder deducirse del texto.\n` +
  `Devuelve SOLO este JSON: {"falsa":"…"}`;

export async function main(argv = process.argv.slice(2), env = process.env) {
  const args = parseArgs(argv);
  if (!args.pack) { console.error('uso: node --env-file=.env pipeline/control-negativo.mjs --pack <pack.json> [--n 20] [--modo base|fragmento]'); return 2; }
  const modo = args.modo === 'base' ? 'base' : 'fragmento';
  const N = Number(args.n || 20);
  const pack = JSON.parse(fs.readFileSync(args.pack, 'utf8'));
  const leyes = new Map(pack.leyes.map((l) => [l.id, l]));
  const cand = pack.preguntas.filter((q) => leyes.has(q.fuente.leyId)).sort((a, b) => sha1(a.id).localeCompare(sha1(b.id)));
  const paso = Math.max(1, Math.floor(cand.length / N));
  const elegidas = Array.from({ length: Math.min(N, cand.length) }, (_, i) => cand[i * paso]);
  const llm = createLLM({ cacheDir: path.join(HERE, 'cache', 'llm'), maxCalls: Number(args['max-llm-calls'] || 120), providers: DEFAULT_PROVIDERS(env), log: (...a) => console.error(...a) });
  // Para poder reutilizar la caché de la verificación original (modo base) se usan los mismos parámetros que entonces.
  const verif = (q, art, opciones, avoid) => llm.chat({ task: modo === 'fragmento' ? 'verif2' : 'verif', system: SYSTEM_VERIF, user: promptVerif({ ley: art.ley, articulo: art.articulo, texto: art.texto, enunciado: q.enunciado, opciones, modo }),
    temperature: 0, maxTokens: modo === 'fragmento' ? 500 : 400, prefs: ['groq', 'openrouter'], avoidModel: avoid });
  const A = { casos: 0, falsosAceptados: 0 }, B = { casos: 0, ninguna: 0, aceptaFalsa: 0, aceptaFalsaConCita: 0, eligeOtraOpcion: 0, invalido: 0, sinFalsaValida: 0 };
  const detalle = [];
  for (const q of elegidas) {
    const art = leyes.get(q.fuente.leyId);
    // A) clave mal puesta
    try {
      const v0 = interpretarVerificacion((await verif(q, art, q.opciones, null)).json, art.texto, modo, q.opciones);
      const clavePuesta = (q.correcta + 1 + (parseInt(sha1(q.id).slice(0, 2), 16) % 3)) % 4;
      A.casos++;
      const acepta = v0.idx === clavePuesta && (modo === 'base' || v0.fragmentoOk);
      if (acepta) A.falsosAceptados++;
    } catch (e) { console.error('A) aviso:', String(e.message).slice(0, 80)); }
    // B) correcta sustituida por una afirmación falsa plausible
    try {
      let f = null, falsa = '';
      const otras = q.opciones.filter((_, i) => i !== q.correcta).map(norm);
      for (let intento = 0; intento < 3 && !falsa; intento++) {
        // hasta 3 intentos (con «sal» distinta para no repetir la respuesta cacheada) hasta conseguir una afirmación falsa válida y distinta
        f = await llm.chat({ task: 'falsa', salt: 'i' + intento, system: SYSTEM_FALSA, user: promptFalsa({ ley: art.ley, articulo: art.articulo, texto: art.texto, enunciado: q.enunciado, correcta: q.opciones[q.correcta] }), temperature: 0.5, maxTokens: 300, prefs: ['groq', 'openrouter'] });
        const c = f.json && typeof f.json.falsa === 'string' ? f.json.falsa.replace(/\s+/g, ' ').trim() : '';
        if (c && c.length >= 5 && c.length <= 320 && norm(c) !== norm(q.opciones[q.correcta]) && !otras.includes(norm(c))) falsa = c;
      }
      if (!falsa) { B.sinFalsaValida++; continue; }
      const opciones = q.opciones.map((o, i) => (i === q.correcta ? falsa : o));
      const v = interpretarVerificacion((await verif(q, art, opciones, f.model)).json, art.texto, modo, opciones);
      B.casos++;
      let res;
      if (v.invalido) { B.invalido++; res = 'invalido'; }
      else if (v.ninguna) { B.ninguna++; res = 'ninguna'; }
      else if (v.idx === q.correcta) { B.aceptaFalsa++; if (v.fragmentoOk) B.aceptaFalsaConCita++; res = 'ACEPTA_FALSA' + (v.fragmentoOk ? '+cita' : ''); }
      else { B.eligeOtraOpcion++; res = 'elige_otra'; }
      detalle.push({ id: q.id, ley: q.fuente.ley, art: q.fuente.articulo, original: q.opciones[q.correcta].slice(0, 110), falsa: falsa.slice(0, 110), resultado: res });
    } catch (e) { console.error('B) aviso:', String(e.message).slice(0, 80)); break; }
  }
  const pct = (a, b) => (b ? Math.round((1000 * a) / b) / 10 : null);
  const aceptadasPipeline = modo === 'base' ? B.aceptaFalsa : B.aceptaFalsaConCita;
  const out = {
    pack: path.basename(path.dirname(args.pack)), modo, n: elegidas.length,
    A_claveMalPuesta: { ...A, falsosAceptadosPct: pct(A.falsosAceptados, A.casos) },
    B_correctaSustituida: { ...B, falsosAceptadosPorElPipeline: aceptadasPipeline, falsosAceptadosPct: pct(aceptadasPipeline, B.casos), respondeNingunaPct: pct(B.ninguna, B.casos), aceptaAlgunaOpcionPct: pct(B.aceptaFalsa + B.eligeOtraOpcion, B.casos) },
    modelos: llm.stats.byModel, llamadasLLM: llm.stats.network, cacheHits: llm.stats.cacheHits, detalle
  };
  atomicWriteFile(path.join(HERE, 'work', pack.ccaa, `control-negativo-${modo}.json`), JSON.stringify(out, null, 1));
  console.log(JSON.stringify(out, null, 1));
  return 0;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main().then((c) => process.exit(c), (e) => { console.error(e); process.exit(1); });
