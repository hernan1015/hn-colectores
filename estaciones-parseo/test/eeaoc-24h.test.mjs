// HN AGRO · estaciones-parseo · LA EEAOC MANDA LA LLUVIA DE LAS ÚLTIMAS 24 H, no la del día (fuentes/eeaoc.mjs). Todo inventado.
//   · una tormenta no se cuenta en dos días; el día se cierra con la lectura más cercana a las 24:00, o la lluvia va NULL;
//   · BCP y WeatherLink (que sí dan el acumulado del día) y el INA (de 9 a 9), sin cambios;
//   · en la base: una lectura vieja se corrige al releerse, y el SQL de sql/ mueve lo guardado sin perder nada.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RAIZ, SIN_PGLITE, PGlite } from './ayuda.mjs';
import eeaoc from '../fuentes/eeaoc.mjs';
import { limpiar, controlar, firmaLectura, conDatos } from '../lib/calidad.mjs';
import { resumenDia, diasDeEstacion, lluviaDelDia, cierre24h, inicioLocal, CIERRE_24H_MIN } from '../lib/diario.mjs';
import { conectarPgliteDiario, correrDiario, FUENTES_DIARIO, anotarFuturas, resumenFuturas } from '../diario.mjs';
import { conectarPglite } from '../lib/base.mjs';
import { guardarRed } from '../lib/guardar.mjs';
import { almacenDeCarpeta } from '../lib/almacen.mjs';
import { soloCantidades } from '../parsear.mjs';

const H = 3600e3, MIN = 60e3;
const ar = (dia, hh, mm = 0) => inicioLocal(dia) + hh * H + mm * MIN;
const D = ['2026-01-09', '2026-01-10', '2026-01-11', '2026-01-12'];

/** LA TORMENTA INVENTADA: 60 mm parejos, el 10 de 18 a 21 h. `caida(a, b)` = lo que llovió entre dos instantes. */
const T0 = ar(D[1], 18), T1 = ar(D[1], 21), TOTAL = 60;
const caida = (a, b) => TOTAL * Math.max(0, Math.min(b, T1) - Math.max(a, T0)) / (T1 - T0);
const suma24 = (t) => Math.round(100 * caida(t - 24 * H, t)) / 100;
const lect = (t, mm = suma24(t), o = {}) => ({ estacion_id: '9001', instante: t, tipo: 'instantanea', temp_c: 20, crudo: mm == null ? {} : { lluvia_24h_mm: mm }, ...o });
/** Una lectura por hora, a las hh:mm, los días de `dias`. */
const serie = (mm = 0, dias = D) => dias.flatMap((d) => Array.from({ length: 24 }, (_, h) => lect(ar(d, h, mm))));
const lluvias = (ls) => Object.fromEntries(diasDeEstacion(ls, { desde: D[0], hasta: D[2] }).map((f) => [f.fecha, f.lluvia_mm]));

test('una tormenta de 18 a 21 h es de UN día: 60 mm el 10 y 0 el 11 (el máximo daba 60 y 60)', () => {
  const ls = serie();
  assert.deepEqual(lluvias(ls), { [D[0]]: 0, [D[1]]: 60, [D[2]]: 0 });
  /* control: con estos mismos datos, la regla vieja (el mayor del día) SÍ cuenta la lluvia dos veces */
  const vieja = ls.map((l) => ({ ...l, lluvia_dia_mm: l.crudo.lluvia_24h_mm, crudo: {} }));
  assert.deepEqual([lluviaDelDia(D[1], vieja).lluvia_mm, lluviaDelDia(D[2], vieja).lluvia_mm], [60, 60]);
  const f = resumenDia(D[1], ls);
  assert.deepEqual([f.lluvia_origen, f.lluvia_completa, f.hora_corte, f.crudo.lluvia_24h_desfase_min, f.lecturas_n], ['total_diario_fuente', true, '00:00', 0, 24]);
});

test('23:55 y 00:05: sirve la de cualquiera de los dos lados, y gana la más cercana; si empatan, la de antes', () => {
  const dia = serie().filter((l) => l.instante >= ar(D[1], 0) && l.instante <= ar(D[1], 22));
  const con = (...x) => { const f = resumenDia(D[1], [...dia, ...x]); return [f.lluvia_mm, f.crudo.lluvia_24h_desfase_min ?? null]; };
  const a = lect(ar(D[1], 23, 55), 60.1), b = lect(ar(D[2], 0, 5), 60.2), c = lect(ar(D[2], 0, 3), 60.3);
  assert.deepEqual(con(a), [60.1, -5]);
  assert.deepEqual(con(b), [60.2, 5]);
  assert.deepEqual(con(a, b), [60.1, -5]);
  assert.deepEqual(con(b, a), [60.1, -5]);
  assert.deepEqual(con(a, c), [60.3, 3]);
  /* la de 00:05 es del 11 para todo lo demás: no suma lecturas ni temperaturas al 10 */
  assert.equal(resumenDia(D[1], [...dia, { ...b, temp_c: 45 }]).crudo.n.t, dia.length);
});

test('sin una lectura a 30 min de las 24:00, la lluvia es NULL (ni el máximo ni un 0), y crudo lo dice', () => {
  assert.equal(CIERRE_24H_MIN, 30);
  const dia = serie().filter((l) => l.instante >= ar(D[1], 0) && l.instante <= ar(D[1], 22));
  const f = resumenDia(D[1], [...dia, lect(ar(D[1], 23, 29)), lect(ar(D[2], 0, 31))]);
  assert.deepEqual([f.lluvia_mm, f.lluvia_origen, f.lluvia_completa, f.crudo.lluvia_24h_sin_cierre], [null, null, null, true]);
  assert.equal('lluvia_parcial_mm' in f.crudo, false);                 // el máximo tampoco se ofrece como piso
  assert.equal(f.tmax_c, 20);                                          // lo demás del día, igual
  assert.equal(resumenDia(D[1], [...dia, lect(ar(D[1], 23, 30))]).lluvia_mm, 60);
  assert.equal(resumenDia(D[1], [...dia, lect(ar(D[2], 0, 30))]).lluvia_mm, suma24(ar(D[2], 0, 30)));
  /* la lectura cercana pero SIN lluvia no cierra */
  assert.equal(resumenDia(D[1], [...dia, lect(ar(D[2], 0, 0), null)]).lluvia_mm, null);
});

test('un día sin ninguna lectura propia sigue siendo hueco, aunque la de las 00:05 del siguiente traiga la suma', () => {
  const ls = [...serie(0, [D[0]]), lect(ar(D[2], 0, 5))];
  assert.equal(cierre24h(D[1], ls), null);
  const f = diasDeEstacion(ls, { desde: D[0], hasta: D[2] });
  assert.deepEqual(f.map((x) => [x.fecha, x.hueco]), [[D[0], false], [D[1], true], [D[2], false]]);
  assert.equal(f[1].lluvia_mm, null);
});

test('las otras redes, sin cambios: el acumulado de consola y el 9 a 9 del INA', () => {
  const wl = Array.from({ length: 24 }, (_, h) => lect(ar(D[1], h, 6), null, { lluvia_dia_mm: h < 12 ? 0 : 12.4 }));
  const f = resumenDia(D[1], wl);
  assert.deepEqual([f.lluvia_mm, f.lluvia_origen, f.lluvia_completa, f.hora_corte], [12.4, 'acumulado_consola', true, '00:00']);
  assert.equal(resumenDia(D[1], wl.slice(0, 20)).crudo.lluvia_parcial_mm, 12.4);
  assert.ok(!Object.keys(f.crudo).some((k) => k.startsWith('lluvia_24h')));
  const ina = resumenDia(D[0], [{ estacion_id: 'x', instante: ar(D[1], 9), tipo: 'registro', lluvia_mm: 7.5, lluvia_periodo_min: 1440 }]);
  assert.deepEqual([ina.lluvia_mm, ina.lluvia_origen, ina.hora_corte, ina.lecturas_n], [7.5, 'total_diario_fuente', '09:00', 1]);
});

test('la calidad mira la suma de 24 h en crudo: imposible → otro nombre y marca; y la firma cambia con ella', () => {
  const c = (mm) => controlar({ temp_c: 20, crudo: { lluvia_24h_mm: mm } });
  assert.deepEqual(c(12.345).lectura.crudo, { lluvia_24h_mm: 12.35 });
  assert.deepEqual([c(0).lectura.crudo, c(0).imposibles], [{ lluvia_24h_mm: 0 }, 0]);
  for (const mal of [-1, 500, NaN]) {
    const { lectura, imposibles } = c(mal);
    assert.equal(imposibles, 1, String(mal));
    assert.equal('lluvia_24h_mm' in lectura.crudo, false);
    assert.ok('lluvia_24h_imposible_mm' in lectura.crudo);
    assert.deepEqual(lectura.marcas, ['lluvia_24h_imposible']);
  }
  assert.notEqual(firmaLectura(c(1).lectura), firmaLectura(c(2).lectura));
});

test('dos lecturas del mismo instante: la que no trae la lluvia no pisa a la que la trae', () => {
  const t = ar(D[1], 12), r = limpiar([lect(t, 5), lect(t, null)], t);
  assert.deepEqual([r.lecturas.length, r.lecturas[0].crudo.lluvia_24h_mm], [1, 5]);
});

test('la lectura que sólo trae la lluvia no va a la base (el_algo) pero sí sirve para el diario', async () => {
  const l = lect(ar(D[1], 12), 5, { temp_c: null });
  assert.equal(conDatos(controlar(l).lectura), false);
  assert.deepEqual(limpiar([l], l.instante).descartadas, { sin_variables: 1 });
  const f = resumenDia(D[1], serie(0, [D[1]]).concat(lect(ar(D[2], 0))).map((x) => ({ ...x, temp_c: null })));
  assert.deepEqual([f.hueco, f.lluvia_mm, f.tmin_c, f.horas_validas], [false, 60, null, 24]);
});

// ── las «futuras» ───────────────────────────────────────────────────────────────────────────────────────────────
test('futuras: distingue un reloj corrido (pocas estaciones) de una zona mal leída (todas), sin identificar a nadie', () => {
  const correr = (corridas, horas) => {
    const ac = {};
    for (let r = 0; r < 20; r++) {
      const leido = ar(D[1], r, 11);
      const ls = Array.from({ length: 10 }, (_, i) => ({ estacion_id: 'prueba-' + i, tipo: 'instantanea', instante: leido - 11 * MIN + (i < corridas ? horas * H : 0) }));
      anotarFuturas(ac, 'ronda-' + r, ls, leido);
      anotarFuturas(ac, 'ronda-' + r, ls, leido);                      // el día de margen, leído dos veces: cuenta una
    }
    return resumenFuturas(ac);
  };
  const reloj = correr(1, 1);
  assert.deepEqual([reloj.futuras, reloj.estaciones, reloj.estaciones_con_futuras, reloj.estaciones_con_el_80_pct, reloj.estaciones_casi_siempre_futuras,
    reloj.estaciones_con_adelanto_estable, reloj.atraso_tipico_min, reloj.adelanto_min.p50, reloj.cerca_1h, reloj.cerca_3h], [20, 10, 1, 1, 1, 1, 11, 49, 20, 0]);
  const zona = correr(10, 3);
  assert.deepEqual([zona.futuras, zona.estaciones_con_futuras, zona.estaciones_con_el_80_pct, zona.cerca_3h], [200, 10, 8, 200]);
  assert.deepEqual(correr(0, 0), { futuras: 0, estaciones: 10, estaciones_con_futuras: 0 });
  assert.doesNotThrow(() => soloCantidades(structuredClone(reloj)));   // sale en el log público
  assert.ok(!JSON.stringify(reloj).includes('prueba-'));
});

// ── de punta a punta y en la base ───────────────────────────────────────────────────────────────────────────────
const opts = { skip: SIN_PGLITE };
const comoAdmin = async (db, f) => { await db.pg.exec('reset role'); try { return await f(); } finally { await db.pg.exec('set role colector_estaciones'); } };
const entrada = (id, t, mm, o = {}) => ({ id, nombre: 'Prueba 1', lat: '-34.5', lon: '-60.5', fecha_I: new Date(t - 3 * H).toISOString().slice(0, 19).replace('T', ' '),
  temp_af: '20.0', hum_af: '50', RR_dia: mm == null ? '' : String(mm), presion: '1010.0', ...o });
const rondaDe = (leido, lista) => ({ leido: new Date(leido).toISOString(), partes: { estaciones: { status: 200, tipo: 'text/html', cuerpo: JSON.stringify(lista) } } });

test('de punta a punta (R2 → estaciones_obs): el cierre llega en la ronda de las 00:11 del día siguiente, y también en el último día', opts, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eeaoc-24h-'));
  for (const d of D) for (let h = 0; h < 24; h++) {
    const leido = ar(d, h, 11), t = ar(d, h, 0), utc = new Date(leido);
    if (d === D[3] && h > 1) continue;                                 // el día siguiente al último: sólo dos rondas
    const p = path.join(dir, 'estaciones-internas', 'eeaoc', d, String(utc.getUTCHours()).padStart(2, '0') + '11.json');
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(rondaDe(leido, [entrada('9001', t, suma24(t)), entrada('9002', t, suma24(t), { temp_af: '', hum_af: '', presion: '10000.0' }),
      entrada('9003', t + H, 0)])));                                   // 9003: el reloj 1 h adelantado, siempre «futura»
  }
  const db = await conectarPgliteDiario(conectarPglite, { PGlite: await PGlite() });
  const correr = (bloque) => correrDiario({ almacen: almacenDeCarpeta(dir), db, desde: D[0], hasta: D[2], bloque, fuentes: FUENTES_DIARIO.filter((f) => f.id === 'eeaoc'), diagnostico: true });
  const r = await correr(1);                                           // de a un día: el cierre sale del margen
  assert.equal(r.ok, true, JSON.stringify(r));
  const f = await comoAdmin(db, () => db.q(`select estacion_id, fecha::text as fecha, lluvia_mm::float8 as mm, lluvia_origen as o, hora_corte::text as c, hueco
    from estaciones_obs where red = 'EEAOC' order by 1, 2`));
  const espera = (id) => [[id, D[0], 0], [id, D[1], 60], [id, D[2], 0]];
  assert.deepEqual(f.map((x) => [x.estacion_id, x.fecha, x.mm]), [...espera('9001'), ...espera('9002')]);
  assert.ok(f.every((x) => x.o === 'total_diario_fuente' && x.c === '00:00:00' && !x.hueco));   // la 0178 aplicada lo acepta
  const { futuras } = r.fuentes.eeaoc;
  assert.deepEqual([futuras.futuras, futuras.estaciones, futuras.estaciones_con_futuras, futuras.cerca_1h], [74, 3, 1, 74]);
  assert.equal((await correr(7)).total.cambiadas, 0);                  // con otro bloque da lo mismo
  await db.cerrar();
  fs.rmSync(dir, { recursive: true, force: true });
});

const HOY = Date.now() - (Date.now() % H);
const vieja = (id, t, mm, o = {}) => { const l = { estacion_id: id, instante: t, leido_en: t + 11 * MIN, temp_c: 20, hum_pct: 50, lluvia_dia_mm: mm, marcas: [], crudo: { viento_medio: 10 }, ...o }; return { ...l, firma: firmaLectura(l) }; };
const leerBase = (db, red = 'EEAOC') => comoAdmin(db, () => db.q(`select estacion_id, temp_c::float8 as t, lluvia_dia_mm::float8 as dia, crudo, firma, leido_en::text as leido
  from estaciones_lecturas where red = $1 order by estacion_id, instante`, [red]));

test('una lectura YA guardada con el valor en lluvia_dia_mm se corrige al releerse, una sola vez; y sin la lluvia no la pierde', opts, async () => {
  const db = await conectarPglite({ PGlite: await PGlite() });
  const est = [{ estacion_id: '9001', metadatos: {} }];
  await guardarRed(db, { red: 'EEAOC', estaciones: est, lecturas: [vieja('9001', HOY, 12.5)] });
  const nueva = (mm) => limpiar(eeaoc.leer(rondaDe(HOY + 11 * MIN, [entrada('9001', HOY, mm, { presion: '10000.0' })])).lecturas, HOY + 11 * MIN).lecturas;
  const g = await guardarRed(db, { red: 'EEAOC', estaciones: est, lecturas: nueva(12.5) });
  assert.deepEqual([g.lecturas_nuevas, g.lecturas_cambiadas], [0, 1]);
  const [a] = await leerBase(db);
  assert.deepEqual([a.dia, a.crudo.lluvia_24h_mm, a.t], [null, 12.5, 20]);
  assert.equal((await guardarRed(db, { red: 'EEAOC', estaciones: est, lecturas: nueva(12.5) })).lecturas_iguales, 1);
  assert.equal((await guardarRed(db, { red: 'EEAOC', estaciones: est, lecturas: nueva(null) })).lecturas_cambiadas, 0);
  assert.equal((await leerBase(db))[0].crudo.lluvia_24h_mm, 12.5);
  await db.cerrar();
});

const sql = (n) => fs.readFileSync(path.join(RAIZ, 'sql', n), 'utf8');
test('el SQL: cuenta sin escribir, mueve el valor a crudo, no toca lo demás, y la segunda vez no hace nada', opts, async () => {
  const db = await conectarPgliteDiario(conectarPglite, { PGlite: await PGlite() });
  const est = (id) => ({ estacion_id: id, metadatos: {} });
  await guardarRed(db, { red: 'EEAOC', estaciones: [est('9001'), est('9002')], lecturas: [vieja('9001', HOY - H, 10.4), vieja('9001', HOY, 0), vieja('9002', HOY, null),
    vieja('9002', HOY - H, 3, { temp_c: null, hum_pct: null })] });    // ésta sólo trae la lluvia: el_algo no deja vaciarla
  await guardarRed(db, { red: 'BCP_RT', estaciones: [est('9001')], lecturas: [vieja('9001', HOY, 7)] });
  const antes = await leerBase(db);
  const contar = async () => (await comoAdmin(db, () => db.pg.exec(sql('eeaoc-lluvia-24h-1-contar.sql')))).map((x) => x.rows);
  const [[c], obs, [cierre]] = await contar();
  assert.deepEqual([c.lecturas, c.a_corregir, c.solo_lluvia, c.en_conflicto, c.ya_corregidas].map(Number), [4, 3, 1, 0, 0]);
  assert.deepEqual(obs, []);
  assert.ok(Number(cierre.dias_estacion) >= 0);
  assert.deepEqual(await leerBase(db), antes);                         // contar no escribe
  await assert.rejects(db.pg.exec(sql('eeaoc-lluvia-24h-2-corregir.sql')));   // como el rol del colector, no
  await db.pg.exec('rollback');
  const corregir = async () => (await comoAdmin(db, () => db.pg.exec(sql('eeaoc-lluvia-24h-2-corregir.sql')))).map((x) => x.rows).filter((x) => x.length).at(-1)[0];
  assert.deepEqual(Object.values(await corregir()).map(Number), [2, 1]);
  const d = await leerBase(db);
  assert.deepEqual(d.map((x) => [x.estacion_id, x.dia, x.crudo.lluvia_24h_mm ?? null, x.t]), [['9001', null, 10.4, 20], ['9001', null, 0, 20], ['9002', 3, null, null], ['9002', null, null, 20]]);
  assert.deepEqual(d.map((x) => [x.firma, x.leido, x.crudo.viento_medio]), antes.map((x) => [x.firma, x.leido, 10]));
  assert.equal((await leerBase(db, 'BCP_RT'))[0].dia, 7);              // la BCP sí es del día: no se toca
  assert.deepEqual(Object.values(await corregir()).map(Number), [2, 1]);
  assert.deepEqual(await leerBase(db), d);                             // idempotente
  /* una cadena con el código VIEJO la ve con la misma firma: no deshace la corrección */
  const g = await guardarRed(db, { red: 'EEAOC', estaciones: [est('9001')], lecturas: [vieja('9001', HOY - H, 10.4)] });
  assert.equal(g.lecturas_iguales, 1);
  assert.equal((await leerBase(db))[0].dia, null);
  await db.cerrar();
});

test('el SQL ABORTA sin tocar nada si una lectura ya tiene OTRO valor en crudo (y el conteo lo informa); con el mismo valor, sigue', opts, async () => {
  const db = await conectarPglite({ PGlite: await PGlite() });
  const conDos = (mm24) => vieja('9001', HOY, 7, { crudo: { viento_medio: 10, lluvia_24h_mm: mm24 } });
  const guardar = (...lecturas) => guardarRed(db, { red: 'EEAOC', estaciones: [{ estacion_id: '9001', metadatos: {} }], lecturas });
  await guardar(vieja('9001', HOY - H, 10.4), conDos(3));              // una sana y una con 7 en la columna y 3 en crudo
  const conflictos = async () => Number((await comoAdmin(db, () => db.q(sql('eeaoc-lluvia-24h-1-contar.sql').split(';')[0])))[0].en_conflicto);
  const corregir = () => comoAdmin(db, () => db.pg.exec(sql('eeaoc-lluvia-24h-2-corregir.sql')).catch(async (e) => { await db.pg.exec('rollback'); throw e; }));
  assert.equal(await conflictos(), 1);
  const antes = await leerBase(db);
  await assert.rejects(corregir(), /1 lecturas ya tienen otro valor/);
  assert.deepEqual(await leerBase(db), antes);                         // tampoco la sana
  await guardar(conDos(7));
  assert.equal(await conflictos(), 0);
  await corregir();
  assert.deepEqual((await leerBase(db)).map((x) => [x.dia, x.crudo.lluvia_24h_mm]), [[null, 10.4], [null, 7]]);
  await db.cerrar();
});
