// HN AGRO · estaciones privadas · VOLVER A PEDIRLE AL INA las noches que perdimos. A MANO; SECO por defecto. USO INTERNO.
//   node estaciones-privadas/ina-recuperar.mjs --dias 2026-12-09,2026-12-11           seco: dice el plan; NO pide ni escribe nada
//   … --real                                                                          pide y guarda (sólo desde Actions)
//   … --ventana dia                                                                   las 24 h locales (por defecto: noche)
//   … --tope N                                                                        como mucho N pedidos (por defecto 100)
// POR QUÉ: desde el 9/12 las respuestas de la madrugada vienen casi vacías, y la ronda pedía sólo las últimas 6 h: las 23 a
//   03 h ARG no volvían a pedirse. Desde el 30/12 pide 12 h (ina-obs.mjs) y no debería volver a pasar; esto es para lo de antes. La a5 sí tiene esas horas: 6 pedidos de prueba el 30/12, todos con el día entero.
// LO QUE GUARDA, APARTE: estaciones-internas/ina-recuperado/<día ARG>/<noche|dia>.json, con la misma forma que una ronda
//   más `recuperado: true` y la ventana pedida. NUNCA toca estaciones-internas/ina/ ni reescribe un archivo suyo (alta con
//   «sólo si no existe»). El parseo horario no lo lee; lo lee el diario (estaciones-parseo/lib/recuperadas.mjs).
// CON EL SERVIDOR: un pedido por vez, PAUSA_MS entre pedidos, el mismo UA honesto de la ronda. Ante 403, 429, 5xx o un error
//   de red FRENA TODO, sin reintentar. Si la ronda horaria tiene al INA con la marca de cortes, no arranca. Un día se guarda
//   sólo si contestaron todos sus pedidos: el que quedó a medias se pide de nuevo la próxima vez; el guardado, no.
import { fileURLToPath } from 'node:url';
import { estadoMarca, claseError } from './cortes.mjs';

export const PREF_REC = 'estaciones-internas/ina-recuperado/';
const B = 'https://alerta.ina.gob.ar/a5/obs/puntual/';
const UA = 'hn-colector/1.0';
export const PAUSA_MS = 5000;
export const POR_PEDIDO = 150;
export const TOPE = 100;
export const TOPE_MAX = 200;
export const VARS = Object.freeze([53, 58]);          // temperatura y humedad: lo que se mide de noche y el diario usa
/** Minutos desde las 00 h ARG del día: la noche va de 22:00 (del día anterior) a 04:30; `dia`, las 24 h.
 *  Se pierden las 23 a 02 h, y hasta las 03 si además se salteó la ronda de las 08 h: el margen no cuesta pedidos. */
export const VENTANAS = Object.freeze({ noche: [-120, 270], dia: [0, 1440] });
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const iso = (ms) => new Date(ms).toISOString().slice(0, 19) + 'Z';

export const claveRecuperada = (dia, ventana) => `${PREF_REC}${dia}/${ventana}.json`;
export function ventanaDe(dia, ventana) {
  const cero = Date.parse(dia + 'T03:00:00Z');
  return { desde: cero + VENTANAS[ventana][0] * 60e3, hasta: cero + VENTANAS[ventana][1] * 60e3 };
}

export function opciones(argv, ahora = Date.now()) {
  const o = { real: false, dias: [], ventana: 'noche', tope: TOPE };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--real') o.real = true;
    else if (a === '--dias') o.dias = [...new Set(String(argv[++i] ?? '').split(/[\s,]+/).filter(Boolean))].sort();
    else if (a === '--ventana') o.ventana = argv[++i];
    else if (a === '--tope') o.tope = Number(argv[++i]);
    else throw new Error('opción desconocida');
  }
  if (!Object.hasOwn(VENTANAS, o.ventana)) throw new Error('ventana: noche o dia');
  if (!Number.isInteger(o.tope) || o.tope < 1 || o.tope > TOPE_MAX) throw new Error(`tope: de 1 a ${TOPE_MAX}`);
  if (!o.dias.length) throw new Error('faltan los días');
  for (const d of o.dias) {
    if (!FECHA.test(d) || !Number.isFinite(Date.parse(d)) || new Date(Date.parse(d)).toISOString().slice(0, 10) !== d) throw new Error('día mal escrito');
    if (ventanaDe(d, o.ventana).hasta > ahora) throw new Error('un día que todavía no terminó');
  }
  return o;
}

/** Del listado del INA: las series de temperatura y humedad que sirven, reducidas a lo que lee el parser. */
export function seriesUtiles(filas, desdeMs) {
  return filas.filter((s) => {
    if (!VARS.includes(s?.var?.id) || s?.procedimiento?.id !== 1 || s.id == null) return false;
    const e = s.estacion || {};
    if (e.public === false || e.pais !== 'Argentina' || e.id == null) return false;
    const fin = Date.parse(String(s.date_range?.timeend ?? ''));
    return !Number.isFinite(fin) || fin >= desdeMs;       // la que dejó de medir antes no se pide
  }).map((s) => ({ id: s.id, var: { id: s.var.id }, procedimiento: { id: 1 },
    estacion: { id: s.estacion.id, nombre: s.estacion.nombre, pais: s.estacion.pais, public: s.estacion.public, geom: s.estacion.geom } }));
}

const freno = (motivo) => Object.assign(new Error(motivo), { freno: motivo });

/** Corre el plan. Devuelve sólo cantidades y categorías (el registro de Actions es público). */
export async function recuperar({ dias, ventana, tope, real, almacen, fetchFn = globalThis.fetch, dormir = (ms) => new Promise((r) => setTimeout(r, ms)), ahora = Date.now }) {
  const r = { ok: true, modo: real ? 'real' : 'seco', ventana, dias: dias.length, guardados: 0, ya_estaban: 0, vacios: 0, incompletos: 0, pendientes: 0, pedidos: 0, observaciones: 0 };
  if (!real) return { ...r, pendientes: dias.length, pedidos_estimados: 1 + dias.length * Math.ceil(570 / POR_PEDIDO), tope };
  const marca = await almacen.leer('estaciones-internas/ina/_cortes.json');
  if (marca && estadoMarca(JSON.parse(marca.toString('utf8')), ahora()) !== 'libre') return { ...r, ok: false, pendientes: dias.length, freno: 'ina_con_marca_de_cortes' };
  const faltan = [];
  for (const d of dias) if (await almacen.leer(claveRecuperada(d, ventana))) r.ya_estaban++; else faltan.push(d);
  r.pendientes = faltan.length;
  if (!faltan.length) return r;
  const pedir = async (url) => {
    if (r.pedidos >= tope) throw freno('tope_de_pedidos');
    if (r.pedidos) await dormir(PAUSA_MS);
    r.pedidos++;
    let x, cuerpo;
    try { x = await fetchFn(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(120000) }); cuerpo = await x.text(); }
    catch (e) { throw freno(claseError(e)); }
    if (x.status !== 200) throw freno('http ' + x.status);
    let j; try { j = JSON.parse(cuerpo); } catch { throw freno('no_es_json'); }
    return { j, cuerpo, tipo: x.headers.get('content-type') };
  };
  try {
    const { j } = await pedir(`${B}series?format=json&var_id=${VARS.join(',')}`);
    const filas = Array.isArray(j) ? j : j?.rows || j?.series;
    if (!Array.isArray(filas)) throw freno('formato_cambiado');
    const series = seriesUtiles(filas, ventanaDe(faltan[0], ventana).desde);
    if (!series.length) throw freno('sin_series');
    r.series = series.length;
    for (const dia of faltan) {
      // si el día no entra entero en el tope, ni se empieza: medio día pedido no se guarda y sería pedirle de más
      if (r.pedidos + Math.ceil(series.length / POR_PEDIDO) > tope) throw freno('tope_de_pedidos');
      const { desde, hasta } = ventanaDe(dia, ventana);
      const partes = { series: { status: 200, tipo: 'application/json', cuerpo: JSON.stringify(series) } };
      let n = 0, tandaVacia = false;
      for (let i = 0; i < series.length; i += POR_PEDIDO) {
        const ids = series.slice(i, i + POR_PEDIDO).map((s) => s.id).join(',');
        const x = await pedir(`${B}observaciones?tipo=puntual&series_id=${ids}&timestart=${iso(desde)}&timeend=${iso(hasta)}`);
        if (!Array.isArray(x.j)) throw freno('formato_cambiado');
        n += x.j.length;
        if (!x.j.length) tandaVacia = true;
        partes['obs_' + i / POR_PEDIDO] = { status: 200, tipo: x.tipo, cuerpo: x.cuerpo };
      }
      if (!n) { r.vacios++; continue; }                    // sin ninguna observación no se guarda: se puede volver a pedir
      if (tandaVacia) { r.incompletos++; continue; }       // cientos de series sin un solo dato: noche a medias, tampoco se guarda
      const alta = await almacen.escribir(claveRecuperada(dia, ventana), JSON.stringify({ leido: new Date(ahora()).toISOString(), recuperado: true,
        ventana: { desde: iso(desde), hasta: iso(hasta) }, partes }), { soloSiNoExiste: true });
      if (alta === false) r.ya_estaban++; else { r.guardados++; r.observaciones += n; }
      r.pendientes--;
    }
  } catch (e) {
    r.ok = false;
    r.freno = e && e.freno ? e.freno : 'r2_o_interno';
  }
  return r;
}

async function principal() {
  const o = opciones(process.argv.slice(2));
  let almacen = null;
  if (o.real) {
    const { almacenR2 } = await import('../sipan-alto-valle/lib/almacen.mjs');
    almacen = almacenR2({ cuenta: process.env.R2_ACCOUNT_ID, clave: process.env.R2_ACCESS_KEY_ID, secreto: process.env.R2_SECRET_ACCESS_KEY, deposito: process.env.R2_BUCKET });
  }
  const r = await recuperar({ ...o, almacen });
  console.log(JSON.stringify(r));
  if (!r.ok) process.exitCode = 1;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  principal().catch((e) => { console.log(JSON.stringify({ ok: false, error: /^(faltan|día|un día|tope|ventana|opción)/.test(e?.message) ? e.message : 'error_al_arrancar' })); process.exitCode = 1; });
}
