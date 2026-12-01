// Recuperar lo publicado en GitHub Pages cuando la caché de Actions se ha borrado (búsqueda semanal, 1-dic-2026). Sin red: fetch simulado.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { recuperarPublicado } from '../github/recuperar-publicado.mjs';
import { tmpDir } from './helpers.mjs';

const BASE = 'https://usuario.github.io/opoeduc-datos';
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
function publicado({ alterar = false, url = 'packs/leyes-estado/2026.11.24/pack.json' } = {}) {
  const pack = Buffer.from(JSON.stringify({ schema: 2, id: 'leyes-estado' }));
  const man = JSON.stringify({ schema: 2, packs: [{ tipo: 'leyes', id: 'leyes-estado', version: '2026.11.24', url, bytes: pack.length, sha256: sha(pack), huella: 'abc' }] });
  const files = { [BASE + '/packs/manifest.json']: man, [BASE + '/' + url]: alterar ? Buffer.from('{"otro":1}') : pack };
  const fetchImpl = async (u) => {
    const body = files[String(u)];
    if (body === undefined) return { ok: false, status: 404, text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) };
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
    return { ok: true, status: 200, text: async () => buf.toString('utf8'), arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) };
  };
  return { fetchImpl, man, pack };
}

test('sin caché: descarga el manifest y los packs publicados, con tamaño y SHA-256 comprobados', async () => {
  const root = tmpDir(); const { fetchImpl, man, pack } = publicado();
  const r = await recuperarPublicado({ base: BASE + '/', root, fetchImpl, log: () => {} });
  assert.deepEqual(r, { recuperados: 1, motivo: 'publicado' });
  assert.equal(fs.readFileSync(path.join(root, 'packs/manifest.json'), 'utf8'), man);
  assert.ok(fs.readFileSync(path.join(root, 'packs/leyes-estado/2026.11.24/pack.json')).equals(pack));
});

test('con caché (ya hay manifest): no toca nada; primera ejecución (404): sigue sin nada', async () => {
  const root = tmpDir(); fs.mkdirSync(path.join(root, 'packs')); fs.writeFileSync(path.join(root, 'packs/manifest.json'), '{"local":true}');
  const { fetchImpl } = publicado();
  assert.equal((await recuperarPublicado({ base: BASE, root, fetchImpl, log: () => {} })).motivo, 'cache');
  assert.equal(fs.readFileSync(path.join(root, 'packs/manifest.json'), 'utf8'), '{"local":true}');
  const vacio = tmpDir();
  assert.equal((await recuperarPublicado({ base: BASE, root: vacio, fetchImpl: async () => ({ ok: false, status: 404 }), log: () => {} })).motivo, 'sin-publicar');
  assert.equal(fs.existsSync(path.join(vacio, 'packs/manifest.json')), false);
});

test('si algo no cuadra (huella, url rara, http): error y NADA escrito a medias', async () => {
  const root = tmpDir();
  await assert.rejects(recuperarPublicado({ base: BASE, root, fetchImpl: publicado({ alterar: true }).fetchImpl, log: () => {} }), /no coincide/);
  await assert.rejects(recuperarPublicado({ base: BASE, root, fetchImpl: publicado({ url: '../../.env' }).fetchImpl, log: () => {} }), /url no permitida/);
  await assert.rejects(recuperarPublicado({ base: 'http://usuario.github.io/x', root, fetchImpl: publicado().fetchImpl, log: () => {} }), /https/);
  assert.equal(fs.existsSync(path.join(root, 'packs')), false, 'no se ha escrito nada');
});
