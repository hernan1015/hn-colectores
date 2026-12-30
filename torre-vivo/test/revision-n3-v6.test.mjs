// Tests de la revisión n3 v6 de Codex (6.ª vuelta). Cada uno con su control negativo: con el código de 6cb6456
// (y ba1272c en #38), falla. Las propiedades al azar están en propiedades-fallas.test.mjs.
// Correr: node --test torre-vivo/test/revision-n3-v6.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escribirResumen, nombreResumen, leerNombre, claveDe } from '../lib/formato.mjs';
import { evaluarTorre, lineaDeBase } from '../lib/fallas.mjs';
import { externosDeTorres } from '../lib/avisos.mjs';
import { vueltaIncidentes } from '../lib/incidentes.mjs';
import { ronda } from '../robot-torres.mjs';
import { entorno, carpeta, serieSana } from './ayuda.mjs';

const H = 3600e3, DIA = 24 * H, MEDIA = 1800e3;
const T0 = Date.UTC(2018, 11, 1, 3, 0);             // 01/12/2018 00:00 ART
const FIN = T0 + 6 * DIA;
const BASE = lineaDeBase(serieSana(3, T0));
const sigueAbierta = (codigo, r, ms, sev = 'urgente') => {
  const prev = { incidentes: { [`torre:torre-a:${codigo}`]: { clave: `torre:torre-a:${codigo}`, desde: 'x', severidad: sev, primeraSeveridad: sev, titulo: 't', avisado: 'x' } }, historial: [] };
  return !!vueltaIncidentes(prev, externosDeTorres([{ torre: 'torre-a', ...r }]), ms).estado.incidentes[`torre:torre-a:${codigo}`];
};
const evalua = (filas, { abiertas = [], ahoraMs, latido, ...extra } = {}) => {
  const ahora = ahoraMs ?? filas[filas.length - 1].ms + 5 * 60e3;
  return evaluarTorre({ filas, ahoraMs: ahora, base: BASE, red: { co2Mediodia: 402 }, abiertas, latido: latido === undefined ? { recibido: new Date(ahora).toISOString(), deriva_s: 0 } : latido, ...extra });
};

// ───────── (a) I1 perdida-datos ↔ callada ─────────
test('v6 (a) perdida-datos abierta y se corta también el latido: pasa a callada y perdida-datos SIGUE abierta; al revés, callada abierta y vuelve sólo el latido: callada SIGUE abierta · control: con mediciones y latido, se cierran (con 6cb6456 el cambio de estado las cerraba)', () => {
  const filas = serieSana(6, T0);
  const ahora = FIN + 5 * H;                                       // 5 h sin mediciones
  const sinLatido = evalua(filas, { abiertas: ['perdida-datos'], ahoraMs: ahora, latido: { recibido: new Date(ahora - 3 * H).toISOString(), deriva_s: 0 } });
  assert.ok(sinLatido.fallas.some((f) => f.codigo === 'callada'));
  assert.ok(!sinLatido.evaluadas.includes('perdida-datos'));
  assert.ok(sigueAbierta('perdida-datos', sinLatido, ahora));
  const conLatido = evalua(filas, { abiertas: ['callada'], ahoraMs: ahora, latido: { recibido: new Date(ahora - 10 * 60e3).toISOString(), deriva_s: 0 } });
  assert.ok(conLatido.fallas.some((f) => f.codigo === 'perdida-datos'));
  assert.ok(!conLatido.evaluadas.includes('callada'));
  assert.ok(sigueAbierta('callada', conLatido, ahora));
  // vuelven las mediciones pero el latido sigue viejo: tampoco se cierran
  const viejo = evalua(filas, { abiertas: ['callada', 'perdida-datos'], latido: { recibido: new Date(FIN - 6 * H).toISOString(), deriva_s: 0 } });
  for (const c of ['callada', 'perdida-datos']) assert.ok(sigueAbierta(c, viejo, FIN), c);
  // CONTROL: mediciones y latido → se cierran
  const bien = evalua(filas, { abiertas: ['callada', 'perdida-datos'] });
  for (const c of ['callada', 'perdida-datos']) assert.equal(sigueAbierta(c, bien, FIN), false, c);
});

// ───────── (b) I2 QC con una fila de sólo P dentro del día ─────────
test('v6 (b) QC de ayer: 47 filas buenas y una intermedia con sólo P → LE 95,8 % (la de sólo P y la siguiente) · control: sin la lluvia, 97,9 % (con 6cb6456, 97,9 % también con lluvia)', async () => {
  const pct = async (lluvia) => {
    const c = carpeta();
    try {
      const filas = serieSana(3, T0).map((f) => (f.ms === T0 + 2 * DIA + 10 * H ? { TIMESTAMP_START: f.TIMESTAMP_START, TIMESTAMP_END: f.TIMESTAMP_END, ms: f.ms, P: lluvia } : f));
      for (const f of filas) await c.almacen.escribir(claveDe(leerNombre(nombreResumen('torre-a', f.ms))), Buffer.from(escribirResumen('torre-a', [f])));
      const r = await ronda({ almacen: c.almacen, env: entorno({ 'torre-a': { alta: new Date(T0).toISOString() } }), ahoraMs: T0 + 3 * DIA + 10 * H, torres: ['torre-a'] });
      return Number(/datos buenos ayer: FC [\d.]+ %, LE ([\d.]+) %/.exec(r.lineas.join('\n'))[1]);
    } finally { c.borrar(); }
  };
  assert.equal(await pct(2), 95.8);
  assert.equal(await pct(0), 97.9);
});

// ───────── (c) I2 ruido-TA: un solo segmento ─────────
test('v6 (c) ruido-TA: dos bloques de 5 TA seguidas separados por un hueco (3+3 tríos) → NO evaluada · control: 8 seguidas (6 tríos en un segmento), evaluada (con 6cb6456 sumaba los dos bloques)', () => {
  const base = serieSana(6, T0).filter((f) => f.ms <= FIN - 12 * H);
  const bloque = (desde) => serieSana(6, T0).filter((f) => f.ms > desde && f.ms <= desde + 5 * MEDIA);
  const filas = [...base, ...bloque(FIN - 6 * H), ...bloque(FIN - 6 * H + 6 * MEDIA)];
  const r = evalua(filas, { abiertas: ['ruido-TA'] });
  assert.ok(!r.evaluadas.includes('ruido-TA'));
  assert.ok(sigueAbierta('ruido-TA', r, FIN, 'visita'));
  // CONTROL: 8 seguidas
  const ocho = [...base, ...serieSana(6, T0).filter((f) => f.ms > FIN - 6 * H && f.ms <= FIN - 6 * H + 8 * MEDIA)];
  assert.ok(evalua(ocho, { abiertas: ['ruido-TA'] }).evaluadas.includes('ruido-TA'));
});

// ───────── (d) I3 batería: la carga transitoria no cierra la urgencia ─────────
test('v6 (d) batería urgente abierta, mínimos 12,1 → 12,0 → 11,9 V (~4 días) y una carga normal después del mínimo con 11,9 V: SIGUE abierta · control: con la tensión de vuelta en 12,5 V, se cierra (con 6cb6456 la carga sola la cerraba)', () => {
  const base = { ...BASE, cargaMax: 6 };
  const vb = (t) => 11.9 + 0.1 * (FIN - H - t) / DIA;
  // (v7: la recuperación pide además el mínimo de 24 h de vuelta: en el control, la tensión volvió hace un día)
  const serie = (vFinal, desdeH = 1) => serieSana(6, T0, (f, t) => { f.V_BAT = t > FIN - desdeH * H ? vFinal : vb(t); f.I_CARGA = t > FIN - desdeH * H ? 6 : 0; });
  const r = evalua(serie(11.92), { abiertas: ['bateria'], base });
  // (v9: con −0,1 V/día justo en el umbral puede no proyectarse; lo que importa es que NO se cierre: detectada o retenida)
  assert.ok(r.fallas.some((f) => f.codigo === 'bateria') || (r.retenidas || []).some((x) => x.codigo === 'bateria'), JSON.stringify(r.fallas.map((f) => f.codigo)));
  assert.ok(sigueAbierta('bateria', r, FIN));
  // CONTROL
  const ok = evalua(serie(12.5, 25), { abiertas: ['bateria'], base });
  assert.ok(ok.evaluadas.includes('bateria'));
  assert.equal(sigueAbierta('bateria', ok, FIN), false);
});

// ───────── (e) I1 cierre-cae con el último día lluvioso ─────────
test('v6 (e) cierre-cae abierta y el último día completo fue lluvioso: NO evaluada, sigue abierta · control: el último día seco, evaluada (con 6cb6456 la cerraba con 5 cierres secos viejos)', () => {
  const fin8 = T0 + 9 * DIA;
  const conLluvia = serieSana(9, T0, (f, t) => { if (t > fin8 - DIA && t <= fin8 - DIA + 3 * H) f.P = 1; });
  const ahora = fin8 + 30 * 60e3;
  const r = evalua(conLluvia, { abiertas: ['cierre-cae'], ahoraMs: ahora });
  assert.ok(!r.evaluadas.includes('cierre-cae'));
  assert.ok(r.noEvaluadas.some((x) => x.codigo === 'cierre-cae' && /lluvioso/.test(x.motivo)));
  assert.ok(sigueAbierta('cierre-cae', r, ahora, 'visita'));
  assert.ok(evalua(serieSana(9, T0), { abiertas: ['cierre-cae'], ahoraMs: ahora }).evaluadas.includes('cierre-cae'));
});
