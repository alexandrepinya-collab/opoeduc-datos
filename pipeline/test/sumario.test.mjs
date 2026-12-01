import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSumario, parseDocumentoXml, SECCIONES_CONVOCATORIAS } from '../sources/boe.mjs';
import { fixture } from './helpers.mjs';

test('normalizeSumario: sumario real recortado (epigrafe → item)', () => {
  const items = normalizeSumario(JSON.parse(fixture('sumario-20261105-recortado.json')));
  assert.ok(items.length >= 10);
  const it = items.find((i) => i.identificador === 'BOE-A-2026-23196');
  assert.ok(it, 'BOE-A-2026-23196 presente');
  assert.equal(it.seccion, '2B');
  assert.equal(it.fecha, '2026-11-05');
  assert.match(it.titulo, /Oficial\/Oficiala Tercera de Oficios Auxiliares/);
  assert.match(it.urlPdf, /BOE-A-2026-23196\.pdf$/);
  assert.ok(items.every((i) => i.identificador.startsWith('BOE-A-') && i.titulo && i.departamento));
});

test('normalizeSumario: item/epigrafe/departamento/seccion/diario pueden venir como objeto o como lista', () => {
  const comoObjeto = { data: { sumario: { metadatos: { fecha_publicacion: '20260102' }, diario: { sumario_diario: { identificador: 'BOE-S-2026-2' }, seccion: { codigo: '2B', nombre: 'II.B', departamento: { codigo: '1', nombre: 'MINISTERIO X', epigrafe: { nombre: 'Personal', item: { identificador: 'BOE-A-2026-1', titulo: 'Uno  con   espacios', url_pdf: { texto: 'https://x/1.pdf' } } } } } } } } };
  const comoLista = { data: { sumario: { metadatos: { fecha_publicacion: '20260102' }, diario: [{ seccion: [{ codigo: '2B', departamento: [{ codigo: '1', nombre: 'MINISTERIO X', epigrafe: [{ nombre: 'Personal', item: [{ identificador: 'BOE-A-2026-1', titulo: 'Uno con espacios' }] }] }] }] }] } } };
  const a = normalizeSumario(comoObjeto), b = normalizeSumario(comoLista);
  assert.equal(a.length, 1); assert.equal(b.length, 1);
  assert.equal(a[0].identificador, b[0].identificador);
  assert.equal(a[0].titulo, 'Uno con espacios', 'espacios normalizados');
  assert.equal(a[0].urlPdf, 'https://x/1.pdf');
  assert.equal(b[0].urlPdf, null);
  assert.equal(b[0].urlHtml, 'https://www.boe.es/diario_boe/txt.php?id=BOE-A-2026-1', 'url por defecto');
});

test('normalizeSumario: item directo bajo departamento (sin epígrafe), entradas vacías y basura', () => {
  const j = { data: { sumario: { metadatos: { fecha_publicacion: '20260105' }, diario: [{ seccion: [{ codigo: '5B', departamento: [{ codigo: '2', nombre: 'D', item: [{ identificador: 'BOE-B-2026-1', titulo: 'a' }, null, { titulo: 'sin id' }] }, { codigo: '3', nombre: 'E' }] }] }] } } };
  const r = normalizeSumario(j);
  assert.equal(r.length, 1);
  assert.equal(r[0].epigrafe, null);
  assert.deepEqual(normalizeSumario(null), []);
  assert.deepEqual(normalizeSumario({}), []);
  assert.deepEqual(normalizeSumario({ data: { sumario: { diario: [] } } }), []);
});

test('secciones de convocatorias: II.B, III y V.B', () => assert.deepEqual(SECCIONES_CONVOCATORIAS, ['2B', '3', '5B']));

test('parseDocumentoXml: metadatos, notas y cuerpo (el ÚLTIMO <texto>)', () => {
  const d = parseDocumentoXml(fixture('doc-local-palma.xml'));
  assert.equal(d.meta.identificador, 'BOE-A-2026-4711');
  assert.equal(d.meta.fechaPublicacion, '2026-02-28');
  assert.match(d.notas[0], /^Bases de la convocatoria en:/);
  assert.ok(d.parrafos.length >= 4);
  const t = parseDocumentoXml(fixture('doc-temario-uva.xml'));
  assert.ok(!/SE MODIFICA/.test(t.texto), 'las citas de <referencias> no se mezclan con el cuerpo');
  assert.match(t.texto, /Tema 1\./);
});
