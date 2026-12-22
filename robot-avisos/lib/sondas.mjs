// HN AGRO · robot de avisos · LAS SONDAS DE ORIGEN: ¿la fuente tiene un dato más nuevo que el nuestro? USO INTERNO.
// Se usan SÓLO cuando hay un hueco (una vuelta sana no pide nada afuera). Las reglas de la ronda valen igual:
//   · el UA honesto de la ronda, un pedido por vez y 4 s entre pedidos (INTA: SIGA y SIPAN, uno por vez);
//   · ante 403, 429 o 5xx la sonda da «no contesta» y NO reintenta (el radar OHMC no se toca acá);
//   · cada sonda hace 1 o 2 pedidos (Entre Ríos y el radar, hasta 3, cortando en el primero que trae dato).
// Para no inventar un parser nuevo, la respuesta se envuelve como la guarda la ronda ({ partes: { nombre: { status, tipo,
// cuerpo } } }) y se lee con el MISMO parser del parseo (estaciones-parseo/fuentes/<id>.mjs): el último `instante`.
// Devuelve { estado: 'ok' | 'no-contesta' | 'formato' | 'sin-sonda', ultimoMs (ms | null), pedidos, http }.
// OJO: 'no-contesta' = NO SE PUDO CONSULTAR (403/429/5xx, tiempo, red). NO confirma que el origen esté sin dato: el
// diagnóstico lo trata como «desconocido» y sigue mirando lo nuestro (revisión n3 de Codex, bloqueante 1).
// Nada de lo que se lee se imprime ni se guarda: sólo el instante más nuevo.
import mendoza from '../../estaciones-parseo/fuentes/mendoza.mjs';
import eeaoc from '../../estaciones-parseo/fuentes/eeaoc.mjs';
import sanluis from '../../estaciones-parseo/fuentes/sanluis.mjs';
import bcp from '../../estaciones-parseo/fuentes/bcp.mjs';
import siga from '../../estaciones-parseo/fuentes/siga.mjs';
import ina from '../../estaciones-parseo/fuentes/ina.mjs';
import { leer as leerWeatherlink } from '../../estaciones-parseo/fuentes/weatherlink.mjs';
import { leer as leerEntreRios } from '../../estaciones-parseo/fuentes/entrerios.mjs';
import { urlsSiga } from '../../estaciones-privadas/siga-horario.mjs';
import { ESTACIONES_ER } from '../../estaciones-privadas/entrerios.mjs';
import { URL_GRANIZO } from '../../granizo-archivo/lib/barrido.mjs';

export const UA = 'hn-colector/1.0';
export const PASO_MS = 4000;
export const RADAR_BASE = 'https://radares.hidricosargentina.gob.ar/cache';
export const RADAR_SONDA = 'RMA1';
const METAR_API = 'https://aviationweather.gov/api/data/metar';
const METAR_IDS = ['SAEZ', 'SACO', 'SAAR', 'SAME', 'SARE', 'SAZM'];
const INA = 'https://alerta.ina.gob.ar/a5/obs/puntual/';

const corta = (s) => s === 403 || s === 429 || s >= 500;
const maxInstante = (res) => {
  let m = null;
  for (const l of (res && res.lecturas) || []) if (Number.isFinite(l.instante) && (m == null || l.instante > m)) m = l.instante;
  return m;
};

/** Un pedidor con las reglas: cuenta, espera PASO_MS entre pedidos y corta en 403/429/5xx. */
export function pedidor({ fetchFn = globalThis.fetch, dormir = (ms) => new Promise((r) => setTimeout(r, ms)), tiempoMs = 60000 } = {}) {
  let n = 0;
  async function pedir(url, { metodo = 'GET', headers = {} } = {}) {
    if (n++) await dormir(PASO_MS);
    const r = await fetchFn(url, { method: metodo, headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(tiempoMs) });
    if (corta(r.status)) throw Object.assign(new Error('corte'), { http: r.status, corte: true });
    return { status: r.status, tipo: r.headers && r.headers.get ? r.headers.get('content-type') : null, cuerpo: metodo === 'HEAD' ? '' : await r.text() };
  }
  return { pedir, get pedidos() { return n; } };
}

/** Las partes → el último instante con el parser del parseo. */
async function conParser(p, parser, lista) {
  const partes = {};
  for (const [nombre, url] of lista) partes[nombre] = await p.pedir(url);
  const ult = maxInstante(parser.leer({ partes }));
  return ult;
}

export const SONDAS = {
  mendoza: (p) => conParser(p, mendoza, [['instantaneas', 'https://agrometeo.mendoza.gov.ar/api/todas_instantaneas.json']]),
  eeaoc: (p) => conParser(p, eeaoc, [['datos', 'https://agromet.eeaoc.gob.ar/services/datos-online.php'], ['estaciones', 'https://agromet.eeaoc.gob.ar/services/estaciones.php']]),
  sanluis: (p) => conParser(p, sanluis, [['mapa', 'https://clima.sanluis.gob.ar/InfoEstaciones.aspx']]),
  bcp: (p) => conParser(p, bcp, [['mapa', 'https://info.bcp.org.ar/Estaciones/MapaG_NvoBCP.asp']]),
  async siga(p) {
    const u = urlsSiga((await p.pedir('https://siga.inta.gob.ar/js/urlserver.js')).cuerpo);
    if (!u.estaciones) throw Object.assign(new Error('sin url'), { formato: true });
    return maxInstante(siga.leer({ partes: { estaciones: await p.pedir('https://siga.inta.gob.ar/' + u.estaciones) } }));
  },
  async ina(p, { ahoraMs }) {
    const series = await p.pedir(INA + 'series?format=json&var_id=53');
    let filas; try { const j = JSON.parse(series.cuerpo); filas = Array.isArray(j) ? j : (j.rows || j.series || []); } catch { filas = null; }
    if (!filas) throw Object.assign(new Error('formato'), { formato: true });
    const ids = filas.map((s) => s.id).filter((x) => x != null).slice(0, 150);
    const iso = (ms) => new Date(ms).toISOString().slice(0, 19) + 'Z';
    const obs = await p.pedir(`${INA}observaciones?tipo=puntual&series_id=${ids.join(',')}&timestart=${iso(ahoraMs - 3 * 3600e3)}&timeend=${iso(ahoraMs)}`);
    return maxInstante(ina.leer({ partes: { series, obs_0: obs } }));
  },
  async entrerios(p) {
    for (const e of ESTACIONES_ER.slice(0, 3)) {
      const parte = await p.pedir(`https://www.hidraulica.gob.ar/ema/ema-${e}/downld08.txt`);
      const ult = maxInstante(leerEntreRios({ partes: { [e]: parte } }));
      if (ult != null) return ult;
    }
    return null;
  },
  /** WeatherLink: 1 o 2 estaciones activas del índice de hoy en R2 (el que ya bajó la ronda); sin índice, no hay sonda. */
  async weatherlink(p, { almacen, diaAR }) {
    if (!almacen) return undefined;
    const b = await almacen.leer(`estaciones-internas/weatherlink/indices/${diaAR}.json`);
    let lista = []; try { lista = JSON.parse(b ? b.toString() : '[]'); } catch { lista = []; }
    const H = { 'Referer': 'https://www.weatherlink.com/map', 'X-Requested-With': 'XMLHttpRequest', 'Accept': 'application/json' };
    for (const s of lista.filter((x) => x && x.tb !== -1).slice(0, 2)) {
      const r = await p.pedir(`https://www.weatherlink.com/map/data/station/${encodeURIComponent(s.id)}?aqiSchemeId=10&woodsmokeEnabled=false`, { headers: H });
      let d; try { d = JSON.parse(r.cuerpo); } catch { continue; }
      const ult = maxInstante(leerWeatherlink({ renglones: [{ id: s.id, leido: new Date().toISOString(), d }] }));
      if (ult != null) return ult;
    }
    return null;
  },
  async metar(p) {
    const r = await p.pedir(`${METAR_API}?ids=${METAR_IDS.join(',')}&format=json&hours=3`);
    let a; try { a = JSON.parse(r.cuerpo); } catch { throw Object.assign(new Error('formato'), { formato: true }); }
    let m = null;
    for (const o of Array.isArray(a) ? a : []) {
      const t = Number.isFinite(o && o.obsTime) ? o.obsTime * 1000 : Date.parse(o && o.reportTime);
      if (Number.isFinite(t) && (m == null || t > m)) m = t;
    }
    return m;
  },
  async granizo(p) {
    const r = await p.pedir(URL_GRANIZO);
    let j; try { j = JSON.parse(r.cuerpo); } catch { throw Object.assign(new Error('formato'), { formato: true }); }
    const t = Date.parse(j && j.scan_t);
    return Number.isFinite(t) ? t : null;
  },
  /** El radar: HEAD a los últimos turnos de 10 min (nombre = hora ARGENTINA) de un radar; corta en el primero que está. */
  async radar(p, { ahoraMs }) {
    for (let k = 1; k <= 3; k++) {
      const ts = Math.floor((ahoraMs - k * 600e3) / 600e3) * 600e3;
      const s = new Date(ts - 3 * 3600e3).toISOString();
      const slot = s.slice(0, 4) + s.slice(5, 7) + s.slice(8, 10) + s.slice(11, 13) + s.slice(14, 16) + '00';
      const r = await p.pedir(`${RADAR_BASE}/${RADAR_SONDA}/${slot}.png`, { metodo: 'HEAD' });
      if (r.status === 200) return ts;
    }
    return null;
  },
};

/** La sonda de una fuente. `ctx` = { fetchFn, dormir, ahoraMs, almacen, diaAR }. */
export async function sondear(id, ctx = {}) {
  const f = SONDAS[id];
  if (!f) return { estado: 'sin-sonda', ultimoMs: null, pedidos: 0 };
  const p = pedidor(ctx);
  try {
    const ult = await f(p, ctx);
    if (ult === undefined) return { estado: 'sin-sonda', ultimoMs: null, pedidos: p.pedidos };
    return { estado: 'ok', ultimoMs: ult, pedidos: p.pedidos };
  } catch (e) {
    if (e && e.formato) return { estado: 'formato', ultimoMs: null, pedidos: p.pedidos };
    return { estado: 'no-contesta', ultimoMs: null, pedidos: p.pedidos, http: (e && e.http) || null };
  }
}
