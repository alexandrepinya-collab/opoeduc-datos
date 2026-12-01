#!/usr/bin/env node
// OpoEduc · pipeline de packs por comunidad.
//
//   node --env-file=.env pipeline/build.mjs --ccaa illes-balears [--desde 2026-01-01] [--hasta 2026-11-06]
//        [--max-llm-calls 300] [--max-preguntas 60] [--solo <etapa>] [--dry] [--offline] [--no-boib] [--version 2026.11.24]
//        [--max-docs-seguimiento 400]
//
// Etapas (cada una reanudable; leen/escriben pipeline/work/<ccaa>/<etapa>.json y todo lo descargado/IA va cacheado por hash):
//   sumarios → clasificar → detalle → seguimiento → temarios → leyes → preguntas → empaquetar
//   (`seguimiento`: listas de admitidos, fecha del examen, aprobados… de cada convocatoria; ver lib/seguimiento.mjs)
//   (`empaquetar` valida SIEMPRE con validate.mjs y escribe packs/<ccaa>/<AAAA.MM.DD>/pack.json, el pack común de leyes
//    packs/leyes-estado/<versión>/pack.json —solo si cambió alguna ley— y packs/manifest.json, todo de forma atómica)
// --dry: no escribe packs ni manifest y NO llama a la IA (solo lee fuentes públicas/caché y enseña el resumen).
// Las claves (GROQ_API_KEY, OPENROUTER_API_KEY) solo se leen de process.env: lanzar con `node --env-file=.env …`.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, todayISO, addDays, log as logFn } from './lib/util.mjs';
import { createFetcher } from './lib/http.mjs';
import { createLLM, DEFAULT_PROVIDERS, BudgetExceeded } from './lib/llm.mjs';
import { CCAA_IDS } from './validate.mjs';
import * as E from './lib/etapas.mjs';
import { publicarPack } from './lib/pack.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, '..');
export const ETAPAS = ['sumarios', 'clasificar', 'detalle', 'seguimiento', 'temarios', 'leyes', 'preguntas', 'empaquetar'];

export async function main(argv = process.argv.slice(2), env = process.env) {
  const args = parseArgs(argv);
  if (args.help || args.h) { console.log('uso: node --env-file=.env pipeline/build.mjs --ccaa <id> [--desde AAAA-MM-DD] [--hasta AAAA-MM-DD] [--max-llm-calls N] [--solo etapa] [--dry]'); return 0; }
  const ccaa = args.ccaa;
  if (!CCAA_IDS.includes(ccaa)) { console.error(`--ccaa obligatorio y uno de: ${CCAA_IDS.join(', ')}`); return 2; }
  const hoy = args.hoy || todayISO();
  const hasta = args.hasta || hoy;
  // Ventana móvil de 12 meses (24-nov-2026): con búsqueda diaria, el 1 de enero no deben desaparecer las convocatorias aún abiertas
  const desde = args.desde || addDays(hasta, -364);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta) || desde > hasta) { console.error('ventana --desde/--hasta inválida'); return 2; }
  if (args.solo && !ETAPAS.includes(args.solo)) { console.error(`--solo debe ser una de: ${ETAPAS.join(', ')}`); return 2; }
  const maxLlmCalls = args['max-llm-calls'] !== undefined ? Number(args['max-llm-calls']) : 300;
  const log = (...a) => logFn(...a);

  const fetcher = createFetcher({ cacheDir: path.join(HERE, 'cache', 'http'), offline: !!args.offline });
  const llm = createLLM({ cacheDir: path.join(HERE, 'cache', 'llm'), maxCalls: args.dry ? 0 : maxLlmCalls, providers: DEFAULT_PROVIDERS(env), log });
  const ctx = {
    args, ccaa, desde, hasta, hoy, fetcher, llm, log, pipeDir: HERE, root: ROOT, maxLlmCalls,
    maxPreguntas: args['max-preguntas'] !== undefined ? Number(args['max-preguntas']) : 150,
    maxPorLey: Number(args['max-por-ley'] || 12), verificador: args.verificador === 'base' ? 'base' : 'fragmento',
    maxLeyesBytes: Number(args['leyes-max-bytes'] || 8 * 1024 * 1024),
    version: args.version || hasta.replace(/-/g, '.'),   // AAAA.MM.DD: la búsqueda es diaria (24-nov-2026)
    ahora: new Date().toISOString().replace(/\.\d+Z$/, 'Z'), areaIA: {}
  };
  const t0 = Date.now();
  log(`OpoEduc pipeline · ${ccaa} · ventana ${desde} → ${hasta} · versión ${ctx.version} · presupuesto LLM ${args.dry ? 0 : maxLlmCalls}${args.dry ? ' (--dry)' : ''}${args.offline ? ' · offline' : ''}`);
  const quiere = (e) => !args.solo || args.solo === e;
  const resumen = {};
  try {
    if (quiere('sumarios')) await E.etapaSumarios(ctx);
    if (quiere('clasificar')) resumen.clasificar = E.etapaClasificar(ctx).stats;
    if (quiere('detalle')) resumen.detalle = (await E.etapaDetalle(ctx)).stats;
    if (quiere('seguimiento')) resumen.seguimiento = (await E.etapaSeguimiento(ctx)).stats;
    if (quiere('temarios')) resumen.temarios = E.etapaTemarios(ctx).stats;
    if (quiere('leyes')) resumen.leyes = (await E.etapaLeyes(ctx)).stats;
    if (quiere('preguntas')) resumen.preguntas = (await E.etapaPreguntas(ctx)).stats;
    if (quiere('empaquetar')) {
      const datos = ['sumarios', 'clasificar', 'detalle', 'temarios', 'leyes', 'preguntas'].reduce((a, e) => { a[e] = E.leerEtapa(ctx, e); return a; }, {});
      const falta = Object.entries(datos).filter(([, v]) => !v).map(([k]) => k);
      if (falta.length) throw new Error(`faltan etapas previas: ${falta.join(', ')}`);
      // seguimiento: opcional (un work/ anterior al 1-dic-2026 no lo tiene; el pack sale igual, sin trámites)
      datos.seguimiento = E.leerEtapa(ctx, 'seguimiento');
      if (!datos.seguimiento) log('aviso: sin etapa «seguimiento»: el pack sale sin trámites (lánzala con --solo seguimiento)');
      // Áreas que las reglas no resuelven → IA (lote, cacheada); si no hay IA se queda «estado» y se anota.
      const ambiguas = datos.clasificar.candidatas.map((c) => ({ c, d: datos.detalle.detalles[c.item.identificador] })).filter((x) => x.d && !x.d.area)
        .map((x) => ({ id: x.c.item.identificador, titulo: x.c.item.titulo, departamento: x.c.item.departamento, epigrafe: x.c.item.epigrafe }));
      // Áreas ya decididas por la IA en ejecuciones anteriores (por convocatoria, no por lote): no se pierden ni se vuelven a pagar
      // cuando entran convocatorias nuevas y los lotes cambian (24-nov-2026).
      const areasGuardadas = E.leerAreasIA(ctx);
      const pendientes = ambiguas.filter((x) => !areasGuardadas[x.id]);
      const nuevas = pendientes.length && !args.dry ? await E.clasificarAreasConIA({ llm, items: pendientes, log }) : {};
      ctx.areaIA = {};
      for (const x of ambiguas) { const a = nuevas[x.id] || areasGuardadas[x.id]; if (a) ctx.areaIA[x.id] = a; }
      if (!args.dry && Object.keys(nuevas).length) E.guardarAreasIA(ctx, { ...areasGuardadas, ...nuevas });
      const { pack, cobertura, leyesPack } = E.ensamblarPack(ctx, datos);
      const porArea = pack.oposiciones.reduce((a, o) => { a[o.area] = (a[o.area] || 0) + 1; return a; }, {});
      resumen.pack = { oposiciones: pack.oposiciones.length, porArea, seguimiento: ctx.seguimiento, temarios: pack.temarios.length, temas: pack.temarios.reduce((a, t) => a + t.temas.length, 0), leyes: pack.leyes.length, leyesComunes: leyesPack ? leyesPack.leyes.length : 0, preguntas: pack.preguntas.length, areaPorIA: Object.keys(ctx.areaIA).length, areaSinRegla: ambiguas.length, bytes: Buffer.byteLength(JSON.stringify(pack)), leyesOmitidas: ctx.leyesOmitidas || [] };
      if (args.dry) { log('--dry: no se escribe ni pack ni manifest'); }
      else {
        const r = publicarPack({ root: ROOT, pack, cobertura, leyesPack });
        resumen.publicado = { archivo: r.rel, bytes: r.bytes, sha256: r.sha256, counts: r.counts };
        if (r.leyes) resumen.publicado.leyesComunes = r.leyes;
        log(`Publicado ${r.rel} (${r.bytes} B, sha256 ${r.sha256.slice(0, 12)}…)` + (r.leyes ? ` · leyes comunes ${r.leyes.version} (${r.leyes.nuevo ? 'nuevas, ' + r.leyes.bytes + ' B' : 'sin cambios'})` : '') + ' y packs/manifest.json');
      }
    }
  } catch (e) {
    if (e instanceof BudgetExceeded) { log('PRESUPUESTO LLM agotado: relanza para continuar (lo ya preguntado está en caché).'); resumen.presupuestoAgotado = true; }
    else { console.error('ERROR:', e.message); if (e.validation) console.error(JSON.stringify(e.validation.errors.slice(0, 20), null, 1)); resumen.error = e.message; resumen.red = fetcher.stats; resumen.llm = llm.stats; console.log(JSON.stringify(resumen, null, 2)); return 1; }
  }
  resumen.red = fetcher.stats; resumen.llm = llm.stats; resumen.segundos = Math.round((Date.now() - t0) / 1000);
  console.log(JSON.stringify(resumen, null, 2));
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().then((c) => process.exit(c), (e) => { console.error(e); process.exit(1); });
}
