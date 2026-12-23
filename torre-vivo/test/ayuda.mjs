// Ayudas comunes de los tests de torre-vivo (sin red, todo en una carpeta temporal).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { almacenCarpetaConSubida } from '../lib/almacen.mjs';
import { nombreVariable, armarToken } from '../lib/credenciales.mjs';

// tokens de PRUEBA con el formato del generador (lib/credenciales.mjs armarToken), fijos para los tests: no son de ninguna torre real
export const TOKENS = { 'torre-a': armarToken(crypto.createHash('sha256').update('prueba-torre-a').digest()), 'torre-b': armarToken(crypto.createHash('sha256').update('prueba-torre-b').digest()) };
export const hex = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function entorno(config = {}) {
  const env = { TORRES_CONFIG: JSON.stringify({ 'torre-a': { alta: '2018-11-30T00:00:00Z', ...config['torre-a'] }, 'torre-b': { alta: '2018-11-30T00:00:00Z', ...config['torre-b'] } }) };
  for (const [t, tok] of Object.entries(TOKENS)) env[nombreVariable(t)] = hex(tok);
  return env;
}

export function carpeta(prefijo = 'torre-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefijo));
  return { dir: d, almacen: almacenCarpetaConSubida(d), borrar: () => fs.rmSync(d, { recursive: true, force: true }) };
}

export const cab = (torre, extra = {}) => ({ 'x-torre': torre, authorization: 'Bearer ' + TOKENS[torre], ...extra });

/** Una fila de resumen sana (los diagnósticos en valores normales). */
export function filaSana(finMs, extra = {}) {
  const s = (ms) => new Date(ms).toISOString().replace(/[-:T]/g, '').slice(0, 12);
  return { TIMESTAMP_START: s(finMs - 1800e3), TIMESTAMP_END: s(finMs), FC: -5, LE: 150, H: 80, USTAR: 0.35, WS: 3, WD: 90, W_MEAN: 0.02,
    FC_SSITC_TEST: 0, TA: 24, RH: 60, PA: 100.5, P: 0, SW_IN: 600, NETRAD: 400, G: 40, CO2: 410, H2O: 18, SIGNAL_IRGA: 96, DIAG_IRGA_FRAC: 0,
    DESCARTES_SONIC_FRAC: 0, V_BAT: 13.2, I_CARGA: 2, T_GABINETE: 30, RH_GABINETE: 30, DERIVA_RELOJ_S: 0, ...extra };
}

/** Días de medias horas sanas con ciclo diario (la misma serie de fallas.test.mjs), con un `mod(f, ms)` opcional. */
export function serieSana(dias, desde, mod = null) {
  const H = 3600e3, DIA = 24 * H;
  const h2o = (ta, rh, pa) => 1000 * (0.6108 * Math.exp(17.27 * ta / (ta + 237.3)) * rh / 100) / pa;
  const out = [];
  for (let t = desde + 1800e3; t <= desde + dias * DIA; t += 1800e3) {
    const hl = ((t - 3 * H) % DIA) / H;
    const sol = Math.max(0, Math.sin((hl - 6) / 14 * Math.PI));
    const ta = 22 + 6 * Math.sin((hl - 9) / 24 * 2 * Math.PI) + 0.01 * Math.sin(t / 1e6), rh = 70 - 25 * sol + 0.1 * Math.cos(t / 1e6);
    const f = filaSana(t, { SW_IN: 900 * sol, NETRAD: 650 * sol - 40, G: 0.1 * (650 * sol - 40), H: 180 * sol + Math.sin(t / 9e5), LE: 330 * sol + 5 + Math.cos(t / 8e5),
      FC: -20 * sol + 3 + 0.1 * Math.sin(t / 7e5), USTAR: 0.2 + 0.3 * sol + 0.01 * Math.sin(t / 6e5), WS: 2 + 3 * sol + 0.1 * Math.sin(t / 5e5), W_MEAN: (2 + 3 * sol) * Math.tan(0.5 * Math.PI / 180),
      TA: ta, RH: rh, PA: 100.5 + 0.01 * Math.sin(t / 4e6), CO2: 405 - 10 * sol + 0.2 * Math.sin(t / 3e5), H2O: h2o(ta, rh, 100.5),
      I_CARGA: 6 * sol, V_BAT: 12.6 + (sol > 0.1 ? 0.6 : 0) + 0.01 * Math.sin(t / 2e6), SIGNAL_IRGA: 96 + 0.5 * Math.sin(t / 1e6) });
    f.ms = t;
    if (mod) mod(f, t);
    out.push(f);
  }
  return out;
}
