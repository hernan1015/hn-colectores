// HN AGRO · estaciones-parseo · cada fuente contra su fixture SINTÉTICA (la forma de R2, valores inventados).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ronda } from './ayuda.mjs';
import weatherlink from '../fuentes/weatherlink.mjs';
import weathercloud, { crear as crearWC, FORMATO } from '../fuentes/weathercloud.mjs';
import siga from '../fuentes/siga.mjs';
import eeaoc from '../fuentes/eeaoc.mjs';
import mendoza from '../fuentes/mendoza.mjs';
import sanluis from '../fuentes/sanluis.mjs';
import bcp from '../fuentes/bcp.mjs';
import entrerios, { parsearDavis } from '../fuentes/entrerios.mjs';
import ina from '../fuentes/ina.mjs';
import { FUENTES, REDES } from '../fuentes/index.mjs';

const de = (res, id) => res.lecturas.filter((l) => l.estacion_id === id);

test('las 9 fuentes, cada una con su red y sin repetir', () => {
  assert.deepEqual(FUENTES.map((f) => f.id), ['weatherlink', 'weathercloud', 'siga', 'eeaoc', 'mendoza', 'sanluis', 'bcp', 'entrerios', 'ina']);
  assert.equal(new Set(REDES).size, 9);
});

test('EEAOC: hora argentina, RR_dia es la suma de 24 h y va a crudo (lluvia_dia_mm NULL), 0 mm sigue siendo 0, el viento sin unidad va a crudo', () => {
  const r = eeaoc.leer(ronda('eeaoc/2026-01-10/1511.json'));
  assert.equal(r.estaciones.length, 4);
  const [l] = de(r, '9001');
  assert.equal(l.instante, Date.parse('2026-01-10T15:00:00Z'));
  assert.equal(l.temp_c, 20);
  assert.equal(l.lluvia_dia_mm, null);           // no es el acumulado del día
  assert.deepEqual([l.lluvia_mm, l.lluvia_periodo_min], [undefined, undefined]);   // ni el total de 9 a 9 (1440), que es del INA
  assert.equal(l.viento_ms, undefined);
  assert.deepEqual(l.crudo, { viento_medio: 10, viento_max: 20, lluvia_24h_mm: 0 });   // un 0 medido no es «sin dato»
  assert.equal(de(r, '9004')[0].presion_hpa, null);   // 10000 = sin dato
  assert.equal('lluvia_24h_mm' in de(r, '9002')[0].crudo, false);  // vacío = sin dato, nunca 0
});

test('EEAOC: si cambia la forma, no se guarda nada (y se anotan los NOMBRES de las claves); envuelta o con claves faltantes en la primera, sí', () => {
  const base = ronda('eeaoc/2026-01-10/1511.json');
  const lista = JSON.parse(base.partes.estaciones.cuerpo);
  const env = { partes: { estaciones: { status: 200, cuerpo: JSON.stringify({ data: lista }) } } };
  assert.equal(eeaoc.leer(env).estaciones.length, 4);
  const sinRR = lista.map((x, i) => (i === 0 ? (({ RR_dia, ...r }) => r)(x) : x));
  const r0 = eeaoc.leer({ partes: { estaciones: { status: 200, cuerpo: JSON.stringify(sinRR) } } });
  assert.equal(r0.estaciones.length, 4);
  assert.equal('lluvia_24h_mm' in r0.lecturas.find((l) => l.estacion_id === '9001').crudo, false);
  const raro = eeaoc.leer({ partes: { estaciones: { status: 200, cuerpo: JSON.stringify({ error: 1, mensaje: 2 }) } } });
  assert.deepEqual(raro.claves_vistas, { error: 1, mensaje: 1 });
  const o = { leido: 'x', partes: { estaciones: { status: 200, cuerpo: JSON.stringify([{ id: 1, nombre: 'Prueba' }]) } } };
  assert.deepEqual(eeaoc.leer(o).descartadas, { formato_cambiado: 1 });
  assert.equal(eeaoc.leer({ partes: { estaciones: { status: 500, cuerpo: '' } } }).lecturas.length, 0);
});

test('Mendoza: 999.9 es sin dato; la precipitación y la velocidad (sin unidad) van a crudo', () => {
  const r = mendoza.leer(ronda('mendoza/2026-01-10/1511.json'));
  const [a] = de(r, '9201'), [b] = de(r, '9202');
  assert.equal(a.viento_dir_gr, 180);
  assert.deepEqual(a.crudo, { velocidadViento: 5, precipitacion: 0 });
  assert.equal(a.lluvia_mm, undefined);
  assert.equal(b.viento_dir_gr, null);
  assert.equal(b.temp_c, null);
});

test('San Luis: el literal se lee como datos, los PRONO quedan afuera, la lluvia va a crudo', () => {
  const r = sanluis.leer(ronda('sanluis/2026-01-10/1511.json'));
  assert.deepEqual(r.estaciones.map((e) => e.estacion_id), ['9301', '9302']);
  assert.equal(r.descartadas.pronostico, 1);
  const [l] = de(r, '9301');
  assert.equal(l.temp_c, 20);
  assert.deepEqual(l.crudo, { lluvia: 0 });
  assert.deepEqual(sanluis.leer({ partes: { mapa: { status: 200, cuerpo: '<html>desafío</html>' } } }).descartadas, { formato_cambiado: 1 });
});

test('BCP: los casilleros por sus constantes, km/h → m/s, la humedad no se usa, la deshabilitada no entra', () => {
  const r = bcp.leer(ronda('bcp/2026-01-10/1511.json'));
  assert.deepEqual(r.estaciones.map((e) => [e.estacion_id, e.nombre]), [['9401', 'Prueba 41']]);
  const [l] = r.lecturas;
  assert.equal(l.instante, Date.parse('2026-01-10T15:00:00Z'));
  assert.equal(l.temp_c, 20);
  assert.equal(l.lluvia_dia_mm, 0);
  assert.equal(l.presion_hpa, 1013);
  assert.equal(l.viento_ms, 5);
  assert.equal(l.racha_ms, 10);
  assert.equal(l.viento_dir_gr, 180);
  assert.equal(l.hum_pct, undefined);
  assert.equal(r.descartadas.deshabilitada, 1);
});

test('Entre Ríos: columnas por la cabecera (con «�»), registros de 10 min, lluvia del registro con su período', () => {
  const r = entrerios.leer(ronda('entrerios/2026-01-10/1511.json'));
  assert.deepEqual(r.estaciones.map((e) => e.estacion_id), ['prueba1']);
  assert.equal(r.descartadas.sin_parte, 1);   // la EMA que dio 404
  const ls = de(r, 'prueba1');
  assert.equal(ls.length, 15);
  // [19/11] el campo vacío queda NULL (leído por posición) y la hora «9:10a» es 09:10; el renglón que no alinea, roto
  const vacio = ls.find((l) => l.instante === Date.parse('2026-01-10T12:00:00Z'));
  assert.equal(vacio.hum_pct, null);
  assert.equal(vacio.temp_c, 19);
  assert.equal(vacio.presion_hpa, 1013);
  assert.ok(ls.some((l) => l.instante === Date.parse('2026-01-10T12:10:00Z') && l.temp_c === 19.1));
  assert.equal(r.descartadas.renglon_roto, 1);
  const o = ronda('entrerios/2026-01-10/1511.json');
  o.partes.prueba1.cuerpo = o.partes.prueba1.cuerpo.replace('9:10a', '1:10p');
  assert.ok(de(entrerios.leer(o), 'prueba1').some((l) => l.instante === Date.parse('2026-01-10T16:10:00Z')));   // 1:10p = 13:10
  const a = ls.find((l) => l.instante === Date.parse('2026-01-10T13:30:00Z'));
  assert.equal(a.temp_c, 20.3);               // «Temp. Ext.», no «Temp. M�x.» (20.5)
  assert.equal(a.hum_pct, 50);                // «Hum. Ext.», no «Hum. Int.» (45)
  assert.equal(a.lluvia_mm, 0.2);
  assert.equal(a.lluvia_periodo_min, 10);
  assert.equal(a.tipo, 'registro');
  assert.equal(parsearDavis('sin cabecera'), null);
});

test('INA: temp y HR juntas por estación; la lluvia diaria con período 1440 en el fin (12Z); afuera lo que no es AR', () => {
  const r = ina.leer(ronda('ina/2026-01-10/1511.json'));
  assert.deepEqual(r.estaciones.map((e) => [e.estacion_id, e.lat, e.lon]), [['9501', -34.45, -60.45]]);
  const t = de(r, '9501').find((l) => l.tipo === 'instantanea');
  assert.equal(t.temp_c, 20.5);
  assert.equal(t.hum_pct, 60);
  const p = de(r, '9501').find((l) => l.tipo === 'registro');
  assert.equal(p.instante, Date.parse('2026-01-10T12:00:00Z'));
  assert.equal(p.lluvia_mm, 0);
  assert.equal(p.lluvia_periodo_min, 1440);
  assert.equal(r.descartadas.serie_desconocida, 1);
  // un total que no es de 24 h no es la lluvia diaria: no entra
  const o = ronda('ina/2026-01-10/1511.json');
  o.partes.obs_0.cuerpo = JSON.stringify([{ series_id: 99003, timestart: '2026-01-10T06:00:00.000Z', timeend: '2026-01-10T12:00:00.000Z', valor: 5 }]);
  const r2 = ina.leer(o);
  assert.equal(r2.lecturas.length, 0);
  assert.equal(r2.descartadas.lluvia_sin_dia, 1);
});

test('SIGA: la fecha con «Z[UTC]», la convencional sin lectura, la no visible afuera', () => {
  const r = siga.leer(ronda('siga/2026-01-10/1511.json'));
  assert.deepEqual(r.estaciones.map((e) => e.estacion_id), ['9101', '9102']);
  // [19/11] «visible» es del mapa del SIGA: no descarta; la de prueba sí; la convencional cuenta como sin_fecha
  assert.deepEqual(r.descartadas, { de_prueba: 1, sin_fecha: 1 });
  assert.ok(r.claves_vistas.idTipo >= 1);
  const o = ronda('siga/2026-01-10/1511.json'); const a = JSON.parse(o.partes.estaciones.cuerpo); a[0].visible = false;
  o.partes.estaciones.cuerpo = JSON.stringify(a);
  assert.equal(siga.leer(o).lecturas.length, 1);
  assert.equal(r.lecturas.length, 1);
  assert.equal(r.lecturas[0].instante, Date.parse('2026-01-10T15:00:00Z'));
  assert.deepEqual(r.lecturas[0].crudo, { precipitacion: 0 });
});

test('SIGA (forma real del 30/11): ultimoRegistro + temperaturaActual entran; máx/mín del día a crudo; altura a metadatos', () => {
  // la FORMA del listado real (claves y tipos), con ids, nombres y coordenadas de prueba
  const real = [
    { altura: 22, descripcion: 'x', id: 9201, idInterno: 'P9201', idTipo: 2, latitud: -34.6, localidad: 'Prueba', longitud: -60.6,
      maximoDiario: '2026-11-25T00:00:00Z[UTC]', minimoDiario: '2007-01-25T00:00:00Z[UTC]', nombre: 'Prueba 21', provincia: 'Prueba',
      tipo: 'Nimbus THP', ubicacion: 'x', visible: true, ultimoRegistro: '2026-01-10T15:00:00Z[UTC]',
      temperaturaActual: 25.7, temperaturaMaxima: 35.3, temperaturaMinima: 18.1, humedad: 67, precipitacion: 0 },
    // con ultimoRegistro pero sin valores (112 contra 77 en la muestra): sin variables, el control de calidad la saca después
    { altura: 30, descripcion: 'x', id: 9202, idInterno: 'P9202', idTipo: 6, latitud: -34.7, localidad: 'Prueba', longitud: -60.7,
      maximoDiario: '2026-11-25T00:00:00Z[UTC]', minimoDiario: '2000-01-04T00:00:00Z[UTC]', nombre: 'Prueba 22', provincia: 'Prueba',
      tipo: 'Omixom', ubicacion: 'x', visible: true, ultimoRegistro: '2026-01-10T14:50:00Z[UTC]' },
    // sin ultimoRegistro: la convencional
    { altura: 40, descripcion: 'x', id: 9203, idInterno: 'P9203', idTipo: 2, latitud: -34.8, localidad: 'Prueba', longitud: -60.8,
      maximoDiario: '2026-11-25T00:00:00Z[UTC]', minimoDiario: '2000-01-04T00:00:00Z[UTC]', nombre: 'Prueba 23', provincia: 'Prueba',
      tipo: 'Nimbus THP', ubicacion: 'x', visible: false },
  ];
  const r = siga.leer({ partes: { estaciones: { status: 200, cuerpo: JSON.stringify(real) } } });
  assert.equal(r.estaciones.length, 3);
  assert.equal(r.estaciones[0].metadatos.altura_m, 22);
  assert.deepEqual(r.descartadas, { sin_fecha: 1 });
  const [l] = de(r, '9201');
  assert.equal(l.instante, Date.parse('2026-01-10T15:00:00Z'));
  assert.equal(l.temp_c, 25.7);
  assert.equal(l.hum_pct, 67);
  assert.deepEqual(l.crudo, { precipitacion: 0, temperatura_maxima: 35.3, temperatura_minima: 18.1 });
  const [v] = de(r, '9202');
  assert.equal(v.temp_c, null);                        // sin dato = null, nunca 0
  assert.equal(v.hum_pct, null);
  // control negativo: con los nombres de antes (sin `ultimoRegistro` ni `temperaturaActual`) no entra ninguna: lo de producción
  const viejo = (x) => { const { ultimoRegistro, temperaturaActual, ...resto } = x; return resto; };
  const r0 = siga.leer({ partes: { estaciones: { status: 200, cuerpo: JSON.stringify(real.map(viejo)) } } });
  assert.equal(r0.lecturas.length, 0);
  assert.equal(r0.descartadas.sin_fecha, 3);
});

test('WeatherLink: °F → °C, mph → m/s, inHg → hPa, in → mm, rumbo → grados; coordenadas del índice', () => {
  const r = weatherlink.leer(ronda('weatherlink/2026-01-10/1511.jsonl', weatherlink.abrir),
    { indice: new Map([['prueba-wl-1', { lat: -34.505, lon: -60.505, tb: 1 }], ['prueba-wl-4', { lat: -34.1, lon: -60.1, tb: -1 }]]) });
  const [l] = de(r, 'prueba-wl-1');
  assert.equal(l.instante, Date.parse('2026-01-10T15:00:00Z'));
  assert.ok(Math.abs(l.temp_c - 20) < 1e-9);
  assert.ok(Math.abs(l.viento_ms - 4.4704) < 1e-9);
  assert.ok(Math.abs(l.presion_hpa - 1013.21) < 0.01);
  assert.equal(l.lluvia_dia_mm, 0);
  assert.equal(l.viento_dir_gr, 180);
  // la de ageInSeconds: el instante se calcula desde la edad (y la regla de las 12 h la saca después)
  assert.equal(de(r, 'prueba-wl-2')[0].instante, Date.parse('2026-01-10T15:21:00Z') - 50000e3);
  assert.equal(r.descartadas.sin_instante, 1);
  assert.deepEqual(r.claves_vistas, { otraCosa: 1 });
  const e4 = r.estaciones.find((e) => e.estacion_id === 'prueba-wl-4');
  assert.equal(e4.activa, false);
});

/* las 3 filas REALES de hn-cortex docs/estaciones-weatherlink-muestra-2026-11-26.jsonl (copiadas acá con la identidad tachada
   que ya traían, y un id de prueba para que el parser las acepte) */
const MUESTRA_WL = [
  { leido: '2026-11-27T00:17:23.343Z', d: { temperature: '60', temperatureUnit: '&deg;F', windSpeed: '1', windSpeedUnit: 'mph', windDirection: '32', barometer: '30.11', barometerUnit: 'in Hg', barometerTrend: 0, humidity: '62', dailyRain: '0.00', rainUnit: 'in', isDavisStation: false, hasIss: true, lastTimestamp: 1795738620, ageInSeconds: 23 } },
  { leido: '2026-11-27T00:17:27.471Z', d: { temperature: '70', temperatureUnit: '&deg;F', windSpeed: '6', windSpeedUnit: 'mph', windDirection: '180', barometer: '30.06', barometerUnit: 'in Hg', barometerTrend: 20, humidity: '78', dailyRain: '0.00', rainUnit: 'in', isDavisStation: false, hasIss: true, lastTimestamp: 1795738591, ageInSeconds: 56 } },
  { leido: '2026-11-27T00:17:31.647Z', d: { temperature: '68', temperatureUnit: '&deg;F', windSpeed: '0', windSpeedUnit: 'mph', windDirection: '--', barometer: '30.12', barometerUnit: 'in Hg', barometerTrend: 0, humidity: '72', dailyRain: '0.00', rainUnit: 'in', isDavisStation: false, hasIss: true, lastTimestamp: 1795738620, ageInSeconds: 31 } },
].map((o, i) => ({ id: 'muestra-wl-' + (i + 1), ...o }));
const abrirMuestra = (filas) => weatherlink.abrir(filas.map((o) => JSON.stringify(o)).join('\n'));

test('WeatherLink · muestra REAL del 26/11: la unidad del campo *Unit (60 °F → 15,6 °C; 30.11 inHg → 1019,6 hPa), instante de lastTimestamp', () => {
  assert.equal(weatherlink.FORMATO?.verificado, true);
  const r = weatherlink.leer(abrirMuestra(MUESTRA_WL));
  assert.equal(r.lecturas.length, 3);
  const [l] = de(r, 'muestra-wl-1');
  assert.equal(l.instante, 1795738620 * 1000);
  assert.equal(Math.round(l.temp_c * 10) / 10, 15.6);
  assert.equal(Math.round(l.presion_hpa * 10) / 10, 1019.6);
  assert.ok(Math.abs(l.viento_ms - 0.44704) < 1e-9);
  assert.equal(l.hum_pct, 62);
  assert.equal(l.lluvia_dia_mm, 0);                       // 0.00 in medido = 0 mm, no «sin dato»
  assert.equal(l.viento_dir_gr, 32);
  assert.deepEqual(l.crudo, {});
  assert.equal(de(r, 'muestra-wl-3')[0].viento_dir_gr, null);   // «--» = sin dato
  assert.equal(Math.round(de(r, 'muestra-wl-2')[0].temp_c * 10) / 10, 21.1);
});

test('WeatherLink · control negativo: sin el campo *Unit, o con una unidad fuera de la lista, NO se convierte (va a crudo)', () => {
  const sinUnidad = MUESTRA_WL.map((o) => { const { temperatureUnit, windSpeedUnit, barometerUnit, rainUnit, ...d } = o.d; return { ...o, d }; });
  const [l] = de(weatherlink.leer(abrirMuestra(sinUnidad)), 'muestra-wl-1');
  assert.equal(l.temp_c, null);
  assert.equal(l.presion_hpa, null);
  assert.equal(l.viento_ms, null);
  assert.equal(l.lluvia_dia_mm, null);
  assert.deepEqual(l.crudo, { temp: 60, viento: 1, presion: 30.11, lluvia_dia: 0 });
  assert.equal(l.hum_pct, 62);                            // la humedad no lleva campo de unidad: es %
  const rara = MUESTRA_WL.map((o) => ({ ...o, d: { ...o.d, temperatureUnit: 'K', barometerUnit: 'psi' } }));
  const [k] = de(weatherlink.leer(abrirMuestra(rara)), 'muestra-wl-1');
  assert.equal(k.temp_c, null);
  assert.equal(k.presion_hpa, null);
  assert.equal(k.crudo.temp, 60);
  assert.equal(weatherlink.unidadDe('&deg;C'), 'C');
  assert.equal(weatherlink.unidadDe('km/h'), 'kmh');
  assert.equal(weatherlink.unidadDe('mb'), 'hPa');
  assert.equal(weatherlink.unidadDe(undefined), null);
});

test('Weathercloud: con el formato SIN verificar no guarda nada, sólo cuenta', () => {
  const o = ronda('weathercloud/2026-01-10/1511.json');
  const r = weathercloud.leer(o);
  assert.equal(r.estaciones.length + r.lecturas.length, 0);
  assert.deepEqual(r.descartadas, { formato_sin_verificar: 2 });
  // con un formato completado (lo que haría local al mirar un device), sí: décimas → °C
  const f = { ...FORMATO, verificado: true, posiciones: { ...FORMATO.posiciones, id: 0, nombre: 1, temp_c: 5, hum_pct: 6 } };
  const r2 = crearWC(f).leer(o);
  assert.equal(r2.estaciones.length, 2);
  assert.equal(r2.lecturas.length, 1);
  assert.equal(r2.lecturas[0].temp_c, 20);
  assert.equal(r2.descartadas.fuera_de_linea, 1);
});

test('SIGA · la serie de 10 min (datohorario, forma real del 1/12) entra como registros; vacía no es error; sin estación no entra', () => {
  const listado = [{ altura: 22, id: 9301, idTipo: 2, latitud: -34.6, longitud: -60.6, localidad: 'Prueba', nombre: 'P', provincia: 'P', tipo: 'Davis',
    visible: true, ultimoRegistro: '2026-01-10T15:00:00Z[UTC]', temperaturaActual: 25.7, humedad: 67, precipitacion: 0 },
    { altura: 30, id: 9302, idTipo: 2, latitud: -34.7, longitud: -60.7, localidad: 'Prueba', nombre: 'Q', provincia: 'P', tipo: 'Omixom', visible: true }];
  const serie = [
    { fecha: '2026-01-10T14:50:00Z[UTC]', humedad: 66, id: 1, idEstacion: 9301, precipitacion: 0, temperatura: 25.1 },
    { fecha: '2026-01-10T15:00:00Z[UTC]', humedad: 67, id: 2, idEstacion: 9301, precipitacion: 0, temperatura: 25.7 }];
  const ok = (c) => ({ status: 200, cuerpo: c });
  const r = siga.leer({ partes: { estaciones: ok(JSON.stringify(listado)), h_9301: ok(JSON.stringify(serie)), h_9302: ok(''), h_9999: ok(JSON.stringify(serie)) } });
  const l = de(r, '9301');
  assert.equal(l.length, 2);                              // 14:50 (registro) + 15:00 (del listado: no se duplica)
  const reg = l.find((x) => x.tipo === 'registro');
  assert.equal(reg.instante, Date.parse('2026-01-10T14:50:00Z'));
  assert.equal(reg.temp_c, 25.1);
  assert.deepEqual(reg.crudo, { precipitacion: 0 });
  assert.equal(r.descartadas.horario_vacio, 1);
  assert.equal(r.descartadas.horario_sin_estacion, 1);
  assert.equal(de(r, '9999').length, 0);
});
