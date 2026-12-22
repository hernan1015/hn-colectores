// HN AGRO · torre en vivo · LA RONDA DEL ROBOT DE LAS TORRES (cada 30 min, dentro del robot de avisos #36). USO INTERNO.
// Lee de R2 las medias horas de cada torre (últimos DIAS_VENTANA días), el latido y lo que falta; corre el QC y el robot
// de fallas; y devuelve los incidentes EXTERNOS para el robot de avisos y las líneas del resumen diario.
// La línea de base de cada torre (inclinación, CO₂ de mediodía, carga solar) se arma con sus primeros DIAS_BASE días y se
// guarda en la memoria del robot; se rehace sólo después de una visita de calibración (TORRES_CONFIG.<id>.visita = ISO).
//   node torre-vivo/robot-torres.mjs evaluar [--salida ronda.json]   (lee TORRES_R2_* y TORRES_CONFIG; NO manda mails)
// El registro de Actions es PÚBLICO: se imprimen sólo cantidades (nunca ids de torre).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { leerResumen, deClave, diaUTC, H } from './lib/formato.mjs';
import { evaluarTorre, lineaDeBase, porDia } from './lib/fallas.mjs';
import { qcSerie } from './lib/qc.mjs';
import { externosDeTorres, lineasResumen } from './lib/avisos.mjs';
import { configDe, torresDe } from './lib/credenciales.mjs';
import { almacenDeEntorno } from './lib/almacen.mjs';

export const DIAS_VENTANA = 6, DIAS_BASE = 3;
const DIA = 24 * H;
const med = (xs) => { const v = xs.filter((x) => x != null).sort((a, b) => a - b); if (!v.length) return null; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };

/** Las medias horas de una torre entre desde y hasta (con caché por clave: una clave ya leída no se vuelve a pedir). */
export async function leerFilas(almacen, torre, desdeMs, hastaMs, cache = new Map()) {
  const filas = [];
  let ultimoMs = null;
  for (let d = Date.parse(diaUTC(desdeMs)); d <= hastaMs; d += DIA) {
    for (const k of await almacen.listar(`torres/${torre}/resumen/${diaUTC(d)}/`)) {
      const n = deClave(k);
      if (!n || n.ms <= desdeMs || n.ms > hastaMs) continue;
      if (!cache.has(k)) { const b = await almacen.leer(k); const r = b ? leerResumen(b, n) : { ok: false }; cache.set(k, r.ok ? r.filas : []); }
      filas.push(...cache.get(k));
      if (ultimoMs == null || n.ms > ultimoMs) ultimoMs = n.ms;
    }
  }
  filas.sort((a, b) => a.ms - b.ms);
  return { filas, ultimoMs };
}

/**
 * UNA RONDA. deps = { almacen, env, ahoraMs, memoria: { bases: {} }, cache: Map, afuera: { <torre>: { estaciones, satelite } } }
 * → { resultados: [{ torre, fallas, evaluadas }], externos, lineas, memoria, conteos }
 */
export async function ronda({ almacen, env, ahoraMs, memoria = {}, cache = new Map(), afuera = {}, torres = null }) {
  const lista = torres || torresDe(env);
  const bases = { ...(memoria.bases || {}) };
  const datos = {};
  for (const torre of lista) {
    const cfg = configDe(env, torre);
    let lat = null;
    try { const b = await almacen.leer(`torres/${torre}/latido.json`); lat = b ? JSON.parse(b.toString()) : null; } catch { lat = null; }
    const { filas, ultimoMs } = await leerFilas(almacen, torre, ahoraMs - DIAS_VENTANA * DIA, ahoraMs, cache);
    const visita = cfg.visita || cfg.alta;
    const b = bases[torre];
    if (!b || (visita && b.desde && Date.parse(visita) > Date.parse(b.desde))) {
      const desde = visita ? Date.parse(visita) : (filas[0] && filas[0].ms);
      const primeros = filas.filter((f) => f.ms > desde && f.ms <= desde + DIAS_BASE * DIA);
      if (desde != null && ahoraMs - desde >= DIAS_BASE * DIA && primeros.length >= DIAS_BASE * 40) bases[torre] = lineaDeBase(primeros);
    }
    datos[torre] = { cfg, lat, filas, ultimoMs };
  }
  const resultados = [], qc = {};
  for (const torre of lista) {
    const { cfg, lat, filas, ultimoMs } = datos[torre];
    const otros = lista.filter((t) => t !== torre).map((t) => med(datos[t].filas.filter((f) => f.ms > ahoraMs - 48 * H && mediodiaLocal(f.ms)).map((f) => f.CO2))).filter((x) => x != null);
    const r = evaluarTorre({ filas, ahoraMs, ultimoArchivoMs: ultimoMs, latido: lat, base: bases[torre] || {}, red: { co2Mediodia: med(otros) }, abiertas: (memoria.abiertas || {})[torre] || [],
      estaciones: (afuera[torre] && afuera[torre].estaciones) || [], satelite: (afuera[torre] && afuera[torre].satelite) || [] });
    resultados.push({ torre, ...r });
    const ayer = porDia(filas, { completos: true }).pop();
    if (ayer) qc[torre] = qcSerie(ayer.filas, cfg).buenosPct;
  }
  const externos = externosDeTorres(resultados);
  const abiertas = Object.fromEntries(resultados.map((x) => [x.torre, x.fallas.map((f) => f.codigo)]));
  return { resultados, externos, lineas: lineasResumen(resultados, { qc }), memoria: { ...memoria, bases, abiertas },
    conteos: { torres: lista.length, urgentes: externos.abiertas.filter((a) => a.avisar).length, visita: externos.abiertas.filter((a) => a.severidad === 'visita').length } };
}
const mediodiaLocal = (ms) => { const h = new Date(ms - 3 * H).getUTCHours(); return h >= 12 && h <= 17; };

async function main() {
  if (process.argv[2] !== 'evaluar') throw new Error('modo: evaluar');
  const almacen = almacenDeEntorno(process.env);
  if (!almacen) throw new Error('faltan TORRES_R2_*');
  const r = await ronda({ almacen, env: process.env, ahoraMs: Date.now() });
  console.log('robot-torres:', JSON.stringify(r.conteos));
  const i = process.argv.indexOf('--salida');
  if (i > 0) fs.writeFileSync(process.argv[i + 1], JSON.stringify({ externos: r.externos, lineas: r.lineas, memoria: r.memoria }));
}
if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) main().catch((e) => { console.error('robot-torres: error', String(e && e.message).slice(0, 100)); process.exit(1); });
