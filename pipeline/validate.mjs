#!/usr/bin/env node
// Validador del contrato de packs (docs/packs-contrato.md, schema 1).
//   node pipeline/validate.mjs packs/manifest.json [packs/illes-balears/2026.11/pack.json …]
// Sale con código ≠ 0 si algo falla. También se importa desde build.mjs (se ejecuta SIEMPRE antes de publicar).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256 } from './lib/util.mjs';

export const CCAA_IDS = ['andalucia', 'aragon', 'asturias', 'illes-balears', 'canarias', 'cantabria', 'castilla-la-mancha', 'castilla-y-leon', 'cataluna', 'comunitat-valenciana', 'extremadura', 'galicia', 'madrid', 'murcia', 'navarra', 'pais-vasco', 'la-rioja', 'ceuta', 'melilla'];
export const AREA_IDS = ['estado', 'justicia', 'sanidad', 'educacion', 'seguridad', 'hacienda', 'correos', 'local'];
export const MAX_PACK_BYTES = 16 * 1024 * 1024; // contrato §5.6 (6 MB → 10 MB el 6-nov-2026 → 16 MB el 24-nov-2026: 12 meses de convocatorias + leyes autonómicas)
// Schema 2 (24-nov-2026): las leyes ESTATALES van en un pack común («leyes-estado») que se descarga una vez y solo cambia cuando
// cambia una ley; el pack de cada comunidad lleva sus leyes autonómicas y lo referencia en `leyesComunes`. Schema 1 sigue valiendo.
export const SCHEMAS = [1, 2];
export const MAX_LEYES_PACK_BYTES = 32 * 1024 * 1024; // contrato §5.6: pack común de leyes
export const LEYES_COMUNES_ID = 'leyes-estado';

const RE_ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const RE_ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
// AAAA.MM (packs mensuales) o AAAA.MM.DD (búsqueda diaria, desde el 24-nov-2026)
const RE_VERSION = /^\d{4}\.(?:0[1-9]|1[0-2])(?:\.(?:0[1-9]|[12]\d|3[01]))?$/;
const RE_PACK_ID = /^[a-z0-9][a-z0-9-]{1,39}$/;
/** Mismo orden de versiones que la app (ai/opoai-packs.js · cmpVersion): «2026.11» < «2026.11.24» < «2026.12». */
export function cmpVersion(a, b) {
  const pa = String(a ?? '').split('.'), pb = String(b ?? '').split('.');
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || '', y = pb[i] || '';
    if (/^\d+$/.test(x) && /^\d+$/.test(y)) { const d = (+x) - (+y); if (d) return d < 0 ? -1 : 1; }
    else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}
const isStr = (x) => typeof x === 'string';
const isNEStr = (x) => typeof x === 'string' && x.trim().length > 0;
const isInt = (x) => Number.isInteger(x);
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const strOrNull = (x) => x === null || isStr(x);
const realDate = (s) => RE_ISO_DATE.test(s) && !Number.isNaN(Date.parse(s + 'T12:00:00Z')) && new Date(s + 'T12:00:00Z').toISOString().slice(0, 10) === s;
const MAXERR = 60;

/** Artículos literales y estructuras de un pack (de comunidad o de leyes). → { leyIds: Map id→artículo, leyesPorBoe: Set, leyes } */
function validarLeyesDe(pack, err, warn) {
  const leyIds = new Map();
  const leyesPorBoe = new Set();
  const leyes = Array.isArray(pack.leyes) ? pack.leyes : (err('leyes debe ser una lista'), []);
  leyes.forEach((l, i) => {
    const w = `leyes[${i}]`;
    if (!isObj(l)) return err(`${w} no es objeto`);
    if (!/^BOE-A-\d{4}-\d+#a[0-9a-z]+$/.test(l.id || '')) err(`${w}.id «${l.id}» no cumple BOE-A-AAAA-N#a<art>`);
    if (leyIds.has(l.id)) err(`${w}: id duplicado ${l.id}`);
    leyIds.set(l.id, l);
    if (!isNEStr(l.ley) || !/^BOE-A-\d{4}-\d+$/.test(l.boeId || '') || !isNEStr(l.articulo) || !isStr(l.titulo)) err(`${w} campos básicos inválidos (ley, boeId, articulo, titulo:string)`);
    else if (!String(l.id).startsWith(l.boeId + '#')) err(`${w}.id no empieza por su boeId`);
    if (!isNEStr(l.texto) || l.texto.length < 20) err(`${w}.texto vacío o demasiado corto`);
    else if (/<\/?(?:p|span|div|br|a|b|i)\b[^>]*>/i.test(l.texto)) err(`${w}.texto contiene HTML (debe ser texto plano literal)`);
    if (!(l.consolidadoHasta === null || /^\d{8}$/.test(l.consolidadoHasta || ''))) err(`${w}.consolidadoHasta debe ser AAAAMMDD|null`);
    if (!isNEStr(l.url)) err(`${w}.url vacía`);
    if (l.ubicacion !== undefined) {
      const lista = isObj(pack.estructuras) ? pack.estructuras[l.boeId] : null;
      if (!Array.isArray(l.ubicacion) || !l.ubicacion.length || !Array.isArray(lista) || l.ubicacion.some((i) => !isInt(i) || i < 0 || i >= lista.length)) err(`${w}.ubicacion debe ser una lista de índices válidos de estructuras["${l.boeId}"]`);
    }
    leyesPorBoe.add(l.boeId);
  });
  // estructuras (opcional, 17-nov-2026): { boeId: [rótulo literal del BOE, …] } — títulos/capítulos/secciones de cada ley
  if (pack.estructuras !== undefined) {
    if (!isObj(pack.estructuras)) err('estructuras debe ser un objeto { boeId: [rótulos] }');
    else for (const [k, v] of Object.entries(pack.estructuras)) {
      if (!/^BOE-A-\d{4}-\d+$/.test(k)) err(`estructuras: clave «${k}» no es un id del BOE`);
      if (!Array.isArray(v) || !v.length || v.some((h) => !isNEStr(h) || h.length > 300 || /<\/?[a-z][^>]*>/i.test(h))) err(`estructuras["${k}"] debe ser una lista de rótulos (texto plano, ≤ 300 car.)`);
      if (!leyesPorBoe.has(k)) warn(`estructuras["${k}"] no corresponde a ninguna ley del pack`);
    }
  }

  return { leyIds, leyesPorBoe, leyes };
}

/** Valida un pack ya parseado. `bytes` = tamaño del archivo serializado (si se omite se calcula). → { ok, errors, warnings, counts } */
/** Requisitos para presentarse: `{titulacion?, nivelTitulacion?, catalan?, carnet?, edad?, nacionalidad?, tasa?, presentacion?, literal?}`.
 *  Vocabulario cerrado; la sede solo https; literales ≤ 300 (prueba de cada dato). */
const REQ_NIVELES = ['sin-titulacion', 'certificado-escolaridad', 'eso', 'bachiller-tecnico', 'tecnico-superior', 'grado', 'master', 'doctor'];
const REQ_CATALAN = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const REQ_CARNET = ['AM', 'A1', 'A2', 'A', 'B', 'B96', 'BE', 'BTP', 'C1', 'C1E', 'C', 'CE', 'D1', 'D1E', 'D', 'DE'];
const REQ_MOTIVOS = ['desempleo', 'discapacidad', 'familia-numerosa', 'familia-monoparental', 'victimas-terrorismo', 'violencia-genero', 'renta-minima'];
const REQ_CAMPOS = ['titulacion', 'nivelTitulacion', 'catalan', 'carnet', 'edad', 'nacionalidad', 'tasa', 'presentacion', 'literal'];
export function validarRequisitos(r, w, err) {
  const v = `${w}.requisitos`;
  if (!isObj(r)) return err(`${v} debe ser un objeto`);
  for (const k of Object.keys(r)) if (!REQ_CAMPOS.includes(k)) err(`${v}.${k}: campo desconocido`);
  if (Object.keys(r).filter((k) => k !== 'literal').length === 0) err(`${v} sin ningún dato: no se incluye`);
  if (r.titulacion !== undefined && (!isNEStr(r.titulacion) || r.titulacion.length > 400)) err(`${v}.titulacion debe ser texto (≤ 400)`);
  if (r.nivelTitulacion !== undefined && !REQ_NIVELES.includes(r.nivelTitulacion)) err(`${v}.nivelTitulacion inválido`);
  if (r.catalan !== undefined && !REQ_CATALAN.includes(r.catalan)) err(`${v}.catalan inválido`);
  if (r.carnet !== undefined && (!Array.isArray(r.carnet) || !r.carnet.length || r.carnet.some((c) => !REQ_CARNET.includes(c)))) err(`${v}.carnet inválido`);
  if (r.edad !== undefined) {
    const e = r.edad, ok = (x) => x === null || (isInt(x) && x >= 14 && x <= 70);
    if (!isObj(e) || !ok(e.min ?? null) || !ok(e.max ?? null) || (e.min == null && e.max == null) || (isInt(e.min) && isInt(e.max) && e.max < e.min)) err(`${v}.edad inválida ({min, max} entre 14 y 70)`);
  }
  if (r.nacionalidad !== undefined && !['espanola', 'ue', 'cualquiera'].includes(r.nacionalidad)) err(`${v}.nacionalidad inválida`);
  if (r.tasa !== undefined) {
    const t = r.tasa;
    if (!isObj(t) || typeof t.euros !== 'number' || !Number.isFinite(t.euros) || t.euros < 0 || t.euros > 500) err(`${v}.tasa.euros debe ser un importe entre 0 y 500`);
    else if (t.reducciones !== undefined && (!Array.isArray(t.reducciones) || t.reducciones.length > 10 || t.reducciones.some((x) => !isObj(x) || !REQ_MOTIVOS.includes(x.motivo) || !['exencion', 'reduccion'].includes(x.tipo) ||
      (x.porcentaje !== undefined && !(typeof x.porcentaje === 'number' && x.porcentaje > 0 && x.porcentaje <= 100)) || (x.euros !== undefined && !(typeof x.euros === 'number' && x.euros >= 0 && x.euros <= 500)) ||
      (x.literal !== undefined && (!isStr(x.literal) || x.literal.length > 300))))) err(`${v}.tasa.reducciones inválidas`);
  }
  if (r.presentacion !== undefined) {
    const p = r.presentacion;
    let sedeOk = p && p.sede === null;
    if (p && isStr(p.sede)) { try { const u = new URL(p.sede); sedeOk = u.protocol === 'https:' && !u.username && !u.password && p.sede.length <= 300; } catch { sedeOk = false; } }
    if (!isObj(p) || !sedeOk || !(p.medios === null || ['electronica', 'presencial', 'ambas'].includes(p.medios)) || (p.sede === null && p.medios === null)) err(`${v}.presentacion inválida (sede https o null, medios electronica|presencial|ambas|null)`);
  }
  if (r.literal !== undefined && (!isObj(r.literal) || Object.values(r.literal).some((x) => !isStr(x) || x.length > 300))) err(`${v}.literal debe ser {campo: fragmento literal ≤ 300}`);
}

/** Trámites de una convocatoria: `[{fecha, tipo, tipos?, titulo, url, fuente, identificador, examen?:{fecha,hora,lugar,literal}}]`.
 *  Los enlaces solo pueden ir al BOE o al BOIB (https), y la fecha del examen tiene que ser una fecha real con su frase literal. */
export const TIPOS_SEGUIMIENTO = ['admitidos-provisional', 'admitidos-definitiva', 'fecha-examen', 'plantilla', 'resultados', 'aprobados', 'nombramiento', 'tribunal', 'correccion'];
const URL_BOLETIN = /^https:\/\/(?:www\.)?(?:boe\.es|caib\.es)\/[^\s"'<>]*$/;
export function validarSeguimiento(seg, w, err) {
  if (!Array.isArray(seg)) return err(`${w}.seguimiento debe ser una lista`);
  if (seg.length > 60) err(`${w}.seguimiento: demasiados trámites (${seg.length} > 60)`);
  const vistos = new Set();
  seg.forEach((e, k) => {
    const v = `${w}.seguimiento[${k}]`;
    if (!isObj(e)) return err(`${v} no es objeto`);
    if (!realDate(e.fecha || '')) err(`${v}.fecha no es AAAA-MM-DD`);
    if (!TIPOS_SEGUIMIENTO.includes(e.tipo)) err(`${v}.tipo «${e.tipo}» no es un tipo de trámite`);
    if (e.tipos !== undefined && (!Array.isArray(e.tipos) || !e.tipos.length || e.tipos.length > 9 || e.tipos.some((t) => !TIPOS_SEGUIMIENTO.includes(t)) || e.tipos[0] !== e.tipo)) err(`${v}.tipos inválido (tipos de trámite, el primero = tipo)`);
    if (!isNEStr(e.titulo) || e.titulo.length > 600) err(`${v}.titulo vacío o demasiado largo`);
    if (!isStr(e.url) || !URL_BOLETIN.test(e.url)) err(`${v}.url debe ser un enlace https del BOE o del BOIB`);
    if (!['boe', 'boib'].includes(e.fuente)) err(`${v}.fuente debe ser boe|boib`);
    if (!isNEStr(e.identificador) || !/^(?:BOE-[A-Z]-\d{4}-\d+|BOIB-\d{4}-\d+)$/.test(e.identificador)) err(`${v}.identificador inválido`);
    else if (vistos.has(e.identificador)) err(`${v}: trámite repetido ${e.identificador}`);
    else vistos.add(e.identificador);
    if (e.examen !== undefined) {
      const x = e.examen;
      if (!isObj(x)) err(`${v}.examen debe ser un objeto`);
      else {
        if (!realDate(x.fecha || '')) err(`${v}.examen.fecha no es AAAA-MM-DD`);
        else if (realDate(e.fecha || '') && x.fecha < e.fecha) err(`${v}.examen.fecha es anterior a la publicación`);
        if (!(x.hora === null || (isStr(x.hora) && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(x.hora)))) err(`${v}.examen.hora debe ser HH:MM o null`);
        if (!(x.lugar === null || (isNEStr(x.lugar) && x.lugar.length <= 300))) err(`${v}.examen.lugar debe ser texto (≤ 300) o null`);
        if (!isNEStr(x.literal) || x.literal.length > 600) err(`${v}.examen.literal: hace falta la frase literal (≤ 600)`);
      }
    }
  });
}

export function validatePack(pack, { bytes, leyesPack = null } = {}) {
  const errors = [], warnings = [];
  const err = (m) => { if (errors.length < MAXERR) errors.push(m); else if (errors.length === MAXERR) errors.push('… (más errores omitidos)'); };
  const warn = (m) => { if (warnings.length < 40) warnings.push(m); };
  if (!isObj(pack)) return { ok: false, errors: ['el pack no es un objeto JSON'], warnings, counts: null };

  if (!SCHEMAS.includes(pack.schema)) err('schema debe ser 1 o 2');
  if (pack.tipo !== undefined) err('un pack de comunidad no lleva «tipo» (los packs de leyes se validan con validateLeyesPack)');
  if (!CCAA_IDS.includes(pack.ccaa)) err(`ccaa «${pack.ccaa}» no es un id válido`);
  // Leyes comunes (schema 2): las referencias a leyes estatales se resuelven contra ese pack
  let comunes = null;
  if (pack.leyesComunes !== undefined) {
    const lc = pack.leyesComunes;
    if (pack.schema !== 2) err('leyesComunes solo existe en schema 2');
    else if (!isObj(lc) || !RE_PACK_ID.test(lc.id || '') || !RE_VERSION.test(lc.version || '')) err('leyesComunes debe ser {id, version}');
    else if (!isObj(leyesPack)) err(`falta el pack de leyes comunes «${lc.id}» para comprobar las referencias`);
    else if (leyesPack.id !== lc.id) err(`el pack de leyes comunes es «${leyesPack.id}» y la comunidad pide «${lc.id}»`);
    else if (cmpVersion(leyesPack.version, lc.version) < 0) err(`el pack de leyes comunes (${leyesPack.version}) es más antiguo que el que pide la comunidad (${lc.version})`);
    else comunes = leyesPack;
  }
  if (!isNEStr(pack.nombre)) err('nombre vacío');
  if (!RE_VERSION.test(pack.version || '')) err(`version «${pack.version}» debe ser AAAA.MM`);
  if (!RE_ISO_TS.test(pack.generatedAt || '')) err('generatedAt no es ISO-8601 (UTC, Z)');
  if (!isObj(pack.ventana) || !realDate(pack.ventana.desde) || !realDate(pack.ventana.hasta) || pack.ventana.desde > pack.ventana.hasta) err('ventana {desde,hasta} inválida');

  const fuenteIds = new Set();
  if (!Array.isArray(pack.fuentes) || !pack.fuentes.length) err('fuentes debe ser una lista no vacía');
  else pack.fuentes.forEach((f, i) => {
    if (!isObj(f) || !isNEStr(f.id) || !isNEStr(f.nombre) || !isNEStr(f.url) || !isNEStr(f.cobertura) || !RE_ISO_TS.test(f.consultadoEn || '')) err(`fuentes[${i}] incompleta (id, nombre, url, cobertura, consultadoEn)`);
    else { if (fuenteIds.has(f.id)) err(`fuentes: id duplicado ${f.id}`); fuenteIds.add(f.id); }
  });

  const areaIds = new Set();
  if (!Array.isArray(pack.areas) || !pack.areas.length) err('areas debe ser una lista no vacía');
  else pack.areas.forEach((a, i) => {
    if (!isObj(a) || !AREA_IDS.includes(a.id) || !isNEStr(a.nombre) || !isNEStr(a.ilustracion)) err(`areas[${i}] inválida (id ∈ ${AREA_IDS.join('|')}, nombre, ilustracion)`);
    else { if (areaIds.has(a.id)) err(`areas: id duplicado ${a.id}`); areaIds.add(a.id); }
  });

  // ── leyes (propias del pack) + leyes comunes (schema 2) para resolver las referencias de temas y preguntas
  const propias = validarLeyesDe(pack, err, warn);
  validarLeyesInfo(pack, propias.leyesPorBoe, err, warn);   // datos de reconocimiento de sus leyes autonómicas (24-nov-2026)
  const leyes = propias.leyes;
  const leyIds = new Map(propias.leyIds), leyesPorBoe = new Set(propias.leyesPorBoe);
  if (comunes && Array.isArray(comunes.leyes)) for (const l of comunes.leyes) if (isObj(l) && isNEStr(l.id)) {
    if (propias.leyIds.has(l.id)) err(`leyes: ${l.id} está a la vez en el pack y en las leyes comunes`);
    leyIds.set(l.id, l); if (isNEStr(l.boeId)) leyesPorBoe.add(l.boeId);
  }

  // ── oposiciones
  const opoIds = new Set();
  const ESTADOS = ['abierta', 'cerrada', 'resuelta', 'desconocido'];
  const opos = Array.isArray(pack.oposiciones) ? pack.oposiciones : (err('oposiciones debe ser una lista'), []);
  const opoTemario = new Map();
  opos.forEach((o, i) => {
    const w = `oposiciones[${i}]`;
    if (!isObj(o)) return err(`${w} no es objeto`);
    if (!isNEStr(o.id)) err(`${w}.id vacío`);
    if (opoIds.has(o.id)) err(`${w}: id duplicado ${o.id}`);
    opoIds.add(o.id);
    if (!areaIds.has(o.area)) err(`${w}.area «${o.area}» no está en areas`);
    if (!['estado', 'ccaa', 'local', 'otro'].includes(o.ambito)) err(`${w}.ambito inválido`);
    // examen (opcional, 24-nov-2026): formato del test sacado LITERALMENTE de las bases; lo que no dicen de forma inequívoca va a null
    if (o.examen !== undefined) {
      const x = o.examen, entero = (v, max) => v === null || (isInt(v) && v > 0 && v <= max);
      if (!isObj(x)) err(`${w}.examen debe ser un objeto`);
      else {
        if (!entero(x.preguntas ?? null, 500) || !entero(x.reserva ?? null, 100) || !entero(x.opciones ?? null, 10) || !entero(x.minutos ?? null, 600)) err(`${w}.examen: preguntas/reserva/opciones/minutos deben ser enteros positivos razonables o null`);
        const pz = x.penalizacion ?? null;
        if (!(pz === null || pz === 'no' || (isObj(pz) && isInt(pz.fallos) && pz.fallos > 0 && pz.fallos <= 10 && typeof pz.restan === 'number' && pz.restan > 0 && pz.restan <= 1))) err(`${w}.examen.penalizacion debe ser {fallos, restan}, 'no' o null`);
        if ([x.preguntas, x.minutos, pz].every((v) => v === null || v === undefined)) err(`${w}.examen sin ningún dato: no se incluye`);
        if (x.literal !== undefined && (!isObj(x.literal) || Object.values(x.literal).some((v) => !isStr(v) || v.length > 600))) err(`${w}.examen.literal debe ser {campo: fragmento literal ≤ 600}`);
      }
    }
    // seguimiento (opcional, 1-dic-2026): trámites publicados después de la convocatoria, del BOE o del BOIB, con su enlace oficial.
    if (o.seguimiento !== undefined) validarSeguimiento(o.seguimiento, w, err);
    // requisitos (opcional, 1-dic-2026): «¿puedo presentarme?», sacado de las bases sin IA, cada dato con su frase literal.
    if (o.requisitos !== undefined) validarRequisitos(o.requisitos, w, err);
    if (!isNEStr(o.titulo)) err(`${w}.titulo vacío`);
    if (!strOrNull(o.organismo)) err(`${w}.organismo debe ser string|null`);
    if (!(o.grupo === null || ['A1', 'A2', 'C1', 'C2', 'E'].includes(o.grupo))) err(`${w}.grupo inválido (A1|A2|C1|C2|E|null)`);
    if (!(o.plazas === null || (isInt(o.plazas) && o.plazas >= 0))) err(`${w}.plazas debe ser entero ≥ 0 o null`);
    if (!ESTADOS.includes(o.estado)) err(`${w}.estado inválido`);
    if (!realDate(o.publicadoEn || '')) err(`${w}.publicadoEn no es AAAA-MM-DD`);
    const p = o.plazoSolicitudes;
    if (!isObj(p) || !(p.dias === null || (isInt(p.dias) && p.dias > 0)) || !(p.tipo === null || ['naturales', 'habiles'].includes(p.tipo)) || !(p.hasta === null || realDate(p.hasta))) err(`${w}.plazoSolicitudes inválido`);
    else if (o.estado === 'abierta' && p.hasta === null) err(`${w}: estado «abierta» sin fecha límite (debería ser «desconocido»)`);
    if (!strOrNull(o.provincia)) err(`${w}.provincia debe ser string|null`);
    if (o.puesto !== undefined && !(o.puesto === null || (isNEStr(o.puesto) && o.puesto.length <= 90))) err(`${w}.puesto debe ser string (≤ 90) o null`);
    if (o.tituloCorto !== undefined && !(isNEStr(o.tituloCorto) && o.tituloCorto.length <= 90)) err(`${w}.tituloCorto debe ser string no vacío de ≤ 90 caracteres`);
    if (o.grupoPor !== undefined && !['texto', 'escala', 'titulacion'].includes(o.grupoPor)) err(`${w}.grupoPor inválido`);
    if (!(o.temarioId === null || isNEStr(o.temarioId))) err(`${w}.temarioId debe ser string|null`);
    if (!(o.temarioIds === undefined || (Array.isArray(o.temarioIds) && o.temarioIds.every(isNEStr)))) err(`${w}.temarioIds debe ser lista de strings (opcional)`);
    if (o.temarioId) opoTemario.set(o.id, new Set([o.temarioId, ...(o.temarioIds || [])]));
    const f = o.fuente;
    if (!isObj(f) || !fuenteIds.has(f.id) || !isNEStr(f.identificador) || !isNEStr(f.url) || !strOrNull(f.pdf)) err(`${w}.fuente inválida (id ∈ fuentes, identificador, url, pdf)`);
  });

  // ── temarios
  const temIds = new Map();
  const tems = Array.isArray(pack.temarios) ? pack.temarios : (err('temarios debe ser una lista'), []);
  let nTemas = 0;
  tems.forEach((t, i) => {
    const w = `temarios[${i}]`;
    if (!isObj(t)) return err(`${w} no es objeto`);
    if (!isNEStr(t.id)) err(`${w}.id vacío`);
    if (temIds.has(t.id)) err(`${w}: id duplicado ${t.id}`);
    temIds.set(t.id, t);
    if (!Array.isArray(t.oposicionIds) || !t.oposicionIds.length) err(`${w}.oposicionIds vacío`);
    else t.oposicionIds.forEach((id) => { if (!opoIds.has(id)) err(`${w}.oposicionIds → «${id}» no existe`); else if (!(opoTemario.get(id) && opoTemario.get(id).has(t.id))) err(`${w}: la oposición ${id} no apunta a este temario (temarioId)`); });
    const f = t.fuente;
    if (!isObj(f) || !isNEStr(f.identificador) || typeof f.extraidoPorIA !== 'boolean' || typeof f.verificado !== 'boolean') err(`${w}.fuente inválida (identificador, extraidoPorIA:boolean, verificado:boolean)`);
    if (!Array.isArray(t.temas) || t.temas.length < 1) err(`${w}.temas vacío`);
    else {
      let prev = 0;
      t.temas.forEach((tm, j) => {
        nTemas++;
        if (!isObj(tm) || !isInt(tm.n) || tm.n < 1 || !isNEStr(tm.titulo) || !strOrNull(tm.bloque) || !Array.isArray(tm.leyes)) return err(`${w}.temas[${j}] inválido (n, titulo, bloque, leyes[])`);
        if (tm.n <= prev) err(`${w}.temas[${j}].n no es creciente`);
        prev = tm.n;
        tm.leyes.forEach((le, k) => {
          if (!isObj(le) || !isNEStr(le.ley) || !/^BOE-A-\d{4}-\d+$/.test(le.boeId || '') || !Array.isArray(le.arts)) err(`${w}.temas[${j}].leyes[${k}] inválida`);
          else if (!leyesPorBoe.has(le.boeId)) warn(`${w}.temas[${j}] cita ${le.ley} (${le.boeId}) que no está en leyes[] del pack`);
        });
      });
    }
  });
  opos.forEach((o, i) => { if (o.temarioId && !temIds.has(o.temarioId)) err(`oposiciones[${i}].temarioId «${o.temarioId}» no existe en temarios`); });

  // ── preguntas
  const qIds = new Set();
  const preg = Array.isArray(pack.preguntas) ? pack.preguntas : (err('preguntas debe ser una lista'), []);
  preg.forEach((q, i) => {
    const w = `preguntas[${i}]`;
    if (!isObj(q)) return err(`${w} no es objeto`);
    if (!/^q-[0-9a-f]{8,}$/.test(q.id || '')) err(`${w}.id inválido`);
    if (qIds.has(q.id)) err(`${w}: id duplicado`);
    qIds.add(q.id);
    if (q.verificada !== true) err(`${w} NO está verificada (verificada debe ser true: sin verificar no se publica)`);
    if (q.origen !== 'ia') err(`${w}.origen debe ser "ia"`);
    if (!Array.isArray(q.oposicionIds) || q.oposicionIds.some((id) => !opoIds.has(id))) err(`${w}.oposicionIds contiene ids inexistentes`);
    if (!(q.temarioId === null || temIds.has(q.temarioId))) err(`${w}.temarioId no existe`);
    if (!(q.temaN === null || isInt(q.temaN))) err(`${w}.temaN debe ser entero|null`);
    else if (q.temaN !== null && q.temarioId && !temIds.get(q.temarioId).temas.some((t) => t.n === q.temaN)) err(`${w}.temaN no existe en su temario`);
    if (!isNEStr(q.enunciado) || q.enunciado.length < 10) err(`${w}.enunciado inválido`);
    if (!Array.isArray(q.opciones) || q.opciones.length !== 4 || q.opciones.some((x) => !isNEStr(x))) err(`${w}.opciones debe tener 4 textos`);
    else if (new Set(q.opciones.map((x) => x.trim().toLowerCase())).size !== 4) err(`${w}.opciones repetidas`);
    if (!isInt(q.correcta) || q.correcta < 0 || q.correcta > 3) err(`${w}.correcta fuera de 0..3`);
    if (!isNEStr(q.justificacion)) err(`${w}.justificacion vacía`);
    if (!['basico', 'medio', 'experto'].includes(q.nivel)) err(`${w}.nivel inválido`);
    const f = q.fuente;
    if (!isObj(f) || !leyIds.has(f.leyId)) err(`${w}.fuente.leyId «${f && f.leyId}» no existe en leyes[]`);
    else {
      const l = leyIds.get(f.leyId);
      if (f.ley !== l.ley || f.articulo !== l.articulo) err(`${w}.fuente no coincide con la ley/artículo referenciados`);
      if (isNEStr(q.justificacion) && !new RegExp(`art(?:[ií]culo|\\.)\\s*${String(l.articulo).replace(/\s+/g, '\\s+')}\\b`, 'i').test(q.justificacion)) warn(`${w}: la justificación no menciona el art. ${l.articulo}`);
    }
  });

  const size = bytes ?? Buffer.byteLength(JSON.stringify(pack));
  if (size > MAX_PACK_BYTES) err(`el pack pesa ${size} B > límite ${MAX_PACK_BYTES} B`);
  const counts = { oposiciones: opos.length, temarios: tems.length, temas: nTemas, leyes: leyes.length, preguntas: preg.length };
  return { ok: errors.length === 0, errors, warnings, counts, bytes: size };
}

/** `leyesInfo` (opcional): cómo se llama y cómo se reconoce cada norma en los títulos de los temas. */
function validarLeyesInfo(pack, leyesPorBoe, err, warn) {
  if (pack.leyesInfo !== undefined) {
    if (!isObj(pack.leyesInfo)) err('leyesInfo debe ser un objeto { boeId: {…} }');
    else for (const [k, v] of Object.entries(pack.leyesInfo)) {
      const w = `leyesInfo["${k}"]`;
      if (!/^BOE-A-\d{4}-\d+$/.test(k)) { err(`${w}: clave no es un id del BOE`); continue; }
      if (!leyesPorBoe.has(k)) warn(`${w} no corresponde a ninguna ley del pack`);
      if (!isObj(v) || !isNEStr(v.ley)) { err(`${w} debe ser un objeto con «ley»`); continue; }
      if (v.tipo !== undefined && !['ley', 'lo', 'rdl', 'rd', 'rdley', 'ley-autonomica', 'decreto', 'dleg', 'otra'].includes(v.tipo)) err(`${w}.tipo inválido`);
      for (const n of ['dia', 'mes', 'anio']) if (v[n] !== undefined && v[n] !== null && !isInt(v[n])) err(`${w}.${n} debe ser entero`);
      if (v.aliasTexto !== undefined && (!Array.isArray(v.aliasTexto) || v.aliasTexto.some((a) => !isNEStr(a) || a.length > 120))) err(`${w}.aliasTexto debe ser una lista de textos cortos`);
      for (const n of ['nombre', 'palabras', 'corta']) if (v[n] !== undefined && v[n] !== null && (!isStr(v[n]) || v[n].length > 400)) err(`${w}.${n} debe ser texto (≤ 400)`);
      if (v.palabras && (() => { try { new RegExp(v.palabras); return false; } catch { return true; } })()) err(`${w}.palabras no es una alternativa válida`);
    }
  }
}

/** Valida un pack de LEYES comunes (schema 2, tipo «leyes»): solo artículos literales del BOE, sus estructuras y los datos con los que
 *  la app reconoce cada norma (`leyesInfo`). → { ok, errors, warnings, counts:{leyes, normas}, bytes } */
export function validateLeyesPack(pack, { bytes } = {}) {
  const errors = [], warnings = [];
  const err = (m) => { if (errors.length < MAXERR) errors.push(m); else if (errors.length === MAXERR) errors.push('… (más errores omitidos)'); };
  const warn = (m) => { if (warnings.length < 40) warnings.push(m); };
  if (!isObj(pack)) return { ok: false, errors: ['el pack de leyes no es un objeto JSON'], warnings, counts: null };
  if (pack.schema !== 2) err('un pack de leyes debe ser schema 2');
  if (pack.tipo !== 'leyes') err('tipo debe ser «leyes»');
  if (!RE_PACK_ID.test(pack.id || '')) err(`id «${pack.id}» inválido`);
  if (pack.ccaa !== undefined) err('un pack de leyes no lleva ccaa');
  if (!isNEStr(pack.nombre)) err('nombre vacío');
  if (!RE_VERSION.test(pack.version || '')) err(`version «${pack.version}» debe ser AAAA.MM o AAAA.MM.DD`);
  if (!RE_ISO_TS.test(pack.generatedAt || '')) err('generatedAt no es ISO-8601 (UTC, Z)');
  if (!Array.isArray(pack.fuentes) || !pack.fuentes.length) err('fuentes debe ser una lista no vacía');
  else pack.fuentes.forEach((f, i) => { if (!isObj(f) || !isNEStr(f.id) || !isNEStr(f.nombre) || !isNEStr(f.url) || !isNEStr(f.cobertura) || !RE_ISO_TS.test(f.consultadoEn || '')) err(`fuentes[${i}] incompleta (id, nombre, url, cobertura, consultadoEn)`); });
  for (const k of ['oposiciones', 'temarios', 'preguntas', 'areas']) if (pack[k] !== undefined) err(`un pack de leyes no lleva «${k}»`);
  const { leyes, leyesPorBoe } = validarLeyesDe(pack, err, warn);
  if (!leyes.length) err('el pack de leyes no tiene artículos');
  validarLeyesInfo(pack, leyesPorBoe, err, warn);
  const size = bytes ?? Buffer.byteLength(JSON.stringify(pack));
  if (size > MAX_LEYES_PACK_BYTES) err(`el pack de leyes pesa ${size} B > límite ${MAX_LEYES_PACK_BYTES} B`);
  return { ok: errors.length === 0, errors, warnings, counts: { leyes: leyes.length, normas: leyesPorBoe.size }, bytes: size };
}

/** Lee del disco el pack de leyes comunes que pide un pack de comunidad (su versión exacta o, si no está, la del manifest). */
export function cargarLeyesComunes(root, lc) {
  if (!root || !isObj(lc) || !RE_PACK_ID.test(lc.id || '') || !RE_VERSION.test(lc.version || '')) return null;
  const leer = (rel) => { try { return JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8')); } catch { return null; } };
  const exacto = leer(`packs/${lc.id}/${lc.version}/pack.json`);
  if (exacto) return exacto;
  const man = leer('packs/manifest.json');
  const e = man && Array.isArray(man.packs) ? man.packs.find((p) => isObj(p) && p.tipo === 'leyes' && p.id === lc.id) : null;
  return e && isNEStr(e.url) && !e.url.includes('..') ? leer(e.url) : null;
}

/** Valida manifest.json; si `root` se indica, comprueba también que cada pack existe y que bytes/sha256/counts son los reales.
 *  Entradas de dos tipos: comunidad ({ccaa,…}) y leyes comunes ({tipo:'leyes', id,…}, schema 2). */
export function validateManifest(manifest, { root = null } = {}) {
  const errors = [], warnings = [];
  const err = (m) => errors.push(m);
  if (!isObj(manifest)) return { ok: false, errors: ['manifest no es un objeto'], warnings };
  if (!SCHEMAS.includes(manifest.schema)) err('schema debe ser 1 o 2');
  if (!RE_ISO_TS.test(manifest.generatedAt || '')) err('generatedAt no es ISO-8601 (UTC, Z)');
  if (!Array.isArray(manifest.packs)) err('packs debe ser una lista');
  const entradas = Array.isArray(manifest.packs) ? manifest.packs : [];
  const leerPack = (w, p) => {
    if (!root || !isNEStr(p.url) || p.url.includes('..')) return null;
    const f = path.join(root, p.url);
    if (!fs.existsSync(f)) { err(`${w}: no existe ${p.url}`); return null; }
    const buf = fs.readFileSync(f);
    if (buf.length !== p.bytes) err(`${w}.bytes (${p.bytes}) ≠ tamaño real (${buf.length})`);
    if (sha256(buf) !== p.sha256) err(`${w}.sha256 no coincide con el archivo`);
    try { return { json: JSON.parse(buf.toString('utf8')), bytes: buf.length }; } catch { err(`${w}: ${p.url} no es JSON válido`); return null; }
  };
  // 1) leyes comunes primero: los packs de comunidad se comprueban contra ellas
  const leyesPorId = new Map(), idsLeyes = new Set();
  entradas.forEach((p, i) => {
    if (!isObj(p) || p.tipo !== 'leyes') return;
    const w = `packs[${i}]`;
    if (manifest.schema !== 2) err(`${w}: las entradas de leyes comunes requieren schema 2`);
    if (!RE_PACK_ID.test(p.id || '')) err(`${w}.id inválido`);
    if (idsLeyes.has(p.id)) err(`${w}: pack de leyes repetido (${p.id})`);
    idsLeyes.add(p.id);
    if (!isNEStr(p.nombre)) err(`${w}.nombre vacío`);
    if (!RE_VERSION.test(p.version || '')) err(`${w}.version inválida`);
    if (p.url !== `packs/${p.id}/${p.version}/pack.json`) err(`${w}.url debe ser packs/${p.id}/${p.version}/pack.json`);
    if (!isInt(p.bytes) || p.bytes <= 0) err(`${w}.bytes inválido`);
    if (!/^[0-9a-f]{64}$/.test(p.sha256 || '')) err(`${w}.sha256 inválido`);
    if (p.huella !== undefined && !/^[0-9a-f]{64}$/.test(p.huella || '')) err(`${w}.huella inválida`);
    if (!realDate(p.updatedAt || '')) err(`${w}.updatedAt no es AAAA-MM-DD`);
    const c = p.counts;
    if (!isObj(c) || ['leyes', 'normas'].some((k) => !isInt(c[k]) || c[k] < 0)) err(`${w}.counts inválido ({leyes, normas})`);
    const r0 = leerPack(w, p);
    if (r0) {
      const r = validateLeyesPack(r0.json, { bytes: r0.bytes });
      if (!r.ok) r.errors.slice(0, 5).forEach((e) => err(`${w} → ${p.url}: ${e}`));
      else {
        if (JSON.stringify(r.counts) !== JSON.stringify(c)) err(`${w}.counts no coincide con el contenido real (${JSON.stringify(r.counts)})`);
        if (r0.json.id !== p.id || r0.json.version !== p.version) err(`${w}: id/versión del archivo no coinciden con el manifest`);
        leyesPorId.set(p.id, r0.json);
      }
    }
  });
  // 2) comunidades
  const vistos = new Set();
  entradas.forEach((p, i) => {
    const w = `packs[${i}]`;
    if (!isObj(p)) return err(`${w} no es objeto`);
    if (p.tipo === 'leyes') return;
    if (p.tipo !== undefined) return err(`${w}.tipo «${p.tipo}» desconocido`);
    if (!CCAA_IDS.includes(p.ccaa)) err(`${w}.ccaa inválida`);
    if (vistos.has(p.ccaa)) err(`${w}: comunidad repetida (solo una versión vigente por comunidad)`);
    vistos.add(p.ccaa);
    if (!isNEStr(p.nombre)) err(`${w}.nombre vacío`);
    if (!RE_VERSION.test(p.version || '')) err(`${w}.version inválida`);
    if (p.url !== `packs/${p.ccaa}/${p.version}/pack.json`) err(`${w}.url debe ser packs/${p.ccaa}/${p.version}/pack.json`);
    if (!isInt(p.bytes) || p.bytes <= 0) err(`${w}.bytes inválido`);
    if (!/^[0-9a-f]{64}$/.test(p.sha256 || '')) err(`${w}.sha256 inválido`);
    if (!realDate(p.updatedAt || '')) err(`${w}.updatedAt no es AAAA-MM-DD`);
    const c = p.counts;
    if (!isObj(c) || ['oposiciones', 'temarios', 'temas', 'leyes', 'preguntas'].some((k) => !isInt(c[k]) || c[k] < 0)) err(`${w}.counts inválido`);
    const cov = p.cobertura;
    if (!isObj(cov) || !['completa', 'parcial', 'ninguna'].includes(cov.boe) || !['completa', 'parcial', 'ninguna'].includes(cov.boletinAutonomico) || !isNEStr(cov.notas)) err(`${w}.cobertura inválida (boe, boletinAutonomico ∈ completa|parcial|ninguna, notas)`);
    if (p.leyesComunes !== undefined) {
      if (manifest.schema !== 2) err(`${w}.leyesComunes requiere schema 2`);
      if (!isObj(p.leyesComunes) || !RE_PACK_ID.test(p.leyesComunes.id || '') || !RE_VERSION.test(p.leyesComunes.version || '')) err(`${w}.leyesComunes debe ser {id, version}`);
      else if (!idsLeyes.has(p.leyesComunes.id)) err(`${w}.leyesComunes «${p.leyesComunes.id}» no está publicado en el manifest`);
    }
    const r0 = leerPack(w, p);
    if (r0) {
      const lc = r0.json && r0.json.leyesComunes;
      if (JSON.stringify(lc ?? null) !== JSON.stringify(p.leyesComunes ?? null)) err(`${w}.leyesComunes no coincide con el del pack`);
      const leyesPack = isObj(lc) ? (leyesPorId.get(lc.id) || null) : null;
      const r = validatePack(r0.json, { bytes: r0.bytes, leyesPack });
      if (!r.ok) r.errors.slice(0, 5).forEach((e) => err(`${w} → ${p.url}: ${e}`));
      else if (JSON.stringify(r.counts) !== JSON.stringify(c)) err(`${w}.counts no coincide con el contenido real (${JSON.stringify(r.counts)})`);
    }
  });
  return { ok: errors.length === 0, errors, warnings };
}

/** Valida un archivo (manifest, pack de comunidad o pack de leyes) por su contenido. */
export function validateFile(file, { root } = {}) {
  let buf;
  try { buf = fs.readFileSync(file); } catch (e) { return { file, ok: false, errors: [`no se puede leer: ${e.message}`], warnings: [] }; }
  let json;
  try { json = JSON.parse(buf.toString('utf8')); } catch (e) { return { file, ok: false, errors: [`JSON inválido: ${e.message}`], warnings: [] }; }
  if (json && Array.isArray(json.packs) && !json.oposiciones) {
    const base = root || path.resolve(path.dirname(file), '..');
    return { file, kind: 'manifest', ...validateManifest(json, { root: base }) };
  }
  if (json && json.tipo === 'leyes') return { file, kind: 'leyes', ...validateLeyesPack(json, { bytes: buf.length }) };
  // packs/<ccaa>/<versión>/pack.json → la raíz está tres niveles por encima
  const leyesPack = json && json.leyesComunes ? cargarLeyesComunes(root || path.resolve(path.dirname(file), '..', '..', '..'), json.leyesComunes) : null;
  return { file, kind: 'pack', ...validatePack(json, { bytes: buf.length, leyesPack }) };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const files = process.argv.slice(2);
  if (!files.length) { console.error('uso: node pipeline/validate.mjs <manifest.json|pack.json> […]'); process.exit(2); }
  let fallo = false;
  for (const f of files) {
    const r = validateFile(f);
    if (r.ok) console.log(`OK    ${f} (${r.kind}${r.counts ? ' · ' + JSON.stringify(r.counts) : ''}${r.bytes ? ' · ' + r.bytes + ' B' : ''})`);
    else { fallo = true; console.log(`FALLA ${f}`); r.errors.forEach((e) => console.log('   · ' + e)); }
    (r.warnings || []).forEach((w) => console.log('   ! ' + w));
  }
  process.exit(fallo ? 1 : 0);
}
