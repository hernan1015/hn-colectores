// HN AGRO · vigía de estaciones · LAS REDES que se vigilan (una fila por red). USO INTERNO.
//   id        → el nombre de la fuente en R2 (estaciones-internas/<id>/…, y su marca _cortes.json) y en la clave del aviso
//   nombre    → cómo sale en el mail y en el resumen
//   red       → la columna `red` de la base
//   tabla     → de dónde sale el dato:
//                 'lecturas' = estaciones_lecturas (el parseo de la ronda horaria; `leido_en` = la ronda que lo trajo,
//                              y sólo se renueva cuando el contenido cambió: es «dato NUEVO», no «se leyó otra vez»);
//                 'obs'      = estaciones_obs (SIPAN: una fila por estación y día, `leido_en` se renueva en cada corrida);
//                 'metar-r2' = los índices diarios de R2 (metar/AAAA/MM/DD/indice.json): el METAR no va a la base.
//   cadenciaH → cada cuánto llega una ronda; el umbral de «sin dato» es max(6 h, 3 rondas).
//   marca     → si tiene marca de cortes en R2 (las de estaciones-privadas/ronda.mjs).
// Weathercloud queda AFUERA: el parseo no la guarda en la base (sólo el crudo en R2) y no está en el pedido del 21/12.
// SMN y SNIH quedan AFUERA: el SNIH no es de hn-colectores (lo lee hn-agro) y el SMN abierto no está en main; además el rol
// colector_estaciones no ve esas filas (RLS). Ver vigia-estaciones/LEEME.md.
export const REDES = Object.freeze([
  { id: 'weatherlink', nombre: 'WeatherLink', red: 'WEATHERLINK_PUB', tabla: 'lecturas', cadenciaH: 1, marca: true },
  { id: 'siga',        nombre: 'SIGA',        red: 'SIGA_RT',         tabla: 'lecturas', cadenciaH: 1, marca: true },
  { id: 'ina',         nombre: 'INA',         red: 'INA_ALERTA',      tabla: 'lecturas', cadenciaH: 1, marca: true },
  { id: 'sanluis',     nombre: 'San Luis',    red: 'REM_SL',          tabla: 'lecturas', cadenciaH: 1, marca: true },
  { id: 'eeaoc',       nombre: 'EEAOC',       red: 'EEAOC',           tabla: 'lecturas', cadenciaH: 1, marca: true },
  { id: 'bcp',         nombre: 'BCP',         red: 'BCP_RT',          tabla: 'lecturas', cadenciaH: 1, marca: true },
  { id: 'entrerios',   nombre: 'Entre Ríos',  red: 'ER_HIDRAULICA',   tabla: 'lecturas', cadenciaH: 1, marca: true },
  { id: 'mendoza',     nombre: 'Mendoza',     red: 'DACC_MZA',        tabla: 'lecturas', cadenciaH: 1, marca: true },
  { id: 'sipan',       nombre: 'SIPAN',       red: 'INTA_SIPAN_AV',   tabla: 'obs',      cadenciaH: 6, marca: false },
  { id: 'metar',       nombre: 'METAR',       red: null,              tabla: 'metar-r2', cadenciaH: 0.5, marca: false },
]);

export const POR_ID = Object.freeze(Object.fromEntries(REDES.map((r) => [r.id, r])));
