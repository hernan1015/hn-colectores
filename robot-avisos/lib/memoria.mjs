// HN AGRO · robot de avisos · LA MEMORIA (incidentes, intentos de arreglo, avisos mandados, resúmenes). USO INTERNO.
// Revisión n3 de Codex (bloqueante 3): la caché de Actions NO puede ser la única memoria. Ahora hay dos copias:
//   · PRINCIPAL: un JSON chico en R2, `robot-avisos/estado.json`, en el MISMO depósito PRIVADO de la ronda (R2_BUCKET, el
//     de los crudos de estaciones; no satchi-mapas, que es público). Se usan las credenciales R2_* que el robot ya tiene
//     (con ellas lee las marcas y levanta el freno `_cortes.json`): ningún secreto nuevo. Privado → puede llevar ids.
//     Se descartó una rama `estado-robot` del repo: hn-colectores es PÚBLICO y el estado lleva ids de estaciones clave.
//   · SECUNDARIA: la caché de Actions (`.robot-avisos-estado/estado.json`), como antes.
//   Se usa la copia MÁS NUEVA (campo `guardado`): si una escritura a R2 falló, la caché la cubre, y al revés.
//   · Una marca por día del resumen mandado, `robot-avisos/resumen/<día>.json` (aparte del estado): si se pierde el
//     estado, el resumen del día no se repite.
// Si se pierden las dos copias: `origen: 'perdido'` → la vuelta lo dice UNA vez («estado perdido, reconstruyo») y sigue.
// Si R2 no se pudo LEER (error, no «no está») y no hay caché: `origen: 'ilegible'` → además, esa vuelta no arregla nada
// (no se sabe cuántos intentos van: el tope tiene que sobrevivir).
import fs from 'node:fs';
import path from 'node:path';

export const CLAVE_R2 = 'robot-avisos/estado.json';
export const ARCHIVO_CACHE = 'estado.json';
export const claveResumen = (dia) => `robot-avisos/resumen/${dia}.json`;

const valido = (e) => !!(e && typeof e === 'object' && e.v === 2 && e.incidentes && typeof e.incidentes === 'object');
const ms = (e) => { const t = Date.parse(e && e.guardado); return Number.isFinite(t) ? t : 0; };

export function leerCache(dir) {
  try { const e = JSON.parse(fs.readFileSync(path.join(dir, ARCHIVO_CACHE), 'utf8')); return valido(e) ? e : null; } catch { return null; }
}

/** → { estado | null, origen: 'r2' | 'cache' | 'perdido' | 'ilegible', r2: 'ok' | 'falta' | 'corrupto' | 'error' | 'sin-almacen' } */
export async function leerMemoria({ almacen, dir }) {
  let r2 = 'sin-almacen', deR2 = null;
  if (almacen) {
    try {
      const b = await almacen.leer(CLAVE_R2);
      if (!b) r2 = 'falta';
      else { try { deR2 = JSON.parse(b.toString()); r2 = valido(deR2) ? 'ok' : 'corrupto'; if (r2 !== 'ok') deR2 = null; } catch { r2 = 'corrupto'; } }
    } catch { r2 = 'error'; }
  }
  const deCache = dir ? leerCache(dir) : null;
  if (deR2 && (!deCache || ms(deR2) >= ms(deCache))) return { estado: deR2, origen: 'r2', r2 };
  if (deCache) return { estado: deCache, origen: 'cache', r2 };
  return { estado: null, origen: r2 === 'error' ? 'ilegible' : 'perdido', r2 };
}

/** Escribe las dos copias. → { cache: 'ok' | 'error', r2: 'ok' | 'error' | 'sin-almacen' }. Nunca tira. */
export async function guardarMemoria({ almacen, dir }, estado, ahoraMs = Date.now()) {
  const e = { ...estado, guardado: new Date(ahoraMs).toISOString() };
  const txt = JSON.stringify(e);
  const out = { cache: 'sin-dir', r2: 'sin-almacen' };
  if (dir) { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, ARCHIVO_CACHE), txt); out.cache = 'ok'; } catch { out.cache = 'error'; } }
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
