// HN AGRO · vigía de estaciones · los datos de prueba (no es un test). Sin red: la base y R2 son de mentira.
// EL CASO REAL DEL 18-21/12: Mendoza (DACC_MZA) da su último dato el 18/12 14:53Z y queda en CERO tres días, con la marca
// `estaciones-internas/mendoza/_cortes.json` puesta desde el 18/12 15:53Z. Las otras redes, sanas (los números del informe
// estaciones-r2-2112). AHORA = 21/12 12:00Z (09:00 ART): dentro de la ventana del resumen diario.
import { REDES } from '../lib/redes.mjs';
import { SQL_LECTURAS_VENTANAS, SQL_DIARIA_VENTANAS, SQL_LECTURAS_ULTIMO, SQL_OBS, SQL_ESTACIONES_LECTURAS, SQL_ESTACIONES_OBS, SQL_ESTACIONES_CLAVE } from '../lib/lectura.mjs';

export const AHORA = Date.parse('2026-12-21T12:00:00Z');
export const H = 3600e3;
export const SANAS = { weatherlink: 405, siga: 70, ina: 370, sanluis: 57, eeaoc: 37, bcp: 27, entrerios: 5, mendoza: 58, sipan: 5, metar: 52 };

/** Los datos por red como los devuelve leerTodo (sin pasar por la base). `cambios` pisa redes. */
export function lecturasSanas(ahoraMs = AHORA, cambios = {}) {
  const porRed = {};
  for (const r of REDES) {
    const n = SANAS[r.id];
    porRed[r.id] = { datos: { ultimoDato: ahoraMs - 0.5 * H, n24: n, serie: Array(7).fill(n) }, marca: r.marca ? null : undefined,
      // [21/12] por estación: en las redes chicas, sus n estaciones sanas (dato en los 30 días, el último hace media hora)
      estaciones: r.porEstacion ? estacionesSanas(r.id, n, ahoraMs) : null };
  }
  for (const [id, c] of Object.entries(cambios)) porRed[id] = { ...porRed[id], ...c };
  return { base: 'ok', r2: 'ok', porRed };
}

/** [21/12] n estaciones sanas de una red: `${id}-1` … con dato en los 30 días y el último hace media hora. */
export function estacionesSanas(id, n, ahoraMs = AHORA) {
  return Array.from({ length: n }, (_, i) => ({ id: `${id}-${i + 1}`, dias: 30, ultimo: ahoraMs - 0.5 * H }));
}
const diaAR = (ms) => new Date(ms - 3 * H).toISOString().slice(0, 10);

export const MARCA_MENDOZA = { seguidos: 3, actualizado: '2026-12-18T15:53:00.000Z', ultima_prueba: '2026-12-18T15:53:00.000Z' };
/** Mendoza en cero desde el 18/12 14:53Z (hace 69 h): d = 0 y 1 en cero; la d = 2 (48-72 h) todavía tiene sus 58 de las 69-72 h. */
export function mendozaEnCero(ahoraMs = AHORA) {
  return { datos: { ultimoDato: Date.parse('2026-12-18T14:53:00Z'), n24: 0, serie: [0, 58, 58, 58, 58, 58, 58] }, marca: MARCA_MENDOZA };
}

/** Una base de mentira que contesta las consultas de lectura.mjs (y anota el latido). */
export function baseFalsa({ ahoraMs = AHORA, lecturas = lecturasSanas(ahoraMs), falla = null } = {}) {
  const latidos = [];
  const porNombre = Object.fromEntries(REDES.filter((r) => r.red).map((r) => [r.red, r.id]));
  return {
    latidos,
    async q(texto, params) {
      if (falla) throw Object.assign(new Error('x'), { codigo: falla });
      if (/insert into public\.registro_procesos/.test(texto)) { latidos.push({ proceso: params[0], ok: params[1], resumen: JSON.parse(params[2]) }); return []; }
      const pedidas = (Array.isArray(params[0]) ? params[0] : [params[0]]).filter((n) => porNombre[n]);
      const d = (red) => lecturas.porRed[porNombre[red]].datos;
      if (texto === SQL_LECTURAS_VENTANAS) return pedidas.flatMap((red) => [{ red, d: 0, n: d(red).n24 }, ...d(red).serie.map((n, i) => ({ red, d: i + 1, n }))]);
      if (texto === SQL_DIARIA_VENTANAS) return pedidas.filter((red) => d(red).diaria).flatMap((red) => [d(red).diaria.n48, ...d(red).diaria.serie].map((n, k) => ({ red, d: k, n })));
      if (texto === SQL_LECTURAS_ULTIMO) return pedidas.filter((red) => d(red).ultimoDato != null).map((red) => ({ red, ultimo: new Date(d(red).ultimoDato) }));
      if (texto === SQL_OBS) return pedidas.flatMap((red) => [{ red, d: -1, ultimo: new Date(d(red).ultimoDato), n: null }, { red, d: 0, ultimo: null, n: d(red).n24 },
        ...d(red).serie.map((n, i) => ({ red, d: i + 1, ultimo: null, n }))]);
      // [21/12] por estación (las estaciones del escenario; en SIPAN el último DÍA argentino con dato)
      const e = (red) => lecturas.porRed[porNombre[red]].estaciones || [];
      if (texto === SQL_ESTACIONES_LECTURAS) return pedidas.flatMap((red) => e(red).map((x) => ({ red, estacion_id: x.id, dias: x.dias, ultimo: x.ultimo == null ? null : new Date(x.ultimo) })));
      if (texto === SQL_ESTACIONES_OBS) return pedidas.flatMap((red) => e(red).map((x) => ({ red, estacion_id: x.id, dias: x.dias, ultimo_dia: x.ultimo == null ? null : diaAR(x.ultimo) })));
      if (texto === SQL_ESTACIONES_CLAVE) { const red = params[0]; return e(red).filter((x) => params[1].includes(x.id)).map((x) => ({ red, estacion_id: x.id, dias: x.dias, ultimo: new Date(x.ultimo) })); }
      throw new Error('consulta inesperada');
    },
  };
}

/** Un R2 de mentira: las marcas de cortes y los índices del METAR (una estación por parte, cada hora). */
export function r2Falso({ ahoraMs = AHORA, marcas = {}, metarEstaciones = SANAS.metar, metarHasta = ahoraMs, falla = false } = {}) {
  const objetos = new Map();
  for (const [id, m] of Object.entries(marcas)) objetos.set(`estaciones-internas/${id}/_cortes.json`, Buffer.from(JSON.stringify(m)));
  const indices = {};
  for (let t = ahoraMs - 9 * 864e5; t <= metarHasta; t += H) {
    const dia = new Date(t).toISOString().slice(0, 10);
    const ind = indices[dia] || (indices[dia] = { v: 1, dia, obs: {}, horas: {} });
    for (let e = 0; e < metarEstaciones; e++) ind.obs[`SA${e} ${new Date(t).toISOString()}`] = { estacion: 'SA' + e, tipo: 'METAR', hora: new Date(t).toISOString() };
  }
  for (const [dia, ind] of Object.entries(indices)) objetos.set(`metar/${dia.slice(0, 4)}/${dia.slice(5, 7)}/${dia.slice(8, 10)}/indice.json`, Buffer.from(JSON.stringify(ind)));
  const leidas = [];
  return {
    leidas, objetos,
    async leer(k) { leidas.push(k); if (falla) throw new Error('R2 leer: HTTP 403'); return objetos.get(k) || null; },
  };
}
