import test from 'node:test';
import assert from 'node:assert/strict';
import { detallarDocumento, ensamblarPack, organismoDe, propio } from '../lib/etapas.mjs';
import { parseDocumentoXml } from '../sources/boe.mjs';
import { clasificarAmbito } from '../lib/convocatorias.mjs';
import { validatePack, validateLeyesPack } from '../validate.mjs';
import { fixture } from './helpers.mjs';

const HOY = '2026-11-06';
function candDe(xmlName, extra = {}) {
  const doc = parseDocumentoXml(fixture(xmlName));
  const item = { identificador: doc.meta.identificador, titulo: doc.meta.titulo, fecha: doc.meta.fechaPublicacion, seccion: '2B', departamento: doc.meta.departamento, epigrafe: null, urlPdf: doc.meta.pdf, urlHtml: `https://www.boe.es/diario_boe/txt.php?id=${doc.meta.identificador}`, ...extra };
  const a = clasificarAmbito({ ...item, departamento: item.departamento.toUpperCase() });
  return { doc, cand: { fuente: 'boe', item, ...a } };
}

test('detalle de una convocatoria local del BOE (Palma): campos literales y nada inventado', () => {
  const { doc, cand } = candDe('doc-local-palma.xml');
  const d = detallarDocumento({ cand, doc, hoy: HOY });
  assert.equal(cand.ambito, 'local'); assert.equal(cand.ccaa, 'illes-balears');
  assert.equal(d.plazas, 3);
  assert.equal(d.grupo, null, 'el grupo no aparece → null');
  assert.deepEqual([d.plazoSolicitudes.dias, d.plazoSolicitudes.tipo], [20, 'habiles']);
  assert.equal(d.plazoSolicitudes.hasta, '2026-03-27');
  assert.equal(d.plazoAproximado, true);
  assert.equal(d.estado, 'cerrada');
  assert.match(d.basesEn, /Islas Baleares.*núm\. 170, de 23 de diciembre de 2025/);
  assert.deepEqual(d.temarios, [], 'sin programa en el extracto → sin temario');
  assert.equal(d.area, 'educacion', '«Profesor/a Músico» → educación');
});

test('detalle con programa en las bases: temario verificado', () => {
  const { doc, cand } = candDe('doc-temario-uva.xml');
  const d = detallarDocumento({ cand, doc, hoy: HOY });
  assert.equal(d.temarios.length, 1);
  assert.equal(d.temarios[0].verificado, true);
  assert.ok(d.temarios[0].temas.length >= 10);
  assert.deepEqual([d.plazoSolicitudes.dias, d.plazoSolicitudes.tipo], [20, 'habiles']);
  assert.equal(cand.ambito, 'ccaa'); // universidad sin comunidad conocida en el título del fixture (se descartaría de un pack autonómico si no es la suya)
});

test('detalle sin documento descargable → todo null/desconocido (no se inventa)', () => {
  const { cand } = candDe('doc-local-palma.xml');
  const d = detallarDocumento({ cand, doc: null, hoy: HOY });
  assert.equal(d.sinDocumento, true);
  assert.deepEqual([d.grupo, d.estado, d.plazoSolicitudes.hasta], [null, 'desconocido', null]);
  assert.equal(d.plazas, null, 'varias plazas y sin documento → no se adivina el número');
});

test('el plazo que cuenta desde otro boletín no se convierte en fecha límite', () => {
  const { cand } = candDe('doc-local-palma.xml');
  const doc = { texto: 'El plazo de presentación de solicitudes será de veinte días naturales a contar desde el siguiente al de la publicación del anuncio en el Boletín Oficial de la Provincia.', notas: [], parrafos: [] };
  const d = detallarDocumento({ cand, doc, hoy: HOY });
  assert.deepEqual([d.plazoSolicitudes.dias, d.plazoSolicitudes.hasta, d.estado], [20, null, 'desconocido']);
});

test('organismo desde el título', () => {
  assert.equal(organismoDe({ titulo: 'Resolución de 12 de enero de 2026, del Consejo Insular de Formentera (Illes Balears), referente a la convocatoria', departamento: 'ADMINISTRACIÓN LOCAL' }), 'Consejo Insular de Formentera');
  assert.equal(organismoDe({ titulo: 'Orden PJC/1/2026, de 1 de enero, por la que se convoca', departamento: 'MINISTERIO DE HACIENDA' }), 'Ministerio de Hacienda');
  assert.equal(organismoDe({ titulo: 'Resolución de 28 de octubre de 2026, de la Subsecretaría, por la que se convoca proceso selectivo', departamento: 'MINISTERIO DE HACIENDA' }), 'Subsecretaría, Ministerio de Hacienda');
  assert.equal(organismoDe({ titulo: 'Resolución de 9 de enero de 2026, de la Gerencia del Instituto Nacional de Gestión Sanitaria, por la que se convoca', departamento: 'MINISTERIO DE SANIDAD' }), 'Gerencia del Instituto Nacional de Gestión Sanitaria, Ministerio de Sanidad');
  assert.equal(organismoDe({ titulo: 'Bases…', fuenteId: 'boib', organismoBoib: "AJUNTAMENT D'ALCÚDIA", departamento: "AJUNTAMENT D'ALCÚDIA" }), "Ajuntament d'Alcúdia");
  assert.equal(propio('MINISTERIO DE ASUNTOS EXTERIORES, UNIÓN EUROPEA Y COOPERACIÓN'), 'Ministerio de Asuntos Exteriores, Unión Europea y Cooperación');
  assert.equal(propio('UNIVERSITAT DE LES ILLES BALEARS'), 'Universitat de les Illes Balears');
});

function datosSinteticos() {
  const mkItem = (id, titulo, fecha, extra = {}) => ({ identificador: id, titulo, fecha, seccion: '2B', departamento: 'ADMINISTRACIÓN LOCAL', epigrafe: null, urlPdf: null, urlHtml: 'https://x/' + id, ...extra });
  const boe = mkItem('BOE-A-2026-4711', 'Resolución de 19 de febrero de 2026, del Ayuntamiento de Palma (Illes Balears), referente a la convocatoria para proveer varias plazas.', '2026-02-28');
  const boibBases = mkItem('BOIB-2025-9000', 'Bases de la convocatòria de tres places de professor/a músic', '2025-12-23', { fuenteId: 'boib', organismoBoib: 'AJUNTAMENT DE PALMA', departamento: 'AJUNTAMENT DE PALMA' });
  const boibSuelta = mkItem('BOIB-2026-9500', 'Bases de la convocatòria d’una plaça d’arquitecte', '2026-05-02', { fuenteId: 'boib', organismoBoib: "AJUNTAMENT D'INCA", departamento: "AJUNTAMENT D'INCA" });
  const est = mkItem('BOE-A-2026-85', 'Orden…, por la que se convoca proceso selectivo en el Cuerpo de Gestión Procesal', '2026-01-02', { departamento: 'MINISTERIO DE LA PRESIDENCIA, JUSTICIA Y RELACIONES CON LAS CORTES', epigrafe: 'Cuerpo de Gestión Procesal y Administrativa de la Administración de Justicia' });
  const cl = { candidatas: [
    { fuente: 'boe', item: boe, ambito: 'local', ccaa: 'illes-balears', provincia: 'Illes Balears' },
    { fuente: 'boib', item: boibBases, ambito: 'local', ccaa: 'illes-balears', provincia: 'Illes Balears' },
    { fuente: 'boib', item: boibSuelta, ambito: 'local', ccaa: 'illes-balears', provincia: 'Illes Balears' },
    { fuente: 'boe', item: est, ambito: 'estado', ccaa: null, provincia: null }
  ], stats: {} };
  const det = {
    'BOE-A-2026-4711': { id: 'BOE-A-2026-4711', plazas: 3, grupo: null, plazoSolicitudes: { dias: 20, tipo: 'habiles', hasta: '2026-03-27' }, plazoAproximado: true, estado: 'cerrada', area: 'educacion', areaPor: 'regla', basesEn: 'BOIB núm. 170, de 23 de diciembre de 2025', notas: [], temarios: [], temariosBoib: [] },
    'BOIB-2025-9000': { id: 'BOIB-2025-9000', plazas: null, grupo: null, plazoSolicitudes: { dias: null, tipo: null, hasta: null }, estado: 'desconocido', area: 'educacion', areaPor: 'regla', notas: [], temarios: [] },
    'BOIB-2026-9500': { id: 'BOIB-2026-9500', plazas: 1, grupo: 'A1', plazoSolicitudes: { dias: null, tipo: null, hasta: null }, estado: 'desconocido', area: null, areaPor: null, notas: [], temarios: [] },
    'BOE-A-2026-85': { id: 'BOE-A-2026-85', plazas: 363, grupo: null, plazoSolicitudes: { dias: 20, tipo: 'habiles', hasta: '2026-02-02' }, estado: 'cerrada', area: 'justicia', areaPor: 'regla', notas: [], temarios: [] }
  };
  const detalle = { detalles: det, vinculos: { 'BOE-A-2026-4711': { boibId: 'BOIB-2025-9000', url: 'https://x/bases', titulo: 'Bases' } }, stats: {} };
  const temas = [{ n: 1, titulo: 'La Ley 39/2015', bloque: null, leyes: [{ ley: 'Ley 39/2015', boeId: 'BOE-A-2015-10565', arts: ['76'] }] }];
  const temarios = { temarios: [{ id: 'tem-xyz', oposicionIds: ['BOE-A-2026-4711', 'BOE-A-2026-85', 'BOE-A-9999-9'], fuente: { identificador: 'BOIB-2025-9000', extraidoPorIA: false, verificado: true }, temas }], opoTemarios: { 'BOE-A-2026-4711': ['tem-xyz'], 'BOE-A-2026-85': ['tem-xyz'] } };
  const art = (n, len) => ({ bloque: 'a' + n, articulo: String(n), titulo: 'T' + n, texto: 'Texto literal del artículo ' + n + ' ' + 'x'.repeat(len), consolidadoHasta: '20161002' });
  const leyes = { leyes: [{ ley: 'Ley 39/2015', boeId: 'BOE-A-2015-10565', url: 'https://www.boe.es/buscar/act.php?id=BOE-A-2015-10565', nucleo: true, articulos: [art(75, 100), art(76, 100), art(77, 100000)] }] };
  const q = (art, ok = true) => ({ id: 'q-' + String(art).padStart(12, '0'), oposicionIds: [], temarioId: null, temaN: null, enunciado: '¿Pregunta de prueba sobre el artículo?', opciones: ['a', 'b', 'c', 'd'], correcta: 0, justificacion: `El art. ${art} dice «texto literal del artículo ${art} xxxx».`, nivel: 'medio', fuente: { leyId: `BOE-A-2015-10565#a${art}`, ley: 'Ley 39/2015', articulo: String(art) }, origen: 'ia', verificada: ok, verificacion: { generador: 'm1', verificador: 'm2' } });
  const preguntas = { preguntas: [q(76), q(75)] };
  const sumarios = { boe: { errores: [], cobertura: '268 boletines revisados' }, boib: { errores: [], cobertura: '165 boletines del BOIB' } };
  return { sumarios, clasificar: cl, detalle, temarios, leyes, preguntas };
}
const ctx = { ccaa: 'illes-balears', version: '2026.11', desde: '2026-01-01', hasta: '2026-11-06', ahora: '2026-11-06T18:00:00Z', areaIA: { 'BOIB-2026-9500': 'local' }, maxLeyesBytes: 2000 };

test('ensamblarPack: el pack sale válido, sin duplicar las bases del BOIB ya enlazadas, con IA solo donde faltaban reglas', () => {
  const { pack, cobertura, leyesPack } = ensamblarPack(ctx, datosSinteticos());
  // schema 2: la Ley 39/2015 (estatal) va al pack común de leyes y la comunidad lo referencia
  assert.equal(pack.schema, 2);
  assert.deepEqual(pack.leyesComunes, { id: 'leyes-estado', version: '2026.11' });
  assert.deepEqual(validateLeyesPack(leyesPack).errors, []);
  const r = validatePack(pack, { leyesPack });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(pack.oposiciones.map((o) => o.id).sort(), ['BOE-A-2026-4711', 'BOE-A-2026-85', 'BOIB-2026-9500']);
  const palma = pack.oposiciones.find((o) => o.id === 'BOE-A-2026-4711');
  assert.deepEqual(palma.basesBoib, { identificador: 'BOIB-2025-9000', url: 'https://x/bases' });
  assert.equal(palma.temarioId, 'tem-xyz'); assert.equal(palma.plazoSolicitudes.aproximado, true); assert.equal(palma.fuente.id, 'boe');
  const inca = pack.oposiciones.find((o) => o.id === 'BOIB-2026-9500');
  assert.deepEqual([inca.area, inca.areaMetodo, inca.fuente.id, inca.grupo], ['local', 'ia', 'boib', 'A1']);
  assert.deepEqual(pack.temarios[0].oposicionIds, ['BOE-A-2026-4711', 'BOE-A-2026-85'], 'ids ajenos al pack se podan');
  assert.ok(pack.areas.every((a) => pack.oposiciones.some((o) => o.area === a.id)), 'solo áreas con contenido');
  assert.deepEqual(pack.fuentes.map((f) => f.id), ['boe', 'boib']);
  assert.deepEqual([cobertura.boe, cobertura.boletinAutonomico], ['completa', 'parcial']);
  assert.ok(pack.oposiciones[0].publicadoEn >= pack.oposiciones[pack.oposiciones.length - 1].publicadoEn, 'más recientes primero');
});

test('ensamblarPack: las leyes estatales van ENTERAS al pack común; las autonómicas, con presupuesto (citadas/usadas siempre); preguntas sin ley fuera', () => {
  const datos = datosSinteticos();
  const { pack, leyesPack } = ensamblarPack(ctx, datos);
  assert.deepEqual(pack.leyes, [], 'la comunidad no repite leyes estatales');
  const comunes = leyesPack.leyes.map((l) => l.id);
  assert.ok(['75', '76', '77'].every((n) => comunes.includes('BOE-A-2015-10565#a' + n)), 'en el pack común la ley va completa, sin presupuesto');
  assert.equal(pack.preguntas.length, 2);
  assert.ok(pack.preguntas.every((q) => !('verificacion' in q)), 'metadatos internos fuera del pack');
  const dato2 = datosSinteticos();
  dato2.preguntas.preguntas[0].temarioId = 'tem-xyz'; dato2.preguntas.preguntas[0].temaN = 1;
  const r2 = ensamblarPack(ctx, dato2);
  assert.deepEqual(r2.pack.preguntas.find((q) => q.temarioId).oposicionIds, ['BOE-A-2026-4711', 'BOE-A-2026-85'], 'pregunta enlazada a un tema → sus oposiciones');
  assert.deepEqual(validatePack(r2.pack, { leyesPack: r2.leyesPack }).errors, []);
  assert.ok(leyesPack.leyes.every((l) => !/<[a-z]/.test(l.texto)));
  // si la ley de una pregunta no está en ningún pack, la pregunta tampoco (referencia rota = pack inválido)
  datos.preguntas.preguntas.push({ ...datos.preguntas.preguntas[0], id: 'q-aaaaaaaaaaaaaa', fuente: { leyId: 'BOE-A-2015-10565#a999', ley: 'Ley 39/2015', articulo: '999' } });
  const r = ensamblarPack(ctx, datos);
  assert.equal(r.pack.preguntas.length, 2, 'la pregunta con referencia rota se descarta');
  assert.equal(validatePack(r.pack, { leyesPack: r.leyesPack }).ok, true);
  // autonómica (Estatut, ccaa illes-balears): presupuesto de 2 KB → entra lo citado y lo usado por preguntas; el artículo enorme, no
  const d3 = datosSinteticos();
  const art = (n, len) => ({ bloque: 'a' + n, articulo: String(n), titulo: 'T' + n, texto: 'Texto literal del artículo ' + n + ' ' + 'x'.repeat(len), consolidadoHasta: '20070301' });
  d3.leyes.leyes.push({ ley: "Estatut d'Autonomia de les Illes Balears (LO 1/2007)", boeId: 'BOE-A-2007-4233', url: 'https://www.boe.es/buscar/act.php?id=BOE-A-2007-4233', nucleo: true, ccaa: 'illes-balears', articulos: [art(30, 100), art(31, 100), art(32, 100000)] });
  d3.temarios.temarios[0].temas.push({ n: 2, titulo: "L'Estatut", bloque: null, leyes: [{ ley: "Estatut d'Autonomia de les Illes Balears (LO 1/2007)", boeId: 'BOE-A-2007-4233', arts: ['30'] }] });
  const r3 = ensamblarPack(ctx, d3);
  const propias = r3.pack.leyes.map((l) => l.id);
  assert.ok(propias.includes('BOE-A-2007-4233#a30'), 'citado por el temario: entra siempre');
  assert.ok(!propias.includes('BOE-A-2007-4233#a32'), 'el artículo de 100 KB no cabe en el presupuesto de 2 KB');
  assert.ok(!r3.leyesPack.leyes.some((l) => l.boeId === 'BOE-A-2007-4233'), 'las autonómicas no van al pack común');
  assert.deepEqual(validatePack(r3.pack, { leyesPack: r3.leyesPack }).errors, []);
  // sin ninguna ley estatal cargada: no hay pack común ni referencia
  const d4 = datosSinteticos(); d4.leyes.leyes = []; d4.preguntas.preguntas = [];
  const r4 = ensamblarPack(ctx, d4);
  assert.equal(r4.leyesPack, null); assert.equal(r4.pack.leyesComunes, undefined);
});

test('ensamblarPack + seguimiento: el trámite se enlaza con SU convocatoria (código de la orden) y lleva la fecha del examen', async () => {
  const S = await import('../lib/seguimiento.mjs');
  const d = datosSinteticos();
  const est = d.clasificar.candidatas.find((c) => c.item.identificador === 'BOE-A-2026-85').item;
  est.titulo = 'Orden PJC/10/2026, de 2 de enero, por la que se convoca proceso selectivo para ingreso, por el sistema general de acceso libre, en el Cuerpo de Gestión Procesal y Administrativa de la Administración de Justicia.';
  const tram = (id, titulo, fecha, extra = {}) => ({ identificador: id, fuente: 'boe', fecha, titulo, departamento: 'MINISTERIO DE LA PRESIDENCIA, JUSTICIA Y RELACIONES CON LAS CORTES', organismoBoib: null,
    url: `https://www.boe.es/diario_boe/txt.php?id=${id}`, tipos: S.tiposTramite(titulo), ref: S.referenciaConvocatoria(titulo), examen: null, ...extra });
  const t1 = tram('BOE-A-2026-3001', 'Orden PJC/200/2026, de 5 de marzo, por la que se aprueba la relación definitiva de aspirantes admitidos y excluidos y se anuncia la fecha, hora y lugar de celebración del primer ejercicio del proceso selectivo para ingreso en el Cuerpo de Gestión Procesal y Administrativa, convocado por Orden PJC/10/2026, de 2 de enero.', '2026-03-10',
    { examen: { fecha: '2026-04-18', hora: '10:00', lugar: 'Madrid', literal: 'El primer ejercicio se celebrará el día 18 de abril de 2026, a las 10:00 horas, en Madrid.' } });
  // otro ministerio y otro cuerpo, sin referencia que case: no se enlaza con nada
  const t2 = { ...tram('BOE-A-2026-3002', 'Orden HAC/300/2026, de 1 de abril, por la que se aprueba la relación de aprobados en el proceso selectivo del Cuerpo Técnico de Hacienda, convocado por Orden HAC/9/2026, de 2 de enero.', '2026-04-02'), departamento: 'MINISTERIO DE HACIENDA' };
  d.seguimiento = { tramites: [t1, t2] };
  assert.deepEqual(t1.tipos.slice(0, 2), ['admitidos-definitiva', 'fecha-examen']);
  const c2 = { ...ctx, areaIA: { ...ctx.areaIA } };
  const { pack, leyesPack } = ensamblarPack(c2, d);
  assert.deepEqual(validatePack(pack, { leyesPack }).errors, []);
  const o = pack.oposiciones.find((x) => x.id === 'BOE-A-2026-85');
  assert.equal(o.seguimiento.length, 1);
  assert.deepEqual([o.seguimiento[0].identificador, o.seguimiento[0].tipo, o.seguimiento[0].examen.fecha, o.seguimiento[0].examen.hora], ['BOE-A-2026-3001', 'admitidos-definitiva', '2026-04-18', '10:00']);
  assert.ok(pack.oposiciones.filter((x) => x.id !== 'BOE-A-2026-85').every((x) => x.seguimiento === undefined), 'el trámite de Hacienda no se cuelga de ninguna');
  assert.deepEqual([c2.seguimiento.tramites, c2.seguimiento.enlazados, c2.seguimiento.convocatorias, c2.seguimiento.fechasExamen], [2, 1, 1, 1]);
  // sin etapa de seguimiento (work/ antiguo): el pack sale igual, sin el campo
  const sin = ensamblarPack({ ...ctx, areaIA: { ...ctx.areaIA } }, datosSinteticos()).pack;
  assert.ok(sin.oposiciones.every((x) => x.seguimiento === undefined));
});

test('requisitos: limpiarRequisitos deja solo vocabulario del contrato y grupoDeRequisitos (AP→E, sin «B», sin dudas)', async () => {
  const { limpiarRequisitos, grupoDeRequisitos } = await import('../lib/etapas.mjs');
  const r = limpiarRequisitos({ titulacion: ['Grau en Infermeria', 'Diplomatura en Infermeria'], nivelTitulacion: 'grado', grupo: 'A2', grupoPor: 'texto', catalan: 'C1', carnet: ['B', 'ZZ', 'B'],
    edad: { min: 16, max: 99 }, nacionalidad: 'cualquiera', tasa: { euros: 26.523, reducciones: [{ motivo: 'discapacidad', tipo: 'exencion', literal: 'exentas' }, { motivo: 'otro', tipo: 'exencion' }] },
    presentacion: { sede: 'http://inseguro.example', medios: 'electronica' }, literal: { titulacion: 'Grau en Infermeria', catalan: 'nivell C1', carnet: 'permís B', presentacionMedios: 'per via electrònica' }, motivos: { tasa: 'x' } });
  assert.equal(r.titulacion, 'Grau en Infermeria · Diplomatura en Infermeria');
  assert.deepEqual([r.nivelTitulacion, r.catalan, r.carnet, r.edad, r.nacionalidad], ['grado', 'C1', ['B'], { min: 16, max: null }, 'cualquiera']);
  assert.deepEqual(r.tasa, { euros: 26.52, reducciones: [{ motivo: 'discapacidad', tipo: 'exencion', literal: 'exentas' }] });
  assert.deepEqual(r.presentacion, { sede: null, medios: 'electronica' }, 'una sede sin https no entra');
  assert.equal(r.literal.presentacion, 'per via electrònica');
  assert.ok(!('grupo' in r) && !('motivos' in r), 'el grupo va en la convocatoria, no en requisitos');
  assert.equal(limpiarRequisitos({ literal: {} }), null);
  assert.equal(limpiarRequisitos(null), null);
  assert.deepEqual(grupoDeRequisitos({ grupo: 'AP', grupoPor: 'titulacion' }), { grupo: 'E', grupoPor: 'titulacion' });
  assert.deepEqual(grupoDeRequisitos({ grupo: 'C1', grupoPor: 'texto' }), { grupo: 'C1', grupoPor: 'texto' });
  assert.equal(grupoDeRequisitos({ grupo: 'B', grupoPor: 'titulacion' }), null, 'el subgrupo B aún no está en el contrato');
  assert.equal(grupoDeRequisitos({ grupo: 'A1', grupoPor: 'texto', motivos: { grupo: 'varias plazas' } }), null);
  // en el pack: requisitos limpios y grupoPor «titulacion» válido
  const d = datosSinteticos();
  d.detalle.detalles['BOIB-2026-9500'].requisitos = { titulacion: 'títol de grau en arquitectura', nivelTitulacion: 'grado', grupo: null, catalan: 'C1', carnet: null, edad: { min: 16, max: null }, nacionalidad: 'ue', tasa: null,
    presentacion: { sede: 'https://www.inca.cat/seu', medios: 'ambas' }, literal: { titulacion: 'títol de grau en arquitectura', catalan: 'nivell C1' } };
  d.detalle.detalles['BOE-A-2026-85'].grupoPor = 'titulacion'; d.detalle.detalles['BOE-A-2026-85'].grupo = 'C1';
  const { pack, leyesPack } = ensamblarPack({ ...ctx, areaIA: { ...ctx.areaIA } }, d);
  assert.deepEqual(validatePack(pack, { leyesPack }).errors, []);
  const inca = pack.oposiciones.find((o) => o.id === 'BOIB-2026-9500');
  assert.deepEqual([inca.requisitos.catalan, inca.requisitos.presentacion.sede, inca.requisitos.literal.catalan], ['C1', 'https://www.inca.cat/seu', 'nivell C1']);
  assert.equal(pack.oposiciones.find((o) => o.id === 'BOE-A-2026-85').grupoPor, 'titulacion');
});

test('vincularBases: no enlaza con una BOLSA, elige por la PLAZA (también castellano ↔ catalán) y, si hay empate, no enlaza', async () => {
  const { vincularBases } = await import('../lib/etapas.mjs');
  const basesEn = '«Boletín Oficial de Islas Baleares» núm. 58, de 7 de mayo de 2026';
  const cand = (puesto) => ({ fuente: 'boe', ambito: 'local', item: { identificador: 'BOE-A-2026-15158', titulo: 'Resolución de 2 de junio de 2026, del Consejo Insular de Ibiza (Illes Balears), referente a la convocatoria para proveer varias plazas.', departamento: 'ADMINISTRACIÓN LOCAL', fecha: '2026-06-10' } });
  const det = (notas, puesto) => ({ basesEn, notas: ['Bases de la convocatoria en: ' + basesEn, ...notas], puesto });
  const b = (id, titulo) => ({ identificador: id, titulo, fecha: '2026-05-07', boletinNumero: 58, organismoBoib: "CONSELL INSULAR D'EIVISSA", urlHtml: 'https://www.caib.es/eboibfront/ca/2026/' + id });
  const borsa = b('BOIB-2026-4435', 'Bases específiques per a la creació d’una borsa d’enginyers/eres tècnics/iques industrials, grup A, subgrup A2, per cobrir interinament o temporalment les necessitats de provisió urgent');
  const mestre = b('BOIB-2026-4436', 'Bases específiques que regiran les proves selectives per a la selecció i la provisió definitiva d’una plaça de mestre/mestra d’educació infantil, corresponent a l’oferta d’ocupació pública de l’any 2024');
  const operari = b('BOIB-2026-2695', 'Bases específiques que regiran les proves selectives per a la selecció i la provisió definitiva de sis places d’operari/operària d’oficis múltiples');
  const socorr = b('BOIB-2026-2690', 'Bases específiques que regiran les proves selectives per a la selecció i la provisió definitiva de tres places de monitor/monitora socorrista');
  // «Maestro/a» (BOE, castellano) ↔ «mestre/mestra» (BOIB, catalán); la bolsa de ingenieros no cuenta aunque sea la única otra
  assert.equal(vincularBases(det(['Turno libre: Maestro/a 2 plazas'], 'Maestro/a'), cand(), [borsa, mestre])?.identificador, 'BOIB-2026-4436');
  // si la única candidata es una bolsa y el BOE no habla de bolsa: sin enlace (antes se enlazaba)
  assert.equal(vincularBases(det(['Turno libre: Maestro/a 2 plazas'], 'Maestro/a'), cand(), [borsa]), null);
  // dos plazas en el BOE y unas bases para cada una: empate → sin enlace (cada bases queda como convocatoria propia)
  assert.equal(vincularBases(det(['Turno libre: Operario/a de oficios múltiples 6 plazas. Monitor/a Socorrista 3 plazas.'], 'Operario/a de oficios múltiples / Monitor/a Socorrista'), cand(), [operari, socorr]), null);
  // el nombre del ente y la nota del «Boletín Oficial» no desempatan: solo la plaza
  assert.equal(vincularBases(det(['Turno libre: Monitor/a Socorrista 3 plazas.'], 'Monitor/a Socorrista'), cand(), [operari, socorr])?.identificador, 'BOIB-2026-2690');
});
