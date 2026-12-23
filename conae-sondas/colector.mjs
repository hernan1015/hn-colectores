// HN AGRO · conae-sondas · EL COLECTOR de la Red Telemétrica de Humedad y Temperatura del Suelo (SAOCOM, ©CONAE).
// Datos PÚBLICOS de la CONAE (confirmado al maker el 22/12/2026): siempre se cita «CONAE». Pedido de local 2026-12-22_2208.
//
//   · CADA HORA: la tabla `api/tabla_mediciones/` (UN pedido: la última lectura de los 256 sensores). Se guarda CRUDA en R2
//     con la forma de las rondas de estaciones-privadas (estaciones-internas/conae/<día ART>/<HHMM UTC>.json, { leido,
//     partes: { tabla } }) para que el parseo (estaciones-parseo/fuentes/conae.mjs) la cargue como las demás redes. Sólo se
//     escribe si cambió (firma) o si la última escrita tiene más de 6 h (así el parseo, que mira 8 h, siempre la ve).
//   · UNA VEZ POR DÍA (desde las 06 ART, la primera corrida que la encuentre sin hacer): la serie de «Info. por Sitio»
//     (`api/download_csv_sitio/`, el CSV que arma static/js/sitioDepth.js) de los sensores ACTIVOS, 3 días hacia atrás,
//     a estaciones-internas/conae-serie/<día ART>.json, con el QC aplicado (qc.mjs) y el crudo al lado.
//   · LOS PEDIDOS: de a UNO, con PASO_MS (3 s) entre uno y otro, User-Agent genérico (sin nombres ni mails), TOPE_PEDIDOS
//     por corrida. 403 o 429 → se corta en el acto; 5xx o timeout → al 2.º seguido se corta. La marca de cortes es la de
//     estaciones-privadas (cortes.mjs): con 3 corridas seguidas cortadas no se pide más, y cada 6 h se prueba UN pedido.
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
      return { error: claseError(e) };
    }
    if (r.status === 403 || r.status === 429) { c.corte = 'http ' + r.status; try { await r.body?.cancel(); } catch {} return { corte: c.corte }; }
    if (r.status >= 500) {
      c.seguidos++;
      if (c.seguidos >= SEGUIDOS_5XX) c.corte = '5xx_seguido';
      try { await r.body?.cancel(); } catch {}
      return { error: 'http ' + r.status };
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

/** Una corrida. → el resumen (sólo cantidades). */
export async function correr({ almacen, fetchFn = fetch, dormir, ahora = Date.now(), tope = TOPE_PEDIDOS, pasoMs = PASO_MS,
  forzarSerie = false, sinSerie = false } = {}) {
  const resumen = { pedidos: 0 };
  const kCortes = PREF + '_cortes.json', kEstado = PREF + '_estado.json';
  const marca = await leerJson(almacen, kCortes);
  const prev = await leerJson(almacen, kEstado);
  const est = estadoMarca(marca, ahora);
  if (est === 'frenada') {
    resumen.tabla = 'frenada';
    await almacen.escribir(kEstado, JSON.stringify(estadoNuevo(prev, { ahoraMs: ahora, corte: { seguidos: Number(marca.seguidos) || 0, frenada: true } })));
    return resumen;
  }
  if (est === 'probar') resumen.prueba_marca = true;

  const P = pedidor({ fetchFn, dormir, tope, pasoMs });
  const guardarMarca = async (resultado) => {
    const { marca: m, escribir } = marcaNueva(marca, resultado, new Date(ahora).toISOString());
    if (escribir) await almacen.escribir(kCortes, JSON.stringify(m));
    return m;
  };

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
  let serie = null;
  const dia = diaArg(ahora);
  const kSerie = `${PREF_SERIE}${dia}.json`;
  const toca = !sinSerie && (forzarSerie || horaArg(ahora) >= HORA_SERIE_ART) && !(await almacen.leer(kSerie));
  if (toca) {
    const lista = sensoresParaSerie(sensores);
    const desde = diaArg(ahora - (DIAS_SERIE - 1) * 864e5);
    const out = [];
    let filas = 0, imposibles = 0, utiles = 0, fallidos = 0, recortada = false;
    for (const s of lista) {
      const x = await P.pedir(urlSerie(s.sitio, s.prof_cm, desde, dia));
      if (x.tope) { recortada = true; break; }
      if (x.corte) break;
      if (!x.cuerpo || x.status !== 200) { fallidos++; continue; }
      const l = leerSerieCsv(x.cuerpo, ahora);
      filas += l.lecturas.length;
      imposibles += l.lecturas.filter((y) => y.marcas.some((m) => /_imposible$/.test(m))).length;
      utiles += l.lecturas.filter((y) => y.util).length;
      out.push({ rid: s.rid, sitio: s.sitio, prof_cm: s.prof_cm, formato: l.formato, lecturas: l.lecturas, crudo: x.cuerpo.slice(0, 200000) });
    }
    const corte = P.cuenta.corte;
    if (corte) await guardarMarca('corte');
    // una serie cortada a la mitad no se da por hecha: la próxima corrida la vuelve a intentar (si la marca lo deja)
    if (out.length && !corte) await almacen.escribir(kSerie, JSON.stringify({ leido: iso, atribucion: ATRIBUCION, desde, hasta: dia, sensores: out }));
    serie = { pedidos: out.length + fallidos, sensores_activos: lista.length, con_serie: out.length, fallidos, filas, utiles, imposibles,
      recortada, corte: corte ? 'corte' : null };
    resumen.serie = serie;
  }
  resumen.pedidos = P.cuenta.pedidos;
  const e = estadoNuevo(prev, { ahoraMs: ahora, tabla: { ok: true, conteo, firma: f }, serie: serie && !serie.corte ? serie : null,
    corte: P.cuenta.corte ? { seguidos: 1 } : null });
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
