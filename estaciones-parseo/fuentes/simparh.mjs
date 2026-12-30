// HN AGRO · estaciones-parseo · Provincia de Buenos Aires, visor SIMPARH (Autoridad del Agua) → red SIMPARH_PBA. INTERNO:
// el sitio no publica términos de uso de los datos y avisa que son «crudos y preliminares».
// La ronda (estaciones-pba/ronda.mjs) guarda:
//   «estaciones»     la lista de la portada [{ id, nombre, partido, lat, lon, red, proyecto, cuenca, tipos_estacion }];
//   «estado:<id>»    [{ metrica, nombre, valor: '1.33 m', fecha, estado }], un renglón por sensor;
//   «serie:<id>»     (una vez por día) la serie de nivel de río de AYER: [{ labels, datasets: [{ data }] }].
// LO COMPROBADO contra el sitio el 30/12/2026:
//   · la hora es del DATO, en hora argentina, sensor por sensor. Excepción sin confirmar: en AGRARIO todas las estaciones
//     traen casi el mismo segundo, o sea que puede ser la hora en que el visor las trajo (va en metadatos.hora);
//   · «Lluvia Acum. (Hoy)» es lo caído desde las 00 de Argentina: coincide con la suma de la serie del día en COMIREC,
//     AGRARIO, AMBIENTE y SIMATH. En las otras redes no hubo lluvia para comprobarlo (metadatos.lluvia);
//   · si el sensor no transmitió hoy, el visor igual muestra «0.0 mm» con la fecha de otro día: ése NO es un 0 medido.
//   · en las del INA la métrica es el número de serie del INA y la hora también es la argentina (las dos series del 29/12, 312 puntos,
//     iguales una por una a las del INA). Al 30/12 el visor las traía hasta las 00 del día: el nivel llega con un día de atraso.
// EL NIVEL: metros sobre el cero que use cada estación. Sólo las de id FDX dicen «Cota IGN» en el visor; las demás no declaran
//   el cero: sirven para ver si sube o baja, no para comparar entre estaciones. La napa viene con signos distintos según la
//   red (unas negativas, otras positivas): se guarda como vino, sin interpretar.
import { numero, kmhAms, desdeLocal, diaArg, parte, enCajaAR, ID_OK, instante, sumar } from '../lib/comun.mjs';

export const RED = 'SIMPARH_PBA';
/** Estaciones del INA que se toman de acá: miden sólo nivel y ningún otro colector lo guarda (el de INA guarda temperatura, humedad y
 *  lluvia; las tres del Delta las lee la app directo del INA). Código de estación → serie de altura medida («medición directa»). */
export const NIVEL_INA = Object.freeze({ 1743: '3348', 1744: '3349', 6950: '35407', 6952: '35411' });
export const serieIna = (id) => { const n = /^INA-(\d+)$/.exec(String(id))?.[1]; return n && Object.hasOwn(NIVEL_INA, n) ? NIVEL_INA[n] : null; };
const LLUVIA_COMPROBADA = ['COMIREC', 'AGRARIO', 'AMBIENTE', 'SIMATH'];
const igual = (x) => x;
/** métrica del visor → [campo, unidad que tiene que traer, conversión]. Si la unidad no es ésa, el valor va a crudo. */
export const METRICAS = Object.freeze({
  'temperatura del aire': ['temp_c', '°c', igual], temperatura: ['temp_c', '°c', igual],
  humedad: ['hum_pct', '%', igual],
  'lluvia acumulada': ['lluvia_dia_mm', 'mm', igual], precipitaciondiaria: ['lluvia_dia_mm', 'mm', igual],
  'velocidad del viento': ['viento_ms', 'km/h', kmhAms], vientovelocidad: ['viento_ms', 'km/h', kmhAms],
  vientorafaga: ['racha_ms', 'km/h', kmhAms],
  'dirección del viento': ['viento_dir_gr', '°', igual], vientodireccion: ['viento_dir_gr', '°', igual],
  'presión atmosférica': ['presion_hpa', 'hpa', igual], presionrelativa: ['presion_hpa', 'hpa', igual],
  'radiación solar': ['radiacion_wm2', 'w/m²', igual], radiacionsolar: ['radiacion_wm2', 'w/m²', igual],
  'nivel de río': ['rio', 'm', igual], nivelagua: ['rio', 'm', igual],
  'nivel de aguas subterráneas': ['napa', 'm', igual],
});
/** Se conocen y no se guardan: se calculan de las otras o no son una medición del momento. */
const SIN_USO = ['sensaciontermica', 'intensidadlluvia', 'precipitacion24horas', 'precipitacionmes'];
/** Una humedad de menos de 2 % no existe acá: son consolas que mandan la fracción (0,19) o un sensor roto. No se adivina. */
export const HUM_MIN = 2;

/** «AAAA-MM-DD HH:MM[:SS]» o «DD/MM/AAAA HH:MM», hora argentina → ms, al minuto (la serie y el estado dan distinto segundo). */
export function fechaVisor(t) {
  let m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::\d{2})?$/.exec(String(t));
  if (m) return desdeLocal(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`);
  m = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/.exec(String(t));
  return m ? desdeLocal(`${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}`) : NaN;
}
/** «20.12 °C» → { v: 20.12, u: '°c' }. El «º» de algunas consolas es el mismo grado. */
export function valorUnidad(x) {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*(\S*)\s*$/.exec(String(x ?? ''));
  return m ? { v: numero(m[1]), u: m[2].replace('º', '°').toLowerCase() } : { v: null, u: '' };
}
const lista = (texto) => { try { const j = JSON.parse(texto); return Array.isArray(j) ? j : null; } catch { return null; } };

export function leer(obj) {
  const descartadas = {}, estaciones = [], lecturas = [], niveles = [];
  const fin = () => ({ red: RED, estaciones, lecturas, niveles, descartadas });
  const cl = parte(obj, 'estaciones');
  const ests = cl == null ? null : lista(cl);
  if (!ests) { sumar(descartadas, cl == null ? 'sin_parte' : 'formato_cambiado'); return fin(); }
  const leido = instante(obj.leido);
  for (const e of ests) {
    const id = e?.id;
    if (typeof id !== 'string' || !ID_OK.test(id) || typeof e.red !== 'string') { sumar(descartadas, 'sin_id'); continue; }
    const ce = parte(obj, 'estado:' + id);
    if (ce == null) { sumar(descartadas, 'sin_parte'); continue; }
    const sensores = lista(ce);
    if (!sensores) { sumar(descartadas, 'formato_cambiado'); continue; }
    const lat = numero(e.lat), lon = numero(e.lon), ok = enCajaAR(lat, lon);
    const texto = (x) => (typeof x === 'string' && x.trim() && x !== 'Sin Definir' ? x.trim().slice(0, 120) : null);
    estaciones.push({ estacion_id: id, nombre: texto(e.nombre), partido: texto(e.partido), provincia: 'Buenos Aires', lat: ok ? lat : null, lon: ok ? lon : null,
      fuente_ubicacion: 'visor SIMPARH (ADA)', precision_ubicacion: 'declarada por la red',
      metadatos: { fuente: 'Visor SIMPARH (Autoridad del Agua, PBA)', permiso: 'interno', red_origen: e.red.slice(0, 40), cuenca: texto(e.cuenca),
        tipos: Array.isArray(e.tipos_estacion) ? e.tipos_estacion.filter((x) => typeof x === 'string').map((x) => x.slice(0, 30)).sort() : [],
        hora: e.red === 'AGRARIO' ? 'puede ser la de llegada al visor' : 'del dato',
        lluvia: LLUVIA_COMPROBADA.includes(e.red) ? 'del dia, comprobada' : 'del dia, sin comprobar',
        presion: 'sin verificar si es de estacion o a nivel del mar',
        ...(serieIna(id) ? { nivel: 'con un dia de atraso', serie_ina: serieIna(id) } : {}),
        ...(e.red === 'AMBIENTE' ? { tambien_en: 'pagina del Ministerio de Ambiente (no se baja)' } : {}) } });

    const referencia = id.startsWith('FDX-') ? 'cota_ign' : 'sin_declarar';
    const deIna = serieIna(id), porInst = new Map();
    for (const s of sensores) {
      const metrica = String(s?.metrica ?? '').trim().toLowerCase();
      if (SIN_USO.includes(metrica)) continue;
      if (deIna && metrica !== deIna && /^\d+$/.test(metrica)) continue;      // las otras series del INA son promedios de la misma
      const def = deIna && metrica === deIna ? METRICAS['nivel de río'] : Object.hasOwn(METRICAS, metrica) ? METRICAS[metrica] : null;
      if (!def) { sumar(descartadas, 'metrica_desconocida'); continue; }
      const t = fechaVisor(s.fecha);
      if (!Number.isFinite(t)) { sumar(descartadas, 'sin_instante'); continue; }
      const { v, u } = valorUnidad(s.valor);
      if (v == null) { sumar(descartadas, 'sin_valor'); continue; }
      const [campo, unidad, conv] = def;
      if (campo === 'rio' || campo === 'napa') {
        if (u !== unidad) { sumar(descartadas, 'unidad_cambiada'); continue; }
        niveles.push({ estacion_id: id, cuerpo: campo, instante: t, tipo: 'instantanea', nivel_m: v, referencia });
        continue;
      }
      if (campo === 'lluvia_dia_mm' && (leido == null || diaArg(t) !== diaArg(leido))) { sumar(descartadas, 'lluvia_de_otro_dia'); continue; }
      if (!porInst.has(t)) porInst.set(t, { estacion_id: id, instante: t, tipo: 'instantanea', marcas: [], crudo: {} });
      const l = porInst.get(t);
      if (u !== unidad) { l.crudo[campo] = String(s.valor).slice(0, 20); l.marcas.push('unidad_cambiada'); continue; }
      if (campo === 'hum_pct' && v < HUM_MIN) { l.crudo[campo] = v; l.marcas.push('hum_imposible'); continue; }
      l[campo] = conv(v);
    }
    lecturas.push(...porInst.values());

    const cs = parte(obj, 'serie:' + id);
    if (cs == null) continue;
    const g = lista(cs), dia = obj.partes['serie:' + id].dia;
    if (g && !g.length) { sumar(descartadas, 'serie_vacia'); continue; }
    const etiquetas = g?.[0]?.labels, datos = g?.[0]?.datasets?.[0]?.data;
    if (!Array.isArray(etiquetas) || !Array.isArray(datos) || etiquetas.length !== datos.length) { sumar(descartadas, 'formato_cambiado'); continue; }
    etiquetas.forEach((et, i) => {
      const t = fechaVisor(et), v = numero(datos[i]);
      if (!Number.isFinite(t)) { sumar(descartadas, 'sin_instante'); return; }
      // si el visor contesta otro día del que se pidió (o promedios diarios), no es la serie de ayer
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dia)) || diaArg(t) !== dia) { sumar(descartadas, 'serie_de_otro_dia'); return; }
      if (v == null) { sumar(descartadas, 'sin_valor'); return; }
      niveles.push({ estacion_id: id, cuerpo: 'rio', instante: t, tipo: 'registro', nivel_m: v, referencia });
    });
  }
  return fin();
}

export default { id: 'simparh', red: RED, prefRondas: '_rondas-pba/', leer };
