// node --test estaciones-privadas/siga-urlserver.test.mjs   (sin red: usa el urlserver.js REAL del SIGA, bajado una vez)
// El fixture es js/urlserver.js de siga.inta.gob.ar tal cual se bajó el 21/12/2026 (un solo pedido). Trae, además de las
// líneas vivas, copias viejas dentro de /* … */: vale la primera, la viva.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { urlsSiga, pedidosHorario, BASE } from './siga-horario.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const REAL = fs.readFileSync(path.join(DIR, 'fixtures', 'siga-urlserver-2026-12-21.js'), 'utf8');

test('urlserver.js real: encuentra la URL del listado y la de la serie de 10 min (datohorario)', () => {
  const u = urlsSiga(REAL);
  assert.match(u.estaciones, /^[A-Za-z0-9]+\.php\?param_type=estacionautomatica&param_value=$/);
  assert.ok(u.datoHorario, 'la URL de datohorario tiene que salir del urlserver.js real (antes daba null: bug del 1/12)');
  assert.match(u.datoHorario, /^[A-Za-z0-9]+\.php\?param_type=datohorario&param_value=$/);
  // la viva, no las copias viejas comentadas (http://172.…, drU79….php)
  assert.doesNotMatch(u.datoHorario, /^http|drU79/);
});

test('con la URL del urlserver.js real, a las 03 UTC la ronda SÍ pide la serie (antes: pedidas 0)', () => {
  const ahora = new Date('2026-12-21T03:11:00Z');
  const listado = JSON.stringify([{ id: 101, ultimoRegistro: '2026-12-21T02:50:00Z[UTC]', localidad: 'x' }]);
  const p = pedidosHorario(listado, urlsSiga(REAL).datoHorario, ahora);
  assert.equal(p.length, 1);
  assert.equal(p[0][1], BASE + urlsSiga(REAL).datoHorario + '101');
});

test('control negativo: la regex sin las barras (la de ronda.mjs hasta hoy) NO encuentra la URL en el mismo archivo', () => {
  const vieja = (REAL.match(/^s*var URL_MYSQL_DATO_HORARIOs*=s*'([^']+)'/m) || [])[1] || null;
  assert.equal(vieja, null);
  assert.equal(urlsSiga('').datoHorario, null);
  assert.equal(urlsSiga('var OTRA = \'x\';').estaciones, null);
});

test('ronda.mjs toma las URLs de urlsSiga (no vuelve la regex sin barras)', () => {
  const ronda = fs.readFileSync(path.join(DIR, 'ronda.mjs'), 'utf8');
  assert.match(ronda, /urlsSiga\(await rc\.text\(\)\)/);
  assert.doesNotMatch(ronda, /DATO_HORARIOs\*/);
});
