// HN AGRO · archivo de granizo (147) · EL VIGÍA DE FRESCURA: ¿se guardó algún barrido en los últimos 40 min?
// Mira los releases de HOY y de AYER (día argentino: a las 00:10 lo último está en el de ayer) en hn-radar: los assets de
// barrido (por su created_at, la hora en que QUEDARON guardados) y el índice (la hora de cada PEDIDO).
// Veredictos (uno por corrida):
//   · ok        → hay al menos un barrido nuevo en la ventana y no todos son falla;
//   · parado    → ni un barrido nuevo ni un pedido en la ventana: el colector no corre, no puede guardar o GitHub no
//                 dispara el cron. Clave: `…-parado-tras-<lo último guardado>` (no cambia mientras dura: no se repite);
//   · repite    → hay pedidos pero todos dieron un scan ya guardado: SATCHI sirve un scan viejo. Clave: el scan;
//   · fallando  → hay barridos nuevos pero todos son falla. Clave: `…-fallando-tras-<el último que no fue falla>`;
//   · parciales → hay barridos nuevos, ninguno bueno y alguno parcial (faltó NOAA, GLM u Open-Meteo, o sin scan_t).
//                 Clave: `…-parciales-tras-<la última buena>`;
//   · huecos    → [227] todo lo demás anda, pero en las últimas HUECOS_VENTANA_MIN (6 h) hay un turno de 10 min (por la hora
//                 del SCAN) sin barrido BUENO, y después de él ya se guardó otro: ése no va a llegar nunca (granizo sólo da el
//                 último scan). El 14/11 faltaron las 02:50 y las 13:00 y la de las 13:20 llegó parcial, y el vigía no dijo
//                 nada. [granizo-huecos, 21/12] AVISA SÓLO SI ES UNA RACHA: ≥ HUECOS_MIN_AVISO (3) huecos en las 6 h, o
//                 2 turnos SEGUIDOS. Un hueco suelto (el cron atrasado) no manda mail: va al resumen diario. Antes era
//                 un mail por hueco nuevo, y entre el 17 y el 21/12 fueron 18 mails por un archivo al 92-100 %.
//                 Clave: el bloque de 6 h UTC del hueco más nuevo (como mucho 4 mails por día por huecos);
//   · resumen   → [granizo-huecos] una vez por día, entre las 09:00 y las 11:59 ART, si AYER (día argentino) faltó
//                 algún barrido bueno: cuántos de 144 y cuáles. Va al final: cualquier otro aviso gana. Clave: el día;
//   · sin-lectura → no se pudo leer hn-radar (el token, la API, o un 404 del REPO: GitHub contesta 404 a un repo
//                 privado sin permiso, y eso no es «no hay barridos»). Clave: por día UTC (un aviso por día, como mucho).
// El aviso es un MAIL con lib/correo.mjs del vigía (los mismos secretos SATCHI_SMTP_* y SATCHI_VIGIA_DESTINO que
// opera-frescura) y no se repite por episodio (la clave va a la caché de Actions sólo si el mail salió).
import { leerNombre, diaAR, horaAR } from './barrido.mjs';
import { RE_INDICE, unirIndices } from './indice.mjs';

export const VENTANA_MIN = 40;
export const HUECOS_VENTANA_MIN = 360;
export const HUECOS_MIN_AVISO = 3;            // en HUECOS_VENTANA_MIN; o 2 seguidos
export const RESUMEN_DESDE_HORA_AR = 9;       // el resumen de ayer sale entre las 09:00 y las 11:59 ART
export const RESUMEN_HASTA_HORA_AR = 12;
export const TURNOS_POR_DIA = 144;
const DIEZ = 10 * 60000;
const SEIS_H = 6 * 3600000;
const limpiar = (s) => String(s).replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80);

export const tagsAMirar = (ahoraMs) => [...new Set([diaAR(ahoraMs - 864e5), diaAR(ahoraMs)])].map((d) => 'granizo-' + d);

/** [227] El ms del SCAN de un barrido con hora de scan (los `pedido-…` no tienen: null). */
const scanMsDe = (n) => (n && !n.porPedido
  ? Date.UTC(+n.hora.slice(0, 4), +n.hora.slice(4, 6) - 1, +n.hora.slice(6, 8), +n.hora.slice(9, 11), +n.hora.slice(11, 13)) : null);
const minutoUTC = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').slice(0, 13);

/** [227] Los HUECOS: turnos de 10 min (por la hora del scan) sin barrido bueno, desde el más reciente de
 *  (ahora − ventana) y el primer turno guardado, hasta ANTES del último turno guardado (lo que viene después del último
 *  todavía puede llegar; eso lo cuida «parado»). `falta` = ningún barrido de ese scan; `parcial`/`falla` = sólo eso. */
function estadoPorTurno(barridos) {
  const porTurno = new Map();
  const rango = { parcial: 1, falla: 0, buena: 2 };
  for (const a of barridos) {
    const n = leerNombre(a.name), ms = scanMsDe(n);
    if (ms == null || !Number.isFinite(ms)) continue;
    const t = Math.floor(ms / DIEZ) * DIEZ, ya = porTurno.get(t);
    if (ya == null || rango[n.estado] > rango[ya]) porTurno.set(t, n.estado);
  }
  return porTurno;
}

export function huecosDe({ ahoraMs, barridos = [], ventanaMin = HUECOS_VENTANA_MIN }) {
  const porTurno = estadoPorTurno(barridos);
  if (!porTurno.size) return [];
  const turnos = [...porTurno.keys()].sort((a, b) => a - b);
  const ultimo = turnos[turnos.length - 1];
  const desde = Math.max(Math.ceil((ahoraMs - ventanaMin * 60000) / DIEZ) * DIEZ, turnos[0]);
  const out = [];
  for (let t = desde; t < ultimo; t += DIEZ) {
    const e = porTurno.get(t);
    if (e !== 'buena') out.push({ turno_utc: new Date(t).toISOString(), turno_art: horaAR(t).slice(11, 16), tipo: e || 'falta' });
  }
  return out;
}

const listaHuecos = (hs, n = 20) => hs.slice(-n).map((h) => h.turno_art + ' ART (' + (h.tipo === 'falta' ? 'sin barrido' : 'sólo ' + h.tipo) + ')').join(', ');

/** [granizo-huecos] ¿Es una racha? ≥ HUECOS_MIN_AVISO huecos en la ventana, o dos turnos SEGUIDOS. Un hueco suelto no. */
export function huecosAvisan(huecos) {
  if (huecos.length >= HUECOS_MIN_AVISO) return true;
  return huecos.some((h, i) => i > 0 && Date.parse(h.turno_utc) - Date.parse(huecos[i - 1].turno_utc) === DIEZ);
}

/** [granizo-huecos] El resumen de AYER (día argentino): los 144 turnos de 10 min (por la hora del scan) y cuáles no
 *  tienen barrido bueno. Sólo entre las 09:00 y las 11:59 ART y sólo si falta alguno; si no, null. Si ayer no se guardó
 *  NADA, no hay resumen: eso es «parado» (que avisó en su momento), no huecos. */
export function resumenDeAyer({ ahoraMs, barridos = [] }) {
  const hora = +horaAR(ahoraMs).slice(11, 13);
  if (hora < RESUMEN_DESDE_HORA_AR || hora >= RESUMEN_HASTA_HORA_AR) return null;
  const hoy = diaAR(ahoraMs);
  const inicioHoy = Date.parse(hoy + 'T00:00:00' + horaAR(ahoraMs).slice(19));   // 00:00 ART de hoy, en ms
  const desde = inicioHoy - TURNOS_POR_DIA * DIEZ, dia = diaAR(desde);
  const porTurno = estadoPorTurno(barridos);
  let guardados = 0;
  const faltan = [];
  for (let t = desde; t < inicioHoy; t += DIEZ) {
    const e = porTurno.get(t);
    if (e != null) guardados++;
    if (e !== 'buena') faltan.push({ turno_utc: new Date(t).toISOString(), turno_art: horaAR(t).slice(11, 16), tipo: e || 'falta' });
  }
  if (!guardados || !faltan.length) return null;
  return { dia, buenos: TURNOS_POR_DIA - faltan.length, faltan };
}

/** Regla pura. `barridos` = [{ name, created_at }] (sólo los assets de barrido); `pedidos` = líneas del índice. */
export function evaluarFrescura({ ahoraMs, barridos = [], pedidos = [], ventanaMin = VENTANA_MIN }) {
  const desde = ahoraMs - ventanaMin * 60000;
  const conHora = barridos.map((a) => ({ ...a, ms: Date.parse(a.created_at), n: leerNombre(a.name) }))
    .filter((a) => a.n && Number.isFinite(a.ms)).sort((a, b) => a.ms - b.ms);
  const nuevos = conHora.filter((a) => a.ms >= desde);
  const recientes = pedidos.filter((p) => Date.parse(p.pedido_utc) >= desde);
  const ultimo = conHora.length ? conHora[conHora.length - 1] : null;
  const base = { ventana_min: ventanaMin, nuevos: nuevos.length, pedidos: recientes.length, ultimo: ultimo ? ultimo.name : null, ultimo_guardado: ultimo ? ultimo.created_at : null };
  if (!nuevos.length && !recientes.length) {
    return { ...base, avisar: true, tipo: 'parado', clave: 'granizo-archivo-parado-tras-' + limpiar(ultimo ? ultimo.name : 'sin-registro'),
      asunto: `SATCHI granizo: ningún barrido guardado en ${ventanaMin} min`,
      detalle: `El archivo de granizo no guardó nada ni registró pedidos en los últimos ${ventanaMin} min. Último guardado: ${ultimo ? ultimo.name + ' (' + ultimo.created_at + ')' : 'ninguno'}. Mirar Actions → granizo-archivo (¿apagado, en rojo, el RADAR_TOKEN, o GitHub sin disparar el cron?).` };
  }
  if (!nuevos.length) {
    const scan = recientes.map((p) => p.scan_t).filter(Boolean).sort().pop() || 'sin-scan';
    return { ...base, avisar: true, tipo: 'repite', clave: 'granizo-archivo-repite-' + limpiar(scan),
      asunto: `SATCHI granizo: ${ventanaMin} min sirviendo el mismo scan`,
      detalle: `El colector corre (${recientes.length} pedidos en ${ventanaMin} min) pero todos dieron un scan ya guardado (el último: ${scan}). ¿Se trabó el cálculo de granizo-vivo o la caché de la red?` };
  }
  if (nuevos.every((a) => a.n.estado === 'falla')) {
    const sano = [...conHora].reverse().find((a) => a.n.estado !== 'falla');
    return { ...base, avisar: true, tipo: 'fallando', clave: 'granizo-archivo-fallando-tras-' + limpiar(sano ? sano.name : 'sin-registro'),
      asunto: `SATCHI granizo: ${ventanaMin} min sólo con fallas`,
      detalle: `Se guardaron ${nuevos.length} barridos en ${ventanaMin} min y todos son falla (sin respuesta, HTTP ≠ 200 u ok:false). El último sano: ${sano ? sano.name : 'ninguno'}.` };
  }
  if (!nuevos.some((a) => a.n.estado === 'buena')) {
    const buena = [...conHora].reverse().find((a) => a.n.estado === 'buena');
    return { ...base, avisar: true, tipo: 'parciales', clave: 'granizo-archivo-parciales-tras-' + limpiar(buena ? buena.name : 'sin-registro'),
      asunto: `SATCHI granizo: ${ventanaMin} min sin un barrido completo`,
      detalle: `Se guardaron ${nuevos.length} barridos en ${ventanaMin} min y ninguno es bueno: todos parciales (o falla). La última buena: ${buena ? buena.name : 'ninguna'}. Mirar los faltantes en el sobre (NOAA, GLM, Open-Meteo).` };
  }
  const huecos = huecosDe({ ahoraMs, barridos });
  if (huecos.length && huecosAvisan(huecos)) {
    const nuevo = huecos[huecos.length - 1];
    const bloque = Math.floor(Date.parse(nuevo.turno_utc) / SEIS_H) * SEIS_H;
    const lista = listaHuecos(huecos);
    return { ...base, avisar: true, tipo: 'huecos', huecos, clave: 'granizo-archivo-huecos-' + minutoUTC(bloque),
      asunto: `SATCHI granizo: ${huecos.length} barridos que faltan en el archivo (últimas ${HUECOS_VENTANA_MIN / 60} h)`,
      detalle: `El archivo sigue guardando, pero en las últimas ${HUECOS_VENTANA_MIN / 60} h no tiene un barrido completo de: ${lista}${huecos.length > 20 ? ' (y ' + (huecos.length - 20) + ' más)' : ''}. ` +
        `Avisa porque es una racha (${HUECOS_MIN_AVISO} o más en ${HUECOS_VENTANA_MIN / 60} h, o dos seguidos); los sueltos van al resumen diario. ` +
        'Ya hay barridos posteriores, así que esos no van a llegar: granizo-vivo sólo da el último scan. Mirar Actions → granizo-archivo (¿corridas salteadas o el disparo de pg_cron?) y el índice del día; también puede ser que NOAA no publicó esos scans. Para un caso, se recalculan desde GOES-19.' };
  }
  const resumen = resumenDeAyer({ ahoraMs, barridos });
  if (resumen) {
    return { ...base, avisar: true, tipo: 'resumen', resumen, huecos, clave: 'granizo-archivo-resumen-' + resumen.dia,
      asunto: `SATCHI granizo: resumen del ${resumen.dia.slice(8, 10)}/${resumen.dia.slice(5, 7)} · ${resumen.buenos} de ${TURNOS_POR_DIA} barridos (faltan ${resumen.faltan.length})`,
      detalle: `El ${resumen.dia} (día argentino) el archivo tiene ${resumen.buenos} de ${TURNOS_POR_DIA} barridos completos. Faltan: ${listaHuecos(resumen.faltan, 40)}${resumen.faltan.length > 40 ? ' (y ' + (resumen.faltan.length - 40) + ' más)' : ''}. ` +
        'Son huecos sueltos (si hubiera habido una racha, avisaba en el momento). Es informativo: no hace falta hacer nada; para un caso, se recalculan desde GOES-19.' };
  }
  return { ...base, avisar: false, tipo: huecos.length ? 'huecos-sueltos' : 'ok', huecos, clave: null };
}

/** Lee lo que hace falta de hn-radar con el cliente de lib/releases.mjs. Cualquier error → null (sin-lectura). */
export async function leerEstado(cliente, ahoraMs) {
  try {
    if (!(await cliente.repoVisible())) return null;   // 404 del repo = sin permiso: sin-lectura, no «parado»
    const barridos = [], textos = [];
    for (const tag of tagsAMirar(ahoraMs)) {
      const rel = await cliente.release(tag);
      if (!rel) continue;
      for (const a of await cliente.assets(rel)) if (leerNombre(a.name)) barridos.push({ name: a.name, created_at: a.created_at });
      for (const { buf } of await cliente.leerVarios(rel, (n) => RE_INDICE.test(n))) textos.push(buf);
    }
    return { barridos, pedidos: unirIndices(textos, 'vigia').pedidos };
  } catch { return null; }
}

export function sinLectura(ahoraMs) {
  const dia = new Date(ahoraMs).toISOString().slice(0, 10);
  return { avisar: true, tipo: 'sin-lectura', clave: 'granizo-archivo-sin-lectura-' + dia,
    asunto: 'SATCHI granizo: el vigía no puede leer el archivo', detalle: 'No se pudieron leer los releases granizo-* de hn-radar (¿RADAR_TOKEN vencido o sin permiso? ¿la API de GitHub?).' };
}
