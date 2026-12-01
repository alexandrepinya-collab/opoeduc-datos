// Adaptador BOIB (Butlletí Oficial de les Illes Balears). Sin API ni RSS por boletín: se lee el portal público
// https://www.caib.es/eboibfront/ (calendario mensual → boletín → «Secció II / Subsecció segona. Oposicions i concursos»).
// Misma interfaz que los demás adaptadores: fetchConvocatorias({desde,hasta,fetcher,log,hoy}) → { items, cobertura, errores }.
// Items en el MISMO formato que el adaptador BOE (más `fuenteId:'boib'`), para que clasificar/validar no sepan de dónde vienen.
import { asArray, dateRange, addDays, log as defaultLog, norm, todayISO } from '../lib/util.mjs';

export const id = 'boib';
export const nombre = 'BOIB (Butlletí Oficial de les Illes Balears)';
export const url = 'https://www.caib.es/eboibfront/';
export const ccaaSoportadas = ['illes-balears'];
const BASE = 'https://www.caib.es';

const ENT = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&nbsp;': ' ', '&#39;': "'" };
const unesc = (s) => String(s).replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39);/g, (m) => ENT[m]).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d));
const text = (html) => unesc(String(html).replace(/<(?:script|style)[\s\S]*?<\/(?:script|style)>/gi, '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/** Calendario mensual → [{ boletinId, dia(1-31), tipo }]. El mes de la URL es 0-indexado (mes/10 = noviembre). */
export function parseCalendario(html) {
  const out = [];
  const re = /<a class="(\w+)" href="\/eboibfront\/ca\/(\d{4})\/(\d+)\/" title="([^"]*)"\s*>(\d{1,2})<\/a>/g;
  let m;
  while ((m = re.exec(html))) out.push({ tipo: m[1], anio: +m[2], boletinId: m[3], dia: +m[5], titulo: m[4] });
  return out;
}

/** Página de un boletín → { numero, seccionII: ruta|null }. */
export function parseBoletin(html) {
  const numero = (/<title>\s*BOIB\s+N[úu]m\s+(\d+)/i.exec(html) || [])[1] || null;
  const m = /href="(\/eboibfront\/ca\/\d{4}\/\d+\/seccio-ii-[^"]*)"/.exec(html);
  return { numero: numero ? Number(numero) : null, seccionII: m ? m[1] : null };
}

/** Sección II → items de la subsección «Oposicions i concursos». */
export function parseSeccionII(html, { boletinId, fecha, numero }) {
  const items = [];
  const i0 = html.search(/<h3>\s*Subsecci[óo]\s+[^<]*Oposicions i concursos/i);
  if (i0 < 0) return items;
  let zona = html.slice(i0 + 10);
  const i1 = zona.search(/<h3>\s*Subsecci[óo]/i);
  if (i1 >= 0) zona = zona.slice(0, i1);
  let organismo = '';
  const re = /<h3 class="organisme">([\s\S]*?)<\/h3>|<p>([^<]{12,})<\/p>\s*<p class="registre">\s*N[úu]mero d(?:e\s+|['’]\s*)(?:edicte|registre)\s+(\d+)\s*-\s*P[àa]gin(?:a|es)(?:&nbsp;|\s)*([\d-]+)\s*<\/p>([\s\S]*?)(?=<h3 class="organisme">|<p>[^<]{12,}<\/p>\s*<p class="registre">|$)/g;
  let m;
  while ((m = re.exec(zona))) {
    if (m[1] !== undefined) { organismo = text(m[1].replace(/<strong>/gi, ' — ')).replace(/^\s*—\s*/, ''); continue; }
    const titulo = text(m[2]);
    const registre = m[3];
    const resto = m[5] || '';
    const html1 = (/href="(https:\/\/www\.caib\.es\/eboibfront\/ca\/\d{4}\/\d+\/\d+\/[^"]+)"[^>]*class="html"|class="html"[^>]*href="([^"]+)"/.exec(resto) || [])[1] || (/href="(https:\/\/www\.caib\.es\/eboibfront\/ca\/\d{4}\/\d+\/\d+\/[^"\/]+)"/.exec(resto) || [])[1] || null;
    const pdf = (/href="(https:\/\/www\.caib\.es\/eboibfront\/(?:pdf|eli)[^"]*pdf[^"]*)"/i.exec(resto) || [])[1] || (/href="([^"]*\.pdf[^"]*)"/i.exec(resto) || [])[1] || null;
    const anio = fecha.slice(0, 4);
    items.push({
      identificador: `BOIB-${anio}-${registre}`, titulo, fecha, seccion: 'II.B', seccionNombre: 'Secció II. Autoritats i personal — Oposicions i concursos',
      departamento: organismo, departamentoCodigo: null, epigrafe: null, urlPdf: pdf ? pdf.replace(/&amp;/g, '&') : null,
      urlHtml: html1, urlXml: html1 ? html1 + '/xml' : null, paginaInicial: m[4] ? Number(m[4].split('-')[0]) : null,
      diario: `BOIB núm. ${numero}`, fuenteId: 'boib', boletinNumero: numero, boletinId, organismoBoib: organismo
    });
  }
  return items;
}

/** Texto de un documento del BOIB (HTML) → [{cls, txt}] por líneas (para extraer temario y campos). */
export function parseDocumentoHtml(html) {
  const i0 = html.indexOf('id="info"');
  let cuerpo = i0 >= 0 ? html.slice(i0) : html;
  cuerpo = cuerpo.replace(/<(?:script|style)[\s\S]*?<\/(?:script|style)>/gi, '')
    .replace(/<\/(?:p|div|li|tr|h[1-6]|table|ul|ol)>|<br\s*\/?>/gi, '\n').replace(/<\/t[dh]>/gi, ' · ');
  const lineas = unesc(cuerpo.replace(/<[^>]+>/g, '')).split('\n').map((l) => l.replace(/\s+/g, ' ').replace(/ · $/, '').trim()).filter(Boolean);
  const parrafos = lineas.map((txt) => ({ cls: 'p', txt }));
  return { parrafos, texto: lineas.join('\n') };
}

export async function fetchDocumento({ fetcher, item }) {
  if (!item.urlHtml) return null;
  const r = await fetcher.get(item.urlHtml, { accept: 'text/html' });
  if (r.status !== 200) return null;
  const d = parseDocumentoHtml(r.body);
  return { meta: { identificador: item.identificador, titulo: item.titulo, fechaPublicacion: item.fecha }, notas: [], ...d };
}

/** Convocatorias de acceso del BOIB (catalán): filtro previo barato, la clasificación fina la hace el pipeline común. */
export const RE_ACCESO_CA = /convoca|convocat[oò]ria|bases (?:reguladores|espec[ií]fiques|generals)|proc[eé]s(?:sos)? selectius?|oposici|concurs.oposici|borsa de treball|pla[cç]a/i;
export const RE_EXCLUIR_CA = /convoca la provisi|provisi[oó],? pel|promoci[oó] interna temporal|nomena|adjudiqu|es resol|fase de pr[aà]ctiques|declaren aptes|obre el termini|comissions? de serveis|acad[eè]mic|llist(?:a|es|at)|desert|emplaça|integraci[oó]|audi[eè]ncia|recurs |admes|exclos|nomenament|tribunal|aprova la relaci[oó]|relaci[oó] (?:de|d.)|correcci[oó]|corregeix|rectifica|esmena|errada|error|modifica|ampli(?:aci[oó]|a )|pr[oò]rroga|desisti|lliure designaci[oó]|concurs de trasllats?|concurs de m[eè]rits|comissi[oó] de serveis|provisi[oó] (?:de|del) (?:llocs?|lloc)|adjudica|resolta|cessa|actualitza|declara (?:desert|concl)|calendari|data, hora|sorteig|puntuaci[oó]|qualificaci|resultat|proposta de|oferta d.ocupaci[oó] p[uú]blica|queda sense efecte|deixa sense efecte|constituci[oó]|jutge(?:ssa)?(?:\/essa)? de pau|jutjat de pau|conveni|delegaci[oó]|incompatibilitat|personal eventual|estabilitzaci[oó]/i;

export async function fetchConvocatorias({ desde, hasta, fetcher, log = defaultLog, hoy = todayISO() }) {
  const items = [];
  const errores = [];
  let boletines = 0;
  const meses = new Set();
  for (const d of dateRange(desde, hasta)) meses.add(d.slice(0, 7));
  for (const ym of [...meses].sort()) {
    const [anio, mes] = ym.split('-').map(Number);
    const urlMes = `${BASE}/eboibfront/ca/${anio}/mes/${mes - 1}`;
    let cal;
    try {
      // El mes en curso cambia cada día: caduca en 12 h; los meses cerrados se piden una sola vez.
      const r = await fetcher.get(urlMes, { accept: 'text/html', ttlMs: ym === hoy.slice(0, 7) ? 12 * 3600e3 : 0 });
      if (r.status !== 200) { errores.push({ mes: ym, status: r.status }); continue; }
      cal = parseCalendario(r.body).filter((c) => c.anio === anio);
    } catch (e) { errores.push({ mes: ym, error: String(e.message).slice(0, 100) }); continue; }
    for (const c of cal) {
      const fecha = `${ym}-${String(c.dia).padStart(2, '0')}`;
      if (fecha < desde || fecha > hasta) continue;
      try {
        const ttl = fecha >= addDays(hoy, -1) ? 6 * 3600e3 : 0;
        const rb = await fetcher.get(`${BASE}/eboibfront/ca/${anio}/${c.boletinId}/`, { accept: 'text/html', ttlMs: ttl });
        if (rb.status !== 200) { errores.push({ boletin: c.boletinId, status: rb.status }); continue; }
        const b = parseBoletin(rb.body);
        boletines++;
        if (!b.seccionII) continue;
        const rs = await fetcher.get(BASE + b.seccionII, { accept: 'text/html', ttlMs: ttl });
        if (rs.status !== 200) { errores.push({ seccion: b.seccionII, status: rs.status }); continue; }
        items.push(...parseSeccionII(rs.body, { boletinId: c.boletinId, fecha, numero: b.numero }));
      } catch (e) { errores.push({ boletin: c.boletinId, error: String(e.message).slice(0, 100) }); }
    }
    log(`  BOIB ${ym}: ${boletines} boletines, ${items.length} publicaciones de «Oposicions i concursos»`);
  }
  // Un mismo registro no puede repetirse (boletines extraordinarios/reediciones).
  const vistos = new Set();
  const unicos = items.filter((i) => (vistos.has(i.identificador) ? false : (vistos.add(i.identificador), true)));
  return { items: unicos, cobertura: `${boletines} boletines del BOIB revisados entre ${desde} y ${hasta} (solo «Secció II. Oposicions i concursos»)`, errores };
}

/** «… per la qual s’aproven la convocatòria, les bases i els exercicis i es designa el Tribunal Qualificador …»: la resolució APROVA la
 *  convocatòria (i de passada designa el tribunal). Abans quedava fora per la paraula «tribunal» (1-dic-2026: 37 convocatòries de l’EBAP
 *  i del Servei de Salut, 5 dins la finestra de 12 mesos). */
export const RE_APROVA_CONVOCATORIA = /\bs['’]aprov(?:en|a)\b[^.]{0,80}?\bconvocat[oò]ria\b/i;
/** Candidatas a acceso (catalán) — filtro grueso antes de la clasificación común. */
/** «… corresponent a l’oferta d’ocupació pública de l’any 2024»: la convocatòria CITA l’oferta; no és l’aprovació de l’oferta (que sí
 *  s’exclou). Abans quedaven fora 50 convocatòries de la finestra (1-dic-2026), p. ex. «una plaça de mestre/mestra… corresponent a l’oferta…». */
export const RE_CITA_OFERTA = /\b(?:corresponents?|inclos[ao]s?|incloses|incl[oò]s|previst[ae]s?|de|dins|en|a)\s+(?:a\s+|en\s+|de\s+)?l['’]\s*oferta d.ocupaci[oó] p[uú]blica/gi;
export const esCandidataAcceso = (i) => {
  const t = String(i.titulo || '');
  if (!RE_ACCESO_CA.test(t)) return false;
  // si aprueba la convocatoria, «tribunal qualificador» no la convierte en un trámite (las demás exclusiones siguen valiendo)
  const x = (RE_APROVA_CONVOCATORIA.test(t) ? t.replace(/\btribunals?\s+qualificadors?\b/gi, ' ') : t).replace(RE_CITA_OFERTA, ' ');
  return !RE_EXCLUIR_CA.test(x);
};

/** «núm. 170, de 23 de diciembre de 2025» (nota del BOE) → { numero, fecha:'AAAA-MM-DD' } */
const MESES = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };
export function parseBasesBoib(nota) {
  const m = /Bolet[ií]n Oficial de (?:las )?Islas Baleares[^0-9]{0,20}(\d+),?\s*de\s*(\d{1,2})\s*de\s*([a-záéíóú]+)\s*de\s*(\d{4})/i.exec(nota || '') ||
            /BOIB[^0-9]{0,20}(\d+),?\s*de\s*(\d{1,2})\s*de\s*([a-záéíóú]+)\s*de\s*(\d{4})/i.exec(nota || '');
  if (!m) return null;
  const mes = MESES[norm(m[3])];
  return mes ? { numero: Number(m[1]), fecha: `${m[4]}-${String(mes).padStart(2, '0')}-${String(m[2]).padStart(2, '0')}` } : null;
}
