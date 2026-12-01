// Banco acumulado de preguntas (24-nov-2026): se conserva lo verificado, no se repite y se retira lo verificado contra un texto viejo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { actualizarBanco } from '../lib/etapas.mjs';
import { sha1 } from '../lib/util.mjs';

const q = (id, leyId, extra = {}) => ({ id, verificada: true, enunciado: '¿?', opciones: ['a', 'b', 'c', 'd'], correcta: 0, fuente: { leyId, ley: 'Ley 39/2015', articulo: leyId.split('#a')[1] }, ...extra });

test('banco: acumula sin repetir, las nuevas mandan y guarda la huella del texto', () => {
  const textoDe = new Map([['BOE-A-2015-10565#a21', 'texto 21'], ['BOE-A-2015-10565#a24', 'texto 24']]);
  const r = actualizarBanco({ previas: [q('q-1', 'BOE-A-2015-10565#a21'), q('q-2', 'BOE-A-2015-10565#a24')], nuevas: [q('q-2', 'BOE-A-2015-10565#a24', { nivel: 'nuevo' }), q('q-3', 'BOE-A-2015-10565#a21')], textoDe });
  assert.deepEqual(r.banco.map((x) => x.id), ['q-1', 'q-2', 'q-3']);
  assert.equal(r.banco.find((x) => x.id === 'q-2').nivel, 'nuevo', 'si se repite un id, la versión nueva');
  assert.equal(r.banco[0].textoSha, sha1('texto 21'));
  assert.deepEqual(r.obsoletas, []);
});

test('banco: el artículo cambió de texto → su pregunta se retira; ley no cargada hoy → se guarda pero no va al pack; basura fuera', () => {
  const textoDe = new Map([['BOE-A-2015-10565#a21', 'redacción NUEVA']]);
  const r = actualizarBanco({ previas: [
    q('q-1', 'BOE-A-2015-10565#a21', { textoSha: sha1('redacción vieja') }),
    q('q-2', 'BOE-A-2007-4233#a30', { textoSha: sha1('estatut') }),
    { id: 'q-x', verificada: false, fuente: { leyId: 'BOE-A-2015-10565#a21' } }, null, { id: 7 }
  ], textoDe });
  assert.deepEqual(r.obsoletas, ['q-1']);
  assert.deepEqual(r.banco.map((x) => x.id), ['q-2'], 'la del Estatut se conserva para el pack de su comunidad');
  assert.deepEqual(r.paraPack, []);
});
