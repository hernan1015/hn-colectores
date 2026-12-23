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
// La cabecera con `filas=` deja detectar un archivo CORTADO aunque el gzip cierre bien; además el crudo tiene que CUBRIR la
// hora (ver leerCrudo y COBERTURA_MIN: si no, entra como PARCIAL y sigue faltando). El checksum (sha256 de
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

// ---------- el nombre ORIGINAL que manda la torre (revisión n3 de Codex, bloqueante 1: path traversal) ----------
// El nombre que la torre pone en `?nombre=` (el de su datalogger, si usa un adaptador) NUNCA entra en una clave de
// almacenamiento: las claves se arman sólo con partes controladas (torre autenticada, tipo, sello y sha). Igual se valida
// ANTES de todo con una lista blanca, para cortar en la puerta cualquier intento: sólo letras ASCII, dígitos, «.», «_» y «-»,
// sin «..», empezando con letra o dígito, de 1 a NOMBRE_MAX caracteres. Nada de «/», «\», «%» (codificados), espacios ni NUL.
export const NOMBRE_MAX = 100;
export function nombreOriginalSeguro(nombre) {
  if (typeof nombre !== 'string') return false;
  if (nombre.length < 1 || nombre.length > NOMBRE_MAX) return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(nombre)) return false;
  return !nombre.includes('..');
}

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
// (v13/v14) el resumen llega por /archivo (≤ MAX_DIRECTO, 4 MB, sin comprimir): antes del split se CUENTAN los fines de
// línea y se MIDE cada línea sobre los bytes. Topes con la cuenta: un resumen trae como mucho 62 días de medias horas
// (MAX_FILAS_RESUMEN = 48 × 62 = 2976, lo mismo que un pedido de /pendientes) más 2 líneas de cabecera; la fila más larga
// posible son 2 sellos de 12 + 25 números de hasta 24 caracteres + 26 comas = 650 bytes → MAX_LINEA_RESUMEN = 1024 (la
// cabecera, con la torre de hasta 100, y la línea de columnas, de 204, también entran). Pasado: 422 sin reenvío.
export const MAX_FILAS_RESUMEN = 48 * 62;
export const MAX_LINEAS_RESUMEN = MAX_FILAS_RESUMEN + 2;
export const MAX_LINEA_RESUMEN = 1024;
export function leerResumen(buf, esperado = null) {
  let saltos = 0, ant = -1;
  for (let i = buf.indexOf(0x0a); i !== -1; ant = i, i = buf.indexOf(0x0a, i + 1)) {
    if (++saltos > MAX_LINEAS_RESUMEN) return { ok: false, definitivo: true, motivo: `el resumen pasa de ${MAX_LINEAS_RESUMEN} líneas (MAX_LINEAS_RESUMEN)` };
    if (i - ant - 1 > MAX_LINEA_RESUMEN) return { ok: false, definitivo: true, motivo: `la línea ${saltos} del resumen pasa de ${MAX_LINEA_RESUMEN} bytes (MAX_LINEA_RESUMEN)` };
  }
  if (buf.length - ant - 1 > MAX_LINEA_RESUMEN) return { ok: false, definitivo: true, motivo: `la última línea del resumen pasa de ${MAX_LINEA_RESUMEN} bytes (MAX_LINEA_RESUMEN)` };
  let txt;
  try { txt = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return { ok: false, motivo: 'no es UTF-8' }; }
  if (!txt.endsWith('\n')) return { ok: false, motivo: 'cortado (sin fin de línea final)' };
  const lineas = txt.split('\n').slice(0, -1);
  const cab = leerCabecera(lineas[0], 'resumen');
  if (!cab) return { ok: false, motivo: 'sin cabecera hn-torre resumen v1' };
  if (esperado && cab.torre !== esperado.torre) return { ok: false, motivo: 'la torre de la cabecera no es la del nombre' };
  const n = Number(cab.filas);
  if (!Number.isInteger(n) || n < 1) return { ok: false, motivo: 'filas= inválido' };
  if (n > MAX_FILAS_RESUMEN) return { ok: false, definitivo: true, motivo: `filas=${n} pasa de ${MAX_FILAS_RESUMEN} (MAX_FILAS_RESUMEN)` };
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

// ---------- la COBERTURA del crudo (revisión n3 de Codex, bloqueante 2) ----------
// Un crudo es COMPLETO sólo si cubre la hora: muestras esperadas = hz × duración (3600 s; `crudoSegundos` de la torre en
// TORRES_CONFIG existe SÓLO para el simulador, que genera horas reducidas), con una TOLERANCIA del 1 %: al menos el 99 %
// (COBERTURA_MIN) de las ranuras de 1/hz s de la hora tienen que tener una muestra VÁLIDA. Una muestra es válida si:
//   · su SEG es un número, dentro de [0, duración) y MAYOR que el de la anterior (tiempos monótonos dentro de la hora);
//   · cae en una ranura propia (dos muestras en la misma ranura de 1/hz cuentan una vez: no se «cubre» apretando filas);
//   · U, V, W, TS, CO2 y H2O son números finitos, distintos de -9999 y dentro de un rango físico (RANGO_CRUDO).
// Lo ESTRUCTURAL roto (gzip, cabecera, filas= que no coincide, columnas) se rechaza (422: llegó roto, la torre reenvía).
// Lo que llega entero pero NO cubre la hora (pocas filas, tiempos fuera de la hora o hacia atrás, valores inválidos, hz
// distinto del declarado para la torre) se acepta como PARCIAL: se guarda aparte (crudo-parcial/) y el inventario lo sigue
// contando como FALTANTE (y lo lista en «parciales»), nunca como presente.
export const COBERTURA_MIN = 0.99;
// (v12/v13) TOPES del crudo, con la cuenta (revisión n3 v13 de Codex). El crudo canónico lo escribe escribirCrudo con
// `join(',')` de números de JS: el número más largo que puede salir es de 24 caracteres (-1.7976931348623157e+308), SEG va
// con 3 decimales (hasta 3599.999, 8) y son 10 columnas: la fila más larga posible es 8 + 9 × 24 + 9 comas = 233 bytes
// (+ el fin de línea). MAX_LINEA = 256 (también alcanza para la cabecera: ~60 bytes + la torre, que tiene hasta 100).
// MAX_FILAS = la frecuencia máxima (100 Hz, el tope de hz=) × la hora (3600 s) + 1 % de margen = 363 600.
// MAX_DESCOMPRIMIDO ≥ (MAX_FILAS + 2 de cabecera) × (MAX_LINEA + 1 del fin de línea) = 93 445 714 bytes → 96 MiB (con 64 MiB, un crudo
// válido de 100 Hz con números largos se rechazaba). Pasado cualquiera de los tres: 422 con motivo, sin pedir reenvío.
export const MAX_LINEA = 256;
export const MAX_FILAS = Math.round(100 * 3600 * 1.01);
export const MAX_DESCOMPRIMIDO = 96 * 1024 * 1024;
// CO2 y H2O: las unidades cambian con el instrumento (densidad o fracción molar) y el ruido puede dar valores apenas negativos:
// para ellos sólo se exige un número finito, distinto de -9999 y de magnitud razonable.
export const RANGO_CRUDO = Object.freeze({ U: [-60, 60], V: [-60, 60], W: [-20, 20], TS: [-60, 70], CO2: [-1e5, 1e5], H2O: [-1e5, 1e5] });
const I_MED = ['U', 'V', 'W', 'TS', 'CO2', 'H2O'].map((c) => [c, COLUMNAS_CRUDO.indexOf(c)]);

/**
 * Valida un crudo y mide su COBERTURA de la hora. No devuelve las filas (pueden ser 72 000) salvo con `conFilas`.
 * opciones: { segundos = 3600, hz = null (el declarado para la torre: si no coincide, es parcial), conFilas = false }
 * → { ok: false, motivo }   (roto: 422)
 * | { ok: true, hz, filas, esperadas, validas, cobertura, parcial, motivoParcial, datos }
 */
export function leerCrudo(buf, esperado = null, { conFilas = false, segundos = 3600, hz: hzDeclarado = null } = {}) {
  let raw;
  try { raw = zlib.gunzipSync(buf, { maxOutputLength: MAX_DESCOMPRIMIDO }); } catch (e) {
    if (e && (e.code === 'ERR_BUFFER_TOO_LARGE' || e instanceof RangeError)) return { ok: false, definitivo: true, motivo: `descomprimido pasa de ${MAX_DESCOMPRIMIDO} bytes (¿bomba de gzip?)` };
    return { ok: false, motivo: 'gzip roto o cortado' };
  }
  if (!raw.length || raw[raw.length - 1] !== 0x0a) return { ok: false, motivo: 'cortado (sin fin de línea final)' };
  // (v13) parseo INCREMENTAL: línea por línea sobre el búfer, sin un split global ni el texto entero en memoria; cada línea
  // se mide ANTES de convertirla a texto
  let pos = 0, nro = 0;
  const LARGA = Symbol('larga');
  const sigLinea = () => { const fin = raw.indexOf(0x0a, pos); nro++; if (fin - pos > MAX_LINEA) return LARGA; const l = raw.toString('utf8', pos, fin); pos = fin + 1; return l; };
  const larga = () => ({ ok: false, definitivo: true, motivo: `la línea ${nro} pasa de ${MAX_LINEA} bytes (MAX_LINEA)` });
  const l0 = sigLinea();
  if (l0 === LARGA) return larga();
  const cab = leerCabecera(l0, 'crudo');
  if (!cab) return { ok: false, motivo: 'sin cabecera hn-torre crudo v1' };
  if (esperado && (cab.torre !== esperado.torre || deSello(cab.inicio) !== esperado.ms)) return { ok: false, motivo: 'la cabecera no coincide con el nombre' };
  const n = Number(cab.filas), hz = Number(cab.hz);
  if (!Number.isInteger(n) || n < 1 || !(hz >= 1 && hz <= 100)) return { ok: false, motivo: 'filas= o hz= inválido' };
  if (n > MAX_FILAS) return { ok: false, definitivo: true, motivo: `filas=${n} pasa de ${MAX_FILAS} (MAX_FILAS: 100 Hz × 3600 s + 1 %)` };
  const l1 = pos < raw.length ? sigLinea() : '';
  if (l1 === LARGA) return larga();
  if (l1 !== COLUMNAS_CRUDO.join(',')) return { ok: false, motivo: 'columnas del crudo distintas de las del formato' };
  const nc = COLUMNAS_CRUDO.length;
  const filas = conFilas ? [] : null;
  const dur = Number(segundos) > 0 ? Number(segundos) : 3600;
  const esperadas = Math.max(1, Math.round(hz * dur));
  const ranuras = new Uint8Array(esperadas);
  let validas = 0, antSeg = -Infinity, fueraHora = 0, atras = 0, invalidos = 0;
  let leidas = 0;
  while (pos < raw.length) {
    if (leidas === n) return { ok: false, motivo: `filas: dice ${n}, trae más` };   // se corta acá: nunca se recorre lo que sobra
    const l = sigLinea();
    if (l === LARGA) return larga();
    leidas++;
    const v = l.split(',');
    if (v.length !== nc) return { ok: false, motivo: `una fila con otra cantidad de columnas (línea ${nro})` };
    if (conFilas) filas.push(v.map(Number));
    const seg = v[0] === '' ? NaN : Number(v[0]);
    if (!Number.isFinite(seg) || seg < 0 || seg >= dur) { fueraHora++; continue; }
    if (!(seg > antSeg)) { atras++; continue; }
    antSeg = seg;
    let sana = true;
    for (const [c, j] of I_MED) {
      const x = v[j] === '' ? NaN : Number(v[j]);
      if (!Number.isFinite(x) || x === FALTA || x < RANGO_CRUDO[c][0] || x > RANGO_CRUDO[c][1]) { sana = false; break; }
    }
    if (!sana) { invalidos++; continue; }
    const k = Math.min(esperadas - 1, Math.floor(seg * hz + 1e-6));
    if (!ranuras[k]) { ranuras[k] = 1; validas++; }
  }
  if (leidas !== n) return { ok: false, motivo: `filas: dice ${n}, trae ${leidas}` };
  const cobertura = validas / esperadas;
  const otroHz = hzDeclarado != null && Number(hzDeclarado) !== hz;
  const motivos = [];
  if (otroHz) motivos.push(`hz=${hz}, pero la torre está declarada a ${hzDeclarado} Hz`);
  if (cobertura < COBERTURA_MIN) motivos.push(`cubre el ${Math.floor(cobertura * 1000) / 10} % de la hora (${validas} de ${esperadas} muestras válidas)`);
  if (fueraHora) motivos.push(`${fueraHora} muestra(s) con el tiempo fuera de la hora`);
  if (atras) motivos.push(`${atras} muestra(s) con el tiempo hacia atrás o repetido`);
  if (invalidos) motivos.push(`${invalidos} muestra(s) con valores inválidos`);
  const parcial = otroHz || cobertura < COBERTURA_MIN;
  return { ok: true, hz, filas: n, esperadas, validas, cobertura, parcial, motivoParcial: parcial ? motivos.join('; ') : null, datos: filas };
}

/** Valida según el tipo del nombre. `opciones` = las del crudo ({ segundos, hz }, de la configuración de la torre). */
export function validar(nombre, buf, opciones = {}) {
  const n = leerNombre(nombre);
  if (!n) return { ok: false, motivo: 'nombre fuera del formato' };
  const r = n.tipo === 'resumen' ? leerResumen(buf, n) : leerCrudo(buf, n, opciones);
  return { ...r, n };
}
