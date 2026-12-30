// HN AGRO · el diario con LAS DOS COSAS en la misma corrida: la EEAOC, que se cierra con la suma de 24 h a las 24:00, y el INA
// con lecturas RECUPERADAS (pedidas de nuevo días después). Comparten limpiar() (la edad y qué lectura sirve), leerFuente() y
// el origen 'total_diario_fuente'. Todo inventado.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SIN_PGLITE, PGlite } from './ayuda.mjs';
import { correrDiario, conectarPgliteDiario, FUENTES_DIARIO } from '../diario.mjs';
import { conectarPglite } from '../lib/base.mjs';
import { inicioLocal } from '../lib/diario.mjs';
import { PREF_RECUPERADAS } from '../lib/recuperadas.mjs';

const H = 3600e3, MIN = 60e3, D9 = '2026-01-09', D10 = '2026-01-10', D11 = '2026-01-11';
const ar = (dia, h, m = 0) => inicioLocal(dia) + h * H + m * MIN;
const iso = (t) => new Date(t).toISOString();
const parte = (x) => ({ status: 200, tipo: 'application/json', cuerpo: JSON.stringify(x) });
const clave = (id, dia, leido) => `estaciones-internas/${id}/${dia}/${iso(leido).slice(11, 13)}${iso(leido).slice(14, 16)}.json`;

/* EEAOC: 60 mm parejos el 10, de 18 a 21 h. La 9002 mide sólo lluvia; la 9003 mide a las 06 h del 9 y desde ahí repite siempre esa lectura. */
const caida = (a, b) => 60 * Math.max(0, Math.min(b, ar(D10, 21)) - Math.max(a, ar(D10, 18))) / (3 * H);
const est = (id, t, mm, temp = '20.0') => ({ id, nombre: 'Prueba 1', lat: '-34.5', lon: '-60.5', fecha_I: iso(t - 3 * H).slice(0, 19).replace('T', ' '),
  temp_af: temp, hum_af: temp && '50', RR_dia: String(mm), presion: '10000.0' });
/* INA: temperatura (5 + hora a la madrugada, 10 + hora el resto) y el total de lluvia de 9 a 9. Las rondas de 00, 01 y 02 h del 10 vinieron sin nada. */
const serie = (id, v) => ({ id, var: { id: v }, procedimiento: { id: 1 }, estacion: { id: 'prueba-ina-1', nombre: 'Prueba 2', pais: 'Argentina', public: true, geom: { coordinates: [-60, -34] } } });
const series = parte([serie(53, 53), serie(1, 1)]);
const obs = (t, valor) => ({ series_id: 53, timestart: iso(t), timeend: iso(t), valor });

function r2() {
  const o = {};
  for (const [dia, horas] of [[D9, 24], [D10, 24], [D11, 24], ['2026-01-12', 2]]) for (let h = 0; h < horas; h++) {
    const t = ar(dia, h), leido = t + 11 * MIN, mm = Math.round(100 * caida(t - 24 * H, t)) / 100;
    o[clave('eeaoc', dia, leido)] = JSON.stringify({ leido: iso(leido), partes: { estaciones: parte([est('9001', t, mm), est('9002', t, mm, ''), ...(t >= ar(D9, 6) ? [est('9003', ar(D9, 6), 33)] : [])]) } });
    if (dia !== D10 || h > 2) {
      const l = [obs(t, 10 + h)];
      if (dia === D11 && h === 10) l.push({ series_id: 1, timestart: iso(ar(D10, 9)), timeend: iso(ar(D11, 9)), valor: 7.5 });
      o[clave('ina', dia, leido)] = JSON.stringify({ leido: iso(leido), partes: { series, obs_0: parte(l) } });
    }
  }
  return o;
}
const recuperado = { [PREF_RECUPERADAS + D10 + '/noche.json']: JSON.stringify({ leido: iso(ar('2026-01-15', 12)), recuperado: true,
  ventana: { desde: iso(ar(D9, 22)), hasta: iso(ar(D10, 4, 30)) }, partes: { series, obs_0: parte([0, 1, 2].map((h) => obs(ar(D10, h), 5 + h))) } }) };
const almacen = (o) => ({ tipo: 'memoria', async leer(k) { return k in o ? Buffer.from(o[k]) : null; }, async listar(p) { return Object.keys(o).filter((k) => k.startsWith(p)).sort(); } });

test('EEAOC con el cierre de las 24:00 e INA con lecturas recuperadas, en la misma corrida: cada una con su regla', { skip: SIN_PGLITE }, async () => {
  const db = await conectarPgliteDiario(conectarPglite, { PGlite: await PGlite() });
  const fuentes = FUENTES_DIARIO.filter((f) => ['eeaoc', 'ina'].includes(f.id));
  const correr = (o, bloque = 7) => correrDiario({ almacen: almacen(o), db, desde: D9, hasta: D11, fuentes, bloque, diagnostico: true });
  const filas = async () => {
    await db.pg.exec('reset role');
    const f = await db.q(`select estacion_id as id, fecha::text as fecha, tmin_c::float8 as tmin, lluvia_mm::float8 as mm, lluvia_origen as o, hora_corte::text as corte, hueco, crudo
      from estaciones_obs order by 1, 2`);
    await db.pg.exec('set role colector_estaciones');
    return (id) => f.filter((x) => x.id === id);
  };
  /* sin lo recuperado: el INA no tiene mínima el 10; la EEAOC ya cierra */
  assert.equal((await correr(r2())).ok, true);
  let de = await filas();
  assert.equal(de('prueba-ina-1')[1].tmin, null);
  const eeaocAntes = [...de('9001'), ...de('9002'), ...de('9003')];
  /* con lo recuperado */
  const r = await correr({ ...r2(), ...recuperado });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual([r.fuentes.ina.recuperados, r.fuentes.eeaoc.recuperados, r.total.cambiadas], [1, undefined, 1]);
  de = await filas();
  const ina = de('prueba-ina-1'), e1 = de('9001'), e2 = de('9002');
  assert.deepEqual(ina.map((x) => [x.fecha, x.tmin, x.crudo.recuperadas ?? 0]), [[D9, 10, 0], [D10, 5, 3], [D11, 10, 0]]);
  assert.deepEqual(e1.map((x) => [x.fecha, x.mm, x.tmin]), [[D9, 0, 20], [D10, 60, 20], [D11, 0, 20]]);
  assert.deepEqual(e2.map((x) => [x.fecha, x.mm, x.tmin]), [[D9, 0, null], [D10, 60, null], [D11, 0, null]]);   // la que sólo mide lluvia
  /* el mismo origen, con cortes distintos: de 0 a 24 la EEAOC, de 9 a 9 el INA */
  assert.deepEqual([e1[1].o, e1[1].corte, ina[1].o, ina[1].corte, ina[1].mm], ['total_diario_fuente', '00:00:00', 'total_diario_fuente', '09:00:00', 7.5]);
  /* nada se mezcla: ni la marca de recuperada en la EEAOC ni la suma de 24 h en el INA */
  assert.ok([...e1, ...e2].every((x) => !('recuperadas' in x.crudo) && x.crudo.lluvia_24h_desfase_min === 0));
  assert.ok(ina.every((x) => !Object.keys(x.crudo).some((k) => k.startsWith('lluvia_24h'))));
  assert.deepEqual([...e1, ...e2, ...de('9003')], eeaocAntes);
  /* las 12 h siguen para las rondas: la lectura vieja que la EEAOC repite no entra pasada esa edad, aunque la recuperada del INA tenga 5 días */
  assert.ok(r.fuentes.eeaoc.descartadas.vieja_12h > 0);
  assert.deepEqual(de('9003').map((x) => [x.fecha, x.mm]), [[D9, null]]);
  assert.deepEqual([r.fuentes.eeaoc.futuras.futuras, r.fuentes.ina.futuras.futuras], [0, 0]);
  /* otra vez, y con otro bloque: nada cambia */
  assert.equal((await correr({ ...r2(), ...recuperado }, 1)).total.cambiadas, 0);
  await db.cerrar();
});
