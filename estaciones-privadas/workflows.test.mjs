// node --test estaciones-privadas/workflows.test.mjs   (lee los .yml.txt: el token de pc-nanci no tiene permiso «workflow»;
// local los copia a .github/workflows/). Informe estaciones-r2-2112, puntos 3 y 5.
//   · SIPAN y METAR corren UNA vez: sólo pg_cron (0148 sipan-disparo, 0159 metar), sin `schedule:` de GitHub.
//   · El respaldo de la cadena de estaciones-privadas, cada hora a los :11.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const leer = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');
/** Las líneas activas (sin comentarios) del bloque `on:` de un workflow. */
function bloqueOn(texto) {
  const lineas = texto.split('\n').map((l) => l.replace(/\s+#.*$/, '')).filter((l) => !/^\s*#/.test(l));
  const i = lineas.findIndex((l) => /^on:\s*$/.test(l));
  if (i < 0) return [];
  const fin = lineas.findIndex((l, j) => j > i && /^\S/.test(l));
  return lineas.slice(i + 1, fin < 0 ? undefined : fin);
}
const tieneSchedule = (t) => bloqueOn(t).some((l) => /^\s+schedule\s*:/.test(l));
const tieneDispatch = (t) => bloqueOn(t).some((l) => /^\s+workflow_dispatch\s*:/.test(l));
const crones = (t) => bloqueOn(t).map((l) => (l.match(/^\s*-\s*cron:\s*'([^']+)'/) || [])[1]).filter(Boolean);

test('el detector funciona (control negativo: un workflow con schedule da true)', () => {
  const con = "name: x\non:\n  schedule:\n    - cron: '23 0,6,12,18 * * *'\n  workflow_dispatch:\njobs:\n  a:\n";
  const sin = "name: x\n# schedule: comentado no cuenta\non:\n  workflow_dispatch:\njobs:\n  a:\n    schedule: no-es-del-on\n";
  assert.equal(tieneSchedule(con), true);
  assert.deepEqual(crones(con), ['23 0,6,12,18 * * *']);
  assert.equal(tieneSchedule(sin), false);
  assert.equal(tieneDispatch(sin), true);
});

test('SIPAN: sin schedule de GitHub (lo dispara pg_cron, 0148); sigue aceptando workflow_dispatch', () => {
  const t = leer('sipan-alto-valle/sipan-alto-valle.workflow.yml.txt');
  assert.equal(tieneSchedule(t), false);
  assert.equal(tieneDispatch(t), true);
  assert.match(t, /^name: colector-sipan-alto-valle$/m);
});

test('METAR: sin schedule de GitHub (lo dispara pg_cron, 0159); sigue aceptando workflow_dispatch', () => {
  const t = leer('metar/metar.workflow.yml.txt');
  assert.equal(tieneSchedule(t), false);
  assert.equal(tieneDispatch(t), true);
  assert.match(t, /^name: colector-metar$/m);
});

test('estaciones-privadas: el cron de respaldo de la cadena, cada hora a los :11', () => {
  const t = leer('estaciones-privadas/estaciones-privadas.workflow.yml.txt');
  assert.deepEqual(crones(t), ['11 * * * *']);
  assert.equal(tieneDispatch(t), true);
});
