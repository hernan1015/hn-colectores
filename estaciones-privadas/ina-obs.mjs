// HN AGRO · estaciones privadas · INA: los pedidos de observaciones de la ronda, con 12 h de ventana.             [30/12/2026]
//
// POR QUÉ (informe estaciones-flojas, 30/12): el INA carga las horas de la madrugada TODAS JUNTAS (el 30/12, de 02Z a 08Z a las
// ~09:27Z). Con 6 h de ventana la ronda siguiente ya no veía las primeras y se perdían para siempre la temperatura y la humedad
// de ~23 a ~02 ART, todas las noches.
// POR QUÉ 12 y no más: el parseo descarta una instantánea de más de 12 h (estaciones-parseo/lib/calidad.mjs), contadas desde el
// `leido` de la ronda (su ARRANQUE), no desde que corre el parseo: el atraso entre el pedido y el parseo no quita nada. Como
// `hasta` es posterior al arranque, lo más viejo que se pide siempre entra.
// REPETIR NO REESCRIBE: la base no toca una fila con la misma firma, ni la pisa con una lectura que trae menos variables.
// COSTO medido el 30/12 (un pedido de 150 series, el tramo más cargado): 12 h = 1.332 KB en 11 s; de eso, 434 KB son las últimas 6 h.
export const VENTANA_H = 12;
export const POR_PEDIDO = 150;
const iso = (ms) => new Date(ms).toISOString().slice(0, 19) + 'Z';

/** → [['obs_0', url], …], de a POR_PEDIDO series, con la ventana [hasta − 12 h, hasta]. */
export function pedidosObservaciones(ids, hasta, base) {
  const fin = hasta.getTime();
  const desde = Math.ceil((fin - VENTANA_H * 3600e3) / 1000) * 1000;   // el segundo para arriba: nunca más de 12 h
  const out = [];
  for (let i = 0; i < ids.length; i += POR_PEDIDO) {
    out.push(['obs_' + out.length, `${base}observaciones?tipo=puntual&series_id=${ids.slice(i, i + POR_PEDIDO).join(',')}&timestart=${iso(desde)}&timeend=${iso(fin)}`]);
  }
  return out;
}
