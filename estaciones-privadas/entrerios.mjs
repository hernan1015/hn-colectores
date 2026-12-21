// HN AGRO · estaciones privadas · Entre Ríos, Dirección de Hidráulica: el archivo de la consola de cada estación automática.
// [21/12/2026] Sin `concordia`: dio 404 en todas las rondas del 7 al 21/12 (informe estaciones-r2-2112, punto 7). Si la
// Dirección publica la URL nueva, se vuelve a sumar acá. De las 19 que quedan, ~5 traen dato de menos de 8 días (es de la fuente).
export const ESTACIONES_ER = Object.freeze(['basavilbaso', 'bovril', 'ceibas', 'curuguay', 'feliciano', 'racedo',
  'gualeguay', 'gualeguaychu', 'lapaz', 'larroque', 'loscharruas', 'macia', 'parana', 'sanjose', 'sansalvador',
  'sauceluna', 'urdinarrain', 'villaparanacito', 'villaguay']);

/** Los pedidos de la ronda: [[nombre, url]]. */
export function pedidosEntreRios() {
  return ESTACIONES_ER.map((e) => [e, `https://www.hidraulica.gob.ar/ema/ema-${e}/downld08.txt`]);
}
