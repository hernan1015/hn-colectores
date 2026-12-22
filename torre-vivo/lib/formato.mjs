// HN AGRO · torre en vivo · EL FORMATO ABIERTO de la torre (sin marca). USO INTERNO.
// Dos archivos, los dos texto plano (CSV UTF-8), con una línea de cabecera propia que dice qué son y cuántas filas traen:
//
//   RESUMEN de media hora  ·  <torre>_resumen_<AAAAMMDDHHMM>.csv        (la hora es el FIN del período, UTC)
//     # hn-torre resumen v1 torre=<id> filas=1
//     TIMESTAMP_START,TIMESTAMP_END,FC,LE,H,...            (nombres de variables al estilo AmeriFlux/FLUXNET)
//     201812010000,201812010030,-3.1,120.4,...             (faltante = -9999)
//
//   CRUDO de alta frecuencia  ·  <torre>_crudo_<AAAAMMDDHH>00.csv.gz   (la hora es el INICIO de la hora, UTC)
//     # hn-torre crudo v1 torre=<id> hz=20 filas=72000 inicio=201812010000
//     SEG,U,V,W,TS,CO2,H2O,DIAG_SONIC,DIAG_IRGA,SIGNAL
//     0.00,1.234,-0.456,0.012,25.31,16.02,812.3,0,0,96
//
// La cabecera con `filas=` es lo que deja detectar un archivo CORTADO aunque el gzip cierre bien. El checksum (sha256 de
// los bytes tal como viajan) lo manda la torre aparte, en el pedido. Cualquier otro formato entra por un ADAPTADOR
// (adaptadores/), que lo pasa a éste: el receptor nunca exige una marca de torre.
import zlib from 'node:zlib';
import crypto from 'node:crypto';

export const H = 3600e3, MEDIA = 1800e3;
export const FALTA = -9999;
export const ID_TORRE = /^[a-z0-9][a-z0-9-]{1,31}$/;

/** Las columnas del resumen. Las OBLIGATORIAS tienen que estar; las demás pueden faltar (quedan en -9999). */
export const COLUMNAS_RESUMEN = Object.freeze([
  'TIMESTAMP_START', 'TIMESTAMP_END',
  // flujos (µmol m-2 s-1, W m-2) y turbulencia
  'FC', 'LE', 'H', 'USTAR', 'WS', 'WD', 'W_MEAN', 'FC_SSITC_TEST',
  // meteorología y energía (°C, %, kPa, mm, W m-2)
  'TA', 'RH', 'PA', 'P', 'SW_IN', 'NETRAD', 'G',
  // concentraciones medias del analizador (µmol mol-1, mmol mol-1)
  'CO2', 'H2O',
  // diagnósticos (todos en la media hora)
  'SIGNAL_IRGA',            // intensidad de señal relativa del analizador, %
  'DIAG_IRGA_FRAC',         // fracción de muestras con alguna bandera del analizador, 0-1
  'DESCARTES_SONIC_FRAC',   // fracción de muestras del sónico descartadas o con bandera, 0-1
  'V_BAT', 'I_CARGA',       // batería (V) y corriente de carga solar (A)
  'T_GABINETE', 'RH_GABINETE',
  'DERIVA_RELOJ_S',         // hora de la torre − hora de referencia (GPS/NTP), s
]);
export const OBLIGATORIAS_RESUMEN = Object.freeze(['TIMESTAMP_START', 'TIMESTAMP_END', 'FC', 'LE', 'H', 'USTAR']);
export const COLUMNAS_CRUDO = Object.freeze(['SEG', 'U', 'V', 'W', 'TS', 'CO2', 'H2O', 'DIAG_SONIC', 'DIAG_IRGA', 'SIGNAL']);

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// ---------- tiempos ----------
const p2 = (n) => String(n).padStart(2, '0');
/** ms → AAAAMMDDHHMM (UTC). */
export function sello(ms) { const d = new Date(ms); return `${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}`; }
/** AAAAMMDDHHMM → ms (UTC), o null. */
export function deSello(s) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(String(s));
  if (!m) return null;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  return sello(ms) === String(s) ? ms : null;      // rechaza 2018-02-30 y cosas así
}
export const diaUTC = (ms) => new Date(ms).toISOString().slice(0, 10);

// ---------- nombres ----------
/** Nombre → { torre, tipo: 'resumen'|'crudo', ms (fin de la media hora | inicio de la hora), sello } o null. */
export function leerNombre(nombre) {
  const m = /^([a-z0-9][a-z0-9-]{1,31})_(resumen|crudo)_(\d{12})\.(csv|csv\.gz)$/.exec(String(nombre));
  if (!m) return null;
  const [, torre, tipo, s, ext] = m;
  const ms = deSello(s);
  if (ms == null) return null;
  if (tipo === 'resumen' && (ext !== 'csv' || ms % MEDIA)) return null;
  if (tipo === 'crudo' && (ext !== 'csv.gz' || ms % H)) return null;
  return { torre, tipo, ms, sello: s };
}
export const nombreResumen = (torre, finMs) => `${torre}_resumen_${sello(finMs)}.csv`;
export const nombreCrudo = (torre, inicioMs) => `${torre}_crudo_${sello(inicioMs)}.csv.gz`;

/** La clave de R2 de un archivo YA validado: torres/<id>/<tipo>/<día UTC del inicio del período>/<sello>.<ext>. */
export function claveDe(n) {
  const inicio = n.tipo === 'resumen' ? n.ms - MEDIA : n.ms;
  return `torres/${n.torre}/${n.tipo}/${diaUTC(inicio)}/${n.sello}.${n.tipo === 'resumen' ? 'csv' : 'csv.gz'}`;
}
/** Inverso de claveDe → { torre, tipo, ms, sello } o null. */
export function deClave(clave) {
  const m = /^torres\/([a-z0-9-]+)\/(resumen|crudo)\/\d{4}-\d{2}-\d{2}\/(\d{12})\.(csv|csv\.gz)$/.exec(String(clave));
  if (!m) return null;
  return leerNombre(`${m[1]}_${m[2]}_${m[3]}.${m[4]}`);
}

// ---------- cabecera ----------
function leerCabecera(linea, tipo) {
  const m = new RegExp(`^# hn-torre ${tipo} v1 (.*)$`).exec(linea || '');
  if (!m) return null;
  const kv = {};
  for (const par of m[1].trim().split(/\s+/)) { const i = par.indexOf('='); if (i > 0) kv[par.slice(0, i)] = par.slice(i + 1); }
  return kv;
}

// ---------- el RESUMEN ----------
/** Filas (objetos) → texto del archivo. Las columnas que no vienen salen en -9999. */
export function escribirResumen(torre, filas) {
  const out = [`# hn-torre resumen v1 torre=${torre} filas=${filas.length}`, COLUMNAS_RESUMEN.join(',')];
  for (const f of filas) out.push(COLUMNAS_RESUMEN.map((c) => {
    const v = f[c];
    if (c === 'TIMESTAMP_START' || c === 'TIMESTAMP_END') return String(v);
    return v == null || !Number.isFinite(+v) ? String(FALTA) : String(Math.round(+v * 1e4) / 1e4);
  }).join(','));
  return out.join('\n') + '\n';
}

/**
 * Valida y lee un resumen. `esperado` = leerNombre(nombre) (para cruzar torre y hora).
 * → { ok: true, filas: [obj] } | { ok: false, motivo }
 */
export function leerResumen(buf, esperado = null) {
  let txt;
  try { txt = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return { ok: false, motivo: 'no es UTF-8' }; }
  if (!txt.endsWith('\n')) return { ok: false, motivo: 'cortado (sin fin de línea final)' };
  const lineas = txt.split('\n').slice(0, -1);
  const cab = leerCabecera(lineas[0], 'resumen');
  if (!cab) return { ok: false, motivo: 'sin cabecera hn-torre resumen v1' };
  if (esperado && cab.torre !== esperado.torre) return { ok: false, motivo: 'la torre de la cabecera no es la del nombre' };
  const n = Number(cab.filas);
  if (!Number.isInteger(n) || n < 1) return { ok: false, motivo: 'filas= inválido' };
  const cols = (lineas[1] || '').split(',');
  for (const c of OBLIGATORIAS_RESUMEN) if (!cols.includes(c)) return { ok: false, motivo: `falta la columna ${c}` };
  const datos = lineas.slice(2);
  if (datos.length !== n) return { ok: false, motivo: `filas: dice ${n}, trae ${datos.length}` };
  const filas = [];
  let antFin = null;
  for (const l of datos) {
    const v = l.split(',');
    if (v.length !== cols.length) return { ok: false, motivo: 'una fila con otra cantidad de columnas' };
    const f = {};
    for (let i = 0; i < cols.length; i++) {
      const c = cols[i];
      if (c === 'TIMESTAMP_START' || c === 'TIMESTAMP_END') { f[c] = v[i]; continue; }
      const x = Number(v[i]);
      if (v[i] === '' || !Number.isFinite(x)) return { ok: false, motivo: `valor no numérico en ${c}` };
      f[c] = x === FALTA ? null : x;
    }
    const ini = deSello(f.TIMESTAMP_START), fin = deSello(f.TIMESTAMP_END);
    if (ini == null || fin == null || fin - ini !== MEDIA) return { ok: false, motivo: 'TIMESTAMP inválido (no es media hora)' };
    if (antFin != null && ini !== antFin) return { ok: false, motivo: 'las filas no son consecutivas' };
    antFin = fin;
    f.ms = fin;
    filas.push(f);
  }
  if (esperado && filas[filas.length - 1].ms !== esperado.ms) return { ok: false, motivo: 'la hora del nombre no es la de la última fila' };
  return { ok: true, filas };
}

// ---------- el CRUDO ----------
/** Filas (arrays en el orden de COLUMNAS_CRUDO) → gzip del archivo. */
export function escribirCrudo(torre, inicioMs, hz, filas, nivel = 6) {
  const out = [`# hn-torre crudo v1 torre=${torre} hz=${hz} filas=${filas.length} inicio=${sello(inicioMs)}`, COLUMNAS_CRUDO.join(',')];
  for (const f of filas) out.push(f.join(','));
  return zlib.gzipSync(Buffer.from(out.join('\n') + '\n'), { level: nivel });
}

/**
 * Valida un crudo (gzip entero, cabecera, cantidad de filas, columnas). No devuelve las filas (pueden ser 72 000):
 * con `conFilas` sí (para los tests y el control de covarianzas del simulador).
 */
export function leerCrudo(buf, esperado = null, { conFilas = false } = {}) {
  let txt;
  try { txt = zlib.gunzipSync(buf).toString('utf8'); } catch { return { ok: false, motivo: 'gzip roto o cortado' }; }
  if (!txt.endsWith('\n')) return { ok: false, motivo: 'cortado (sin fin de línea final)' };
  const lineas = txt.split('\n').slice(0, -1);
  const cab = leerCabecera(lineas[0], 'crudo');
  if (!cab) return { ok: false, motivo: 'sin cabecera hn-torre crudo v1' };
  if (esperado && (cab.torre !== esperado.torre || deSello(cab.inicio) !== esperado.ms)) return { ok: false, motivo: 'la cabecera no coincide con el nombre' };
  const n = Number(cab.filas), hz = Number(cab.hz);
  if (!Number.isInteger(n) || n < 1 || !(hz > 0 && hz <= 100)) return { ok: false, motivo: 'filas= o hz= inválido' };
  if ((lineas[1] || '') !== COLUMNAS_CRUDO.join(',')) return { ok: false, motivo: 'columnas del crudo distintas de las del formato' };
  if (lineas.length - 2 !== n) return { ok: false, motivo: `filas: dice ${n}, trae ${lineas.length - 2}` };
  const nc = COLUMNAS_CRUDO.length;
  const filas = conFilas ? [] : null;
  for (let i = 2; i < lineas.length; i++) {
    const v = lineas[i].split(',');
    if (v.length !== nc) return { ok: false, motivo: 'una fila con otra cantidad de columnas' };
    if (conFilas) filas.push(v.map(Number));
  }
  return { ok: true, hz, filas: n, datos: filas };
}

/** Valida según el tipo del nombre. */
export function validar(nombre, buf) {
  const n = leerNombre(nombre);
  if (!n) return { ok: false, motivo: 'nombre fuera del formato' };
  const r = n.tipo === 'resumen' ? leerResumen(buf, n) : leerCrudo(buf, n);
  return { ...r, n };
}
