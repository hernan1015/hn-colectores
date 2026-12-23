// HN AGRO · estaciones privadas e internas (WeatherLink, Weathercloud, SIGA, EEAOC, Mendoza, San Luis, BCP), una ronda por hora. USO INTERNO.
// Autorizado por el maker el 15/11/2026, sabiendo que los términos de Davis y de Weathercloud prohíben los robots
// (ver hn-cortex docs/mejora-continua/PASO0-139-fuentes.md). El mail pidiendo permiso a Davis lo manda el maker.
// Reglas del maker: de a poco y sin disfrazarse. 1 pedido cada 4 s, tandas de 2 min con 30 s de pausa. UA honesto.
// Ante 403/429/5xx/HTML: corta la fuente en esa ronda; a la 3.ª ronda seguida con corte (marca en R2) no se pide más
// esa fuente; [21/12] la marca vence sola: cada 6 h, un pedido de prueba (cortes.mjs). Nada de rotar IPs, proxys ni UAs de navegador.
// Los datos van a R2 (depósito privado, el mismo de los crudos del SIPAN). El registro de Actions es PÚBLICO: sólo
// se imprimen cantidades, nunca nombres, ids ni coordenadas.
import fs from 'node:fs';
import path from 'node:path';
import { almacenR2 } from '../sipan-alto-valle/lib/almacen.mjs';
import { clasificar, contador } from './respuesta.mjs';
import { pedidosHorario, resumenHorario, urlsSiga } from './siga-horario.mjs';
import { estadoMarca, marcaNueva, claseError, errorHttp } from './cortes.mjs';
import { pedidosEntreRios } from './entrerios.mjs';
import { tocaHelada, UN_PEDIDO } from './heladas.mjs';
import { pedidosLluviaDiaria } from './ina-diaria.mjs';
import { latidor, horaHecha, corridaDeEntorno } from './latido.mjs';

const DIR = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const UA = 'hn-colector/1.0';
const PASO_MS = 4000, TANDA_MS = 120000, PAUSA_MS = 30000, TOPE_MS = 50 * 60000;
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const ahora = new Date();
const dia = new Date(ahora.getTime() - 3 * 3600e3).toISOString().slice(0, 10);   // fecha ARG
const hora = ahora.toISOString().slice(11, 16).replace(':', '');                    // HHMM UTC
const PREF = 'estaciones-internas/';

const geo = JSON.parse(fs.readFileSync(path.join(DIR, 'argentina.geo.json'), 'utf8')).features[0].geometry;
const anillos = (geo.type === 'Polygon' ? [geo.coordinates] : geo.coordinates).map((p) => p[0]);
function enArgentina(lat, lon) {
  if (typeof lat !== 'number' || typeof lon !== 'number') return false;
  for (const a of anillos) { let c = false; for (let i = 0, j = a.length - 1; i < a.length; j = i++) { const [xi, yi] = a[i], [xj, yj] = a[j]; if (((yi > lat) !== (yj > lat)) && (lon < (xj - xi) * (lat - yi) / (yj - yi) + xi)) c = !c; } if (c) return true; }
  return false;
}

const r2 = almacenR2({ cuenta: process.env.R2_ACCOUNT_ID, clave: process.env.R2_ACCESS_KEY_ID, secreto: process.env.R2_SECRET_ACCESS_KEY, deposito: process.env.R2_BUCKET });
// [fix/robot-trabada] el latido de la cadena (latido.mjs): el robot de avisos lo mira para saber si está viva.
const corrida = corridaDeEntorno(process.env);
const latir = latidor((k, c) => r2.escribir(k, c), { corrida });
const esCorte = (r) => r.status === 403 || r.status === 429 || r.status >= 500 || !(r.headers.get('content-type') || '').includes('json');

// [21/12] La marca de cortes vence sola (cortes.mjs): con la marca puesta, cada PRUEBA_CADA_H se pide de nuevo; como el
// pedido corta en el primer 403/429/5xx, a un servidor que sigue cortando le llega UN pedido. Si contesta bien, se levanta.
const marcas = {}, probando = new Set();
async function leerMarca(fuente) {
  const m = await r2.leer(PREF + fuente + '/_cortes.json');
  if (!m) return null;
  try { return JSON.parse(m.toString()); } catch { return null; }
}
/** resultado: 'ok' | 'corte' | 'error' (o true = corte, false = ok). Devuelve los cortes seguidos. */
async function marcaCorte(fuente, resultado) {
  const r = resultado === true ? 'corte' : resultado === false ? 'ok' : resultado;
  const prev = fuente in marcas ? marcas[fuente] : await leerMarca(fuente);
  const { marca, escribir } = marcaNueva(prev, r, ahora.toISOString());
  if (escribir) await r2.escribir(PREF + fuente + '/_cortes.json', JSON.stringify(marca));
  marcas[fuente] = marca;
  if (probando.has(fuente)) resumen.prueba_marca = { ...resumen.prueba_marca, [fuente]: r === 'ok' ? 'levantada' : 'sigue (' + r + ')' };
  return marca.seguidos;
}
/** true = esta ronda NO se le pide nada (marca puesta y todavía no toca la prueba). */
async function frenada(fuente) {
  marcas[fuente] = await leerMarca(fuente);
  const est = estadoMarca(marcas[fuente], ahora.getTime());
  if (est === 'probar') probando.add(fuente);
  return est === 'frenada';
}

const resumen = {};

// ── Weathercloud: un solo pedido trae el mundo; se guarda Argentina.
async function weathercloud() {
  if (await frenada('weathercloud')) { resumen.weathercloud = 'FRENADA (3 rondas con corte)'; return; }
  try {
    const r = await fetch('https://app.weathercloud.net/map/bgdevices', { method: 'POST', body: 'user=', signal: AbortSignal.timeout(180000),
      headers: { 'User-Agent': UA, 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/x-www-form-urlencoded' } });
    if (r.status === 403 || r.status === 429 || r.status >= 500) { resumen.weathercloud = 'corte ' + r.status; await marcaCorte('weathercloud', true); return; }
    if (!r.ok) throw errorHttp(r.status);
    const j = await r.json();
    const ar = (j.devices || []).filter((d) => enArgentina(d[2], d[3]));
    await r2.escribir(`${PREF}weathercloud/${dia}/${hora}.json`, JSON.stringify({ leido: ahora.toISOString(), devices: ar }));
    resumen.weathercloud = { en_argentina: ar.length, en_linea: ar.filter((d) => d[4] === 2).length };
    await marcaCorte('weathercloud', false);
  } catch (e) { resumen.weathercloud = 'error ' + claseError(e); try { await marcaCorte('weathercloud', 'error'); } catch {} }
}

// ── WeatherLink: índice 1 vez por día; después una lectura por estación, de a una.
async function weatherlink() {
  if (await frenada('weatherlink')) { resumen.weatherlink = 'FRENADA (3 rondas con corte)'; return; }
  const H = { 'User-Agent': UA, 'Referer': 'https://www.weatherlink.com/map', 'X-Requested-With': 'XMLHttpRequest', 'Accept': 'application/json' };
  const kIdx = `${PREF}weatherlink/indices/${dia}.json`;
  let idx = await r2.leer(kIdx);
  let lista;
  if (idx) lista = JSON.parse(idx.toString());
  else {
    const r = await fetch('https://www.weatherlink.com/map/data', { headers: H, signal: AbortSignal.timeout(120000) });
    if (esCorte(r)) { resumen.weatherlink = 'corte en el índice ' + r.status; await marcaCorte('weatherlink', true); return; }
    const j = await r.json();
    const arr = Array.isArray(j) ? j : (j.stations || j.data || []);
    lista = arr.filter((s) => s && enArgentina(s.lat, s.lng));
    await r2.escribir(kIdx, JSON.stringify(lista));
  }
  const activas = lista.filter((s) => s.tb !== -1);
  const filas = []; let tanda0 = Date.now(), ok = 0, err = 0, salteadas = 0, corte = false, corteStatus = null;
  /* [30/11] una estación que no contesta JSON se saltea sola; la red se corta con 403/429/5xx o con muchas salteadas seguidas
     (ver respuesta.mjs: las 3 rondas del 27/11 se cortaron siempre en la lectura 165) */
  const cuenta = contador();
  for (const s of activas) {
    await latir('weatherlink');
    if (Date.now() - t0 > TOPE_MS) break;
    if (Date.now() - tanda0 > TANDA_MS) { await dormir(PAUSA_MS); tanda0 = Date.now(); }
    try {
      const r = await fetch(`https://www.weatherlink.com/map/data/station/${encodeURIComponent(s.id)}?aqiSchemeId=10&woodsmokeEnabled=false`, { headers: H, signal: AbortSignal.timeout(30000) });
      const c = clasificar(r);
      if (c === 'corte') { corte = true; corteStatus = r.status; break; }
      if (cuenta.paso(c)) { corte = true; corteStatus = 'salteadas_seguidas'; break; }
      if (c === 'saltar') { salteadas++; try { await r.body?.cancel(); } catch (e2) {} }
      else { filas.push(JSON.stringify({ id: s.id, leido: new Date().toISOString(), d: await r.json() })); ok++; }
    } catch (e) { err++; }
    await dormir(PASO_MS);
  }
  if (filas.length) await r2.escribir(`${PREF}weatherlink/${dia}/${hora}.jsonl`, filas.join('\n') + '\n', { tipo: 'application/x-ndjson' });
  const seguidos = await marcaCorte('weatherlink', corte);
  resumen.weatherlink = { activas: activas.length, leidas: ok, con_error: err, salteadas, corte, corte_status: corteStatus, cortes_seguidos: seguidos };
}

// ── Redes provinciales e institucionales (USO INTERNO, autorizadas por el maker el 15/11): se guarda la respuesta
// CRUDA de su página o servicio público (uno o dos pedidos por red, con pausa); el parseo lo hace la 139.
let sigaDatoHorario = null;
const REDES = [
  { id: 'siga', pedidos: async () => {
      const rc = await fetch('https://siga.inta.gob.ar/js/urlserver.js', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60000) });
      if (!rc.ok) throw errorHttp(rc.status, 'urlserver');
      const u = urlsSiga(await rc.text());   // [21/12] con las barras: antes la serie de 10 min no se encontraba nunca
      if (!u.estaciones) throw Object.assign(new Error('sin URL en urlserver.js'), { codigo: 'sin_url' });
      sigaDatoHorario = u.datoHorario;
      return [['estaciones', 'https://siga.inta.gob.ar/' + u.estaciones]];
    },
    /* [1/12] cada 3 h, la serie de 10 min de cada estación (ver siga-horario.mjs: los minutos medidos) */
    extra: (partes) => pedidosHorario(partes.estaciones && partes.estaciones.cuerpo, sigaDatoHorario, ahora),
    resumir: (partes) => ({ estaciones: partes.estaciones ? `${partes.estaciones.status} · ${Math.round(partes.estaciones.cuerpo.length / 1024)} KB` : null,
      horario: resumenHorario(partes) }) },
  { id: 'eeaoc', pedidos: async () => [['datos', 'https://agromet.eeaoc.gob.ar/services/datos-online.php'], ['estaciones', 'https://agromet.eeaoc.gob.ar/services/estaciones.php']] },
  { id: 'mendoza', pedidos: async () => [['instantaneas', 'https://agrometeo.mendoza.gov.ar/api/todas_instantaneas.json']] },
  { id: 'sanluis', pedidos: async () => [['mapa', 'https://clima.sanluis.gob.ar/InfoEstaciones.aspx']] },
  { id: 'bcp', pedidos: async () => [['mapa', 'https://info.bcp.org.ar/Estaciones/MapaG_NvoBCP.asp']] },
  // Entre Ríos, Dirección de Hidráulica: el archivo de la consola de cada estación automática (19, pocas activas; sin
  // `concordia`, que da 404 desde el 7/12: entrerios.mjs).
  { id: 'entrerios', pedidos: async () => pedidosEntreRios() },
  // INA, sistema de alerta (a5): el listado de series meteorológicas (temp 53, viento 55, dirección 57, HR 58,
  // presión 60, lluvia diaria 1) y las observaciones de las últimas 6 h, de a 150 series por pedido.
  { id: 'ina', pedidos: async () => {
      const B = 'https://alerta.ina.gob.ar/a5/obs/puntual/';
      const r = await fetch(B + 'series?format=json&var_id=53,55,57,58,60,1', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(120000) });
      if (!r.ok) throw errorHttp(r.status, 'series');
      const j = await r.json();
      const filas = Array.isArray(j) ? j : (j.rows || j.series || []);
      const ids = filas.map((s) => s.id).filter((x) => x != null);
      const hasta = new Date(), desde = new Date(hasta.getTime() - 6 * 3600e3);
      const iso = (d) => d.toISOString().slice(0, 19) + 'Z';
      const pedidos = [['series', B + 'series?format=json&var_id=53,55,57,58,60,1']];
      for (let i = 0; i < ids.length; i += 150) pedidos.push(['obs_' + (i / 150), `${B}observaciones?tipo=puntual&series_id=${ids.slice(i, i + 150).join(',')}&timestart=${iso(desde)}&timeend=${iso(hasta)}`]);
      /* [1/12] una vez por día, la lluvia de 24 h con 4 días de ventana (ina-diaria.mjs: la de 6 h nunca la ve) */
      pedidos.push(...pedidosLluviaDiaria(filas, ahora, pedidos.length - 1));
      return pedidos;
    } },
];
async function redes(soloUnPedido = false) {
  for (const red of soloUnPedido ? REDES.filter((r) => UN_PEDIDO.includes(r.id)) : REDES) {
    if (await frenada(red.id)) { resumen[red.id] = 'FRENADA'; continue; }
    try {
      const lista = await red.pedidos();
      const partes = {}; let corte = false;
      const pedir = async (lst) => {
        let tanda0 = Date.now();
        for (const [nombre, url] of lst) {
          await latir(red.id);
          if (Date.now() - t0 > TOPE_MS) break;
          if (Date.now() - tanda0 > TANDA_MS) { await dormir(PAUSA_MS); tanda0 = Date.now(); }
          const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(90000) });
          if (r.status === 403 || r.status === 429 || r.status >= 500) { corte = true; break; }
          partes[nombre] = { status: r.status, tipo: r.headers.get('content-type'), cuerpo: await r.text() };
          await dormir(PASO_MS);
        }
      };
      await pedir(lista);
      if (!corte && red.extra && !soloUnPedido) await pedir(red.extra(partes));
      if (Object.keys(partes).length) await r2.escribir(`${PREF}${red.id}/${dia}/${hora}.json`, JSON.stringify({ leido: ahora.toISOString(), partes }));
      await marcaCorte(red.id, corte);
      resumen[red.id] = corte ? 'corte' : red.resumir ? red.resumir(partes) : Object.fromEntries(Object.entries(partes).map(([k, v]) => [k, `${v.status} · ${Math.round(v.cuerpo.length / 1024)} KB`]));
    } catch (e) {
      // [21/12] la clase del error (timeout / red <código> / http <NNN> / parseo…), sin URLs ni mensajes crudos: el log es público
      resumen[red.id] = 'error ' + claseError(e);
      try { await marcaCorte(red.id, 'error'); } catch {}
    }
    await dormir(PASO_MS);
  }
}

// [1/12] LA MINI-RONDA DE HELADAS (--helada): sólo las redes de un pedido, cada 10 min, con la guarda de temporada y la
// llave (heladas.mjs). Sin la marca de la hora (no cuenta como la ronda horaria) y fuera de temporada no pide nada.
if (process.argv.includes('--helada')) {
  const g = tocaHelada(ahora, process.env);
  await latir('helada', true);   // [fix/robot-trabada] cada 10 min entre rondas, aunque esté fuera de temporada
  if (!g.toca) { console.log(JSON.stringify({ helada: 'no_toca', motivo: g.motivo })); process.exit(0); }
  await redes(true);
  resumen.minutos = Math.round((Date.now() - t0) / 60000);
  console.log(JSON.stringify({ helada: 'hecha', ...resumen }));
  process.exit(0);
}

// Una ronda por hora UTC: si esta hora ya se hizo (otra corrida de la cadena o el cron de respaldo), no se repite.
const kHecha = `${PREF}_rondas/${ahora.toISOString().slice(0, 13)}.json`;
// [fix/robot-trabada] hecha = la marca tiene el resumen del final; una marca sin resumen es una ronda interrumpida: se rehace.
const previa = await r2.leer(kHecha);
if (horaHecha(previa)) { await latir('ya_hecha', true); console.log(JSON.stringify({ ya_hecha: ahora.toISOString().slice(0, 13) })); process.exit(0); }
if (previa) resumen.rehecha = true;
await r2.escribir(kHecha, JSON.stringify({ empezo: ahora.toISOString(), run: corrida.run, intento: corrida.intento }));
await latir('empieza', true);
await weathercloud();
await redes();
await weatherlink();
resumen.minutos = Math.round((Date.now() - t0) / 60000);
await r2.escribir(kHecha, JSON.stringify({ empezo: ahora.toISOString(), run: corrida.run, intento: corrida.intento, resumen }));
await latir('termina', true);
console.log(JSON.stringify(resumen));
