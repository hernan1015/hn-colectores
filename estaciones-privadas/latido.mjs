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
export const LATIDO_TOPE_MS = 10e3;   // [n3 · 4] una escritura que no termina no frena la ronda

/** [n3 · 2] La corrida que late: el latido sólo vale para ESA corrida (GITHUB_RUN_ID / GITHUB_RUN_ATTEMPT). */
export const corridaDeEntorno = (env = {}) => ({ run: env.GITHUB_RUN_ID ? String(env.GITHUB_RUN_ID) : null, intento: env.GITHUB_RUN_ATTEMPT ? String(env.GITHUB_RUN_ATTEMPT) : null });

/** → latir(fase, forzar = false): escribe el latido { t, fase, run, intento } si pasaron cadaMs desde el último (o si
 *  forzar). Nunca tira y nunca espera más de topeMs (la escritura que cuelga sigue sola; la ronda no la espera). */
export function latidor(escribir, { cadaMs = LATIDO_CADA_MS, reloj = Date.now, corrida = { run: null, intento: null }, topeMs = LATIDO_TOPE_MS } = {}) {
  let ult = -Infinity, colgadaDesde = null;
  return async (fase, forzar = false) => {
    const t = reloj();
    if (!forzar && t - ult < cadaMs) return false;
    // [n3 v3/v4] una escritura que pasó el tope sigue en vuelo: no se manda otra hasta que termine (nunca dos en vuelo: la
    // tardía no puede pisar a una más nueva). Si R2 cuelga para siempre, la ronda —que escribe en el mismo R2— también.
    if (colgadaDesde != null) return false;
    ult = t;
    let reloj10;
    const tope = new Promise((r) => { reloj10 = setTimeout(() => r(false), topeMs); if (reloj10.unref) reloj10.unref(); });
    const cuerpo = JSON.stringify({ t: new Date(t).toISOString(), fase: String(fase).slice(0, 20), run: corrida.run, intento: corrida.intento });
    let termino = false;
    const escrito = (async () => { try { await escribir(CLAVE_LATIDO, cuerpo); return true; } catch { return false; } finally { termino = true; if (colgadaDesde === t) colgadaDesde = null; } })();
    try { const r = await Promise.race([escrito, tope]); if (!termino) colgadaDesde = t; return r; } finally { clearTimeout(reloj10); }
  };
}

/** ¿La hora ya se hizo? Sólo si la marca tiene el resumen del final. Sin marca: no. Ilegible: sí (no repetir por las dudas). */
export function horaHecha(buf) {
  if (!buf) return false;
  try { const m = JSON.parse(buf.toString()); return !!(m && m.resumen); } catch { return true; }
}
