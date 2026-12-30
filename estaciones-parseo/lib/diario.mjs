// HN AGRO · estaciones-parseo · EL RESUMEN DIARIO por estación (directiva 138b: «armamos NUESTRA historia desde ya»).
// Función PURA, sin base ni R2: recibe las lecturas YA LIMPIAS de una estación (lib/calidad.mjs: imposibles en NULL con
// marca, sin las viejas ni las futuras) y devuelve una fila de estaciones_obs por día local. La usan igual el armado diario
// del colector (diario.mjs, cada día) y el relleno desde R2 (diario.mjs --desde/--hasta).
//
// LAS REGLAS (las controla test/diario.test.mjs, con mutantes en test/mutantes-diario.mjs):
//   · EL DÍA ES EL LOCAL ARGENTINO (UTC−3 fija): el día D va de D 00:00 a D 23:59 hora argentina. Nunca el día UTC.
//   · MUESTREADO: la ronda pasa una vez por hora y lee el valor DEL MOMENTO. tmin/tmax son el menor y el mayor de esas
//     lecturas, no los extremos de la consola: la mínima verdadera puede ser más baja. `muestreo_min` lo dice (0147).
//       - lecturas instantáneas → muestreo_min = el paso nominal de la ronda (60 min). Las mini-rondas de heladas (10 min,
//         mayo-septiembre de 0 a 9 h) suman lecturas, pero NO cambian el paso declarado (sería mentir sobre el día entero);
//       - la estación que informa cada 2 o 3 h declara 120 o 180: se le espera lo que manda, no una por hora;
//       - registros de consola (Entre Ríos, la serie de 10 min del SIGA) → la mediana del paso entre registros, a la grilla.
//   · VÁLIDOS Y ESPERADOS: el día se parte en casillas de `muestreo_min`; `registros_validos` = casillas con al menos una
//     temperatura válida (nunca más que las esperadas, aunque haya lecturas de más); `registros_esperados` = 1440 / paso.
//     Una lectura con la temperatura en NULL (imposible o faltante) NO cuenta.
//   · LA MÍNIMA SIN MADRUGADA Y LA MÁXIMA SIN TARDE NO SE PUBLICAN (30/12): válidos/esperados dice CUÁNTAS casillas faltan, no
//     CUÁLES. Un día con 21 de 24 puede haber perdido justo de 0 a 2 h (le pasa al INA). tmin_c va NULL si la franja de 00
//     a 09 h no está cubierta, y tmax_c si no lo está la de 12 a 19 h; lo observado queda en crudo.tmin_parcial_c /
//     crudo.tmax_parcial_c, así ningún lector lo toma por la mínima o la máxima del día. Franja cubierta (estación horaria):
//       - al menos el 70 % de sus casillas (7 de 9 y 5 de 7), Y nunca 2 seguidas vacías;
//       - y el día entero con al menos el 70 % de las casillas (la mínima puede caer a las 23 h con un frente).
//     La estación que informa cada 2 o 3 h se mide con SU paso (pasoDeEstacion) y necesita TODAS las casillas de la franja.
//     La casilla que empieza dentro de la franja cuenta entera: la tarde de una de cada 3 h son las de 12, 15 y 18 h.
//     Con el mismo criterio: temp_media_c pide las dos franjas, y tmin_noche_c, la madrugada, la tarde-noche anterior (18 a
//     24 h) y que tampoco falten 2 seguidas a caballo de la medianoche.
//   · HUECO: un día sin ninguna lectura válida es `hueco = true`, con TODAS las variables en NULL. NUNCA se rellena: ni con
//     el día anterior, ni interpolado, ni con 0. Un día con pocas lecturas no es hueco: es incompleto (válidos < esperados).
//   · LA LLUVIA DEL DÍA, por orden de preferencia y SIN mezclar orígenes:
//       1. 'acumulado_consola' (WeatherLink, BCP: lluvia_dia_mm, que la consola reinicia a la medianoche): el mayor
//          acumulado del día. `lluvia_completa` = hubo una lectura en la última hora del día (si no, es un piso).
//       2. 'suma_registros' (Entre Ríos: lluvia por registro con su período): la suma de los registros cuyos períodos caen
//          ENTEROS dentro del día y no se pisan. `lluvia_completa` = cubren ≥ 95 % del día.
//       3. 'total_diario_fuente' (INA: «precipitación diaria 12Z», de 9 a 9): el total cerrado, con hora_corte 09:00 — el día
//          D es (D 09:00, D+1 09:00], la misma convención que el SNIH en la 0110. Es el ÚNICO caso con corte distinto: las
//          temperaturas de esa fila siguen siendo de 00 a 24.
//       4. la SUMA MÓVIL de 24 h (EEAOC, crudo.lluvia_24h_mm; ver fuentes/eeaoc.mjs): lo que vale a las 24:00 de D es la lluvia de
//          D. Se usa la lectura más cercana a esa hora, de cualquiera de los dos lados, a no más de CIERRE_24H_MIN; sin ella,
//          NULL. NUNCA el máximo: repite la tormenta de ayer. Va como 'total_diario_fuente' (es un total de la fuente) con
//          hora_corte 00:00 —el INA lleva 09:00— y en crudo.lluvia_24h_desfase_min, a cuántos minutos de las 24:00 se leyó.
//          Un día sin ninguna lectura propia sigue siendo hueco: nadie vio andar la estación, y la suma podría estar trunca.
//     LA LLUVIA INCOMPLETA NO SE PUBLICA (30/12): es un piso, y los lectores de lluvia_mm la tomarían por el total del día.
//     Va NULL, y lo observado queda en crudo: lluvia_parcial_mm, lluvia_parcial_origen y lluvia_completa = false. La COLUMNA
//     lluvia_completa queda NULL con ella (la 0178 exige que lluvia_mm, lluvia_origen y lluvia_completa vayan juntas).
//     Sin ninguna → lluvia NULL (nunca 0). San Luis y Mendoza no dicen de qué período es su lluvia: NULL.
//   · HR, viento y radiación, donde la red los da (si no, NULL): HR media/mín/máx, viento medio, racha máxima; radiación
//     del día en MJ/m² SÓLO con ≥ 90 % de las casillas (con menos, de día o de noche, la integral miente).
//   · LA NOCHE (0147): la mínima de (D−1 18:00, D 09:00] hora local, con su instante y sus casillas.
import { OFFSET_MS, diaArg, redondear } from './comun.mjs';
import { lluvia24h } from './calidad.mjs';

export const VERSION = 'r2_rondas_v1';            // estaciones_obs.origen: qué algoritmo armó la fila
export const MUESTREO_NOMINAL = 60;               // la ronda: una por hora
export const GRILLA = [1, 5, 10, 15, 20, 30, 60, 120, 180, 360, 720, 1440];
export const LLUVIA_COMPLETA = 0.95;
export const RAD_MIN = 0.9;
/* A cuánto de las 24:00 puede estar la lectura que cierra la suma de 24 h. 30 min: la ronda pasa una vez por hora, así que si
   no se perdió, siempre hay una a esa distancia o menos (la EEAOC mide cada 15 min y la ronda sale a las hh:11). Con más,
   se perdió la ronda. El error que queda es la lluvia de esos minutos en las DOS puntas: entra la de un día y falta la de otro. */
export const CIERRE_24H_MIN = 30;
export const MADRUGADA = Object.freeze([0, 9]);   // horas locales [desde, hasta): donde cae casi siempre la mínima
export const TARDE = Object.freeze([12, 19]);     // y la máxima
export const ANTERIOR = Object.freeze([18, 24]);  // la tarde-noche del día anterior, para la mínima de la noche
export const COBERTURA_MIN = 0.7;                 // de las casillas de la franja, y de las del día
export const VACIAS_SEGUIDAS_MAX = 1;             // en una estación horaria
export const PASO_MAX = 180;                      // más espaciada que esto no alcanza para una mínima ni una máxima
const DIA_MS = 864e5;

/** ms → minuto del día LOCAL (0..1439). */
export const minutoLocal = (ms) => Math.floor((((ms - OFFSET_MS) % DIA_MS) + DIA_MS) % DIA_MS / 60e3);
/** 'AAAA-MM-DD' (día local) → ms del comienzo de ese día local (00:00 ART). */
export const inicioLocal = (dia) => Date.parse(dia + 'T00:00:00Z') + OFFSET_MS;
/** Los días 'AAAA-MM-DD' de desde a hasta, inclusive. */
export function diasEntre(desde, hasta) {
  const out = [];
  for (let t = Date.parse(desde + 'T00:00:00Z'); t <= Date.parse(hasta + 'T00:00:00Z'); t += DIA_MS) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
export const sumarDias = (dia, n) => new Date(Date.parse(dia + 'T00:00:00Z') + n * DIA_MS).toISOString().slice(0, 10);

/** Al valor más cercano de la grilla (5, 10, 15, … 1440). */
export function aGrilla(min) {
  let mejor = GRILLA[0];
  for (const g of GRILLA) if (Math.abs(g - min) < Math.abs(mejor - min)) mejor = g;
  return mejor;
}
const mediana = (a) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const media = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
const ok = (x) => typeof x === 'number' && Number.isFinite(x);

/** El paso de muestreo del día: nominal si son instantáneas; la mediana entre registros (a la grilla) si son de consola. */
export function muestreoDelDia(lecturas, nominal = MUESTREO_NOMINAL) {
  const reg = lecturas.filter((l) => l.tipo === 'registro' && ok(l.temp_c)).map((l) => l.instante).sort((a, b) => a - b);
  if (reg.length >= 3) {
    const pasos = [];
    for (let i = 1; i < reg.length; i++) if (reg[i] > reg[i - 1]) pasos.push((reg[i] - reg[i - 1]) / 60e3);
    if (pasos.length >= 2) return Math.min(nominal, aGrilla(mediana(pasos)));
  }
  return nominal;
}

/** Las casillas de `paso` minutos (dentro del día) donde `campo` tiene un valor válido → Map(casilla → [valores]). */
function casillas(lecturas, campo, paso) {
  const m = new Map();
  for (const l of lecturas) {
    if (!ok(l[campo])) continue;
    const c = Math.floor(minutoLocal(l.instante) / paso);
    if (!m.has(c)) m.set(c, []);
    m.get(c).push(l[campo]);
  }
  return m;
}

/** La lectura de la suma móvil de 24 h que cierra el día: la más cercana a las 24:00 (si empatan, la de antes) → { mm, min }
 *  (min < 0: antes de las 24:00), o null si no hay ninguna a CIERRE_24H_MIN o el día no tiene ninguna lectura propia. */
export function cierre24h(dia, lecturas) {
  const ini = inicioLocal(dia), fin = ini + DIA_MS;
  if (!lecturas.some((l) => l.instante >= ini && l.instante < fin && tieneAlgo(l))) return null;
  let mejor = null;
  for (const l of lecturas) {
    const mm = lluvia24h(l), min = (l.instante - fin) / 60e3;
    if (mm == null || Math.abs(min) > CIERRE_24H_MIN) continue;
    if (!mejor || Math.abs(min) < Math.abs(mejor.min) || (Math.abs(min) === Math.abs(mejor.min) && min < mejor.min)) mejor = { mm, min };
  }
  return mejor;
}

/** La lluvia del día (ver las reglas arriba). `lecturas` = las de la estación (de cualquier día: se filtra acá). Un
 *  registro es del día si su período (instante − período, instante] cae entero en el día: el que termina a las 24:00 es del
 *  día; el que termina a las 00:00, del anterior. */
export function lluviaDelDia(dia, lecturas) {
  const ini = inicioLocal(dia), fin = ini + DIA_MS;
  const acum = lecturas.filter((l) => ok(l.lluvia_dia_mm) && l.instante >= ini && l.instante < fin);
  if (acum.length) {
    const ultima = Math.max(...acum.map((l) => l.instante));
    return { lluvia_mm: redondear(Math.max(...acum.map((l) => l.lluvia_dia_mm)), 2), lluvia_origen: 'acumulado_consola',
      lluvia_completa: ultima >= fin - 3600e3, hora_corte: '00:00' };
  }
  const regs = lecturas.filter((l) => ok(l.lluvia_mm) && Number.isInteger(l.lluvia_periodo_min) && l.lluvia_periodo_min < 1440
      && l.instante > ini && l.instante <= fin)
    .sort((a, b) => a.instante - b.instante);
  if (regs.length) {
    let suma = 0, cubiertos = 0, hasta = ini;
    for (const l of regs) {
      const desde = l.instante - l.lluvia_periodo_min * 60e3;
      if (desde < hasta) continue;                    // empieza el día anterior o se pisa con el anterior: no se cuenta
      suma += l.lluvia_mm; cubiertos += l.lluvia_periodo_min; hasta = l.instante;
    }
    if (cubiertos > 0) return { lluvia_mm: redondear(suma, 2), lluvia_origen: 'suma_registros', lluvia_completa: cubiertos >= LLUVIA_COMPLETA * 1440, hora_corte: '00:00' };
  }
  /* el total de 9 a 9 que TERMINA el día siguiente a las 09:00 es del día D (convención de la 0110 con hora_corte 09:00) */
  const c = lecturas.find((l) => ok(l.lluvia_mm) && l.lluvia_periodo_min === 1440 && diaArg(l.instante - DIA_MS) === dia);
  if (c) return { lluvia_mm: redondear(c.lluvia_mm, 2), lluvia_origen: 'total_diario_fuente', lluvia_completa: true, hora_corte: '09:00' };
  const m = cierre24h(dia, lecturas);
  if (m) return { lluvia_mm: redondear(m.mm, 2), lluvia_origen: 'total_diario_fuente', lluvia_completa: true, hora_corte: '00:00' };
  return { lluvia_mm: null, lluvia_origen: null, lluvia_completa: null, hora_corte: '00:00' };
}

/**
 * Cada cuánto informa la ESTACIÓN, en minutos: 60, 120 o 180. Sale de TODAS sus lecturas con temperatura (los días leídos),
 * con el percentil 10 de los pasos y no la mediana: si alguna vez informó cada hora, se le espera cada hora, y las rondas
 * que perdimos nosotros no la hacen pasar por una estación más espaciada. Con pocas lecturas: 60 (lo más exigente).
 */
export function pasoDeEstacion(lecturas) {
  const ts = [...new Set(lecturas.filter((l) => ok(l.temp_c)).map((l) => l.instante))].sort((a, b) => a - b);
  if (ts.length < 9) return MUESTREO_NOMINAL;
  const pasos = ts.slice(1).map((t, i) => (t - ts[i]) / 60e3).sort((a, b) => a - b);
  return Math.min(PASO_MAX, Math.max(MUESTREO_NOMINAL, aGrilla(pasos[Math.floor(pasos.length / 10)])));
}

/** ¿Las lecturas cubren la franja [desde, hasta) de horas locales del día que empieza en `ini`? (desde puede ser negativo: el
 *  día anterior). `paso`: 60, 120 o 180. La última casilla cuenta aunque termine después de la franja. → { cubierta, n, de }. */
export function cobertura(lecturas, ini, [desde, hasta], paso = MUESTREO_NOMINAL) {
  const con = new Set(lecturas.filter((l) => ok(l.temp_c)).map((l) => Math.floor((l.instante - ini - desde * 3600e3) / (paso * 60e3))));
  const de = Math.ceil((hasta - desde) * 60 / paso);
  let n = 0, seguidas = 0, peor = 0;
  for (let c = 0; c < de; c++) {
    if (con.has(c)) { n++; seguidas = 0; } else peor = Math.max(peor, ++seguidas);
  }
  const cubierta = paso > MUESTREO_NOMINAL ? n === de : n >= Math.ceil(COBERTURA_MIN * de) && peor <= VACIAS_SEGUIDAS_MAX;
  return { cubierta, n, de };
}

/** La fila de un día SIN dato: hueco. Todo NULL, nada rellenado. */
export function filaHueco(dia, paso = MUESTREO_NOMINAL) {
  return { fecha: dia, hueco: true, origen: VERSION, muestreo_min: paso, registros_validos: 0, registros_esperados: Math.round(1440 / paso),
    horas_validas: 0, lecturas_n: 0, tmin_c: null, tmax_c: null, temp_media_c: null, hum_media_pct: null, hum_min_pct: null, hum_max_pct: null,
    viento_medio_ms: null, racha_max_ms: null, rad_mj_m2: null, rad_registros: null, lluvia_mm: null, lluvia_origen: null,
    lluvia_completa: null, hora_corte: '00:00', tmin_noche_c: null, tmin_noche_en: null, noche_registros: null, noche_esperados: null,
    crudo: { v: 1 } };
}

const VARS_DIA = ['temp_c', 'hum_pct', 'viento_ms', 'racha_ms', 'lluvia_mm', 'lluvia_dia_mm', 'radiacion_wm2', 'presion_hpa', 'viento_dir_gr'];
/** ¿La lectura trae algún dato para el diario? (también la que sólo trae la suma de 24 h) */
const tieneAlgo = (l) => VARS_DIA.some((k) => ok(l[k])) || lluvia24h(l) != null;

/** El resumen de UN día local de una estación. `lecturas` = TODAS las de la estación (de cualquier día: se filtra acá). */
export function resumenDia(dia, lecturas, { nominal = MUESTREO_NOMINAL, pasoEst = pasoDeEstacion(lecturas) } = {}) {
  const ini = inicioLocal(dia), fin = ini + DIA_MS;
  const delDia = lecturas.filter((l) => l.instante >= ini && l.instante < fin && !(l.lluvia_periodo_min === 1440));
  const conDato = delDia.filter(tieneAlgo);
  const visto = lluviaDelDia(dia, lecturas);
  const piso = visto.lluvia_completa === false;           // lo que se vio llover sin haber visto el día entero: no se publica
  const ll = piso ? { lluvia_mm: null, lluvia_origen: null, lluvia_completa: null, hora_corte: visto.hora_corte } : visto;
  const paso = muestreoDelDia(delDia, Math.max(nominal, pasoEst));
  if (!conDato.length && ll.lluvia_mm == null) return filaHueco(dia, paso);

  const esperados = Math.round(1440 / paso);
  const t = casillas(delDia, 'temp_c', paso);
  const temps = delDia.filter((l) => ok(l.temp_c)).map((l) => l.temp_c);
  const hum = delDia.filter((l) => ok(l.hum_pct)).map((l) => l.hum_pct);
  const vie = delDia.filter((l) => ok(l.viento_ms)).map((l) => l.viento_ms);
  const rac = delDia.filter((l) => ok(l.racha_ms)).map((l) => l.racha_ms);
  const rad = casillas(delDia, 'radiacion_wm2', paso);
  /* la suma de 24 h: con cuál lectura se cerró el día, o que no hubo ninguna cerca de las 24:00 (la lluvia va NULL) */
  const con24 = delDia.some((l) => lluvia24h(l) != null), cierre = cierre24h(dia, lecturas);
  const horas = new Set(conDato.map((l) => Math.floor(minutoLocal(l.instante) / 60)));
  const radOk = rad.size >= RAD_MIN * esperados;

  /* la noche que termina la mañana de `dia`: (D−1 18:00, D 09:00] */
  const n0 = ini - 6 * 3600e3, n1 = ini + 9 * 3600e3;
  const noche = lecturas.filter((l) => l.instante > n0 && l.instante <= n1 && ok(l.temp_c));
  const nocheCas = new Set(noche.map((l) => Math.floor((l.instante - n0 - 1) / (paso * 60e3))));
  let mn = null;
  for (const l of noche) if (!mn || l.temp_c < mn.temp_c) mn = l;
  const nocheEsp = Math.round(900 / paso);
  const recuperadas = delDia.filter((l) => l.recuperada).length;   // pedidas de nuevo días después: el día lo dice

  /* lo que no vio su franja no se publica: va a crudo con un nombre que lo dice */
  const madrugada = cobertura(delDia, ini, MADRUGADA, pasoEst), tarde = cobertura(delDia, ini, TARDE, pasoEst);
  const anterior = cobertura(lecturas, ini, ANTERIOR.map((h) => h - 24), pasoEst);
  const nocheOk = madrugada.cubierta && anterior.cubierta && cobertura(lecturas, ini, [ANTERIOR[0] - 24, MADRUGADA[1]], pasoEst).cubierta;
  const casillasDia = 1440 / pasoEst;
  const dia70 = casillas(delDia, 'temp_c', pasoEst).size >= COBERTURA_MIN * casillasDia;
  const minOk = madrugada.cubierta && dia70, maxOk = tarde.cubierta && dia70;
  const parcial = {};
  const publicar = (v, completa, nombre) => { if (v == null || completa) return v; parcial[nombre] = v; return null; };
  const tmin = publicar(temps.length ? redondear(Math.min(...temps), 2) : null, minOk, 'tmin_parcial_c');
  const tmax = publicar(temps.length ? redondear(Math.max(...temps), 2) : null, maxOk, 'tmax_parcial_c');
  const tmed = publicar(t.size ? redondear(media([...t.values()].map(media)), 2) : null, minOk && maxOk, 'temp_media_parcial_c');
  const tnoche = publicar(mn ? redondear(mn.temp_c, 2) : null, nocheOk, 'tmin_noche_parcial_c');

  return {
    fecha: dia, hueco: false, origen: VERSION, muestreo_min: paso,
    registros_validos: Math.min(t.size, esperados), registros_esperados: esperados,
    horas_validas: horas.size ? horas.size : (ll.lluvia_mm != null ? null : 0),
    lecturas_n: conDato.length + (ll.lluvia_origen === 'total_diario_fuente' && ll.hora_corte === '09:00' ? 1 : 0),
    tmin_c: tmin,
    tmax_c: tmax,
    temp_media_c: tmed,
    hum_media_pct: hum.length ? redondear(media(hum), 1) : null,
    hum_min_pct: hum.length ? redondear(Math.min(...hum), 1) : null,
    hum_max_pct: hum.length ? redondear(Math.max(...hum), 1) : null,
    viento_medio_ms: vie.length ? redondear(media(vie), 2) : null,
    racha_max_ms: rac.length ? redondear(Math.max(...rac), 2) : null,
    rad_mj_m2: radOk ? redondear(media([...rad.values()].map(media)) * 0.0864, 2) : null,
    rad_registros: rad.size ? Math.min(rad.size, esperados) : null,
    ...ll,
    tmin_noche_c: tnoche,
    tmin_noche_en: tnoche != null ? new Date(mn.instante).toISOString() : null,
    noche_registros: noche.length ? Math.min(nocheCas.size, nocheEsp) : null,
    noche_esperados: noche.length ? nocheEsp : null,
    crudo: { v: 1, ...(recuperadas ? { recuperadas } : {}), ...(temps.length ? { tmin_completa: minOk, tmax_completa: maxOk } : {}), ...parcial,
      ...(piso ? { lluvia_completa: false, lluvia_parcial_mm: visto.lluvia_mm, lluvia_parcial_origen: visto.lluvia_origen } : {}),
      ...(cierre ? { lluvia_24h_desfase_min: redondear(cierre.min, 0) } : con24 ? { lluvia_24h_sin_cierre: true } : {}),
      madrugada: [madrugada.n, madrugada.de], tarde: [tarde.n, tarde.de], anterior: [anterior.n, anterior.de], n: { t: temps.length, h: hum.length, v: vie.length, r: rad.size } },
  };
}

/**
 * Los días de una estación entre `desde` y `hasta` (inclusive). `lecturas` puede traer días de más (los márgenes).
 * Días CON dato → su resumen. Días SIN dato → hueco SÓLO entre el primer y el último día con dato de la estación dentro de
 * la ventana LEÍDA (`hayDato`, que incluye los márgenes): antes de que la estación empiece o después de que se calle, no
 * hay fila (ausencia de fila = sin dato). → filas.
 */
export function diasDeEstacion(lecturas, { desde, hasta, nominal = MUESTREO_NOMINAL, hayDato = null }) {
  const conDato = hayDato || diasConDato(lecturas);
  const orden = [...conDato].sort();
  if (!orden.length) return [];
  const primero = orden[0], ultimo = orden[orden.length - 1];
  const pasoEst = pasoDeEstacion(lecturas);
  const filas = [];
  for (const dia of diasEntre(desde, hasta)) {
    if (dia < primero || dia > ultimo) continue;
    const f = resumenDia(dia, lecturas, { nominal, pasoEst });
    filas.push(f);
  }
  return filas;
}

/** Los días locales con al menos una lectura con algún dato (o un total de 9 a 9 de ese día). */
export function diasConDato(lecturas) {
  const s = new Set();
  for (const l of lecturas) {
    if (l.lluvia_periodo_min === 1440 && ok(l.lluvia_mm)) s.add(diaArg(l.instante - DIA_MS));
    else if (tieneAlgo(l)) s.add(diaArg(l.instante));
  }
  return s;
}
