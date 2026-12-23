// Tests de la revisión n3 v5 de Codex (5.ª vuelta), por INVARIANTE (I1-I4). Cada uno con su control negativo: con el
// código de 909ec83 (y 1d58e1b en #38), falla. Las propiedades al azar están en propiedades-fallas.test.mjs.
// Correr: node --test torre-vivo/test/revision-n3-v5.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escribirResumen, nombreResumen, leerNombre, claveDe } from '../lib/formato.mjs';
import { evaluarTorre, lineaDeBase } from '../lib/fallas.mjs';
import { externosDeTorres } from '../lib/avisos.mjs';
import { vueltaIncidentes } from '../lib/incidentes.mjs';
import { qcSerie } from '../lib/qc.mjs';
import { ronda } from '../robot-torres.mjs';
import { entorno, carpeta, serieSana } from './ayuda.mjs';

const H = 3600e3, DIA = 24 * H, MEDIA = 1800e3;
const T0 = Date.UTC(2018, 11, 1, 3, 0);             // 01/12/2018 00:00 ART
const FIN = T0 + 6 * DIA;
const BASE = lineaDeBase(serieSana(3, T0));
const evalua = (filas, abiertas = [], extra = {}) => { const ahora = filas[filas.length - 1].ms + 5 * 60e3; return evaluarTorre({ filas, ahoraMs: ahora, base: BASE, red: { co2Mediodia: 402 }, abiertas, latido: { recibido: new Date(ahora).toISOString(), deriva_s: 0 }, ...extra }); };
const sigueAbierta = (codigo, r, ms) => {
  const prev = { incidentes: { [`torre:torre-a:${codigo}`]: { clave: `torre:torre-a:${codigo}`, desde: 'x', severidad: 'visita', primeraSeveridad: 'visita', titulo: 't', avisado: null } }, historial: [] };
  return !!vueltaIncidentes(prev, externosDeTorres([{ torre: 'torre-a', ...r }]), ms).estado.incidentes[`torre:torre-a:${codigo}`];
};

// ───────── I1: al escalar, el código menor no se cierra si sigue presente ─────────
const ESCALAS = [
  ['sonico-descartes', 'sonico-ciego', (f, t) => { if (t > FIN - 6 * H) f.DESCARTES_SONIC_FRAC = t > FIN - 2 * H ? 0.9 : 0.3; }],
  ['gabinete-humedo', 'gabinete-agua', (f, t) => { if (t > FIN - 24 * H) f.RH_GABINETE = t > FIN - 2 * H ? 95 : 70; }],
  ['lente-sucia', 'analizador-ciego', (f, t) => { if (t > FIN - 24 * H) f.SIGNAL_IRGA = t > FIN - 2 * H ? 30 : 70; }],
  ['banderas-analizador', 'analizador-ciego', (f, t) => { if (t > FIN - 6 * H) f.DIAG_IRGA_FRAC = t > FIN - 2 * H ? 0.8 : 0.3; }],
];
for (const [menor, mayor, mod] of ESCALAS) {
  test(`v5 I1 ${menor} abierta y escala a ${mayor}: ${menor} SIGUE abierta (no se dio por ausente) · control: si se arregla, se cierra (con 909ec83 el else if la cerraba)`, () => {
    const filas = serieSana(6, T0, mod);
    const r = evalua(filas, [menor]);
    assert.ok(r.fallas.some((f) => f.codigo === mayor), `escaló a ${mayor}: ${JSON.stringify(r.fallas.map((f) => f.codigo))}`);
    assert.ok(sigueAbierta(menor, r, FIN), `${menor} sigue abierta`);
    // sin estar abierta, el menor presente no se abre aparte: queda incluido en el mayor (y no figura como ausente)
    const r0 = evalua(filas, []);
    assert.ok(!r0.fallas.some((f) => f.codigo === menor) && !r0.evaluadas.includes(menor) && r0.incluidas.includes(menor));
    // CONTROL: arreglado, se cierra
    assert.equal(sigueAbierta(menor, evalua(serieSana(6, T0), [menor]), FIN), false);
  });
}

// ───────── I2: ventanas continuas ─────────
test('v5 I2 QC: lluvia en una fila, falta la siguiente y la posterior está seca → esa posterior ES buena (95,8 %, no 93,8 %) · control: sin el hueco, la siguiente se marca (con 909ec83, 93,8 %)', () => {
  const dia = serieSana(1, T0);
  dia[10].P = 1;
  const conHueco = dia.filter((_, i) => i !== 11);
  const q = qcSerie(conHueco, {}, { esperadas: 48 });
  assert.equal(q.buenosPct.LE, 95.8);
  assert.equal(q.porMediaHora.find((x) => x.ms === dia[12].ms).marcados.LE, false, 'la de después del hueco no hereda la lluvia');
  // CONTROL: sin hueco, la lluviosa y la siguiente
  assert.equal(qcSerie(dia, {}, { esperadas: 48 }).buenosPct.LE, 95.8);
  assert.equal(qcSerie(dia, {}, { esperadas: 48 }).porMediaHora[11].marcados.LE, true);
});

test('v5 I2 clavada-CO2 urgente abierta: 8 filas en 4,5 h (con un hueco) y valores que varían → NO evaluada, sigue abierta · control: 8 seguidas, se cierra (con 909ec83 se cerraba)', () => {
  const filas = serieSana(6, T0).filter((f) => f.ms !== FIN - 2 * H);
  const r = evalua(filas, ['clavada-CO2']);
  assert.ok(!r.evaluadas.includes('clavada-CO2'));
  assert.ok(r.noEvaluadas.some((x) => x.codigo === 'clavada-CO2' && /hueco/.test(x.motivo)));
  assert.ok(sigueAbierta('clavada-CO2', r, FIN));
  assert.equal(sigueAbierta('clavada-CO2', evalua(serieSana(6, T0), ['clavada-CO2']), FIN), false);
});

test('v5 I1 clavada-RH abierta y la RH queda saturada (niebla): no prueba que el sensor ande → NO evaluada, sigue abierta · control: con RH que varía, se cierra (con 909ec83 la saturada contaba como «no clavada»)', () => {
  const filas = serieSana(6, T0, (f, t) => { if (t > FIN - 5 * H) f.RH = 100; });
  const r = evalua(filas, ['clavada-RH']);
  assert.ok(!r.evaluadas.includes('clavada-RH'));
  assert.ok(r.noEvaluadas.some((x) => x.codigo === 'clavada-RH' && /saturada/.test(x.motivo)));
  assert.ok(sigueAbierta('clavada-RH', r, FIN));
  assert.equal(sigueAbierta('clavada-RH', evalua(serieSana(6, T0), ['clavada-RH']), FIN), false);
});

test('v5 I2 ruido-TA: 12 TA válidas pero alternadas con huecos (ningún trío seguido) → NO evaluada · control: la ventana entera, evaluada (con 909ec83 alcanzaban 3 valores)', () => {
  const filas = serieSana(6, T0).filter((f) => !(f.ms > FIN - 12 * H && Math.round((FIN - f.ms) / MEDIA) % 2 === 1));
  const r = evalua(filas, ['ruido-TA']);
  assert.ok(!r.evaluadas.includes('ruido-TA'));
  assert.ok(r.noEvaluadas.some((x) => x.codigo === 'ruido-TA' && /tríos seguidos/.test(x.motivo)), JSON.stringify(r.noEvaluadas.find((x) => x.codigo === 'ruido-TA')));
  assert.ok(evalua(serieSana(6, T0), ['ruido-TA']).evaluadas.includes('ruido-TA'));
});

test('v5 I2 lluvia previa con una fila que sólo trae P: la primera de ayer no es buena (97,9 %) · control: sin lluvia, 100 % (con 909ec83 esa fila no era contexto)', async () => {
  const pct = async (conLluvia) => {
    const c = carpeta();
    try {
      const filas = serieSana(3, T0).map((f) => (f.ms === T0 + 2 * DIA ? { TIMESTAMP_START: f.TIMESTAMP_START, TIMESTAMP_END: f.TIMESTAMP_END, ms: f.ms, P: conLluvia ? 1.5 : 0 } : f));
      for (const f of filas) await c.almacen.escribir(claveDe(leerNombre(nombreResumen('torre-a', f.ms))), Buffer.from(escribirResumen('torre-a', [f])));
      const r = await ronda({ almacen: c.almacen, env: entorno({ 'torre-a': { alta: new Date(T0).toISOString() } }), ahoraMs: T0 + 3 * DIA + 10 * H, torres: ['torre-a'] });
      return Number(/datos buenos ayer: FC [\d.]+ %, LE ([\d.]+) %/.exec(r.lineas.join('\n'))[1]);
    } finally { c.borrar(); }
  };
  assert.equal(await pct(true), 97.9);
  assert.equal(await pct(false), 100);
});

// ───────── I3: la recuperación tiene que ser posterior a la caída ─────────
test('v5 I3 el panel cargó a la mañana y después se cortó, la batería cae a ~2 días del corte: la urgencia SALE · control: con carga normal después del último mínimo, no (con 909ec83 el máximo del día soleado la anulaba)', () => {
  const vb = (t) => 12.0 + 0.25 * (FIN - t) / DIA;       // baja 0,25 V/día y termina en 12,0 V: ~2 días al corte de 11,5
  const corte = FIN - 14 * H;                             // el panel deja de cargar a las 10 de la mañana del último día
  const base = { ...BASE, cargaMax: 6 };
  const filas = serieSana(6, T0, (f, t) => { f.V_BAT = vb(t); f.I_CARGA = t < corte ? 6 * Math.max(0, Math.sin(((((t - 3 * H) % DIA) / H) - 6) / 14 * Math.PI)) : 0; });
  const r = evalua(filas, [], { base });
  assert.ok(r.fallas.some((f) => f.codigo === 'bateria' && /se apaga en ~2 días/.test(f.evidencia[0])), JSON.stringify(r.fallas.map((f) => f.codigo + ' ' + f.evidencia[0])));
  // CONTROL: la carga vuelve DESPUÉS del último mínimo (la batería sube en las últimas 3 h con carga normal)
  // (v8: la carga anula la proyección sólo si la tensión se RECUPERÓ: la última ≥ 12,4 V y el mínimo de 24 h ≥ 12,0 V)
  const rec = serieSana(6, T0, (f, t) => { f.V_BAT = t > FIN - 25 * H ? 12.6 : vb(t); f.I_CARGA = t > FIN - 25 * H ? 6 : 0; });
  assert.ok(!evalua(rec, [], { base }).fallas.some((f) => f.codigo === 'bateria'));
});

// ───────── I4: el LE faltante nunca cuenta como cero ─────────
test('v5 I4 incoherente-satelite: escenas con LE faltante en 40 de 48 medias horas NO cuentan (ni detectan ni cierran) · control: con LE entero, la escena cuenta (con 909ec83 el faltante contaba como 0 y detectaba)', () => {
  const dias = ['2018-12-03', '2018-12-04', '2018-12-05'];
  const satelite = dias.map((dia) => ({ dia, et: 3.5 }));
  const filas = serieSana(6, T0, (f, t) => { if (t <= FIN - DIA && Math.round((t - T0) / MEDIA) % 6 !== 0) f.LE = null; });
  const r = evalua(filas, ['incoherente-satelite'], { satelite });
  assert.ok(!r.fallas.some((f) => f.codigo === 'incoherente-satelite'), 'no se compara con LE faltante');
  assert.ok(!r.evaluadas.includes('incoherente-satelite'));
  assert.ok(sigueAbierta('incoherente-satelite', r, FIN));
  // CONTROL: con el LE entero, las 3 escenas cuentan (y con ET del satélite coherente, evaluada y sin falla)
  const r2 = evalua(serieSana(6, T0), ['incoherente-satelite'], { satelite });
  assert.ok(r2.evaluadas.includes('incoherente-satelite'));
});
