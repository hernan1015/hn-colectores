// HN AGRO · conae-sondas · EL ESTADO PROPIO DE LA RED (la frescura nuestra) y, aparte, el ESTADO CONAE de los sensores.
// Sin red ni R2: todo con el reloj inyectado.
//
// Dos cosas distintas que no se mezclan:
//   · estado CONAE: lo que la CONAE publica de cada sensor (activo / espera / inactivo / desinstalado). Se cuenta tal cual.
//   · frescura de la red: cuánto hace que llegó una lectura ÚTIL (pasó el QC: ver qc.mjs) de algún sensor activo, y cuánto
//     hace que NOSOTROS leímos la tabla bien. La red sube sus lecturas en tandas (el 22/12 a la noche la más nueva de los
//     activos tenía ~19 h), así que los umbrales son de días, no de horas:
//       'al_dia'   → la lectura útil más nueva de un sensor activo tiene menos de 26 h;
//       'atrasada' → entre 26 h y menos de 72 h;
//       'callada'  → 72 h o más, o ningún activo con lectura útil;
//       'sin_tabla'→ nunca se leyó la tabla bien (o hace más de 3 h: el colector es horario).
import { ESTADOS } from './qc.mjs';

const H = 3600e3;
export const UMBRAL = Object.freeze({ al_dia_h: 26, atrasada_h: 72, tabla_h: 3 });

/** Los conteos por estado CONAE y los del QC. */
export function contar(sensores) {
  const por_estado = Object.fromEntries([...ESTADOS, 'otro'].map((e) => [e, 0]));
  let imposibles = 0, utiles = 0, activos_utiles = 0, activos_imposibles = 0;
  let ultima = null;
  for (const s of sensores) {
    por_estado[s.estado in por_estado ? s.estado : 'otro']++;
    const imp = (s.marcas || []).some((m) => /_imposible$/.test(m));
    if (imp) imposibles++;
    if (s.util) utiles++;
    if (s.estado === 'activo') {
      if (imp) activos_imposibles++;
      if (s.util) {
        activos_utiles++;
        const t = Date.parse(s.instante);
        if (Number.isFinite(t) && (ultima == null || t > ultima)) ultima = t;
      }
    }
  }
  if (!por_estado.otro) delete por_estado.otro;
  return { sensores: sensores.length, por_estado, imposibles, utiles, activos_utiles, activos_imposibles, ultima_util_ms: ultima };
}

/** La frescura de la red (ver arriba). `tablaOkMs` = la última vez que leímos bien la tabla. */
export function frescuraRed({ ultima_util_ms, tablaOkMs }, ahoraMs) {
  if (!Number.isFinite(tablaOkMs) || ahoraMs - tablaOkMs > UMBRAL.tabla_h * H) return 'sin_tabla';
  if (!Number.isFinite(ultima_util_ms)) return 'callada';
  const edad = ahoraMs - ultima_util_ms;
  if (edad < UMBRAL.al_dia_h * H) return 'al_dia';
  if (edad < UMBRAL.atrasada_h * H) return 'atrasada';
  return 'callada';
}

/** El estado nuevo (lo que va a estaciones-internas/conae/_estado.json): sólo cantidades, fechas y categorías. */
export function estadoNuevo(prev, { ahoraMs, tabla, serie, corte }) {
  const e = { v: 1, actualizado: new Date(ahoraMs).toISOString(), tabla: { ...(prev?.tabla || {}) }, serie: { ...(prev?.serie || {}) } };
  if (tabla) {
    if (tabla.ok) {
      const c = tabla.conteo;
      e.tabla = { ultima_ok: new Date(ahoraMs).toISOString(), firma: tabla.firma, sensores: c.sensores, por_estado: c.por_estado,
        imposibles: c.imposibles, activos_utiles: c.activos_utiles, activos_imposibles: c.activos_imposibles,
        ultima_util: c.ultima_util_ms != null ? new Date(c.ultima_util_ms).toISOString() : null };
    } else e.tabla = { ...e.tabla, ultimo_error: new Date(ahoraMs).toISOString(), error: tabla.error || 'error' };
  }
  if (serie) e.serie = { ...serie, hecha: new Date(ahoraMs).toISOString() };
  if (corte) e.corte = corte;
  const okMs = Date.parse(e.tabla.ultima_ok || '');
  const utilMs = Date.parse(e.tabla.ultima_util || '');
  e.frescura = frescuraRed({ ultima_util_ms: Number.isFinite(utilMs) ? utilMs : null, tablaOkMs: okMs }, ahoraMs);
  return e;
}

const hs = (ms) => (Number.isFinite(ms) ? Math.round(ms / H) : null);
/** [propuesta para robot-avisos] La línea del RESUMEN DE LAS 9 (nunca un aviso inmediato: decisión del maker del 22/12).
 *  Sin nombres de sitios ni coordenadas: sólo cantidades. */
export function lineaResumen(estado, ahoraMs) {
  if (!estado || !estado.tabla) return 'CONAE (sondas de suelo): sin estado todavía (el colector no corrió).';
  const t = estado.tabla, pe = t.por_estado || {};
  // la frescura se RECALCULA con el reloj de quien lee (nunca la guardada: si el colector dejó de correr, la guardada miente)
  const okMs = Date.parse(t.ultima_ok || ''), utilMs = Date.parse(t.ultima_util || '');
  const fr = frescuraRed({ ultima_util_ms: Number.isFinite(utilMs) ? utilMs : null, tablaOkMs: okMs }, ahoraMs);
  const txtFr = { al_dia: 'al día', atrasada: 'atrasada', callada: 'callada', sin_tabla: 'sin tabla' }[fr] || fr;
  const partes = [`CONAE (sondas de suelo): ${txtFr}`];
  const edadTabla = hs(ahoraMs - Date.parse(t.ultima_ok || ''));
  partes.push(edadTabla == null ? 'la tabla nunca se leyó bien' : `tabla leída hace ${edadTabla} h`);
  const edadUtil = hs(ahoraMs - Date.parse(t.ultima_util || ''));
  if (edadUtil != null) partes.push(`la lectura útil más nueva de un activo tiene ${edadUtil} h`);
  if (t.sensores != null) partes.push(`estado CONAE: ${pe.activo || 0} activos, ${pe.espera || 0} en espera, ${pe.inactivo || 0} inactivos, ${pe.desinstalado || 0} desinstalados`);
  if (t.activos_imposibles) partes.push(`${t.activos_imposibles} activo(s) con lecturas imposibles (marcadas, no se usan)`);
  if (estado.corte && estado.corte.seguidos) partes.push(`${estado.corte.seguidos} corrida(s) seguidas con corte del servidor`);
  if (estado.serie && estado.serie.cortes_seguidos) partes.push(`la serie lleva ${estado.serie.cortes_seguidos} corrida(s) seguidas con corte`);
  if (estado.serie && estado.serie.completa === false) {
    // «de hoy» sólo si la serie es del día de HOY en Argentina (UTC−3); si es de otro día, se la nombra con su fecha (n3 v4)
    const hoy = new Date(ahoraMs - 3 * H).toISOString().slice(0, 10);
    const dia = /^\d{4}-\d{2}-\d{2}$/.test(estado.serie.dia || '') ? estado.serie.dia : null;
    partes.push(dia === hoy ? `la serie de hoy está incompleta (faltan ${estado.serie.faltan || 0})`
      : `la serie del ${dia || 'día anterior'} quedó incompleta (faltan ${estado.serie.faltan || 0})`);
  }
  return partes.join(' · ') + '.';
}
