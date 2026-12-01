// HN AGRO · estaciones-parseo · WeatherLink público (Davis) → red WEATHERLINK_PUB. INTERNO por CHECK en la base: los
// términos de Davis prohíben los robots (Paso 0 139, fila 14); la bajada la autorizó el maker el 15/11 para uso interno.
// Lo que guarda la ronda (estaciones-privadas/ronda.mjs):
//   estaciones-internas/weatherlink/<día ARG>/<HHMM UTC>.jsonl   un renglón por estación: { id, leido: ISO, d: <detalle> }
//   estaciones-internas/weatherlink/indices/<día ARG>.json       [{ id, lat, lng, tb, … }] (sólo AR; tb = −1 = inactiva)
// [1/12] Las claves y las unidades están VERIFICADAS con una muestra real (ver FORMATO, abajo): la unidad va en un campo
// aparte (`*Unit`) y sólo con él se convierte. Las claves se buscan en CLAVES, arriba o un nivel adentro.
// Lo que no se entiende se descarta CONTADO (sólo los nombres de las claves, nunca los valores), no se adivina.
import { numero, numeroConUnidad, instante, enCajaAR, ID_OK, fAc, mphAms, kmhAms, inAmm, inhgAhpa, rumbo, sumar } from '../lib/comun.mjs';

export const RED = 'WEATHERLINK_PUB';
export const PREF = 'estaciones-internas/weatherlink/';
const META = { fuente: 'WeatherLink público (Davis)', permiso: 'interno' };
export const CLAVES = {
  instante: ['lastTimestamp', 'lastReceived', 'timestamp', 'ts'],
  edad: ['ageInSeconds', 'age'],
  nombre: ['stationName', 'name'],
  temp: ['temperature', 'temp', 'tempOut'],
  hum: ['humidity', 'hum', 'humOut'],
  viento: ['windSpeed', 'wind'],
  racha: ['windGust', 'gust'],
  dir: ['windDirection', 'windDir'],
  presion: ['barometer', 'pressure', 'bar'],
  lluvia_dia: ['rainDay', 'dailyRain', 'rainDaily'],
};

/** El primer valor no nulo de `claves`, arriba o un nivel adentro. */
export function valor(o, claves) {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return undefined;
  for (const k of claves) if (o[k] != null) return o[k];
  for (const v of Object.values(o)) if (v && typeof v === 'object' && !Array.isArray(v)) for (const k of claves) if (v[k] != null) return v[k];
  return undefined;
}
/* [1/12 · VERIFICADO con la muestra real] hn-cortex docs/estaciones-weatherlink-muestra-2026-11-26.jsonl (3 renglones de
   2026-11-26/0011.jsonl, identidad tachada): el valor viene SIN unidad («temperature":"60») y la unidad, en un campo APARTE
   («temperatureUnit":"&deg;F», «windSpeedUnit":"mph», «barometerUnit":"in Hg», «rainUnit":"in»); la humedad, en % sin campo;
   el instante, `lastTimestamp` (epoch en segundos). Regla: se convierte SÓLO con ese campo y contra una lista CERRADA de
   unidades; sin el campo, o con una unidad que no está en la lista, el valor va a `crudo` y la columna queda NULL. */
export const FORMATO = Object.freeze({ verificado: true, muestra: 'hn-cortex/docs/estaciones-weatherlink-muestra-2026-11-26.jsonl' });
export const CAMPO_UNIDAD = { temp: 'temperatureUnit', viento: 'windSpeedUnit', racha: 'windSpeedUnit', presion: 'barometerUnit', lluvia_dia: 'rainUnit' };
/* la unidad escrita → una de la lista cerrada (null = no está en la lista) */
export function unidadDe(u) {
  if (typeof u !== 'string') return null;
  const s = u.replace(/&deg;?/gi, '°').replace(/\s+/g, '').toLowerCase();
  return ({ '°f': 'F', 'f': 'F', '°c': 'C', 'c': 'C', 'mph': 'mph', 'km/h': 'kmh', 'kmh': 'kmh', 'm/s': 'ms', 'inhg': 'inHg', 'hpa': 'hPa',
    'mb': 'hPa', 'in': 'in', 'mm': 'mm' })[s] ?? null;
}
const CONVERTIR = {
  temp: { F: fAc, C: (x) => x },
  viento: { mph: mphAms, kmh: kmhAms, ms: (x) => x },
  presion: { inHg: inhgAhpa, hPa: (x) => x },
  lluvia_dia: { in: inAmm, mm: (x) => x },
};
CONVERTIR.racha = CONVERTIR.viento;
/** El valor de la variable `v` en la unidad de la base, o null (y el crudo anotado si había valor sin unidad válida). */
function convertido(d, v, crudo) {
  const x = numeroConUnidad(valor(d, CLAVES[v]));
  if (x == null) return null;
  const f = CONVERTIR[v][unidadDe(d[CAMPO_UNIDAD[v]])];
  if (!f) { crudo[v] = x; return null; }
  return f(x);
}

/** El índice de los días de la ventana → Map(id → { lat, lon, tb }) (el día más nuevo manda). */
export async function contexto({ almacen, dias }) {
  const indice = new Map();
  for (const dia of [...dias].sort()) {
    const b = await almacen.leer(`${PREF}indices/${dia}.json`);
    if (!b) continue;
    let lista;
    try { lista = JSON.parse(b.toString('utf8')); } catch { continue; }
    for (const s of Array.isArray(lista) ? lista : []) {
      if (s && s.id != null && ID_OK.test(String(s.id))) indice.set(String(s.id), { lat: numero(s.lat), lon: numero(s.lng ?? s.lon), tb: s.tb });
    }
  }
  return { indice };
}

/** El texto de un .jsonl → { leido (el mayor de los renglones), renglones }. */
export function abrir(texto) {
  const renglones = []; let leido = null;
  for (const linea of String(texto).split(/\r?\n/)) {
    if (!linea.trim()) continue;
    try {
      const o = JSON.parse(linea);
      const t = instante(o?.leido);
      if (t != null && (leido == null || t > leido)) leido = t;
      renglones.push(o);
    } catch { renglones.push({ roto: true }); }
  }
  return { leido: leido == null ? null : new Date(leido).toISOString(), renglones };
}

export function leer(obj, ctx = {}) {
  const indice = ctx.indice || new Map();
  const descartadas = {}; const claves_vistas = {};
  const lecturas = []; const nombres = new Map(); const vistas = new Set();
  for (const o of obj?.renglones || []) {
    if (o.roto) { sumar(descartadas, 'no_es_json'); continue; }
    const id = o && o.id != null ? String(o.id) : '';
    if (!ID_OK.test(id)) { sumar(descartadas, 'sin_id'); continue; }
    const d = o.d;
    if (!d || typeof d !== 'object' || Array.isArray(d)) { sumar(descartadas, 'sin_detalle'); continue; }
    vistas.add(id);
    const leido = instante(o.leido);
    let t = instante(valor(d, CLAVES.instante));
    const edad = numero(valor(d, CLAVES.edad));
    if (t == null && edad != null && leido != null) t = leido - edad * 1000;
    if (t == null) {
      sumar(descartadas, 'sin_instante');
      /* sólo NOMBRES de claves hechos de letras (nunca valores ni algo que pueda ser un id), para completar CLAVES */
      for (const k of Object.keys(d).slice(0, 30)) if (/^[A-Za-z_]{1,40}$/.test(k)) sumar(claves_vistas, k);
      continue;
    }
    const n = valor(d, CLAVES.nombre);
    if (typeof n === 'string' && n.trim()) nombres.set(id, n.trim().slice(0, 80));
    const crudo = {};
    lecturas.push({ estacion_id: id, instante: t, tipo: 'instantanea',
      temp_c: convertido(d, 'temp', crudo), hum_pct: numeroConUnidad(valor(d, CLAVES.hum)),
      viento_ms: convertido(d, 'viento', crudo), racha_ms: convertido(d, 'racha', crudo), viento_dir_gr: rumbo(valor(d, CLAVES.dir)),
      presion_hpa: convertido(d, 'presion', crudo), lluvia_dia_mm: convertido(d, 'lluvia_dia', crudo), crudo });
  }
  const ids = new Set([...indice.keys(), ...vistas]);
  const estaciones = [...ids].sort().map((id) => {
    const i = indice.get(id);
    const ok = i && enCajaAR(i.lat, i.lon);
    return { estacion_id: id, nombre: nombres.get(id) ?? null, lat: ok ? i.lat : null, lon: ok ? i.lon : null,
      fuente_ubicacion: i ? 'índice del mapa de WeatherLink' : null, precision_ubicacion: i ? 'declarada por el dueño' : null,
      activa: i ? i.tb !== -1 : true, metadatos: { ...META } };
  });
  return { red: RED, estaciones, lecturas, descartadas, claves_vistas };
}

export default { id: 'weatherlink', red: RED, ext: /\.jsonl$/, abrir, contexto, leer, FORMATO, unidadDe };
