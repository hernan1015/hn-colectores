// HN AGRO · estaciones privadas · LA MINI-RONDA DE HELADAS: cada 10 min, de 0 a 9 h ART, de mayo a septiembre.   [1/12/2026]
//
// Pedido del maker («las 12 lecturas en zonas de heladas»; OK «avanzá con todo», canal 30/11) sobre la propuesta A.3
// (hn-agro docs/estaciones/A3-cadencia-horaria.md). Sólo las redes que bajan todo en UN pedido (dos la EEAOC): el listado del
// SIGA, la EEAOC, Mendoza, San Luis y la BCP. WeatherLink (un pedido por estación), Weathercloud, Entre Ríos e INA quedan en
// la ronda horaria. Costo: ~5 pedidos cada 10 min; ~80 min de runner por noche (repo público: no se cobra).
//
// LA GUARDA: corre sólo si
//   · el mes ARGENTINO es de mayo (5) a septiembre (9), y
//   · la hora ARGENTINA (UTC−3, sin horario de verano) va de 0 a 8 (de 0:00 a 8:59), y
//   · la llave ESTACIONES_HELADAS no dice 'no' (variable del repo; apagarla = ESTACIONES_HELADAS=no).
export const UN_PEDIDO = Object.freeze(['siga', 'eeaoc', 'mendoza', 'sanluis', 'bcp']);
export const MESES = Object.freeze([5, 6, 7, 8, 9]);
export const HORA_DESDE = 0, HORA_HASTA = 9;       // [0, 9): de 0:00 a 8:59 ART
export const CADA_MIN = 10;

/** La fecha y hora argentinas (UTC−3) de un Date. */
export function horaAR(d) {
  const t = new Date(d.getTime() - 3 * 3600e3);
  return { mes: t.getUTCMonth() + 1, hora: t.getUTCHours(), minuto: t.getUTCMinutes() };
}

/** { toca: bool, motivo } para la mini-ronda en el instante `d`. */
export function tocaHelada(d, env = {}) {
  if (String(env.ESTACIONES_HELADAS ?? '').trim().toLowerCase() === 'no') return { toca: false, motivo: 'llave_apagada' };
  const { mes, hora } = horaAR(d);
  if (!MESES.includes(mes)) return { toca: false, motivo: 'fuera_de_temporada' };
  if (hora < HORA_DESDE || hora >= HORA_HASTA) return { toca: false, motivo: 'fuera_de_hora' };
  return { toca: true, motivo: 'temporada_de_heladas' };
}

/** La clave de R2 de la mini-ronda: <día ARG>/<HHMM UTC>.json, igual que la horaria (el parseo las lee por la hora del nombre). */
export function claveMini(pref, red, d) {
  const dia = new Date(d.getTime() - 3 * 3600e3).toISOString().slice(0, 10);
  const hhmm = d.toISOString().slice(11, 16).replace(':', '');
  return `${pref}${red}/${dia}/${hhmm}.json`;
}
