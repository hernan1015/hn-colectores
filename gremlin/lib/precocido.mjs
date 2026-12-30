// HN AGRO · [r77 · 18/11/2026] LAS TESELAS DE SATCHI YA REPROYECTADAS («PRECOCIDAS»): GeoColor y GREMLIN de CIRA/RAMMB SLIDER,
// en el depósito PÚBLICO de SATCHI, para que la película satelital arranque en 1-2 s. Ver gremlin/LEEME-precocido.md.
// [r2 · T1 · 24/12/2026] EL VISIBLE (band_02) SALE DEL PRECOCIDO (pedido de local 2026-12-24_1133, con el OK del maker: bajar las
// operaciones clase A de R2). De noche no muestra nada y a z3-z5 de día se ve como GeoColor. Queda en PRODUCTOS_RETIRADOS: no se le
// pide nada a SLIDER ni se escribe ninguna tesela nueva. LO QUE YA HABÍA NO SE TOCA (pedido del coordinador, 24/12: borrar necesita el OK
// del maker): con DRENAR_RETIRADOS = false (así viene) ni se lee su índice. Con el OK, DRENAR_RETIRADOS = true lo DRENA: su índice pasa
// por la retención diferida de siempre hasta quedar vacío, con `retirado: true`, y se borran sus teselas; drenado, no se le escribe más.
// [r2 · índice retirado · 24/12/2026] (pedidos de local 2026-12-24_1533 y _1541, el OK del maker por el canal; las llaves las prende el
// coordinador) EL ORDEN QUE NO DEJA NADA HUÉRFANO: 1) DRENAR_RETIRADOS borra las teselas guiándose por el índice viejo (la primera corrida
// pasa todos sus tiempos a `borrar` y el índice ya no ofrece nada al relevo; las siguientes borran hasta TOPE_BORRADOS por corrida);
// 2) recién cuando el índice no nombra ninguna tesela (`tiempos` y `borrar` vacíos, `retirado: true`), BORRAR_INDICE_RETIRADOS = true lo
// borra con UN DELETE (gratis), una vez. Un índice que todavía nombra teselas NUNCA se borra: es lo único que dice cuáles son. Cada
// corrida con un retirado en drenado dice, sólo con números, cuántas teselas borró y cuántas quedan. Las dos llaves vienen en false.
//
// Una corrida, por cada producto: 1 pedido a latest_times.json; después, los tiempos que faltan dentro de la retención, DEL MÁS NUEVO
// AL MÁS VIEJO (la película arranca por el último), intercalando los productos. Para cada tiempo se piden las nativas de SLIDER que
// hacen falta para TODAS sus teselas de Leaflet de Z_MIN a Z_MAX dentro del recorte del relevo, se reproyecta cada tesela con LA MISMA
// cuenta que el relevo (lib/satelite-slider.copia.mjs, copia textual del de hn-agro) y se guarda en
//     slider/{producto}/{tiempo}/{z}/{x}/{y}.png        (inmutable: un tiempo cerrado de SLIDER no cambia)
//     slider/{producto}/indice.json                     (qué tiempos están, completos o no; lo lee el relevo de hn-agro)
// [r2 · T2 · 24/12/2026] z5 SÓLO EN LA CAJA DE LA ARGENTINA Y SUS BORDES (pedido de local 2026-12-24_1133, OK del maker): z3 y z4
// siguen para todo el recorte (Sudamérica); z5, sólo en CAJA_Z5 (la Argentina con Malvinas, más UNA tesela z5 de borde). Fuera de la
// caja, z5 lo arma el relevo en vivo. El índice lo dice en `caja` (en teselas por zoom, el formato x0/x1/y0/y1 del relevo). El
// borrado usa SIEMPRE la geometría entera (sin la caja), así también se van las z5 de afuera que escribió la versión anterior.
// [r2 · T3 · 24/12/2026] SÓLO SE MIDE CUÁNTAS TESELAS SALEN TRANSPARENTES (alfa 0 en los 65.536 píxeles), por producto y zoom, separando
// las que tuvieron TODAS sus nativas («ok») de las que tuvieron alguna falla («falla»). TODAVÍA SE ESCRIBEN TODAS, igual que antes. El
// conteo va al registro (sólo números) y al índice que ya se escribe, sin PUT de más: en cada tiempo (`tr`) y acumulado por día UTC del
// tiempo (`transparentes`, los últimos DIAS_MEDICION días). Un tiempo que se rehace descuenta su medición anterior: no se cuenta dos veces.
// [r2 · T5 · 24/12/2026] EL CONTADOR DEL MES (clase A de R2), SIN ESCRITURAS DE MÁS: cada índice que ya se escribe lleva `operaciones`,
// el acumulado del mes UTC de las operaciones clase A que hace ESTE precocido (cada intento de PUT, con los reintentos y los índices; un
// LIST también contaría), más las clase B aparte. Al empezar se lee de los índices anteriores (el MAYOR del mes: el último que quedó
// escrito), así sobrevive a los reinicios; el workflow serializa las corridas (concurrency), así que no hay dos sumando a la vez.
// LA PROYECCIÓN «DE TODA LA CUENTA» NO ES EL TOTAL REAL: es lo del precocido proyectado al fin de mes MÁS UN MARGEN FIJO para los otros
// depósitos (MARGEN_OTROS_30D, ~193 k por 30 días; PRECOCIDO_MARGEN_OTROS_30D lo cambia). Si pasa de UMBRAL_CLASE_A (850 k): UN mail de
// salud por mes (el SMTP del vigía, vigia/lib/correo.mjs) y se apagan los TRABAJOS_NO_ESENCIALES. GREMLIN y GeoColor NUNCA: nada de
// esto los espacia ni los recorta (ningún trabajo esencial puede estar en la lista: el módulo no carga).
// LA REGLA DE LA _v1829: un fallo parcial nunca es una imagen buena. Una tesela a la que le faltó una nativa NO SE ESCRIBE (la página y el
// relevo, al no encontrarla, van a CIRA como hoy); el tiempo queda «incompleto» con la cantidad que falta, y se reintenta.
// EL ORDEN DE LAS ESCRITURAS: primero las teselas, después el índice (el índice nunca nombra un tiempo cuyas teselas no estén). Al borrar,
// al revés: primero el índice (el tiempo deja de figurar), después las teselas.
// LA RETENCIÓN: RETENCION_H (6 h por defecto; de 1 a 24), medida contra SLIDER (el tiempo más nuevo de latest_times), no contra el reloj.
// [Codex n3-r77-colector · 1 y 2] EL BORRADO ES DIFERIDO: un tiempo vencido sale del índice y pasa a `borrar` con la hora en que salió;
// sus teselas se borran recién en una corrida POSTERIOR, a más de ESPERA_BORRADO_MS (5 min: el max-age del índice, 30 s, la memoria del
// relevo, 60 s, y margen). `tiempos` y `borrar` tienen que ser disjuntos; `borrar` sólo acepta tiempos con forma válida, que ya
// salieron del índice y que están vencidos según SLIDER. Si el índice no valida, o el reloj y SLIDER difieren en más de 1 h, NO SE BORRA
// NADA. DELETE de R2 es gratis; con un tope por corrida, lo que no se llegó a borrar queda para la próxima.
// [Codex n3-r77 pelicula · 3] LA HORA EN EL PNG: cada tesela lleva un chunk tEXt «hn-slider» = «producto/tiempo/z/x/y»; el relevo de hn-agro
// sirve una tesela del depósito sólo si su etiqueta es exactamente la pedida (un PNG íntegro de otra hora o de otro lugar no pasa).
// [r77 · reintento, 18/11] LOS 5xx Y LOS ERRORES DE RED DE R2 SE REINTENTAN (la primera corrida real cortó con un 500 al 5.º tiempo):
// cada PUT y cada DELETE, hasta REINTENTO_ESPERAS_MS.length + 1 intentos, con espera exponencial y jitter, sin pasarse del presupuesto de
// la corrida (PRESUPUESTO_MS, debajo del timeout de 9 min del workflow). Un 4xx NO se reintenta: es configuración (403, 400) y corta,
// como antes. Una tesela que no se pudo escribir deja su tiempo SIN PUBLICAR (el índice no lo nombra ni le cuenta un intento: la
// próxima corrida lo rehace) y la corrida sigue con el siguiente; con TOPE_ESCRITURAS_FALLIDAS fallidas en la corrida, se corta
// (error:almacen tope-de-fallas). La escritura del índice se reintenta igual; si al final falla, en esa corrida NO SE BORRA NADA.
// En el registro: «reintento:almacen http 500 (2/4)» y el total al final. Nunca el mensaje.
// El almacén (R2 o carpeta) y fetch vienen de afuera, para probar sin red. Se imprimen SÓLO CANTIDADES (el registro de Actions es público).
import { crc32 } from './slider.mjs';
import {
  PRODUCTOS, RECORTE, TESELA, TESELA_SLIDER, CITA, CITA_GREMLIN, UA as UA_RELEVO,
  rutaTiempos, rutaNativa, normalizarTiempos, tiempoMs, validarTesela, nativasDe, enteraDeNoche, reproyectar, codificarPng,
  decodificarPng, motivoPngMalo,
} from './satelite-slider.copia.mjs';

export const BASE = 'https://slider.cira.colostate.edu/';
export const UA = UA_RELEVO;                         // 'hn-colector/1.0', el mismo del relevo y de gremlin
export const RAIZ = 'slider';
export const PRODUCTOS_PRE = Object.freeze(['geocolor', 'gremlin']);
/** [r2 · T1] los que ya no se precocinan: sólo se drena lo que quedó (retención diferida, sin pedidos a SLIDER ni teselas nuevas) */
export const PRODUCTOS_RETIRADOS = Object.freeze(['band_02']);
/** [r2 · T1] ¿se drena lo que quedó de los retirados? NO sin el OK del maker (borra teselas de R2). Con el OK, true. */
export const DRENAR_RETIRADOS = false;
/** [r2 · índice retirado] ¿se borra el índice de un retirado YA DRENADO (sin tiempos ni `borrar`, con `retirado: true`)? NO sin el OK del
 *  maker. Con el OK, true. Nunca antes del drenado: un índice que todavía nombra teselas no se toca (quedarían huérfanas). */
export const BORRAR_INDICE_RETIRADOS = false;
export const Z_MIN = 3, Z_MAX = 5;                   // la vista continente: hasta el zoom 6 del mapa la página pide z5 como máximo
export const RETENCION_DEF_H = 6, RETENCION_MIN_H = 1, RETENCION_MAX_H = 24;
export const TOPE_DEFECTO = 120, TOPE_MIN = 20, TOPE_MAX = 400;   // pedidos a SLIDER por corrida (los latest_times incluidos)
export const PAUSA_MS = 1000;
export const MAX_INTENTOS = 4;
export const FALLAS_SEGUIDAS_CORTE = 3;
export const TOPE_BORRADOS = 3000, PARALELO = 8, PARALELO_ESCRITURA = 8;
export const DESFASE_MAX_MS = 3600e3;      // [Codex · 2] reloj contra SLIDER: más de 1 h de diferencia, no se borra nada
export const ESPERA_BORRADO_MS = 5 * 60e3;  // [Codex · 1] lo que salió del índice se borra recién en una corrida posterior
export const CLAVE_ETIQUETA = 'hn-slider';
/** la etiqueta de una tesela (la que lleva su PNG en tEXt) */
export const etiqueta = (prod, t, z, x, y) => prod + '/' + t + '/' + z + '/' + x + '/' + y;
/** PNG + un chunk tEXt «hn-slider» con la etiqueta, después del IHDR (ancillary: el PNG sigue siendo el mismo para cualquier lector) */
export function conEtiqueta(png, texto) {
  const datos = Buffer.from(CLAVE_ETIQUETA + '\0' + texto, 'latin1');
  const t = Buffer.concat([Buffer.from('tEXt', 'latin1'), datos]);
  const l = Buffer.alloc(4); l.writeUInt32BE(datos.length);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc32(t));
  const b = Buffer.from(png), finIhdr = 8 + 12 + 13;
  return Buffer.concat([b.subarray(0, finIhdr), l, t, c, b.subarray(finIhdr)]);
}
/** [Codex · 3] el error, en una CATEGORÍA FIJA y un código HTTP numérico si lo hay: nunca el mensaje (el registro de Actions es público) */
export function categoriaError(e) {
  if (e && typeof e.categoria === 'string' && /^error:[a-z]+( [a-z-]+)?$/.test(e.categoria)) return e.categoria;
  const m = String((e && e.message) || ''), http = /\bHTTP (\d{3})\b/.exec(m);
  const cat = /^R2 |almac/i.test(m) || (e && e.almacen) ? 'error:almacen' : e && (e.name === 'AbortError' || e.name === 'TimeoutError' || e.name === 'TypeError') ? 'error:red' : 'error:interno';
  return cat + (http ? ' http ' + http[1] : '');
}
// ---------- el reintento ante R2 (5xx o red; un 4xx no) ----------
export const REINTENTO_ESPERAS_MS = Object.freeze([500, 1500, 4000]);   // 4 intentos en total
export const TOPE_ESCRITURAS_FALLIDAS = 20;   // PUT que fallaron después de los reintentos, en la corrida: se corta
export const PRESUPUESTO_MS = 7 * 60e3;       // el workflow corta a los 9 min: lo que no entra queda para la próxima
/** el código HTTP del error del almacén («R2 escribir: HTTP 500»), o null */
export const httpDe = (e) => { const h = /\bHTTP (\d{3})\b/.exec(String((e && e.message) || '')); return h ? Number(h[1]) : null; };
/** se reintenta un 5xx o un error de red (fetch falló, se colgó); un 4xx u otra cosa, no */
export function reintentable(e) {
  const st = httpDe(e);
  if (st != null) return st >= 500;
  return !!e && (e.name === 'TypeError' || e.name === 'AbortError' || e.name === 'TimeoutError');
}
/** fn() con reintentos: la espera i es REINTENTO_ESPERAS_MS[i] × (0,75 a 1,25); no espera más allá de `vence` (reloj()). */
export async function conReintento(fn, { esperar, log, reloj = Date.now, vence = Infinity, azar = Math.random, cuenta = { reintentos: 0 } } = {}) {
  const total = REINTENTO_ESPERAS_MS.length + 1;
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      if (!reintentable(e) || i >= REINTENTO_ESPERAS_MS.length) throw e;
      const ms = Math.round(REINTENTO_ESPERAS_MS[i] * (0.75 + 0.5 * azar()));
      if (reloj() + ms > vence) throw e;   // el presupuesto de la corrida
      cuenta.reintentos++;
      log(`precocido: reintento:${categoriaError(e).replace(/^error:/, '')} (${i + 2}/${total})`);
      await esperar(ms);
    }
  }
}
// ---------- [r2 · T3] la medición de las transparentes ----------
export const DIAS_MEDICION = 14;
/** ¿alfa 0 en todos los píxeles? (RGBA) */
export function todaTransparente(rgba) { for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 0) return false; return true; }
/** la medición de un tiempo, vacía: por zoom [teselas, con_falla, transparentes_ok, transparentes_con_falla] */
export const medicionVacia = (zMin, zMax) => { const m = {}; for (let z = zMin; z <= zMax; z++) m[z] = [0, 0, 0, 0]; return m; };
const medOk = (m) => !!m && typeof m === 'object' && !Array.isArray(m) && Object.entries(m).every(([z, v]) => /^\d$/.test(z) && Array.isArray(v) && v.length === 4 && v.every((n) => Number.isInteger(n) && n >= 0));
/** suma (signo +1) o resta (−1) la medición de un tiempo al acumulado por día: { 'AAAA-MM-DD': { tiempos, z: { '3': [..4] } } } */
export function acumularMedicion(acum, dia, m, signo = 1) {
  if (!medOk(m)) return acum;
  const d = acum[dia] || (acum[dia] = { tiempos: 0, z: {} });
  d.tiempos = Math.max(0, d.tiempos + signo);
  for (const [z, v] of Object.entries(m)) { const a = d.z[z] || (d.z[z] = [0, 0, 0, 0]); for (let i = 0; i < 4; i++) a[i] = Math.max(0, a[i] + signo * v[i]); }
  return acum;
}
/** el acumulado leído del índice, validado y recortado a los últimos DIAS_MEDICION días (si no valida, se empieza de cero) */
export function medicionDe(j) {
  const out = {};
  if (!j || typeof j !== 'object' || Array.isArray(j)) return out;
  for (const [dia, d] of Object.entries(j)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || !d || !Number.isInteger(d.tiempos) || d.tiempos < 0 || !medOk(d.z)) return {};
    out[dia] = { tiempos: d.tiempos, z: Object.fromEntries(Object.entries(d.z).map(([z, v]) => [z, v.slice()])) };
  }
  for (const dia of Object.keys(out).sort().slice(0, -DIAS_MEDICION)) delete out[dia];
  return out;
}
const diaDeT = (t) => t.slice(0, 4) + '-' + t.slice(4, 6) + '-' + t.slice(6, 8);
// ---------- [r2 · T5] el contador del mes de las operaciones clase A ----------
export const UMBRAL_CLASE_A = 850000;          // el objetivo de diseño de local (la franquicia gratis es 1 M por mes)
export const MARGEN_OTROS_30D = 193000;        // los OTROS depósitos, por 30 días: satchi-mapas ~4,0 k/día, satchi-modelos ~2,4 k/día y el resto
                                               // < 200/día (panel de Cloudflare, 24 h al 24/12/2026; la cuenta de 193 k es la de Codex en el pedido)
export const MARGEN_MAX = 2000000;
export const VENTANA_MIN_H = 24;               // con menos horas medidas en el mes, el ritmo es el del mes anterior (o no se proyecta)
/** lo que se APAGA si la proyección pasa del umbral. Sólo trabajos del precocido que no son la película: hoy, drenar lo del visible
 *  retirado (sus teselas viejas quedan hasta que baje). Si un día no queda ninguno, la lista va vacía. */
export const TRABAJOS_NO_ESENCIALES = Object.freeze(['drenar-retirados']);
export const ESENCIALES = Object.freeze(['geocolor', 'gremlin']);   // GREMLIN y GeoColor cada 10 min: no se apagan, ni se espacian, ni se recortan
if (TRABAJOS_NO_ESENCIALES.some((t) => ESENCIALES.includes(t) || PRODUCTOS_PRE.includes(t))) throw new Error('precocido: un trabajo esencial en TRABAJOS_NO_ESENCIALES');
export const mesDe = (ms) => new Date(ms).toISOString().slice(0, 7);
export const finDeMes = (ms) => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1); };
const inicioDeMes = (ms) => { const d = new Date(ms); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); };
export const acotarMargen = (v) => acotar(v, MARGEN_OTROS_30D, 0, MARGEN_MAX);
const entero = (n) => Number.isInteger(n) && n >= 0;
/** el contador de un índice, validado, o null */
export function contadorDe(o, ahoraMs) {
  if (!o || typeof o !== 'object' || o.v !== 1 || !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(o.mes))) return null;
  if (!entero(o.clase_a) || !entero(o.clase_b) || !Number.isFinite(o.desde) || o.desde > ahoraMs + HORA) return null;
  if (mesDe(o.desde) !== o.mes) return null;
  const rp = o.ritmo_previo_h == null ? null : Number.isFinite(o.ritmo_previo_h) && o.ritmo_previo_h >= 0 ? o.ritmo_previo_h : null;
  return { mes: o.mes, clase_a: o.clase_a, clase_b: o.clase_b, desde: o.desde, ritmo_previo_h: rp, aviso_mes: o.aviso_mes === o.mes ? o.mes : null };
}
/** el punto de partida de la corrida: el MAYOR contador del mes entre los índices leídos; si sólo hay del mes anterior, su ritmo */
export function contadorInicial(leidos, ahoraMs) {
  const mes = mesDe(ahoraMs), validos = leidos.map((o) => contadorDe(o, ahoraMs)).filter(Boolean);
  const del = validos.filter((c) => c.mes === mes).sort((a, b) => b.clase_a - a.clase_a)[0];
  if (del) return del;
  const ant = validos.filter((c) => c.mes === mesDe(inicioDeMes(ahoraMs) - 1)).sort((a, b) => b.clase_a - a.clase_a)[0];
  const h = ant ? (finDeMes(ant.desde) - ant.desde) / HORA : 0;
  return { mes, clase_a: 0, clase_b: 0, desde: ahoraMs, ritmo_previo_h: ant && h >= VENTANA_MIN_H ? ant.clase_a / h : (ant ? ant.ritmo_previo_h : null), aviso_mes: null };
}
/** la proyección al fin del mes UTC: precocido (acumulado + ritmo × horas que faltan) + el margen de los otros, prorrateado al mes */
export function proyectar(c, ahoraMs, margen30d = MARGEN_OTROS_30D) {
  const horas = Math.max(0, (ahoraMs - c.desde) / HORA), faltan = Math.max(0, (finDeMes(ahoraMs) - ahoraMs) / HORA);
  const dias = (finDeMes(ahoraMs) - inicioDeMes(ahoraMs)) / (24 * HORA);
  const ritmo = horas >= VENTANA_MIN_H ? c.clase_a / horas : c.ritmo_previo_h;
  const otros = Math.round(margen30d * dias / 30);
  if (ritmo == null) return { base: 'sin-datos', precocido: c.clase_a, otros, total: c.clase_a + otros, ritmo_h: null };
  const precocido = Math.round(c.clase_a + ritmo * faltan);
  return { base: horas >= VENTANA_MIN_H ? 'mes' : 'mes-anterior', precocido, otros, total: precocido + otros, ritmo_h: Math.round(ritmo * 10) / 10 };
}
/** el texto del mail de salud: sólo números (y qué se apagó) */
export function textoAviso({ c, p, apagados, umbral = UMBRAL_CLASE_A, margen30d }) {
  return [
    `La proyección del mes ${c.mes} (UTC) de operaciones clase A de R2 pasa de ${umbral}: ${p.total}.`,
    '',
    `· Precocido (satchi-slider), contado por el colector: ${c.clase_a} hasta ahora; proyectado al fin de mes: ${p.precocido} (ritmo ${p.ritmo_h ?? '-'} por hora, base: ${p.base}).`,
    `· Otros depósitos: un MARGEN FIJO de ${margen30d} por 30 días (${p.otros} este mes). NO es el total real de la cuenta: mirar el panel de Cloudflare.`,
    `· Apagado hasta que baje: ${apagados.length ? apagados.join(', ') : 'nada (no hay trabajos no esenciales definidos)'}.`,
    '· GREMLIN y GeoColor siguen cada 10 min: nada de esto los espacia ni los recorta.',
    '',
    'Un solo aviso por mes. hn-colectores · gremlin/precocido.mjs (r2 · T5).',
  ].join('\n');
}
export const CACHE_TESELA = 'public, max-age=86400, immutable';
export const CACHE_INDICE = 'public, max-age=30';
const HORA = 3600000;

export const claveTesela = (prod, t, z, x, y) => `${RAIZ}/${prod}/${t}/${z}/${x}/${y}.png`;
export const claveIndice = (prod) => `${RAIZ}/${prod}/indice.json`;

export const acotar = (v, def, min, max) => { const n = Number.parseInt(v, 10); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def; };
export const acotarTope = (v) => acotar(v, TOPE_DEFECTO, TOPE_MIN, TOPE_MAX);
export const acotarRetencion = (v) => acotar(v, RETENCION_DEF_H, RETENCION_MIN_H, RETENCION_MAX_H);

// ---------- la geometría: qué teselas y qué nativas (no depende del tiempo: se calcula una vez) ----------
const latMerc = (k, n) => Math.atan(Math.sinh(Math.PI * (1 - 2 * k / n))) * 180 / Math.PI;
const tx = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z);
const ty = (lat, z) => { const r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z); };
const memoTes = new Map(), memoNat = new Map();
// ---------- [r2 · T2] la caja de z5: la Argentina y sus bordes ----------
/** Los extremos de la Argentina CON MALVINAS (sin la Antártida ni las Georgias y Sandwich del Sur), en grados.
 *  FUENTE: Georef Argentina (IGN), provincias, el archivo de hn-agro tools/datos/georef-provincias-2026-10-07.geojson (bajado el
 *  07/10/2026). Se tomaron todos los vértices de las 24 provincias salvo los de Tierra del Fuego al sur de −56,5° (Antártida) o al este
 *  de −50° (Georgias y Sandwich). Oeste: Santa Cruz (−73,566589); este: Misiones (−53,637383); sur: Tierra del Fuego e Isla de los
 *  Estados (−55,063507); norte: Jujuy (−21,780857). Malvinas (−61,46 a −57,69; −52,92 a −51,00) queda adentro. Medido el 24/12/2026. */
export const ARGENTINA = Object.freeze({ oeste: -73.566589, este: -53.637383, sur: -55.063507, norte: -21.780857 });
export const Z_CAJA = 5;                 // desde este zoom, sólo la caja (z3 y z4: todo el recorte)
export const BORDE_TESELAS_Z5 = 1;       // el borde: UNA tesela z5 (11,25° de longitud) alrededor de la Argentina
/** la caja en teselas del zoom z (z ≥ Z_CAJA): la de z5 (las que tocan los extremos de la Argentina ± el borde), escalada a z */
export function cajaZ(z) {
  const x0 = tx(ARGENTINA.oeste, Z_CAJA) - BORDE_TESELAS_Z5, x1 = tx(ARGENTINA.este, Z_CAJA) + BORDE_TESELAS_Z5;
  const y0 = ty(ARGENTINA.norte, Z_CAJA) - BORDE_TESELAS_Z5, y1 = ty(ARGENTINA.sur, Z_CAJA) + BORDE_TESELAS_Z5;
  const f = 2 ** (z - Z_CAJA);
  return { x0: x0 * f, x1: (x1 + 1) * f - 1, y0: y0 * f, y1: (y1 + 1) * f - 1 };
}
export const enCaja = (z, x, y) => { if (z < Z_CAJA) return true; const c = cajaZ(z); return x >= c.x0 && x <= c.x1 && y >= c.y0 && y <= c.y1; };
/** las teselas [x, y] de Leaflet del zoom z que el relevo sirve (validarTesela) y que tocan algo que ve el GOES-19; con `caja` (lo que
 *  se precocina), desde z5 sólo las de la caja de la Argentina; sin `caja` (lo que se borra), todas, como antes de la r2. */
export function teselasDe(prod, z, { caja = true } = {}) {
  const k = prod + '/' + z + (caja ? '' : '/todo'); if (memoTes.has(k)) return memoTes.get(k);
  const out = [];
  for (let x = tx(RECORTE.oeste, z); x <= tx(RECORTE.este - 1e-9, z); x++)
    for (let y = ty(RECORTE.norte, z); y <= ty(RECORTE.sur, z); y++)
      if ((!caja || enCaja(z, x, y)) && !validarTesela(prod, z, x, y) && nativasDe(prod, z, x, y).lista.length) out.push([x, y]);
  memoTes.set(k, out); return out;
}
export function nativasTesela(prod, z, x, y) {
  const k = prod + '/' + z + '/' + x + '/' + y; if (memoNat.has(k)) return memoNat.get(k);
  const r = nativasDe(prod, z, x, y); memoNat.set(k, r); return r;
}
/** todas las claves de las teselas de un tiempo (para borrar sin listar): la geometría ENTERA, sin la caja de z5 [r2 · T2] */
export function clavesTiempo(prod, t, zMin = Z_MIN, zMax = Z_MAX) {
  const out = [];
  for (let z = zMin; z <= zMax; z++) for (const [x, y] of teselasDe(prod, z, { caja: false })) out.push(claveTesela(prod, t, z, x, y));
  return out;
}
/** el plan de un tiempo: las teselas (con su zs y sus nativas, o «noche» entera) y el conjunto de nativas a pedir */
export function planTiempo(prod, t, zMin = Z_MIN, zMax = Z_MAX) {
  const ms = tiempoMs(t), teselas = [], nativas = new Map();
  for (let z = zMin; z <= zMax; z++) for (const [x, y] of teselasDe(prod, z)) {
    if (PRODUCTOS[prod].diurno && enteraDeNoche(z, x, y, ms)) { teselas.push({ z, x, y, noche: true, nat: [] }); continue; }
    const { zs, lista } = nativasTesela(prod, z, x, y), nat = lista.map((q) => zs + ':' + q.f + '_' + q.c);
    nat.forEach((k, i) => { if (!nativas.has(k)) nativas.set(k, { zs, f: lista[i].f, c: lista[i].c }); });
    teselas.push({ z, x, y, noche: false, nat });
  }
  return { teselas, nativas };
}

const cabecera = (prod, retirado = false) => ({
  v: 1, producto: prod, ...(retirado ? { retirado: true } : {}), titulo: PRODUCTOS[prod].titulo, z_min: Z_MIN, z_max: Z_MAX, tesela_px: TESELA, recorte: { ...RECORTE },
  z_caja: { [Z_CAJA]: cajaZ(Z_CAJA) },   // [r2 · T2] lo que lee el relevo de hn-agro (_v1984): índices de tesela z5, bordes incluidos
  caja: { desde_z: Z_CAJA, [Z_CAJA]: cajaZ(Z_CAJA), argentina: { ...ARGENTINA }, borde_teselas_z5: BORDE_TESELAS_Z5,
    nota: 'Desde z5, sólo las teselas de esta caja (x0..x1, y0..y1); fuera de ella, el relevo en vivo.' },
  ruta: `${RAIZ}/${prod}/{tiempo}/{z}/{x}/{y}.png`,
  cita: prod === 'gremlin' ? CITA_GREMLIN + ' · ' + CITA : CITA,
  nota: 'Teselas de Leaflet reproyectadas desde CIRA/RAMMB SLIDER con la misma cuenta que el relevo de SATCHI. Una tesela que falta no es «despejado»: es sin dato.',
});
const leerJSON = async (almacen, clave) => {
  const b = await almacen.leer(clave); if (!b) return null;
  try { return JSON.parse(b.toString('utf8')); } catch { return null; }
};
const RE_T = /^20\d{12}$/;
const nombraIndice = (ind) => [...Object.keys(ind.tiempos), ...ind.borrar.map((x) => x.t)];   // [r2 · índice retirado] lo que el índice nombra
/** [Codex · 1 y 2] el índice leído, VALIDADO: tiempos con forma, `borrar` = [{ t, salio }] con forma, y los dos disjuntos. Si no valida,
 *  se arma uno nuevo y `roto` = true: con un índice roto no se borra nada. */
export function indiceDe(j, prod, retirado = false) {
  const nuevo = { ind: { ...cabecera(prod, retirado), tiempos: {}, borrar: [] }, roto: j != null };
  if (!j || j.v !== 1 || j.producto !== prod || !j.tiempos || typeof j.tiempos !== 'object' || Array.isArray(j.tiempos)) return nuevo;
  const borrar = j.borrar === undefined ? [] : j.borrar;
  if (!Array.isArray(borrar)) return nuevo;
  for (const [t, q] of Object.entries(j.tiempos)) if (!RE_T.test(t) || !Number.isFinite(tiempoMs(t)) || !q || typeof q !== 'object') return nuevo;
  const vistos = new Set();
  for (const b of borrar) {
    if (!b || typeof b !== 'object' || !RE_T.test(String(b.t)) || !Number.isFinite(tiempoMs(b.t)) || !Number.isFinite(b.salio)) return nuevo;
    if (vistos.has(b.t) || Object.prototype.hasOwnProperty.call(j.tiempos, b.t)) return nuevo;   // disjuntos, sin repetidos
    vistos.add(b.t);
  }
  return { ind: { ...cabecera(prod, retirado), tiempos: { ...j.tiempos }, borrar: borrar.map((b) => ({ t: String(b.t), salio: b.salio })),
    transparentes: medicionDe(j.transparentes) }, roto: false };
}
async function enParalelo(lista, n, fn) {
  const out = new Array(lista.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, lista.length) }, async () => { while (i < lista.length) { const k = i++; out[k] = await fn(lista[k], k); } }));
  return out;
}

/**
 * Una corrida. Devuelve el resumen (cantidades). @param {object} o
 * @param {object} o.almacen   leer / escribir / borrar (rayos-hora/lib/almacen.mjs): el depósito PÚBLICO
 * @param {string} o.llave     PRECOCIDO_ON: sólo «si» hace algo
 * @param {'real'|'seco'} [o.modo]
 */
export async function correr({
  almacen, fetchFn = fetch, ahoraMs = Date.now(), llave, modo = 'real', tope = TOPE_DEFECTO, retencionH = RETENCION_DEF_H,
  productos = PRODUCTOS_PRE, retirados = PRODUCTOS_RETIRADOS, drenarRetirados = DRENAR_RETIRADOS, borrarIndiceRetirados = BORRAR_INDICE_RETIRADOS, pausaMs = PAUSA_MS, esperar = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.log, zMax = Z_MAX,
  reloj = Date.now, presupuestoMs = PRESUPUESTO_MS, azar = Math.random,
  margenOtros30d = MARGEN_OTROS_30D, umbral = UMBRAL_CLASE_A, noEsenciales = TRABAJOS_NO_ESENCIALES, avisar = null,
}) {
  const vence = reloj() + presupuestoMs;
  const res = { estado: 'ok', pedidos: 0, nativas: 0, nativas_malas: 0, tiempos_slider: 0, pendientes: 0, guardados: 0, completos: 0, incompletos: 0,
    teselas: 0, teselas_noche: 0, teselas_faltantes: 0, bytes: 0, sacados: 0, borrados: 0, productos_caidos: 0,
    reintentos: 0, escrituras_fallidas: 0, sin_publicar: 0, indices_fallidos: 0, transparentes: {}, indices_borrados: 0 };
  if (llave !== 'si') { log('precocido: llave apagada (PRECOCIDO_ON no vale «si»): no hago nada'); return { ...res, estado: 'apagado' }; }
  if (!almacen) throw new Error('precocido: sin almacén (faltan las llaves del depósito público o PUBLICO_CARPETA)');
  // [r2 · T5] cada operación al depósito, contada al intentarla (los reintentos también): PUT y LIST son clase A; GET, clase B; DELETE, gratis
  const ops = { a: 0, b: 0 }, crudo = almacen;
  almacen = { ...crudo,
    leer: (...a) => { ops.b++; return crudo.leer(...a); },
    escribir: (...a) => { ops.a++; return crudo.escribir(...a); },
    ...(typeof crudo.listar === 'function' ? { listar: (...a) => { ops.a++; return crudo.listar(...a); } } : {}) };
  if (noEsenciales.some((t) => ESENCIALES.includes(t) || productos.includes(t))) throw new Error('precocido: un trabajo esencial en noEsenciales');
  const maxPedidos = acotarTope(tope), ret = acotarRetencion(retencionH), zM = Math.max(Z_MIN, Math.min(6, Number(zMax) || Z_MAX));
  let fallasSeguidas = 0, cortar = null, cortarAlmacen = false, noBorrar = false;
  const reint = { esperar, log, reloj, vence, azar, cuenta: res };
  /** un PUT con reintentos: true si quedó; false si un 5xx/red siguió hasta el final (un 4xx, o lo que no es del almacén, sube y corta) */
  const escribirR = async (k, b, o) => {
    // [r2 · T5 · Codex v1] `b` puede ser una función: el cuerpo se arma en CADA intento (el índice lleva el contador con ese intento)
    try { await conReintento(() => almacen.escribir(k, typeof b === 'function' ? b() : b, o), reint); return true; } catch (e) {
      if (!reintentable(e)) throw e;
      res.escrituras_fallidas++;
      if (res.escrituras_fallidas >= TOPE_ESCRITURAS_FALLIDAS) cortarAlmacen = true;
      return false;
    }
  };
  const pedir = async (ruta, tipo) => {
    if (res.pedidos > 0 && pausaMs > 0) await esperar(pausaMs);
    res.pedidos++;
    try {
      const r = await fetchFn(BASE + ruta, { headers: { 'user-agent': UA, accept: tipo === 'json' ? 'application/json' : 'image/png' }, signal: AbortSignal.timeout(30000) });
      const buf = Buffer.from(await r.arrayBuffer());
      if (r.status === 0 || r.status >= 500) fallasSeguidas++; else fallasSeguidas = 0;
      if (r.status === 429 || r.status === 403) cortar = `SLIDER respondió ${r.status}`;
      else if (fallasSeguidas >= FALLAS_SEGUIDAS_CORTE) cortar = `${fallasSeguidas} fallas seguidas`;
      return { status: r.status, buf };
    } catch (e) {
      fallasSeguidas++; if (fallasSeguidas >= FALLAS_SEGUIDAS_CORTE) cortar = `${fallasSeguidas} fallas seguidas`;
      return { status: 0, error: String(e?.name || e) };
    }
  };

  // 1) los tiempos de cada producto y su índice
  const est = {}, contadores = [];
  const leidosJ = new Set();
  const leerIndiceJ = async (prod) => { leidosJ.add(prod); const j = await leerJSON(almacen, claveIndice(prod)); if (j && typeof j === 'object') contadores.push(j.operaciones); return j; };
  let masNuevoMs = -Infinity;
  for (const prod of productos) {
    if (!PRODUCTOS[prod]) continue;
    if (cortar) break;
    const lt = await pedir(rutaTiempos(prod), 'json');
    let tiempos = null;
    try { if (lt.status === 200) tiempos = normalizarTiempos(JSON.parse(lt.buf.toString('utf8'))); } catch { tiempos = null; }
    if (!tiempos || !tiempos.length) { res.productos_caidos++; log(`precocido: ${prod}: SLIDER no dio la lista de tiempos; sigo con los otros`); continue; }
    res.tiempos_slider += tiempos.length;
    masNuevoMs = Math.max(masNuevoMs, tiempoMs(tiempos.at(-1)));
    est[prod] = { tiempos, ...indiceDe(await leerIndiceJ(prod), prod) };
  }
  // [r2 · T1] los retirados: sólo su índice (sin latest_times ni nativas), para drenarlo con la retención de siempre. Sin índice, o
  // con el índice ya vacío, no hay nada que hacer (ni una escritura).
  let retiradosLeidos = 0;
  const leidosRet = [];
  // [r2 · índice retirado] también con la llave del índice: para saber si ya quedó drenado
  for (const prod of drenarRetirados === true || borrarIndiceRetirados === true ? retirados : []) {   // sin el OK del maker, nada: ni se lee
    if (!PRODUCTOS[prod] || productos.includes(prod) || est[prod]) continue;
    leidosRet.push([prod, await leerIndiceJ(prod)]);
  }
  // [r2 · T5 · Codex v1] el contador de un producto que SLIDER no listó (o que quedó afuera por un corte) también cuenta: puede ser el mayor
  for (const prod of productos) if (PRODUCTOS[prod] && !leidosJ.has(prod)) await leerIndiceJ(prod);
  // [r2 · T5] el contador y la proyección, con lo leído (antes de gastar nada en la corrida)
  const C = contadorInicial(contadores, ahoraMs), margen = acotarMargen(margenOtros30d), PJ = proyectar(C, ahoraMs, margen);
  const alarma = PJ.total > umbral, apagados = alarma ? [...noEsenciales] : [];
  let avisoMes = C.aviso_mes, avisoSinGuardar = false, indiceEscrito = false;
  res.clase_a_mes = C.clase_a; res.proyeccion_total = PJ.total; res.alarma = alarma; res.apagados = apagados;
  /** el contador que va en el índice que se está por escribir (`extra` = ese mismo PUT) */
  const contadorAhora = (extra) => ({ v: 1, mes: C.mes, clase_a: C.clase_a + ops.a + extra, clase_b: C.clase_b + ops.b, desde: C.desde,
    ritmo_previo_h: C.ritmo_previo_h, actualizado: new Date(ahoraMs).toISOString(), aviso_mes: avisoMes,
    alarma, proyeccion: { total: PJ.total, precocido: PJ.precocido, otros: PJ.otros, base: PJ.base, umbral }, apagados,
    nota: 'Clase A que hace ESTE precocido (PUT con reintentos). La proyección suma un margen fijo para los otros depósitos: no es el total real de la cuenta.' });
  /** el índice de un producto, con el contador al día (después de las teselas, como siempre) */
  const escribirIndice = async (prod, e) => {
    // [Codex v1] el cuerpo se arma en cada intento: si el primero falla, el reintento lleva el contador con los dos
    const ok = await escribirR(claveIndice(prod), () => { e.ind.operaciones = contadorAhora(1); return JSON.stringify(e.ind); }, { tipo: 'application/json', cache: CACHE_INDICE });
    if (ok) { indiceEscrito = true; avisoSinGuardar = false; }
    return ok;
  };
  const indicesDrenados = [];   // [r2 · índice retirado] los retirados ya drenados del todo, cuyo índice se borra en esta corrida
  for (const [prod, j] of leidosRet) {
    if (j == null) continue;
    const r = indiceDe(j, prod, true);
    if (!r.roto && !Object.keys(r.ind.tiempos).length && !r.ind.borrar.length) {   // ya drenado
      // [r2 · índice retirado] el índice se borra SÓLO si ya no nombra ninguna tesela y el drenado lo dejó marcado `retirado: true`
      if (borrarIndiceRetirados === true && j.retirado === true) indicesDrenados.push(prod);
      else log(`precocido · drenado ${prod}: terminado · quedan 0 tiempos (0 teselas)`);
      continue;
    }
    if (drenarRetirados !== true) continue;                 // [r2 · índice retirado] sin el drenado, un índice con tiempos no se toca
    if (apagados.includes('drenar-retirados')) continue;   // [r2 · T5] no esencial: con la alarma, queda para cuando baje
    // [r2 · índice retirado · Codex v1] `guardado`: lo que nombra el índice QUE QUEDÓ en R2 (el conteo no puede usar lo que sólo cambió en memoria)
    est[prod] = { tiempos: [], retirado: true, ...r, guardado: nombraIndice(r.ind) }; retiradosLeidos++;
  }
  // 2) qué falta: dentro de la retención, sin completar y sin agotar los intentos; del más nuevo al más viejo, intercalando productos
  // [Codex · 2] la retención se mide contra SLIDER (el más nuevo de latest_times); el reloj sólo sirve si coincide (± 1 h)
  const refOk = Number.isFinite(masNuevoMs) && Math.abs(ahoraMs - masNuevoMs) <= DESFASE_MAX_MS;
  const desde = (Number.isFinite(masNuevoMs) ? masNuevoMs : ahoraMs) - ret * HORA, cola = [];
  for (const [prod, e] of Object.entries(est)) for (const t of e.tiempos) {
    const ms = tiempoMs(t); if (ms < desde || ms > ahoraMs + 15 * 60000) continue;
    const q = e.ind.tiempos[t]; if (q && (q.estado === 'completo' || (q.intentos || 0) >= MAX_INTENTOS)) continue;
    if (e.ind.borrar.some((b) => b.t === t)) continue;
    cola.push({ prod, t, ms });
  }
  cola.sort((a, b) => b.ms - a.ms || productos.indexOf(a.prod) - productos.indexOf(b.prod));
  res.pendientes = cola.length;
  log(`precocido · clase A del mes ${C.mes} (este precocido): ${C.clase_a} · proyección: ${PJ.precocido} precocido + ${PJ.otros} margen de otros = ${PJ.total} (umbral ${umbral}; base ${PJ.base}) · alarma ${alarma ? 'SÍ' : 'no'}${apagados.length ? ' · apagado: ' + apagados.join(', ') : ''}`);
  if (modo === 'seco') {
    const nat = cola.reduce((a, q) => a + planTiempo(q.prod, q.t, Z_MIN, zM).nativas.size, 0);
    if (indicesDrenados.length) log(`precocido (SECO) · drenado: borraría el índice de ${indicesDrenados.length} retirados ya drenados`);
    log(`precocido (SECO): ${Object.keys(est).length - retiradosLeidos} productos (${retiradosLeidos} retirados por drenar) · ${res.tiempos_slider} tiempos en SLIDER · ${cola.length} por hacer (${nat} nativas) · retención ${ret} h · z${Z_MIN}-${zM} · no bajo ni guardo nada`);
    return { ...res, estado: 'seco' };
  }

  // [r2 · T5] el aviso: UNO por mes, y queda anotado sólo si el mail salió (si no, se reintenta en la próxima)
  if (alarma && avisoMes !== C.mes) {
    if (typeof avisar !== 'function') log('precocido · aviso: la proyección pasa del umbral, pero no hay correo configurado');
    else {
      try { await avisar({ asunto: `SATCHI · R2: la proyección de clase A de ${C.mes} pasa de ${umbral}`, cuerpo: textoAviso({ c: C, p: PJ, apagados, umbral, margen30d: margen }) });
        avisoMes = C.mes; avisoSinGuardar = true; log('precocido · aviso: mail de salud mandado');
      } catch (err) { log('precocido · aviso: el mail no salió (' + categoriaError(err) + ')'); }
    }
  }
  // 3) cada tiempo: sus nativas (si no entran en el tope, queda para la próxima), la reproyección y las teselas
  for (const { prod, t } of cola) {
    if (cortar || cortarAlmacen) break;
    if (reloj() > vence) { log('precocido: se terminó el presupuesto de tiempo; lo que falta queda para la próxima corrida'); break; }
    const e = est[prod], plan = planTiempo(prod, t, Z_MIN, zM);
    if (res.pedidos + plan.nativas.size > maxPedidos) { log(`precocido: tope de ${maxPedidos} pedidos; lo que falta queda para la próxima corrida`); break; }
    const imgs = new Map();
    for (const [k, q] of plan.nativas) {
      if (cortar) break;
      const r = await pedir(rutaNativa(prod, t, q.zs, q.f, q.c), 'png');
      res.nativas++;
      const img = r.status === 200 && !motivoPngMalo(r.buf) ? decodificarPng(r.buf) : null;
      if (!img || img.w !== TESELA_SLIDER || img.h !== TESELA_SLIDER) { res.nativas_malas++; continue; }
      imgs.set(k, img);
    }
    let faltan = 0, escritas = 0;
    const transparente = codificarPng(TESELA, TESELA, new Uint8Array(TESELA * TESELA * 4));
    const aEscribir = [], med = medicionVacia(Z_MIN, zM);
    for (const s of plan.teselas) {
      if (s.noche) { aEscribir.push({ s, png: transparente }); res.teselas_noche++; continue; }
      const m = new Map(s.nat.map((k) => [k.slice(k.indexOf(':') + 1), imgs.get(k)]));
      const rp = reproyectar(prod, t, s.z, s.x, s.y, m);
      { // [r2 · T3] SÓLO MEDIR: ¿todas sus nativas? ¿alfa 0 en todo? (se escribe igual que antes)
        const ok = rp.faltan === 0 && s.nat.every((k) => imgs.has(k)), vacia = todaTransparente(rp.rgba), v = med[s.z];
        v[0]++; if (!ok) v[1]++; if (vacia) v[ok ? 2 : 3]++;
      }
      if (rp.faltan > 0) { faltan++; continue; }   // a un píxel le faltó su nativa: NO se escribe (la regla de la _v1829)
      aEscribir.push({ s, png: codificarPng(TESELA, TESELA, rp.rgba) });
    }
    let fallidas = 0;
    await enParalelo(aEscribir, PARALELO_ESCRITURA, async ({ s, png }) => {
      if (cortarAlmacen) { fallidas++; return; }
      const b = conEtiqueta(png, etiqueta(prod, t, s.z, s.x, s.y));   // [Codex · 3] la hora y el lugar, dentro del PNG
      if (!(await escribirR(claveTesela(prod, t, s.z, s.x, s.y), b, { tipo: 'image/png', cache: CACHE_TESELA }))) { fallidas++; return; }
      escritas++; res.bytes += b.length;
    });
    res.teselas += escritas; res.teselas_faltantes += faltan;
    { const rp = res.transparentes[prod] || (res.transparentes[prod] = medicionVacia(Z_MIN, zM));   // [r2 · T3] por corrida, lo procesado
      for (const [z, v] of Object.entries(med)) { const a = rp[z] || (rp[z] = [0, 0, 0, 0]); for (let i = 0; i < 4; i++) a[i] += v[i]; } }
    if (fallidas > 0) {   // [reintento] el almacén no tomó alguna tesela: el tiempo NO se publica ni gasta un intento; la próxima lo rehace
      res.sin_publicar++; log(`precocido: un tiempo con ${fallidas} teselas que el almacén no tomó; no lo publico`);
      continue;
    }
    const estado = faltan === 0 ? 'completo' : 'incompleto', previo = e.ind.tiempos[t];
    e.ind.tiempos[t] = { estado, n: escritas, faltan, intentos: (previo?.intentos || 0) + 1, z: [Z_MIN, zM], tr: med };
    // [r2 · T3] al acumulado del día del tiempo: si se rehace, primero se descuenta lo que se había contado
    const acum = e.ind.transparentes || (e.ind.transparentes = {});
    if (previo && previo.tr) acumularMedicion(acum, diaDeT(t), previo.tr, -1);
    acumularMedicion(acum, diaDeT(t), med, 1);
    for (const dia of Object.keys(acum).sort().slice(0, -DIAS_MEDICION)) delete acum[dia];
    e.ind.actualizado = new Date(ahoraMs).toISOString();
    if (!(await escribirIndice(prod, e))) {   // después de las teselas
      res.indices_fallidos++; noBorrar = true; continue;   // [reintento] el índice no quedó: en esta corrida no se borra nada
    }
    res.guardados++; if (estado === 'completo') res.completos++; else res.incompletos++;
  }

  // 4) la retención, DIFERIDA y contra SLIDER: (a) se borran las teselas de lo que salió del índice en una corrida anterior (hace más de
  //    ESPERA_BORRADO_MS), vencido según SLIDER; (b) lo que vence ahora sale del índice (y se borra en la próxima). Con el reloj lejos de
  //    SLIDER (más de 1 h), o un índice que no valida, no se borra nada.
  const drenadas = {};
  if (noBorrar || cortarAlmacen) {
    log('precocido · retención: el almacén falló al escribir; en esta corrida no borro nada');
  } else if (!refOk) {
    log('precocido · retención: el reloj y SLIDER no coinciden (más de 1 h), o no hay tiempos; no borro nada');
  } else {
    let presupuesto = TOPE_BORRADOS, fallas = 0;
    for (const [prod, e] of Object.entries(est)) {
      if (e.roto) { log(`precocido · retención: el índice de ${prod} no valida; no borro nada de ${prod}`); continue; }
      let cambio = false;
      for (const q of [...e.ind.borrar]) {
        if (!(ahoraMs - q.salio > ESPERA_BORRADO_MS)) continue;              // salió hace poco: todavía puede haber un índice viejo en caché
        if (!(tiempoMs(q.t) < desde) || e.ind.tiempos[q.t]) continue;        // sólo lo vencido según SLIDER y fuera del índice
        const claves = clavesTiempo(prod, q.t, Z_MIN, Math.max(zM, Number(e.ind.z_max) || Z_MAX));
        if (claves.length > presupuesto) break;
        const r = await enParalelo(claves, PARALELO, (k) => conReintento(() => almacen.borrar(k), reint).then(() => true, (err) => { if (!reintentable(err)) throw err; return false; }));
        const mal = r.filter((x) => !x).length;
        presupuesto -= claves.length; res.borrados += claves.length - mal;
        if (e.retirado) drenadas[prod] = (drenadas[prod] || 0) + claves.length - mal;   // [r2 · índice retirado] el conteo del drenado
        if (mal) { fallas += mal; continue; }   // queda en `borrar`: la próxima vuelve a probar
        e.ind.borrar = e.ind.borrar.filter((x) => x.t !== q.t); cambio = true;
      }
      const viejos = Object.keys(e.ind.tiempos).filter((t) => !(tiempoMs(t) >= desde));
      if (viejos.length) {
        viejos.forEach((t) => { delete e.ind.tiempos[t]; if (!e.ind.borrar.some((x) => x.t === t)) e.ind.borrar.push({ t, salio: ahoraMs }); });
        res.sacados += viejos.length; cambio = true;
      }
      if (cambio) { if (await escribirIndice(prod, e)) { if (e.retirado) e.guardado = nombraIndice(e.ind); } else res.indices_fallidos++; }
    }
    if (fallas) { res.estado = 'borrado-con-fallas'; log(`precocido · retención: ${fallas} borrados fallaron; quedan para la próxima`); }
  }
  // [r2 · índice retirado] el conteo del drenado, SÓLO NÚMEROS: los DELETE de teselas de la corrida (gratis; un DELETE de una clave que no
  // estaba también cuenta) y lo que el índice todavía nombra (tiempos y su tope de teselas, la geometría entera por tiempo)
  res.drenado = {};
  for (const [prod, e] of Object.entries(est)) {
    if (!e.retirado) continue;
    const quedan = e.guardado;   // [Codex v1] si el PUT del índice falló, el que quedó todavía nombra lo que se borró
    const teselas = quedan.reduce((a, t) => a + clavesTiempo(prod, t, Z_MIN, Math.max(zM, Number(e.ind.z_max) || Z_MAX)).length, 0);
    res.drenado[prod] = { borradas: drenadas[prod] || 0, quedan_tiempos: quedan.length, quedan_teselas: teselas };
    log(`precocido · drenado ${prod}: ${drenadas[prod] || 0} teselas borradas en la corrida · quedan ${quedan.length} tiempos (${teselas} teselas)`);
  }
  // [r2 · índice retirado] el índice de un retirado YA DRENADO (no nombra ninguna tesela: `tiempos` y `borrar` vacíos, `retirado: true`):
  // un DELETE (gratis), una sola vez; la corrida siguiente no lo encuentra y no hace nada. Con el almacén fallando, queda para la próxima.
  if (indicesDrenados.length && (noBorrar || cortarAlmacen)) log('precocido · drenado: el almacén falló al escribir; el índice queda para la próxima');
  else for (const prod of indicesDrenados) {
    const ok = await conReintento(() => almacen.borrar(claveIndice(prod)), reint).then(() => true, (err) => { if (!reintentable(err)) throw err; return false; });
    if (ok) { res.indices_borrados++; log(`precocido · drenado ${prod}: terminado · quedan 0 tiempos (0 teselas) · índice borrado`); }
    else { res.estado = 'borrado-con-fallas'; log(`precocido · drenado ${prod}: el índice no se pudo borrar; queda para la próxima`); }
  }
  // [r2 · T5] el aviso salió pero ningún índice se escribió en la corrida: UN PUT para anotarlo (a lo sumo una vez por mes)
  if (avisoSinGuardar && !indiceEscrito && !cortarAlmacen) {
    const par = Object.entries(est).find(([, e]) => !e.roto && !e.retirado);
    if (par && !(await escribirIndice(par[0], par[1]))) res.indices_fallidos++;
  }
  res.clase_a_corrida = ops.a; res.clase_b_corrida = ops.b; res.clase_a_mes = C.clase_a + ops.a;
  log(`precocido · operaciones de la corrida: ${ops.a} clase A, ${ops.b} clase B · clase A del mes (este precocido): ${res.clase_a_mes}`);
  // [r2 · T3] la medición en el registro: SÓLO NÚMEROS. Por producto y zoom: transparentes con todas las nativas / teselas con todas,
  // y transparentes con falla / teselas con falla.
  for (const [prod, m] of Object.entries(res.transparentes)) {
    log(`precocido · transparentes ${prod}: ` + Object.entries(m).map(([z, v]) => `z${z} ${v[2]}/${v[0] - v[1]} ok · ${v[3]}/${v[1]} con falla`).join(' · '));
  }
  if (cortar) { res.estado = 'cortada'; }
  if (res.escrituras_fallidas) res.estado = cortarAlmacen ? 'cortada-almacen' : 'escritura-con-fallas';
  log(`precocido: ${res.pedidos} pedidos (${res.nativas} nativas, ${res.nativas_malas} malas) · ${res.pendientes} pendientes · ${res.guardados} tiempos guardados (${res.completos} completos, ${res.incompletos} incompletos) · ${res.teselas} teselas (${res.teselas_noche} de noche, ${res.teselas_faltantes} sin escribir) · ${(res.bytes / 1e6).toFixed(2)} MB · ${res.sacados} tiempos vencidos · ${res.borrados} borradas · ${res.reintentos} reintentos · ${res.escrituras_fallidas} escrituras fallidas (${res.sin_publicar} tiempos sin publicar, ${res.indices_fallidos} índices)${cortar ? ' · CORTADA: ' + cortar : ''}${cortarAlmacen ? ' · CORTADA: ' + TOPE_ESCRITURAS_FALLIDAS + ' escrituras fallidas' : ''}`);
  if (res.escrituras_fallidas) {
    const e = new Error('R2 escribir: hubo fallas'); e.almacen = true; e.resumen = res;
    e.categoria = cortarAlmacen ? 'error:almacen tope-de-fallas' : 'error:almacen escritura-con-fallas';
    throw e;
  }
  if (res.estado === 'borrado-con-fallas') { const e = new Error('R2 borrar: hubo fallas'); e.almacen = true; throw e; }
  return res;
}
