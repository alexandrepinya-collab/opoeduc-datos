// Adaptador BOE (datos abiertos). Interfaz común de adaptadores:
//   export const id, nombre, url
//   export async function fetchConvocatorias({ desde, hasta, ccaa, fetcher, log }) → { items:[...candidatos sin clasificar], cobertura, errores }
// Los items devueltos son SIEMPRE el mismo formato normalizado (ver normalizeSumario), sin importar cómo vengan en la fuente.
import { asArray, dateRange, ymd, log as defaultLog } from '../lib/util.mjs';

export const id = 'boe';
export const nombre = 'BOE';
export const url = 'https://www.boe.es';

const API = 'https://www.boe.es/datosabiertos/api';
const pickUrl = (u) => (u && typeof u === 'object' ? u.texto || null : typeof u === 'string' ? u : null);

/** Secciones del sumario que pueden contener convocatorias/bases. 2B = «II.B Oposiciones y concursos». */
export const SECCIONES_CONVOCATORIAS = ['2B', '3', '5B'];
/** Secciones con los TRÁMITES de cada convocatoria (listas, fecha del examen, aprobados…; II.A = nombramientos). Ver lib/seguimiento.mjs. */
export const SECCIONES_TRAMITES = ['2A', '2B'];

/**
 * Normaliza la respuesta JSON del sumario (items pueden venir como objeto o lista en CADA nivel:
 * diario, seccion, departamento, epigrafe, item). Devuelve una lista plana.
 */
export function normalizeSumario(json, fecha) {
  const out = [];
  const sumario = json && json.data && json.data.sumario;
  if (!sumario) return out;
  const f = fecha || (sumario.metadatos && sumario.metadatos.fecha_publicacion) || null;
  const fechaIso = f && /^\d{8}$/.test(f) ? `${f.slice(0, 4)}-${f.slice(4, 6)}-${f.slice(6, 8)}` : f;
  for (const diario of asArray(sumario.diario)) {
    const diarioId = diario && diario.sumario_diario && diario.sumario_diario.identificador || null;
    for (const sec of asArray(diario && diario.seccion)) {
      for (const dep of asArray(sec.departamento)) {
        const epigrafes = asArray(dep.epigrafe);
        const directos = asArray(dep.item).map((it) => ({ it, epigrafe: null }));
        const viaEpigrafe = epigrafes.flatMap((ep) => asArray(ep.item).map((it) => ({ it, epigrafe: ep.nombre || null })));
        for (const { it, epigrafe } of [...directos, ...viaEpigrafe]) {
          if (!it || !it.identificador) continue;
          out.push({
            identificador: it.identificador,
            titulo: String(it.titulo || '').replace(/\s+/g, ' ').trim(),
            fecha: fechaIso,
            seccion: sec.codigo || null,
            seccionNombre: sec.nombre || null,
            departamentoCodigo: dep.codigo || null,
            departamento: dep.nombre || null,
            epigrafe,
            urlPdf: pickUrl(it.url_pdf),
            urlHtml: it.url_html || `https://www.boe.es/diario_boe/txt.php?id=${it.identificador}`,
            urlXml: it.url_xml || `https://www.boe.es/diario_boe/xml.php?id=${it.identificador}`,
            paginaInicial: it.url_pdf && it.url_pdf.pagina_inicial ? Number(it.url_pdf.pagina_inicial) : null,
            diario: diarioId
          });
        }
      }
    }
  }
  return out;
}

/** Descarga (con caché) los sumarios de [desde, hasta] y devuelve todos los items normalizados + estadísticas honestas. */
export async function fetchSumarios({ desde, hasta, fetcher, log = defaultLog, hoy }) {
  const items = [];
  const dias = { con: 0, sinBoletin: 0, error: [] };
  let n = 0;
  for (const dia of dateRange(desde, hasta)) {
    n++;
    const dow = new Date(dia + 'T12:00:00Z').getUTCDay();
    const url = `${API}/boe/sumario/${ymd(dia)}`;
    try {
      // Hoy: si todavía no hay boletín, el 404 NO se cachea (podría publicarse más tarde).
      const r = await fetcher.get(url, { accept: 'application/json', cache404: dia !== hoy });
      if (r.status === 404) { dias.sinBoletin++; continue; }
      if (r.status !== 200) { dias.error.push({ dia, status: r.status }); continue; }
      const json = JSON.parse(r.body);
      const norm = normalizeSumario(json, ymd(dia));
      items.push(...norm);
      dias.con++;
    } catch (e) {
      dias.error.push({ dia, error: String(e.message || e).slice(0, 120), dow });
    }
    if (n % 50 === 0) log(`  sumarios BOE: ${n} días revisados (${items.length} items)`);
  }
  return { items, dias };
}

export async function fetchConvocatorias({ desde, hasta, fetcher, log, hoy }) {
  const { items, dias } = await fetchSumarios({ desde, hasta, fetcher, log, hoy });
  return {
    items: items.filter((i) => SECCIONES_CONVOCATORIAS.includes(i.seccion)),
    tramites: items.filter((i) => SECCIONES_TRAMITES.includes(i.seccion)),
    cobertura: `${dias.con} boletines revisados entre ${desde} y ${hasta} (${dias.sinBoletin} días sin boletín)`,
    errores: dias.error
  };
}

const ENTM = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&nbsp;': ' ' };
const unesc = (s) => String(s).replace(/&(?:amp|lt|gt|quot|apos|nbsp);/g, (m) => ENTM[m]).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d));

/**
 * Parsea el XML de un documento del BOE (https://www.boe.es/diario_boe/xml.php?id=…).
 * → { meta:{identificador,titulo,departamento,fechaPublicacion,pdf,…}, notas:[…], parrafos:[{cls,txt}], texto }
 */
export function parseDocumentoXml(xml) {
  const tag = (name, src = xml) => { const m = new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`).exec(src); return m ? unesc(m[1].replace(/<[^>]+>/g, '')).trim() : null; };
  const meta = {
    identificador: tag('identificador'), titulo: tag('titulo'), departamento: tag('departamento'),
    fechaPublicacion: (tag('fecha_publicacion') || '').replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') || null,
    fechaDisposicion: (tag('fecha_disposicion') || '').replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') || null,
    pdf: tag('url_pdf') || null, rango: tag('rango')
  };
  const analisis = (/<analisis>([\s\S]*?)<\/analisis>/.exec(xml) || [])[1] || '';
  const notas = [...analisis.matchAll(/<nota\b[^>]*>([\s\S]*?)<\/nota>/g)].map((m) => unesc(m[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim());
  // El cuerpo es el ÚLTIMO <texto> (los anteriores, dentro de <referencias>, son citas de otras disposiciones).
  const ini = xml.lastIndexOf('<texto>'), fin = xml.lastIndexOf('</texto>');
  const cuerpo = ini >= 0 && fin > ini ? xml.slice(ini + 7, fin) : '';
  const parrafos = [...cuerpo.matchAll(/<p\s+class="([^"]*)"[^>]*>([\s\S]*?)<\/p>/g)]
    .map((m) => ({ cls: m[1], txt: unesc(m[2].replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim() })).filter((p) => p.txt);
  return { meta, notas, parrafos, texto: parrafos.map((p) => p.txt).join('\n') };
}

/** Descarga (cacheada) un documento del BOE por identificador. */
export async function fetchDocumento({ fetcher, identificador }) {
  const r = await fetcher.get(`https://www.boe.es/diario_boe/xml.php?id=${identificador}`, { accept: 'application/xml' });
  if (r.status !== 200) return null;
  return parseDocumentoXml(r.body);
}
