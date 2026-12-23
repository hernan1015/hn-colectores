// HN AGRO · robot de avisos · LAS FUENTES que vigila (una fila por fuente). USO INTERNO.
// Pedido de local 2026-12-22_1313 (orden del maker): un mail por día, un aviso inmediato SÓLO con más de 2 h sin dato, y
// un robot que antes de avisar mira el ORIGEN, mira LO NUESTRO y arregla lo que se puede. Plan: hn-cortex
// docs/hn-colectores/PLAN-AVISOS-AUTOARREGLO.md.
//
//   id         → la clave del incidente (`fuente:<id>`); para las estaciones, el id de vigia-estaciones/lib/redes.mjs
//   nombre     → cómo sale en el mail
//   umbralH    → horas sin dato nuevo para abrir el incidente: max(2 h, cadencia + 1 h)
//   workflow   → el archivo de .github/workflows que la trae (todos viven en hn-colectores: alcanza el GITHUB_TOKEN)
//   inputs     → los del workflow_dispatch al relanzar
//   topeMin    → una corrida «en curso» más vieja que esto está TRABADA (se cancela y se relanza)
//   rellena    → si la fuente guarda historia y relanzar (o el modo relleno) trae lo que faltó: 'si' | 'parcial' | 'no'
//   comoRellena→ una línea para el mail / el resumen
//   r2         → para las estaciones de la ronda: el prefijo de R2 donde escribe (estaciones-internas/<id>/<día ART>/)
import { REDES } from '../../vigia-estaciones/lib/redes.mjs';

export const UMBRAL_MIN_H = 2;
export const umbralDe = (cadenciaH) => Math.max(UMBRAL_MIN_H, (Number(cadenciaH) || 1) + 1);

// [fix/robot-trabada] LA SEÑAL DE VIDA de la cadena de la ronda (ver estaciones-privadas/latido.mjs):
//   · latido: `estaciones-internas/_rondas/_latido.json`, que la cadena escribe mientras trabaja (ronda, pedidos, heladas cada
//     10 min): en una cadena viva nunca pasa de ~12 min. Sin latido en más de trabadaMin (70) → trabada.
//   · marcaRonda: `_rondas/<AAAA-MM-DDTHH>.json`, que se escribe sólo AL EMPEZAR cada ronda. Una cadena SANA puede pasar
//     ~120 min sin marca nueva (rondas de 50 min que se saltean la hora siguiente, como el 22/12): por eso sola NO alcanza.
//     Se usa sólo si todavía no hay latido (la ronda vieja), con trabadaMarcaMin (135 = 2 rondas + 15 min).
const RONDA = { workflow: 'estaciones-privadas.yml', inputs: {}, topeMin: 360, marcaRonda: 'estaciones-internas/_rondas/', latido: 'estaciones-internas/_rondas/_latido.json' };
const RELLENO = {
  weatherlink: ['no', 'el mapa público de Davis da sólo la foto del momento'],
  siga: ['parcial', 'la serie de 10 min trae el día UTC entero: lo del mismo día UTC vuelve al relanzar; lo de otro día, no'],
  ina: ['si', 'la ronda pide 6 h: relanzar trae hasta 6 h; más atrás hace falta una ventana larga a mano'],
  sanluis: ['no', 'la página da sólo la foto del momento'],
  eeaoc: ['no', 'el servicio da sólo la foto del momento'],
  bcp: ['no', 'el mapa da sólo la foto del momento (la diaria la baja hn-agro)'],
  entrerios: ['si', 'el archivo de la consola trae varios días: relanzar lo trae'],
  mendoza: ['no', 'la API da sólo la última lectura'],
  sipan: ['si', 'el colector relee los días del INTA: relanzar lo trae'],
  metar: ['si', 'aviationweather guarda 30 días: el modo relleno los trae'],
};

function deRed(r) {
  const [rellena, comoRellena] = RELLENO[r.id] || ['no', 'sin dato de historia'];
  const base = { id: r.id, nombre: r.nombre, tipo: 'estaciones', umbralH: umbralDe(r.cadenciaH), rellena, comoRellena, red: r.red, marca: !!r.marca };
  if (r.id === 'sipan') return { ...base, workflow: 'sipan-alto-valle.yml', inputs: { modo: 'real' }, topeMin: 30 };
  if (r.id === 'metar') return { ...base, workflow: 'metar.yml', inputs: { modo: 'real' }, topeMin: 15, relleno: { modo: 'relleno' } };
  return { ...base, ...RONDA, r2: `estaciones-internas/${r.id}/` };
}

export const FUENTES = Object.freeze([
  { id: 'granizo', nombre: 'Archivo de granizo de SATCHI', tipo: 'granizo', umbralH: UMBRAL_MIN_H, workflow: 'granizo-archivo.yml',
    inputs: { modo: 'real' }, topeMin: 15, rellena: 'no',
    comoRellena: 'SATCHI da sólo el último scan: lo perdido no vuelve (se recalcula a mano desde GOES-19)' },
  { id: 'radar', nombre: 'Radar SINARAME', tipo: 'radar', umbralH: UMBRAL_MIN_H, workflow: 'colector.yml', inputs: {}, topeMin: 20,
    rellena: 'si', comoRellena: 'el sitio guarda 3-6 h y el colector mira 4 h atrás: relanzar a tiempo lo trae' },
  ...REDES.map(deRed),
]);

export const POR_ID = Object.freeze(Object.fromEntries(FUENTES.map((f) => [f.id, f])));

/**
 * [fix/robot-trabada] LA CADENA TRABADA (configurable con variables del repo; ver LEEME «Cadena trabada»):
 *   ROBOT_TRABADA_MIN       (70) minutos viva y sin LATIDO → trabada. En una cadena viva el latido no pasa de ~12 min;
 *                           nunca menos de 65.
 *   ROBOT_TRABADA_MARCA_MIN (135) sólo sin latido (la ronda vieja): minutos sin marca `_rondas/`. Una cadena sana puede
 *                           pasar ~120 min sin marca (salta una hora tras una ronda de 50 min); nunca menos de 125.
 *   ROBOT_CANCEL_ESPERA_MIN (3)  minutos que se espera a que el cancel común la suelte; después, force-cancel.
 *   ROBOT_CANCEL_MAX_DIA    (3)  tope de cancelaciones por workflow en 24 h; pasado el tope no cancela y avisa URGENTE.
 */
export const TRABADA = Object.freeze({ trabadaMin: 70, trabadaMarcaMin: 135, esperaMin: 3, maxDia: 3 });
export function configTrabada(env = {}) {
  const n = (v, def, min) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? Math.max(min, x) : def; };
  return { trabadaMin: n(env.ROBOT_TRABADA_MIN, TRABADA.trabadaMin, 65), trabadaMarcaMin: n(env.ROBOT_TRABADA_MARCA_MIN, TRABADA.trabadaMarcaMin, 125), esperaMin: n(env.ROBOT_CANCEL_ESPERA_MIN, TRABADA.esperaMin, 1),
    maxDia: Math.floor(n(env.ROBOT_CANCEL_MAX_DIA, TRABADA.maxDia, 1)) };
}

/** El parseo (R2 → base): se relanza cuando R2 está al día y la base no. */
export const PARSEO = Object.freeze({ workflow: 'estaciones-parseo.yml', topeMin: 25 });
