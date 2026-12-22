// HN AGRO · robot de avisos · LA MEMORIA (incidentes, intentos de arreglo, avisos mandados, resúmenes). USO INTERNO.
// Revisión n3 de Codex (bloqueante 3): la caché de Actions NO puede ser la única memoria. Ahora hay dos copias:
//   · PRINCIPAL: un JSON chico en R2, `robot-avisos/estado.json`, en el MISMO depósito PRIVADO de la ronda (R2_BUCKET, el
//     de los crudos de estaciones; no satchi-mapas, que es público). Se usan las credenciales R2_* que el robot ya tiene
//     (con ellas lee las marcas y levanta el freno `_cortes.json`): ningún secreto nuevo. Privado → puede llevar ids.
//     Se descartó una rama `estado-robot` del repo: hn-colectores es PÚBLICO y el estado lleva ids de estaciones clave.
//   · SECUNDARIA: la caché de Actions, CIFRADA (revisión n3 v2 de Codex, bloqueante 1): hn-colectores es PÚBLICO y un PR
//     desde un fork puede restaurar las cachés de la rama base, así que la copia en caché NO lleva nada legible. Va
//     `.robot-avisos-estado/estado.cifrado` con AES-256-GCM; la clave se DERIVA (HKDF, etiqueta propia) de
//     R2_SECRET_ACCESS_KEY, un secreto que ya está en la corrida y que un fork no ve: ningún secreto nuevo. GCM además
//     autentica: una copia tocada o cifrada con otra clave no se lee (cuenta como «no hay caché»). Sin clave, no hay caché.
//   Se usa la copia MÁS NUEVA (campo `guardado`): si una escritura a R2 falló, la caché la cubre, y al revés.
//   · Una marca por día del resumen mandado, `robot-avisos/resumen/<día>.json` (aparte del estado): si se pierde el
//     estado, el resumen del día no se repite.
// Si se pierden las dos copias: `origen: 'perdido'` → la vuelta lo dice UNA vez («estado perdido, reconstruyo») y sigue.
// Si R2 no se pudo LEER (error, no «no está») y no hay caché: `origen: 'ilegible'` → además, esa vuelta no arregla nada
// (no se sabe cuántos intentos van: el tope tiene que sobrevivir).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const CLAVE_R2 = 'robot-avisos/estado.json';
export const ARCHIVO_CACHE = 'estado.cifrado';
export const claveResumen = (dia) => `robot-avisos/resumen/${dia}.json`;

const valido = (e) => !!(e && typeof e === 'object' && e.v === 2 && e.incidentes && typeof e.incidentes === 'object');
const ms = (e) => { const t = Date.parse(e && e.guardado); return Number.isFinite(t) ? t : 0; };

/** La clave de la caché (32 bytes), derivada de un secreto que ya existe (R2_SECRET_ACCESS_KEY). null sin secreto. */
export function claveDeCache(secreto) {
  if (!secreto) return null;
  return Buffer.from(crypto.hkdfSync('sha256', String(secreto), 'hn-colectores/robot-avisos', 'cache-de-actions/v1', 32));
}
export function cifrar(txt, clave) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', clave, iv);
  const d = Buffer.concat([c.update(txt, 'utf8'), c.final()]);
  return JSON.stringify({ v: 1, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), d: d.toString('base64') });
}
export function descifrar(txt, clave) {
  const o = JSON.parse(txt);
  if (!o || o.v !== 1) throw new Error('formato');
  const c = crypto.createDecipheriv('aes-256-gcm', clave, Buffer.from(o.iv, 'base64'));
  c.setAuthTag(Buffer.from(o.tag, 'base64'));
  return Buffer.concat([c.update(Buffer.from(o.d, 'base64')), c.final()]).toString('utf8');
}

/** La copia de la caché, descifrada; null si no hay, no hay clave, o no se puede descifrar (tocada, otra clave, texto plano). */
export function leerCache(dir, clave) {
  if (!dir || !clave) return null;
  try { const e = JSON.parse(descifrar(fs.readFileSync(path.join(dir, ARCHIVO_CACHE), 'utf8'), clave)); return valido(e) ? e : null; } catch { return null; }
}

/** mem = { almacen, dir, clave } (clave: la de claveDeCache; sin ella no hay caché).
 *  → { estado | null, origen: 'r2' | 'cache' | 'perdido' | 'ilegible', r2: 'ok' | 'falta' | 'corrupto' | 'error' | 'sin-almacen' } */
export async function leerMemoria({ almacen, dir, clave }) {
  let r2 = 'sin-almacen', deR2 = null;
  if (almacen) {
    try {
      const b = await almacen.leer(CLAVE_R2);
      if (!b) r2 = 'falta';
      else { try { deR2 = JSON.parse(b.toString()); r2 = valido(deR2) ? 'ok' : 'corrupto'; if (r2 !== 'ok') deR2 = null; } catch { r2 = 'corrupto'; } }
    } catch { r2 = 'error'; }
  }
  const deCache = leerCache(dir, clave);
  if (deR2 && (!deCache || ms(deR2) >= ms(deCache))) return { estado: deR2, origen: 'r2', r2 };
  if (deCache) return { estado: deCache, origen: 'cache', r2 };
  return { estado: null, origen: r2 === 'error' ? 'ilegible' : 'perdido', r2 };
}

/** Escribe las dos copias (la de la caché, CIFRADA). → { cache: 'ok' | 'error' | 'sin-dir' | 'sin-clave', r2: 'ok' | 'error' | 'sin-almacen' }. Nunca tira. */
export async function guardarMemoria({ almacen, dir, clave }, estado, ahoraMs = Date.now()) {
  const e = { ...estado, guardado: new Date(ahoraMs).toISOString() };
  const txt = JSON.stringify(e);
  const out = { cache: dir ? 'sin-clave' : 'sin-dir', r2: 'sin-almacen' };
  if (dir && clave) { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, ARCHIVO_CACHE), cifrar(txt, clave)); out.cache = 'ok'; } catch { out.cache = 'error'; } }
  if (almacen) { try { await almacen.escribir(CLAVE_R2, txt); out.r2 = 'ok'; } catch { out.r2 = 'error'; } }
  return out;
}

/** ¿Ya salió el resumen de `dia`? true | false | null (no se pudo saber). */
export async function resumenMarcado(almacen, dia) {
  if (!almacen) return null;
  try { return !!(await almacen.leer(claveResumen(dia))); } catch { return null; }
}
export async function marcarResumen(almacen, dia, ahoraMs = Date.now()) {
  if (!almacen) return 'sin-almacen';
  try { await almacen.escribir(claveResumen(dia), JSON.stringify({ enviado: new Date(ahoraMs).toISOString() }), { soloSiNoExiste: true }); return 'ok'; } catch { return 'error'; }
}
