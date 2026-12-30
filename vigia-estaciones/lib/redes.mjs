// HN AGRO · vigía de estaciones · LAS REDES que se vigilan (una fila por red). USO INTERNO.
//   id        → el nombre de la fuente en R2 (estaciones-internas/<id>/…, y su marca _cortes.json) y en la clave del aviso
//   nombre    → cómo sale en el mail y en el resumen
//   red       → la columna `red` de la base
//   tabla     → de dónde sale el dato:
//                 'lecturas' = estaciones_lecturas (el parseo de la ronda horaria; `leido_en` = la ronda que lo trajo,
//                              y sólo se renueva cuando el contenido cambió: es «dato NUEVO», no «se leyó otra vez»);
//                 'obs'      = estaciones_obs (SIPAN: una fila por estación y día, `leido_en` se renueva en cada corrida:
//                              por eso no se usa; se mira la fecha y las horas válidas, ver lectura.mjs);
//                 'metar-r2' = los índices diarios de R2 (metar/AAAA/MM/DD/indice.json): el METAR no va a la base.
//   cadenciaH → cada cuánto llega una ronda; el umbral de «sin dato» es max(6 h, 3 rondas).
//   marca     → si tiene marca de cortes en R2 (las de estaciones-privadas/ronda.mjs).
//   porEstacion → [21/12, pedido de local 1443] además de la red entera, se vigila CADA estación (reglas.mjs: estacion:<red>:<id>).
//               Sólo las redes chicas, donde una estación callada importa y no hay cientos de particulares que se apagan:
//               San Luis, EEAOC, BCP, Entre Ríos y SIPAN. WeatherLink, INA y SIGA quedan afuera, salvo sus ESTACIONES CLAVE.
//   soloLluviaDiaria → [30/12] la red sólo informa lluvia de 24 h: se cuenta por ella, en 48 h (lectura.mjs). Hoy no hay ninguna. Se
//               declara acá y no se adivina: la base guarda 10 días, y una red que perdió todo lo demás se vería igual.
// Weathercloud queda AFUERA: el parseo no la guarda en la base (sólo el crudo en R2) y no está en el pedido del 21/12.
// SMN y SNIH quedan AFUERA: el SNIH no es de hn-colectores (lo lee hn-agro) y el SMN abierto no está en main; además el rol
// colector_estaciones no ve esas filas (RLS). Ver vigia-estaciones/LEEME.md.
export const REDES = Object.freeze([
  { id: 'weatherlink', nombre: 'WeatherLink', red: 'WEATHERLINK_PUB', tabla: 'lecturas', cadenciaH: 1, marca: true },
  { id: 'siga',        nombre: 'SIGA',        red: 'SIGA_RT',         tabla: 'lecturas', cadenciaH: 1, marca: true },
  { id: 'ina',         nombre: 'INA',         red: 'INA_ALERTA',      tabla: 'lecturas', cadenciaH: 1, marca: true },
  { id: 'sanluis',     nombre: 'San Luis',    red: 'REM_SL',          tabla: 'lecturas', cadenciaH: 1, marca: true, porEstacion: true },
  { id: 'eeaoc',       nombre: 'EEAOC',       red: 'EEAOC',           tabla: 'lecturas', cadenciaH: 1, marca: true, porEstacion: true },
  { id: 'bcp',         nombre: 'BCP',         red: 'BCP_RT',          tabla: 'lecturas', cadenciaH: 1, marca: true, porEstacion: true },
  { id: 'entrerios',   nombre: 'Entre Ríos',  red: 'ER_HIDRAULICA',   tabla: 'lecturas', cadenciaH: 1, marca: true, porEstacion: true },
  { id: 'mendoza',     nombre: 'Mendoza',     red: 'DACC_MZA',        tabla: 'lecturas', cadenciaH: 1, marca: true },
  { id: 'sipan',       nombre: 'SIPAN',       red: 'INTA_SIPAN_AV',   tabla: 'obs',      cadenciaH: 6, marca: false, porEstacion: true },
  { id: 'metar',       nombre: 'METAR',       red: null,              tabla: 'metar-r2', cadenciaH: 0.5, marca: false },
]);

export const POR_ID = Object.freeze(Object.fromEntries(REDES.map((r) => [r.id, r])));

/** [21/12] LAS ESTACIONES CLAVE de las redes grandes (WeatherLink, INA, SIGA): se vigilan una por una como las de las redes
 *  chicas. Vacía por ahora (pedido de local 1443). Se configura SIN tocar el código con la variable del repo
 *  VIGIA_ESTACIONES_CLAVE = «weatherlink:123,ina:4567,siga:89» (red:estacion_id, separadas por coma). Lo que no es de una
 *  red conocida, o es de una red que ya se vigila por estación, se ignora. Devuelve { idRed: [estacion_id, …] }. */
export const ESTACIONES_CLAVE = Object.freeze({});
export function estacionesClave(texto = '', base = ESTACIONES_CLAVE) {
  const out = {};
  const poner = (id, est) => { const r = POR_ID[id]; if (!r || r.porEstacion || !r.red || r.tabla !== 'lecturas') return;
    const e = String(est || '').trim(); if (!/^[A-Za-z0-9_.-]{1,40}$/.test(e)) return; (out[id] = out[id] || []).includes(e) || out[id].push(e); };
  for (const [id, lista] of Object.entries(base || {})) for (const e of lista || []) poner(id, e);
  for (const par of String(texto || '').split(',')) { const i = par.indexOf(':'); if (i > 0) poner(par.slice(0, i).trim(), par.slice(i + 1)); }
  return out;
}
