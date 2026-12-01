// node --test estaciones-privadas/ina-diaria.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pedidosLluviaDiaria, seriesLluviaDiaria, HORA_UTC, VENTANA_DIAS, POR_PEDIDO } from './ina-diaria.mjs';
import ina from '../estaciones-parseo/fuentes/ina.mjs';

const A = new Date(Date.UTC(2026, 11, 1, HORA_UTC, 11));       // 1/12 15:11 UTC, la ronda que toca
const serie = (id, varId, fin, extra = {}) => ({ id, var: { id: varId }, procedimiento: { id: 1 }, date_range: { timeend: fin },
  estacion: { id: 9000 + id, nombre: 'Prueba ' + id, pais: 'Argentina', public: true, geom: { coordinates: [-60.5, -34.5] } }, ...extra });
const FILAS = [serie(1, 1, '2026-11-29T09:00:00'), serie(2, 1, '2026-11-28T09:00:00'), serie(3, 1, '2023-01-01T09:00:00'),
  serie(4, 53, '2026-12-01T14:00:00'), serie(5, 1, '2026-11-30T09:00:00', { procedimiento: { id: 2 } })];
/* la API del INA filtra por el COMIENZO de la observación (verificado el 1/12) */
const api = (obs, ini, fin) => obs.filter((o) => Date.parse(o.timestart) >= Date.parse(ini) && Date.parse(o.timestart) <= Date.parse(fin));
const DIARIA = { series_id: 1, timestart: '2026-11-30T12:00:00.000Z', timeend: '2026-12-01T12:00:00.000Z', valor: 7.5 };
const param = (url, k) => new URL(url).searchParams.get(k);

test('sólo una vez por día (a las 15 UTC); las series de lluvia diaria activas, de medición directa; 4 días de ventana', () => {
  assert.deepEqual(seriesLluviaDiaria(FILAS, A), [1, 2]);                 // ni la vieja (2023), ni la de otra variable, ni la de otro procedimiento
  const p = pedidosLluviaDiaria(FILAS, A, 18);
  assert.equal(p.length, 1);
  assert.equal(p[0][0], 'obs_18');                                        // sigue la numeración de la ronda: el parseo la lee igual
  assert.equal(param(p[0][1], 'series_id'), '1,2');
  assert.equal(Date.parse(param(p[0][1], 'timeend')) - Date.parse(param(p[0][1], 'timestart')), VENTANA_DIAS * 864e5);
  for (let h = 0; h < 24; h++) if (h !== HORA_UTC) assert.deepEqual(pedidosLluviaDiaria(FILAS, new Date(Date.UTC(2026, 11, 1, h, 11))), []);
});

test('de a 150 series por pedido: 932 activas → 7 pedidos', () => {
  const muchas = Array.from({ length: 932 }, (_, i) => serie(i + 1, 1, '2026-11-29T09:00:00'));
  const p = pedidosLluviaDiaria(muchas, A);
  assert.equal(p.length, Math.ceil(932 / POR_PEDIDO));
  assert.deepEqual(p.map((x) => x[0]), ['obs_0', 'obs_1', 'obs_2', 'obs_3', 'obs_4', 'obs_5', 'obs_6']);
});

test('control negativo: con la ventana de 6 h la API no devuelve el dato diario; con la de 4 días, sí', () => {
  const iso = (d) => d.toISOString();
  assert.equal(api([DIARIA], iso(new Date(A.getTime() - 6 * 3600e3)), iso(A)).length, 0);     // lo que pasaba
  const [, url] = pedidosLluviaDiaria(FILAS, A)[0];
  assert.equal(api([DIARIA], param(url, 'timestart'), param(url, 'timeend')).length, 1);
});

test('de punta a punta con el parser del INA: la parte nueva entra como lluvia de 24 h (lluvia_periodo_min 1440)', () => {
  const [nombre] = pedidosLluviaDiaria(FILAS, A, 0)[0];
  const ronda = { partes: { series: { status: 200, cuerpo: JSON.stringify(FILAS) }, [nombre]: { status: 200, cuerpo: JSON.stringify([DIARIA]) } } };
  const r = ina.leer(ronda);
  const l = r.lecturas.find((x) => x.lluvia_mm != null);
  assert.ok(l, 'la lluvia diaria tiene que entrar');
  assert.equal(l.lluvia_mm, 7.5);
  assert.equal(l.lluvia_periodo_min, 1440);
  assert.equal(l.instante, Date.parse(DIARIA.timeend));
  assert.equal(l.tipo, 'registro');
});
