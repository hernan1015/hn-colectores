// node --test estaciones-privadas/entrerios.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESTACIONES_ER, pedidosEntreRios } from './entrerios.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));

test('Entre Ríos: sin concordia (404 todo el período 7-21/12); quedan 19, sin repetidas', () => {
  assert.ok(!ESTACIONES_ER.includes('concordia'));
  assert.equal(ESTACIONES_ER.length, 19);
  assert.equal(new Set(ESTACIONES_ER).size, ESTACIONES_ER.length);
  const p = pedidosEntreRios();
  assert.equal(p.length, 19);
  assert.deepEqual(p[0], ['basavilbaso', 'https://www.hidraulica.gob.ar/ema/ema-basavilbaso/downld08.txt']);
  assert.ok(p.every(([, u]) => !u.includes('concordia')));
});

test('ronda.mjs pide Entre Ríos desde entrerios.mjs (control negativo: la lista vieja con concordia ya no está)', () => {
  const ronda = fs.readFileSync(path.join(DIR, 'ronda.mjs'), 'utf8');
  assert.match(ronda, /id: 'entrerios', pedidos: async \(\) => pedidosEntreRios\(\)/);
  assert.doesNotMatch(ronda, /'concordia'/);
});
