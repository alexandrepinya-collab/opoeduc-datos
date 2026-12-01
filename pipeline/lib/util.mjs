// Utilidades compartidas del pipeline (sin dependencias).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
export const sha1 = (data) => crypto.createHash('sha1').update(data).digest('hex');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Escritura ATÓMICA: se escribe en un temporal del mismo directorio, se sincroniza y se renombra.
 *  Si el proceso muere a mitad, el destino anterior queda intacto (nunca un archivo a medias). */
export function atomicWriteFile(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, data);
    fs.fsyncSync(fd);
  } catch (e) {
    try { fs.closeSync(fd); } catch {}
    try { fs.unlinkSync(tmp); } catch {}
    throw e;
  }
  fs.closeSync(fd);
  try { fs.renameSync(tmp, file); } catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
}

export function readJsonSafe(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

/** 'AAAA-MM-DD' → Date UTC (mediodía, para evitar saltos de horario). */
export function parseISODate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? d : null;
}
export const isoDate = (d) => d.toISOString().slice(0, 10);
export const ymd = (iso) => iso.replace(/-/g, '');
export function addDays(iso, n) { const d = parseISODate(iso); d.setUTCDate(d.getUTCDate() + n); return isoDate(d); }
export function* dateRange(desde, hasta) {
  let cur = desde;
  while (cur <= hasta) { yield cur; cur = addDays(cur, 1); }
}
export const todayISO = () => isoDate(new Date());

/** Argumentos --clave valor / --bandera. */
export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) out[a.slice(2, eq)] = a.slice(eq + 1);
      else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) out[a.slice(2)] = argv[++i];
      else out[a.slice(2)] = true;
    } else out._.push(a);
  }
  return out;
}

/** Normaliza para comparar: minúsculas, sin tildes ni signos, espacios simples. */
export function norm(s) {
  return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Lista siempre: undefined → [], objeto → [objeto], lista → lista (los items del BOE varían). */
export const asArray = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);

export function log(...a) { console.error(new Date().toISOString().slice(11, 19), ...a); }
