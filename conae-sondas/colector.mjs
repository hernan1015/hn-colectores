// HN AGRO · conae-sondas · EL COLECTOR de la Red Telemétrica de Humedad y Temperatura del Suelo (SAOCOM, ©CONAE).
// Datos PÚBLICOS de la CONAE (confirmado al maker el 22/12/2026): siempre se cita «CONAE». Pedido de local 2026-12-22_2208.
//
//   · CADA HORA: la tabla `api/tabla_mediciones/` (UN pedido: la última lectura de los 256 sensores). Se guarda CRUDA en R2
//     con la forma de las rondas de estaciones-privadas (estaciones-internas/conae/<día ART>/<HHMM UTC>.json, { leido,
//     partes: { tabla } }) para que el parseo (estaciones-parseo/fuentes/conae.mjs) la cargue como las demás redes. Sólo se
//     escribe si cambió (firma) o si la última escrita tiene más de 6 h (así el parseo, que mira 8 h, siempre la ve).
//   · UNA VEZ POR DÍA (desde las 06 ART, la primera corrida que la encuentre sin hacer): la serie de «Info. por Sitio»
//     (`api/download_csv_sitio/`, el CSV que arma static/js/sitioDepth.js) de los sensores ACTIVOS, 3 días hacia atrás,
//     a estaciones-internas/conae-serie/<día ART>.json, con el QC aplicado (qc.mjs) y el crudo al lado. El archivo lleva
//     `completa` y `faltan`: si un pedido falló, hubo corte o se llegó al tope, el día NO queda hecho y la próxima corrida
//     pide sólo los que faltan (siempre dentro del tope).
//   · LOS PEDIDOS: de a UNO, con PASO_MS (3 s) entre uno y otro, User-Agent genérico (sin nombres ni mails), TOPE_PEDIDOS
//     por corrida. 403 o 429 → se corta en el acto; 5xx o timeout → al 2.º seguido se corta. La marca de cortes es la de
//     estaciones-privadas (cortes.mjs), UNA PARA LA TABLA (_cortes.json) Y OTRA PARA LA SERIE (_cortes-serie.json): con 3
//     corridas seguidas cortadas no se pide más, y cada 6 h se prueba UN pedido (la corrida de prueba de la tabla no pide serie).
//   · EL ESTADO PROPIO de la red (estaciones-internas/conae/_estado.json, estado.mjs): la frescura nuestra y, aparte, los
//     conteos por estado CONAE. Lo lee la propuesta para robot-avisos (sólo el resumen de las 9; ver LEEME.md).
//   · EL LOG DE ACTIONS ES PÚBLICO: sólo cantidades y categorías (nunca sitios, ids ni coordenadas). `soloCantidades` lo
//     verifica antes de imprimir.
//
// Uso:  node conae-sondas/colector.mjs            real (R2_* del entorno)
//       node conae-sondas/colector.mjs --carpeta D  con un almacén de carpeta (pruebas; igual pide a la CONAE)
// Los tests llaman a correr() con un fetch falso y un almacén de carpeta: no salen a la red.
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { almacenR2, almacenCarpeta } from '../sipan-alto-valle/lib/almacen.mjs';
import { estadoMarca, marcaNueva, claseError } from '../estaciones-privadas/cortes.mjs';
import { leerTabla, sensoresParaSerie, leerSerieCsv, ATRIBUCION } from './lib/qc.mjs';
import { contar, estadoNuevo } from './lib/estado.mjs';

export const BASE = 'https://redsensoreshumedad.conae.gov.ar';
export const URL_TABLA = BASE + '/api/tabla_mediciones/';
export const UA = 'colector-datos-abiertos/1.0';
export const PASO_MS = 3000;
export const TOPE_PEDIDOS = 30;
export const SEGUIDOS_5XX = 2;
export const DIAS_SERIE = 3;
export const HORA_SERIE_ART = 6;
export const REESCRIBIR_H = 6;
export const MAX_PEDIDOS_SENSOR_DIA = 2;   // no saturar: como mucho 2 pedidos de serie por sensor y por día (fecha AR)
export const PREF = 'estaciones-internas/conae/';
export const PREF_SERIE = 'estaciones-internas/conae-serie/';
export const COLUMNAS = ['Fecha', 'Humedad', 'Temperatura', 'Conductividad Electrica'];

const OFFSET = 3 * 3600e3;
const diaArg = (ms) => new Date(ms - OFFSET).toISOString().slice(0, 10);
const horaArg = (ms) => new Date(ms - OFFSET).getUTCHours();
const firma = (t) => createHash('sha256').update(String(t)).digest('hex').slice(0, 16);

/** La URL de la serie de un sensor (sitio + profundidad), del día `desde` al `hasta` (AAAA-MM-DD). */
export function urlSerie(sitio, prof, desde, hasta) {
  return `${BASE}/api/download_csv_sitio/?sitio=${encodeURIComponent(sitio)}&depth=${encodeURIComponent(String(prof))}`
    + `&start=${desde}&end=${hasta}&columns=${COLUMNAS.map(encodeURIComponent).join(',')}`;
}

/** El log público: sólo números, booleanos y categorías cortas. Lanza si hay otra cosa (nombres, URLs, coordenadas). */
export function soloCantidades(o, camino = 'resumen') {
  if (o == null || typeof o === 'number' || typeof o === 'boolean') return o;
  if (typeof o === 'string') {
    if (!/^[a-z0-9][a-z0-9_:.\- ]{0,39}$/.test(o) || /\d{2}\.\d{3,}/.test(o)) throw new Error(`texto que no es categoría en ${camino}`);
    return o;
  }
  if (Array.isArray(o)) throw new Error(`el resumen no lleva listas (${camino})`);
  for (const [k, v] of Object.entries(o)) {
    if (!/^[a-z_][a-z0-9_]{0,40}$/.test(k)) throw new Error(`clave no permitida (${camino})`);
    soloCantidades(v, camino + '.' + k);
  }
  return o;
}

/** El que pide: de a uno, con pausa, tope y el corte ante 403/429/5xx. */
export function pedidor({ fetchFn = fetch, dormir = (ms) => new Promise((r) => setTimeout(r, ms)), tope = TOPE_PEDIDOS, pasoMs = PASO_MS } = {}) {
  const c = { pedidos: 0, corte: null, seguidos: 0 };
  async function pedir(url) {
    if (c.corte) return { corte: c.corte };
    if (c.pedidos >= tope) return { tope: true };
    if (c.pedidos > 0) await dormir(pasoMs);
    c.pedidos++;
    let r;
    try {
      r = await fetchFn(url, { headers: { 'User-Agent': UA, Accept: 'application/json, text/csv;q=0.9' }, signal: AbortSignal.timeout(60000) });
    } catch (e) {
      c.seguidos++;
      if (c.seguidos >= SEGUIDOS_5XX) c.corte = 'error_seguido';
      // el 2.º seguido comunica el corte EN ESTE resultado (aunque no quede otro pedido que lo vea)
      return { error: claseError(e), ...(c.corte ? { corte: c.corte } : {}) };
    }
    if (r.status === 403 || r.status === 429) { c.corte = 'http ' + r.status; try { await r.body?.cancel(); } catch {} return { corte: c.corte }; }
    if (r.status >= 500) {
      c.seguidos++;
      if (c.seguidos >= SEGUIDOS_5XX) c.corte = '5xx_seguido';
      try { await r.body?.cancel(); } catch {}
      return { error: 'http ' + r.status, ...(c.corte ? { corte: c.corte } : {}) };
    }
    c.seguidos = 0;
    return { status: r.status, tipo: r.headers.get('content-type') || '', cuerpo: await r.text() };
  }
  return { pedir, cuenta: c };
}

async function leerJson(almacen, k) {
  const b = await almacen.leer(k);
  if (!b) return null;
  try { return JSON.parse(b.toString()); } catch { return null; }
}

const clave = (s) => s.sitio + '|' + s.prof_cm;

/** Una corrida. → el resumen (sólo cantidades).
 *  Dos marcas de cortes SEPARADAS (revisión n3): `_cortes.json` (la tabla) y `_cortes-serie.json` (la serie). Que la tabla
 *  conteste 200 no borra los cortes de la serie. Cuando la marca de la tabla está en «probar», la corrida hace UN pedido
 *  (la tabla) y nada más; cuando la de la serie está en «probar», la serie hace UN pedido. */
export async function correr({ almacen, fetchFn = fetch, dormir, ahora = Date.now(), tope = TOPE_PEDIDOS, pasoMs = PASO_MS,
  forzarSerie = false, sinSerie = false } = {}) {
  const resumen = { pedidos: 0 };
  const kCortes = PREF + '_cortes.json', kCortesSerie = PREF + '_cortes-serie.json', kEstado = PREF + '_estado.json';
  const marca = await leerJson(almacen, kCortes);
  const marcaSerie = await leerJson(almacen, kCortesSerie);
  const prev = await leerJson(almacen, kEstado);
  const est = estadoMarca(marca, ahora);
  if (est === 'frenada') {
    resumen.tabla = 'frenada';
    await almacen.escribir(kEstado, JSON.stringify(estadoNuevo(prev, { ahoraMs: ahora, corte: { seguidos: Number(marca.seguidos) || 0, frenada: true } })));
    return resumen;
  }
  const pruebaTabla = est === 'probar';
  if (pruebaTabla) resumen.prueba_marca = true;

  const P = pedidor({ fetchFn, dormir, tope, pasoMs });
  const guardar = (k, previa) => async (resultado) => {
    const { marca: m, escribir } = marcaNueva(previa, resultado, new Date(ahora).toISOString());
    if (escribir) await almacen.escribir(k, JSON.stringify(m));
    return m;
  };
  const guardarMarca = guardar(kCortes, marca);
  const guardarMarcaSerie = guardar(kCortesSerie, marcaSerie);

  // ── la tabla ──
  const r = await P.pedir(URL_TABLA);
  if (!r.cuerpo || r.status !== 200) {
    const m = await guardarMarca(r.corte ? 'corte' : 'error');
    resumen.tabla = r.corte ? 'corte' : (r.error || 'http ' + r.status);
    resumen.cortes_seguidos = Number(m.seguidos) || 0;
    resumen.pedidos = P.cuenta.pedidos;
    await almacen.escribir(kEstado, JSON.stringify(estadoNuevo(prev, { ahoraMs: ahora, tabla: { ok: false, error: r.corte ? 'corte' : 'error' },
      corte: { seguidos: Number(m.seguidos) || 0 } })));
    return resumen;
  }
  await guardarMarca('ok');
  const { sensores, formato } = leerTabla(r.cuerpo, ahora);
  if (formato !== 'ok') {
    resumen.tabla = formato;
    resumen.pedidos = P.cuenta.pedidos;
    await almacen.escribir(kEstado, JSON.stringify(estadoNuevo(prev, { ahoraMs: ahora, tabla: { ok: false, error: formato } })));
    return resumen;
  }
  const f = firma(r.cuerpo);
  const conteo = contar(sensores);
  const ultimaEscrita = Date.parse(prev?.tabla?.escrita || '');
  const escribir = f !== prev?.tabla?.firma || !Number.isFinite(ultimaEscrita) || ahora - ultimaEscrita >= REESCRIBIR_H * 3600e3;
  const iso = new Date(ahora).toISOString();
  if (escribir) {
    const hhmm = iso.slice(11, 16).replace(':', '');
    await almacen.escribir(`${PREF}${diaArg(ahora)}/${hhmm}.json`, JSON.stringify({ leido: iso, atribucion: ATRIBUCION,
      partes: { tabla: { status: r.status, tipo: r.tipo, cuerpo: r.cuerpo } } }));
  }
  resumen.tabla = { sensores: conteo.sensores, ...conteo.por_estado, imposibles: conteo.imposibles, activos_utiles: conteo.activos_utiles,
    activos_imposibles: conteo.activos_imposibles, escrita: escribir };

  // ── la serie diaria de los activos ──
  // El archivo del día lleva `completa` y `faltan` (los sensores que no se pudieron pedir: fallo aislado, corte o tope).
  // Sólo con `completa: true` el día queda hecho; si no, la próxima corrida pide SÓLO los que faltan (dentro del tope).
  let serie = null;
  const dia = diaArg(ahora);
  const kSerie = `${PREF_SERIE}${dia}.json`;
  const estSerie = estadoMarca(marcaSerie, ahora);
  const previa = await leerJson(almacen, kSerie);
  const hecha = previa && previa.completa !== false;
  const toca = !sinSerie && !pruebaTabla && (forzarSerie || horaArg(ahora) >= HORA_SERIE_ART) && !hecha;
  if (toca && estSerie === 'frenada') resumen.serie_estado = 'frenada';
  else if (toca) {
    const pruebaSerie = estSerie === 'probar';
    const desde = previa?.desde || diaArg(ahora - (DIAS_SERIE - 1) * 864e5);
    const hasta = previa?.hasta || dia;
    const lista = previa ? (Array.isArray(previa.faltan) ? previa.faltan : []) : sensoresParaSerie(sensores).map((s) => ({ rid: s.rid, sitio: s.sitio, prof_cm: s.prof_cm }));
    const out = [], faltan = [];
    let filas = 0, imposibles = 0, utiles = 0, fallidos = 0, formatoInvalido = 0, recortada = false, pedidosSerie = 0, cortada = false;
    for (const s of lista) {
      const intentos = Number(s.intentos) || 0;
      // sin pedido: queda como estaba (con sus intentos); con pedido fallido: suma uno y, al llegar al tope, se agota por hoy
      const pendiente = (motivo, pedido = false) => {
        const n = intentos + (pedido ? 1 : 0);
        faltan.push(n >= MAX_PEDIDOS_SENSOR_DIA
          ? { rid: s.rid, sitio: s.sitio, prof_cm: s.prof_cm, motivo: 'sin_lectura_util_hoy', ultimo_motivo: pedido ? motivo : (s.ultimo_motivo || motivo), intentos: n, reintentos_agotados: true }
          : { rid: s.rid, sitio: s.sitio, prof_cm: s.prof_cm, motivo, intentos: n });
      };
      if (s.reintentos_agotados || intentos >= MAX_PEDIDOS_SENSOR_DIA) { pendiente(s.ultimo_motivo || s.motivo || 'sin_lectura_util_hoy'); continue; }
      if (cortada) { pendiente('corte'); continue; }
      if (recortada) { pendiente('tope'); continue; }
      if (pruebaSerie && pedidosSerie >= 1) { pendiente('prueba_marca'); continue; }
      const x = await P.pedir(urlSerie(s.sitio, s.prof_cm, desde, hasta));
      if (x.tope) { recortada = true; pendiente('tope'); continue; }
      pedidosSerie++;
      if (x.corte) { cortada = true; pendiente('corte', true); continue; }
      if (!x.cuerpo || x.status !== 200) { fallidos++; pendiente(x.error || 'http ' + x.status, true); continue; }
      const l = leerSerieCsv(x.cuerpo, ahora);
      // un 200 con otra forma (página de mantenimiento, vacía) NO es una serie recibida: sigue pendiente
      if (l.formato !== 'ok') { formatoInvalido++; pendiente(l.formato, true); continue; }
      // REGLA INVERSA (revisión n3 v4): un sensor sale de `faltan` SÓLO si su serie trae ≥1 lectura útil (humedad o temperatura
      // válidas que pasan el QC). Filas vacías, sólo CE, todo imposible u hora adelantada → sigue pendiente.
      if (!l.lecturas.some((y) => y.util)) { formatoInvalido++; pendiente('sin_lecturas_utiles', true); continue; }
      filas += l.lecturas.length;
      imposibles += l.lecturas.filter((y) => y.marcas.some((m) => /_imposible$/.test(m))).length;
      utiles += l.lecturas.filter((y) => y.util).length;
      out.push({ rid: s.rid, sitio: s.sitio, prof_cm: s.prof_cm, formato: l.formato, lecturas: l.lecturas, crudo: x.cuerpo.slice(0, 200000) });
    }
    let mSerie = marcaSerie;
    if (cortada) mSerie = await guardarMarcaSerie('corte');
    else if (out.length) mSerie = await guardarMarcaSerie('ok');
    else if (pedidosSerie) mSerie = await guardarMarcaSerie('error');
    const recibidos = new Set(out.map(clave));
    const sensoresDia = [...(previa?.sensores || []).filter((x) => !recibidos.has(clave(x))), ...out];
    const completa = faltan.length === 0;
    if (out.length || pedidosSerie || (!previa && faltan.length)) {   // aunque no ande ningún pedido, queda guardado qué falta
      await almacen.escribir(kSerie, JSON.stringify({ leido: previa?.leido || iso, actualizado: iso, atribucion: ATRIBUCION, desde, hasta,
        completa, faltan, sensores: sensoresDia }));
    }
    serie = { dia: hasta, pedidos: pedidosSerie, sensores_activos: previa ? sensoresDia.length + faltan.length : lista.length, pendientes: previa ? lista.length : 0,
      con_serie: out.length, fallidos, formato_invalido: formatoInvalido, filas, utiles, imposibles, recortada, completa, faltan: faltan.length, corte: cortada ? 'corte' : null,
      cortes_seguidos: Number(mSerie?.seguidos) || 0, ...(pruebaSerie ? { prueba_marca: true } : {}) };
    resumen.serie = serie;
  }
  resumen.pedidos = P.cuenta.pedidos;
  const e = estadoNuevo(prev, { ahoraMs: ahora, tabla: { ok: true, conteo, firma: f }, serie,
    corte: { seguidos: 0 } });
  e.tabla.escrita = escribir ? iso : (prev?.tabla?.escrita || null);
  await almacen.escribir(kEstado, JSON.stringify(e));
  resumen.frescura = e.frescura;
  return resumen;
}

// ── la línea de comandos ──
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--carpeta');
  const almacen = i > 0 ? almacenCarpeta(process.argv[i + 1])
    : almacenR2({ cuenta: process.env.R2_ACCOUNT_ID, clave: process.env.R2_ACCESS_KEY_ID, secreto: process.env.R2_SECRET_ACCESS_KEY, deposito: process.env.R2_BUCKET });
  try {
    const res = await correr({ almacen, forzarSerie: process.argv.includes('--serie') });
    console.log(JSON.stringify(soloCantidades(res)));
  } catch (e) {
    console.log(JSON.stringify({ error: claseError(e) }));
    process.exitCode = 1;
  }
}
