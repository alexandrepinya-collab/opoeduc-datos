// Estructura oficial de las leyes (títulos/capítulos/secciones del BOE) en el pack · 17-nov-2026
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLeyXml, compactarEstructura, detectarLeyes } from '../lib/leyes.mjs';
import { validatePack } from '../validate.mjs';
import { packValido } from './helpers.mjs';

const enc = (id, ...ps) => `<bloque id="${id}" tipo="encabezado" titulo="${id}"><version id_norma="X" fecha_publicacion="19781229" fecha_vigencia="19781229">${ps.map(([c, t]) => `<p class="${c}">${t}</p>`).join('')}</version></bloque>`;
const art = (n, txt) => `<bloque id="a${n}" tipo="precepto" titulo="Artículo ${n}"><version id_norma="X" fecha_publicacion="19781229" fecha_vigencia="19781229"><p class="articulo">Artículo ${n}.</p><p class="parrafo">${txt}</p></version></bloque>`;
const XML = '<response><data><texto>' +
  enc('tpreliminar', ['titulo', 'TÍTULO PRELIMINAR']) + art(1, 'España se constituye en un Estado social y democrático de Derecho.') +
  enc('ti', ['titulo_num', 'TÍTULO I'], ['titulo_tit', 'De los derechos y deberes fundamentales']) + art(10, 'La dignidad de la persona es fundamento del orden político.') +
  enc('cprimero', ['capitulo_num', 'CAPÍTULO PRIMERO'], ['capitulo_tit', 'De los españoles y los extranjeros']) + art(11, 'La nacionalidad española se adquiere de acuerdo con la ley.') +
  enc('anexo', ['anexo', 'ANEXO'], ['cuerpo_tabla_izq', 'celda']) + enc('tabla', ['cuerpo_tabla_izq', 'solo una tabla']) +
  enc('tii', ['titulo_num', 'TÍTULO II'], ['titulo_tit', 'De la Corona']) + art(56, 'El Rey es el Jefe del Estado, símbolo de su unidad y permanencia.') +
  '</texto></data></response>';

test('parseLeyXml: cada artículo lleva su ruta de rótulos oficiales (literal) y el texto no cambia', () => {
  const a = Object.fromEntries(parseLeyXml(XML).map((x) => [x.articulo, x]));
  assert.deepEqual(a['1'].estructura, ['TÍTULO PRELIMINAR']);
  assert.deepEqual(a['10'].estructura, ['TÍTULO I. De los derechos y deberes fundamentales']);
  assert.deepEqual(a['11'].estructura, ['TÍTULO I. De los derechos y deberes fundamentales', 'CAPÍTULO PRIMERO. De los españoles y los extranjeros']);
  assert.deepEqual(a['56'].estructura, ['TÍTULO II. De la Corona'], 'un título nuevo cierra el capítulo anterior; las tablas de un anexo no son rótulos');
  assert.equal(a['10'].texto, 'La dignidad de la persona es fundamento del orden político.');
});
test('compactarEstructura: rótulos una vez por ley + índices por artículo; el pack sigue siendo válido', () => {
  const arts = parseLeyXml(XML).map((x) => ({ id: 'BOE-A-1978-31229#a' + x.articulo, ley: 'Constitución Española', boeId: 'BOE-A-1978-31229', articulo: x.articulo, titulo: '', texto: x.texto, consolidadoHasta: null, url: 'https://www.boe.es/buscar/act.php?id=BOE-A-1978-31229', estructura: x.estructura }));
  const { leyes, estructuras } = compactarEstructura(arts);
  assert.deepEqual(estructuras['BOE-A-1978-31229'], ['TÍTULO PRELIMINAR', 'TÍTULO I. De los derechos y deberes fundamentales', 'CAPÍTULO PRIMERO. De los españoles y los extranjeros', 'TÍTULO II. De la Corona']);
  assert.deepEqual(leyes.map((l) => l.ubicacion), [[0], [1], [1, 2], [3]]);
  assert.ok(leyes.every((l) => !('estructura' in l)));
  const p = packValido(); p.leyes = p.leyes.concat(leyes); p.estructuras = estructuras;
  assert.deepEqual(validatePack(p).errors, []);
  const malo = packValido(); malo.leyes = malo.leyes.concat(leyes.map((l) => ({ ...l, ubicacion: [9] }))); malo.estructuras = estructuras;
  assert.ok(validatePack(malo).errors.some((e) => /ubicacion/.test(e)), 'índice inexistente');
  const sinTabla = packValido(); sinTabla.leyes = sinTabla.leyes.concat(leyes);
  assert.ok(validatePack(sinTabla).errors.some((e) => /ubicacion/.test(e)), 'ubicación sin estructuras');
  const html = packValido(); html.estructuras = { 'BOE-A-1978-31229': ['<b>TÍTULO</b>'] };
  assert.ok(validatePack(html).errors.some((e) => /estructuras/.test(e)), 'rótulos en texto plano');
});
test('detectarLeyes: «CE» de «Reglamento (CE)», «Directiva …/CE» o «Constitución Europea» no es la Constitución', () => {
  const ce = (t) => detectarLeyes(t).filter((x) => x.boeId === 'BOE-A-1978-31229').map((x) => x.arts);
  assert.deepEqual(ce('Reglamento (CE) n.º 852/2004, relativo a la higiene'), []);
  assert.deepEqual(ce('La Directiva 96/71/CE y su trasposición'), []);
  assert.deepEqual(ce('La Unión Europea. La Constitución Europea.'), []);
  assert.deepEqual(ce('La constitución de sociedades de capital'), []);
  assert.deepEqual(ce('El principio de igualdad: art. 14 CE'), [['14']]);
  assert.deepEqual(ce('La Constitució espanyola de 1978: drets i deures fonamentals'), [[]]);
  assert.deepEqual(ce('Las fuentes del derecho: la Constitución, la ley'), [[]]);
});
