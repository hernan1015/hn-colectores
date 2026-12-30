// HN AGRO · vigía de estaciones · LAS CONSULTAS DE VERDAD contra PostgreSQL (PGlite), COMO el rol colector_estaciones, con el
// esquema de producción (copias de 0075, 0110, 0147, 0147b y la 0161). Sin PGlite se saltea (HN_PGLITE, fuera del repo):
//   HN_PGLITE=<…>/node_modules/@electric-sql/pglite node --test vigia-estaciones/test/pglite.test.mjs
//   · Mendoza en cero 3 días con la marca puesta → las tres condiciones; WeatherLink y SIPAN sanos → nada;
//   · las ventanas (d = 0 … 7) y el último dato salen bien de la base (y el rol ve sus redes por RLS);
//   · el LATIDO: SIN el SQL de vigia-estaciones/sql/ el rol NO puede anotarlo (control negativo); CON el SQL, sí.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SIN_PGLITE, PGlite } from '../../estaciones-parseo/test/ayuda.mjs';
import { conectarPglite } from '../../estaciones-parseo/lib/base.mjs';
import { leerTodo, registrarLatido, SQL_LECTURAS_VENTANAS, SOLO_LLUVIA_DIARIA } from '../lib/lectura.mjs';
import { evaluarAhora } from '../vigia-estaciones.mjs';
import { REDES } from '../lib/redes.mjs';
import { r2Falso, MARCA_MENDOZA } from './escenario.mjs';

const opts = { skip: SIN_PGLITE };
const SQL = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'sql', 'PROPUESTA-vigia-estaciones.sql'), 'utf8');
const H = 3600e3;

/** La base con datos relativos a now() de la base: WeatherLink (20 estaciones, sanas), Mendoza (58, en cero desde hace 69 h),
 *  SIPAN (5 estaciones, una fila por día, renovada hace 1 h). Se carga como admin y se vuelve al rol. */
async function base() {
  const db = await conectarPglite({ PGlite: await PGlite() });
  await db.pg.exec('reset role');
  await db.pg.exec(`
    insert into estaciones (red, estacion_id) select 'WEATHERLINK_PUB', 'w' || g from generate_series(1, 20) g;
    insert into estaciones (red, estacion_id) select 'DACC_MZA', 'm' || g from generate_series(1, 58) g;
    insert into estaciones (red, estacion_id) select 'INTA_SIPAN_AV', 's' || g from generate_series(1, 6) g;
    -- una lectura por estación y por hora, 9 días (WeatherLink) y hasta hace 69 h (Mendoza)
    insert into estaciones_lecturas (red, estacion_id, instante, temp_c, firma, leido_en)
      select 'WEATHERLINK_PUB', 'w' || g, now() - make_interval(hours => h), 20, md5(g::text), now() - make_interval(hours => h)
        from generate_series(1, 20) g, generate_series(0, 9 * 24) h;
    insert into estaciones_lecturas (red, estacion_id, instante, temp_c, firma, leido_en)
      select 'DACC_MZA', 'm' || g, now() - make_interval(hours => h), 20, md5(g::text), now() - make_interval(hours => h)
        from generate_series(1, 58) g, generate_series(69, 9 * 24) h;
    insert into estaciones_obs (red, estacion_id, fecha, lluvia_mm, horas_validas, leido_en, crudo)
      select 'INTA_SIPAN_AV', 's' || g, ((now() at time zone 'UTC') - interval '3 hours')::date - d, 0, 24,
             case when d <= 1 then now() - interval '1 hour' else now() - make_interval(days => d - 1) end, '{}'::jsonb
        from generate_series(1, 5) g, generate_series(0, 9) d;
    -- s6: renovada hace 1 h pero SIN horas válidas (el INTA no contestó): no cuenta como «reportó»
    insert into estaciones_obs (red, estacion_id, fecha, lluvia_mm, horas_validas, leido_en, crudo)
      select 'INTA_SIPAN_AV', 's6', ((now() at time zone 'UTC') - interval '3 hours')::date - d, null, 0, now() - interval '1 hour', '{}'::jsonb
        from generate_series(0, 9) d;`);
  await db.pg.exec('set role colector_estaciones');
  return db;
}

test('las consultas de verdad, como el rol del colector: ventanas, último dato y Mendoza en cero', opts, async () => {
  const db = await base();
  const ahora = Date.parse((await db.q('select now() as n'))[0].n);
  const l = await leerTodo({ db, almacen: null, ahoraMs: ahora });
  assert.equal(l.base, 'ok');
  assert.equal(l.porRed.weatherlink.datos.n24, 20);
  assert.deepEqual(l.porRed.weatherlink.datos.serie, Array(7).fill(20));
  assert.ok(ahora - l.porRed.weatherlink.datos.ultimoDato < 60e3);
  assert.equal(l.porRed.mendoza.datos.n24, 0);
  assert.deepEqual(l.porRed.mendoza.datos.serie, [0, 58, 58, 58, 58, 58, 58]);   // d = 2 (48-72 h) todavía tiene las 69-72 h
  assert.equal(Math.round((ahora - l.porRed.mendoza.datos.ultimoDato) / H), 69);
  assert.equal(l.porRed.sipan.datos.n24, 5);
  assert.deepEqual(l.porRed.sipan.datos.serie, Array(7).fill(5));
  assert.equal(l.porRed.siga.datos.n24, 0);   // sin filas: cero (y sin dato)
  const v = await evaluarAhora({ db, almacen: r2Falso({ ahoraMs: ahora, marcas: { mendoza: MARCA_MENDOZA } }), ahoraMs: ahora });
  const nuevas = v.dec.nuevos.map((c) => c.clave);
  for (const k of ['sin-dato:mendoza', 'caida:mendoza', 'marca:mendoza']) assert.ok(nuevas.includes(k), k);
  assert.ok(!nuevas.some((k) => /weatherlink|sipan|metar/.test(k)), 'las sanas no avisan: ' + nuevas.join(','));
  await db.cerrar();
});

test('el latido: SIN el SQL el rol no lo puede anotar (control negativo); CON el SQL, sí', opts, async () => {
  const db = await base();
  const sin = await registrarLatido(db, { ok: true, resumen: { x: 1 } });
  assert.equal(sin.registrado, false, 'sin la política, el rol no puede insertar vigia_estaciones');
  await db.pg.exec('reset role');
  // la propuesta tal cual: el bloque de la política (en su transacción) y los índices de a uno (concurrently)
  const [bloque, resto] = SQL.split(/^commit;$/m);
  await db.pg.exec(bloque.replace(/^begin;$/m, '') );
  for (const s of resto.split('\n').filter((x) => /^create index/.test(x))) await db.pg.exec(s.replace(' concurrently', ''));
  await db.pg.exec(bloque.replace(/^begin;$/m, ''));   // idempotente: dos veces no rompe
  const pol = await db.q("select with_check from pg_policies where policyname = 'colector_estaciones_sus_procesos'");
  assert.match(pol[0].with_check, /vigia_estaciones/);
  assert.match(pol[0].with_check, /estaciones_parseo/, 'conserva lo que ya tenía');
  await db.pg.exec('set role colector_estaciones');
  assert.deepEqual(await registrarLatido(db, { ok: true, resumen: { x: 1 } }), { registrado: true });
  await db.pg.exec('reset role');
  const n = await db.q("select count(*)::int as n from registro_procesos where proceso = 'vigia_estaciones'");
  assert.equal(n[0].n, 1);
  const idx = await db.q("select indexname from pg_indexes where tablename = 'estaciones_lecturas' and indexname like 'estaciones_lecturas_red_%' order by 1");
  assert.deepEqual(idx.map((x) => x.indexname), ['estaciones_lecturas_red_instante', 'estaciones_lecturas_red_leido']);
  await db.cerrar();
});

/* [21/12 · pedido de local 1443] POR ESTACIÓN, las consultas de verdad como el rol del colector: BCP (b1 viva, b2 callada hace
   40 h con 20 días de dato, b3 con sólo 3 días: no es habitual) y SIPAN (s7 con horas válidas hasta hace 10 días y nada
   después: el caso de la 45; s6 renovada pero sin horas válidas no cuenta). Y una estación clave de WeatherLink. */
test('[21/12] por estación: las consultas de verdad (BCP, SIPAN y una estación clave de WeatherLink)', opts, async () => {
  const db = await base();
  await db.pg.exec('reset role');
  await db.pg.exec(`
    insert into estaciones (red, estacion_id) values ('BCP_RT', 'b1'), ('BCP_RT', 'b2'), ('BCP_RT', 'b3'), ('INTA_SIPAN_AV', 's7');
    insert into estaciones_lecturas (red, estacion_id, instante, temp_c, firma, leido_en)
      select 'BCP_RT', 'b1', now() - make_interval(hours => h), 20, md5('b1' || h), now() - make_interval(hours => h) from generate_series(0, 30 * 24, 6) h;
    insert into estaciones_lecturas (red, estacion_id, instante, temp_c, firma, leido_en)
      select 'BCP_RT', 'b2', now() - make_interval(hours => h), 20, md5('b2' || h), now() - make_interval(hours => h) from generate_series(40, 20 * 24, 12) h;
    insert into estaciones_lecturas (red, estacion_id, instante, temp_c, firma, leido_en)
      select 'BCP_RT', 'b3', now() - make_interval(hours => h), 20, md5('b3' || h), now() - make_interval(hours => h) from generate_series(100, 160, 24) h;
    insert into estaciones_obs (red, estacion_id, fecha, lluvia_mm, horas_validas, leido_en, crudo)
      select 'INTA_SIPAN_AV', 's7', ((now() at time zone 'UTC') - interval '3 hours')::date - d, case when d >= 10 then 0 end, case when d >= 10 then 24 else 0 end,
             now() - interval '1 hour', '{}'::jsonb from generate_series(0, 25) d;`);
  await db.pg.exec('set role colector_estaciones');
  const ahora = Date.parse((await db.q('select now() as n'))[0].n);
  const l = await leerTodo({ db, almacen: null, ahoraMs: ahora, claves: { weatherlink: ['w1', 'w99'] } });
  assert.equal(l.base, 'ok');
  const bcp = Object.fromEntries(l.porRed.bcp.estaciones.map((e) => [e.id, e]));
  assert.equal(bcp.b1.dias, 30); assert.ok(ahora - bcp.b1.ultimo < 60e3);
  assert.equal(Math.round((ahora - bcp.b2.ultimo) / H), 40); assert.ok(bcp.b2.dias >= 18 && bcp.b2.dias <= 19, String(bcp.b2.dias));
  assert.equal(bcp.b3.dias, 3);
  const sip = Object.fromEntries(l.porRed.sipan.estaciones.map((e) => [e.id, e]));
  assert.equal(sip.s7.dias, 16);                       // d = 10 … 25 con horas válidas
  assert.ok(!sip.s6, 's6 no tiene horas válidas');
  assert.ok(sip.s1.dias >= 9);
  assert.deepEqual(l.porRed.weatherlink.estaciones.map((e) => e.id), ['w1']);   // sólo la clave (w99 no existe)
  assert.equal(l.porRed.mendoza.estaciones, null);     // no es por estación ni tiene claves: no se consulta
  // y las reglas: b2 y s7 calladas; b1, b3 (no habitual) y las s1-s5, no
  const v = await evaluarAhora({ db, almacen: r2Falso({ ahoraMs: ahora }), ahoraMs: ahora });
  const est = v.dec.nuevos.map((c) => c.clave).filter((k) => k.startsWith('estacion:')).sort();
  assert.deepEqual(est, ['estacion:bcp:b2', 'estacion:sipan:s7']);
});

/* [21/12 · pedido de local 1527] SIPAN NO MIRA leido_en: el colector re-escribe en cada corrida las filas de los días anteriores.
   s8 = la 45: horas válidas sólo hasta hace 10 días, pero TODAS sus filas renovadas hace 1 h. Antes contaba en «24 h» (SIPAN
   daba 5 con una sola viva) y, sola, la red nunca quedaba «sin dato». */
async function conS8(db, soloS8) {
  await db.pg.exec('reset role');
  if (soloS8) await db.pg.exec("delete from estaciones_obs where red = 'INTA_SIPAN_AV'");
  await db.pg.exec(`
    insert into estaciones (red, estacion_id) values ('INTA_SIPAN_AV', 's8') on conflict do nothing;
    insert into estaciones_obs (red, estacion_id, fecha, lluvia_mm, horas_validas, leido_en, crudo)
      select 'INTA_SIPAN_AV', 's8', ((now() at time zone 'UTC') - interval '3 hours')::date - d, case when d >= 10 then 0 end,
             case when d >= 10 then 24 else 0 end, now() - interval '1 hour', '{}'::jsonb from generate_series(0, 20) d;`);
  await db.pg.exec('set role colector_estaciones');
}

test('[21/12] SIPAN «24 h»: una fila vieja renovada por el colector NO cuenta (s8 = la 45)', opts, async () => {
  const db = await base();
  await conS8(db, false);
  const ahora = Date.parse((await db.q('select now() as n'))[0].n);
  const l = await leerTodo({ db, almacen: null, ahoraMs: ahora });
  assert.equal(l.porRed.sipan.datos.n24, 5);                         // s1-s5; ni s6 (sin horas) ni s8 (horas viejas)
  assert.ok(ahora - l.porRed.sipan.datos.ultimoDato < 60e3);         // s1-s5 tienen el día de hoy: el último dato es «ahora»
});

test('[21/12] SIPAN sólo con la estación callada: «sin dato» y «24 h» en cero, aunque el colector renueve las filas', opts, async () => {
  const db = await base();
  await conS8(db, true);
  const ahora = Date.parse((await db.q('select now() as n'))[0].n);
  const l = await leerTodo({ db, almacen: null, ahoraMs: ahora });
  assert.equal(l.porRed.sipan.datos.n24, 0);
  const h = (ahora - l.porRed.sipan.datos.ultimoDato) / H;
  assert.ok(h > 9 * 24 && h <= 10 * 24, String(h));                  // el fin del día de hace 10 días: entre 9 y 10 días atrás
  const v = await evaluarAhora({ db, almacen: r2Falso({ ahoraMs: ahora }), ahoraMs: ahora });
  const sipan = v.porRed.find((r) => r.id === 'sipan');
  assert.ok(sipan.condiciones.some((c) => c.clave === 'sin-dato:sipan'), JSON.stringify(sipan.condiciones.map((c) => c.clave)));
});

/* [30/12 · informe estaciones-flojas] LA LLUVIA DIARIA del INA lleva instante 12Z y entra ~4 h después. El peor momento (12Z-16Z):
   la última cargada tiene más de 24 h. i1-i6 = temperatura cada hora; d1-d3 = sólo lluvia diaria, la última hace 25 h.
   e1 = Entre Ríos, UNA fila por día con temperatura y lluvia de 1440 min: es una lectura completa, cuenta en las 24 h.
   BCP = una red de mentira que sólo informa lluvia diaria: no puede quedar en cero. SIGA = tenía temperatura y la perdió hace
   3 días, pero sigue la lluvia diaria: eso ES una caída. */
async function conDiaria() {
  const db = await base();
  await db.pg.exec('reset role');
  const lluvia = (red, pref, n) => `
    insert into estaciones (red, estacion_id) select '${red}', '${pref}' || g from generate_series(1, ${n}) g;
    insert into estaciones_lecturas (red, estacion_id, instante, lluvia_mm, lluvia_periodo_min, firma, leido_en)
      select '${red}', '${pref}' || g, now() - make_interval(hours => 25 + 24 * d), 0, 1440, md5('x' || g || d), now() - make_interval(hours => 21 + 24 * d)
        from generate_series(1, ${n}) g, generate_series(0, 8) d;`;
  const temp = (red, pref, n, desde) => `
    insert into estaciones (red, estacion_id) select '${red}', '${pref}' || g from generate_series(1, ${n}) g;
    insert into estaciones_lecturas (red, estacion_id, instante, temp_c, firma, leido_en)
      select '${red}', '${pref}' || g, now() - make_interval(hours => h), 20, md5('t' || g || h), now() - make_interval(hours => h)
        from generate_series(1, ${n}) g, generate_series(${desde}, 9 * 24) h;`;
  await db.pg.exec(temp('INA_ALERTA', 'i', 6, 0) + lluvia('INA_ALERTA', 'd', 3) + lluvia('BCP_RT', 'b', 4)
    + temp('SIGA_RT', 't', 5, 72) + lluvia('SIGA_RT', 'll', 5) + `
    insert into estaciones (red, estacion_id) values ('ER_HIDRAULICA', 'e1');
    insert into estaciones_lecturas (red, estacion_id, instante, temp_c, lluvia_mm, lluvia_periodo_min, firma, leido_en)
      select 'ER_HIDRAULICA', 'e1', now() - make_interval(hours => 2 + 24 * d), 20, 0, 1440, md5('e' || d), now() - make_interval(hours => 1 + 24 * d) from generate_series(0, 8) d;`);
  await db.pg.exec('set role colector_estaciones');
  return db;
}

test('[30/12] la lluvia diaria del INA no entra en las 24 h ni en la mediana, y va aparte en 48 h', opts, async () => {
  const db = await conDiaria();
  const ahora = Date.parse((await db.q('select now() as n'))[0].n);
  const { porRed } = await leerTodo({ db, almacen: null, ahoraMs: ahora });
  const ina = porRed.ina.datos;
  assert.equal(ina.n24, 6);
  assert.deepEqual(ina.serie, Array(7).fill(6));
  assert.deepEqual(ina.diaria, { n48: 3, serie: Array(6).fill(3) });
  assert.equal(ina.soloDiaria, undefined);
  assert.equal(porRed.weatherlink.datos.diaria, undefined);
  assert.equal(porRed.entrerios.datos.n24, 1, 'una fila diaria CON temperatura es una estación viva');
  assert.deepEqual(porRed.entrerios.datos.serie, Array(7).fill(1));
  // control negativo: la consulta de antes da 6 contra 9 (el aviso falso de «flojas»)
  const antes = SQL_LECTURAS_VENTANAS.replace(`   and not ${SOLO_LLUVIA_DIARIA}\n`, '');
  assert.notEqual(antes, SQL_LECTURAS_VENTANAS);
  const f = Object.fromEntries((await db.q(antes, [['INA_ALERTA']])).map((x) => [x.d, x.n]));
  assert.deepEqual([f[0], f[1], f[7]], [6, 9, 9]);
  await db.cerrar();
});

test('[30/12] una red de SÓLO lluvia diaria no queda en cero; una que perdió la temperatura, sí avisa', opts, async () => {
  const db = await conDiaria();
  const ahora = Date.parse((await db.q('select now() as n'))[0].n);
  const redes = REDES.map((r) => (r.id === 'bcp' ? { ...r, soloLluviaDiaria: true } : r));
  const { porRed } = await leerTodo({ db, almacen: null, ahoraMs: ahora, redes });
  assert.equal(porRed.bcp.datos.n24, 4);
  assert.deepEqual(porRed.bcp.datos.serie, Array(6).fill(4));
  assert.equal(porRed.bcp.datos.soloDiaria, true);
  assert.equal(porRed.siga.datos.n24, 0);
  assert.equal(porRed.siga.datos.diaria.n48, 5);
  const v = await evaluarAhora({ db, almacen: r2Falso({ ahoraMs: ahora }), ahoraMs: ahora, redes });
  const claves = v.dec.nuevos.map((c) => c.clave);
  assert.ok(!claves.includes('caida:bcp') && !claves.includes('caida:ina'), claves.join(','));
  assert.ok(claves.includes('caida:siga'), claves.join(','));
  // la misma BCP sin declarar = una red que perdió todo lo demás hace más de 8 días (la base no puede distinguirlas): avisa
  const s = await evaluarAhora({ db, almacen: r2Falso({ ahoraMs: ahora }), ahoraMs: ahora });
  assert.equal(s.porRed.find((r) => r.id === 'bcp').n24, 0);
  assert.ok(s.dec.nuevos.some((c) => c.clave === 'caida:bcp' && /sólo llega la lluvia diaria/.test(c.titulo)));
  await db.cerrar();
});
