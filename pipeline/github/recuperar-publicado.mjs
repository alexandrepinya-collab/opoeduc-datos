#!/usr/bin/env node
// Si falta packs/manifest.json, descarga lo PUBLICADO en GitHub Pages: el manifest y los packs que lista, comprobando el tamaño y el
// SHA-256 de cada uno. Hace falta porque la búsqueda es semanal y GitHub borra la caché que no se usa en 7 días. Sin esto, el pack
// común de leyes se volvería a publicar con otra versión aunque ninguna ley hubiera cambiado, y los usuarios lo descargarían otra vez.
//
//   node pipeline/github/recuperar-publicado.mjs https://<usuario>.github.io/<repositorio>
//
// No falla nunca la tarea: si no hay nada publicado (primera ejecución) o algo no cuadra, avisa y sigue (sin copiar nada a medias).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const MAX_MANIFEST = 1024 * 1024;
const MAX_PACK = 40 * 1024 * 1024;
const RE_URL = /^packs\/[a-z0-9-]+\/[0-9.]+\/pack\.json$/;

export async function recuperarPublicado({ base, root = ROOT, fetchImpl = globalThis.fetch, log = console.log } = {}) {
  const manifestPath = path.join(root, 'packs', 'manifest.json');
  if (fs.existsSync(manifestPath)) { log('packs/manifest.json ya está (caché de la ejecución anterior): nada que recuperar'); return { recuperados: 0, motivo: 'cache' }; }
  const b = new URL(String(base || '').replace(/\/+$/, '') + '/');
  if (b.protocol !== 'https:') throw new Error('la dirección de lo publicado debe ser https');
  const r = await fetchImpl(new URL('packs/manifest.json', b), { headers: { accept: 'application/json' } });
  if (r.status === 404) { log('aún no hay nada publicado (primera ejecución)'); return { recuperados: 0, motivo: 'sin-publicar' }; }
  if (!r.ok) throw new Error(`manifest: HTTP ${r.status}`);
  const texto = await r.text();
  if (texto.length > MAX_MANIFEST) throw new Error('manifest demasiado grande');
  const man = JSON.parse(texto);
  const packs = Array.isArray(man && man.packs) ? man.packs : [];
  // primero se descarga y comprueba TODO en memoria; solo si todo cuadra se escribe en disco
  const listos = [];
  for (const p of packs) {
    const rel = String((p && p.url) || '');
    if (!RE_URL.test(rel)) throw new Error(`url no permitida en el manifest: ${rel.slice(0, 80)}`);
    if (!Number.isInteger(p.bytes) || p.bytes <= 0 || p.bytes > MAX_PACK) throw new Error(`${rel}: tamaño no válido`);
    const rp = await fetchImpl(new URL(rel, b));
    if (!rp.ok) throw new Error(`${rel}: HTTP ${rp.status}`);
    const buf = Buffer.from(await rp.arrayBuffer());
    if (buf.length !== p.bytes || crypto.createHash('sha256').update(buf).digest('hex') !== String(p.sha256 || '').toLowerCase()) throw new Error(`${rel}: no coincide con el manifest (tamaño o SHA-256)`);
    listos.push([rel, buf]);
  }
  for (const [rel, buf] of listos) { const abs = path.join(root, rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, buf); }
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, texto);
  log(`recuperados el manifest y ${listos.length} packs publicados`);
  return { recuperados: listos.length, motivo: 'publicado' };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const base = process.argv[2];
  if (!base) { console.error('uso: node pipeline/github/recuperar-publicado.mjs https://<usuario>.github.io/<repositorio>'); process.exit(2); }
  recuperarPublicado({ base }).catch((e) => { console.warn(`aviso: no se ha podido recuperar lo publicado (${e.message}); se sigue sin ello`); }).finally(() => process.exit(0));
}
