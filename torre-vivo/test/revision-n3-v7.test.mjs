// Tests de la revisión n3 v7 de Codex (7.ª vuelta): el modelo de cierre cambia de raíz. Un incidente abierto se cierra sólo
// si da verdadero su predicado EXPLÍCITO de recuperación (tabla RECUPERACION de lib/fallas.mjs); «no se detecta» no alcanza.
// Cada test con su control negativo: con 567b3c4, falla.
// Correr: node --test torre-vivo/test/revision-n3-v7.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escribirResumen, nombreResumen, leerNombre, claveDe } from '../lib/formato.mjs';
import { evaluarTorre, lineaDeBase } from '../lib/fallas.mjs';
import { externosDeTorres } from '../lib/avisos.mjs';
import { vueltaIncidentes } from '../lib/incidentes.mjs';
import { ronda } from '../robot-torres.mjs';
import { entorno, carpeta, serieSana } from './ayuda.mjs';

const H = 3600e3, DIA = 24 * H, MEDIA = 1800e3;
const T0 = Date.UTC(2018, 11, 1, 3, 0);
const FIN = T0 + 6 * DIA;
const BASE = { ...lineaDeBase(serieSana(3, T0)), cargaMax: 6 };
const sigueAbierta = (codigo, r, ms, sev = 'urgente') => {
  const prev = { incidentes: { [`torre:torre-a:${codigo}`]: { clave: `torre:torre-a:${codigo}`, desde: 'x', severidad: sev, primeraSeveridad: sev, titulo: 't', avisado: 'x' } }, historial: [] };
  return !!vueltaIncidentes(prev, externosDeTorres([{ torre: 'torre-a', ...r }]), ms).estado.incidentes[`torre:torre-a:${codigo}`];
};
const evalua = (filas, { abiertas = [], ahoraMs, latido, ...extra } = {}) => {
  const ahora = ahoraMs ?? filas[filas.length - 1].ms + 5 * 60e3;
  return evaluarTorre({ filas, ahoraMs: ahora, base: BASE, red: { co2Mediodia: 402 }, abiertas, latido: latido === undefined ? { recibido: new Date(ahora).toISOString(), deriva_s: 0 } : latido, ...extra });
};

// (1) batería estabilizada baja
test('v7 (1) batería urgente abierta, mínimos 12,1 → 12,0 → 11,9 → 11,9 V sin carga (ya no baja: sin proyección): SIGUE abierta · control: tensión y mínimo de 24 h de vuelta, se cierra (con 567b3c4 se cerraba porque dejaba de detectarse)', () => {
  const minimo = (t) => { const d = Math.floor((FIN - t) / DIA); return [11.9, 11.9, 11.9, 11.9, 12.1, 12.3][Math.min(d, 5)]; };   // (v9: con Theil-Sen, la caída con meseta SÍ se proyecta; acá la batería quedó plana en 11,9 V)
  const baja = serieSana(6, T0, (f, t) => { const hl = ((t - 3 * H) % DIA) / H; f.V_BAT = minimo(t) + (hl > 10 && hl < 16 ? 0.05 : 0); f.I_CARGA = 0; });
  const r = evalua(baja, { abiertas: ['bateria'] });
  assert.ok(!r.fallas.some((f) => f.codigo === 'bateria'), 'no se detecta (11,9 V > 11,8 V y sin proyección)');
  assert.ok(!r.evaluadas.includes('bateria'));
  assert.ok(r.noEvaluadas.some((x) => x.codigo === 'bateria' && /sin recuperación demostrada/.test(x.motivo)), JSON.stringify(r.noEvaluadas));
  assert.ok(sigueAbierta('bateria', r, FIN));
  // también la carga transitoria con la tensión de vuelta SÓLO en la última hora: sigue abierta (el mínimo de 24 h es bajo)
  const recien = serieSana(6, T0, (f, t) => { f.V_BAT = t > FIN - H ? 12.6 : minimo(t); f.I_CARGA = t > FIN - H ? 6 : 0; });
  assert.ok(sigueAbierta('bateria', evalua(recien, { abiertas: ['bateria'] }), FIN));
  // CONTROL: un día entero de vuelta arriba de 12,0 V y la última en 12,6 V
  const ok = serieSana(6, T0, (f, t) => { f.V_BAT = t > FIN - 25 * H ? 12.6 : minimo(t); f.I_CARGA = t > FIN - 25 * H ? 6 : 0; });
  assert.equal(sigueAbierta('bateria', evalua(ok, { abiertas: ['bateria'] }), FIN), false);
});

// (2) error al leer el latido ≠ torre sin latido configurado
test('v7 (2) callada y perdida-datos abiertas, vuelven las mediciones y latido.json NO SE PUEDE LEER: siguen abiertas (por la ronda) · control: sin latido configurado (no existe), se cierran (con 567b3c4 el error se tomaba como «sin latido»)', async () => {
  const corrida = async (romper) => {
    const c = carpeta();
    try {
      for (const f of serieSana(6, T0)) await c.almacen.escribir(claveDe(leerNombre(nombreResumen('torre-a', f.ms))), Buffer.from(escribirResumen('torre-a', [f])));
      const almacen = Object.create(c.almacen);
      almacen.leer = (k) => (romper && String(k).endsWith('latido.json') ? Promise.reject(Object.assign(new Error('R2 caído'), { code: 'ECONNRESET' })) : c.almacen.leer(k));
      const r = await ronda({ almacen, env: entorno({ 'torre-a': { alta: new Date(T0).toISOString() } }), ahoraMs: FIN + 5 * 60e3, torres: ['torre-a'], memoria: { abiertas: { 'torre-a': ['callada', 'perdida-datos'] } } });
      return r.resultados[0];
    } finally { c.borrar(); }
  };
  const roto = await corrida(true);
  for (const c of ['callada', 'perdida-datos']) {
    assert.ok(!roto.evaluadas.includes(c), c);
    assert.ok(roto.noEvaluadas.some((x) => x.codigo === c && /no se pudo leer el latido/.test(x.motivo)), c);
    assert.ok(sigueAbierta(c, roto, FIN), c);
  }
  // directo: el objeto de error tampoco cierra
  assert.ok(!evalua(serieSana(6, T0), { abiertas: ['callada'], latido: { error: 'no se pudo leer latido.json' } }).evaluadas.includes('callada'));
  // CONTROL
  const sano = await corrida(false);
  for (const c of ['callada', 'perdida-datos']) assert.equal(sigueAbierta(c, sano, FIN), false, c);
});

// (3) ruido-TA: la DETECCIÓN tampoco suma saltos de segmentos distintos
test('v7 (3) ruido-TA: dos segmentos de 5 TA (3 saltos cada uno, 6 en total) separados por un hueco: NO se detecta · control: un segmento de 8 con 6 saltos, se detecta (con 567b3c4 sumaba los dos segmentos)', () => {
  const ruidosa = (keep) => serieSana(6, T0, (f, t) => { if (t > FIN - 12 * H) f.TA = 20 + (Math.round(t / MEDIA) % 2 ? 6 : -6); }).filter((f) => f.ms <= FIN - 12 * H || keep(f.ms));
  const k0 = FIN - 10 * H;
  const dos = ruidosa((ms) => (ms > k0 && ms <= k0 + 5 * MEDIA) || (ms > k0 + 6 * MEDIA && ms <= k0 + 11 * MEDIA));
  assert.ok(!evalua(dos).fallas.some((f) => f.codigo === 'ruido-TA'));
  const uno = ruidosa((ms) => ms > k0 && ms <= k0 + 8 * MEDIA);
  assert.ok(evalua(uno).fallas.some((f) => f.codigo === 'ruido-TA'));
});

// el modelo: lo que NO está abierto y no tiene recuperación demostrada no figura evaluado
test('v7 modelo: sin predicado verdadero, un código no figura «evaluado» aunque no se detecte (p. ej. el pluviómetro sin lluvia) · y una memoria de abiertas perdida no deja cerrar (el robot conserva el incidente)', () => {
  const r = evalua(serieSana(6, T0), { abiertas: [], estaciones: [{ dia: '2018-12-06', ta: 22, p: 0 }] });
  assert.ok(!r.evaluadas.includes('pluviometro'));
  const baja = serieSana(6, T0, (f) => { f.V_BAT = 11.9; f.I_CARGA = 0; });
  const sinMemoria = evalua(baja, { abiertas: [] });
  assert.ok(!sinMemoria.evaluadas.includes('bateria'));
  assert.ok(sigueAbierta('bateria', sinMemoria, FIN));
});

// la histéresis de la proyección sigue valiendo con el modelo nuevo: abierta, una batería que baja 0,18 V por día con la
// tensión todavía alta (~4 días al corte) sigue DETECTADA aunque el predicado de tensión daría verdadero
test('v7 histéresis: batería urgente abierta que baja 0,18 V/día con mínimo 12,25 V y última 12,55 V (~4 días al corte): sigue abierta · control: no abierta, no es urgente (3 días)', () => {
  const minDia = (t) => 12.25 + 0.18 * Math.floor((FIN - t) / DIA);
  const filas = serieSana(6, T0, (f, t) => { const hl = ((t - 3 * H) % DIA) / H; f.V_BAT = minDia(t) + (hl > 9 && hl < 23 ? 0.3 : 0); f.I_CARGA = 0; });
  const abierta = evalua(filas, { abiertas: ['bateria'] });
  assert.ok(abierta.fallas.some((f) => f.codigo === 'bateria'), JSON.stringify(abierta.fallas.map((f) => f.evidencia)));
  assert.ok(sigueAbierta('bateria', abierta, FIN));
  assert.ok(!evalua(filas).fallas.some((f) => f.codigo === 'bateria'));
});

// con el modelo nuevo, la guarda de cobertura sigue siendo lo que el RESUMEN dice: lo que no se pudo mirar (aunque no esté
// abierto) sale en «no evaluadas» con su motivo; el predicado de recuperación es la segunda capa, la del cierre
test('v7 motivos: lo NO abierto que no se pudo mirar sale en «no evaluadas» con el motivo de la guarda (RH saturada, NaN, latido viejo, ruido partido, V_BAT y deriva NaN)', () => {
  const ne = (r, c) => (r.noEvaluadas.find((x) => x.codigo === c) || {}).motivo || '';
  const sat = evalua(serieSana(6, T0, (f, t) => { if (t > FIN - 5 * H) f.RH = 100; }));
  assert.match(ne(sat, 'clavada-RH'), /RH saturada \(niebla/);
  const nan = evalua(serieSana(6, T0, (f, t) => { if (t === FIN - H) f.TA = NaN; }));
  assert.ok(ne(nan, 'clavada-TA'), 'clavada-TA con un NaN en la ventana');
  const viejo = evalua(serieSana(6, T0), { latido: { recibido: new Date(FIN - 5 * H).toISOString(), deriva_s: 0 } });
  assert.match(ne(viejo, 'callada'), /llegan mediciones pero no el latido/);
  const k0 = FIN - 6 * H;
  const partida = serieSana(6, T0).filter((f) => f.ms <= FIN - 12 * H || (f.ms > k0 && f.ms <= k0 + 5 * MEDIA) || (f.ms > k0 + 6 * MEDIA && f.ms <= k0 + 11 * MEDIA));
  assert.match(ne(evalua(partida), 'ruido-TA'), /menos de 6 tríos seguidos/);
  const vnan = evalua(serieSana(6, T0, (f, t) => { if (t === FIN) f.V_BAT = NaN; }));
  assert.match(ne(vnan, 'bateria'), /falta V_BAT en el último dato/);
  const dnan = evalua(serieSana(6, T0, (f, t) => { if (t === FIN) f.DERIVA_RELOJ_S = NaN; }), { latido: { recibido: new Date(FIN).toISOString(), deriva_s: NaN } });
  assert.match(ne(dnan, 'reloj'), /sin dato de deriva/);
});

test('v7 cierre-cae abierta con los dos últimos días secos con el cierre ARRIBA de la banda (1,3): sigue abierta · control: en la banda, se cierra', () => {
  const T9 = T0, F9 = T0 + 9 * DIA;
  const serie = (k) => serieSana(9, T9, (f) => { f.LE = (f.LE || 0) * k; });
  const ahora = F9 + 30 * 60e3;
  const alto = evalua(serie(1.45), { abiertas: ['cierre-cae'], ahoraMs: ahora });
  assert.ok(!alto.fallas.some((f) => f.codigo === 'cierre-cae'));
  assert.ok(sigueAbierta('cierre-cae', alto, ahora, 'visita'));
  assert.equal(sigueAbierta('cierre-cae', evalua(serie(1), { abiertas: ['cierre-cae'], ahoraMs: ahora }), ahora, 'visita'), false);
});
