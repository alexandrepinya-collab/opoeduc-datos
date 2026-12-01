import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { validatePack, validateManifest, validateFile, validateLeyesPack, cmpVersion, MAX_PACK_BYTES } from '../validate.mjs';
import { sha256 } from '../lib/util.mjs';
import { packValido, tmpDir, HERE } from './helpers.mjs';

const clon = (o) => JSON.parse(JSON.stringify(o));
const falla = (mut, patron) => {
  const p = clon(packValido()); mut(p);
  const r = validatePack(p);
  assert.equal(r.ok, false, `debería fallar: ${patron}`);
  assert.ok(r.errors.some((e) => patron.test(e)), `esperaba un error ${patron}; hay: ${r.errors.join(' | ')}`);
};

test('pack bueno → válido, con cuentas', () => {
  const r = validatePack(packValido());
  assert.deepEqual(r.errors, []);
  assert.equal(r.ok, true);
  assert.deepEqual(r.counts, { oposiciones: 2, temarios: 1, temas: 1, leyes: 1, preguntas: 1 });
});

test('pack malo: cabecera', () => {
  falla((p) => { p.schema = 3; }, /schema/);
  falla((p) => { p.ccaa = 'atlantida'; }, /ccaa/);
  falla((p) => { p.version = '2026-11'; }, /version/);
  falla((p) => { p.generatedAt = 'ayer'; }, /generatedAt/);
  falla((p) => { p.ventana = { desde: '2026-12-01', hasta: '2026-01-01' }; }, /ventana/);
  falla((p) => { p.fuentes = []; }, /fuentes/);
  falla((p) => { p.areas.push({ id: 'marte', nombre: 'x', ilustracion: 'ill-x' }); }, /areas\[2\]/);
});

test('pack malo: oposiciones (campos y referencias)', () => {
  falla((p) => { p.oposiciones[0].area = 'sanidad'; }, /area «sanidad» no está en areas/);
  falla((p) => { p.oposiciones[1].id = p.oposiciones[0].id; }, /id duplicado/);
  falla((p) => { p.oposiciones[0].grupo = 'Z9'; }, /grupo/);
  falla((p) => { p.oposiciones[0].plazas = -3; }, /plazas/);
  falla((p) => { p.oposiciones[0].plazas = '12'; }, /plazas/);
  falla((p) => { p.oposiciones[0].estado = 'quizás'; }, /estado/);
  falla((p) => { p.oposiciones[0].publicadoEn = '2026-02-30'; }, /publicadoEn/);
  falla((p) => { p.oposiciones[0].plazoSolicitudes.tipo = 'laborables'; }, /plazoSolicitudes/);
  falla((p) => { p.oposiciones[0].estado = 'abierta'; p.oposiciones[0].plazoSolicitudes.hasta = null; }, /abierta.*sin fecha límite/);
  falla((p) => { p.oposiciones[0].temarioId = 'tem-no-existe'; }, /temarioId «tem-no-existe»/);
  falla((p) => { p.oposiciones[0].fuente.id = 'bop'; }, /fuente inválida/);
  falla((p) => { p.oposiciones[0].titulo = ''; }, /titulo/);
});

test('pack malo: temarios y leyes', () => {
  falla((p) => { p.temarios[0].oposicionIds = ['BOE-A-0000-0']; }, /no existe/);
  falla((p) => { p.temarios[0].oposicionIds = ['BOE-A-2026-85']; }, /no apunta a este temario/);
  falla((p) => { p.temarios[0].fuente.verificado = 'sí'; }, /fuente inválida/);
  falla((p) => { p.temarios[0].temas.push({ n: 1, titulo: 'repetido', bloque: null, leyes: [] }); }, /no es creciente/);
  falla((p) => { p.leyes[0].id = 'ley-24'; }, /id «ley-24»/);
  falla((p) => { p.leyes[0].texto = '<p class="parrafo">texto con html dentro del cuerpo de la ley</p>'; }, /HTML/);
  falla((p) => { p.leyes[0].consolidadoHasta = '2016-10-02'; }, /consolidadoHasta/);
  falla((p) => { p.leyes.push(clon(p.leyes[0])); }, /id duplicado/);
});

test('pack malo: preguntas (sin verificar, fuente inexistente, opciones repetidas…)', () => {
  falla((p) => { p.preguntas[0].verificada = false; }, /NO está verificada/);
  falla((p) => { delete p.preguntas[0].verificada; }, /NO está verificada/);
  falla((p) => { p.preguntas[0].fuente.leyId = 'BOE-A-2015-10565#a999'; }, /no existe en leyes/);
  falla((p) => { p.preguntas[0].fuente.articulo = '77'; }, /no coincide con la ley/);
  falla((p) => { p.preguntas[0].opciones[1] = p.preguntas[0].opciones[0]; }, /opciones repetidas/);
  falla((p) => { p.preguntas[0].opciones.pop(); }, /4 textos/);
  falla((p) => { p.preguntas[0].correcta = 4; }, /correcta/);
  falla((p) => { p.preguntas[0].origen = 'humano'; }, /origen/);
  falla((p) => { p.preguntas[0].oposicionIds = ['BOE-A-9999-1']; }, /oposicionIds/);
  falla((p) => { p.preguntas[0].temarioId = 'tem-abc'; p.preguntas[0].temaN = 7; }, /temaN no existe/);
  falla((p) => { p.preguntas[0].nivel = 'imposible'; }, /nivel/);
});

test('límite de tamaño (6 MB) y que el validador nunca lance excepciones con basura', () => {
  const p = clon(packValido());
  p.leyes[0].texto = 'x'.repeat(MAX_PACK_BYTES + 10);
  const r = validatePack(p);
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /pesa/.test(e)));
  for (const basura of [null, 3, 'x', [], {}, { schema: 1 }, { schema: 1, oposiciones: 'no' }]) assert.equal(validatePack(basura).ok, false);
});

function manifestDe(pack, root) {
  const buf = Buffer.from(JSON.stringify(pack));
  const rel = `packs/${pack.ccaa}/${pack.version}/pack.json`;
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), buf);
  const v = validatePack(pack);
  return { schema: 1, generatedAt: '2026-11-06T18:00:00Z', packs: [{ ccaa: pack.ccaa, nombre: pack.nombre, version: pack.version, url: rel, bytes: buf.length, sha256: sha256(buf), updatedAt: '2026-11-06', counts: v.counts, cobertura: { boe: 'completa', boletinAutonomico: 'parcial', notas: 'prueba' } }] };
}

test('manifest bueno y manifests malos (bytes, sha256, counts, url, duplicados, cobertura)', () => {
  const root = tmpDir();
  const m = manifestDe(packValido(), root);
  assert.deepEqual(validateManifest(m, { root }).errors, []);
  const malo = (mut, patron) => { const c = clon(m); mut(c); const r = validateManifest(c, { root }); assert.equal(r.ok, false); assert.ok(r.errors.some((e) => patron.test(e)), r.errors.join('|')); };
  malo((c) => { c.packs[0].sha256 = 'a'.repeat(64); }, /sha256 no coincide/);
  malo((c) => { c.packs[0].bytes += 1; }, /bytes/);
  malo((c) => { c.packs[0].counts.preguntas = 99; }, /counts no coincide/);
  malo((c) => { c.packs[0].url = 'packs/otra/2026.11/pack.json'; }, /url/);
  malo((c) => { c.packs.push(clon(c.packs[0])); }, /repetida/);
  malo((c) => { c.packs[0].cobertura.boe = 'total'; }, /cobertura/);
  malo((c) => { c.schema = 3; }, /schema/);
  malo((c) => { c.packs[0].sha256 = 'xyz'; }, /sha256 inválido/);
  // archivo adulterado después de publicar
  fs.appendFileSync(path.join(root, m.packs[0].url), ' ');
  assert.equal(validateManifest(m, { root }).ok, false);
});

test('CLI: código de salida 0 con pack bueno y ≠ 0 con pack malo / manifest malo', () => {
  const root = tmpDir();
  const m = manifestDe(packValido(), root);
  fs.writeFileSync(path.join(root, 'packs', 'manifest.json'), JSON.stringify(m));
  const cli = path.join(HERE, '..', 'validate.mjs');
  const ok = spawnSync(process.execPath, [cli, path.join(root, 'packs', 'manifest.json'), path.join(root, m.packs[0].url)], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  const malo = clon(packValido()); malo.preguntas[0].verificada = false;
  fs.writeFileSync(path.join(root, 'malo.json'), JSON.stringify(malo));
  const ko = spawnSync(process.execPath, [cli, path.join(root, 'malo.json')], { encoding: 'utf8' });
  assert.notEqual(ko.status, 0);
  assert.match(ko.stdout, /NO está verificada/);
  m.packs[0].sha256 = '0'.repeat(64);
  fs.writeFileSync(path.join(root, 'packs', 'manifest.json'), JSON.stringify(m));
  assert.notEqual(spawnSync(process.execPath, [cli, path.join(root, 'packs', 'manifest.json')], { encoding: 'utf8' }).status, 0);
  assert.notEqual(spawnSync(process.execPath, [cli], { encoding: 'utf8' }).status, 0);
  assert.equal(validateFile(path.join(root, 'no-existe.json')).ok, false);
});

/* ───── schema 2 (24-nov-2026): pack común de leyes + pack de comunidad que lo referencia ───── */
function packLeyes(version = '2026.11.24') {
  const base = packValido();
  return { schema: 2, tipo: 'leyes', id: 'leyes-estado', nombre: 'Leyes estatales', version, generatedAt: '2026-11-24T06:00:00Z',
    fuentes: [{ id: 'boe-consolidada', nombre: 'BOE · Legislación consolidada', url: 'https://www.boe.es', cobertura: 'prueba', consultadoEn: '2026-11-24T06:00:00Z' }],
    leyes: base.leyes, leyesInfo: { 'BOE-A-2015-10565': { ley: 'Ley 39/2015', tipo: 'ley', dia: 1, mes: 10, anio: 2015, nombre: 'procedimiento administrativo comun', aliasTexto: ['lpac'], palabras: 'procedimiento administrativo|lpac' } } };
}
function packComunidad2(leyesVersion = '2026.11.24') { const p = packValido(); p.schema = 2; p.version = '2026.11.24'; p.leyes = []; p.leyesComunes = { id: 'leyes-estado', version: leyesVersion }; return p; }

test('schema 2: pack de leyes válido y sus fallos', () => {
  const r = validateLeyesPack(packLeyes());
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.counts, { leyes: 1, normas: 1 });
  const mal = (mut, patron) => { const p = clon(packLeyes()); mut(p); const x = validateLeyesPack(p); assert.equal(x.ok, false); assert.ok(x.errors.some((e) => patron.test(e)), x.errors.join(' | ')); };
  mal((p) => { delete p.tipo; }, /tipo/);
  mal((p) => { p.schema = 1; }, /schema 2/);
  mal((p) => { p.ccaa = 'illes-balears'; }, /no lleva ccaa/);
  mal((p) => { p.oposiciones = []; }, /no lleva «oposiciones»/);
  mal((p) => { p.version = '2026.11.32'; }, /version/);
  mal((p) => { p.leyes = []; }, /no tiene artículos/);
  mal((p) => { p.leyesInfo['BOE-A-2015-10565'].tipo = 'constitucionalisima'; }, /tipo inválido/);
  mal((p) => { p.leyesInfo['BOE-A-2015-10565'].palabras = '(sin cerrar'; }, /alternativa válida/);
  mal((p) => { p.leyes[0].texto = '<p>' + p.leyes[0].texto + '</p>'; }, /HTML/);
});

test('schema 2: el pack de comunidad se valida contra sus leyes comunes', () => {
  assert.deepEqual(validatePack(packComunidad2(), { leyesPack: packLeyes() }).errors, []);
  assert.deepEqual(validatePack(packComunidad2(), { leyesPack: packLeyes() }).counts, { oposiciones: 2, temarios: 1, temas: 1, leyes: 0, preguntas: 1 });
  const errs = (p, o) => validatePack(p, o).errors.join(' | ');
  assert.match(errs(packComunidad2()), /falta el pack de leyes comunes/);
  assert.match(errs(packComunidad2('2026.12.01'), { leyesPack: packLeyes() }), /más antiguo/);
  assert.match(errs(packComunidad2(), { leyesPack: { ...packLeyes(), id: 'otras-leyes' } }), /pide «leyes-estado»/);
  const dup = packComunidad2(); dup.leyes = packValido().leyes;
  assert.match(errs(dup, { leyesPack: packLeyes() }), /a la vez en el pack y en las leyes comunes/);
  const v1 = packValido(); v1.leyesComunes = { id: 'leyes-estado', version: '2026.11.24' };
  assert.match(errs(v1, { leyesPack: packLeyes() }), /solo existe en schema 2/);
  // una pregunta que cita un artículo que no está ni en el pack ni en las leyes comunes
  const rota = packComunidad2(); rota.preguntas[0].fuente.leyId = 'BOE-A-2015-10565#a999';
  assert.equal(validatePack(rota, { leyesPack: packLeyes() }).ok, false);
});

test('schema 2: versiones diarias AAAA.MM.DD y su orden', () => {
  assert.ok(cmpVersion('2026.11', '2026.11.24') < 0);
  assert.ok(cmpVersion('2026.11.24', '2026.11.3') > 0);
  assert.ok(cmpVersion('2026.11.30', '2026.12') < 0);
  assert.equal(cmpVersion('2026.11.24', '2026.11.24'), 0);
  const p = clon(packValido()); p.version = '2026.11.24'; assert.equal(validatePack(p).ok, true);
});

function manifest2(root) {
  const escribir = (rel, obj) => { const buf = Buffer.from(JSON.stringify(obj)); fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), buf); return buf; };
  const L = packLeyes(), C = packComunidad2();
  const lrel = `packs/${L.id}/${L.version}/pack.json`, crel = `packs/${C.ccaa}/${C.version}/pack.json`;
  const lb = escribir(lrel, L), cb = escribir(crel, C);
  return { schema: 2, generatedAt: '2026-11-24T06:00:00Z', packs: [
    { ccaa: C.ccaa, nombre: C.nombre, version: C.version, url: crel, bytes: cb.length, sha256: sha256(cb), updatedAt: '2026-11-24',
      counts: validatePack(C, { leyesPack: L }).counts, cobertura: { boe: 'completa', boletinAutonomico: 'parcial', notas: 'prueba' }, leyesComunes: { ...C.leyesComunes } },
    { tipo: 'leyes', id: L.id, nombre: L.nombre, version: L.version, url: lrel, bytes: lb.length, sha256: sha256(lb), updatedAt: '2026-11-24', counts: { leyes: 1, normas: 1 }, huella: 'b'.repeat(64) }
  ] };
}

test('schema 2: manifest con pack de leyes comunes (bueno y malos) y validateFile que encuentra las leyes', () => {
  const root = tmpDir();
  const m = manifest2(root);
  assert.deepEqual(validateManifest(m, { root }).errors, []);
  const malo = (mut, patron) => { const c = clon(m); mut(c); const r = validateManifest(c, { root }); assert.equal(r.ok, false); assert.ok(r.errors.some((e) => patron.test(e)), r.errors.join('|')); };
  malo((c) => { c.packs.pop(); }, /no está publicado/);
  malo((c) => { c.packs[0].leyesComunes.version = '2026.11.23'; }, /no coincide con el del pack/);
  malo((c) => { c.packs[1].counts.leyes = 7; }, /counts no coincide/);
  malo((c) => { c.schema = 1; }, /requieren schema 2/);
  malo((c) => { c.packs[1].url = 'packs/leyes-estado/2026.11/pack.json'; }, /url debe ser/);
  malo((c) => { c.packs.push(clon(c.packs[1])); }, /repetido/);
  malo((c) => { c.packs[1].tipo = 'leyes-raras'; }, /desconocido/);
  // validateFile de un pack de comunidad schema 2: busca solo sus leyes comunes en la raíz
  const crel = m.packs[0].url;
  assert.deepEqual(validateFile(path.join(root, crel)).errors, []);
  assert.equal(validateFile(path.join(root, m.packs[1].url)).kind, 'leyes');
  fs.rmSync(path.join(root, m.packs[1].url));
  assert.match(validateFile(path.join(root, crel)).errors.join(' | '), /falta el pack de leyes comunes/);
});

test('oposiciones[].examen (formato oficial del test): válido y casos malos', () => {
  const ok = clon(packValido());
  ok.oposiciones[0].examen = { preguntas: 100, reserva: 5, opciones: 4, minutos: 90, penalizacion: { fallos: 3, restan: 1 }, literal: { preguntas: 'cuestionario de 100 preguntas' } };
  ok.oposiciones[1].examen = { preguntas: 60, reserva: null, opciones: null, minutos: null, penalizacion: 'no' };
  assert.deepEqual(validatePack(ok).errors, []);
  falla((p) => { p.oposiciones[0].examen = { preguntas: 0, minutos: 90 }; }, /enteros positivos/);
  falla((p) => { p.oposiciones[0].examen = { preguntas: 100, penalizacion: { fallos: 3, restan: 2 } }; }, /penalizacion/);
  falla((p) => { p.oposiciones[0].examen = { preguntas: null, minutos: null, penalizacion: null }; }, /sin ningún dato/);
  falla((p) => { p.oposiciones[0].examen = 'test'; }, /objeto/);
  falla((p) => { p.oposiciones[0].examen = { minutos: 90, literal: { minutos: 9 } }; }, /literal/);
});

test('oposiciones[].seguimiento (trámites): válido y casos malos', () => {
  const ok = clon(packValido());
  ok.oposiciones[1].seguimiento = [
    { fecha: '2026-03-10', tipo: 'admitidos-definitiva', tipos: ['admitidos-definitiva', 'fecha-examen'], titulo: 'Orden … relación definitiva de admitidos y fecha del primer ejercicio', url: 'https://www.boe.es/diario_boe/txt.php?id=BOE-A-2026-3001', fuente: 'boe', identificador: 'BOE-A-2026-3001',
      examen: { fecha: '2026-04-18', hora: '10:00', lugar: 'Facultad de Derecho, Madrid', literal: 'El primer ejercicio se celebrará el día 18 de abril de 2026, a las 10:00 horas, en la Facultad de Derecho.' } },
    { fecha: '2026-02-01', tipo: 'tribunal', titulo: 'Designació del tribunal', url: 'https://www.caib.es/eboibfront/ca/2026/12200/1/designacio', fuente: 'boib', identificador: 'BOIB-2026-1001' }
  ];
  assert.deepEqual(validatePack(ok).errors, []);
  const con = (e) => (p) => { p.oposiciones[0].seguimiento = [{ fecha: '2026-03-10', tipo: 'resultados', titulo: 'Resultados', url: 'https://www.boe.es/diario_boe/txt.php?id=BOE-A-2026-3002', fuente: 'boe', identificador: 'BOE-A-2026-3002', ...e }]; };
  falla(con({ url: 'https://evil.example/boe.es/x' }), /url debe ser un enlace https del BOE o del BOIB/);
  falla(con({ url: 'javascript:alert(1)//www.boe.es/' }), /url debe ser/);
  falla(con({ url: 'http://www.boe.es/diario_boe/txt.php?id=BOE-A-2026-3002' }), /url debe ser/);
  falla(con({ tipo: 'otro' }), /no es un tipo de trámite/);
  falla(con({ tipos: ['tribunal', 'resultados'] }), /tipos inválido/);
  falla(con({ fecha: '2026-02-30' }), /fecha no es AAAA-MM-DD/);
  falla(con({ identificador: '<img src=x>' }), /identificador inválido/);
  falla(con({ examen: { fecha: '2026-01-01', hora: null, lugar: null, literal: 'se celebrará el 1 de enero de 2026' } }), /anterior a la publicación/);
  falla(con({ examen: { fecha: '2026-04-18', hora: '25:00', lugar: null, literal: 'x' } }), /HH:MM/);
  falla(con({ examen: { fecha: '2026-04-18', hora: null, lugar: null, literal: '' } }), /frase literal/);
  falla((p) => { p.oposiciones[0].seguimiento = 'no'; }, /debe ser una lista/);
  falla((p) => { const e = { fecha: '2026-03-10', tipo: 'resultados', titulo: 'R', url: 'https://www.boe.es/x', fuente: 'boe', identificador: 'BOE-A-2026-3002' }; p.oposiciones[0].seguimiento = [e, { ...e }]; }, /repetido/);
});

test('oposiciones[].requisitos («¿puedo presentarme?»): válido y casos malos', () => {
  const ok = clon(packValido());
  ok.oposiciones[0].requisitos = { titulacion: 'Título de Bachiller o Técnico', nivelTitulacion: 'bachiller-tecnico', catalan: 'B2', carnet: ['A2', 'B'], edad: { min: 18, max: null }, nacionalidad: 'ue',
    tasa: { euros: 19.87, reducciones: [{ motivo: 'desempleo', tipo: 'exencion', literal: 'Estan exemptes les persones en situació d’atur' }] }, presentacion: { sede: 'https://seu.example.cat/tramit', medios: 'ambas' },
    literal: { titulacion: 'Estar en possessió del títol de batxiller o tècnic', catalan: 'certificat de nivell B2' } };
  ok.oposiciones[1].requisitos = { edad: { min: 16, max: 35 } };
  ok.oposiciones[1].grupoPor = 'titulacion';
  assert.deepEqual(validatePack(ok).errors, []);
  const con = (r) => (p) => { p.oposiciones[0].requisitos = r; };
  falla(con({ nivelTitulacion: 'universidad' }), /nivelTitulacion inválido/);
  falla(con({ catalan: 'B3' }), /catalan inválido/);
  falla(con({ carnet: ['Z'] }), /carnet inválido/);
  falla(con({ edad: { min: 18, max: 16 } }), /edad inválida/);
  falla(con({ edad: { min: null, max: null } }), /edad inválida/);
  falla(con({ nacionalidad: 'marciana' }), /nacionalidad inválida/);
  falla(con({ tasa: { euros: -1 } }), /tasa\.euros/);
  falla(con({ tasa: { euros: 10, reducciones: [{ motivo: 'amigos', tipo: 'exencion' }] } }), /reducciones inválidas/);
  falla(con({ presentacion: { sede: 'http://seu.example.cat', medios: null } }), /presentacion inválida/);
  falla(con({ presentacion: { sede: 'javascript:alert(1)', medios: null } }), /presentacion inválida/);
  falla(con({ presentacion: { sede: 'https://usuario:clave@example.cat', medios: null } }), /presentacion inválida/);
  falla(con({ titulacion: 'Grado', script: '<img src=x onerror=alert(1)>' }), /campo desconocido/);
  falla(con({ literal: { titulacion: 'x' } }), /sin ningún dato/);
  falla(con({ titulacion: 'Grado', literal: { titulacion: 'x'.repeat(301) } }), /literal/);
  falla((p) => { p.oposiciones[0].grupoPor = 'adivinado'; }, /grupoPor inválido/);
});
