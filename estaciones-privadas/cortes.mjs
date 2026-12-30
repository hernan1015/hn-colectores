// HN AGRO · estaciones privadas · la marca de cortes que VENCE SOLA y la clase del error del resumen.        [21/12/2026]
//
// POR QUÉ (informe estaciones-r2-2112, puntos 1 y 6; pedido de local 2026-12-21_1015):
//   · Mendoza quedó FRENADA desde el 18/12 15:53: 3 rondas seguidas con corte → `estaciones-internas/mendoza/_cortes.json`
//     con `seguidos ≥ 3` → no se le volvió a pedir NUNCA, aunque su servidor ya contestaba 200. La marca sólo se levantaba
//     si alguien con la llave de R2 la borraba a mano.
//   · SIGA y EEAOC dieron «error» en tandas de 5-11 h y el log público no decía por qué (timeout, red, HTTP, parseo).
//
// LA REGLA NUEVA (la de los términos del maker no cambia: ante 403, 429 o 5xx se corta la red en esa ronda):
//   · con `seguidos < SEGUIDOS_FRENA` la red se pide normal ('libre');
//   · con la marca puesta, se espera PRUEBA_CADA_H desde la última vez que se le pidió algo (`ultima_prueba` o, si no hay,
//     `actualizado`) → 'frenada' (no se pide nada);
//   · pasadas esas horas → 'probar': la ronda pide como siempre, y como el pedido corta en el PRIMER 403/429/5xx, a un
//     servidor que sigue cortando le llega UN solo pedido. Si contesta bien, la marca se levanta (`seguidos: 0`); si no, la
//     marca queda y anota `ultima_prueba` (la próxima, en otras PRUEBA_CADA_H).
// Todo con el reloj inyectado (ahoraMs / ahoraIso): sin red ni R2, testeable.
export const SEGUIDOS_FRENA = 3;
export const PRUEBA_CADA_H = 6;

/** 'libre' | 'frenada' | 'probar' para la marca leída de R2 (objeto o null) en el instante `ahoraMs`. */
export function estadoMarca(marca, ahoraMs) {
  const seguidos = Number(marca && marca.seguidos);
  if (!Number.isFinite(seguidos) || seguidos < SEGUIDOS_FRENA) return 'libre';
  const ult = Date.parse(String(marca.ultima_prueba || marca.actualizado || ''));
  if (!Number.isFinite(ult)) return 'probar';                 // una marca sin fecha no puede frenar para siempre
  return ahoraMs - ult >= PRUEBA_CADA_H * 3600e3 ? 'probar' : 'frenada';
}

/**
 * La marca nueva después de una ronda (o de una prueba) de la red.
 *   resultado: 'ok' (contestó sin corte) | 'corte' (403/429/5xx) | 'error' (excepción: timeout, red…).
 * Devuelve { marca, escribir }: `escribir` = false cuando no hay nada que guardar (red sana y sin marca previa).
 */
export function marcaNueva(prev, resultado, ahoraIso) {
  const seguidos = Number(prev && prev.seguidos) || 0;
  if (resultado === 'ok') {
    if (!seguidos) return { marca: { seguidos: 0 }, escribir: false };
    return { marca: { seguidos: 0, actualizado: ahoraIso, ...(seguidos >= SEGUIDOS_FRENA ? { levantada: ahoraIso } : {}) }, escribir: true };
  }
  if (resultado === 'corte') {
    // [vigia-estaciones] `frenada_desde`: cuándo quedó PUESTA la marca (la 3.ª ronda seguida con corte). Se conserva mientras
    // siga puesta: `actualizado` se mueve con cada prueba fallida (cada 6 h) y no sirve para «puesta hace más de 12 h».
    // Una marca vieja (de antes de este campo) toma su `actualizado`, que es lo más viejo que se sabe.
    const n = seguidos + 1;
    const desde = n < SEGUIDOS_FRENA ? null
      : (prev && prev.frenada_desde) || (seguidos >= SEGUIDOS_FRENA ? (prev && prev.actualizado) || ahoraIso : ahoraIso);
    return { marca: { seguidos: n, actualizado: ahoraIso, ultima_prueba: ahoraIso, ...(desde ? { frenada_desde: desde } : {}) }, escribir: true };
  }
  // 'error': no suma un corte (no es un 403/429/5xx), pero si la red estaba frenada la prueba quedó hecha.
  if (seguidos >= SEGUIDOS_FRENA) return { marca: { ...prev, ultima_prueba: ahoraIso }, escribir: true };
  return { marca: prev || { seguidos: 0 }, escribir: false };
}

/** [vigia-estaciones] Desde cuándo está puesta una marca (ms), o null si no está puesta (seguidos < SEGUIDOS_FRENA).
 *  NaN si está puesta y no tiene ninguna fecha: el vigía la trata como «desde hace mucho». */
export function marcaPuestaDesde(marca) {
  const seguidos = Number(marca && marca.seguidos);
  if (!Number.isFinite(seguidos) || seguidos < SEGUIDOS_FRENA) return null;
  for (const k of ['frenada_desde', 'actualizado', 'ultima_prueba']) {
    const t = Date.parse(String(marca[k] || ''));
    if (Number.isFinite(t)) return t;
  }
  return NaN;
}

/** Un error HTTP con su código (para la clase del error). */
export function errorHttp(status, que = '') {
  const e = new Error(`http ${status}${que ? ' en ' + que : ''}`);
  e.status = Number(status);
  return e;
}

const CODIGO_OK = /^[A-Z][A-Z0-9_]{1,40}$/;
/**
 * La clase de una excepción para el resumen PÚBLICO (el log de Actions es público: nunca URLs, ids ni mensajes crudos):
 *   'timeout' | 'red <CÓDIGO>' | 'red' | 'http <NNN>' | 'parseo' | 'sin_url' | 'otro'.
 */
export function claseError(e) {
  if (!e) return 'otro';
  if (e.name === 'TimeoutError' || e.name === 'AbortError') return 'timeout';
  if (Number.isInteger(e.status) && e.status >= 100 && e.status <= 599) return 'http ' + e.status;
  if (e.name === 'SyntaxError') return 'parseo';
  if (['sin_url', 'tope', 'cortado', 'redirecciones'].includes(e.codigo)) return e.codigo;   // [30/12] los de ritmo.mjs
  const causa = e.cause || {};
  if (causa.name === 'TimeoutError' || causa.code === 'UND_ERR_CONNECT_TIMEOUT' || causa.code === 'UND_ERR_HEADERS_TIMEOUT' || causa.code === 'UND_ERR_BODY_TIMEOUT' || causa.code === 'ETIMEDOUT') return 'timeout';
  if (e.name === 'TypeError' && /fetch failed|terminated|network/i.test(String(e.message || ''))) {
    const c = String(causa.code || '');
    return CODIGO_OK.test(c) ? 'red ' + c : 'red';
  }
  return 'otro';
}
