// Test del SIMULADOR (parte d) de punta a punta, con la serie SINTÉTICA (el CSV real no va al repo; con el real se corre a
// mano: node torre-vivo/simulador/simular.mjs --ameriflux <ruta>). Dos torres, 35 días:
//   · la SANA no da NINGÚN incidente (control negativo del receptor y del robot);
//   · la ENFERMA: cada falla se detecta con su nivel y se resuelve; nada que no se explique por una falla metida;
//   · el CAN termina sin huecos ni dobles en las dos, con duplicados, rotos, cortes y un reinicio que pierde la cola.
// Correr: node --test torre-vivo/test/simulador.test.mjs   (~30 s)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { simular } from '../simulador/simular.mjs';
import { crearTorre } from '../simulador/torre-sim.mjs';
import { sintetica } from '../simulador/fuente.mjs';
import { leerCrudo } from '../lib/formato.mjs';

test('dos torres sintéticas, 35 días: sana sin avisos, enferma con cada falla detectada y resuelta, CAN sin huecos ni dobles', { timeout: 300000 }, async () => {
  const r = await simular({ dias: 35, crudoSeg: 2 });
  for (const t of ['sim-sana', 'sim-enferma']) {
    assert.equal(r.can[t].faltan, 0, `${t}: huecos`);
    assert.equal(r.can[t].dobles, 0, `${t}: dobles`);
    assert.equal(r.can[t].presentes, r.can[t].esperados, `${t}: presentes`);
    assert.equal(r.can[t].parciales, 0, `${t}: crudos parciales`);
  }
  assert.equal(r.sana.incidentes, 0, 'la torre SANA no puede dar ningún incidente: ' + JSON.stringify(r.sana.detalle));
  assert.equal(r.sana.avisos, 0);
  // la red de la enferma fue mala de verdad (si no, el control no prueba nada)
  const e = r.can['sim-enferma'];
  assert.ok(e.rechazos > 10 && e.duplicadosEnviados > 10 && e.cortesIntentos > 10, JSON.stringify(e));
  assert.ok(e.reenviadosPorPendientes > 0, 'el reinicio obligó a recuperar por el pedido de atrasados');
  for (const f of r.tabla) assert.ok(f.ok, `falla ${f.falla}: ${JSON.stringify(f)}`);
  assert.deepEqual(r.enfermaNoExplicadas, []);
});

test('el crudo sintético reproduce el flujo de calor sensible del resumen (covarianza w·T)', () => {
  const t0 = Date.UTC(2018, 11, 15, 15, 0);
  const fuente = sintetica(t0 - 2 * 3600e3, t0 + 2 * 3600e3);
  const torre = crearTorre({ id: 'sim-cov', token: 'x', fuente, crudo: { hz: 20, segundos: 600 }, semilla: 3 });
  torre.cerrar(t0 + 1800e3); torre.cerrar(t0 + 3600e3);
  const [, gz] = [...torre.memoria.entries()].find(([n]) => n.includes('_crudo_'));
  const c = leerCrudo(gz, null, { conFilas: true });
  assert.equal(c.ok, true); assert.equal(c.filas, 12000);
  const w = c.datos.map((x) => x[3]), T = c.datos.map((x) => x[4]);
  const mw = w.reduce((a, b) => a + b) / w.length, mT = T.reduce((a, b) => a + b) / T.length;
  const cov = w.reduce((s, x, i) => s + (x - mw) * (T[i] - mT), 0) / w.length;
  const hEsperado = (fuente.find((f) => f.ms === t0 + 1800e3).H + fuente.find((f) => f.ms === t0 + 3600e3).H) / 2;
  const hCrudo = cov * 1.2 * 1005;
  assert.ok(Math.abs(hCrudo - hEsperado) / hEsperado < 0.15, `H del crudo ${hCrudo} contra ${hEsperado}`);
  assert.ok(zlib.gunzipSync(gz).length > gz.length * 2, 'el gzip comprime');
});
