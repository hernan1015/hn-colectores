// node --test estaciones-privadas/ina-obs.test.mjs     (con HN_PGLITE=<…>/node_modules/@electric-sql/pglite corre también el de la base)
// [30/12] La ventana de 12 h del INA (ina-obs.mjs). Todo inventado: ningún dato real y ningún pedido a la red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pedidosObservaciones, VENTANA_H, POR_PEDIDO } from './ina-obs.mjs';
import ina from '../estaciones-parseo/fuentes/ina.mjs';
import { limpiar, HORAS_INSTANTANEA } from '../estaciones-parseo/lib/calidad.mjs';
import { correr } from '../estaciones-parseo/parsear.mjs';
import { conectarPglite } from '../estaciones-parseo/lib/base.mjs';
import { SIN_PGLITE, PGlite } from '../estaciones-parseo/test/ayuda.mjs';

const H = 3600e3, BASE = 'https://ejemplo.invalid/';
const T = (s) => Date.parse(`2026-01-10T${s}Z`);
const param = (url, k) => new URL(url).searchParams.get(k);
const estacion = { id: 9501, nombre: 'Prueba 51', pais: 'Argentina', public: true, geom: { coordinates: [-60.45, -34.45] } };
const SERIES = JSON.stringify([53, 58].map((v, i) => ({ id: 99001 + i, var: { id: v }, procedimiento: { id: 1 }, estacion })));
const iso = (ms) => new Date(ms).toISOString();

/** El INA de mentira: temperatura y humedad por hora; las de 02Z a 08Z se cargan TODAS JUNTAS a las 09:27Z. Filtra por timestart. */
function api(url, cuando) {
  const ini = Date.parse(param(url, 'timestart')), fin = Date.parse(param(url, 'timeend')), out = [];
  for (let t = T('00:00:00') - 24 * H; t <= cuando; t += H) {
    const cargada = t >= T('02:00:00') && t <= T('08:00:00') ? T('09:27:00') : t + 5 * 60e3;
    if (cargada > cuando || t < ini || t > fin) continue;
    for (const [i, v] of [[0, 20], [1, 60]]) out.push({ series_id: 99001 + i, timestart: iso(t), timeend: iso(t), valor: v });
  }
  return out;
}
/** Una ronda guardada: arranca en `leido` y le pide al INA un minuto después. `ventana` recorta (el control negativo: 6 h). */
function ronda(leido, { ventana = VENTANA_H, filtro = () => true } = {}) {
  const hasta = new Date(leido + 60e3);
  let [[nombre, url]] = pedidosObservaciones([99001, 99002], hasta, BASE);
  if (ventana !== VENTANA_H) url = url.replace(/timestart=[^&]+/, 'timestart=' + iso(hasta.getTime() - ventana * H));
  return { leido: iso(leido), partes: { series: { status: 200, cuerpo: SERIES }, [nombre]: { status: 200, cuerpo: JSON.stringify(api(url, hasta.getTime()).filter(filtro)) } } };
}
const entran = (r) => limpiar(ina.leer(r).lecturas, Date.parse(r.leido));

test('la ventana: 12 h, de a 150 series, con la numeración obs_N que lee el parseo; y es la que usa la ronda', () => {
  const p = pedidosObservaciones(Array.from({ length: 310 }, (_, i) => i + 1), new Date(T('15:11:07.900')), BASE);
  assert.deepEqual(p.map((x) => x[0]), ['obs_0', 'obs_1', 'obs_2']);
  assert.deepEqual(p.map((x) => param(x[1], 'series_id').split(',').length), [POR_PEDIDO, POR_PEDIDO, 10]);
  assert.equal(param(p[0][1], 'timestart'), '2026-01-10T03:11:08Z');
  assert.equal(param(p[0][1], 'timeend'), '2026-01-10T15:11:07Z');
  assert.equal(VENTANA_H, HORAS_INSTANTANEA, 'la ventana y la regla de edad del parseo son la misma: más de 12 h se bajaría para tirar');
  const src = fs.readFileSync(new URL('./ronda.mjs', import.meta.url), 'utf8');
  assert.match(src, /\.\.\.pedidosObservaciones\(ids, new Date\(\), B\)/);
  assert.doesNotMatch(src, /observaciones\?tipo=/, 'la ronda no arma otra ventana por su cuenta');
});

test('las 12 h justas entran: la edad se mide desde el arranque de la ronda, y el pedido sale después', () => {
  for (const atraso of [0, 900, 60e3, 40 * 60e3]) {           // lo que tarda la ronda en llegar al INA
    const leido = T('15:11:07.400'), hasta = new Date(leido + atraso);
    const mas_vieja = Date.parse(param(pedidosObservaciones([1], hasta, BASE)[0][1], 'timestart'));
    const lec = [{ estacion_id: '1', instante: mas_vieja, tipo: 'instantanea', temp_c: 20 }];
    assert.equal(limpiar(lec, leido).lecturas.length, 1, `atraso ${atraso} ms`);
  }
  // control negativo: si la edad se midiera al parsear (40 min después), la más vieja quedaría afuera
  const leido = T('15:11:07'), vieja = Date.parse(param(pedidosObservaciones([1], new Date(leido), BASE)[0][1], 'timestart'));
  assert.deepEqual(limpiar([{ estacion_id: '1', instante: vieja, tipo: 'instantanea', temp_c: 20 }], leido + 40 * 60e3).descartadas, { vieja_12h: 1 });
});

test('la carga junta de la madrugada: con 12 h no se pierde ninguna hora; con 6 h (control negativo), sí', () => {
  const horas = (ventana) => {
    const s = new Set();
    for (const h of ['06', '07', '08', '09', '10', '11', '12']) for (const l of entran(ronda(T(h + ':11:00'), { ventana })).lecturas) s.add(l.instante);
    return ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10'].filter((h) => !s.has(T(h + ':00:00')));
  };
  assert.deepEqual(horas(VENTANA_H), []);
  assert.deepEqual(horas(6), ['02', '03', '04']);
});

test('en la base: releer horas ya guardadas no duplica ni reescribe, y una relectura incompleta no borra', { skip: SIN_PGLITE }, async () => {
  const db = await conectarPglite({ PGlite: await PGlite() });
  const guardar = async (r) => {
    const clave = `estaciones-internas/ina/2026-01-10/${r.leido.slice(11, 16).replace(':', '')}.json`;
    const almacen = { leer: async (k) => (k === clave ? Buffer.from(JSON.stringify(r)) : null), listar: async (p) => (clave.startsWith(p) ? [clave] : []) };
    const x = await correr({ almacen, db, ahora: Date.parse(r.leido) + 50 * 60e3, horas: 2 });
    assert.equal(x.ok, true);
    return x.fuentes.ina.guardado;
  };
  const filas = () => db.q('select instante, temp_c, hum_pct, leido_en, firma from estaciones_lecturas order by instante');
  const a = await guardar(ronda(T('15:11:00')));
  assert.deepEqual([a.lecturas_nuevas, a.lecturas_cambiadas], [12, 0]);              // 04Z … 15Z
  const antes = await filas();
  const b = await guardar(ronda(T('16:11:00')));
  assert.deepEqual([b.lecturas_nuevas, b.lecturas_cambiadas, b.lecturas_iguales], [1, 0, 11]);
  const despues = await filas();
  assert.equal(despues.length, 13);
  assert.deepEqual(despues.slice(0, 12), antes, 'lo ya guardado queda igual, también su leido_en');
  // la humedad no vino en esta relectura (un pedido que falló): lo guardado no se pisa
  const c = await guardar(ronda(T('17:11:00'), { filtro: (o) => o.series_id === 99001 }));
  assert.deepEqual([c.lecturas_nuevas, c.lecturas_cambiadas], [1, 0]);
  assert.deepEqual((await filas()).slice(0, 13), despues);
  // control negativo: si el INA corrige un valor, ésa (y sólo ésa) se reescribe: el «cambiadas 0» de arriba mide algo
  const r = ronda(T('18:11:00')); const o = JSON.parse(r.partes.obs_0.cuerpo); o.find((x) => x.timestart === iso(T('10:00:00')) && x.series_id === 99001).valor = 21; r.partes.obs_0.cuerpo = JSON.stringify(o);
  const d = await guardar(r);
  assert.equal(d.lecturas_cambiadas, 2);   // la corregida y la de 17Z, que ahora sí trae la humedad
  await db.cerrar();
});
