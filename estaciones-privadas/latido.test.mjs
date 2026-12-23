// node --test estaciones-privadas/latido.test.mjs   (fix/robot-trabada: el latido de la cadena y la hora «hecha»)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { latidor, horaHecha, CLAVE_LATIDO, LATIDO_CADA_MS } from './latido.mjs';

const RONDA = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'ronda.mjs'), 'utf8');

test('latido: escribe { t, fase } en _rondas/_latido.json; como mucho uno cada 2 min, salvo forzado', async () => {
  let t = Date.parse('2026-12-22T22:11:00Z');
  const escritos = [];
  const latir = latidor(async (k, c) => { escritos.push([k, JSON.parse(c)]); }, { reloj: () => t });
  assert.equal(await latir('empieza', true), true);
  t += 30e3; assert.equal(await latir('weatherlink'), false);
  t += LATIDO_CADA_MS; assert.equal(await latir('weatherlink'), true);
  t += 1e3; assert.equal(await latir('termina', true), true);
  assert.deepEqual(escritos.map(([k, c]) => [k, c.fase]), [[CLAVE_LATIDO, 'empieza'], [CLAVE_LATIDO, 'weatherlink'], [CLAVE_LATIDO, 'termina']]);
  assert.equal(escritos[0][1].t, '2026-12-22T22:11:00.000Z');
  assert.ok(CLAVE_LATIDO.startsWith('estaciones-internas/_rondas/'));
});

test('latido: si R2 falla no corta la ronda', async () => {
  const latir = latidor(async () => { throw new Error('r2'); });
  assert.equal(await latir('empieza', true), false);
});

test('hora hecha: sólo con el resumen del final; la marca de una ronda INTERRUMPIDA (sólo empezo) se rehace', () => {
  assert.equal(horaHecha(null), false);
  assert.equal(horaHecha(Buffer.from(JSON.stringify({ empezo: '2026-12-22T23:11:00Z' }))), false, 'la del 22/12 23Z: cancelada antes de WeatherLink');
  assert.equal(horaHecha(Buffer.from(JSON.stringify({ empezo: '2026-12-22T21:11:00Z', resumen: { minutos: 50 } }))), true);
  assert.equal(horaHecha(Buffer.from('{roto')), true, 'ilegible: no repetir por las dudas');
});

test('ronda.mjs: usa horaHecha para la marca de la hora y late al empezar, al terminar, en cada pedido y en las heladas', () => {
  assert.match(RONDA, /const previa = await r2\.leer\(kHecha\);\nif \(horaHecha\(previa\)\)/);
  assert.ok(!/if \(await r2\.leer\(kHecha\)\)/.test(RONDA), 'ya no alcanza con que la marca exista');
  for (const fase of ['empieza', 'termina', 'helada', 'weatherlink']) assert.ok(RONDA.includes(`latir('${fase}'`), fase);
  assert.ok(RONDA.includes('await latir(red.id);'), 'late en cada pedido de las redes');
  // la mini de heladas late ANTES de salir por «no toca» (fuera de temporada es lo normal en verano)
  assert.ok(RONDA.indexOf("latir('helada', true)") < RONDA.indexOf("if (!g.toca)"));
});
