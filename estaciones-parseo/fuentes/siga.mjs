// HN AGRO · estaciones-parseo · INTA SIGA, tiempo real → red SIGA_RT. INTERNO (Paso 0 139: términos no leídos).
// La ronda guarda la parte «estaciones»: la respuesta de URL_MYSQL_ESTACION_AUTOMATICA (js/urlserver.js). Es una lista
// de estaciones con id, nombre, provincia, latitud, longitud, idTipo, visible y, las automáticas, su última lectura:
// fecha (ISO en UTC, con «Z[UTC]»), temperatura (°C), humedad (%) y precipitacion (no dice de qué período → crudo).
// [30/11 · por qué nunca entró una lectura] El listado REAL (bajado el 30/11 23:37 ART, 394 estaciones) NO trae `fecha` ni
// `temperatura`: trae `ultimoRegistro` («2026-11-30T23:20:00Z[UTC]», 112 de 394), `temperaturaActual`, `temperaturaMaxima`,
// `temperaturaMinima`, `humedad` y `precipitacion` (77 de 394) y `altura` (m, las 394). `maximoDiario` y `minimoDiario` son
// FECHAS (el rango de la serie diaria), no temperaturas. Con los nombres viejos las 3.104 entradas de cada ventana de 8 h
// caían en `sin_fecha` (log público del parseo, corrida 46471512718: `claves_sin_instante`).
import { numero, parte, enCajaAR, ID_OK, instante, sumar } from '../lib/comun.mjs';

export const RED = 'SIGA_RT';
const META = { fuente: 'INTA SIGA', permiso: 'interno' };
/* la hora de la última lectura: «fecha» en la muestra del 15/11; las otras, por si el listado la nombra distinto */
const CAMPO_FECHA = ['ultimoRegistro', 'fecha', 'fechaHora', 'fecha_hora', 'ultimaFecha', 'ultimoDato'];
/* la temperatura del momento: `temperaturaActual` en el listado real; `temperatura`, la forma vieja */
const CAMPO_TEMP = ['temperaturaActual', 'temperatura'];
/* la altura de la estación sobre el nivel del mar (m), declarada por la red: sirve para la diferencia de altura con el lote */
const alturaM = (v) => { const n = numero(v); return n != null && n > -100 && n < 7000 ? n : null; };
const vacio = (motivo) => ({ red: RED, estaciones: [], lecturas: [], descartadas: { [motivo]: 1 } });

export function leer(obj) {
  const c = parte(obj, 'estaciones');
  if (c == null) return vacio('sin_parte');
  let a;
  try { a = JSON.parse(c); } catch { return vacio('no_es_json'); }
  if (!Array.isArray(a) || (a.length && !(a[0] && 'id' in a[0] && 'latitud' in a[0]))) return vacio('formato_cambiado');
  const estaciones = [], lecturas = [], descartadas = {}, claves_vistas = {};
  for (const x of a) {
    const id = String(x?.id ?? '').trim();
    if (!ID_OK.test(id)) { sumar(descartadas, 'sin_id'); continue; }
    // [19/11] `visible` es la marca del MAPA del SIGA, no de si la estación mide: en la primera corrida real las 141
    // visibles no trajeron ninguna lectura y se descartaron 253 «no visibles» por ronda. Se guardan todas (son de uso
    // interno igual) y se anota la marca; sólo quedan afuera las de prueba (localidad «loc_prueba»).
    if (x.localidad === 'loc_prueba') { sumar(descartadas, 'de_prueba'); continue; }
    const lat = numero(x.latitud), lon = numero(x.longitud);
    const ok = enCajaAR(lat, lon);
    estaciones.push({ estacion_id: id, nombre: x.nombre || null, provincia: x.provincia || null, lat: ok ? lat : null, lon: ok ? lon : null,
      fuente_ubicacion: 'INTA SIGA (listado de automáticas)', precision_ubicacion: 'declarada por la red',
      metadatos: { ...META, tipo: typeof x.tipo === 'string' ? x.tipo.slice(0, 40) : null, visible_en_siga: x.visible !== false,
        altura_m: alturaM(x.altura) } });
    const f = CAMPO_FECHA.map((k) => x[k]).find((v) => v != null);
    if (f == null) {                                   // las convencionales no traen lectura: se cuenta y se anotan las claves
      sumar(descartadas, 'sin_fecha');
      for (const k of Object.keys(x).slice(0, 30)) if (/^[A-Za-z_]{1,40}$/.test(k)) sumar(claves_vistas, k);
      continue;
    }
    const t = instante(f);
    if (t == null) { sumar(descartadas, 'sin_instante'); continue; }
    const crudo = {};
    const pp = numero(x.precipitacion); if (pp != null) crudo.precipitacion = pp;
    /* la máxima y la mínima: por la muestra del 30/11 son las DEL DÍA (35,3 y 18,1 con 25,7 a las 19:40 ART), pero el SIGA no
       lo declara. Van a crudo hasta verificarlo contra su dato diario (`datodiario`), nunca a una columna. */
    const tx = numero(x.temperaturaMaxima), tn = numero(x.temperaturaMinima);
    if (tx != null) crudo.temperatura_maxima = tx;
    if (tn != null) crudo.temperatura_minima = tn;
    const tc = CAMPO_TEMP.map((k) => x[k]).find((v) => v != null);
    lecturas.push({ estacion_id: id, instante: t, tipo: 'instantanea', temp_c: numero(tc), hum_pct: numero(x.humedad), crudo });
  }
  // [1/12] la serie de 10 min de cada estación (`datohorario`, cada 3 h: estaciones-privadas/siga-horario.mjs), partes «h_<id>».
  // Forma REAL (muestra del 1/12): [{ fecha: '…Z[UTC]', temperatura, humedad, precipitacion, id, idEstacion }], un registro cada
  // 10 min desde las 00:00 UTC. Son HISTORIA (tipo 'registro', hasta 8 días). La precipitación no dice si es del registro o
  // acumulada (en la muestra, todo 0): va a crudo. Una respuesta vacía (las estaciones sin datos) no cuenta como error.
  const ya = new Set(lecturas.map((l) => l.estacion_id + '|' + l.instante));
  const conocidas = new Set(estaciones.map((e) => e.estacion_id));
  for (const [nombre, p] of Object.entries(obj?.partes || {})) {
    if (!nombre.startsWith('h_')) continue;
    const id = nombre.slice(2);
    if (!ID_OK.test(id) || !conocidas.has(id)) { sumar(descartadas, 'horario_sin_estacion'); continue; }
    const c = parte(obj, nombre);
    if (c == null || !c.trim()) { sumar(descartadas, 'horario_vacio'); continue; }
    let serie;
    try { serie = JSON.parse(c); } catch { sumar(descartadas, 'horario_no_es_json'); continue; }
    if (!Array.isArray(serie)) { sumar(descartadas, 'horario_formato_cambiado'); continue; }
    for (const r of serie) {
      const t = instante(r?.fecha);
      if (t == null) { sumar(descartadas, 'horario_sin_instante'); continue; }
      if (ya.has(id + '|' + t)) continue;            // el mismo instante ya vino en el listado
      ya.add(id + '|' + t);
      const crudo = {};
      const pp = numero(r.precipitacion); if (pp != null) crudo.precipitacion = pp;
      lecturas.push({ estacion_id: id, instante: t, tipo: 'registro', temp_c: numero(r.temperatura), hum_pct: numero(r.humedad), crudo });
    }
  }
  return { red: RED, estaciones, lecturas, descartadas, claves_vistas };
}

export default { id: 'siga', red: RED, leer };
