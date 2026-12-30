// Tests de la revisión n3 v11 de Codex: la proyección de la batería separa la PENDIENTE (sólo ventanas completas de 24 h)
// del PUNTO DE PARTIDA (el mínimo de las lecturas válidas de las últimas 24 h, aunque sean menos de 12). Fallan con 9e93618.
// Correr: node --test torre-vivo/test/revision-n3-v11.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluarTorre, lineaDeBase, proyeccionBateria } from '../lib/fallas.mjs';
import { serieSana } from './ayuda.mjs';

const H = 3600e3, DIA = 24 * H;
const T0 = Date.UTC(2018, 11, 1, 3, 0);
const FIN = T0 + 6 * DIA;
const BASE = { ...lineaDeBase(serieSana(3, T0)), cargaMax: 6 };
const evalua = (filas) => evaluarTorre({ filas, ahoraMs: FIN + 5 * 60e3, base: BASE, red: { co2Mediodia: 402 }, abiertas: [], latido: { recibido: new Date(FIN).toISOString(), deriva_s: 0 } });
// días completos con su mínimo (de más viejo a más nuevo, el último es el de hace 24-48 h) y +0,3 V de día, sin carga; en
// las últimas 24 h sólo quedan las `n` lecturas más recientes de V_BAT (el resto sin dato), todas iguales a `ultV`
const conUltimaIncompleta = (mins, n, ultV) => {
  const filas = serieSana(6, T0, (f, t) => { const d = Math.floor((FIN - t) / DIA), hl = ((t - 3 * H) % DIA) / H;
    f.V_BAT = d >= 1 ? mins[Math.max(0, mins.length - d)] + (hl > 9 && hl < 23 ? 0.3 : 0) : ultV; f.I_CARGA = 0; });
  const ult24 = filas.filter((f) => f.ms > FIN - DIA);
  ult24.slice(0, ult24.length - n).forEach((f) => { f.V_BAT = null; });
  if (!n) ult24.forEach((f) => { f.V_BAT = null; });
  return filas;
};
const urgente = (r) => r.fallas.some((f) => f.codigo === 'bateria' && f.severidad === 'urgente');

test('v11 caso 1 de Codex: 12,5 → 12,2 → 11,9 V y 11 lecturas recientes en 12,6 V: parte de 12,6 (no del 11,9 viejo), ~3,7 días, SIN urgencia · con 9e93618 daba ~1,3 días y urgencia falsa', () => {
  const filas = conUltimaIncompleta([12.5, 12.2, 11.9], 11, 12.6);
  const p = proyeccionBateria(filas);
  assert.equal(p.partida, 12.6);
  assert.ok(p.dias == null || p.dias >= 3, JSON.stringify(p));
  assert.ok(!urgente(evalua(filas)));
});

test('v11 caso 2 de Codex: 12,8 → 12,6 → 12,4 → 12,2 V y 11 lecturas recientes, la última 11,9 V: −0,2 V/día desde 11,9 = ~2 días, urgencia · con 9e93618 daba 3,5 días y no avisaba', () => {
  const filas = conUltimaIncompleta([12.8, 12.6, 12.4, 12.2], 11, 11.9);
  const p = proyeccionBateria(filas);
  assert.equal(p.partida, 11.9);
  assert.ok(Math.abs(p.dias - 2) < 1e-9, JSON.stringify(p));
  assert.ok(urgente(evalua(filas)));
});

test('v11 sin ninguna lectura de V_BAT en las últimas 24 h: la proyección queda NO EVALUADA con su motivo', () => {
  const filas = conUltimaIncompleta([12.8, 12.6, 12.4, 12.2], 0, 11.9);
  const p = proyeccionBateria(filas);
  assert.equal(p.dias, null);
  assert.match(p.motivo, /sin lecturas de V_BAT en las últimas 24 h/);
  const r = evalua(filas);
  assert.ok(!urgente(r));
  assert.ok(r.noEvaluadas.some((x) => x.codigo === 'bateria'), JSON.stringify(r.noEvaluadas));
});
