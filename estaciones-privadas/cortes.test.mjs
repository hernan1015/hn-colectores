// node --test estaciones-privadas/cortes.test.mjs   (sin red ni R2: el reloj se inyecta)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { estadoMarca, marcaNueva, claseError, errorHttp, SEGUIDOS_FRENA, PRUEBA_CADA_H } from './cortes.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const T = (s) => Date.parse(s);
// la marca de Mendoza tal como quedó el 18/12 (3 rondas con corte; la última a las 14:53 ART = 17:53 UTC)
const MENDOZA = { seguidos: 3, actualizado: '2026-12-18T17:53:00.000Z' };

test('marca: sin marca o con menos de 3 cortes seguidos, la red se pide normal', () => {
  assert.equal(estadoMarca(null, T('2026-12-21T12:00:00Z')), 'libre');
  assert.equal(estadoMarca({ seguidos: 0 }, T('2026-12-21T12:00:00Z')), 'libre');
  assert.equal(estadoMarca({ seguidos: SEGUIDOS_FRENA - 1, actualizado: '2026-12-21T11:59:00Z' }, T('2026-12-21T12:00:00Z')), 'libre');
});

test('marca: con 3 cortes queda frenada hasta 6 h después del último pedido; a las 6 h toca la prueba (vence sola)', () => {
  assert.equal(PRUEBA_CADA_H, 6);
  const m = { seguidos: 3, actualizado: '2026-12-18T17:53:00.000Z' };
  assert.equal(estadoMarca(m, T('2026-12-18T18:53:00Z')), 'frenada');            // 1 h después
  assert.equal(estadoMarca(m, T('2026-12-18T23:52:59Z')), 'frenada');            // 5 h 59 min 59 s
  assert.equal(estadoMarca(m, T('2026-12-18T23:53:00Z')), 'probar');             // 6 h justas
  assert.equal(estadoMarca(MENDOZA, T('2026-12-21T12:00:00Z')), 'probar');       // la de Mendoza, hoy: se prueba
  // control negativo: la marca vieja (sin vencimiento) frenaba para siempre; acá a los 3 días ya no está frenada
  assert.notEqual(estadoMarca(MENDOZA, T('2026-12-21T12:00:00Z')), 'frenada');
  // una marca rota (sin fecha) no puede frenar para siempre
  assert.equal(estadoMarca({ seguidos: 5 }, T('2026-12-21T12:00:00Z')), 'probar');
});

test('la prueba: si contesta bien se levanta la marca; si sigue cortando, la marca queda y la próxima es en otras 6 h', () => {
  const ahora = '2026-12-21T12:11:00.000Z';
  const ok = marcaNueva(MENDOZA, 'ok', ahora);
  assert.equal(ok.escribir, true);
  assert.deepEqual(ok.marca, { seguidos: 0, actualizado: ahora, levantada: ahora });
  assert.equal(estadoMarca(ok.marca, T(ahora) + 3600e3), 'libre');

  const corte = marcaNueva(MENDOZA, 'corte', ahora);
  assert.equal(corte.marca.seguidos, 4);
  assert.equal(estadoMarca(corte.marca, T(ahora) + 3600e3), 'frenada');
  assert.equal(estadoMarca(corte.marca, T(ahora) + 6 * 3600e3), 'probar');

  const error = marcaNueva(MENDOZA, 'error', ahora);   // timeout o red: no suma un corte, pero la prueba quedó hecha
  assert.equal(error.escribir, true);
  assert.equal(error.marca.seguidos, 3);
  assert.equal(error.marca.ultima_prueba, ahora);
  assert.equal(estadoMarca(error.marca, T(ahora) + 3600e3), 'frenada');
  assert.equal(estadoMarca(error.marca, T(ahora) + 6 * 3600e3), 'probar');
});

test('la marca de siempre no cambia: sana sin marca no escribe; los cortes suman; un ok con cortes previos los pone en 0', () => {
  assert.equal(marcaNueva(null, 'ok', 'x').escribir, false);
  assert.equal(marcaNueva({ seguidos: 0 }, 'error', 'x').escribir, false);
  assert.equal(marcaNueva(null, 'corte', 'x').marca.seguidos, 1);
  assert.equal(marcaNueva({ seguidos: 2 }, 'corte', 'x').marca.seguidos, 3);
  const r = marcaNueva({ seguidos: 2 }, 'ok', 'x');
  assert.equal(r.escribir, true);
  assert.equal(r.marca.seguidos, 0);
  assert.equal(r.marca.levantada, undefined);          // no estaba frenada: no es un levantamiento
});

test('la clase del error: timeout, red con su código, HTTP con su número, parseo (nunca «error» a secas)', () => {
  const timeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  assert.equal(claseError(timeout), 'timeout');
  assert.equal(claseError(new DOMException('x', 'AbortError')), 'timeout');
  const red = new TypeError('fetch failed', { cause: Object.assign(new Error('getaddrinfo ENOTFOUND algo.gob.ar'), { code: 'ENOTFOUND' }) });
  assert.equal(claseError(red), 'red ENOTFOUND');
  const reset = new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'ECONNRESET' }) });
  assert.equal(claseError(reset), 'red ECONNRESET');
  assert.equal(claseError(new TypeError('fetch failed')), 'red');
  const tcp = new TypeError('fetch failed', { cause: Object.assign(new Error('x'), { code: 'UND_ERR_CONNECT_TIMEOUT' }) });
  assert.equal(claseError(tcp), 'timeout');
  assert.equal(claseError(errorHttp(404, 'urlserver')), 'http 404');
  assert.equal(claseError(errorHttp(502)), 'http 502');
  let sx; try { JSON.parse('<html>'); } catch (e) { sx = e; }
  assert.equal(claseError(sx), 'parseo');
  assert.equal(claseError(Object.assign(new Error('sin URL'), { codigo: 'sin_url' })), 'sin_url');
  assert.equal(claseError(new Error('cualquier otra')), 'otro');
  // control negativo: el resumen público no lleva URLs ni el mensaje crudo de la causa
  const conUrl = new TypeError('fetch failed', { cause: Object.assign(new Error('connect https://agromet.eeaoc.gob.ar/x'), { code: 'https://x' }) });
  assert.equal(claseError(conUrl), 'red');
  for (const e of [timeout, red, reset, tcp, sx, conUrl]) assert.doesNotMatch(claseError(e), /https?:|gob\.ar|\//);
});

test('ronda.mjs usa la marca que vence y anota la clase del error (no «error» a secas, no la marca sin vencimiento)', () => {
  const ronda = fs.readFileSync(path.join(DIR, 'ronda.mjs'), 'utf8');
  assert.match(ronda, /estadoMarca\(marcas\[fuente\], ahora\.getTime\(\)\)/);
  assert.match(ronda, /resumen\[red\.id\] = 'error ' \+ claseError\(e\)/);
  assert.match(ronda, /resumen\.weathercloud = 'error ' \+ claseError\(e\)/);
  // control negativo: las formas viejas ya no están
  assert.doesNotMatch(ronda, /resumen\[red\.id\] = 'error';/);
  assert.doesNotMatch(ronda, /\.seguidos >= 3;/);
});
