// HN AGRO · estaciones privadas e internas (WeatherLink, Weathercloud, SIGA, EEAOC, Mendoza, San Luis, BCP), una ronda por hora. USO INTERNO.
// Autorizado por el maker el 15/11/2026, sabiendo que los términos de Davis y de Weathercloud prohíben los robots
// (ver hn-cortex docs/mejora-continua/PASO0-139-fuentes.md). El mail pidiendo permiso a Davis lo manda el maker.
// Reglas del maker: de a poco y sin disfrazarse. 1 pedido cada 4 s, tandas de 2 min con 30 s de pausa. UA honesto.
// [30/12] El ritmo es POR SERVIDOR (ritmo.mjs, decisión del maker): el SIGA y WeatherLink van a la vez; lo demás, de a una red.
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
import { pedidosObservaciones } from './ina-obs.mjs';
import { crearRitmo, esCorteHttp, rotar } from './ritmo.mjs';

const DIR = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const UA = 'hn-colector/1.0';
const TOPE_MS = 50 * 60000;
const t0 = Date.now();
const { pedir, vaciar } = crearRitmo({ topeMs: TOPE_MS });   // TODO pedido a una fuente va por acá: una cola por servidor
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
const esCorte = (r) => esCorteHttp(r.status) || !(r.headers.get('content-type') || '').includes('json');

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
// [r2 · 24/12] Las rondas que guarda esta corrida van, al final, en la marca de la hora (_rondas/<hora>.json), que ya
// se escribía: el parseo toma las claves de ahí con un GET en vez de LISTAR cada fuente (clase A). Sin PUT de más.
const claves = [];
async function guardarRonda(clave, cuerpo, opciones) {
  // se anota ANTES de escribir: un PUT que falla pero llegó a R2 (un timeout de la respuesta) igual queda en la marca;
  // si de verdad no llegó, el parseo hace un GET que da 404 y la saltea
  claves.push(clave);
  await r2.escribir(clave, cuerpo, opciones);
}

// ── Weathercloud: un solo pedido trae el mundo; se guarda Argentina.
async function weathercloud() {
  try {
    if (await frenada('weathercloud')) { resumen.weathercloud = 'FRENADA (3 rondas con corte)'; return; }
    const r = await pedir('https://app.weathercloud.net/map/bgdevices', { method: 'POST', body: 'user=', tiempoMs: 180000,
      headers: { 'User-Agent': UA, 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/x-www-form-urlencoded' } });
    if (esCorteHttp(r.status)) { resumen.weathercloud = 'corte ' + r.status; await marcaCorte('weathercloud', true); return; }
    if (!r.ok) throw errorHttp(r.status);
    const j = await r.json();
    const ar = (j.devices || []).filter((d) => enArgentina(d[2], d[3]));
    await guardarRonda(`${PREF}weathercloud/${dia}/${hora}.json`, JSON.stringify({ leido: ahora.toISOString(), devices: ar }));
    resumen.weathercloud = { en_argentina: ar.length, en_linea: ar.filter((d) => d[4] === 2).length };
    await marcaCorte('weathercloud', false);
  } catch (e) { resumen.weathercloud = 'error ' + claseError(e); try { await marcaCorte('weathercloud', 'error'); } catch {} }
}

// ── WeatherLink: índice 1 vez por día; después una lectura por estación, de a una.
/* [30/12] corre junto con el SIGA: si algo suyo falla (R2, el índice), queda anotado acá y no se lleva puesta a la otra */
async function weatherlink() {
  try { await leerWeatherlink(); }
  catch (e) { resumen.weatherlink = 'error ' + claseError(e); if (e.codigo !== 'tope') try { await marcaCorte('weatherlink', 'error'); } catch {} }
}
async function leerWeatherlink() {
  if (await frenada('weatherlink')) { resumen.weatherlink = 'FRENADA (3 rondas con corte)'; return; }
  const H = { 'User-Agent': UA, 'Referer': 'https://www.weatherlink.com/map', 'X-Requested-With': 'XMLHttpRequest', 'Accept': 'application/json' };
  const kIdx = `${PREF}weatherlink/indices/${dia}.json`;
  let idx = await r2.leer(kIdx);
  let lista;
  if (idx) lista = JSON.parse(idx.toString());
  else {
    const r = await pedir('https://www.weatherlink.com/map/data', { headers: H, tiempoMs: 120000 });
    if (esCorte(r)) { resumen.weatherlink = 'corte en el índice ' + r.status; await marcaCorte('weatherlink', true); return; }
    const j = await r.json();
    const arr = Array.isArray(j) ? j : (j.stations || j.data || []);
    lista = arr.filter((s) => s && enArgentina(s.lat, s.lng));
    await r2.escribir(kIdx, JSON.stringify(lista));
  }
  const activas = rotar(lista.filter((s) => s.tb !== -1), ahora.getTime());
  const filas = []; let ok = 0, err = 0, salteadas = 0, corte = false, corteStatus = null, tope = false;
  /* [30/11] una estación que no contesta JSON se saltea sola; la red se corta con 403/429/5xx o con muchas salteadas seguidas
     (ver respuesta.mjs: las 3 rondas del 27/11 se cortaron siempre en la lectura 165) */
  const cuenta = contador();
  for (const s of activas) {
    try {
      const r = await pedir(`https://www.weatherlink.com/map/data/station/${encodeURIComponent(s.id)}?aqiSchemeId=10&woodsmokeEnabled=false`, { headers: H, tiempoMs: 30000 });
      const c = clasificar(r);
      if (c === 'corte') { corte = true; corteStatus = r.status; break; }
      if (cuenta.paso(c)) { corte = true; corteStatus = 'salteadas_seguidas'; break; }
      if (c === 'saltar') salteadas++;
      else { filas.push(JSON.stringify({ id: s.id, leido: new Date().toISOString(), d: await r.json() })); ok++; }
    } catch (e) { if (e.codigo === 'tope') { tope = true; break; } err++; }
  }
  if (filas.length) await guardarRonda(`${PREF}weatherlink/${dia}/${hora}.jsonl`, filas.join('\n') + '\n', { tipo: 'application/x-ndjson' });
  const seguidos = corte || ok || salteadas || err ? await marcaCorte('weatherlink', corte) : null;   // null: el tope no dejó pedir nada
  resumen.weatherlink = { activas: activas.length, leidas: ok, con_error: err, salteadas, tope, corte, corte_status: corteStatus, cortes_seguidos: seguidos };
}

// ── Redes provinciales e institucionales (USO INTERNO, autorizadas por el maker el 15/11): se guarda la respuesta
// CRUDA de su página o servicio público (uno o dos pedidos por red, con pausa); el parseo lo hace la 139.
let sigaDatoHorario = null;
const REDES = [
  { id: 'siga', pedidos: async () => {
      const rc = await pedir('https://siga.inta.gob.ar/js/urlserver.js', { headers: { 'User-Agent': UA }, tiempoMs: 60000 });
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
  // presión 60, lluvia diaria 1) y las observaciones de las últimas 12 h, de a 150 series por pedido (ina-obs.mjs).
  { id: 'ina', pedidos: async () => {
      const B = 'https://alerta.ina.gob.ar/a5/obs/puntual/';
      const r = await pedir(B + 'series?format=json&var_id=53,55,57,58,60,1', { headers: { 'User-Agent': UA }, tiempoMs: 120000 });
      if (!r.ok) throw errorHttp(r.status, 'series');
      const j = await r.json();
      const filas = Array.isArray(j) ? j : (j.rows || j.series || []);
      const ids = filas.map((s) => s.id).filter((x) => x != null);
      const pedidos = [['series', B + 'series?format=json&var_id=53,55,57,58,60,1'], ...pedidosObservaciones(ids, new Date(), B)];
      /* [1/12] una vez por día, la lluvia de 24 h con 4 días de ventana (ina-diaria.mjs: la de 12 h nunca la ve) */
      pedidos.push(...pedidosLluviaDiaria(filas, ahora, pedidos.length - 1));
      return pedidos;
    } },
];
/* Las redes de `ids`, de a una. Lo de cada red se guarda en UN solo PUT cuando terminó (el SIGA: el listado y su serie, juntos) y
   su marca de cortes se escribe una vez. Si el tope o un corte la frenan, van las respuestas que llegaron enteras. */
async function redes(ids, soloUnPedido = false) {
  for (const red of REDES.filter((r) => ids.includes(r.id))) {
    try {
      if (await frenada(red.id)) { resumen[red.id] = 'FRENADA'; continue; }
      const lista = await red.pedidos();
      const partes = {}; let corte = false, tope = false;
      const traer = async (lst) => {
        for (const [nombre, url] of lst) {
          let r;
          try { r = await pedir(url, { headers: { 'User-Agent': UA } }); }
          catch (e) { if (e.codigo !== 'tope') throw e; tope = true; break; }
          if (esCorteHttp(r.status)) { corte = true; break; }
          partes[nombre] = { status: r.status, tipo: r.headers.get('content-type'), cuerpo: await r.text() };
        }
      };
      await traer(lista);
      if (!corte && !tope && red.extra && !soloUnPedido) await traer(red.extra(partes));
      if (Object.keys(partes).length) await guardarRonda(`${PREF}${red.id}/${dia}/${hora}.json`, JSON.stringify({ leido: ahora.toISOString(), partes }));
      if (tope) resumen.tope = [...(resumen.tope || []), red.id];
      if (corte || Object.keys(partes).length) await marcaCorte(red.id, corte);   // sin ninguna respuesta (el tope) no se sabe nada
      resumen[red.id] = corte ? 'corte' : red.resumir ? red.resumir(partes) : Object.fromEntries(Object.entries(partes).map(([k, v]) => [k, `${v.status} · ${Math.round(v.cuerpo.length / 1024)} KB`]));
    } catch (e) {
      // [21/12] la clase del error (timeout / red <código> / http <NNN> / parseo…), sin URLs ni mensajes crudos: el log es público
      resumen[red.id] = 'error ' + claseError(e);
      if (e.codigo !== 'tope') try { await marcaCorte(red.id, 'error'); } catch {}
    }
  }
}

// [1/12] LA MINI-RONDA DE HELADAS (--helada): sólo las redes de un pedido, cada 10 min, con la guarda de temporada y la
// llave (heladas.mjs). Sin la marca de la hora (no cuenta como la ronda horaria) y fuera de temporada no pide nada.
if (process.argv.includes('--helada')) {
  const g = tocaHelada(ahora, process.env);
  if (!g.toca) { console.log(JSON.stringify({ helada: 'no_toca', motivo: g.motivo })); process.exit(0); }
  await redes(UN_PEDIDO, true);
  await vaciar();
  resumen.minutos = Math.round((Date.now() - t0) / 60000);
  console.log(JSON.stringify({ helada: 'hecha', ...resumen }));
  process.exit(0);
}

// Una ronda por hora UTC: si esta hora ya se hizo (otra corrida de la cadena o el cron de respaldo), no se repite.
const kHecha = `${PREF}_rondas/${ahora.toISOString().slice(0, 13)}.json`;
if (await r2.leer(kHecha)) { console.log(JSON.stringify({ ya_hecha: ahora.toISOString().slice(0, 13) })); process.exit(0); }
await r2.escribir(kHecha, JSON.stringify({ empezo: ahora.toISOString() }));
await weathercloud();
await redes(REDES.map((r) => r.id).filter((id) => id !== 'siga'));
// [30/12] la serie de 10 min del SIGA (~10 min, cada 3 h) sumada a WeatherLink pasaba el tope y recortaba a WeatherLink: van a la
// vez. Son dos servidores, cada uno con su cola. Las dos atajan sus errores: ninguna rechaza ni frena a la otra.
await Promise.all([redes(['siga']), weatherlink()]);
await vaciar();
resumen.minutos = Math.round((Date.now() - t0) / 60000);
// [r2] la misma escritura final de siempre, ahora con las claves (la de arriba, al empezar, va sin: el parseo la toma como
// «ronda a medias o corriendo» y usa el LIST de respaldo)
await r2.escribir(kHecha, JSON.stringify({ empezo: ahora.toISOString(), resumen, claves }));
console.log(JSON.stringify(resumen));
