import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFile, sha256 } from '../lib/util.mjs';
import { publicarPack } from '../lib/pack.mjs';
import { validateManifest } from '../validate.mjs';
import { packValido, tmpDir } from './helpers.mjs';

const cobertura = { boe: 'completa', boletinAutonomico: 'parcial', notas: 'prueba' };

test('escritura atómica: sustituye el archivo entero y no deja temporales', () => {
  const dir = tmpDir(); const f = path.join(dir, 'a', 'b.json');
  atomicWriteFile(f, '{"v":1}'); atomicWriteFile(f, '{"v":2}');
  assert.equal(fs.readFileSync(f, 'utf8'), '{"v":2}');
  assert.deepEqual(fs.readdirSync(path.dirname(f)), ['b.json']);
});

test('escritura atómica: si falla a mitad, el archivo anterior queda intacto', () => {
  const dir = tmpDir(); const f = path.join(dir, 'x.json');
  atomicWriteFile(f, 'ORIGINAL');
  assert.throws(() => atomicWriteFile(f, { toString() { throw new Error('boom'); }, length: 1 }));
  // destino que es un directorio → rename falla; el temporal se borra
  const d2 = path.join(dir, 'dest'); fs.mkdirSync(d2); fs.writeFileSync(path.join(d2, 'dentro'), '1');
  assert.throws(() => atomicWriteFile(d2, 'x'));
  assert.equal(fs.readFileSync(f, 'utf8'), 'ORIGINAL');
  assert.ok(fs.readdirSync(dir).every((n) => !n.endsWith('.tmp')), 'sin temporales');
});

test('publicarPack: escribe pack + manifest coherentes (bytes y sha256 reales) y es relanzable', () => {
  const root = tmpDir();
  const r = publicarPack({ root, pack: packValido(), cobertura });
  assert.equal(r.rel, 'packs/illes-balears/2026.11/pack.json');
  const buf = fs.readFileSync(path.join(root, r.rel));
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'packs', 'manifest.json'), 'utf8'));
  assert.equal(manifest.packs.length, 1);
  assert.equal(manifest.packs[0].bytes, buf.length);
  assert.equal(manifest.packs[0].sha256, sha256(buf));
  assert.deepEqual(manifest.packs[0].counts, { oposiciones: 2, temarios: 1, temas: 1, leyes: 1, preguntas: 1 });
  assert.equal(validateManifest(manifest, { root }).ok, true);
  // otra comunidad se añade; la misma se sustituye (una versión vigente por comunidad)
  const otra = packValido(); otra.ccaa = 'madrid'; otra.nombre = 'Comunidad de Madrid';
  publicarPack({ root, pack: otra, cobertura });
  const nueva = packValido(); nueva.version = '2026.12'; nueva.generatedAt = '2026-12-06T18:00:00Z';
  publicarPack({ root, pack: nueva, cobertura });
  const m2 = JSON.parse(fs.readFileSync(path.join(root, 'packs', 'manifest.json'), 'utf8'));
  assert.deepEqual(m2.packs.map((p) => `${p.ccaa}@${p.version}`), ['illes-balears@2026.12', 'madrid@2026.11']);
  assert.equal(validateManifest(m2, { root }).ok, true);
});

test('publicarPack: un pack inválido NO se publica y NO toca lo anterior', () => {
  const root = tmpDir();
  publicarPack({ root, pack: packValido(), cobertura });
  const antesPack = fs.readFileSync(path.join(root, 'packs/illes-balears/2026.11/pack.json'));
  const antesManifest = fs.readFileSync(path.join(root, 'packs/manifest.json'));
  const malo = packValido(); malo.version = '2026.12'; malo.preguntas[0].verificada = false;
  assert.throws(() => publicarPack({ root, pack: malo, cobertura }), /NO pasa la validación/);
  assert.ok(!fs.existsSync(path.join(root, 'packs/illes-balears/2026.12')), 'ni siquiera se crea la carpeta de la versión mala');
  assert.deepEqual(fs.readFileSync(path.join(root, 'packs/illes-balears/2026.11/pack.json')), antesPack);
  assert.deepEqual(fs.readFileSync(path.join(root, 'packs/manifest.json')), antesManifest);
});

test('publicarPack: cobertura inválida → se revierte el pack nuevo (no queda manifest/pack incoherente)', () => {
  const root = tmpDir();
  assert.throws(() => publicarPack({ root, pack: packValido(), cobertura: { boe: 'total', boletinAutonomico: 'x', notas: '' } }), /manifest NO pasa/);
  assert.ok(!fs.existsSync(path.join(root, 'packs/illes-balears/2026.11/pack.json')));
  assert.ok(!fs.existsSync(path.join(root, 'packs/manifest.json')));
});

/* ───── schema 2 (24-nov-2026): el pack común de leyes solo se republica si cambia su contenido ───── */
function leyesDe(base, version) {
  return { schema: 2, tipo: 'leyes', id: 'leyes-estado', nombre: 'Leyes estatales', version, generatedAt: `${version.replace(/\./g, '-').slice(0, 10)}T06:00:00Z`,
    fuentes: [{ id: 'boe-consolidada', nombre: 'BOE', url: 'https://www.boe.es', cobertura: 'prueba', consultadoEn: '2026-11-24T06:00:00Z' }], leyes: base.leyes };
}
function comunidadDe(version) { const p = packValido(); p.schema = 2; p.version = version; p.generatedAt = `${version.replace(/\./g, '-')}T06:00:00Z`; p.leyes = []; p.leyesComunes = { id: 'leyes-estado', version }; return p; }

test('publicar (schema 2): leyes comunes una vez; mismo contenido → se reutilizan; contenido nuevo → versión nueva', () => {
  const root = tmpDir();
  const r1 = publicarPack({ root, pack: comunidadDe('2026.11.24'), cobertura, leyesPack: leyesDe(packValido(), '2026.11.24') });
  assert.equal(r1.leyes.nuevo, true);
  assert.ok(fs.existsSync(path.join(root, 'packs/leyes-estado/2026.11.24/pack.json')));
  let man = JSON.parse(fs.readFileSync(path.join(root, 'packs/manifest.json'), 'utf8'));
  assert.equal(man.schema, 2);
  assert.deepEqual(man.packs.map((p) => p.tipo || p.ccaa), ['illes-balears', 'leyes']);
  assert.deepEqual(validateManifest(man, { root }).errors, []);
  // día siguiente: convocatorias nuevas, leyes iguales → la comunidad apunta a las leyes del 24
  const r2 = publicarPack({ root, pack: comunidadDe('2026.11.25'), cobertura, leyesPack: leyesDe(packValido(), '2026.11.25') });
  assert.equal(r2.leyes.nuevo, false);
  assert.equal(r2.leyes.version, '2026.11.24');
  assert.ok(!fs.existsSync(path.join(root, 'packs/leyes-estado/2026.11.25/pack.json')), 'no se escribe un pack de leyes idéntico');
  man = JSON.parse(fs.readFileSync(path.join(root, 'packs/manifest.json'), 'utf8'));
  const c = man.packs.find((p) => p.ccaa === 'illes-balears');
  assert.deepEqual(c.leyesComunes, { id: 'leyes-estado', version: '2026.11.24' });
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, c.url), 'utf8')).leyesComunes.version, '2026.11.24');
  assert.deepEqual(validateManifest(man, { root }).errors, []);
  // una ley cambia → pack de leyes nuevo
  const otra = packValido(); otra.leyes[0] = { ...otra.leyes[0], texto: otra.leyes[0].texto + ' (redacción nueva)' };
  const r3 = publicarPack({ root, pack: comunidadDe('2026.11.26'), cobertura, leyesPack: leyesDe(otra, '2026.11.26') });
  assert.equal(r3.leyes.nuevo, true); assert.equal(r3.leyes.version, '2026.11.26');
  man = JSON.parse(fs.readFileSync(path.join(root, 'packs/manifest.json'), 'utf8'));
  assert.equal(man.packs.filter((p) => p.tipo === 'leyes').length, 1, 'una sola versión vigente del pack de leyes');
  assert.deepEqual(validateManifest(man, { root }).errors, []);
  // un pack de leyes inválido no deja nada a medias
  const antes = fs.readFileSync(path.join(root, 'packs/manifest.json'), 'utf8');
  assert.throws(() => publicarPack({ root, pack: comunidadDe('2026.11.27'), cobertura, leyesPack: { ...leyesDe(otra, '2026.11.27'), leyes: [] } }), /pack de leyes NO pasa/);
  assert.equal(fs.readFileSync(path.join(root, 'packs/manifest.json'), 'utf8'), antes);
});
