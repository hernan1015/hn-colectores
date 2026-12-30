// Tests de la revisión n3 v9 de Codex: la proyección de la batería con pendiente robusta (Theil-Sen) sobre los mínimos
// diarios, sin exigir que bajen todos los días. Los de meseta y ruido fallan con 075adf2.
// Correr: node --test torre-vivo/test/revision-n3-v9.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluarTorre, lineaDeBase, proyeccionBateria, pendienteTheilSen } from '../lib/fallas.mjs';
import { serieSana } from './ayuda.mjs';

const H = 3600e3, DIA = 24 * H;
const T0 = Date.UTC(2018, 11, 1, 3, 0);
const FIN = T0 + 6 * DIA;
const BASE = { ...lineaDeBase(serieSana(3, T0)), cargaMax: 6 };
const evalua = (filas) => evaluarTorre({ filas, ahoraMs: FIN + 5 * 60e3, base: BASE, red: { co2Mediodia: 402 }, abiertas: [], latido: { recibido: new Date(FIN).toISOString(), deriva_s: 0 } });
// la batería con el mínimo de cada día dado (de más viejo a más nuevo) y +0,3 V de día; sin carga
const conMinimos = (mins) => serieSana(6, T0, (f, t) => { const d = Math.floor((FIN - t) / DIA), hl = ((t - 3 * H) % DIA) / H;
  f.V_BAT = mins[Math.max(0, mins.length - 1 - Math.min(d, mins.length - 1))] + (hl > 9 && hl < 23 ? 0.3 : 0); f.I_CARGA = 0; });
const urgente = (r) => r.fallas.some((f) => f.codigo === 'bateria' && f.severidad === 'urgente');

test('v9 Theil-Sen: la mediana de las pendientes de todos los pares', () => {
  assert.ok(Math.abs(pendienteTheilSen([12.6, 12.3, 12.3, 12.0]) - -0.175) < 1e-9);
  assert.equal(pendienteTheilSen([12.3, 12.3, 12.3]), 0);
  assert.ok(Math.abs(pendienteTheilSen([13, 12.8, 12.6, 12.4, 9]) - -0.2) < 1e-9, 'un día raro no la arrastra');
});

test('v9 meseta: mínimos 12,9 → 12,6 → 12,3 → 12,3 → 12,0 V (un día igual): proyecta y el primer aviso SALE (~2,6 días) · con 075adf2 la meseta daba «sin proyección»', () => {
  const filas = conMinimos([12.9, 12.6, 12.3, 12.3, 12.0]);
  assert.ok(proyeccionBateria(filas).dias < 3, JSON.stringify(proyeccionBateria(filas)));
  assert.ok(urgente(evalua(filas)));
});

test('v9 ruido de ±0,05 V con tendencia de −0,12 V/día (un día SUBE): proyecta (~4 días) y sale la visita «viene bajando» · con 075adf2 el ruido rompía la monotonía y no proyectaba', () => {
  const filas = conMinimos([12.50, 12.38, 12.41, 12.14, 12.02]);   // −0,12 V/día con ±0,05 V: el tercero SUBE
  const p = proyeccionBateria(filas);
  assert.ok(p.diasVentana != null && p.diasVentana < 10, JSON.stringify(p));   // (v10: la visita usa la pendiente de toda la ventana)
  assert.ok(evalua(filas).fallas.some((f) => f.codigo.startsWith('bateria')));   // (v10: los últimos 3 días bajan −0,2 V/día: puede salir ya la urgencia)
});

test('v9 estable (sin pendiente, ±0,05 V): NO avisa ni proyecta · y una caída de menos de 0,05 V/día tampoco', () => {
  const estable = conMinimos([12.3, 12.35, 12.28, 12.33, 12.3]);
  assert.equal(proyeccionBateria(estable).dias, null);
  assert.ok(!evalua(estable).fallas.some((f) => f.codigo.startsWith('bateria')));
  assert.equal(proyeccionBateria(conMinimos([12.2, 12.17, 12.14, 12.11, 12.08])).dias, null);
  // la torre SANA del simulador en junio (AR-CCa 2019): −0,096 V/día es la estación, no una falla
  const junio = conMinimos([12.58, 12.48, 12.35, 12.27, 12.21]);
  assert.equal(proyeccionBateria(junio).dias, null);
  assert.ok(!evalua(junio).fallas.some((f) => f.codigo.startsWith('bateria')));
});
