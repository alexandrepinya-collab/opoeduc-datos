// Ensamblado, publicación atómica y manifest. build.mjs ejecuta SIEMPRE validatePack/validateManifest antes de dejar nada visible.
import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFile, sha256, readJsonSafe } from './util.mjs';
import { validatePack, validateManifest, validateLeyesPack } from '../validate.mjs';
import { AREAS } from './convocatorias.mjs';

/** Huella del CONTENIDO de un pack de leyes (sin versión ni fecha): si no cambia, no se republica y las apps no vuelven a
 *  descargar ~20 MB (la búsqueda es diaria; las leyes cambian pocas veces). */
export function huellaLeyes(leyesPack) {
  return sha256(Buffer.from(JSON.stringify({ leyes: leyesPack.leyes, estructuras: leyesPack.estructuras || null, leyesInfo: leyesPack.leyesInfo || null }), 'utf8'));
}

/** Publica un pack de comunidad y, si se da, su pack común de leyes (schema 2):
 *  valida → escribe los packs (atómico) → actualiza manifest.json (atómico) → revalida el manifest contra lo escrito.
 *  El pack de leyes solo se escribe con versión nueva si su contenido cambió; si no, la comunidad apunta a la versión ya publicada.
 *  Si algo falla NO se toca nada que ya estuviera publicado. */
export function publicarPack({ root, pack, cobertura, leyesPack = null }) {
  const manifestPath = path.join(root, 'packs', 'manifest.json');
  const previo = readJsonSafe(manifestPath, { schema: 1, generatedAt: new Date().toISOString(), packs: [] });
  const escritos = [];
  let entradaLeyes = null;
  if (leyesPack) {
    const vl = validateLeyesPack(leyesPack);
    if (!vl.ok) { const e = new Error('el pack de leyes NO pasa la validación: ' + vl.errors.slice(0, 5).join(' | ')); e.validation = vl; throw e; }
    const huella = huellaLeyes(leyesPack);
    const anterior = (previo.packs || []).find((p) => p && p.tipo === 'leyes' && p.id === leyesPack.id);
    if (anterior && anterior.huella === huella && fs.existsSync(path.join(root, anterior.url))) entradaLeyes = anterior;
    else {
      const lbuf = Buffer.from(JSON.stringify(leyesPack), 'utf8');
      const lrel = `packs/${leyesPack.id}/${leyesPack.version}/pack.json`;
      entradaLeyes = { tipo: 'leyes', id: leyesPack.id, nombre: leyesPack.nombre, version: leyesPack.version, url: lrel, bytes: lbuf.length, sha256: sha256(lbuf),
        updatedAt: leyesPack.generatedAt.slice(0, 10), counts: vl.counts, huella };
      atomicWriteFile(path.join(root, lrel), lbuf); escritos.push(path.join(root, lrel));
    }
    if (pack.leyesComunes) pack = { ...pack, leyesComunes: { id: entradaLeyes.id, version: entradaLeyes.version } };
  }
  const v = validatePack(pack, { leyesPack });
  if (!v.ok) {
    escritos.forEach((f) => { try { fs.unlinkSync(f); } catch {} });
    const e = new Error('el pack NO pasa la validación: ' + v.errors.slice(0, 5).join(' | ')); e.validation = v; throw e;
  }
  const json = JSON.stringify(pack);
  const buf = Buffer.from(json, 'utf8');
  const rel = `packs/${pack.ccaa}/${pack.version}/pack.json`;
  const abs = path.join(root, rel);
  const entrada = {
    ccaa: pack.ccaa, nombre: pack.nombre, version: pack.version, url: rel, bytes: buf.length, sha256: sha256(buf),
    updatedAt: pack.generatedAt.slice(0, 10), counts: v.counts, cobertura, ...(pack.leyesComunes ? { leyesComunes: { ...pack.leyesComunes } } : {})
  };
  const otros = (previo.packs || []).filter((p) => p && (p.tipo === 'leyes' ? !(entradaLeyes && p.id === entradaLeyes.id) : p.ccaa !== pack.ccaa));
  const lista = [...otros, entrada, ...(entradaLeyes ? [entradaLeyes] : [])]
    .sort((a, b) => (a.tipo === 'leyes') - (b.tipo === 'leyes') || String(a.ccaa || a.id).localeCompare(String(b.ccaa || b.id)));
  const usaSchema2 = lista.some((p) => p.tipo === 'leyes' || p.leyesComunes);
  const manifest = { schema: usaSchema2 ? 2 : 1, generatedAt: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), packs: lista };
  // 1) el pack primero (si el manifest no llegara a escribirse, el pack nuevo queda huérfano pero inocuo)
  atomicWriteFile(abs, buf); escritos.push(abs);
  // 2) comprobación sobre lo realmente escrito
  const mv = validateManifest(manifest, { root });
  if (!mv.ok) {
    // revertimos lo nuevo para no dejar un manifest/pack incoherente
    escritos.forEach((f) => { try { fs.unlinkSync(f); } catch {} });
    const e = new Error('el manifest NO pasa la validación: ' + mv.errors.slice(0, 5).join(' | ')); e.validation = mv; throw e;
  }
  atomicWriteFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  return { rel, bytes: buf.length, sha256: entrada.sha256, counts: v.counts, manifest, leyes: entradaLeyes ? { url: entradaLeyes.url, version: entradaLeyes.version, bytes: entradaLeyes.bytes, nuevo: escritos.length > 1 } : null };
}

export const areasUsadas = (oposiciones) => AREAS.filter((a) => oposiciones.some((o) => o.area === a.id));
