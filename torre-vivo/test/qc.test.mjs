// Tests del CONTROL DE CALIDAD (parte b). Control negativo: la media hora sana no lleva ninguna bandera.
// Correr: node --test torre-vivo/test/qc.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { qcMediaHora, cierreDia, qcSerie } from '../lib/qc.mjs';
import { filaSana } from './ayuda.mjs';

const T = Date.UTC(2018, 11, 1, 15, 0);
const cfg = { sectorAtras: [150, 210] };

test('CONTROL NEGATIVO: una media hora sana (de día y de noche turbulenta) no lleva banderas', () => {
  assert.deepEqual(qcMediaHora(filaSana(T), { cfg }).banderas, []);
  assert.deepEqual(qcMediaHora(filaSana(T, { SW_IN: 0, USTAR: 0.3, FC: 4 }), { cfg }).banderas, []);
});

test('lluvia en la media hora o en la anterior marca FC y LE (no H)', () => {
  const q = qcMediaHora(filaSana(T, { P: 0.4 }), { cfg });
  assert.ok(q.banderas.includes('lluvia')); assert.equal(q.marcados.FC, true); assert.equal(q.marcados.H, false);
  assert.ok(qcMediaHora(filaSana(T), { anterior: filaSana(T - 1800e3, { P: 1 }), cfg }).banderas.includes('lluvia'));
});

test('señal baja del analizador marca FC y LE', () => {
  const q = qcMediaHora(filaSana(T, { SIGNAL_IRGA: 70 }), { cfg });
  assert.deepEqual(q.banderas, ['señal']);
});

test('viento desde atrás de la torre (sector configurado, también cruzando 0°)', () => {
  assert.ok(qcMediaHora(filaSana(T, { WD: 180 }), { cfg }).banderas.includes('viento de atrás'));
  assert.ok(qcMediaHora(filaSana(T, { WD: 5 }), { cfg: { sectorAtras: [340, 20] } }).banderas.includes('viento de atrás'));
  assert.ok(!qcMediaHora(filaSana(T, { WD: 90 }), { cfg: { sectorAtras: [340, 20] } }).banderas.includes('viento de atrás'));
  assert.deepEqual(qcMediaHora(filaSana(T, { WD: 180 }), { cfg: {} }).banderas, [], 'sin sector configurado no se evalúa');
});

test('noche sin turbulencia (u* bajo) marca sólo FC; de día con u* bajo no', () => {
  const q = qcMediaHora(filaSana(T, { SW_IN: 0, USTAR: 0.05 }), { cfg });
  assert.deepEqual(q.banderas, ['noche sin turbulencia']); assert.equal(q.marcados.LE, false);
  assert.deepEqual(qcMediaHora(filaSana(T, { SW_IN: 500, USTAR: 0.05 }), { cfg }).banderas, []);
});

test('bandera de estacionariedad 2 y valores fuera de rango', () => {
  assert.ok(qcMediaHora(filaSana(T, { FC_SSITC_TEST: 2 }), { cfg }).banderas.includes('estacionariedad/ITC'));
  assert.ok(qcMediaHora(filaSana(T, { LE: 1500 }), { cfg }).banderas.includes('LE fuera de rango'));
});

test('cierre del balance por día: ~0,8 está bien, 0,4 no; con poca energía no se evalúa', () => {
  const dia = (fH, fLE) => Array.from({ length: 48 }, (_, i) => { const sol = Math.max(0, Math.sin((i - 12) / 24 * Math.PI)); return filaSana(T + i * 1800e3, { NETRAD: 600 * sol - 50, G: 60 * sol - 5, H: fH * 540 * sol, LE: fLE * 540 * sol }); });
  const bien = cierreDia(dia(0.3, 0.5));
  assert.equal(bien.evaluado, true); assert.equal(bien.ok, true); assert.ok(bien.cierre > 0.6 && bien.cierre < 1.2, String(bien.cierre));
  const mal = cierreDia(dia(0.15, 0.25));
  assert.equal(mal.ok, false);
  const nublado = cierreDia(Array.from({ length: 48 }, (_, i) => filaSana(T + i * 1800e3, { NETRAD: 10, G: 1, H: 1, LE: 1 })));
  assert.equal(nublado.evaluado, false);
});

test('qcSerie cuenta los porcentajes de datos buenos', () => {
  // (con `ms`: la fila anterior es contexto sólo si es la media hora inmediatamente anterior)
  const s = qcSerie([filaSana(T, { ms: T }), filaSana(T + 1800e3, { P: 2, ms: T + 1800e3 }), filaSana(T + 3600e3, { ms: T + 3600e3 }), filaSana(T + 5400e3, { ms: T + 5400e3 })], cfg);
  assert.equal(s.buenosPct.H, 100); assert.equal(s.buenosPct.FC, 50);      // la de lluvia y la siguiente
  assert.equal(s.motivos.lluvia, 2);
});
