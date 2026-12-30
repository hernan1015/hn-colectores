// Tests de la revisión n3 v3 de Codex (3.ª vuelta: #37 NO ENTRA con 3 bloqueantes, #38 con 1).
// Cada test tiene su CONTROL NEGATIVO: con el código de e3e2d4a (y 95c10ea en #38), falla.
// Correr: node --test torre-vivo/test/revision-n3-v3.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escribirResumen, nombreResumen, leerNombre, claveDe } from '../lib/formato.mjs';
import { evaluarTorre, lineaDeBase, CODIGOS } from '../lib/fallas.mjs';
import { externosDeTorres, lineasResumen } from '../lib/avisos.mjs';
import { vueltaIncidentes } from '../lib/incidentes.mjs';
import { qcSerie } from '../lib/qc.mjs';
import { ronda } from '../robot-torres.mjs';
import { entorno, carpeta, serieSana } from './ayuda.mjs';

const H = 3600e3, DIA = 24 * H;
const T0 = Date.UTC(2018, 11, 1, 3, 0);             // 01/12/2018 00:00 ART
const BASE = lineaDeBase(serieSana(3, T0));
const envRonda = () => entorno({ 'torre-a': { alta: new Date(T0).toISOString() } });
async function cargarSerie(almacen, filas) { for (const f of filas) await almacen.escribir(claveDe(leerNombre(nombreResumen('torre-a', f.ms))), Buffer.from(escribirResumen('torre-a', [f]))); }
const evalua = (filas, extra = {}) => { const ahora = filas[filas.length - 1].ms + 5 * 60e3; return evaluarTorre({ filas, ahoraMs: ahora, base: BASE, red: { co2Mediodia: 402 }, latido: { recibido: new Date(ahora).toISOString(), deriva_s: 0 }, ...extra }); };
const abierto = (codigo) => ({ incidentes: { [`torre:torre-a:${codigo}`]: { clave: `torre:torre-a:${codigo}`, desde: 'x', severidad: 'urgente', primeraSeveridad: 'urgente', titulo: 't', avisado: 'x' } }, historial: [] });
const cierra = (prev, r, ms) => !vueltaIncidentes(prev, externosDeTorres([{ torre: 'torre-a', ...r }]), ms).estado.incidentes[Object.keys(prev.incidentes)[0]];

// ───────── #37-1: el analizador ciego necesita cobertura VÁLIDA para cerrarse ─────────
test('v3 #37-1 el analizador ciego urgente NO se cierra con una sola señal y un solo diagnóstico válidos en 2 h · control: con las 4 medias horas válidas, se cierra (con e3e2d4a bastaba un valor)', () => {
  const fin = T0 + 6 * DIA;
  const filas = serieSana(6, T0, (f, t) => { if (t > fin - 2 * H && t < fin) { f.SIGNAL_IRGA = null; f.DIAG_IRGA_FRAC = null; } });
  const ult = filas[filas.length - 1];
  assert.ok(ult.SIGNAL_IRGA != null && ult.DIAG_IRGA_FRAC != null, 'queda una medición válida de cada una');
  const r = evalua(filas, { abiertas: ['analizador-ciego'] });
  assert.ok(!r.evaluadas.includes('analizador-ciego'));
  assert.ok(r.noEvaluadas.some((x) => x.codigo === 'analizador-ciego' && /menos de 3 mediciones válidas/.test(x.motivo)), JSON.stringify(r.noEvaluadas));
  assert.equal(cierra(abierto('analizador-ciego'), r, ult.ms), false, 'sigue abierto');
  // CONTROL
  const sanas = serieSana(6, T0);
  assert.equal(cierra(abierto('analizador-ciego'), evalua(sanas, { abiertas: ['analizador-ciego'] }), sanas[sanas.length - 1].ms), true);
});

// ───────── #37-2: la histéresis de la batería sobrevive a una ronda no evaluable ─────────
test('v3 #37-2 batería urgente → una ronda sin V_BAT → vuelve el dato con 4 días proyectados: la batería SIGUE ABIERTA (histéresis de 5 días) · control: sin la batería abierta, 4 días no la abren (con e3e2d4a la ronda ciega la borraba de la memoria)', async () => {
  const A = T0 + 5 * DIA;                         // fin del corte del dato de batería
  const fin = A + 5 * DIA, m = -0.2;              // después baja 0,2 V/día y termina en 11,5 + 4·0,2 = 12,3 V → ~4 días al corte
  const vbat = (t) => 12.3 + m * (t - fin) / DIA;
  const filas = serieSana(10, T0, (f, t) => { f.I_CARGA = 0; f.V_BAT = t <= A ? null : vbat(t); });
  const c = carpeta();
  try {
    await cargarSerie(c.almacen, filas);
    // ronda 1 (al final del corte): la batería venía abierta como urgente; sin V_BAT no se puede evaluar
    const r1 = await ronda({ almacen: c.almacen, env: envRonda(), ahoraMs: A + 5 * 60e3, torres: ['torre-a'], memoria: { abiertas: { 'torre-a': ['bateria'] } } });
    assert.ok(!r1.resultados[0].evaluadas.includes('bateria'));
    assert.ok(r1.memoria.abiertas['torre-a'].includes('bateria'), 'la memoria conserva la batería abierta sin evaluar: ' + JSON.stringify(r1.memoria.abiertas));
    // ronda 2: vuelve el dato, ~4 días proyectados (entre 3, que abre, y 5, que cierra)
    const r2 = await ronda({ almacen: c.almacen, env: envRonda(), ahoraMs: fin + 5 * 60e3, torres: ['torre-a'], memoria: r1.memoria });
    const fb = r2.resultados[0].fallas.find((f) => f.codigo === 'bateria');
    assert.ok(fb, 'sigue abierta: ' + JSON.stringify(r2.resultados[0].fallas.map((f) => f.codigo)));
    assert.match(fb.evidencia[0], /se apaga en ~4 días/);
    // CONTROL: la misma ronda 2 sin la batería abierta → 4 días no alcanzan para abrirla
    const r3 = await ronda({ almacen: c.almacen, env: envRonda(), ahoraMs: fin + 5 * 60e3, torres: ['torre-a'], memoria: { abiertas: {} } });
    assert.ok(!r3.resultados[0].fallas.some((f) => f.codigo === 'bateria'));
  } finally { c.borrar(); }
});

// ───────── #37-3: «datos buenos ayer» sobre las 48 medias horas esperadas ─────────
test('v3 #37-3 «datos buenos ayer» se calcula sobre las 48 medias horas: 44 buenas + 4 faltantes = 91,7 % · control: el día entero da 100 % (con e3e2d4a, 44 de 44 daba 100 %)', async () => {
  const ayer = serieSana(1, T0 + 2 * DIA);
  const faltan = new Set([10, 11, 30, 31].map((i) => ayer[i].ms));
  const c = carpeta();
  try {
    await cargarSerie(c.almacen, [...serieSana(2, T0), ...ayer.filter((f) => !faltan.has(f.ms))]);
    const r = await ronda({ almacen: c.almacen, env: envRonda(), ahoraMs: T0 + 3 * DIA + 10 * H, torres: ['torre-a'] });
    const txt = r.lineas.join('\n');
    assert.match(txt, /datos buenos ayer: FC [\d.]+ %/);
    const fc = Number(/datos buenos ayer: FC ([\d.]+) %/.exec(txt)[1]);
    assert.ok(fc <= 91.7, `FC ${fc} %: las 4 faltantes cuentan como no buenas`);
    assert.equal(qcSerie(ayer.filter((f) => !faltan.has(f.ms)), {}, { esperadas: 48 }).buenosPct.H, 91.7);
    // CONTROL: el día entero
    assert.equal(qcSerie(ayer, {}, { esperadas: 48 }).buenosPct.H, 100);
  } finally { c.borrar(); }
});

// ───────── #38: la torre que vuelve con UNA fila no está «sin urgencias» ─────────
test('v3 #38 la torre que vuelve con UNA sola fila (con todas las columnas): todo lo que no se pudo evaluar sale con su motivo y el resumen nunca dice «sin urgencias» · control: con todo evaluado, sí (con 95c10ea decía «sin urgencias»)', () => {
  const [f] = serieSana(1, T0).slice(-1);
  const r = evaluarTorre({ filas: [f], ahoraMs: f.ms + 5 * 60e3, base: {}, latido: null });
  assert.ok(!r.fallas.some((x) => x.codigo === 'callada'), 'no está callada');
  for (const c of ['analizador-ciego', 'sonico-ciego', 'gabinete-agua', 'bateria', 'deriva-co2']) {
    assert.ok(!r.evaluadas.includes(c), c);
    assert.ok(r.noEvaluadas.some((x) => x.codigo === c && x.motivo), `${c} con su motivo: ${JSON.stringify(r.noEvaluadas)}`);
  }
  // cada código no evaluado sale, y ninguno sin motivo
  const no = new Set(r.noEvaluadas.map((x) => x.codigo));
  for (const c of CODIGOS) if (!r.evaluadas.includes(c) && !r.fallas.some((x) => x.codigo === c)) assert.ok(no.has(c), c);
  const txt = lineasResumen([{ torre: 'torre-a', ...r }]).join('\n');
  assert.doesNotMatch(txt, /sin urgencias/);
  assert.match(txt, /SIN EVALUAR/);
  assert.match(txt, /NO EVALUADAS[^\n]*analizador-ciego[^\n]*\(/);
  // CONTROL
  assert.match(lineasResumen([{ torre: 'torre-a', fallas: [], evaluadas: [...CODIGOS], noEvaluadas: [] }]).join('\n'), /torre-a: sin urgencias/);
});

test('v3 (v2 #37-2 reforzado) una falla de VARIAS columnas sin UNA de ellas: no evaluada y el motivo nombra la que falta · control: con todas, evaluada', () => {
  const fin = T0 + 6 * DIA;
  const r = evalua(serieSana(6, T0, (f, t) => { if (t > fin - 7 * H) f.WS = null; }));
  assert.ok(!r.evaluadas.includes('torre-inclinada'));
  assert.ok(r.noEvaluadas.some((x) => x.codigo === 'torre-inclinada' && x.motivo === 'faltan las columnas WS'), JSON.stringify(r.noEvaluadas));
  assert.ok(evalua(serieSana(6, T0)).evaluadas.includes('torre-inclinada'));
});
