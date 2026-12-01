// Cliente LLM del pipeline: Groq (principal) → OpenRouter (SOLO modelos `:free`), con
//   · presupuesto DURO de llamadas por ejecución (--max-llm-calls),
//   · caché en disco por hash de la petición (reanudable: lo ya preguntado no se repite),
//   · backoff ante 429 y detección de cuota DIARIA agotada (no se duerme una hora: se pasa al siguiente modelo),
//   · descubrimiento de modelos vigentes (los ids caducan: llama-3.3-70b-versatile ya no existe en Groq a nov-2026).
// SEGURIDAD: las claves vienen de process.env (node --env-file=.env …) y SOLO viajan en la cabecera Authorization.
// En caché se guarda únicamente {request sin cabeceras, response}; los logs nunca llevan claves ni contenido de las respuestas.
import fs from 'node:fs';
import path from 'node:path';
import { sha256, sleep, atomicWriteFile } from './util.mjs';

export class BudgetExceeded extends Error { constructor(max) { super(`presupuesto de ${max} llamadas LLM agotado`); this.name = 'BudgetExceeded'; this.code = 'BUDGET'; } }
export class LLMUnavailable extends Error { constructor(msg) { super(msg); this.name = 'LLMUnavailable'; this.code = 'UNAVAILABLE'; } }

const redact = (s) => String(s || '').replace(/(gsk_|sk-or-v1-|sk-proj-|sk-)[A-Za-z0-9_-]{8,}/g, '$1***').replace(/Bearer\s+\S+/g, 'Bearer ***');

/** Orden estable de claves para que el mismo prompt dé siempre el mismo hash. */
export function stableStringify(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
}

/** Quita razonamiento (<think>…</think>) y extrae el primer objeto JSON de una respuesta. */
export function extractJSON(text) {
  let t = String(text == null ? '' : text).replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<think>[\s\S]*$/i, '').trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
  try { return JSON.parse(t); } catch {}
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch {} }
  const c = t.indexOf('['), d = t.lastIndexOf(']');
  if (c >= 0 && d > c) { try { return JSON.parse(t.slice(c, d + 1)); } catch {} }
  return null;
}

/** "Please try again in 6m30.5s" → ms. null si no hay. */
export function parseRetryMs(msg) {
  const m = /try again in\s+(?:(\d+)h)?\s*(?:(\d+)m(?!s))?\s*(?:(\d+(?:\.\d+)?)s)?\s*(?:(\d+(?:\.\d+)?)ms)?/i.exec(String(msg || ''));
  if (!m || (!m[1] && !m[2] && !m[3] && !m[4])) return null;
  return ((+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0)) * 1000 + (+m[4] || 0);
}
export const isDailyLimit = (msg) => /\((?:TPD|RPD)\)|per day|daily|free-models-per-day|per-day/i.test(String(msg || ''));

export const DEFAULT_PROVIDERS = (env = process.env) => {
  const out = [];
  if (env.GROQ_API_KEY) out.push({
    id: 'groq', base: 'https://api.groq.com/openai/v1', key: env.GROQ_API_KEY, free: false, minIntervalMs: 2300,
    // Preferencia por calidad; se filtra con /models (los ids vigentes cambian).
    prefer: ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b', 'llama-3.3-70b-versatile'],
    extra: { 'openai/gpt-oss-120b': { reasoning_effort: 'low' }, 'openai/gpt-oss-20b': { reasoning_effort: 'low' } }
  });
  if (env.OPENROUTER_API_KEY) out.push({
    id: 'openrouter', base: 'https://openrouter.ai/api/v1', key: env.OPENROUTER_API_KEY, free: true, minIntervalMs: 3500,
    // SOLO ids terminados en :free (el usuario no quiere gastar dinero). Se valida otra vez en cada llamada.
    prefer: ['google/gemma-4-31b-it:free', 'nvidia/nemotron-3-ultra-550b-a55b:free', 'google/gemma-4-26b-a4b-it:free'],
    extra: {}
  });
  return out;
};

export function createLLM({
  cacheDir, maxCalls = 300, providers = [], fetchImpl = globalThis.fetch, sleepImpl = sleep, now = () => Date.now(),
  log = () => {}, timeoutMs = 90000, maxWaitMs = 75000
} = {}) {
  const stats = { network: 0, cacheHits: 0, byModel: {}, rateLimited: 0, exhausted: [], failures: 0 };
  const exhausted = new Map();             // `${provider}|${model}` → instante (ms) hasta el que no tiene cuota (Infinity = cuota diaria / modelo inexistente)
  const lastCall = {};                      // por proveedor
  const modelCache = {};                    // proveedor → [ids vigentes]

  const fileFor = (key) => path.join(cacheDir, key.slice(0, 2), `${key}.json`);
  const readCache = (key) => { try { return JSON.parse(fs.readFileSync(fileFor(key), 'utf8')); } catch { return null; } };

  const modelosIntentado = new Set();
  async function listModels(p) {
    if (modelCache[p.id] || modelosIntentado.has(p.id)) return modelCache[p.id] || null;
    if (stats.network >= maxCalls) throw new BudgetExceeded(maxCalls);
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), timeoutMs);
    modelosIntentado.add(p.id); // una sola consulta a /models por ejecución (cuenta para el presupuesto)
    try {
      stats.network++;
      const r = await fetchImpl(p.base + '/models', { signal:ctl.signal, headers: { Authorization: 'Bearer ' + p.key } });
      if (r.ok) { const j = await r.json(); modelCache[p.id] = (j.data || []).map((m) => m.id); }
    } catch {} finally { clearTimeout(timer); }
    return modelCache[p.id] || null;
  }

  /** Candidatos (proveedor, modelo) en orden de preferencia, según `prefs` (lista de ids de proveedor) y modelos vigentes. */
  async function candidates(prefs) {
    const out = [];
    for (const pid of prefs) {
      const p = providers.find((x) => x.id === pid);
      if (!p) continue;
      const live = p.id === 'groq' ? await listModels(p) : null; // OpenRouter: se fía de la lista fija (:free) y se prueba
      for (const m of p.prefer) {
        if (p.free && !/:free$/.test(m)) continue; // nunca dinero
        if (live && !live.includes(m)) continue;
        if ((exhausted.get(`${p.id}|${m}`) || 0) > now()) continue;
        out.push({ p, model: m });
      }
    }
    return out;
  }

  /**
   * chat({ task, system, user, temperature, maxTokens, json, prefs, model })
   *  → { content, json, model, provider, fromCache }
   */
  async function chat({ task = 'x', system, user, temperature = 0.2, maxTokens = 900, json = true, prefs = ['groq', 'openrouter'], salt = '', avoidModel = null }) {
    const messages = [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: user }];
    const key = sha256(stableStringify({ task, messages, temperature, maxTokens, json, salt, avoidModel }));
    const hit = readCache(key);
    if (hit && hit.response && typeof hit.response.content === 'string') {
      stats.cacheHits++;
      return { content: hit.response.content, json: json ? extractJSON(hit.response.content) : null, model: hit.response.model, provider: hit.response.provider, fromCache: true, key };
    }
    const intentarTodo = async () => {
    let cands = await candidates(prefs);
    // Independencia del verificador: se prefieren modelos DISTINTOS del que generó (si no hay otro, se usa el mismo).
    if (avoidModel) cands = [...cands.filter((c) => c.model !== avoidModel), ...cands.filter((c) => c.model === avoidModel)];
    if (!cands.length) throw new LLMUnavailable('sin proveedor/modelo disponible (claves ausentes o cuota diaria agotada)');
    let lastErr = null;
    for (const { p, model } of cands) {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (stats.network >= maxCalls) throw new BudgetExceeded(maxCalls);
        const wait = (lastCall[p.id] || 0) + p.minIntervalMs - now();
        if (wait > 0) await sleepImpl(wait);
        stats.network++;
        stats.byModel[`${p.id}/${model}`] = (stats.byModel[`${p.id}/${model}`] || 0) + 1;
        const body = { model, messages, temperature, max_tokens: maxTokens, ...(p.extra[model] || {}) };
        if (json && p.id === 'groq') body.response_format = { type: 'json_object' };
        let res, text;
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), timeoutMs);
        try {
          res = await fetchImpl(p.base + '/chat/completions', {
            method: 'POST', signal: ctl.signal,
            headers: { Authorization: 'Bearer ' + p.key, 'Content-Type': 'application/json', ...(p.id === 'openrouter' ? { 'X-Title': 'OpoEduc pipeline' } : {}) },
            body: JSON.stringify(body)
          });
          text = await res.text();
        } catch (e) {
          lastCall[p.id] = now(); lastErr = e;
          await sleepImpl(2000 * (attempt + 1));
          continue;
        } finally { clearTimeout(timer); }
        lastCall[p.id] = now();
        if (res.status === 429 || res.status === 503 || res.status === 502) {
          stats.rateLimited++;
          let msg = text; try { msg = JSON.parse(text).error.message || text; } catch {}
          const retryMs = parseRetryMs(msg) ?? (Number(res.headers.get('retry-after')) * 1000 || 0);
          if (res.status === 429 && (isDailyLimit(msg) || retryMs > maxWaitMs)) {
            // Cuota diaria → fuera toda la ejecución; ventana larga (p. ej. 6 min) → fuera solo ese tiempo y luego se vuelve a usar el mejor modelo.
            exhausted.set(`${p.id}|${model}`, isDailyLimit(msg) || !retryMs ? Infinity : now() + retryMs + 2000); stats.exhausted.push(`${p.id}/${model}`);
            log(`  LLM: ${p.id}/${model} sin cuota (${retryMs ? Math.round(retryMs / 1000) + ' s' : 'diaria'}); se pasa al siguiente modelo`);
            lastErr = new Error('cuota agotada'); break;
          }
          await sleepImpl(Math.max(retryMs || 0, 1500 * 2 ** attempt) + 250);
          lastErr = new Error(`HTTP ${res.status}`);
          continue;
        }
        if (res.status === 400 && json && p.id === 'groq' && /json/i.test(text) && !/model/i.test(text.slice(0, 80))) {
          lastErr = new Error('json_validate_failed'); break; // el modelo no cumplió JSON: se prueba otro
        }
        if (res.status === 404 || res.status === 400 || res.status === 401 || res.status === 403) {
          // modelo inexistente / sin acceso / clave: este modelo no sirve en esta ejecución
          exhausted.set(`${p.id}|${model}`, Infinity);
          let msg = ''; try { msg = JSON.parse(text).error.message; } catch {}
          log(`  LLM: ${p.id}/${model} no disponible (HTTP ${res.status}) ${redact(msg).slice(0, 100)}`);
          lastErr = new Error(`HTTP ${res.status}`); break;
        }
        if (!res.ok) { lastErr = new Error(`HTTP ${res.status}`); await sleepImpl(1500 * (attempt + 1)); continue; }
        let content = '';
        try { const j = JSON.parse(text); content = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || ''; } catch {}
        if (!content.trim()) { lastErr = new Error('respuesta vacía'); continue; }
        const rec = { key, request: { provider: p.id, model, messages, temperature, max_tokens: maxTokens, json, task }, response: { content, model, provider: p.id }, at: new Date(now()).toISOString() };
        atomicWriteFile(fileFor(key), JSON.stringify(rec));
        return { content, json: json ? extractJSON(content) : null, model, provider: p.id, fromCache: false, key };
      }
    }
    stats.failures++;
    throw new LLMUnavailable(redact(lastErr && lastErr.message || 'fallo LLM'));
    };
    // Si TODOS los modelos están bloqueados solo por una ventana de tiempo (p. ej. «try again in 6m»), se espera a que se libere (máx. 15 min por vuelta, 3 vueltas) en vez de abandonar.
    for (let vuelta = 0; ; vuelta++) {
      try { return await intentarTodo(); } catch (e) {
        const pend = [...exhausted.values()].filter((t) => t !== Infinity && t > now());
        if (e instanceof LLMUnavailable && vuelta < 3 && pend.length) {
          const w = Math.min(Math.min(...pend) - now(), 15 * 60e3);
          log(`  LLM: todos los modelos en espera de cuota; se esperan ${Math.round(w / 1000)} s`);
          await sleepImpl(Math.max(1000, w));
          continue;
        }
        throw e;
      }
    }
  }

  return { chat, stats, candidates };
}
