// Legislación consolidada del BOE: catálogo de leyes clave, descarga (UNA vez, con caché) y parseo de artículos.
// REGLA DE VERACIDAD: el texto de cada artículo es el del BOE (versión vigente de cada bloque), sin tocar una coma.
// Los ids del catálogo se VERIFICAN contra la API de metadatos en cada ejecución (título esperado); si no cuadra, la ley se descarta y se informa.
import { createRequire } from 'node:module';
import { asArray } from './util.mjs';
import { CATALOGO_AMPLIADO } from './leyes-catalogo-ampliado.mjs';
// Misma regla que la app para saber si un título nombra la Constitución Española (no «Reglamento (CE)», «Constitución Europea»…).
const { ceEnTitulo } = createRequire(import.meta.url)('../../ai/opoai-packs.js');

const API = 'https://www.boe.es/datosabiertos/api/legislacion-consolidada/id';

const CATALOGO_BASE = [
  { ley: 'Constitución Española', corta: 'CE', boeId: 'BOE-A-1978-31229', check: /constituci[oó]n espa[nñ]ola/i, alias: [/\bconstituci[oó]n espa[nñ]ola\b/i, /constituci[oó] espanyola/i, /\bla constituci[oó]n?(?![A-Za-zÀ-ÿ])/i, /\bCE\b/], valida: (t) => ceEnTitulo(t), nucleo: true },
  { ley: 'Ley 39/2015', boeId: 'BOE-A-2015-10565', check: /\b39\/2015\b/, alias: [/\bley 39\/2015\b/i, /\bLPAC\b/], nucleo: true },
  { ley: 'Ley 40/2015', boeId: 'BOE-A-2015-10566', check: /\b40\/2015\b/, alias: [/\bley 40\/2015\b/i, /\bLRJSP\b/], nucleo: true },
  { ley: 'TREBEP (RDL 5/2015)', boeId: 'BOE-A-2015-11719', check: /\b5\/2015\b/, alias: [/\b(?:real decreto legislativo|RDL|RD Legislativo) 5\/2015\b/i, /\bestatuto b[aá]sico del empleado p[uú]blico\b/i, /\bTREBEP\b/], nucleo: true },
  { ley: "Estatut d'Autonomia de les Illes Balears (LO 1/2007)", boeId: 'BOE-A-2007-4233', check: /\b1\/2007\b/, alias: [/\bestatut d.autonomia\b/i, /\bestatuto de autonom[ií]a de las illes balears\b/i, /\bley org[aá]nica 1\/2007\b/i, /\bLO 1\/2007\b/i], nucleo: true, ccaa: 'illes-balears' },
  { ley: 'Ley 7/1985', boeId: 'BOE-A-1985-5392', check: /\b7\/1985\b/, alias: [/\bley 7\/1985\b/i, /\bLRBRL\b/, /\bbases del r[eé]gimen local\b/i], nucleo: true },
  { ley: 'LO 3/2007', boeId: 'BOE-A-2007-6115', check: /\b3\/2007\b/, alias: [/\b(?:ley|llei) org[aáà]nica 3\/2007\b/i, /\bLO 3\/2007\b/i, /\bigualdad efectiva de mujeres y hombres\b/i], nucleo: true },
  { ley: 'LO 3/2018 (LOPDGDD)', boeId: 'BOE-A-2018-16673', check: /\b3\/2018\b/, alias: [/\b(?:ley|llei) org[aáà]nica 3\/2018\b/i, /\bLO 3\/2018\b/i, /\bLOPDGDD\b/, /\bprotecci[oó]n de datos personales y garant[ií]a de los derechos digitales\b/i], nucleo: true },
  { ley: 'Ley 9/2017', boeId: 'BOE-A-2017-12902', check: /\b9\/2017\b/, alias: [/\bley 9\/2017\b/i, /\bLCSP\b/, /\bcontratos del sector p[uú]blico\b/i], nucleo: true },
  // Resto: solo se descargan si un temario las cita (ids verificados en tiempo de ejecución).
  { ley: 'Ley 19/2013', boeId: 'BOE-A-2013-12887', check: /\b19\/2013\b/, alias: [/\bley 19\/2013\b/i, /\btransparencia, acceso a la informaci[oó]n/i] },
  { ley: 'Ley 50/1997', boeId: 'BOE-A-1997-25336', check: /\b50\/1997\b/, alias: [/\bley 50\/1997\b/i, /\bley del gobierno\b/i] },
  { ley: 'LO 6/1985 (LOPJ)', boeId: 'BOE-A-1985-12666', check: /\b6\/1985\b/, alias: [/\bley org[aá]nica 6\/1985\b/i, /\bLOPJ\b/, /\bpoder judicial\b.*\bley org[aá]nica\b/i] },
  { ley: 'LO 1/2004', boeId: 'BOE-A-2004-21760', check: /\b1\/2004\b/, alias: [/\b(?:ley|llei) org[aáà]nica 1\/2004\b/i, /\bLO 1\/2004\b/i, /\bviolencia de g[eé]nero\b/i] },
  { ley: 'Ley 47/2003', boeId: 'BOE-A-2003-21614', check: /\b47\/2003\b/, alias: [/\bley 47\/2003\b/i, /\bley general presupuestaria\b/i] },
  { ley: 'Ley 58/2003', boeId: 'BOE-A-2003-23186', check: /\b58\/2003\b/, alias: [/\bley 58\/2003\b/i, /\bley general tributaria\b/i] },
  { ley: 'Ley 29/1998', boeId: 'BOE-A-1998-16718', check: /\b29\/1998\b/, alias: [/\bley 29\/1998\b/i, /\bjurisdicci[oó]n contencioso/i] },
  { ley: 'RDL 2/2004 (TRLRHL)', boeId: 'BOE-A-2004-4214', check: /\b2\/2004\b/, alias: [/\b(?:real decreto legislativo|RDL) 2\/2004\b/i, /\bhaciendas locales\b/i] },
  { ley: 'Ley 31/1995', boeId: 'BOE-A-1995-24292', check: /\b31\/1995\b/, alias: [/\bley 31\/1995\b/i, /\bprevenci[oó]n de riesgos laborales\b/i] }
  // LO 2/1986 (FFCCSS, BOE-A-1986-6859) queda FUERA a propósito: numera sus artículos en letra («Artículo primero») y parseLeyXml solo entiende números.
];
// Ampliación del 24-nov-2026 (64 normas: 38 estatales + 26 de Illes Balears), verificadas contra la API del BOE. Las de la base mandan.
export const CATALOGO_LEYES = [...CATALOGO_BASE, ...CATALOGO_AMPLIADO.filter((e) => !CATALOGO_BASE.some((b) => b.boeId === e.boeId))];

/** Id estable de un artículo en el pack: «BOE-A-2015-10565#a24» (como el id de bloque del BOE). */
export const leyIdDe = (boeId, articulo) => `${boeId}#a${String(articulo).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^0-9a-zA-Z]/g, '').toLowerCase()}`; // «22 quáter» → a22quater
export const leyPorBoeId = (id) => CATALOGO_LEYES.find((l) => l.boeId === id) || null;

/** Menciones de leyes del catálogo en un texto (p. ej. el título de un tema) → [{ley, boeId, arts}].
 *  Cada cita de artículos se asigna a la mención de ley más cercana (primero la anterior, si no la posterior). */
export function detectarLeyes(texto, catalogo = CATALOGO_LEYES) {
  const t = String(texto || '');
  const menciones = [];
  for (const l of catalogo) {
    const m = l.alias.map((re) => re.exec(t)).find(Boolean);
    if (m && (!l.valida || l.valida(t))) menciones.push({ l, index: m.index, fin: m.index + m[0].length, arts: new Set() });
  }
  if (!menciones.length) return [];
  const re = /\bart(?:[ií]culos?|s?\.)\s*((?:\d+(?:\.\d+)?(?:\s*(?:bis|ter))?(?:\s*(?:,|y|e|a|al)\s*)?)+)/gi;
  let am;
  while ((am = re.exec(t))) {
    const p = am.index;
    const antes = menciones.filter((x) => x.fin <= p && p - x.fin <= 200).sort((a, b) => b.fin - a.fin)[0];
    const despues = menciones.filter((x) => x.index >= p && x.index - p <= 120).sort((a, b) => a.index - b.index)[0];
    const gap = despues ? t.slice(am.index + am[0].length, despues.index) : '';
    const dest = despues && /^\s*(?:de la|del|de el|de)\s*(?:\S+\s+){0,2}$/i.test(gap) ? despues : (antes || despues);
    if (!dest) continue;
    const nums = am[1].match(/\d+(?:\s*(?:bis|ter))?/gi) || [];
    const rango = /\b(?:a|al)\b/i.test(am[1]) && nums.length === 2 && Number.isInteger(+nums[0]) && Number.isInteger(+nums[1]) && +nums[1] - +nums[0] < 40;
    if (rango) for (let n = +nums[0]; n <= +nums[1]; n++) dest.arts.add(String(n)); else nums.forEach((n) => dest.arts.add(n.replace(/\s+/g, ' ').trim()));
  }
  return menciones.map((x) => ({ ley: x.l.ley, boeId: x.l.boeId, arts: [...x.arts].slice(0, 30) }));
}

const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&nbsp;': ' ' };
export function unescapeXml(s) {
  return String(s).replace(/&(?:amp|lt|gt|quot|apos|nbsp);/g, (m) => ENT[m])
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d));
}
const stripTags = (s) => unescapeXml(String(s).replace(/<br\s*\/?>/gi, '\n').replace(/<[^<>]+>/g, ''));

const ORD = '(?:bis|ter|qu[aá]ter|quinquies|sexies|septies|octies|nonies|decies|undecies|duodecies|terdecies|quaterdecies|quindecies|sexdecies|septiesdecies|septies decies|octiesdecies|noniesdecies|vicies)';
// Encabezados de la estructura oficial (<bloque tipo="encabezado">): clase del párrafo → nivel (libro > título > capítulo > sección > subsección).
const NIVEL_ENCABEZADO = [[/^libro/, 1], [/^anexo/, 1], [/^titulo/, 2], [/^capitulo/, 3], [/^seccion/, 4], [/^subseccion/, 5]];
const nivelDe = (cls) => (NIVEL_ENCABEZADO.find(([re]) => re.test(cls)) || [])[1] || 0;
/**
 * Parsea el XML de /texto de la legislación consolidada → artículos vigentes.
 * Cada <bloque tipo="precepto"> puede traer varias <version> (histórico): se usa la ÚLTIMA (la vigente).
 * Se descartan notas de pie (<p class="nota_pie*">), los <blockquote> (avisos de vigencia y «redacción anterior») y artículos derogados/sin contenido.
 * `estructura` (17-nov-2026): títulos/capítulos/secciones oficiales bajo los que está cada artículo, LITERALES del BOE
 * («TÍTULO I. De los derechos y deberes fundamentales», «CAPÍTULO SEGUNDO. Derechos y libertades»…), de mayor a menor nivel.
 * Sirve a la app para relacionar temas con artículos cuando la ley no titula sus artículos (Constitución, LBRL, LOPJ…).
 */
export function parseLeyXml(xml) {
  const articulos = [];
  const vistos = new Set();
  const bloqueRe = /<bloque\s+id="([^"]+)"\s+tipo="(precepto|encabezado)"(?:\s+titulo="([^"]*)")?[^>]*>([\s\S]*?)<\/bloque>/g;
  let ruta = []; // [{nivel, texto}] vigente en este punto del documento
  let bm;
  while ((bm = bloqueRe.exec(xml))) {
    const [, bid, tipo, btitulo, inner] = bm;
    const versiones = inner.match(/<version\b[\s\S]*?<\/version>/g) || [inner];
    // Las <blockquote> son anotaciones editoriales del BOE («Téngase en cuenta…», «Redacción anterior:», notas de modificación), no norma vigente.
    const v = versiones[versiones.length - 1].replace(/<blockquote\b[^>]*>[\s\S]*?<\/blockquote>/g, '');
    const vigencia = (/fecha_vigencia="(\d{8})"/.exec(v) || [])[1] || null;
    const ps = [...v.matchAll(/<p\s+class="([^"]*)"[^>]*>([\s\S]*?)<\/p>/g)].map((m) => ({ cls: m[1], txt: stripTags(m[2]).replace(/[ \t]+/g, ' ').trim() })).filter((p) => p.txt);
    if (tipo === 'encabezado') {
      // Solo los párrafos de rótulo (las tablas y notas de un anexo también van en bloques «encabezado»).
      const rot = ps.filter((p) => nivelDe(p.cls));
      if (!rot.length) continue;
      const nivel = Math.min(...rot.map((p) => nivelDe(p.cls)));
      const texto = rot.map((p) => p.txt.replace(/\s+/g, ' ')).join('. ').replace(/\.\s*\./g, '.').slice(0, 300);
      // «ANEXO» / «TEXTO REFUNDIDO DE LA LEY…» (rótulo de anexo que abre un texto refundido) no es parte de la ruta de un título
      const anexo = nivel === 1 && rot.some((p) => /^anexo/.test(p.cls)) && !rot.some((p) => /^libro/.test(p.cls));
      ruta = ruta.filter((e) => e.nivel < nivel && !(e.anexo && !anexo)).concat([{ nivel, texto, anexo }]);
      continue;
    }
    const cabecera = ps.find((p) => p.cls === 'articulo');
    const heading = cabecera ? cabecera.txt : unescapeXml(btitulo || '');
    const nm = new RegExp(`^Art[ií]culo\\s+([0-9]+(?:\\.[0-9]+)?(?:\\s+${ORD})?|[úu]nico)\\b\\.?\\s*(.*)$`, 'i').exec(heading);
    if (!nm) continue;
    const numero = nm[1].toLowerCase().replace(/\s+/g, ' ').replace('único', 'único');
    const titulo = nm[2].replace(/\.$/, '').trim();
    const cuerpo = ps.filter((p) => p !== cabecera && !/^nota_pie/.test(p.cls) && !/^(?:cita|bloque_cita)/.test(p.cls)).map((p) => p.txt);
    const texto = cuerpo.join('\n').trim();
    const derogado = /^\(?\s*(?:derogado|suprimido|sin contenido|anulado)/i.test(titulo) || /^\(?\s*(?:derogado|suprimido|sin contenido)/i.test(texto) || texto.length < 25;
    if (derogado) continue;
    if (!/^\d/.test(numero)) continue; // «Artículo único» de una ley de reforma: no es articulado del texto refundido
    if (vistos.has(numero)) continue; // número repetido (p. ej. artículos de normas modificativas dentro del texto): se conserva el primero
    vistos.add(numero);
    const art = { bloque: bid, articulo: numero, titulo: /^(?:derogado|suprimido)/i.test(titulo) ? '' : titulo, texto, consolidadoHasta: vigencia };
    if (ruta.length) art.estructura = ruta.map((e) => e.texto);
    articulos.push(art);
  }
  return articulos;
}

/**
 * Formato compacto de la estructura en el pack (17-nov-2026): cada ley lista UNA vez sus rótulos (`estructuras[boeId]`, en el orden
 * en que aparecen) y cada artículo guarda los índices de los suyos, de mayor a menor nivel (`ubicacion: [0, 3]`).
 * Recibe los artículos ya preparados para el pack con `estructura` (lista de rótulos) y devuelve copias sin ese campo.
 */
export function compactarEstructura(leyesPack) {
  const estructuras = {};
  const leyes = leyesPack.map(({ estructura, ...a }) => {
    if (!Array.isArray(estructura) || !estructura.length) return a;
    const lista = estructuras[a.boeId] || (estructuras[a.boeId] = []);
    return { ...a, ubicacion: estructura.map((h) => { let i = lista.indexOf(h); if (i < 0) { i = lista.length; lista.push(h); } return i; }) };
  });
  return { leyes, estructuras };
}

/** Descarga (cacheada) los metadatos y el texto de una ley y verifica que el id corresponde a la ley esperada. */
export async function cargarLey({ fetcher, entrada }) {
  const metaR = await fetcher.get(`${API}/${entrada.boeId}/metadatos`, { accept: 'application/json' });
  if (metaR.status !== 200) return { ok: false, motivo: `metadatos HTTP ${metaR.status}` };
  const meta = asArray(JSON.parse(metaR.body).data)[0] || {};
  const titulo = meta.titulo || '';
  if (entrada.check && !entrada.check.test(titulo + ' ' + (meta.numero_oficial || ''))) return { ok: false, motivo: `el id no corresponde: «${titulo.slice(0, 80)}»` };
  if (meta.estatus_derogacion === 'S' || meta.vigencia_agotada === 'S') return { ok: false, motivo: 'norma derogada' };
  const txtR = await fetcher.get(`${API}/${entrada.boeId}/texto`, { accept: 'application/xml' });
  if (txtR.status !== 200) return { ok: false, motivo: `texto HTTP ${txtR.status}` };
  // `excluirArticulos`: artículos que el parser toma de un ANEXO con numeración propia (p. ej. el «14 bis» del anexo del RD 1428/2003)
  const fuera = new Set((entrada.excluirArticulos || []).map((a) => String(a).toLowerCase().replace(/\s+/g, ' ').trim()));
  const arts = parseLeyXml(txtR.body).filter((a) => !fuera.has(String(a.articulo).toLowerCase().replace(/\s+/g, ' ').trim()));
  if (!arts.length) return { ok: false, motivo: 'sin artículos parseables' };
  return {
    ok: true, boeId: entrada.boeId, ley: entrada.ley, tituloOficial: titulo, actualizadoEn: meta.fecha_actualizacion || null,
    url: meta.url_html_consolidada || `https://www.boe.es/buscar/act.php?id=${entrada.boeId}`, articulos: arts
  };
}
