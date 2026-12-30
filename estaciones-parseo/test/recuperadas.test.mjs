// HN AGRO · el diario con lecturas RECUPERADAS del INA (pedidas de nuevo días después). Datos inventados.
import test from 'node:test';
import assert from 'node:assert/strict';
import { correrDiario, conectarPgliteDiario, FUENTES_DIARIO } from '../diario.mjs';
import { correr } from '../parsear.mjs';
import { conectarPglite } from '../lib/base.mjs';
import { leerRecuperado, PREF_RECUPERADAS } from '../lib/recuperadas.mjs';

const opts = { skip: process.env.HN_PGLITE ? false : 'falta HN_PGLITE' };
const ina = FUENTES_DIARIO.find((f) => f.id === 'ina');
const H = 3600e3, iso = (ms) => new Date(ms).toISOString().slice(0, 19) + 'Z';
const D = Date.parse('2026-12-28T03:00:00Z');                                  // las 00 h ARG del 28
const parte = (x) => ({ status: 200, tipo: 'application/json', cuerpo: JSON.stringify(x) });
const series = [53, 58].map((v) => ({ id: v, var: { id: v }, procedimiento: { id: 1 }, estacion: { id: 'prueba-1', nombre: 'P', pais: 'Argentina', public: true, geom: { coordinates: [-60, -30] } } }));
const obs = (t, valor, s = 53) => ({ series_id: s, timestart: iso(t), timeend: iso(t), valor });
/** La ronda de cada hora trae la hora anterior; las de 00, 01 y 02 h ARG no trajeron nada. Temperatura: 10 + hora local. */
const rondas = () => Object.fromEntries(Array.from({ length: 24 }, (_, h) => h).filter((h) => h > 2).map((h) => {
  const t = D + h * H; const l = new Date(t + 11 * 60e3).toISOString();
  return [`estaciones-internas/ina/2026-12-28/${l.slice(11, 13)}${l.slice(14, 16)}.json`, JSON.stringify({ leido: l, partes: { series: parte(series), obs_0: parte([obs(t, 10 + h)]) } })];
}));
const rec = (x = {}, os = [0, 1, 2, 3].map((h) => obs(D + h * H, h === 3 ? 99 - 60 : 5 + h))) => ({ leido: '2026-12-30T18:00:00.000Z', recuperado: true,
  ventana: { desde: iso(D - 2 * H), hasta: iso(D + 4.5 * H) }, partes: { series: parte(series), obs_0: parte(os) }, ...x });
const CLAVE = PREF_RECUPERADAS + '2026-12-28/noche.json';
const almacen = (obj) => ({ tipo: 'memoria', async leer(k) { return k in obj ? Buffer.from(obj[k]) : null; }, async listar(p) { return Object.keys(obj).filter((k) => k.startsWith(p)).sort(); } });
const v = { desde: '2026-12-28', hasta: '2026-12-28', fuentes: [ina] };
const fila = async (db) => { await db.pg.exec('reset role');
  const [x] = await db.q(`select tmin_c::float8 as tmin, tmax_c::float8 as tmax, registros_validos as val, crudo from estaciones_obs where fecha = '2026-12-28'`);
  await db.pg.exec('set role colector_estaciones'); return { ...x, crudo: typeof x.crudo === 'string' ? JSON.parse(x.crudo) : x.crudo }; };

test('sin lo recuperado la mínima es NULL; con lo recuperado aparece, y el día dice cuántas lecturas son recuperadas', opts, async () => {
  const db = await conectarPgliteDiario(conectarPglite);
  await correrDiario({ ...v, almacen: almacen(rondas()), db });
  let x = await fila(db);
  assert.deepEqual([x.tmin, x.val, x.crudo.tmin_parcial_c, 'recuperadas' in x.crudo], [null, 21, 13, false]);
  const r = await correrDiario({ ...v, almacen: almacen({ ...rondas(), [CLAVE]: JSON.stringify(rec()) }), db });
  assert.deepEqual([r.ok, r.fuentes.ina.recuperados, r.total.cambiadas], [true, 1, 1]);
  x = await fila(db);
  // la de las 03 h (39 °C) también vino recuperada: gana la de la ronda, y no cuenta como recuperada
  assert.deepEqual([x.tmin, x.tmax, x.val, x.crudo.recuperadas, 'tmin_parcial_c' in x.crudo], [5, 33, 24, 3, false]);
  const r2 = await correrDiario({ ...v, almacen: almacen({ ...rondas(), [CLAVE]: JSON.stringify(rec()) }), db });
  assert.equal(r2.total.iguales, 1);
  await db.cerrar();
});

test('CONTROL NEGATIVO: la regla de las 12 h sigue para las rondas; las mismas lecturas viejas en una ronda no entran', opts, async () => {
  const db = await conectarPgliteDiario(conectarPglite);
  const vieja = rec({ recuperado: undefined });
  // en el prefijo de las rondas, aunque diga «recuperado»
  for (const o of [vieja, rec()]) {
    const r = await correrDiario({ ...v, almacen: almacen({ ...rondas(), 'estaciones-internas/ina/2026-12-29/1500.json': JSON.stringify(o) }), db });
    assert.equal(r.fuentes.ina.descartadas.vieja_12h, 4);
    assert.equal((await fila(db)).tmin, null);
  }
  // en el prefijo aparte, sin declararlo: tampoco
  const r = await correrDiario({ ...v, almacen: almacen({ ...rondas(), [CLAVE]: JSON.stringify(vieja) }), db });
  assert.deepEqual([r.fuentes.ina.rondas_rotas, r.fuentes.ina.recuperados, (await fila(db)).tmin], [1, undefined, null]);
  await db.cerrar();
});

test('un archivo recuperado vale sólo con su ventana: hasta 24 h, terminada, y lo de afuera no entra', () => {
  const n = (x, os) => leerRecuperado(rec(x, os), ina)?.lecturas.length ?? null;
  assert.equal(n(), 4);
  assert.equal(n({ ventana: undefined }), null);
  assert.equal(n({ ventana: { desde: iso(D - 24 * H), hasta: iso(D + H) } }), null);
  assert.equal(n({ ventana: { desde: iso(D + H), hasta: iso(D) } }), null);
  assert.equal(n({ leido: iso(D + H) }), null);
  assert.equal(n({}, [obs(D, 5), obs(D + 10 * H, 5), obs(D - 3 * H, 5)]), 1);
  assert.equal(n({}, [obs(D, 60), obs(D + H, 7)]), 1);                          // un imposible sigue siendo imposible
  assert.ok(leerRecuperado(rec(), ina).lecturas.every((l) => l.recuperada === true));
});

test('la humedad también se recupera, con su lectura', () => {
  const [l] = leerRecuperado(rec({}, [obs(D, 5), obs(D, 80, 58)]), ina).lecturas;
  assert.deepEqual([l.temp_c, l.hum_pct], [5, 80]);
});

test('el parseo horario NO lee lo recuperado, y sólo el INA lo tiene en el diario', async () => {
  const leidas = [];
  const a = almacen({ [CLAVE]: JSON.stringify(rec()) });
  const espia = { ...a, leer: (k) => { leidas.push(k); return a.leer(k); }, listar: (p) => { leidas.push(p); return a.listar(p); } };
  await correr({ almacen: espia, db: { q: async () => [] }, ahora: Date.parse('2026-12-28T12:00:00Z'), horas: 12, fuentes: [ina] }).catch(() => {});
  assert.ok(leidas.length > 0);
  assert.ok(leidas.every((k) => !k.startsWith(PREF_RECUPERADAS)), leidas.join(' '));
  assert.deepEqual(FUENTES_DIARIO.filter((f) => f.recuperadas).map((f) => f.id), ['ina']);
});
