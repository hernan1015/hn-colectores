// HN AGRO · torre en vivo · CREDENCIAL POR TORRE y configuración. USO INTERNO.
// Cada torre tiene SU token (lo genera el maker con `node torre-vivo/lib/credenciales.mjs nueva <id>`, va cargado en la
// torre). En el receptor NO está el token: está su sha256, en una variable con nombre por torre:  TORRE_<ID>_TOKEN_SHA256
// (ID en mayúsculas, «-» → «_»). Así, aunque se filtre el entorno del receptor, no se puede hacer pasar por una torre. Un
// token sirve SÓLO para su torre: el de otra se rechaza.
// ENTROPÍA MÍNIMA (revisión n3 de Codex, observación): el generador saca 32 bytes al azar (256 bits, base64url de 43
// caracteres). El receptor, además, rechaza un token DÉBIL aunque su sha esté cargado (tokenFuerte: 32 caracteres o más,
// al menos 12 distintos, ninguno más del 20 %, y sin tramos repetidos ni secuencias como «0123…» o «aaaa…»).
// TORRES_CONFIG (variable, sin secretos; los ids reales NO van al repo): JSON { <id>: { alta: ISO, formato, columnas,
//   husoH, sectorAtras: [desde°, hasta°], memoriaDias, crudo: bool, crudoHz, crudoSegundos (SÓLO el simulador) } }.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ID_TORRE } from './formato.mjs';

export const nombreVariable = (id) => `TORRE_${String(id).toUpperCase().replace(/-/g, '_')}_TOKEN_SHA256`;
const hex = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
export const TOKEN_MIN = 32;

/** Un token nuevo: 32 bytes al azar en base64url (43 caracteres, 256 bits). */
export const generarToken = () => crypto.randomBytes(32).toString('base64url');

/** ¿El token tiene entropía suficiente? Chequeo barato y verificable (no reemplaza generarlo al azar). */
export function tokenFuerte(t) {
  const s = String(t || '');
  if (s.length < TOKEN_MIN || !/^[\x21-\x7e]+$/.test(s)) return false;
  const cuenta = new Map();
  for (const ch of s) cuenta.set(ch, (cuenta.get(ch) || 0) + 1);
  if (cuenta.size < 12) return false;
  if (Math.max(...cuenta.values()) > 0.2 * s.length) return false;
  if (/(.{2,})\1\1/.test(s)) return false;                         // un tramo repetido 3 veces seguidas
  let sec = 1;                                                     // una escalera de 6 o más (0123456, abcdef)
  for (let i = 1; i < s.length; i++) { sec = Math.abs(s.charCodeAt(i) - s.charCodeAt(i - 1)) === 1 ? sec + 1 : 1; if (sec >= 6) return false; }
  return true;
}

/**
 * → { ok: true, torre } | { ok: false, status: 401|403, motivo }
 *   401: sin credencial, credencial débil, o torre que no existe para el receptor;  403: credencial que no es la de ESA torre.
 */
export function verificar(headers, env) {
  const torre = String(headers['x-torre'] || '');
  const auth = String(headers.authorization || '');
  const m = /^Bearer\s+(\S{1,256})$/.exec(auth);
  if (!ID_TORRE.test(torre)) return { ok: false, status: 401, motivo: 'falta x-torre o es inválido' };
  if (!m) return { ok: false, status: 401, motivo: 'falta la credencial' };
  const guardado = env[nombreVariable(torre)];
  if (!guardado || !/^[0-9a-f]{64}$/.test(guardado)) return { ok: false, status: 401, motivo: 'torre desconocida' };
  const a = Buffer.from(hex(m[1]), 'hex'), b = Buffer.from(guardado, 'hex');
  if (!crypto.timingSafeEqual(a, b)) return { ok: false, status: 403, motivo: 'la credencial no es de esta torre' };
  if (!tokenFuerte(m[1])) return { ok: false, status: 401, motivo: 'credencial débil: generar otra (node torre-vivo/lib/credenciales.mjs nueva <id>)' };
  return { ok: true, torre };
}

/** La configuración de una torre (TORRES_CONFIG), con los valores por defecto. */
export function configDe(env, torre) {
  let todas = {};
  try { todas = env.TORRES_CONFIG ? JSON.parse(env.TORRES_CONFIG) : {}; } catch { todas = {}; }
  const c = todas[torre] || {};
  return { alta: c.alta || null, visita: c.visita || null, formato: c.formato || 'canonico', columnas: c.columnas || {}, husoH: c.husoH || 0, hora: c.hora,
    sectorAtras: Array.isArray(c.sectorAtras) ? c.sectorAtras : null, memoriaDias: c.memoriaDias || 30, crudo: c.crudo !== false,
    crudoHz: Number(c.crudoHz) > 0 ? Number(c.crudoHz) : null, crudoSegundos: Number(c.crudoSegundos) > 0 ? Number(c.crudoSegundos) : 3600 };
}
export function torresDe(env) {
  try { return Object.keys(env.TORRES_CONFIG ? JSON.parse(env.TORRES_CONFIG) : {}).filter((t) => ID_TORRE.test(t)); } catch { return []; }
}

// node torre-vivo/lib/credenciales.mjs nueva <id>  → el token (para la torre) y la línea de la variable (para el receptor)
if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const [modo, id] = process.argv.slice(2);
  if (modo !== 'nueva' || !ID_TORRE.test(String(id || ''))) { console.error('uso: node torre-vivo/lib/credenciales.mjs nueva <id-de-torre>'); process.exit(1); }
  const t = generarToken();
  console.log(`token (cargarlo SÓLO en la torre ${id}; no se guarda en ningún lado):\n${t}\n\nvariable del receptor:\n${nombreVariable(id)}=${hex(t)}`);
}
