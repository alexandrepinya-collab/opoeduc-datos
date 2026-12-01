#!/usr/bin/env node
// Prepara la carpeta que se publica en GitHub Pages: packs/manifest.json + SOLO los packs que el manifest publica (con su
// tamaño y su SHA-256 comprobados) + una portada mínima. Nada más (ni código, ni caché, ni claves).
//
//   node pipeline/preparar-web.mjs _site            # monta _site/
//   node pipeline/preparar-web.mjs _site --podar    # además borra de packs/ las versiones que ya no publica el manifest
//
// Sale con código ≠ 0 si el manifest no valida o falta/no cuadra algún pack: así nunca se publica nada a medias.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateManifest } from './validate.mjs';
import { sha256 } from './lib/util.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

export function prepararWeb({ root = ROOT, destino, podar = false, log = console.log } = {}) {
  if (!destino) throw new Error('falta la carpeta de destino');
  const manifestPath = path.join(root, 'packs', 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const v = validateManifest(manifest, { root });
  if (!v.ok) throw new Error('el manifest NO valida: ' + v.errors.slice(0, 5).join(' | '));
  const dest = path.resolve(destino);
  if (dest === path.resolve(root) || dest === path.resolve(root, 'packs')) throw new Error('el destino no puede ser la raíz ni packs/');
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(path.join(dest, 'packs'), { recursive: true });
  const publicados = new Set();
  let bytes = 0;
  for (const p of manifest.packs) {
    const rel = String(p.url || '');
    if (!/^packs\/[a-z0-9-]+\/[0-9.]+\/pack\.json$/.test(rel)) throw new Error(`url no permitida: ${rel}`);
    const buf = fs.readFileSync(path.join(root, rel));
    if (buf.length !== p.bytes || sha256(buf) !== p.sha256) throw new Error(`${rel} no coincide con el manifest`);
    fs.mkdirSync(path.dirname(path.join(dest, rel)), { recursive: true });
    fs.writeFileSync(path.join(dest, rel), buf);
    publicados.add(rel); bytes += buf.length;
    log(`  ${rel} · ${(buf.length / 1048576).toFixed(2)} MB`);
  }
  fs.writeFileSync(path.join(dest, 'packs', 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  fs.writeFileSync(path.join(dest, '.nojekyll'), '');
  const filas = manifest.packs.map((p) => `<li>${p.tipo === 'leyes' ? 'Leyes comunes' : esc(p.nombre)} · versión ${esc(p.version)} · ${(p.bytes / 1048576).toFixed(1)} MB</li>`).join('');
  fs.writeFileSync(path.join(dest, 'index.html'), `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>OpoEduc · datos</title><body style="font-family:system-ui,sans-serif;max-width:640px;margin:40px auto;padding:0 16px;color:#1f2a44;background:#f7faff">
<h1 style="font-size:1.4rem">OpoEduc · datos públicos</h1>
<p>Convocatorias del BOE y de los boletines autonómicos, temarios de las bases y texto literal de las leyes (BOE, legislación consolidada) que usa la app OpoEduc. Se actualizan cada semana.</p>
<ul>${filas}</ul><p><a href="packs/manifest.json">packs/manifest.json</a> · Actualizado: ${esc(manifest.generatedAt)}</p></body></html>\n`);
  // podar: versiones antiguas que ya no publica el manifest (en la caché del runner crecerían sin fin)
  let podados = 0;
  if (podar) {
    const base = path.join(root, 'packs');
    for (const id of fs.readdirSync(base)) {
      const dir = path.join(base, id);
      if (!fs.statSync(dir).isDirectory() || id === 'demo-fixture') continue;
      for (const ver of fs.readdirSync(dir)) {
        const rel = `packs/${id}/${ver}/pack.json`;
        if (/^[0-9.]+$/.test(ver) && !publicados.has(rel)) { fs.rmSync(path.join(dir, ver), { recursive: true, force: true }); podados++; }
      }
    }
  }
  return { packs: publicados.size, bytes, podados };
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const args = process.argv.slice(2);
  const destino = args.find((a) => !a.startsWith('--'));
  if (!destino) { console.error('uso: node pipeline/preparar-web.mjs <carpeta> [--podar]'); process.exit(2); }
  try {
    const r = prepararWeb({ destino, podar: args.includes('--podar') });
    console.log(`Web de datos lista en ${destino}: ${r.packs} packs, ${(r.bytes / 1048576).toFixed(1)} MB${r.podados ? ` · ${r.podados} versiones antiguas podadas` : ''}`);
  } catch (e) { console.error('ERROR:', e.message); process.exit(1); }
}
