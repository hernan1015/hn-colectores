// HN AGRO · torre en vivo · ADAPTADORES: cualquier formato de torre → el formato abierto (lib/formato.mjs). USO INTERNO.
// Regla del maker: el receptor NUNCA exige una marca. Cada torre declara en su configuración (TORRES_CONFIG, sin secretos)
// qué formato manda y, si hace falta, cómo se llaman sus columnas. Un formato nuevo = un adaptador nuevo acá, nada más.
//
//   canonico           → ya viene en el formato abierto: pasa tal cual.
//   csv-4-encabezados  → el ASCII de datalogger con 4 líneas de encabezado (1: datos de la estación, 2: nombres de columna,
//                        3: unidades, 4: tipo de proceso) y la hora entre comillas «AAAA-MM-DD HH:MM:SS» al FIN del período.
//                        Es un formato de texto documentado y muy común; se mapea por nombre de columna.
//   csv-simple         → un CSV con una línea de nombres y una columna de hora; también por mapeo.
//
// Mapeo (por torre): { formato, columnas: { <canónica>: <nombre en el archivo> }, husoH: <horas a sumar para llevar a UTC>,
//                      hora: <nombre de la columna de hora> (csv-simple) }
// Todo adaptador devuelve { ok, nombre, buf } (el resumen canónico) o { ok: false, motivo }.
import { COLUMNAS_RESUMEN, escribirResumen, sello, nombreResumen, MEDIA, MAX_FILAS_RESUMEN } from '../lib/formato.mjs';

// (v14) TOPES antes de partir el texto (sobre los bytes): como mucho MAX_FILAS_RESUMEN filas + los encabezados del formato,
// y líneas de hasta MAX_LINEA_ADAPTADOR bytes (un datalogger con 200 columnas de 40 caracteres son 8 000). Pasado: 422 sin
// reenvío (`definitivo`).
export const MAX_LINEA_ADAPTADOR = 8192;
function topes(buf, encabezados) {
  const max = MAX_FILAS_RESUMEN + encabezados + 1;   // +1: una línea vacía al final
  let n = 0, ant = -1;
  for (let i = buf.indexOf(0x0a); ; ant = i, i = buf.indexOf(0x0a, i + 1)) {
    const fin = i === -1 ? buf.length : i;
    if (fin - ant - 1 > MAX_LINEA_ADAPTADOR) return { ok: false, definitivo: true, motivo: `una línea pasa de ${MAX_LINEA_ADAPTADOR} bytes (MAX_LINEA_ADAPTADOR)` };
    if (i === -1) break;
    if (++n > max) return { ok: false, definitivo: true, motivo: `pasa de ${max} líneas (${MAX_FILAS_RESUMEN} filas + ${encabezados} de encabezado)` };
  }
  return null;
}

function partirCsv(linea) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < linea.length; i++) {
    const ch = linea[i];
    if (q) { if (ch === '"' && linea[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
    else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function horaAms(s, husoH) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(s);
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)) + (Number(husoH) || 0) * 3600e3;
}

function aCanonico(torre, nombres, filasTexto, mapeo, iHora) {
  const idx = {};
  for (const c of COLUMNAS_RESUMEN) {
    const propio = (mapeo.columnas && mapeo.columnas[c]) || c;
    const i = nombres.indexOf(propio);
    if (i >= 0) idx[c] = i;
  }
  for (const c of ['FC', 'LE', 'H', 'USTAR']) if (idx[c] == null) return { ok: false, motivo: `el mapeo no encuentra la columna para ${c}` };
  const filas = [];
  for (const v of filasTexto) {
    if (v.length !== nombres.length) return { ok: false, motivo: 'una fila con otra cantidad de columnas' };
    const fin = horaAms(v[iHora], mapeo.husoH);
    if (fin == null || fin % MEDIA) return { ok: false, motivo: 'hora inválida o fuera de la grilla de 30 min' };
    const f = { TIMESTAMP_START: sello(fin - MEDIA), TIMESTAMP_END: sello(fin) };
    for (const [c, i] of Object.entries(idx)) {
      if (c.startsWith('TIMESTAMP')) continue;
      const s = v[i];
      const x = s === '' || /^nan$/i.test(s) ? null : Number(s);
      if (x != null && !Number.isFinite(x)) return { ok: false, motivo: `valor no numérico en ${c}` };
      f[c] = x;
    }
    filas.push(f);
  }
  if (!filas.length) return { ok: false, motivo: 'sin filas' };
  for (let i = 1; i < filas.length; i++) if (filas[i].TIMESTAMP_START !== filas[i - 1].TIMESTAMP_END) return { ok: false, motivo: 'las filas no son consecutivas' };
  const finUlt = filas[filas.length - 1].TIMESTAMP_END;
  const ms = Date.UTC(+finUlt.slice(0, 4), +finUlt.slice(4, 6) - 1, +finUlt.slice(6, 8), +finUlt.slice(8, 10), +finUlt.slice(10, 12));
  return { ok: true, nombre: nombreResumen(torre, ms), buf: Buffer.from(escribirResumen(torre, filas)) };
}

export const ADAPTADORES = Object.freeze({
  canonico: { tipo: 'cualquiera', convertir: null },
  'csv-4-encabezados': {
    tipo: 'resumen',
    convertir(buf, torre, mapeo = {}) {
      const t = topes(buf, 4); if (t) return t;
      const lineas = buf.toString('utf8').split(/\r?\n/).filter((l) => l.length);
      if (lineas.length < 5) return { ok: false, motivo: 'menos de 4 encabezados + 1 fila' };
      const nombres = partirCsv(lineas[1]);
      const iHora = nombres.indexOf(mapeo.hora || 'TIMESTAMP');
      if (iHora < 0) return { ok: false, motivo: 'sin columna de hora' };
      return aCanonico(torre, nombres, lineas.slice(4).map(partirCsv), mapeo, iHora);
    },
  },
  'csv-simple': {
    tipo: 'resumen',
    convertir(buf, torre, mapeo = {}) {
      const t = topes(buf, 1); if (t) return t;
      const lineas = buf.toString('utf8').split(/\r?\n/).filter((l) => l.length);
      if (lineas.length < 2) return { ok: false, motivo: 'sin filas' };
      const nombres = partirCsv(lineas[0]);
      const iHora = nombres.indexOf(mapeo.hora || 'hora');
      if (iHora < 0) return { ok: false, motivo: 'sin columna de hora' };
      return aCanonico(torre, nombres, lineas.slice(1).map(partirCsv), mapeo, iHora);
    },
  },
});
