// Etapas del pipeline (cada una lee/escribe pipeline/work/<ccaa>/<etapa>.json para poder reanudar o relanzar solo una).
// Las descargas (HTTP) y las llamadas LLM van cacheadas en disco por hash, así que relanzar una etapa no repite trabajo.
import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFile, readJsonSafe, norm, sha1, addDays, isoDate } from './util.mjs';
import * as CV from './convocatorias.mjs';
import * as BOE from '../sources/boe.mjs';
import * as BOIB from '../sources/boib.mjs';
import { extraerTemarios, verificarTemario, enlazarLeyes } from './temario.mjs';
import { extraerFormatoExamen } from './examen.mjs';
import * as SEG from './seguimiento.mjs';
import { extraerRequisitos, completarRequisitos } from './requisitos.mjs';
import { CATALOGO_LEYES, cargarLey, leyIdDe, leyPorBoeId, compactarEstructura } from './leyes.mjs';
import { generarPreguntas, seleccionarArticulos, repartirPosiciones, citaOtraLey } from './preguntas.mjs';
import { ccaaPorId } from './ccaa.mjs';
import { areasUsadas } from './pack.mjs';
import { MAX_PACK_BYTES, LEYES_COMUNES_ID } from '../validate.mjs';

export const ADAPTADORES = { boe: BOE, boib: BOIB };
export const adaptadoresDe = (ccaa) => ['boe', ...(BOIB.ccaaSoportadas.includes(ccaa) ? ['boib'] : [])];

export const workPath = (pipeDir, ccaa, etapa) => path.join(pipeDir, 'work', ccaa, `${etapa}.json`);
export const leerEtapa = (ctx, etapa) => readJsonSafe(workPath(ctx.pipeDir, ctx.ccaa, etapa), null);
export const guardarEtapa = (ctx, etapa, datos) => atomicWriteFile(workPath(ctx.pipeDir, ctx.ccaa, etapa), JSON.stringify(datos));

/* ───────────────────────── 1. sumarios ───────────────────────── */
export async function etapaSumarios(ctx) {
  const { desde, hasta, fetcher, log, hoy, ccaa } = ctx;
  log('Etapa sumarios: BOE…');
  const boe = await BOE.fetchConvocatorias({ desde, hasta, fetcher, log, hoy });
  const out = { boe: { items: [], cobertura: boe.cobertura, errores: boe.errores, total: boe.items.length }, boib: null };
  // Se guardan solo las que parecen convocatorias de ACCESO (el resto: contadores).
  const tipos = { acceso: 0, provision: 0, otro: 0 };
  // Solo la sección II.B contiene convocatorias de ACCESO. Se revisaron III y V.B (en 2026: 27 coincidencias, todas ayudas, becas, cursos,
  // expropiaciones o academias, ninguna oposición): se cuentan pero no se aceptan.
  let otrasSecciones = 0;
  for (const i of boe.items) {
    const t = CV.tipoConvocatoria(i); tipos[t]++;
    if (t === 'acceso') { if (i.seccion === '2B') out.boe.items.push(i); else otrasSecciones++; }
  }
  out.boe.tipos = tipos; out.boe.otrasSeccionesDescartadas = otrasSecciones;
  // Trámites de las convocatorias (listas de admitidos, fecha del examen, aprobados, nombramientos…; 1-dic-2026): solo los del Estado y de
  // esta comunidad, con lo justo para enlazarlos (lib/seguimiento.mjs). El BOIB ya se guarda entero (sección II).
  out.boe.tramites = (boe.tramites || []).filter((i) => SEG.tiposTramite(i.titulo).length && SEG.enAlcance(i, ccaa))
    .map(({ identificador, titulo, fecha, seccion, departamento, epigrafe, urlHtml }) => ({ identificador, titulo, fecha, seccion, departamento, epigrafe, urlHtml }));
  if (adaptadoresDe(ccaa).includes('boib') && !ctx.args['no-boib']) {
    log('Etapa sumarios: BOIB…');
    const margen = addDays(desde, -75); // las bases de las convocatorias locales del BOE suelen estar en un BOIB anterior
    const b = await BOIB.fetchConvocatorias({ desde: margen, hasta, fetcher, log, hoy });
    out.boib = { items: b.items, cobertura: b.cobertura, errores: b.errores, desde: margen };
  }
  guardarEtapa(ctx, 'sumarios', out);
  log(`  BOE: ${boe.items.length} publicaciones en II.B/III/V.B, ${out.boe.items.length} de acceso, ${out.boe.tramites.length} trámites · BOIB: ${out.boib ? out.boib.items.length : '—'} publicaciones`);
  return out;
}

/* ───────────────────────── 2. clasificar (ámbito/comunidad + alcance) ───────────────────────── */
const RE_LOCAL_BOIB = /ajuntament|consell insular|consell de (?:mallorca|menorca|formentera)|mancomunitat|consorci|entitat local|ens local/i;
export function ambitoBoib(item) {
  const org = item.organismoBoib || item.departamento || '';
  return { ambito: RE_LOCAL_BOIB.test(norm(org).replace(/ /g, ' ')) || RE_LOCAL_BOIB.test(org) ? 'local' : 'ccaa', ccaa: 'illes-balears', provincia: 'Illes Balears', motivo: 'BOIB' };
}

export function etapaClasificar(ctx) {
  const s = leerEtapa(ctx, 'sumarios');
  if (!s) throw new Error('falta la etapa «sumarios» (ejecuta primero, o sin --solo)');
  const { ccaa, desde, hasta } = ctx;
  const cand = [];
  const st = { boeAcceso: s.boe.items.length, enAlcance: 0, descartadasOtraComunidad: 0, descartadasSinComunidad: 0, fueraDeVentana: 0, boibPublicaciones: s.boib ? s.boib.items.length : 0, boibCandidatas: 0, tramitesNoConvocatoria: 0 };
  // Un TRÁMITE (fecha del examen, corrección de errores, lista de admitidos…) no es una convocatoria: va al seguimiento (1-dic-2026).
  const esTramite = (item) => (SEG.tipoTramite(item.titulo) ? (st.tramitesNoConvocatoria++, true) : false);
  for (const item of s.boe.items) {
    if (item.fecha < desde || item.fecha > hasta) { st.fueraDeVentana++; continue; }
    if (esTramite(item)) continue;
    const a = CV.clasificarAmbito(item);
    if (a.ambito === 'estado') { cand.push({ fuente: 'boe', item, ...a }); st.enAlcance++; continue; }
    if (a.ccaa === ccaa) { cand.push({ fuente: 'boe', item, ...a }); st.enAlcance++; continue; }
    if (a.ccaa === null) st.descartadasSinComunidad++; else st.descartadasOtraComunidad++;
  }
  const RE_BOLSA = /bors[aií]|bolsa|llista d.espera/i;
  st.boibBolsasExcluidas = 0;
  if (s.boib) for (const item of s.boib.items) {
    if (item.fecha < desde || item.fecha > hasta || !BOIB.esCandidataAcceso(item) || esTramite(item)) continue;
    // Las bolsas de trabajo (interinos/temporales) no son oposiciones: fuera salvo --incluir-bolsas.
    if (RE_BOLSA.test(item.titulo) && !ctx.args['incluir-bolsas']) { st.boibBolsasExcluidas++; continue; }
    cand.push({ fuente: 'boib', item, ...ambitoBoib(item) });
    st.boibCandidatas++;
  }
  const out = { candidatas: cand, stats: st };
  guardarEtapa(ctx, 'clasificar', out);
  ctx.log(`Etapa clasificar: ${cand.length} convocatorias en alcance (${st.enAlcance} BOE + ${st.boibCandidatas} BOIB); descartadas: ${st.descartadasOtraComunidad} de otras comunidades, ${st.descartadasSinComunidad} sin comunidad identificable`);
  return out;
}

/* ───────────────────────── 3. detalle (documento → plazas, grupo, plazo, área, temario) ───────────────────────── */
const ALIAS_TOPONIMO = [[/\bibiza\b/, 'eivissa'], [/\bmahon\b/, 'mao'], [/\bciudadela\b/, 'ciutadella'], [/\bsan antonio\b/, 'sant antoni'], [/\bsanta eulalia\b/, 'santa eularia'], [/\bsan jose\b/, 'sant josep'], [/\bsan juan\b/, 'sant joan'], [/\bsoller\b/, 'soller']];
const nombreEnte = (s) => {
  let n = norm(s).replace(/^(?:ayuntamiento|ajuntament|consejo insular|consell insular|consell|mancomunidad|mancomunitat)\s+(?:de la |del |de |d |des )?/, '');
  for (const [re, to] of ALIAS_TOPONIMO) n = n.replace(re, to);
  return n.replace(/\s+/g, ' ').trim();
};
const MINUSCULAS = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'y', 'e', 'en', 'para', 'con', 'a', 'al', 'por', 'i', 'd', 'l', 'des', 'ses', 'sa', 'es', 'les']);
/** «MINISTERIO DE LA PRESIDENCIA, JUSTICIA Y RELACIONES CON LAS CORTES» → «Ministerio de la Presidencia, Justicia y Relaciones con las Cortes». */
export function propio(s) {
  const t = String(s || '').toLocaleLowerCase('es').replace(/(^|[\s(\-—'’])(\p{L})(\p{L}*)/gu, (m, pre, c, resto, off) => {
    const palabra = c + resto;
    return pre + (off > 0 && MINUSCULAS.has(palabra) ? palabra : c.toLocaleUpperCase('es') + resto);
  });
  return t.replace(/\bUib\b/g, 'UIB').replace(/\bIb-Salut\b/g, 'IB-Salut').trim();
}
const ORGANO_GENERICO = /^(?:subsecretar[ií]a|secretar[ií]a de estado|secretar[ií]a general|direcci[oó]n general|direcci[oó]n|presidencia|rectorado|gerencia)\b/i;
export function organismoDe(item) {
  const t = item.titulo || '';
  const dep = propio(item.departamento || '');
  const m = /,\s+(?:conjunta\s+)?(?:del|de la|de los|de las|de)\s+((?:Ayuntamiento|Ajuntament|Consejo Insular|Consell Insular|Diputaci[oó]n|Mancomunidad|Cabildo|Universidad|Universitat|Instituto|Agencia|Servicio|Consorcio|Tribunal|Consejo|Banco|Comisi[oó]n)[^,(]*?)(?:\s*\([^)]*\))?\s*(?:,|$)/i.exec(t);
  if (m) return m[1].trim();
  if (item.fuenteId === 'boib' || item.organismoBoib) return propio((item.organismoBoib || '').replace(/^ADMINISTRACI[ÓO] DE LA COMUNITAT AUT[ÒO]NOMA\s*—\s*/i, '')) || null;
  // «Resolución de …, de la Subsecretaría, por la que…»: el órgano solo no dice de qué ministerio → se añade el departamento
  const o = /^(?:Resoluci[oó]n|Acuerdo|Orden)[^,]*,\s*(?:de \d+ de \w+,\s*)?(?:de la|del|de los|de las)\s+([^,]+?),\s+(?:por|referente)/i.exec(t);
  if (o && !ORGANO_GENERICO.test(o[1])) return o[1].trim();
  if (o && dep) return `${o[1].trim()}, ${dep}`;
  return dep || null;
}

/** ¿Desde cuándo corre el plazo? 'boe' | 'boib' | 'otro' | null (no se sabe). */
function inicioPlazo(frase) {
  if (!frase) return null;
  if (/Boletín Oficial del Estado|\bBOE\b|Butlletí Oficial de l.Estat/i.test(frase)) return 'boe';
  if (/Bolet[ií]n Oficial de (?:las )?Islas Baleares|\bBOIB\b|Butlletí Oficial de les Illes Balears/i.test(frase)) return 'boib';
  if (/Bolet[ií]n Oficial|\bBOP\b|\bDOGC\b|\bBOCM\b|diario oficial|tabl[oó]n de anuncios|sede electr/i.test(frase)) return 'otro';
  return 'implicito';
}

/** Formato del test de las bases, solo con valores razonables (lo demás a null) y la prueba literal recortada; null si no queda nada.
 *  `mixto`: los minutos son del ejercicio entero (test + supuestos), no solo del test. */
export function limpiarExamen(x) {
  if (!x || typeof x !== 'object') return null;
  const ent = (v, max) => (Number.isInteger(v) && v > 0 && v <= max ? v : null);
  const pz = x.penalizacion === 'no' ? 'no' : (x.penalizacion && Number.isInteger(x.penalizacion.fallos) && x.penalizacion.fallos > 0 && x.penalizacion.fallos <= 10 &&
    typeof x.penalizacion.restan === 'number' && x.penalizacion.restan > 0 && x.penalizacion.restan <= 1 ? { fallos: x.penalizacion.fallos, restan: x.penalizacion.restan } : null);
  const o = { preguntas: ent(x.preguntas, 500), reserva: ent(x.reserva, 100), opciones: ent(x.opciones, 10), minutos: ent(x.minutos, 600), penalizacion: pz };
  if (o.preguntas === null && o.minutos === null && o.penalizacion === null) return null;
  if (x.mixto === true) o.mixto = true;
  if (x.literal && typeof x.literal === 'object') {
    const lit = {};
    for (const k of ['preguntas', 'reserva', 'opciones', 'minutos', 'penalizacion']) if (typeof x.literal[k] === 'string' && x.literal[k].trim() && o[k] !== null) lit[k] = x.literal[k].replace(/\s+/g, ' ').trim().slice(0, 300);
    if (Object.keys(lit).length) o.literal = lit;
  }
  return o;
}
function examenDe(texto) { try { return limpiarExamen(extraerFormatoExamen(texto || '')); } catch { return null; } }
/** Requisitos para presentarse (lib/requisitos.mjs, sin IA; 1-dic-2026): titulación, catalán, carné, edad, nacionalidad, tasa y sede. */
function requisitosDe(texto) { try { return extraerRequisitos(texto || ''); } catch { return null; } }

/* Requisitos para el pack: solo valores del vocabulario del contrato, con su frase literal (≤ 300) como prueba. null si no queda nada. */
export const NIVELES_TITULACION = ['sin-titulacion', 'certificado-escolaridad', 'eso', 'bachiller-tecnico', 'tecnico-superior', 'grado', 'master', 'doctor'];
export const NIVELES_CATALAN = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
export const CLASES_CARNET = ['AM', 'A1', 'A2', 'A', 'B', 'B96', 'BE', 'BTP', 'C1', 'C1E', 'C', 'CE', 'D1', 'D1E', 'D', 'DE'];
export const MOTIVOS_TASA = ['desempleo', 'discapacidad', 'familia-numerosa', 'familia-monoparental', 'victimas-terrorismo', 'violencia-genero', 'renta-minima'];
export function limpiarRequisitos(r) {
  if (!r || typeof r !== 'object') return null;
  const corto = (v, n = 300) => String(v).replace(/\s+/g, ' ').trim().slice(0, n);
  const L = r.literal && typeof r.literal === 'object' ? r.literal : {};
  const lit = {};
  const conLit = (k, ...claves) => { for (const c of claves) if (typeof L[c] === 'string' && L[c].trim()) { lit[k] = corto(L[c]); return; } };
  const o = {};
  const tit = Array.isArray(r.titulacion) ? r.titulacion.filter((x) => typeof x === 'string' && x.trim()).map((x) => corto(x, 200)).join(' · ') : r.titulacion;
  if (typeof tit === 'string' && tit.trim()) { o.titulacion = corto(tit, 400); conLit('titulacion', 'titulacion'); if (lit.titulacion === o.titulacion) delete lit.titulacion; }
  if (NIVELES_TITULACION.includes(r.nivelTitulacion)) {
    o.nivelTitulacion = r.nivelTitulacion; conLit('nivelTitulacion', 'nivelTitulacion');
    // la prueba del nivel suele ser la misma frase que la de la titulación: no se repite
    const base = lit.titulacion || o.titulacion || '';
    if (lit.nivelTitulacion && (base.includes(lit.nivelTitulacion) || lit.nivelTitulacion.includes(base))) delete lit.nivelTitulacion;
  }
  if (NIVELES_CATALAN.includes(r.catalan)) { o.catalan = r.catalan; conLit('catalan', 'catalan'); }
  if (Array.isArray(r.carnet)) { const c = [...new Set(r.carnet.filter((x) => CLASES_CARNET.includes(x)))]; if (c.length) { o.carnet = c; conLit('carnet', 'carnet'); } }
  if (r.edad && typeof r.edad === 'object') {
    const e = (v) => (Number.isInteger(v) && v >= 14 && v <= 70 ? v : null);
    const ed = { min: e(r.edad.min), max: e(r.edad.max) };
    if (ed.min !== null && ed.max !== null && ed.max < ed.min) ed.max = null;
    if (ed.min !== null || ed.max !== null) { o.edad = ed; conLit('edad', 'edad'); if (ed.max !== null && typeof L.edadMax === 'string' && L.edadMax.trim()) lit.edadMax = corto(L.edadMax); }
  }
  if (['espanola', 'ue', 'cualquiera'].includes(r.nacionalidad)) { o.nacionalidad = r.nacionalidad; conLit('nacionalidad', 'nacionalidad'); }
  if (r.tasa && typeof r.tasa === 'object' && typeof r.tasa.euros === 'number' && Number.isFinite(r.tasa.euros) && r.tasa.euros >= 0 && r.tasa.euros <= 500) {
    const t = { euros: Math.round(r.tasa.euros * 100) / 100 };
    const red = (Array.isArray(r.tasa.reducciones) ? r.tasa.reducciones : []).filter((x) => x && MOTIVOS_TASA.includes(x.motivo) && ['exencion', 'reduccion'].includes(x.tipo)).slice(0, 10)
      .map((x) => { const y = { motivo: x.motivo, tipo: x.tipo }; if (typeof x.porcentaje === 'number' && x.porcentaje > 0 && x.porcentaje <= 100) y.porcentaje = x.porcentaje; if (typeof x.euros === 'number' && x.euros >= 0 && x.euros <= 500) y.euros = Math.round(x.euros * 100) / 100; if (typeof x.categoria === 'string' && x.categoria.trim()) y.categoria = corto(x.categoria, 40); if (typeof x.literal === 'string' && x.literal.trim()) y.literal = corto(x.literal, 200); return y; });
    if (red.length) t.reducciones = red;
    o.tasa = t; conLit('tasa', 'tasa');
  }
  if (r.presentacion && typeof r.presentacion === 'object') {
    let sede = null;
    try { const u = new URL(String(r.presentacion.sede || '')); if (u.protocol === 'https:' && u.hostname.includes('.') && !u.username && !u.password && u.href.length <= 300) sede = u.href; } catch { sede = null; }
    const medios = ['electronica', 'presencial', 'ambas'].includes(r.presentacion.medios) ? r.presentacion.medios : null;
    if (sede || medios) { o.presentacion = { sede, medios }; conLit('presentacion', 'presentacion', 'presentacionMedios'); if (lit.presentacion) lit.presentacion = corto(lit.presentacion, 200); }
  }
  if (!Object.keys(o).length) return null;
  if (Object.keys(lit).length) o.literal = lit;
  return o;
}
/** Grupo de la plaza: el de los requisitos (literal, por la escala o por la titulación en plazas de funcionario) manda sobre el de
 *  extraerGrupo, que en convocatorias con acceso libre + promoción interna tomaba el grupo de ORIGEN de la promoción. AP → E. «B» aún
 *  no está en el contrato: se deja el que hubiera. → {grupo, grupoPor} | null */
export function grupoDeRequisitos(req) {
  if (!req || !req.grupo || (req.motivos && req.motivos.grupo)) return null;
  const g = req.grupo === 'AP' ? 'E' : req.grupo;
  if (!['A1', 'A2', 'C1', 'C2', 'E'].includes(g)) return null;
  return { grupo: g, grupoPor: req.grupoPor === 'escala' || req.grupoPor === 'titulacion' ? req.grupoPor : 'texto' };
}

export function detallarDocumento({ cand, doc, hoy }) {
  const { item } = cand;
  const texto = doc ? doc.texto : '';
  const notas = doc ? doc.notas : [];
  const plazo = CV.extraerPlazo(texto);
  const inicio = inicioPlazo(plazo.frase);
  const fuenteBoe = cand.fuente === 'boe';
  const inicioValido = fuenteBoe ? (inicio === 'boe' || inicio === 'implicito') : inicio === 'boib';
  let hasta = plazo.hasta, aproximada = false;
  if (!hasta && plazo.dias && plazo.tipo && inicioValido) ({ hasta, aproximada } = CV.calcularHasta({ publicadoEn: item.fecha, dias: plazo.dias, tipo: plazo.tipo }));
  const plazoSolicitudes = { dias: plazo.dias, tipo: plazo.tipo, hasta: hasta || null };
  const estado = CV.estadoPorPlazo({ hasta, aproximada }, hoy);
  const plazas = CV.extraerPlazas({ notas, texto, titulo: item.titulo });
  const gr = CV.extraerGrupo(texto, { titulo: item.titulo, notas, detalle: true });
  const pu = CV.extraerPuesto({ titulo: item.titulo, notas, parrafos: doc ? doc.parrafos : [] });
  const ar = CV.areaPorReglas({ item, ambito: cand.ambito, texto: notas.join(' ') + ' ' + texto.slice(0, 700) });
  const secuencias = doc ? extraerTemarios(doc.parrafos) : [];
  return {
    id: item.identificador, plazas, grupo: gr.grupo, grupoPor: gr.por, puesto: pu.puesto, puestoMotivo: pu.motivo, anulada: doc ? CV.esAnulacion(doc.parrafos) : false, plazoSolicitudes, plazoAproximado: aproximada, estado, area: ar.area, areaPor: ar.por,
    basesEn: CV.extraerBasesEn(notas), notas: notas.slice(0, 6), temarios: secuencias.map((q) => ({ temas: q.temas, verificado: verificarTemario(q.temas, texto), bloquePrograma: q.bloquePrograma || null })),
    examen: doc ? examenDe(texto) : null,
    requisitos: doc ? requisitosDe(texto) : null,
    sinDocumento: !doc
  };
}

// Palabras que no distinguen una plaza de otra (organismos, actos, formas de acceso): no cuentan para elegir entre varias bases.
const GENERICAS_BASES = new Set(('convocatoria convocatories bases resolucion resolucio acuerdo acord junta govern gobierno local consell consejo insular mallorca menorca ' +
  'eivissa ibiza formentera ajuntament ayuntamiento instituto institut oferta publica ocupacion ocupacio empleo proceso procesos proces processos procediment procediments ' +
  'procedimiento procedimientos selectivo selectivos selectiu selectius selectivas selectives pruebas proves prova plaza plazas places placa provision provisio proveir cobrir ' +
  'cubrir vacante vacantes vacant vacants personal funcionario funcionaria funcionari funcionaris carrera laboral turno torn libre lliure concurso concurs oposicion oposicio ' +
  'sistema mediante mitjancant escala subescala clase classe grupo grup subgrupo subgrup administracion administracio especial general generals generales departament ' +
  'departamento seleccion seleccio servei servicio recursos humanos humans referente relativa relatiu aprobacion aprovacio aprova aprueba regir regiran regeixen especificas ' +
  'especifiques reguladores constituir constitucion creacio creacion extraordinari extraordinaria extraordinario especific especifico interi interino interina definitiva ' +
  'definitivo cobertura corresponent correspondiente anys any year').split(' '));
// Raíces de puestos que cambian entre castellano (BOE) y catalán (BOIB), por sus 5 primeras letras: maestro/mestre, enfermero/infermer…
const RAIZ_CA = { maest: 'mestr', enfer: 'infer', cocin: 'cuine', cocina: 'cuina', letra: 'lletr', ayuda: 'ajuda', fonta: 'llant', limpi: 'netej', traba: 'treba', aboga: 'advoc', derec: 'dret',
  medic: 'metge', carpi: 'fuste', celad: 'zelad', archi: 'arxiv', sarge: 'serge', ingen: 'engin', pintu: 'pinto', jardi: 'jardi', conse: 'conse', bibli: 'bibli', psico: 'psico',
  econo: 'econo', delin: 'delin', recau: 'recap', tesor: 'treso', notif: 'notif', vigil: 'vigil', socor: 'socor', monit: 'monit', educa: 'educa' };
const RE_BOLSA_BASES = /\b(?:borsa|borses|bolsa|bolsas)\b/;
const RE_PLAZAS_BASES = /\b(?:places|placa|plazas|plaza)\b/;
/** ¿Las bases son SOLO de una bolsa de trabajo (sin plazas)? «cobertura de 7 places … i creació d'una borsa» NO lo es. */
const soloBolsa = (tituloNorm) => RE_BOLSA_BASES.test(tituloNorm) && !RE_PLAZAS_BASES.test(tituloNorm);
const raices = (s, fuera = new Set()) => {
  const out = new Set();
  for (const w of norm(s).split(' ')) {
    if (w.length <= 3 || GENERICAS_BASES.has(w) || /^\d+$/.test(w)) continue;
    const r = w.slice(0, 5);
    if (fuera.has(r)) continue;
    out.add(r);
    if (RAIZ_CA[r]) out.add(RAIZ_CA[r]);
  }
  return out;
};
/** Bases del BOIB de una convocatoria LOCAL del BOE («Bases de la convocatoria en: BOIB núm. 125, de …»). Mismo boletín y mismo ente; si hay
 *  varias, gana la única con más palabras de la PLAZA en común (puesto y notas del BOE; sin el nombre del ente ni las palabras de trámite).
 *  Empate o ninguna palabra en común → no se enlaza (cada bases quedará como convocatoria propia). */
export function vincularBases(det, cand, boibItems) {
  if (!det.basesEn) return null;
  const ref = BOIB.parseBasesBoib(det.basesEn);
  if (!ref) return null;
  const org = nombreEnte(organismoDe(cand.item) || '');
  // Unas bases de una BOLSA de trabajo no son las de una convocatoria de plazas (1-dic-2026: el IMAS «educador social» acababa con las
  // bases de la bolsa de agentes forestales del mismo BOIB). Si el BOE habla de bolsa, se admiten.
  const bolsaBoe = RE_BOLSA_BASES.test(norm((det.notas || []).join(' ') + ' ' + cand.item.titulo));
  const posibles = boibItems.filter((b) => (b.boletinNumero === ref.numero || b.fecha === ref.fecha) && BOIB.esCandidataAcceso(b) && org && nombreEnte(b.organismoBoib || '').includes(org) &&
    (bolsaBoe || !soloBolsa(norm(b.titulo))));
  if (posibles.length === 1) return posibles[0];
  if (posibles.length > 1) {
    const fuera = raices([organismoDe(cand.item) || '', cand.item.departamento || ''].join(' '));
    const deBases = (b) => raices(b.titulo, new Set([...fuera, ...raices(b.organismoBoib || '')]));
    // Varias plazas en el BOE («Arquitecto/a / Auxiliar administrativo»): unas bases valen si cubren TODAS o si son las únicas que hablan
    // de alguna; si cada plaza tiene sus bases, no se enlaza (cada una queda como convocatoria propia, con sus datos).
    const segs = String(det.puesto || '').split(/\s+\/\s+/).map((x) => raices(x, fuera)).filter((x) => x.size);
    if (segs.length >= 2) {
      const cubre = posibles.map((b) => { const t = deBases(b); return { b, c: segs.filter((sg) => [...sg].some((w) => t.has(w))).length }; }).filter((x) => x.c > 0).sort((x, y) => y.c - x.c);
      if (cubre.length === 1) return cubre[0].b;
      if (cubre.length > 1 && cubre[0].c === segs.length && cubre[1].c < segs.length) return cubre[0].b;
      return null;
    }
    const plaza = [det.puesto || '', ...(det.notas || []).filter((n) => !/^\s*Bases de la convocatoria en/i.test(n))].join(' ');
    const refT = raices(plaza, fuera);
    const puntu = posibles.map((b) => ({ b, n: [...deBases(b)].filter((w) => refT.has(w)).length })).sort((x, y) => y.n - x.n);
    if (puntu[0].n >= 1 && puntu[0].n > puntu[1].n) return puntu[0].b;
  }
  return null;
}

export async function etapaDetalle(ctx) {
  const c = leerEtapa(ctx, 'clasificar');
  if (!c) throw new Error('falta la etapa «clasificar»');
  const s = leerEtapa(ctx, 'sumarios');
  const boibItems = (s && s.boib && s.boib.items) || [];
  const detalles = {};
  const vinculos = {};
  let n = 0, sinDoc = 0;
  for (const cand of c.candidatas) {
    n++;
    let doc = null;
    try { doc = cand.fuente === 'boe' ? await BOE.fetchDocumento({ fetcher: ctx.fetcher, identificador: cand.item.identificador }) : await BOIB.fetchDocumento({ fetcher: ctx.fetcher, item: cand.item }); }
    catch (e) { ctx.log(`  aviso: no se pudo descargar ${cand.item.identificador}: ${String(e.message).slice(0, 80)}`); }
    if (!doc) sinDoc++;
    const det = detallarDocumento({ cand, doc, hoy: ctx.hoy });
    detalles[cand.item.identificador] = det;
    if (cand.fuente === 'boe' && cand.ambito === 'local' && boibItems.length) {
      const b = vincularBases(det, cand, boibItems);
      if (b) {
        vinculos[cand.item.identificador] = { boibId: b.identificador, url: b.urlHtml, titulo: b.titulo };
        // El temario y la ficha de las bases (en catalán) salen del BOIB.
        try {
          const bd = await BOIB.fetchDocumento({ fetcher: ctx.fetcher, item: b });
          if (bd) {
            const seqs = extraerTemarios(bd.parrafos);
            det.temariosBoib = seqs.map((q) => ({ temas: q.temas, verificado: verificarTemario(q.temas, bd.texto), bloquePrograma: q.bloquePrograma || null, origen: b.identificador }));
            const pl = CV.extraerPlazas({ notas: det.notas, texto: bd.texto, titulo: b.titulo });
            if (det.plazas == null && pl != null) det.plazas = pl;
            if (!det.grupo) { const g = CV.extraerGrupo(bd.texto, { titulo: b.titulo, detalle: true }); if (g.grupo) { det.grupo = g.grupo; det.grupoPor = g.por; } }
            if (!det.puesto) { const r = CV.extraerPuesto({ titulo: cand.item.titulo, notas: det.notas, parrafos: bd.parrafos, tituloBases: b.titulo }); if (r.puesto) { det.puesto = r.puesto; det.puestoMotivo = null; } }
            if (!det.examen) { const ex = examenDe(bd.texto); if (ex) det.examen = ex; }   // el formato del test está en las bases (BOIB)
            // requisitos: mandan las bases (BOIB); el extracto del BOE solo completa lo que ellas no dicen
            det.requisitos = completarRequisitos(requisitosDe(bd.texto), det.requisitos);
          }
        } catch {}
      }
    }
    // grupo: el de los requisitos manda si es literal o de la escala; el deducido de la titulación solo rellena el que falte
    const gr = grupoDeRequisitos(det.requisitos);
    if (gr && (gr.grupoPor !== 'titulacion' || !det.grupo)) { if (det.grupo && det.grupo !== gr.grupo) det.grupoAntes = det.grupo; det.grupo = gr.grupo; det.grupoPor = gr.grupoPor; }
    if (n % 40 === 0) ctx.log(`  detalle: ${n}/${c.candidatas.length} documentos`);
  }
  const out = { detalles, vinculos, stats: { documentos: n, sinDocumento: sinDoc, vinculadasBoib: Object.keys(vinculos).length } };
  guardarEtapa(ctx, 'detalle', out);
  ctx.log(`Etapa detalle: ${n} documentos (${sinDoc} sin descargar) · ${out.stats.vinculadasBoib} convocatorias del BOE enlazadas con sus bases del BOIB`);
  return out;
}

/* ───────────────────────── 3b. seguimiento (trámites de cada convocatoria) ───────────────────────── */
// Publicaciones POSTERIORES a la convocatoria (admitidos, fecha del examen, resultados, aprobados, nombramientos, tribunal, correcciones),
// con la referencia a SU convocatoria (del título y, si hace falta, del documento) y, si anuncian el examen, su fecha, hora y lugar
// LITERALES. El enlace con las convocatorias del pack se hace al empaquetar (seguimiento.vincular, sin red). Ver lib/seguimiento.mjs.
// Documentos: primero los que anuncian el examen; después, los que no citan su convocatoria en el título. Tope de descargas NUEVAS por
// ejecución (--max-docs-seguimiento, 400 por defecto): lo ya descargado está en la caché y no cuenta; el resto, en la próxima ejecución.
export const docKeySeguimiento = (i) => (i.fuenteId === 'boib' ? `${i.urlHtml}|text/html` : `https://www.boe.es/diario_boe/xml.php?id=${i.identificador}|application/xml`);
export async function etapaSeguimiento(ctx) {
  const s = leerEtapa(ctx, 'sumarios'), c = leerEtapa(ctx, 'clasificar');
  if (!s || !c) throw new Error('faltan las etapas «sumarios» y «clasificar» (ejecuta primero, o sin --solo)');
  const { desde, hasta, fetcher, log, ccaa } = ctx;
  const maxDocs = ctx.args && ctx.args['max-docs-seguimiento'] !== undefined ? Math.max(0, Number(ctx.args['max-docs-seguimiento']) || 0) : 400;
  const bolsas = !!(ctx.args && ctx.args['incluir-bolsas']);
  const convocatorias = new Set(c.candidatas.map((x) => x.item.identificador));
  const items = [...((s.boe && s.boe.tramites) || []).map((i) => ({ ...i, fuenteId: 'boe' })), ...((s.boib && s.boib.items) || []).map((i) => ({ ...i, fuenteId: 'boib' }))];
  const st = { publicaciones: items.length, tramites: 0, bolsasExcluidas: 0, documentosLeidos: 0, documentosPendientes: 0, conReferencia: 0, fechasExamen: 0, porTipo: {} };
  const lista = [];
  for (const i of items) {
    if (i.fecha < desde || i.fecha > hasta || convocatorias.has(i.identificador)) continue;
    const tipos = SEG.tiposTramite(i.titulo);
    if (!tipos.length || !SEG.enAlcance(i, ccaa)) continue;
    if (!bolsas && SEG.esTramiteDeBolsa(i.titulo)) { st.bolsasExcluidas++; continue; }
    const refTitulo = SEG.referenciaConvocatoria(i.titulo);
    const prioridad = tipos.includes('fecha-examen') ? 0 : (!refTitulo.fechas.length && !refTitulo.boletines.length ? 1 : 9);
    lista.push({ i, tipos, refTitulo, prioridad });
  }
  lista.sort((a, b) => a.prioridad - b.prioridad || b.i.fecha.localeCompare(a.i.fecha));
  const red0 = (fetcher && fetcher.stats && fetcher.stats.network) || 0;
  const enCache = (i) => { try { return typeof fetcher._fileFor === 'function' && fs.existsSync(fetcher._fileFor(docKeySeguimiento(i))); } catch { return false; } };
  const tramites = [];
  for (const t of lista) {
    const { i, tipos } = t;
    let texto = '';
    if (t.prioridad < 9 && fetcher) {
      const nuevas = ((fetcher.stats && fetcher.stats.network) || 0) - red0;
      if (nuevas >= maxDocs && !enCache(i)) st.documentosPendientes++;
      else {
        try {
          const d = i.fuenteId === 'boib' ? await BOIB.fetchDocumento({ fetcher, item: i }) : await BOE.fetchDocumento({ fetcher, identificador: i.identificador });
          if (d && d.texto) { texto = d.texto; st.documentosLeidos++; } else st.documentosPendientes++;
        } catch { st.documentosPendientes++; }   // sin red (--offline) o error: se intentará en la próxima ejecución
      }
    }
    const ref = texto ? SEG.referenciaConvocatoria(i.titulo, texto) : t.refTitulo;
    let examen = tipos.includes('fecha-examen') && texto ? SEG.extraerFechaExamen(texto) : null;
    // una fecha de examen anterior a la publicación o a más de 14 meses no es la de este anuncio: fuera
    if (examen && (examen.fecha < i.fecha || examen.fecha > addDays(i.fecha, 425))) examen = null;
    if (ref.fechas.length || ref.boletines.length) st.conReferencia++;
    if (examen) st.fechasExamen++;
    st.tramites++; st.porTipo[tipos[0]] = (st.porTipo[tipos[0]] || 0) + 1;
    tramites.push({
      identificador: i.identificador, fuente: i.fuenteId, fecha: i.fecha, titulo: i.titulo, departamento: i.departamento || null, organismoBoib: i.organismoBoib || null,
      url: i.fuenteId === 'boe' ? (i.urlHtml || `https://www.boe.es/diario_boe/txt.php?id=${i.identificador}`) : (i.urlHtml || null), tipos, ref, examen
    });
    if (tramites.length % 250 === 0) log(`  seguimiento: ${tramites.length} trámites (${st.documentosLeidos} documentos leídos)`);
  }
  const out = { tramites, stats: st };
  guardarEtapa(ctx, 'seguimiento', out);
  log(`Etapa seguimiento: ${st.tramites} trámites (${st.conReferencia} citan su convocatoria, ${st.fechasExamen} con fecha de examen) · documentos leídos ${st.documentosLeidos}, pendientes ${st.documentosPendientes}`);
  return out;
}

/** Enlaza los trámites con las convocatorias del pack (lib/seguimiento.mjs · vincular) y los añade como `seguimiento` (más reciente primero). */
export const SEGUIMIENTO_MAX_POR_CONVOCATORIA = 40;
export function anadirSeguimiento(oposiciones, seguimiento, candidatas = []) {
  const st = { tramites: 0, enlazados: 0, convocatorias: 0, fechasExamen: 0 };
  if (!seguimiento || !Array.isArray(seguimiento.tramites)) return st;
  const meta = new Map(candidatas.map((c) => [c.item.identificador, c.item]));
  const convs = oposiciones.map((o) => { const it = meta.get(o.id) || {}; return { ...o, departamento: it.departamento || null, organismoBoib: it.organismoBoib || null }; });
  const porOpo = new Map();
  for (const t of seguimiento.tramites) {
    st.tramites++;
    const ids = SEG.vincular({ identificador: t.identificador, titulo: t.titulo, fecha: t.fecha, departamento: t.departamento, organismoBoib: t.organismoBoib, fuenteId: t.fuente }, convs, { referencia: t.ref });
    if (!ids.length) continue;
    st.enlazados++;
    const tit = t.titulo.replace(/\s+/g, ' ').trim();
    const e = { fecha: t.fecha, tipo: t.tipos[0], titulo: tit.length > 160 ? tit.slice(0, 159).replace(/\s+\S*$/, '') + '…' : tit, url: t.url, fuente: t.fuente, identificador: t.identificador };
    if (t.tipos.length > 1) e.tipos = t.tipos.slice(0, 6);
    if (t.examen) e.examen = { fecha: t.examen.fecha, hora: t.examen.hora || null, lugar: t.examen.lugar ? t.examen.lugar.slice(0, 260) : null, literal: t.examen.literal.slice(0, 400) };
    for (const id of ids) { if (!porOpo.has(id)) porOpo.set(id, []); porOpo.get(id).push(e); }
  }
  for (const o of oposiciones) {
    const l = porOpo.get(o.id);
    if (!l) continue;
    const vistos = new Set();
    o.seguimiento = l.filter((e) => (vistos.has(e.identificador) ? false : (vistos.add(e.identificador), true)))
      .sort((a, b) => b.fecha.localeCompare(a.fecha) || a.identificador.localeCompare(b.identificador)).slice(0, SEGUIMIENTO_MAX_POR_CONVOCATORIA);
    st.convocatorias++; st.fechasExamen += o.seguimiento.filter((e) => e.examen).length;
  }
  return st;
}

/* ───────────────────────── 3c. área ambigua → IA (lote) ───────────────────────── */
/* Áreas decididas por la IA, guardadas POR CONVOCATORIA en pipeline/datos/areas-ia.json (va al repositorio de datos). La primera vez
 * se rellenan con las del pack publicado de cada comunidad (sus convocatorias con areaMetodo «ia»). */
export const areasIAPath = (ctx) => path.join(ctx.pipeDir, 'datos', 'areas-ia.json');
export function leerAreasIA(ctx) {
  const guardado = readJsonSafe(areasIAPath(ctx), null);
  const out = {};
  if (guardado && guardado.areas && typeof guardado.areas === 'object') for (const [k, v] of Object.entries(guardado.areas)) if (CV.AREA_IDS.includes(v)) out[k] = v;
  // semilla: el pack publicado de esta comunidad
  try {
    const man = readJsonSafe(path.join(ctx.root || path.resolve(ctx.pipeDir, '..'), 'packs', 'manifest.json'), null);
    const e = man && Array.isArray(man.packs) ? man.packs.find((p) => p && p.ccaa === ctx.ccaa) : null;
    const pk = e ? readJsonSafe(path.join(ctx.root || path.resolve(ctx.pipeDir, '..'), e.url), null) : null;
    for (const o of (pk && pk.oposiciones) || []) if (o && o.areaMetodo === 'ia' && CV.AREA_IDS.includes(o.area) && !out[o.id]) out[o.id] = o.area;
  } catch { /* sin semilla */ }
  return out;
}
export function guardarAreasIA(ctx, areas) { atomicWriteFile(areasIAPath(ctx), JSON.stringify({ schema: 1, areas }, null, 0)); }
export async function clasificarAreasConIA({ llm, items, log }) {
  const resultado = {};
  if (!items.length) return resultado;
  const lotes = [];
  for (let i = 0; i < items.length; i += 25) lotes.push(items.slice(i, i + 25));
  for (const lote of lotes) {
    const lista = lote.map((x, i) => `${i + 1}. ${x.titulo} [${x.departamento || 'sin departamento'}${x.epigrafe ? ' / ' + x.epigrafe : ''}]`).join('\n');
    const user = `Clasifica cada convocatoria de oposiciones en UNA de estas áreas: estado (Administración general), justicia, sanidad, educacion, seguridad (policía, fuerzas armadas, bomberos, prisiones), hacienda (tributos, intervención, auditoría), correos, local (ayuntamientos, diputaciones, consells insulars).\n` +
      `Si no estás seguro, usa "estado". Responde SOLO JSON: {"areas":[{"n":1,"area":"…"}]}\n\n${lista}`;
    try {
      const r = await llm.chat({ task: 'area', system: 'Clasificas convocatorias de empleo público español. Respondes solo con JSON válido.', user, temperature: 0, maxTokens: 900 });
      for (const a of (r.json && r.json.areas) || []) {
        const it = lote[(a.n | 0) - 1];
        if (it && CV.AREA_IDS.includes(a.area)) resultado[it.id] = a.area;
      }
    } catch (e) { log(`  aviso: clasificación IA de áreas no disponible (${String(e.message).slice(0, 80)})`); break; }
  }
  return resultado;
}

/* ───────────────────────── 4. temarios ───────────────────────── */
export function etapaTemarios(ctx) {
  const c = leerEtapa(ctx, 'clasificar'), d = leerEtapa(ctx, 'detalle');
  if (!c || !d) throw new Error('faltan las etapas «clasificar»/«detalle»');
  const porClave = new Map(); // huella del programa → temario (programas idénticos de varias convocatorias se comparten)
  const temarios = [];
  const opoTemarios = {}; // opoId → [temarioId…]
  let sinVerificar = 0;
  for (const cand of c.candidatas) {
    const det = d.detalles[cand.item.identificador];
    if (!det) continue;
    const fuentes = [...(det.temariosBoib || []), ...det.temarios.map((t) => ({ ...t, origen: cand.item.identificador }))];
    // Si hay temario en las bases (BOIB) y en el propio documento, prevalece el que más temas tiene verificados.
    fuentes.forEach((t, idx) => {
      if (!t.verificado) { sinVerificar++; }
      const huella = sha1(t.temas.map((x) => norm(x.titulo)).join('|'));
      let tem = porClave.get(huella);
      if (!tem) {
        tem = {
          id: 'tem-' + huella.slice(0, 10), oposicionIds: [],
          fuente: { identificador: t.origen, extraidoPorIA: false, verificado: !!t.verificado },
          temas: enlazarLeyes(t.temas)
        };
        if (fuentes.length > 1 && !t.origen.startsWith('BOIB')) tem.nombre = `Programa ${idx + 1}`;
        porClave.set(huella, tem); temarios.push(tem);
      }
      if (!tem.oposicionIds.includes(cand.item.identificador)) tem.oposicionIds.push(cand.item.identificador);
      (opoTemarios[cand.item.identificador] ||= []).push(tem.id);
    });
  }
  const out = { temarios, opoTemarios, stats: { temarios: temarios.length, temas: temarios.reduce((a, t) => a + t.temas.length, 0), oposicionesConTemario: Object.keys(opoTemarios).length, verificados: temarios.filter((t) => t.fuente.verificado).length, sinVerificar } };
  guardarEtapa(ctx, 'temarios', out);
  ctx.log(`Etapa temarios: ${out.stats.temarios} temarios (${out.stats.temas} temas) extraídos de las bases para ${out.stats.oposicionesConTemario} convocatorias; ${out.stats.verificados} verificados`);
  return out;
}

/* ───────────────────────── 5. leyes ───────────────────────── */
export async function etapaLeyes(ctx) {
  const t = leerEtapa(ctx, 'temarios');
  const citadas = new Set();
  for (const tem of (t && t.temarios) || []) for (const tm of tem.temas) for (const l of tm.leyes) citadas.add(l.boeId);
  // Schema 2 (24-nov-2026): TODAS las leyes estatales del catálogo van al pack común (sirve a todas las comunidades) y, de las
  // autonómicas, solo las de esta comunidad. `citadas` se conserva para el resumen.
  const objetivo = CATALOGO_LEYES.filter((l) => !l.ccaa || l.ccaa === ctx.ccaa);
  const cargadas = [], descartadas = [];
  for (const entrada of objetivo) {
    try {
      const r = await cargarLey({ fetcher: ctx.fetcher, entrada });
      if (r.ok) cargadas.push({ ...r, nucleo: !!entrada.nucleo, ccaa: entrada.ccaa || null }); else descartadas.push({ ley: entrada.ley, boeId: entrada.boeId, motivo: r.motivo });
    } catch (e) { descartadas.push({ ley: entrada.ley, boeId: entrada.boeId, motivo: String(e.message).slice(0, 100) }); }
  }
  const out = { leyes: cargadas, descartadas, stats: { leyes: cargadas.length, articulos: cargadas.reduce((a, l) => a + l.articulos.length, 0), citadasPorTemarios: citadas.size } };
  guardarEtapa(ctx, 'leyes', out);
  ctx.log(`Etapa leyes: ${cargadas.length} leyes cargadas (${out.stats.articulos} artículos)` + (descartadas.length ? ` · descartadas: ${descartadas.map((x) => x.ley + ' (' + x.motivo + ')').join('; ')}` : ''));
  return out;
}

/* ───────────────────────── 6. preguntas ───────────────────────── */
/* Banco ACUMULADO de preguntas verificadas (24-nov-2026). La IA va «despacio y gratis» (pocas llamadas al día): lo ya verificado no
 * se vuelve a generar ni se pierde aunque cambie la selección de artículos, y cada ejecución gasta el presupuesto solo en artículos
 * SIN pregunta. Se guarda en pipeline/datos/ (va al repositorio de datos). Si el texto de un artículo cambia (se reformó la ley),
 * sus preguntas se retiran: se verificaron contra el texto anterior. */
export const bancoPath = (ctx) => path.join(ctx.pipeDir, 'datos', 'preguntas-banco.json');
export function leerBanco(ctx) { const b = readJsonSafe(bancoPath(ctx), null); return b && Array.isArray(b.preguntas) ? b : { schema: 1, preguntas: [] }; }
/** → { banco: lo que se guarda, paraPack: lo de las leyes cargadas ahora, obsoletas: ids retiradas } (puro; lo prueban los tests) */
export function actualizarBanco({ previas = [], nuevas = [], textoDe = new Map() }) {
  const m = new Map(), obsoletas = [];
  const valida = (q) => q && typeof q.id === 'string' && q.verificada === true && q.fuente && typeof q.fuente.leyId === 'string';
  for (const q0 of [...nuevas, ...previas]) {
    if (!valida(q0) || m.has(q0.id)) continue;
    const t = textoDe.get(q0.fuente.leyId);
    const huella = t ? sha1(t) : null;
    if (huella && q0.textoSha && q0.textoSha !== huella) { obsoletas.push(q0.id); continue; }
    if (citaOtraLey({ enunciado: q0.enunciado, ley: q0.fuente.ley, articulo: q0.fuente.articulo })) { obsoletas.push(q0.id); continue; }
    m.set(q0.id, huella && !q0.textoSha ? { ...q0, textoSha: huella } : q0);
  }
  const banco = [...m.values()].sort((a, b) => a.id.localeCompare(b.id));
  return { banco, paraPack: banco.filter((q) => textoDe.has(q.fuente.leyId)), obsoletas };
}

export async function etapaPreguntas(ctx) {
  const L = leerEtapa(ctx, 'leyes'), T = leerEtapa(ctx, 'temarios');
  if (!L) throw new Error('falta la etapa «leyes»');
  const max = ctx.maxPreguntas;
  const out = { preguntas: [], stats: { generadas: 0, verificadas: 0, rechazadas: 0, rechazos: {}, intentadas: 0, deCache: 0 }, llm: null };
  const textoDe = new Map();
  for (const l of L.leyes) for (const a of l.articulos) textoDe.set(leyIdDe(l.boeId, a.articulo), a.texto);
  const previaEtapa = leerEtapa(ctx, 'preguntas');            // semilla: lo verificado antes de existir el banco
  const previas = [...leerBanco(ctx).preguntas, ...((previaEtapa && previaEtapa.preguntas) || [])];
  if (!max || ctx.args.dry) {
    const { paraPack } = actualizarBanco({ previas, textoDe });
    out.preguntas = repartirPosiciones(paraPack); out.stats.enBanco = paraPack.length;
    guardarEtapa(ctx, 'preguntas', out); ctx.log(`Etapa preguntas: sin generar nuevas (${ctx.args.dry ? '--dry' : '--max-preguntas 0'}); ${paraPack.length} del banco`); return out;
  }
  // artículos citados por algún temario (para enlazar la pregunta con su tema si es inequívoco) y FRECUENCIA de cada ley en los temarios del pack
  const citados = new Map();
  const conteo = new Map();
  const frecuencia = new Map(); // boeId → nº de temarios distintos que la citan
  for (const tem of (T && T.temarios) || []) {
    const leyesDelTemario = new Set();
    for (const tm of tem.temas) for (const l of tm.leyes) {
      leyesDelTemario.add(l.boeId);
      for (const a of l.arts) {
        const k = `${l.boeId}#${a}`;
        conteo.set(k, (conteo.get(k) || new Set()).add(tem.id + ':' + tm.n));
        citados.set(k, { temarioId: tem.id, temaN: tm.n });
      }
    }
    for (const id of leyesDelTemario) frecuencia.set(id, (frecuencia.get(id) || 0) + 1);
  }
  for (const [k, set] of conteo) if (set.size > 1) citados.set(k, {}); // varios temas lo citan → general
  const conPregunta = new Set(actualizarBanco({ previas, textoDe }).banco.map((q) => q.fuente.leyId));
  const arts = seleccionarArticulos({ leyes: L.leyes, citados, max: max + conPregunta.size, frecuencia, maxPorLey: ctx.maxPorLey + 6 }).filter((a) => !conPregunta.has(a.leyId)).slice(0, Math.max(max * 3, 60));
  ctx.log(`Etapa preguntas: ${arts.length} artículos candidatos de ${L.leyes.length} leyes; objetivo ${max} preguntas verificadas (≤ ${ctx.maxPorLey} por ley; verificador «${ctx.verificador}»; presupuesto LLM ${ctx.llm.stats.network}/${ctx.maxLlmCalls} usado)`);
  const r = await generarPreguntas({ llm: ctx.llm, articulos: arts, max, maxPorLey: ctx.maxPorLey, verificador: ctx.verificador, log: ctx.log });
  // Banco: lo nuevo + lo de antes (sin repetir; fuera lo verificado contra un texto que ya cambió) y se guarda para mañana.
  const ab = actualizarBanco({ previas, nuevas: r.preguntas, textoDe });
  if (ab.obsoletas.length) ctx.log(`  banco: ${ab.obsoletas.length} preguntas retiradas (su artículo cambió de texto o el enunciado cita otra ley)`);
  // Reparto final de posiciones (determinista, semilla = id de la pregunta) DESPUÉS de verificar. La letra asignada se guarda en el banco.
  out.preguntas = repartirPosiciones(ab.paraPack);
  const letra = new Map(out.preguntas.map((q) => [q.id, q.correcta]));
  atomicWriteFile(bancoPath(ctx), JSON.stringify({ schema: 1, actualizado: ctx.ahora, preguntas: ab.banco.map((q) => (letra.has(q.id) ? { ...q, posicion: letra.get(q.id) } : q)) })); out.stats = { ...r.stats, enBanco: ab.banco.length, enPack: ab.paraPack.length, retiradas: ab.obsoletas.length }; out.llm = ctx.llm.stats;
  out.frecuenciaLeyes = Object.fromEntries(frecuencia);
  guardarEtapa(ctx, 'preguntas', out);
  ctx.log(`  preguntas: ${r.stats.verificadas} verificadas de ${r.stats.generadas} generadas; rechazadas ${r.stats.rechazadas} ${JSON.stringify(r.stats.rechazos)}${r.stats.presupuestoAgotado ? ' · PRESUPUESTO LLM AGOTADO' : ''}`);
  return out;
}

/* ───────────────────────── 7. empaquetar ───────────────────────── */
const TITULO_MAX = 600;
export function ensamblarPack(ctx, { sumarios, clasificar, detalle, temarios, leyes, preguntas, seguimiento = null }) {
  const comunidad = ccaaPorId(ctx.ccaa);
  const modalidad = (t) => (/concurso.oposici/i.test(t) ? 'concurso-oposicion' : /oposici/i.test(t) ? 'oposicion' : /borsa|bolsa/i.test(t) ? 'bolsa' : /concurso/i.test(t) ? 'concurso' : null);
  const opoTem = (temarios && temarios.opoTemarios) || {};
  const oposiciones = clasificar.candidatas.filter((c) => {
    // Anuncios que solo dejan sin efecto/anulan una convocatoria: no son convocatorias vivas.
    if (detalle.detalles[c.item.identificador] && detalle.detalles[c.item.identificador].anulada) return false;
    // Las publicaciones del BOIB que son las BASES de una convocatoria ya recogida desde el BOE no se duplican.
    if (c.fuente !== 'boib') return true;
    return !Object.values(detalle.vinculos).some((v) => v.boibId === c.item.identificador);
  }).map((c) => {
    const d = detalle.detalles[c.item.identificador];
    const item = c.item;
    const area = ctx.areaIA[item.identificador] || d.area || 'estado';
    const vinc = detalle.vinculos[item.identificador] || null;
    const ids = opoTem[item.identificador] || [];
    const o = {
      id: item.identificador, area, ambito: c.ambito, titulo: item.titulo.slice(0, TITULO_MAX), organismo: organismoDe(item),
      grupo: d.grupo || null, plazas: d.plazas ?? null, estado: d.estado, publicadoEn: item.fecha, plazoSolicitudes: d.plazoSolicitudes,
      provincia: c.provincia || null, temarioId: ids[0] || null,
      fuente: { id: c.fuente, identificador: item.identificador, url: c.fuente === 'boe' ? item.urlHtml : (item.urlHtml || BOIB.url), pdf: item.urlPdf || null }
    };
    if (ids.length > 1) o.temarioIds = ids;
    o.puesto = d.puesto || null;
    const orgTC = c.ambito === 'estado' && norm(item.departamento || '') !== 'universidades' ? CV.orgEstadoCorto(propio(item.departamento)) : o.organismo;
    o.tituloCorto = CV.tituloCorto({ organismo: orgTC, puesto: o.puesto, plazas: o.plazas });
    if (d.grupo && (d.grupoPor === 'escala' || d.grupoPor === 'titulacion')) o.grupoPor = d.grupoPor;
    const mod = modalidad(item.titulo); if (mod) o.modalidad = mod;
    if (d.basesEn) o.basesEn = d.basesEn;
    if (d.examen) o.examen = d.examen;   // formato oficial del test (24-nov-2026): solo lo que las bases dicen de forma inequívoca
    { const rq = limpiarRequisitos(d.requisitos); if (rq) o.requisitos = rq; }   // «¿puedo presentarme?» (1-dic-2026)
    if (vinc) o.basesBoib = { identificador: vinc.boibId, url: vinc.url };
    if (d.plazoAproximado) o.plazoSolicitudes = { ...o.plazoSolicitudes, aproximado: true };
    if (d.areaPor === 'regla' || ctx.areaIA[item.identificador]) o.areaMetodo = ctx.areaIA[item.identificador] ? 'ia' : 'regla';
    return o;
  }).sort((a, b) => (b.publicadoEn.localeCompare(a.publicadoEn)) || a.id.localeCompare(b.id));
  // Seguimiento (1-dic-2026): listas, fecha del examen, aprobados… de cada convocatoria, enlazados sin red.
  ctx.seguimiento = anadirSeguimiento(oposiciones, seguimiento, clasificar.candidatas);

  const opoIds = new Set(oposiciones.map((o) => o.id));
  const temas = ((temarios && temarios.temarios) || []).map((t) => ({ ...t, oposicionIds: t.oposicionIds.filter((id) => opoIds.has(id)) })).filter((t) => t.oposicionIds.length);

  // ── leyes (schema 2, 24-nov-2026): las ESTATALES van enteras al pack común «leyes-estado» (se descarga una vez y solo cambia
  // cuando cambia una ley); en el pack de la comunidad quedan sus leyes autonómicas, con el presupuesto de tamaño de siempre.
  // Las cargas antiguas (sin `ccaa`) se reconocen por el catálogo.
  const ccaaDe = (l) => (l.ccaa !== undefined ? l.ccaa : ((leyPorBoeId(l.boeId) || {}).ccaa || null));
  const comunes = leyes.leyes.filter((l) => !ccaaDe(l));
  const propias = leyes.leyes.filter((l) => ccaaDe(l) === ctx.ccaa);
  const packLeyes = ensamblarPackLeyes(ctx, comunes);
  const idsComunes = new Set(packLeyes ? packLeyes.leyes.map((l) => l.id) : []);
  // en el pack de la comunidad: artículos hasta el presupuesto de tamaño; siempre los citados por temarios y por preguntas
  const necesarios = new Set((preguntas.preguntas || []).map((q) => q.fuente.leyId).filter((id) => !idsComunes.has(id)));
  for (const t of temas) for (const tm of t.temas) for (const l of tm.leyes) for (const a of l.arts) { const id = leyIdDe(l.boeId, a); if (!idsComunes.has(id)) necesarios.add(id); }
  const todas = [];
  for (const l of propias) for (const a of l.articulos) todas.push({ l, a, id: leyIdDe(l.boeId, a.articulo) });
  // El tamaño total manda: lo que no sean leyes + preguntas ya ocupa sitio; el resto del límite del contrato (10 MB, con margen) es para texto legal.
  const otrosBytes = Buffer.byteLength(JSON.stringify({ oposiciones, temarios: temas, preguntas: preguntas.preguntas || [] })) + 4096;
  const presupuesto = Math.max(0, Math.min(ctx.maxLeyesBytes, Math.floor(MAX_PACK_BYTES * 0.96) - otrosBytes));
  const peso = (x) => x.a.texto.length + (x.a.titulo || '').length + (x.a.estructura ? JSON.stringify(x.a.estructura).length + 16 : 0) + 240;
  const elegidas = [];
  const vistos = new Set();
  let usados = 0;
  // 1) siempre: los artículos citados por temarios y los usados por preguntas (aunque su ley no quepa entera)
  for (const x of todas) if (necesarios.has(x.id) && !vistos.has(x.id)) { vistos.add(x.id); usados += peso(x); elegidas.push(x); }
  // 2) leyes COMPLETAS por orden de prioridad (núcleo en el orden del catálogo, luego el resto) mientras quepan; una ley no entra a medias
  const porLey = new Map();
  for (const x of todas) { if (!porLey.has(x.l.boeId)) porLey.set(x.l.boeId, []); porLey.get(x.l.boeId).push(x); }
  const prioridad = [...porLey.values()].sort((p, q) => (q[0].l.nucleo ? 1 : 0) - (p[0].l.nucleo ? 1 : 0));
  const leyesOmitidas = [];
  for (const grupo of prioridad) {
    const resto = grupo.filter((x) => !vistos.has(x.id));
    const tam = resto.reduce((acc, x) => acc + peso(x), 0);
    if (usados + tam <= presupuesto) { for (const x of resto) { vistos.add(x.id); elegidas.push(x); } usados += tam; }
    else leyesOmitidas.push(grupo[0].l.ley);
  }
  ctx.leyesOmitidas = leyesOmitidas;
  // Ubicación oficial (títulos/capítulos/secciones) en formato compacto: `estructuras[boeId]` + `leyes[].ubicacion` (17-nov-2026).
  const { leyes: leyesPack, estructuras } = compactarEstructura(elegidas.map(({ l, a, id }) => ({ id, ley: l.ley, boeId: l.boeId, articulo: a.articulo, titulo: a.titulo || '', texto: a.texto, consolidadoHasta: a.consolidadoHasta || null, url: l.url, estructura: a.estructura }))
    .sort((a, b) => a.boeId.localeCompare(b.boeId) || a.id.localeCompare(b.id, 'es', { numeric: true })));

  const preguntasPack = (preguntas.preguntas || []).filter((q) => vistos.has(q.fuente.leyId) || idsComunes.has(q.fuente.leyId)).map((q) => {
    const { verificacion, ...rest } = q;
    // Si la pregunta se enlaza con un tema concreto, sirve para las oposiciones de ese temario; si no, es «general» ([]).
    const tem = rest.temarioId ? temas.find((t) => t.id === rest.temarioId) : null;
    return tem ? { ...rest, oposicionIds: [...tem.oposicionIds] } : { ...rest, temarioId: null, temaN: null, oposicionIds: [] };
  });

  const boeCob = sumarios.boe.errores.length ? 'parcial' : 'completa';
  const fuentes = [{
    id: 'boe', nombre: 'BOE', url: 'https://www.boe.es', consultadoEn: ctx.ahora,
    cobertura: `Sumarios diarios del BOE entre ${ctx.desde} y ${ctx.hasta}: ${sumarios.boe.cobertura}. Secciones II.B (Oposiciones y concursos), III y V.B. Solo convocatorias de ACCESO (oposición, concurso-oposición, concursos de acceso a plazas docentes universitarias); se excluyen libres designaciones, concursos de traslado y actos de trámite. Las convocatorias locales del BOE son extractos: las bases completas están en el boletín provincial/autonómico.`
  }];
  let boletinAuto = 'ninguna', notasAuto = 'Solo se consulta el BOE (no hay adaptador del boletín autonómico para esta comunidad todavía).';
  if (sumarios.boib) {
    fuentes.push({
      id: 'boib', nombre: 'BOIB (Butlletí Oficial de les Illes Balears)', url: 'https://www.caib.es/eboibfront/', consultadoEn: ctx.ahora,
      cobertura: `${sumarios.boib.cobertura}. Solo publicaciones de la sección II.B «Oposicions i concursos» que parecen convocatorias/bases de acceso o bolsas de trabajo; no se revisan las secciones III (otras disposiciones) ni V (anuncios), donde algunos entes publican bases.`
    });
    boletinAuto = sumarios.boib.errores.length ? 'parcial' : 'parcial';
    notasAuto = 'BOIB: solo la sección II.B (Oposicions i concursos); puede faltar alguna convocatoria publicada como anuncio (sección V) o como disposición (sección III).';
  }
  const pack = {
    schema: 2, ccaa: ctx.ccaa, nombre: comunidad.nombre, version: ctx.version, generatedAt: ctx.ahora,
    ventana: { desde: ctx.desde, hasta: ctx.hasta }, fuentes, areas: areasUsadas(oposiciones),
    oposiciones, temarios: temas, leyes: leyesPack, ...(Object.keys(estructuras).length ? { estructuras } : {}),
    ...(packLeyes ? { leyesComunes: { id: packLeyes.id, version: packLeyes.version } } : {}), preguntas: preguntasPack
  };
  const nNormas = new Set([...leyesPack.map((l) => l.ley), ...(packLeyes ? packLeyes.leyes.map((l) => l.ley) : [])]).size;
  // cómo se llama y cómo se reconoce cada ley AUTONÓMICA del pack (las estatales lo llevan en el pack común)
  const infoPropias = {};
  for (const l of propias) if (leyesPack.some((a) => a.boeId === l.boeId)) infoPropias[l.boeId] = infoDeLey(leyPorBoeId(l.boeId) || { ley: l.ley });
  if (Object.keys(infoPropias).length) pack.leyesInfo = infoPropias;
  const cobertura = {
    boe: boeCob, boletinAutonomico: boletinAuto,
    notas: `${notasAuto} Temarios solo cuando las bases (BOE/BOIB) los incluyen; preguntas generadas por IA desde el texto literal de ${nNormas} leyes y verificadas (${preguntasPack.length}).`
  };
  return { pack, cobertura, leyesPack: packLeyes };
}

/** Cómo se llama y cómo se reconoce cada norma (para la app): solo lo que el catálogo dice de forma explícita. */
export function infoDeLey(entrada) {
  const e = entrada || {}, o = { ley: e.ley };
  if (typeof e.corta === 'string' && e.corta) o.corta = e.corta;
  if (['ley', 'lo', 'rdl', 'rd', 'rdley', 'ley-autonomica', 'decreto', 'dleg', 'otra'].includes(e.tipo)) o.tipo = e.tipo;
  for (const k of ['dia', 'mes', 'anio']) if (Number.isInteger(e[k])) o[k] = e[k];
  if (typeof e.nombre === 'string' && e.nombre) o.nombre = e.nombre;
  if (Array.isArray(e.aliasTexto)) { const a = e.aliasTexto.filter((x) => typeof x === 'string' && x && x.length <= 120); if (a.length) o.aliasTexto = a; }
  if (typeof e.palabras === 'string' && e.palabras) { try { new RegExp(e.palabras); o.palabras = e.palabras; } catch { /* se omite */ } }
  if (e.ccaa) o.ccaa = e.ccaa;
  return o;
}

/** Pack común de leyes ESTATALES (schema 2): todas las cargadas, completas, con su estructura y sus datos de identidad. */
export function ensamblarPackLeyes(ctx, cargadas) {
  if (!cargadas || !cargadas.length) return null;
  const filas = [];
  for (const l of cargadas) for (const a of l.articulos) filas.push({ id: leyIdDe(l.boeId, a.articulo), ley: l.ley, boeId: l.boeId, articulo: a.articulo, titulo: a.titulo || '', texto: a.texto, consolidadoHasta: a.consolidadoHasta || null, url: l.url, estructura: a.estructura });
  const { leyes, estructuras } = compactarEstructura(filas.sort((a, b) => a.boeId.localeCompare(b.boeId) || a.id.localeCompare(b.id, 'es', { numeric: true })));
  const leyesInfo = {};
  for (const l of cargadas) leyesInfo[l.boeId] = infoDeLey(leyPorBoeId(l.boeId) || { ley: l.ley });
  return {
    schema: 2, tipo: 'leyes', id: LEYES_COMUNES_ID, nombre: 'Leyes estatales (BOE, texto consolidado)', version: ctx.version, generatedAt: ctx.ahora,
    fuentes: [{ id: 'boe-consolidada', nombre: 'BOE · Legislación consolidada', url: 'https://www.boe.es/buscar/legislacion.php', consultadoEn: ctx.ahora,
      cobertura: `${cargadas.length} normas estatales en su versión consolidada vigente (texto literal del BOE, sin tocar una coma).` }],
    leyes, ...(Object.keys(estructuras).length ? { estructuras } : {}), leyesInfo
  };
}
