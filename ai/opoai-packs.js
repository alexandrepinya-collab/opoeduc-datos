/* OpoEduc · datos reales por comunidad ("packs") · contrato: docs/packs-contrato.md (schema 1)
 *
 * UMD sin dependencias: en el navegador expone window.OpoPacks; en Node, module.exports (así se prueba sin red ni navegador).
 *
 *   OpoPacks.configure({ manifestUrl, now, fetch, storage, baseUrl, indexedDB, locks, random })
 *   await OpoPacks.init()                              → estado (nunca lanza)
 *   OpoPacks.install('illes-balears', { onProgress, signal })   → descarga, verifica y conmuta (ATÓMICO) · rechaza con PackError
 *   OpoPacks.checkForUpdate({ force, local })          → { checked, updated, reason, error? } (no lanza; `local`: datos dentro de la app, sin mirar la red)
 *   OpoPacks.needsMonthlyCheck() · OpoPacks.uninstall() · OpoPacks.cancel()
 *   consultas: getPack · listAreas · listOposiciones · getOposicion · getTemario · getPreguntas · getLey · findLey · searchLeyes
 *   para el tutor: contextFor(pregunta, {max:3}) → pasajes literales [{id, ley, articulo, titulo, texto}] que respaldan la respuesta ([] si nada encaja)
 *
 * Garantías (contrato §5 y §6):
 *  · Instalación atómica: descargar (progreso por bytes) → comprobar tamaño y sha256 → leer JSON → validar estructura y referencias →
 *    construir índices → guardar pack+estado en UNA transacción → solo entonces se conmuta en memoria. Si algo falla, queda lo anterior.
 *  · Solo una comunidad instalada. Cambiar de comunidad = instalar la nueva; la anterior se sustituye en la misma transacción.
 *  · Revisión mensual: ≥ 30 días desde lastCheckAt (o reloj retrasado) y con red. Si el manifiesto trae otra versión/sha, se actualiza.
 *  · Sin IndexedDB (o con IndexedDB bloqueada) funciona en memoria; sin pack la app sigue con su contenido demo.
 *  · Nada se inventa: lo que no está en el pack no se muestra como si estuviera.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./prompt.js'));
  else root.OpoPacks = factory(root.OpoPrompt);
})(typeof self !== 'undefined' ? self : this, function (Prompt) {
  'use strict';

  var G = typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : {});
  // Schema 2 (24-nov-2026): leyes estatales en un pack común («leyes-estado») que se descarga una vez; la comunidad lo referencia.
  var SCHEMA = 2, DAY_MS = 86400000, MONTH_MS = 30 * DAY_MS;
  var DB_NAME = 'opoeduc-packs', DB_VERSION = 1, LOCK_NAME = 'opoeduc-packs-install';
  var DEFAULT_MANIFEST = 'packs/manifest.json';
  var MAX_PACK_BYTES = 16 * 1024 * 1024;        // mismo presupuesto que pipeline/validate.mjs y contrato §5.6 (16 MB desde el 24-nov-2026)
  var MAX_LEYES_BYTES = 32 * 1024 * 1024;       // pack común de leyes (contrato §5.6)
  var MAX_DROP_RATIO = 0.10;                    // más de un 10 % de elementos dañados ⇒ se considera un pack corrupto y se rechaza entero

  var AREAS = { estado: 'Administración del Estado', justicia: 'Justicia', sanidad: 'Sanidad', educacion: 'Educación',
    seguridad: 'Seguridad y emergencias', hacienda: 'Hacienda y tributos', correos: 'Correos', local: 'Administración local' };
  var AREA_ORDER = ['estado', 'justicia', 'sanidad', 'educacion', 'seguridad', 'hacienda', 'correos', 'local'];
  var CCAA = [
    { id: 'andalucia', nombre: 'Andalucía' }, { id: 'aragon', nombre: 'Aragón' }, { id: 'asturias', nombre: 'Asturias (Principado)' },
    { id: 'illes-balears', nombre: 'Illes Balears' }, { id: 'canarias', nombre: 'Canarias' }, { id: 'cantabria', nombre: 'Cantabria' },
    { id: 'castilla-la-mancha', nombre: 'Castilla-La Mancha' }, { id: 'castilla-y-leon', nombre: 'Castilla y León' },
    { id: 'cataluna', nombre: 'Cataluña (Catalunya)' }, { id: 'comunitat-valenciana', nombre: 'Comunitat Valenciana' },
    { id: 'extremadura', nombre: 'Extremadura' }, { id: 'galicia', nombre: 'Galicia' }, { id: 'madrid', nombre: 'Comunidad de Madrid' },
    { id: 'murcia', nombre: 'Región de Murcia' }, { id: 'navarra', nombre: 'Navarra (C. Foral)' }, { id: 'pais-vasco', nombre: 'País Vasco (Euskadi)' },
    { id: 'la-rioja', nombre: 'La Rioja' }, { id: 'ceuta', nombre: 'Ceuta' }, { id: 'melilla', nombre: 'Melilla' }
  ];

  /* ───────────────────────── Errores (siempre con mensaje en castellano para el alumno) ───────────────────────── */
  var MSG = {
    offline: 'No hay conexión con el servidor de datos. Comprueba tu Internet e inténtalo de nuevo.',
    http: 'El servidor de datos ha respondido con un error. Inténtalo de nuevo dentro de un rato.',
    manifest: 'La lista de datos publicados no es válida. Inténtalo más tarde.',
    not_published: 'Todavía no hay datos publicados para esta comunidad.',
    truncated: 'La descarga se ha cortado antes de terminar. Inténtalo de nuevo con mejor cobertura.',
    sha: 'Los datos descargados no coinciden con los publicados (archivo dañado). No se han guardado: sigues con los datos anteriores.',
    parse: 'Los datos descargados no se pueden leer (archivo dañado). No se han guardado: sigues con los datos anteriores.',
    invalid: 'Los datos descargados no tienen el formato esperado. No se han guardado: sigues con los datos anteriores.',
    mismatch: 'Los datos descargados no corresponden a la comunidad o a la versión esperadas. No se han guardado.',
    schema_newer: 'Estos datos son de una versión más nueva de la app. Actualiza OpoEduc para poder usarlos.',
    too_big: 'El archivo de datos es demasiado grande para guardarlo en tu dispositivo.',
    quota: 'No hay espacio suficiente en tu dispositivo para guardar los datos. Libera espacio e inténtalo de nuevo.',
    storage: 'No se han podido guardar los datos en tu dispositivo. Sigues con los datos anteriores.',
    busy: 'Ya se están descargando datos (en esta o en otra pestaña). Espera a que termine.',
    aborted: 'Descarga cancelada.',
    bad_ccaa: 'Comunidad no válida.'
  };
  function PackError(code, detail) {
    var e = new Error(MSG[code] || String(code));
    e.name = 'PackError'; e.code = code; e.userMsg = MSG[code] || String(code); if (detail !== undefined) e.detail = detail;
    return e;
  }
  function perr(code, detail) { return PackError(code, detail); }

  /* ───────────────────────── Utilidades ───────────────────────── */
  function isObj(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }
  function sameState(a,b) { return a && b && a.ccaa===b.ccaa && a.version===b.version && a.sha256===b.sha256; }
  function str(x) { return typeof x === 'string' && x.trim().length > 0; }
  function noop() {}
  function yieldUI() { return new Promise(function (r) { setTimeout(r, 0); }); }
  function norm(s) { return String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim(); }
  function localISO(ms) { var d = new Date(ms); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function newAbort() {
    if (typeof AbortController === 'function') return new AbortController();
    var s = { aborted: false, _l: [], addEventListener: function (t, f) { s._l.push(f); } };
    return { signal: s, abort: function () { if (s.aborted) return; s.aborted = true; s._l.forEach(function (f) { try { f(); } catch (e) { /* nada */ } }); } };
  }
  /** Compara versiones tipo "2026.11": <0 si a<b, 0 si iguales, >0 si a>b. */
  function cmpVersion(a, b) {
    var pa = String(a == null ? '' : a).split('.'), pb = String(b == null ? '' : b).split('.');
    for (var i = 0; i < Math.max(pa.length, pb.length); i++) {
      var x = pa[i] || '', y = pb[i] || '';
      if (/^\d+$/.test(x) && /^\d+$/.test(y)) { var d = (+x) - (+y); if (d) return d < 0 ? -1 : 1; }
      else if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
  }
  /** Misma clave que `lawKey` de app.html: "Ley 39/2015|24" → mismas leyes aunque cambie el formato del nombre. */
  function lawKey(ley, art) {
    var l = norm(ley), m = l.match(/(\d{1,4})\s*\/\s*(\d{2,4})/), a = ((String(art == null ? '' : art).toLowerCase().match(/\d+(?:\s*(?:bis|ter|quater))?(?:\.\d+)*/) || [''])[0]).replace(/\s+/g, '');
    if (!m) return l + '|' + a;
    var y = +m[2]; if (m[2].length === 2) y += y > 30 ? 1900 : 2000;
    var tipo = /\b(lo|ley organica|llei organica|lei organica)\b/.test(l) ? 'LO' : /\b(rdl|rdleg|real decreto legislativo|reial decret legislatiu)\b/.test(l) ? 'RDL' : /\b(rd|real decreto|reial decret)\b/.test(l) ? 'RD' : 'Ley';
    return tipo + ' ' + (+m[1]) + '/' + y + '|' + a;
  }
  function boeOf(q) { var id = q && q.fuente && q.fuente.leyId; return typeof id === 'string' ? id.split('#')[0] : ''; }


  /* ───────────────────────── Islas Baleares: municipio → isla (para filtrar «Mallorca», «Ibiza»…) ───────────────────────── */
  var MUNI = {
    mallorca: ['alaro', 'alcudia', 'algaida', 'andratx', 'ariany', 'arta', 'banyalbufar', 'binissalem', 'buger', 'bunyola', 'calvia', 'campanet', 'campos', 'capdepera', 'costitx', 'deia', 'escorca', 'esporles', 'estellencs', 'felanitx', 'fornalutx', 'inca',
      'lloret de vistalegre', 'lloseta', 'llubi', 'llucmajor', 'manacor', 'mancor de la vall', 'maria de la salut', 'marratxi', 'montuiri', 'muro', 'palma', 'petra', 'pollenca', 'porreres', 'pobla', 'puigpunyent', 'salines', 'sant joan', 'sant llorenc des cardassar',
      'santa eugenia', 'santa margalida', 'santa maria del cami', 'santanyi', 'selva', 'sencelles', 'sineu', 'soller', 'son servera', 'valldemossa', 'vilafranca de bonany', 'raiguer', 'pla de mallorca', 'ajuntament de consell', 'ayuntamiento de consell'],
    menorca: ['alaior', 'ciutadella', 'castell', 'ferreries', 'mao', 'mahon', 'mercadal', 'migjorn gran', 'sant lluis'],
    eivissa: ['eivissa', 'ibiza', 'sant antoni de portmany', 'sant joan de labritja', 'sant josep de sa talaia', 'santa eularia des riu'],
    formentera: ['formentera']
  };
  var MUNI_ORD = (function () { var out = []; Object.keys(MUNI).forEach(function (isla) { MUNI[isla].forEach(function (m) { out.push([m, isla]); }); }); out.sort(function (a, b) { return b[0].length - a[0].length; }); return out; })();
  function islaOfOrg(org) {
    var n = ' ' + norm(org).replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
    if (n.length < 4) return null;
    var named = ['mallorca', 'menorca', 'eivissa', 'ibiza', 'formentera'];
    for (var i = 0; i < named.length; i++) if (n.indexOf(' ' + named[i] + ' ') >= 0) return named[i] === 'ibiza' ? 'eivissa' : named[i];
    for (var j = 0; j < MUNI_ORD.length; j++) if (n.indexOf(' ' + MUNI_ORD[j][0] + ' ') >= 0) return MUNI_ORD[j][1];
    return null;
  }

  /* ───────────────────────── SHA-256 (Web Crypto cuando hay contexto seguro; JS puro si no) ─────────────────────────
   * `crypto.subtle` NO existe en páginas http no locales (p. ej. la app abierta por la IP de la red local en el iPhone). */
  var K256 = new Int32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  function sha256Js(data) {
    var h0 = 0x6a09e667 | 0, h1 = 0xbb67ae85 | 0, h2 = 0x3c6ef372 | 0, h3 = 0xa54ff53a | 0, h4 = 0x510e527f | 0, h5 = 0x9b05688c | 0, h6 = 0x1f83d9ab | 0, h7 = 0x5be0cd19 | 0;
    var W = new Int32Array(64);
    function block(buf, off) {
      var i, j, x, y;
      for (i = 0; i < 16; i++) { j = off + i * 4; W[i] = (buf[j] << 24) | (buf[j + 1] << 16) | (buf[j + 2] << 8) | buf[j + 3]; }
      for (i = 16; i < 64; i++) {
        x = W[i - 15]; y = W[i - 2];
        W[i] = (W[i - 16] + (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + W[i - 7] + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10))) | 0;
      }
      var a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7, t1, t2;
      for (i = 0; i < 64; i++) {
        t1 = (h + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K256[i] + W[i]) | 0;
        t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
    }
    var n = data.length, rem = n % 64, full = n - rem, o;
    for (o = 0; o < full; o += 64) block(data, o);
    var tail = new Uint8Array(rem < 56 ? 64 : 128);
    tail.set(data.subarray(full)); tail[rem] = 0x80;
    var bits = n * 8, hi = Math.floor(bits / 4294967296), lo = bits >>> 0, tl = tail.length;
    tail[tl - 8] = (hi >>> 24) & 255; tail[tl - 7] = (hi >>> 16) & 255; tail[tl - 6] = (hi >>> 8) & 255; tail[tl - 5] = hi & 255;
    tail[tl - 4] = (lo >>> 24) & 255; tail[tl - 3] = (lo >>> 16) & 255; tail[tl - 2] = (lo >>> 8) & 255; tail[tl - 1] = lo & 255;
    block(tail, 0); if (tl === 128) block(tail, 64);
    return [h0, h1, h2, h3, h4, h5, h6, h7].map(function (v) { return ('00000000' + (v >>> 0).toString(16)).slice(-8); }).join('');
  }
  function hexOf(buf) { var u = new Uint8Array(buf), s = ''; for (var i = 0; i < u.length; i++) s += (u[i] < 16 ? '0' : '') + u[i].toString(16); return s; }
  /** sha256 en hexadecimal de un Uint8Array. `force: 'js'` obliga al respaldo de JS puro (pruebas). */
  function sha256Hex(bytes, force) {
    var c = G.crypto;
    if (force !== 'js' && c && c.subtle && typeof c.subtle.digest === 'function') {
      return c.subtle.digest('SHA-256', bytes).then(hexOf, function () { return sha256Js(bytes); });
    }
    return Promise.resolve(sha256Js(bytes));
  }

  /* ───────────────────────── Almacenamiento: IndexedDB `opoeduc-packs` (meta · pack) con degradado a memoria ─────────────────────────
   * Interfaz: { kind, get(store,key), commit(ops), clear() }, con ops = [{op:'put'|'del', store, key, value}] aplicadas en UNA sola transacción. */
  function memoryStorage() {
    var data = { meta: Object.create(null), pack: Object.create(null) };
    return {
      kind: 'memory',
      readCurrent: function () { return Promise.resolve({state:data.meta.state,pack:data.pack.current,leyes:data.pack.leyes}); },
      get: function (store, key) { return Promise.resolve(data[store] ? data[store][key] : undefined); },
      commit: function (ops, expected) { if (expected && !sameState(data.meta.state, expected)) return Promise.reject(perr('aborted','el pack cambió')); ops.forEach(function (o) { if (o.op === 'put') data[o.store][o.key] = o.value; else delete data[o.store][o.key]; }); return Promise.resolve(); },
      clear: function () { data = { meta: Object.create(null), pack: Object.create(null) }; return Promise.resolve(); }
    };
  }
  function idbStorage(idb, openTimeoutMs) {
    var dbp = null;
    function open() {
      if (dbp) return dbp;
      dbp = new Promise(function (resolve, reject) {
        var done = false, req, timer = setTimeout(function () { if (!done) { done = true; reject(new Error('IndexedDB no responde')); } }, openTimeoutMs || 5000);
        function ok(v) { if (done) return; done = true; clearTimeout(timer); resolve(v); }
        function ko(e) { if (done) return; done = true; clearTimeout(timer); reject(e || new Error('IndexedDB')); }
        try { req = idb.open(DB_NAME, DB_VERSION); } catch (e) { return ko(e); }
        req.onupgradeneeded = function () {
          var db = req.result;
          if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
          if (!db.objectStoreNames.contains('pack')) db.createObjectStore('pack');
        };
        req.onsuccess = function () { var db = req.result; if (done) { db.close(); return; } db.onversionchange = function () { try { db.close(); } catch (e) { /* nada */ } dbp = null; }; ok(db); };
        req.onerror = function () { ko(req.error); };
        req.onblocked = function () { ko(new Error('IndexedDB bloqueada por otra pestaña')); };
      });
      dbp.catch(function () { dbp = null; });
      return dbp;
    }
    function p(req) { return new Promise(function (res, rej) { req.onsuccess = function () { res(req.result); }; req.onerror = function () { rej(req.error); }; }); }
    return {
      kind: 'indexeddb',
      readCurrent: function () { return open().then(function(db){
        var tx=db.transaction(['meta','pack'],'readonly');
        return Promise.all([p(tx.objectStore('meta').get('state')),p(tx.objectStore('pack').get('current')),p(tx.objectStore('pack').get('leyes'))]).then(function(v){return {state:v[0],pack:v[1],leyes:v[2]};});
      }); },
      get: function (store, key) { return open().then(function (db) { return p(db.transaction(store, 'readonly').objectStore(store).get(key)); }); },
      commit: function (ops, expected) {
        return open().then(function (db) {
          return new Promise(function (resolve, reject) {
            var names = []; ops.forEach(function (o) { if (names.indexOf(o.store) < 0) names.push(o.store); });
            var tx; try { tx = db.transaction(names, 'readwrite'); } catch (e) { return reject(e); }
            tx.oncomplete = function () { resolve(); };
            tx.onerror = function () { reject(tx.error); };
            tx.onabort = function () { reject(tx.error || new Error('transacción abortada')); };
            function write() {
              try { ops.forEach(function (o) { var os = tx.objectStore(o.store); if (o.op === 'put') os.put(o.value, o.key); else os.delete(o.key); }); }
              catch (e) { try { tx.abort(); } catch (e2) { /* nada */ } reject(e); }
            }
            // Comparar y escribir en la MISMA transacción: también funciona sin Web Locks.
            if (expected) {
              var read=tx.objectStore('meta').get('state');
              read.onsuccess=function(){ if (!sameState(read.result,expected)) { reject(perr('aborted','el pack cambió')); tx.abort(); } else write(); };
            } else write();
          });
        });
      },
      clear: function () { return open().then(function (db) { return new Promise(function (resolve, reject) { var tx = db.transaction(['meta', 'pack'], 'readwrite'); tx.objectStore('meta').clear(); tx.objectStore('pack').clear(); tx.oncomplete = function () { resolve(); }; tx.onerror = tx.onabort = function () { reject(tx.error); }; }); }); }
    };
  }
  function isQuota(e) { return !!e && (e.name === 'QuotaExceededError' || e.code === 22 || e.code === 1014 || /quota/i.test(String(e.message || ''))); }

  /* ───────────────────────── Validación (contrato §4 y §5) ─────────────────────────
   * Rechaza el pack entero si la estructura crítica es inválida o si más del 10 % de los elementos están dañados;
   * un elemento suelto malformado se DESCARTA (y se cuenta) sin inventar nada. */
  function validatePack(raw, expect) {
    var drops = { oposiciones: 0, temarios: 0, temas: 0, leyes: 0, preguntas: 0 }, warnings = [], total = 0;
    function fail(code, why) { return { ok: false, code: code, msg: MSG[code] || String(code), why: why }; }
    if (!isObj(raw)) return fail('invalid', 'la raíz no es un objeto');
    if (typeof raw.schema === 'number' && raw.schema > SCHEMA) return fail('schema_newer', raw.schema);
    if (raw.schema !== 1 && raw.schema !== 2) return fail('invalid', 'schema');
    if (raw.tipo !== undefined) return fail('invalid', 'tipo');
    if (!str(raw.ccaa)) return fail('invalid', 'ccaa');
    if (expect && expect.ccaa && raw.ccaa !== expect.ccaa) return fail('mismatch', 'ccaa');
    if (!str(raw.version)) return fail('invalid', 'version');
    if (expect && expect.version && raw.version !== expect.version) return fail('mismatch', 'version');
    if (!Array.isArray(raw.areas) || !Array.isArray(raw.oposiciones)) return fail('invalid', 'areas/oposiciones');
    var opt = ['temarios', 'leyes', 'preguntas', 'fuentes'];
    for (var i = 0; i < opt.length; i++) if (raw[opt[i]] !== undefined && !Array.isArray(raw[opt[i]])) return fail('invalid', opt[i]);

    var areas = [], areaIds = Object.create(null), ops = [], opoIds = Object.create(null);
    raw.areas.forEach(function (a) {
      if (isObj(a) && str(a.id) && !areaIds[a.id]) {
        areaIds[a.id] = 1;
        areas.push({ id: a.id, nombre: str(a.nombre) ? a.nombre : (AREAS[a.id] || a.id), ilustracion: str(a.ilustracion) ? a.ilustracion : 'ill-' + a.id });
      }
    });
    raw.oposiciones.forEach(function (o) {
      total++;
      if (!isObj(o) || !str(o.id) || !str(o.titulo) || opoIds[o.id]) { drops.oposiciones++; return; }
      opoIds[o.id] = 1; ops.push(o);
      var a = str(o.area) ? o.area : 'general';
      if (!areaIds[a]) { areaIds[a] = 1; areas.push({ id: a, nombre: AREAS[a] || a, ilustracion: AREAS[a] ? 'ill-' + a : 'ill-general' }); warnings.push('área derivada: ' + a); }
    });
    if (raw.oposiciones.length > 0 && ops.length === 0) return fail('invalid', 'ninguna oposición válida');

    var tems = [], temIds = Object.create(null);
    (raw.temarios || []).forEach(function (t) {
      total++;
      if (!isObj(t) || !str(t.id) || temIds[t.id] || !Array.isArray(t.temas)) { drops.temarios++; return; }
      var temas = t.temas.filter(function (x) { total++; var ok = isObj(x) && Number.isInteger(x.n) && x.n >= 0 && str(x.titulo); if (!ok) drops.temas++; return ok; });
      temIds[t.id] = 1; tems.push(temas.length === t.temas.length ? t : Object.assign({}, t, { temas: temas }));
    });
    var leyes = [], leyIds = Object.create(null);
    (raw.leyes || []).forEach(function (l) {
      total++;
      if (!isObj(l) || !str(l.id) || !str(l.ley) || !str(l.texto) || leyIds[l.id]) { drops.leyes++; return; }
      leyIds[l.id] = 1; leyes.push(l);
    });
    var pregs = [], qIds = Object.create(null);
    (raw.preguntas || []).forEach(function (q) {
      total++;
      var ok = isObj(q) && str(q.id) && !qIds[q.id] && str(q.enunciado) && Array.isArray(q.opciones) && q.opciones.length === 4 &&
        q.opciones.every(str) && Number.isInteger(q.correcta) && q.correcta >= 0 && q.correcta < q.opciones.length &&
        Array.isArray(q.oposicionIds) && q.origen === 'ia' && q.verificada === true &&
        isObj(q.fuente) && str(q.fuente.leyId) && !!leyIds[q.fuente.leyId];
      if (ok) { var seen = Object.create(null); ok = q.opciones.every(function (x) { var k = norm(x); if (seen[k]) return false; seen[k] = 1; return true; }); }
      if (ok && q.fuente && q.fuente.leyId !== undefined && q.fuente.leyId !== null && !leyIds[q.fuente.leyId]) ok = false; // §5.4(d): la ley citada debe existir en el pack
      if (!ok) { drops.preguntas++; return; }
      qIds[q.id] = 1; pregs.push(q);
    });

    var dropped = drops.oposiciones + drops.temarios + drops.temas + drops.leyes + drops.preguntas;
    if (dropped > 3 && dropped / Math.max(1, total) > MAX_DROP_RATIO) return fail('invalid', 'demasiados elementos dañados (' + dropped + '/' + total + ')');
    var pack = Object.assign({}, raw, { areas: areas, oposiciones: ops, temarios: tems, leyes: leyes, preguntas: pregs });
    // El id de cada fuente acaba en la interfaz («convocatorias del BOE y BOIB»): solo identificadores cortos y simples (auditoría 17-nov-2026).
    if (raw.fuentes !== undefined) {
      pack.fuentes = raw.fuentes.filter(function (f) { return isObj(f) && typeof f.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/.test(f.id); });
      if (pack.fuentes.length < raw.fuentes.length) warnings.push('fuentes descartadas por su identificador: ' + (raw.fuentes.length - pack.fuentes.length));
    }
    return { ok: true, pack: pack, drops: drops, dropped: dropped, warnings: warnings };
  }

  /* Pack común de LEYES (schema 2): solo artículos literales, sus estructuras y cómo se reconoce cada norma. Un artículo suelto
   * dañado se descarta; más de un 10 % dañado ⇒ pack corrupto. */
  function validateLeyesPack(raw, expect) {
    function fail(code, why) { return { ok: false, code: code, msg: MSG[code] || String(code), why: why }; }
    if (!isObj(raw)) return fail('invalid', 'la raíz no es un objeto');
    if (typeof raw.schema === 'number' && raw.schema > SCHEMA) return fail('schema_newer', raw.schema);
    if (raw.schema !== 2 || raw.tipo !== 'leyes' || !str(raw.id) || !str(raw.version) || !Array.isArray(raw.leyes)) return fail('invalid', 'cabecera del pack de leyes');
    if (expect && expect.id && raw.id !== expect.id) return fail('mismatch', 'id de leyes');
    if (expect && expect.version && raw.version !== expect.version) return fail('mismatch', 'versión de leyes');
    var leyes = [], ids = Object.create(null), drops = 0;
    raw.leyes.forEach(function (l) {
      if (!isObj(l) || !str(l.id) || !str(l.ley) || !str(l.texto) || ids[l.id]) { drops++; return; }
      ids[l.id] = 1; leyes.push(l);
    });
    if (!leyes.length || (drops > 3 && drops / raw.leyes.length > MAX_DROP_RATIO)) return fail('invalid', 'artículos dañados (' + drops + '/' + raw.leyes.length + ')');
    var pack = { schema: 2, tipo: 'leyes', id: raw.id, nombre: str(raw.nombre) ? raw.nombre : raw.id, version: raw.version, generatedAt: raw.generatedAt || '',
      leyes: leyes, estructuras: isObj(raw.estructuras) ? raw.estructuras : {}, leyesInfo: isObj(raw.leyesInfo) ? raw.leyesInfo : {} };
    return { ok: true, pack: pack, dropped: drops };
  }
  /** Pack de comunidad + su pack común de leyes → un pack completo (lo que ya entendían el índice y todas las consultas). */
  function mergeLaws(p, lp) {
    if (!isObj(p) || !isObj(lp)) return p;
    var seen = Object.create(null), leyes = [];
    (Array.isArray(lp.leyes) ? lp.leyes : []).concat(Array.isArray(p.leyes) ? p.leyes : []).forEach(function (l) {
      if (isObj(l) && str(l.id) && !seen[l.id]) { seen[l.id] = 1; leyes.push(l); }
    });
    return Object.assign({}, p, { leyes: leyes, estructuras: Object.assign({}, isObj(lp.estructuras) ? lp.estructuras : {}, isObj(p.estructuras) ? p.estructuras : {}),
      leyesInfo: Object.assign({}, isObj(lp.leyesInfo) ? lp.leyesInfo : {}, isObj(p.leyesInfo) ? p.leyesInfo : {}) });
  }
  /** ¿El pack de comunidad necesita un pack común de leyes? → {id, version} o null */
  function needsLaws(p) { return isObj(p) && p.schema === 2 && isObj(p.leyesComunes) && str(p.leyesComunes.id) && str(p.leyesComunes.version) ? p.leyesComunes : null; }

  /* ───────────────────────── Índices de consulta ───────────────────────── */
  function mergeTemarios(opoId, tems) {
    var temas = [], n = 0, total = tems.length, partOf = Object.create(null);
    tems.forEach(function (t, k) {
      var sorted = (Array.isArray(t.temas) ? t.temas : []).slice().sort(function (a, b) { return a.n - b.n; });
      if (!sorted.length) return;
      var parte = 'Parte ' + (k + 1) + ' de ' + total + (str(t.nombre) ? ' · ' + t.nombre : '');
      var rango = sorted.length > 1 ? ' (en las bases, temas ' + sorted[0].n + ' a ' + sorted[sorted.length - 1].n + ')' : ' (en las bases, tema ' + sorted[0].n + ')';
      partOf[t.id] = Object.create(null);
      sorted.forEach(function (x) {
        n++; partOf[t.id][x.n] = n;
        temas.push(Object.assign({}, x, { n: n, nBases: x.n, parte: k + 1, temarioOrigen: t.id, bloque: parte + (str(x.bloque) ? ' · ' + x.bloque : '') + rango }));
      });
    });
    var f0 = isObj(tems[0].fuente) ? tems[0].fuente : {};
    var fuente = Object.assign({}, f0, { extraidoPorIA: tems.some(function (t) { return isObj(t.fuente) && t.fuente.extraidoPorIA === true; }),
      verificado: tems.every(function (t) { return isObj(t.fuente) && t.fuente.verificado === true; }) });
    return { id: tems.map(function (t) { return t.id; }).join('+'), oposicionIds: [opoId], fuente: fuente, temas: temas, partes: total, partOf: partOf };
  }
  function buildIndex(pack) {
    registerLeyesInfo(pack && pack.leyesInfo);
    var ix = { pack: pack, byOpo: new Map(), temById: new Map(), temByOpo: new Map(), leyById: new Map(), leyByKey: new Map(), leyExact: new Map(),
      pregByOpo: new Map(), pregGeneral: [], areaById: new Map(), lawsByOpo: new Map(), bm25: null };
    pack.areas.forEach(function (a) { ix.areaById.set(a.id, a); });
    pack.oposiciones.forEach(function (o) { ix.byOpo.set(o.id, o); });
    pack.temarios.forEach(function (t) {
      ix.temById.set(t.id, t);
      (Array.isArray(t.oposicionIds) ? t.oposicionIds : []).forEach(function (oid) { if (ix.byOpo.has(oid) && !ix.temByOpo.has(oid)) ix.temByOpo.set(oid, t); });
    });
    pack.oposiciones.forEach(function (o) { if (typeof o.temarioId === 'string' && ix.temById.has(o.temarioId)) ix.temByOpo.set(o.id, ix.temById.get(o.temarioId)); });
    // Convocatorias con VARIOS temarios (`temarioIds`: parte general + específica, o uno por plaza o especialidad): la app los ve
    // como uno solo, por partes, con los temas numerados seguidos (`n`) y su número en las bases (`nBases`). Antes solo se veía el
    // primero: en 71 convocatorias faltaba la parte específica (auditoría 18-nov-2026).
    pack.oposiciones.forEach(function (o) {
      var ids = (Array.isArray(o.temarioIds) ? o.temarioIds : []).filter(function (id, k, a) { return typeof id === 'string' && ix.temById.has(id) && a.indexOf(id) === k; });
      if (ids.length > 1) ix.temByOpo.set(o.id, mergeTemarios(o.id, ids.map(function (id) { return ix.temById.get(id); })));
      else if (ids.length === 1 && !ix.temByOpo.has(o.id)) ix.temByOpo.set(o.id, ix.temById.get(ids[0]));   // solo uno válido (p. ej. `temarioId` roto)
    });
    pack.leyes.forEach(function (l) {
      ix.leyById.set(l.id, l);
      var ex = norm(l.ley) + '|' + norm(l.articulo), nk = lawKey(l.ley, l.articulo);
      if (!ix.leyExact.has(ex)) ix.leyExact.set(ex, l);
      if (!ix.leyByKey.has(nk)) ix.leyByKey.set(nk, l);
    });
    pack.preguntas.forEach(function (q) {
      var ids = Array.isArray(q.oposicionIds) ? q.oposicionIds : [];
      if (!ids.length) ix.pregGeneral.push(q);
      else ids.forEach(function (oid) { if (!ix.pregByOpo.has(oid)) ix.pregByOpo.set(oid, []); ix.pregByOpo.get(oid).push(q); });
    });
    return ix;
  }
  function countsOf(pack) {
    var temas = 0; pack.temarios.forEach(function (t) { temas += t.temas.length; });
    return { oposiciones: pack.oposiciones.length, temarios: pack.temarios.length, temas: temas, leyes: pack.leyes.length, preguntas: pack.preguntas.length };
  }

  /* ───────────────────────── Búsqueda BM25 sencilla en el texto de las leyes ───────────────────────── */
  var STOP = Object.create(null);
  'de la el los las un una unos unas y o en a al del que se por con para su sus lo es no como mas pero sin sobre entre este esta estos estas'.split(' ').forEach(function (w) { STOP[w] = 1; });
  function stem(w) { if (w.length > 4 && /es$/.test(w)) return w.slice(0, -2); if (w.length > 3 && /s$/.test(w)) return w.slice(0, -1); return w; }
  function tokenize(text) { var m = norm(text).match(/[a-z0-9]+/g) || [], out = []; for (var i = 0; i < m.length; i++) if (!STOP[m[i]]) out.push(stem(m[i])); return out; }
  function buildBM25(leyes) {
    var post = new Map(), dl = new Int32Array(leyes.length), sum = 0;
    leyes.forEach(function (l, d) {
      var tf = new Map(), len = 0;
      function add(tokens, w) { for (var i = 0; i < tokens.length; i++) { tf.set(tokens[i], (tf.get(tokens[i]) || 0) + w); len += w; } }
      add(tokenize(l.ley + ' ' + (l.articulo || '') + ' ' + (l.titulo || '')), 3);
      add(tokenize(l.texto), 1);
      dl[d] = len; sum += len;
      tf.forEach(function (c, term) { var p = post.get(term); if (!p) { p = { d: [], t: [] }; post.set(term, p); } p.d.push(d); p.t.push(c); });
    });
    return { post: post, dl: dl, avg: leyes.length ? sum / leyes.length : 1, n: leyes.length, vocab: null };
  }
  function bm25Search(ix, query, limit) {
    var leyes = ix.pack.leyes; if (!leyes.length) return [];
    if (!ix.bm25) ix.bm25 = buildBM25(leyes);
    var B = ix.bm25, qs = tokenize(query); if (!qs.length) return [];
    var seen = Object.create(null); qs = qs.filter(function (t) { if (seen[t]) return false; seen[t] = 1; return true; });
    var scores = new Map(), matched = new Map(), k1 = 1.2, b = 0.75;
    if (!B.vocab) B.vocab = Array.from(B.post.keys());
    qs.forEach(function (t) {
      var terms = [[t, 1]];
      if (t.length >= 4) { var extra = 0; for (var i = 0; i < B.vocab.length && extra < 10; i++) { var v = B.vocab[i]; if (v !== t && v.indexOf(t) === 0) { terms.push([v, 0.5]); extra++; } } }
      terms.forEach(function (tw) {
        var p = B.post.get(tw[0]); if (!p) return;
        var df = p.d.length, idf = Math.log(1 + (B.n - df + 0.5) / (df + 0.5));
        for (var j = 0; j < p.d.length; j++) {
          var d = p.d[j], tf = p.t[j];
          var s = tw[1] * idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * B.dl[d] / B.avg));
          scores.set(d, (scores.get(d) || 0) + s);
          if (tw[1] === 1 || !(matched.get(d) || {})[t]) { var m = matched.get(d) || {}; m[t] = 1; matched.set(d, m); }
        }
      });
    });
    // Bonus: la consulta nombra una ley (39/2015) o un artículo (art. 24) → se prefieren esos documentos
    var rawq = norm(query), lawM = rawq.match(/(\d{1,4})\s*\/\s*(\d{2,4})/), artM = rawq.match(/\bart(?:iculo|\.)?\s*(\d+)/);
    var out = [];
    scores.forEach(function (s, d) {
      var l = leyes[d];
      if (Object.keys(matched.get(d) || {}).length === qs.length) s *= 1.5;
      if (lawM && norm(l.ley).indexOf(lawM[1] + '/' + lawM[2]) >= 0) s *= 2;
      if (artM && String(l.articulo || '').replace(/\D+/g, '') === artM[1]) s *= 2;
      out.push({ d: d, s: s });
    });
    out.sort(function (a, b2) { return b2.s - a.s || a.d - b2.d; });
    var firstTok = qs[0];
    return out.slice(0, limit).map(function (r) {
      var l = leyes[r.d], t = String(l.texto), at = norm(t).indexOf(firstTok), from = Math.max(0, (at < 0 ? 0 : at) - 60);
      return { id: l.id, ley: l.ley, articulo: l.articulo || '', titulo: l.titulo || '', url: l.url || '', score: Math.round(r.s * 1000) / 1000,
        snippet: (from > 0 ? '…' : '') + t.slice(from, from + 220).trim() + (from + 220 < t.length ? '…' : '') };
    });
  }

  /* ───────────────────────── Contexto para el tutor (contextFor) ─────────────────────────
   * Dada la pregunta del alumno devuelve los pasajes LITERALES del pack que mejor la respaldan, para que el tutor conteste
   * SOLO con ellos. Se apoya en la misma búsqueda BM25 y añade: (a) referencias explícitas («art. 21 de la Ley 39/2015» o
   * «artículo 14 de la Constitución») que van primero; (b) un filtro de relevancia (si nada encaja razonablemente → []); (c) el
   * fragmento MÁS RELEVANTE de los artículos largos (el plazo clave suele estar en el apartado 3, no en los primeros 1.200 caracteres). */
  var LAW_ALIASES = {   // número de ley → nombres con los que la llaman los alumnos (además del nombre del propio pack)
    '39/2015': ['lpac', 'lpacap', 'procedimiento administrativo comun', 'procedimiento administrativo'], '40/2015': ['lrjsp', 'regimen juridico del sector publico'],
    '7/1985': ['lbrl', 'lrbrl', 'bases del regimen local', 'regimen local'], '50/1997': ['ley del gobierno'], '19/2013': ['transparencia'],
    '3/2018': ['lopdgdd', 'lopd', 'proteccion de datos'], '3/2007': ['ley de igualdad', 'igualdad efectiva'], '1/2004': ['violencia de genero'],
    '6/1985': ['lopj', 'poder judicial'], '5/2015': ['trebep', 'ebep', 'estatuto basico del empleado publico', 'empleado publico', 'estatut basic de l empleat public', 'estatut basic de l empleat', 'empleat public', 'empleats publics'],
    '1/2007': ['estatut d autonomia', 'estatuto de autonomia'], '47/2003': ['ley general presupuestaria'], '29/1998': ['lj', 'jurisdiccion contencioso'],
    '31/1995': ['prevencion de riesgos laborales'], '58/2003': ['ley general tributaria', 'lgt'], '9/2017': ['contratos del sector publico', 'lcsp']
  };
  var CE_ALIASES = ['constitucion', 'constitucio', 'ce'];
  var WEAK_ALIAS = { transparencia: 1, ce: 1 };   // palabras sueltas que también salen como TEMA («principio de transparencia»): solo empujan, no filtran
  function numKeyOfLey(name) { var m = norm(name).match(/(\d{1,4})\s*\/\s*(\d{2,4})/); if (!m) return ''; var y = +m[2]; if (m[2].length === 2) y += y > 30 ? 1900 : 2000; return (+m[1]) + '/' + y; }
  /* Identidad de las leyes numeradas (18-nov-2026). El número y el año solos no bastan: «Llei 1/2007, de 16 de març, contra la
   * contaminació acústica» NO es el Estatut (LO 1/2007, de 28 de febrero); «Llei 3/2007, de 22 de febrer, de la funció pública» NO
   * es la LO 3/2007 de igualdad; «Decret 39/2015» NO es la Ley 39/2015. Por BOE: [tipo, día, mes, palabras que la nombran]. */
  var LEY_IDENT = {
    'BOE-A-1985-12666': ['lo', 1, 7, 'poder judicial|lopj'],
    'BOE-A-1985-5392': ['ley', 2, 4, 'regimen local|regim local|lbrl|lrbrl'],
    'BOE-A-1995-24292': ['ley', 8, 11, 'riesgos laborales|riscos laborals'],
    'BOE-A-1997-25336': ['ley', 27, 11, 'gobierno|govern'],
    'BOE-A-1998-16718': ['ley', 13, 7, 'contencioso|contenciosa'],
    'BOE-A-2003-21614': ['ley', 26, 11, 'presupuestaria|pressupostaria'],
    'BOE-A-2003-23186': ['ley', 17, 12, 'tributaria|lgt'],
    'BOE-A-2004-21760': ['lo', 28, 12, 'violencia de genero|violencia de genere|violencia masclista|violencia machista'],
    'BOE-A-2004-4214': ['rdl', 5, 3, 'haciendas locales|hisendes locals|trlrhl'],
    'BOE-A-2007-4233': ['lo', 28, 2, 'estatut|estatuto'],
    'BOE-A-2007-6115': ['lo', 22, 3, 'igualdad|igualtat|mujeres y hombres|dones i homes'],
    'BOE-A-2013-12887': ['ley', 9, 12, 'transparencia|buen gobierno|bon govern'],
    'BOE-A-2015-10565': ['ley', 1, 10, 'procedimiento administrativo|procediment administratiu|lpac'],
    'BOE-A-2015-10566': ['ley', 1, 10, 'regimen juridico|regim juridic|sector publico|sector public|lrjsp'],
    'BOE-A-2015-11719': ['rdl', 30, 10, 'empleado publico|empleat public|estatuto basico|estatut basic|trebep|ebep'],
    'BOE-A-2017-12902': ['ley', 8, 11, 'contratos|contractes|contratacion|contractacio|lcsp'],
    'BOE-A-2018-16673': ['lo', 5, 12, 'proteccion de datos|proteccio de dades|lopdgdd|derechos digitales|drets digitals']
  };
  var MESES = { enero: 1, gener: 1, febrero: 2, febrer: 2, marzo: 3, marc: 3, abril: 4, mayo: 5, maig: 5, junio: 6, juny: 6, julio: 7, juliol: 7, agosto: 8, agost: 8,
    septiembre: 9, setiembre: 9, setembre: 9, octubre: 10, noviembre: 11, novembre: 11, diciembre: 12, desembre: 12 };
  function tipoDeNombre(name) { var n = norm(name); return /^(?:lo|ley organica)\b|\(lo /.test(n) ? 'lo' : /\brdl\b|real decreto legislativo/.test(n) ? 'rdl' : /^(?:ley|llei)\b/.test(n) ? 'ley' : /^(?:rd|real decreto|reial decret)\b/.test(n) ? 'rd' : /^(?:decret legislatiu|decreto legislativo)\b/.test(n) ? 'dleg' : ''; }
  /* Identidad de las leyes que NO están en LEY_IDENT: se toma de `leyesInfo` del pack (schema 2, 24-nov-2026). Las tablas fijas mandan. */
  var DYN_IDENT = Object.create(null);
  function identOf(boeId) { return LEY_IDENT[boeId] || DYN_IDENT[boeId] || null; }
  function registerLeyesInfo(info) {
    DYN_IDENT = Object.create(null);
    if (!isObj(info)) return;
    Object.keys(info).forEach(function (k) {
      var v = info[k]; if (!isObj(v) || LEY_IDENT[k]) return;
      var tipo = v.tipo === 'ley-autonomica' ? 'ley' : v.tipo;
      if (['ley', 'lo', 'rdl', 'rd', 'dleg'].indexOf(tipo) < 0 || !(v.dia >= 1 && v.dia <= 31) || !(v.mes >= 1 && v.mes <= 12)) return;
      var pal = typeof v.palabras === 'string' ? v.palabras : '';
      try { new RegExp('(?:' + pal + ')'); } catch (e) { pal = ''; }
      DYN_IDENT[k] = [tipo, v.dia, v.mes, pal || '(?!)'];
    });
  }
  function tipoAntes(pre) {            // la norma que se nombra justo antes del número: «Llei», «Ley Orgánica», «Reial Decret Legislatiu», «Decret», «Orden»…
    var m = pre.match(/(ley organica|llei organica|\bl\s?o|real decreto legislativo|reial decret legislatiu|\brdl|real decreto ley|reial decret llei|real decreto|reial decret|decreto legislativo|decret legislatiu|decreto ley|decret llei|decreto|decret|\bley|\bllei|\borden|\bordre|reglamento|reglament|directiva|resolucion|resolucio|instruccion|instruccio|acuerdo|acord)\s*(?:n|no|num)?\s*$/);
    if (!m) return '';
    var w = m[1];
    if (/organica|^l\s?o$/.test(w)) return 'lo';
    if (w === 'rdl' || (/legislati/.test(w) && /real|reial/.test(w))) return 'rdl';
    if (/(?:decreto|decret) (?:ley|llei)$/.test(w)) return 'rdley';
    if (/legislati/.test(w)) return 'dleg';
    if (/^(?:real decreto|reial decret)$/.test(w)) return 'rd';   // «Real Decreto 1030/2006» (no «Decreto 39/2015» autonómico)
    if (/decret/.test(w)) return 'decreto';
    if (w === 'ley' || w === 'llei') return 'ley';
    return 'otra';                     // orden, reglamento, directiva, resolución, instrucción, acuerdo
  }
  /** ¿Las menciones POR NÚMERO de esta ley en el texto son de esta ley? (true si ninguna mención por número la contradice del todo) */
  function identidadLey(boeId, name, texto) {
    var nk = numKeyOfLey(name); if (!nk) return true;
    var id = identOf(boeId), tipoLey = id ? id[0] : tipoDeNombre(name);
    var t = ' ' + norm(texto).replace(/[^a-z0-9/.;: ]+/g, ' ').replace(/\s+/g, ' ') + ' ';
    t = t.replace(/\/(\d{2})\b(?!\d)/g, function (m, yy) { return '/' + (yy > 30 ? '19' : '20') + yy; });   // «39/15» → «39/2015»
    var p = nk.split('/'), re = new RegExp('(^|[^0-9])' + p[0] + '\\s*/\\s*' + p[1] + '(?![0-9])', 'g'), m, vistas = 0;
    while ((m = re.exec(t))) {
      vistas++;
      var pre = t.slice(Math.max(0, m.index - 40), m.index + m[1].length), post = t.slice(re.lastIndex, re.lastIndex + 160);
      var tipo = tipoAntes(pre), f = post.match(/^\s*(?:de|d)\s+(\d{1,2})\s+(?:de|d)\s+([a-z]+)/), mes = f && MESES[f[2]];
      // 1) La fecha manda: otro mes = otra norma (un día distinto con el mismo mes puede ser una errata); misma fecha = esta.
      if (id && mes) { if (mes !== id[2]) continue; if (+f[1] === id[1]) return true; }
      // 2) Un decreto, una orden o un reglamento nunca son una ley; «Ley Orgánica» y «Real Decreto Legislativo» deben coincidir.
      if (tipo === 'otra' || tipo === 'decreto' || tipo === 'rdley' || (tipo === 'dleg' && tipoLey !== 'rdl' && tipoLey !== 'dleg') || (tipo === 'rd' && tipoLey !== 'rd')) continue;
      if (tipoLey === 'dleg' && tipo && tipo !== 'dleg') continue;            // un «Decret legislatiu» solo es él mismo
      if (!tipo || !tipoLey || tipo === tipoLey || (tipo === 'dleg' && tipoLey === 'rdl')) return true;
      // 3) «Llei 3/2007, per a la igualtat…» (se omite «Orgànica»): vale si lo que sigue, hasta el punto, habla de esa ley.
      if (tipo === 'ley' && id && new RegExp('(?:^|[^a-z])(?:' + id[3] + ')(?![a-z])').test(post.split(/[.;:]/)[0])) return true;
    }
    return vistas === 0;
  }
  function lawIndex(ix) {            // alias normalizado → nombre exacto de la ley del pack (una sola vez por pack)
    if (ix.lawIdx) return ix.lawIdx;
    var idx = new Map(), names = new Set(), boeDe = new Map(), info = isObj(ix.pack.leyesInfo) ? ix.pack.leyesInfo : {}, extra = [];
    ix.pack.leyes.forEach(function (l) { names.add(l.ley); if (!boeDe.has(l.ley)) boeDe.set(l.ley, l.boeId); });
    names.forEach(function (name) {
      var n = norm(name), nk = numKeyOfLey(name), boe = boeDe.get(name) || '', inf = isObj(info[boe]) ? info[boe] : null;
      idx.set(n, name);
      if (/\bconstitucion\b/.test(n)) CE_ALIASES.forEach(function (a) { idx.set(a, name); });
      var acr = name.match(/\(([^)]*)\)/g) || [];
      acr.forEach(function (g) { var inner = norm(g.slice(1, -1)); if (inner && !/\d/.test(inner)) idx.set(inner, name); });
      // Alias fijos SOLO para las leyes de las tablas fijas (por su BOE, no por el número: otra norma puede tener el mismo «n/año»)
      // Dos normas con el mismo «n/año» (LO 3/2007 de igualdad y Llei 3/2007 de funció pública): ambas se buscan y la identidad decide
      if (nk) { if (idx.has(nk) && idx.get(nk) !== name) extra.push([nk, name]); else idx.set(nk, name); if (!boe || LEY_IDENT[boe]) (LAW_ALIASES[nk] || []).forEach(function (a) { idx.set(a, name); }); }
      if (inf && Array.isArray(inf.aliasTexto) && !LEY_IDENT[boe]) inf.aliasTexto.forEach(function (a) { var na = norm(a).replace(/[^a-z0-9/ ]+/g, ' ').replace(/\s+/g, ' ').trim(); if (na.length >= 4 && !idx.has(na)) idx.set(na, name); });
      var first = n.split(' ')[0]; if (first.length >= 6 && !/^(ley|real|decreto|llei|estatut|estatuto)$/.test(first) && !idx.has(first)) idx.set(first, name);
    });
    ix.lawIdx = idx; ix.lawNumExtra = extra; return idx;
  }
  function boeDeNombre(ix, name) {
    if (!ix.boeByName) { var m = new Map(); ix.pack.leyes.forEach(function (l) { if (l.boeId && !m.has(l.ley)) m.set(l.ley, l.boeId); }); ix.boeByName = m; }
    return ix.boeByName.get(name) || '';
  }
  /** ¿El TÍTULO de un tema nombra la Constitución Española? (17-nov-2026) Sí: «Constitución Española», «la Constitución», «a la seva
   *  Constitució», «art. 14 CE». No: «Reglamento (CE)», «Directiva 95/46/CE», «Constitución Europea», «la constitución del Jurado»,
   *  «Constitución y extinción del usufructo». Misma regla que OpoStudy (ai/opoai-study.js). Sin «\b» tras la «ó» (en JS no es letra). */
  function ceEnTitulo(t) {
    t = String(t || '');
    if (/constituci(?:ón|on|ó|o)\s+espa(?:ñ|ny|n)ola?(?![A-Za-zÀ-ÿ])/i.test(t)) return true;
    // «art. 14 CE», «arts. 103 y 106 CE», «art. 9.3 CE»; NO «artículo 14 de la Directiva 2009/16/CE» ni «art. 3 del Reglamento (CE)»
    var reArt = /\bart(?:s|[ií]culos?|icles?)?\.?\s*\d+(?:\.\d+)*([^.;:]{0,30}?)(?:^|[^\/A-Za-z])CE\b/g, ma;
    while ((ma = reArt.exec(t))) if (!/directiv|reglament|decisi|\d\s*\/\s*\d/i.test(ma[1])) return true;
    var re = /(?:(?:^|[^A-Za-zÀ-ÿ])(?:[Ll]a|[Aa] la|[Ee]n la|[Dd]e la|[Ss]egons la|[Ss]egún la|[Dd]ins la)\s+[Cc]onstituci(?:ón|on|ó|o)|[a-zà-ÿ,]\s+(?:seva\s+|su\s+)?Constituci(?:ón|on|ó|o))(?![A-Za-zÀ-ÿ])([^.;:]{0,40})/g, m;
    while ((m = re.exec(t))) {
      var after = m[1];
      if (/^\s*europe/i.test(after)) continue;
      if (/^\s+(?:de|del|dels|de la|de los|de las|de les|d['’])\s*[a-zà-ÿ]/i.test(after) && !/^\s+de\s+(?:1978|mil)\b/i.test(after)) continue;
      return true;
    }
    return false;
  }
  function lawsMentioned(ix, q) {     // → {names: [ley del pack…], aliases: [texto con el que se la nombró…], strong: ¿por número o nombre inequívoco?}
    var nq = ' ' + norm(q).replace(/[^a-z0-9/ ]+/g, ' ').replace(/\s+/g, ' ') + ' ', out = { names: [], aliases: [], byNumber: false }, idx = lawIndex(ix);
    var nqY = nq.replace(/\/(\d{2})\b(?!\d)/g, function (m, yy) { return '/' + (yy > 30 ? '19' : '20') + yy; });
    var pares = []; idx.forEach(function (name, alias) { pares.push([alias, name]); }); (ix.lawNumExtra || []).forEach(function (p) { pares.push(p); });
    pares.forEach(function (par) {
      var alias = par[0], name = par[1];
      if (alias.length < 2) return;
      var num = /\d\/\d/.test(alias);
      var hit = num ? new RegExp('(?:^|[^0-9])' + alias.replace('/', '\\s*/\\s*') + '(?:/|\\s|$)').test(nqY) : nq.indexOf(' ' + alias + ' ') >= 0;
      if (!hit) return;
      if (num && !identidadLey(boeDeNombre(ix, name), name, q)) return;   // otra norma con el mismo número («Llei 1/2007» del ruido ≠ Estatut)
      if (out.names.indexOf(name) < 0) out.names.push(name);
      out.aliases.push(alias); if (num || !WEAK_ALIAS[alias]) out.strong = true;
    });
    return out;
  }
  function articlesMentioned(q) {
    var req = Prompt && Prompt.needsSource(q);
    return req ? req.articulos.map(function(a){return a.split('.')[0];}) : [];
  }
  function artKeyOf(a) { return String(a == null ? '' : a).toLowerCase().replace(/[^a-z0-9]+/g, ''); }
  var FILLER = Object.create(null);   // palabras de «charla de alumno» que no aportan ninguna pista sobre la norma
  ('explicame explicar explica dime decir cuentame ayudame necesito quiero saber puedes podrias porfa porfavor hola gracias ejemplo ejemplos sencillo sencilla ' +
   'facil simple rapido breve resumen resume resumir manera forma cosa cosas tema temas pregunta duda dudas examen test oposicion oposiciones ' +
   'alguien quien cual cuales cuanto cuantos cuanta cuantas cuando donde como segun dice dicen significa significan consiste hay tiene tienen ' +
   'puede pueden debe deben ser son esta estan sera seran dan dado ' +
   'norma ley articulo articulos art arts artic').split(' ').forEach(function (w) { FILLER[stem(w)] = 1; FILLER[w] = 1; });

  var UNIT_MAX = 560;
  function splitUnits(texto) {        // apartados/lineas; las muy largas se parten por frases
    var units = [];
    String(texto).split('\n').forEach(function (line) {
      line = line.trim(); if (!line) return;
      if (line.length <= UNIT_MAX) { units.push(line); return; }
      var parts = line.replace(/([.;:])\s+/g, '$1\u0001').split('\u0001'), cur = '';   // (sin «lookbehind»: Safari < 16.4 no lo entiende)
      parts.forEach(function (pt) {
        if (cur && (cur.length + 1 + pt.length) > UNIT_MAX) { units.push(cur); cur = pt; } else cur = cur ? cur + ' ' + pt : pt;
      });
      if (cur) units.push(cur);
    });
    return units;
  }
  /* ── Índice por FRAGMENTOS (apartados) ──
   * Un artículo largo (el art. 21 de la Ley 39/2015 tiene 3.500 caracteres) diluye su puntuación y su dato clave («tres meses») está
   * en el apartado 3. Se indexa cada apartado/grupo de frases (~480 caracteres, con el título y el nº de artículo como contexto), el
   * artículo se puntúa por su MEJOR fragmento y al tutor se le entrega ese fragmento, no el principio del artículo. */
  var CHUNK_TARGET = 480;
  // Raíz «ligera» del castellano para el índice de fragmentos: iguales/igualdad → igual · administración/administrativo → administr ·
  // contestarme/contesta/contestación → contest. Solo se usa aquí (la búsqueda de searchLeyes sigue con su stem simple).
  var SUFFIXES = ['abilidades', 'abilidad', 'ibilidades', 'ibilidad', 'amientos', 'imientos', 'amiento', 'imiento', 'aciones', 'iciones', 'uciones', 'acion', 'icion', 'ucion', 'idades', 'idad', 'dad', 'ativos', 'ativas', 'ativo', 'ativa',
    'ivos', 'ivas', 'ivo', 'iva', 'ables', 'ibles', 'able', 'ible', 'mente', 'adores', 'adoras', 'ador', 'adora', 'antes', 'entes', 'ante', 'ente', 'ismo', 'ista', 'osos', 'osas', 'oso', 'osa',
    'icos', 'icas', 'ico', 'ica', 'ados', 'adas', 'ado', 'ada', 'idos', 'idas', 'ido', 'ida', 'ando', 'iendo', 'ales', 'al', 'ar', 'er', 'ir', 'an', 'en', 'as', 'es', 'os', 'a', 'e', 'o'];
  function lstem(w) {
    w = stem(w);
    var m = /^(.{3,}?(?:ar|er|ir))(?:me|te|se|lo|la|le|nos|os|los|las|les)$/.exec(w); if (m) w = m[1];   // contestarme → contestar
    for (var i = 0; i < SUFFIXES.length; i++) {
      var sf = SUFFIXES[i], minRoot = sf.length <= 2 && sf !== 'al' && sf !== 'ar' && sf !== 'er' && sf !== 'ir' ? 3 : 4;   // desinencias cortas (fija/fijen → fij) dejan raíces de 3
      if (w.length - sf.length >= minRoot && w.slice(-sf.length) === sf) return w.slice(0, -sf.length);
    }
    return w;
  }
  function ltokenize(text) { var m = norm(text).match(/[a-z0-9]+/g) || [], out = []; for (var i = 0; i < m.length; i++) if (!STOP[m[i]]) out.push(lstem(m[i])); return out; }
  var FILLER_L = Object.create(null); Object.keys(FILLER).forEach(function (w) { FILLER_L[lstem(w)] = 1; });
  function buildChunkIndex(leyes) {
    var chunks = [], byDoc = new Array(leyes.length), post = new Map(), docTerms = new Array(leyes.length), titles = new Array(leyes.length), sum = 0;
    leyes.forEach(function (l, d) {
      titles[d] = Object.create(null); ltokenize(l.titulo || '').forEach(function (t) { titles[d][t] = 1; });
      var head = ltokenize((l.ley || '') + ' ' + (l.articulo || '') + ' ' + (l.titulo || '')), units = splitUnits(l.texto), groups = [], g = '';
      units.forEach(function (u) { if (g && g.length + u.length + 1 > CHUNK_TARGET) { groups.push(g); g = u; } else g = g ? g + '\n' + u : u; });
      if (g || !groups.length) groups.push(g);
      byDoc[d] = []; var dterms = Object.create(null);
      groups.forEach(function (txt) {
        var ci = chunks.length, tf = new Map(), len = 0;
        ltokenize(txt).forEach(function (t) { tf.set(t, (tf.get(t) || 0) + 1); len++; dterms[t] = 1; });
        head.forEach(function (t) { tf.set(t, (tf.get(t) || 0) + 1); len++; dterms[t] = 1; });
        chunks.push({ d: d, text: txt, len: len }); byDoc[d].push(ci); sum += len;
        tf.forEach(function (c, t) { var q = post.get(t); if (!q) { q = { c: [], t: [] }; post.set(t, q); } q.c.push(ci); q.t.push(c); });
      });
      docTerms[d] = dterms;
    });
    return { titles: titles, chunks: chunks, byDoc: byDoc, post: post, docTerms: docTerms, avg: chunks.length ? sum / chunks.length : 1, n: chunks.length, vocab: null, roots: null };
  }

  /* Lenguaje de alumno → vocabulario jurídico (se AÑADEN términos a la búsqueda; no se quitan los de la pregunta). */
  var GLOSSARY = [
    [/\bno (?:han? |hayan? )?(?:previsto|fijado|establecido|senalado)[^.]{0,40}plazo|\bhasta cuando/, 'normas reguladoras procedimientos fijen plazo maximo'],
    [/\bcontratos? menor(?:es)?\b/, 'contratos menores expediente tramitacion'],
    [/\b(?:no (?:dice|fija|establece|indica|senala)\w* (?:nada )?(?:la )?(?:norma|regulacion)|(?:norma|regulacion|procedimiento)\w* (?:no (?:lo )?(?:dice|fija|establece|indica|senala)))/, 'normas reguladoras procedimientos no fijen plazo maximo'],
    [/\bmunicipios?\b/, 'municipio entidad basica organizacion territorial personalidad juridica autonomia'],
    [/\binteresados?\b/, 'concepto interesados derechos intereses legitimos titulares colectivos'],
    [/\binformacion[^.]{0,70}(?:ciudadano|papel)|\b(?:entrega|pide)\w*[^.]{0,50}informacion/, 'formalizacion acceso informacion electronica'],
    [/\binformacion publica\b/, 'formalizacion acceso informacion transparencia'],
    [/\balzada\b/, 'recurso alzada interposicion resolucion'],
    [/\bno (?:dice|fija|establece|marca|indica|habla|menciona)\w* (?:nada )?(?:\w+ ){0,2}plazo|\bsin plazo|\bplazo (?:no )?(?:fijado|establecido|previsto)|\bsi no hay plazo/, 'normas reguladoras fijen plazo maximo'],
    [/\b(?:no )?(?:me )?(?:contest|respond|resuelv|dan respuesta|dice nada)\w*|\bsin respuesta|\bsilencio\b/, 'silencio administrativo vencimiento plazo maximo resolucion expresa estimada desestimada'],
    [/\bcuant(?:o|a|os|as) (?:tiempo|plazo|dias|meses|tarda)|\ben cuanto tiempo|\bcuanto tard|\bplazo\b/, 'plazo maximo'],
    [/\bsabado|\bdomingo|\bfestivo|\bferiado|\bdias habiles|\bdias naturales/, 'inhabiles habiles computo plazos dias'],
    [/\bdeniegan|\bdenegar|\brechaz\w*|\bme dicen que no/, 'desestimar denegar desestimacion'],
    [/\barregl\w*|\bcorreg\w*|\bdefecto\w*|\bincomplet\w*|\bfaltan documentos|\bfalta documentaci/, 'subsanacion subsanar mejora solicitud requerir'],
    [/\brecurrir|\bimpugn\w*|\bapelar|\breclamar/, 'recurso impugnar interposicion'],
    [/\bmulta\w*|\bsancion\w*|\bcastigo\w*/, 'sancion infraccion sancionador'],
    [/\bcobr\w*|\bsueldo\w*|\bsalario\w*|\bnomina\w*|\bpaga extra/, 'retribuciones retribucion'],
    [/\bvacacion\w*|\bpermiso\w*|\blicencia\w*|\bdias libres/, 'vacaciones permisos licencias'],
    [/\bfuncionari\w*|\bempleado\w* publico\w*|\bpersonal de la administracion/, 'empleados publicos funcionarios'],
    [/\bayuntamiento\w*|\bconcejal\w*|\balcalde\w*|\bpleno municipal/, 'municipio entidad local corporacion alcalde'],
    [/\b(?:he )?present(?:ar|ado) (?:una )?(?:solicitud|instancia|escrito)|\binstancia\b|\bpedir algo|\bhacer una peticion/, 'solicitud iniciacion interesado'],
    [/\bnotifica\w*|\bme avisan|\bcarta certificada|\bcomunican/, 'notificacion notificar'],
    [/\bdatos personales|\bprivacidad|\bproteccion de datos|\bmenor\w* de edad/, 'proteccion datos personales consentimiento'],
    [/\bigualdad|\bdiscrimina\w*|\bhombres y mujeres|\bmujeres y hombres/, 'igualdad trato discriminacion mujeres hombres'],
    [/\bpresupuesto\w*|\bgasto publico|\bdinero publico/, 'presupuestos presupuestario ejercicio credito'],
    [/\bgobierno central|\bconsejo de ministros|\bministr\w*/, 'gobierno consejo ministros'],
    [/\bcarrera profesional|\bascender|\bpromocion interna|\bpromocionar/, 'carrera promocion'],
    [/\bexamen\w* de acceso|\bprocesos? selectivos?|\boposicion(?:es)? libre|\bconcurso oposicion/, 'acceso proceso selectivo merito capacidad']
  ];
  function glossaryTerms(nq) {      // → {terms, fired, explained: {raíz-de-la-palabra-de-la-pregunta → [términos jurídicos que la explican]}}
    var out = [], fired = false, explained = Object.create(null);
    GLOSSARY.forEach(function (g) {
      var re = new RegExp(g[0].source, 'g'), m, alts = null, n = 0;
      while ((m = re.exec(nq)) && n++ < 6) {
        fired = true; if (!alts) alts = ltokenize(g[1]);
        ltokenize(m[0]).forEach(function (t) { (explained[t] || (explained[t] = [])).push.apply(explained[t], alts); });
        if (m[0] === '') re.lastIndex++;
      }
      if (alts) alts.forEach(function (t) { out.push(t); });
    });
    return { terms: out, fired: fired, explained: explained };
  }
  function chunkTerms(CI, qTok, extraTok) {     // término → peso (exacto 1 · glosario .7 · prefijo .5 · misma raíz .4)
    if (!CI.vocab) {
      CI.vocab = Array.from(CI.post.keys()); CI.roots = new Map();
      CI.vocab.forEach(function (v) { if (v.length >= 6) { var r = v.slice(0, 6), a = CI.roots.get(r); if (!a) { a = []; CI.roots.set(r, a); } a.push(v); } });
    }
    var w = new Map();
    function add(t, x) { if (x > (w.get(t) || 0)) w.set(t, x); }
    function expand(t, base) {
      if (CI.post.has(t)) add(t, base);
      if (t.length >= 4) { var n = 0; for (var i = 0; i < CI.vocab.length && n < 12; i++) { var v = CI.vocab[i]; if (v !== t && v.indexOf(t) === 0) { add(v, base * 0.5); n++; } } }
      if (t.length >= 6) { var rs = CI.roots.get(t.slice(0, 6)); if (rs) rs.slice(0, 12).forEach(function (v) { add(v, base * 0.4); }); }
    }
    qTok.forEach(function (t) { expand(t, 1); });
    extraTok.forEach(function (t) { expand(t, 0.7); });
    return w;
  }
  function chunkScores(CI, terms) {
    var scores = new Map(), k1 = 1.2, b = 0.5;
    terms.forEach(function (x, t) {
      var q = CI.post.get(t); if (!q) return;
      var df = q.c.length, idf = Math.log(1 + (CI.n - df + 0.5) / (df + 0.5));
      for (var j = 0; j < q.c.length; j++) { var c = q.c[j], tf = q.t[j]; scores.set(c, (scores.get(c) || 0) + x * idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * CI.chunks[c].len / CI.avg))); }
    });
    return scores;
  }
  /** Texto a entregar de un artículo: todo si cabe; si no, sus fragmentos más relevantes (+ el arranque) en su orden, con […] donde se omite algo. */
  function windowFor(CI, d, scores, texto, maxChars) {
    if (texto.length <= maxChars) return texto;
    var ids = CI.byDoc[d], MARK = '[…]', order = ids.slice().sort(function (x, y) { return (scores.get(y) || 0) - (scores.get(x) || 0) || x - y; });
    var chosen = Object.create(null), used = 0, n = 0;
    function fits(c) { return used + CI.chunks[c].text.length + 1 + (MARK.length + 1) * 2 <= maxChars; }
    var bestSc = scores.get(order[0]) || 0;
    order.forEach(function (c) {
      var sc = scores.get(c) || 0;
      if (!n && !fits(c)) { chosen[c] = 1; used += CI.chunks[c].text.length + 1; n++; return; }          // el mejor fragmento entra siempre (aunque sea largo)
      if (sc > 0 && sc >= bestSc * 0.4 && fits(c)) { chosen[c] = 1; used += CI.chunks[c].text.length + 1; n++; }   // los demás, solo si son relevantes de verdad
    });
    if (!n) { chosen[ids[0]] = 1; n = 1; }
    if (!chosen[ids[0]] && fits(ids[0])) chosen[ids[0]] = 1;           // el arranque del artículo da contexto si todavía cabe
    var out = [], prev = -2;
    ids.forEach(function (c, pos) { if (!chosen[c]) return; if (pos !== prev + 1) out.push(MARK); out.push(CI.chunks[c].text); prev = pos; });
    if (prev < ids.length - 1) out.push(MARK);
    var res = out.join('\n');
    return res.length > maxChars ? res.slice(0, maxChars - 4).replace(/\s+\S*$/, '') + ' […]' : res;
  }

  /** Umbrales de relevancia (calibrados con ai/eval/golden.json sobre el pack real; ver docs/informe-agente-ia-2026-11-06.md). */
  var REL = { minCover: 0.33, ratio: 0.5 };

  /* ───────────────────────── Instancia ───────────────────────── */
  function create(options) {
    var cfg = { manifestUrl: DEFAULT_MANIFEST, baseUrl: '', now: function () { return Date.now(); }, fetch: null, storage: null, indexedDB: undefined,
      locks: undefined, random: Math.random, sha: null, progressMs: 60,
      // Fase 2 (24-nov-2026): manifiesto publicado en Internet + el que va DENTRO de la app como respaldo sin conexión; revisión cada `checkEveryMs`
      fallbackManifestUrl: '', checkEveryMs: MONTH_MS };
    var storage = null, initP = null, cur = null, job = null, manifestCache = null;
    var st = emptyState(), ui = { busy: null, lastError: null, ready: false }, listeners = [];

    function emptyState() { return { ccaa: '', nombre: '', version: '', sha256: '', bytes: 0, installedAt: 0, lastCheckAt: 0, updatedAt: '', counts: null, cobertura: null, descartadas: null, fixture: false, leyes: null }; }
    function getState() {
      var o = {}; Object.keys(st).forEach(function (k) { o[k] = st[k]; });
      o.installed = !!st.ccaa;
      o.status = ui.busy ? (ui.busy.kind === 'update' ? 'updating' : 'installing') : (st.ccaa ? 'ready' : 'none');
      o.busy = ui.busy ? Object.assign({}, ui.busy) : null;
      o.lastError = ui.lastError ? Object.assign({}, ui.lastError) : null;
      o.storage = storage ? storage.kind : 'memory';
      o.ready = ui.ready;
      return o;
    }
    function emit() { var s = getState(); listeners.slice().forEach(function (f) { try { f(s); } catch (e) { /* un oyente roto no rompe a los demás */ } }); }
    function onState(fn) { if (typeof fn !== 'function') return noop; listeners.push(fn); return function () { var i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }; }

    function configure(o) {
      o = o || {};
      ['manifestUrl', 'baseUrl', 'now', 'fetch', 'random', 'locks', 'sha', 'progressMs', 'fallbackManifestUrl', 'checkEveryMs'].forEach(function (k) { if (o[k] !== undefined) cfg[k] = o[k]; });
      if (o.storage !== undefined || o.indexedDB !== undefined) {
        if (o.storage !== undefined) cfg.storage = o.storage;
        if (o.indexedDB !== undefined) cfg.indexedDB = o.indexedDB;
        if (!job) { initP = null; cur = null; st = emptyState(); ui.ready = false; }  // otro almacén ⇒ se vuelve a leer
      }
      manifestCache = null;
      return api;
    }
    function nowMs() { var n = Number(cfg.now()); return isFinite(n) ? n : Date.now(); }

    /* ── red ── */
    function baseHref() {
      if (cfg.baseUrl) return cfg.baseUrl;
      if (G.document && G.document.baseURI) return G.document.baseURI;
      if (G.location && G.location.href) return G.location.href;
      return 'http://localhost/';
    }
    function resolveUrl(u) { try { return new URL(String(u), baseHref()).href; } catch (e) { return null; } }
    // Datos DENTRO de la app nativa (tauri://localhost/…, file:…): se leen sin Internet, así que «sin conexión» no los bloquea (17-nov-2026).
    function isAppLocal(u) { return typeof u === 'string' && /^[a-z][a-z0-9+.-]*:/i.test(u) && !/^https?:/i.test(u); }
    async function doFetch(url, signal) {
      var f = cfg.fetch || G.fetch; if (typeof f !== 'function') throw perr('offline', 'sin fetch');
      if (!isAppLocal(url) && G.navigator && G.navigator.onLine === false) throw perr('offline', 'navigator.onLine=false');
      try { return await f.call(G, url, { signal: signal, cache: 'no-store', credentials: 'omit' }); }
      catch (e) { if ((signal && signal.aborted) || (e && e.name === 'AbortError')) throw perr('aborted'); throw perr('offline', e && e.message); }
    }
    /* La raíz de un sitio de datos es donde está «packs/manifest.json»: las URL de los packs son relativas a ella (contrato §2). */
    function siteRootOf(manifestAbs) { var m = String(manifestAbs).match(/^(.*\/)packs\/manifest\.json(?:[?#].*)?$/); return m ? m[1] : baseHref(); }
    async function fetchManifest(o) {
      o = o || {};
      if (!o.force && manifestCache) { var age = nowMs() - manifestCache.at; if (age >= 0 && age < 60000) return manifestCache.data; }
      var primary = resolveUrl(cfg.manifestUrl), fallback = cfg.fallbackManifestUrl ? resolveUrl(cfg.fallbackManifestUrl) : null;
      if (!primary) throw perr('manifest', 'url');
      if (!fallback || fallback === primary) return fetchManifestFrom(primary, o);
      try { return await fetchManifestFrom(primary, o); }
      catch (e) {                                                  // sin Internet o el servidor falla: los datos que van dentro de la app
        if (e && (e.code === 'aborted' || e.code === 'schema_newer')) throw e;
        return fetchManifestFrom(fallback, o);
      }
    }
    async function fetchManifestFrom(url, o) {
      var res = await doFetch(url, o.signal);
      if (!res.ok) throw perr(res.status === 404 ? 'not_published' : 'http', res.status);   // sin manifiesto = todavía no hay nada publicado
      var raw; try {
        var md = await readResponse(res, o.signal, 256 * 1024, noop, 0);
        raw = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(md.bytes));
      } catch (e) { if (o.signal && o.signal.aborted) throw perr('aborted'); throw perr('manifest', 'json'); }
      if (!isObj(raw)) throw perr('manifest', 'raíz');
      if (typeof raw.schema === 'number' && raw.schema > SCHEMA) throw perr('schema_newer');
      if ((raw.schema !== 1 && raw.schema !== 2) || !Array.isArray(raw.packs)) throw perr('manifest', 'schema/packs');
      var base = new URL(baseHref()), packs = [], leyes = [], root = siteRootOf(url);
      raw.packs.forEach(function (p) {
        if (!isObj(p) || !str(p.version) || !str(p.url) || !/^[0-9a-f]{64}$/i.test(String(p.sha256 || ''))) return;
        var abs; try { abs = new URL(String(p.url), root).href; } catch (e) { abs = null; } if (!abs) return;
        var pu = new URL(abs); if (!(pu.protocol === 'https:' || pu.protocol === base.protocol)) return;   // nunca http si la página es https, ni esquemas raros
        // Seguridad (auditoría 1-dic-2026, M-3): los packs solo del MISMO sitio que el manifiesto (un manifiesto no puede mandar a otro dominio)
        try { if (pu.origin !== new URL(url).origin) return; } catch (e) { return; }
        if (p.tipo === 'leyes') {                                    // pack común de leyes (schema 2)
          if (str(p.id)) leyes.push({ tipo: 'leyes', id: p.id, nombre: str(p.nombre) ? p.nombre : p.id, version: p.version, url: p.url, absUrl: abs,
            bytes: Number(p.bytes) > 0 ? Number(p.bytes) : 0, sha256: String(p.sha256).toLowerCase(), updatedAt: str(p.updatedAt) ? p.updatedAt : '', counts: isObj(p.counts) ? p.counts : null });
          return;
        }
        if (p.tipo !== undefined || !str(p.ccaa)) return;
        var lc = isObj(p.leyesComunes) && str(p.leyesComunes.id) && str(p.leyesComunes.version) ? { id: p.leyesComunes.id, version: p.leyesComunes.version } : null;
        packs.push({ ccaa: p.ccaa, nombre: str(p.nombre) ? p.nombre : p.ccaa, version: p.version, url: p.url, absUrl: abs, bytes: Number(p.bytes) > 0 ? Number(p.bytes) : 0,
          sha256: String(p.sha256).toLowerCase(), updatedAt: str(p.updatedAt) ? p.updatedAt : '', counts: isObj(p.counts) ? p.counts : null, cobertura: isObj(p.cobertura) ? p.cobertura : null,
          leyesComunes: lc });
      });
      var data = { schema: SCHEMA, generatedAt: raw.generatedAt || '', packs: packs, leyes: leyes, source: url };
      manifestCache = { at: nowMs(), data: data };
      return data;
    }
    async function download(entry, signal, onBytes, maxBytes) {
      var max = maxBytes || MAX_PACK_BYTES;
      var res = await doFetch(entry.absUrl, signal);
      if (!res.ok) throw perr('http', res.status);
      var total = entry.bytes > 0 ? entry.bytes : (Number(res.headers && res.headers.get && res.headers.get('content-length')) || 0);
      if (total > max) throw perr('too_big', total);
      return readResponse(res, signal, max, onBytes, total);
    }
    async function readResponse(res, signal, maxBytes, onBytes, total) {
      if (Number(res.headers && res.headers.get('content-length')) > maxBytes) { if (res.body) await res.body.cancel().catch(noop); throw perr('too_big'); }
      var chunks = [], received = 0, bytes;
      if (res.body && typeof res.body.getReader === 'function') {
        var rd = res.body.getReader(), fin = false;
        try {
          for (;;) {
            var r;
            try { r = await rd.read(); } catch (e) { if (signal && signal.aborted) throw perr('aborted'); throw perr('truncated', e && e.message); }
            if (r.done) { fin = true; break; }
            chunks.push(r.value); received += r.value.length;
            if (received > maxBytes) throw perr('too_big', received);
            onBytes(received, total);
            if (signal && signal.aborted) throw perr('aborted');
          }
        } finally { if (!fin) { try { var cp = rd.cancel(); if (cp && cp.catch) cp.catch(noop); } catch (e) { /* nada */ } } }
        bytes = new Uint8Array(received); var off = 0; for (var i = 0; i < chunks.length; i++) { bytes.set(chunks[i], off); off += chunks[i].length; }
      } else {
        try { bytes = new Uint8Array(await res.arrayBuffer()); } catch (e) { if (signal && signal.aborted) throw perr('aborted'); throw perr('truncated', e && e.message); }
        received = bytes.length; if (received > maxBytes) throw perr('too_big', received);
        onBytes(received, total);
      }
      chunks = null;
      return { bytes: bytes, received: received };
    }

    /* ── trabajos (instalación / actualización) ── */
    var STEP_RANGE = { connecting: [0, 4], downloading: [4, 80], verifying: [80, 90], saving: [90, 98], done: [100, 100] };
    function overall(step, pct) { var r = STEP_RANGE[step] || [0, 0]; return Math.round(r[0] + (r[1] - r[0]) * Math.max(0, Math.min(100, pct)) / 100); }
    function busyView(j) { return { kind: j.kind, ccaa: j.ccaa, step: j.step, pct: j.pct, overall: j.overall, received: j.received, total: j.total, version: j.entry ? j.entry.version : '' }; }
    function report(j, force) {
      j.overall = overall(j.step, j.pct);
      var t = Date.now();
      if (!force && j.step === 'downloading' && t - j.lastEmit < cfg.progressMs && j.pct < 100) return;
      j.lastEmit = t;
      var view = busyView(j);
      if (job === j) ui.busy = view;
      j.subs.forEach(function (s) { if (s.onProgress) { try { s.onProgress(Object.assign({}, view)); } catch (e) { /* nada */ } } });
      emit();
    }
    function setStep(j, step, pct) { j.step = step; j.pct = pct || 0; report(j, true); }
    function attach(j, o) {
      o = o || {};
      j.subs.push({ onProgress: typeof o.onProgress === 'function' ? o.onProgress : null });
      if (o.signal) { if (o.signal.aborted) j.ctrl.abort(); else if (o.signal.addEventListener) o.signal.addEventListener('abort', function () { j.ctrl.abort(); }, { once: true }); }
    }
    function newJob(kind, ccaa, o) {
      var j = { kind: kind, ccaa: ccaa, ctrl: newAbort(), step: 'connecting', pct: 0, overall: 0, received: 0, total: 0, entry: (o && o.entry) || null, subs: [], lastEmit: 0, promise: null };
      attach(j, o); return j;
    }
    function runWithLock(fn) {
      var locks = cfg.locks !== undefined ? cfg.locks : (G.navigator && G.navigator.locks);
      if (!locks || typeof locks.request !== 'function') return fn();
      return new Promise(function (resolve, reject) {
        var p;
        try { p = locks.request(LOCK_NAME, { ifAvailable: true }, function (lock) { if (!lock) throw perr('busy'); return fn(); }); } catch (e) { return reject(e); }
        p.then(resolve, reject);
      });
    }
    async function runJob(j) {
      var sig = j.ctrl.signal;
      function check() { if (sig.aborted) throw perr('aborted'); }
      check();
      if (j.kind === 'update') {
        var saved = await storage.get('meta','state');
        if (!sameState(saved, st)) throw perr('aborted', 'otra pestaña cambió el pack');
      }
      setStep(j, 'connecting', 0);
      var entry = j.entry;
      if (!entry) {
        var man = await fetchManifest({ force: true, signal: sig }); check();
        for (var i = 0; i < man.packs.length; i++) if (man.packs[i].ccaa === j.ccaa) { entry = man.packs[i]; break; }
        if (!entry) throw perr('not_published', j.ccaa);
        j.entry = entry;
      }
      if (entry.bytes > MAX_PACK_BYTES) throw perr('too_big', entry.bytes);
      // Schema 2: ¿hace falta además el pack común de leyes? Lo anuncia el manifiesto; si ya está guardado (misma huella), se reutiliza.
      async function lawsEntryFor(lc) {
        function find(m) { var arr = (m && m.leyes) || []; for (var k = 0; k < arr.length; k++) if (arr[k].id === lc.id) return arr[k]; return null; }
        var e = find(manifestCache ? manifestCache.data : null);
        if (!e) { e = find(await fetchManifest({ force: true, signal: sig })); check(); }
        if (!e) throw perr('not_published', lc.id);
        if (cmpVersion(e.version, lc.version) < 0) throw perr('mismatch', 'leyes ' + e.version + ' < ' + lc.version);
        if (e.bytes > MAX_LEYES_BYTES) throw perr('too_big', e.bytes);
        return e;
      }
      function reusable(e) { return !!(e && isObj(st.leyes) && st.leyes.id === e.id && st.leyes.sha256 === e.sha256); }
      async function downloadLaws(e, base0) {
        var r = await download(e, sig, function (rec) { j.received = base0 + rec; j.pct = j.total ? Math.min(100, Math.floor((base0 + rec) * 100 / j.total)) : 0; report(j, false); }, MAX_LEYES_BYTES);
        check();
        if (e.bytes && r.received < e.bytes) throw perr('truncated', r.received + '/' + e.bytes);
        if (e.bytes && r.received > e.bytes) throw perr('sha', 'más bytes de los anunciados (leyes)');
        return r;
      }
      var lawsEntry = entry.leyesComunes ? await lawsEntryFor(entry.leyesComunes) : null; check();
      var dl = null, needDl = !!(lawsEntry && !reusable(lawsEntry));
      j.total = (entry.bytes || 0) + (needDl ? (lawsEntry.bytes || 0) : 0);
      setStep(j, 'downloading', 0);
      var d = await download(entry, sig, function (rec, tot) { j.received = rec; if (tot && !needDl) j.total = tot; j.pct = j.total ? Math.min(100, Math.floor(rec * 100 / j.total)) : 0; report(j, false); });
      check();
      if (entry.bytes && d.received < entry.bytes) throw perr('truncated', d.received + '/' + entry.bytes);
      if (entry.bytes && d.received > entry.bytes) throw perr('sha', 'más bytes de los anunciados');
      if (needDl) dl = await downloadLaws(lawsEntry, d.received);   // las dos descargas seguidas: la barra de progreso no retrocede
      j.pct = 100; setStep(j, 'verifying', 0); await yieldUI(); check();
      var hex = await (cfg.sha ? cfg.sha(d.bytes) : sha256Hex(d.bytes)); check();
      if (String(hex).toLowerCase() !== entry.sha256) throw perr('sha');
      var text, raw;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(d.bytes); } catch (e) { throw perr('parse', 'utf-8'); }
      d.bytes = null;
      try { raw = JSON.parse(text); } catch (e) { throw perr('parse', 'json'); }
      text = null;
      var lc = needsLaws(raw), lawsRaw = null, lawsNew = false, lawsBytes = 0;
      if (lc) {
        if (!lawsEntry || lawsEntry.id !== lc.id || cmpVersion(lawsEntry.version, lc.version) < 0) { lawsEntry = await lawsEntryFor(lc); dl = null; check(); }
        if (!dl && reusable(lawsEntry)) { lawsRaw = await storage.get('pack', 'leyes'); check(); }
        if (!dl && !isObj(lawsRaw)) { lawsRaw = null; dl = await downloadLaws(lawsEntry, j.received || 0); }
        if (dl) {
          var lhex = await (cfg.sha ? cfg.sha(dl.bytes) : sha256Hex(dl.bytes)); check();
          if (String(lhex).toLowerCase() !== lawsEntry.sha256) throw perr('sha', 'leyes');
          var ltext;
          try { ltext = new TextDecoder('utf-8', { fatal: true }).decode(dl.bytes); } catch (e) { throw perr('parse', 'utf-8 (leyes)'); }
          dl.bytes = null;
          try { lawsRaw = JSON.parse(ltext); } catch (e) { throw perr('parse', 'json (leyes)'); }
          ltext = null; lawsNew = true; lawsBytes = dl.received;
        } else lawsBytes = Number(st.leyes && st.leyes.bytes) || 0;
        var vl = validateLeyesPack(lawsRaw, { id: lc.id });
        if (!vl.ok) throw perr(vl.code, vl.why);
        if (cmpVersion(vl.pack.version, lc.version) < 0) throw perr('mismatch', 'leyes');
        lawsRaw = vl.pack;
      }
      j.pct = 50; report(j, true); await yieldUI(); check();
      var v = validatePack(lawsRaw ? mergeLaws(raw, lawsRaw) : raw, { ccaa: j.ccaa, version: entry.version });
      if (!v.ok) throw perr(v.code, v.why);
      var stored = lawsRaw ? raw : v.pack;     // schema 2: la comunidad se guarda tal cual y las leyes comunes aparte (se juntan al abrir)
      raw = null;
      var built = buildIndex(v.pack);
      if (j.kind === 'update' && st.ccaa !== j.ccaa) throw perr('aborted');   // mientras se descargaba, el alumno cambió de comunidad
      check();
      setStep(j, 'saving', 0); await yieldUI(); check();
      var now = nowMs();
      var ns = { ccaa: v.pack.ccaa, nombre: str(entry.nombre) ? entry.nombre : (str(v.pack.nombre) ? v.pack.nombre : j.ccaa), version: v.pack.version, sha256: entry.sha256,
        bytes: d.received, installedAt: now, lastCheckAt: now, updatedAt: entry.updatedAt || String(v.pack.generatedAt || '').slice(0, 10), counts: countsOf(v.pack),
        cobertura: entry.cobertura || null, descartadas: v.dropped ? v.drops : null, fixture: v.pack.fixture === true,
        leyes: lawsRaw ? { id: lawsRaw.id, nombre: lawsRaw.nombre, version: lawsRaw.version, sha256: lawsEntry.sha256, bytes: lawsBytes, articulos: lawsRaw.leyes.length } : null };
      var ops = [{ op: 'put', store: 'pack', key: 'current', value: stored }];
      if (lawsRaw && lawsNew) ops.push({ op: 'put', store: 'pack', key: 'leyes', value: lawsRaw });
      if (!lawsRaw) ops.push({ op: 'del', store: 'pack', key: 'leyes' });
      ops.push({ op: 'put', store: 'meta', key: 'state', value: ns });
      try {
        await storage.commit(ops, j.kind === 'update' ? st : undefined);
      } catch (e) { if (e && e.code === 'aborted') throw e; throw perr(isQuota(e) ? 'quota' : 'storage', e && (e.message || e.name)); }
      cur = built; st = ns; ui.lastError = null; manifestCache = null;
      j.pct = 100; setStep(j, 'done', 100);
      try { if (G.navigator && G.navigator.storage && G.navigator.storage.persist) { var pp = G.navigator.storage.persist(); if (pp && pp.catch) pp.catch(noop); } } catch (e) { /* mejor esfuerzo: pide que el sistema no purgue los datos */ }
      return getState();
    }
    function launch(j, after) {
      job = j; ui.busy = busyView(j); emit();
      j.promise = (after ? after.catch(noop) : Promise.resolve()).then(function () {
        if (j.ctrl.signal.aborted) throw perr('aborted');
        return runWithLock(function () { return runJob(j); });
      }).then(function (s) { return s; }, function (e) {
        var pe = (e && e.name === 'PackError') ? e : perr('storage', e && (e.message || String(e)));
        if (pe.code !== 'aborted') ui.lastError = { code: pe.code, message: pe.userMsg, at: nowMs(), ccaa: j.ccaa, kind: j.kind };
        throw pe;
      }).then(function () { fin(j); return getState(); }, function (e) { fin(j); throw e; });
      j.promise.catch(noop);                                  // evita "unhandled rejection" cuando nadie escucha (p. ej. job abortado en cadena)
      return j;
    }
    function fin(j) { if (job === j) job = null; ui.busy = job ? busyView(job) : null; emit(); }

    function install(ccaa, o) {
      o = o || {};
      ccaa = String(ccaa == null ? '' : ccaa);
      if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(ccaa)) return Promise.reject(perr('bad_ccaa'));
      return ensureInit().then(function () {
        if (job && job.ccaa === ccaa) { attach(job, o); return job.promise; }   // dos instalaciones a la vez de la misma comunidad: comparten descarga
        var prev = job, j = newJob('install', ccaa, o);
        launch(j, prev ? (prev.ctrl.abort(), prev.promise) : null);              // otra comunidad: gana la última elección (se cancela la anterior)
        return j.promise;
      });
    }
    function cancel() { if (job) job.ctrl.abort(); }

    /* ── estado persistido ── */
    function needsMonthlyCheck() {
      if (!st.ccaa) return false;
      var last = Number(st.lastCheckAt), n = nowMs();
      if (!isFinite(last) || last <= 0) return true;
      if (last > n) return true;                                // el reloj se ha retrasado: no se queda sin revisar durante meses
      return n - last >= (Number(cfg.checkEveryMs) > 0 ? Number(cfg.checkEveryMs) : MONTH_MS);
    }
    async function touchChecked() {
      var before=st;
      try { await runWithLock(async function(){
        var saved=await storage.get('meta','state');
        if (job || st!==before || !sameState(saved,before)) return;
        var next=Object.assign({},before,{lastCheckAt:nowMs()});
        await storage.commit([{op:'put',store:'meta',key:'state',value:next}], before);
        if (st===before) st=next;
      }); } catch(e) { /* sin anotación se reintenta; nunca se pisa el estado de otra instalación */ }
      emit();
    }
    async function checkForUpdate(o) {
      o = o || {};
      await ensureInit();
      if (!st.ccaa) return { checked: false, updated: false, reason: 'no_pack' };
      if (job) return { checked: false, updated: false, reason: 'busy' };
      if (!o.force && !needsMonthlyCheck()) return { checked: false, updated: false, reason: 'not_due' };
      // `local`: el manifiesto y los packs van dentro de la app nativa (se leen sin Internet)
      var hayLocal = isAppLocal(resolveUrl(cfg.manifestUrl)) || (cfg.fallbackManifestUrl && isAppLocal(resolveUrl(cfg.fallbackManifestUrl)));
      if (!o.local && !hayLocal && G.navigator && G.navigator.onLine === false) return { checked: false, updated: false, reason: 'offline' };
      var man, ccaa = st.ccaa;
      try { man = await fetchManifest({ force: true, signal: o.signal }); }
      catch (e) { return { checked: false, updated: false, reason: e.code === 'offline' ? 'offline' : (e.code === 'aborted' ? 'aborted' : 'error'), error: e }; }
      if (job) return { checked: false, updated: false, reason: 'busy' };
      if (st.ccaa !== ccaa) return { checked: false, updated: false, reason: 'changed' };
      var entry = null; for (var i = 0; i < man.packs.length; i++) if (man.packs[i].ccaa === ccaa) { entry = man.packs[i]; break; }
      if (!entry) { await touchChecked(); return { checked: true, updated: false, reason: 'not_listed' }; }
      var c = cmpVersion(entry.version, st.version), le = null;
      if (isObj(st.leyes) && st.leyes.id) for (var k = 0; k < (man.leyes || []).length; k++) if (man.leyes[k].id === st.leyes.id) { le = man.leyes[k]; break; }
      // Schema 2: también hay que actualizar si solo cambió el pack común de leyes (se reformó una ley)
      var lawsChanged = !!(le && le.sha256 !== st.leyes.sha256 && cmpVersion(le.version, st.leyes.version) >= 0);
      if (c < 0 || !(c > 0 || (c === 0 && entry.sha256 !== st.sha256) || lawsChanged)) {
        await touchChecked();
        return { checked: true, updated: false, reason: c < 0 ? 'older_ignored' : 'up_to_date', version: st.version };
      }
      var from = st.version;
      try { var j = newJob('update', ccaa, { entry: entry, onProgress: o.onProgress, signal: o.signal }); launch(j, null); await j.promise; }
      catch (e) { return { checked: true, updated: false, reason: e.code === 'aborted' ? 'aborted' : 'error', error: e, from: from, to: entry.version }; }
      return { checked: true, updated: true, from: from, to: entry.version };
    }
    async function uninstall() {
      await ensureInit();
      if (job) { job.ctrl.abort(); try { await job.promise; } catch (e) { /* abortado */ } }
      try { await storage.commit([{ op: 'del', store: 'pack', key: 'current' }, { op: 'del', store: 'pack', key: 'leyes' }, { op: 'del', store: 'meta', key: 'state' }]); }
      catch (e) { throw perr('storage', e && e.message); }
      cur = null; st = emptyState(); ui.lastError = null; manifestCache = null; emit();
      return getState();
    }

    /* ── arranque ── */
    function pickStorage() {
      if (cfg.storage) return cfg.storage;
      var idb = cfg.indexedDB !== undefined ? cfg.indexedDB : G.indexedDB;
      return idb ? idbStorage(idb) : memoryStorage();
    }
    function ensureInit() { if (!initP) initP = doInit(); return initP; }
    async function doInit() {
      storage = pickStorage();
      var s, p, lp;
      try {
        if (storage.readCurrent) { var saved = await storage.readCurrent(); s=saved.state; p=saved.pack; lp=saved.leyes; }
        else { s = await storage.get('meta', 'state'); p = s ? await storage.get('pack', 'current') : null; lp = s && needsLaws(p) ? await storage.get('pack', 'leyes') : null; }
      }
      catch (e) {                                              // IndexedDB bloqueada / modo privado / sin permiso → memoria (la app sigue)
        storage = memoryStorage(); s = null; p = null;
      }
      if (isObj(s) && str(s.ccaa)) {
        var full = isObj(p) ? withStoredLaws(p, lp) : null;      // schema 2: comunidad + pack común de leyes guardado aparte
        var v = full ? validatePack(full, { ccaa: s.ccaa, version: s.version }) : { ok: false };
        if (v.ok) { cur = buildIndex(v.pack); st = Object.assign(emptyState(), s); }
        else {                                                 // pack guardado ilegible o a medias: se descarta y la app sigue en modo demo
          ui.lastError = { code: 'invalid', message: 'Los datos guardados estaban dañados y se han descartado. Vuelve a descargarlos.', at: nowMs(), ccaa: s.ccaa, kind: 'init' };
          try { await storage.commit([{ op: 'del', store: 'pack', key: 'current' }, { op: 'del', store: 'pack', key: 'leyes' }, { op: 'del', store: 'meta', key: 'state' }]); } catch (e) { /* nada */ }
        }
      }
      ui.ready = true; emit();
      return getState();
    }
    function withStoredLaws(p, lp) {
      var lc = needsLaws(p); if (!lc) return p;
      var vl = validateLeyesPack(lp, { id: lc.id });
      if (!vl.ok || cmpVersion(vl.pack.version, lc.version) < 0) return null;   // faltan o están dañadas: se descarta y se vuelve a descargar
      return mergeLaws(p, vl.pack);
    }
    function init() { return ensureInit().catch(function () { ui.ready = true; return getState(); }); }

    /* ── consultas (síncronas sobre el pack cargado; sin pack devuelven vacío/null) ── */
    function getPack() { return cur ? cur.pack : null; }
    function plazoInfo(o) {
      var p = (o && o.plazoSolicitudes) || {}, hasta = typeof p.hasta === 'string' ? p.hasta : null, est = (o && o.estado) || 'desconocido';
      var out = { estado: est, hasta: hasta, dias: p.dias == null ? null : p.dias, tipo: p.tipo || null, aprox: p.aproximado === true, restantes: null, vencido: false };
      if (hasta && /^\d{4}-\d{2}-\d{2}$/.test(hasta)) {
        var diff = Math.round((Date.parse(hasta + 'T00:00:00Z') - Date.parse(localISO(nowMs()) + 'T00:00:00Z')) / DAY_MS);
        out.restantes = diff;
        if (diff < 0 && est === 'abierta') { out.vencido = true; out.estado = 'plazo_vencido'; }
      }
      return out;
    }
    var ESTADO_RANK = { abierta: 0, desconocido: 1, plazo_vencido: 2, cerrada: 3, resuelta: 4 };
    function listAreas(o) {
      if (!cur) return [];
      var counts = new Map(), open = new Map();
      cur.pack.oposiciones.forEach(function (p) {
        var a = str(p.area) ? p.area : 'general'; counts.set(a, (counts.get(a) || 0) + 1);
        if (plazoInfo(p).estado === 'abierta') open.set(a, (open.get(a) || 0) + 1);
      });
      var list = cur.pack.areas.map(function (a) { return { id: a.id, nombre: a.nombre, ilustracion: a.ilustracion, count: counts.get(a.id) || 0, abiertas: open.get(a.id) || 0 }; });
      list.sort(function (x, y) { var ix = AREA_ORDER.indexOf(x.id), iy = AREA_ORDER.indexOf(y.id); return (ix < 0 ? 99 : ix) - (iy < 0 ? 99 : iy); });
      return (o && o.all) ? list : list.filter(function (a) { return a.count > 0; });
    }
    /* ── búsqueda de convocatorias: puesto, título corto, organismo, isla, grupo y área; sin tildes, género/número ni «consell/consejo» ── */
    var ISLA_NOMBRE = { mallorca: 'Mallorca', menorca: 'Menorca', eivissa: 'Ibiza', formentera: 'Formentera' };
    function opoHay(p) {                                // palabras normalizadas de una convocatoria (se calculan una vez por pack)
      if (!cur) return { w: [], isla: null };
      var c = cur.opoHay || (cur.opoHay = new Map()), h = c.get(p.id);
      if (!h) {
        var isla = islaOfOrg(p.organismo), ar = cur.areaById.get(p.area);
        var txt = norm([p.puesto, p.tituloCorto, p.titulo, p.organismo, p.provincia, p.grupo, ar && ar.nombre, isla && ISLA_NOMBRE[isla], isla === 'eivissa' ? 'ibiza' : '', isla ? 'baleares' : ''].filter(Boolean).join(' '));
        h = { w: txt.split(/[^a-z0-9/]+/).filter(Boolean), isla: isla }; c.set(p.id, h);
      }
      return h;
    }
    function wordMatch(t, w) {                         // ¿la palabra de la búsqueda `t` encaja con la palabra `w` del texto?
      if (w.indexOf(t) === 0) return true;
      if (t.length < 5 || w.length < 5) return false;
      var n = Math.min(t.length, w.length), i = 0; while (i < n && t.charCodeAt(i) === w.charCodeAt(i)) i++;
      return i >= 4 && i >= n - 2;                     // «administrativo» ~ «administrativa»/«administratiu»; «enfermería» ~ «enfermero»
    }
    var SYN = { consell: ['consejo'], consejo: ['consell'], ajuntament: ['ayuntamiento'], ayuntament: ['ajuntament'], ayuntamiento: ['ajuntament'], ibiza: ['eivissa'], eivissa: ['ibiza'], mahon: ['mao'], mao: ['mahon'],
      pollensa: ['pollenca'], soller: ['soller'], informatica: ['tic', 'sistemas'], informatico: ['tic', 'sistemas'] };
    var STOPW = { de: 1, del: 1, la: 1, el: 1, los: 1, las: 1, en: 1, y: 1, e: 1, a: 1, al: 1, d: 1, l: 1, per: 1, para: 1, un: 1, una: 1, con: 1, por: 1, grupo: 1, plaza: 1, plazas: 1, oposicion: 1, oposiciones: 1, convocatoria: 1, convocatorias: 1, quiero: 1, busco: 1 };
    var MAX_QTOK = 10;
    function queryTokens(q) {
      var t = norm(String(q == null ? '' : q).slice(0, 300)).split(/[^a-z0-9/]+/).filter(Boolean).slice(0, MAX_QTOK), keep = t.filter(function (x) { return !STOPW[x]; });   // tope: un texto pegado enorme no debe bloquear la app
      return keep.length ? keep : t;
    }
    function matchTokens(h, toks) {
      return toks.every(function (t) {
        var alts = [t].concat(SYN[t] || []);
        return alts.some(function (a) { return h.w.some(function (w) { return wordMatch(a, w); }); });
      });
    }
    function listOposiciones(o) {
      if (!cur) return [];
      o = o || {};
      var toks = queryTokens(o.q), est = o.estado || (o.abiertas ? 'abierta' : '');
      if (toks.some(function (t) { return /^abiert[oa]s?$/.test(t); })) { est = est || 'abierta'; toks = toks.filter(function (t) { return !/^abiert[oa]s?$/.test(t); }); }   // «administrativo mallorca abiertas»
      var list = cur.pack.oposiciones.filter(function (p) {
        if (o.area && (str(p.area) ? p.area : 'general') !== o.area) return false;
        if (o.ambito && p.ambito !== o.ambito) return false;
        if (est && plazoInfo(p).estado !== est) return false;
        if (o.grupo && p.grupo !== o.grupo) return false;
        if (o.isla) { var pis = opoHay(p).isla; if (pis !== o.isla && !(pis === null && p.ambito === 'ccaa')) return false; }   // Govern, IB-Salut, UIB…: autonómicas, valen para todas las islas
        if (o.desde && !(String(p.publicadoEn || '') > String(o.desde))) return false;       // novedades: publicadas DESPUÉS de esa fecha (AAAA-MM-DD)
        if (!toks.length) return true;
        return matchTokens(opoHay(p), toks);
      });
      var pri = list.map(function (p) { var pi = plazoInfo(p); return { p: p, r: ESTADO_RANK[pi.estado] == null ? 1 : ESTADO_RANK[pi.estado], h: pi.estado === 'abierta' && pi.hasta ? pi.hasta : '9999-12-31' }; });
      var recent = o.orden === 'recientes';
      pri.sort(function (a, b) {
        if (!recent) {
          if (a.r !== b.r) return a.r - b.r;
          if (a.r === 0 && a.h !== b.h) return a.h < b.h ? -1 : 1;                             // abiertas: la que vence antes, primero
        }
        var pa = String(a.p.publicadoEn || ''), pb = String(b.p.publicadoEn || '');
        if (pa !== pb) return pa < pb ? 1 : -1;                                                // el resto: la más reciente primero
        return String(a.p.titulo).localeCompare(String(b.p.titulo), 'es');
      });
      return pri.map(function (x) { return x.p; });
    }
    /** Isla de una convocatoria ('mallorca'|'menorca'|'eivissa'|'formentera'|null), deducida del organismo (municipio o Consell). Nunca se inventa: sin coincidencia → null. */
    function islaOf(o) { return o ? opoHay(o).isla : null; }
    function islaNombre(id) { return ISLA_NOMBRE[id] || ''; }
    function getOposicion(id) { return cur ? (cur.byOpo.get(id) || null) : null; }
    function getTemario(oposicionId) {
      if (!cur) return null;
      var t = cur.temByOpo.get(oposicionId); if (!t) return null;
      var temas = t.temas.slice().sort(function (a, b) { return a.n - b.n; }), bloques = [], bi = Object.create(null);
      temas.forEach(function (x) {
        var name = str(x.bloque) ? x.bloque : 'Temario';
        if (!bi[name]) { bi[name] = { nombre: name, temas: [] }; bloques.push(bi[name]); }
        bi[name].temas.push(x);
      });
      var f = isObj(t.fuente) ? t.fuente : {};
      return { id: t.id, oposicionIds: t.oposicionIds || [], fuente: f, extraidoPorIA: f.extraidoPorIA === true, verificado: f.verificado === true, temas: temas, bloques: bloques };
    }
    /** Leyes del pack que el TÍTULO de un tema nombra («La Constitución española de 1978…», «Ley 39/2015…») cuando la fuente no indicó ninguna.
     *  Es una deducción por texto, no un dato de la fuente: la interfaz la rotula «según el título». */
    function boeByLey() {
      if (!cur.boeByLey) { var m = new Map(); cur.pack.leyes.forEach(function (l) { if (l.boeId && !m.has(l.ley)) m.set(l.ley, l.boeId); }); cur.boeByLey = m; }
      return cur.boeByLey;
    }
    function derivedLeyesOfTema(tema) {                  // → [{ley, boeId}] (puede ser [])
      if (!cur || !tema) return [];
      var c = cur.temaDer || (cur.temaDer = new Map()), key = tema;
      if (c.has(key)) return c.get(key);
      var out = [];
      try {
        var m = lawsMentioned(cur, String(tema.titulo || '')), by = boeByLey(), nt = norm(String(tema.titulo || ''));
        m.names.forEach(function (n) {
          var b = by.get(n); if (!b || m.names.length > 3) return;
          // «Estatuto de autonomía» a secas puede ser el de Ceuta, Melilla u otra comunidad: el de Baleares solo si el título lo dice.
          if (numKeyOfLey(n) === '1/2007' && !/balear|1\s*\/\s*2007/.test(nt)) return;
          // «Constitución» en un título solo es la Constitución Española si se nombra como tal (no «Reglamento (CE)», «constitución del Jurado»).
          if (/\bconstitucion\b/.test(norm(n)) && !ceEnTitulo(String(tema.titulo || ''))) return;
          out.push({ ley: n, boeId: b });
        });
      } catch (e) { out = []; }
      c.set(key, out); return out;
    }
    // Leyes que la FUENTE vincula al tema. La detección del pipeline (packs anteriores al 17-nov-2026) tomaba por la Constitución el
    // «CE» de «Reglamento (CE)», «Directiva 95/46/CE» o «artículo 14 de la Directiva 2009/16/CE» (¡con su artículo!) y la «Constitución
    // Europea»: la Constitución solo vale si el título la nombra como tal (ceEnTitulo), lleve o no artículos.
    function explicitLeyesOfTema(tema) {
      var t = String((tema && tema.titulo) || '');
      return (Array.isArray(tema && tema.leyes) ? tema.leyes : []).filter(function (l) {
        if (!l || !(l.ley || l.boeId)) return false;
        var ce = l.boeId === 'BOE-A-1978-31229' || /\bconstitucion\b/.test(norm(String(l.ley || '')));
        return !(ce && !ceEnTitulo(t));
      });
    }
    function temaBoeIds(tema) {                          // BOE ids de las leyes del tema: las de la fuente y, si no hay ninguna, las que nombra el título
      var s = new Set(), ex = explicitLeyesOfTema(tema);
      ex.forEach(function (l) { if (l && l.boeId) s.add(l.boeId); });
      if (!s.size) derivedLeyesOfTema(tema).forEach(function (d) { s.add(d.boeId); });
      return s;
    }
    function lawsOfOpo(opoId) {
      if (!cur) return new Set();
      if (cur.lawsByOpo.has(opoId)) return cur.lawsByOpo.get(opoId);
      var s = new Set(), t = cur.temByOpo.get(opoId);
      if (t) t.temas.forEach(function (x) { temaBoeIds(x).forEach(function (id) { s.add(id); }); });
      cur.lawsByOpo.set(opoId, s); return s;
    }
    /** Leyes de un tema para la interfaz: [{ley, boeId, arts, derivada}]. `derivada:true` = deducida del título (la fuente no las indicaba). */
    function temaLeyes(opoId, temaN) {
      var t = cur && cur.temByOpo.get(opoId), tema = t && t.temas.filter(function (x) { return x.n === temaN; })[0];
      if (!tema) return [];
      var ex = explicitLeyesOfTema(tema);
      if (ex.length) return ex.map(function (l) { return { ley: String(l.ley || ''), boeId: l.boeId || '', arts: Array.isArray(l.arts) ? l.arts : [], derivada: false }; });
      return derivedLeyesOfTema(tema).map(function (d) { return { ley: d.ley, boeId: d.boeId, arts: [], derivada: true }; });
    }
    function shuffled(arr) { var a = arr.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(cfg.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; } return a; }
    function candidates(o) {
      if (!cur) return [];
      o = o || {};
      var opoId = o.oposicionId, list;
      if (opoId) {
        if (!cur.byOpo.has(opoId)) return [];
        var laws = lawsOfOpo(opoId);
        list = (cur.pregByOpo.get(opoId) || []).concat(cur.pregGeneral.filter(function (q) { return laws.has(boeOf(q)); }));   // «general»: vale si el temario incluye esa ley
      } else list = cur.pack.preguntas;
      if (o.boeId) list = list.filter(function (q) { return boeOf(q) === o.boeId; });    // «practicar por ley»: solo las preguntas de esa norma (con o sin oposición)
      if (o.temaN != null && opoId) {
        var tem = cur.temByOpo.get(opoId), tema = tem && tem.temas.filter(function (x) { return x.n === o.temaN; })[0];
        list = list.filter(function (q) {
          if (tem && q.temarioId === tem.id && q.temaN != null) return q.temaN === o.temaN;                // asignada a un tema concreto de ESTE temario
          if (tem && tem.partOf && q.temaN != null && tem.partOf[q.temarioId]) return tem.partOf[q.temarioId][q.temaN] === o.temaN;   // … de una de sus partes
          if (tema && temaBoeIds(tema).has(boeOf(q))) return true;   // o su ley figura en el tema (o la nombra su título)
          return !tem && q.temaN === o.temaN && !q.temarioId;
        });
      } else if (o.temaN != null) list = list.filter(function (q) { return q.temaN === o.temaN; });
      var seen = Object.create(null);
      return list.filter(function (q) { if (seen[q.id]) return false; seen[q.id] = 1; return true; });
    }
    var NIVELES = ['basico', 'medio', 'experto'];
    function countPreguntas(o) { o = o || {}; var l = candidates(o); return o.nivel ? l.filter(function (q) { return (q.nivel || 'medio') === o.nivel; }).length : l.length; }
    function getPreguntas(o) {
      o = o || {};
      var n = Number.isInteger(o.n) && o.n > 0 ? o.n : 10, ex = Object.create(null);
      (Array.isArray(o.exclude) ? o.exclude : []).forEach(function (id) { ex[id] = 1; });
      var all = candidates(o).filter(function (q) { return !ex[q.id]; });
      if (!o.nivel) return shuffled(all).slice(0, n);
      var exact = shuffled(all.filter(function (q) { return (q.nivel || 'medio') === o.nivel; }));
      if (exact.length >= n || !o.relax) return exact.slice(0, n);
      var idx = NIVELES.indexOf(o.nivel), rest = all.filter(function (q) { return (q.nivel || 'medio') !== o.nivel; });
      rest = shuffled(rest).sort(function (a, b) { return Math.abs(NIVELES.indexOf(a.nivel || 'medio') - idx) - Math.abs(NIVELES.indexOf(b.nivel || 'medio') - idx); });
      return exact.concat(rest).slice(0, n);
    }
    function getLey(id) { return cur ? (cur.leyById.get(id) || null) : null; }
    function getPregunta(id) { if (!cur) return null; if (!cur.pregById) { cur.pregById = new Map(); cur.pack.preguntas.forEach(function (q) { cur.pregById.set(q.id, q); }); } return cur.pregById.get(id) || null; }
    /** Leyes del pack con su nº de preguntas, de más a menos: [{ley, boeId, preguntas}] (solo las que tienen alguna). */
    function listLeyesConPreguntas() {
      if (!cur) return [];
      var by = boeByLey(), n = new Map();
      cur.pack.preguntas.forEach(function (q) { var b = boeOf(q); if (b) n.set(b, (n.get(b) || 0) + 1); });
      var out = []; by.forEach(function (boe, ley) { if (n.get(boe)) out.push({ ley: ley, boeId: boe, preguntas: n.get(boe) }); });
      out.sort(function (a, b) { return b.preguntas - a.preguntas || String(a.ley).localeCompare(String(b.ley), 'es'); });
      return out;
    }
    function findLey(ley, articulo) {
      if (!cur) return null;
      return cur.leyExact.get(norm(ley) + '|' + norm(articulo)) || cur.leyByKey.get(lawKey(ley, articulo)) || null;
    }
    function searchLeyes(text, o) { return cur ? bm25Search(cur, text, (o && o.limit) || 20) : []; }
    /** Pasajes del pack más relevantes para `pregunta`: [{id, ley, articulo, titulo, texto}] (≤ max, por defecto 3; texto ≤ maxChars, 1.200).
     *  [] si no hay pack, la pregunta está vacía o nada encaja razonablemente (entonces el tutor debe decir que no tiene fuente).
     *  `o.explain` (array opcional) recibe una fila por candidato con su puntuación y cobertura (para calibrar/depurar). */
    function contextFor(pregunta, o) {
      o = o || {};
      if (!cur || !cur.pack.leyes.length) return [];
      var max = Math.max(1, Math.min(3, Number.isInteger(o.max) ? o.max : 3)), maxChars = Math.max(300, Math.min(4000, Number.isInteger(o.maxChars) ? o.maxChars : 1200));
      var q = String(pregunta == null ? '' : pregunta).replace(/\s+/g, ' ').trim().slice(0, 1500);
      if (!q) return [];
      var leyes = cur.pack.leyes, explain = Array.isArray(o.explain) ? o.explain : null;
      if (!cur.chunkIx) cur.chunkIx = buildChunkIndex(leyes);
      var CI = cur.chunkIx, nq = norm(q);
      var request = Prompt && Prompt.needsSource(q);
      if (request) q = Prompt.normalizeReferences(q);
      var laws = lawsMentioned(cur, q), arts = articlesMentioned(q);
      // las palabras con las que se NOMBRA la ley («bases de régimen local», «constitución») identifican la norma, no el tema de la duda
      var nameToks = Object.create(null);
      laws.aliases.forEach(function (a) { if (!/\d/.test(a)) ltokenize(a).forEach(function (t) { nameToks[t] = 1; }); });
      var seenT = Object.create(null);
      var qTok = ltokenize(q).filter(function (t) { if (seenT[t]) return false; seenT[t] = 1; return true; });
      var info = qTok.filter(function (t) { return !FILLER[t] && !FILLER_L[t] && !nameToks[t]; });   // términos con contenido
      var chosen = [], ids = Object.create(null);
      function take(l, d, why, score, cover) { if (ids[l.id] || chosen.length >= max) return; ids[l.id] = 1; chosen.push({ l: l, d: d, why: why, score: score, cover: cover, defaultDeadline: /no (?:dice|fija|establece|indica|senala)|no (?:han? |hayan? )?(?:previsto|fijado|establecido|senalado)|no hay plazo|sin plazo|no lo senala/.test(nq) && /norma|regulaci|procedimiento|plazo/.test(nq) }); }
      // (a) referencia explícita: ley + artículo («art. 21 de la Ley 39/2015»). Si la ley es una sola y ese artículo NO está en el pack → nada
      //     (no se sustituye por otros artículos: el alumno pregunta por una disposición concreta y el tutor debe decir que no la tiene)
      //     BÚSQUEDA DETERMINISTA: la pareja exacta (ley, artículo) se localiza ANTES que cualquier puntuación (índice ley|artículo, sin BM25).
      if (arts.length) {
        var la = cur.lawArt || (cur.lawArt = (function () { var m = new Map(); leyes.forEach(function (l, d) { var k = l.ley + '|' + artKeyOf(l.articulo); if (!m.has(k)) m.set(k, d); }); return m; })());
        if (laws.names.length) {
          arts.forEach(function (a) { laws.names.forEach(function (name) { var d = la.get(name + '|' + artKeyOf(a)); if (d != null) take(leyes[d], d, 'explicita', 99, 1); }); });
          if (!chosen.length && laws.names.length === 1) { if (explain) explain.push({ id: '(referencia explícita no encontrada)', ley: laws.names[0], articulo: arts.join(','), score: 0, cover: 0, ok: false }); return []; }
        } else if (/(\d{1,3})\s*\/\s*\d{2,4}/.test(nq) && !laws.strong) {
          // «artículo 20 de la Ley 35/2006»: nombra una ley por su número y NO está en este pack → no se sustituye por el artículo 20 de otra
          if (explain) explain.push({ id: '(ley nombrada que no está en el pack)', ley: '', articulo: arts.join(','), score: 0, cover: 0, ok: false });
          return [];
        }
      }
      if (!info.length) return chosen.map(function (c) { return passageOf(CI, c, null, maxChars); });
      var gl = glossaryTerms(nq), terms = chunkTerms(CI, info, gl.terms), scores = chunkScores(CI, terms);
      // (b) mejor fragmento de cada artículo → ranking con cobertura de términos
      var best = new Map();
      scores.forEach(function (sc, c) { var d = CI.chunks[c].d; if (sc > (best.get(d) || 0)) best.set(d, sc); });
      var lawBoost = laws.names.length ? new Set(laws.names) : null, artBoost = arts.length ? new Set(arts.map(artKeyOf)) : null;
      // términos SIN ninguna correspondencia en el corpus: si la pregunta dispara el glosario son jerga de alumno («contestarme») y no cuentan
      var cov = info.filter(function (t) { return CI.post.has(t) || !gl.fired || t.length < 4 || terms.has(t); });
      var den = 0, idfs = cov.map(function (t) { var p = CI.post.get(t), df = p ? p.c.length : 0, v = Math.log(1 + (CI.n - df + 0.5) / (df + 0.5)); den += v; return v; });
      var rows = [];
      best.forEach(function (sc, d) {
        var l = leyes[d], dt = CI.docTerms[d], num = 0, tt = CI.titles[d], titleHits = 0;
        cov.forEach(function (t, i) {
          if (dt[t]) { num += idfs[i]; return; }
          var alts = gl.explained[t];                                          // «contestarme» se explica por «silencio», «resolución»…
          if (alts) for (var a = 0; a < alts.length; a++) if (dt[alts[a]]) { num += idfs[i] * 0.8; return; }
          if (t.length >= 4) for (var k in dt) if (k.indexOf(t) === 0 || (t.length >= 6 && k.length >= 6 && k.slice(0, 6) === t.slice(0, 6))) { num += idfs[i] * 0.7; break; }
        });
        info.forEach(function (t) { if (tt[t]) titleHits++; });
        var cover = den ? num / den : 0, key = sc * (0.5 + cover);
        if (titleHits) key *= (info.length >= 2 && titleHits >= info.length) ? 1.8 : 1 + Math.min(titleHits, 2) * 0.2;   // «Consejos Insulares» → el artículo así titulado
        if (lawBoost && lawBoost.has(l.ley)) key *= 2.5;
        // Intención: plazo supletorio frente a silencio; se busca la condición en el TEXTO, sin ids ni cifras fijas.
        var defaultDeadline = /(?:no (?:dice|fija|establece|indica|senala)|no (?:han? |hayan? )?(?:previsto|fijado|establecido|senalado)|no hay plazo|sin plazo|no lo senala)/.test(nq) && /(?:norma|regulaci|procedimiento|plazo)/.test(nq);
        if (defaultDeadline && /(?:normas? reguladoras?|regulacion)[^.]{0,160}no (?:fij|estable|senal|indic)[^.]{0,60}plazo/i.test(norm(l.texto))) key *= 4;
        if (!laws.strong && /tributari|tributos|obligaciones fiscales|deuda fiscal/.test(norm(l.texto)) && !/tributari|tributos|obligaciones fiscales|deuda fiscal|hacienda/.test(nq)) key *= 0.2;
        if (/\balzada\b/.test(nq) && !/\balzada\b/.test(norm(l.texto))) key *= 0.15;
        if (/\balzada\b/.test(nq) && /plazos?/.test(norm(l.titulo))) key *= 2;
        if (/contratos? menor(?:es)?/.test(nq) && /contratos? menor(?:es)?/.test(norm(l.titulo))) key *= 3;
        if (/informacion publica/.test(nq) && /electron|papel|entrega|via/.test(nq) && /acceso a la informacion|formalizacion del acceso/.test(norm(l.titulo))) key *= 3;
        if (artBoost && artBoost.has(artKeyOf(l.articulo))) key *= 1.4;
        rows.push({ d: d, l: l, key: key, cover: cover, sc: sc });
      });
      if (laws.strong) rows = rows.filter(function (r) { return lawBoost.has(r.l.ley); });   // «Ley 39/2015», «Constitución»…: el alumno acotó la pregunta a esa norma
      if (arts.length && !laws.names.length) {   // «¿qué dice el artículo 87?» sin ley: los artículos con ese número mejor puntuados entran aunque la cobertura sea baja
        rows.filter(function (r) { return artBoost.has(artKeyOf(r.l.articulo)); }).sort(function (x, y) { return y.key - x.key; }).slice(0, 2).forEach(function (r) { take(r.l, r.d, 'articulo', r.key, r.cover); });
      }
      rows.sort(function (x, y) { return y.key - x.key || x.d - y.d; });
      var top = rows.length ? rows[0].key : 0;
      rows.slice(0, 12).forEach(function (r) {
        var ok = r.cover >= REL.minCover && r.key >= top * REL.ratio;
        if (explain) explain.push({ id: r.l.id, ley: r.l.ley, articulo: r.l.articulo, score: Math.round(r.key * 1000) / 1000, cover: Math.round(r.cover * 1000) / 1000, ok: ok });
        if (ok) take(r.l, r.d, 'texto', r.key, r.cover);
      });
      return chosen.map(function (c) { return passageOf(CI, c, scores, maxChars, request); });
    }
    function passageOf(CI, c, scores, maxChars, request) {
      var l = c.l, out = { id: l.id, ley: l.ley, articulo: String(l.articulo || ''), texto: windowFor(CI, c.d, scores || new Map(), String(l.texto), maxChars) };
      if (request) request.articulos.forEach(function(a){
        var parts=a.split('.');
        if (parts.length===2 && parts[0]===String(l.articulo)) {
          var re=new RegExp('(?:^|\\n)\\s*'+parts[1]+'[.)]\\s'), hit=re.exec(String(l.texto));
          if (hit) out.texto=String(l.texto).slice(hit.index).trim().slice(0,maxChars);
        }
      });
      // La condición sin plazo pertenece a un apartado concreto; no se añade el techo de otro supuesto por llenar la ventana.
      if (c.defaultDeadline && !(request && request.articulos.some(function(a){return a.indexOf('.')>=0;}))) {
        var lines=String(l.texto).split('\n'), at=-1;
        for(var i=0;i<lines.length;i++) if (/(?:normas? reguladoras?|regulacion)[^.]{0,160}no (?:fij|estable|senal|indic)[^.]{0,60}plazo/.test(norm(lines[i]))) {at=i;break;}
        if(at>=0) {
          var focused=[lines[at]];
          for(var j=at+1;j<lines.length&&!/^\s*\d+[.)]\s/.test(lines[j]);j++) focused.push(lines[j]);
          var ft=focused.join('\n').trim(), pre=at>0?'[…]\n':'', post=j<lines.length?'\n[…]':'';
          if(ft.length+pre.length+post.length>maxChars) { post='\n[…]'; ft=ft.slice(0,maxChars-pre.length-post.length).replace(/\s+\S*$/,''); }
          out.texto=pre+ft+post;
        }
      }
      if (l.titulo) out.titulo = l.titulo;
      return out;
    }
    function warm() { if (cur && cur.pack.leyes.length) { if (!cur.chunkIx) cur.chunkIx = buildChunkIndex(cur.pack.leyes); } }
    function listPacks() { return fetchManifest().then(function (m) { return m.packs.map(function (p) { return { ccaa: p.ccaa, nombre: p.nombre, version: p.version, bytes: p.bytes, updatedAt: p.updatedAt, counts: p.counts, cobertura: p.cobertura }; }); }); }

    var api = { configure: configure, init: init, getState: getState, onState: onState, install: install, cancel: cancel, checkForUpdate: checkForUpdate,
      needsMonthlyCheck: needsMonthlyCheck, uninstall: uninstall, listPacks: listPacks, getPack: getPack, listAreas: listAreas, listOposiciones: listOposiciones,
      getOposicion: getOposicion, getTemario: getTemario, getPreguntas: getPreguntas, countPreguntas: countPreguntas, getLey: getLey, findLey: findLey,
      searchLeyes: searchLeyes, contextFor: contextFor, plazoInfo: plazoInfo, warm: warm, create: create,
      islaOf: islaOf, islaNombre: islaNombre, temaLeyes: temaLeyes, getPregunta: getPregunta, listLeyesConPreguntas: listLeyesConPreguntas };
    if (options) configure(options);
    return api;
  }

  var def = create();
  def.PackError = PackError; def.CCAA = CCAA; def.AREAS = AREAS; def.AREA_ORDER = AREA_ORDER; def.MONTH_MS = MONTH_MS; def.SCHEMA = SCHEMA; def.DEFAULT_MANIFEST = DEFAULT_MANIFEST;
  def.sha256Hex = sha256Hex; def.ceEnTitulo = ceEnTitulo; def.identidadLey = identidadLey; def.validatePack = validatePack; def.validateLeyesPack = validateLeyesPack; def.registerLeyesInfo = registerLeyesInfo; def.leyFija = function (boeId) { return !!LEY_IDENT[boeId] || boeId === 'BOE-A-1978-31229'; }; def.mergeLaws = mergeLaws; def.cmpVersion = cmpVersion; def.norm = norm; def.lawKey = lawKey; def.islaOfOrg = islaOfOrg;
  def.idbStorage = idbStorage; def.memoryStorage = memoryStorage; def.MSG = MSG;
  return def;
});
