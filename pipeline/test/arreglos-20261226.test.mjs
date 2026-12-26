// Arreglos de la revisión de funcionamiento del 26-dic-2026 (generador de preguntas).
import test from 'node:test';
import assert from 'node:assert/strict';
import { repartirPosiciones, citaOtraLey } from '../lib/preguntas.mjs';

const Q = (i) => ({ id: 'q-' + i, opciones: ['bien ' + i, 'x', 'y', 'z'], correcta: 0 });

test('añadir o retirar preguntas no cambia el orden de las opciones de las demás', () => {
  const primera = repartirPosiciones(Array.from({ length: 40 }, (_, i) => Q(i)));
  const banco = primera.map((q, i) => ({ ...Q(i), posicion: q.correcta }));   // el banco guarda las opciones ORIGINALES y la letra asignada
  const despues = repartirPosiciones([...banco.slice(3), Q(100), Q(101)]);
  const antes = new Map(primera.map((q) => [q.id, q.opciones.join('|')]));
  for (const q of despues) if (antes.has(q.id)) assert.equal(q.opciones.join('|'), antes.get(q.id));
  assert.ok(despues.every((q) => !('posicion' in q) && q.opciones[q.correcta].startsWith('bien ')));
  const usos = [0, 0, 0, 0]; for (const q of despues) usos[q.correcta]++;
  assert.ok(Math.max(...usos) - Math.min(...usos) <= 3, String(usos));
});

test('un enunciado que atribuye el artículo a otra ley se rechaza; los correctos pasan', () => {
  const ley = 'Real Decreto Legislativo 5/2015 (TREBEP)';
  assert.equal(citaOtraLey({ enunciado: 'Según el art. 66 de la Ley 39/2015, ¿qué efecto…?', ley, articulo: '66' }), true);
  assert.equal(citaOtraLey({ enunciado: 'Según el artículo 21 de la Ley 39/2015, ¿plazo?', ley: 'Ley 39/2015', articulo: '21' }), false);
  assert.equal(citaOtraLey({ enunciado: 'El art. 3 de la Ley 40/2015 se remite…', ley, articulo: '66' }), false);
});
