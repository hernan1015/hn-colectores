// HN AGRO · torre en vivo · LA RONDA DEL ROBOT DE LAS TORRES (cada 30 min, dentro del robot de avisos #36). USO INTERNO.
// Lee de R2 las medias horas de cada torre (últimos DIAS_VENTANA días), el latido y lo que falta; corre el QC y el robot
// de fallas; y devuelve los incidentes EXTERNOS para el robot de avisos y las líneas del resumen diario.
// La línea de base de cada torre (inclinación, CO₂ de mediodía, carga solar) se arma con sus primeros DIAS_BASE días y se
// guarda en la memoria del robot; se rehace sólo después de una visita de calibración (TORRES_CONFIG.<id>.visita = ISO).
//   node torre-vivo/robot-torres.mjs evaluar [--salida ronda.json]   (lee TORRES_R2_* y TORRES_CONFIG; NO manda mails)
// El registro de Actions es PÚBLICO: se imprimen sólo cantidades (nunca ids de torre).
import fs from 'node:fs';
import { listarAcotado, MAX_LISTADO } from './lib/inventario.mjs';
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

/** ¿La fila trae alguna MEDICIÓN? (un archivo legible con todo en -9999 no es «la torre habló») */
export const MEDICIONES = Object.freeze(['FC', 'LE', 'H', 'USTAR', 'WS', 'TA', 'RH', 'CO2', 'H2O']);
export const conMedicion = (f) => MEDICIONES.some((c) => f[c] != null && Number.isFinite(f[c]));

/**
 * Las medias horas de una torre entre desde y hasta (con caché por clave: una clave ya leída no se vuelve a pedir).
 * Revisión n3 de Codex (#38, bloqueante 2): `ultimoMs` («la torre habló») sale SÓLO de filas con mediciones VÁLIDAS: un
 * objeto presente pero ilegible, inválido o sin ninguna medición no cuenta (se cuenta aparte en `ilegibles`).
 */
export async function leerFilas(almacen, torre, desdeMs, hastaMs, cache = new Map()) {
  const filas = [];
  let ultimoMs = null, ilegibles = 0;
  const incompletos = [];
  for (let d = Date.parse(diaUTC(desdeMs)); d <= hastaMs; d += DIA) {
    // (v15/v16) listado acotado: un día legítimo tiene 48 resúmenes; si hay más de MAX_LISTADO, el listado se CORTÓ y la
    // torre queda NO EVALUADA (ronda): con datos parciales no se cierra nada ni se dice «sin urgencias» ni se calcula el QC
    const l = await listarAcotado(almacen, `torres/${torre}/resumen/${diaUTC(d)}/`);
    if (l.incompleto) incompletos.push(diaUTC(d));
    for (const k of l.claves) {
      const n = deClave(k);
      if (!n || n.ms <= desdeMs || n.ms > hastaMs) continue;
      if (!cache.has(k)) { const b = await almacen.leer(k); const r = b ? leerResumen(b, n) : { ok: false }; cache.set(k, r.ok ? r.filas : null); }
      const fs = cache.get(k);
      if (!fs) { ilegibles++; continue; }
      filas.push(...fs);
      const validas = fs.filter(conMedicion);
      if (!validas.length) { ilegibles++; continue; }
      const ult = Math.max(...validas.map((f) => f.ms));
      if (ultimoMs == null || ult > ultimoMs) ultimoMs = ult;
    }
  }
  // revisión n3 v2 de Codex (#37-4): una media hora que vino en dos objetos (un múltiple viejo y un individual) cuenta UNA vez
  const porSello = new Map();
  for (const f of filas) if (!porSello.has(f.ms) || (!conMedicion(porSello.get(f.ms)) && conMedicion(f))) porSello.set(f.ms, f);
  const unicas = [...porSello.values()].sort((a, b) => a.ms - b.ms);
  return { filas: unicas, ultimoMs, ilegibles, listadoIncompleto: incompletos };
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
    // (v7) un ERROR al leer el latido no es «torre sin latido configurado»: no deja cerrar callada ni perdida-datos
    try { const b = await almacen.leer(`torres/${torre}/latido.json`); lat = b ? JSON.parse(b.toString()) : null; } catch { lat = { error: 'no se pudo leer latido.json' }; }
    const { filas, ultimoMs, ilegibles, listadoIncompleto } = await leerFilas(almacen, torre, ahoraMs - DIAS_VENTANA * DIA, ahoraMs, cache);
    const visita = cfg.visita || cfg.alta;
    const b = bases[torre];
    // (v17) con el listado CORTADO no se toca la línea de base (las filas son parciales)
    if (!listadoIncompleto.length && (!b || (visita && b.desde && Date.parse(visita) > Date.parse(b.desde)))) {
      const desde = visita ? Date.parse(visita) : (filas[0] && filas[0].ms);
      const primeros = filas.filter((f) => f.ms > desde && f.ms <= desde + DIAS_BASE * DIA);
      if (desde != null && ahoraMs - desde >= DIAS_BASE * DIA && primeros.length >= DIAS_BASE * 40) bases[torre] = lineaDeBase(primeros);
    }
    datos[torre] = { cfg, lat, filas, ultimoMs, ilegibles, listadoIncompleto };
  }
  const resultados = [], qc = {};
  for (const torre of lista) {
    const { cfg, lat, filas, ultimoMs, ilegibles, listadoIncompleto } = datos[torre];
    // (v16) LISTADO CORTADO: la torre entera queda no evaluada; sus abiertas siguen abiertas (evaluadas vacío no cierra nada)
    if (listadoIncompleto.length) {
      const abiertas = (memoria.abiertas || {})[torre] || [];
      const motivo = `listado incompleto (más de ${MAX_LISTADO} objetos en ${listadoIncompleto.join(', ')})`;
      resultados.push({ torre, fallas: [], evaluadas: [], noEvaluadas: [], retenidas: abiertas.map((c) => ({ codigo: c, motivo: 'sin recuperación demostrada: ' + motivo })), ilegibles, listadoIncompleto: motivo });
      continue;                                       // sin QC: no se calcula con datos parciales
    }
    // (v17) una torre con el listado cortado tampoco entra en la referencia de CO₂ de las demás
    const otros = lista.filter((t) => t !== torre && !datos[t].listadoIncompleto.length).map((t) => med(datos[t].filas.filter((f) => f.ms > ahoraMs - 48 * H && mediodiaLocal(f.ms)).map((f) => f.CO2))).filter((x) => x != null);
    const r = evaluarTorre({ filas, ahoraMs, ultimoArchivoMs: ultimoMs, latido: lat, base: bases[torre] || {}, red: { co2Mediodia: med(otros) }, abiertas: (memoria.abiertas || {})[torre] || [],
      estaciones: (afuera[torre] && afuera[torre].estaciones) || [], satelite: (afuera[torre] && afuera[torre].satelite) || [] });
    resultados.push({ torre, ...r, ilegibles });
    // revisión n3 de Codex (#38, bloqueante 4): «datos buenos AYER» sólo si el día es efectivamente ayer (día local de la torre);
    // si ayer no está completo, se rotula la fecha real del último día completo, o «ayer: sin datos»
    const diaAyer = diaLocal(ahoraMs - DIA);
    // I2 (v6): al QC entran también las filas con sólo P del día (son contexto de lluvia para la siguiente; no cuentan como buenas)
    const delDia = (d) => filas.filter((f) => diaLocal(f.ms - 1) === d && (conMedicion(f) || Number.isFinite(f.P)));
    const completos = porDia(filas.filter(conMedicion), { completos: true }).filter((d) => d.dia <= diaAyer);
    const deAyer = completos.find((d) => d.dia === diaAyer);
    const ultimo = deAyer || completos[completos.length - 1];
    qc[torre] = ultimo ? { dia: ultimo.dia, esAyer: !!deAyer, ...qcSerie(delDia(ultimo.dia), cfg, { esperadas: 48, anterior: filas.find((f) => f.ms === ultimo.filas[0].ms - 1800e3 && (conMedicion(f) || Number.isFinite(f.P))) || null }).buenosPct } : { dia: null, esAyer: false };
  }
  const externos = externosDeTorres(resultados);
  // revisión n3 v3 de Codex (#37-2): una falla abierta que esta ronda NO pudo evaluar sigue abierta en la memoria
  // (si no, la histéresis —p. ej. la batería, que cierra recién con más de 5 días proyectados— se perdía tras una ronda ciega)
  const abiertas = Object.fromEntries(resultados.map((x) => {
    const antes = (memoria.abiertas || {})[x.torre] || [];
    const siguen = antes.filter((c) => !x.evaluadas.includes(c));
    return [x.torre, [...new Set([...x.fallas.map((f) => f.codigo), ...siguen])]];
  }));
  return { resultados, externos, lineas: lineasResumen(resultados, { qc }), memoria: { ...memoria, bases, abiertas },
    conteos: { torres: lista.length, urgentes: externos.abiertas.filter((a) => a.avisar).length, visita: externos.abiertas.filter((a) => a.severidad === 'visita').length } };
}
const mediodiaLocal = (ms) => { const h = new Date(ms - 3 * H).getUTCHours(); return h >= 12 && h <= 17; };
const diaLocal = (ms) => new Date(ms - 3 * H).toISOString().slice(0, 10);       // como fallas.porDia (hora argentina)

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
