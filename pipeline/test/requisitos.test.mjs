// Tests del extractor de REQUISITOS para presentarse (pipeline/lib/requisitos.mjs). Sin red ni claves.
// Todos los textos son fragmentos REALES y literales de bases del BOE y del BOIB (caché del pipeline, illes-balears 2026): líneas
// exactas, sin tocar una coma, recortadas a las que hacen falta; se indica de qué publicación sale cada uno.
import test from 'node:test';
import assert from 'node:assert/strict';
import { extraerRequisitos, completarRequisitos, _interno } from '../lib/requisitos.mjs';

const CAMPOS = ['titulacion', 'grupo', 'catalan', 'carnet', 'edad', 'nacionalidad', 'tasa', 'presentacion'];
const reds = (r) => r.tasa.reducciones.map((x) => [x.motivo, x.tipo, x.categoria].filter(Boolean).join('/')).sort();

// BOIB-2026-11850 (Ajuntament de Pollença, peó de neteja, personal laboral fix)
const POLLENCA = "Vinculació: personal laboral fix\nGrup classificació professional: VI, assimilada al grup funcionarial AP\nBASE SEGONA. REQUISITS DELS ASPIRANTS\nPer prendre part en l'esmentat procediment selectiu els aspirants han de posseir o complir, en la data de finalització del termini assenyalat per a la presentació de sol·licituds, els requisits següents:\na) Ser espanyol/a o nacional d'un dels restants estats membres de la Unió Europea o d'aquells estats als quals sigui d'aplicació la lliure circulació de treballadors, en els termes prevists a la llei estatal que regula aquesta matèria.\nb) Tenir complerts els 16 anys i no excedir, en el seu cas, de l'edat màxima de jubilació forçosa per a l'accés a l'ocupació pública.\nc) Estar en possessió d'algun dels títols acadèmics següents o en condicions d'obtenir-lo a la data en la qual finalitzi el termini de presentació de sol·licituds:\nGraduat ESO o equivalent\nEn el supòsit d'haver presentat un títol equivalent a l'exigit, la persona aspirant haurà d'al·legar la norma que estableixi l'equivalència o adjuntar un certificat expedit per l'òrgan competent que acrediti l'esmentada equivalència. En el cas de titulacions obtingudes a l'estranger, s'haurà d'aportar la credencial que acrediti la corresponent homologació o la credencial per a l'exercici de la professió corresponent.\ng) Estar en possessió del certificat acreditatiu del coneixement de llengua catalana corresponent al nivell A2.\nBASE TERCERA. PRESENTACIÓ DE SOL·LICITUDS\nLa seva presentació es podrà fer en el Registre General de l'Ajuntament a través de les oficines d'assistència en matèria de registres ubicades al c/ del Calvari, 2, (07460 Pollença) i/o al c/ del Metge Llopis, 1, (07470 Port de Pollença), en horari d'atenció al públic (de 9.00 a 14.00 h) o per qualsevol dels mitjans admesos per l'article 16.4 de la Llei 39/2015, d'1 d'octubre, del procediment administratiu comú de les administracions públiques.\nEl model normalitzat de sol·licitud inclòs a l'annex de les bases també es trobarà a disposició de les persones interessades a la seu electrònica (http://ajpollenca.sedelectronica.es/), mitjançant un tràmit específic que farà referència expressa a aquest procediment selectiu. Així mateix també es facilitarà aquest model, dins la fitxa informativa pertinent, a les oficines d'assistència indicades en matèria de registre.";

// BOE-A-2026-24535 (Escala Auxiliar de Archivos, Bibliotecas y Museos; acceso libre y promoción interna)
const AGE_C1 = "3. Requisitos de las personas aspirantes\n3.1 Las personas aspirantes deberán poseer en el día de finalización del plazo de presentación de solicitudes y mantener hasta el momento de la toma de posesión como personal funcionario de carrera los requisitos exigidos.\nRequisitos generales de participación\n3.2 Nacionalidad: Las personas aspirantes deberán tener la nacionalidad española.\nTambién podrán participar, como personal funcionario, en igualdad de condiciones que los españoles, con excepción de aquellos empleos públicos que directa o indirectamente impliquen una participación en el ejercicio del poder público o en la salvaguardia de los intereses generales del Estado y de las Administraciones Públicas:\na) Las personas nacionales de los Estados Miembros de la Unión Europea.\nb) El/la cónyuge de los españoles y de los nacionales de otros Estados miembros de la Unión Europea, cualquiera que sea su nacionalidad siempre que no estén separados de derecho. Asimismo, con las mismas condiciones, podrán participar los/las descendientes menores de veintiún años o mayores de dicha edad que sean dependientes.\nc) Las personas incluidas en el ámbito de aplicación de los Tratados Internacionales celebrados por la Unión Europea y ratificados por España en los que sea de aplicación la libre circulación de trabajadores.\nLas personas aspirantes no residentes en España incluidas en el apartado b), así como las personas extranjeras incluidas en el apartado c), deberán acompañar a su solicitud, documento que acredite las condiciones que se alegan. Todo ello en aplicación de lo dispuesto en el Real Decreto 543/2001, de 18 de mayo, sobre acceso al empleo público de la Administración General del Estado y sus Organismos públicos de nacionales de otros Estados a los que es de aplicación el derecho a la libre circulación de trabajadores.\n3.3 Capacidad: Poseer la capacidad funcional para el desempeño de las tareas.\n3.4 Edad: Tener cumplidos dieciséis años y no exceder, en su caso, de la edad máxima de jubilación forzosa.\n3.5 Habilitación: No haber sido separado mediante expediente disciplinario del servicio de cualquiera de las Administraciones Públicas o de los Organismos Constitucionales o Estatutarios de las Comunidades Autónomas, ni hallarse en inhabilitación absoluta o especial para empleos o cargos públicos por resolución judicial, para el acceso a cuerpos o escalas de funcionarios de carrera, ni pertenecer al mismo cuerpo o escala al que se presenta. En el caso de las pruebas limitadas al acceso a una especialidad de un cuerpo o escala, no tener previamente reconocida la misma.\nEn caso de ser nacional de otro Estado, no hallarse inhabilitado/a o en situación equivalente ni haber sido sometido/a a sanción disciplinaria o equivalente que impida, en su Estado, en los mismos términos el acceso al empleo público.\n3.6 El personal funcionario español de Organismos Internacionales podrá acceder al empleo público siempre que posea la titulación requerida y supere los correspondientes procesos selectivos.\nEste personal tiene derecho a solicitar a la Comisión Permanente de Homologación la exención de la realización de pruebas encaminadas a acreditar conocimientos ya exigidos para el desempeño de sus puestos de origen. Esta petición deberá efectuarse con anterioridad al último día del plazo de presentación de solicitudes para participar en el proceso correspondiente y se acompañará de la acreditación de convocatorias, programas y pruebas superadas, así como de la correspondiente certificación expedida por el Organismo Internacional en cuestión. A estos efectos, se tendrá en cuenta lo establecido en el Real Decreto 182/1993, de 5 de febrero, sobre el acceso de funcionarios de nacionalidad española de Organismos internacionales a los cuerpos y escalas de la Administración General del Estado.\nTitulación\n3.7 Las personas aspirantes deberán estar en posesión o en condiciones de obtener el título de Bachiller o Técnico a la fecha de finalización del plazo de presentación de solicitudes. Se entenderá que se está en condiciones de obtener dicho título mediante el certificado del órgano educativo competente que acredite la superación de todas las asignaturas o créditos ECTS exigidos y, en su caso, el abono de las tasas académicas correspondientes a la expedición del título.\nAsimismo, se estará a lo establecido en la Orden EDU/1603/2009, de 10 de junio, por la que se establecen equivalencias con los títulos de Graduado en Educación Secundaria Obligatoria y de Bachiller regulados en la Ley Orgánica 2/2006, de 3 de mayo, de Educación, modificada mediante Orden EDU/520/2011, de 7 de marzo.\n3.8 A la fecha de finalización del plazo de presentación de solicitudes, las personas aspirantes con titulaciones obtenidas en el extranjero deberán estar en posesión de la correspondiente credencial de homologación o, en su caso, del correspondiente certificado de equivalencia. Este requisito no se aplicará a aquellas personas que hubieran obtenido el reconocimiento de su cualificación profesional, en el ámbito de las profesiones reguladas, al amparo de las disposiciones de derecho de la Unión Europea.\nRequisitos específicos para el acceso por el sistema de promoción interna\nLas personas aspirantes que concurran por promoción interna deberán cumplir, además de todos los anteriores, los siguientes requisitos específicos:\nPersonal funcionario\n3.9 Pertenecer como personal funcionario de carrera a alguno de los siguientes colectivos:\na) De los cuerpos o escalas de la Administración General del Estado del subgrupo C2.\nb) De los cuerpos o escalas postales y telegráficos, adscritos al subgrupo C2.\nc) De los cuerpos o escalas del subgrupo C2 de las demás Administraciones públicas incluidas en el artículo 2.1 del texto refundido de la Ley del Estatuto Básico del Empleado Público que estén desempeñando como personal funcionario de carrera un puesto de trabajo en la Administración General del Estado y hayan obtenido destino definitivo en la misma.\n3.10 Tener una antigüedad de, al menos, dos años en servicio activo en los cuerpos o escalas del subgrupo C2 mencionados en el punto 3.9 y en los términos previstos en el mismo.\n4. Solicitudes\n4.2 Para participar en estas pruebas selectivas se deberá cumplimentar y presentar electrónicamente la solicitud de admisión en el modelo oficial 790, en el Punto de Acceso General (https://ips.redsara.es/IPSC/secure/buscarConvocatorias). La no presentación de la solicitud en tiempo y forma supondrá la exclusión de la persona aspirante.\nPago de las tasas\n4.11 El importe de la tasa por derechos de examen para el sistema general de acceso libre será de 15,57 euros y para las familias numerosas de categoría general de 7,79 euros; para promoción interna y cambio de régimen jurídico el importe de la tasa por derechos de examen será, con carácter general de 7,79 euros, y para las familias numerosas de categoría general 3,90 euros.\n4.14 Estarán exentas del pago de esta tasa:\na) Las personas con un grado de discapacidad igual o superior al 33%, que deberán acompañar a la solicitud el certificado acreditativo de tal condición. No será necesario presentar este certificado cuando la condición de discapacidad haya sido reconocida en alguna de las Comunidades Autónomas que figuran en la dirección http://administracion.gob.es/PAG/PID. En este caso, el órgano gestor podrá verificar esta condición mediante el acceso a la Plataforma de Intermediación de Datos de las Administraciones Públicas ofrecido a través del servicio Inscripción en Pruebas Selectivas, salvo oposición expresa de la persona interesada.\nb) Las personas que figurasen como demandantes de empleo durante el plazo, al menos, de un mes anterior a la fecha de publicación de la convocatoria en el «Boletín Oficial del Estado». Serán requisitos para el disfrute de la exención:\nc) Las familias numerosas en los términos del artículo 12.1.c) de la Ley 40/2003, de 18 de noviembre, de Protección a las Familias Numerosas. Tendrán derecho a una exención del 100 por 100 de la tasa los miembros de familias de la categoría especial y a una bonificación del 50 por 100 los que fueran de la categoría general. La condición de familia numerosa se acreditará mediante el correspondiente título actualizado.\nd) Las víctimas del terrorismo, entendiendo por tales, las personas que hayan sufrido daños físicos o psíquicos como consecuencia de la actividad terrorista y así lo acrediten mediante sentencia judicial firme o en virtud de resolución administrativa por la que se reconozca tal condición, su cónyuge o persona que haya convivido con análoga relación de afectividad, el/la cónyuge del fallecido/a y los/las hijos/as de las personas heridas y fallecidas.";

// BOIB-2026-11832 (Consell Insular de Menorca, baremo de méritos)
const MERITOS = "5.1. Pel certificat de coneixements corresponent al nivell B2: 2,5 punts.\n5.2. Pel certificat de coneixements corresponent al nivell C1: 3 punts.\n5.3. Pel certificat de coneixements corresponent al nivell C2: 3,5 punts.\n5.4. Pel certificat de coneixements corresponent al nivell LA (antic E): 1,5 punts.\n5.5. Només es valora el certificat de més nivell, excepte en el cas del certificat LA, de coneixements de llenguatge administratiu, en què la puntuació s'acumula a l'altre certificat de més nivell que s'aporti. Únicament es valoren els certificats de nivell superior al que s'exigeixi per al lloc al qual s'opta.";

// BOE-A-2026-24335 (INGESA: identificación y órgano de selección)
const TRIBUNAL_DNI = "8.8 El órgano de selección podrá requerir, en cualquier momento del proceso selectivo, la acreditación de la identidad de las personas aspirantes, quienes deberán concurrir a la celebración del ejercicio con DNI, NIE, pasaporte o permiso de conducir. Asimismo, si tuviera conocimiento de que alguna de las personas aspirantes no cumple cualquiera de los requisitos exigidos en la convocatoria, deberá proponer su exclusión a la autoridad convocante, previa audiencia de la persona interesada.\n11.4 Los miembros del órgano de selección, tanto titulares como suplentes, deberán ostentar la condición de personal funcionario de carrera, estatutario fijo o laboral fijo de las Administraciones Públicas o de los Servicios de Salud, en plaza o categoría para la que se requiere poseer titulación del nivel académico igual o superior a la exigida para el ingreso, en las respectivas categorías que se convocan. No puede formar parte de los órganos de selección, el personal de elección o designación política, el personal temporal ni el personal eventual, ni quienes tengan la consideración de alto cargo de acuerdo con lo establecido en la Ley 3/2015, de 30 de marzo, reguladora del ejercicio del alto cargo de la Administración General del Estado.";

// BOE-A-2026-24164 (extracto del BOE que remite a las bases del BOIB)
const EXTRACTO = "En el «Boletín Oficial de Islas Baleares» número 145, de 12 de noviembre de 2026, se han publicado las bases que han de regir la convocatoria para proveer:\nTres plazas de Ayudante de cocina de la plantilla de personal laboral fijo, por el sistema de concurso-oposición, en turno libre.\nEl plazo de presentación de solicitudes será de veinte días hábiles a contar desde el siguiente al de la publicación de esta resolución en el «Boletín Oficial del Estado».\nLos sucesivos anuncios referentes a esta convocatoria, cuando procedan de conformidad con las bases, se harán públicos en la forma prevista en las propias bases.\nFormentera, 12 de noviembre de 2026.–La Vicepresidenta, Verónica Castelló Pérez.";

// BOIB-2026-11062 (Ajuntament de Ferreries, oficial de policia local)
const FERRERIES = "Segona. Condicions d'admissió d'aspirants\nPer prendre part en el procés selectiu per promoció, els aspirants hauran de reunir al moment que s'acabi el termini per sol·licitar la participació en els processos selectius, els següents requisits:\nTenir la nacionalitat espanyola.\nTenir divuit anys complerts.\nEstar en possessió del títol de batxillerat, tècnic o equivalent, o estar en condicions d'obtenir-lo en la data en què expiri el termini de presentació de sol·licituds. En el cas de titulacions expedides a l'estranger, caldrà aportar l'homologació corresponent del Ministeri d'Educació, Cultura i Esport.\nNo sofrir cap malaltia o el defecte físic o psicofísic que impedeixi o disminueixi el desenvolupament correcte de les funcions.\nNo haver estat separat del servei de l'administració local, autonòmica o estatal, ni estar inhabilitat per exercir la funció pública.\nNo tenir antecedents penals per delictes dolosos.\nPosseir els permisos de conduir de les classes A2 i B en vigor.\nComprometre's a portar armes i, si escau, a utilitzar-les, mitjançant una declaració jurada.\nEstar en possessió del nivell B2 del coneixement de la llengua catalana. Els certificats han de ser els expedits per l'Escola Balear d'Administració Pública, o els expedits o homologats per la conselleria competent en matèria de política lingüística, o els reconeguts segons l'Ordre del conseller d'Educació, Cultura i Universitats de 21 de febrer de 2013.\nTenir la condició de personal funcionari de carrera del cos de Policia Local de l'Ajuntament de Ferreries i una antiguitat mínima de dos anys en la categoria immediatament inferior.";

// BOIB-2026-6497 (Fundació s'Estel, annex 6: requisits de titulació per lloc)
const VARIAS_PLAZAS = "​​​​​​​ANNEX 6 Requisits de titulació\nLes titulacions exigides per a les diferents categories i especialitats o llocs de treball individualitzats convocats, així com el nivell de coneixements de català i altres requisits, s'indiquen a continuació:\nGRUP B\nL0187000D\nEDUCADOR/A SOCIAL O HABILITAT\nTitulació:\nDiplomatura en Educació Social o habilitació de la disposició transitòria tercera lletra b) de la Llei 8/2002, de creació del Col·legi d'Educadors Socials de les Illes Balears.\nNivell de català:\nNivell B2 o equivalent\nAltres requisits:\nCarnet de conduir B\nGRUP B\nL01870009\nTREBALLADOR/TREBALLADORA SOCIAL\nTitulació:\nDiplomatura en Treball Social\nNivell de català:\nNivell B2 o equivalent\nAltres requisits:\nCarnet de conduir B";

// BOIB, bases de BOE-A-2026-24164 (Consell Insular de Formentera, ajudant de cuina)
const RESIDENTES = "Tercera.- Requisits dels Aspirants.\n3.1. Per tenir la condició d'aspirant i ser admeses als processos selectius que es convoquin, les persones interessades han de complir, en la data d'acabament del termini de presentació de sol·licituds de cadascuna de les convocatòries i durant el procés selectiu, els requisits següents:\na) Tenir la nacionalitat espanyola o d'un estat membre de la Unió Europea o la dels estats als quals, en virtut de tractats internacionals subscrits per la Unió Europea i ratificats per Espanya, sigui aplicable la lliure circulació de treballadors, o, per tractar-se de personal laboral, els estrangers amb residència legal a Espanya, amb excepció de les places que directament o indirectament impliquin una participació en l'exercici del poder públic o en les funcions que tenen per projecte la salvaguarda dels interessos de l'Estat o les administracions públiques.";

// BOIB, bases de BOE-A-2026-8446 (Consell de Mallorca)
const TAXA_CAT = "4.4. Pagament de la taxa dels drets d'examen\n4.4.1. La quantia de la taxa del dret d'examen és de 13,77 euros, d'acord amb el que disposa l'article 4 de l'Ordenança fiscal reguladora de la taxa pel servei de selecció de personal en l'àmbit del Consell Insular de Mallorca i dels seus organismes autònoms (BOIB núm. 35, de 20 de març de 2018 modificat pel BOIB núm. 107, de 13 d'agost de 2022), que s'haurà d'abonar dins el termini de presentació d'instàncies, sense que es pugui abonar en cap altre moment.\nLes bonificacions i excepcions s'hauran de calcular en la data en què finalitza el termini de presentació d'instàncies:\n4.4.2. Exempcions, reduccions i bonificacions de quota.\nEstan exempts, en el percentatge determinat, en el pagament de la quota íntegra de la taxa els subjectes passius següents:\nA1 – Aspirants que tinguin la condició de membre de família nombrosa de categoria general en la data en què finalitza el termini per formular la sol·licitud per participar en el procés selectiu (exempció del 50 %).\nA2 – Aspirants que tinguin la condició de membre de família nombrosa de categoria especial en la data en què finalitza el termini per formular la sol·licitud per participar en el procés selectiu (exempció del 100 %).\nB – Aspirants amb grau de discapacitat igual o superior al 33 % (exempció del 100 %).\nC – Aspirants en situació d'atur que així figurin inscrits en els serveis públics d'ocupació durant un termini de, al manco, 1 mes abans de la data de publicació de la convocatòria (exempció del 100 %).\nD – Aspirants que formen part d'una família monoparental (exempció del 50 %). S'entén que formen part d'una família monoparental tots els supòsits inclosos a l'article 7 de la llei 8/2018 de 31 de juliol de suport a les famílies.";

// BOE-A-2026-20614 (Fuerzas Armadas)
const EDAD_CATEG = "b) Tener cumplidos o cumplir en el año en curso dieciocho (18) años de edad y no alcanzar en el año 2027 una edad máxima de cincuenta y ocho (58) años para las plazas de las categorías de oficial y de suboficial, y de cincuenta y cinco (55) años para la categoría de tropa y marinería.";

// BOE-A-2025-26901
const RD543 = "3.2 Nacionalidad: sólo podrán participar los candidatos de nacionalidad española, según lo establecido en el anexo del Real Decreto 543/2001, de 18 de mayo, sobre acceso al empleo público de la Administración General del Estado y sus Organismos públicos de nacionales de otros Estados a los que es de aplicación el derecho a la libre circulación de trabajadores.";

// BOE-A-2026-24358 (Ayuntamiento de Capdepera, extracto)
const ESCALA = "En el «Boletín Oficial de las Illes Balears» núm. 108, de 29 de agosto de 2026, se han publicado las bases que han de regir la convocatoria para proveer:\nTres plazas de Técnico/a Administración General, pertenecientes a la escala de Administración General, subescala Técnica y clase Superior, por el sistema de concurso-oposición, en turno libre.";

// BOIB, bases de BOE-A-2026-23450 (Ajuntament, auxiliar de clínica, personal laboral fix)
const ASIMILADA = "Vinculació: personal laboral fix\nGrup classificació professional: III, assimilada al grup funcionarial C1";

// BOE-A-2025-26734 (Cuerpo de Abogados del Estado)
const LICENCIADO = "3.1 Las personas candidatas deberán poseer en el día de finalización del plazo de presentación de solicitudes y mantener hasta el momento de la toma de posesión como personal funcionario de carrera los requisitos exigidos.\n3.7 Las personas aspirantes deberán estar en posesión o en condiciones de obtener el título de Licenciado en Derecho o Graduado en Derecho, a la fecha de fin del plazo de presentación de solicitudes. Se entenderá que se está en condiciones de obtener dicho título mediante el certificado del órgano educativo competente que acredite la superación de todas las asignaturas o créditos ECTS exigidos y, en su caso, el abono de las tasas académicas correspondientes a la expedición del título.";

// BOE-A-2025-26898
const DIPLOMADO = "3.1 Las personas candidatas deberán poseer en el día de finalización del plazo de presentación de solicitudes y mantener hasta el momento de la toma de posesión como personal funcionario de carrera los requisitos exigidos.\n3.7 Las personas aspirantes deberán estar en posesión o en condiciones de obtener el título de Diplomado Universitario, Ingeniero Técnico, Arquitecto Técnico o Grado a la fecha de fin del plazo de presentación de solicitudes. Se entenderá que se está en condiciones de obtener dicho título mediante el certificado del órgano educativo competente que acredite la superación de todas las asignaturas o créditos ECTS exigidos y, en su caso, el abono de las tasas académicas correspondientes a la expedición del título.";

// BOE-A-2025-27069
const TASA_PROMO = "Pago de las tasas\n4.10 El importe de la tasa por derechos de examen será de 31,10 euros para el sistema general de acceso libre y de 15,55 euros para el sistema de promoción interna. El importe reducido para familias numerosas será de 15,55 euros y de 7,78 euros respectivamente.";

test('catalán (Pollença, laboral fix): grupo «assimilada al grup funcionarial AP», UE, 16 años, «Graduat ESO» en lista, A2, registro + art. 16.4 → ambas', () => {
  const r = extraerRequisitos(POLLENCA);
  assert.equal(r.grupo, 'AP');
  assert.equal(r.grupoPor, 'texto');
  assert.match(r.literal.grupo, /assimilada al grup funcionarial AP/);
  assert.equal(r.nacionalidad, 'ue');
  assert.deepEqual(r.edad, { min: 16, max: null });
  assert.equal(r.titulacion, 'Graduat ESO o equivalent');
  assert.equal(r.nivelTitulacion, 'eso');
  assert.equal(r.catalan, 'A2');
  assert.deepEqual(r.presentacion, { sede: 'http://ajpollenca.sedelectronica.es/', medios: 'ambas' });
  assert.equal(r.carnet, null);
  assert.equal(r.tasa, null, 'sin importe en el fragmento no hay tasa');
});

test('castellano (AGE, libre + promoción interna): C1 por la titulación (no el C2 de origen de la promoción), tasa del acceso libre y exenciones', () => {
  const r = extraerRequisitos(AGE_C1);
  assert.equal(r.titulacion, 'título de Bachiller o Técnico');
  assert.equal(r.nivelTitulacion, 'bachiller-tecnico');
  assert.equal(r.grupo, 'C1', '«De los cuerpos o escalas … del subgrupo C2» es el grupo de ORIGEN de la promoción interna');
  assert.equal(r.grupoPor, 'titulacion');
  assert.equal(r.nacionalidad, 'ue', '«deberán tener la nacionalidad española. También podrán participar … nacionales de los Estados Miembros de la UE»');
  assert.deepEqual(r.edad, { min: 16, max: null });
  assert.equal(r.tasa.euros, 15.57, 'el importe del acceso libre, no el de promoción interna (7,79)');
  assert.deepEqual(reds(r), ['desempleo/exencion', 'discapacidad/exencion', 'familia-numerosa/exencion/especial', 'familia-numerosa/reduccion/general', 'victimas-terrorismo/exencion']);
  const general = r.tasa.reducciones.find((x) => x.categoria === 'general');
  assert.equal(general.euros, 7.79);
  assert.equal(general.porcentaje, 50);
  assert.deepEqual(r.presentacion, { sede: 'https://ips.redsara.es/IPSC/secure/buscarConvocatorias', medios: 'electronica' });
  assert.equal(r.catalan, null);
});

test('policía local (Ferreries): solo nacionalidad española, 18 años, Bachiller/Técnico, permisos A2 y B, catalán B2', () => {
  const r = extraerRequisitos(FERRERIES);
  assert.equal(r.nacionalidad, 'espanola');
  assert.deepEqual(r.edad, { min: 18, max: null });
  assert.equal(r.titulacion, 'títol de batxillerat, tècnic o equivalent');
  assert.equal(r.nivelTitulacion, 'bachiller-tecnico');
  assert.deepEqual(r.carnet, ['A2', 'B']);
  assert.equal(r.catalan, 'B2');
  assert.equal(r.grupo, 'C1');
  assert.equal(r.grupoPor, 'titulacion', 'personal funcionari de carrera + Bachiller/Técnico → C1 (TREBEP art. 76)');
});

test('negativos: méritos de catalán («nivell C1: 3 punts»), identificación con permiso de conducir, tribunal «igual o superior» y extracto del BOE → null', () => {
  assert.equal(extraerRequisitos(MERITOS), null);
  assert.equal(extraerRequisitos(TRIBUNAL_DNI), null);
  assert.equal(extraerRequisitos(EXTRACTO), null);
  assert.equal(extraerRequisitos(''), null);
  assert.equal(extraerRequisitos(null), null);
});

test('varias plazas con titulaciones distintas: titulación null con motivo; lo común (catalán B2, permiso B) sí', () => {
  const r = extraerRequisitos(VARIAS_PLAZAS);
  assert.equal(r.titulacion, null);
  assert.equal(r.nivelTitulacion, null);
  assert.match(r.motivos.titulacion, /distintas/);
  assert.equal(r.catalan, 'B2');
  assert.deepEqual(r.carnet, ['B']);
  assert.equal(r.grupo, null, '«GRUP B» sin saber si es funcionario o convenio laboral: no se arriesga');
});

test('nacionalidad: «estrangers amb residència legal» → cualquiera; «sólo … nacionalidad española» (RD 543/2001) → española', () => {
  assert.equal(extraerRequisitos(RESIDENTES).nacionalidad, 'cualquiera');
  const r = extraerRequisitos(RD543);
  assert.equal(r.nacionalidad, 'espanola', 'el título del RD 543/2001 nombra la libre circulación, pero el cuerpo está reservado a españoles');
});

test('tasa en catalán: 13,77 € con «exempció del 50 %» (reducción) y «exempció del 100 %» (exención)', () => {
  const r = extraerRequisitos(TAXA_CAT);
  assert.equal(r.tasa.euros, 13.77);
  assert.deepEqual(reds(r), ['desempleo/exencion', 'discapacidad/exencion', 'familia-monoparental/reduccion', 'familia-numerosa/exencion', 'familia-numerosa/reduccion/general']);
  assert.equal(r.tasa.reducciones.find((x) => x.motivo === 'familia-monoparental').porcentaje, 50);
  assert.equal(r.tasa.reducciones.find((x) => x.categoria === 'general').porcentaje, 50);
});

test('tasa AGE: 31,10 € del acceso libre (no los 15,55 de promoción interna) y 15,55 € reducido para familias numerosas', () => {
  const r = extraerRequisitos(TASA_PROMO);
  assert.equal(r.tasa.euros, 31.1);
  assert.deepEqual(r.tasa.reducciones.map((x) => [x.motivo, x.tipo, x.euros]), [['familia-numerosa', 'reduccion', 15.55]]);
});

test('edad: un máximo distinto por categoría (58 oficial / 55 tropa) no da un máximo común', () => {
  const r = extraerRequisitos(EDAD_CATEG);
  assert.deepEqual(r.edad, { min: 18, max: null });
  assert.match(r.motivos.edad, /categor/);
});

test('grupo: escala/subescala/clase (extracto de Capdepera) → A1 por escala; «assimilada al grup funcionarial C1» → C1 literal', () => {
  const e = extraerRequisitos(ESCALA);
  assert.equal(e.grupo, 'A1');
  assert.equal(e.grupoPor, 'escala');
  assert.match(e.literal.grupo, /subescala Técnica y clase Superior/);
  const a = extraerRequisitos(ASIMILADA);
  assert.equal(a.grupo, 'C1');
  assert.equal(a.grupoPor, 'texto');
});

test('grupo por titulación (funcionarios): Licenciatura → A1; Diplomatura/Ingeniería Técnica → A2', () => {
  const l = extraerRequisitos(LICENCIADO);
  assert.equal(l.titulacion, 'título de Licenciado en Derecho o Graduado en Derecho');
  assert.equal(l.grupo, 'A1');
  assert.equal(l.grupoPor, 'titulacion');
  const d = extraerRequisitos(DIPLOMADO);
  assert.equal(d.nivelTitulacion, 'grado');
  assert.equal(d.grupo, 'A2');
});

test('nivel de la titulación: el mínimo de las alternativas; «Ingeniero Técnico» no es «Técnico» de FP; sin nivel claro → null', () => {
  const { nivelDe } = _interno;
  assert.equal(nivelDe('títol de batxillerat, tècnic o equivalent'), 'bachiller-tecnico');
  assert.equal(nivelDe('título de Ingeniero Técnico en Topografía'), 'grado');
  assert.equal(nivelDe('título de Licenciado, Grado, Diplomado Universitario, Ingeniero Técnico, Arquitecto Técnico o equivalentes'), 'grado');
  assert.equal(nivelDe('Títol de graduat/graduada en educació secundària obligatòria'), 'eso');
  assert.equal(nivelDe('título de Técnico Superior en Formación Profesional, de las familias profesionales de Química y Sanidad'), 'tecnico-superior');
  assert.equal(nivelDe('Certificat estudis primaris'), 'certificado-escolaridad');
  assert.equal(nivelDe('títol de doctor en Biologia Funcional i Genòmica'), 'doctor');
  assert.equal(nivelDe('Títol de Formació Bàsica en Seguretat Marítima'), null);
  // «grau … i màster»: se exigen los dos; «grau i màster o llicenciatura»: basta la licenciatura
  assert.equal(nivelDe("titulació de grau en Psicologia i màster relacionat amb l'àmbit de les ciències de la salut"), 'master');
  assert.equal(nivelDe('titulació de grau i màster o llicenciatura en Biologia, Biomedicina, Bioenginyeria, Bioquímica o afins'), 'grado');
});

test('literal: cada dato devuelto lleva un trozo EXACTO del texto de origen (≤ 300 caracteres)', () => {
  const textos = [POLLENCA, AGE_C1, FERRERIES, VARIAS_PLAZAS, RESIDENTES, RD543, TAXA_CAT, TASA_PROMO, EDAD_CATEG, ESCALA, ASIMILADA, LICENCIADO, DIPLOMADO];
  for (const t of textos) {
    const r = extraerRequisitos(t);
    assert.ok(r, 'devuelve requisitos');
    for (const k of CAMPOS) {
      if (r[k] != null) assert.ok(typeof r.literal[k] === 'string' && r.literal[k].trim() && t.includes(r.literal[k]), `literal de ${k} no está en el texto`);
      else assert.equal(r.literal[k], undefined);
    }
    for (const v of Object.values(r.literal)) assert.ok(v.length <= 300 && t.includes(v));
    for (const x of (r.tasa && r.tasa.reducciones) || []) assert.ok(x.literal.length <= 300 && t.includes(x.literal));
  }
});

test('completarRequisitos: mandan las bases; lo que falta se completa con el otro texto y se anota en «completados»', () => {
  const bases = extraerRequisitos(LICENCIADO), otro = extraerRequisitos(TASA_PROMO);
  const r = completarRequisitos(bases, otro);
  assert.equal(r.titulacion, bases.titulacion);
  assert.equal(r.grupo, 'A1');
  assert.equal(r.tasa.euros, 31.1);
  assert.deepEqual(r.completados, ['tasa']);
  assert.ok(TASA_PROMO.includes(r.literal.tasa) && LICENCIADO.includes(r.literal.titulacion));
  assert.equal(completarRequisitos(null, null), null);
  assert.deepEqual(completarRequisitos(null, otro).completados, ['tasa']);
  assert.equal(completarRequisitos(bases, null), bases);
});
