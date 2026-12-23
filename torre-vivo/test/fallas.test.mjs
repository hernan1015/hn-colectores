// Tests del ROBOT DE FALLAS (parte c), uno por falla, cada uno con su control negativo (la serie sana no avisa nada).
// Correr: node --test torre-vivo/test/fallas.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluarTorre, lineaDeBase, proyeccionBateria, CODIGOS, h2oDeEstacion } from '../lib/fallas.mjs';
import { externosDeTorres, lineasResumen } from '../lib/avisos.mjs';
import { vueltaIncidentes } from '../lib/incidentes.mjs';
import { filaSana } from './ayuda.mjs';

const H = 3600e3, DIA = 24 * H;
const T0 = Date.UTC(2018, 11, 1, 3, 0);
/** Días de medias horas sanas con ciclo diario (sol, carga, batería, CO2), y un `mod(f, ms)` opcional para meter la falla. */
function serie(dias, mod = null, desde = T0) {
  const out = [];
  for (let t = desde + 1800e3; t <= desde + dias * DIA; t += 1800e3) {
    const hl = ((t - 3 * H) % DIA) / H;
    const sol = Math.max(0, Math.sin((hl - 6) / 14 * Math.PI));
    const ta = 22 + 6 * Math.sin((hl - 9) / 24 * 2 * Math.PI) + 0.01 * Math.sin(t / 1e6), rh = 70 - 25 * sol + 0.1 * Math.cos(t / 1e6);
    const f = filaSana(t, { SW_IN: 900 * sol, NETRAD: 650 * sol - 40, G: 0.1 * (650 * sol - 40), H: 180 * sol + Math.sin(t / 9e5), LE: 330 * sol + 5 + Math.cos(t / 8e5),
      FC: -20 * sol + 3 + 0.1 * Math.sin(t / 7e5), USTAR: 0.2 + 0.3 * sol + 0.01 * Math.sin(t / 6e5), WS: 2 + 3 * sol + 0.1 * Math.sin(t / 5e5), W_MEAN: (2 + 3 * sol) * Math.tan(0.5 * Math.PI / 180),
      TA: ta, RH: rh, PA: 100.5 + 0.01 * Math.sin(t / 4e6), CO2: 405 - 10 * sol + 0.2 * Math.sin(t / 3e5), H2O: h2oDeEstacion(ta, rh, 100.5),
      I_CARGA: 6 * sol, V_BAT: 12.6 + (sol > 0.1 ? 0.6 : 0) + 0.01 * Math.sin(t / 2e6), SIGNAL_IRGA: 96 + 0.5 * Math.sin(t / 1e6) });
    f.ms = t;
    if (mod) mod(f, t);
    out.push(f);
  }
  return out;
}
const base = lineaDeBase(serie(3));
const ahora = (filas) => filas[filas.length - 1].ms + 5 * 60e3;
const evalua = (filas, extra = {}) => evaluarTorre({ filas, ahoraMs: ahora(filas), base, red: { co2Mediodia: 402 }, latido: { recibido: new Date(ahora(filas)).toISOString(), deriva_s: 0 }, ...extra });
const codigos = (r) => r.fallas.map((f) => `${f.codigo}:${f.severidad}`).sort();
const desdeDia = (d) => T0 + d * DIA;

test('CONTROL NEGATIVO: 6 días sanos no dan NINGUNA falla, y se evalúan todos los códigos', () => {
  const r = evalua(serie(6));
  assert.deepEqual(codigos(r), []);
  assert.ok(r.evaluadas.length >= CODIGOS.length - 4, String(CODIGOS.filter((c) => !r.evaluadas.includes(c))));
});

test('torre callada: comunicación (<24 h) no llama a nadie; >24 h urgente; con batería baja o agua, físico urgente', () => {
  const s = serie(6);
  const callada = (horas, ultMod = null) => {
    const f = s.map((x) => ({ ...x }));
    if (ultMod) ultMod(f[f.length - 1]);
    return evaluarTorre({ filas: f, ahoraMs: f[f.length - 1].ms + horas * H, base, latido: { recibido: new Date(f[f.length - 1].ms).toISOString() } });
  };
  assert.deepEqual(codigos(callada(1.5)).filter((c) => c.startsWith('callada')), [], 'control: 1,5 h no es callada');
  assert.deepEqual(codigos(callada(3)), ['callada:comunicacion']);
  assert.deepEqual(codigos(callada(25)), ['callada:urgente']);
  assert.match(callada(25).fallas[0].queLlevar, /SIM/);
  assert.deepEqual(codigos(callada(3, (x) => { x.V_BAT = 11.6; })), ['callada:urgente']);
  assert.match(callada(3, (x) => { x.V_BAT = 11.6; }).fallas[0].titulo, /batería/);
  assert.deepEqual(codigos(callada(3, (x) => { x.RH_GABINETE = 92; })), ['callada:urgente']);
  // callada no puede mirar lo demás: sólo «evalúa» lo detectado (desde v6, tampoco perdida-datos: cambiar de estado de
  // comunicación no es recuperación)
  assert.deepEqual(callada(3).evaluadas, ['callada']);
  // con latido vivo pero sin archivos: pérdida de datos en curso
  const f = s.map((x) => ({ ...x }));
  const r = evaluarTorre({ filas: f, ahoraMs: f[f.length - 1].ms + 3 * H, base, latido: { recibido: new Date(f[f.length - 1].ms + 2.9 * H).toISOString() } });
  assert.deepEqual(codigos(r), ['perdida-datos:urgente']);
});

test('analizador: lente sucia → visita; ciego sin lluvia → urgente; ciego CON lluvia → nada (control)', () => {
  assert.deepEqual(codigos(evalua(serie(6, (f, t) => { if (t > desdeDia(5)) f.SIGNAL_IRGA = 78; }))), ['lente-sucia:visita']);
  assert.deepEqual(codigos(evalua(serie(6, (f, t) => { if (t > desdeDia(6) - 3 * H) f.SIGNAL_IRGA = 30; }))), ['analizador-ciego:urgente']);
  assert.deepEqual(codigos(evalua(serie(6, (f, t) => { if (t > desdeDia(6) - 3 * H) { f.SIGNAL_IRGA = 30; f.P = 1; f.DIAG_IRGA_FRAC = 0.3; } }))), []);
  assert.deepEqual(codigos(evalua(serie(6, (f, t) => { if (t > desdeDia(6) - 7 * H) f.DIAG_IRGA_FRAC = 0.2; }))), ['banderas-analizador:visita']);
});

test('deriva del cero: CO2 corrido contra su base Y la red → visita; sólo contra la base (la red también se movió) → nada', () => {
  const s = serie(6, (f, t) => { if (t > desdeDia(3)) f.CO2 += 15; });
  assert.deepEqual(codigos(evalua(s)), ['deriva-co2:visita']);
  assert.deepEqual(codigos(evalua(s, { red: { co2Mediodia: 412 } })), []);
  assert.deepEqual(codigos(evalua(s, { red: {} })), [], 'sin red no se acusa');
  assert.deepEqual(codigos(evalua(serie(6, (f, t) => { if (t > desdeDia(5)) f.H2O *= 1.3; }))), ['deriva-h2o:visita']);
});

test('sónico: descartes → visita; sin datos válidos → urgente; torre inclinada → urgente', () => {
  assert.deepEqual(codigos(evalua(serie(6, (f, t) => { if (t > desdeDia(6) - 7 * H) f.DESCARTES_SONIC_FRAC = 0.2; }))), ['sonico-descartes:visita']);
  assert.deepEqual(codigos(evalua(serie(6, (f, t) => { if (t > desdeDia(6) - 3 * H) f.DESCARTES_SONIC_FRAC = 0.8; }))), ['sonico-ciego:urgente']);
  assert.deepEqual(codigos(evalua(serie(6, (f, t) => { if (t > desdeDia(6) - 7 * H) f.W_MEAN = f.WS * Math.tan(4.5 * Math.PI / 180); }))), ['torre-inclinada:urgente']);
});

test('energía: el panel deja de cargar → visita (carga) y, con la tendencia, urgente ANTES del apagado; control: nublado con panel sano no', () => {
  const sinPanel = (desde) => (f, t) => { if (t > desde) { f.I_CARGA = 0; f.V_BAT = 12.6 - 0.22 * (t - desde) / DIA; } };
  const temprano = evalua(serie(6, sinPanel(desdeDia(4.5))));
  assert.ok(codigos(temprano).includes('carga-solar:visita'), String(codigos(temprano)));
  assert.ok(!codigos(temprano).some((c) => c.startsWith('bateria:')), 'a 1,5 días no es urgente todavía');
  const tarde = evalua(serie(7, sinPanel(desdeDia(4))));
  assert.ok(codigos(tarde).includes('bateria:urgente'), String(codigos(tarde)));
  const p = proyeccionBateria(serie(7, sinPanel(desdeDia(4))));
  assert.ok(p.dias > 0 && p.dias < 3, 'avisa con días de margen: ' + p.dias);
  // control: una semana nublada con el panel sano (carga baja pero proporcional al sol) y batería que baja un poco → nada
  const nublado = serie(8, (f, t) => { if (t > desdeDia(3)) { f.SW_IN *= 0.15; f.I_CARGA *= 0.15; f.V_BAT -= 0.05 * (t - desdeDia(3)) / DIA; } });
  assert.deepEqual(codigos(evalua(nublado)), []);
});

test('gabinete: agua → urgente; húmedo → visita; caliente → visita', () => {
  assert.deepEqual(codigos(evalua(serie(6, (f, t) => { if (t > desdeDia(6) - 3 * H) f.RH_GABINETE = 95; }))), ['gabinete-agua:urgente']);
  assert.deepEqual(codigos(evalua(serie(6, (f, t) => { if (t > desdeDia(5)) f.RH_GABINETE = 70; }))), ['gabinete-humedo:visita']);
  assert.deepEqual(codigos(evalua(serie(6, (f, t) => { if (t > desdeDia(6) - 5 * H) f.T_GABINETE = 55; }))), ['gabinete-calor:visita']);
});

test('reloj: 10 s → visita; 2 min → urgente (por el latido o por la columna)', () => {
  assert.deepEqual(codigos(evalua(serie(6), { latido: { recibido: new Date(ahora(serie(6))).toISOString(), deriva_s: 10 } })), ['reloj-deriva:visita']);
  assert.deepEqual(codigos(evaluarTorre({ filas: serie(6, (f) => { f.DERIVA_RELOJ_S = 120; }), ahoraMs: ahora(serie(6)), base, red: { co2Mediodia: 402 } })), ['reloj:urgente']);
});

test('datos: variable clavada (crítica urgente, auxiliar visita), RH a 100 % NO (niebla), ruido, cierre que cae', () => {
  const clava = (v, val) => (f, t) => { if (t > desdeDia(6) - 4.5 * H) f[v] = val; };
  assert.deepEqual(codigos(evalua(serie(6, clava('CO2', 401.5)))), ['clavada-CO2:urgente']);
  assert.deepEqual(codigos(evalua(serie(6, clava('RH', 63.2)))), ['clavada-RH:visita']);
  assert.deepEqual(codigos(evalua(serie(6, clava('RH', 100)))), [], 'saturado: es niebla');
  assert.deepEqual(codigos(evalua(serie(6, (f, t) => { if (t > desdeDia(6) - 12 * H) f.TA += (Math.round(t / 1800e3) % 2 ? 5 : -5); }))), ['ruido-TA:visita']);
  const cae = serie(8, (f, t) => { if (t > desdeDia(6)) { f.H *= 0.35; f.LE *= 0.35; } });
  assert.deepEqual(codigos(evaluarTorre({ filas: cae, ahoraMs: ahora(cae), base, red: { co2Mediodia: 402 } })), ['cierre-cae:visita']);
});

test('incoherencias con la estación y con el satélite → visita · control: coherentes, nada', () => {
  const s = serie(6);
  const ahoraMs = desdeDia(6) + 2 * H;
  const dia = new Date(desdeDia(5) + 12 * H - 3 * H).toISOString().slice(0, 10);
  const ok = evaluarTorre({ filas: s, ahoraMs, base, red: { co2Mediodia: 402 }, estaciones: [{ dia, ta: 22.2, p: 0 }] });
  assert.deepEqual(codigos(ok), []);
  const mal = evaluarTorre({ filas: s, ahoraMs, base, red: { co2Mediodia: 402 }, estaciones: [{ dia, ta: 27, p: 12 }] });
  assert.deepEqual(codigos(mal), ['incoherente-ta:visita', 'pluviometro:visita']);
  const dias = [1, 3, 5].map((d) => new Date(desdeDia(d) + 9 * H).toISOString().slice(0, 10));
  const sat = (et) => dias.map((d) => ({ dia: d, et }));
  assert.deepEqual(codigos(evaluarTorre({ filas: s, ahoraMs, base, red: { co2Mediodia: 402 }, satelite: sat(4) })), []);
  assert.deepEqual(codigos(evaluarTorre({ filas: s, ahoraMs, base, red: { co2Mediodia: 402 }, satelite: sat(15) })), ['incoherente-satelite:visita']);
});

test('INCIDENTES: urgente avisa UNA vez, no repite, «resuelto» al cerrar; visita y comunicación sin mail; lo no evaluado no se cierra', () => {
  const r = (fallas, evaluadas = CODIGOS) => externosDeTorres([{ torre: 'torre-a', fallas, evaluadas }]);
  const urg = { codigo: 'gabinete-agua', severidad: 'urgente', tipo: 'fisico', titulo: 'agua', queHacer: 'secar', queLlevar: 'desecante', evidencia: ['95 %'] };
  const vis = { codigo: 'lente-sucia', severidad: 'visita', tipo: 'fisico', titulo: 'lente', queHacer: 'limpiar', queLlevar: null, evidencia: ['80 %'] };
  let e = null, m;
  ({ estado: e, mails: m } = vueltaIncidentes(e, r([urg, vis]), T0)); assert.deepEqual(m.map((x) => x.tipo), ['aviso']);
  ({ estado: e, mails: m } = vueltaIncidentes(e, r([urg, vis]), T0 + 1800e3)); assert.deepEqual(m, [], 'no repite');
  ({ estado: e, mails: m } = vueltaIncidentes(e, r([], ['callada']), T0 + 3600e3)); assert.deepEqual(m, [], 'sin evaluar no se cierra');
  assert.equal(Object.keys(e.incidentes).length, 2);
  ({ estado: e, mails: m } = vueltaIncidentes(e, r([]), T0 + 5400e3)); assert.deepEqual(m.map((x) => x.tipo), ['resuelto'], 'la visita se cierra sin mail');
  assert.equal(e.historial.length, 2);
  const lineas = lineasResumen([{ torre: 'torre-a', fallas: [vis, urg] }]);
  assert.ok(lineas.some((l) => /limpiar/.test(l)) && lineas.some((l) => /1 urgente/.test(l)));
});

test('CONTROL: 7 h de lluvia con banderas y descartes altos no avisan, y quedan SIN evaluar (no se cierran)', () => {
  const r = evalua(serie(6, (f, t) => { if (t > desdeDia(6) - 7 * H) { f.P = 2; f.DIAG_IRGA_FRAC = 0.3; f.DESCARTES_SONIC_FRAC = 0.3; f.SIGNAL_IRGA = 60; } }));
  assert.deepEqual(codigos(r), []);
  for (const c of ['banderas-analizador', 'sonico-descartes', 'analizador-ciego', 'sonico-ciego']) assert.ok(!r.evaluadas.includes(c), c + ' no tendría que estar evaluada');
});

test('CONTROL: un día entero de lluvia deja la lente SIN evaluar (no da un «resuelto» falso)', () => {
  const r = evalua(serie(6, (f, t) => { if (t > desdeDia(5)) { f.P = 1; f.SIGNAL_IRGA = 70; } }));
  assert.ok(!r.evaluadas.includes('lente-sucia'));
  assert.ok(!codigos(r).includes('lente-sucia:visita'));
  assert.ok(evalua(serie(6)).evaluadas.includes('lente-sucia'), 'control: sin lluvia sí se evalúa');
});
