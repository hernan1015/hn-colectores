// HN AGRO · estaciones privadas · SIGA: la serie de 10 min de CADA estación (`datohorario`), cada 3 h.        [1/12/2026]
//
// POR QUÉ (OK del maker, canal 2026-11-30_2346 punto 1): el listado `estacionautomatica` trae el valor del momento sólo de 77
// de 394 estaciones. Medido el 30/11-1/12 con una muestra real (2 pedidos):
//   · `datohorario&param_value=<id>` de una estación con valores: 137 registros de 10 min desde las 00:00 UTC del día
//     (fecha, temperatura, humedad, precipitacion), 16,7 KB. La máxima y la mínima del listado (35,3 / 18,1) son las de ESA
//     serie: el «día» del SIGA es el día UTC, no el argentino.
//   · de una estación SIN valores en el listado: respuesta vacía (0 bytes).
//   · en el listado, 84 estaciones tienen `ultimoRegistro` de los últimos 7 días; las otras ~300, no.
//
// LA CUENTA DE MINUTOS (al paso de la ronda: 1 pedido cada 4 s, tandas de 2 min con 30 s de pausa):
//   · las activas (84): 84 × 4 s ≈ 5,6 min + 2 pausas ≈ 6,6 min;
//   · las otras ~300, en 8 tercios del día (1/8 por vuelta, ~38): 38 × 4 s ≈ 2,5 min. Así se ve si alguna revive.
//   · por vuelta ≈ 9-10 min. Una ronda hoy tarda ~6 min sin WeatherLink y ~35 con WeatherLink: cada hora DOBLARÍA la ronda sin
//     WeatherLink. Y la serie trae el día entero, así que leerla cada hora baja 6 veces lo mismo. → CADA 3 H (horas UTC 0, 3, …, 21):
//     no se pierde ningún registro (la serie de 3 h queda adentro) y el promedio es ~3,3 min por hora.
//   · El valor del momento de las 77 sigue llegando cada hora por el listado.
export const CADA_HORAS = 3;
export const DIAS_ACTIVA = 7;
export const PARTES_INACTIVAS = 8;
export const BASE = 'https://siga.inta.gob.ar/';
const ID_OK = /^[0-9]{1,9}$/;

/** El listado (texto) → { activas: [id], inactivas: [id] } (las de prueba afuera). */
export function clasificar(listado, ahoraMs) {
  let a;
  try { a = JSON.parse(listado); } catch { return { activas: [], inactivas: [] }; }
  if (!Array.isArray(a)) return { activas: [], inactivas: [] };
  const activas = [], inactivas = [];
  for (const x of a) {
    const id = String(x?.id ?? '').trim();
    if (!ID_OK.test(id) || x.localidad === 'loc_prueba') continue;
    const t = Date.parse(String(x.ultimoRegistro || '').replace(/\[UTC\]$/, ''));
    (Number.isFinite(t) && ahoraMs - t < DIAS_ACTIVA * 864e5 ? activas : inactivas).push(id);
  }
  return { activas, inactivas };
}

/**
 * Los pedidos de `datohorario` de esta ronda: [] si la hora UTC no es múltiplo de CADA_HORAS. Si toca: todas las activas y la
 * octava parte de las inactivas que corresponde a esta vuelta (por id, para que cada una se mire una vez por día).
 * `urlDatoHorario` = 'ETW….php?param_type=datohorario&param_value=' (de js/urlserver.js).
 */
export function pedidosHorario(listado, urlDatoHorario, ahora) {
  const h = ahora.getUTCHours();
  if (h % CADA_HORAS !== 0 || !urlDatoHorario) return [];
  const { activas, inactivas } = clasificar(listado, ahora.getTime());
  const vuelta = (h / CADA_HORAS) % PARTES_INACTIVAS;
  const parte = inactivas.filter((id) => Number(id) % PARTES_INACTIVAS === vuelta);
  return [...activas, ...parte].map((id) => ['h_' + id, BASE + urlDatoHorario + id]);
}

/**
 * [21/12] Las dos URLs del SIGA que salen de `js/urlserver.js` → { estaciones, datoHorario } (null si no está).
 * Antes vivía en ronda.mjs con la regex de la serie SIN las barras (`s*` en vez de `\s*`): no encontraba nunca la URL y
 * desde el 1/12 las rondas daban `horario: {pedidas: 0}` (informe estaciones-r2-2112, punto 2). El test usa el archivo REAL
 * (fixtures/siga-urlserver-2026-12-21.js), que además trae copias viejas comentadas: vale la primera, la que está viva.
 */
export function urlsSiga(texto) {
  const t = String(texto || '');
  const est = t.match(/^\s*var URL_MYSQL_ESTACION_AUTOMATICA\s*=\s*'([^']+)'/m);
  const hor = t.match(/^\s*var URL_MYSQL_DATO_HORARIO\s*=\s*'([^']+)'/m);
  return { estaciones: est ? est[1] : null, datoHorario: hor ? hor[1] : null };
}

/** El resumen PÚBLICO de los pedidos horarios: sólo cantidades (el log de Actions es público: nunca ids). */
export function resumenHorario(partes) {
  const r = { pedidas: 0, con_datos: 0, vacias: 0, otras: 0 };
  for (const [k, v] of Object.entries(partes)) {
    if (!k.startsWith('h_')) continue;
    r.pedidas++;
    if (v.status === 200 && v.cuerpo && v.cuerpo.trim().startsWith('[') && v.cuerpo.length > 2) r.con_datos++;
    else if (v.status === 200 && !(v.cuerpo || '').trim()) r.vacias++;
    else r.otras++;
  }
  return r;
}
