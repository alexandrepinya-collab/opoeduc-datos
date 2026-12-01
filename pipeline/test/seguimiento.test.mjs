// Seguimiento de convocatorias (lib/seguimiento.mjs). Títulos y fragmentos REALES de la caché (sumarios del BOE y BOIB, 25-11-2025 →
// 24-11-2026, y documentos descargados), salvo los marcados «sintético». Sin red ni claves.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../lib/seguimiento.mjs';

/* ───────────── tipoTramite / tiposTramite ───────────── */
test('tipoTramite: listas de admitidos provisional / definitiva (castellano y catalán)', () => {
  const t = S.tipoTramite;
  // BOE-A-2025-24134 (y anuncia la fecha del primer ejercicio)
  const age = 'Resolución de 24 de noviembre de 2025, de la Subsecretaría, por la que se aprueba la relación provisional de personas admitidas y excluidas y se anuncia fecha, hora y lugar de celebración del primer ejercicio del proceso selectivo para ingreso, por el sistema general de acceso libre, en el Cuerpo de Ayudantes de Instituciones Penitenciarias, convocado por Resolución de 3 de octubre de 2025.';
  assert.equal(t(age), 'admitidos-provisional');
  assert.deepEqual(S.tiposTramite(age), ['admitidos-provisional', 'fecha-examen']);
  // BOIB-2026-9266 (Palma)
  assert.equal(t('Departament de Selecció i Provisió de Recursos Humans. Servei de Selecció. Llista provisional de persones admeses i excloses al concurs oposició, pel torn lliure, per cobrir 3 places d’Oficial de Bombers (taxa específica OPO 2025)'), 'admitidos-provisional');
  // BOIB-2026-7546: «provisió definitiva» es el nombre de la convocatoria; la relación es PROVISIONAL (manda el calificativo más cercano)
  assert.equal(t('Convocatòria per a la selecció i la provisió definitiva de tres places de monitor/a socorrista per torn lliure. Relació provisional de persones aspirants admeses i excloses'), 'admitidos-provisional');
  // BOE-A-2026-3516
  assert.equal(t('Resolución de 12 de febrero de 2026, de la Subsecretaría, por la que se aprueba la relación definitiva de personas admitidas y excluidas del proceso selectivo para acceso, por promoción interna, en el Cuerpo Superior de Técnicos de Instituciones Penitenciarias, especialidad de Juristas y Psicólogos/as, convocado por Resolución de 26 de noviembre de 2025.'), 'admitidos-definitiva');
  assert.equal(t('Convocatòria per a la selecció i la provisió definitiva d’una plaça d’arquitecte/a per torn lliure. Relació definitiva de persones aspirants admeses i excloses'), 'admitidos-definitiva');
  assert.equal(t('Resolució de la consellera de Treball, Funció Pública i Diàleg Social per la qual s’aproven les llistes definitives de persones admeses i excloses, amb expressió de la causa d’exclusió, de les proves selectives per a l’ingrés, pel torn lliure, al cos facultatiu superior, convocades per Resolució de 6 de febrer i 29 de setembre de 2025 amb indicació dels llocs i la data de realització del primer exercici'), 'admitidos-definitiva');
  // BOE-A-2026-3027: no dice si es provisional o definitiva → no se adivina
  assert.equal(t('Resolución de 3 de febrero de 2026, de la Subsecretaría, por la que se publica la relación de personas admitidas y excluidas del proceso selectivo para ingreso, por el sistema general de acceso libre, en el Cuerpo de Ingenieros de Minas del Estado, convocado por Resolución de 11 de diciembre de 2025.'), null);
});

test('tipoTramite: fecha del examen, resultados, aprobados, plantilla', () => {
  const t = S.tipoTramite;
  // BOIB-2026-11357 (Marratxí) y BOE-A-2026-21259
  assert.equal(t('Data de celebració del primer exercici de la convocatòria de proves selectives per a cobrir, mitjançant personal funcionari de carrera, dues places d’arquitecte/a tècnic/a al servei de l’Ajuntament de Marratxí'), 'fecha-examen');
  assert.equal(t('Resolución de 7 de octubre de 2026, de la Dirección General de Seguridad Jurídica y Fe Pública, por la que se anuncia la fecha, hora y lugar de celebración del primer ejercicio de la oposición entre notarias y notarios, convocada por Resolución de 1 de octubre de 2024.'), 'fecha-examen');
  // BOE-A-2026-3025: la fecha es la del SORTEO de la letra, no la de un examen
  assert.equal(t('Resolución de 4 de febrero de 2026, del Letrado Mayor de las Cortes Generales, por la que se señala fecha, hora y lugar para la celebración del sorteo público que ha de determinar el orden de actuación de aspirantes en los procesos de selección convocados durante los años 2026 y 2027, en el ámbito de las Cortes Generales.'), null);
  assert.equal(t('Resolución de 19 de noviembre de 2025, de la Subsecretaría, por la que se publica la relación de aspirantes que han superado la fase de oposición del proceso selectivo para ingreso, por el sistema general de acceso libre, en el Cuerpo de Médicos Titulares.'), 'resultados');
  assert.equal(t('Resolució del director de l’AETIB per la qual s’aprova la llista definitiva de resultats de la fase de concurs oposició respecte a les proves selectives d’aspirants de la categoria administratiu, grup C'), 'resultados');
  assert.equal(t('Resolució de la consellera de Treball, Funció Pública i Diàleg Social per la qual es declara deserta la convocatòria de les proves selectives per a l’ingrés, pel torn lliure, al cos facultatiu superior, escala sanitària, especialitat medicina'), 'resultados');
  assert.equal(t('Resolución de 19 de noviembre de 2025, de la Subsecretaría, por la que se publica la relación de aspirantes que han superado el proceso selectivo para ingreso, por promoción interna, en la Escala de Técnicos Superiores Especializados de los Organismos Públicos de Investigación.'), 'aprobados');
  assert.equal(t('Resolució de la consellera de Treball, Funció Pública i Diàleg Social per la qual s’aprova la llista d’aspirants que han superat les proves selectives per a l’ingrés, pel torn lliure, al cos subaltern per a les illes de Mallorca i d’Eivissa'), 'aprobados');
  assert.equal(t('Proposar el nomenament de funcionari d’Administració Especial, subescala Serveis Especials, classe Policia Local'), 'aprobados', 'proponer el nombramiento: aún no es el nombramiento');
  // sintético: en 12 meses de BOE/BOIB no hay ninguna plantilla de respuestas (se publican en la web del órgano convocante)
  assert.equal(t('Resolución de 2 de marzo de 2027, del Tribunal calificador, por la que se publica la plantilla provisional de respuestas del primer ejercicio del proceso selectivo para ingreso en el Cuerpo X.'), 'plantilla');
  assert.equal(t('Resolución de 10 de marzo de 2026, del Ayuntamiento X, por la que se convoca una plaza vacante de la plantilla de personal funcionario.'), null, '«plantilla de personal» no es una plantilla de respuestas');
});

test('tipoTramite: nombramientos (y cargos que no lo son)', () => {
  const t = S.tipoTramite;
  assert.equal(t('Resolución de 16 de septiembre de 2026, de la Secretaría de Estado de Función Pública, por la que se nombra personal funcionario de carrera, por el sistema general de acceso libre, en el Cuerpo Superior de Gestión Catastral.'), 'nombramiento');
  assert.equal(t('Resolución de 2 de diciembre de 2025, de la Universidad de las Illes Balears, por la que se nombra Catedrático de Universidad a don Jaime Manuel García Rosselló.'), 'nombramiento');
  assert.equal(t('Nomenament de personal laboral fix categoria picapedrer'), 'nombramiento');
  assert.equal(t('Real Decreto 1057/2025, de 19 de noviembre, por el que se nombra Decano Exclusivo de los Juzgados de Zaragoza al Magistrado don Roberto Esteban Pradas.'), null);
  assert.equal(t('Orden INT/400/2026, de 24 de abril, por la que se nombra para el Mando de la Jefatura de Unidades Especiales y de Reserva (Madrid) al General de Brigada don José Félix González Román.'), null);
  // «per a nomenaments …» es el fin de una convocatoria de bolsa, no un nombramiento
  assert.equal(t('Convocatòria i bases específiques per a la constitució d’una borsa extraordinària pel sistema de concurs, per a nomenaments com a personal funcionari interí de la policia local de l’ajuntament de Campanet'), null);
  // «se nombra el Tribunal calificador»: es del tribunal
  assert.deepEqual(S.tiposTramite('Orden PJC/1094/2026, de 5 de octubre, por la que se aprueba la relación provisional de personas admitidas y excluidas, se anuncia fecha y hora de celebración del primer ejercicio de la fase de oposición y se nombra el Tribunal calificador del proceso selectivo para ingreso, por el sistema general de acceso libre y promoción interna, como personal laboral fijo en los grupos profesionales M3, M2 y M1'), ['admitidos-provisional', 'fecha-examen', 'tribunal']);
});

test('tipoTramite: tribunal y correcciones; el órgano que firma no es el acto', () => {
  const t = S.tipoTramite;
  assert.equal(t('Resolución de 30 de enero de 2026, de la Subsecretaría, por la que se designa el Tribunal calificador del proceso selectivo para ingreso, por el sistema general de acceso libre y promoción interna, en el Cuerpo Técnico de Gestión Catastral, convocado por Resolución de 23 de diciembre de 2025.'), 'tribunal');
  assert.equal(t('Resolució de la consellera de Treball, Funció Pública i Diàleg Social de modificació de la composició del Tribunal Qualificador establert en l’annex 6 de la Resolució de la consellera de Treball, Funció Pública i Diàleg Social de 15 d’octubre de 2025 per la qual s’aproven la convocatòria, les bases i els exercicis i es designa el Tribunal Qualificador de les proves selectives per a l’ingrés, pel torn lliure'), 'tribunal');
  assert.equal(t('Departament de Selecció i Provisió de Recursos Humans. Servei de Selecció. Nomenament assessors primer exercici sergent de Bombers (execució de STC PA 322/2021)'), 'tribunal');
  // firmado por la «Presidencia del Tribunal calificador»: el acto es la lista
  assert.equal(t('Resolución de 20 de enero de 2026, de la Presidencia del Tribunal calificador, por la que se aprueba la relación provisional de personas admitidas y excluidas y se anuncia fecha del primer ejercicio, del proceso selectivo para la provisión de plaza de personal laboral fijo'), 'admitidos-provisional');
  assert.equal(t('Resolución de 3 de diciembre de 2025, de la Presidencia del Tribunal de Conflictos de Jurisdicción, por la que se determina para el año 2026 la composición del Tribunal de Conflictos de Jurisdicción, previsto en los artículos 38 y 40 de la Ley Orgánica del Poder Judicial'), null);
  assert.equal(t('Resolución de 10 de febrero de 2026, de la Subsecretaría, por la que se corrigen errores en la de 22 de diciembre de 2025, por la que se convoca proceso selectivo para ingreso, por el sistema general de acceso libre y promoción interna, en el Cuerpo Superior de Interventores y Auditores de la Administración de la Seguridad Social.'), 'correccion');
  assert.equal(t('Corrección de errores de la Resolución de 16 de diciembre de 2025, de la Presidencia del Tribunal de Cuentas, por la que se convocan pruebas selectivas, por el sistema de concurso-oposición, para la provisión de plazas de personal laboral'), 'correccion');
  assert.equal(t('Esmena errada material bases plaça funcionari de carrera arquitecte tècnic, publicades al BOIB núm. 29 de 5/3/2026'), 'correccion');
  assert.equal(t('Rectificació d’una errada material a les bases d’administratius d’administració general'), 'correccion');
  // «Ministerio de Transportes, Movilidad y Agenda Urbana»: «movilidad» aquí no es una movilidad de funcionarios
  assert.equal(t('Resolución de 27 de marzo de 2026, de la Subsecretaría, por la que se aprueba la relación provisional de personas admitidas y excluidas, y se anuncia fecha, hora y lugar de celebración del primer ejercicio, del proceso selectivo para ingreso, por el sistema general de acceso libre, en la Escala de Titulados de Escuelas Técnicas de Grado Medio de Organismos del Ministerio de Transportes, Movilidad y Agenda Urbana, convocado por Resolución de 13 de febrero de 2026.'), 'admitidos-provisional');
});

test('tipoTramite: convocatorias y provisión de puestos NO son trámites; bolsas se marcan', () => {
  const t = S.tipoTramite;
  assert.equal(t('Resolución de 7 de octubre de 2026, del Instituto Nacional de Gestión Sanitaria, por la que se convoca proceso selectivo, por concurso-oposición, por el sistema general de acceso libre, para acceso a la condición de personal estatutario fijo en plazas de la categoría de Logopeda.'), null);
  // la convocatoria que además designa el tribunal sigue siendo una convocatoria (BOIB-2025-11755)
  assert.equal(t('Resolució de la consellera de Treball, Funció Pública i Diàleg Social per la qual s’aproven la convocatòria, les bases i els exercicis i es designa el Tribunal Qualificador de les proves selectives per a l’ingrés, pel torn lliure, al cos facultatiu tècnic, escala d’enginyeria tècnica, especialitat enginyeria tècnica d’obres públiques'), null);
  assert.equal(t('Resolución de 22 de octubre de 2026, de la Presidencia del Tribunal de Cuentas, por la que se convoca la provisión de puestos de trabajo por el sistema de libre designación.'), null);
  assert.equal(t('Resolució del director general del Servei de Salut de les Illes Balears per la qual es resol amb caràcter definitiu el concurs de trasllats voluntari per proveir places bàsiques vacants de personal estatutari fix de la categoria de psicòleg/a clínic/a del Servei de Salut'), null);
  assert.equal(t('Resolució de la gerent de la Fundació d’Atenció i Suport a la Dependència i de Promoció de l’Autonomia Personal de les Illes Balears, per la qual s’aprova la llista definitiva i el barem de mèrits definitiu de les persones admeses de la convocatòria del procediment de provisió per concurs de trasllat de la categoria de Cap de departament'), null);
  assert.equal(t('Acuerdo de 3 de junio de 2026, de la Comisión Permanente del Consejo General del Poder Judicial, por el que se corrigen errores en el de 22 de abril de 2026, por el que se nombra Jueza sustituta para el año judicial 2025/2026, en el ámbito del Tribunal Superior de Justicia de la Región de Murcia.'), null);
  const bolsa = 'Departament de Selecció i Provisió de Recursos Humans. Servei de Selecció. Llista provisional de persones admeses i excloses al borsí extraordinari i urgent 2025 enginyer/a tècnic/a Industrial (A2)';
  assert.equal(t(bolsa), 'admitidos-provisional');
  assert.equal(S.esTramiteDeBolsa(bolsa), true);
  assert.equal(S.esTramiteDeBolsa('Llista provisional de persones admeses i excloses al concurs oposició, pel torn lliure, per cobrir 3 places d’Oficial de Bombers'), false);
  assert.equal(t(''), null);
  assert.ok(S.TIPOS_TRAMITE.includes('plantilla') && S.TIPOS_TRAMITE.length === 9);
});

/* ───────────── referenciaConvocatoria / fechaPropia ───────────── */
test('referenciaConvocatoria: «convocado por Resolución/Orden de …» (castellano), con código y año del código', () => {
  const r1 = S.referenciaConvocatoria('Resolución de 30 de enero de 2026, de la Subsecretaría, por la que se designa el Tribunal calificador del proceso selectivo para ingreso, por el sistema general de acceso libre y promoción interna, en el Cuerpo Técnico de Gestión Catastral, convocado por Resolución de 23 de diciembre de 2025.');
  assert.equal(r1.fechaResolucion, '2025-12-23');
  assert.equal(r1.literal, 'Resolución de 23 de diciembre de 2025');
  assert.equal(r1.cuerpo, 'Cuerpo Técnico de Gestión Catastral');
  const r2 = S.referenciaConvocatoria('Orden PJC/930/2026, de 2 de septiembre, por la que se nombran los Tribunales calificadores n.º 2 y 3 del proceso selectivo para ingreso, por el sistema general de acceso libre y promoción interna, en el Cuerpo de Letrados de la Administración de Justicia, convocado por Orden PJC/144/2026, de 24 de febrero.');
  assert.deepEqual([r2.fechaResolucion, r2.codigo], ['2026-02-24', 'PJC/144/2026']);
  const r3 = S.referenciaConvocatoria('Resolución 430/38395/2026, de 22 de septiembre, de la Subsecretaría, por la que se modifica la Resolución 430/38313/2026, de 1 de julio, por la que se nombra personal estatutario fijo en la categoría de Enfermero/a en la Red Hospitalaria de la Defensa, convocado por Resolución 400/38533/2024, de 10 de diciembre.');
  assert.deepEqual([r3.fechaResolucion, r3.codigo], ['2024-12-10', '400/38533/2024']);
  // la citada ES la convocatoria: «… en la de 22 de diciembre de 2025, por la que se convoca …»
  const r4 = S.referenciaConvocatoria('Resolución de 27 de febrero de 2026, de la Subsecretaría, por la que se corrigen errores en la de 22 de diciembre de 2025, por la que se convoca proceso selectivo para ingreso, por el sistema general de acceso libre y promoción interna, en el Cuerpo de Gestión de la Administración de la Seguridad Social.');
  assert.equal(r4.fechaResolucion, '2025-12-22');
  // BOE-A-2025-24604: el acuerdo que se publica (24-11-2025) no es una convocatoria
  const r5 = S.referenciaConvocatoria('Resolución de 27 de noviembre de 2025, de la Presidencia del Tribunal de Cuentas, por la que se publica el Acuerdo de la Comisión de Gobierno de 24 de noviembre de 2025, por el que se modifica el Acuerdo de 16 de noviembre de 2023, por el que se aprueban las bases generales y los programas que han de regir los procesos selectivos');
  assert.ok(!r5.fechas.includes('2025-11-24'));
});

test('referenciaConvocatoria: catalán (órgano antes de la fecha, varias fechas, «d’11»), boletines y sin referencia', () => {
  const r1 = S.referenciaConvocatoria('Resolució de la consellera de Treball, Funció Pública i Diàleg Social per la qual es designa el Tribunal Qualificador de les proves selectives per a l’ingrés, pel torn lliure, inclosa la reserva per a persones amb discapacitat, al cos auxiliar, de l’Administració general de la Comunitat Autònoma de les Illes Balears, convocades per Resolució de la consellera de Presidència i Administracions Públiques de 21 de març de 2025');
  assert.deepEqual([r1.fechaResolucion, r1.organismo], ['2025-03-21', 'consellera de Presidència i Administracions Públiques']);
  const r2 = S.referenciaConvocatoria('Resolució de la consellera de Treball, Funció Pública i Diàleg Social per la qual s’aproven les llistes definitives de persones admeses i excloses, amb expressió de la causa d’exclusió, de les proves selectives per a l’ingrés, pel torn lliure, al cos facultatiu superior, convocades per Resolució de 6 de febrer i 29 de setembre de 2025 amb indicació dels llocs i la data de realització del primer exercici');
  assert.deepEqual(r2.fechas, ['2025-02-06', '2025-09-29']);
  assert.equal(S.referenciaConvocatoria('… de l’Administració especial de la Comunitat Autònoma de les Illes Balears, convocades per Resolució d’11 de setembre de 2025').fechaResolucion, '2025-09-11');
  const r3 = S.referenciaConvocatoria('Esmena errada material bases plaça funcionari de carrera arquitecte tècnic, publicades al BOIB núm. 29 de 5/3/2026');
  assert.equal(r3.fechaResolucion, null);
  assert.deepEqual(r3.boletines.map(({ diario, numero, fecha }) => ({ diario, numero, fecha })), [{ diario: 'BOIB', numero: 29, fecha: '2026-03-05' }]);
  const r4 = S.referenciaConvocatoria('Rectificació d’errors detectats en l’Acord de la Junta de Govern del dia 30 de setembre de 2026 publicat al Butlletí Oficial de les illes Balears núm. 125, de 3 d’octubre de 2026, relatiu a la publicació de la convocatòria i les bases');
  assert.equal(r4.boletines[0].fecha, '2026-10-03');
  const r5 = S.referenciaConvocatoria('Departament de Selecció i Provisió de Recursos Humans. Servei de Selecció. Llista provisional de persones admeses i excloses al concurs oposició, pel torn lliure, per cobrir 3 places d’Oficial de Bombers (taxa específica OPO 2025)');
  assert.deepEqual([r5.fechaResolucion, r5.fechas, r5.boletines], [null, [], []]);
  assert.equal(r5.cuerpo, 'Oficial de Bombers');
});

test('referenciaConvocatoria con el texto del anuncio (BOIB-2026-7781, Marratxí)', () => {
  const titulo = 'Data de celebració del primer exercici de la convocatòria de proves selectives per a cobrir, mitjançant personal funcionari de carrera i pel torn restringit de promoció interna, deu places d’administratiu/va d’administració general al servei de l’Ajuntament de Marratxí';
  const texto = 'Mitjançant Decret de l’Alcaldia núm. 3898 de data 29 de juliol de 2026, en ús de les competències atorgades per l’article 21.1.g de la Llei 7/1985, de 2 d’abril, Reguladora de les Bases del Règim Local, s’aprova la data de celebració del primer exercici de la convocatòria de proves selectives per a cobrir, mitjançant personal funcionari de carrera i pel torn restringit de promoció interna, deu places d’administratiu/va d’administració general al servei de l’Ajuntament de Marratxí, en els termes següents:\n' +
    '“Atès que mitjançant Decret de l’Alcaldia núm. 1418 de data 18 de març de 2026 es va aprovar la convocatòria de proves selectives per a cobrir, mitjançant personal funcionari de carrera i pel torn restringit de promoció interna, deu places d’administratiu/va d’administració general al servei de l’Ajuntament de Marratxí (BOIB núm. 36 de 21 de març de 2026 i BOE núm. 86 de 8 d’abril de 2026).';
  assert.deepEqual(S.referenciaConvocatoria(titulo).fechas, [], 'el título no cita la convocatoria');
  const r = S.referenciaConvocatoria(titulo, texto);
  assert.equal(r.fechaResolucion, '2026-03-18', 'el decreto que aprobó la convocatoria, no el que fija la fecha (29-07-2026)');
  assert.deepEqual(r.boletines.map((b) => `${b.diario} ${b.numero} ${b.fecha}`), ['BOIB 36 2026-03-21', 'BOE 86 2026-04-08']);
});

test('fechaPropia: fecha del acto que encabeza el título de una convocatoria', () => {
  const f = S.fechaPropia;
  assert.equal(f('Resolución de 7 de octubre de 2026, del Instituto Nacional de Gestión Sanitaria, por la que se convoca proceso selectivo, por concurso-oposición, por el sistema general de acceso libre'), '2026-10-07');
  assert.equal(f('Orden PJC/144/2026, de 24 de febrero, por la que se convoca proceso selectivo para ingreso, por el sistema general de acceso libre y promoción interna, en el Cuerpo de Letrados de la Administración de Justicia.'), '2026-02-24');
  assert.equal(f('Resolución 430/38508/2025, de 27 de noviembre, de la Subsecretaría, por la que se convoca proceso selectivo para acceso, por promoción interna, al Cuerpo de Maestros de Arsenales de la Armada.'), '2025-11-27');
  assert.equal(f('Resolució del dia 13 de gener de 2026 de la Universitat de les Illes Balears per la qual es convoca el procés de selecció per a la contractació de personal docent i investigador en la modalitat de titular laboral'), '2026-01-13');
  assert.equal(f('Resolució de l’11 de setembre de 2026, de la Universitat de les Illes Balears, per la qual es comunica la convocatòria a concurs d’accés a places de cossos docents de catedràtics d’universitat al Butlletí Oficial de l’Estat'), '2026-09-11');
  assert.equal(f('Acord del Consell Executiu del Consell Insular de Menorca de data 28 de setembre de 2026, relatiu a l’aprovació de les bases específiques i la convocatòria de les proves selectives de provisió de dues places de peó de l’Oferta Pública d’Ocupació 2024'), '2026-09-28');
  assert.equal(f('Corrección de errores de la Resolución de 16 de diciembre de 2025, de la Presidencia del Tribunal de Cuentas, por la que se convocan pruebas selectivas'), null, 'la fecha es de otra resolución');
  assert.equal(f('Bases i convocatòria oficial 3ra brigada'), null);
});

/* ───────────── vincular ───────────── */
// Convocatorias REALES del pack illes-balears/2026.11.24 (con el departamento del sumario del BOE)
const conv = (id, titulo, organismo, publicadoEn, puesto, departamento, extra = {}) => ({ id, titulo, organismo, publicadoEn, fuente: { id: id.startsWith('BOIB') ? 'boib' : 'boe' }, puesto, departamento, ...extra });
const INGESA = 'Instituto Nacional de Gestión Sanitaria';
const PACK = [
  conv('BOE-A-2026-10063', 'Resolución de 23 de abril de 2026, del Instituto Nacional de Gestión Sanitaria, por la que se convoca proceso selectivo, por concurso-oposición, por el sistema general de acceso libre y promoción interna, para acceso a la condición de personal estatutario fijo en plazas de la categoría de Titulado/a Superior Función Administrativa Administración Sanitaria.', INGESA, '2026-05-09', 'Titulado/a Superior Función Administrativa Administración Sanitaria', 'MINISTERIO DE SANIDAD'),
  conv('BOE-A-2026-10067', 'Resolución de 23 de abril de 2026, del Instituto Nacional de Gestión Sanitaria, por la que se convoca proceso selectivo, por concurso-oposición, por el sistema general de acceso libre y promoción interna, para acceso a la condición de personal estatutario fijo en plazas de la categoría de Titulado/a Administrativo/a Administración Sanitaria.', INGESA, '2026-05-09', 'Titulado/a Administrativo/a Administración Sanitaria', 'MINISTERIO DE SANIDAD'),
  conv('BOE-A-2026-10142', 'Resolución de 23 de abril de 2026, del Instituto Nacional de Gestión Sanitaria, por la que se convoca proceso selectivo, por concurso-oposición, por el sistema general de acceso libre, para acceso a la condición de personal estatutario fijo en plazas de la categoría de Celador/a.', INGESA, '2026-05-11', 'Celador/a', 'MINISTERIO DE SANIDAD'),
  conv('BOE-A-2025-25927', 'Resolución de 11 de diciembre de 2025, de la Subsecretaría, por la que se convoca proceso selectivo para el ingreso, por el sistema general de acceso libre, en el Cuerpo de Ingenieros de Minas del Estado.', 'Subsecretaría, Ministerio para la Transición Ecológica y el Reto Demográfico', '2025-12-18', 'Cuerpo de Ingenieros de Minas del Estado', 'MINISTERIO PARA LA TRANSICIÓN ECOLÓGICA Y EL RETO DEMOGRÁFICO'),
  conv('BOE-A-2025-25928', 'Resolución de 11 de diciembre de 2025, de la Subsecretaría, por la que se convoca proceso selectivo para ingreso, por el sistema general de acceso libre y promoción interna, en el Cuerpo de Ingenieros de Montes del Estado.', 'Subsecretaría, Ministerio para la Transición Ecológica y el Reto Demográfico', '2025-12-18', 'Cuerpo de Ingenieros de Montes del Estado', 'MINISTERIO PARA LA TRANSICIÓN ECOLÓGICA Y EL RETO DEMOGRÁFICO'),
  conv('BOE-A-2025-25929', 'Resolución de 11 de diciembre de 2025, de la Subsecretaría, por la que se convoca proceso selectivo para el ingreso, por el sistema general de acceso libre y promoción interna, en el Cuerpo de Ingenieros Técnicos Forestales.', 'Subsecretaría, Ministerio para la Transición Ecológica y el Reto Demográfico', '2025-12-18', 'Cuerpo de Ingenieros Técnicos Forestales', 'MINISTERIO PARA LA TRANSICIÓN ECOLÓGICA Y EL RETO DEMOGRÁFICO'),
  conv('BOE-A-2025-26170', 'Resolución de 11 de diciembre de 2025, del Ayuntamiento de Capdepera (Illes Balears), referente a la convocatoria para proveer una plaza.', 'Ayuntamiento de Capdepera', '2025-12-20', 'Educador/a Social', 'ADMINISTRACIÓN LOCAL', { basesEn: '«Boletín Oficial de Islas Baleares» núm. 129, de 27 de septiembre de 2025' }),
  conv('BOE-A-2026-19588', 'Resolución de 11 de septiembre de 2026, de la Universidad Nacional de Educación a Distancia, por la que se convocan pruebas selectivas para la provisión, por el sistema general de acceso libre, de plaza de personal laboral, Grupo III, Nivel B.', 'Universidad Nacional de Educación a Distancia', '2026-09-21', null, 'UNIVERSIDADES'),
  conv('BOE-A-2026-19589', 'Resolución de 11 de septiembre de 2026, de la Universidad Nacional de Educación a Distancia, por la que se convocan pruebas selectivas para la provisión, por el sistema general de acceso libre, de plaza de personal laboral, Grupo III, Nivel B.', 'Universidad Nacional de Educación a Distancia', '2026-09-21', null, 'UNIVERSIDADES'),
  conv('BOE-A-2026-4685', 'Orden PJC/144/2026, de 24 de febrero, por la que se convoca proceso selectivo para ingreso, por el sistema general de acceso libre y promoción interna, en el Cuerpo de Letrados de la Administración de Justicia.', 'Ministerio de la Presidencia, Justicia y Relaciones con las Cortes', '2026-02-28', 'Cuerpo de Letrados de la Administración de Justicia', 'MINISTERIO DE LA PRESIDENCIA, JUSTICIA Y RELACIONES CON LAS CORTES'),
  conv('BOE-A-2026-21016', 'Resolución de 5 de octubre de 2026, del Ayuntamiento de Llucmajor (Illes Balears), referente a la convocatoria para proveer varias plazas.', 'Ayuntamiento de Llucmajor', '2026-10-09', 'Trabajador/a familiar', 'ADMINISTRACIÓN LOCAL', { basesEn: '«Boletín Oficial de Islas Baleares» núm. 125, de 3 de octubre de 2026' }),
  conv('BOE-A-2026-6372', 'Resolución de 11 de marzo de 2026, del Ayuntamiento de Sa Pobla (Illes Balears), referente a la convocatoria para proveer una plaza.', 'Ayuntamiento de Sa Pobla', '2026-03-18', 'Técnico/a de Administración General', 'ADMINISTRACIÓN LOCAL', { basesEn: '«Boletín Oficial de Islas Baleares» núm. 29, de 5 de marzo de 2026' }),
  conv('BOE-A-2025-24464', 'Resolución de 26 de noviembre de 2025, de la Subsecretaría, por la que se convoca proceso selectivo para acceso, por promoción interna, al Cuerpo Especial de Instituciones Penitenciarias.', 'Subsecretaría, Ministerio del Interior', '2025-12-03', 'Cuerpo Especial de Instituciones Penitenciarias', 'MINISTERIO DEL INTERIOR'),
  conv('BOE-A-2025-24465', 'Resolución de 26 de noviembre de 2025, de la Subsecretaría, por la que se convoca proceso selectivo para acceso, por promoción interna, al Cuerpo Superior de Técnicos de Instituciones Penitenciarias, especialidad de Juristas y Psicólogos/Psicólogas.', 'Subsecretaría, Ministerio del Interior', '2025-12-03', 'Cuerpo Superior de Técnicos de Instituciones Penitenciarias', 'MINISTERIO DEL INTERIOR')
];
const boe = (identificador, fecha, departamento, titulo) => ({ identificador, fecha, departamento, titulo, fuenteId: 'boe' });
const boib = (identificador, fecha, organismoBoib, titulo) => ({ identificador, fecha, organismoBoib, departamento: organismoBoib, titulo, fuenteId: 'boib' });

test('vincular: misma fecha y organismo; el cuerpo desempata entre convocatorias del mismo día', () => {
  // INGESA convocó 3 categorías el 23-04-2026: gana la que nombra la misma categoría (no «Titulado/a Superior …»)
  assert.deepEqual(S.vincular(boe('BOE-A-2026-16585', '2026-07-30', 'MINISTERIO DE SANIDAD', 'Resolución de 15 de julio de 2026, del Instituto Nacional de Gestión Sanitaria, por la que se aprueba la relación provisional de personas admitidas y excluidas al proceso selectivo, por concurso-oposición, por el sistema general de acceso libre y promoción interna, para acceso a la condición de personal estatutario fijo en plazas de la categoría de Titulado/a Administrativo/a Administración Sanitaria, convocado por Resolución de 23 de abril de 2026.'), PACK), ['BOE-A-2026-10067']);
  // MITECO convocó Minas, Montes y Forestales el 11-12-2025 (y un ayuntamiento tiene una resolución del mismo día)
  assert.deepEqual(S.vincular(boe('BOE-A-2026-7379', '2026-04-01', 'MINISTERIO PARA LA TRANSICIÓN ECOLÓGICA Y EL RETO DEMOGRÁFICO', 'Resolución de 22 de marzo de 2026, de la Subsecretaría, por la que se modifica la composición del Tribunal calificador del proceso selectivo para ingreso, por el sistema general de acceso libre, en el Cuerpo de Ingenieros de Minas del Estado, convocado por Resolución de 11 de diciembre de 2025.'), PACK), ['BOE-A-2025-25927']);
  // dos convocatorias de Interior el 26-11-2025
  assert.deepEqual(S.vincular(boe('BOE-A-2026-3516', '2026-02-16', 'MINISTERIO DEL INTERIOR', 'Resolución de 12 de febrero de 2026, de la Subsecretaría, por la que se aprueba la relación definitiva de personas admitidas y excluidas del proceso selectivo para acceso, por promoción interna, en el Cuerpo Superior de Técnicos de Instituciones Penitenciarias, especialidad de Juristas y Psicólogos/as, convocado por Resolución de 26 de noviembre de 2025.'), PACK), ['BOE-A-2025-24465']);
  // por el código de la orden
  assert.deepEqual(S.vincular(boe('BOE-A-2026-18587', '2026-09-04', 'MINISTERIO DE LA PRESIDENCIA, JUSTICIA Y RELACIONES CON LAS CORTES', 'Orden PJC/930/2026, de 2 de septiembre, por la que se nombran los Tribunales calificadores n.º 2 y 3 del proceso selectivo para ingreso, por el sistema general de acceso libre y promoción interna, en el Cuerpo de Letrados de la Administración de Justicia, convocado por Orden PJC/144/2026, de 24 de febrero.'), PACK), ['BOE-A-2026-4685']);
  // también sin el departamento del sumario (solo con lo que lleva el pack)
  const sinDep = PACK.map(({ departamento, ...c }) => c);
  assert.deepEqual(S.vincular(boe('BOE-A-2026-7379', '2026-04-01', 'MINISTERIO PARA LA TRANSICIÓN ECOLÓGICA Y EL RETO DEMOGRÁFICO', 'Resolución de 22 de marzo de 2026, de la Subsecretaría, por la que se modifica la composición del Tribunal calificador del proceso selectivo para ingreso, por el sistema general de acceso libre, en el Cuerpo de Ingenieros de Minas del Estado, convocado por Resolución de 11 de diciembre de 2025.'), sinDep), ['BOE-A-2025-25927']);
});

test('vincular: si hay duda, no enlaza', () => {
  // UNED convocó DOS plazas idénticas el 11-09-2026: no se sabe cuál
  assert.deepEqual(S.vincular(boe('BOE-A-2026-22956', '2026-11-02', 'UNIVERSIDADES', 'Resolución de 22 de octubre de 2026, de la Universidad Nacional de Educación a Distancia, por la que se aprueba la relación provisional de personas admitidas y excluidas a las pruebas selectivas para la provisión, por el sistema general de acceso libre, de plaza de personal laboral, Grupo III, Nivel B, convocadas por Resolución de 11 de septiembre de 2026.'), PACK), []);
  // misma fecha (11-12-2025) pero el único candidato de su organismo nombra otro cuerpo
  assert.deepEqual(S.vincular(boe('X-1', '2026-03-01', 'MINISTERIO PARA LA TRANSICIÓN ECOLÓGICA Y EL RETO DEMOGRÁFICO', 'Resolución de 22 de marzo de 2026, de la Subsecretaría, por la que se modifica la composición del Tribunal calificador del proceso selectivo para ingreso en la Escala de Agentes Medioambientales, convocado por Resolución de 11 de diciembre de 2025.'), PACK), []);
  // otro organismo (Cortes Generales) con una fecha que coincide con la de convocatorias de un ministerio
  assert.deepEqual(S.vincular(boe('X-2', '2026-03-01', 'CORTES GENERALES', 'Resolución de 6 de octubre de 2026, conjunta de las Presidencias del Congreso de los Diputados y del Senado, por la que se modifica el Tribunal que ha de juzgar la oposición para la provisión de plazas del Cuerpo de Asesores Facultativos de las Cortes Generales, convocada por Resolución de 11 de diciembre de 2025.'), PACK), []);
  // trámite publicado ANTES que la convocatoria: imposible
  assert.deepEqual(S.vincular(boe('X-3', '2025-12-01', 'MINISTERIO PARA LA TRANSICIÓN ECOLÓGICA Y EL RETO DEMOGRÁFICO', 'Resolución de 22 de marzo de 2026, de la Subsecretaría, por la que se modifica la composición del Tribunal calificador del proceso selectivo para ingreso en el Cuerpo de Ingenieros de Minas del Estado, convocado por Resolución de 11 de diciembre de 2025.'), PACK), []);
  // sin referencia a la convocatoria en el título
  assert.deepEqual(S.vincular(boib('BOIB-2026-9266', '2026-09-17', 'AJUNTAMENT DE PALMA', 'Departament de Selecció i Provisió de Recursos Humans. Servei de Selecció. Llista provisional de persones admeses i excloses al concurs oposició, pel torn lliure, per cobrir 3 places d’Oficial de Bombers (taxa específica OPO 2025)'), PACK), []);
  assert.deepEqual(S.vincular(null, PACK), []);
  assert.deepEqual(S.vincular(boe('X-4', '2026-01-01', 'X', 'convocado por Resolución de 1 de enero de 2026'), []), []);
});

test('vincular: trámite del BOIB (catalán) ↔ extracto del BOE cuyas bases están en ese BOIB', () => {
  // BOIB-2026-10404: «treballador/a familiar» ↔ «Trabajador/a familiar» (bases en el BOIB núm. 125 de 3-10-2026)
  assert.deepEqual(S.vincular(boib('BOIB-2026-10404', '2026-10-17', 'AJUNTAMENT DE LLUCMAJOR', 'Rectificació d’errors detectats en l’Acord de la Junta de Govern del dia 30 de setembre de 2026 publicat al Butlletí Oficial de les illes Balears núm. 125, de 3 d’octubre de 2026, relatiu a la publicació de la convocatòria i les bases que han de regir les proves selectives per cobrir, com a personal laboral fix tres (3) places de treballador/a familiar del Grup VI del conveni col·lectiu del personal laboral de l’Ajuntament de Llucmajor, vacants a la plantilla, i incloses a l’oferta d’ocupació pública de l’any 2023'), PACK), ['BOE-A-2026-21016']);
  // BOIB-2026-2722: el mismo BOIB (núm. 29) lleva varias bases de sa Pobla; el BOE solo trae la de TAG → «arquitecte tècnic» no es esa
  assert.deepEqual(S.vincular(boib('BOIB-2026-2722', '2026-03-19', 'AJUNTAMENT DE SA POBLA', 'Esmena errada material bases plaça funcionari de carrera arquitecte tècnic, publicades al BOIB núm. 29 de 5/3/2026'), PACK), []);
});

/* ───────────── extraerFechaExamen ───────────── */
// BOIB-2026-11357 (Marratxí, arquitecte/a tècnic/a): fragmento real con otras fechas (decretos, boletines, reunión del tribunal)
const MARRATXI = [
  'Mitjançant Decret de l’Alcaldia núm. 5557 de data 2 de novembre de 2026, en ús de les competències atorgades per l’article 21.1.g de la Llei 7/1985, de 2 d’abril, Reguladora de les Bases del Règim Local, s’aprova la data de celebració del primer exercici de la convocatòria de proves selectives per a cobrir, mitjançant personal funcionari de carrera, dues places d’arquitecte/a tècnic/a al servei de l’Ajuntament de Marratxí, en els termes següents:',
  '“Atès que mitjançant Decret de l’Alcaldia núm. 230 de data 19 de gener de 2026 es va aprovar la convocatòria de proves selectives per a cobrir, mitjançant personal funcionari de carrera, dues places d’arquitecte/a tècnic/a al servei de l’Ajuntament de Marratxí (BOIB núm. 13 de 27 de gener de 2026 i BOE núm. 78 de 30 de març de 2026).',
  'Considerant que en reunió de data 21 d’octubre de 2026 el Tribunal qualificador ha acordat la data de celebració del primer exercici de la convocatòria (prova tipus test de coneixements del programa de temes generals) pel proper dia 2 de desembre de 2026 a les instal·lacions del negociat d’Ocupació, Formació i Treball de l’Ajuntament de Marratxí.',
  '1. Publicar la data de celebració del primer exercici (prova tipus test de coneixements del programa de temes generals) del procés selectiu convocat per a cobrir, com a funcionaris de carrera, dues places d’arquitecte/a tècnic/a al servei de l’Ajuntament de Marratxí, que tindrà lloc el proper dia 2 de desembre de 2026 a les 13:00 hores a les instal·lacions del negociat d’Ocupació, Formació i Treball de l’Ajuntament de Marratxí (c/. Balanguera, s/n - Marratxí CP 07141).'
].join('\n');

test('extraerFechaExamen: fecha, hora y lugar del primer ejercicio (catalán, real)', () => {
  const ex = S.extraerFechaExamen(MARRATXI);
  assert.equal(ex.fecha, '2026-12-02');
  assert.equal(ex.hora, '13:00');
  assert.equal(ex.lugar, 'instal·lacions del negociat d’Ocupació, Formació i Treball de l’Ajuntament de Marratxí (c/. Balanguera, s/n - Marratxí CP 07141)');
  assert.ok(MARRATXI.includes(ex.literal), 'el literal sale tal cual del texto');
  // una línea de un anexo (FOGAIBA): «9,00 h» y etiqueta «primer exercici (tipus test): dia …»
  assert.deepEqual(S.extraerFechaExamen('primer exercici (tipus test): dia 17 de setembre de 2026 a les 9,00 h'), { fecha: '2026-09-17', hora: '09:00', lugar: null, literal: 'primer exercici (tipus test): dia 17 de setembre de 2026 a les 9,00 h' });
  // castellano (ejemplo del encargo: en la caché no hay ningún anuncio en castellano con la fecha del examen)
  const es = S.extraerFechaExamen('El primer ejercicio se celebrará el día 14 de marzo de 2027, a las 10:00 horas, en la Facultad de Derecho.');
  assert.deepEqual([es.fecha, es.hora, es.lugar], ['2027-03-14', '10:00', 'Facultad de Derecho']);
});

test('extraerFechaExamen: varias fechas, plazos, sorteos y fechas de otros actos → null', () => {
  // BOIB-2026-2607 (FOGAIBA): fechas distintas por turno y especialidad → no hay UNA fecha del examen
  const fogaiba = ['ANNEX', 'DATES, HORARI I LLOCS DE REALITZACIÓ DELS EXERCICIS', '1. Torn de promoció interna:',
    'Tècnic/a superior, grup A, especialitats agronomia i informàtica, dia 14 de maig de 2026, a les 9,00h, a la sala de videoconferències del FOGAIBA, carrer Reina Constança, 4 de Palma.',
    'Tècnic/a superior, grup A, especialitat economia, dia 29 de maig de 2026, a les 9,00h, a la sala de videoconferències del FOGAIBA, carrer Reina Constança, 4 de Palma.',
    '2. Torn lliure per a les especialitats jurídica, agronomia, veterinària, informàtica, agrícola (Mallorca i Eivissa) i auxiliar:',
    'primer exercici (tipus test): dia 17 de setembre de 2026 a les 9,00 h', 'segon exercici (cas pràctic): dia 16 d’octubre de 2026 a les 9,00 h,'].join('\n');
  assert.equal(S.extraerFechaExamen(fogaiba), null);
  // BOE-A-2026-3529: plazo de solicitudes
  assert.equal(S.extraerFechaExamen('El plazo de presentación de solicitudes y documentos en las pruebas selectivas será desde el día 16 de febrero al 27 de marzo de 2026, ambos inclusive.'), null);
  // BOE-B-2026-10998
  assert.equal(S.extraerFechaExamen('El plazo de presentación de solicitudes comenzará el día 13 de abril a las 09:00 horas hasta el día 7de mayo a las 15:00 horas UTC +2.'), null);
  // BOE-A-2026-8618: orden de actuación por sorteo (fecha de otra resolución)
  assert.equal(S.extraerFechaExamen('En aquellas pruebas que lo requieran, el orden de actuación de las personas aspirantes se iniciará por aquéllas cuyo primer apellido comience por la letra «U», atendiendo, a estos efectos, a la ordenación alfabética resultante del listado de aspirantes admitidos, según lo establecido en la Resolución de 28 de julio de 2025, de la Secretaría de Estado de Función Pública.'), null);
  // BOIB 2026/12257: fecha de una orden, no de una prueba
  assert.equal(S.extraerFechaExamen('En cas de no posseir la titulació corresponent de català se’n podrà realitzar una prova específica, que realitzarà el Servei d’Assessorament Lingüístic municipal, que en cap cas serà equivalent a algun dels títols que s’especifiquen en l’ordre del Conseller d’Educació, Cultura i Universitat de 21 de febrer de 2013.'), null);
  // la reunión del tribunal y los decretos llevan fecha, pero no son el examen (sin la frase del examen no hay nada)
  assert.equal(S.extraerFechaExamen(MARRATXI.split('\n').slice(0, 2).join('\n')), null);
  // sintético (frase real sin el año): sin año escrito no se adivina
  assert.equal(S.extraerFechaExamen('que tindrà lloc el proper dia 2 de desembre a les 13:00 hores a les instal·lacions del negociat d’Ocupació de l’Ajuntament de Marratxí.'), null);
  assert.equal(S.extraerFechaExamen(''), null);
});

/* ───────────── ámbito ───────────── */
test('alcanceTramite / enAlcance: Estado + Illes Balears; los nombramientos «a propuesta de» otra comunidad, fuera', () => {
  const dep = 'MINISTERIO DE EDUCACIÓN, FORMACIÓN PROFESIONAL Y DEPORTES';
  const valenciana = boe('BOE-A-2026-4291', '2026-03-23', dep, 'Orden EFD/233/2026, de 13 de marzo, por la que, a propuesta de la Consejería de Educación, Cultura y Universidades de la Comunitat Valenciana, se nombra personal funcionario de carrera del Cuerpo de Profesores de Enseñanza Secundaria');
  assert.deepEqual(S.alcanceTramite(valenciana), { ambito: 'ccaa', ccaa: 'comunitat-valenciana' });
  assert.equal(S.enAlcance(valenciana, 'illes-balears'), false);
  const balear = boe('BOE-A-2026-18010', '2026-09-01', dep, 'Orden EFD/934/2026, de 28 de agosto, por la que, a propuesta de la Consejería de Educación y Universidades de la Comunidad Autónoma de las Illes Balears, se nombra personal funcionario de carrera de los Cuerpos de Profesores de Enseñanza Secundaria');
  assert.equal(S.enAlcance(balear, 'illes-balears'), true);
  assert.equal(S.enAlcance(boe('BOE-A-2026-2645', '2026-02-05', 'MINISTERIO DE HACIENDA', 'Resolución de 30 de enero de 2026, de la Subsecretaría, por la que se designa el Tribunal calificador del proceso selectivo para ingreso en el Cuerpo Técnico de Gestión Catastral, convocado por Resolución de 23 de diciembre de 2025.'), 'illes-balears'), true);
  assert.equal(S.enAlcance(boib('BOIB-2026-9266', '2026-09-17', 'AJUNTAMENT DE PALMA', 'Llista provisional …'), 'illes-balears'), true);
  assert.equal(S.enAlcance(boe('X', '2026-01-01', 'ADMINISTRACIÓN LOCAL', 'Resolución de 9 de febrero de 2026, del Ayuntamiento de Dénia (Alicante/Alacant), referente a la convocatoria para proveer una plaza.'), 'illes-balears'), false);
});

test('tipoTramite: «s’aproven pel procediment d’urgència la convocatòria … i es designa el tribunal» es una CONVOCATORIA (BOIB-2026-2433)', () => {
  assert.equal(S.tipoTramite('Resolució de la consellera de Presidència, Coordinació de l’Acció de Govern i Cooperació Local per la qual s’aproven pel procediment d’urgència la convocatòria, les bases, els temaris, els exercicis i es designa el tribunal qualificador del procés selectiu'), null);
  assert.equal(S.tipoTramite('Resolución por la que se aprueban por el procedimiento de urgencia la convocatoria y las bases del proceso selectivo'), null); // sintético
  assert.equal(S.tipoTramite('Resolució per la qual es designa el tribunal qualificador del procés selectiu de policia local'), 'tribunal');
});
