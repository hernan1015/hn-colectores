// HN AGRO · estaciones-parseo · CÓMO SE LANZA EL DIARIO DESDE LA CADENA DE RONDAS: en un proceso aparte y con un tope de verdad.
// La cadena espera al parseo y recién después calcula la ronda siguiente: un diario colgado se come una ronda, y esa ronda
// no vuelve. Mirar el reloj antes de cada pedido no alcanza (un GET, un upsert o la cuenta misma pueden estar en curso):
//   · límite SUAVE (--limite): el diario deja de pedir y cierra ordenado;
//   · límite DURO, 30 s después: SIGKILL al proceso. Corta lo que esté haciendo, en R2, en la base o en la CPU.
// Un corte no deja un día a medias: cada fila se arma con TODAS las rondas del día ya leídas y entra entera o no entra; lo
// que no entró lo hace la oportunidad siguiente (idempotente, ventana de 3 días).
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const MIN = 60e3;
export const MARGEN_DURO_MS = 30e3;
export const MINIMO_MS = 90e3;
const DIARIO = fileURLToPath(new URL('../diario.mjs', import.meta.url));

/** LA LLAVE, propia y APAGADA por defecto: sólo ESTACIONES_DIARIO = 'si' lo prende (nada, 'no' o cualquier otra cosa: apagado). */
export const diarioPrendido = (env = process.env) => env.ESTACIONES_DIARIO === 'si';

/** El tope duro: el primer hh:10 (la ronda arranca a las hh:11) o hh:59 (cruzar la hora saltea una ronda) que venga. */
export function limiteDuro(ahoraMs) {
  const hora = Math.floor(ahoraMs / (60 * MIN)) * 60 * MIN;
  return [hora + 10 * MIN, hora + 59 * MIN, hora + 70 * MIN].find((t) => t > ahoraMs);
}

/** Lanza el diario y vuelve, a más tardar, en el tope duro. → { resultado: 'sin_tiempo' | 'termino' | 'con_error' | 'cortado' | 'no_arranco' } */
export function lanzarDiario({ ahora = Date.now(), duro = limiteDuro(ahora), programa = DIARIO, args = [], minimo = MINIMO_MS, margen = MARGEN_DURO_MS, salida = 'inherit' } = {}) {
  if (duro - ahora < minimo) return Promise.resolve({ resultado: 'sin_tiempo' });
  return new Promise((listo) => {
    const hijo = spawn(process.execPath, [programa, ...args, '--limite', String(duro - margen)], { stdio: ['ignore', salida, 'ignore'] });
    let cortado = false;
    const reloj = setTimeout(() => { cortado = true; hijo.kill('SIGKILL'); }, duro - ahora);
    const fin = (resultado) => { clearTimeout(reloj); listo({ resultado }); };
    hijo.once('error', () => fin('no_arranco'));
    hijo.once('exit', (codigo) => fin(cortado ? 'cortado' : codigo === 0 ? 'termino' : 'con_error'));
  });
}
