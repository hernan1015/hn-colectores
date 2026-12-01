// node --test estaciones-privadas/respuesta.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clasificar, contador, MAX_SALTEADAS_SEGUIDAS } from './respuesta.mjs';

const resp = (status, tipo) => ({ status, headers: { get: (k) => (k === 'content-type' ? tipo : null) } });
/* la regla de antes (esCorte de ronda.mjs hasta el 30/11), para el control negativo */
const esCorteViejo = (r) => r.status === 403 || r.status === 429 || r.status >= 500 || !(r.headers.get('content-type') || '').includes('json');

/* lo que pasó el 27/11: 164 estaciones bien y la 165 contesta una página HTML */
function ronda(decidir) {
  const lista = Array.from({ length: 423 }, (_, i) => (i === 164 ? resp(404, 'text/html; charset=utf-8') : resp(200, 'application/json')));
  let leidas = 0, corte = false;
  for (const r of lista) { if (decidir(r)) { corte = true; break; } if (r.status === 200) leidas++; }
  return { leidas, corte };
}

test('403, 429 y 5xx cortan la red; 404 o HTML saltean SÓLO esa estación; 200 con JSON entra', () => {
  assert.equal(clasificar(resp(403, 'text/html')), 'corte');
  assert.equal(clasificar(resp(429, 'application/json')), 'corte');
  assert.equal(clasificar(resp(503, 'text/html')), 'corte');
  assert.equal(clasificar(resp(404, 'text/html')), 'saltar');
  assert.equal(clasificar(resp(200, 'text/html')), 'saltar');
  assert.equal(clasificar(resp(200, null)), 'saltar');
  assert.equal(clasificar(resp(200, 'application/json; charset=utf-8')), 'ok');
});

test('la ronda del 27/11: con la regla nueva se leen 422 y no hay corte; control negativo: con la vieja, 164 y corte', () => {
  const cuenta = contador();
  const nueva = ronda((r) => { const c = clasificar(r); return c === 'corte' || cuenta.paso(c); });
  assert.deepEqual(nueva, { leidas: 422, corte: false });
  assert.deepEqual(ronda(esCorteViejo), { leidas: 164, corte: true });
});

test('muchas salteadas SEGUIDAS = la red cambió: se corta; una buena en el medio reinicia la cuenta', () => {
  const c = contador();
  for (let i = 0; i < MAX_SALTEADAS_SEGUIDAS; i++) assert.equal(c.paso('saltar'), false);
  assert.equal(c.paso('saltar'), true);
  const d = contador();
  for (let i = 0; i < MAX_SALTEADAS_SEGUIDAS; i++) d.paso('saltar');
  d.paso('ok');
  assert.equal(d.seguidas, 0);
  assert.equal(d.paso('saltar'), false);
});
