// Tests de la revisión n3 v10 de Codex: la proyección de la batería con el DÍA REAL de cada mínimo y con la peor de dos
// pendientes (toda la ventana y los últimos 3 días consecutivos). Fallan con 6633258.
// Correr: node --test torre-vivo/test/revision-n3-v10.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluarTorre, lineaDeBase, proyeccionBateria } from '../lib/fallas.mjs';
import { serieSana } from './ayuda.mjs';

const H = 3600e3, DIA = 24 * H;
const T0 = Date.UTC(2018, 11, 1, 3, 0);
const FIN = T0 + 6 * DIA;
const BASE = { ...lineaDeBase(serieSana(3, T0)), cargaMax: 6 };
const evalua = (filas) => evaluarTorre({ filas, ahoraMs: FIN + 5 * 60e3, base: BASE, red: { co2Mediodia: 402 }, abiertas: [], latido: { recibido: new Date(FIN).toISOString(), deriva_s: 0 } });
// mínimo de cada uno de los últimos 5 días (de más viejo a más nuevo; null = sin V_BAT ese día) y +0,3 V de día; sin carga
const conMinimos = (mins) => serieSana(6, T0, (f, t) => { const d = Math.floor((FIN - t) / DIA), hl = ((t - 3 * H) % DIA) / H;
  const v = mins[Math.max(0, mins.length - 1 - Math.min(d, mins.length - 1))];
  f.V_BAT = v == null ? null : v + (hl > 9 && hl < 23 ? 0.3 : 0); f.I_CARGA = 0; });
const urgente = (r) => r.fallas.some((f) => f.codigo === 'bateria' && f.severidad === 'urgente');

test('v10 (1) ventanas faltantes: 12,4 / — / 12,2 / — / 12,0 V (días alternados) es −0,1 V/día y 5 días al corte, NO urgencia · con 6633258 daba −0,2 V/día y 2,5 días', () => {
  const filas = conMinimos([12.4, null, 12.2, null, 12.0]);
  const p = proyeccionBateria(filas);
  assert.deepEqual(p.xs, [0, 2, 4]);
  assert.ok(Math.abs(p.pendientes.ventana - -0.1) < 1e-9, JSON.stringify(p));
  assert.ok(Math.abs(p.dias - 5) < 1e-9);
  assert.ok(!urgente(evalua(filas)));
});

test('v10 (1) con menos de 3 días válidos la batería queda NO EVALUADA con su motivo', () => {
  const r = evalua(conMinimos([null, null, 12.2, null, 12.0]));
  assert.ok(!r.evaluadas.includes('bateria'));
  assert.ok(r.noEvaluadas.some((x) => x.codigo === 'bateria' && /menos de 3 días con V_BAT/.test(x.motivo)), JSON.stringify(r.noEvaluadas));
});

test('v10 (2) caída que se ACELERA tras una meseta: 12,20 ×3 → 12,05 → 11,90 V: la pendiente de los últimos 3 días (−0,15) llega al corte en ~2,7 días y el primer aviso SALE · con 6633258 la de 5 días (−0,075) no avisaba', () => {
  const filas = conMinimos([12.2, 12.2, 12.2, 12.05, 11.9]);
  const p = proyeccionBateria(filas);
  assert.ok(Math.abs(p.pendientes.reciente - -0.15) < 1e-9, JSON.stringify(p));
  assert.ok(p.dias < 3);
  assert.ok(urgente(evalua(filas)));
});

test('v10 la pendiente de 3 días sólo cuenta para la URGENCIA: la sana de junio (12,48 → 12,35 → 12,27 V, −0,105 V/día, ~7 días) no abre visita ni urgencia', () => {
  const junio = conMinimos([12.58, 12.56, 12.48, 12.35, 12.27]);
  const p = proyeccionBateria(junio);
  assert.ok(p.pendientes.reciente <= -0.1 && p.dias === null, JSON.stringify(p));
  assert.ok(!evalua(junio).fallas.some((f) => f.codigo.startsWith('bateria')));
});

test('v10 (2) la pendiente reciente exige 3 días CONSECUTIVOS: 11,9 / 12,35 / — / 12,0 / 11,9 V (falta el día 3) no proyecta con los últimos 3 válidos salteados', () => {
  const filas = conMinimos([11.9, 12.35, null, 12.0, 11.9]);
  const p = proyeccionBateria(filas);
  assert.deepEqual(p.xs, [0, 1, 3, 4]);
  assert.equal(p.pendientes.reciente, null);
  assert.equal(p.dias, null, JSON.stringify(p));
  assert.ok(!urgente(evalua(filas)));
});
