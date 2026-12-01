import test from 'node:test';
import assert from 'node:assert/strict';
import { createLLM, extractJSON, parseRetryMs, isDailyLimit, stableStringify } from '../lib/llm.mjs';
import { comprobarGenerada, generarPreguntas, colocarOpciones, seleccionarArticulos, citasLiterales, nivelDe, promptGen, promptVerif, derivarNivel, repartirPosiciones, reglasDeCalidad, articuloUtil, interpretarVerificacion, SYSTEM_GEN, SYSTEM_VERIF } from '../lib/preguntas.mjs';
import { metricasPreguntas } from '../lib/qa.mjs';
import { validatePack } from '../validate.mjs';
import { fakeFetch, noSleep, tmpDir, packValido } from './helpers.mjs';

const TEXTO = 'Los interesados podrán, en cualquier momento del procedimiento anterior al trámite de audiencia, aducir alegaciones y aportar documentos u otros elementos de juicio, que serán tenidos en cuenta por el órgano competente al redactar la propuesta de resolución.';
const ART = { leyId: 'BOE-A-2015-10565#a76', ley: 'Ley 39/2015', boeId: 'BOE-A-2015-10565', articulo: '76', titulo: 'Alegaciones', texto: TEXTO };
const GEN_BUENA = { enunciado: 'Según el art. 76 de la Ley 39/2015, ¿hasta cuándo pueden los interesados aducir alegaciones?', correcta: 'Antes del trámite de audiencia', incorrectas: ['Solo después de la resolución', 'Únicamente en el recurso de alzada', 'Solo a petición del órgano instructor'], justificacion: 'El art. 76 de la Ley 39/2015 permite alegar «en cualquier momento del procedimiento anterior al trámite de audiencia».', nivel: 'medio' };

/** LLM simulado: `gen` decide la respuesta del generador, `verif(letraCorrecta, userPrompt)` la del verificador. NO ve ninguna clave real. */
function llmSim({ gen = () => GEN_BUENA, verif = (correcta) => ({ respuesta: correcta, fragmento: 'en cualquier momento del procedimiento anterior al trámite de audiencia' }), modelos = ['modelo-a', 'modelo-b'], maxCalls = 50, dir = tmpDir(), onCall } = {}) {
  const ff = fakeFetch((url, init) => {
    if (url.endsWith('/models')) return { body: JSON.stringify({ data: modelos.map((id) => ({ id })) }) };
    const body = JSON.parse(init.body);
    onCall && onCall(body, init);
    const sys = body.messages[0].content;
    const user = body.messages[body.messages.length - 1].content;
    let out;
    if (sys === SYSTEM_GEN) out = gen(user, body.model);
    else if (sys === SYSTEM_VERIF) {
      // el simulador "sabe" la correcta porque localiza el texto de la opción en el prompt: el verificador real solo ve el prompt
      const g = gen(user, body.model);
      const opciones = [...user.matchAll(/^([A-D])\) (.+)$/gm)];
      const letra = (opciones.find((m) => m[2] === g.correcta) || [])[1] || 'A';
      out = verif(letra, user);
    } else out = { areas: [] };
    return { body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }) };
  });
  const llm = createLLM({ cacheDir: dir, maxCalls, providers: [{ id: 'groq', base: 'http://sim', key: 'gsk_TESTKEYTESTKEYTESTKEY', free: false, minIntervalMs: 0, prefer: ['modelo-a', 'modelo-b'], extra: {} }], fetchImpl: ff, sleepImpl: noSleep });
  return { llm, ff, dir };
}

test('LLM util: JSON dentro de ```, <think>, texto alrededor; reintentos de la API', () => {
  assert.deepEqual(extractJSON('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractJSON('<think>pienso {"x":9}</think>{"a":2}'), { a: 2 });
  assert.deepEqual(extractJSON('Claro: {"a":3} ¿algo más?'), { a: 3 });
  assert.equal(extractJSON('nada'), null);
  assert.equal(parseRetryMs('Please try again in 6m30.5s.'), 390500);
  assert.equal(parseRetryMs('Please try again in 1h2m'), 3720000);
  assert.equal(parseRetryMs('Please try again in 850ms'), 850);
  assert.equal(parseRetryMs('otra cosa'), null);
  assert.ok(isDailyLimit('Rate limit reached ... on tokens per day (TPD): Limit 100000'));
  assert.ok(!isDailyLimit('on requests per minute (RPM)'));
  assert.equal(stableStringify({ b: 1, a: [2, { d: 1, c: 2 }] }), stableStringify({ a: [2, { c: 2, d: 1 }], b: 1 }));
});

test('comprobarGenerada: acepta la buena y rechaza cada fallo con su motivo', () => {
  assert.equal(comprobarGenerada(GEN_BUENA, ART).ok, true);
  const mala = (cambio) => comprobarGenerada({ ...GEN_BUENA, ...cambio }, ART);
  assert.equal(mala({ incorrectas: ['Solo después de la resolución', 'Solo después de la resolución', 'Otra'] }).motivo, 'opciones_duplicadas');
  assert.equal(mala({ incorrectas: ['antes del TRÁMITE de audiencia.', 'Solo mediante resolución', 'Otra vía distinta'] }).motivo, 'opciones_duplicadas');
  assert.equal(mala({ incorrectas: ['Solo mediante resolución', 'Otra vía distinta'] }).motivo, 'estructura');
  assert.equal(mala({ enunciado: 'corto' }).motivo, 'estructura');
  assert.equal(mala({ incorrectas: ['Todas las anteriores', 'Solo mediante resolución', 'Otra vía distinta'] }).motivo, 'opcion_comodin');
  assert.equal(mala({ enunciado: 'Según el texto anterior, ¿cuándo pueden alegar los interesados?' }).motivo, 'enunciado_dependiente_del_contexto');
  assert.equal(mala({ justificacion: 'Porque lo dice la ley «en cualquier momento del procedimiento anterior al trámite de audiencia».' }).motivo, 'no_cita_articulo');
  assert.equal(mala({ justificacion: 'El art. 76 dice que «los interesados podrán alegar siempre y sin ningún tipo de límite temporal».' }).motivo, 'cita_no_literal');
  assert.equal(mala({ justificacion: 'El art. 76 de la Ley 39/2015 permite alegar a los interesados.' }).motivo, 'sin_cita_literal');
  assert.equal(mala({ justificacion: 'El art. 76 dice «aducir alegaciones y aportar».' }).motivo, 'cita_no_literal', 'cita demasiado corta (< 6 palabras)');
  assert.equal(comprobarGenerada(null, ART).motivo, 'json_invalido');
  assert.deepEqual(citasLiterales('a «una cita larga de prueba» b "otra cita larga entre comillas rectas" c'), ['una cita larga de prueba', 'otra cita larga entre comillas rectas']);
});

test('la posición de la correcta la decide el código (determinista y equilibrada)', () => {
  const a = colocarOpciones({ correcta: 'C', incorrectas: ['x', 'y', 'z'], semilla: 'q1' });
  assert.deepEqual(a, colocarOpciones({ correcta: 'C', incorrectas: ['x', 'y', 'z'], semilla: 'q1' }));
  assert.equal(a.opciones[a.correcta], 'C');
  const pos = new Set(); for (let i = 0; i < 60; i++) pos.add(colocarOpciones({ correcta: 'C', incorrectas: ['x', 'y', 'z'], semilla: 's' + i }).correcta);
  assert.equal(pos.size, 4);
});

test('generarPreguntas: pasa generación + verificación independiente → verificada:true', async () => {
  const { llm } = llmSim();
  const { preguntas, stats } = await generarPreguntas({ llm, articulos: [ART], max: 5 });
  assert.equal(preguntas.length, 1);
  const q = preguntas[0];
  assert.equal(q.verificada, true); assert.equal(q.origen, 'ia');
  assert.equal(q.nivel, derivarNivel(q), 'el nivel lo deriva el pipeline por heurística, no lo decide la IA');
  assert.equal(q.opciones[q.correcta], 'Antes del trámite de audiencia');
  assert.deepEqual(q.fuente, { leyId: ART.leyId, ley: 'Ley 39/2015', articulo: '76' });
  assert.equal(q.verificacion.independiente, true, 'generador y verificador son modelos distintos');
  assert.deepEqual([stats.generadas, stats.verificadas, stats.rechazadas], [1, 1, 0]);
  // la pregunta cabe en un pack válido
  const p = packValido(); p.preguntas = [{ ...q, verificacion: undefined }];
  p.leyes[0].texto = TEXTO; p.leyes[0].id = ART.leyId; p.leyes[0].articulo = '76';
  assert.deepEqual(validatePack(p).errors, []);
});

test('el verificador NO ve la clave: el prompt solo lleva el texto, la pregunta y las 4 opciones', async () => {
  const vistos = [];
  const { llm } = llmSim({ onCall: (body) => { if (body.messages[0].content === SYSTEM_VERIF) vistos.push(body.messages.map((m) => m.content).join('\n')); } });
  await generarPreguntas({ llm, articulos: [ART], max: 1 });
  assert.equal(vistos.length, 1);
  assert.ok(!/justificaci/i.test(vistos[0]) && !/"correcta"|incorrectas/.test(vistos[0]), 'sin justificación ni campo de clave');
  assert.ok(!vistos[0].includes(GEN_BUENA.justificacion), 'el prompt no lleva la justificación del generador');
  assert.match(vistos[0], /A\) .+\nB\) .+\nC\) .+\nD\) .+/);
});

test('rechazos medidos: verificador discrepa / dice «ninguna» / respuesta inválida / cita falsa / duplicadas', async () => {
  const arts = ['1', '2', '3', '4', '5'].map((n) => ({ ...ART, leyId: `BOE-A-2015-10565#a7${n}`, articulo: `7${n}` }));
  let i = 0;
  const modos = ['discrepa', 'ninguna', 'invalido', 'citafalsa', 'duplicadas'];
  const { llm } = llmSim({
    gen: (user) => {
      const modo = modos[Number(/artículo 7(\d)/.exec(user)[1]) - 1];
      const j = { ...GEN_BUENA, enunciado: GEN_BUENA.enunciado + ' (' + modo + ')', justificacion: GEN_BUENA.justificacion.replace('art. 76', /artículo (7\d)/.exec(user)[0].replace('artículo', 'art.')) };
      if (modo === 'citafalsa') j.justificacion = j.justificacion.replace('en cualquier momento del procedimiento', 'cuando les venga bien a los interesados');
      if (modo === 'duplicadas') j.incorrectas = [j.correcta, 'x', 'y'];
      return j;
    },
    verif: (letra, user) => (/\(discrepa\)/.test(user) ? { respuesta: letra === 'A' ? 'B' : 'A' } : /\(ninguna\)/.test(user) ? { respuesta: 'ninguna' } : /\(invalido\)/.test(user) ? { respuesta: 'quizá la tercera' } : { respuesta: letra, fragmento: 'en cualquier momento del procedimiento anterior al trámite de audiencia' })
  });
  const { preguntas, stats } = await generarPreguntas({ llm, articulos: arts, max: 10 });
  assert.equal(preguntas.length, 0, 'ninguna entra en el pack');
  assert.deepEqual(stats.rechazos, { verificador_discrepa: 1, verificador_ninguna: 1, verificador_invalido: 1, cita_no_literal: 1, opciones_duplicadas: 1 });
  assert.equal(stats.rechazadas, 5);
  assert.equal(stats.verificadas, 0);
});

test('presupuesto de llamadas: se detiene limpio con lo ya verificado y NO excede el tope', async () => {
  const arts = ['1', '2', '3', '4'].map((n) => ({ ...ART, leyId: `BOE-A-2015-10565#a7${n}`, articulo: `7${n}`, texto: TEXTO }));
  const sim = llmSim({ maxCalls: 1 + 4, gen: (user) => ({ ...GEN_BUENA, enunciado: GEN_BUENA.enunciado + ' #' + /artículo (7\d)/.exec(user)[1], justificacion: GEN_BUENA.justificacion.replace('art. 76', 'art. ' + /artículo (7\d)/.exec(user)[1]) }) });
  const { preguntas, stats } = await generarPreguntas({ llm: sim.llm, articulos: arts, max: 10 });
  assert.equal(stats.presupuestoAgotado, true);
  assert.equal(preguntas.length, 2, '4 llamadas de chat = 2 preguntas completas (+1 de /models)');
  assert.ok(sim.llm.stats.network <= 5);
});

test('solo se usan modelos :free en OpenRouter y nunca se llama sin clave', async () => {
  const ff = fakeFetch(() => ({ body: JSON.stringify({ choices: [{ message: { content: '{"ok":1}' } }] }) }));
  const llm = createLLM({ cacheDir: tmpDir(), maxCalls: 5, fetchImpl: ff, sleepImpl: noSleep, providers: [{ id: 'openrouter', base: 'http://or', key: 'sk-or-v1-TESTTESTTESTTEST', free: true, minIntervalMs: 0, prefer: ['vendor/modelo-de-pago', 'vendor/modelo:free'], extra: {} }] });
  const r = await llm.chat({ task: 't', user: 'hola', prefs: ['openrouter'] });
  assert.equal(r.model, 'vendor/modelo:free');
  assert.equal(JSON.parse(ff.calls[0].init.body).model, 'vendor/modelo:free');
  const sinClave = createLLM({ cacheDir: tmpDir(), maxCalls: 5, fetchImpl: ff, sleepImpl: noSleep, providers: [] });
  await assert.rejects(() => sinClave.chat({ task: 't', user: 'x' }), /sin proveedor/);
});

test('seleccionarArticulos: filtra por longitud, prioriza los citados por temarios y reparte entre leyes', () => {
  const mk = (n, len) => ({ articulo: String(n), titulo: 't', texto: 'x'.repeat(len) });
  const leyes = [{ ley: 'A', boeId: 'BOE-A-2000-1', articulos: Array.from({ length: 30 }, (_, i) => mk(i + 1, i % 3 === 0 ? 100 : 500)) }, { ley: 'B', boeId: 'BOE-A-2000-2', articulos: Array.from({ length: 30 }, (_, i) => mk(i + 1, 600)) }];
  const citados = new Map([['BOE-A-2000-1#2', { temarioId: 'tem-x', temaN: 3 }]]);
  const sel = seleccionarArticulos({ leyes, citados, max: 6 });
  assert.equal(sel[0].leyId, 'BOE-A-2000-1#a2'); assert.equal(sel[0].temarioId, 'tem-x');
  assert.ok(sel.every((a) => a.texto.length >= 320));
  assert.equal(new Set(sel.map((a) => a.leyId)).size, sel.length, 'sin repetidos');
  assert.ok(new Set(sel.map((a) => a.boeId)).size === 2);
});

test('niveles: reparto determinista entre básico/medio/experto y el prompt lo pide', () => {
  const vistos = new Set(); for (let i = 1; i <= 60; i++) vistos.add(nivelDe(`BOE-A-2015-10565#a${i}`));
  assert.deepEqual([...vistos].sort(), ['basico', 'experto', 'medio']);
  assert.equal(nivelDe('x#a1'), nivelDe('x#a1'));
  assert.match(promptGen({ ...ART, nivel: 'experto' }), /EXPERTA/);
  assert.match(promptGen({ ...ART, nivel: 'basico' }), /BÁSICA/);
});
