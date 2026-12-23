// PROPIEDADES de la evaluación de fallas y del QC (revisión n3 v5 de Codex): series al azar con semilla FIJA (huecos,
// NaN, nulos, lluvia, escalamientos, batería que cae, satélite con LE faltante) y, en cada ronda, los invariantes:
//   I1  ningún código abierto se cierra sin haberlo mirado y dado AUSENTE (con su cobertura válida; un menor presente
//       mientras el mayor escaló no se cierra).
//   I2  nada se evalúa con una ventana continua que tiene huecos; el QC no usa de contexto una fila que no es la media
//       hora inmediatamente anterior, y ningún porcentaje cuenta filas que no están.
//   I3  la batería no deja de avisar por una carga ANTERIOR a la caída proyectada.
//   I4  la comparación con el satélite nunca usa un día con LE faltante.
// Los oráculos de acá NO usan el código de fallas.mjs: recalculan las ventanas y las condiciones con los umbrales.
// Correr: node --test torre-vivo/test/propiedades-fallas.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluarTorre, lineaDeBase, CODIGOS, COBERTURA, UMBRALES_FALLAS as U, proyeccionBateria } from '../lib/fallas.mjs';
import { qcSerie } from '../lib/qc.mjs';
import { serieSana } from './ayuda.mjs';

const H = 3600e3, DIA = 24 * H, MEDIA = 1800e3;
const T0 = Date.UTC(2018, 11, 1, 3, 0);
const CASOS = 2000, SEMILLA = 20261222;
const BASE = { ...lineaDeBase(serieSana(3, T0)), cargaMax: 6 };

function azar(semilla) {                          // mulberry32: reproducible
  let a = semilla >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const med = (xs) => { const v = xs.filter(Number.isFinite).sort((a, b) => a - b); if (!v.length) return null; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const ultimas = (filas, h, ahora) => filas.filter((f) => f.ms > ahora - h * H && f.ms <= ahora);
const llovio = (filas, ms) => filas.some((f) => f.ms > ms - 3 * H && f.ms <= ms && (f.P || 0) > 0);
const validas = (fs, c) => fs.filter((f) => Number.isFinite(f[c])).length;
const seguidas = (fs) => fs.every((f, i) => !i || f.ms - fs[i - 1].ms === MEDIA);
const HORAS = { '2 h': 2, '6 h': 6, '24 h': 24, '6 h secas': 6, '24 h secas': 24, 'los mediodías de 48 h': 48, 'el último día de sol': 72, 'la ventana de ruido': 12, 'el día de ayer': 48 };
const COLS_AZAR = ['DESCARTES_SONIC_FRAC', 'RH_GABINETE', 'SIGNAL_IRGA', 'DIAG_IRGA_FRAC', 'V_BAT', 'I_CARGA', 'T_GABINETE', 'TA', 'CO2', 'LE', 'WS', 'W_MEAN', 'H2O'];

function caso(rnd) {
  const dias = 2 + Math.floor(rnd() * 5);
  const fin = T0 + dias * DIA;
  const pHueco = rnd() < 0.5 ? rnd() * 0.25 : 0, pNulo = rnd() * 0.3, pLluvia = rnd() < 0.4 ? rnd() * 0.05 : 0;
  const esc = { sonico: rnd() < 0.3, gabinete: rnd() < 0.3, lente: rnd() < 0.3, banderas: rnd() < 0.3, bateria: rnd() < 0.4, cortePanel: rnd() < 0.5 };
  const caida = 0.1 + rnd() * 0.3, finV = 11.85 + rnd() * 0.8, corte = fin - rnd() * 30 * H;
  const filas = serieSana(dias, T0, (f, t) => {
    if (esc.sonico && t > fin - 6 * H) f.DESCARTES_SONIC_FRAC = t > fin - 2 * H && rnd() < 0.8 ? 0.9 : 0.3;
    if (esc.gabinete && t > fin - 24 * H) f.RH_GABINETE = t > fin - 2 * H && rnd() < 0.8 ? 95 : 70;
    if (esc.lente && t > fin - 24 * H) f.SIGNAL_IRGA = t > fin - 2 * H && rnd() < 0.8 ? 30 : 70;
    if (esc.banderas && t > fin - 6 * H) f.DIAG_IRGA_FRAC = t > fin - 2 * H && rnd() < 0.8 ? 0.8 : 0.3;
    if (esc.bateria) f.V_BAT = finV + caida * (fin - t) / DIA;
    if (esc.cortePanel && t >= corte) f.I_CARGA = 0;
    if (rnd() < pLluvia) f.P = rnd() * 4;
    for (const c of COLS_AZAR) if (rnd() < pNulo * 0.3) f[c] = rnd() < 0.5 ? null : NaN;
  }).filter(() => rnd() >= pHueco);
  if (filas.length < 2) return null;
  const abiertas = CODIGOS.filter(() => rnd() < 0.3);
  const ayer = new Date(fin - DIA - 3 * H + 1).toISOString().slice(0, 10);
  const satelite = rnd() < 0.5 ? [1, 2, 3].map((k) => ({ dia: new Date(fin - k * DIA - 3 * H + 1).toISOString().slice(0, 10), et: 0.6 + rnd() * 6 })) : [];
  const estaciones = rnd() < 0.5 ? [{ dia: ayer, ta: 15 + rnd() * 15, p: rnd() < 0.3 ? 10 : 0 }] : [];
  const ahoraMs = filas[filas.length - 1].ms + 5 * 60e3;
  return { filas, abiertas, ahoraMs, satelite, estaciones };
}

test(`PROPIEDADES I1-I4: ${CASOS} rondas al azar (semilla ${SEMILLA}) con huecos, NaN, lluvia y escalamientos`, () => {
  const rnd = azar(SEMILLA);
  const vistos = { cerradas: 0, escaladasConMenor: 0, clavadaConHueco: 0, bateriaCae: 0, satConHueco: 0 };
  for (let n = 0; n < CASOS; n++) {
    const c = caso(rnd);
    if (!c) continue;
    const { filas, abiertas, ahoraMs } = c;
    const r = evaluarTorre({ filas, ahoraMs, base: BASE, red: { co2Mediodia: 402 }, abiertas, latido: { recibido: new Date(ahoraMs).toISOString(), deriva_s: 0 }, estaciones: c.estaciones, satelite: c.satelite });
    const det = new Set(r.fallas.map((f) => f.codigo));
    const cerradas = abiertas.filter((x) => r.evaluadas.includes(x) && !det.has(x));
    vistos.cerradas += cerradas.length;
    const ctx = `caso ${n}`;
    // ── I1: cobertura válida de todo lo que se cierra (en una ventana que contiene a la de la regla) ──
    for (const x of cerradas) {
      const cob = COBERTURA[x];
      if (cob) for (const col of cob.cols) assert.ok(validas(ultimas(filas, HORAS[cob.donde], ahoraMs), col) >= cob.min, `${ctx}: ${x} se cierra con menos de ${cob.min} ${col} válidas`);
    }
    // ── I1: escalamientos (oráculo propio de la condición del menor) ──
    const u2 = ultimas(filas, 2, ahoraMs), u6 = ultimas(filas, 6, ahoraMs), u24 = ultimas(filas, 24, ahoraMs);
    const secas6 = u6.filter((f) => !llovio(filas, f.ms)), secas24 = u24.filter((f) => !llovio(filas, f.ms));
    const menores = {
      'sonico-descartes': ['sonico-ciego', secas6.length >= 8 && med(secas6.map((f) => f.DESCARTES_SONIC_FRAC)) > U.sonicoVisita],
      'gabinete-humedo': ['gabinete-agua', u24.length >= 24 && med(u24.map((f) => f.RH_GABINETE)) > U.gabineteHumedoRh],
      'lente-sucia': ['analizador-ciego', secas24.length >= 12 && med(secas24.map((f) => f.SIGNAL_IRGA)) < U.senalSuciaPct],
      'banderas-analizador': ['analizador-ciego', secas6.length >= 8 && med(secas6.map((f) => f.DIAG_IRGA_FRAC)) > U.diagIrgaVisita],
    };
    for (const [menor, [mayor, presente]] of Object.entries(menores)) {
      if (det.has(mayor) && abiertas.includes(menor) && presente) { vistos.escaladasConMenor++; assert.ok(!cerradas.includes(menor), `${ctx}: ${menor} presente se cierra al escalar a ${mayor}`); }
      if (presente && r.evaluadas.includes(menor)) assert.ok(det.has(menor), `${ctx}: ${menor} presente figura evaluada-ausente`);
    }
    // ── I2: clavada y ruido sólo con ventanas seguidas ──
    const v8 = filas.slice(-U.clavadaFilas);
    if (!seguidas(v8)) vistos.clavadaConHueco++;
    for (const x of r.evaluadas.filter((k) => k.startsWith('clavada-'))) {
      const col = x.slice(8);
      assert.ok(v8.length === U.clavadaFilas && seguidas(v8) && v8.every((f) => Number.isFinite(f[col])), `${ctx}: ${x} evaluada con huecos`);
    }
    if (r.evaluadas.includes('ruido-TA')) {
      const uR = ultimas(filas, U.ruidoVentanaH, ahoraMs);
      let trios = 0;
      for (let i = 1; i < uR.length - 1; i++) if (seguidas([uR[i - 1], uR[i], uR[i + 1]]) && [uR[i - 1], uR[i], uR[i + 1]].every((f) => Number.isFinite(f.TA))) trios++;
      assert.ok(trios >= U.ruidoSaltos, `${ctx}: ruido-TA evaluado con ${trios} tríos seguidos`);
    }
    // ── I3: la batería que cae no se anula con una carga anterior a la caída ──
    const p = proyeccionBateria(filas);
    const umbral = abiertas.includes('bateria') ? U.bateriaCierreDias : U.bateriaUrgenteDias;
    if (p.dias != null && p.dias < umbral && r.evaluadas.includes('bateria') && !det.has('bateria')) {
      vistos.bateriaCae++;
      const posterior = filas.some((f) => f.ms > p.msUltimoMinimo && f.ms <= ahoraMs && Number.isFinite(f.I_CARGA) && f.I_CARGA >= U.cargaRelativaMin * BASE.cargaMax);
      assert.ok(posterior, `${ctx}: batería a ${p.dias.toFixed(1)} días sin aviso y sin carga posterior a la caída`);
    }
    // ── I4: el satélite sólo con días de LE entero ──
    const conLEEntero = c.satelite.filter((s) => { const d = filas.filter((f) => new Date(f.ms - 1 - 3 * H).toISOString().slice(0, 10) === s.dia); if (d.length >= 44 && validas(d, 'LE') < 44) vistos.satConHueco++; return d.length >= 44 && validas(d, 'LE') >= 44 && s.et > 0.5; });
    if (det.has('incoherente-satelite') || r.evaluadas.includes('incoherente-satelite')) assert.ok(conLEEntero.length >= U.sateliteEscenas, `${ctx}: satélite con ${conLEEntero.length} días de LE entero`);
    // ── I2 en el QC: contexto sólo la media hora inmediatamente anterior; el denominador, las 48 esperadas ──
    const dia = filas.filter((f) => f.ms > ahoraMs - DIA);
    const q = qcSerie(dia, {}, { esperadas: 48 });
    q.porMediaHora.forEach((m, i) => {
      const f = dia[i], prev = dia[i - 1];
      const lluvia = (f.P || 0) > 0 || (!!prev && f.ms - prev.ms === MEDIA && (prev.P || 0) > 0);
      assert.equal(m.banderas.includes('lluvia'), lluvia, `${ctx}: QC fila ${i} lluvia`);
    });
    for (const v of ['FC', 'LE', 'H']) assert.ok(q.buenosPct[v] <= Math.round(q.porMediaHora.filter((m) => !m.marcados[v]).length / Math.max(48, dia.length) * 1000) / 10 + 1e-9, `${ctx}: QC ${v} cuenta filas que no están`);
  }
  // que el generador de verdad haya pasado por los casos difíciles
  assert.ok(vistos.cerradas > 500 && vistos.escaladasConMenor > 20 && vistos.clavadaConHueco > 100 && vistos.satConHueco > 50, JSON.stringify(vistos));
});
