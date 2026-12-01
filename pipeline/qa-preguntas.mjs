#!/usr/bin/env node
// node pipeline/qa-preguntas.mjs packs/illes-balears/2026.11/pack.json   → métricas de calidad de las preguntas (JSON)
import fs from 'node:fs';
import { metricasPreguntas } from './lib/qa.mjs';
const f = process.argv[2];
if (!f) { console.error('uso: node pipeline/qa-preguntas.mjs <pack.json>'); process.exit(2); }
const pack = JSON.parse(fs.readFileSync(f, 'utf8'));
console.log(JSON.stringify(metricasPreguntas(pack.preguntas), null, 2));
