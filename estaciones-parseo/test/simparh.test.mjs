// HN AGRO · estaciones-parseo · el visor SIMPARH (Provincia de Buenos Aires): fuente, niveles y guardado.
// Las fixtures del repo son sintéticas (repo público). Con HN_SIMPARH_REAL = una carpeta con la forma de R2 (la salida de
// `ronda.mjs --carpeta`), el último test corre sobre las respuestas REALES y controla que nada de ellas esté en el repo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RAIZ, SIN_PGLITE, PGlite, archivos } from './ayuda.mjs';
import { conectarPglite } from '../lib/base.mjs';
import { correr } from '../parsear.mjs';
import simparh, { fechaVisor, valorUnidad, NIVEL_INA } from '../fuentes/simparh.mjs';
import { limpiarNiveles } from '../lib/niveles.mjs';
import { FUENTES, FUENTES_APARTE } from '../fuentes/index.mjs';
import { almacenDeCarpeta } from '../lib/almacen.mjs';

const TEXTO = fs.readFileSync(path.join(RAIZ, 'test', 'fixtures', 'simparh', 'ronda.json'), 'utf8');
const ronda = () => JSON.parse(TEXTO);
const AHORA = Date.parse('2026-01-10T15:20:00Z');
const de = (a, id) => a.filter((x) => x.estacion_id === id);
const cambiar = (o, id, f) => { const p = o.partes['estado:' + id]; p.cuerpo = JSON.stringify(f(JSON.parse(p.cuerpo))); return o; };
const opts = { skip: SIN_PGLITE };
const SQL = fs.readFileSync(path.join(RAIZ, 'esquema', '0184_estaciones_pba_PROPUESTA.sql'), 'utf8');

test('no entra en la corrida general: sólo por nombre', () => {
  assert.ok(!FUENTES.includes(simparh));
  assert.ok(FUENTES_APARTE.includes(simparh));
});

test('la hora es argentina, en las dos formas, y al minuto; las unidades se leen', () => {
  assert.equal(fechaVisor('2026-01-10 12:00:07'), Date.parse('2026-01-10T15:00:00Z'));
  assert.equal(fechaVisor('10/01/2026 12:03'), Date.parse('2026-01-10T15:03:00Z'));
  for (const x of ['2026-01-10', '2026-13-10 12:00:00', 'ayer', null]) assert.ok(Number.isNaN(fechaVisor(x)), String(x));
  assert.deepEqual(valorUnidad('18.2 ºC'), { v: 18.2, u: '°c' });
  assert.equal(valorUnidad('-').v, null);
  assert.equal(valorUnidad('-999 m').v, null);
});

test('las variables: km/h a m/s, el 0 medido es 0, la radiación en W/m²', () => {
  const [l] = de(simparh.leer(ronda()).lecturas, 'COMIREC-EMA-9001');
  assert.equal(l.instante, Date.parse('2026-01-10T15:00:00Z'));
  assert.equal(l.viento_ms, 10);
  assert.equal(l.temp_c, 20);
  assert.equal(l.lluvia_dia_mm, 0);
  assert.equal(l.radiacion_wm2, 500);
  const [v] = de(simparh.leer(ronda()).lecturas, 'VARELA-FV_9004');
  assert.equal(v.racha_ms, 20);
  assert.equal(v.lluvia_dia_mm, 1.2);
});

test('NULL nunca es 0: el «0.0 mm» de un sensor que no transmitió hoy no entra (control: con fecha de hoy, sí)', () => {
  const r = simparh.leer(ronda());
  assert.equal(r.descartadas.lluvia_de_otro_dia, 1);
  assert.ok(de(r.lecturas, 'IHREDA-EMA-9003').every((l) => l.lluvia_dia_mm === undefined));
  const hoy = simparh.leer(cambiar(ronda(), 'IHREDA-EMA-9003', (a) => a.map((s) => (s.metrica === 'lluvia acumulada' ? { ...s, fecha: '2026-01-10 12:00:00' } : s))));
  assert.ok(de(hoy.lecturas, 'IHREDA-EMA-9003').some((l) => l.lluvia_dia_mm === 0));
});

test('la humedad en fracción no se guarda ni se corrige; una unidad distinta va a crudo y un nivel en otra unidad no entra', () => {
  const l = de(simparh.leer(ronda()).lecturas, 'IHREDA-EMA-9003').find((x) => x.temp_c === 21);
  assert.equal(l.hum_pct, undefined);
  assert.equal(l.crudo.hum_pct, 0.29);
  const otra = simparh.leer(cambiar(ronda(), 'COMIREC-EMA-9001', (a) => a.map((s) => ({ ...s, valor: s.valor.replace(' m', ' cm').replace('km/h', 'm/s') }))));
  const [c] = de(otra.lecturas, 'COMIREC-EMA-9001');
  assert.equal(c.viento_ms, undefined);
  assert.equal(c.crudo.viento_ms, '36.0 m/s');
  assert.equal(de(otra.niveles, 'COMIREC-EMA-9001').filter((n) => n.tipo === 'instantanea').length, 0);
});

test('los niveles: río y napa, la cota sólo donde el visor la declara, y la serie de ayer', () => {
  const r = simparh.leer(ronda());
  assert.deepEqual(de(r.niveles, 'FDX-EMA-9002').map((n) => [n.cuerpo, n.nivel_m, n.referencia]), [['rio', 50.1234, 'cota_ign']]);
  assert.deepEqual(de(r.niveles, 'IHREDA-EMA-9003').map((n) => [n.cuerpo, n.nivel_m, n.referencia]), [['napa', -2.5, 'sin_declarar']]);
  assert.deepEqual(de(r.niveles, 'VARELA-FV_9004').map((n) => n.nivel_m), [0]);
  const c = de(r.niveles, 'COMIREC-EMA-9001');
  assert.deepEqual(c.map((n) => n.nivel_m), [1.5, 1.2, 1.4]);       // el null de la serie no es un 0
  assert.equal(r.descartadas.sin_valor, 1);
  assert.equal(r.descartadas.serie_vacia, 1);
  assert.equal(r.descartadas.sin_parte, 1);                          // la estación que no contestó
});

/** La ronda sintética con una estación del INA: la serie medida, la media diaria y la serie de ayer. */
const conIna = () => {
  const o = ronda(), [[n, medida]] = Object.entries(NIVEL_INA), id = 'INA-' + n, s = (metrica, valor, fecha) => ({ estado: 'online', fecha, metrica, nombre: 'Nivel de Río', valor });
  const c = JSON.parse(o.partes.estaciones.cuerpo);
  o.partes.estaciones.cuerpo = JSON.stringify([...c, { ...c[0], id, red: 'INA', tipos_estacion: ['limnigrafica'] }]);
  o.partes['estado:' + id] = { status: 200, cuerpo: JSON.stringify([s(medida, '2.5 m', '2026-01-10 00:00:00'), s('99999', '7.7 m', '2026-01-10 00:00:00')]) };
  o.partes['serie:' + id] = { status: 200, dia: '2026-01-09', cuerpo: JSON.stringify([{ labels: ['2026-01-09 00:45', '2026-01-09 01:45'], datasets: [{ data: [2.1, 2.2] }] }]) };
  return { o, id, medida };
};
test('las del INA: la serie medida es el nivel, los promedios no entran, y sólo en ellas un número es una métrica', () => {
  const { o, id, medida } = conIna(), r = simparh.leer(o);
  assert.deepEqual(de(r.niveles, id).map((n) => [n.nivel_m, n.cuerpo, n.referencia]), [2.5, 2.1, 2.2].map((v) => [v, 'rio', 'sin_declarar']));
  assert.equal(r.descartadas.metrica_desconocida, undefined);
  assert.equal(de(r.estaciones, id)[0].metadatos.serie_ina, medida);
  assert.equal(de(r.lecturas, id).length, 0);
  const otra = simparh.leer(cambiar(ronda(), 'COMIREC-EMA-9001', (a) => a.map((x) => ({ ...x, metrica: medida }))));
  assert.equal(de(otra.niveles, 'COMIREC-EMA-9001').filter((n) => n.tipo === 'instantanea').length, 0);
  assert.ok(otra.descartadas.metrica_desconocida > 0);
});

test('una serie de otro día (o de promedios diarios) no entra como la de ayer', () => {
  const o = ronda();
  o.partes['serie:COMIREC-EMA-9001'].dia = '2026-01-08';
  const r = simparh.leer(o);
  assert.equal(de(r.niveles, 'COMIREC-EMA-9001').length, 1);
  assert.equal(r.descartadas.serie_de_otro_dia, 3);
});

test('las edades y los centinelas de los niveles', () => {
  const t = AHORA, n = (o) => ({ estacion_id: 'x', cuerpo: 'rio', instante: t, tipo: 'instantanea', nivel_m: 1, referencia: 'sin_declarar', ...o });
  const d = {};
  const b = limpiarNiveles([n({}), n({ instante: t - 13 * 3600e3 }), n({ instante: t - 13 * 3600e3, tipo: 'registro' }), n({ instante: t + 3600e3 }), n({ nivel_m: 9999 })], t, d);
  assert.equal(b.length, 2);
  assert.deepEqual(d, { vieja_12h: 1, futura: 1, nivel_imposible: 1 });
});

test('si cambia la forma no se guarda nada', () => {
  assert.deepEqual(simparh.leer({ leido: 'x', partes: { estaciones: { status: 200, cuerpo: '<html>' } } }).descartadas, { formato_cambiado: 1 });
  assert.equal(simparh.leer({}).lecturas.length, 0);
});

/** Una carpeta de R2 de mentira con la ronda y su marca. */
const almacen = (textos = { '1510': TEXTO }) => {
  const m = new Map(); const pedidas = [];
  const claves = Object.entries(textos).map(([h, t]) => { const k = `estaciones-internas/simparh/2026-01-10/${h}.json`; m.set(k, t); return k; });
  m.set('estaciones-internas/_rondas-pba/2026-01-10T15.json', JSON.stringify({ empezo: 'x', claves }));
  return { pedidas, leer: async (k) => { pedidas.push(k); return m.has(k) ? Buffer.from(m.get(k)) : null; }, listar: async () => { throw new Error('no hace falta listar'); } };
};
const admin = async (db, f) => { await db.pg.exec('reset role'); try { return await f(); } finally { await db.pg.exec('set role colector_estaciones'); } };
const nueva = async (conSql = true) => { const db = await conectarPglite({ PGlite: await PGlite() }); if (conSql) await admin(db, async () => { await db.pg.exec(SQL); await db.pg.exec(SQL); }); return db; };
const corrida = (db, a = almacen()) => correr({ almacen: a, db, ahora: AHORA, horas: 2, fuentes: [simparh] });

test('de punta a punta con la 0184 (aplicada dos veces): guarda, y la segunda corrida no escribe nada', opts, async () => {
  const db = await nueva();
  const r1 = await corrida(db);
  assert.equal(r1.ok, true, JSON.stringify(r1));
  assert.equal(r1.fuentes.simparh.origen, 'marcas');
  assert.equal(r1.fuentes.simparh.estaciones, 4);
  assert.equal(r1.fuentes.simparh.guardado.niveles_nuevos, 6);
  const r2 = await corrida(db);
  assert.equal(r2.total.nuevas + r2.total.cambiadas + r2.total.estaciones, 0);
  assert.equal(r2.fuentes.simparh.guardado.niveles_iguales, 6);
  const f = await admin(db, () => db.q("select estacion_id, presion_hpa, marcas from estaciones_lecturas where estacion_id = 'IHREDA-EMA-9003' and temp_c = 21"));
  assert.equal(f[0].presion_hpa, null);
  assert.deepEqual(f[0].marcas, ['hum_imposible', 'presion_imposible']);
  await db.cerrar();
});

test('las del INA llegan a la base como SIMPARH_PBA (la red INA no se toca)', opts, async () => {
  const db = await nueva(), { o, id } = conIna();
  const r = await corrida(db, almacen({ '1510': JSON.stringify(o) }));
  assert.equal(r.ok, true, JSON.stringify(r));
  const f = await admin(db, () => db.q('select red, count(*)::int as n from estaciones_niveles where estacion_id = $1 group by red', [id]));
  assert.deepEqual(f, [{ red: 'SIMPARH_PBA', n: 2 }]);     // la de las 00 tiene más de 12 h: entra mañana, con la serie de hoy
  await db.cerrar();
});

test('el permiso: el colector no escribe niveles de otra red ni borra; anon no lee; nada queda a la vista', opts, async () => {
  const db = await nueva();
  await corrida(db);
  await admin(db, () => db.q("insert into estaciones (red, estacion_id) values ('SNIH', '9001')"));
  await assert.rejects(db.q("insert into estaciones_niveles values ('SNIH', '9001', 'rio', now(), 1, 'sin_declarar', now())"));
  await assert.rejects(db.q('delete from estaciones_niveles'));
  await db.pg.exec('reset role; set role anon');
  await assert.rejects(db.q('select 1 from estaciones_niveles'));
  await db.pg.exec("reset role; set request.jwt.claims = '{\"role\":\"cliente\"}'; set role authenticated");
  assert.equal((await db.q('select 1 from estaciones_niveles')).length, 0);
  await db.pg.exec('reset role; set role colector_estaciones');
  const m = await admin(db, () => db.q('select count(*)::int as n from estaciones where mostrar'));
  assert.equal(m[0].n, 0);
  // y las redes de antes siguen pudiendo escribir
  await db.q("insert into estaciones (red, estacion_id) values ('EEAOC', '9001')");
  await db.cerrar();
});

test('CONTROL NEGATIVO: sin la 0184 la base lo rechaza (y se dice); no queda nada a medias', opts, async () => {
  const db = await nueva(false);
  const r = await corrida(db);
  assert.equal(r.ok, false);
  assert.match(r.fuentes.simparh.error, /^base:/);
  const n = await admin(db, () => db.q("select count(*)::int as n from estaciones where red = 'SIMPARH_PBA'"));
  assert.equal(n[0].n, 0);
  await db.cerrar();
});

const REAL = process.env.HN_SIMPARH_REAL;
test('sobre las respuestas REALES: se parsean, y ningún id, nombre ni coordenada de ellas está en el repo', { skip: REAL ? false : 'sin HN_SIMPARH_REAL (corre en pc-nanci)' }, async () => {
  const rondas = archivos(path.join(REAL, 'estaciones-internas', 'simparh')).filter((p) => /\d{4}\.json$/.test(p));
  assert.ok(rondas.length);
  const textos = [RAIZ, path.join(RAIZ, '..', 'estaciones-pba')].flatMap((d) => archivos(d)).map((p) => [p, fs.readFileSync(p, 'utf8')]);
  for (const p of rondas) {
    const o = JSON.parse(fs.readFileSync(p, 'utf8'));
    const r = simparh.leer(o);
    assert.equal(r.descartadas.formato_cambiado, undefined);
    assert.equal(r.descartadas.metrica_desconocida, undefined);
    assert.ok(r.estaciones.length >= 1);
    assert.ok(limpiarNiveles(r.niveles, Date.parse(o.leido)).length >= 1);
    for (const e of r.estaciones) {
      const agujas = [`${e.estacion_id}'`, `${e.estacion_id}"`, e.nombre?.length >= 6 ? e.nombre : null, String(e.lat).length > 6 ? String(e.lat) : null, String(e.lon).length > 6 ? String(e.lon) : null].filter(Boolean);
      for (const a of agujas) for (const [q, t] of textos) assert.ok(!t.includes(a), `dato real en ${path.basename(q)}`);
    }
  }
  assert.ok(almacenDeCarpeta(REAL));
});
