// Cliente HTTP con CACHÉ EN DISCO, límite de ritmo (≤ 2 peticiones/s por defecto) y backoff.
// Regla del proyecto: nunca se vuelve a pedir lo ya descargado (la caché es la fuente de verdad en una reanudación).
// Se guarda SOLO URL + estado + cuerpo (nunca cabeceras de petición). Cuerpos comprimidos con gzip (los sumarios pesan ~300 KB).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { sha1, sleep, atomicWriteFile } from './util.mjs';

export const USER_AGENT = 'OpoEduc-pipeline/0.1 (uso personal; datos abiertos)';

export function createFetcher({
  cacheDir,
  minIntervalMs = 550,           // ~1,8 peticiones/s como máximo
  userAgent = USER_AGENT,
  retries = 4,
  timeoutMs = 45000,
  fetchImpl = globalThis.fetch,
  sleepImpl = sleep,
  now = () => Date.now(),
  offline = false                // true: solo caché (los tests y --offline)
} = {}) {
  const stats = { network: 0, cacheHits: 0, retries: 0, errors: 0 };
  let last = 0;
  let chain = Promise.resolve();

  const fileFor = (key) => {
    const h = sha1(key);
    return path.join(cacheDir, h.slice(0, 2), `${h}.json.gz`);
  };
  function readCache(key) {
    const f = fileFor(key);
    try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8')); } catch { return null; }
  }
  function writeCache(key, rec) {
    atomicWriteFile(fileFor(key), zlib.gzipSync(Buffer.from(JSON.stringify(rec))));
  }
  /** Serializa y espacia las peticiones reales (sin paralelismo agresivo). */
  function throttled(fn) {
    const run = chain.then(async () => {
      const wait = last + minIntervalMs - now();
      if (wait > 0) await sleepImpl(wait);
      try { return await fn(); } finally { last = now(); }
    });
    chain = run.catch(() => {});
    return run;
  }

  /**
   * get(url, {accept, cacheKey, cache404, ttlMs})
   *  → { status, body, fromCache, url }
   * `cache404`: guarda también 404 (días sin BOE, domingos). `ttlMs`: caduca la entrada (p. ej. índices del BOIB del mes en curso).
   */
  async function get(url, { accept = '*/*', cacheKey = url + '|' + accept, cache404 = true, ttlMs = 0 } = {}) {
    const cached = readCache(cacheKey);
    if (cached && (!ttlMs || now() - cached.fetchedAt < ttlMs)) {
      stats.cacheHits++;
      return { status: cached.status, body: cached.body, fromCache: true, url };
    }
    if (offline) {
      if (cached) return { status: cached.status, body: cached.body, fromCache: true, url };
      const e = new Error(`offline y sin caché: ${url}`); e.code = 'OFFLINE'; throw e;
    }
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await throttled(async () => {
          stats.network++;
          const ctl = new AbortController();
          const timer = setTimeout(() => ctl.abort(), timeoutMs);
          try {
            const r = await fetchImpl(url, { headers: { 'User-Agent': userAgent, Accept: accept }, signal: ctl.signal, redirect: 'follow' });
            const body = await r.text();
            return { status: r.status, body, retryAfter: r.headers && r.headers.get ? r.headers.get('retry-after') : null };
          } finally { clearTimeout(timer); }
        });
        if (res.status === 429 || res.status >= 500) {
          stats.retries++;
          const ra = Number(res.retryAfter);
          const delay = Math.min(60000, (ra > 0 ? ra * 1000 : 1500 * 2 ** attempt));
          lastErr = new Error(`HTTP ${res.status} en ${url}`);
          if (attempt < retries) { await sleepImpl(delay); continue; }
          break;
        }
        if (res.status === 200 || (res.status === 404 && cache404)) {
          writeCache(cacheKey, { url, status: res.status, fetchedAt: now(), body: res.status === 200 ? res.body : '' });
        }
        return { status: res.status, body: res.status === 200 ? res.body : res.body, fromCache: false, url };
      } catch (e) {
        stats.retries++;
        lastErr = e;
        if (attempt < retries) { await sleepImpl(Math.min(30000, 1500 * 2 ** attempt)); continue; }
      }
    }
    stats.errors++;
    throw lastErr || new Error(`fallo de red en ${url}`);
  }

  return { get, stats, _fileFor: fileFor };
}
