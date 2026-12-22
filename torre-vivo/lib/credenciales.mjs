// HN AGRO · torre en vivo · CREDENCIAL POR TORRE y configuración. USO INTERNO.
// Cada torre tiene SU token (lo genera el maker, va cargado en la torre). En el receptor NO está el token: está su sha256,
// en una variable con nombre por torre:  TORRE_<ID>_TOKEN_SHA256  (ID en mayúsculas, «-» → «_»). Así, aunque se filtre el
// entorno del receptor, no se puede hacer pasar por una torre. Un token sirve SÓLO para su torre: el de otra se rechaza.
// TORRES_CONFIG (variable, sin secretos; los ids reales NO van al repo): JSON { <id>: { alta: ISO, formato, columnas,
//   husoH, sectorAtras: [desde°, hasta°], memoriaDias } }.
import crypto from 'node:crypto';
import { ID_TORRE } from './formato.mjs';

export const nombreVariable = (id) => `TORRE_${String(id).toUpperCase().replace(/-/g, '_')}_TOKEN_SHA256`;
const hex = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

/**
 * → { ok: true, torre } | { ok: false, status: 401|403, motivo }
 *   401: sin credencial, o torre que no existe para el receptor;  403: credencial que no es la de ESA torre.
 */
export function verificar(headers, env) {
  const torre = String(headers['x-torre'] || '');
  const auth = String(headers.authorization || '');
  const m = /^Bearer\s+(\S{16,})$/.exec(auth);
  if (!ID_TORRE.test(torre)) return { ok: false, status: 401, motivo: 'falta x-torre o es inválido' };
  if (!m) return { ok: false, status: 401, motivo: 'falta la credencial' };
  const guardado = env[nombreVariable(torre)];
  if (!guardado || !/^[0-9a-f]{64}$/.test(guardado)) return { ok: false, status: 401, motivo: 'torre desconocida' };
  const a = Buffer.from(hex(m[1]), 'hex'), b = Buffer.from(guardado, 'hex');
  if (!crypto.timingSafeEqual(a, b)) return { ok: false, status: 403, motivo: 'la credencial no es de esta torre' };
  return { ok: true, torre };
}

/** La configuración de una torre (TORRES_CONFIG), con los valores por defecto. */
export function configDe(env, torre) {
  let todas = {};
  try { todas = env.TORRES_CONFIG ? JSON.parse(env.TORRES_CONFIG) : {}; } catch { todas = {}; }
  const c = todas[torre] || {};
  return { alta: c.alta || null, formato: c.formato || 'canonico', columnas: c.columnas || {}, husoH: c.husoH || 0, hora: c.hora,
    sectorAtras: Array.isArray(c.sectorAtras) ? c.sectorAtras : null, memoriaDias: c.memoriaDias || 30, crudo: c.crudo !== false };
}
export function torresDe(env) {
  try { return Object.keys(env.TORRES_CONFIG ? JSON.parse(env.TORRES_CONFIG) : {}).filter((t) => ID_TORRE.test(t)); } catch { return []; }
}
