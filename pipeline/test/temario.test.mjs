import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDocumentoXml } from '../sources/boe.mjs';
import { extraerTemarios, verificarTemario, enlazarLeyes, extraerSecuencias } from '../lib/temario.mjs';
import { detectarLeyes, parseLeyXml, leyIdDe } from '../lib/leyes.mjs';
import { fixture } from './helpers.mjs';

test('temario: se extrae de las bases (Tema N.) con bloques y se verifica contra el texto', () => {
  const d = parseDocumentoXml(fixture('doc-temario-uva.xml'));
  const seqs = extraerTemarios(d.parrafos);
  assert.equal(seqs.length, 1);
  assert.ok(seqs[0].temas.length >= 10);
  assert.equal(seqs[0].temas[0].n, 1);
  assert.match(seqs[0].temas[0].titulo, /^La Constitución Española \(I\)/);
  assert.match(seqs[0].temas[0].bloque, /^Bloque I/);
  assert.ok(verificarTemario(seqs[0].temas, d.texto));
});

test('temario: verificación falla si un título no está en la fuente o la numeración no crece', () => {
  const d = parseDocumentoXml(fixture('doc-temario-uva.xml'));
  const t = extraerTemarios(d.parrafos)[0].temas.map((x) => ({ ...x }));
  const inventado = t.map((x, i) => (i === 3 ? { ...x, titulo: 'Un tema inventado que no aparece en ninguna parte del documento' } : x));
  assert.equal(verificarTemario(inventado, d.texto), false);
  const desordenado = t.map((x, i) => (i === 4 ? { ...x, n: 1 } : x));
  assert.equal(verificarTemario(desordenado, d.texto), false);
  assert.equal(verificarTemario(t.slice(0, 3), d.texto), false, 'menos de 5 temas no es un temario');
});

test('temario: sin programa en las bases → ninguna secuencia (temarioId quedará null)', () => {
  const d = parseDocumentoXml(fixture('doc-local-palma.xml'));
  assert.deepEqual(extraerTemarios(d.parrafos), []);
});

test('temario: reinicio de numeración = otro programa; continuación de líneas', () => {
  const ps = [];
  for (let i = 1; i <= 6; i++) ps.push({ cls: 'p', txt: `Tema ${i}. Contenido del tema ${i} del programa general` });
  ps.push({ cls: 'p', txt: 'Programa de la especialidad B' });
  for (let i = 1; i <= 5; i++) ps.push({ cls: 'p', txt: `Tema ${i}. Contenido ${i} de la especialidad B${i === 2 ? ' que sigue' : ''}` });
  ps.splice(2, 1, { cls: 'p', txt: 'Tema 3. Título largo que se corta' }, { cls: 'p', txt: 'y continúa en la línea siguiente.' });
  const seqs = extraerSecuencias(ps);
  assert.equal(seqs.length, 2);
  assert.match(seqs[0].temas[2].titulo, /Título largo que se corta y continúa/);
  assert.equal(seqs[0].temas.length, 6);
  assert.equal(seqs[1].temas.length, 5);
});

test('temario → leyes: solo lo que dice el título', () => {
  const t = enlazarLeyes([{ n: 7, titulo: 'Ley 39/2015, de 1 de octubre, del Procedimiento Administrativo Común (I): arts. 21 a 24.', bloque: 'B' }, { n: 8, titulo: 'La organización de la oficina del archivo', bloque: null }]);
  assert.deepEqual(t[0].leyes.map((l) => l.boeId), ['BOE-A-2015-10565']);
  assert.deepEqual(t[0].leyes[0].arts, ['21', '22', '23', '24']);
  assert.deepEqual(t[1].leyes, []);
  assert.deepEqual(detectarLeyes('arts. 3 de la Ley 40/2015 y Ley 39/2015').map((l) => [l.boeId, l.arts]), [['BOE-A-2015-10565', []], ['BOE-A-2015-10566', ['3']]]);
});

test('leyes consolidadas: versión vigente, notas de pie fuera, derogados fuera, entidades', () => {
  const arts = parseLeyXml(fixture('ley-recortada.xml'));
  const ids = arts.map((a) => a.articulo);
  assert.deepEqual(ids, ['1', '24', '99']);
  const a99 = arts.find((a) => a.articulo === '99');
  assert.equal(a99.titulo, 'Versión vigente');
  assert.match(a99.texto, /Texto vigente con "comillas" y & entidades/);
  assert.ok(!/antiguo/.test(a99.texto) && !/Se modifica por/.test(a99.texto));
  assert.ok(!/Téngase en cuenta|Redacción anterior|entra en vigor/.test(a99.texto), 'las <blockquote> editoriales no son norma');
  assert.equal(a99.consolidadoHasta, '20201011');
  const a24 = arts.find((a) => a.articulo === '24');
  assert.match(a24.titulo, /^Silencio administrativo/);
  assert.ok(a24.texto.length > 2000 && a24.texto.includes('\n'));
  assert.equal(leyIdDe('BOE-A-2015-10565', '24 bis'), 'BOE-A-2015-10565#a24bis');
  assert.equal(leyIdDe('BOE-A-1985-12666', '22 quáter'), 'BOE-A-1985-12666#a22quater', 'sin tildes: el id debe cumplir #a[0-9a-z]+');
});

test('temario: una continuación inventada después del carácter 60 no puede publicarse como verificada',()=>{
  const temas=Array.from({length:5},(_,i)=>({n:i+1,titulo:`Principios de la organización administrativa y régimen jurídico del sector público. Tema ${i+1}`}));
  const source=temas.map(t=>t.titulo).join('\n');
  assert.equal(verificarTemario(temas,source),true);
  assert.equal(verificarTemario(temas.map((t,i)=>i===2?{...t,titulo:t.titulo+' Un plazo inexistente de siete años.'}:t),source),false);
});
