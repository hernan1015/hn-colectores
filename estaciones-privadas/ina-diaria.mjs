// HN AGRO · estaciones privadas · INA: LA LLUVIA DIARIA (de 9 a 9) aparte, una vez por día, con 4 días de ventana.  [1/12/2026]
//
// POR QUÉ (hn-agro docs/estaciones/D-distancias.md, «El INA de 9 a 9»): la ronda pide al INA las observaciones de las ÚLTIMAS 6 H,
// y la API filtra por el COMIENZO de la observación. La lluvia diaria (var 1) va de las 12Z de D−1 a las 12Z de D y la cargan
// ~2 h después (timeupdate 14:00Z): empieza 24 h antes de lo que la ronda mira, así que NUNCA entró (0 filas con
// lluvia_periodo_min = 1440 en la base, 1/12). Verificado el 1/12 contra la API pública: con 5 días de ventana, 386 observaciones,
// todas de 24 h y que empiezan a las 12Z; con 6 h y con 30 h, ninguna.
//
// EL ARREGLO: una vez por día (HORA_UTC = 15, después de la carga de las 14Z), las series de lluvia diaria (var 1, medición
// directa) que tuvieron algún dato en los últimos 30 días, de a 150 por pedido, con la ventana [ahora − 4 días, ahora]. El parseo
// ya las toma (fuentes/ina.mjs: período de 24 h → lluvia_mm con lluvia_periodo_min 1440, hasta 8 días atrás); repetir un día que ya
// entró no reescribe nada (firma).
// COSTO: 932 series de var 1 (271 con dato en los últimos 30 días, 1/12) → ~2 pedidos por día (7 si todas estuvieran activas).
export const HORA_UTC = 15;
export const VENTANA_DIAS = 4;
export const ACTIVA_DIAS = 30;
export const POR_PEDIDO = 150;
export const VAR_LLUVIA_DIARIA = 1;
const BASE = 'https://alerta.ina.gob.ar/a5/obs/puntual/';

/** Las series de lluvia diaria activas (medición directa, con dato en los últimos ACTIVA_DIAS días), del listado de series. */
export function seriesLluviaDiaria(filas, ahora) {
  const desde = ahora.getTime() - ACTIVA_DIAS * 864e5;
  return (Array.isArray(filas) ? filas : []).filter((s) => {
    if (s?.var?.id !== VAR_LLUVIA_DIARIA || s?.procedimiento?.id !== 1 || s.id == null) return false;
    const fin = Date.parse(String(s.date_range?.timeend ?? ''));
    return !Number.isFinite(fin) || fin >= desde;              // sin date_range: se pide igual (mejor de más que perder)
  }).map((s) => s.id);
}

/**
 * Los pedidos de la lluvia diaria de esta ronda: [] salvo a la HORA_UTC. Los nombres siguen la numeración de las partes `obs_N`
 * que ya tiene la ronda (`desde`), así el parseo las lee igual.
 */
export function pedidosLluviaDiaria(filas, ahora, desde = 0) {
  if (ahora.getUTCHours() !== HORA_UTC) return [];
  const ids = seriesLluviaDiaria(filas, ahora);
  const iso = (d) => d.toISOString().slice(0, 19) + 'Z';
  const ini = new Date(ahora.getTime() - VENTANA_DIAS * 864e5);
  const out = [];
  for (let i = 0; i < ids.length; i += POR_PEDIDO) {
    out.push(['obs_' + (desde + out.length), `${BASE}observaciones?tipo=puntual&series_id=${ids.slice(i, i + POR_PEDIDO).join(',')}&timestart=${iso(ini)}&timeend=${iso(ahora)}`]);
  }
  return out;
}
