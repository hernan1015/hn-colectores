// HN AGRO · torre en vivo · EL ROBOT DE FALLAS de la torre (pedido del maker, canal 2026-12-22_1924). USO INTERNO.
// Mira los diagnósticos que ya vienen en cada media hora y detecta lo que pide ir ANTES de la visita de mantenimiento.
// PRIMERO DIAGNOSTICA, como el robot de las estaciones:
//   · COMUNICACIÓN (4G caída, la torre guarda en su memoria): no llama a nadie; cuando vuelve, el receptor le pide lo
//     atrasado y se arregla solo (queda «arreglado solo» en el resumen). Si pasa de COMUNICACION_MAX_H, ya es para ir.
//   · FÍSICO: a un humano, diciendo QUÉ falla y QUÉ LLEVAR.
// Niveles:  urgente  → mail inmediato (una vez por incidente) y «resuelto» al volver (lo hace el robot de avisos, #36);
//           visita   → al resumen diario, en la lista de tareas de la torre para el técnico;
//           comunicacion → al resumen (se arregla solo).
// TODOS LOS UMBRALES SON PROVISORIOS hasta validarlos con una torre real (TORRE-EN-VIVO.md §6 tiene la cita de cada uno).
// Todo es PURO: entra la serie de medias horas (ordenada, con `ms`), el latido, la red y lo de afuera; sale la lista de fallas.
import { cierreDia, UMBRALES_QC } from './qc.mjs';

const H = 3600e3, DIA = 24 * H;

export const UMBRALES_FALLAS = Object.freeze({
  provisorio: true,
  calladaH: 2,                    // como las estaciones (#36): más de 2 h sin archivo nuevo
  latidoVivoH: 1,                 // con latido en la última hora, la comunicación anda
  comunicacionMaxH: 24,           // más que esto sin comunicación ya es para ir (la memoria aguanta más, pero no se sabe por qué)
  senalCiegoPct: 50, senalSuciaPct: 85,
  diagIrgaVisita: 0.10, diagIrgaUrgente: 0.50,
  sonicoVisita: 0.10, sonicoUrgente: 0.50,
  inclinacionDeg: 2,              // cambio del ángulo medio del viento respecto de la línea de base
  wsMinInclinacion: 1.5,
  derivaCo2Ppm: 8, derivaH2oPct: 15,
  bateriaCorteV: 11.5,            // corte típico de los reguladores para plomo-ácido de 12 V
  bateriaUrgenteV: 11.8, bateriaPendienteVdia: -0.1 /* pendiente de Theil-Sen mínima para proyectar (v9: la sana de invierno baja hasta −0,096 V/día sin falla; v10: vale para las DOS pendientes, la de toda la ventana y la de los últimos 3 días consecutivos, ésta sólo para la urgencia) */, bateriaUrgenteDias: 3, bateriaVisitaDias: 10, bateriaCierreDias: 5,
  bateriaCierreV: 12.4,           // con la urgencia abierta, la carga anula la proyección sólo si la tensión volvió a esto (o el mínimo diario sube)   // histéresis: abierto, se cierra recién arriba de 5 días
  bateriaCierreMinV: 12.0,        // RECUPERACION (v7): y el mínimo de las últimas 24 h volvió a esto (~45 % de carga, 0,2 V sobre el piso urgente; una batería estabilizada baja no se cierra)
  cargaRelativaMin: 0.3,          // carga máxima del día soleado < 30 % de la de la línea de base → panel o regulador
  diaSoleadoSw: 250,              // W m-2 de media diurna para llamar «soleado» a un día
  gabineteAguaRh: 85, gabineteHumedoRh: 60, gabineteCalorC: 50,
  relojVisitaS: 5, relojUrgenteS: 60,
  clavadaFilas: 8,                // 4 h con el mismo valor exacto
  ruidoSaltoTa: 3, ruidoSaltos: 6, ruidoVentanaH: 12,   // un frente da 1 o 2 saltos; un sensor con ruido, muchos
  cierreCaida: 0.25,
  estacionTaC: 3, estacionLluviaMm: 5,
  sateliteRango: [0.5, 2], sateliteEscenas: 3,
});

const VARS_CRITICAS = ['WS', 'CO2', 'H2O', 'H', 'LE', 'FC', 'USTAR'];
const VARS_AUX = ['TA', 'RH', 'PA'];
const med = (xs) => { const v = xs.filter((x) => x != null && Number.isFinite(x)).sort((a, b) => a - b); if (!v.length) return null; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
const r1 = (x) => Math.round(x * 10) / 10, r2 = (x) => Math.round(x * 100) / 100;
const ultimas = (filas, horas, ahoraMs) => filas.filter((f) => f.ms > ahoraMs - horas * H && f.ms <= ahoraMs);
const diaLocal = (ms) => new Date(ms - 3 * H).toISOString().slice(0, 10);       // los días de la torre, en hora argentina
const llovio = (filas, ms, horas = 3) => filas.some((f) => f.ms > ms - horas * H && f.ms <= ms && (f.P || 0) > 0);

/** Agrupa por día local: → [{ dia, filas }] (sólo días completos si `completos`). */
export function porDia(filas, { completos = false } = {}) {
  const m = new Map();
  for (const f of filas) { const d = diaLocal(f.ms - 1); if (!m.has(d)) m.set(d, []); m.get(d).push(f); }
  return [...m.entries()].map(([dia, fs]) => ({ dia, filas: fs })).filter((d) => !completos || d.filas.length >= 44);
}

const inclinacion = (f) => (Number.isFinite(f.W_MEAN) && Number.isFinite(f.WS) && f.WS >= UMBRALES_FALLAS.wsMinInclinacion ? Math.atan2(f.W_MEAN, f.WS) * 180 / Math.PI : null);
const mediodia = (f) => { const h = new Date(f.ms - 3 * H).getUTCHours(); return h >= 12 && h <= 17; };

/**
 * La LÍNEA DE BASE de la torre: se calcula con los primeros días sanos después del alta o de cada visita de calibración
 * (el robot la guarda en su memoria; no se recalcula con la falla adentro).
 */
export function lineaDeBase(filas) {
  return {
    inclinacionDeg: med(filas.map(inclinacion)),
    co2Mediodia: med(filas.filter(mediodia).map((f) => f.CO2)),
    cargaMax: med(porDia(filas).map((d) => Math.max(...d.filas.map((f) => f.I_CARGA ?? 0)))),
    desde: filas.length ? new Date(filas[0].ms).toISOString() : null,
  };
}

/** Vapor de la estación en mmol mol-1 (Tetens), para comparar con el H2O del analizador. */
export const h2oDeEstacion = (ta, rh, paKPa) => 1000 * (0.6108 * Math.exp(17.27 * ta / (ta + 237.3)) * rh / 100) / paKPa;

function falla(codigo, severidad, tipo, titulo, queHacer, queLlevar, evidencia) {
  return { codigo, severidad, tipo, titulo, queHacer, queLlevar: queLlevar || null, evidencia };
}

/**
 * Pendiente ROBUSTA de Theil-Sen (V por día): la mediana de las pendientes de todos los pares (revisión n3 v9 de Codex). Una
 * meseta (dos mínimos iguales) o un día de ruido no anulan una caída; un día raro tampoco la inventa.
 */
export function pendienteTheilSen(ys, xs = ys.map((_, i) => i)) {
  // (v10) xs = el DÍA real de cada mínimo (días desde el primero): una ventana faltante no achica la distancia
  const ps = [];
  for (let i = 0; i < ys.length; i++) for (let j = i + 1; j < ys.length; j++) if (xs[j] !== xs[i]) ps.push((ys[j] - ys[i]) / (xs[j] - xs[i]));
  if (!ps.length) return 0;
  ps.sort((a, b) => a - b);
  const m = ps.length >> 1;
  return ps.length % 2 ? ps[m] : (ps[m - 1] + ps[m]) / 2;
}

/**
 * EVALÚA UNA TORRE.
 * entrada = { filas, ahoraMs, ultimoArchivoMs, latido: { recibido, deriva_s, v_bat } | null, base (lineaDeBase), abiertas: [código],
 *             red: { co2Mediodia: n | null }   (la mediana de las OTRAS torres en las mismas 48 h),
 *             estaciones: [{ dia, ta, p }]     (la más cercana, por día local),
 *             satelite: [{ dia, et }]          (ET diaria del satélite en los días de escena, mm) }
 * → { fallas: [...], evaluadas: [codigos que se pudieron mirar], noEvaluadas: [{ codigo, motivo }] (sin las columnas que la evalúan) }
 */
/**
 * COBERTURA VÁLIDA de cada falla (revisión n3 v4 de Codex): las columnas que la definen y el mínimo de mediciones VÁLIDAS
 * (no nulas, finitas) de CADA una en su ventana. Sin eso la falla queda «no evaluada» con su motivo: ni se da por sana ni
 * se cierra si estaba abierta (una detección con lo que sí vino se mantiene: ante la duda, se avisa).
 * El mínimo es 3 salvo que la cuenta pida más (medianas de 6 o 24 h, el día entero para comparar con una estación).
 * Fuera de la tabla, con su propia regla: clavada-<v> (la ventana entera, sin huecos), reloj (un estado: una lectura del
 * latido o del último dato alcanza), cierre-cae (cierreDia exige el 80 % del día), incoherente-satelite (escenas).
 */
export const COBERTURA = Object.freeze({
  'analizador-ciego': { cols: ['SIGNAL_IRGA', 'DIAG_IRGA_FRAC'], min: 3, donde: '2 h' },
  'lente-sucia': { cols: ['SIGNAL_IRGA'], min: 12, donde: '24 h secas' },
  'banderas-analizador': { cols: ['DIAG_IRGA_FRAC'], min: 8, donde: '6 h secas' },
  'deriva-co2': { cols: ['CO2'], min: 3, donde: 'los mediodías de 48 h' },
  'deriva-h2o': { cols: ['H2O', 'TA', 'RH', 'PA'], min: 24, donde: '24 h' },
  'sonico-ciego': { cols: ['DESCARTES_SONIC_FRAC'], min: 3, donde: '2 h' },
  'sonico-descartes': { cols: ['DESCARTES_SONIC_FRAC'], min: 8, donde: '6 h secas' },
  'torre-inclinada': { cols: ['W_MEAN', 'WS'], min: 4, donde: '6 h' },
  'bateria': { cols: ['V_BAT'], min: 12, donde: '24 h' },
  'bateria-baja': { cols: ['V_BAT'], min: 12, donde: '24 h' },
  'carga-solar': { cols: ['I_CARGA'], min: 12, donde: 'el último día de sol' },
  'gabinete-agua': { cols: ['RH_GABINETE'], min: 3, donde: '2 h' },
  'gabinete-humedo': { cols: ['RH_GABINETE'], min: 24, donde: '24 h' },
  'gabinete-calor': { cols: ['T_GABINETE'], min: 24, donde: '24 h' },
  'ruido-TA': { cols: ['TA'], min: 8, donde: 'la ventana de ruido' },   // 6 saltos piden 6 tríos: 8 medias horas
  'incoherente-ta': { cols: ['TA'], min: 40, donde: 'el día de ayer' },
  'pluviometro': { cols: ['P'], min: 40, donde: 'el día de ayer' },
});

/**
 * I2 (revisión n3 v5 de Codex): una ventana que la regla declara CONTINUA («8 medias horas seguidas», «la media hora
 * anterior», tríos para el ruido) exige sellos consecutivos de 30 min. El único helper para eso.
 */
export const MEDIA_HORA = 1800e3;
export const consecutivas = (a, b) => !!(a && b) && b.ms - a.ms === MEDIA_HORA;
export const continua = (fs) => fs.every((f, i) => !i || consecutivas(fs[i - 1], f));

/**
 * RECUPERACION (revisión n3 v7 de Codex): el predicado EXPLÍCITO de cada código para dar por cerrado su incidente, desde la
 * ficha técnica. → true, o el texto de lo que falta. Se pide evidencia POSITIVA de que la condición sana volvió; que la falla
 * deje de detectarse no alcanza nunca.
 */
const MED_COLS = ['FC', 'LE', 'H', 'USTAR', 'WS', 'TA', 'RH', 'CO2', 'H2O'];
const fin = Number.isFinite;
const si = (cond, motivo) => (cond ? true : motivo);
const medDe = (fs, c) => med(fs.map((f) => f[c]));
const comunicacionSana = (x) => {
  if (x.latido && x.latido.error) return 'no se pudo leer el latido';
  if (!ultimas(x.filas, 1, x.ahoraMs).some((f) => MED_COLS.some((c) => fin(f[c])))) return 'sin mediciones válidas en la última hora';
  if (x.latido != null && !(x.latidoMs != null && x.ahoraMs - x.latidoMs <= x.u.latidoVivoH * H)) return 'sin latido en la última hora';
  return true;
};
const bateriaSana = (x) => {
  const v24 = x.u24.map((f) => f.V_BAT).filter(fin);
  if (!fin(x.ult.V_BAT) || x.ult.V_BAT < x.u.bateriaCierreV) return `la última tensión no volvió a ${x.u.bateriaCierreV} V`;
  if (v24.length < 12 || Math.min(...v24) < x.u.bateriaCierreMinV) return `el mínimo de las últimas 24 h no volvió a ${x.u.bateriaCierreMinV} V`;
  return true;
};
const clavadaSana = (v) => (x) => {
  if (!x.ventanaOk) return 'sin 8 medias horas seguidas';
  const xs = x.ventana.map((f) => f[v]);
  if (!xs.every(fin)) return 'la ventana tiene valores faltantes';
  if (v === 'RH' && xs.some((y) => y >= 99.5)) return 'RH saturada';
  return si(xs.some((y) => y !== xs[0]), 'el valor sigue igual');
};
export const RECUPERACION = Object.freeze({
  'callada': comunicacionSana,
  'perdida-datos': comunicacionSana,
  'analizador-ciego': (x) => { const s = medDe(x.u2, 'SIGNAL_IRGA'), d = medDe(x.u2, 'DIAG_IRGA_FRAC');
    return si(x.u2.length >= 3 && !llovio(x.filas, x.ahoraMs, 3) && s != null && s >= x.u.senalCiegoPct && d != null && d <= x.u.diagIrgaUrgente, 'señal o banderas del analizador sin volver en 2 h secas'); },
  'lente-sucia': (x) => { const s = medDe(x.secas24, 'SIGNAL_IRGA'); return si(x.secas24.length >= 12 && s != null && s >= x.u.senalSuciaPct, 'la señal en 24 h secas no volvió'); },
  'banderas-analizador': (x) => { const d = medDe(x.secas6, 'DIAG_IRGA_FRAC'); return si(x.secas6.length >= 8 && d != null && d <= x.u.diagIrgaVisita, 'las banderas en 6 h secas no bajaron'); },
  'deriva-co2': (x) => si(x.co2Hoy != null && x.base.co2Mediodia != null && x.red.co2Mediodia != null && (Math.abs(x.co2Hoy - x.base.co2Mediodia) <= x.u.derivaCo2Ppm || Math.abs(x.co2Hoy - x.red.co2Mediodia) <= x.u.derivaCo2Ppm), 'el CO₂ de mediodía no volvió a su base ni a la red'),
  'deriva-h2o': (x) => { const rel = x.est24.length >= 24 ? med(x.est24.map((f) => (f.H2O - h2oDeEstacion(f.TA, f.RH, f.PA)) / h2oDeEstacion(f.TA, f.RH, f.PA))) : null;
    return si(rel != null && Math.abs(rel) * 100 <= x.u.derivaH2oPct, 'el H₂O no volvió al del termohigrómetro'); },
  'sonico-ciego': (x) => { const d = medDe(x.u2, 'DESCARTES_SONIC_FRAC'); return si(x.u2.length >= 3 && !llovio(x.filas, x.ahoraMs, 3) && d != null && d <= x.u.sonicoUrgente, 'los descartes del sónico en 2 h secas no bajaron'); },
  'sonico-descartes': (x) => { const d = medDe(x.secasS, 'DESCARTES_SONIC_FRAC'); return si(x.secasS.length >= 8 && d != null && d <= x.u.sonicoVisita, 'los descartes del sónico en 6 h secas no bajaron'); },
  'torre-inclinada': (x) => { const is = x.u6.map(inclinacion).filter((y) => y != null), i = med(is);
    return si(is.length >= 4 && i != null && x.base.inclinacionDeg != null && Math.abs(i - x.base.inclinacionDeg) <= x.u.inclinacionDeg, 'el ángulo del viento no volvió al de la base'); },
  'bateria': bateriaSana,
  'bateria-baja': bateriaSana,
  'carga-solar': (x) => si(x.ultS && x.base.cargaMax > 0 && Math.max(...x.ultS.filas.map((f) => (fin(f.I_CARGA) ? f.I_CARGA : 0))) >= x.u.cargaRelativaMin * x.base.cargaMax, 'sin un día de sol con carga normal'),
  'gabinete-agua': (x) => { const r = medDe(x.u2, 'RH_GABINETE'); return si(x.u2.length >= 3 && r != null && r <= x.u.gabineteAguaRh, 'la humedad del gabinete en 2 h no bajó'); },
  'gabinete-humedo': (x) => { const r = medDe(x.u24, 'RH_GABINETE'); return si(x.u24.length >= 24 && r != null && r <= x.u.gabineteHumedoRh, 'la humedad del gabinete en 24 h no bajó'); },
  'gabinete-calor': (x) => { const t = x.u24.map((f) => f.T_GABINETE).filter(fin); return si(t.length >= 24 && Math.max(...t) <= x.u.gabineteCalorC, 'la temperatura del gabinete en 24 h no bajó'); },
  'reloj': (x) => si(x.deriva != null && Math.abs(x.deriva) <= x.u.relojUrgenteS, 'la deriva del reloj no volvió'),
  'reloj-deriva': (x) => si(x.deriva != null && Math.abs(x.deriva) <= x.u.relojVisitaS, 'la deriva del reloj no volvió'),
  ...Object.fromEntries([...VARS_CRITICAS, ...VARS_AUX].map((v) => ['clavada-' + v, clavadaSana(v)])),
  'ruido-TA': (x) => si(x.limpiosMax >= x.u.ruidoSaltos, `sin ${x.u.ruidoSaltos} tríos seguidos de TA sin saltos`),
  'cierre-cae': (x) => { const c = x.cierres, ult = x.completos[x.completos.length - 1];
    return si(c.length >= 2 && ult && c[c.length - 1].dia === ult.dia && c.slice(-2).every((d) => Number.isFinite(d.cierre) && d.cierre >= UMBRALES_QC.cierre[0] && d.cierre <= UMBRALES_QC.cierre[1]), 'los dos últimos días secos no tienen el cierre en la banda normal'); },
  'incoherente-ta': (x) => { const ta = x.ayerD ? med(x.ayerD.filas.map((f) => f.TA)) : null;
    return si(x.est && ta != null && x.est.ta != null && Math.abs(ta - x.est.ta) <= x.u.estacionTaC, 'la TA de ayer no coincide con la estación (o no hay estación)'); },
  'pluviometro': (x) => si(x.ayerD && x.ayerD.filas.some((f) => fin(f.P) && f.P > 0), 'el pluviómetro no registró lluvia desde el aviso'),
  'incoherente-satelite': (x) => { const l = x.escenas[x.escenas.length - 1];
    return si(l && l.torre / l.sat >= x.u.sateliteRango[0] && l.torre / l.sat <= x.u.sateliteRango[1], 'la última escena no coincide con el satélite'); },
});

/** Por qué no se pudo evaluar cada falla cuando NO es por columnas faltantes. */
const MOTIVO_NO_EVAL = {
  'deriva-co2': 'sin línea de base o sin dato de la red', 'torre-inclinada': 'sin línea de base o poco viento',
  'carga-solar': 'sin línea de base o sin día soleado', 'reloj': 'sin dato de deriva del reloj', 'reloj-deriva': 'sin dato de deriva del reloj',
  'incoherente-ta': 'sin día completo o sin estación vecina', 'pluviometro': 'sin día completo o sin estación vecina',
  'incoherente-satelite': 'sin escenas satelitales suficientes', 'cierre-cae': 'menos de 5 días con cierre de balance',
  'bateria': 'menos de 3 días para proyectar', 'bateria-baja': 'menos de 3 días para proyectar',
};

export function evaluarTorre(e, u = UMBRALES_FALLAS) {
  const { filas = [], ahoraMs, base = {}, red = {}, estaciones = [], satelite = [] } = e;
  const abiertas = new Set(e.abiertas || []);      // lo que quedó abierto la vuelta anterior (para la histéresis)
  const fallas = [];
  const latidoMs = e.latido && e.latido.recibido ? Date.parse(e.latido.recibido) : null;
  // revisión n3 v2 de Codex (#37-1): si la ronda pasa `ultimoArchivoMs` (la última medición VÁLIDA), vale aunque sea null
  // («nunca midió en la ventana»): NO se cae a la hora de la última fila, que puede ser un archivo con todo en -9999
  const ultArch = Object.prototype.hasOwnProperty.call(e, 'ultimoArchivoMs') ? e.ultimoArchivoMs : (filas.length ? filas[filas.length - 1].ms : null);
  const sinArchivoH = ultArch == null ? Infinity : (ahoraMs - ultArch) / H;
  const ult = filas[filas.length - 1] || {};

  // ---- 1 · ¿callada? primero, comunicación o físico ----
  if (sinArchivoH > u.calladaH) {
    const latidoVivo = latidoMs != null && ahoraMs - latidoMs <= u.latidoVivoH * H;
    const ev = [`${Number.isFinite(sinArchivoH) ? r1(sinArchivoH) + ' h' : 'nunca'} sin archivo nuevo`];
    if (latidoVivo) {
      fallas.push(falla('perdida-datos', 'urgente', 'fisico', 'pérdida de datos en curso: la torre se comunica pero no manda mediciones',
        'mirar el datalogger y los sensores (la comunicación anda)', 'notebook con el cable de consola, fusibles de repuesto', [...ev, 'latido de hace ' + r1((ahoraMs - latidoMs) / 60e3) + ' min']));
    } else {
      const v = ult.V_BAT, rh = ult.RH_GABINETE;
      const proy = proyeccionBateria(filas, u);
      if ((v != null && v < u.bateriaUrgenteV) || (proy.dias != null && proy.dias < 1)) {
        fallas.push(falla('callada', 'urgente', 'fisico', 'torre apagada: se quedó sin batería', 'ir a la torre: cargar o cambiar la batería y revisar el panel y el regulador',
          'batería de 12 V cargada, multímetro, regulador de repuesto', [...ev, `última batería ${v} V`]));
      } else if (rh != null && rh > u.gabineteAguaRh) {
        fallas.push(falla('callada', 'urgente', 'fisico', 'torre callada con agua en el gabinete', 'ir a la torre: secar el gabinete y revisar el datalogger y el módem',
          'desecante, sellador, módem de repuesto', [...ev, `última humedad del gabinete ${rh} %`]));
      } else if (sinArchivoH > u.comunicacionMaxH) {
        fallas.push(falla('callada', 'urgente', 'fisico', `sin comunicación hace más de ${u.comunicacionMaxH} h`, 'ir a ver el módem y la antena (los datos siguen guardados en la torre)',
          'SIM de repuesto, módem, fuente del módem', [...ev, 'la batería y el gabinete estaban bien en el último dato: es la comunicación']));
      } else {
        fallas.push(falla('callada', 'comunicacion', 'comunicacion', 'torre callada: comunicación (4G)', 'nada: la torre guarda los datos y, cuando vuelve, el receptor le pide lo atrasado',
          null, [...ev, 'la batería y el gabinete estaban bien en el último dato']));
      }
    }
    // revisión n3 v2 de Codex (#38-2): callada, NADA físico se pudo mirar: todo va a «no evaluadas» (el resumen lo dice)
    // I1 (revisión n3 v6 de Codex): pasar de un estado de comunicación al otro (perdida-datos ↔ callada) NO es recuperación:
    // sólo el código detectado figura evaluado; el otro, si estaba abierto, sigue abierto hasta que lleguen mediciones y latido
    const detectado = fallas[0].codigo, otro = detectado === 'callada' ? 'perdida-datos' : 'callada';
    return { fallas, evaluadas: [detectado], callada: true, incluidas: [],
      noEvaluadas: CODIGOS.filter((c) => c !== detectado).map((codigo) => ({ codigo, motivo: codigo === otro ? 'cambio de estado de comunicación: no es recuperación' : 'torre callada: sin mediciones nuevas' })) };
  }

  const u2 = ultimas(filas, 2, ahoraMs), u6 = ultimas(filas, 6, ahoraMs), u24 = ultimas(filas, 24, ahoraMs);
  // I1: llegan mediciones; callada y perdida-datos se dan por recuperadas sólo si además llega el latido (si la torre manda
  // latido; una torre sin latido configurado se recupera con las mediciones)
  const latidoOk = e.latido == null || (latidoMs != null && ahoraMs - latidoMs <= u.latidoVivoH * H);
  const seco2 = !llovio(filas, ahoraMs, 3);
  // lo que en esta vuelta NO se pudo mirar (poco dato, todo con lluvia, sin red): esas claves quedan como estaban, no se cierran
  const noEval = new Set();
  // revisión n3 de Codex, bloqueante 3: si FALTAN LAS COLUMNAS que evalúan una falla (la torre dejó de mandar el diagnóstico),
  // esa falla queda «no evaluada» (ni se abre ni se cierra) y el resumen lo dice. `sinColumnas` = código → columnas que faltan.
  const sinColumnas = new Map();
  const hay1 = (fs, c) => fs.some((f) => f[c] != null && Number.isFinite(f[c]));
  const hay = (fs, ...cols) => cols.some((c) => hay1(fs, c));
  // revisión n3 v4 de Codex: UNA sola regla de cobertura para todas las fallas (tabla COBERTURA). → true si alcanza.
  const validas = (fs, c) => fs.filter((f) => f[c] != null && Number.isFinite(f[c])).length;
  const cubre = (codigo, fs) => {
    const { cols, min, donde } = COBERTURA[codigo];
    const cuenta = cols.map((c) => [c, validas(fs, c)]);
    const cero = cuenta.filter(([, k]) => k === 0).map(([c]) => c), pocas = cuenta.filter(([, k]) => k > 0 && k < min).map(([c]) => c);
    if (fs.length && !cero.length && !pocas.length) return true;
    noEval.add(codigo);
    if (!sinColumnas.has(codigo)) sinColumnas.set(codigo, !fs.length ? `sin datos en ${donde}` : cero.length ? 'faltan las columnas ' + cero.join(' y ') : `menos de ${min} mediciones válidas de ${pocas.join(' y ')} en ${donde}`);
    return false;
  };
  const secas24 = u24.filter((f) => !llovio(filas, f.ms, 3)), secas6 = u6.filter((f) => !llovio(filas, f.ms, 3));

  // ---- 2 · analizador de gases ----
  // I1 (revisión n3 v5 de Codex): un código se cierra sólo si en esta ronda se lo miró y dio AUSENTE. Cuando una falla
  // ESCALA (lente-sucia/banderas → analizador-ciego, sonico-descartes → sonico-ciego, bateria-baja → bateria,
  // gabinete-humedo → gabinete-agua, reloj-deriva → reloj), el código menor se mira IGUAL (nada de `else if`): si sigue
  // presente y estaba abierto, sigue abierto; si sigue presente y no estaba abierto, queda «incluido» en el mayor (no se
  // abre aparte, y no figura como evaluado-ausente). Sólo un menor que dio ausente se puede cerrar.
  const subsumidas = new Set();
  const pushMenor = (mayor, f) => { if (!fallas.some((x) => x.codigo === mayor) || abiertas.has(f.codigo)) fallas.push(f); else subsumidas.add(f.codigo); };
  cubre('analizador-ciego', u2); cubre('lente-sucia', secas24); cubre('banderas-analizador', secas6);
  const senal2 = med(u2.map((f) => f.SIGNAL_IRGA));
  const diag2 = med(u2.map((f) => f.DIAG_IRGA_FRAC));
  if (u2.length >= 3 && seco2 && ((senal2 != null && senal2 < u.senalCiegoPct) || (diag2 != null && diag2 > u.diagIrgaUrgente)))
    fallas.push(falla('analizador-ciego', 'urgente', 'fisico', 'analizador de gases ciego', 'limpiar la ventana del analizador; si no vuelve, revisarlo',
      'kit de limpieza de la lente, agua destilada, analizador de repuesto si hay', [`señal ${senal2} % y banderas ${diag2} en 2 h sin lluvia`]));
  {   // (I1: se mira aunque el analizador esté ciego)
    const secas = secas24;
    const senal24 = med(secas.map((f) => f.SIGNAL_IRGA));
    if (secas.length < 12 || senal24 == null) noEval.add('lente-sucia');
    if (secas.length >= 12 && senal24 != null && senal24 < u.senalSuciaPct)
      pushMenor('analizador-ciego', falla('lente-sucia', 'visita', 'fisico', 'lente del analizador sucia (señal baja con tiempo seco)', 'limpiar la ventana del analizador en la próxima visita',
        'kit de limpieza de la lente', [`señal mediana ${senal24} % en 24 h secas`]));
    // (secas6: con lluvia las banderas son normales: no cuentan)
    const diag6 = med(secas6.map((f) => f.DIAG_IRGA_FRAC));
    if (secas6.length < 8 || diag6 == null) noEval.add('banderas-analizador');
    if (secas6.length >= 8 && diag6 != null && diag6 > u.diagIrgaVisita)
      pushMenor('analizador-ciego', falla('banderas-analizador', 'visita', 'fisico', 'banderas de diagnóstico del analizador', 'revisar el analizador (bandera de diagnóstico prendida)', 'notebook con el programa del analizador', [`${r2(diag6 * 100)} % de muestras con bandera en 6 h`]));
  }
  // deriva del cero: contra su línea de base Y contra la red (las dos; con una sola no se sabe quién se corrió)
  const mediodias48 = ultimas(filas, 48, ahoraMs).filter(mediodia);
  const co2Hoy = med(mediodias48.map((f) => f.CO2));
  cubre('deriva-co2', mediodias48);
  if (co2Hoy == null || base.co2Mediodia == null || red.co2Mediodia == null) noEval.add('deriva-co2');
  else {
    const dBase = co2Hoy - base.co2Mediodia, dRed = co2Hoy - red.co2Mediodia;
    if (Math.abs(dBase) > u.derivaCo2Ppm && Math.abs(dRed) > u.derivaCo2Ppm && Math.sign(dBase) === Math.sign(dRed))
      fallas.push(falla('deriva-co2', 'visita', 'fisico', 'deriva del cero de CO₂ del analizador', 'recalibrar cero y span de CO₂ en la próxima visita',
        'gas cero, gas patrón de CO₂, notebook', [`CO₂ de mediodía ${r1(dBase)} ppm contra su base y ${r1(dRed)} ppm contra la red (48 h)`]));
  }
  const est24 = u24.filter((f) => [f.H2O, f.TA, f.RH, f.PA].every(Number.isFinite));
  cubre('deriva-h2o', u24);
  if (est24.length < 24) noEval.add('deriva-h2o');
  else {
    const rel = med(est24.map((f) => (f.H2O - h2oDeEstacion(f.TA, f.RH, f.PA)) / h2oDeEstacion(f.TA, f.RH, f.PA)));
    if (rel != null && Math.abs(rel) * 100 > u.derivaH2oPct)
      fallas.push(falla('deriva-h2o', 'visita', 'fisico', 'deriva del cero de H₂O del analizador', 'recalibrar cero y span de H₂O en la próxima visita', 'gas cero, generador de punto de rocío o patrón', [`H₂O ${r1(rel * 100)} % contra el termohigrómetro (24 h)`]));
  }

  // ---- 3 · sónico ----
  const secasS = u6.filter((f) => !llovio(filas, f.ms, 3));
  if (secasS.length < 8) noEval.add('sonico-descartes');
  if (!(u2.length >= 3 && seco2)) noEval.add('sonico-ciego');
  const son2 = med(u2.map((f) => f.DESCARTES_SONIC_FRAC)), son6 = med(secasS.map((f) => f.DESCARTES_SONIC_FRAC));
  cubre('sonico-ciego', u2); cubre('sonico-descartes', secasS);
  if (son6 == null) noEval.add('sonico-descartes');
  cubre('torre-inclinada', u6);
  if (u2.length >= 3 && seco2 && son2 != null && son2 > u.sonicoUrgente)
    fallas.push(falla('sonico-ciego', 'urgente', 'fisico', 'anemómetro sónico sin datos válidos', 'revisar el sónico (transductores, cable)', 'sónico de repuesto o cable', [`${r1(son2 * 100)} % de muestras descartadas en 2 h sin lluvia`]));
  if (secasS.length >= 8 && son6 != null && son6 > u.sonicoVisita)
    pushMenor('sonico-ciego', falla('sonico-descartes', 'visita', 'fisico', 'el sónico descarta muestras', 'revisar el sónico y limpiar los transductores en la próxima visita', 'paño, agua destilada', [`${r1(son6 * 100)} % descartadas en 6 h`]));
  const incl = med(u6.map(inclinacion));
  if (incl == null || base.inclinacionDeg == null || u6.filter((f) => inclinacion(f) != null).length < 4) noEval.add('torre-inclinada');
  if (incl != null && base.inclinacionDeg != null && u6.filter((f) => inclinacion(f) != null).length >= 4 && Math.abs(incl - base.inclinacionDeg) > u.inclinacionDeg)
    fallas.push(falla('torre-inclinada', 'urgente', 'fisico', 'torre inclinada o el sónico se movió (el viento vertical medio no da lo de siempre)', 'ir a enderezar la torre o el brazo del sónico y nivelarlo',
      'nivel, llaves, tensores', [`ángulo medio ${r2(incl)}° contra ${r2(base.inclinacionDeg)}° de la línea de base`]));

  // ---- 4 · energía ----
  // si la carga solar ANDA (cargó normal el último día de sol, o está cargando ahora), la batería se está recuperando: la
  // proyección no vale (evita el ida y vuelta del aviso justo después del arreglo). El piso absoluto de tensión vale siempre.
  // I3 (revisión n3 v5 de Codex): la recuperación que anula la proyección tiene que ser POSTERIOR a la caída que se proyecta
  // (carga normal medida después del último mínimo de tensión); un máximo de carga de antes no dice que se esté recuperando
  const proyCruda = proyeccionBateria(filas, u);
  const cargaNormal = (f) => Number.isFinite(f.I_CARGA) && f.I_CARGA >= u.cargaRelativaMin * base.cargaMax;
  const diasSol = porDia(ultimas(filas, 72, ahoraMs)).filter((d) => { const dd = d.filas.filter((f) => (f.SW_IN || 0) > 50); return dd.length >= 12 && med(dd.map((f) => f.SW_IN)) > u.diaSoleadoSw; });
  const ultSol = diasSol[diasSol.length - 1];
  // I3 (v8): la carga anula la proyección sólo si además la tensión se RECUPERÓ, con el MISMO predicado que cierra el incidente
  // (RECUPERACION.bateria), haya o no incidente abierto: una carga breve con la batería todavía cayendo no impide el primer aviso
  const mins = proyCruda.minimos;
  const tensionRecupera = bateriaSana({ u, ult, u24 }) === true;
  const cargaPosterior = base.cargaMax > 0 && proyCruda.msUltimoMinimo != null && filas.some((f) => f.ms > proyCruda.msUltimoMinimo && f.ms <= ahoraMs && cargaNormal(f));
  const cargaSana = tensionRecupera && cargaPosterior;
  const proy = cargaSana ? { dias: null, minimos: proyCruda.minimos, msUltimoMinimo: proyCruda.msUltimoMinimo } : proyCruda;
  // (v8) la VISITA («viene bajando») sigue anulándose con la carga posterior al mínimo: con carga normal no es para ir; lo que
  // exige la tensión recuperada es la URGENCIA (el primer aviso y su cierre)
  const proyVisita = cargaPosterior ? { dias: null, minimos: proyCruda.minimos } : { dias: proyCruda.diasVentana, minimos: proyCruda.minimos };   // (v10) la visita, con la pendiente de toda la ventana
  const diasUrgente = abiertas.has('bateria') ? u.bateriaCierreDias : u.bateriaUrgenteDias;
  // la batería se evalúa (y se puede CERRAR) sólo con V_BAT en el ÚLTIMO dato y datos para proyectar (3 ventanas de 24 h)
  cubre('bateria', u24); cubre('bateria-baja', u24);
  // (propiedades v6: un NaN en el último dato no es una tensión)
  if (!Number.isFinite(ult.V_BAT)) for (const c of ['bateria', 'bateria-baja']) if (!sinColumnas.has(c)) { noEval.add(c); sinColumnas.set(c, 'falta V_BAT en el último dato'); }
  if (proyCruda.motivo) for (const c of ['bateria', 'bateria-baja']) { noEval.add(c); if (!sinColumnas.has(c) && proyCruda.motivo) sinColumnas.set(c, proyCruda.motivo); }
  if ((ult.V_BAT != null && ult.V_BAT < u.bateriaUrgenteV) || (proy.dias != null && proy.dias < diasUrgente))
    fallas.push(falla('bateria', 'urgente', 'fisico', 'batería camino a apagarse', 'ir antes del apagado: batería, panel, regulador', 'batería de 12 V cargada, multímetro, regulador de repuesto',
      [`batería ${ult.V_BAT} V; mínimos diarios ${proy.minimos.map(r2).join(' → ')} V; ${proy.dias != null ? 'se apaga en ~' + r1(proy.dias) + ' días' : 'ya por debajo de ' + u.bateriaUrgenteV + ' V'}`]));
  // la visita sólo si hubo SOL y aun así baja (si baja por una semana nublada es el clima: avisa recién si va al corte)
  if (proyVisita.dias != null && proyVisita.dias < u.bateriaVisitaDias && conSol(filas, ahoraMs, u))
    pushMenor('bateria', falla('bateria-baja', 'visita', 'fisico', 'la batería viene bajando', 'revisar batería y carga en la próxima visita', 'multímetro', [`mínimos diarios ${proyVisita.minimos.map(r2).join(' → ')} V; ~${r1(proyVisita.dias)} días al corte`]));
  const dias = porDia(ultimas(filas, 72, ahoraMs));
  const soleados = dias.filter((d) => { const dia = d.filas.filter((f) => (f.SW_IN || 0) > 50); return dia.length >= 12 && med(dia.map((f) => f.SW_IN)) > u.diaSoleadoSw; });
  const ultS = soleados[soleados.length - 1];
  if (ultS) cubre('carga-solar', ultS.filas);
  if (!(base.cargaMax > 0 && soleados.length) || sinColumnas.has('carga-solar')) noEval.add('carga-solar');
  else {
    const cmax = Math.max(...ultS.filas.map((f) => f.I_CARGA ?? 0));
    if (cmax < u.cargaRelativaMin * base.cargaMax)
      fallas.push(falla('carga-solar', 'visita', 'fisico', 'la carga solar no anda (día de sol sin carga)', 'limpiar el panel y revisar el regulador y los cables', 'paño, multímetro, fusibles', [`carga máxima ${r2(cmax)} A el ${ultS.dia} (base ${r2(base.cargaMax)} A)`]));
  }

  // ---- 5 · gabinete ----
  const rh2 = med(u2.map((f) => f.RH_GABINETE)), rh24 = med(u24.map((f) => f.RH_GABINETE));
  const t24 = Math.max(...u24.map((f) => f.T_GABINETE ?? -99));
  cubre('gabinete-agua', u2); cubre('gabinete-humedo', u24); cubre('gabinete-calor', u24);
  if (!(u2.length >= 3)) noEval.add('gabinete-agua');
  if (!(u24.length >= 24)) noEval.add('gabinete-humedo');
  if (u2.length >= 3 && rh2 != null && rh2 > u.gabineteAguaRh)
    fallas.push(falla('gabinete-agua', 'urgente', 'fisico', 'agua o condensación en el gabinete', 'ir a secar el gabinete, revisar la junta y los pasacables', 'desecante, sellador, pasacables', [`humedad interna ${rh2} % en 2 h`]));
  if (u24.length >= 24 && rh24 != null && rh24 > u.gabineteHumedoRh)
    pushMenor('gabinete-agua', falla('gabinete-humedo', 'visita', 'fisico', 'gabinete húmedo', 'cambiar el desecante en la próxima visita', 'desecante', [`humedad interna mediana ${rh24} % en 24 h`]));
  if (u24.length && t24 > u.gabineteCalorC)
    fallas.push(falla('gabinete-calor', 'visita', 'fisico', 'gabinete muy caliente', 'revisar la ventilación y la sombra del gabinete', null, [`máxima interna ${t24} °C`]));

  // ---- 6 · reloj ----
  const derivaCruda = e.latido && Number.isFinite(e.latido.deriva_s) && latidoMs != null && ahoraMs - latidoMs < 6 * H ? e.latido.deriva_s : ult.DERIVA_RELOJ_S;
  const deriva = Number.isFinite(derivaCruda) ? derivaCruda : null;      // (propiedades v6: un NaN no es una deriva)
  if (deriva == null) { noEval.add('reloj'); noEval.add('reloj-deriva'); if (!hay(u2, 'DERIVA_RELOJ_S')) { sinColumnas.set('reloj', 'falta la columna DERIVA_RELOJ_S'); sinColumnas.set('reloj-deriva', 'falta la columna DERIVA_RELOJ_S'); } }
  if (deriva != null && Math.abs(deriva) > u.relojUrgenteS)
    fallas.push(falla('reloj', 'urgente', 'fisico', 'el reloj de la torre está corrido', 'sincronizar el reloj (GPS/NTP) ya: las medias horas dejan de coincidir', 'notebook, antena GPS', [`deriva ${r1(deriva)} s`]));
  if (deriva != null && Math.abs(deriva) > u.relojVisitaS)
    pushMenor('reloj', falla('reloj-deriva', 'visita', 'fisico', 'el reloj de la torre se va corriendo', 'revisar la sincronización (GPS/NTP) en la próxima visita', 'antena GPS', [`deriva ${r1(deriva)} s`]));

  // ---- 7 · datos ----
  const ventana = filas.slice(-u.clavadaFilas);
  const ventanaLlena = ventana.length === u.clavadaFilas && ventana[0].ms > ahoraMs - (u.clavadaFilas / 2 + 1) * H;
  const ventanaOk = ventanaLlena && continua(ventana);           // I2: 8 medias horas SEGUIDAS, sin huecos
  if (ventanaLlena && !ventanaOk) for (const v of [...VARS_CRITICAS, ...VARS_AUX]) sinColumnas.set('clavada-' + v, 'hueco en la ventana de 4 h');
  for (const v of [...VARS_CRITICAS, ...VARS_AUX]) {
    // sin la ventana entera, o con algún hueco de esa variable, no se puede decir que está (o que dejó de estar) clavada
    if (!ventanaOk || ventana.some((f) => !Number.isFinite(f[v]))) { noEval.add('clavada-' + v);   // (un NaN no es un valor: propiedades v5)
      if (ventanaOk && !hay(ventana, v)) sinColumnas.set('clavada-' + v, 'falta la columna ' + v); }
  }
  if (ventanaOk) {
    for (const v of [...VARS_CRITICAS, ...VARS_AUX]) {
      const xs = ventana.map((f) => f[v]);
      // saturado (niebla, rocío): es físico, no un sensor clavado; pero tampoco prueba que NO lo esté (I1): no evaluada
      if (v === 'RH' && xs[0] >= 99.5) { noEval.add('clavada-RH'); sinColumnas.set('clavada-RH', 'RH saturada (niebla o rocío): no se puede saber'); continue; }
      if (xs.every(Number.isFinite) && xs.every((x) => x === xs[0])) {
        const crit = VARS_CRITICAS.includes(v);
        fallas.push(falla(`clavada-${v}`, crit ? 'urgente' : 'visita', 'datos', `${v} clavada en ${xs[0]} hace ${u.clavadaFilas / 2} h`,
          crit ? 'pérdida de datos en curso: revisar el sensor de ' + v : 'revisar el sensor de ' + v + ' en la próxima visita', 'sensor de repuesto si hay', [`${u.clavadaFilas} medias horas seguidas con ${xs[0]}`]));
      }
    }
  }
  let saltos = 0;
  const uR = ultimas(filas, u.ruidoVentanaH, ahoraMs);
  let trios = 0, racha = 0;              // I2 (v6): los tríos tienen que ser seguidos en UN segmento sin huecos
  let saltosSeg = 0, limpios = 0, limpiosMax = 0;   // (v7) la DETECCIÓN también cuenta por segmento; los tríos SIN salto seguidos, para la recuperación
  for (let i = 1; i < uR.length - 1; i++) {
    const [a, b, c] = [uR[i - 1].TA, uR[i].TA, uR[i + 1].TA];
    if (!consecutivas(uR[i - 1], uR[i]) || !consecutivas(uR[i], uR[i + 1]) || ![a, b, c].every(Number.isFinite)) { racha = 0; saltosSeg = 0; limpios = 0; continue; }
    racha++; trios = Math.max(trios, racha);
    if (Math.abs(b - (a + c) / 2) > u.ruidoSaltoTa) { saltosSeg++; saltos = Math.max(saltos, saltosSeg); limpios = 0; }
    else { limpios++; limpiosMax = Math.max(limpiosMax, limpios); }
  }
  if (cubre('ruido-TA', uR) && trios < u.ruidoSaltos) { noEval.add('ruido-TA'); sinColumnas.set('ruido-TA', `menos de ${u.ruidoSaltos} tríos seguidos de TA en ${u.ruidoVentanaH} h`); }
  if (saltos >= u.ruidoSaltos) fallas.push(falla('ruido-TA', 'visita', 'datos', 'la temperatura del aire salta (ruido)', 'revisar el termohigrómetro y su cable', 'sensor de repuesto', [`${saltos} saltos de más de ${u.ruidoSaltoTa} °C en ${u.ruidoVentanaH} h`]));
  // el cierre del balance que cae de golpe (ayer contra la mediana de los días anteriores)
  // (propiedades v7) un día está completo con 44 medias horas CON MEDICIÓN: las filas de sólo lluvia no lo completan (sí suman su P)
  const completos = porDia(filas).filter((d) => d.dia < diaLocal(ahoraMs) && d.filas.filter((f) => MED_COLS.some((c) => Number.isFinite(f[c]))).length >= 44);
  // sólo días SECOS (con lluvia el LE de camino abierto y el almacenaje mueven el cierre) y DOS días seguidos abajo
  const cierres = completos.map((d) => ({ dia: d.dia, lluvia: d.filas.reduce((s, f) => s + (f.P || 0), 0), ...cierreDia(d.filas) })).filter((c) => c.evaluado && c.lluvia < 1);
  if (cierres.length >= 5) {
    const ayer = cierres[cierres.length - 1], anteayer = cierres[cierres.length - 2], antes = med(cierres.slice(-8, -2).map((c) => c.cierre));
    const ayerEsAyer = ayer.dia === completos[completos.length - 1].dia;
    // y que además quede FUERA de la banda normal del QC (una caída que sigue dentro de [0,6; 1,2] no es una falla)
    if (antes != null && ayerEsAyer && antes - ayer.cierre > u.cierreCaida && antes - anteayer.cierre > u.cierreCaida && ayer.cierre < UMBRALES_QC.cierre[0] && anteayer.cierre < UMBRALES_QC.cierre[0])
      fallas.push(falla('cierre-cae', 'visita', 'datos', 'el cierre del balance de energía cayó de golpe', 'revisar el radiómetro neto, las placas de flujo de suelo y el nivel del radiómetro', 'nivel, paño', [`cierre ${ayer.cierre} el ${ayer.dia} contra ${r2(antes)} de los días anteriores`]));
  }
  // incoherencia con la estación más cercana (ayer) y con el satélite (las últimas escenas)
  const ayerD = completos[completos.length - 1];
  const est = ayerD && estaciones.find((x) => x.dia === ayerD.dia);
  if (ayerD && est) {
    const ta = med(ayerD.filas.map((f) => f.TA)), p = ayerD.filas.reduce((s, f) => s + (f.P || 0), 0);
    if (ta != null && est.ta != null && Math.abs(ta - est.ta) > u.estacionTaC)
      fallas.push(falla('incoherente-ta', 'visita', 'datos', 'la temperatura no coincide con la estación más cercana', 'revisar el termohigrómetro (y su protector)', 'sensor de repuesto', [`${r1(ta)} °C contra ${r1(est.ta)} °C de la estación el ${ayerD.dia}`]));
    if (est.p != null && est.p > u.estacionLluviaMm && p === 0 && hay(ayerD.filas, 'P'))
      fallas.push(falla('pluviometro', 'visita', 'datos', 'la torre no registró lluvia y la estación sí', 'destapar y revisar el pluviómetro', null, [`estación ${r1(est.p)} mm, torre 0 mm el ${ayerD.dia}`]));
  }
  const escenas = satelite.map((s) => { const d = completos.find((x) => x.dia === s.dia); if (!d) return null; const val = d.filas.filter((f) => Number.isFinite(f.LE)); if (val.length < 44) return null;   // I4: un LE faltante nunca cuenta como cero
    const le = val.reduce((a, f) => a + f.LE * 1800, 0) * 48 / val.length; return { dia: s.dia, torre: le / 2.45e6, sat: s.et }; }).filter((x) => x && x.sat > 0.5).slice(-u.sateliteEscenas);
  if (escenas.length === u.sateliteEscenas && escenas.every((x) => x.torre / x.sat < u.sateliteRango[0] || x.torre / x.sat > u.sateliteRango[1]))
    fallas.push(falla('incoherente-satelite', 'visita', 'datos', 'la ET de la torre no coincide con la del satélite', 'revisar el analizador y el sónico (y la huella de la torre)', null, escenas.map((x) => `${x.dia}: torre ${r1(x.torre)} mm, satélite ${r1(x.sat)} mm`)));

  if (!(u2.length >= 3 && seco2)) noEval.add('analizador-ciego');
  if (cierres.length < 5) noEval.add('cierre-cae');
  // I1 (v6): si el último día completo fue lluvioso (o sin cierre medible), no hay evidencia del cierre reciente: no evaluada
  if (!completos.length || !cierres.length || cierres[cierres.length - 1].dia !== completos[completos.length - 1].dia) {
    noEval.add('cierre-cae'); sinColumnas.set('cierre-cae', 'el último día completo fue lluvioso o sin cierre medible: no hay evidencia');
  }
  if (!(ayerD && est)) { noEval.add('incoherente-ta'); noEval.add('pluviometro'); }
  else {
    if (!cubre('incoherente-ta', ayerD.filas) || est.ta == null) noEval.add('incoherente-ta');
    if (!cubre('pluviometro', ayerD.filas) || est.p == null) noEval.add('pluviometro');
  }
  if (escenas.length < u.sateliteEscenas) noEval.add('incoherente-satelite');
  if (!latidoOk) for (const c of ['callada', 'perdida-datos']) { noEval.add(c); sinColumnas.set(c, e.latido && e.latido.error ? 'no se pudo leer el latido: no se da por recuperada' : 'llegan mediciones pero no el latido: no se da por recuperada'); }
  // ---- RECUPERACIÓN (revisión n3 v7 de Codex): «no se detecta» NUNCA alcanza para cerrar ----
  // Un código figura en `evaluadas` (y así el robot puede cerrar su incidente) sólo si está DETECTADO (sigue abierto) o si
  // da verdadero su predicado EXPLÍCITO de recuperación (tabla RECUPERACION). Si no: abierto, queda abierto con su motivo;
  // no abierto, no se informa como evaluado (no hay nada que cerrar). Vale aunque la memoria de abiertas se haya perdido.
  const detectados = new Set(fallas.map((f) => f.codigo));
  const x = { u, filas, ult, ahoraMs, latido: e.latido, latidoMs, u2, u6, u24, secas24, secas6, secasS, base, red, co2Hoy, est24, mins, ultS, deriva,
    ventana, ventanaOk, trios, limpiosMax, completos, cierres, ayerD, est, escenas };
  const recuperadas = new Set();
  for (const c of CODIGOS) {
    if (noEval.has(c) || subsumidas.has(c) || detectados.has(c)) continue;
    const r = RECUPERACION[c](x);
    if (r === true) recuperadas.add(c);
    else if (abiertas.has(c)) { noEval.add(c); sinColumnas.set(c, 'sin recuperación demostrada: ' + r); }
  }
  const evaluadas = CODIGOS.filter((c) => (detectados.has(c) && !noEval.has(c) && !subsumidas.has(c)) || recuperadas.has(c));
  // una falla sin sus columnas NO se informa como abierta ni como cerrada: queda como estaba, y el resumen lo dice
  // una falla DETECTADA (con lo que sí vino) queda abierta; las demás sin sus columnas: ni se abren ni se cierran, y se dicen
  const abiertasAhora = new Set(fallas.map((f) => f.codigo));
  // revisión n3 v3 de Codex (#38): TODO lo que no se pudo evaluar sale con su motivo (columnas, datos insuficientes, sin base,
  // sin datos externos), no sólo lo de columnas faltantes: así el resumen nunca da tranquilidad sobre lo que no miró
  // (v8) las abiertas que siguen abiertas sin estar en `fallas` (sin recuperación demostrada o sin poder mirarlas): el resumen
  // las dice como «sigue abierta», nunca «nada urgente»
  const retenidas = [...abiertas].filter((c) => CODIGOS.includes(c) && !detectados.has(c) && !evaluadas.includes(c) && !subsumidas.has(c))
    .map((codigo) => ({ codigo, motivo: sinColumnas.get(codigo) || MOTIVO_NO_EVAL[codigo] || 'no se pudo mirar' }));
  return { fallas, evaluadas, retenidas, incluidas: [...subsumidas], noEvaluadas: CODIGOS.filter((c) => noEval.has(c) && !abiertasAhora.has(c) && !subsumidas.has(c)).map((codigo) => ({ codigo, motivo: sinColumnas.get(codigo) || MOTIVO_NO_EVAL[codigo] || 'datos insuficientes en la ventana' })) };
}

const conSol = (filas, ahoraMs, u) => porDia(ultimas(filas, 72, ahoraMs)).some((d) => { const dia = d.filas.filter((f) => (f.SW_IN || 0) > 50); return dia.length >= 12 && med(dia.map((f) => f.SW_IN)) > u.diaSoleadoSw; });

/**
 * La batería: los mínimos de las últimas ventanas MÓVILES de 24 h (no días de calendario: así no salta a la medianoche) y en
 * cuántos días llega al corte, si viene bajando.
 */
export function proyeccionBateria(filas, u = UMBRALES_FALLAS) {
  const fin = filas.length ? filas[filas.length - 1].ms : 0;
  const minimos = [], xs = [];
  let msUltimoMinimo = null;                      // cuándo fue el mínimo de la última ventana (para I3)
  for (let k = 4; k >= 0; k--) {
    const fs = filas.filter((f) => f.ms > fin - (k + 1) * DIA && f.ms <= fin - k * DIA && Number.isFinite(f.V_BAT));
    if (fs.length >= 12) {
      const m = Math.min(...fs.map((f) => f.V_BAT));
      minimos.push(m); xs.push(4 - k);           // (v10) el día REAL de la ventana (0 = la más vieja de las 5)
    }
  }
  // (v11) el PUNTO DE PARTIDA es el mínimo de TODAS las lecturas válidas de V_BAT de las últimas 24 h, aunque esa ventana
  // esté incompleta (≥ 1 lectura): la pendiente sale sólo de ventanas completas, pero nunca se proyecta desde un mínimo viejo
  const recientes = filas.filter((f) => f.ms > fin - DIA && f.ms <= fin && Number.isFinite(f.V_BAT));
  const partida = recientes.length ? Math.min(...recientes.map((f) => f.V_BAT)) : null;
  if (partida != null) msUltimoMinimo = recientes.filter((f) => f.V_BAT === partida).pop().ms;
  const nada = { dias: null, diasVentana: null, minimos, xs, partida, msUltimoMinimo, pendientes: {} };
  if (partida == null) return { ...nada, motivo: 'sin lecturas de V_BAT en las últimas 24 h: no hay desde dónde proyectar' };
  // (v10) con menos de 3 días válidos la proyección queda NO EVALUADA, con su motivo (nunca un null silencioso)
  if (minimos.length < 3) return { ...nada, motivo: `menos de 3 días con V_BAT en las últimas 5 ventanas de 24 h (${minimos.length})` };
  const alCorte = (m) => (m <= u.bateriaPendienteVdia ? Math.max(0, (partida - u.bateriaCorteV) / -m) : null);
  // (v9/v10) 1) la pendiente de Theil-Sen de TODA la ventana, con el día real de cada mínimo (umbral −0,1 V/día)
  const mVentana = pendienteTheilSen(minimos, xs);
  // (v10) 2) la de los ÚLTIMOS 3 días válidos CONSECUTIVOS (una caída que se acelera tras una meseta), mismo umbral; sólo
  // cuenta para la URGENCIA (llegar al corte en < 3 días): para la visita, la estación de invierno ya da −0,105 V/día en 3 días
  const n = minimos.length, consec = n >= 3 && xs[n - 1] - xs[n - 3] === 2;
  const mReciente = consec ? pendienteTheilSen(minimos.slice(-3), xs.slice(-3)) : null;
  const dV = alCorte(mVentana), dR = mReciente != null ? alCorte(mReciente) : null;
  const dRUrg = dR != null && dR < u.bateriaUrgenteDias ? dR : null;
  const dias = [dV, dRUrg].filter((d) => d != null).reduce((a, b) => Math.min(a, b), Infinity);
  return { dias: Number.isFinite(dias) ? dias : null, diasVentana: dV, minimos, xs, partida, msUltimoMinimo, pendientes: { ventana: mVentana, reciente: mReciente } };
}

export const CODIGOS = Object.freeze(['callada', 'perdida-datos', 'analizador-ciego', 'lente-sucia', 'banderas-analizador', 'deriva-co2', 'deriva-h2o', 'sonico-ciego', 'sonico-descartes',
  'torre-inclinada', 'bateria', 'bateria-baja', 'carga-solar', 'gabinete-agua', 'gabinete-humedo', 'gabinete-calor', 'reloj', 'reloj-deriva',
  ...VARS_CRITICAS.map((v) => 'clavada-' + v), ...VARS_AUX.map((v) => 'clavada-' + v), 'ruido-TA', 'cierre-cae', 'incoherente-ta', 'pluviometro', 'incoherente-satelite']);
