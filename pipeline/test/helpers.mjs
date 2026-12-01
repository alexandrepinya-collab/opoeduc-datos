// Utilidades de los tests (sin red, sin claves).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const fixture = (n) => fs.readFileSync(path.join(HERE, 'fixtures', n), 'utf8');
export const tmpDir = (p = 'opoeduc-pipe-') => fs.mkdtempSync(path.join(os.tmpdir(), p));

/** fetch simulado: responde según una función (url, init) → {status, body, headers?}. Cuenta llamadas. */
export function fakeFetch(handler) {
  const calls = [];
  const f = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const r = await handler(String(url), init, calls.length);
    const headers = new Map(Object.entries(r.headers || {}));
    return { status: r.status ?? 200, ok: (r.status ?? 200) >= 200 && (r.status ?? 200) < 300, headers: { get: (k) => headers.get(k.toLowerCase()) ?? null }, text: async () => r.body ?? '', json: async () => JSON.parse(r.body ?? 'null') };
  };
  f.calls = calls;
  return f;
}
export const noSleep = async () => {};

/** Pack mínimo y válido para los tests de validación/publicación. */
export function packValido() {
  const texto = 'Los interesados podrán, en cualquier momento del procedimiento anterior al trámite de audiencia, aducir alegaciones y aportar documentos u otros elementos de juicio.';
  return {
    schema: 1, ccaa: 'illes-balears', nombre: 'Illes Balears', version: '2026.11', generatedAt: '2026-11-06T18:00:00Z', ventana: { desde: '2026-01-01', hasta: '2026-11-06' },
    fuentes: [{ id: 'boe', nombre: 'BOE', url: 'https://www.boe.es', cobertura: 'prueba', consultadoEn: '2026-11-06T18:00:00Z' }],
    areas: [{ id: 'local', nombre: 'Administración Local', ilustracion: 'ill-local' }, { id: 'estado', nombre: 'Administración General', ilustracion: 'ill-estado' }],
    oposiciones: [
      { id: 'BOE-A-2026-4711', area: 'local', ambito: 'local', titulo: 'Resolución … Ayuntamiento de Palma (Illes Balears), referente a la convocatoria para proveer varias plazas.', organismo: 'Ayuntamiento de Palma', grupo: null, plazas: 3, estado: 'cerrada', publicadoEn: '2026-02-28',
        plazoSolicitudes: { dias: 20, tipo: 'habiles', hasta: '2026-03-27' }, provincia: 'Illes Balears', temarioId: 'tem-abc', fuente: { id: 'boe', identificador: 'BOE-A-2026-4711', url: 'https://www.boe.es/diario_boe/txt.php?id=BOE-A-2026-4711', pdf: null } },
      { id: 'BOE-A-2026-85', area: 'estado', ambito: 'estado', titulo: 'Orden … convoca proceso selectivo', organismo: 'Ministerio', grupo: 'C1', plazas: null, estado: 'desconocido', publicadoEn: '2026-01-02',
        plazoSolicitudes: { dias: null, tipo: null, hasta: null }, provincia: null, temarioId: null, fuente: { id: 'boe', identificador: 'BOE-A-2026-85', url: 'https://www.boe.es/diario_boe/txt.php?id=BOE-A-2026-85', pdf: 'https://www.boe.es/boe/dias/2026/01/02/pdfs/BOE-A-2026-85.pdf' } }
    ],
    temarios: [{ id: 'tem-abc', oposicionIds: ['BOE-A-2026-4711'], fuente: { identificador: 'BOE-A-2026-4711', extraidoPorIA: false, verificado: true },
      temas: [{ n: 1, titulo: 'La Constitución Española', bloque: null, leyes: [{ ley: 'Ley 39/2015', boeId: 'BOE-A-2015-10565', arts: ['76'] }] }] }],
    leyes: [{ id: 'BOE-A-2015-10565#a76', ley: 'Ley 39/2015', boeId: 'BOE-A-2015-10565', articulo: '76', titulo: 'Alegaciones', texto, consolidadoHasta: '20161002', url: 'https://www.boe.es/buscar/act.php?id=BOE-A-2015-10565' }],
    preguntas: [{ id: 'q-0123456789ab', oposicionIds: [], temarioId: null, temaN: null, enunciado: '¿Cuándo pueden aducir alegaciones los interesados?', opciones: ['Antes del trámite de audiencia', 'Solo tras la resolución', 'Nunca', 'Solo con abogado'], correcta: 0,
      justificacion: 'El art. 76 de la Ley 39/2015 dice «en cualquier momento del procedimiento anterior al trámite de audiencia».', nivel: 'medio', fuente: { leyId: 'BOE-A-2015-10565#a76', ley: 'Ley 39/2015', articulo: '76' }, origen: 'ia', verificada: true }]
  };
}
