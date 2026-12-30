// HN AGRO · estaciones públicas de la Provincia de Buenos Aires (visor SIMPARH), una ronda por hora a R2. USO INTERNO.
//
// QUÉ BAJA: las estaciones que el visor público dibuja en su portada, menos las que ya entran por su propia red: SNIH (lluvia y
// escalas), CEREALES (la Bolsa de Bahía Blanca) e INA. De INA sí van las de NIVEL_INA (fuentes/simparh.mjs): miden sólo nivel y
// ningún otro colector lo guarda.
//   1 pedido   la portada: trae la lista de estaciones adentro del HTML;
//   1 por estación   su estado actual (map-status): cada sensor con su valor, su unidad y SU hora;
//   una vez por día (la primera ronda desde las 6 h), 1 más por cada estación con nivel de río: la serie completa de AYER. El visor público guarda 7 días
//   (lo dice su glosario); más atrás pide usuario y acá NO se intenta.
// AMBIENTE se toma de acá y no de la página del Ministerio: en la página, la «Última actualización» es la de la página (una
//   estación repitió todos sus valores con la hora adelantada 10 min, 30/12/2026), y acá cada sensor trae la hora del dato.
//
// CÓMO SE PORTA: un pedido por vez, 4 s entre uno y otro, una vuelta por hora como mucho (marca de la hora en R2),
//   identificación genérica. 403 o 429: se frena del todo y queda el freno en R2 (`simparh/_freno.json`); no se vuelve a pedir
//   NADA hasta que una persona lo borre.
//   Y si ese freno no se pudiera guardar: antes del primer pedido se deja `simparh/_abierta.json` y se cierra sólo al terminar
//   sabiendo cómo terminó. Una ronda que la encuentra sin cerrar no pide nada. Los errores comunes (timeouts, R2 que rechaza un
//   dato) la cierran; queda abierta si no se pudo guardar un freno, si murió el runner o si R2 no dejó ni cerrarla. Desde acá esos
//   casos no se distinguen, así que se frena igual. Mientras esté frenado, TODAS las rondas salen en rojo: no queda callado.
//   PARA DESTRABAR: mirar la corrida que falló; si no fue un 403 ni un 429, borrar `_abierta.json` (y `_freno.json`, si está).
//   Nada de reintentar con otra identidad, otra IP ni con usuario.
// UN 200 NO ALCANZA: un estado que no es una lista de sensores, o una serie de otra forma, es una falla como cualquier otra. Una
//   serie bien formada pero sin ningún valor de ayer se vuelve a pedir en las rondas siguientes, hasta MAX_VACIAS veces en total: la
//   estación puede no haber transmitido. Recién ahí se deja, y la historia dice «con_vacias», no «completa».
// LO QUE QUEDA ASÍ, A SABIENDAS (revisión del 30/12):
//   · el freno supone UNA ronda a la vez, y eso lo asegura el `concurrency` del workflow. Dos procesos lanzados a mano en horas
//     distintas podrían no ver el freno del otro: no correrla contra R2 por fuera del workflow;
//   · si la ronda se guarda y falla justo la escritura de `_historia`, la siguiente vuelve a pedir esas series. Sobra algún
//     pedido; en la base no se duplica nada (la clave es estación, cuerpo e instante).
// EL REGISTRO DE ACTIONS ES PÚBLICO: se imprimen cantidades y categorías, nunca nombres, ids ni coordenadas.
//
// Uso:  node estaciones-pba/ronda.mjs                          real: a R2
//       node estaciones-pba/ronda.mjs --carpeta D [--max N]    prueba: a una carpeta, sin R2
import { fileURLToPath } from 'node:url';
import { almacenR2, almacenCarpeta } from '../sipan-alto-valle/lib/almacen.mjs';
import { fechaVisor, serieIna } from '../estaciones-parseo/fuentes/simparh.mjs';

export const SITIO = 'https://public-map-simparh.ada.gba.gov.ar';
export const UA = 'colector-datos-publicos/1.0';
export const PREF = 'estaciones-internas/';
export const PREF_RONDAS = `${PREF}_rondas-pba/`;
export const K_FRENO = `${PREF}simparh/_freno.json`;
export const K_ABIERTA = `${PREF}simparh/_abierta.json`;
export const PASO_MS = 4000;
export const TOPE_MS = 25 * 60e3;
export const HORA_HISTORIA = 6;
export const MAX_FALLAS_SEGUIDAS = 5;
export const MAX_VACIAS = 3;
export const YA_BAJADAS = Object.freeze(['SNIH', 'INA', 'CEREALES']);
const ID_OK = /^[A-Za-z0-9_.-]{1,64}$/;
const HORA_MS = 3600e3;
const diaArg = (ms) => new Date(ms - 3 * HORA_MS).toISOString().slice(0, 10);

/** La lista de estaciones que la portada trae adentro (window.MAP_DATA_EMAS = [...]). null si la página cambió. */
export function listaDePortada(html) {
  const m = /window\.MAP_DATA_EMAS\s*=\s*(\[[\s\S]*?\])\s*;\s*(?:window\.|<\/script>|\r?\n)/.exec(String(html));
  if (!m) return null;
  try { const a = JSON.parse(m[1]); return Array.isArray(a) && a.length ? a : null; } catch { return null; }
}

/** Las que se piden: con id sano, sin repetir y que no entren ya por otro lado. */
export function elegir(lista) {
  const vistas = new Set();
  return lista.filter((e) => {
    if (!e || typeof e.id !== 'string' || !ID_OK.test(e.id) || typeof e.red !== 'string' || !e.red) return false;
    if ((YA_BAJADAS.includes(e.red.toUpperCase()) && !serieIna(e.id)) || vistas.has(e.id)) return false;
    vistas.add(e.id);
    return true;
  });
}

/** El sensor de nivel de río de un estado, si la serie diaria sirve para él (`nivelagua`, de VARELA, ignora las fechas).
 *  En las del INA la métrica es el número de su serie, y se busca ésa: las otras son promedios. */
export function sensorDeRio(cuerpo, id) {
  const metrica = serieIna(id) || 'nivel de río';
  try { return JSON.parse(cuerpo).find((s) => s && s.metrica === metrica && typeof s.nombre === 'string') || null; } catch { return null; }
}
/** Un texto JSON → el objeto, o null (falta, roto o de otra forma). */
const objeto = (b) => { try { const o = JSON.parse(b.toString()); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; } };
const lista = (texto) => { try { const a = JSON.parse(texto); return Array.isArray(a) ? a : null; } catch { return null; } };
/** ¿Es un estado? Una lista con al menos un sensor (ninguna de las estaciones que se piden contesta una lista vacía, 30/12/2026). */
export const esEstado = (texto) => !!lista(texto)?.some((s) => typeof s?.metrica === 'string' && typeof s.fecha === 'string');
/** Una serie: 'buena' (algún valor de ese día) | 'vacia' (bien formada y sin nada de ese día) | null (otra cosa). */
export function claseSerie(texto, dia) {
  const g = lista(texto);
  if (!g) return null;
  if (!g.length) return 'vacia';
  const et = g[0]?.labels, datos = g[0]?.datasets?.[0]?.data;
  if (!Array.isArray(et) || !Array.isArray(datos) || et.length !== datos.length) return null;
  return et.some((e, i) => typeof datos[i] === 'number' && Number.isFinite(fechaVisor(e)) && diaArg(fechaVisor(e)) === dia) ? 'buena' : 'vacia';
}
export const urlEstado = (id) => `${SITIO}/api/map-status/${encodeURIComponent(id)}`;
export const urlSerie = (id, dia, s) => `${SITIO}/api/get-chart-data?` + new URLSearchParams({ fecha_inicio: dia, fecha_fin: dia,
  ema_id: id, sensor_info: `0|${s.metrica}|${s.nombre}` });

class Freno extends Error { constructor(status) { super('freno'); this.status = status; } }
class Corte extends Error { constructor(motivo) { super('corte'); this.motivo = motivo; } }

/** Una ronda. Todo lo de afuera entra por parámetro (los tests no tocan la red). → el resumen, sólo cantidades. */
export async function correrRonda({ almacen, pedir = fetch, dormir = (ms) => new Promise((r) => setTimeout(r, ms)),
  reloj = () => Date.now(), max = Infinity }) {
  const t0 = reloj();
  const iso = new Date(t0).toISOString();
  if (await almacen.leer(K_FRENO)) return { ronda: 'frenada', pedidos: 0 };
  const previa = await almacen.leer(K_ABIERTA);
  // una marca que no se entiende también frena
  if (previa && objeto(previa)?.cerrada !== true) return { ronda: 'frenada', motivo: 'ronda_sin_cerrar', pedidos: 0 };
  const kMarca = `${PREF_RONDAS}${iso.slice(0, 13)}.json`;
  // la marca se toma antes de pedir nada: dos corridas de la misma hora no hacen dos vueltas
  if (await almacen.escribir(kMarca, JSON.stringify({ empezo: iso }), { soloSiNoExiste: true }) === false) return { ronda: 'ya_hecha', pedidos: 0 };
  // sin esta marca no sale ningún pedido: si no se puede escribir, la ronda termina acá
  await almacen.escribir(K_ABIERTA, JSON.stringify({ desde: iso, cerrada: false }));
  const cerrar = (como) => almacen.escribir(K_ABIERTA, JSON.stringify({ desde: iso, cerrada: true, como }));
  let frenoSinGuardar = false;

  const r = { ronda: 'completa', pedidos: 0, estaciones: 0, con_estado: 0, con_nivel: 0, series: 0, fallas: 0 };
  let seguidas = 0;
  /** Un pedido (con la pausa antes, salvo el primero). → { status, tipo, cuerpo } o null si falló ése solo. */
  const traer = async (url, tipoOk, sirve = () => true) => {
    if (r.pedidos) await dormir(PASO_MS);
    if (reloj() - t0 > TOPE_MS) throw new Corte('tope_de_tiempo');
    r.pedidos++;
    let x = null;
    try {
      const q = await pedir(url, { headers: { 'User-Agent': UA }, redirect: 'manual', signal: AbortSignal.timeout(60000) });
      if (q.status === 403 || q.status === 429) throw new Freno(q.status);
      const tipo = q.headers.get('content-type') || '';
      const cuerpo = await q.text();
      if (q.status === 200 && tipo.includes(tipoOk) && sirve(cuerpo)) x = { status: 200, tipo, cuerpo };
    } catch (e) { if (e instanceof Freno) throw e; }
    if (x) { seguidas = 0; return x; }
    r.fallas++;
    if (++seguidas >= MAX_FALLAS_SEGUIDAS) throw new Corte('fallas_seguidas');
    return null;
  };

  try {
    const partes = {}, ayer = diaArg(t0 - 24 * HORA_MS);
    let hist = null;
    const kHist = `${PREF}simparh/_historia/${ayer}.json`;
    try {
      const portada = await traer(SITIO + '/', 'html');
      const todas = portada && listaDePortada(portada.cuerpo);
      if (!todas) throw new Corte(portada ? 'portada_cambiada' : 'sin_portada');
      const elegidas = elegir(todas).slice(0, max);
      if (!elegidas.length) throw new Corte('sin_estaciones');
      r.estaciones = elegidas.length;
      partes.estaciones = { status: 200, tipo: 'application/json', cuerpo: JSON.stringify(elegidas) };
      const rios = []; let sinEstado = 0;
      for (const e of elegidas) {
        const x = await traer(urlEstado(e.id), 'json', esEstado);
        if (!x) { sinEstado++; continue; }
        partes['estado:' + e.id] = x;
        r.con_estado++;
        const s = sensorDeRio(x.cuerpo, e.id);
        if (s) { r.con_nivel++; rios.push([e.id, s]); }
      }
      // desde las 6 de la mañana: las estaciones que transmiten tarde ya completaron el día
      if (new Date(t0 - 3 * HORA_MS).getUTCHours() >= HORA_HISTORIA) {
        const b = await almacen.leer(kHist), antes = b && objeto(b);
        if (antes?.completa !== true) {
          // las que ya vinieron en una ronda anterior no se repiten; de la que hoy no dio su estado no se sabe si mide un río: el día
          // sigue incompleto y se la vuelve a mirar en la ronda siguiente
          hist = { hechas: Array.isArray(antes?.hechas) ? antes.hechas : [], vacias: { ...antes?.vacias }, completa: false };
          const resuelta = ([id]) => hist.hechas.includes(id) || hist.vacias[id] >= MAX_VACIAS;
          const faltan = rios.filter((x) => !resuelta(x));
          for (const [id, s] of faltan) {
            const x = await traer(urlSerie(id, ayer, s), 'json', (c) => claseSerie(c, ayer) !== null);
            if (!x) continue;
            if (claseSerie(x.cuerpo, ayer) === 'vacia') { hist.vacias[id] = (hist.vacias[id] || 0) + 1; continue; }
            partes['serie:' + id] = { ...x, dia: ayer }; r.series++; hist.hechas.push(id);
          }
          hist.completa = !sinEstado && rios.every(resuelta);
          r.series_vacias = rios.filter(([id]) => !hist.hechas.includes(id) && hist.vacias[id]).length;
          r.historia = !hist.completa ? 'con_faltantes' : r.series_vacias ? 'con_vacias' : 'completa';
        }
      }
    } catch (e) {
      if (e instanceof Freno) { r.ronda = 'freno'; r.motivo = 'http_' + e.status; }
      else if (e instanceof Corte) { r.ronda = 'cortada'; r.motivo = e.motivo; }
      else throw e;
    }
    if (r.ronda === 'freno') {
      frenoSinGuardar = true;
      for (let i = 0; i < 3 && frenoSinGuardar; i++) {
        try {
          if (i) await dormir(PASO_MS);
          await almacen.escribir(K_FRENO, JSON.stringify({ desde: new Date(reloj()).toISOString(), motivo: r.motivo }));
          frenoSinGuardar = false;
        } catch { /* se reintenta; si no hay caso, la marca abierta frena la próxima */ }
      }
      r.freno_guardado = !frenoSinGuardar;
    }
    const claves = [];
    if (r.con_estado) {
      const clave = `${PREF}simparh/${diaArg(t0)}/${iso.slice(11, 16).replace(':', '')}.json`;
      // `leido` es el FINAL de la ronda: la ronda dura minutos y ninguna lectura puede ser posterior a cuando se leyó
      await almacen.escribir(clave, JSON.stringify({ leido: new Date(reloj()).toISOString(), partes }));
      claves.push(clave);
      // qué series de ayer ya están: se anota recién cuando la ronda que las trae quedó guardada (también si se cortó a mitad)
      if (hist) await almacen.escribir(kHist, JSON.stringify(hist));
    }
    r.minutos = Math.round((reloj() - t0) / 6000) / 10;
    await almacen.escribir(kMarca, JSON.stringify({ empezo: iso, resumen: r, claves }));
    if (!frenoSinGuardar) await cerrar(r.ronda);
    return r;
  } catch (e) {
    // un error que no es un freno (R2 no dejó guardar algo): se cierra, para que la hora siguiente pruebe de nuevo
    if (!frenoSinGuardar) { try { await cerrar('error'); } catch { /* queda abierta: la próxima no pide y sale en rojo */ } }
    throw e;
  }
}

/** Todo lo que necesita que alguien mire. Una ronda frenada también: si no, el freno queda callado para siempre. */
export const enRojo = (r) => ['freno', 'cortada', 'frenada'].includes(r.ronda);

async function principal() {
  const a = process.argv.slice(2);
  const op = (n) => { const i = a.indexOf(n); return i < 0 ? null : a[i + 1]; };
  const carpeta = op('--carpeta');
  if (a.includes('--carpeta') && !carpeta) throw new Error('falta la carpeta');
  const almacen = carpeta ? almacenCarpeta(carpeta) : almacenR2({ cuenta: process.env.R2_ACCOUNT_ID, clave: process.env.R2_ACCESS_KEY_ID,
    secreto: process.env.R2_SECRET_ACCESS_KEY, deposito: process.env.R2_BUCKET });
  const r = await correrRonda({ almacen, max: Number(op('--max')) || Infinity });
  console.log(JSON.stringify(r));
  if (enRojo(r)) process.exitCode = 1;   // el aviso de Actions es la corrida en rojo
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  // el mensaje de un error puede traer una URL o una clave: sólo la categoría
  principal().catch((e) => { console.log(JSON.stringify({ ronda: 'error', motivo: /^faltan? /.test(e?.message) ? 'falta_configuracion' : /^R2 /.test(e?.message) ? 'r2' : 'otro' })); process.exitCode = 1; });
}
