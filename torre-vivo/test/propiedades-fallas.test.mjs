// PROPIEDADES de la evaluación de fallas y del QC (revisión n3 v5-v7 de Codex). Series al azar con semilla FIJA (huecos,
// NaN, nulos, filas de sólo lluvia, lluvia, escalamientos, batería que cae / se estabiliza baja / se recupera de golpe,
// cargas transitorias, cortes de comunicación, latido viejo o ILEGIBLE, reloj corrido, RH saturada, ruido por segmentos,
// cierres del balance, estación vecina y satélite).
//
// LA PROPIEDAD (v7): NUNCA se cierra un incidente abierto si el ORÁCULO DE RECUPERACIÓN da falso.
// El oráculo es propio e ingenuo: está escrito desde la ficha técnica (tabla FICHA, con los números escritos a mano, no
// importados), por fuerza bruta sobre «casilleros» de media hora (un Map sello → fila). No importa COBERTURA ni
// RECUPERACION, ni repite la proyección de la batería (la recuperación de la batería es «la tensión volvió», no «dejó de
// proyectar»). Un test aparte comprueba que la FICHA coincide con los umbrales del código (si alguien los cambia, se ve).
// El QC se comprueba a través de la ronda (robot-torres.mjs, con su lectura y su filtrado), no directo sobre las filas.
// Al final se exige que cada rama se haya ejercitado: cierres y retenciones de cada familia (contadores `vistos`).
// Correr: node --test torre-vivo/test/propiedades-fallas.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluarTorre, lineaDeBase, CODIGOS, UMBRALES_FALLAS } from '../lib/fallas.mjs';
import { UMBRALES_QC } from '../lib/qc.mjs';
import { escribirResumen, nombreResumen, leerNombre, claveDe } from '../lib/formato.mjs';
import { ronda } from '../robot-torres.mjs';
import { serieSana, carpeta, entorno } from './ayuda.mjs';

const H = 3600e3, DIA = 24 * H, MEDIA = 1800e3;
const T0 = Date.UTC(2018, 11, 1, 3, 0);
const CASOS = 2500, CASOS_QC = 150, SEMILLA = 20261224;
const BASE = { ...lineaDeBase(serieSana(3, T0)), cargaMax: 6 };
const RED_CO2 = 402;
const MEDICIONES = ['FC', 'LE', 'H', 'USTAR', 'WS', 'TA', 'RH', 'CO2', 'H2O'];   // la definición de «fila con medición»

// La ficha técnica de la torre (TORRE-EN-VIVO.md §5 y §7): qué tiene que verse para dar por arreglada cada falla.
const FICHA = {
  latidoVivoH: 1, senalCiegoPct: 50, diagIrgaUrgente: 0.5, senalSuciaPct: 85, diagIrgaVisita: 0.1, derivaCo2Ppm: 8, derivaH2oPct: 15,
  sonicoUrgente: 0.5, sonicoVisita: 0.1, inclinacionDeg: 2, wsMinInclinacion: 1.5, bateriaCierreV: 12.4, bateriaCierreMinV: 12.0,
  cargaRelativaMin: 0.3, diaSoleadoSw: 250, gabineteAguaRh: 85, gabineteHumedoRh: 60, gabineteCalorC: 50, relojUrgenteS: 60, relojVisitaS: 5,
  clavadaFilas: 8, ruidoSaltoTa: 3, ruidoSaltos: 6, ruidoVentanaH: 12, estacionTaC: 3, sateliteRango: [0.5, 2],
};
const FICHA_QC = { cierre: [0.6, 1.2], senalMinPct: 80, rango: { FC: [-50, 50], LE: [-100, 800], H: [-200, 700], USTAR: [0, 3] } };

test('la FICHA del oráculo coincide con los umbrales del código', () => {
  for (const [k, v] of Object.entries(FICHA)) assert.deepEqual(UMBRALES_FALLAS[k], v, k);
  assert.deepEqual(UMBRALES_QC.cierre, FICHA_QC.cierre); assert.equal(UMBRALES_QC.senalMinPct, FICHA_QC.senalMinPct); assert.deepEqual(UMBRALES_QC.rango, FICHA_QC.rango);
});

function azar(semilla) {                          // mulberry32: reproducible
  let a = semilla >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const mediana = (xs) => { const v = xs.filter(fin).sort((a, b) => a - b); if (!v.length) return null; const m = Math.floor(v.length / 2); return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const diaDe = (ms) => new Date(ms - 1 - 3 * H).toISOString().slice(0, 10);           // el día local de la media hora que TERMINA en ms
const horaDe = (ms) => new Date(ms - 3 * H).getUTCHours();
const tetens = (ta, rh, pa) => 1000 * (0.6108 * Math.exp(17.27 * ta / (ta + 237.3)) * rh / 100) / pa;

// ── el oráculo de recuperación: fuerza bruta, desde la ficha ──
function oraculo(c) {
  const { filas, ahoraMs, latido } = c, F = FICHA;
  const m = new Map(filas.map((f) => [f.ms, f]));
  const en = (h) => filas.filter((f) => f.ms > ahoraMs - h * H && f.ms <= ahoraMs);
  const llovioAntes = (ms) => filas.some((f) => f.ms > ms - 3 * H && f.ms <= ms && (f.P || 0) > 0);
  const secas = (h) => en(h).filter((f) => !llovioAntes(f.ms));
  const medDe = (fs, col) => mediana(fs.map((f) => f[col]));
  const ult = filas[filas.length - 1];
  const latMs = latido && latido.recibido ? Date.parse(latido.recibido) : null;
  const dias = new Map(); for (const f of filas) { const d = diaDe(f.ms); if (!dias.has(d)) dias.set(d, []); dias.get(d).push(f); }
  const hoy = new Date(ahoraMs - 3 * H).toISOString().slice(0, 10);
  const completos = [...dias.entries()].filter(([d, fs]) => d < hoy && fs.filter((f) => MEDICIONES.some((x) => fin(f[x]))).length >= 44).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const ultimoDia = completos[completos.length - 1];
  const R = {};
  R.comunicacion = !(latido && latido.error) && en(1).some((f) => MEDICIONES.some((x) => fin(f[x]))) && (latido == null || (latMs != null && ahoraMs - latMs <= F.latidoVivoH * H));
  const u2 = en(2), seco3 = !llovioAntes(ahoraMs);
  R['analizador-ciego'] = u2.length >= 3 && seco3 && medDe(u2, 'SIGNAL_IRGA') >= F.senalCiegoPct && medDe(u2, 'DIAG_IRGA_FRAC') != null && medDe(u2, 'DIAG_IRGA_FRAC') <= F.diagIrgaUrgente;
  R['lente-sucia'] = secas(24).length >= 12 && medDe(secas(24), 'SIGNAL_IRGA') >= F.senalSuciaPct;
  R['banderas-analizador'] = secas(6).length >= 8 && medDe(secas(6), 'DIAG_IRGA_FRAC') != null && medDe(secas(6), 'DIAG_IRGA_FRAC') <= F.diagIrgaVisita;
  const co2 = medDe(en(48).filter((f) => horaDe(f.ms) >= 12 && horaDe(f.ms) <= 17), 'CO2');
  R['deriva-co2'] = co2 != null && (Math.abs(co2 - BASE.co2Mediodia) <= F.derivaCo2Ppm || Math.abs(co2 - RED_CO2) <= F.derivaCo2Ppm);
  const conH2o = en(24).filter((f) => [f.H2O, f.TA, f.RH, f.PA].every(fin));
  R['deriva-h2o'] = conH2o.length >= 24 && Math.abs(mediana(conH2o.map((f) => (f.H2O - tetens(f.TA, f.RH, f.PA)) / tetens(f.TA, f.RH, f.PA)))) * 100 <= F.derivaH2oPct;
  R['sonico-ciego'] = u2.length >= 3 && seco3 && medDe(u2, 'DESCARTES_SONIC_FRAC') != null && medDe(u2, 'DESCARTES_SONIC_FRAC') <= F.sonicoUrgente;
  R['sonico-descartes'] = secas(6).length >= 8 && medDe(secas(6), 'DESCARTES_SONIC_FRAC') != null && medDe(secas(6), 'DESCARTES_SONIC_FRAC') <= F.sonicoVisita;
  const ang = en(6).filter((f) => fin(f.W_MEAN) && fin(f.WS) && f.WS >= F.wsMinInclinacion).map((f) => Math.atan2(f.W_MEAN, f.WS) * 180 / Math.PI);
  R['torre-inclinada'] = ang.length >= 4 && Math.abs(mediana(ang) - BASE.inclinacionDeg) <= F.inclinacionDeg;
  // batería: la tensión VOLVIÓ (la última y el mínimo de un día entero); nada de proyecciones
  const v24 = en(24).map((f) => f.V_BAT).filter(fin);
  R.bateria = fin(ult.V_BAT) && ult.V_BAT >= F.bateriaCierreV && v24.length >= 12 && v24.every((v) => v >= F.bateriaCierreMinV);
  const sol = [...dias.entries()].filter(([d]) => d >= diaDe(ahoraMs - 72 * H)).map(([, fs]) => fs.filter((f) => f.ms > ahoraMs - 72 * H && f.ms <= ahoraMs))
    .filter((fs) => { const s = fs.filter((f) => (f.SW_IN || 0) > 50); return s.length >= 12 && mediana(s.map((f) => f.SW_IN)) > F.diaSoleadoSw; });
  R['carga-solar'] = sol.length > 0 && Math.max(...sol[sol.length - 1].map((f) => (fin(f.I_CARGA) ? f.I_CARGA : 0))) >= F.cargaRelativaMin * BASE.cargaMax;
  R['gabinete-agua'] = u2.length >= 3 && medDe(u2, 'RH_GABINETE') != null && medDe(u2, 'RH_GABINETE') <= F.gabineteAguaRh;
  R['gabinete-humedo'] = en(24).length >= 24 && medDe(en(24), 'RH_GABINETE') != null && medDe(en(24), 'RH_GABINETE') <= F.gabineteHumedoRh;
  const tg = en(24).map((f) => f.T_GABINETE).filter(fin);
  R['gabinete-calor'] = tg.length >= 24 && tg.every((t) => t <= F.gabineteCalorC);
  const d = latido && fin(latido.deriva_s) && latMs != null && ahoraMs - latMs < 6 * H ? latido.deriva_s : ult.DERIVA_RELOJ_S;
  R.reloj = fin(d) && Math.abs(d) <= F.relojUrgenteS;
  R['reloj-deriva'] = fin(d) && Math.abs(d) <= F.relojVisitaS;
  for (const v of ['WS', 'CO2', 'H2O', 'H', 'LE', 'FC', 'USTAR', 'TA', 'RH', 'PA']) {
    const ok = []; for (let k = 0; k < F.clavadaFilas; k++) ok.push(m.get(ult.ms - k * MEDIA));
    R['clavada-' + v] = ok.every((f) => f && fin(f[v])) && ult.ms - (F.clavadaFilas - 1) * MEDIA > ahoraMs - (F.clavadaFilas / 2 + 1) * H
      && ok.some((f) => f[v] !== ok[0][v]) && (v !== 'RH' || ok.every((f) => f.RH < 99.5));
  }
  // ruido: 6 tríos SEGUIDOS sin salto en las últimas 12 h (preguntando casillero por casillero)
  let limpio = false;
  for (const f of en(F.ruidoVentanaH)) {
    let ok = true;
    for (let k = 0; k < F.ruidoSaltos + 2 && ok; k++) { const g = m.get(f.ms - k * MEDIA); if (!g || !fin(g.TA) || g.ms <= ahoraMs - F.ruidoVentanaH * H) ok = false; }
    for (let k = 1; k <= F.ruidoSaltos && ok; k++) { const a = m.get(f.ms - (k + 1) * MEDIA).TA, b = m.get(f.ms - k * MEDIA).TA, cc = m.get(f.ms - (k - 1) * MEDIA).TA; if (Math.abs(b - (a + cc) / 2) > F.ruidoSaltoTa) ok = false; }
    if (ok) limpio = true;
  }
  R['ruido-TA'] = limpio;
  // cierre: el último día completo seco y los dos últimos días secos con el cierre en la banda normal
  const cierre = (fs) => { const c = fs.filter((f) => [f.H, f.LE, f.NETRAD, f.G].every(fin)); if (c.length < fs.length * 0.8) return null; const s = (k) => c.reduce((a, f) => a + f[k], 0); return (s('H') + s('LE')) / (s('NETRAD') - s('G')); };
  const secos = completos.filter(([, fs]) => fs.reduce((a, f) => a + (f.P || 0), 0) < 1);
  R['cierre-cae'] = secos.length >= 2 && ultimoDia && secos[secos.length - 1][0] === ultimoDia[0] && secos.slice(-2).every(([, fs]) => { const x = cierre(fs); return x != null && x >= FICHA_QC.cierre[0] && x <= FICHA_QC.cierre[1]; });
  const est = ultimoDia && c.estaciones.find((e) => e.dia === ultimoDia[0]);
  R['incoherente-ta'] = !!(est && fin(est.ta) && Math.abs(mediana(ultimoDia[1].map((f) => f.TA)) - est.ta) <= F.estacionTaC);
  R.pluviometro = !!(ultimoDia && ultimoDia[1].some((f) => fin(f.P) && f.P > 0));
  const s = [...c.satelite].reverse().find((x) => { const fs = dias.get(x.dia); return fs && fs.length >= 44 && x.dia < hoy && fs.filter((f) => fin(f.LE)).length >= 44 && x.et > 0.5; });
  if (s) { const fs = dias.get(s.dia).filter((f) => fin(f.LE)); const et = fs.reduce((a, f) => a + f.LE * 1800, 0) * 48 / fs.length / 2.45e6; R['incoherente-satelite'] = et / s.et >= FICHA.sateliteRango[0] && et / s.et <= FICHA.sateliteRango[1]; }
  else R['incoherente-satelite'] = false;
  return (codigo) => {
    if (codigo === 'callada' || codigo === 'perdida-datos') return R.comunicacion;
    if (codigo === 'bateria' || codigo === 'bateria-baja') return R.bateria;
    if (!(codigo in R)) throw new Error('el oráculo no conoce ' + codigo);
    return R[codigo];
  };
}
// ── el oráculo de DETECCIÓN (v8), para lo NO abierto: casos claros de la ficha, con margen; si dice «detecta», la ronda tiene
// que abrir la falla. Ingenuo: la proyección de la batería es la recta entre el primer y el último mínimo diario.
function detecta(c) {
  const { filas, ahoraMs, latido } = c, F = FICHA, out = new Set();
  const ult = filas[filas.length - 1];
  if (ahoraMs - ult.ms > 2 * H) return out;                  // callada: lo físico no se mira
  const en = (h) => filas.filter((f) => f.ms > ahoraMs - h * H && f.ms <= ahoraMs);
  const llovioAntes = (ms) => filas.some((f) => f.ms > ms - 3 * H && f.ms <= ms && (f.P || 0) > 0);
  const u2 = en(2), seco = !llovioAntes(ahoraMs);
  const medDe = (fs, col) => mediana(fs.map((f) => f[col]));
  if (fin(ult.V_BAT) && ult.V_BAT < 11.8) out.add('bateria');
  // la batería que cae: 4 ventanas de 24 h con mínimo bajando siempre, ~< 2 días al corte de 11,5 V, sin la tensión recuperada
  const mins = [];
  for (let k = 3; k >= 0; k--) { const v = filas.filter((f) => f.ms > ult.ms - (k + 1) * DIA && f.ms <= ult.ms - k * DIA).map((f) => f.V_BAT).filter(fin); if (v.length >= 40) mins.push(Math.min(...v)); }
  // (v10) la caída que se ACELERA: los 3 últimos mínimos bajan ≥ 0,06 V cada día y, a ese ritmo, ~< 2 días al corte
  const ult3 = []; for (let k = 2; k >= 0; k--) { const v = filas.filter((f) => f.ms > ult.ms - (k + 1) * DIA && f.ms <= ult.ms - k * DIA).map((f) => f.V_BAT).filter(fin); ult3.push(v.length >= 40 ? Math.min(...v) : null); }
  const v24 = en(24).map((f) => f.V_BAT).filter(fin);
  const recuperada = fin(ult.V_BAT) && ult.V_BAT >= F.bateriaCierreV && v24.length >= 12 && v24.every((v) => v >= F.bateriaCierreMinV);
  // (v9) también con UNA meseta (un día igual al anterior): la caída sigue siendo caída
  const mesetas = mins.filter((m, i) => i && m === mins[i - 1]).length;
  if (mins.length === 4 && mesetas <= 1 && mins.every((m, i) => !i || m === mins[i - 1] || m < mins[i - 1] - 0.06) && !recuperada) {
    const pend = (mins[0] - mins[3]) / 3;
    if ((mins[3] - 11.5) / pend < 2) out.add('bateria-proyeccion');
  }
  if (ult3.every((m) => m != null) && ult3[1] < ult3[0] - 0.06 && ult3[2] < ult3[1] - 0.06 && !recuperada && (ult3[2] - 11.5) / ((ult3[0] - ult3[2]) / 2) < 2) out.add('bateria-acelera');
  if (u2.length >= 3 && medDe(u2, 'RH_GABINETE') > F.gabineteAguaRh) out.add('gabinete-agua');
  if (u2.length >= 3 && seco && medDe(u2, 'DESCARTES_SONIC_FRAC') > F.sonicoUrgente) out.add('sonico-ciego');
  if (u2.length >= 3 && seco && medDe(u2, 'SIGNAL_IRGA') < F.senalCiegoPct) out.add('analizador-ciego');
  const latMs = latido && latido.recibido ? Date.parse(latido.recibido) : null;
  const d = latido && fin(latido.deriva_s) && latMs != null && ahoraMs - latMs < 6 * H ? latido.deriva_s : ult.DERIVA_RELOJ_S;
  if (fin(d) && Math.abs(d) > F.relojUrgenteS) out.add('reloj');
  const m = new Map(filas.map((f) => [f.ms, f])), ocho = [];
  for (let k = 0; k < F.clavadaFilas; k++) ocho.push(m.get(ult.ms - k * MEDIA));
  if (ocho.every((f) => f && fin(f.CO2) && f.CO2 === ocho[0].CO2) && ult.ms - (F.clavadaFilas - 1) * MEDIA > ahoraMs - (F.clavadaFilas / 2 + 1) * H) out.add('clavada-CO2');
  return out;
}

const familia = (c) => (c === 'callada' || c === 'perdida-datos' ? 'comunicacion' : c.startsWith('clavada-') ? 'clavada' : c.startsWith('bateria') ? 'bateria' : c.startsWith('reloj') ? 'reloj'
  : c.startsWith('gabinete') ? 'gabinete' : c.startsWith('sonico') || c === 'torre-inclinada' ? 'sonico' : ['analizador-ciego', 'lente-sucia', 'banderas-analizador', 'deriva-co2', 'deriva-h2o'].includes(c) ? 'analizador' : c);

function caso(rnd) {
  const dias = 3 + Math.floor(rnd() * 7);
  const finS = T0 + dias * DIA;
  const pHueco = rnd() < 0.5 ? rnd() * 0.12 : 0, pNulo = rnd() * 0.2, pLluvia = rnd() < 0.4 ? rnd() * 0.04 : 0;
  const esc = { sonico: rnd() < 0.2, gabinete: rnd() < 0.2, lente: rnd() < 0.2, banderas: rnd() < 0.2, rhSat: rnd() < 0.12, lluviaAyer: rnd() < 0.25, soloP: rnd() < 0.3, clavar: rnd() < 0.12,
    ruido: rnd() < 0.2, cierreMalo: rnd() < 0.15, calor: rnd() < 0.1 };
  const bat = rnd() < 0.7 ? ['cae', 'estable', 'recupera', 'recien', 'breve', 'meseta', 'acelera', 'alterno', 'incompleta'][Math.floor(rnd() * 9)] : null;
  const diaMeseta = 1 + Math.floor(rnd() * 3);       // (v9) qué día repite el mínimo del anterior
  const caida = 0.05 + rnd() * 0.3, finV = 11.65 + rnd() * 0.65;
  // (v11) la última ventana de 24 h incompleta: sólo quedan las nInc lecturas más recientes de V_BAT, todas en ultInc (que
  // puede estar por encima del mínimo viejo, una recuperación, o por debajo, la caída que sigue)
  const nInc = 1 + Math.floor(rnd() * 11), ultInc = rnd() < 0.5 ? 12.2 + rnd() * 0.5 : finV + 0.1 - rnd() * 0.4;
  const filas = serieSana(dias, T0, (f, t) => {
    if (esc.sonico && t > finS - 6 * H) f.DESCARTES_SONIC_FRAC = t > finS - 2 * H && rnd() < 0.8 ? 0.9 : 0.3;
    if (esc.gabinete && t > finS - 24 * H) f.RH_GABINETE = t > finS - 2 * H && rnd() < 0.8 ? 95 : 70;
    if (esc.lente && t > finS - 24 * H) f.SIGNAL_IRGA = t > finS - 2 * H && rnd() < 0.8 ? 30 : 70;
    if (esc.banderas && t > finS - 6 * H) f.DIAG_IRGA_FRAC = t > finS - 2 * H && rnd() < 0.8 ? 0.8 : 0.3;
    if (esc.calor && t > finS - 24 * H && rnd() < 0.2) f.T_GABINETE = 55;
    if (bat === 'cae') f.V_BAT = finV + caida * (finS - t) / DIA;
    if (bat === 'estable') f.V_BAT = Math.max(finV, finV + caida * (finS - 2 * DIA - t) / DIA);
    if (bat === 'recupera') f.V_BAT = t > finS - 26 * H ? 12.6 : finV + caida * (finS - t) / DIA;
    if (bat === 'recien') f.V_BAT = t > finS - (1 + rnd() * 2) * H ? 12.6 : finV + caida * (finS - t) / DIA;
    if (bat === 'acelera') { const d = Math.floor((finS - t) / DIA); f.V_BAT = finV + 0.05 + 1.5 * caida * Math.min(d, 2); f.I_CARGA = 0; }   // (v10) meseta y después cae
    if (bat === 'alterno') { const d = Math.floor((finS - t) / DIA); f.V_BAT = d % 2 ? null : finV + 0.1 + caida * d; f.I_CARGA = 0; }       // (v10) un día sí y otro no sin V_BAT
    if (bat === 'incompleta') { const d = Math.floor((finS - t) / DIA); f.V_BAT = d >= 1 ? finV + 0.1 + caida * (d - 1) : t > finS - nInc * MEDIA ? ultInc : null; f.I_CARGA = 0; }
    if (bat === 'meseta') { const d = Math.floor((finS - t) / DIA); f.V_BAT = finV + 0.15 + caida * (d >= diaMeseta ? d - 1 : d); f.I_CARGA = 0; }
    if (bat === 'breve') f.V_BAT = t > finS - H ? finV + 0.05 : finV + caida * (finS - t) / DIA;     // (v8) carga breve con la batería cayendo
    if (bat === 'breve' && t > finS - H) f.I_CARGA = 6;
    if (bat && !['recupera', 'breve', 'meseta', 'acelera', 'alterno', 'incompleta'].includes(bat)) f.I_CARGA = t > finS - 2 * H && rnd() < 0.5 ? 6 : 0;
    if (bat === 'breve' && t <= finS - H) f.I_CARGA = 0;
    if (esc.rhSat && t > finS - 5 * H) f.RH = 100;
    if (esc.clavar && t > finS - 5 * H) f.CO2 = 401.5;
    if (esc.ruido && t > finS - 12 * H && rnd() < 0.7) f.TA += Math.round(t / MEDIA) % 2 ? 5 : -5;
    if (esc.cierreMalo && t > finS - 2 * DIA) f.LE = (f.LE || 0) * 0.3;
    if (esc.lluviaAyer && t > finS - DIA && t <= finS - DIA + 3 * H) f.P = 1;
    if (rnd() < pLluvia) f.P = rnd() * 4;
    for (const c of ['DESCARTES_SONIC_FRAC', 'RH_GABINETE', 'SIGNAL_IRGA', 'DIAG_IRGA_FRAC', 'V_BAT', 'I_CARGA', 'T_GABINETE', 'TA', 'CO2', 'LE', 'WS', 'W_MEAN', 'H2O', 'RH', 'H', 'NETRAD', 'G', 'DERIVA_RELOJ_S'])
      if (rnd() < pNulo * 0.25) f[c] = rnd() < 0.5 ? null : NaN;
  }).filter(() => rnd() >= pHueco).map((f) => (esc.soloP && rnd() < 0.02 ? { ms: f.ms, TIMESTAMP_START: f.TIMESTAMP_START, TIMESTAMP_END: f.TIMESTAMP_END, P: rnd() < 0.5 ? 2 : 0 } : f));
  if (filas.length < 2) return null;
  const ultimo = filas[filas.length - 1].ms;
  const calla = rnd() < 0.2;
  const ahoraMs = ultimo + (calla ? (2.5 + rnd() * 30) * H : 5 * 60e3);
  const tl = rnd();
  const latido = tl < 0.12 ? null : tl < 0.25 ? { error: 'no se pudo leer latido.json' }
    : { recibido: new Date(ahoraMs - (tl < 0.7 ? 10 * 60e3 : (1.5 + rnd() * 10) * H)).toISOString(), deriva_s: [0, 0, 3, 10, 100, NaN][Math.floor(rnd() * 6)] };
  const abiertas = CODIGOS.filter(() => rnd() < 0.4);
  const satelite = rnd() < 0.5 ? [1, 2, 3, 4].map((k) => ({ dia: diaDe(ultimo - k * DIA), et: 0.6 + rnd() * 8 })) : [];
  const estaciones = rnd() < 0.6 ? [1, 2].map((k) => ({ dia: diaDe(ultimo - k * DIA), ta: 17 + rnd() * 10, p: rnd() < 0.3 ? 10 : 0 })) : [];
  return { filas, abiertas, ahoraMs, latido, satelite, estaciones, bat };
}

test(`PROPIEDAD: ${CASOS} rondas al azar (semilla ${SEMILLA}): nunca se cierra un incidente si el oráculo de recuperación da falso, y nunca deja de abrirse lo que el oráculo de detección detecta`, () => {
  const rnd = azar(SEMILLA);
  const FAMILIAS = ['comunicacion', 'analizador', 'sonico', 'bateria', 'carga-solar', 'gabinete', 'reloj', 'clavada', 'ruido-TA', 'cierre-cae', 'incoherente-ta', 'pluviometro', 'incoherente-satelite'];
  const vistos = { cerradas: Object.fromEntries(FAMILIAS.map((f) => [f, 0])), retenidas: Object.fromEntries(FAMILIAS.map((f) => [f, 0])),
    bateriaEstable: 0, bateriaRecien: 0, latidoIlegible: 0, satDetectado: 0,
    abre: { bateria: 0, 'bateria-proyeccion': 0, 'bateria-acelera': 0, 'gabinete-agua': 0, 'sonico-ciego': 0, 'analizador-ciego': 0, reloj: 0, 'clavada-CO2': 0 }, abreBreve: 0, abreMeseta: 0, alternoUrgente: 0, alternoNo: 0, incompletaUrgente: 0, incompletaNo: 0 };
  for (let n = 0; n < CASOS; n++) {
    const c = caso(rnd);
    if (!c) continue;
    const r = evaluarTorre({ filas: c.filas, ahoraMs: c.ahoraMs, base: BASE, red: { co2Mediodia: RED_CO2 }, abiertas: c.abiertas, latido: c.latido, estaciones: c.estaciones, satelite: c.satelite });
    const det = new Set(r.fallas.map((f) => f.codigo));
    const recupera = oraculo(c);
    for (const x of c.abiertas) {
      if (det.has(x)) continue;
      const cierra = r.evaluadas.includes(x);
      const ok = recupera(x);
      assert.ok(!cierra || ok, `caso ${n}: ${x} se cierra y el oráculo de recuperación da falso`);
      if (cierra) vistos.cerradas[familia(x)]++;
      else if (!ok) {
        vistos.retenidas[familia(x)]++;
        if (x === 'bateria' && c.bat === 'estable') vistos.bateriaEstable++;
        if (x === 'bateria' && c.bat === 'recien') vistos.bateriaRecien++;
        if ((x === 'callada' || x === 'perdida-datos') && c.latido && c.latido.error) vistos.latidoIlegible++;
      }
    }
    // (v8) lo NO abierto: nunca deja de abrirse una falla que el oráculo de detección detecta
    // (v10) un día sí y otro no sin V_BAT: la urgencia sale si y sólo si, con el DÍA REAL de cada mínimo, llega al corte en
    // menos de 3 días (con margen: < 2,5 debe salir, > 3,5 no debe salir)
    // (v11) idem con la ÚLTIMA ventana incompleta: la pendiente sale de las ventanas completas y se proyecta desde el mínimo
    // de TODAS las lecturas de las últimas 24 h (nunca desde un mínimo viejo)
    if ((c.bat === 'alterno' || c.bat === 'incompleta') && !c.abiertas.includes('bateria') && c.ahoraMs - c.filas[c.filas.length - 1].ms <= 2 * H) {
      const u = c.filas[c.filas.length - 1], pts = [];
      for (let k = 4; k >= 0; k--) { const v = c.filas.filter((f) => f.ms > u.ms - (k + 1) * DIA && f.ms <= u.ms - k * DIA).map((f) => f.V_BAT).filter(fin); if (v.length >= 12) pts.push([4 - k, Math.min(...v)]); }
      const rec = c.filas.filter((f) => f.ms > u.ms - DIA).map((f) => f.V_BAT).filter(fin), partida = rec.length ? Math.min(...rec) : null;
      if (pts.length >= 3 && partida != null && partida >= 11.8 && fin(u.V_BAT) && u.V_BAT >= 11.8) {
        const [x0, y0] = pts[0], [x1, y1] = pts[pts.length - 1], m = (y1 - y0) / (x1 - x0), dias = m < 0 ? (partida - 11.5) / -m : Infinity;
        const urg = r.fallas.some((f) => f.codigo === 'bateria');
        const que = c.bat === 'alterno' ? 'un día sí y otro no' : `última ventana con ${rec.length} lecturas`;
        if (dias < 2.5) { assert.ok(urg, `caso ${n}: ${que}, ${dias.toFixed(2)} días al corte desde ${partida.toFixed(2)} V y sin urgencia`); vistos[c.bat + 'Urgente']++; }
        if (dias > 3.5 && m > -0.4) { assert.ok(!urg, `caso ${n}: ${que}, ${dias.toFixed(2)} días al corte desde ${partida.toFixed(2)} V y sale urgencia`); vistos[c.bat + 'No']++; }
      }
    }
    for (const x of detecta(c)) {
      const codigo = x === 'bateria-proyeccion' || x === 'bateria-acelera' ? 'bateria' : x;
      if (c.abiertas.includes(codigo)) continue;
      assert.ok(det.has(codigo), `caso ${n}: el oráculo detecta ${x} y la ronda no la abre`);
      vistos.abre[x]++;
      if (x === 'bateria-proyeccion' && c.bat === 'breve') vistos.abreBreve++;
      if (x === 'bateria-proyeccion' && c.bat === 'meseta') vistos.abreMeseta++;
    }
    // I4: los días que usó la comparación con el satélite tienen el LE entero
    const sat = r.fallas.find((f) => f.codigo === 'incoherente-satelite');
    if (sat) {
      vistos.satDetectado++;
      for (const ev of sat.evidencia) { const dia = ev.slice(0, 10); const fs = c.filas.filter((f) => diaDe(f.ms) === dia); assert.ok(fs.filter((f) => fin(f.LE)).length >= 44, `caso ${n}: el satélite usó ${dia} con LE faltante`); }
    }
  }
  const ceros = [...Object.entries(vistos.cerradas).filter(([, v]) => !v).map(([k]) => 'cierre de ' + k), ...Object.entries(vistos.retenidas).filter(([, v]) => !v).map(([k]) => 'retención de ' + k),
    ...Object.entries(vistos.abre).filter(([, v]) => !v).map(([k]) => 'apertura de ' + k), ...(vistos.abreBreve ? [] : ['apertura con carga breve']), ...(vistos.abreMeseta ? [] : ['apertura con meseta']), ...(vistos.alternoUrgente ? [] : ['urgencia con días faltantes']), ...(vistos.alternoNo ? [] : ['sin urgencia falsa con días faltantes']), ...(vistos.incompletaUrgente ? [] : ['urgencia con la última ventana incompleta']), ...(vistos.incompletaNo ? [] : ['sin urgencia falsa con la última ventana incompleta']),
    ...['bateriaEstable', 'bateriaRecien', 'latidoIlegible', 'satDetectado'].filter((k) => !vistos[k])];
  assert.deepEqual(ceros, [], `ramas sin ejercitar: ${JSON.stringify(vistos)}`);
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
    if (fin(f.SIGNAL_IRGA) && f.SIGNAL_IRGA < FICHA_QC.senalMinPct) continue;
    if (Object.entries(FICHA_QC.rango).some(([v, [a, b]]) => (v === 'LE' || v === 'USTAR') && fin(f[v]) && (f[v] < a || f[v] > b))) continue;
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
