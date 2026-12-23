// HN AGRO · estaciones privadas · EL LATIDO de la cadena y la hora «hecha». USO INTERNO. (fix/robot-trabada, 22/12)
// · LATIDO: la marca `_rondas/<hora>.json` se escribe sólo al EMPEZAR cada ronda, y una cadena SANA puede pasar ~120 min
//   sin marca nueva: las rondas tardan 43-50 min y, cuando llegan a 50, el lazo se saltea la hora siguiente (13, 16, 19 y
//   22Z del 22/12). Por eso el robot de avisos no puede decidir «trabada» por la marca. La cadena escribe un latido
//   (`estaciones-internas/_rondas/_latido.json`, { t, fase }) mientras trabaja: al empezar y al terminar la ronda, durante la
//   ronda (por pedido y por estación de WeatherLink, como mucho uno cada 2 min) y en cada mini-ronda de heladas (cada
//   10 min, aunque esté fuera de temporada). Así, en una cadena viva el latido nunca pasa de ~12 min. Un latido que no se
//   puede escribir no corta nada.
// · HORA HECHA: la ronda que se interrumpe (cancelada, runner muerto) dejaba la marca de la hora puesta (se escribe al
//   empezar) y la corrida siguiente veía la hora «hecha» y no la repetía: el 22/12 WeatherLink, que va al final, se quedó sin
//   la hora 23Z. Ahora la hora está hecha sólo si la marca tiene el `resumen` (se escribe al terminar). Una marca sin
//   resumen es una ronda interrumpida: se rehace. Como todas las corridas de la cadena comparten la concurrency, no hay otra
//   ronda de esa hora en curso.
export const CLAVE_LATIDO = 'estaciones-internas/_rondas/_latido.json';
export const LATIDO_CADA_MS = 120e3;

/** → latir(fase, forzar = false): escribe el latido si pasaron cadaMs desde el último (o si forzar). Nunca tira. */
export function latidor(escribir, { cadaMs = LATIDO_CADA_MS, reloj = Date.now } = {}) {
  let ult = -Infinity;
  return async (fase, forzar = false) => {
    const t = reloj();
    if (!forzar && t - ult < cadaMs) return false;
    ult = t;
    try { await escribir(CLAVE_LATIDO, JSON.stringify({ t: new Date(t).toISOString(), fase: String(fase).slice(0, 20) })); return true; } catch { return false; }
  };
}

/** ¿La hora ya se hizo? Sólo si la marca tiene el resumen del final. Sin marca: no. Ilegible: sí (no repetir por las dudas). */
export function horaHecha(buf) {
  if (!buf) return false;
  try { const m = JSON.parse(buf.toString()); return !!(m && m.resumen); } catch { return true; }
}
