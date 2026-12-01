import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createFetcher, USER_AGENT } from '../lib/http.mjs';
import { createLLM, BudgetExceeded, LLMUnavailable } from '../lib/llm.mjs';
import { fakeFetch, noSleep, tmpDir } from './helpers.mjs';

test('HTTP: lo ya descargado NO se vuelve a pedir (200 y 404), con User-Agent genérico y sin claves', async () => {
  const ff = fakeFetch((url) => (url.endsWith('/domingo') ? { status: 404, body: 'no' } : { body: '{"ok":true}' }));
  const dir = tmpDir();
  const f1 = createFetcher({ cacheDir: dir, fetchImpl: ff, sleepImpl: noSleep, minIntervalMs: 0 });
  assert.equal((await f1.get('http://x/a', { accept: 'application/json' })).body, '{"ok":true}');
  assert.equal((await f1.get('http://x/domingo')).status, 404);
  assert.equal(ff.calls.length, 2);
  // otra instancia (otro proceso) con la misma carpeta de caché
  const f2 = createFetcher({ cacheDir: dir, fetchImpl: ff, sleepImpl: noSleep, minIntervalMs: 0 });
  const r = await f2.get('http://x/a', { accept: 'application/json' });
  assert.equal(r.fromCache, true);
  assert.equal((await f2.get('http://x/domingo')).status, 404);
  assert.equal(ff.calls.length, 2, 'cero peticiones nuevas');
  assert.equal(f2.stats.cacheHits, 2);
  assert.equal(ff.calls[0].init.headers['User-Agent'], USER_AGENT);
  assert.match(USER_AGENT, /^OpoEduc-pipeline\/0\.1 \(uso personal; datos abiertos\)$/);
  // la caché no guarda cabeceras de petición
  const contenido = fs.readdirSync(dir, { recursive: true }).filter((n) => n.endsWith('.gz')).map((n) => fs.readFileSync(path.join(dir, n)));
  assert.ok(contenido.length === 2);
});

test('HTTP: modo offline solo usa caché; 404 de «hoy» no se cachea; ttl caduca', async () => {
  const dir = tmpDir();
  let t = 1000;
  const ff = fakeFetch(() => ({ body: 'v' + t }));
  const f = createFetcher({ cacheDir: dir, fetchImpl: ff, sleepImpl: noSleep, minIntervalMs: 0, now: () => t });
  await f.get('http://x/mes', { ttlMs: 500 });
  t += 100; assert.equal((await f.get('http://x/mes', { ttlMs: 500 })).fromCache, true);
  t += 1000; assert.equal((await f.get('http://x/mes', { ttlMs: 500 })).body, 'v2100', 'caducada → se vuelve a pedir');
  const off = createFetcher({ cacheDir: dir, fetchImpl: ff, offline: true, minIntervalMs: 0 });
  assert.equal((await off.get('http://x/mes')).fromCache, true);
  await assert.rejects(() => off.get('http://x/nunca-bajado'), /offline/);
  const ff404 = fakeFetch(() => ({ status: 404 }));
  const g = createFetcher({ cacheDir: tmpDir(), fetchImpl: ff404, sleepImpl: noSleep, minIntervalMs: 0 });
  await g.get('http://x/hoy', { cache404: false }); await g.get('http://x/hoy', { cache404: false });
  assert.equal(ff404.calls.length, 2);
});

test('HTTP: backoff ante 429/500 y red caída (con reintentos acotados) y ritmo ≤ 2 peticiones/s', async () => {
  let n = 0;
  const ff = fakeFetch(() => { n++; if (n === 1) return { status: 429, headers: { 'retry-after': '2' } }; if (n === 2) return { status: 503 }; return { body: 'ok' }; });
  const esperas = [];
  const f = createFetcher({ cacheDir: tmpDir(), fetchImpl: ff, sleepImpl: async (ms) => { esperas.push(ms); }, minIntervalMs: 0 });
  assert.equal((await f.get('http://x/r')).body, 'ok');
  assert.equal(f.stats.retries, 2);
  assert.ok(esperas.includes(2000), 'respeta Retry-After');
  const caida = fakeFetch(() => { throw new Error('ECONNRESET'); });
  const g = createFetcher({ cacheDir: tmpDir(), fetchImpl: caida, sleepImpl: noSleep, minIntervalMs: 0, retries: 2 });
  await assert.rejects(() => g.get('http://x/caida'), /ECONNRESET/);
  assert.equal(caida.calls.length, 3);
  // ritmo
  let reloj = 1e6; const huecos = [];
  const h = createFetcher({ cacheDir: tmpDir(), fetchImpl: fakeFetch(() => ({ body: 'x' })), minIntervalMs: 550, now: () => reloj, sleepImpl: async (ms) => { huecos.push(ms); reloj += ms; } });
  await h.get('http://x/1'); await h.get('http://x/2'); await h.get('http://x/3');
  assert.equal(huecos.length, 2); assert.ok(huecos.every((m) => m >= 550 - 1), 'cada petición real espera ≥ 550 ms (≤ 2/s)');
});

function llmCon({ dir, maxCalls, handler }) {
  const ff = fakeFetch(handler || ((url) => (url.endsWith('/models') ? { body: JSON.stringify({ data: [{ id: 'm1' }, { id: 'm2' }] }) } : { body: JSON.stringify({ choices: [{ message: { content: '{"n":1}' } }] }) })));
  return { ff, llm: createLLM({ cacheDir: dir, maxCalls, fetchImpl: ff, sleepImpl: noSleep, providers: [{ id: 'groq', base: 'http://g', key: 'gsk_AAAAAAAAAAAAAAAAAAAA', free: false, minIntervalMs: 0, prefer: ['m1', 'm2'], extra: {} }] }) };
}

test('LLM: caché por hash → reanudable (la 2ª ejecución no llama; la clave jamás se guarda)', async () => {
  const dir = tmpDir();
  const a = llmCon({ dir, maxCalls: 10 });
  const r1 = await a.llm.chat({ task: 't', system: 's', user: 'hola' });
  assert.equal(r1.fromCache, false);
  const llamadas = a.ff.calls.filter((c) => c.url.endsWith('/chat/completions')).length;
  const b = llmCon({ dir, maxCalls: 10 });
  const r2 = await b.llm.chat({ task: 't', system: 's', user: 'hola' });
  assert.equal(r2.fromCache, true); assert.deepEqual(r2.json, { n: 1 });
  assert.equal(b.ff.calls.length, 0);
  await b.llm.chat({ task: 't', system: 's', user: 'otra cosa' });
  assert.equal(llamadas, 1);
  const todo = fs.readdirSync(dir, { recursive: true }).filter((n) => n.endsWith('.json')).map((n) => fs.readFileSync(path.join(dir, n), 'utf8')).join('\n');
  assert.ok(!/gsk_|Authorization|Bearer/.test(todo), 'la caché no contiene claves ni cabeceras');
  assert.match(todo, /"messages"/);
});

test('LLM: tras agotar el presupuesto, al relanzar CONTINÚA sin repetir lo hecho', async () => {
  const dir = tmpDir();
  const a = llmCon({ dir, maxCalls: 3 }); // 1 de /models + 2 chats
  await a.llm.chat({ task: 't', user: 'p1' });
  await a.llm.chat({ task: 't', user: 'p2' });
  await assert.rejects(() => a.llm.chat({ task: 't', user: 'p3' }), BudgetExceeded);
  const b = llmCon({ dir, maxCalls: 3 });
  assert.equal((await b.llm.chat({ task: 't', user: 'p1' })).fromCache, true);
  assert.equal((await b.llm.chat({ task: 't', user: 'p2' })).fromCache, true);
  assert.equal((await b.llm.chat({ task: 't', user: 'p3' })).fromCache, false, 'solo lo pendiente se pregunta');
  assert.equal(b.ff.calls.filter((c) => c.url.endsWith('/chat/completions')).length, 1);
});

test('LLM: 429 por minuto → espera y reintenta; 429 diario → pasa al siguiente modelo; 404 de modelo → lo descarta', async () => {
  let n = 0;
  const esperas = [];
  const ff = fakeFetch((url, init) => {
    if (url.endsWith('/models')) return { body: JSON.stringify({ data: [{ id: 'm1' }, { id: 'm2' }] }) };
    const modelo = JSON.parse(init.body).model;
    n++;
    if (n === 1) return { status: 429, body: JSON.stringify({ error: { message: 'Rate limit reached on tokens per minute (TPM). Please try again in 3.5s.' } }) };
    if (modelo === 'm1') return { status: 429, body: JSON.stringify({ error: { message: 'Rate limit reached on tokens per day (TPD): Limit 100000. Please try again in 5h2m.' } }) };
    return { body: JSON.stringify({ choices: [{ message: { content: '{"modelo":"' + modelo + '"}' } }] }) };
  });
  const llm = createLLM({ cacheDir: tmpDir(), maxCalls: 20, fetchImpl: ff, sleepImpl: async (ms) => { esperas.push(ms); }, providers: [{ id: 'groq', base: 'http://g', key: 'gsk_AAAAAAAAAAAAAAAAAAAA', free: false, minIntervalMs: 0, prefer: ['m1', 'm2', 'm3'], extra: {} }] });
  const r = await llm.chat({ task: 't', user: 'x' });
  assert.equal(r.model, 'm2');
  assert.ok(esperas.some((ms) => ms >= 3500), 'esperó el «try again in 3.5s»');
  assert.deepEqual(llm.stats.exhausted, ['groq/m1']);
  // m1 queda descartado para el resto de la ejecución
  const r2 = await llm.chat({ task: 't', user: 'y' });
  assert.equal(r2.model, 'm2');
  assert.equal(ff.calls.filter((c) => c.url.endsWith('/chat/completions') && JSON.parse(c.init.body).model === 'm1').length, 2);
  // todos agotados → LLMUnavailable (no se queda colgado)
  const ff2 = fakeFetch((url) => (url.endsWith('/models') ? { body: JSON.stringify({ data: [{ id: 'm1' }] }) } : { status: 404, body: JSON.stringify({ error: { message: 'model not found' } }) }));
  const l2 = createLLM({ cacheDir: tmpDir(), maxCalls: 9, fetchImpl: ff2, sleepImpl: noSleep, providers: [{ id: 'groq', base: 'http://g', key: 'gsk_AAAAAAAAAAAAAAAAAAAA', free: false, minIntervalMs: 0, prefer: ['m1'], extra: {} }] });
  await assert.rejects(() => l2.chat({ task: 't', user: 'z' }), LLMUnavailable);
});

test('LLM: cuota por ventana (no diaria) → el modelo vuelve a usarse al pasar la ventana; si todos esperan, se espera en vez de abandonar', async () => {
  let t = 1e6; let n = 0;
  const esperas = [];
  const ff = fakeFetch((url, init) => {
    if (url.endsWith('/models')) return { body: JSON.stringify({ data: [{ id: 'm1' }] }) };
    n++;
    if (n === 1) return { status: 429, body: JSON.stringify({ error: { message: 'Rate limit reached on tokens per minute (TPM). Please try again in 6m0s.' } }) };
    return { body: JSON.stringify({ choices: [{ message: { content: '{"ok":1}' } }] }) };
  });
  const llm = createLLM({ cacheDir: tmpDir(), maxCalls: 20, fetchImpl: ff, now: () => t, sleepImpl: async (ms) => { esperas.push(ms); t += ms; }, providers: [{ id: 'groq', base: 'http://g', key: 'gsk_AAAAAAAAAAAAAAAAAAAA', free: false, minIntervalMs: 0, prefer: ['m1'], extra: {} }] });
  const r = await llm.chat({ task: 't', user: 'x' });
  assert.equal(r.model, 'm1');
  assert.ok(esperas.some((ms) => ms >= 300000), 'esperó la ventana de ~6 min en lugar de abandonar: ' + esperas);
  assert.equal(n, 2);
});

test('LLM: presupuesto cero bloquea también /models y el descubrimiento tiene timeout',async()=>{
  const z=llmCon({dir:tmpDir(),maxCalls:0});await assert.rejects(()=>z.llm.chat({user:'x'}),BudgetExceeded);assert.equal(z.ff.calls.length,0);
  let aborted=false;
  const l=createLLM({cacheDir:tmpDir(),maxCalls:1,timeoutMs:10,providers:[{id:'groq',base:'http://simulado',key:'simulada',prefer:['m'],extra:{}}],fetchImpl:async(url,init)=>{
    assert.ok(url.endsWith('/models'));return new Promise((resolve,reject)=>init.signal.addEventListener('abort',()=>{aborted=true;reject(new Error('cancelado'));},{once:true}));
  }});
  await assert.rejects(()=>l.chat({user:'x'}),BudgetExceeded);assert.equal(aborted,true);assert.equal(l.stats.network,1);
});

test('LLM: el caché del verificador respeta avoidModel al reutilizar un mismo prompt',async()=>{
  const x=llmCon({dir:tmpDir(),maxCalls:10});const a=await x.llm.chat({task:'verif',user:'misma pregunta',avoidModel:'m2'});assert.equal(a.model,'m1');
  const b=await x.llm.chat({task:'verif',user:'misma pregunta',avoidModel:'m1'});assert.equal(b.model,'m2');assert.equal(b.fromCache,false);
});
