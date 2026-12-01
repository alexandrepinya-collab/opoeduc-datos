// Pasada de calidad (6-nov-2026): reparto de posiciones, sesgo de longitud, fechas de reforma, nivel derivado, tope por ley, verificador con cita,
// grupo/puesto/título corto.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createLLM } from '../lib/llm.mjs';
import { generarPreguntas, seleccionarArticulos, repartirPosiciones, reglasDeCalidad, comprobarGenerada, articuloUtil, derivarNivel, interpretarVerificacion, fragmentoLiteral, cifrasDe, cifrasRespaldadas, promptVerif, SYSTEM_GEN, SYSTEM_VERIF } from '../lib/preguntas.mjs';
import { metricasPreguntas } from '../lib/qa.mjs';
import * as CV from '../lib/convocatorias.mjs';
import { validatePack, MAX_PACK_BYTES } from '../validate.mjs';
import { fakeFetch, noSleep, tmpDir, packValido } from './helpers.mjs';

const Q = (i, over = {}) => ({ id: 'q-' + String(i).padStart(12, '0'), oposicionIds: [], temarioId: null, temaN: null, enunciado: `¿Pregunta ${i} sobre algo concreto de la norma?`,
  opciones: [`Opción correcta número ${i}`, `Distractor uno ${i}`, `Distractor dos ${i}`, `Distractor tres ${i}`], correcta: 0, justificacion: 'x', nivel: 'medio', fuente: { leyId: 'BOE-A-2015-10565#a1', ley: 'Ley 39/2015', articulo: '1' }, origen: 'ia', verificada: true, ...over });

test('a) reparto de posiciones: determinista, textos intactos, cada letra entre 18 % y 32 %', () => {
  for (const n of [20, 60, 150]) {
    const antes = Array.from({ length: n }, (_, i) => Q(i + 1));
    const des = repartirPosiciones(antes);
    const m = metricasPreguntas(des).posicionPct;
    for (const l of ['A', 'B', 'C', 'D']) assert.ok(m[l] >= 18 && m[l] <= 32, `n=${n} letra ${l} = ${m[l]} %`);
    des.forEach((q, i) => {
      assert.equal(q.opciones[q.correcta], antes[i].opciones[antes[i].correcta], 'la correcta sigue siendo el mismo texto');
      assert.deepEqual([...q.opciones].sort(), [...antes[i].opciones].sort(), 'mismas 4 opciones');
    });
    assert.deepEqual(repartirPosiciones(antes), des, 'determinista');
  }
  // el orden de los distractores también cambia (no solo la posición de la correcta)
  const des = repartirPosiciones(Array.from({ length: 40 }, (_, i) => Q(i + 1)));
  const ordenes = new Set(des.map((q) => q.opciones.filter((_, i) => i !== q.correcta).map((o) => o.split(' ')[0] + o.split(' ')[1]).join()));
  assert.ok(ordenes.size > 3, 'distractores barajados');
});

test('b) reglas de código: la correcta no puede pasar un 25 % de la mediana de los distractores; sin absurdos ni negaciones triviales', () => {
  const ok = { enunciado: '¿Quién resuelve el recurso de alzada?', correcta: 'El órgano superior jerárquico', incorrectas: ['El órgano que dictó el acto', 'El Consejo de Gobierno local', 'La Secretaría General actual'] };
  assert.equal(reglasDeCalidad(ok), null);
  assert.equal(reglasDeCalidad({ ...ok, correcta: 'El órgano superior jerárquico del que dependa el órgano que dictó el acto impugnado' }), 'correcta_mas_larga');
  assert.equal(reglasDeCalidad({ ...ok, correcta: 'El órgano superior jerárquico (el doble)' , incorrectas: ['El órgano', 'El Consejo', 'La Secretaría'] }), 'correcta_mas_larga');
  assert.equal(reglasDeCalidad({ ...ok, incorrectas: ['Derecho a ser juzgado sin defensa', 'El Consejo de Gobierno local', 'La Secretaría General actual'] }), 'distractor_absurdo');
  assert.equal(reglasDeCalidad({ ...ok, incorrectas: ['Nunca procede recurso alguno', 'El Consejo de Gobierno local', 'La Secretaría General actual'] }), 'distractor_absurdo');
  assert.equal(reglasDeCalidad({ ...ok, incorrectas: ['No lo resuelve ningún órgano', 'El Consejo de Gobierno local', 'La Secretaría General actual'] }), 'negacion_trivial');
  assert.equal(reglasDeCalidad({ ...ok, incorrectas: ['Sí', 'El Consejo de Gobierno local', 'La Secretaría General actual'] }), 'opcion_desproporcionada');
  // la correcta puede ser MÁS CORTA sin problema
  assert.equal(reglasDeCalidad({ ...ok, correcta: 'El jefe', incorrectas: ['El órgano que dictó el acto', 'El Consejo de Gobierno local', 'La Secretaría General actual'] }), 'opcion_desproporcionada');
  const art = { articulo: '5', texto: 'El órgano superior jerárquico resolverá el recurso de alzada interpuesto contra el acto del órgano inferior en el plazo de tres meses.' };
  const gen = { ...ok, correcta: 'El órgano superior jerárquico del que dependa el órgano que dictó el acto impugnado', justificacion: 'El art. 5 establece que «El órgano superior jerárquico resolverá el recurso de alzada interpuesto contra el acto del órgano inferior».' };
  assert.equal(comprobarGenerada(gen, art).motivo, 'correcta_mas_larga');
});

test('b) cuota: entre las aceptadas la «correcta más larga» queda ≤ 40 % aunque el generador la ponga casi siempre larga', async () => {
  const TEXTO = 'Los interesados podrán, en cualquier momento del procedimiento anterior al trámite de audiencia, aducir alegaciones y aportar documentos u otros elementos de juicio, que serán tenidos en cuenta.';
  const N = 60;
  const arts = Array.from({ length: N }, (_, i) => ({ leyId: `BOE-A-2015-10565#a${i + 1}`, ley: 'Ley 39/2015', boeId: 'BOE-A-2015-10565', articulo: String(i + 1), titulo: 't', texto: TEXTO }));
  const ff = fakeFetch((url, init) => {
    if (url.endsWith('/models')) return { body: JSON.stringify({ data: [{ id: 'ma' }, { id: 'mb' }] }) };
    const body = JSON.parse(init.body); const user = body.messages[1].content; const sys = body.messages[0].content;
    const n = Number(/artículo (\d+)/.exec(user)[1]);
    const larga = n % 5 !== 0; // 80 % de los candidatos traen la correcta la más larga (aunque dentro del 25 %)
    const incorrectas = [`Solo después de la resolución n${n}`, `Únicamente tras el recurso final ${n}`, `Solo a petición del instructor ${n}`];
    const maxD = Math.max(...incorrectas.map((x) => x.length));
    const correcta = larga ? 'Antes del trámite'.padEnd(maxD + 2, 'z') : 'Antes del trámite'.padEnd(maxD - 3, 'z');
    let out;
    if (sys === SYSTEM_GEN) out = { enunciado: `¿Cuándo pueden los interesados aducir alegaciones (caso ${n})?`, correcta, incorrectas, justificacion: `El art. ${n} permite alegar «en cualquier momento del procedimiento anterior al trámite de audiencia».`, nivel: 'medio' };
    else { const letra = 'ABCD'[[...body.messages[1].content.matchAll(/^([A-D])\) (.+)$/gm)].findIndex((m) => m[2] === correcta)]; out = { respuesta: letra, fragmento: 'en cualquier momento del procedimiento anterior al trámite de audiencia' }; }
    return { body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }) };
  });
  const llm = createLLM({ cacheDir: tmpDir(), maxCalls: 400, providers: [{ id: 'groq', base: 'http://s', key: 'gsk_TESTTESTTESTTESTTEST', free: false, minIntervalMs: 0, prefer: ['ma', 'mb'], extra: {} }], fetchImpl: ff, sleepImpl: noSleep });
  const { preguntas, stats } = await generarPreguntas({ llm, articulos: arts, max: 24, maxPorLey: 50 });
  assert.ok(preguntas.length >= 12, 'hay suficientes aceptadas: ' + preguntas.length);
  const m = metricasPreguntas(repartirPosiciones(preguntas));
  assert.ok(m.correctaMasLargaPct <= 40, `correcta = la más larga: ${m.correctaMasLargaPct} %`);
  assert.ok(stats.rechazos.cuota_correcta_mas_larga > 0, 'la cuota rechazó casos');
});

test('c) fechas de reforma / «última actualización» / transitorias: se filtran por regla (enunciado y artículo de origen)', () => {
  const base = { correcta: 'Antes del trámite de audiencia', incorrectas: ['Solo después de la resolución', 'Únicamente en el recurso de alzada', 'Solo a petición del instructor'] };
  for (const e of ['¿A partir de qué fecha los Secretarios de Estado actúan bajo la dirección del Presidente, según la última actualización?', '¿Cuándo entra en vigor la reforma del apartado 2 del artículo?', '¿Qué dispone la disposición transitoria primera sobre los procedimientos en curso?', '¿Desde qué fecha rige el nuevo régimen de silencio?']) {
    assert.equal(reglasDeCalidad({ enunciado: e, ...base }), 'fecha_reforma', e);
  }
  assert.equal(reglasDeCalidad({ enunciado: '¿Qué órgano resuelve?', correcta: '1 de octubre de 2015', incorrectas: ['2 de octubre de 2016', '1 de octubre de 2016', '2 de octubre de 2015'] }), 'fecha_reforma', 'opciones que son fechas completas');
  assert.equal(reglasDeCalidad({ enunciado: '¿Qué plazo tiene el interesado para alegar?', ...base }), null);
  assert.equal(articuloUtil('Texto normal del artículo.\nTéngase en cuenta que esta última actualización entra en vigor el 2 de octubre de 2016.'), false);
  assert.equal(articuloUtil('Redacción anterior: "1. Texto."'), false);
  assert.equal(articuloUtil('Los interesados podrán aducir alegaciones en cualquier momento del procedimiento.'), true);
  const leyes = [{ ley: 'L', boeId: 'BOE-A-2000-1', articulos: [{ articulo: '1', titulo: '', texto: 'Téngase en cuenta que entra en vigor el 2 de octubre de 2016. ' + 'x'.repeat(400) }, { articulo: '2', titulo: '', texto: 'Texto sano y normal. ' + 'x'.repeat(400) }] }];
  assert.deepEqual(seleccionarArticulos({ leyes, max: 5 }).map((a) => a.articulo), ['2']);
});

test('d) selección: ≤ N por ley, leyes más frecuentes en temarios primero, entrelazadas', () => {
  const mk = (id, n) => ({ ley: id, boeId: id, nucleo: false, articulos: Array.from({ length: n }, (_, i) => ({ articulo: String(i + 1), titulo: '', texto: 'Texto del artículo ' + (i + 1) + ' ' + 'y'.repeat(400) })) });
  const leyes = [mk('BOE-A-2000-1', 80), mk('BOE-A-2000-2', 80), mk('BOE-A-2000-3', 80)];
  const sel = seleccionarArticulos({ leyes, max: 30, maxPorLey: 12, frecuencia: new Map([['BOE-A-2000-3', 9], ['BOE-A-2000-2', 4], ['BOE-A-2000-1', 1]]) });
  assert.deepEqual(sel.slice(0, 3).map((a) => a.boeId), ['BOE-A-2000-3', 'BOE-A-2000-2', 'BOE-A-2000-1'], 'prioridad por frecuencia, una de cada ley por ronda');
  assert.ok(sel.length <= 3 * 48);
});

test('d) tope por ley en la generación (maxPorLey)', async () => {
  const TEXTO = 'Los interesados podrán, en cualquier momento del procedimiento anterior al trámite de audiencia, aducir alegaciones y aportar documentos u otros elementos de juicio.';
  const arts = Array.from({ length: 12 }, (_, i) => ({ leyId: `BOE-A-2015-10565#a${i + 1}`, ley: 'Ley 39/2015', boeId: 'BOE-A-2015-10565', articulo: String(i + 1), titulo: '', texto: TEXTO }));
  let llamadas = 0;
  const ff = fakeFetch((url, init) => {
    if (url.endsWith('/models')) return { body: JSON.stringify({ data: [{ id: 'ma' }, { id: 'mb' }] }) };
    llamadas++;
    const body = JSON.parse(init.body); const user = body.messages[1].content; const n = Number((/artículo (\d+)/.exec(user) || [])[1]);
    const g = { enunciado: `¿Cuándo pueden alegar los interesados (caso ${n})?`, correcta: 'Antes del trámite', incorrectas: ['Solo tras la resolución final', 'Únicamente en el recurso', 'Solo con abogado colegiado'], justificacion: `El art. ${n} permite alegar «en cualquier momento del procedimiento anterior al trámite de audiencia».`, nivel: 'medio' };
    const out = body.messages[0].content === SYSTEM_GEN ? g : { respuesta: 'ABCD'[[...user.matchAll(/^([A-D])\) (.+)$/gm)].findIndex((m) => m[2] === g.correcta)], fragmento: 'en cualquier momento del procedimiento anterior al trámite de audiencia' };
    return { body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(out) } }] }) };
  });
  const llm = createLLM({ cacheDir: tmpDir(), maxCalls: 100, providers: [{ id: 'groq', base: 'http://s', key: 'gsk_TESTTESTTESTTESTTEST', free: false, minIntervalMs: 0, prefer: ['ma', 'mb'], extra: {} }], fetchImpl: ff, sleepImpl: noSleep });
  const { preguntas } = await generarPreguntas({ llm, articulos: arts, max: 50, maxPorLey: 5 });
  assert.equal(preguntas.length, 5);
});

test('5) nivel derivado por heurística (no se fía de la etiqueta del LLM)', () => {
  // CE art. 1: pregunta directa, opciones cortas y distintas → básico (antes salía «experto» por la etiqueta del LLM)
  assert.equal(derivarNivel({ enunciado: '¿Cuál es la forma política del Estado español?', opciones: ['La Monarquía parlamentaria', 'La República presidencialista', 'El Estado federal', 'La Monarquía absoluta'], correcta: 0 }), 'basico');
  // plazos + excepción + opciones casi iguales → experto
  assert.equal(derivarNivel({ enunciado: 'Salvo que una norma con rango de ley disponga otra cosa, ¿qué plazo máximo tiene la Administración para resolver y notificar?', opciones: ['Tres meses desde la fecha de entrada en el registro', 'Seis meses desde la fecha de entrada en el registro', 'Tres meses desde la fecha de iniciación del procedimiento', 'Seis meses desde la fecha de iniciación del procedimiento'], correcta: 0 }), 'experto');
  assert.equal(derivarNivel({ enunciado: '¿Qué órgano resuelve el recurso de alzada en el plazo de tres meses?', opciones: ['El superior jerárquico del órgano', 'El Consejo de Ministros', 'La Secretaría General', 'El Defensor del Pueblo'], correcta: 0 }), 'basico', 'un solo rasgo (plazo) → básico');
  assert.equal(derivarNivel({ enunciado: '¿Qué plazo tiene el interesado para presentar alegaciones en el procedimiento?', opciones: ['Un plazo de diez días hábiles', 'Un plazo de quince días hábiles', 'Un plazo de veinte días hábiles', 'Un plazo de treinta días hábiles'], correcta: 0 }), 'medio', 'plazo + opciones muy parecidas → medio');
  const niveles = ['basico', 'medio', 'experto'];
  assert.ok(niveles.includes(derivarNivel({ enunciado: 'x'.repeat(200), opciones: ['a'.repeat(100), 'b', 'c', 'd'], correcta: 0 })));
});

test('e) verificador con cita: la elección solo vale si el fragmento citado es LITERAL del texto', () => {
  const TEXTO = 'El silencio tendrá efecto desestimatorio en los procedimientos relativos al ejercicio del derecho de petición, a que se refiere el artículo 29 de la Constitución.';
  assert.equal(fragmentoLiteral('efecto desestimatorio en los procedimientos relativos al ejercicio del derecho de petición', TEXTO), true);
  assert.equal(fragmentoLiteral('el silencio siempre tiene efecto positivo en cualquier procedimiento', TEXTO), false);
  assert.equal(fragmentoLiteral('silencio', TEXTO), false, 'demasiado corto');
  assert.deepEqual(interpretarVerificacion({ respuesta: 'B', fragmento: 'efecto desestimatorio en los procedimientos relativos' }, TEXTO), { idx: 1, ninguna: false, fragmentoOk: true, cifrasNoRespaldadas: false });
  assert.equal(interpretarVerificacion({ respuesta: 'B', fragmento: 'inventado que no está en el texto legal' }, TEXTO).fragmentoOk, false);
  assert.equal(interpretarVerificacion({ respuesta: 'ninguna', fragmento: '' }, TEXTO).ninguna, true);
  assert.equal(interpretarVerificacion({ respuesta: 'B' }, TEXTO, 'base').fragmentoOk, true, 'en modo base no se pide cita');
  assert.match(promptVerif({ ley: 'L', articulo: '1', texto: TEXTO, enunciado: '¿?', opciones: ['a', 'b', 'c', 'd'], modo: 'fragmento' }), /fragmento/);
  assert.ok(!/fragmento/.test(promptVerif({ ley: 'L', articulo: '1', texto: TEXTO, enunciado: '¿?', opciones: ['a', 'b', 'c', 'd'] })), 'el prompt base no cambia');
});

test('e) control negativo real: «30 días» con una cita que solo habla de «15 días» NO se aprueba (las cifras de la opción deben estar en la cita)', () => {
  const texto = '3. La cuenta general será expuesta al público por plazo de 15 días durante los cuales los interesados podrán examinarla y presentar reclamaciones.';
  const frag = 'será expuesta al público por plazo de 15 días durante los cuales los interesados podrán examinarla';
  assert.deepEqual([...cifrasDe('Por un plazo de quince días y 2 meses')].sort((a, b) => a - b), [2, 15]);
  assert.equal(cifrasRespaldadas('Por un plazo de 15 días', frag), true);
  assert.equal(cifrasRespaldadas('Por un plazo de quince días', frag), true, 'palabra = cifra');
  assert.equal(cifrasRespaldadas('Por un plazo de 30 días', frag), false);
  assert.equal(cifrasRespaldadas('El Pleno de la corporación', frag), true, 'sin cifras en la opción no se exige nada');
  const opciones = ['Por un plazo de 10 días', 'Por un plazo de 20 días', 'Por un plazo de 30 días', 'Por un plazo de 15 días'];
  const falsa = interpretarVerificacion({ respuesta: 'C', fragmento: frag }, texto, 'fragmento', opciones);
  assert.equal(falsa.fragmentoOk, false); assert.equal(falsa.cifrasNoRespaldadas, true);
  assert.equal(interpretarVerificacion({ respuesta: 'D', fragmento: frag }, texto, 'fragmento', opciones).fragmentoOk, true);
});

test('g) grupo: castellano y catalán, mayúsculas/minúsculas, título/notas, escala; y no inventa con grupos mezclados', () => {
  const t = "Bases reguladores del procés de selecció per a la provisió en propietat d'una plaça d'oficial de policia de la plantilla de l'Ajuntament de Ferreries, d'escala administració especial, subescala serveis especials, classes policia local, subgrup C1, mitjançant el sistema de concurs-oposició, per promoció interna";
  assert.equal(CV.extraerGrupo('', { titulo: t }), 'C1', 'caso BOIB-2026-11062 (Ferreries)');
  assert.equal(CV.extraerGrupo('', { titulo: 'plaça de tècnic/a, SUBGRUP a1' }), 'A1');
  assert.equal(CV.extraerGrupo('pertenecientes al Grupo A, Subgrupo A2.'), 'A2');
  assert.equal(CV.extraerGrupo('', { titulo: 'Publicació de la convocatòria i bases plaça informador turístic C1 (OPO 2024)' }), 'C1');
  assert.equal(CV.extraerGrupo('Agrupaciones profesionales (AP), personal subalterno'), 'E');
  assert.equal(CV.extraerGrupo('', { titulo: 'grupo E' }), 'E');
  assert.equal(CV.extraerGrupo('', { titulo: 'plazas de subgrupo A1 y de subgrupo A2' }), null, 'mezclado → null');
  // derivación por escala (marcada)
  const r = CV.extraerGrupo('pertenecientes a la escala de Administración General, subescala Administrativa, por el sistema de concurso-oposición', { detalle: true });
  assert.deepEqual(r, { grupo: 'C1', por: 'escala' });
  assert.equal(CV.extraerGrupo("escala d'administració general, subescala auxiliar"), 'C2');
  assert.equal(CV.extraerGrupo('escala de Administración Especial, subescala Técnica y clase Media'), 'A2');
  assert.equal(CV.extraerGrupo('escala de Administración Especial, subescala Servicios especiales y clase Policía Local'), null, 'sin regla fiable → null');
  assert.equal(CV.extraerGrupo('Una plaza de Administrativo, escala de Administración General, subescala Administrativa, y otra de Auxiliar, escala de Administración General, subescala Auxiliar.'), null, 'dos grupos distintos');
  assert.deepEqual(CV.extraerGrupo('Grupo A, Subgrupo A1.', { detalle: true }), { grupo: 'A1', por: 'texto' });
});

test('puesto (nombre corto de la plaza): del anuncio, de las notas, del título; nunca inventado', () => {
  const par = (...t) => t.map((txt) => ({ cls: 'p', txt }));
  assert.equal(CV.extraerPuesto({ titulo: 'Resolución…, del Ayuntamiento de Ferreries (Illes Balears), referente a la convocatoria para proveer una plaza.', notas: [], parrafos: par('En el «BOIB»… se han publicado las bases que han de regir la convocatoria para proveer:', 'Una plaza de Oficial de policía local, perteneciente a la escala de Administración Especial, subescala Servicios especiales, por el sistema de concurso-oposición, en turno libre.') }).puesto, 'Oficial de policía local');
  assert.equal(CV.extraerPuesto({ titulo: 'T', notas: ['Turno libre: Administrativo/a 3 plazas'], parrafos: par('Texto sin la plaza descrita en forma estándar') }).puesto, 'Administrativo/a', 'de las notas del BOE (literal)');
  assert.equal(CV.extraerPuesto({ titulo: 'Resolución…, por la que se convoca algo', notas: [], parrafos: par('Texto cualquiera sin nombre de plaza.') }).puesto, null);
  assert.equal(CV.extraerPuesto({ titulo: 'Resolución…, referente a la convocatoria', notas: ['Turno libre: Peón/Peona 2 plazas. Auxiliar administrativo/a 1 plaza.'], parrafos: [] }).puesto, 'Peón/Peona / Auxiliar administrativo/a');
  assert.equal(CV.extraerPuesto({ titulo: 'Resolución de 28 de octubre de 2026, de la Subsecretaría, por la que se convoca proceso selectivo para ingreso, por el sistema general de acceso libre, en el Cuerpo de Ingenieros Navales.', notas: [], parrafos: [] }).puesto, 'Cuerpo de Ingenieros Navales');
  assert.equal(CV.extraerPuesto({ titulo: "Bases reguladores del procés de selecció per a la provisió en propietat d'una plaça d'oficial de policia de la plantilla de l'Ajuntament de Ferreries, d'escala administració especial, subgrup C1" }).puesto, 'Oficial de policia');
  assert.equal(CV.extraerPuesto({ titulo: 'Convocatòria per cobrir cinc places vacants d’educador/a infantil, personal laboral fix, per torn lliure' }).puesto, 'Educador/a infantil');
  assert.equal(CV.extraerPuesto({ titulo: "Convocatòria per cobrir una plaça de personal laboral fix de la categoria d'administratiu/iva, pel torn lliure" }).puesto, 'Administratiu/iva');
  assert.equal(CV.extraerPuesto({ titulo: 'Procés de selecció de personal mitjançant concurs oposició, per al grup professional 3: Encarregat/da de departament (3/2026)' }).puesto, 'Encarregat/da de departament');
  const r = CV.extraerPuesto({ titulo: 'Resolución…, referente a la convocatoria para proveer una plaza.', notas: ['Rectificación de las bases en: BOIB núm. 60'], parrafos: par('Se ha publicado anuncio de rectificación de dichas bases.') });
  assert.deepEqual([r.puesto, r.motivo], [null, 'rectificacion_de_bases_sin_detalle_de_plaza']);
  assert.equal(CV.extraerPuesto({ titulo: 'Bases específiques per cobrir les places vacants de personal funcionari corresponent a l\'oferta pública de l\'Ajuntament de Calvià' }).motivo, 'oferta_con_varias_plazas_sin_detallar');
  assert.equal(CV.extraerPuesto({ titulo: 'Resolución…, de la Universidad Autónoma de Madrid, por la que se convocan pruebas selectivas para ingreso, por el sistema general de acceso libre, en la Escala de Técnicos Superiores.' }).puesto, 'Escala de Técnicos Superiores');
  assert.equal(CV.extraerPuesto({ titulo: 'Resolución…, de las Cortes Generales, por la que se convoca oposición para el Cuerpo de Ujieres de las Cortes Generales, por los turnos libre y discapacidad.' }).puesto, 'Cuerpo de Ujieres de las Cortes Generales');
  assert.equal(CV.extraerPuesto({ titulo: 'Resolución…, de la Subsecretaría, por la que se convoca proceso selectivo para ingreso, en la Escala de Titulados de Escuelas Técnicas de Grado Medio de Organismos del Ministerio de Transportes.' }).puesto, 'Escala de Titulados de Escuelas Técnicas de Grado Medio');
  assert.equal(CV.esAnulacion(par('Se deja sin efecto el anuncio publicado, mediante Resolución de 27 de marzo, en el «BOE».', 'Es Castell, 15 de abril.')), true);
  assert.equal(CV.esAnulacion(par('En el «BOIB»… se han publicado las bases que han de regir la convocatoria para proveer:')), false);
});

test('tituloCorto: ≤ 90 car., legible, construido por código; sin puesto → «convocatoria (ver bases)»', () => {
  assert.equal(CV.tituloCorto({ organismo: 'Ayuntamiento de Ferreries', puesto: 'Oficial de policía local', plazas: 1 }), 'Ayuntamiento de Ferreries · Oficial de policía local (1 plaza)');
  assert.equal(CV.tituloCorto({ organismo: 'Ayuntamiento de Inca', puesto: 'Peón de brigada', plazas: 6 }), 'Ayuntamiento de Inca · Peón de brigada (6 plazas)');
  assert.equal(CV.tituloCorto({ organismo: 'Ayuntamiento de Inca', puesto: 'Peón de brigada', plazas: null }), 'Ayuntamiento de Inca · Peón de brigada');
  assert.equal(CV.tituloCorto({ organismo: 'Ayuntamiento de Inca', puesto: null, plazas: 3 }), 'Ayuntamiento de Inca · convocatoria (ver bases)');
  const largo = CV.tituloCorto({ organismo: 'Dirección de la Agencia Estatal Boletín Oficial del Estado, Ministerio de la Presidencia, Justicia y Relaciones con las Cortes', puesto: 'Oficial/Oficiala Tercera de Oficios Auxiliares en la Secretaría General', plazas: 2 });
  assert.ok(largo.length <= 90, largo.length + ' ' + largo);
  assert.match(largo, /Oficial\/Oficiala/);
  const medio = CV.tituloCorto({ organismo: 'Consejo Insular de Mallorca', puesto: 'Técnico/a Medio de Sistemas de Telecomunicaciones e Informáticos', plazas: 1 });
  assert.ok(medio.startsWith('Consejo Insular de Mallorca · Técnico/a Medio de Sistemas') && medio.length <= 90, medio);
  assert.equal(CV.extraerPuesto({ titulo: 'Bases convocatòria 2 places de peó i 1 plaça d’operari de manteniment com a personal laboral fix' }).puesto, 'Peó');
  for (const org of ['A'.repeat(200), 'Org']) for (const pu of [null, 'P'.repeat(200).slice(0, 90), 'Corto']) assert.ok(CV.tituloCorto({ organismo: org, puesto: pu, plazas: 12 }).length <= 90);
});

test('título corto de la AGE: «Ministerio de Hacienda» tal cual; los largos sin «Ministerio de…» y recortados', () => {
  assert.equal(CV.orgEstadoCorto('Ministerio de Hacienda'), 'Ministerio de Hacienda');
  assert.ok(CV.orgEstadoCorto('Ministerio para la Transición Ecológica y el Reto Demográfico').startsWith('Transición Ecológica y el') && CV.orgEstadoCorto('Ministerio para la Transición Ecológica y el Reto Demográfico').length <= 30);
  assert.ok(CV.orgEstadoCorto('Ministerio de la Presidencia, Justicia y Relaciones con las Cortes').length <= 30);
  assert.ok(CV.tituloCorto({ organismo: CV.orgEstadoCorto('Ministerio de la Presidencia, Justicia y Relaciones con las Cortes'), puesto: 'Oficial/Oficiala Tercera de Oficios Auxiliares', plazas: 2 }).length <= 90);
});

test('f) tope de tamaño: 16 MB en el contrato (24-nov-2026); campos opcionales nuevos validados', () => {
  assert.equal(MAX_PACK_BYTES, 16 * 1024 * 1024);
  const p = packValido(); p.leyes[0].texto = 'x'.repeat(7 * 1024 * 1024);
  assert.equal(validatePack(p).ok, true, 'un pack de 7 MB ya es válido');
  p.leyes[0].texto = 'x'.repeat(16 * 1024 * 1024 + 10);
  assert.equal(validatePack(p).ok, false);
  const q = packValido();
  q.oposiciones[0].puesto = 'Oficial de policía local'; q.oposiciones[0].tituloCorto = 'Ayuntamiento de Palma · Oficial de policía local (3 plazas)'; q.oposiciones[1].puesto = null; q.oposiciones[1].tituloCorto = 'Ministerio · convocatoria (ver bases)'; q.oposiciones[1].grupoPor = 'escala';
  assert.deepEqual(validatePack(q).errors, []);
  for (const [campo, valor] of [['puesto', 5], ['puesto', 'x'.repeat(91)], ['tituloCorto', 'x'.repeat(91)], ['tituloCorto', ''], ['tituloCorto', 7], ['grupoPor', 'otro']]) {
    const m = packValido(); m.oposiciones[0][campo] = valor; assert.equal(validatePack(m).ok, false, `${campo}=${String(valor).slice(0, 10)}`);
  }
});

test('verificador: misma cifra con otra unidad, tipo de día, un año o porcentaje distinto NO equivale a una cita real',()=>{
  const frag='El plazo será de tres meses y de quince días hábiles, con un mínimo de catorce años y cincuenta por ciento.';
  for(const q of ['3 meses','15 días hábiles','14 años','50%'])assert.equal(cifrasRespaldadas(q,frag),true,q);
  for(const q of ['3 días','15 días naturales','un año','16 años','5%'])assert.equal(cifrasRespaldadas(q,frag),false,q);
  for(const respuesta of ['Ambas','A o B','B y C','NINGUNA salvo A'])assert.equal(interpretarVerificacion({respuesta,fragmento:frag},frag).invalido,true,respuesta);
});

test('verificador: una cita de cinco palabras no satisface el mínimo de seis solicitado',()=>{
  assert.equal(fragmentoLiteral('el silencio tendrá efecto desestimatorio','el silencio tendrá efecto desestimatorio'),false);
  assert.equal(cifrasRespaldadas('30 días','Texto introductorio. '.repeat(100)+' El plazo es de treinta días.'),true,'el verificador no recorta su cita a 1200 caracteres');
});
