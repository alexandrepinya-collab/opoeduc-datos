import test from 'node:test';
import assert from 'node:assert/strict';
import * as CV from '../lib/convocatorias.mjs';
import { provinciaDelTitulo, esMunicipioBalear, ccaaDeUniversidad } from '../lib/ccaa.mjs';
import { ambitoBoib, organismoDe } from '../lib/etapas.mjs';

const item = (titulo, extra = {}) => ({ identificador: 'BOE-A-2026-1', titulo, fecha: '2026-03-01', departamento: 'ADMINISTRACIÓN LOCAL', epigrafe: 'Personal funcionario y laboral', ...extra });

test('tipoConvocatoria: acceso vs provisión vs trámite', () => {
  const t = (titulo, extra) => CV.tipoConvocatoria(item(titulo, extra));
  assert.equal(t('Resolución de 19 de febrero de 2026, del Ayuntamiento de Palma (Illes Balears), referente a la convocatoria para proveer varias plazas.'), 'acceso');
  assert.equal(t('Resolución de 28 de octubre de 2026, de la Subsecretaría, por la que se convoca proceso selectivo para ingreso, por el sistema general de acceso libre, en el Cuerpo de Ingenieros Navales.'), 'acceso');
  assert.equal(t('Resolución de 1 de abril de 2026, de la Universidad de Cádiz, por la que se convoca concurso de acceso a plazas de cuerpos docentes universitarios.'), 'acceso');
  assert.equal(t('Resolución de X, de la Dirección General de Gestión Educativa, por la que se publica la convocatoria de procedimiento selectivo para el ingreso y accesos al Cuerpo de Maestros.'), 'acceso');
  assert.equal(t('Resolución de X, del Ayuntamiento de Y (Madrid), referente a la convocatoria para proveer puesto de trabajo por el sistema de libre designación.'), 'provision');
  assert.equal(t('Resolución de X, de la Subsecretaría, por la que se convoca la provisión de puestos de trabajo por el sistema de libre designación.'), 'provision');
  assert.equal(t('Resolución de X, por la que se convoca concurso específico para la provisión de puestos de trabajo.'), 'provision');
  assert.equal(t('Resolución de X, de la Subsecretaría, por la que se aprueba la relación definitiva de personas admitidas y excluidas del proceso selectivo para ingreso en el Cuerpo Z.'), 'otro');
  assert.equal(t('Resolución de X, de la Subsecretaría, por la que se modifica la composición del Tribunal calificador del proceso selectivo.'), 'otro');
  assert.equal(t('Resolución de X, de la Subsecretaría, por la que se corrigen errores en la de 11 de diciembre de 2025, por la que se convoca proceso selectivo para ingreso.'), 'otro');
  assert.equal(t('Resolución de X, de la Subsecretaría, por la que se declara desierta la convocatoria de libre designación.'), 'provision');
  assert.equal(t('Resolución de X, de la Universidad de Cádiz, por la que se convoca proceso selectivo para la provisión, por el sistema general de acceso libre, de plazas de personal laboral de la categoría de Técnico Especialista de Laboratorio.'), 'acceso', '«Especialista de» no es «lista de»');
  assert.equal(t('Resolución de X, de la Dirección General de Recursos Humanos, por la que se publica la convocatoria de los procedimientos selectivos de ingreso y acceso a Cuerpos docentes, así como la constitución de las listas de aspirantes a interinidad.'), 'acceso', 'palabras de trámite al final de un título largo no descartan');
  assert.equal(t('Resolución de X, de la Secretaría de Estado de Educación, por la que se determina el plazo de presentación de solicitudes de los procesos selectivos convocados por Resolución de 27 de diciembre.'), 'otro');
});

test('provincia en el título y municipios baleares (sin falsos positivos)', () => {
  assert.deepEqual(provinciaDelTitulo('del Ayuntamiento de Calvià (Illes Balears), referente'), { ccaa: 'illes-balears', provincia: 'Illes Balears' });
  assert.equal(provinciaDelTitulo('del Ayuntamiento de Dénia (Alicante/Alacant), referente').ccaa, 'comunitat-valenciana');
  assert.equal(provinciaDelTitulo('del Ayuntamiento de Albacete, referente a la convocatoria'), null);
  assert.equal(esMunicipioBalear('del Ayuntamiento de Muro de Alcoy (Alicante/Alacant), referente'), false, '«Muro de Alcoy» no es «Muro»');
  assert.equal(esMunicipioBalear('Resolución de 3 de noviembre, del Ayuntamiento de Santanyí, referente a la convocatoria'), true);
  assert.equal(ccaaDeUniversidad('Resolución de 12 de febrero de 2026, de la Universitat de les Illes Balears, por la que se convoca'), 'illes-balears');
  assert.equal(ccaaDeUniversidad('Resolución de la Universidad de Valladolid, por la que se convoca'), 'castilla-y-leon');
});

test('clasificarAmbito: local con provincia, local sin provincia, estado, autonómico, universidad', () => {
  const a = CV.clasificarAmbito(item('Resolución de 19 de febrero de 2026, del Ayuntamiento de Palma (Illes Balears), referente a la convocatoria para proveer varias plazas.'));
  assert.deepEqual([a.ambito, a.ccaa, a.provincia], ['local', 'illes-balears', 'Illes Balears']);
  const b = CV.clasificarAmbito(item('Resolución de 9 de febrero de 2026, del Ayuntamiento de Albacete, referente a la convocatoria para proveer una plaza.'));
  assert.deepEqual([b.ambito, b.ccaa], ['local', null], 'sin provincia no se adivina la comunidad');
  const c = CV.clasificarAmbito(item('Resolución…, de la Subsecretaría, por la que se convoca proceso selectivo.', { departamento: 'MINISTERIO DE HACIENDA' }));
  assert.deepEqual([c.ambito, c.ccaa], ['estado', null]);
  const d = CV.clasificarAmbito(item('Resolución…, de la Dirección General de Personal Docente, por la que se publica la convocatoria', { departamento: 'COMUNIDAD AUTÓNOMA DE LAS ILLES BALEARS' }));
  assert.deepEqual([d.ambito, d.ccaa], ['ccaa', 'illes-balears']);
  const e = CV.clasificarAmbito(item('Resolución, de la Universitat de les Illes Balears, por la que se convoca concurso de acceso', { departamento: 'UNIVERSIDADES' }));
  assert.deepEqual([e.ambito, e.ccaa], ['ccaa', 'illes-balears']);
  const f = CV.clasificarAmbito(item('Resolución, de la UNED, por la que se convoca', { departamento: 'UNIVERSIDADES' }));
  assert.deepEqual([f.ambito, f.ccaa], ['estado', null]);
});

test('clasificarAmbito: el Estado entra en TODAS las comunidades; lo autonómico/local solo en la suya', () => {
  const estado = CV.clasificarAmbito(item('Orden… por la que se convoca proceso selectivo', { departamento: 'MINISTERIO DEL INTERIOR' }));
  const cataluna = CV.clasificarAmbito(item('Resolución… del Ayuntamiento de Girona (Girona), referente a la convocatoria para proveer una plaza.'));
  const enPack = (ccaaPack, c) => c.ambito === 'estado' || c.ccaa === ccaaPack;
  for (const id of ['illes-balears', 'madrid', 'galicia']) assert.ok(enPack(id, estado));
  assert.ok(enPack('cataluna', cataluna)); assert.ok(!enPack('illes-balears', cataluna));
});

test('área por reglas (departamento + epígrafe + título) y huecos para la IA', () => {
  const r = (titulo, extra, ambito = 'estado', texto = '') => CV.areaPorReglas({ item: item(titulo, extra), ambito, texto }).area;
  assert.equal(r('Orden…, convoca proceso selectivo en el Cuerpo de Gestión Procesal y Administrativa', { departamento: 'MINISTERIO DE LA PRESIDENCIA, JUSTICIA Y RELACIONES CON LAS CORTES', epigrafe: 'Cuerpo de Gestión Procesal y Administrativa de la Administración de Justicia' }), 'justicia');
  assert.equal(r('Resolución, convoca proceso selectivo', { departamento: 'MINISTERIO DE SANIDAD', epigrafe: 'Personal estatutario de los servicios de salud' }), 'sanidad');
  assert.equal(r('Resolución…, por la que se convoca proceso selectivo', { departamento: 'MINISTERIO DEL INTERIOR', epigrafe: 'Cuerpo Nacional de Policía' }), 'seguridad');
  assert.equal(r('Resolución…, convoca proceso selectivo en la Escala de Gestión', { departamento: 'UNIVERSIDADES', epigrafe: 'Personal técnico, de gestión y de administración y servicios' }, 'ccaa'), 'educacion');
  assert.equal(r('Resolución, del Ayuntamiento de Inca (Illes Balears), referente a la convocatoria para proveer una plaza.', {}, 'local', 'Una plaza de Policía Local, escala de Administración Especial'), 'seguridad');
  assert.equal(r('Resolución, del Ayuntamiento de Inca (Illes Balears), referente a la convocatoria para proveer una plaza.', {}, 'local', 'Una plaza de Técnico/a de Administración General'), 'local');
  assert.equal(r('Resolución, convoca', { departamento: 'ENTIDAD RARA DESCONOCIDA', epigrafe: 'Personal laboral' }), null, 'sin regla → null (se pregunta a la IA)');
  assert.equal(r('Resolución…, por la que se convoca proceso selectivo para plazas de Oficial Tercera de Oficios Auxiliares', { departamento: 'MINISTERIO DE LA PRESIDENCIA, JUSTICIA Y RELACIONES CON LAS CORTES', epigrafe: 'Personal funcionario y laboral' }), 'estado', 'el ministerio mixto no decide por sí solo «justicia»');
  assert.ok(CV.AREA_IDS.every((id) => ['estado', 'justicia', 'sanidad', 'educacion', 'seguridad', 'hacienda', 'correos', 'local'].includes(id)));
});

test('BOIB: ámbito local vs autonómico y organismo', () => {
  assert.equal(ambitoBoib({ organismoBoib: "AJUNTAMENT D'ALCÚDIA" }).ambito, 'local');
  assert.equal(ambitoBoib({ organismoBoib: 'CONSELL INSULAR DE MALLORCA — IMAS' }).ambito, 'local');
  assert.equal(ambitoBoib({ organismoBoib: "ADMINISTRACIÓ DE LA COMUNITAT AUTÒNOMA — CONSELLERIA D'EDUCACIÓ I UNIVERSITATS" }).ambito, 'ccaa');
  assert.equal(ambitoBoib({ organismoBoib: 'UNIVERSITAT DE LES ILLES BALEARS' }).ccaa, 'illes-balears');
  assert.equal(organismoDe({ titulo: 'Resolución de 19 de febrero de 2026, del Ayuntamiento de Palma (Illes Balears), referente a la convocatoria', departamento: 'ADMINISTRACIÓN LOCAL' }), 'Ayuntamiento de Palma');
});

test('plazas: notas del BOE, texto, «una plaza», y null si no es inequívoco', () => {
  assert.equal(CV.extraerPlazas({ notas: ['Turno libre: Profesor/a Músico Saxofón, Oboé y Trompa 3 plazas.'], texto: '', titulo: 'para proveer varias plazas' }), 3);
  assert.equal(CV.extraerPlazas({ notas: ['Turno libre: A 2 plazas.', 'Promoción interna: B 1 plaza.'], texto: '', titulo: '' }), 3);
  assert.equal(CV.extraerPlazas({ notas: [], texto: '1.1 Se convoca proceso selectivo para cubrir 36 plazas del Cuerpo X.', titulo: '' }), 36);
  assert.equal(CV.extraerPlazas({ notas: [], texto: 'Tres plazas de Profesor/a Músico, escala de Administración Especial.', titulo: '' }), 3);
  assert.equal(CV.extraerPlazas({ notas: [], texto: 'texto sin números', titulo: 'referente a la convocatoria para proveer una plaza.' }), 1);
  assert.equal(CV.extraerPlazas({ notas: [], texto: 'texto sin números', titulo: 'referente a la convocatoria para proveer varias plazas.' }), null);
});

test('grupo: solo si hay uno inequívoco', () => {
  assert.equal(CV.extraerGrupo('escala Auxiliar, Subgrupo C2, del cuerpo'), 'C2');
  assert.equal(CV.extraerGrupo('Grupo A, Subgrupo A1'), 'A1');
  assert.equal(CV.extraerGrupo('plazas del subgrupo A1 y del subgrupo A2'), null, 'dos grupos distintos → null');
  assert.equal(CV.extraerGrupo('sin ninguna clasificación'), null);
});

test('plazo: días hábiles/naturales, fechas explícitas, y frases de subsanación ignoradas', () => {
  const a = CV.extraerPlazo('El plazo de presentación de solicitudes será de veinte días hábiles a contar desde el siguiente al de la publicación de esta resolución en el «Boletín Oficial del Estado».');
  assert.deepEqual([a.dias, a.tipo], [20, 'habiles']);
  const b = CV.extraerPlazo('Las personas aspirantes excluidas dispondrán de un plazo de diez días hábiles para subsanar. La presentación se realizará en el plazo de quince días naturales contados a partir del siguiente al de la publicación en el BOE.');
  assert.deepEqual([b.dias, b.tipo], [15, 'naturales']);
  const c = CV.extraerPlazo('El plazo de presentación de solicitudes y documentos en las pruebas selectivas será desde el día 16 de febrero al 27 de marzo de 2026, ambos inclusive.');
  assert.equal(c.hasta, '2026-03-27');
  const d = CV.extraerPlazo('Transcurrido el plazo de presentación de solicitudes, la autoridad dictará resolución en el plazo máximo de un mes.');
  assert.equal(d.dias, null);
  assert.equal(CV.extraerPlazo('').dias, null);
});

test('fecha límite y estado: naturales exacto, hábiles aproximado, nunca inventar', () => {
  assert.deepEqual(CV.calcularHasta({ publicadoEn: '2026-03-01', dias: 20, tipo: 'naturales' }), { hasta: '2026-03-21', aproximada: false });
  const h = CV.calcularHasta({ publicadoEn: '2026-02-28', dias: 20, tipo: 'habiles' });
  assert.equal(h.aproximada, true);
  assert.equal(h.hasta, '2026-03-27', '20 hábiles tras el sábado 28/02/2026 (sin sáb/dom)');
  assert.deepEqual(CV.calcularHasta({ publicadoEn: '2026-03-01', dias: null, tipo: 'naturales' }), { hasta: null, aproximada: false });
  assert.equal(CV.estadoPorPlazo({ hasta: '2026-12-01', aproximada: false }, '2026-11-06'), 'abierta');
  assert.equal(CV.estadoPorPlazo({ hasta: '2026-10-01', aproximada: false }, '2026-11-06'), 'cerrada');
  assert.equal(CV.estadoPorPlazo({ hasta: '2026-11-08', aproximada: true }, '2026-11-06'), 'desconocido', 'aproximada y cerca de hoy');
  assert.equal(CV.estadoPorPlazo({ hasta: null, aproximada: false }, '2026-11-06'), 'desconocido');
});

test('referencia literal a las bases', () => {
  assert.equal(CV.extraerBasesEn(['otra cosa', 'Bases de la convocatoria en:  «Boletín Oficial de Islas Baleares» núm. 170, de 23 de diciembre de 2025']), '«Boletín Oficial de Islas Baleares» núm. 170, de 23 de diciembre de 2025');
  assert.equal(CV.extraerBasesEn([]), null);
});
