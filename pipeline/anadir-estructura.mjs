#!/usr/bin/env node
// Añade a un pack YA publicado la ubicación oficial de cada artículo (títulos, capítulos y secciones del BOE) sin tocar nada más.
//
//   node pipeline/anadir-estructura.mjs --ccaa illes-balears --version 2026.11 [--dry]
//
// Para packs generados antes del 17-nov-2026 (los nuevos ya salen con `estructuras` + `leyes[].ubicacion` desde build.mjs).
// Usa SOLO la caché del pipeline (la misma descarga del BOE con la que se hizo el pack; nunca la red) y exige que el texto y el
// título de CADA artículo coincidan con los del XML: si uno solo no cuadra, no escribe nada. Publica con publicarPack
// (valida pack y manifest, escritura atómica). Copia de seguridad antes de usarlo en un pack real.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './lib/util.mjs';
import { createFetcher } from './lib/http.mjs';
import { parseLeyXml, compactarEstructura } from './lib/leyes.mjs';
import { publicarPack } from './lib/pack.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const API = 'https://www.boe.es/datosabiertos/api/legislacion-consolidada/id';

export async function anadirEstructura({ root = ROOT, ccaa, version, dry = false, cacheDir = path.join(HERE, 'cache', 'http'), log = console.log }) {
  const rel = `packs/${ccaa}/${version}/pack.json`;
  const pack = JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'packs', 'manifest.json'), 'utf8'));
  const entrada = (manifest.packs || []).find((p) => p.ccaa === ccaa && p.version === version);
  if (!entrada) throw new Error(`el manifest no publica ${ccaa} ${version}`);
  const fetcher = createFetcher({ cacheDir, offline: true });
  const porLey = new Map();
  for (const a of pack.leyes) if (!porLey.has(a.boeId)) porLey.set(a.boeId, null);
  for (const boeId of porLey.keys()) {
    const r = await fetcher.get(`${API}/${boeId}/texto`, { accept: 'application/xml' });
    if (r.status !== 200) throw new Error(`${boeId}: el texto no está en la caché del pipeline (HTTP ${r.status})`);
    porLey.set(boeId, new Map(parseLeyXml(r.body).map((a) => [a.articulo, a])));
  }
  const problemas = [];
  const conRotulos = pack.leyes.map(({ ubicacion, estructura, ...a }) => {
    const p = porLey.get(a.boeId).get(a.articulo);
    if (!p) { problemas.push(`${a.id}: no está en el XML en caché`); return a; }
    if (p.texto !== a.texto || (p.titulo || '') !== (a.titulo || '')) { problemas.push(`${a.id}: el texto no coincide con el XML en caché`); return a; }
    return { ...a, estructura: p.estructura };
  });
  if (problemas.length) throw new Error(`no se toca el pack: ${problemas.length} artículos no cuadran (p. ej. ${problemas.slice(0, 3).join(' | ')})`);
  const { leyes, estructuras } = compactarEstructura(conRotulos);
  // mismo orden de claves que build.mjs: … leyes, estructuras, preguntas
  const { preguntas, estructuras: _viejas, ...resto } = pack;
  const nuevo = { ...resto, leyes, estructuras, preguntas };
  const n = leyes.filter((a) => a.ubicacion).length, rotulos = Object.values(estructuras).reduce((t, l) => t + l.length, 0);
  log(`${rel}: ${n}/${leyes.length} artículos con ubicación · ${rotulos} rótulos en ${Object.keys(estructuras).length} leyes`);
  if (dry) return { dry: true, n, rotulos, bytes: Buffer.byteLength(JSON.stringify(nuevo)) };
  const r = publicarPack({ root, pack: nuevo, cobertura: entrada.cobertura });
  log(`publicado ${r.rel} · ${r.bytes} B · sha256 ${r.sha256}`);
  return { dry: false, n, rotulos, bytes: r.bytes, sha256: r.sha256 };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  if (!args.ccaa || !args.version) { console.error('uso: node pipeline/anadir-estructura.mjs --ccaa <id> --version <AAAA.MM> [--dry]'); process.exit(2); }
  anadirEstructura({ ccaa: args.ccaa, version: String(args.version), dry: !!args.dry }).then(() => process.exit(0), (e) => { console.error('ERROR: ' + e.message); process.exit(1); });
}
