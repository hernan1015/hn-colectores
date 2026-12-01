// HN AGRO · estaciones privadas · qué hacer con la respuesta de UNA estación de WeatherLink.            [30/11/2026]
//
// POR QUÉ: desde el 27/11 WeatherLink quedó «FRENADA (3 rondas con corte)» y no entró ni una lectura más. El log público
// del colector (corrida 46059944477) muestra las tres rondas cortadas EXACTAMENTE en la lectura 165 («leidas: 164» las
// tres veces, de 423 activas). Un bloqueo por volumen no corta siempre en la misma estación: es UNA estación cuya página
// contesta algo que no es JSON (una dada de baja, un 404 con página HTML). `esCorte` trataba ese caso igual que un 403 o
// un 429 y cortaba la red entera; a la tercera, la marca de R2 la dejó frenada para siempre.
//
// La regla nueva (la de los términos del maker no cambia: ante 403, 429 o 5xx se corta la red en esa ronda):
//   · 403, 429 o ≥ 500 → 'corte' (la red, esta ronda; cuenta para la marca de 3);
//   · cualquier otra cosa que no sea 200 con JSON (404, 410, HTML, vacío) → 'saltar' (esa estación sola, contada);
//   · 200 con JSON → 'ok'.
//   · Si se saltean SEGUIDAS más de `MAX_SALTEADAS_SEGUIDAS`, es la red la que cambió, no una estación: 'corte'.
export const MAX_SALTEADAS_SEGUIDAS = 10;

/** 'corte' | 'saltar' | 'ok' para una respuesta { status, headers.get }. */
export function clasificar(r) {
  const st = Number(r && r.status);
  if (st === 403 || st === 429 || st >= 500) return 'corte';
  const tipo = String((r && r.headers && typeof r.headers.get === 'function' && r.headers.get('content-type')) || '');
  if (st !== 200 || !tipo.includes('json')) return 'saltar';
  return 'ok';
}

/** Lleva la cuenta de las salteadas seguidas; devuelve true si ya hay que cortar la red. */
export function contador(max = MAX_SALTEADAS_SEGUIDAS) {
  let seguidas = 0;
  return {
    paso(c) { seguidas = c === 'saltar' ? seguidas + 1 : 0; return seguidas > max; },
    get seguidas() { return seguidas; },
  };
}
