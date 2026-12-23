// HN AGRO · conae-sondas · LO PURO: la tabla de la red de sondas de la CONAE → sensores normalizados, con el QC. Sin red ni R2.
// Fuente: Red Telemétrica de Medición de Humedad y Temperatura del Suelo – SAOCOM – ©CONAE (datos públicos; siempre se cita
// «CONAE»). La API pública `/api/tabla_mediciones/` da { rows: [...] }, una fila por SENSOR (no por sitio) con su última lectura:
//   rid, site_name, depth (cm), status ('Activo' | 'En espera' | 'Inactivo' | 'Desinstalado'), is_installed,
//   fecha_iso ('AAAA-MM-DD HH:MM', UTC: es el mismo instante que la serie de «Info. por Sitio» marca con «+00:00»),
//   temperatura (°C del suelo), humedad (volumétrica, m³/m³), conductividad, lat, lon, rtu_number, serial_number.
//
// EL QC (pedido de local 2026-12-22_2208: «las lecturas imposibles se marcan; nunca se usan»):
//   · temperatura del suelo fuera de [−15, 60] °C → null + marca 'temp_suelo_imposible'. A 5 cm de profundidad en la
//     Argentina el suelo no baja de −15 °C ni pasa de 60 °C; el sensor (mide permitividad compleja, CE y T: la ficha de
//     ese tipo de sonda da −10 a +65 °C de operación) tampoco reporta fuera de eso salvo falla.
//   · humedad volumétrica fuera de [0, 0,6] m³/m³ → null + 'hum_vol_imposible'. Un suelo mineral no pasa de su porosidad
//     (0,40-0,55 en loams y arcillas; 0,6 deja margen para la saturación de un suelo con mucha materia orgánica); un valor
//     negativo es una falla de la sonda. Los dos casos «activos» del 22/12 son −31,7 °C y −0,03.
//   · conductividad fuera de [0, 5] → null + 'ce_imposible' (negativa es falla; > 5 S/m no es un suelo agrícola).
//   · instante: sin forma → 'sin_instante'; más de 15 min DESPUÉS de cuando se leyó la tabla → 'hora_futura' (no se le cree).
//   El valor tal como vino queda en `crudo` (para auditar), NUNCA en el campo que se usa.
//   · Una lectura «útil» es la que tiene instante creíble, NINGUNA variable imposible y al menos una que pasó el QC. La frescura sale SÓLO de
//     las útiles: un sensor que sólo manda imposibles no figura «al día».
// EL ESTADO CONAE (activo / espera / inactivo / desinstalado) es el que publica la CONAE para el sensor: va APARTE de la
// frescura nuestra (cuánto hace que llegó una lectura útil). Un sensor «Activo» puede estar 20 h sin lectura nueva.

export const RANGO = Object.freeze({
  temp_suelo_c: [-15, 60],
  hum_vol: [0, 0.6],
  ce: [0, 5],
});
export const MARCA = Object.freeze({ temp_suelo_c: 'temp_suelo_imposible', hum_vol: 'hum_vol_imposible', ce: 'ce_imposible' });
export const FUTURO_MS = 15 * 60e3;
export const ESTADOS = Object.freeze(['activo', 'espera', 'inactivo', 'desinstalado']);
export const ATRIBUCION = 'Red Telemétrica de Medición de Humedad y Temperatura del Suelo – SAOCOM – ©CONAE';

/** El estado CONAE del sensor, en minúscula y sin espacios. Un estado nuevo → 'otro' (no se adivina). */
export function estadoConae(status, instalado) {
  if (instalado === false) return 'desinstalado';
  const s = String(status ?? '').trim().toLowerCase();
  if (s === 'activo') return 'activo';
  if (s === 'en espera') return 'espera';
  if (s === 'inactivo') return 'inactivo';
  if (s === 'desinstalado') return 'desinstalado';
  return 'otro';
}

/** Un número de la fuente, o null (null nunca es 0; texto, NaN o vacío → null). */
export function numero(x) {
  if (x == null || x === '' || typeof x === 'boolean') return null;
  const n = typeof x === 'number' ? x : Number(String(x).trim().replace(',', '.'));
  return Number.isFinite(n) ? n : null;
}

/** 'AAAA-MM-DD HH:MM[:SS][+00:00]' → ms UTC, o NaN. Sin zona se toma UTC (así lo da la CONAE; ver arriba). */
export function instanteUtc(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]00:?00)?$/.exec(String(s ?? '').trim());
  if (!m) return NaN;
  const [a, mes, d, h, mi, se] = [m[1], m[2], m[3], m[4], m[5], m[6] || '0'].map(Number);
  if (mes < 1 || mes > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 59) return NaN;
  const t = Date.UTC(a, mes - 1, d, h, mi, se);
  // el día tiene que existir en ese mes: Date.UTC normaliza (31/02 → 03/03) y eso daría otro instante
  if (new Date(t).getUTCDate() !== d) return NaN;
  return t;
}

const redondear = (x, d) => (x == null ? null : Math.round(x * 10 ** d) / 10 ** d);
const DECIMALES = { temp_suelo_c: 1, hum_vol: 3, ce: 3 };

/** El QC de UNA lectura { instante (ms), temp_suelo_c, hum_vol, ce } contra `leidoMs`.
 *  → { ...lectura limpia, marcas: [...], crudo: {...}, util: boolean } */
export function controlar(l, leidoMs) {
  const out = { instante: l.instante, temp_suelo_c: null, hum_vol: null, ce: null, marcas: [], crudo: {} };
  for (const k of Object.keys(RANGO)) {
    const v = numero(l[k]);
    if (v == null) { if (l[k] != null && l[k] !== '') { out.marcas.push(MARCA[k]); out.crudo[k] = String(l[k]).slice(0, 20); } continue; }
    const [lo, hi] = RANGO[k];
    if (v < lo || v > hi) { out.marcas.push(MARCA[k]); out.crudo[k] = v; continue; }
    out[k] = redondear(v, DECIMALES[k]);
  }
  let horaOk = Number.isFinite(l.instante);
  if (!horaOk) out.marcas.push('sin_instante');
  else if (Number.isFinite(leidoMs) && l.instante > leidoMs + FUTURO_MS) { out.marcas.push('hora_futura'); horaOk = false; }
  out.marcas = [...new Set(out.marcas)].sort();
  // una lectura con ALGUNA variable imposible no se usa entera: la sonda corrige la humedad con su temperatura, así que una
  // T imposible deja dudosa la humedad de la misma lectura (el caso de −31,7 °C del 22/12, con humedad 0,26)
  const imposible = out.marcas.some((m) => /_imposible$/.test(m));
  // la CE sola no alcanza: la frescura exige humedad o temperatura válidas (revisión n3, igual que el mapa)
  out.util = horaOk && !imposible && (out.temp_suelo_c != null || out.hum_vol != null);
  return out;
}

/** Una fila de la tabla → el sensor normalizado (o null si no tiene rid). */
export function sensorDeFila(f, leidoMs) {
  if (!f || typeof f !== 'object') return null;
  const rid = numero(f.rid);
  if (rid == null || !Number.isInteger(rid) || rid < 0) return null;
  const lat = numero(f.lat), lon = numero(f.lon);
  const coordOk = lat != null && lon != null && lat >= -56 && lat <= -21 && lon >= -74 && lon <= -53;
  const q = controlar({ instante: instanteUtc(f.fecha_iso), temp_suelo_c: f.temperatura, hum_vol: f.humedad, ce: f.conductividad }, leidoMs);
  return {
    rid,
    sitio: String(f.site_name ?? '').trim() || null,     // sólo trim: «Info. por Sitio» lo pide así (sitioDepth.js hace trim)
    prof_cm: numero(f.depth),
    estado: estadoConae(f.status, f.is_installed),
    instalado: f.is_installed !== false,
    lat: coordOk ? lat : null,
    lon: coordOk ? lon : null,
    instante: Number.isFinite(q.instante) ? new Date(q.instante).toISOString() : null,
    temp_suelo_c: q.temp_suelo_c, hum_vol: q.hum_vol, ce: q.ce,
    marcas: q.marcas, crudo: q.crudo, util: q.util,
  };
}

/** El cuerpo de la tabla (texto o objeto) → { sensores, formato: 'ok' | 'no_es_json' | 'formato_cambiado' }. */
export function leerTabla(cuerpo, leidoMs) {
  let j = cuerpo;
  if (typeof cuerpo === 'string' || Buffer.isBuffer(cuerpo)) {
    try { j = JSON.parse(String(cuerpo)); } catch { return { sensores: [], formato: 'no_es_json' }; }
  }
  const filas = j && Array.isArray(j.rows) ? j.rows : null;
  if (!filas || (filas.length && !['rid', 'site_name', 'depth', 'status', 'fecha_iso'].every((k) => k in filas[0]))) {
    return { sensores: [], formato: 'formato_cambiado' };
  }
  // una tabla sin filas no es «ok»: la red tiene 256 sensores; vacía = falla de la fuente (revisión n3 v3)
  if (!filas.length) return { sensores: [], formato: 'tabla_vacia' };
  const sensores = filas.map((f) => sensorDeFila(f, leidoMs)).filter(Boolean);
  return { sensores, formato: 'ok' };
}

/** Los sensores a los que se les pide la serie diaria: los ACTIVOS según la CONAE, con sitio y profundidad. Ordenados. */
export function sensoresParaSerie(sensores) {
  const vistos = new Set();
  return sensores
    .filter((s) => s.estado === 'activo' && s.sitio && s.prof_cm != null)
    .sort((a, b) => a.sitio.localeCompare(b.sitio) || a.prof_cm - b.prof_cm || a.rid - b.rid)
    .filter((s) => { const k = s.sitio + '|' + s.prof_cm; if (vistos.has(k)) return false; vistos.add(k); return true; });
}

/** La serie de «Info. por Sitio» (CSV con encabezado Fecha,Humedad,Temperatura,Conductividad Electrica,…) → lecturas con QC. */
export function leerSerieCsv(texto, leidoMs) {
  const lineas = String(texto ?? '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!lineas.length) return { lecturas: [], formato: 'vacia' };
  const cab = lineas[0].split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
  const iF = cab.indexOf('Fecha'), iH = cab.indexOf('Humedad'), iT = cab.indexOf('Temperatura'), iC = cab.indexOf('Conductividad Electrica');
  if (iF < 0 || (iH < 0 && iT < 0)) return { lecturas: [], formato: 'formato_cambiado' };
  const lecturas = [];
  for (const l of lineas.slice(1)) {
    const c = l.split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
    const q = controlar({ instante: instanteUtc(c[iF]), temp_suelo_c: iT >= 0 ? c[iT] : null, hum_vol: iH >= 0 ? c[iH] : null,
      ce: iC >= 0 ? c[iC] : null }, leidoMs);
    lecturas.push({ instante: Number.isFinite(q.instante) ? new Date(q.instante).toISOString() : null,
      temp_suelo_c: q.temp_suelo_c, hum_vol: q.hum_vol, ce: q.ce, marcas: q.marcas, crudo: q.crudo, util: q.util });
  }
  // encabezado válido y CERO filas de datos: no es una serie recibida (revisión n3 v3)
  if (!lecturas.length) return { lecturas, formato: 'sin_filas' };
  return { lecturas, formato: 'ok' };
}
