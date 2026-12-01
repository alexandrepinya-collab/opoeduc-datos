import test from 'node:test';
import assert from 'node:assert/strict';
import * as B from '../sources/boib.mjs';
import { createFetcher } from '../lib/http.mjs';
import { fakeFetch, noSleep, tmpDir, fixture } from './helpers.mjs';

test('BOIB: calendario mensual (el mes de la URL es 0-indexado) y boletín', () => {
  const cal = B.parseCalendario(fixture('boib-calendario-nov2026.html'));
  assert.deepEqual(cal.map((c) => [c.dia, c.boletinId]), [[3, '12354'], [5, '12355']]);
  const b = B.parseBoletin(fixture('boib-boletin-12354.html'));
  assert.equal(b.numero, 140);
  assert.match(b.seccionII, /seccio-ii-autoritats-i-personal\/473$/);
});

test('BOIB: sección II → solo «Oposicions i concursos», con organismo, registro y enlaces', () => {
  const items = B.parseSeccionII(fixture('boib-seccion-ii-12354.html'), { boletinId: '12354', fecha: '2026-11-03', numero: 140 });
  assert.ok(items.length >= 5);
  const easib = items.find((i) => i.identificador === 'BOIB-2026-10971');
  assert.ok(easib);
  assert.match(easib.titulo, /borsa de treball/);
  assert.match(easib.departamento, /CONSELLERIA D'EDUCACIÓ/);
  assert.match(easib.urlHtml, /\/ca\/2026\/12354\/721640\//);
  assert.equal(easib.diario, 'BOIB núm. 140');
  assert.equal(easib.fuenteId, 'boib');
  assert.equal(B.esCandidataAcceso(easib), true);
  const listas = items.find((i) => /Resolució de la consellera de Treball, Funció Pública/.test(i.titulo));
  assert.equal(B.esCandidataAcceso(listas), false, 'listas definitivas / actualización de bolsa no son convocatorias');
  assert.equal(B.esCandidataAcceso({ titulo: 'Constitució borsa de treball de treballador/a familiar' }), false);
  assert.equal(B.esCandidataAcceso({ titulo: "Bases convocatòria 2 places de peó i 1 d'operari" }), true);
  assert.deepEqual(B.parseSeccionII('<html>sin secciones</html>', { boletinId: '1', fecha: '2026-01-01', numero: 1 }), []);
});

test('BOIB: «Bases de la convocatoria en: BOIB núm. N, de …» (nota del BOE) → número y fecha', () => {
  assert.deepEqual(B.parseBasesBoib('Bases de la convocatoria en:  «Boletín Oficial de Islas Baleares» núm. 170, de 23 de diciembre de 2025'), { numero: 170, fecha: '2025-12-23' });
  assert.deepEqual(B.parseBasesBoib('BOIB núm. 5, de 3 de enero de 2026'), { numero: 5, fecha: '2026-01-03' });
  assert.equal(B.parseBasesBoib('Bases en el BOP de Madrid'), null);
});

test('BOIB: fetchConvocatorias recorre calendario → boletín → sección II con caché y sin repetir', async () => {
  const ff = fakeFetch((url) => {
    if (url.endsWith('/ca/2026/mes/10')) return { body: fixture('boib-calendario-nov2026.html') };
    if (/\/ca\/2026\/12354\/$/.test(url) || /\/ca\/2026\/12355\/$/.test(url)) return { body: fixture('boib-boletin-12354.html') };
    if (/seccio-ii/.test(url)) return { body: fixture('boib-seccion-ii-12354.html') };
    return { status: 404, body: '' };
  });
  const fetcher = createFetcher({ cacheDir: tmpDir(), fetchImpl: ff, sleepImpl: noSleep, minIntervalMs: 0 });
  const r = await B.fetchConvocatorias({ desde: '2026-11-01', hasta: '2026-11-06', fetcher, hoy: '2026-11-06', log: () => {} });
  assert.ok(r.items.length >= 5);
  assert.equal(new Set(r.items.map((i) => i.identificador)).size, r.items.length, 'sin duplicados');
  assert.deepEqual(r.errores, []);
  assert.match(r.cobertura, /2 boletines/);
});

test('BOIB: la resolución que APRUEBA la convocatoria y además designa el tribunal sí es candidata (1-dic-2026)', () => {
  const ebap = { titulo: 'Resolució de la consellera de Treball, Funció Pública i Diàleg Social per la qual s’aproven la convocatòria, les bases i els exercicis i es designa el Tribunal Qualificador de les proves selectives per a l’ingrés, pel torn lliure, al cos facultatiu superior de l’Administració especial de la Comunitat Autònoma de les Illes Balears' };
  const ibsalut = { titulo: 'Resolució del director general del Servei de Salut de les Illes Balears per la qual s’aproven la convocatòria, les bases, el tribunal qualificador, la prova, el temari i el barem de mèrits que han de regir el procés de selecció' };
  assert.equal(B.esCandidataAcceso(ebap), true);
  assert.equal(B.esCandidataAcceso(ibsalut), true);
  // solo el tribunal (sin aprobar la convocatoria) sigue fuera, igual que la composición de tribunales o un tribunal con otra exclusión
  assert.equal(B.esCandidataAcceso({ titulo: 'Resolució de la consellera de Treball, Funció Pública i Diàleg Social per la qual es designa el Tribunal Qualificador de les proves selectives per a l’ingrés, pel torn lliure, al cos facultatiu superior' }), false);
  assert.equal(B.esCandidataAcceso({ titulo: 'Resolució de la directora general de Personal Docent per la qual es fa pública la composició definitiva dels tribunals del cos de mestres' }), false);
  assert.equal(B.esCandidataAcceso({ titulo: 'Resolució per la qual s’aprova la convocatòria del concurs de trasllats i es designa el tribunal qualificador' }), false, 'las demás exclusiones siguen');
});

test('BOIB: citar la oferta de empleo («corresponent a l’oferta d’ocupació pública») no excluye la convocatoria; aprobar la oferta, sí (1-dic-2026)', () => {
  assert.equal(B.esCandidataAcceso({ titulo: 'Bases específiques que regiran les proves selectives per a la selecció i la provisió definitiva d’una plaça de mestre/mestra d’educació infantil, corresponent a l’oferta d’ocupació pública de l’any 2024, per torn lliure, mitjançant el sistema de concurs oposició' }), true);
  assert.equal(B.esCandidataAcceso({ titulo: 'Resolució de la Presidència de l’Institut Mallorquí d’Afers Socials per la qual s’aproven la convocatòria, les bases específiques i el temari que han de regir el procés selectiu per cobrir les places vacants de l’especialitat Dret, del subgrup A1, de l’oferta d’ocupació pública corresponent als exercicis 2023 i 2025' }), true);
  assert.equal(B.esCandidataAcceso({ titulo: 'Aprovació de l’oferta d’ocupació pública de l’Ajuntament de Sóller per a l’any 2026' }), false);
  assert.equal(B.esCandidataAcceso({ titulo: 'Modificació de l’oferta d’ocupació pública per a l’any 2026 (places de policia local)' }), false);
});
