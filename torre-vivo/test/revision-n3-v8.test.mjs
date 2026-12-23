// Tests de la revisión n3 v8 de Codex. Cada uno falla con 385eddf.
// Correr: node --test torre-vivo/test/revision-n3-v8.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluarTorre, lineaDeBase } from '../lib/fallas.mjs';
import { lineasResumen } from '../lib/avisos.mjs';
import { serieSana } from './ayuda.mjs';

const H = 3600e3, DIA = 24 * H;
const T0 = Date.UTC(2018, 11, 1, 3, 0);
const FIN = T0 + 6 * DIA;
const BASE = { ...lineaDeBase(serieSana(3, T0)), cargaMax: 6 };
const evalua = (filas, abiertas = []) => evaluarTorre({ filas, ahoraMs: FIN + 5 * 60e3, base: BASE, red: { co2Mediodia: 402 }, abiertas, latido: { recibido: new Date(FIN).toISOString(), deriva_s: 0 } });

test('v8 SIN incidente abierto: la batería cae a 12,0 V (~2 días al corte) y una carga BREVE la sube apenas: el primer aviso SALE (urgente) · control: con la tensión recuperada un día entero, no (con 385eddf la carga breve anulaba la proyección)', () => {
  const vb = (t) => 12.0 + 0.25 * (FIN - t) / DIA;
  const breve = serieSana(6, T0, (f, t) => { f.V_BAT = t > FIN - H ? 12.05 : vb(t); f.I_CARGA = t > FIN - H ? 6 : 0; });
  const r = evalua(breve);
  assert.ok(r.fallas.some((f) => f.codigo === 'bateria' && f.severidad === 'urgente'), JSON.stringify(r.fallas.map((f) => f.codigo + ' ' + f.evidencia[0])));
  // CONTROL
  const ok = serieSana(6, T0, (f, t) => { f.V_BAT = t > FIN - 25 * H ? 12.6 : vb(t); f.I_CARGA = t > FIN - 25 * H ? 6 : 0; });
  assert.ok(!evalua(ok).fallas.some((f) => f.codigo === 'bateria'));
});

test('v8 resumen: una urgencia retenida (abierta sin recuperación demostrada, ya no en las fallas) sale como «sigue abierta: sin recuperación demostrada», nunca «nada urgente» ni «sin urgencias» · control: recuperada, no se nombra', () => {
  const baja = serieSana(6, T0, (f) => { f.V_BAT = 11.9; f.I_CARGA = 0; });
  const r = evalua(baja, ['bateria']);
  assert.ok(!r.fallas.some((f) => f.codigo === 'bateria'));
  assert.deepEqual(r.retenidas.map((x) => x.codigo), ['bateria']);
  const l = lineasResumen([{ torre: 'torre-a', ...r }]).join('\n');
  assert.match(l, /1 sigue\(n\) abierta\(s\): sin recuperación demostrada/);
  assert.match(l, /SIGUE ABIERTA \(sin recuperación demostrada\): bateria \(la última tensión no volvió/);
  assert.doesNotMatch(l, /nada urgente|sin urgencias/);
  const sana = evalua(serieSana(6, T0), ['bateria']);
  assert.deepEqual(sana.retenidas, []);
  assert.doesNotMatch(lineasResumen([{ torre: 'torre-a', ...sana }]).join('\n'), /SIGUE ABIERTA/);
});

// la carga que anula la proyección tiene que ser POSTERIOR al último mínimo aunque la tensión parezca recuperada
test('v8 batería que cae 0,3 V/día (~2,5 días al corte), con la última en 12,55 V y el mínimo en 12,25 V, y la única carga ANTES del último mínimo: el aviso sale · control: con carga después del mínimo, no', () => {
  const minDia = (t) => 12.25 + 0.3 * Math.floor((FIN - t) / DIA);
  const serie = (despues) => serieSana(6, T0, (f, t) => { const hl = ((t - 3 * H) % DIA) / H; f.V_BAT = t === FIN ? 12.55 : minDia(t) + (hl > 9 && hl < 23 ? 0.3 : 0);
    f.I_CARGA = (t > FIN - 23 * H && t <= FIN - 20 * H) || (despues && t > FIN - H) ? 6 : 0; });
  const r = evalua(serie(false));
  assert.ok(r.fallas.some((f) => f.codigo === 'bateria'), JSON.stringify(r.fallas.map((f) => f.codigo + ' ' + f.evidencia[0])));
  assert.ok(!evalua(serie(true)).fallas.some((f) => f.codigo === 'bateria'));
});
