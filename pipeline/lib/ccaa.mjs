// Comunidades autónomas (ids estables del contrato §2), provincias/islas y nombres que aparecen en el BOE/BOIB.
import { norm } from './util.mjs';

export const CCAA = [
  { id: 'andalucia', nombre: 'Andalucía', provincias: ['Almería', 'Cádiz', 'Córdoba', 'Granada', 'Huelva', 'Jaén', 'Málaga', 'Sevilla'], organismo: [/comunidad aut[oó]noma de andaluc[ií]a|junta de andaluc[ií]a/] },
  { id: 'aragon', nombre: 'Aragón', provincias: ['Huesca', 'Teruel', 'Zaragoza'], organismo: [/comunidad aut[oó]noma de arag[oó]n|diputaci[oó]n general de arag[oó]n/] },
  { id: 'asturias', nombre: 'Asturias (Principado)', provincias: ['Asturias'], organismo: [/principado de asturias|comunidad aut[oó]noma del principado/] },
  { id: 'illes-balears', nombre: 'Illes Balears', provincias: ['Illes Balears', 'Balears, Illes', 'Baleares', 'Islas Baleares', 'Mallorca', 'Menorca', 'Eivissa', 'Ibiza', 'Formentera'], organismo: [/illes balears|islas baleares|baleares|comunidad aut[oó]noma de las islas baleares|govern de les illes balears/] },
  { id: 'canarias', nombre: 'Canarias', provincias: ['Las Palmas', 'Santa Cruz de Tenerife', 'Canarias'], organismo: [/comunidad aut[oó]noma de canarias|gobierno de canarias/] },
  { id: 'cantabria', nombre: 'Cantabria', provincias: ['Cantabria'], organismo: [/comunidad aut[oó]noma de cantabria|diputaci[oó]n regional de cantabria/] },
  { id: 'castilla-la-mancha', nombre: 'Castilla-La Mancha', provincias: ['Albacete', 'Ciudad Real', 'Cuenca', 'Guadalajara', 'Toledo'], organismo: [/castilla.la mancha/] },
  { id: 'castilla-y-leon', nombre: 'Castilla y León', provincias: ['Ávila', 'Burgos', 'León', 'Palencia', 'Salamanca', 'Segovia', 'Soria', 'Valladolid', 'Zamora'], organismo: [/castilla y le[oó]n/] },
  { id: 'cataluna', nombre: 'Cataluña (Catalunya)', provincias: ['Barcelona', 'Girona', 'Lleida', 'Tarragona', 'Gerona', 'Lérida'], organismo: [/catalu[nñ]a|generalitat de catalunya/] },
  { id: 'comunitat-valenciana', nombre: 'Comunitat Valenciana', provincias: ['Alicante/Alacant', 'Alicante', 'Alacant', 'Castellón/Castelló', 'Castellón', 'Castelló', 'Valencia/València', 'Valencia', 'València'], organismo: [/comunitat valenciana|comunidad valenciana|generalitat valenciana/] },
  { id: 'extremadura', nombre: 'Extremadura', provincias: ['Badajoz', 'Cáceres'], organismo: [/extremadura/] },
  { id: 'galicia', nombre: 'Galicia', provincias: ['A Coruña', 'La Coruña', 'Lugo', 'Ourense', 'Orense', 'Pontevedra'], organismo: [/comunidad aut[oó]noma de galicia|xunta de galicia/] },
  { id: 'madrid', nombre: 'Comunidad de Madrid', provincias: ['Madrid'], organismo: [/comunidad de madrid/] },
  { id: 'murcia', nombre: 'Región de Murcia', provincias: ['Murcia'], organismo: [/regi[oó]n de murcia/] },
  { id: 'navarra', nombre: 'Navarra (C. Foral)', provincias: ['Navarra'], organismo: [/comunidad foral de navarra|gobierno de navarra/] },
  { id: 'pais-vasco', nombre: 'País Vasco (Euskadi)', provincias: ['Araba/Álava', 'Álava', 'Araba', 'Bizkaia', 'Vizcaya', 'Gipuzkoa', 'Guipúzcoa'], organismo: [/pa[ií]s vasco|euskadi|comunidad aut[oó]noma del pa[ií]s vasco/] },
  { id: 'la-rioja', nombre: 'La Rioja', provincias: ['La Rioja'], organismo: [/comunidad aut[oó]noma de la rioja/] },
  { id: 'ceuta', nombre: 'Ceuta', provincias: ['Ceuta'], organismo: [/ciudad (?:aut[oó]noma )?de ceuta/] },
  { id: 'melilla', nombre: 'Melilla', provincias: ['Melilla'], organismo: [/ciudad (?:aut[oó]noma )?de melilla/] }
];
export const ccaaPorId = (id) => CCAA.find((c) => c.id === id) || null;

const PROV_MAP = new Map();
for (const c of CCAA) for (const p of c.provincias) PROV_MAP.set(norm(p), { ccaa: c.id, provincia: p });

/** Nombre de provincia (tal como sale entre paréntesis en el BOE) → { ccaa, provincia } o null. */
export function provinciaAccaa(nombre) {
  const n = norm(nombre);
  if (PROV_MAP.has(n)) return PROV_MAP.get(n);
  // "Alicante/Alacant" → probar cada mitad
  for (const part of String(nombre).split('/')) { const k = norm(part); if (k && PROV_MAP.has(k)) return PROV_MAP.get(k); }
  return null;
}

/** Último paréntesis del texto que sea una provincia conocida: «Ayuntamiento de Dénia (Alicante/Alacant)» */
export function provinciaDelTitulo(titulo) {
  const re = /\(([^()]{2,40})\)/g;
  let m, found = null;
  while ((m = re.exec(titulo))) { const r = provinciaAccaa(m[1]); if (r) found = r; }
  return found;
}

/** Municipios y entes de Illes Balears (sin provincia entre paréntesis el BOE a veces los cita solo por el nombre). */
export const MUNICIPIOS_BALEARES = [
  'Alaior', 'Alaró', 'Alcúdia', 'Algaida', 'Andratx', 'Ariany', 'Artà', 'Banyalbufar', 'Binissalem', 'Bunyola', 'Calvià', 'Campanet', 'Campos',
  'Capdepera', 'Ciutadella de Menorca', 'Consell', 'Costitx', 'Deià', 'Eivissa', 'Es Castell', 'Es Mercadal', 'Es Migjorn Gran', 'Escorca', 'Esporles', 'Estellencs',
  'Felanitx', 'Ferreries', 'Formentera', 'Fornalutx', 'Inca', 'Lloret de Vistalegre', 'Lloseta', 'Llubí', 'Llucmajor', 'Manacor', 'Mancor de la Vall', 'Maó-Mahón', 'Maó', 'Mahón',
  'Maria de la Salut', 'Marratxí', 'Montuïri', 'Muro', 'Palma', 'Palma de Mallorca', 'Petra', 'Pollença', 'Porreres', 'Puigpunyent', 'Sa Pobla', 'Sant Antoni de Portmany',
  'Sant Joan', 'Sant Joan de Labritja', 'Sant Josep de sa Talaia', 'Sant Llorenç des Cardassar', 'Sant Lluís', 'Santa Eugènia', 'Santa Eulària des Riu', 'Santa Margalida',
  'Santa Maria del Camí', 'Santanyí', 'Selva', 'Ses Salines', 'Sineu', 'Son Servera', 'Valldemossa', 'Vilafranca de Bonany'
];
const MUNI_NORM = MUNICIPIOS_BALEARES.map((m) => norm(m));
/** Entes insulares y mancomunidades de Balears. */
export const ENTES_BALEARES = [/consell insular|consejo insular|consell de mallorca|consell de menorca|consell d.eivissa|consell de formentera|mancomunitat|mancomunidad/];

/** ¿El organismo local (Ayuntamiento de X) corresponde EXACTAMENTE a un municipio balear conocido?
 *  Solo se usa cuando el título no trae provincia entre paréntesis (coincidencia exacta: «Muro» no es «Muro de Alcoy»). */
export function esMunicipioBalear(texto) {
  const n = norm(texto);
  const m = /(?:ayuntamiento|ajuntament)\s+(?:de la |del |de |d |des |de ses |de sa |de es )?(.+?)(?:\s+referente\b|\s+por la que\b|$)/.exec(n);
  return !!m && MUNI_NORM.includes(m[1].trim());
}

/** Universidades públicas → comunidad (para decidir si una convocatoria universitaria entra en el pack de una comunidad). */
export const UNIVERSIDADES = [
  ['illes-balears', /illes balears|islas baleares/], ['andalucia', /universidad de (?:almer[ií]a|c[aá]diz|c[oó]rdoba|granada|huelva|ja[eé]n|m[aá]laga|sevilla)|pablo de olavide|internacional de andaluc[ií]a/],
  ['aragon', /universidad de zaragoza/], ['asturias', /universidad de oviedo/], ['canarias', /la laguna|las palmas de gran canaria/], ['cantabria', /universidad de cantabria/],
  ['castilla-la-mancha', /castilla.la mancha/], ['castilla-y-leon', /universidad de (?:burgos|le[oó]n|salamanca|valladolid)/],
  ['cataluna', /universitat (?:de barcelona|aut[oò]noma de barcelona|polit[eè]cnica de catalunya|pompeu fabra|de girona|de lleida|rovira i virgili|oberta de catalunya)|universidad (?:de barcelona|aut[oó]noma de barcelona|polit[eé]cnica de catalu[nñ]a|pompeu fabra|de girona|de lleida|rovira i virgili|oberta de catalu[nñ]a)|universidad de lleida|universidad de girona/],
  ['comunitat-valenciana', /universidad de alicante|universitat d.alacant|jaume i|miguel hern[aá]ndez|polit[eè]cnica de val[eè]ncia|universit(?:at|y) de val[eè]ncia|universitat de valencia/],
  ['extremadura', /universidad de extremadura/], ['galicia', /a coru[nñ]a|santiago de compostela|universidad de vigo|universidade de vigo/],
  ['madrid', /aut[oó]noma de madrid|carlos iii|complutense|universidad de alcal[aá]|polit[eé]cnica de madrid|rey juan carlos/], ['murcia', /universidad de murcia|polit[eé]cnica de cartagena/],
  ['navarra', /p[uú]blica de navarra/], ['pais-vasco', /pa[ií]s vasco|euskal herriko/], ['la-rioja', /universidad de la rioja/]
];
export const UNIVERSIDAD_ESTATAL = /\buned\b|universidad nacional de educaci[oó]n a distancia|internacional men[eé]ndez pelayo|\bunia\b/i;
export function ccaaDeUniversidad(texto) {
  const n = String(texto || '').toLowerCase();
  const m = /de la (universi\w+ [^,]+?),? por la que|universi\w+ (?:de |d.)?[^,]+/i.exec(n);
  const frag = m ? m[0] : n;
  for (const [id, re] of UNIVERSIDADES) if (re.test(frag)) return id;
  return null;
}
