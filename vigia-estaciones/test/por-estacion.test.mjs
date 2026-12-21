// node --test vigia-estaciones/test/por-estacion.test.mjs   (sin red, sin base: todo de mentira; lo corre el workflow)
// [21/12 · pedido de local 1443] LA REGLA POR ESTACIÓN. El caso real: la 45 de SIPAN dejó de publicar el 12/12 13:40 ART
// (el archivo del INTA no cambia desde ahí) y ningún vigía lo dijo, porque la 40 sigue viva y el vigía mira la red entera.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { REDES, POR_ID, ESTACIONES_CLAVE, estacionesClave } from '../lib/redes.mjs';
import { evaluarRed, evaluarTodo, decidir, armarMail, lineaResumen, CALLADA_H, ACTIVA_DIAS_MIN, VENTANA_ESTACION_DIAS } from '../lib/reglas.mjs';
import { SQL_ESTACIONES_LECTURAS, SQL_ESTACIONES_OBS, SQL_ESTACIONES_CLAVE } from '../lib/lectura.mjs';
import { evaluarAhora, clavesPublicas } from '../vigia-estaciones.mjs';
import { AHORA, H, lecturasSanas, estacionesSanas, baseFalsa, r2Falso } from './escenario.mjs';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ULTIMO_45 = Date.parse('2026-12-12T16:40:00Z');   // 12/12 13:40 ART
/** SIPAN como está: la 40 viva, la 45 callada desde el 12/12 (reportó 21 días de los 30), las otras 3 muertas hace años. */
const SIPAN_HOY = () => ({ datos: { ultimoDato: AHORA - 1 * H, n24: 1, serie: Array(7).fill(1) }, marca: undefined,
  estaciones: [{ id: '40', dias: 30, ultimo: AHORA - 1 * H }, { id: '45', dias: 21, ultimo: ULTIMO_45 }] });
const claves = (c) => c.map((x) => x.clave).sort();

test('las redes por estación son exactamente las 5 chicas; WeatherLink, INA y SIGA, no', () => {
  assert.deepEqual(REDES.filter((r) => r.porEstacion).map((r) => r.id).sort(), ['bcp', 'eeaoc', 'entrerios', 'sanluis', 'sipan']);
  for (const id of ['weatherlink', 'ina', 'siga', 'mendoza', 'metar']) assert.ok(!POR_ID[id].porEstacion, id);
  assert.equal(CALLADA_H, 24); assert.equal(ACTIVA_DIAS_MIN, 5); assert.equal(VENTANA_ESTACION_DIAS, 30);
});

test('EL CASO REAL: la 45 de SIPAN callada desde el 12/12 → un episodio estacion:sipan:45 (y la red, sana)', () => {
  const r = evaluarRed(POR_ID.sipan, SIPAN_HOY(), AHORA);
  assert.deepEqual(claves(r.condiciones), ['estacion:sipan:45']);
  const c = r.condiciones[0];
  assert.equal(c.tipo, 'estacion'); assert.equal(c.red, 'sipan'); assert.equal(c.estacion, '45');
  assert.match(c.titulo, /SIPAN: la estación 45 callada hace 211 h/);
  assert.match(c.detalle, /12\/12 13:40 ART/);
  assert.equal(r.estacionesVigiladas, 2); assert.equal(r.estacionesCalladas, 1);
  assert.ok(r.evaluadas.includes('estacion:sipan:40') && r.evaluadas.includes('estacion:sipan:45'));
});

test('CONTROL NEGATIVO · la misma SIPAN con el vigía de antes (sin porEstacion): no dice nada', () => {
  const vieja = { ...POR_ID.sipan, porEstacion: false };
  const lect = SIPAN_HOY(); delete lect.estaciones;   // el vigía de antes no leía estaciones
  assert.deepEqual(evaluarRed(vieja, lect, AHORA).condiciones, []);
});

test('habitual: con menos de 5 días de dato en 30 no se vigila; con 5, sí', () => {
  const con = (dias) => evaluarRed(POR_ID.bcp, { ...lecturasSanas().porRed.bcp, estaciones: [{ id: 'x', dias, ultimo: AHORA - 48 * H }] }, AHORA);
  assert.deepEqual(con(4).condiciones, []); assert.ok(!con(4).evaluadas.includes('estacion:bcp:x'));
  assert.deepEqual(claves(con(5).condiciones), ['estacion:bcp:x']);
});

test('el umbral: 23 h callada no avisa, 25 h sí; sin ningún instante también avisa', () => {
  const con = (ultimo) => evaluarRed(POR_ID.eeaoc, { ...lecturasSanas().porRed.eeaoc, estaciones: [{ id: 'e', dias: 20, ultimo }] }, AHORA).condiciones;
  assert.deepEqual(con(AHORA - 23 * H), []);
  assert.deepEqual(claves(con(AHORA - 25 * H)), ['estacion:eeaoc:e']);
  assert.deepEqual(claves(con(null)), ['estacion:eeaoc:e']);
});

test('con la RED caída o sin dato, las estaciones no se evalúan (un aviso de la red, no uno por estación) y sus episodios quedan', () => {
  const todas = estacionesSanas('sanluis', 57).map((e) => ({ ...e, ultimo: AHORA - 30 * H }));
  const caida = { datos: { ultimoDato: AHORA - 30 * H, n24: 0, serie: Array(7).fill(57) }, marca: null, estaciones: todas };
  const r = evaluarRed(POR_ID.sanluis, caida, AHORA);
  assert.deepEqual(claves(r.condiciones), ['caida:sanluis', 'sin-dato:sanluis']);
  assert.ok(!r.evaluadas.some((k) => k.startsWith('estacion:')));
  // un episodio de estación abierto de antes no se cierra mientras la red está caída (no se pudo mirar)
  const prev = { v: 1, episodios: { 'estacion:sanluis:sanluis-3': { desde: '2026-12-20T00:00:00.000Z', avisado: '2026-12-20T00:00:00.000Z', ausente: 0 } }, resumenes: {} };
  const d = decidir({ condiciones: r.condiciones, evaluadas: r.evaluadas, estadoPrev: prev, ahoraMs: AHORA });
  assert.ok(d.estadoSiNoSale.episodios['estacion:sanluis:sanluis-3']);
  assert.deepEqual(d.cerrados, []);
});

test('el episodio de la estación: avisa una vez, y cuando vuelve se cierra a las 2 corridas', () => {
  const red = POR_ID.sipan;
  const ev1 = evaluarTodo([red], { base: 'ok', r2: 'ok', porRed: { sipan: SIPAN_HOY() } }, AHORA);
  const d1 = decidir({ condiciones: ev1.condiciones, evaluadas: ev1.evaluadas, estadoPrev: null, ahoraMs: AHORA });
  assert.deepEqual(d1.nuevos.map((c) => c.clave), ['estacion:sipan:45']);
  const d2 = decidir({ condiciones: ev1.condiciones, evaluadas: ev1.evaluadas, estadoPrev: d1.estadoSiSale, ahoraMs: AHORA + 0.5 * H });
  assert.deepEqual(d2.nuevos, []);                                            // no se repite
  const volvio = SIPAN_HOY(); volvio.estaciones[1] = { id: '45', dias: 22, ultimo: AHORA + 0.5 * H };
  let est = d2.estadoSiNoSale;
  for (const [k, t] of [[1, AHORA + H], [2, AHORA + 1.5 * H]]) {
    const ev = evaluarTodo([red], { base: 'ok', r2: 'ok', porRed: { sipan: volvio } }, t);
    const d = decidir({ condiciones: ev.condiciones, evaluadas: ev.evaluadas, estadoPrev: est, ahoraMs: t });
    est = d.estadoSiNoSale;
    if (k === 2) assert.deepEqual(d.cerrados, ['estacion:sipan:45']); else assert.deepEqual(d.cerrados, []);
  }
});

test('el mail lleva la estación; la línea del resumen marca la red con ⚠; el registro público NO lleva el id', async () => {
  const lect = lecturasSanas(AHORA, { sipan: SIPAN_HOY() });
  const v = await evaluarAhora({ db: baseFalsa({ lecturas: lect }), almacen: r2Falso(), ahoraMs: AHORA });
  assert.deepEqual(v.dec.nuevos.map((c) => c.clave), ['estacion:sipan:45']);
  assert.match(v.mail.asunto, /SIPAN: la estación 45 callada/);
  assert.match(v.mail.cuerpo, /1 de 2 estaciones habituales calladas/);
  assert.match(lineaResumen(v.porRed, Object.keys(v.dec.estadoSiNoSale.episodios)), /SIPAN 1 ⚠/);
  // lo que va al registro de Actions y al latido: contado por red
  assert.deepEqual(v.resumen.avisos_nuevos, ['estacion:sipan×1']);
  assert.deepEqual(v.resumen.abiertos, ['estacion:sipan×1']);
  assert.deepEqual(v.resumen.redes.sipan, { n24: 1, mediana: 1, horas_sin_dato: 1, marca_h: null, estaciones: 2, calladas: 1 });
  assert.doesNotMatch(JSON.stringify(v.resumen), /sipan:45|"45"/);
});

test('clavesPublicas: las de estación contadas por red, las demás tal cual', () => {
  assert.deepEqual(clavesPublicas(['sin-dato:mendoza', 'estacion:bcp:a1', 'estacion:bcp:b2', 'estacion:sipan:45']),
    ['sin-dato:mendoza', 'estacion:bcp×2', 'estacion:sipan×1']);
  assert.deepEqual(clavesPublicas([]), []);
});

test('ESTACIONES CLAVE: vacías por defecto; la variable del repo las agrega sólo en redes grandes y con ids limpios', () => {
  assert.deepEqual(ESTACIONES_CLAVE, {});
  assert.deepEqual(estacionesClave(''), {});
  assert.deepEqual(estacionesClave(' weatherlink:123, ina:4567,siga:89,weatherlink:123,sipan:1,bcp:7,foo:2,weatherlink:id malo,metar:SAAR'),
    { weatherlink: ['123'], ina: ['4567'], siga: ['89'] });
});

test('ESTACIONES CLAVE de punta a punta: la estación clave callada de WeatherLink avisa; sin la variable, no', async () => {
  const lect = lecturasSanas(AHORA, { weatherlink: { ...lecturasSanas().porRed.weatherlink,
    estaciones: [{ id: 'w1', dias: 30, ultimo: AHORA - 40 * H }, { id: 'w2', dias: 30, ultimo: AHORA - 40 * H }] } });
  const con = await evaluarAhora({ db: baseFalsa({ lecturas: lect }), almacen: r2Falso(), ahoraMs: AHORA, claves: estacionesClave('weatherlink:w1') });
  assert.deepEqual(con.dec.nuevos.map((c) => c.clave), ['estacion:weatherlink:w1']);   // w2 no es clave: no se mira
  const sin = await evaluarAhora({ db: baseFalsa({ lecturas: lect }), almacen: r2Falso(), ahoraMs: AHORA });
  assert.deepEqual(sin.dec.nuevos, []);
});

test('las consultas: la ventana de 30 días, sólo horas válidas en SIPAN, y la de clave filtra por red y estación', () => {
  assert.match(SQL_ESTACIONES_LECTURAS, /interval '30 days'/);
  assert.match(SQL_ESTACIONES_LECTURAS, /group by 1, 2/);
  assert.match(SQL_ESTACIONES_OBS, /coalesce\(horas_validas, 0\) > 0/);
  assert.match(SQL_ESTACIONES_OBS, /- 30\n/);
  assert.match(SQL_ESTACIONES_CLAVE, /where red = \$1 and estacion_id = any\(\$2::text\[\]\)/);
});

test('el workflow pasa la variable de las estaciones clave al paso que evalúa', () => {
  const t = fs.readFileSync(path.join(RAIZ, 'vigia-estaciones', 'vigia-estaciones.workflow.yml.txt'), 'utf8');
  assert.match(t, /\n          VIGIA_ESTACIONES_CLAVE: \$\{\{ vars\.VIGIA_ESTACIONES_CLAVE \}\}/);
  assert.match(t, /run: node --test [^\n]*vigia-estaciones\/test\/por-estacion\.test\.mjs/);
});

test('SIPAN va por día: la que reportó ayer y todavía no hoy NO avisa; la de anteayer, sí (el último dato = fin de su día)', async () => {
  const sip = { datos: { ultimoDato: AHORA - 1 * H, n24: 3, serie: Array(7).fill(3) }, marca: undefined,
    estaciones: [{ id: 'hoy', dias: 30, ultimo: AHORA - 1 * H }, { id: 'ayer', dias: 30, ultimo: AHORA - 24 * H }, { id: 'anteayer', dias: 30, ultimo: AHORA - 48 * H }] };
  const v = await evaluarAhora({ db: baseFalsa({ lecturas: lecturasSanas(AHORA, { sipan: sip }) }), almacen: r2Falso(), ahoraMs: AHORA });
  assert.deepEqual(v.dec.nuevos.map((c) => c.clave), ['estacion:sipan:anteayer']);
});
