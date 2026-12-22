// Ayudas comunes de los tests de torre-vivo (sin red, todo en una carpeta temporal).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { almacenCarpetaConSubida } from '../lib/almacen.mjs';
import { nombreVariable } from '../lib/credenciales.mjs';

export const TOKENS = { 'torre-a': 'token-de-prueba-a-0123456789', 'torre-b': 'token-de-prueba-b-9876543210' };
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
