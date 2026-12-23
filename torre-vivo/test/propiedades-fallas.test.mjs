// PROPIEDADES de la evaluación de fallas y del QC (revisión n3 v5/v6 de Codex). Series al azar con semilla FIJA
// (huecos, NaN, nulos, filas de sólo lluvia, lluvia, escalamientos, batería que cae y cargas transitorias, cortes de
// comunicación y de latido, reloj corrido, RH saturada, satélite con LE faltante) y, en cada ronda, los invariantes:
//   I1  ningún código abierto se cierra sin evidencia POSITIVA de ausencia en esa ronda;
//   I2  nada se evalúa con una ventana continua con huecos, y el QC no usa de contexto una fila que no es la media hora
//       inmediatamente anterior (y sí la de sólo lluvia);
//   I3  la batería urgente no se cierra sin recuperación: carga posterior a la caída Y tensión que se recupera;
//   I4  la comparación con el satélite nunca usa un día con LE faltante.
// Los ORÁCULOS son independientes de lib/fallas.mjs y lib/qc.mjs: trabajan por fuerza bruta sobre «casilleros» de media
// hora (un Map sello → fila) y sólo comparten con producción los umbrales (que son la especificación). El QC se
// comprueba a través de la ronda (robot-torres.mjs, con su lectura y su filtrado), no directo sobre las filas.
// Al final se exige que cada rama se haya ejercitado (contadores `vistos`).
// Correr: node --test torre-vivo/test/propiedades-fallas.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluarTorre, lineaDeBase, CODIGOS, COBERTURA, UMBRALES_FALLAS as U } from '../lib/fallas.mjs';
import { UMBRALES_QC as UQ } from '../lib/qc.mjs';
import { escribirResumen, nombreResumen, leerNombre, claveDe } from '../lib/formato.mjs';
import { ronda } from '../robot-torres.mjs';
import { serieSana, carpeta, entorno } from './ayuda.mjs';

const H = 3600e3, DIA = 24 * H, MEDIA = 1800e3;
const T0 = Date.UTC(2018, 11, 1, 3, 0);
const CASOS = 2000, CASOS_QC = 150, SEMILLA = 20261223;
const BASE = { ...lineaDeBase(serieSana(3, T0)), cargaMax: 6 };
const MEDICIONES = ['FC', 'LE', 'H', 'USTAR', 'WS', 'TA', 'RH', 'CO2', 'H2O'];   // la definición de «fila con medición»

function azar(semilla) {                          // mulberry32: reproducible
  let a = semilla >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const mediana = (xs) => { const v = xs.filter(fin).sort((a, b) => a - b); if (!v.length) return null; const m = Math.floor(v.length / 2); return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const diaDe = (ms) => new Date(ms - 1 - 3 * H).toISOString().slice(0, 10);           // el día local de la media hora que TERMINA en ms
const horaDe = (ms) => new Date(ms - 3 * H).getUTCHours();

// ── oráculo: casilleros de media hora, por fuerza bruta ──
function casilleros(filas) {
  const m = new Map(); for (const f of filas) m.set(f.ms, f);
  const en = (desde, hasta) => filas.filter((f) => f.ms > desde && f.ms <= hasta);           // (desde, hasta]
  const llueve = (ms) => en(ms - 3 * H, ms).some((f) => (f.P || 0) > 0);
  // ¿hay n casilleros SEGUIDOS terminando en `hasta`, todos con `col` finita? (sin restar sellos: preguntando uno por uno)
  const seguidos = (hasta, n, col) => { for (let k = 0; k < n; k++) { const f = m.get(hasta - k * MEDIA); if (!f || !fin(f[col])) return false; } return true; };
  return { m, en, llueve, seguidos };
}

function caso(rnd) {
  const dias = 3 + Math.floor(rnd() * 7);
  const finS = T0 + dias * DIA;
  const pHueco = rnd() < 0.5 ? rnd() * 0.15 : 0, pNulo = rnd() * 0.25, pLluvia = rnd() < 0.4 ? rnd() * 0.04 : 0;
  const esc = { sonico: rnd() < 0.25, gabinete: rnd() < 0.25, lente: rnd() < 0.25, banderas: rnd() < 0.25, bateria: rnd() < 0.45, cargaFinal: rnd() < 0.4,
    cortePanel: rnd() < 0.5, rhSat: rnd() < 0.15, lluviaAyer: rnd() < 0.25, soloP: rnd() < 0.3, clavar: rnd() < 0.15 };
  const caida = 0.05 + rnd() * 0.3, finV = 11.8 + rnd() * 0.9, corte = finS - rnd() * 30 * H, vFinal = rnd() < 0.5 ? finV + 0.02 : 12.5;
  const filas = serieSana(dias, T0, (f, t) => {
    if (esc.sonico && t > finS - 6 * H) f.DESCARTES_SONIC_FRAC = t > finS - 2 * H && rnd() < 0.8 ? 0.9 : 0.3;
    if (esc.gabinete && t > finS - 24 * H) f.RH_GABINETE = t > finS - 2 * H && rnd() < 0.8 ? 95 : 70;
    if (esc.lente && t > finS - 24 * H) f.SIGNAL_IRGA = t > finS - 2 * H && rnd() < 0.8 ? 30 : 70;
    if (esc.banderas && t > finS - 6 * H) f.DIAG_IRGA_FRAC = t > finS - 2 * H && rnd() < 0.8 ? 0.8 : 0.3;
    if (esc.bateria) f.V_BAT = finV + caida * (finS - t) / DIA;
    if (esc.cortePanel && t >= corte) f.I_CARGA = 0;
    if (esc.bateria && esc.cargaFinal && t > finS - H) { f.I_CARGA = 6; f.V_BAT = vFinal; }
    if (esc.rhSat && t > finS - 5 * H) f.RH = 100;
    if (esc.clavar && t > finS - 5 * H) f.CO2 = 401.5;
    if (esc.lluviaAyer && t > finS - DIA && t <= finS - DIA + 3 * H) f.P = 1;
    if (rnd() < pLluvia) f.P = rnd() * 4;
    for (const c of ['DESCARTES_SONIC_FRAC', 'RH_GABINETE', 'SIGNAL_IRGA', 'DIAG_IRGA_FRAC', 'V_BAT', 'I_CARGA', 'T_GABINETE', 'TA', 'CO2', 'LE', 'WS', 'W_MEAN', 'H2O', 'RH', 'H', 'NETRAD', 'G', 'DERIVA_RELOJ_S'])
      if (rnd() < pNulo * 0.25) f[c] = rnd() < 0.5 ? null : NaN;
  }).filter(() => rnd() >= pHueco).map((f) => (esc.soloP && rnd() < 0.02 ? { ms: f.ms, TIMESTAMP_START: f.TIMESTAMP_START, TIMESTAMP_END: f.TIMESTAMP_END, P: rnd() < 0.5 ? 2 : 0 } : f));
  if (filas.length < 2) return null;
  const ultimo = filas[filas.length - 1].ms;
  const calla = rnd() < 0.25;
  const ahoraMs = ultimo + (calla ? (2.5 + rnd() * 30) * H : 5 * 60e3);
  const tipoLatido = rnd();
  const latido = tipoLatido < 0.15 ? null : { recibido: new Date(ahoraMs - (tipoLatido < 0.65 ? 10 * 60e3 : (1.5 + rnd() * 10) * H)).toISOString(), deriva_s: [0, 0, 10, 100][Math.floor(rnd() * 4)] };
  const abiertas = CODIGOS.filter(() => rnd() < 0.35);
  const satelite = rnd() < 0.5 ? [1, 2, 3, 4].map((k) => ({ dia: diaDe(ultimo - k * DIA), et: 0.6 + rnd() * 6 })) : [];
  const estaciones = rnd() < 0.5 ? [{ dia: diaDe(ultimo - DIA), ta: 15 + rnd() * 15, p: rnd() < 0.3 ? 10 : 0 }] : [];
  return { filas, abiertas, ahoraMs, latido, satelite, estaciones };
}

// La evidencia POSITIVA de ausencia que exige cada código para poder cerrarse (oráculo independiente). → null si alcanza.
function evidencia(codigo, c, K) {
  const { filas, ahoraMs, latido } = c;
  const latidoMs = latido ? Date.parse(latido.recibido) : null;
  const ventana = (h) => K.en(ahoraMs - h * H, ahoraMs);
  const secas = (h) => ventana(h).filter((f) => !K.llueve(f.ms));
  const cuenta = (fs, col) => fs.filter((f) => fin(f[col])).length;
  const cob = COBERTURA[codigo];
  if (cob) {
    const fs = { '2 h': ventana(2), '6 h': ventana(6), '24 h': ventana(24), '6 h secas': secas(6), '24 h secas': secas(24), 'los mediodías de 48 h': ventana(48).filter((f) => { const h = horaDe(f.ms); return h >= 12 && h <= 17; }),
      'el último día de sol': ventana(72), 'la ventana de ruido': ventana(12), 'el día de ayer': ventana(72) }[cob.donde];
    for (const col of cob.cols) if (cuenta(fs, col) < cob.min) return `${codigo}: ${col} con ${cuenta(fs, col)} válidas (< ${cob.min}) en ${cob.donde}`;
  }
  if (codigo === 'callada' || codigo === 'perdida-datos') {
    const midio = ventana(U.calladaH).some((f) => MEDICIONES.some((x) => fin(f[x])));
    if (!midio) return `${codigo}: sin mediciones en ${U.calladaH} h`;
    if (latido && !(ahoraMs - latidoMs <= U.latidoVivoH * H)) return `${codigo}: sin latido vivo`;
  }
  if (codigo.startsWith('clavada-')) {
    const col = codigo.slice(8), ult = filas[filas.length - 1];
    if (!K.seguidos(ult.ms, U.clavadaFilas, col)) return `${codigo}: no hay ${U.clavadaFilas} casilleros seguidos con ${col}`;
    if (ult.ms - (U.clavadaFilas - 1) * MEDIA <= ahoraMs - (U.clavadaFilas / 2 + 1) * H) return `${codigo}: la ventana es vieja`;
    if (col === 'RH' && K.m.get(ult.ms - (U.clavadaFilas - 1) * MEDIA).RH >= 99.5) return `${codigo}: RH saturada`;
  }
  if (codigo === 'ruido-TA') {
    let hay = false;
    for (const f of ventana(U.ruidoVentanaH)) if (f.ms - (U.ruidoSaltos + 1) * MEDIA > ahoraMs - U.ruidoVentanaH * H && K.seguidos(f.ms, U.ruidoSaltos + 2, 'TA')) hay = true;
    if (!hay) return 'ruido-TA: no hay un segmento de 8 TA seguidas';
  }
  if (codigo === 'bateria') {
    const ult = filas[filas.length - 1];
    if (!fin(ult.V_BAT) || ult.V_BAT < U.bateriaUrgenteV) return 'bateria: el último dato no está o está bajo';
    // la proyección, a mano: mínimos de las 5 ventanas de 24 h que terminan en la última fila, recta por cuadrados mínimos
    const mins = [];
    let cuandoMin = null;
    for (let k = 4; k >= 0; k--) {
      const fs = filas.filter((f) => f.ms > ult.ms - (k + 1) * DIA && f.ms <= ult.ms - k * DIA && fin(f.V_BAT));
      if (fs.length < 12) continue;
      let mn = Infinity; for (const f of fs) if (f.V_BAT <= mn) { mn = f.V_BAT; if (k === 0) cuandoMin = f.ms; }
      mins.push(mn);
    }
    if (mins.length < 3) return 'bateria: menos de 3 días para proyectar';
    const ys = mins.slice(-4), n = ys.length, xm = (n - 1) / 2, ym = ys.reduce((a, b) => a + b, 0) / n;
    let num = 0, den = 0; for (let i = 0; i < n; i++) { num += (i - xm) * (ys[i] - ym); den += (i - xm) ** 2; }
    const m = num / den, baja = ys.every((y, i) => !i || y < ys[i - 1]);
    const dias = m <= U.bateriaPendienteVdia && baja ? (ys[n - 1] - U.bateriaCorteV) / -m : null;
    if (dias != null && dias < U.bateriaCierreDias) {
      const carga = cuandoMin != null && filas.some((f) => f.ms > cuandoMin && f.ms <= ahoraMs && fin(f.I_CARGA) && f.I_CARGA >= U.cargaRelativaMin * BASE.cargaMax);
      const sube = mins[mins.length - 1] > mins[mins.length - 2] || ult.V_BAT >= U.bateriaCierreV;
      if (!(carga && sube)) return `bateria: ${dias.toFixed(1)} días proyectados sin recuperación (carga ${carga}, tensión ${sube})`;
    }
  }
  if (codigo === 'reloj' || codigo === 'reloj-deriva') {
    const ult = filas[filas.length - 1];
    const d = latido && latido.deriva_s != null && ahoraMs - latidoMs < 6 * H ? latido.deriva_s : ult.DERIVA_RELOJ_S;
    if (!fin(d)) return `${codigo}: deriva desconocida`;
    if (Math.abs(d) > (codigo === 'reloj' ? U.relojUrgenteS : U.relojVisitaS)) return `${codigo}: deriva ${d} s`;
  }
  if (codigo === 'cierre-cae') {
    const porDia = new Map(); for (const f of filas) { const d = diaDe(f.ms); if (!porDia.has(d)) porDia.set(d, []); porDia.get(d).push(f); }
    const hoy = new Date(ahoraMs - 3 * H).toISOString().slice(0, 10);
    const completos = [...porDia.entries()].filter(([d, fs]) => fs.length >= 44 && d < hoy).sort();
    if (!completos.length) return 'cierre-cae: sin días completos';
    const [, fs] = completos[completos.length - 1];
    if (fs.reduce((a, f) => a + (f.P || 0), 0) >= 1) return 'cierre-cae: el último día completo fue lluvioso';
  }
  if (codigo === 'incoherente-satelite') {
    const buenos = c.satelite.filter((s) => { const fs = filas.filter((f) => diaDe(f.ms) === s.dia); return fs.length >= 44 && fs.filter((f) => fin(f.LE)).length >= 44 && s.et > 0.5; });
    if (buenos.length < U.sateliteEscenas) return `incoherente-satelite: ${buenos.length} días con LE entero`;
  }
  return null;
}

test(`PROPIEDADES I1-I4: ${CASOS} rondas al azar (semilla ${SEMILLA}), oráculos independientes`, () => {
  const rnd = azar(SEMILLA);
  const vistos = { cerradas: 0, comunicacion: 0, cambioComunicacion: 0, clavada: 0, clavadaHueco: 0, rhSat: 0, ruido: 0, bateria: 0, bateriaSinRecuperar: 0, reloj: 0, cierre: 0, cierreLluvia: 0, satelite: 0, satDetectado: 0, escalada: 0 };
  for (let n = 0; n < CASOS; n++) {
    const c = caso(rnd);
    if (!c) continue;
    const K = casilleros(c.filas);
    const r = evaluarTorre({ filas: c.filas, ahoraMs: c.ahoraMs, base: BASE, red: { co2Mediodia: 402 }, abiertas: c.abiertas, latido: c.latido, estaciones: c.estaciones, satelite: c.satelite });
    const det = new Set(r.fallas.map((f) => f.codigo));
    const cerradas = c.abiertas.filter((x) => r.evaluadas.includes(x) && !det.has(x));
    vistos.cerradas += cerradas.length;
    for (const x of cerradas) {
      const falta = evidencia(x, c, K);
      assert.equal(falta, null, `caso ${n}: ${x} se cierra sin evidencia de ausencia — ${falta}`);
      if (x === 'callada' || x === 'perdida-datos') vistos.comunicacion++;
      if (x.startsWith('clavada-')) vistos.clavada++;
      if (x === 'ruido-TA') vistos.ruido++;
      if (x === 'bateria') vistos.bateria++;
      if (x.startsWith('reloj')) vistos.reloj++;
      if (x === 'cierre-cae') vistos.cierre++;
      if (x === 'incoherente-satelite') vistos.satelite++;
    }
    // las ramas difíciles: que el generador las haya producido con el código abierto (y que no se haya cerrado, arriba)
    const ult = c.filas[c.filas.length - 1];
    if ((det.has('callada') && c.abiertas.includes('perdida-datos')) || (det.has('perdida-datos') && c.abiertas.includes('callada'))) vistos.cambioComunicacion++;
    if (c.abiertas.some((x) => x.startsWith('clavada-')) && !K.seguidos(ult.ms, U.clavadaFilas, 'ms')) vistos.clavadaHueco++;
    if (c.abiertas.includes('clavada-RH') && evidencia('clavada-RH', c, K) === 'clavada-RH: RH saturada') vistos.rhSat++;
    if (c.abiertas.includes('bateria') && /sin recuperación/.test(evidencia('bateria', c, K) || '')) vistos.bateriaSinRecuperar++;
    if (c.abiertas.includes('cierre-cae') && /lluvioso/.test(evidencia('cierre-cae', c, K) || '')) vistos.cierreLluvia++;
    // I1, escalamientos: el menor PRESENTE (oráculo de su condición) nunca figura evaluado-ausente
    const secas = (h) => K.en(c.ahoraMs - h * H, c.ahoraMs).filter((f) => !K.llueve(f.ms));
    const u24 = K.en(c.ahoraMs - 24 * H, c.ahoraMs);
    const presentes = {
      'sonico-descartes': secas(6).length >= 8 && mediana(secas(6).map((f) => f.DESCARTES_SONIC_FRAC)) > U.sonicoVisita,
      'gabinete-humedo': u24.length >= 24 && mediana(u24.map((f) => f.RH_GABINETE)) > U.gabineteHumedoRh,
      'lente-sucia': secas(24).length >= 12 && mediana(secas(24).map((f) => f.SIGNAL_IRGA)) < U.senalSuciaPct,
      'banderas-analizador': secas(6).length >= 8 && mediana(secas(6).map((f) => f.DIAG_IRGA_FRAC)) > U.diagIrgaVisita,
    };
    for (const [menor, presente] of Object.entries(presentes)) {
      if (!presente || r.callada) continue;
      if (c.abiertas.includes(menor)) vistos.escalada++;
      assert.ok(!(r.evaluadas.includes(menor) && !det.has(menor)), `caso ${n}: ${menor} presente figura evaluado-ausente`);
    }
    // I4: los días que usó la comparación con el satélite tienen el LE entero
    const sat = r.fallas.find((f) => f.codigo === 'incoherente-satelite');
    if (sat) {
      vistos.satDetectado++;
      for (const ev of sat.evidencia) { const dia = ev.slice(0, 10); const fs = c.filas.filter((f) => diaDe(f.ms) === dia); assert.ok(fs.filter((f) => fin(f.LE)).length >= 44, `caso ${n}: el satélite usó ${dia} con LE faltante`); }
    }
  }
  for (const [k, v] of Object.entries(vistos)) assert.ok(v > 0, `la rama «${k}» no se ejercitó: ${JSON.stringify(vistos)}`);
  assert.ok(vistos.cerradas > 1000, JSON.stringify(vistos));
});

// ── el QC de «datos buenos ayer», A TRAVÉS de la ronda (lectura, filtrado y contexto del robot) ──
function leBuenoAyer(filas, ahoraMs) {           // oráculo: casillero por casillero de las 48 medias horas de ayer
  const ayer = new Date(ahoraMs - DIA - 3 * H).toISOString().slice(0, 10);
  const inicio = Date.parse(ayer + 'T03:00:00Z');
  const K = new Map(filas.map((f) => [f.ms, f]));
  const entra = (f) => !!f && (MEDICIONES.some((x) => fin(f[x])) || fin(f.P));
  const conMed = filas.filter((f) => diaDe(f.ms) === ayer && MEDICIONES.some((x) => fin(f[x]))).length;
  if (conMed < 44) return null;                   // ayer incompleto: la ronda rotula otra cosa
  let buenas = 0;
  for (let k = 1; k <= 48; k++) {
    const f = K.get(inicio + k * MEDIA), prev = K.get(inicio + (k - 1) * MEDIA);
    if (!entra(f) || !fin(f.LE)) continue;
    if ((f.P || 0) > 0 || (entra(prev) && (prev.P || 0) > 0)) continue;
    if (fin(f.SIGNAL_IRGA) && f.SIGNAL_IRGA < UQ.senalMinPct) continue;
    if (Object.entries(UQ.rango).some(([v, [a, b]]) => (v === 'LE' || v === 'USTAR') && fin(f[v]) && (f[v] < a || f[v] > b))) continue;
    buenas++;
  }
  return Math.round(buenas / 48 * 1000) / 10;
}

test(`PROPIEDADES QC: ${CASOS_QC} días al azar a través de la ronda (huecos, filas de sólo lluvia, lluvia en el borde)`, async () => {
  const rnd = azar(SEMILLA + 1);
  const vistos = { comparados: 0, conHueco: 0, conSoloP: 0, lluviaBorde: 0 };
  for (let n = 0; n < CASOS_QC; n++) {
    const desde = T0 + DIA;
    const filas = serieSana(2, desde, (f, t) => {
      if (rnd() < 0.05) f.P = 1 + rnd() * 3;
      if (rnd() < 0.03) f.LE = rnd() < 0.5 ? null : NaN;
      if (t === desde + DIA && rnd() < 0.3) f.P = 2;     // lluvia en la última media hora del día anterior
    }).filter(() => rnd() >= 0.04).map((f) => (rnd() < 0.03 ? { ms: f.ms, TIMESTAMP_START: f.TIMESTAMP_START, TIMESTAMP_END: f.TIMESTAMP_END, P: rnd() < 0.6 ? 1.5 : 0 } : f));
    const ahoraMs = desde + 2 * DIA + 10 * H;
    const esperado = leBuenoAyer(filas, ahoraMs);
    if (esperado == null) continue;
    const c = carpeta();
    try {
      for (const f of filas) await c.almacen.escribir(claveDe(leerNombre(nombreResumen('torre-a', f.ms))), Buffer.from(escribirResumen('torre-a', [f])));
      const r = await ronda({ almacen: c.almacen, env: entorno({ 'torre-a': { alta: new Date(T0).toISOString() } }), ahoraMs, torres: ['torre-a'] });
      const m = /datos buenos ayer: FC [\d.]+ %, LE ([\d.]+) %/.exec(r.lineas.join('\n'));
      assert.ok(m, `caso QC ${n}: ${r.lineas.join(' | ')}`);
      assert.equal(Number(m[1]), esperado, `caso QC ${n}: LE`);
      vistos.comparados++;
      const ayer = filas.filter((f) => diaDe(f.ms) === diaDe(ahoraMs - DIA));
      if (ayer.length < 48) vistos.conHueco++;
      if (ayer.some((f) => !MEDICIONES.some((x) => fin(f[x])) && fin(f.P))) vistos.conSoloP++;
      if (filas.some((f) => f.ms === desde + DIA && (f.P || 0) > 0)) vistos.lluviaBorde++;
    } finally { c.borrar(); }
  }
  for (const [k, v] of Object.entries(vistos)) assert.ok(v > 0, `la rama «${k}» no se ejercitó: ${JSON.stringify(vistos)}`);
});
