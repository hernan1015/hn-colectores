// HN AGRO · estaciones-parseo · EL DIARIO (lib/diario.mjs + diario.mjs): la cuenta pura y, con PGlite, de punta a punta
// COMO el rol colector_estaciones con la 0178. Los controles negativos (mutantes) están en test/mutantes-diario.mjs:
//   rellenar un hueco, usar el día UTC en vez del local, contar inválidos, que un hueco pise un día con dato, …
// Todo SINTÉTICO: ids «prueba-…», coordenadas redondas, valores inventados. Las «rondas» se arman en una carpeta temporal
// con la forma que guarda estaciones-privadas/ronda.mjs en R2 (no quedan en el repo).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SIN_PGLITE, PGlite } from './ayuda.mjs';
import { resumenDia, diasDeEstacion, lluviaDelDia, minutoLocal, inicioLocal, aGrilla, muestreoDelDia, filaHueco, pasoDeEstacion } from '../lib/diario.mjs';
import { correrDiario, ventanaDiaria, diarioToca, opciones, SQL_DIARIO, FUENTES_DIARIO, clavesDelDia, leerFuente, almacenDelDiario,
  guardarDiario, rotar, LECTURAS_A_LA_VEZ } from '../diario.mjs';
import { lanzarDiario, limiteDuro, diarioPrendido } from '../lib/lanzar-diario.mjs';
import { claveMarca, PREF, PREF_RONDAS } from '../parsear.mjs';
import { conectarPglite, MIGRACION_0178 } from '../lib/base.mjs';
import { almacenDeCarpeta } from '../lib/almacen.mjs';

const H = 3600e3;
/** ms de «AAAA-MM-DD HH:MM» en hora ARGENTINA */
const ar = (dia, hh, mm = 0) => inicioLocal(dia) + hh * H + mm * 60e3;
const lect = (t, o = {}) => ({ estacion_id: 'p1', instante: t, tipo: 'instantanea', ...o });

// ── la cuenta pura ──────────────────────────────────────────────────────────────────────────────────────────────
test('el día es el LOCAL argentino: las 22 h ART del 9 (01 h UTC del 10) son del 9', () => {
  assert.equal(minutoLocal(Date.parse('2026-01-10T01:00:00Z')), 22 * 60);
  // los dos días enteros a 20 °C, y 30 °C sólo a las 01:30 UTC del 10
  const ls = ['2026-01-09', '2026-01-10'].flatMap((dia) => Array.from({ length: 24 }, (_, h) => lect(ar(dia, h, 6), { temp_c: 20 })));
  ls.push(lect(Date.parse('2026-01-10T01:30:00Z'), { temp_c: 30 }));
  assert.equal(resumenDia('2026-01-09', ls).tmax_c, 30);
  assert.equal(resumenDia('2026-01-10', ls).tmax_c, 20);
  assert.equal(resumenDia('2026-01-10', ls).tmin_c, 20);
});

test('tmin/tmax MUESTREADAS con muestreo_min = 60; válidos = casillas con temperatura, nunca más que las esperadas', () => {
  const ls = [];
  for (let h = 0; h < 24; h++) ls.push(lect(ar('2026-01-10', h, 6), { temp_c: 10 + h, hum_pct: 50 + h }));
  for (let m = 16; m < 60; m += 10) ls.push(lect(ar('2026-01-10', 4, m), { temp_c: 5 }));   // mini-rondas de heladas: suman lecturas, no casillas
  ls.push(lect(ar('2026-01-10', 7, 30), { temp_c: null, hum_pct: 60, marcas: ['temp_imposible'] }));
  const d = resumenDia('2026-01-10', ls);
  assert.equal(d.hueco, false);
  assert.equal(d.muestreo_min, 60);
  assert.equal(d.registros_esperados, 24);
  assert.equal(d.registros_validos, 24);
  assert.equal(d.tmin_c, 5);
  assert.equal(d.tmax_c, 33);
  assert.equal(d.horas_validas, 24);
  assert.equal(d.hum_min_pct, 50);
  assert.equal(d.hum_max_pct, 73);
  assert.equal(d.rad_mj_m2, null);
  assert.equal(d.viento_medio_ms, null);         // la red no da viento: NULL, nunca 0
  assert.equal(d.lluvia_mm, null);
  assert.equal(d.lluvia_origen, null);
});

const horario = (faltan, t = (h) => 10 + h, dia = '2026-01-10') => Array.from({ length: 24 }, (_, h) => h).filter((h) => !faltan.includes(h))
  .map((h) => lect(ar(dia, h, 6), { temp_c: t(h) }));
const D10 = (ls) => resumenDia('2026-01-10', ls);
const publica = (faltan) => { const d = D10(horario(faltan)); return [d.tmin_c, d.tmax_c, d.temp_media_c]; };

test('sin la madrugada, tmin_c es NULL y lo observado queda en crudo como parcial (el INA sin 0, 1 y 2 h: 21 de 24)', () => {
  assert.deepEqual(publica([]), [10, 33, 21.5]);
  const d = D10(horario([0, 1, 2]));
  assert.deepEqual([d.registros_validos, d.registros_esperados], [21, 24]);
  assert.deepEqual([d.tmin_c, d.tmax_c, d.temp_media_c, d.tmin_noche_c, d.tmin_noche_en], [null, 33, null, null, null]);
  assert.deepEqual([d.crudo.tmin_parcial_c, d.crudo.tmin_noche_parcial_c, d.crudo.temp_media_parcial_c], [13, 13, 23]);
  assert.deepEqual([d.crudo.tmin_completa, d.crudo.tmax_completa, d.crudo.madrugada, d.crudo.tarde], [false, true, [6, 9], [7, 7]]);
  assert.equal('tmax_parcial_c' in d.crudo, false);
});

test('huecos ALTERNADOS en la madrugada: nunca hay 2 seguidos, pero con menos de 7 de 9 tampoco se publica', () => {
  assert.equal(publica([1, 4])[0], 10);                     // 7 de 9, sueltas
  assert.equal(publica([1, 4, 7])[0], null);                // 6 de 9
  assert.equal(publica([1, 3, 5, 7])[0], null);             // 5 de 9
  assert.equal(publica([7, 8])[0], null);                   // 7 de 9, pero 2 seguidas
});

test('tmax_c, igual con la tarde (12 a 19 h): 5 de 7 y sin 2 seguidas; la mínima no se toca', () => {
  assert.deepEqual(publica([13, 16]).slice(0, 2), [10, 33]);
  assert.deepEqual(publica([15, 16]).slice(0, 2), [10, null]);
  assert.deepEqual(publica([12, 14, 16]).slice(0, 2), [10, null]);
  assert.equal(D10(horario([15, 16])).crudo.tmax_parcial_c, 33);
});

test('con la franja cubierta pero medio día sin datos tampoco: la mínima pudo caer a la noche', () => {
  const d = D10(horario([9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]));
  assert.deepEqual([d.tmin_c, d.tmax_c, d.crudo.madrugada, d.crudo.tmin_parcial_c], [null, null, [9, 9], 10]);
});

/** Varios días de una estación que mide cada `paso` horas; `faltan`: horas del 10 que no llegaron. */
const cada = (paso, faltan = []) => ['2026-01-08', '2026-01-09', '2026-01-10', '2026-01-11']
  .flatMap((dia) => horario([], (h) => 10 + h, dia).filter((_, h) => h % paso === 0 && !(dia === '2026-01-10' && faltan.includes(h))));

test('la estación que informa cada 3 h se mide con SU paso: 8 de 8; si le falta una de la madrugada, NULL', () => {
  const d = D10(cada(3));
  assert.deepEqual([d.muestreo_min, d.registros_validos, d.registros_esperados], [180, 8, 8]);
  assert.deepEqual([d.tmin_c, d.tmax_c, d.crudo.madrugada, d.crudo.tarde], [10, 31, [3, 3], [3, 3]]);
  assert.equal(D10(cada(3, [3])).tmin_c, null);
  assert.equal(D10(cada(3, [15])).tmax_c, null);
  assert.equal(D10(cada(2)).muestreo_min, 120);
  assert.equal(D10(cada(2, [2])).tmin_c, null);
  assert.equal(D10(cada(6)).tmin_c, null);                   // cada 6 h no alcanza para una mínima
});

test('CONTROL NEGATIVO: una estación horaria a la que le perdimos rondas alternadas NO pasa por una de cada 2 h', () => {
  const ls = [...horario([], undefined, '2026-01-09'), ...horario([1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23])];
  assert.equal(pasoDeEstacion(ls), 60);
  assert.deepEqual([D10(ls).registros_esperados, D10(ls).tmin_c, D10(ls).tmax_c], [24, null, null]);
  // rondas perdidas casi siempre: la mediana del paso ya da 2 h, pero alguna vez informó cada hora
  const peor = ['2026-01-07', '2026-01-08', '2026-01-09', '2026-01-10'].flatMap((d) => horario([1, 3, 5, 7, 9, 11, 13, 15, 17, 19], undefined, d));
  assert.equal(pasoDeEstacion(peor), 60);
  assert.equal(pasoDeEstacion(cada(3).slice(0, 4)), 60);     // con pocas lecturas, lo más exigente
});

test('una lectura SIN temperatura en la madrugada no la cubre; un día sin temperaturas no opina', () => {
  const ls = horario([0, 1, 2]); for (const h of [0, 1, 2]) ls.push(lect(ar('2026-01-10', h, 6), { temp_c: null, hum_pct: 80 }));
  assert.equal(D10(ls).tmin_c, null);
  const d = D10([lect(ar('2026-01-10', 5), { hum_pct: 80 })]);
  assert.deepEqual([d.tmin_c, 'tmin_completa' in d.crudo, 'tmin_parcial_c' in d.crudo], [null, false, false]);
});

test('una lectura con la temperatura en NULL (imposible) NO cuenta como registro válido', () => {
  const ls = [];
  for (let h = 0; h < 24; h++) ls.push(lect(ar('2026-01-10', h, 6), { temp_c: h === 5 ? null : 15, hum_pct: 50 }));
  const d = resumenDia('2026-01-10', ls);
  assert.equal(d.registros_validos, 23);
  assert.equal(d.horas_validas, 24);
  assert.equal(d.lecturas_n, 24);
});

test('HUECO: un día sin lecturas entre dos con dato queda hueco, todo NULL, nunca rellenado', () => {
  const ls = [];
  for (const dia of ['2026-01-08', '2026-01-10']) for (let h = 0; h < 24; h++) ls.push(lect(ar(dia, h, 6), { temp_c: 20, hum_pct: 50, lluvia_dia_mm: 1 }));
  const filas = diasDeEstacion(ls, { desde: '2026-01-07', hasta: '2026-01-11' });
  assert.deepEqual(filas.map((f) => f.fecha), ['2026-01-08', '2026-01-09', '2026-01-10']);   // ni antes del primero ni después del último
  const h = filas[1];
  assert.equal(h.hueco, true);
  for (const k of ['tmin_c', 'tmax_c', 'temp_media_c', 'hum_media_pct', 'lluvia_mm', 'viento_medio_ms', 'rad_mj_m2', 'tmin_noche_c']) assert.equal(h[k], null, k);
  assert.equal(h.registros_validos, 0);
  assert.equal(h.lecturas_n, 0);
  assert.deepEqual(filaHueco('2026-01-09'), h);
});

test('la lluvia: acumulado de consola = el MAYOR del día (no la suma); sin la última hora es un piso', () => {
  const ls = [];
  for (let h = 0; h < 24; h++) ls.push(lect(ar('2026-01-10', h, 6), { temp_c: 20, lluvia_dia_mm: h < 12 ? 0 : 2.54 }));
  const a = lluviaDelDia('2026-01-10', ls);
  assert.deepEqual(a, { lluvia_mm: 2.54, lluvia_origen: 'acumulado_consola', lluvia_completa: true, hora_corte: '00:00' });
  const b = lluviaDelDia('2026-01-10', ls.slice(0, 20));
  assert.equal(b.lluvia_completa, false);
  const cero = lluviaDelDia('2026-01-10', ls.slice(0, 5));
  assert.equal(cero.lluvia_mm, 0);                  // el 0 MEDIDO es 0
});

test('la lluvia INCOMPLETA no se publica: lluvia_mm NULL, y lo visto en crudo como parcial (también un 0)', () => {
  const ls = horario([]).map((l, h) => ({ ...l, lluvia_dia_mm: h < 12 ? 0 : 12.4 }));
  const todo = D10(ls);
  assert.deepEqual([todo.lluvia_mm, todo.lluvia_origen, todo.lluvia_completa, 'lluvia_parcial_mm' in todo.crudo], [12.4, 'acumulado_consola', true, false]);
  const d = D10(ls.slice(0, 20));
  assert.deepEqual([d.lluvia_mm, d.lluvia_origen, d.lluvia_completa], [null, null, null]);      // la 0178 los exige juntos
  assert.deepEqual([d.crudo.lluvia_completa, d.crudo.lluvia_parcial_mm, d.crudo.lluvia_parcial_origen], [false, 12.4, 'acumulado_consola']);
  const cero = D10(ls.slice(0, 10));
  assert.deepEqual([cero.lluvia_mm, cero.crudo.lluvia_parcial_mm], [null, 0]);                   // «0 mm» de medio día tampoco es el día
  const r = (n) => D10(Array.from({ length: n }, (_, i) => lect(ar('2026-01-10', 0, 30 + 30 * i), { temp_c: 20, lluvia_mm: 0.5, lluvia_periodo_min: 30, tipo: 'registro' })));
  assert.deepEqual([r(46).lluvia_mm, r(40).lluvia_mm, r(40).crudo.lluvia_parcial_mm], [23, null, 20]);
});

test('un día con sólo el registro de lluvia de las 24:00 es hueco, y no sale dos veces (la base no acepta la fila repetida)', () => {
  const lluvia = lect(ar('2026-01-11', 0, 0), { temp_c: 20, lluvia_mm: 1, lluvia_periodo_min: 30, tipo: 'registro' });
  const ls = [...horario([], undefined, '2026-01-09'), lluvia];
  assert.equal(diasDeEstacion(ls, { desde: '2026-01-10', hasta: '2026-01-10' })[0].hueco, true);
});

test('la lluvia por registros: se suman sólo los que no se pisan y caen enteros en el día', () => {
  const r = (hh, mm, mmLluvia) => lect(ar('2026-01-10', hh, mm), { lluvia_mm: mmLluvia, lluvia_periodo_min: 30, tipo: 'registro' });
  const ls = [];
  for (let k = 1; k <= 48; k++) ls.push(r(0, 30 * k, 0.5));         // 48 registros de 30 min: el día entero
  ls.push(r(5, 15, 9));                                               // se pisa con el de las 05:00 y el de las 05:30: no cuenta
  ls.push(lect(ar('2026-01-10', 0, 10), { lluvia_mm: 9, lluvia_periodo_min: 30, tipo: 'registro' }));   // empieza el día anterior
  const a = lluviaDelDia('2026-01-10', ls);
  assert.equal(a.lluvia_origen, 'suma_registros');
  assert.equal(a.lluvia_mm, 24);                                      // 48 × 0,5: el que termina a las 24:00 es del día
  assert.equal(a.lluvia_completa, true);
});

test('INA: el total de 9 a 9 que termina el 10 a las 09:00 es del 9, con hora_corte 09:00', () => {
  const total = lect(ar('2026-01-10', 9), { lluvia_mm: 7.5, lluvia_periodo_min: 1440, tipo: 'registro' });
  const d9 = resumenDia('2026-01-09', [total]);
  assert.equal(d9.hueco, false);
  assert.equal(d9.lluvia_mm, 7.5);
  assert.equal(d9.lluvia_origen, 'total_diario_fuente');
  assert.equal(d9.hora_corte, '09:00');
  assert.equal(d9.horas_validas, null);             // la 0110: 0 horas con lluvia no se puede
  assert.equal(d9.registros_validos, 0);
  assert.equal(resumenDia('2026-01-10', [total]).hueco, true);
});

test('la radiación del día sólo con ≥ 90 % de las casillas', () => {
  const ls = (n) => Array.from({ length: n }, (_, h) => lect(ar('2026-01-10', h, 6), { temp_c: 20, radiacion_wm2: 500 }));
  assert.equal(resumenDia('2026-01-10', ls(24)).rad_mj_m2, 43.2);
  assert.equal(resumenDia('2026-01-10', ls(24)).rad_registros, 24);
  assert.equal(resumenDia('2026-01-10', ls(12)).rad_mj_m2, null);
  assert.equal(resumenDia('2026-01-10', ls(12)).rad_registros, 12);
});

test('registros de consola: el paso es la mediana entre registros, a la grilla', () => {
  const ls = Array.from({ length: 48 }, (_, k) => lect(ar('2026-01-10', 0, 30 * k + 1), { temp_c: 20, tipo: 'registro' }));
  assert.equal(muestreoDelDia(ls), 30);
  const d = resumenDia('2026-01-10', ls);
  assert.equal(d.registros_esperados, 48);
  assert.equal(d.registros_validos, 48);
  assert.equal(aGrilla(9.7), 10);
});

test('la noche (D−1 18:00, D 09:00]: la mínima con su instante', () => {
  const ls = [lect(ar('2026-01-09', 23, 40), { temp_c: -1.5 }), ...[18, 19, 20, 21, 22].map((h) => lect(ar('2026-01-09', h, 6), { temp_c: 9 })), ...Array.from({ length: 24 }, (_, h) => lect(ar('2026-01-10', h, 6), { temp_c: h === 6 ? 0.5 : 5 + h }))];
  const d = resumenDia('2026-01-10', ls);
  assert.equal(d.tmin_noche_c, -1.5);
  assert.equal(d.tmin_noche_en, new Date(ar('2026-01-09', 23, 40)).toISOString());
  assert.equal(d.noche_registros, 15);
  assert.equal(d.noche_esperados, 15);
  assert.equal(d.tmin_c, 0.5);                       // el día sigue siendo de 00 a 24
});

test('la mínima de la noche pide TAMBIÉN la tarde-noche anterior: sin ella, NULL y parcial aparte; el día no se toca', () => {
  const n = (faltanAyer, faltanHoy = []) => D10([...horario(faltanAyer, (h) => 30 - h, '2026-01-09'), ...horario(faltanHoy)]);
  assert.equal(n([]).tmin_noche_c, 7);                      // las 23 h del 9
  const d = n([18, 19, 20, 21, 22, 23]);
  assert.deepEqual([d.tmin_noche_c, d.tmin_noche_en, d.crudo.tmin_noche_parcial_c, d.crudo.anterior, d.tmin_c], [null, null, 10, [0, 6], 10]);
  assert.equal(n([22, 23]).tmin_noche_c, null);              // 2 seguidas
  assert.equal(n([19, 21]).tmin_noche_c, null);              // 4 de 6
  assert.equal(n([19]).tmin_noche_c, 7);                     // 5 de 6
  const cruza = n([23], [0]);                                 // 2 seguidas a caballo de la medianoche: cada franja sola pasa
  assert.deepEqual([cruza.tmin_noche_c, cruza.tmin_c], [null, 11]);
  assert.equal(n([], [0, 1, 2]).tmin_noche_c, null);
});

test('la tarde de una estación de cada 2 o 3 h incluye la casilla de las 18 h: si falta, la máxima no se publica', () => {
  // 36 °C a las 18 h (tarde de verano): sin esa lectura, el mayor visto sería 34
  const calor = (h) => (h === 18 ? 36 : h === 15 || h === 16 ? 34 : 20);
  const e = (paso, faltan = []) => D10(cada(paso, faltan).map((l) => ({ ...l, temp_c: calor(new Date(l.instante - 3 * H).getUTCHours()) })));
  for (const [paso, de] of [[180, 3], [120, 4]]) {
    const bien = e(paso / 60), mal = e(paso / 60, [18]);
    assert.deepEqual([bien.tmax_c, bien.crudo.tarde], [36, [de, de]]);
    assert.deepEqual([mal.tmax_c, mal.crudo.tmax_parcial_c, mal.crudo.tarde], [null, 34, [de - 1, de]]);
  }
  assert.equal(D10(cada(2, [8])).tmin_c, null);              // y la madrugada de cada 2 h, la de las 8 h
});

test('la ventana del armado: los 3 días que terminan AYER (ARG), y le toca a las 04, 12 y 20 h ARG', () => {
  assert.deepEqual(ventanaDiaria(Date.parse('2026-12-22T02:30:00Z')), { desde: '2026-12-18', hasta: '2026-12-20' });   // 23:30 ART del 21
  assert.deepEqual(ventanaDiaria(Date.parse('2026-12-22T07:11:00Z')), { desde: '2026-12-19', hasta: '2026-12-21' });
  assert.equal(diarioToca(Date.parse('2026-12-22T07:11:00Z')), true);     // 04:11 ART
  assert.equal(diarioToca(Date.parse('2026-12-22T04:11:00Z')), false);    // 01:11 ART
  const o = opciones(['--desde', '2026-11-15', '--hasta', '2026-12-30'], Date.parse('2026-12-22T15:00:00Z'));
  assert.deepEqual([o.desde, o.hasta], ['2026-11-15', '2026-12-21']);     // hoy no está completo
  assert.throws(() => opciones(['--desde', '2026-01-01', '--hasta', '2026-12-21'], Date.parse('2026-12-22T15:00:00Z')), /120 días/);
});

test('el diario no lee Weathercloud (formato sin verificar) y el SQL no pisa otros orígenes ni días más completos', () => {
  assert.ok(!FUENTES_DIARIO.some((f) => f.id === 'weathercloud'));
  assert.equal(FUENTES_DIARIO.length, 8);
  assert.match(SQL_DIARIO, /where o\.origen = excluded\.origen/);
  assert.match(SQL_DIARIO, /\(\$2::text\)::jsonb/);
});

// ── de dónde salen las claves: las marcas _rondas (GET), con el LIST de respaldo sólo para el día que lo necesita ──
/** R2 en memoria, que cuenta. */
function memoria(obj, { falla = () => null } = {}) {
  const n = { leer: 0, listar: 0, marcas: 0, a_la_vez: 0, max: 0 };
  return { n, tipo: 'memoria',
    leer: async (k) => {
      n.leer++; if (k.startsWith(PREF_RONDAS)) n.marcas++;
      n.a_la_vez++; n.max = Math.max(n.max, n.a_la_vez);
      await new Promise((r) => setImmediate(r));
      n.a_la_vez--;
      const e = falla(k, n); if (e) throw new Error(e);
      return k in obj ? Buffer.from(obj[k]) : null;
    },
    listar: async (p) => { n.listar++; return Object.keys(obj).filter((k) => k.startsWith(p)).sort(); } };
}
const claveDe = (id, t) => `${PREF}${id}/${new Date(t - 3 * H).toISOString().slice(0, 10)}/${new Date(t).toISOString().slice(11, 16).replace(':', '')}${id === 'weatherlink' ? '.jsonl' : '.json'}`;
/** Una ronda por hora de los días ARG `dias`, todas las fuentes, con su marca. `marca(t)`: 'claves' | 'vieja' | 'no'. */
function r2ConMarcas(dias, { marca = () => 'claves', ids = FUENTES_DIARIO.map((f) => f.id) } = {}) {
  const obj = {};
  for (const dia of dias) for (let h = 0; h < 24; h++) {
    const t = ar(dia, h, 11); const ks = ids.map((id) => claveDe(id, t));
    for (const k of ks) obj[k] = k.endsWith('.jsonl') ? JSON.stringify({ id: 'prueba-wl-1', leido: new Date(t).toISOString(),
      d: { lastTimestamp: Math.floor((t - 5 * 60e3) / 1000), temperature: String((10 + h) * 1.8 + 32), temperatureUnit: '&deg;F' } }) + '\n' : '{}';
    const m = marca(t); const k = claveMarca(Math.floor(t / H) * H);
    if (m === 'claves') obj[k] = JSON.stringify({ empezo: '', resumen: {}, claves: ks });
    else if (m === 'vieja') obj[k] = JSON.stringify({ empezo: '', resumen: {} });
  }
  return obj;
}
const wl = FUENTES_DIARIO.find((f) => f.id === 'weatherlink');
const siga = FUENTES_DIARIO.find((f) => f.id === 'siga');

test('con las marcas: las MISMAS claves que el LIST para cada fuente y día, sin ningún LIST, y cada marca se lee una sola vez', async () => {
  const dias = ['2026-12-26', '2026-12-27'];
  const obj = r2ConMarcas(dias); const con = memoria(obj); const cache = new Map();
  const sin = memoria(Object.fromEntries(Object.entries(obj).filter(([k]) => !k.startsWith(PREF_RONDAS))));
  for (const f of FUENTES_DIARIO) for (const dia of dias) {
    const a = await clavesDelDia(con, f, dia, cache), b = await clavesDelDia(sin, f, dia);
    assert.equal(a.claves.length, 24, f.id);                       // las 24 h del día ARG: de 03 UTC a 02 UTC del siguiente
    const orden = (x) => x.claves.sort((p, q) => p.t - q.t);
    assert.deepEqual(orden(a), orden(b));
    assert.deepEqual([a.listados, b.listados], [0, 1]);
  }
  assert.equal(con.n.listar, 0);
  assert.equal(con.n.marcas, 48);
});

test('una hora sin marca no aporta y no obliga al LIST; una marca sin claves lista SÓLO ese día; un día sin marcas también', async () => {
  const corte = ar('2026-12-27', 5, 11), falta = ar('2026-12-26', 5, 11);
  const obj = r2ConMarcas(['2026-12-25', '2026-12-26', '2026-12-27'], { marca: (t) => (t === corte ? 'vieja' : t === falta || t < ar('2026-12-26', 0) ? 'no' : 'claves') });
  const a = memoria(obj); const cache = new Map();
  const r = {};
  for (const dia of ['2026-12-25', '2026-12-26', '2026-12-27']) r[dia] = await clavesDelDia(a, wl, dia, cache);
  assert.deepEqual([r['2026-12-25'].listados, r['2026-12-25'].claves.length], [1, 24]);
  assert.deepEqual([r['2026-12-26'].listados, r['2026-12-26'].claves.length], [0, 23]);
  assert.deepEqual([r['2026-12-27'].listados, r['2026-12-27'].claves.length], [1, 24]);
});

test('heladas: en temporada, las redes de la mini-ronda van por el LIST (no dejan marca); WeatherLink, no', async () => {
  const a = memoria(r2ConMarcas(['2026-07-10'])); const cache = new Map();
  assert.equal((await clavesDelDia(a, siga, '2026-07-10', cache)).listados, 1);
  assert.equal((await clavesDelDia(a, wl, '2026-07-10', cache)).listados, 0);
});

test('marcas que no se pueden leer: LIST de respaldo; un tropiezo de R2 se reintenta y un 403 no', async () => {
  const obj = r2ConMarcas(['2026-12-26']);
  const roto = memoria(obj, { falla: (k) => (k.startsWith(PREF_RONDAS) ? 'R2 leer: HTTP 500' : null) });
  assert.deepEqual((({ listados, claves }) => [listados, claves.length])(await clavesDelDia(almacenDelDiario(roto, { espera: 0 }), wl, '2026-12-26')), [1, 24]);
  const una = memoria({ a: '1' }, { falla: (k, n) => (n.leer === 1 ? 'R2 leer: HTTP 503' : null) });
  assert.equal(String(await almacenDelDiario(una, { espera: 0 }).leer('a')), '1');
  assert.equal(una.n.leer, 2);
  const prohibido = memoria({ a: '1' }, { falla: () => 'R2 leer: HTTP 403' });
  await assert.rejects(almacenDelDiario(prohibido, { espera: 0 }).leer('a'), /403/);
  assert.equal(prohibido.n.leer, 1);
  assert.equal(almacenDelDiario(una).escribir, undefined);
});

test('las lecturas van de a tandas acotadas y cada ronda se queda con SU contenido', async () => {
  const a = memoria(r2ConMarcas(['2026-12-26']));
  const r = { rondas: 0, rondas_rotas: 0, descartadas: {} };
  const { porEstacion } = await leerFuente(a, wl, ['2026-12-26'], r);
  assert.equal(r.rondas, 24);
  assert.equal(r.listados, 0);
  assert.ok(a.n.max > 1 && a.n.max <= LECTURAS_A_LA_VEZ, String(a.n.max));
  const ls = porEstacion.get('prueba-wl-1').sort((x, y) => x.instante - y.instante);
  assert.deepEqual(ls.map((l) => Math.round(l.temp_c)), Array.from({ length: 24 }, (_, h) => 10 + h));
});

// ── el tope de verdad: un proceso aparte que se mata ─────────────────────────────────────────────────────────────
const programa = (dir, txt) => { const p = path.join(dir, 'p.mjs'); fs.writeFileSync(p, txt); return p; };

test('el tope duro: antes de la ronda de las hh:11 y sin cruzar la hora', () => {
  const l = (h) => new Date(limiteDuro(Date.parse(`2026-12-29T${h}Z`))).toISOString().slice(11, 16);
  assert.deepEqual([l('07:01:44'), l('07:10:00'), l('07:44:16'), l('23:53:43'), l('23:59:00')], ['07:10', '07:59', '07:59', '23:59', '00:10']);
});

test('un diario COLGADO (pedido sin respuesta, o la CPU ocupada) se corta en el tope y devuelve el control', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanzar-'));
  for (const cuelgue of ['setTimeout(() => {}, 8000);', 'const f = Date.now() + 8000; while (Date.now() < f);']) {
    const marca = path.join(dir, 'termino'), ahora = Date.now();
    const p = programa(dir, `import fs from 'node:fs'; process.on('exit', () => fs.writeFileSync(${JSON.stringify(marca)}, 'x'));\n${cuelgue}`);
    const r = await lanzarDiario({ ahora, duro: ahora + 1500, minimo: 0, programa: p, salida: 'ignore' });
    assert.equal(r.resultado, 'cortado');
    assert.ok(Date.now() - ahora < 6000, String(Date.now() - ahora));
    assert.equal(fs.existsSync(marca), false);
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('el que termina a tiempo recibe --limite antes del tope; el que falla no lanza; sin margen, ni arranca', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanzar-')); const ahora = Date.now(), duro = ahora + 60e3;
  const bien = programa(dir, `process.exit(process.argv[2] === '--limite' && Number(process.argv[3]) === ${duro - 30e3} ? 0 : 1);`);
  assert.equal((await lanzarDiario({ ahora, duro, minimo: 0, programa: bien, salida: 'ignore' })).resultado, 'termino');
  const mal = programa(dir, 'process.exit(1);');
  assert.equal((await lanzarDiario({ ahora, duro, minimo: 0, programa: mal, salida: 'ignore' })).resultado, 'con_error');
  assert.equal((await lanzarDiario({ ahora, duro: ahora + 80e3, programa: '/no/existe.mjs', salida: 'ignore' })).resultado, 'sin_tiempo');
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(opciones(['--limite', '123']).limite, 123);
  assert.throws(() => opciones(['--limite', 'x']));
});

test('LA LLAVE: apagado por defecto; sólo «si» lo prende', () => {
  assert.equal(diarioPrendido({}), false);
  for (const v of ['', 'no', 'SI', 'true', '1']) assert.equal(diarioPrendido({ ESTACIONES_DIARIO: v }), false, v);
  assert.equal(diarioPrendido({ ESTACIONES_DIARIO: 'si' }), true);
});

test('el orden de las fuentes gira: en 8 oportunidades cada una va primera una vez, y nunca falta ninguna', () => {
  const t0 = Date.parse('2026-12-29T07:44:00Z');
  const vs = Array.from({ length: 8 }, (_, i) => rotar(FUENTES_DIARIO, t0 + i * 8 * H));
  assert.equal(new Set(vs.map((v) => v[0].id)).size, 8);
  for (const v of vs) assert.equal(new Set(v.map((f) => f.id)).size, 8);
});

// ── de punta a punta con PGlite, como el rol ────────────────────────────────────────────────────────────────────
const F = (c) => (c * 9) / 5 + 32;
/** Una carpeta-R2 sintética: WeatherLink del 8 (entero), 9 (NADA: el hueco), 10 (entero, con un imposible) y 11 (dos
 *  rondas, margen) + una ronda del INA con un total de 9 a 9. */
function armarR2({ sinDia10 = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diario-r2-'));
  const esc = (rel, txt) => { const p = path.join(dir, 'estaciones-internas', rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, txt); };
  const dias = { '2026-01-08': 24, '2026-01-10': sinDia10 ? 0 : 24, '2026-01-11': 2 };
  for (const [dia, n] of Object.entries(dias)) {
    esc(`weatherlink/indices/${dia}.json`, JSON.stringify([{ id: 'prueba-wl-1', lat: -34.5, lng: -60.5, tb: 1 }, { id: 'prueba-wl-2', lat: -34.6, lng: -60.6, tb: 1 }]));
    for (let h = 0; h < n; h++) {
      const ronda = ar(dia, h, 11), medida = ar(dia, h, 6);
      const utc = new Date(ronda); const nombre = String(utc.getUTCHours()).padStart(2, '0') + '11';
      const renglon = (id, tc) => JSON.stringify({ id, leido: new Date(ronda).toISOString(), d: { lastTimestamp: Math.floor(medida / 1000),
        temperature: String(F(tc)), temperatureUnit: '&deg;F', humidity: String(50 + h), windSpeed: '4.47', windSpeedUnit: 'mph',
        windGust: '11.2', rainDay: h < 12 ? '0' : '0.1', rainUnit: 'in' } });
      const t1 = dia === '2026-01-10' && h === 5 ? 93 : 10 + h;          // 93 °C: imposible → NULL con marca, no cuenta
      esc(`weatherlink/${dia}/${nombre}.jsonl`, renglon('prueba-wl-1', t1) + '\n' + renglon('prueba-wl-2', 15) + '\n');
    }
  }
  const series = [{ id: 1, var: { id: 1 }, procedimiento: { id: 1 }, estacion: { id: 'prueba-ina-1', nombre: 'Prueba INA', pais: 'Argentina', public: true, geom: { coordinates: [-60.5, -34.5] } } }];
  const obs = [{ series_id: 1, timestart: '2026-01-09T12:00:00Z', timeend: '2026-01-10T12:00:00Z', valor: 7.5 }];
  const parte = (c) => ({ status: 200, tipo: 'application/json', cuerpo: JSON.stringify(c) });
  esc('ina/2026-01-10/1311.json', JSON.stringify({ leido: '2026-01-10T13:11:00.000Z', partes: { series: parte(series), obs_1: parte(obs) } }));
  return dir;
}
const opts = { skip: SIN_PGLITE };
const conDiario = async () => {
  const db = await conectarPglite({ PGlite: await PGlite(), comoRol: false });
  await db.pg.exec(fs.readFileSync(MIGRACION_0178, 'utf8'));
  await db.pg.exec('set role colector_estaciones');
  return db;
};
const comoAdmin = async (db, f) => { await db.pg.exec('reset role'); try { return await f(); } finally { await db.pg.exec('set role colector_estaciones'); } };
const filas = (db) => comoAdmin(db, () => db.q(`select red, estacion_id, fecha::text as fecha, hueco, tmin_c::float8 as tmin, tmax_c::float8 as tmax,
  registros_validos as val, registros_esperados as esp, muestreo_min, lluvia_mm::float8 as lluvia, lluvia_origen, lluvia_completa, hora_corte::text as corte,
  hum_min_pct::float8 as hmin, viento_medio_ms::float8 as viento, racha_max_ms::float8 as racha, lecturas_n, origen
  from estaciones_obs order by red, estacion_id, fecha`));

test('de punta a punta (seco, como el rol): días con dato, el hueco del 9, la lluvia del INA; la 2.ª corrida no escribe', opts, async () => {
  const dir = armarR2();
  const db = await conDiario();
  const r = await correrDiario({ almacen: almacenDeCarpeta(dir), db, desde: '2026-01-08', hasta: '2026-01-10' });
  assert.equal(r.ok, true, JSON.stringify(r));
  const f = await filas(db);
  const wl1 = f.filter((x) => x.estacion_id === 'prueba-wl-1');
  assert.deepEqual(wl1.map((x) => [x.fecha, x.hueco]), [['2026-01-08', false], ['2026-01-09', true], ['2026-01-10', false]]);
  const [d8, d9, d10] = wl1;
  assert.equal(d8.tmin, 10); assert.equal(d8.tmax, 33);
  assert.deepEqual([d8.val, d8.esp, d8.muestreo_min], [24, 24, 60]);
  assert.deepEqual([d8.lluvia, d8.lluvia_origen, d8.lluvia_completa, d8.corte], [2.54, 'acumulado_consola', true, '00:00:00']);
  assert.equal(d8.hmin, 50);
  assert.equal(d8.viento, 2);                       // 4,47 mph = 2 m/s
  assert.equal(d8.racha, 5.01);
  assert.equal(d8.origen, 'r2_rondas_v1');
  assert.deepEqual([d9.tmin, d9.tmax, d9.lluvia, d9.val, d9.lecturas_n], [null, null, null, 0, 0]);
  assert.equal(d10.val, 23);                        // el de 93 °C no cuenta
  assert.equal(d10.tmax, 33);
  const ina = f.filter((x) => x.red === 'INA_ALERTA');
  assert.deepEqual(ina.map((x) => [x.fecha, x.lluvia, x.lluvia_origen, x.corte, x.hueco]), [['2026-01-09', 7.5, 'total_diario_fuente', '09:00:00', false]]);
  assert.equal(r.total.huecos, 2);                  // el 9 de las dos WeatherLink
  const r2 = await correrDiario({ almacen: almacenDeCarpeta(dir), db, desde: '2026-01-08', hasta: '2026-01-10' });
  assert.equal(r2.total.nuevas, 0);
  assert.equal(r2.total.cambiadas, 0);
  assert.equal(r2.total.iguales, r.total.nuevas);
  const reg = await comoAdmin(db, () => db.q("select count(*)::int as n from registro_procesos where proceso = 'estaciones_diario' and ok"));
  assert.equal(reg[0].n, 2);
  await db.cerrar();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('un relleno con MENOS crudo no pisa lo guardado (un hueco nunca pisa un día con dato)', opts, async () => {
  const lleno = armarR2(), corto = armarR2({ sinDia10: true });
  const db = await conDiario();
  await correrDiario({ almacen: almacenDeCarpeta(lleno), db, desde: '2026-01-08', hasta: '2026-01-10' });
  const r = await correrDiario({ almacen: almacenDeCarpeta(corto), db, desde: '2026-01-08', hasta: '2026-01-10' });
  assert.equal(r.ok, true);
  const d10 = (await filas(db)).find((x) => x.estacion_id === 'prueba-wl-1' && x.fecha === '2026-01-10');
  assert.equal(d10.hueco, false);
  assert.equal(d10.tmax, 33);
  await db.cerrar();
  for (const d of [lleno, corto]) fs.rmSync(d, { recursive: true, force: true });
});

test('el relleno del 28 al 30/11 (marcas viejas, sin archivos): 3 huecos, aunque los bloques de lectura corten ahí', opts, async () => {
  const obj = r2ConMarcas(['2026-11-26', '2026-11-27', '2026-12-01', '2026-12-02'], { marca: () => 'vieja', ids: ['weatherlink'] });
  for (const dia of ['2026-11-28', '2026-11-29', '2026-11-30']) for (let h = 0; h < 24; h++) obj[claveMarca(ar(dia, h))] = '{"empezo":"","resumen":{}}';
  const db = await conDiario();
  const r = await correrDiario({ almacen: memoria(obj), db, desde: '2026-11-25', hasta: '2026-12-02', bloque: 2, fuentes: [wl] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual((await filas(db)).map((x) => [x.fecha, x.hueco, x.val, x.tmin]), [
    ['2026-11-26', false, 24, 10], ['2026-11-27', false, 24, 10], ['2026-11-28', true, 0, null], ['2026-11-29', true, 0, null],
    ['2026-11-30', true, 0, null], ['2026-12-01', false, 24, 10], ['2026-12-02', false, 24, 10]]);
  await db.cerrar();
});

test('sin tiempo: la fuente que no llegó no escribe NADA (ni huecos falsos), queda «sin_tiempo» y la vuelta siguiente la hace', opts, async () => {
  const obj = r2ConMarcas(['2026-12-25', '2026-12-26', '2026-12-27'], { ids: ['weatherlink'] });
  const db = await conDiario(); const a = memoria(obj);
  const v = { desde: '2026-12-25', hasta: '2026-12-27', fuentes: [wl], bloque: 1 };
  const r = await correrDiario({ ...v, almacen: a, db, limite: 1000, reloj: () => (a.n.leer > 100 ? 1000 : 0) });
  assert.equal(r.ok, false);
  assert.equal(r.fuentes.weatherlink.error, 'sin_tiempo');
  assert.equal((await filas(db)).length, 0);
  const r2 = await correrDiario({ ...v, almacen: memoria(obj), db });
  assert.equal(r2.ok, true);
  assert.equal((await filas(db)).length, 3);
  await db.cerrar();
});

// ── reescribir un día: nunca peor, y se corrige cuando llega lo que faltaba ─────────────────────────────────────
const reescribir = async (db, ...versiones) => {
  const g = [];
  for (const ls of versiones) g.push(await guardarDiario(db, 'INA_ALERTA', new Map(), [{ estacion_id: 'prueba-ina-9', ...resumenDia('2026-01-10', ls, { pasoEst: 60 }) }]));
  const [x] = await comoAdmin(db, () => db.q("select tmin_c::float8 as tmin, tmax_c::float8 as tmax, lecturas_n as n, registros_validos as val, (crudo->>'tmin_parcial_c')::float8 as parcial, lluvia_mm::float8 as lluvia from estaciones_obs where estacion_id = 'prueba-ina-9'"));
  return { g, x };
};
const tarde3 = [20, 21, 22].map((h) => lect(ar('2026-01-10', h, 36), { temp_c: 25 }));

test('llega la madrugada con la MISMA cantidad de lecturas, o con menos: el día se corrige (tmin de NULL al valor)', opts, async () => {
  const db = await conDiario();
  const sin = [...horario([0, 1, 2]), ...tarde3];                                  // 21 + 3 repetidas = 24 lecturas
  const a = await reescribir(db, sin);
  assert.deepEqual([a.x.tmin, a.x.parcial, a.x.n], [null, 13, 24]);
  const b = await reescribir(db, horario([]));                                       // las 24 h de verdad = 24 lecturas
  assert.deepEqual([b.x.tmin, b.x.parcial, b.x.n, b.g[0].cambiadas], [10, null, 24, 1]);
  await comoAdmin(db, () => db.q('delete from estaciones_obs'));
  const mas = [...sin, ...[19, 23].map((h) => lect(ar('2026-01-10', h, 46), { temp_c: 25 }))];
  assert.deepEqual((({ x }) => [x.tmin, x.n])(await reescribir(db, mas, horario([]))), [10, 24]);
  await db.cerrar();
});

test('un día completo no empeora: ni con menos horas, ni con las mismas lecturas en otras horas, ni perdiendo la lluvia', opts, async () => {
  const db = await conDiario();
  const llueve = (ls) => ls.map((l) => ({ ...l, lluvia_dia_mm: 4, hum_pct: 60 }));
  const { g, x } = await reescribir(db, llueve(horario([])),
    llueve([...horario([0, 1, 2]), ...tarde3]),                                       // las mismas lecturas, sin madrugada
    [...horario([]), ...tarde3],                                                      // más lecturas, sin lluvia ni humedad
    llueve([...horario([]), ...tarde3]).map((l) => ({ ...l, hum_pct: null })),        // más lecturas, sin humedad
    llueve([...horario([5]), ...tarde3]),                                             // más lecturas, con una hora menos
    llueve(horario([5])), []);
  assert.deepEqual([x.tmin, x.tmax, x.n, x.val, x.lluvia], [10, 33, 24, 24, 4]);
  assert.deepEqual(g.slice(1).map((y) => y.cambiadas), [0, 0, 0, 0, 0, 0]);
  assert.equal((await reescribir(db, llueve([...horario([]), ...tarde3]))).g[0].cambiadas, 1);   // más y sin perder nada: sí
  await db.cerrar();
});

test('la lluvia al reescribir: completa → incompleta no se pierde; incompleta → completa se corrige', opts, async () => {
  const db = await conDiario();
  const ll = horario([]).map((l, h) => ({ ...l, lluvia_dia_mm: h < 12 ? 0 : 12.4 }));
  // sin el acumulado de la última hora, pero con las mismas temperaturas y MÁS lecturas
  const corta = [...ll.map((l, h) => (h === 23 ? { ...l, lluvia_dia_mm: null } : l)), ...tarde3];
  assert.equal(D10(corta).crudo.lluvia_completa, false);
  const a = await reescribir(db, ll, corta);
  assert.deepEqual([a.x.lluvia, a.g[1].cambiadas], [12.4, 0]);
  await comoAdmin(db, () => db.q('delete from estaciones_obs'));
  const b = await reescribir(db, corta);                                    // entra: los CHECK de la 0178 lo aceptan
  assert.deepEqual([b.x.lluvia, b.g[0].nuevas], [null, 1]);
  const c = await reescribir(db, ll);                                       // con menos lecturas, pero ahora completa
  assert.deepEqual([c.x.lluvia, c.g[0].cambiadas], [12.4, 1]);
  await db.cerrar();
});

test('LÍMITE CONOCIDO: una mínima ya guardada no pasa a NULL si otra lectura del mismo día la ve sin cobertura', opts, async () => {
  const db = await conDiario();
  const { x, g } = await reescribir(db, horario([]), [...horario([0, 1]), ...tarde3, ...tarde3.map((l) => ({ ...l, instante: l.instante + 60e3 }))]);
  assert.deepEqual([x.tmin, g[1].cambiadas], [10, 0]);
  await db.cerrar();
});

test('el relleno escribe cada estación y día UNA vez, aunque la ventana lleve varios bloques', opts, async () => {
  const dias = Array.from({ length: 16 }, (_, i) => new Date(Date.UTC(2026, 11, 5 + i)).toISOString().slice(0, 10));
  const db = await conDiario(); const vistas = [];
  const espia = { ...db, q: (sql, p, ...a) => { if (sql === SQL_DIARIO) for (const f of JSON.parse(p[1])) vistas.push(f.estacion_id + '|' + f.fecha); return db.q(sql, p, ...a); } };
  const r = await correrDiario({ desde: dias[1], hasta: dias[14], fuentes: [wl], almacen: memoria(r2ConMarcas(dias, { ids: ['weatherlink'] })), db: espia });
  assert.deepEqual([r.ok, r.total.nuevas, r.total.cambiadas], [true, 14, 0]);
  assert.equal(new Set(vistas).size, vistas.length);
  await db.cerrar();
});

test('un corte en la escritura no deja un día a medias: o entró entero o no está, y la vuelta siguiente completa', opts, async () => {
  const obj = r2ConMarcas(['2026-12-25', '2026-12-26', '2026-12-27'], { ids: ['weatherlink'] });
  const v = { desde: '2026-12-25', hasta: '2026-12-27', fuentes: [wl] };
  const db = await conDiario();
  const corta = { ...db, q: (sql, ...a) => (sql === SQL_DIARIO ? Promise.reject(Object.assign(new Error('x'), { codigo: '57014' })) : db.q(sql, ...a)) };
  const r = await correrDiario({ ...v, almacen: memoria(obj), db: corta });
  assert.deepEqual([r.ok, r.fuentes.weatherlink.error], [false, 'base:57014']);
  assert.equal((await filas(db)).length, 0);
  assert.equal((await correrDiario({ ...v, almacen: memoria(obj), db })).ok, true);
  assert.deepEqual((await filas(db)).map((f) => [f.val, f.tmin, f.tmax]), [[24, 10, 33], [24, 10, 33], [24, 10, 33]]);
  await db.cerrar();
});

test('no pisa una fila de otro escritor (origen NULL: SNIH, SIPAN)', opts, async () => {
  const dir = armarR2();
  const db = await conDiario();
  await comoAdmin(db, async () => {
    await db.q(`insert into estaciones (red, estacion_id) values ('WEATHERLINK_PUB', 'prueba-wl-1')`);
    await db.q(`insert into estaciones_obs (red, estacion_id, fecha, tmin_c, crudo) values ('WEATHERLINK_PUB', 'prueba-wl-1', '2026-01-08', -5, '{}')`);
  });
  await correrDiario({ almacen: almacenDeCarpeta(dir), db, desde: '2026-01-08', hasta: '2026-01-10' });
  const d8 = (await filas(db)).find((x) => x.estacion_id === 'prueba-wl-1' && x.fecha === '2026-01-08');
  assert.equal(d8.tmin, -5);
  assert.equal(d8.origen, null);
  await db.cerrar();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('CONTROL NEGATIVO: sin la 0178 no escribe nada (sale «esquema_0178_sin_aplicar») y el rol no podría escribir el INA', opts, async () => {
  const dir = armarR2();
  const db = await conectarPglite({ PGlite: await PGlite() });
  const r = await correrDiario({ almacen: almacenDeCarpeta(dir), db, desde: '2026-01-08', hasta: '2026-01-10' });
  assert.equal(r.diario, 'esquema_0178_sin_aplicar');
  const n = await comoAdmin(db, () => db.q('select count(*)::int as n from estaciones_obs'));
  assert.equal(n[0].n, 0);
  await comoAdmin(db, () => db.q(`insert into estaciones (red, estacion_id) values ('INA_ALERTA', 'prueba-ina-1')`));
  await assert.rejects(db.q(`insert into estaciones_obs (red, estacion_id, fecha, crudo) values ('INA_ALERTA', 'prueba-ina-1', '2026-01-09', '{}')`));
  await db.cerrar();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('la 0178: se puede correr dos veces, y los CHECK frenan un hueco con dato y una lluvia sin origen', opts, async () => {
  const db = await conDiario();
  await comoAdmin(db, async () => {
    await db.pg.exec(fs.readFileSync(MIGRACION_0178, 'utf8'));                       // idempotente
    await db.q(`insert into estaciones (red, estacion_id) values ('SIGA_RT', 'prueba-siga-1')`);
    await assert.rejects(db.q(`insert into estaciones_obs (red, estacion_id, fecha, hueco, tmin_c, crudo) values ('SIGA_RT', 'prueba-siga-1', '2026-01-09', true, 3, '{}')`));
    await assert.rejects(db.q(`insert into estaciones_obs (red, estacion_id, fecha, hueco, registros_validos, registros_esperados, crudo) values ('SIGA_RT', 'prueba-siga-1', '2026-01-09', true, 2, 24, '{}')`));
    await assert.rejects(db.q(`insert into estaciones_obs (red, estacion_id, fecha, hueco, lecturas_n, crudo) values ('SIGA_RT', 'prueba-siga-1', '2026-01-09', true, 3, '{}')`));
    await db.q(`insert into estaciones_obs (red, estacion_id, fecha, hueco, registros_validos, lecturas_n, crudo) values ('SIGA_RT', 'prueba-siga-1', '2026-01-10', true, 0, 0, '{}')`);   // el hueco bien formado entra
    await assert.rejects(db.q(`insert into estaciones_obs (red, estacion_id, fecha, origen, lluvia_mm, crudo) values ('SIGA_RT', 'prueba-siga-1', '2026-01-09', 'r2_rondas_v1', 3, '{}')`));
    await assert.rejects(db.q(`insert into estaciones_obs (red, estacion_id, fecha, lluvia_origen, crudo) values ('SIGA_RT', 'prueba-siga-1', '2026-01-09', 'inventado', '{}')`));
  });
  await assert.rejects(db.q('delete from estaciones_obs'));                          // el rol no borra
  await db.cerrar();
});

// ── lo estático: el workflow del relleno y el enganche en el parseo horario ─────────────────────────────────────
test('el workflow del relleno: sólo a mano, seco por defecto, la llave para el real, sólo los secretos de lectura', () => {
  const wf = fs.readFileSync(new URL('../estaciones-diario-relleno.workflow.yml.txt', import.meta.url), 'utf8');
  const on = /\non:\n([\s\S]*?)\npermissions:/.exec(wf)[1];
  assert.match(on, /^\s+workflow_dispatch:/m);
  assert.doesNotMatch(on, /schedule|workflow_run|push|pull_request/);
  assert.match(wf, /default: seco/);
  assert.match(wf, /if: \$\{\{ inputs\.modo == 'seco' \|\| vars\.ESTACIONES_PARSEO_ON == 'si' \}\}/);
  assert.match(wf, /PARSEO_PG_URL: \$\{\{ inputs\.modo == 'real' && secrets\.SIPAN_PG_URL \|\| '' \}\}/);
  assert.match(wf, /permissions:\s*\n\s*contents: read\s*\n/);
  const secretos = [...new Set([...wf.matchAll(/secrets\.([A-Z0-9_]+)/g)].map((m) => m[1]))].sort();
  assert.deepEqual(secretos, ['PARSEO_R2_ACCESS_KEY_ID', 'PARSEO_R2_SECRET_ACCESS_KEY', 'R2_ACCOUNT_ID', 'R2_BUCKET', 'SIPAN_PG_URL']);
  assert.doesNotMatch(wf, /echo .*\$\{?(PARSEO|R2|SIPAN)/);
  assert.doesNotMatch(wf, /set -x/);
});

test('el parseo horario lanza el diario sólo en real, con la hora de verdad, sin --fuentes, con SU llave y con la base ya cerrada', () => {
  const p = fs.readFileSync(new URL('../parsear.mjs', import.meta.url), 'utf8');
  assert.match(p, /if \(!o\.seco && !o\.fuentes && Math\.abs\(Date\.now\(\) - o\.ahora\) < 3 \* 3600e3\) \{/);
  assert.match(p, /if \(diarioPrendido\(\) && diarioToca\(o\.ahora\)\) .*await lanzarDiario\(\)/);
  assert.ok(p.indexOf('await db.cerrar()') < p.indexOf('await lanzarDiario()'));
  assert.doesNotMatch(p, /correrDiario/);                    // nunca adentro del proceso de la cadena
  const wf = fs.readFileSync(new URL('../../estaciones-privadas/estaciones-privadas.workflow.yml.txt', import.meta.url), 'utf8');
  assert.match(wf, /^ {10}ESTACIONES_DIARIO: \$\{\{ vars\.ESTACIONES_DIARIO \}\}/m);
});
