// node --test estaciones-privadas/siga-horario.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pedidosHorario, clasificar, resumenHorario, CADA_HORAS, PARTES_INACTIVAS } from './siga-horario.mjs';

const ahora = new Date('2026-12-01T03:11:00Z');
const hace = (h) => new Date(ahora.getTime() - h * 3600e3).toISOString().replace('Z', 'Z[UTC]').replace('.000', '');
const listado = JSON.stringify([
  { id: 101, ultimoRegistro: hace(1), localidad: 'x' }, { id: 102, ultimoRegistro: hace(24 * 6), localidad: 'x' },
  { id: 103, ultimoRegistro: hace(24 * 30), localidad: 'x' }, { id: 104, localidad: 'x' }, { id: 112, localidad: 'x' },
  { id: 105, ultimoRegistro: hace(1), localidad: 'loc_prueba' }]);
const URL = 'ETW.php?param_type=datohorario&param_value=';

test('activas = ultimoRegistro de los últimos 7 días; las de prueba afuera', () => {
  assert.deepEqual(clasificar(listado, ahora.getTime()), { activas: ['101', '102'], inactivas: ['103', '104', '112'] });
});

test('cada 3 h: todas las activas + 1/8 de las inactivas; en las otras horas, nada', () => {
  const p = pedidosHorario(listado, URL, ahora);            // 03 UTC → vuelta 1 → ids con id % 8 === 1
  assert.deepEqual(p.map((x) => x[0]), ['h_101', 'h_102']);  // ninguna inactiva con id % 8 === 1 (103→7, 104→0, 112→0)
  assert.equal(p[0][1], 'https://siga.inta.gob.ar/' + URL + '101');
  const p0 = pedidosHorario(listado, URL, new Date('2026-12-01T00:11:00Z'));   // vuelta 0 → 104 y 112
  assert.deepEqual(p0.map((x) => x[0]), ['h_101', 'h_102', 'h_104', 'h_112']);
  for (let h = 0; h < 24; h++) if (h % CADA_HORAS) assert.deepEqual(pedidosHorario(listado, URL, new Date(Date.UTC(2026, 11, 1, h, 11))), []);
  assert.deepEqual(pedidosHorario(listado, null, ahora), []);
  assert.equal(24 / CADA_HORAS, PARTES_INACTIVAS);          // cada inactiva se mira una vez por día
});

test('el resumen público sólo lleva cantidades (control negativo: ningún id)', () => {
  const partes = { estaciones: { status: 200, cuerpo: '[]' }, h_101: { status: 200, cuerpo: '[{"fecha":"x"}]' }, h_104: { status: 200, cuerpo: '' }, h_112: { status: 404, cuerpo: '<html>' } };
  const r = resumenHorario(partes);
  assert.deepEqual(r, { pedidas: 3, con_datos: 1, vacias: 1, otras: 1 });
  assert.doesNotMatch(JSON.stringify(r), /101|104|112/);
});
