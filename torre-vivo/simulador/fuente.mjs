// HN AGRO · torre en vivo · simulador · LA FUENTE: de dónde sale lo que «mide» la torre simulada. USO INTERNO.
// · REAL: los SEMIHORARIOS de AmeriFlux FLUXNET de AR-CCa (AMF_AR-CCa_FLUXNET_FLUXMET_HH_2012-2020_v1.3_r1.csv, CC-BY-4.0;
//   el archivo NO va al repo: se pasa la ruta). Se usan H, LE, NEE (como FC), u*, viento, TA, RH, PA, lluvia, SW_IN y CO2,
//   con los valores rellenados del producto (_F_MDS / _F) para que la torre SANA no tenga huecos propios.
//   El producto no trae radiación neta ni flujo de suelo: Rn y G son SINTÉTICOS (Rn = 0,8·SW_IN + LW_IN − εσT⁴, G = 0,1·Rn)
//   y H2O sale de TA, RH y PA. La hora de AmeriFlux es la local estándar (UTC−3): se pasa a UTC.
// · SINTÉTICA (sin el archivo): un día tipo de verano con perfil diurno; sólo para los tests.
// Los diagnósticos (señal, banderas, batería, gabinete, reloj) son siempre sintéticos: el producto público no los trae.
import fs from 'node:fs';
import { sello, MEDIA, H } from '../lib/formato.mjs';
import { h2oDeEstacion } from '../lib/fallas.mjs';

const SIGMA = 5.670e-8;
const ok = (x) => x != null && Number.isFinite(x) && x !== -9999;
const desdeAmeriflux = (s) => Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12)) + 3 * H;

/** Lee los semihorarios reales entre dos fechas UTC. → [{ ms (fin), FC, LE, H, USTAR, WS, WD, TA, RH, PA, P, SW_IN, NETRAD, G, CO2, H2O }] */
export function leerAmeriflux(ruta, desdeMs, hastaMs) {
  const txt = fs.readFileSync(ruta, 'utf8');
  const lineas = txt.split(/\r?\n/);
  const cols = lineas[0].split(',');
  const i = (n) => { const k = cols.indexOf(n); if (k < 0) throw new Error('falta la columna ' + n); return k; };
  const I = { fin: i('TIMESTAMP_END'), TA: i('TA_F'), SW: i('SW_IN_F'), SWera: i('SW_IN_ERA'), SWpot: i('SW_IN_POT'), NEEqc: i('NEE_VUT_REF_QC'), LEqc: i('LE_F_MDS_QC'), Hqc: i('H_F_MDS_QC'), LW: i('LW_IN_F'), PA: i('PA_F'), P: i('P_F'), WS: i('WS_F'), WSm: i('WS'), WD: i('WD'), US: i('USTAR'),
    RH: i('RH'), CO2: i('CO2_F_MDS'), LE: i('LE_F_MDS'), H: i('H_F_MDS'), NEE: i('NEE_VUT_REF'), VPD: i('VPD_F'),
    TAqc: i('TA_F_QC'), VPDqc: i('VPD_F_QC'), PAqc: i('PA_F_QC'), WSqc: i('WS_F_QC'), CO2qc: i('CO2_F_MDS_QC'), TAera: i('TA_ERA'), VPDera: i('VPD_ERA'), PAera: i('PA_ERA'), WSera: i('WS_ERA') };
  const out = [];
  let ant = null;
  for (let k = 1; k < lineas.length; k++) {
    const v = lineas[k].split(',');
    if (v.length < cols.length) continue;
    const fin = desdeAmeriflux(v[I.fin]);
    if (fin <= desdeMs || fin > hastaMs) continue;
    const n = (j) => { const x = Number(v[j]); return ok(x) ? x : null; };
    // la meteorología RELLENADA del producto (QC > 0) viene en tramos constantes: ahí se usa la de ERA5 del mismo archivo
    const met = (j, jqc, jera) => ((n(jqc) || 0) > 0 && n(jera) != null ? n(jera) : n(j));
    const ta = met(I.TA, I.TAqc, I.TAera), lw = n(I.LW), vpd = met(I.VPD, I.VPDqc, I.VPDera);
    // en dic-2018 el SW_IN_F del producto viene en 0 de día con QC 0 (sensor caído sin marcar): ahí se usa SW_IN_ERA
    let sw = n(I.SW);
    if ((sw == null || sw === 0) && (n(I.SWpot) || 0) > 50) sw = n(I.SWera);
    // un valor RELLENADO por el producto (QC > 0) no es una medición: lleva un ruido de ±1 % para no parecer un sensor clavado
    const med = (j, jqc) => { const x = n(j); return x != null && (n(jqc) || 0) > 0 ? x * (1 + 0.01 * Math.sin(fin / 7.7e5)) + 0.05 * Math.sin(fin / 2.3e6) : x; };
    let rh = n(I.RH);
    if (rh == null && ta != null && vpd != null) { const es = 0.6108 * Math.exp(17.27 * ta / (ta + 237.3)); rh = Math.max(5, Math.min(100, 100 * (1 - vpd / 10 / es))); }
    const rn = sw != null && lw != null && ta != null ? 0.8 * sw + lw - 0.98 * SIGMA * (ta + 273.15) ** 4 : null;
    const ws = n(I.WSm) ?? met(I.WS, I.WSqc, I.WSera);
    const f = { ms: fin, FC: med(I.NEE, I.NEEqc), LE: med(I.LE, I.LEqc), H: med(I.H, I.Hqc), USTAR: n(I.US) ?? (ws != null ? 0.1 * ws : null), WS: ws, WD: n(I.WD) ?? (ant ? ant.WD : 0), TA: ta, RH: rh,
      PA: met(I.PA, I.PAqc, I.PAera), P: n(I.P) ?? 0, SW_IN: sw, NETRAD: rn, G: rn != null ? 0.1 * rn : null, CO2: med(I.CO2, I.CO2qc) };
    if (f.USTAR == null) f.USTAR = 0.2;
    f.H2O = f.TA != null && f.RH != null && f.PA != null ? h2oDeEstacion(f.TA, f.RH, f.PA) : null;
    out.push(f); ant = f;
  }
  // relleno mínimo de huecos de una media hora (persistencia), para que la serie sea continua
  const res = [];
  for (let t = Math.ceil((desdeMs + 1) / MEDIA) * MEDIA, j = 0, prev = null; t <= hastaMs; t += MEDIA) {
    while (j < out.length && out[j].ms < t) j++;
    const f = j < out.length && out[j].ms === t ? out[j] : prev ? { ...prev, ms: t, P: 0 } : null;
    if (f) { res.push(f); prev = f; }
  }
  return res;
}

/** Una serie sintética de verano (para los tests, sin el archivo real). */
export function sintetica(desdeMs, hastaMs) {
  const out = [];
  for (let t = Math.ceil((desdeMs + 1) / MEDIA) * MEDIA; t <= hastaMs; t += MEDIA) {
    const hl = ((t - 3 * H) % (24 * H)) / H - 0.25;            // hora local del medio del período
    const dia = Math.floor(t / (24 * H));
    const nube = 0.75 + 0.25 * Math.sin(dia * 1.7);
    const sol = Math.max(0, Math.sin((hl - 6) / 14 * Math.PI)) * nube;
    const sw = 1000 * sol, ta = 22 + 8 * Math.sin((hl - 9) / 24 * 2 * Math.PI), rh = 70 - 25 * sol;
    const rn = 0.8 * sw + 380 - 0.98 * SIGMA * (ta + 273.15) ** 4;
    const pa = 100.6;
    const z = (k) => Math.sin(t / 1e5 * (k + 1.37)) * Math.cos(t / 3.3e6 * (k + 0.71));     // ruido determinístico (sin valores clavados)
    out.push({ ms: t, FC: (sol > 0 ? -25 * sol : 4) + 0.5 * z(1), LE: Math.max(5, 0.55 * rn) + 3 * z(2), H: 0.25 * rn + 2 * z(3), USTAR: 0.15 + 0.35 * sol + 0.05 * Math.abs(Math.sin(t / 7e6)), WS: 2 + 3 * sol + Math.abs(Math.sin(t / 5e6)),
      WD: (90 + 60 * Math.sin(t / 4e7) + 360) % 360, TA: ta + 0.1 * z(4), RH: rh + 0.5 * z(5), PA: pa + 0.05 * z(6), P: (dia % 7 === 3 && hl > 16 && hl < 18) ? 2 : 0, SW_IN: sw, NETRAD: rn, G: 0.1 * rn,
      CO2: 405 - 12 * sol + 10 * (1 - sol) * (hl < 6 || hl > 20 ? 1 : 0) + 0.4 * z(7), H2O: h2oDeEstacion(ta, rh, pa) });
  }
  return out;
}

export const selloDe = sello;
