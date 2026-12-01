// HN AGRO · estaciones-parseo · LA RADIACIÓN de la BCP (iSensorRadiac → radiacion_wm2), con y sin la migración 0174.
// node --test test/radiacion.test.mjs   (los de la base, con HN_PGLITE)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ronda, SIN_PGLITE, PGlite, RAIZ } from './ayuda.mjs';
import bcp from '../fuentes/bcp.mjs';
import { controlar, firmaLectura, RADIACION } from '../lib/calidad.mjs';
import { conectarPglite } from '../lib/base.mjs';
import { guardarRed } from '../lib/guardar.mjs';

/* la fixture de la BCP con el casillero 17 (la forma del mapa real del 1/12: «0.6 W/m&sup2;») */
function conRadiacion(texto) {
  const o = ronda('bcp/2026-01-10/1511.json');
  o.partes.mapa.cuerpo = o.partes.mapa.cuerpo
    .replace('    iSensorDir_Vto   = 18', '    iSensorRadiac    = 17\n    iSensorDir_Vto   = 18')
    .replace("    jsDatos[0][18][0] = '180 &ordm;'", `    jsDatos[0][17][0] = '${texto}'\n    jsDatos[0][18][0] = '180 &ordm;'`);
  return o;
}

test('el parser: «523.4 W/m²» → radiacion_wm2 523,4; sin «W/m» escrito → crudo; «N/D» → null; sin el casillero, null (como antes)', () => {
  assert.equal(bcp.leer(conRadiacion('523.4 W/m&sup2;')).lecturas[0].radiacion_wm2, 523.4);
  assert.equal(bcp.leer(conRadiacion('0 W/m&sup2;')).lecturas[0].radiacion_wm2, 0);          // 0 medido (de noche) es 0
  const sinUnidad = bcp.leer(conRadiacion('12')).lecturas[0];
  assert.equal(sinUnidad.radiacion_wm2, null);
  assert.equal(sinUnidad.crudo.radiacion, 12);
  assert.equal(bcp.leer(conRadiacion('N/D')).lecturas[0].radiacion_wm2, null);
  assert.equal(bcp.leer(ronda('bcp/2026-01-10/1511.json')).lecturas[0].radiacion_wm2, null);
});

test('la calidad: 1.600 W/m² es imposible (null + marca + crudo); 1.200 entra', () => {
  const base = { estacion_id: 'x', instante: 1, temp_c: 20, crudo: {}, marcas: [] };
  const { lectura: m, imposibles } = controlar({ ...base, radiacion_wm2: 1600 });
  assert.equal(m.radiacion_wm2, null);
  assert.deepEqual(m.marcas, [RADIACION.marca]);
  assert.equal(m.crudo.radiacion_wm2, 1600);
  assert.equal(imposibles, 1);
  assert.equal(controlar({ ...base, radiacion_wm2: 1200 }).lectura.radiacion_wm2, 1200);
  assert.equal(controlar({ ...base, radiacion_wm2: -1 }).lectura.radiacion_wm2, null);
});

test('la firma de una lectura SIN radiación no cambia (no se reescribe nada de lo guardado); con radiación, sí', () => {
  const l = controlar({ estacion_id: 'x', instante: 1, temp_c: 20, crudo: {}, marcas: [] }).lectura;
  const conNull = controlar({ estacion_id: 'x', instante: 1, temp_c: 20, radiacion_wm2: null, crudo: {}, marcas: [] }).lectura;
  assert.equal(firmaLectura(l), firmaLectura(conNull));
  assert.notEqual(firmaLectura(l), firmaLectura({ ...l, radiacion_wm2: 300 }));
});

const EST = { estacion_id: '9401', nombre: 'Prueba 41', lat: -34.6, lon: -60.4, metadatos: {} };
const LECT = (rad) => ({ estacion_id: '9401', instante: Date.parse('2026-01-10T15:00:00Z'), temp_c: 20, radiacion_wm2: rad, marcas: [], crudo: {},
  firma: 'ab'.repeat(16), leido_en: Date.parse('2026-01-10T15:11:30Z') });
const leer = async (db) => { await db.pg.exec('reset role'); return db.q("select radiacion_wm2, crudo from estaciones_lecturas where red = 'BCP_RT'").catch(() => db.q("select crudo from estaciones_lecturas where red = 'BCP_RT'")); };

test('la base SIN la 0174: la fila entra igual y la radiación queda en crudo (no se pierde)', { skip: SIN_PGLITE }, async () => {
  const db = await conectarPglite({ PGlite: await PGlite() });
  const r = await guardarRed(db, { red: 'BCP_RT', estaciones: [EST], lecturas: [LECT(523.4)] });
  assert.equal(r.lecturas_nuevas, 1);
  const [f] = await leer(db);
  assert.equal(f.radiacion_wm2, undefined);                      // la columna no existe
  assert.equal(f.crudo.radiacion_wm2, 523.4);
  await db.cerrar();
});

test('la base CON la 0174: la radiación va a su columna; control negativo: 1.600 la frena el CHECK de la base', { skip: SIN_PGLITE }, async () => {
  const db = await conectarPglite({ PGlite: await PGlite() });
  await db.pg.exec('reset role');
  await db.pg.exec(fs.readFileSync(path.join(RAIZ, 'esquema', '0174_estaciones_radiacion_COPIA.sql'), 'utf8'));
  await db.pg.exec('set role colector_estaciones');
  const r = await guardarRed(db, { red: 'BCP_RT', estaciones: [EST], lecturas: [LECT(523.4)] });
  assert.equal(r.lecturas_nuevas, 1);
  const [f] = await leer(db);
  assert.equal(Number(f.radiacion_wm2), 523.4);
  assert.equal(f.crudo.radiacion_wm2, undefined);
  await db.pg.exec('set role colector_estaciones');
  await assert.rejects(guardarRed(db, { red: 'BCP_RT', estaciones: [EST], lecturas: [{ ...LECT(1600), instante: Date.parse('2026-01-10T16:00:00Z') }] }));
  await db.cerrar();
});
